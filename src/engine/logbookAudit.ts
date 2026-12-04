/**
 * RigLine Pro — Unified Logbook Timeline, Slip/Cut Compliance & Ton-Mile Audit Engine
 *
 * Pure, zero-dependency engineering auditor that:
 *  1. Merges OperationEntry and SlipCutEvent into one deterministic chronological timeline.
 *  2. Evaluates crew compliance with Slip & Cut targets (85%–105% on-time band, length accuracy,
 *     and slipsBeforeCut enforcement).
 *  3. Audits every operation for Ton-Mile calculation discrepancies (+/- TM), manual overrides,
 *     API RP 9B vs NWD cross-comparison, depth continuity/regressions, duplicates, time gaps,
 *     and anomalous engineering inputs.
 */

import type {
  BhaSection,
  CalculationMethod,
  OperationEntry,
  Rig,
  Reel,
  SlipCutEvent,
  TourType,
} from '../types/domain';
import { calculateOperationTonMiles } from './tonMile';

// ─── Types ────────────────────────────────────────────────────────────────────

export type AuditSeverity = 'ok' | 'info' | 'warning' | 'error';

export type SlipCutTimingStatus = 'on_time' | 'early' | 'late';

export type SlipCutLengthStatus = 'ok' | 'short' | 'long';

export type AuditFindingCode =
  | 'SLIP_LATE'
  | 'SLIP_EARLY'
  | 'CUT_LATE'
  | 'CUT_EARLY'
  | 'SLIP_LENGTH_MISMATCH'
  | 'CUT_LENGTH_MISMATCH'
  | 'SLIPS_BEFORE_CUT_EXCEEDED'
  | 'TON_MILE_MISMATCH'
  | 'MANUAL_ENTRY'
  | 'SLIP_OVERDUE_DURING_OP'
  | 'CUT_OVERDUE_DURING_OP'
  | 'DUPLICATE_OPERATION'
  | 'DEPTH_GAP'
  | 'DEPTH_REGRESSION'
  | 'LOG_GAP'
  | 'ANOMALOUS_MUD_WEIGHT'
  | 'BLOCK_WEIGHT_MISMATCH'
  | 'ZERO_TON_MILE';

export interface AuditFinding {
  id: string;
  entryId: string;
  entryKind: 'operation' | 'slip_cut';
  timestamp: string;
  tour: TourType;
  actorName: string;
  severity: Exclude<AuditSeverity, 'ok'>;
  code: AuditFindingCode;
  deltaTonMiles?: number;
  messageEn: string;
  messageAr: string;
}

export interface SlipCutComplianceResult {
  timingStatus: SlipCutTimingStatus;
  lengthStatus: SlipCutLengthStatus;
  targetTonMiles: number;
  actualTonMiles: number;
  pctOfTarget: number;
  /** Positive = overdue (+TM), Negative = early (-TM) */
  deltaTonMiles: number;
  slipsBeforeCutExceeded: boolean;
  severity: AuditSeverity;
  findings: AuditFinding[];
}

export interface OperationAuditResult {
  severity: AuditSeverity;
  recalculatedTonMiles: number;
  recordedTonMiles: number;
  /** recordedTonMiles - recalculatedTonMiles */
  discrepancyTonMiles: number;
  hasDiscrepancy: boolean;
  apiRp9bTonMiles?: number;
  nwdTonMiles?: number;
  methodDiffTonMiles?: number;
  findings: AuditFinding[];
}

export type UnifiedTimelineItem =
  | {
      kind: 'operation';
      id: string;
      timestamp: string;
      operation: OperationEntry;
      audit: OperationAuditResult;
    }
  | {
      kind: 'slip_cut';
      id: string;
      timestamp: string;
      slipCut: SlipCutEvent;
      compliance: SlipCutComplianceResult;
    };

