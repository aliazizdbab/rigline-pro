/**
 * RigLine Pro — 3-Tier Smart Report Extraction Engine
 *
 * Supports:
 *  Tier 1 (Local 100% Free Offline):
 *    - `local_rules`: Zero-AI deterministic parser for NWD / DRILLING LINE RECORD spreadsheets & structured DDR text
 *    - `ollama`: Local Ollama / LM Studio instance
 *  Tier 2 (Cloud Free BYOK): `gemini` (multimodal Vision + text), `groq`, `openrouter`
 *  Tier 3 (Cloud Paid BYOK): `openai`, `claude`, `custom`
 */

import type {
  PureDdrExtractedDayInput,
  PureDdrExtractedOperationInput,
  PureDdrExtractedSlipCutInput,
} from '../engine';
import type { CalculationMethod, OperationType, TourType } from '../types/domain';
import type { ReportFilePayload } from './reportFileReader';
import type { SmartImportProviderConfig } from './secretStore';
import { getDesktopBridge } from './updater';

export interface ExtractionProgress {
  current: number;
  total: number;
  fileName: string;
}

export interface ExtractionRunResult {
  days: PureDdrExtractedDayInput[];
  warnings: string[];
  failedFiles: Array<{ fileName: string; error: string }>;
}

// ─── HTTP Transport (Electron IPC Proxy or Direct Fetch) ─────────────────────

async function postJson(
  url: string,
  headers: Record<string, string>,
  bodyObj: unknown,
  method: 'POST' | 'GET' = 'POST',
): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const bridge = getDesktopBridge();
  const body = method === 'GET' ? undefined : JSON.stringify(bodyObj);

  if (bridge?.aiProxyRequest) {
    const res = await bridge.aiProxyRequest({
      url,
      method,
      headers,
      body,
      timeoutMs: 90_000,
    });
    return {
      ok: res.ok,
      status: res.status,
      text: res.body ?? '',
      error: res.error,
    };
  }

  const resp = await fetch(url, {
    method,
    headers,
    body,
  });
  return {
    ok: resp.ok,
    status: resp.status,
    text: await resp.text(),
  };
}

// ─── Tier 1A: Pure Local Rule-Based & Spreadsheet Extractor ──────────────────

