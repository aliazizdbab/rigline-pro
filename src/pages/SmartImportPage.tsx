import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileUp,
  GitCompare,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  calculateOperationTonMiles,
  formatLength,
  formatTonMiles,
  recomputeReelStatsFromLogs,
  reconcileDdrExtraction,
  type PureDdrExtractedDayInput,
} from '../engine';
import {
  DEFAULT_PROVIDER_SETTINGS,
  commitStagedBatch,
  createTextReportPayload,
  extractReportsFromInputs,
  loadSmartImportConfig,
  readReportFile,
  saveSmartImportConfig,
  saveStagedBatch,
  testAiProviderConnection,
  type AiProviderKind,
  type ReportFilePayload,
  type SmartImportProviderConfig,
} from '../services';
import type { CalculationMethod, OperationEntry, SlipCutEvent, StagedBatch } from '../types/domain';
import { useApp } from '../context/AppContext';

const PROVIDER_ORDER: AiProviderKind[] = [
  'local_rules',
  'ollama',
  'gemini',
  'groq',
  'openrouter',
  'openai',
  'claude',
  'custom',
];

export const SmartImportPage: React.FC = () => {
  const {
    activeRig,
    activeReel,
    activeReelOperations,
    activeReelSlipCuts,
    preferences,
    syncCtx,
    authUser,
    canEdit,
    t,
    notify,
    setActivePage,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<SmartImportProviderConfig>({
    provider: 'local_rules',
    endpointUrl: '',
    model: 'built-in-parser',
    apiKey: '',
  });
  const [calcMethod, setCalcMethod] = useState<CalculationMethod>(
    () => preferences.calculationMethod ?? 'api_rp_9b',
  );
  const [testingConn, setTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [pastedText, setPastedText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; fileName: string } | null>(
    null,
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [failedFiles, setFailedFiles] = useState<Array<{ fileName: string; error: string }>>([]);

  // Editable Staged Batch state
  const [stagedBatch, setStagedBatch] = useState<StagedBatch | null>(null);
  const [selectedOpIds, setSelectedOpIds] = useState<Set<string>>(new Set());
  const [selectedScIds, setSelectedScIds] = useState<Set<string>>(new Set());
  const [reportedTmMap, setReportedTmMap] = useState<Record<string, number>>({});
  const [committing, setCommitting] = useState(false);

  useEffect(() => {
    void loadSmartImportConfig().then((loaded) => setConfig(loaded));
  }, []);

  const handleProviderChange = async (provider: AiProviderKind) => {
    const defaults = DEFAULT_PROVIDER_SETTINGS[provider];
    const next: SmartImportProviderConfig = {
      provider,
      endpointUrl: defaults.endpointUrl,
      model: defaults.model,
      apiKey: '',
    };
    setConfig(next);
    setConnStatus(null);
    await saveSmartImportConfig(next);
    const reloaded = await loadSmartImportConfig();
    setConfig(reloaded);
  };

  const handleConfigBlurOrSave = async () => {
    await saveSmartImportConfig(config);
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConnStatus(null);
    try {
      await saveSmartImportConfig(config);
      const res = await testAiProviderConnection(config);
      setConnStatus(res);
    } finally {
      setTestingConn(false);
    }
  };

  const handleFilesAdded = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    setFiles((prev) => {
      const existingNames = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const f of Array.from(incoming)) {
        if (!existingNames.has(`${f.name}:${f.size}`)) {
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleRunExtraction = async (onlyFileNames?: Set<string>) => {
    if (!activeRig || !activeReel) {
      notify(t('reel.noActiveReel'), 'warning');
      return;
    }

    setExtracting(true);
    setWarnings([]);
    setFailedFiles([]);
    try {
      await saveSmartImportConfig(config);
      const payloads: ReportFilePayload[] = [];
      const targetFiles = onlyFileNames
        ? files.filter((f) => onlyFileNames.has(f.name))
        : files;

      for (const f of targetFiles) {
        payloads.push(await readReportFile(f));
      }
      if (!onlyFileNames && pastedText.trim()) {
        payloads.push(createTextReportPayload(pastedText, 'Pasted Report'));
      }
      if (payloads.length === 0) {
        notify('Please upload at least one file or paste report text.', 'warning');
        return;
      }

      const result = await extractReportsFromInputs({
        inputs: payloads,
        config,
        calculationMethod: calcMethod,
        onProgress: (p) => setProgress(p),
      });

      setWarnings(result.warnings);
      setFailedFiles(result.failedFiles);

      if (result.days.length === 0) {
        notify('No operations or Slip/Cut events were extracted.', 'warning');
        return;
      }

      buildBatchFromDays(result.days);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setExtracting(false);
      setProgress(null);
    }
  };

  const buildBatchFromDays = (days: PureDdrExtractedDayInput[]) => {
    if (!activeRig || !activeReel) return;
    const batch = reconcileDdrExtraction({
      workspaceId: syncCtx.workspaceId,
      rig: activeRig,
      reel: activeReel,
      existingOperations: activeReelOperations,
      existingSlipCuts: activeReelSlipCuts,
      extractedDays: days,
      actorUid: authUser?.uid ?? 'local-guest',
      actorName: authUser?.displayName ?? 'Rig Crew (Smart Import)',
      agentClient: `Smart Import (${config.provider})`,
      calculationMethod: calcMethod,
    });

    const repMap: Record<string, number> = {};
    for (const op of batch.operations) {
      const m = op.notes?.match(/\[Report:\s*([\d.]+)\s*TM\]/);
      if (m) repMap[op.id] = Number(m[1]);
    }
    setReportedTmMap(repMap);
    setStagedBatch(batch);
    setSelectedOpIds(new Set(batch.operations.map((o) => o.id)));
    setSelectedScIds(new Set(batch.slipCuts.map((s) => s.id)));
  };

  const updateStagedOperation = (id: string, patch: Partial<OperationEntry>) => {
    setStagedBatch((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        operations: prev.operations.map((op) => {
          if (op.id !== id) return op;
          const updated = { ...op, ...patch };
          if (
            patch.depthFromFt !== undefined ||
            patch.depthToFt !== undefined ||
            patch.mudWeightPpg !== undefined ||
            patch.reamingCount !== undefined
          ) {
            if (updated.inputMode !== 'manual' && updated.operationType !== 'custom') {
              const recalc = calculateOperationTonMiles({
                operationType: updated.operationType,
                inputMode: updated.inputMode,
                calculationMethod: updated.calculationMethod,
                nwdDrillingSystem: updated.nwdDrillingSystem,
                reamingCount: updated.reamingCount,
                isOneWay: updated.isOneWay,
                depthFromFt: updated.depthFromFt,
                depthToFt: updated.depthToFt,
                standLengthFt: updated.standLengthFt,
                mudWeightPpg: updated.mudWeightPpg,
                drillPipeWeightLbFt: updated.drillPipeWeightLbFt,
                travelingBlockWeightLbs: updated.travelingBlockWeightLbs,
                excessBhaWeightLbs: updated.excessBhaWeightLbs,
                drillingFactor: updated.drillingFactor,
                bhaSections: updated.bhaSections,
              });
              updated.tonMiles = Number(recalc.tonMiles.toFixed(4));
              updated.buoyancyFactor = recalc.buoyancyFactor;
            }
          }
          return updated;
        }),
      };
    });
  };

  const updateStagedSlipCut = (id: string, patch: Partial<SlipCutEvent>) => {
    setStagedBatch((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slipCuts: prev.slipCuts.map((sc) => (sc.id === id ? { ...sc, ...patch } : sc)),
      };
    });
  };

  const previewAfterStats = useMemo(() => {
    if (!stagedBatch || !activeReel) return null;
    const chosenOps = stagedBatch.operations.filter((o) => selectedOpIds.has(o.id));
    const chosenScs = stagedBatch.slipCuts.filter((s) => selectedScIds.has(s.id));
    const replayed = recomputeReelStatsFromLogs(
      activeReel,
      [...activeReelOperations, ...chosenOps],
      [...activeReelSlipCuts, ...chosenScs],
    );
    return {
      totalTonMiles: replayed.reel.totalTonMiles,
      remainingLengthFt: replayed.reel.remainingLengthFt,
      opsCount: chosenOps.length,
      scsCount: chosenScs.length,
    };
  }, [stagedBatch, selectedOpIds, selectedScIds, activeReel, activeReelOperations, activeReelSlipCuts]);

  const handleCommitBatch = async () => {
    if (!stagedBatch || !canEdit) return;
    const chosenOps = stagedBatch.operations.filter((o) => selectedOpIds.has(o.id));
    const chosenScs = stagedBatch.slipCuts.filter((s) => selectedScIds.has(s.id));
    if (chosenOps.length === 0 && chosenScs.length === 0) {
      notify('Select at least one operation or slip/cut event to commit.', 'warning');
      return;
    }

    setCommitting(true);
    try {
      const finalBatch: StagedBatch = {
        ...stagedBatch,
        operations: chosenOps,
        slipCuts: chosenScs,
      };
      const saved = await saveStagedBatch(syncCtx, finalBatch);
      await commitStagedBatch(syncCtx, saved);
      notify(
        t('import.committedSuccess', {
          ops: String(chosenOps.length),
          scs: String(chosenScs.length),
        }),
        'success',
      );
      setStagedBatch(null);
      setFiles([]);
      setPastedText('');
      setActivePage('logbook');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCommitting(false);
    }
  };

  const isCloudProvider =
    config.provider !== 'local_rules' && config.provider !== 'ollama' && config.provider !== 'custom';
  const requiresKey = DEFAULT_PROVIDER_SETTINGS[config.provider].requiresKey;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
          {t('import.title')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
          {t('import.subtitle')}
        </p>
      </div>

      {/* Step 1: Engine & Calculation Standard */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          <Sparkles className="h-4 w-4 text-amber-500" />
          {t('import.step1')}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('import.providerLabel')}
            </label>
            <select
              value={config.provider}
              onChange={(e) => void handleProviderChange(e.target.value as AiProviderKind)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {PROVIDER_ORDER.map((p) => (
                <option key={p} value={p}>
                  {t(`import.provider.${p}`)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('operations.calculationMethod')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['api_rp_9b', 'nwd'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCalcMethod(m)}
                  className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    calcMethod === m
                      ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {m === 'nwd' ? t('operations.method.nwd') : t('operations.method.api_rp_9b')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {config.provider !== 'local_rules' && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('import.endpointUrl')}
              </label>
              <input
                type="text"
                value={config.endpointUrl}
                onChange={(e) => setConfig((c) => ({ ...c, endpointUrl: e.target.value }))}
                onBlur={() => void handleConfigBlurOrSave()}
                className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('import.modelName')}
              </label>
              <input
                type="text"
                value={config.model}
                onChange={(e) => setConfig((c) => ({ ...c, model: e.target.value }))}
                onBlur={() => void handleConfigBlurOrSave()}
                className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('import.apiKey')} {requiresKey ? '' : `(${t('common.optional')})`}
              </label>
              <input
                type="password"
                value={config.apiKey}
                onChange={(e) => setConfig((c) => ({ ...c, apiKey: e.target.value }))}
                onBlur={() => void handleConfigBlurOrSave()}
                placeholder="sk-... / AIza..."
                className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {isCloudProvider ? t('import.cloudNotice') : ''}
          </div>
          <button
            type="button"
            disabled={testingConn}
            onClick={() => void handleTestConnection()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`} />
            {t('import.testConnection')}
          </button>
        </div>

        {connStatus && (
          <div
            className={`mt-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
              connStatus.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
            }`}
          >
            {connStatus.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{connStatus.message}</span>
          </div>
        )}
      </div>

      {/* Step 2: Upload Files or Paste Text */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          <FileUp className="h-4 w-4 text-sky-500" />
          {t('import.step2')}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.xlsx,.xls,.xlsm,.csv,.docx,.txt,.md,.jpg,.jpeg,.png,.webp"
          onChange={(e) => handleFilesAdded(e.target.files)}
          className="hidden"
        />

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFilesAdded(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 text-center transition hover:border-amber-500 dark:border-slate-700 dark:bg-slate-900/50"
        >
          <FileUp className="mx-auto h-7 w-7 text-amber-500" />
          <p className="mt-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            {t('import.dropHint')}
          </p>
        </div>

        {files.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {files.map((f) => (
              <span
                key={`${f.name}:${f.size}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-amber-500" />
                {f.name}
                <button
                  type="button"
                  onClick={() =>
                    setFiles((prev) =>
                      prev.filter((item) => !(item.name === f.name && item.size === f.size)),
                    )
                  }
                  className="text-slate-400 hover:text-red-500"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="mt-4">
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t('import.pasteTab')}
          </label>
          <textarea
            rows={4}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder={t('import.pastePlaceholder')}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {progress ? (
            <div className="text-xs font-bold text-amber-600 dark:text-amber-400">
              {t('import.extracting', {
                current: String(progress.current),
                total: String(progress.total),
                file: progress.fileName,
              })}
            </div>
          ) : (
            <div />
          )}
          <button
            type="button"
            disabled={extracting || (files.length === 0 && !pastedText.trim())}
            onClick={() => void handleRunExtraction()}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
          >
            <Play className="h-4 w-4" />
            {t('import.extractNow')}
          </button>
        </div>

        {warnings.length > 0 && (
          <div className="mt-3 space-y-1">
            {warnings.map((w, i) => (
              <div
                key={i}
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
              >
                {w}
              </div>
            ))}
          </div>
        )}

        {failedFiles.length > 0 && (
          <div className="mt-3 space-y-1.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
            {failedFiles.map((f, i) => (
              <div key={i}>
                <strong>{f.fileName}:</strong> {f.error}
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                void handleRunExtraction(new Set(failedFiles.map((f) => f.fileName)))
              }
              className="mt-1 inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1 text-[11px] font-bold text-white"
            >
              <RefreshCw className="h-3 w-3" />
              Retry Failed Files
            </button>
          </div>
        )}
      </div>

      {/* Step 3: Interactive Review & Commit */}
      {stagedBatch && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              <GitCompare className="h-4 w-4 text-emerald-500" />
              {t('import.step3')}
            </div>
            <div className="text-xs text-slate-500">
              {stagedBatch.skippedDuplicates > 0 &&
                `${t('agent.skippedDuplicates')}: ${stagedBatch.skippedDuplicates}`}
            </div>
          </div>

          {previewAfterStats && activeReel && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900/70">
              <div>
                <div className="text-[10px] text-slate-500">Selected Ops</div>
                <div className="font-mono-metric font-extrabold">+{previewAfterStats.opsCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Selected Slip/Cut</div>
                <div className="font-mono-metric font-extrabold">+{previewAfterStats.scsCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Projected Total TM</div>
                <div className="font-mono-metric font-extrabold text-amber-600 dark:text-amber-400">
                  {formatTonMiles(activeReel.totalTonMiles, unitSystem)} →{' '}
                  {formatTonMiles(previewAfterStats.totalTonMiles, unitSystem)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">Projected Remaining</div>
                <div className="font-mono-metric font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatLength(previewAfterStats.remainingLengthFt, unitSystem, 0)}
                </div>
              </div>
            </div>
          )}

          {/* Operations Review Table */}
          {stagedBatch.operations.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500 dark:border-slate-800">
                    <th className="py-2 pe-2">✓</th>
                    <th className="py-2 pe-2">{t('common.date')}</th>
                    <th className="py-2 pe-2">{t('common.tour')}</th>
                    <th className="py-2 pe-2">{t('operations.type')}</th>
                    <th className="py-2 pe-2">{t('operations.depthFrom')}</th>
                    <th className="py-2 pe-2">{t('operations.depthTo')}</th>
                    <th className="py-2 pe-2">{t('operations.mudWeight')}</th>
                    <th className="py-2 pe-2">TM</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {stagedBatch.operations.map((op) => {
                    const checked = selectedOpIds.has(op.id);
                    const repTm = reportedTmMap[op.id];
                    return (
                      <tr key={op.id} className={checked ? '' : 'opacity-45'}>
                        <td className="py-2 pe-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedOpIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(op.id);
                                else next.delete(op.id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 accent-amber-500"
                          />
                        </td>
                        <td className="py-2 pe-2 font-mono text-[11px]">{op.timestamp.slice(0, 10)}</td>
                        <td className="py-2 pe-2">
                          <select
                            value={op.tour}
                            onChange={(e) =>
                              updateStagedOperation(op.id, {
                                tour: e.target.value === 'night' ? 'night' : 'day',
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="day">{t('common.dayTour')}</option>
                            <option value="night">{t('common.nightTour')}</option>
                          </select>
                        </td>
                        <td className="py-2 pe-2 font-semibold">{op.operationType}</td>
                        <td className="py-2 pe-2">
                          <input
                            type="number"
                            value={Math.round(op.depthFromFt)}
                            onChange={(e) =>
                              updateStagedOperation(op.id, { depthFromFt: Number(e.target.value) || 0 })
                            }
                            className="font-mono-metric w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>
                        <td className="py-2 pe-2">
                          <input
                            type="number"
                            value={Math.round(op.depthToFt)}
                            onChange={(e) =>
                              updateStagedOperation(op.id, { depthToFt: Number(e.target.value) || 0 })
                            }
                            className="font-mono-metric w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>
                        <td className="py-2 pe-2">
                          <input
                            type="number"
                            step="0.1"
                            value={Number(op.mudWeightPpg.toFixed(2))}
                            onChange={(e) =>
                              updateStagedOperation(op.id, { mudWeightPpg: Number(e.target.value) || 0 })
                            }
                            className="font-mono-metric w-16 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>
                        <td className="py-2 pe-2">
                          <div className="font-mono-metric font-bold text-amber-600 dark:text-amber-400">
                            {op.tonMiles.toFixed(2)}
                          </div>
                          {repTm !== undefined && (
                            <button
                              type="button"
                              onClick={() => updateStagedOperation(op.id, { tonMiles: repTm })}
                              className="text-[10px] font-semibold text-sky-600 underline dark:text-sky-400"
                            >
                              {t('import.useReported')} ({repTm.toFixed(1)})
                            </button>
                          )}
                        </td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOpIds((prev) => {
                                const next = new Set(prev);
                                next.delete(op.id);
                                return next;
                              });
                            }}
                            className="rounded p-1 text-slate-400 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Slip & Cut Review Table */}
          {stagedBatch.slipCuts.length > 0 && (
            <div className="overflow-x-auto border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                Slip & Cut ({stagedBatch.slipCuts.length})
              </div>
              <table className="w-full text-start text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500 dark:border-slate-800">
                    <th className="py-2 pe-2">✓</th>
                    <th className="py-2 pe-2">{t('common.date')}</th>
                    <th className="py-2 pe-2">{t('slipCut.action')}</th>
                    <th className="py-2 pe-2">{t('slipCut.slippedLength')}</th>
                    <th className="py-2">{t('slipCut.cutLength')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {stagedBatch.slipCuts.map((sc) => {
                    const checked = selectedScIds.has(sc.id);
                    return (
                      <tr key={sc.id} className={checked ? '' : 'opacity-45'}>
                        <td className="py-2 pe-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedScIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(sc.id);
                                else next.delete(sc.id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 accent-amber-500"
                          />
                        </td>
                        <td className="py-2 pe-2 font-mono text-[11px]">{sc.timestamp.slice(0, 10)}</td>
                        <td className="py-2 pe-2 font-bold">{sc.action}</td>
                        <td className="py-2 pe-2">
                          <input
                            type="number"
                            value={sc.slippedLengthFt}
                            onChange={(e) =>
                              updateStagedSlipCut(sc.id, {
                                slippedLengthFt: Number(e.target.value) || 0,
                              })
                            }
                            className="font-mono-metric w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>
                        <td className="py-2">
                          <input
                            type="number"
                            value={sc.cutLengthFt}
                            onChange={(e) =>
                              updateStagedSlipCut(sc.id, {
                                cutLengthFt: Number(e.target.value) || 0,
                              })
                            }
                            className="font-mono-metric w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span>{t('import.rollbackHint')}</span>
            </div>
            <button
              type="button"
              disabled={committing || !canEdit}
              onClick={() => void handleCommitBatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {committing ? '...' : t('import.commitSelected')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