export interface LogbookAuditSummary {
  complianceScorePct: number;
  totalSlipCuts: number;
  onTimeSlipCuts: number;
  earlySlipCuts: number;
  lateSlipCuts: number;
  totalOverdueTonMiles: number;
  calculationDiscrepancies: number;
  netTonMileDiscrepancy: number;
  depthOrGapWarnings: number;
  totalFindings: number;
  errorCount: number;
  warningCount: number;
  findings: AuditFinding[];
}

export interface LogbookAuditResult {
  timelineChronological: UnifiedTimelineItem[];
  timelineNewestFirst: UnifiedTimelineItem[];
  operationAudits: Record<string, OperationAuditResult>;
  slipCutCompliances: Record<string, SlipCutComplianceResult>;
  summary: LogbookAuditSummary;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseMs(ts: string | undefined): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function worstSeverity(severities: readonly AuditSeverity[]): AuditSeverity {
  if (severities.includes('error')) return 'error';
  if (severities.includes('warning')) return 'warning';
  if (severities.includes('info')) return 'info';
  return 'ok';
}

function toBhaInputs(sections?: readonly BhaSection[]) {
  return sections?.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.type,
    lengthFt: s.lengthFt,
    weightPerFtLbs: s.weightPerFtLbs,
    totalWeightLbs: s.totalWeightLbs,
  }));
}

function computeRecalcForMethod(op: OperationEntry, method: CalculationMethod): number {
  const res = calculateOperationTonMiles({
    operationType: op.operationType,
    inputMode: op.inputMode,
    calculationMethod: method,
    nwdDrillingSystem: op.nwdDrillingSystem,
    reamingCount: op.reamingCount,
    isOneWay: op.isOneWay,
    depthFromFt: op.depthFromFt,
    depthToFt: op.depthToFt,
    standLengthFt: op.standLengthFt,
    mudWeightPpg: op.mudWeightPpg,
    buoyancyFactorOverride: op.buoyancyFactor,
    drillPipeWeightLbFt: op.drillPipeWeightLbFt,
    travelingBlockWeightLbs: op.travelingBlockWeightLbs,
    bhaSections: op.inputMode === 'bha' ? toBhaInputs(op.bhaSections) : undefined,
    excessBhaWeightLbs: op.inputMode === 'quick' ? op.excessBhaWeightLbs : undefined,
    drillingFactor: op.drillingFactor,
    cycleCount: op.cycleCount,
    strokeLengthFt: op.strokeLengthFt,
    hookLoadLbs: op.hookLoadLbs,
    manualTonMiles: op.tonMiles,
  });
  return res.tonMiles;
}

// ─── Slip & Cut Compliance Evaluator ──────────────────────────────────────────