function parseFlexibleDate(val: unknown): string | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 25_000 && val < 80_000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86_400_000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }
  const s = String(val ?? '').trim();
  if (!s) return null;

  // YYYY-MM-DD
  const iso = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  // DD-MM-YYYY or DD/MM/YY
  const dmy = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    const yearNum = Number(dmy[3]);
    const yyyy = dmy[3].length === 2 ? String(yearNum >= 70 ? 1900 + yearNum : 2000 + yearNum) : dmy[3];
    return `${yyyy}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return null;
}

function toNum(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim();
    if (!cleaned) return undefined;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function extractLocallyWithRules(
  payload: ReportFilePayload,
  defaultMethod: CalculationMethod = 'api_rp_9b',
): PureDdrExtractedDayInput[] {
  const dayMap = new Map<string, PureDdrExtractedDayInput>();

  const ensureDay = (date: string): PureDdrExtractedDayInput => {
    let entry = dayMap.get(date);
    if (!entry) {
      entry = {
        date,
        sourceFile: payload.fileName,
        unitSystem: 'imperial',
        operations: [],
        slipCuts: [],
      };
      dayMap.set(date, entry);
    }
    return entry;
  };

  // 1. Try tabular Drilling Line Record / NWD Spreadsheet rows
  if (payload.sheetRows && payload.sheetRows.length > 0) {
    for (const sheet of payload.sheetRows) {
      const rows = sheet.rows;
      let headerIdx = -1;
      let colMap: Record<string, number> = {};

      for (let i = 0; i < Math.min(rows.length, 60); i++) {
        const r = rows[i].map((c) => String(c ?? '').trim().toLowerCase());
        const dateCol = r.findIndex((c) => c === 'date' || c.includes('date'));
        const depthCol = r.findIndex((c) => c === 'depth' || c.includes('depth'));
        const tripCol = r.findIndex((c) => c.includes('tripping') || c === 'trip');
        const drillCol = r.findIndex((c) => c.includes('drilling') || c === 'drill');
        if (dateCol >= 0 && (depthCol >= 0 || tripCol >= 0 || drillCol >= 0)) {
          headerIdx = i;
          colMap = {
            date: dateCol,
            depth: depthCol,
            tripping: tripCol,
            drilling: drillCol,
            workPipe: r.findIndex((c) => c.includes('work pipe') || c.includes('jarring')),
            total: r.findIndex((c) => c.includes('tot') || c.includes('ton')),
            slipped: r.findIndex((c) => c.includes('slipped') || c === 'slip'),
            cut: r.findIndex((c) => c.includes('cut off') || c === 'cut'),
            operation: r.findIndex((c) => c.includes('operation') || c.includes('remark')),
          };
          break;
        }
      }

      if (headerIdx >= 0) {
        for (let i = headerIdx + 1; i < rows.length; i++) {
          const row = rows[i];
          const date = parseFlexibleDate(row[colMap.date]);
          if (!date) continue;

          const day = ensureDay(date);
          const depth = colMap.depth >= 0 ? (toNum(row[colMap.depth]) ?? 0) : 0;
          const tripTm = colMap.tripping >= 0 ? (toNum(row[colMap.tripping]) ?? 0) : 0;
          const drillTm = colMap.drilling >= 0 ? (toNum(row[colMap.drilling]) ?? 0) : 0;
          const workPipeTm = colMap.workPipe >= 0 ? (toNum(row[colMap.workPipe]) ?? 0) : 0;
          const slippedFt = colMap.slipped >= 0 ? (toNum(row[colMap.slipped]) ?? 0) : 0;
          const cutFt = colMap.cut >= 0 ? (toNum(row[colMap.cut]) ?? 0) : 0;
          const opNote = colMap.operation >= 0 ? String(row[colMap.operation] ?? '').trim() : '';

          if (tripTm > 0) {
            day.operations!.push({
              operationType: 'round_trip',
              inputMode: 'manual',
              calculationMethod: defaultMethod,
              depthFrom: 0,
              depthTo: depth,
              reportedTonMiles: tripTm,
              useReportedTonMiles: true,
              notes: opNote || 'Imported from Drilling Line Record (Tripping)',
            });
          }
          if (drillTm > 0) {
            day.operations!.push({
              operationType: 'drilling',
              inputMode: 'manual',
              calculationMethod: defaultMethod,
              depthFrom: Math.max(0, depth - 100),
              depthTo: depth,
              reportedTonMiles: drillTm,
              useReportedTonMiles: true,
              notes: opNote || 'Imported from Drilling Line Record (Drilling)',
            });
          }
          if (workPipeTm > 0) {
            day.operations!.push({
              operationType: 'jarring_fishing',
              inputMode: 'manual',
              calculationMethod: defaultMethod,
              depthFrom: depth,
              depthTo: depth,
              reportedTonMiles: workPipeTm,
              useReportedTonMiles: true,
              notes: opNote || 'Imported from Drilling Line Record (Work Pipe)',
            });
          }
          if (slippedFt > 0 || cutFt > 0) {
            day.slipCuts!.push({
              action: cutFt > 0 ? 'slip_and_cut' : 'slip',
              slippedLength: slippedFt > 0 ? slippedFt : 30,
              cutLength: cutFt,
              notes: opNote || 'Imported from Drilling Line Record',
            });
          }
        }
      }
    }
  }

  if (dayMap.size > 0) {
    return Array.from(dayMap.values());
  }

  // 2. Fallback: Free-text / DDR pattern extraction
  const text = payload.textContent;
  if (!text.trim()) return [];

  const dateMatch = text.match(/(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/);
  const docDate = (dateMatch && parseFlexibleDate(dateMatch[1])) || new Date().toISOString().slice(0, 10);
  const mwMatch = text.match(/(?:MW|Mud\s*Weight|وزن\s*الطين)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const mw = mwMatch ? Number(mwMatch[1]) : 10.5;

  const day = ensureDay(docDate);
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Detect Slip / Cut lines
    const slipCutMatch = trimmed.match(/(?:slip\s*(?:&|and)?\s*cut|سحب\s*وقص)[^\d]*(\d+(?:\.\d+)?)\s*(?:ft|m)?(?:[^\d]+(\d+(?:\.\d+)?))?/i);
    if (slipCutMatch) {
      const len1 = Number(slipCutMatch[1]);
      const len2 = slipCutMatch[2] ? Number(slipCutMatch[2]) : 0;
      day.slipCuts!.push({
        action: len2 > 0 ? 'slip_and_cut' : 'slip',
        slippedLength: len1,
        cutLength: len2,
        notes: trimmed.slice(0, 180),
      });
      continue;
    }

    const slipOnlyMatch = trimmed.match(/(?:slipped|slip\s*line|سحب\s*السلك)\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
    if (slipOnlyMatch) {
      day.slipCuts!.push({
        action: 'slip',
        slippedLength: Number(slipOnlyMatch[1]),
        cutLength: 0,
        notes: trimmed.slice(0, 180),
      });
      continue;
    }

    // Detect Drilling / Trip depth ranges: e.g. "Drilled from 8897 to 9015" or "POOH/RIH @ 9479 ft"
    const rangeMatch = trimmed.match(/(\d{3,5}(?:\.\d+)?)\s*(?:ft|m)?\s*(?:to|->|[-–]|إلى)\s*(\d{3,5}(?:\.\d+)?)/i);
    if (rangeMatch) {
      const d1 = Number(rangeMatch[1]);
      const d2 = Number(rangeMatch[2]);
      const lower = trimmed.toLowerCase();
      let opType: OperationType = 'drilling';
      if (lower.includes('short') || lower.includes('wiper')) opType = 'short_trip';
      else if (lower.includes('trip') || lower.includes('pooh') || lower.includes('rih')) opType = 'round_trip';
      else if (lower.includes('casing')) opType = 'casing';
      else if (lower.includes('core') || lower.includes('coring')) opType = 'coring';

      const tour: TourType = lower.includes('night') || lower.includes('ليل') ? 'night' : 'day';
      const reamMatch = trimmed.match(/(?:ream|ريمنج)\s*[:×x]?\s*(\d+)/i);
      const tmMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:TM|ton[-\s]?miles?)/i);

      const op: PureDdrExtractedOperationInput = {
        tour,
        operationType: opType,
        calculationMethod: defaultMethod,
        depthFrom: Math.min(d1, d2),
        depthTo: Math.max(d1, d2),
        mudWeight: mw,
        reamingCount: reamMatch ? Number(reamMatch[1]) : undefined,
        reportedTonMiles: tmMatch ? Number(tmMatch[1]) : undefined,
        notes: trimmed.slice(0, 180),
      };
      day.operations!.push(op);
    }
  }

  return day.operations!.length > 0 || day.slipCuts!.length > 0 ? [day] : [];
}

// ─── AI Prompt & JSON Parsing ─────────────────────────────────────────────────

const EXTRACTION_SYSTEM_PROMPT = `You are a Drilling Engineering DDR Extractor for RigLine Pro.
Extract all drilling line operations (round_trip, drilling, coring, casing, short_trip, jarring_fishing, custom) and all Slip & Cut events (slip, slip_and_cut) from the provided report.
Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "days": [
    {
      "date": "YYYY-MM-DD",
      "wellName": "optional string",
      "unitSystem": "imperial" | "metric",
      "reportedDailyTonMiles": number | null,
      "operations": [
        {
          "tour": "day" | "night",
          "operationType": "round_trip" | "drilling" | "coring" | "casing" | "short_trip" | "jarring_fishing" | "custom",
          "isOneWay": boolean,
          "depthFrom": number,
          "depthTo": number,
          "mudWeight": number,
          "drillPipeWeight": number,
          "reamingCount": number,
          "reportedTonMiles": number | null,
          "notes": "short summary"
        }
      ],
      "slipCuts": [
        {
          "tour": "day" | "night",
          "action": "slip" | "slip_and_cut",
          "slippedLength": number,
          "cutLength": number,
          "notes": "short summary"
        }
      ]
    }
  ]
}`;

function parseAiJsonResponse(rawText: string, fileName: string): PureDdrExtractedDayInput[] {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(jsonSlice) as { days?: PureDdrExtractedDayInput[] };
  const days = Array.isArray(parsed.days) ? parsed.days : [];
  return days.map((d) => ({
    ...d,
    date: d.date || new Date().toISOString().slice(0, 10),
    sourceFile: fileName,
    operations: Array.isArray(d.operations) ? d.operations : [],
    slipCuts: Array.isArray(d.slipCuts) ? d.slipCuts : [],
  }));
}

async function callAiProvider(
  config: SmartImportProviderConfig,
  payload: ReportFilePayload,
): Promise<PureDdrExtractedDayInput[]> {
  const userPrompt = `File: ${payload.fileName}\n\n${payload.textContent}`;

  if (config.provider === 'gemini') {
    const base = config.endpointUrl.replace(/\/$/, '');
    const url = `${base}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const parts: Array<Record<string, unknown>> = [
      { text: `${EXTRACTION_SYSTEM_PROMPT}\n\n${userPrompt}` },
    ];
    for (const img of payload.images) {
      parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
    }
    const res = await postJson(url, { 'Content-Type': 'application/json' }, {
      contents: [{ parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    });
    if (!res.ok) throw new Error(res.error || `Gemini HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    const data = JSON.parse(res.text) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const outText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    return parseAiJsonResponse(outText, payload.fileName);
  }

  if (config.provider === 'ollama') {
    const base = config.endpointUrl.replace(/\/$/, '');
    const url = `${base}/api/chat`;
    const msg: Record<string, unknown> = {
      role: 'user',
      content: `${EXTRACTION_SYSTEM_PROMPT}\n\n${userPrompt}`,
    };
    if (payload.images.length > 0) {
      msg.images = payload.images.map((i) => i.base64);
    }
    const res = await postJson(url, { 'Content-Type': 'application/json' }, {
      model: config.model,
      messages: [msg],
      format: 'json',
      stream: false,
    });
    if (!res.ok) throw new Error(res.error || `Ollama HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    const data = JSON.parse(res.text) as { message?: { content?: string } };
    return parseAiJsonResponse(data.message?.content ?? '', payload.fileName);
  }

  if (config.provider === 'claude') {
    const content: Array<Record<string, unknown>> = [{ type: 'text', text: userPrompt }];
    for (const img of payload.images) {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
      });
    }
    const res = await postJson(
      config.endpointUrl,
      {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      {
        model: config.model,
        max_tokens: 4096,
        system: EXTRACTION_SYSTEM_PROMPT,
        messages: [{ role: 'user', content }],
      },
    );
    if (!res.ok) throw new Error(res.error || `Claude HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    const data = JSON.parse(res.text) as { content?: Array<{ text?: string }> };
    return parseAiJsonResponse(data.content?.[0]?.text ?? '', payload.fileName);
  }

  // OpenAI, Groq, OpenRouter, or Custom OpenAI-compatible
  const userContent: Array<Record<string, unknown>> | string =
    payload.images.length > 0
      ? [
          { type: 'text', text: userPrompt },
          ...payload.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
        ]
      : userPrompt;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`;

  const res = await postJson(config.endpointUrl, headers, {
    model: config.model,
    temperature: 0.1,
    messages: [
      { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  });
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}: ${res.text.slice(0, 200)}`);
  const data = JSON.parse(res.text) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseAiJsonResponse(data.choices?.[0]?.message?.content ?? '', payload.fileName);
}

export async function testAiProviderConnection(
  config: SmartImportProviderConfig,
): Promise<{ ok: boolean; message: string }> {
  if (config.provider === 'local_rules') {
    return { ok: true, message: 'Built-in offline rule & table parser is ready.' };
  }
  try {
    if (config.provider === 'ollama') {
      const base = config.endpointUrl.replace(/\/$/, '');
      const res = await postJson(`${base}/api/tags`, {}, undefined, 'GET');
      if (!res.ok) return { ok: false, message: res.error || `Ollama HTTP ${res.status}` };
      return { ok: true, message: 'Connected to local Ollama server.' };
    }
    if (!config.apiKey.trim() && config.provider !== 'custom') {
      return { ok: false, message: 'API key is required for this provider.' };
    }
    const testPayload: ReportFilePayload = {
      fileName: 'connection-test.txt',
      ext: '.txt',
      sizeBytes: 40,
      textContent: '2026-01-01: Drilled 1000 to 1100 ft, MW 10.5 ppg.',
      images: [],
    };
    await callAiProvider(config, testPayload);
    return { ok: true, message: `Connected successfully (${config.model}).` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export async function extractReportsFromInputs(params: {
  inputs: readonly ReportFilePayload[];
  config: SmartImportProviderConfig;
  calculationMethod: CalculationMethod;
  onProgress?: (p: ExtractionProgress) => void;
}): Promise<ExtractionRunResult> {
  const days: PureDdrExtractedDayInput[] = [];
  const warnings: string[] = [];
  const failedFiles: Array<{ fileName: string; error: string }> = [];

  for (let i = 0; i < params.inputs.length; i++) {
    const payload = params.inputs[i];
    params.onProgress?.({
      current: i + 1,
      total: params.inputs.length,
      fileName: payload.fileName,
    });

    if (payload.error) {
      failedFiles.push({ fileName: payload.fileName, error: payload.error });
      continue;
    }

    try {
      if (params.config.provider === 'local_rules') {
        if (payload.isScannedPdf && payload.images.length > 0 && payload.textContent.length < 60) {
          warnings.push(
            `${payload.fileName}: Scanned/Image PDF detected. Switch to Ollama Vision or Gemini/OpenAI/Claude to extract scanned pages.`,
          );
        }
        const extracted = extractLocallyWithRules(payload, params.calculationMethod);
        if (extracted.length === 0) {
          warnings.push(`${payload.fileName}: No operations or Slip/Cut rows matched local rules.`);
        } else {
          days.push(...extracted);
        }
      } else {
        const extracted = await callAiProvider(params.config, payload);
        days.push(...extracted);
      }
    } catch (err) {
      failedFiles.push({
        fileName: payload.fileName,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { days, warnings, failedFiles };
}