export function evaluateSlipCutCompliance(
  ev: SlipCutEvent,
  reel: Reel,
  slipsBeforeThisEvent: number,
): SlipCutComplianceResult {
  const prog = reel.program;
  const isCut = ev.action === 'slip_and_cut';
  const targetTm = isCut ? prog.targetTonMilesPerCut : prog.targetTonMilesPerSlip;
  const actualTm = isCut ? ev.tonMilesSincePrevCut : ev.tonMilesSincePrevSlip;
  const pctOfTarget = targetTm > 0 ? (actualTm / targetTm) * 100 : 100;
  const deltaTonMiles = targetTm > 0 ? actualTm - targetTm : 0;

  let timingStatus: SlipCutTimingStatus = 'on_time';
  if (targetTm > 0) {
    if (pctOfTarget < 85) timingStatus = 'early';
    else if (pctOfTarget > 105) timingStatus = 'late';
  }

  const findings: AuditFinding[] = [];
  const actorName = ev.createdByName || '—';

  if (timingStatus === 'late') {
    findings.push({
      id: `${ev.id}_timing`,
      entryId: ev.id,
      entryKind: 'slip_cut',
      timestamp: ev.timestamp,
      tour: ev.tour,
      actorName,
      severity: 'error',
      code: isCut ? 'CUT_LATE' : 'SLIP_LATE',
      deltaTonMiles,
      messageEn: `${isCut ? 'Slip & Cut' : 'Slip'} performed late at ${pctOfTarget.toFixed(0)}% of target (+${deltaTonMiles.toFixed(1)} TM overdue).`,
      messageAr: `تأخير في تنفيذ ${isCut ? 'السحب والقص' : 'السحب'} عند ${pctOfTarget.toFixed(0)}% من الحد (+${deltaTonMiles.toFixed(1)} TM تجاوز).`,
    });
  } else if (timingStatus === 'early') {
    findings.push({
      id: `${ev.id}_timing`,
      entryId: ev.id,
      entryKind: 'slip_cut',
      timestamp: ev.timestamp,
      tour: ev.tour,
      actorName,
      severity: 'warning',
      code: isCut ? 'CUT_EARLY' : 'SLIP_EARLY',
      deltaTonMiles,
      messageEn: `${isCut ? 'Slip & Cut' : 'Slip'} performed early at ${pctOfTarget.toFixed(0)}% of target (${deltaTonMiles.toFixed(1)} TM unused).`,
      messageAr: `تنفيذ مبكّر لـ ${isCut ? 'السحب والقص' : 'السحب'} عند ${pctOfTarget.toFixed(0)}% من الحد (${deltaTonMiles.toFixed(1)} TM).`,
    });
  }

  // Length check (±10% tolerance around program target)
  let lengthStatus: SlipCutLengthStatus = 'ok';
  if (prog.slipLengthFt > 0) {
    const slipDiff = ev.slippedLengthFt - prog.slipLengthFt;
    if (Math.abs(slipDiff) > prog.slipLengthFt * 0.1) {
      lengthStatus = slipDiff < 0 ? 'short' : 'long';
      findings.push({
        id: `${ev.id}_slip_len`,
        entryId: ev.id,
        entryKind: 'slip_cut',
        timestamp: ev.timestamp,
        tour: ev.tour,
        actorName,
        severity: 'warning',
        code: 'SLIP_LENGTH_MISMATCH',
        messageEn: `Slipped length (${ev.slippedLengthFt.toFixed(1)} ft) differs from target (${prog.slipLengthFt.toFixed(1)} ft).`,
        messageAr: `طول السحب الفعلي (${ev.slippedLengthFt.toFixed(1)} قدم) يختلف عن المخطط (${prog.slipLengthFt.toFixed(1)} قدم).`,
      });
    }
  }

  if (isCut && prog.cutLengthFt > 0) {
    const cutDiff = ev.cutLengthFt - prog.cutLengthFt;
    if (Math.abs(cutDiff) > prog.cutLengthFt * 0.1) {
      lengthStatus = cutDiff < 0 ? 'short' : 'long';
      findings.push({
        id: `${ev.id}_cut_len`,
        entryId: ev.id,
        entryKind: 'slip_cut',
        timestamp: ev.timestamp,
        tour: ev.tour,
        actorName,
        severity: 'warning',
        code: 'CUT_LENGTH_MISMATCH',
        messageEn: `Cut length (${ev.cutLengthFt.toFixed(1)} ft) differs from target (${prog.cutLengthFt.toFixed(1)} ft).`,
        messageAr: `طول القص الفعلي (${ev.cutLengthFt.toFixed(1)} قدم) يختلف عن المخطط (${prog.cutLengthFt.toFixed(1)} قدم).`,
      });
    }
  }

  const slipsBeforeCutExceeded =
    !isCut && prog.slipsBeforeCut > 0 && slipsBeforeThisEvent >= prog.slipsBeforeCut;
  if (slipsBeforeCutExceeded) {
    findings.push({
      id: `${ev.id}_slips_before_cut`,
      entryId: ev.id,
      entryKind: 'slip_cut',
      timestamp: ev.timestamp,
      tour: ev.tour,
      actorName,
      severity: 'error',
      code: 'SLIPS_BEFORE_CUT_EXCEEDED',
      messageEn: `Slip performed without cut after ${slipsBeforeThisEvent} slips (limit: ${prog.slipsBeforeCut}).`,
      messageAr: `تم السحب بدون قص بعد ${slipsBeforeThisEvent} سحبات (الحد الأقصى قبل القص: ${prog.slipsBeforeCut}).`,
    });
  }

  return {
    timingStatus,
    lengthStatus,
    targetTonMiles: targetTm,
    actualTonMiles: actualTm,
    pctOfTarget,
    deltaTonMiles,
    slipsBeforeCutExceeded,
    severity: worstSeverity(findings.map((f) => f.severity)),
    findings,
  };
}

// ─── Operation Auditor ────────────────────────────────────────────────────────

export function auditOperationEntry(params: {
  op: OperationEntry;
  rig: Rig;
  reel: Reel;
  prevOp?: OperationEntry;
  prevDrillingOp?: OperationEntry;
  maxDrillDepthFt: number;
  isDuplicate: boolean;
}): OperationAuditResult {
  const { op, rig, reel, prevOp, prevDrillingOp, maxDrillDepthFt, isDuplicate } = params;
  const findings: AuditFinding[] = [];
  const actorName = op.createdByName || '—';
  const method: CalculationMethod = op.calculationMethod === 'nwd' ? 'nwd' : 'api_rp_9b';

  const isManual = op.operationType === 'custom' || op.inputMode === 'manual';
  const recalculatedTonMiles = isManual ? op.tonMiles : computeRecalcForMethod(op, method);
  const discrepancyTonMiles = op.tonMiles - recalculatedTonMiles;
  const tolerance = Math.max(0.05, Math.abs(recalculatedTonMiles) * 0.01);
  const hasDiscrepancy = !isManual && Math.abs(discrepancyTonMiles) > tolerance;

  if (isManual) {
    findings.push({
      id: `${op.id}_manual`,
      entryId: op.id,
      entryKind: 'operation',
      timestamp: op.timestamp,
      tour: op.tour,
      actorName,
      severity: 'info',
      code: 'MANUAL_ENTRY',
      messageEn: `Manual Ton-Mile entry (${op.tonMiles.toFixed(2)} TM) — verify supporting calculation.`,
      messageAr: `إدخال يدوي للطن-ميل (${op.tonMiles.toFixed(2)} TM) — يُنصح بمراجعة الحساب المرجعي.`,
    });
  } else if (hasDiscrepancy) {
    const sign = discrepancyTonMiles > 0 ? '+' : '';
    findings.push({
      id: `${op.id}_tm_diff`,
      entryId: op.id,
      entryKind: 'operation',
      timestamp: op.timestamp,
      tour: op.tour,
      actorName,
      severity: 'error',
      code: 'TON_MILE_MISMATCH',
      deltaTonMiles: discrepancyTonMiles,
      messageEn: `Recorded ${op.tonMiles.toFixed(2)} TM vs recalculated ${recalculatedTonMiles.toFixed(2)} TM (${sign}${discrepancyTonMiles.toFixed(2)} TM).`,
      messageAr: `فرق في الطن-ميل: المسجّل ${op.tonMiles.toFixed(2)} TM مقابل المحسوب ${recalculatedTonMiles.toFixed(2)} TM (${sign}${discrepancyTonMiles.toFixed(2)} TM).`,
    });
  }

  let apiRp9bTonMiles: number | undefined;
  let nwdTonMiles: number | undefined;
  let methodDiffTonMiles: number | undefined;

  if (!isManual && op.operationType !== 'jarring_fishing' && op.inputMode !== 'cycles') {
    apiRp9bTonMiles = method === 'api_rp_9b' ? recalculatedTonMiles : computeRecalcForMethod(op, 'api_rp_9b');
    nwdTonMiles = method === 'nwd' ? recalculatedTonMiles : computeRecalcForMethod(op, 'nwd');
    methodDiffTonMiles = nwdTonMiles - apiRp9bTonMiles;
  }

  // Overdue slip/cut check at end of operation
  if (
    reel.program.targetTonMilesPerCut > 0 &&
    op.tonMilesSinceLastCutAfter >= reel.program.targetTonMilesPerCut
  ) {
    const over = op.tonMilesSinceLastCutAfter - reel.program.targetTonMilesPerCut;
    findings.push({
      id: `${op.id}_cut_overdue`,
      entryId: op.id,
      entryKind: 'operation',
      timestamp: op.timestamp,
      tour: op.tour,
      actorName,
      severity: 'error',
      code: 'CUT_OVERDUE_DURING_OP',
      deltaTonMiles: over,
      messageEn: `Cut target exceeded after this operation (+${over.toFixed(1)} TM overdue).`,
      messageAr: `تجاوز حد القص بعد هذه العملية (+${over.toFixed(1)} TM مستحق للقص).`,
    });
  } else if (
    reel.program.targetTonMilesPerSlip > 0 &&
    op.tonMilesSinceLastSlipAfter >= reel.program.targetTonMilesPerSlip
  ) {
    const over = op.tonMilesSinceLastSlipAfter - reel.program.targetTonMilesPerSlip;
    findings.push({
      id: `${op.id}_slip_overdue`,
      entryId: op.id,
      entryKind: 'operation',
      timestamp: op.timestamp,
      tour: op.tour,
      actorName,
      severity: 'warning',
      code: 'SLIP_OVERDUE_DURING_OP',
      deltaTonMiles: over,
      messageEn: `Slip target exceeded after this operation (+${over.toFixed(1)} TM overdue).`,
      messageAr: `تجاوز حد السحب بعد هذه العملية (+${over.toFixed(1)} TM مستحق للسحب).`,
    });
  }

  if (isDuplicate) {
    findings.push({
      id: `${op.id}_dup`,
      entryId: op.id,
      entryKind: 'operation',
      timestamp: op.timestamp,
      tour: op.tour,
      actorName,
      severity: 'warning',
      code: 'DUPLICATE_OPERATION',
      messageEn: `Potential duplicate ${op.operationType} entry on ${op.timestamp.slice(0, 10)}.`,
      messageAr: `احتمال تكرار عملية (${op.operationType}) في نفس التاريخ والوردية.`,
    });
  }

  if (op.operationType === 'drilling') {
    if (prevDrillingOp && op.depthFromFt > prevDrillingOp.depthToFt + 50) {
      findings.push({
        id: `${op.id}_depth_gap`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'warning',
        code: 'DEPTH_GAP',
        messageEn: `Drilling depth gap: started at ${Math.round(op.depthFromFt)} ft after prior ${Math.round(prevDrillingOp.depthToFt)} ft.`,
        messageAr: `فجوة في عمق الحفر: بدأت من ${Math.round(op.depthFromFt)} قدم بعد ${Math.round(prevDrillingOp.depthToFt)} قدم.`,
      });
    }
    if (maxDrillDepthFt > 0 && op.depthToFt > 0 && op.depthToFt + 50 < maxDrillDepthFt) {
      findings.push({
        id: `${op.id}_depth_reg`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'warning',
        code: 'DEPTH_REGRESSION',
        messageEn: `Drilling depth (${Math.round(op.depthToFt)} ft) is shallower than prior max (${Math.round(maxDrillDepthFt)} ft).`,
        messageAr: `تراجع عمق الحفر (${Math.round(op.depthToFt)} قدم) مقارنة بأعمق حفر سابق (${Math.round(maxDrillDepthFt)} قدم).`,
      });
    }
  }

  if (prevOp) {
    const gapDays = (parseMs(op.timestamp) - parseMs(prevOp.timestamp)) / 86_400_000;
    if (gapDays > 3) {
      findings.push({
        id: `${op.id}_gap`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'info',
        code: 'LOG_GAP',
        messageEn: `${gapDays.toFixed(1)}-day gap since previous logged operation.`,
        messageAr: `انقطاع في التسجيل لمدة ${gapDays.toFixed(1)} يوم منذ العملية السابقة.`,
      });
    }
  }

  if (!isManual && op.inputMode !== 'cycles' && op.operationType !== 'jarring_fishing') {
    if (op.mudWeightPpg <= 0 || op.mudWeightPpg > 22) {
      findings.push({
        id: `${op.id}_mw`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'warning',
        code: 'ANOMALOUS_MUD_WEIGHT',
        messageEn: `Anomalous mud weight (${op.mudWeightPpg.toFixed(2)} ppg).`,
        messageAr: `وزن طين غير معتاد (${op.mudWeightPpg.toFixed(2)} ppg).`,
      });
    }

    if (
      rig.travelingBlockWeightLbs > 0 &&
      Math.abs(op.travelingBlockWeightLbs - rig.travelingBlockWeightLbs) > 500
    ) {
      findings.push({
        id: `${op.id}_block`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'warning',
        code: 'BLOCK_WEIGHT_MISMATCH',
        messageEn: `Block weight (${Math.round(op.travelingBlockWeightLbs)} lbs) differs from rig spec (${Math.round(rig.travelingBlockWeightLbs)} lbs).`,
        messageAr: `وزن البلوك (${Math.round(op.travelingBlockWeightLbs)} رطل) يختلف عن مواصفات الحفارة (${Math.round(rig.travelingBlockWeightLbs)} رطل).`,
      });
    }

    if (op.tonMiles === 0 && op.depthToFt > op.depthFromFt) {
      findings.push({
        id: `${op.id}_zero_tm`,
        entryId: op.id,
        entryKind: 'operation',
        timestamp: op.timestamp,
        tour: op.tour,
        actorName,
        severity: 'warning',
        code: 'ZERO_TON_MILE',
        messageEn: `Operation has depth advance (${Math.round(op.depthFromFt)}→${Math.round(op.depthToFt)} ft) but 0 TM.`,
        messageAr: `العملية تحتوي على تقدم في العمق (${Math.round(op.depthFromFt)}→${Math.round(op.depthToFt)} قدم) لكن الناتج 0 TM.`,
      });
    }
  }

  return {
    severity: worstSeverity(findings.map((f) => f.severity)),
    recalculatedTonMiles,
    recordedTonMiles: op.tonMiles,
    discrepancyTonMiles,
    hasDiscrepancy,
    apiRp9bTonMiles,
    nwdTonMiles,
    methodDiffTonMiles,
    findings,
  };
}

// ─── Full Reel Logbook Audit & Unified Timeline ───────────────────────────────

export function auditReelLogbook(params: {
  rig: Rig;
  reel: Reel;
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
}): LogbookAuditResult {
  const { rig, reel } = params;

  type RawItem =
    | { kind: 'operation'; index: number; ms: number; ts: string; op: OperationEntry }
    | { kind: 'slip_cut'; index: number; ms: number; ts: string; sc: SlipCutEvent };

  const raw: RawItem[] = [];
  params.operations.forEach((op, idx) => {
    if (op.reelId !== reel.id) return;
    raw.push({ kind: 'operation', index: idx, ms: parseMs(op.timestamp), ts: op.timestamp, op });
  });
  params.slipCuts.forEach((sc, idx) => {
    if (sc.reelId !== reel.id) return;
    raw.push({ kind: 'slip_cut', index: idx, ms: parseMs(sc.timestamp), ts: sc.timestamp, sc });
  });

  raw.sort((a, b) => {
    if (a.ms !== b.ms) return a.ms - b.ms;
    if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
    if (a.kind !== b.kind) return a.kind === 'operation' ? -1 : 1;
    return a.index - b.index;
  });

  const timelineChronological: UnifiedTimelineItem[] = [];
  const operationAudits: Record<string, OperationAuditResult> = {};
  const slipCutCompliances: Record<string, SlipCutComplianceResult> = {};
  const allFindings: AuditFinding[] = [];

  const seenOpKeys = new Set<string>();
  let prevOp: OperationEntry | undefined;
  let prevDrillingOp: OperationEntry | undefined;
  let maxDrillDepthFt = 0;
  let slipsSinceCutCounter = 0;

  let onTimeSlipCuts = 0;
  let earlySlipCuts = 0;
  let lateSlipCuts = 0;
  let totalOverdueTonMiles = 0;
  let calculationDiscrepancies = 0;
  let netTonMileDiscrepancy = 0;
  let depthOrGapWarnings = 0;

  for (const item of raw) {
    if (item.kind === 'operation') {
      const op = item.op;
      const key = `${op.timestamp.slice(0, 10)}|${op.tour}|${op.operationType}|${Math.round(op.depthFromFt)}|${Math.round(op.depthToFt)}`;
      const isDuplicate = seenOpKeys.has(key);
      seenOpKeys.add(key);

      const audit = auditOperationEntry({
        op,
        rig,
        reel,
        prevOp,
        prevDrillingOp,
        maxDrillDepthFt,
        isDuplicate,
      });

      operationAudits[op.id] = audit;
      allFindings.push(...audit.findings);

      if (audit.hasDiscrepancy) {
        calculationDiscrepancies += 1;
        netTonMileDiscrepancy += audit.discrepancyTonMiles;
      }
      if (
        audit.findings.some(
          (f) => f.code === 'DEPTH_GAP' || f.code === 'DEPTH_REGRESSION' || f.code === 'LOG_GAP',
        )
      ) {
        depthOrGapWarnings += 1;
      }

      prevOp = op;
      if (op.operationType === 'drilling') {
        prevDrillingOp = op;
        if (op.depthToFt > maxDrillDepthFt) maxDrillDepthFt = op.depthToFt;
      }

      timelineChronological.push({
        kind: 'operation',
        id: op.id,
        timestamp: op.timestamp,
        operation: op,
        audit,
      });
    } else {
      const sc = item.sc;
      const compliance = evaluateSlipCutCompliance(sc, reel, slipsSinceCutCounter);
      if (sc.action === 'slip') {
        slipsSinceCutCounter += 1;
      } else {
        slipsSinceCutCounter = 0;
      }

      slipCutCompliances[sc.id] = compliance;
      allFindings.push(...compliance.findings);

      if (compliance.timingStatus === 'on_time') onTimeSlipCuts += 1;
      else if (compliance.timingStatus === 'early') earlySlipCuts += 1;
      else {
        lateSlipCuts += 1;
        totalOverdueTonMiles += Math.max(0, compliance.deltaTonMiles);
      }

      timelineChronological.push({
        kind: 'slip_cut',
        id: sc.id,
        timestamp: sc.timestamp,
        slipCut: sc,
        compliance,
      });
    }
  }

  const totalSlipCuts = onTimeSlipCuts + earlySlipCuts + lateSlipCuts;
  const errorCount = allFindings.filter((f) => f.severity === 'error').length;
  const warningCount = allFindings.filter((f) => f.severity === 'warning').length;

  // Compliance score: 100% baseline minus weighted penalties for late/early slip-cuts & audit errors
  let score = 100;
  score -= lateSlipCuts * 12;
  score -= earlySlipCuts * 4;
  score -= calculationDiscrepancies * 8;
  score -= depthOrGapWarnings * 3;
  score -= allFindings.filter((f) => f.code === 'SLIPS_BEFORE_CUT_EXCEEDED').length * 10;
  const complianceScorePct = Math.max(0, Math.min(100, Math.round(score)));

  const timelineNewestFirst = [...timelineChronological].reverse();
  const findingsNewestFirst = [...allFindings].sort((a, b) =>
    a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0,
  );

  return {
    timelineChronological,
    timelineNewestFirst,
    operationAudits,
    slipCutCompliances,
    summary: {
      complianceScorePct,
      totalSlipCuts,
      onTimeSlipCuts,
      earlySlipCuts,
      lateSlipCuts,
      totalOverdueTonMiles,
      calculationDiscrepancies,
      netTonMileDiscrepancy,
      depthOrGapWarnings,
      totalFindings: findingsNewestFirst.length,
      errorCount,
      warningCount,
      findings: findingsNewestFirst,
    },
  };
}
