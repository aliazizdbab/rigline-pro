/**
 * RigLine Pro — Strict API RP 9B Ton-Mile Calculation Engine
 *
 * Canonical units: US Oilfield (ft, lb/ft, ppg, lbs, short ton-miles).
 * Zero external dependencies.
 *
 * Reference equations (API RP 9B, 14th Ed.):
 *  - Buoyancy Factor:    BF = max(0.01, 1 - MW / 65.5)
 *  - Buoyed Pipe Weight: Wm = Wdp * BF
 *  - Excess BHA Weight:  C  = sum(Leff_i * (W_i - Wdp) * BF)
 *  - Round Trip:         T_RT(D) = D*(Ls + D)*Wm / 10,560,000 + D*(M + 0.5*C) / 2,640,000
 *  - Drilling:           T_D = K_D * (T_RT(D2) - T_RT(D1)), K_D in {2, 3}
 *  - Coring:             T_C = 2 * (T_RT(D2) - T_RT(D1))
 *  - Setting Casing:     T_CSG = 0.5 * T_RT_casing(D)
 *  - Short/Wiper Trip:   T_ST = T_RT(D_deep) - T_RT(D_shallow)  [* 0.5 if one-way]
 *  - Cycle / Jarring:    T_cyc = N * 2 * Stroke * HookLoad / 10,560,000
 */

import { tonMilesToTonneKm } from './units';

// ─── API RP 9B Constants ──────────────────────────────────────────────────────

/** Nominal steel density in ppg (~7.85 g/cm³) used in API RP 9B buoyancy factor */
export const STEEL_DENSITY_PPG = 65.5;

/** 2,000 lb/short ton × 5,280 ft/mile */
export const API_RT_PIPE_DIVISOR = 10_560_000;

/** 10,560,000 / 4 (block travels 4D per round trip; excess BHA travels 2D = 0.5 × 4D) */
export const API_RT_BLOCK_DIVISOR = 2_640_000;

/** Default casing joint length in ft when not specified */
export const DEFAULT_CASING_JOINT_LENGTH_FT = 40;

// ─── Types ────────────────────────────────────────────────────────────────────

export type BhaSectionType = 'drill_pipe' | 'hwdp' | 'drill_collar' | 'tool';

export type OperationType =
  | 'round_trip'
  | 'drilling'
  | 'coring'
  | 'casing'
  | 'short_trip'
  | 'jarring_fishing'
  | 'custom';

export type CalculationInputMode = 'bha' | 'quick' | 'cycles' | 'manual';

export interface BhaSectionInput {
  id?: string;
  name?: string;
  type: BhaSectionType;
  lengthFt: number;
  weightPerFtLbs?: number;
  totalWeightLbs?: number;
}

export interface StringWeightsParams {
  depthFt: number;
  drillPipeWeightLbFt: number;
  mudWeightPpg: number;
  buoyancyFactorOverride?: number;
  /** Sections ordered bottom-up (index 0 = closest to bit, last = closest to drill pipe/surface). */
  sections: BhaSectionInput[];
}

export interface SectionWeightBreakdown {
  type: BhaSectionType;
  name?: string;
  nominalLengthFt: number;
  effectiveLengthFt: number;
  airWeightLbs: number;
  excessAirWeightLbs: number;
  excessBuoyedWeightLbs: number;
}

export interface StringWeightsResult {
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  totalBhaLengthFt: number;
  effectiveBhaLengthFt: number;
  wasBhaCappedByDepth: boolean;
  excessBhaWeightLbs: number;
  totalAirStringWeightLbs: number;
  totalBuoyedStringWeightLbs: number;
  sectionBreakdowns: SectionWeightBreakdown[];
}

export interface RoundTripParams {
  depthFt: number;
  standLengthFt: number;
  buoyedPipeWeightLbFt: number;
  travelingBlockWeightLbs: number;
  excessBhaWeightLbs?: number;
  isOneWay?: boolean;
}

export interface DepthIntervalBaseParams {
  depthFromFt: number;
  depthToFt: number;
  standLengthFt: number;
  drillPipeWeightLbFt: number;
  mudWeightPpg: number;
  travelingBlockWeightLbs: number;
  buoyancyFactorOverride?: number;
  bhaSections?: BhaSectionInput[];
  excessBhaWeightLbs?: number;
}

export interface DrillingParams extends DepthIntervalBaseParams {
  /** API RP 9B drilling factor: 3 (standard) or 2 (light drilling / reaming). Default 3. */
  drillingFactor?: number;
}

export interface DrillingResult {
  tonMiles: number;
  rtAtStart: number;
  rtAtEnd: number;
  drillingFactor: 2 | 3;
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  excessBhaWeightLbs: number;
  formulaBreakdown: string;
  warnings: string[];
}

export interface CoringParams extends DepthIntervalBaseParams {}

export interface CoringResult {
  tonMiles: number;
  rtAtStart: number;
  rtAtEnd: number;
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  excessBhaWeightLbs: number;
  formulaBreakdown: string;
  warnings: string[];
}

export interface CasingParams {
  depthFt: number;
  casingWeightLbFt: number;
  jointLengthFt?: number;
  mudWeightPpg: number;
  travelingBlockWeightLbs: number;
  buoyancyFactorOverride?: number;
  /** Optional excess buoyed weight (lbs) for combo / tapered casing strings; default 0. */
  excessWeightLbs?: number;
  bhaSections?: BhaSectionInput[];
}

export interface CasingResult {
  tonMiles: number;
  fullRoundTripEquivalent: number;
  buoyancyFactor: number;
  buoyedCasingWeightLbFt: number;
  excessWeightLbs: number;
  formulaBreakdown: string;
  warnings: string[];
}

export interface ShortTripParams extends DepthIntervalBaseParams {
  isOneWay?: boolean;
}

export interface ShortTripResult {
  tonMiles: number;
  rtAtShallow: number;
  rtAtDeep: number;
  shallowDepthFt: number;
  deepDepthFt: number;
  isOneWay: boolean;
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  excessBhaWeightLbs: number;
  formulaBreakdown: string;
  warnings: string[];
}

export interface CycleWorkParams {
  cycleCount: number;
  strokeLengthFt: number;
  hookLoadLbs: number;
}

export interface OperationCalculationInput {
  operationType: OperationType;
  inputMode?: CalculationInputMode;
  isOneWay?: boolean;
  depthFromFt?: number;
  depthToFt?: number;
  standLengthFt?: number;
  mudWeightPpg?: number;
  buoyancyFactorOverride?: number;
  drillPipeWeightLbFt?: number;
  travelingBlockWeightLbs?: number;
  bhaSections?: BhaSectionInput[];
  excessBhaWeightLbs?: number;
  drillingFactor?: number;
  cycleCount?: number;
  strokeLengthFt?: number;
  hookLoadLbs?: number;
  manualTonMiles?: number;
}

export interface OperationCalculationResult {
  tonMiles: number;
  tonneKm: number;
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  excessBhaWeightLbs: number;
  rtAtStart?: number;
  rtAtEnd?: number;
  formulaBreakdown: string;
  warnings: string[];
}

// ─── Helper Formatting ────────────────────────────────────────────────────────

function fmt(n: number, decimals = 2): string {
  return Number.isFinite(n) ? n.toFixed(decimals) : '0.00';
}

function resolveBuoyancyFactor(mudWeightPpg: number, override?: number): number {
  if (override !== undefined && Number.isFinite(override)) {
    return Math.max(0.01, override);
  }
  return calcBuoyancyFactor(mudWeightPpg);
}

// ─── Core API RP 9B Calculations ──────────────────────────────────────────────

/**
 * API RP 9B Buoyancy Factor for steel drill string in drilling fluid:
 * BF = max(0.01, 1 - mudWeightPpg / 65.5)
 */
export function calcBuoyancyFactor(mudWeightPpg: number): number {
  const safeMw = Number.isFinite(mudWeightPpg) ? Math.max(0, mudWeightPpg) : 0;
  return Math.max(0.01, 1 - safeMw / STEEL_DENSITY_PPG);
}

/**
 * Computes buoyed drill pipe linear weight (Wm), effective BHA length in hole,
 * and excess buoyed BHA weight (C) for multi-section strings.
 *
 * Sections are processed bottom-up (from bit to surface). When depthFt < totalBhaLengthFt,
 * upper sections are capped/pro-rated cleanly so C is never overestimated in shallow holes.
 */
export function calcStringWeights(params: StringWeightsParams): StringWeightsResult {
  const depthFt = Math.max(0, Number.isFinite(params.depthFt) ? params.depthFt : 0);
  const wdp = Math.max(
    0,
    Number.isFinite(params.drillPipeWeightLbFt) ? params.drillPipeWeightLbFt : 0,
  );
  const bf = resolveBuoyancyFactor(params.mudWeightPpg, params.buoyancyFactorOverride);
  const buoyedPipeWeightLbFt = wdp * bf;

  let totalBhaLengthFt = 0;
  let remainingDepthFt = depthFt;
  let effectiveBhaLengthFt = 0;
  let excessAirTotalLbs = 0;
  let excessBuoyedTotalLbs = 0;
  const sectionBreakdowns: SectionWeightBreakdown[] = [];

  for (const section of params.sections ?? []) {
    const nominalLen = Math.max(
      0,
      Number.isFinite(section.lengthFt) ? section.lengthFt : 0,
    );
    totalBhaLengthFt += nominalLen;

    const effectiveLen = Math.min(nominalLen, Math.max(0, remainingDepthFt));
    remainingDepthFt = Math.max(0, remainingDepthFt - effectiveLen);
    effectiveBhaLengthFt += effectiveLen;

    let airWeightLbs = 0;
    const hasFixedTotal =
      section.totalWeightLbs !== undefined && Number.isFinite(section.totalWeightLbs);

    if (hasFixedTotal) {
      const fixedTotal = Math.max(0, section.totalWeightLbs!);
      if (nominalLen > 0) {
        // Pro-rate linearly if section is only partially in the hole
        airWeightLbs = fixedTotal * (effectiveLen / nominalLen);
      } else {
        // Zero-length lumped tool weight at bit: included whenever bit is in hole
        airWeightLbs = depthFt > 0 ? fixedTotal : 0;
      }
    } else {
      const wPerFt =
        section.weightPerFtLbs !== undefined && Number.isFinite(section.weightPerFtLbs)
          ? Math.max(0, section.weightPerFtLbs)
          : wdp;
      airWeightLbs = effectiveLen * wPerFt;
    }

    const displacedPipeAirLbs = effectiveLen * wdp;
    const excessAirWeightLbs = airWeightLbs - displacedPipeAirLbs;
    const excessBuoyedWeightLbs = excessAirWeightLbs * bf;

    excessAirTotalLbs += excessAirWeightLbs;
    excessBuoyedTotalLbs += excessBuoyedWeightLbs;

    sectionBreakdowns.push({
      type: section.type,
      name: section.name,
      nominalLengthFt: nominalLen,
      effectiveLengthFt: effectiveLen,
      airWeightLbs,
      excessAirWeightLbs,
      excessBuoyedWeightLbs,
    });
  }

  const wasBhaCappedByDepth = totalBhaLengthFt > depthFt && totalBhaLengthFt > 0;
  const totalAirStringWeightLbs = Math.max(0, depthFt * wdp + excessAirTotalLbs);
  const totalBuoyedStringWeightLbs = totalAirStringWeightLbs * bf;

  return {
    buoyancyFactor: bf,
    buoyedPipeWeightLbFt,
    totalBhaLengthFt,
    effectiveBhaLengthFt,
    wasBhaCappedByDepth,
    excessBhaWeightLbs: excessBuoyedTotalLbs,
    totalAirStringWeightLbs,
    totalBuoyedStringWeightLbs,
    sectionBreakdowns,
  };
}

/**
 * Exact API RP 9B Round-Trip Ton-Miles equation:
 *
 *   T_RT(D) = [D * (Ls + D) * Wm] / 10,560,000 + [D * (M + 0.5 * C)] / 2,640,000
 *
 * Multiplies by 0.5 when isOneWay is true (POOH-only or RIH-only).
 */
export function calcRoundTripTonMiles(params: RoundTripParams): number {
  const D = Math.max(0, Number.isFinite(params.depthFt) ? params.depthFt : 0);
  if (D === 0) return 0;

  const Ls = Math.max(0, Number.isFinite(params.standLengthFt) ? params.standLengthFt : 0);
  const Wm = Math.max(
    0,
    Number.isFinite(params.buoyedPipeWeightLbFt) ? params.buoyedPipeWeightLbFt : 0,
  );
  const M = Math.max(
    0,
    Number.isFinite(params.travelingBlockWeightLbs) ? params.travelingBlockWeightLbs : 0,
  );
  const C = Number.isFinite(params.excessBhaWeightLbs ?? 0)
    ? (params.excessBhaWeightLbs ?? 0)
    : 0;

  const pipeTerm = (D * (Ls + D) * Wm) / API_RT_PIPE_DIVISOR;
  const blockAndBhaTerm = (D * (M + 0.5 * C)) / API_RT_BLOCK_DIVISOR;
  const fullRoundTrip = Math.max(0, pipeTerm + blockAndBhaTerm);

  return params.isOneWay ? fullRoundTrip * 0.5 : fullRoundTrip;
}

/**
 * Helper to resolve string weights at a given depth from either BHA sections or direct C.
 */
function resolveWeightsAtDepth(
  depthFt: number,
  params: {
    drillPipeWeightLbFt: number;
    mudWeightPpg: number;
    buoyancyFactorOverride?: number;
    bhaSections?: BhaSectionInput[];
    excessBhaWeightLbs?: number;
  },
): {
  buoyancyFactor: number;
  buoyedPipeWeightLbFt: number;
  excessBhaWeightLbs: number;
  wasBhaCappedByDepth: boolean;
} {
  if (params.bhaSections && params.bhaSections.length > 0) {
    const sw = calcStringWeights({
      depthFt,
      drillPipeWeightLbFt: params.drillPipeWeightLbFt,
      mudWeightPpg: params.mudWeightPpg,
      buoyancyFactorOverride: params.buoyancyFactorOverride,
      sections: params.bhaSections,
    });
    return {
      buoyancyFactor: sw.buoyancyFactor,
      buoyedPipeWeightLbFt: sw.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: sw.excessBhaWeightLbs,
      wasBhaCappedByDepth: sw.wasBhaCappedByDepth,
    };
  }

  const bf = resolveBuoyancyFactor(params.mudWeightPpg, params.buoyancyFactorOverride);
  const wdp = Math.max(0, params.drillPipeWeightLbFt);
  return {
    buoyancyFactor: bf,
    buoyedPipeWeightLbFt: wdp * bf,
    excessBhaWeightLbs: params.excessBhaWeightLbs ?? 0,
    wasBhaCappedByDepth: false,
  };
}

/**
 * API RP 9B Drilling Ton-Miles:
 *   T_D = K_D * (T_RT(D2) - T_RT(D1)),  K_D in {2, 3} (default 3)
 * Returns 0 if D2 <= D1.
 */
export function calcDrillingTonMiles(params: DrillingParams): DrillingResult {
  const warnings: string[] = [];
  const kd: 2 | 3 = params.drillingFactor === 2 ? 2 : 3;
  const d1 = Math.max(0, Number.isFinite(params.depthFromFt) ? params.depthFromFt : 0);
  const d2 = Math.max(0, Number.isFinite(params.depthToFt) ? params.depthToFt : 0);

  const w1 = resolveWeightsAtDepth(d1, params);
  const w2 = resolveWeightsAtDepth(d2, params);

  const rtAtStart = calcRoundTripTonMiles({
    depthFt: d1,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: w1.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: w1.excessBhaWeightLbs,
  });

  const rtAtEnd = calcRoundTripTonMiles({
    depthFt: d2,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: w2.excessBhaWeightLbs,
  });

  if (w1.wasBhaCappedByDepth || w2.wasBhaCappedByDepth) {
    warnings.push(
      'Depth is shallower than total BHA length; excess BHA weight (C) was pro-rated bottom-up to active hole depth.',
    );
  }

  if (d2 <= d1) {
    warnings.push(
      `Drilling ending depth (${fmt(d2, 0)} ft) must exceed starting depth (${fmt(d1, 0)} ft); returned 0 TM.`,
    );
    return {
      tonMiles: 0,
      rtAtStart,
      rtAtEnd,
      drillingFactor: kd,
      buoyancyFactor: w2.buoyancyFactor,
      buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: w2.excessBhaWeightLbs,
      formulaBreakdown: `T_D = ${kd} × (T_RT(${fmt(d2, 0)}) - T_RT(${fmt(d1, 0)})) = 0.00 TM (D2 <= D1)`,
      warnings,
    };
  }

  const tonMiles = Math.max(0, kd * (rtAtEnd - rtAtStart));

  return {
    tonMiles,
    rtAtStart,
    rtAtEnd,
    drillingFactor: kd,
    buoyancyFactor: w2.buoyancyFactor,
    buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
    excessBhaWeightLbs: w2.excessBhaWeightLbs,
    formulaBreakdown: `T_D = ${kd} × (T_RT(${fmt(d2, 0)} ft) - T_RT(${fmt(d1, 0)} ft)) = ${kd} × (${fmt(rtAtEnd)} - ${fmt(rtAtStart)}) = ${fmt(tonMiles)} TM`,
    warnings,
  };
}

/**
 * API RP 9B Coring Ton-Miles:
 *   T_C = 2 * (T_RT(D2) - T_RT(D1))
 * Returns 0 if D2 <= D1.
 */
export function calcCoringTonMiles(params: CoringParams): CoringResult {
  const warnings: string[] = [];
  const d1 = Math.max(0, Number.isFinite(params.depthFromFt) ? params.depthFromFt : 0);
  const d2 = Math.max(0, Number.isFinite(params.depthToFt) ? params.depthToFt : 0);

  const w1 = resolveWeightsAtDepth(d1, params);
  const w2 = resolveWeightsAtDepth(d2, params);

  const rtAtStart = calcRoundTripTonMiles({
    depthFt: d1,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: w1.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: w1.excessBhaWeightLbs,
  });

  const rtAtEnd = calcRoundTripTonMiles({
    depthFt: d2,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: w2.excessBhaWeightLbs,
  });

  if (w1.wasBhaCappedByDepth || w2.wasBhaCappedByDepth) {
    warnings.push(
      'Depth is shallower than total BHA length; excess BHA weight (C) was pro-rated bottom-up to active hole depth.',
    );
  }

  if (d2 <= d1) {
    warnings.push(
      `Coring ending depth (${fmt(d2, 0)} ft) must exceed starting depth (${fmt(d1, 0)} ft); returned 0 TM.`,
    );
    return {
      tonMiles: 0,
      rtAtStart,
      rtAtEnd,
      buoyancyFactor: w2.buoyancyFactor,
      buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: w2.excessBhaWeightLbs,
      formulaBreakdown: `T_C = 2 × (T_RT(${fmt(d2, 0)}) - T_RT(${fmt(d1, 0)})) = 0.00 TM (D2 <= D1)`,
      warnings,
    };
  }

  const tonMiles = Math.max(0, 2 * (rtAtEnd - rtAtStart));

  return {
    tonMiles,
    rtAtStart,
    rtAtEnd,
    buoyancyFactor: w2.buoyancyFactor,
    buoyedPipeWeightLbFt: w2.buoyedPipeWeightLbFt,
    excessBhaWeightLbs: w2.excessBhaWeightLbs,
    formulaBreakdown: `T_C = 2 × (T_RT(${fmt(d2, 0)} ft) - T_RT(${fmt(d1, 0)} ft)) = 2 × (${fmt(rtAtEnd)} - ${fmt(rtAtStart)}) = ${fmt(tonMiles)} TM`,
    warnings,
  };
}

/**
 * API RP 9B Setting Casing Ton-Miles:
 *   T_CSG = 0.5 * T_RT_casing(D)
 * Uses casing nominal weight, casing joint length (default 40 ft), and C = 0 (or optional combo-casing excess).
 */
export function calcCasingTonMiles(params: CasingParams): CasingResult {
  const warnings: string[] = [];
  const depthFt = Math.max(0, Number.isFinite(params.depthFt) ? params.depthFt : 0);
  const jointLen =
    params.jointLengthFt !== undefined && Number.isFinite(params.jointLengthFt)
      ? Math.max(0, params.jointLengthFt)
      : DEFAULT_CASING_JOINT_LENGTH_FT;

  let bf: number;
  let buoyedCasingWeightLbFt: number;
  let excessWeightLbs: number;

  if (params.bhaSections && params.bhaSections.length > 0) {
    const sw = calcStringWeights({
      depthFt,
      drillPipeWeightLbFt: params.casingWeightLbFt,
      mudWeightPpg: params.mudWeightPpg,
      buoyancyFactorOverride: params.buoyancyFactorOverride,
      sections: params.bhaSections,
    });
    bf = sw.buoyancyFactor;
    buoyedCasingWeightLbFt = sw.buoyedPipeWeightLbFt;
    excessWeightLbs = sw.excessBhaWeightLbs;
    if (sw.wasBhaCappedByDepth) {
      warnings.push('Combo casing section length exceeded setting depth and was capped to setting depth.');
    }
  } else {
    bf = resolveBuoyancyFactor(params.mudWeightPpg, params.buoyancyFactorOverride);
    buoyedCasingWeightLbFt = Math.max(0, params.casingWeightLbFt) * bf;
    excessWeightLbs = params.excessWeightLbs ?? 0;
  }

  const fullRoundTripEquivalent = calcRoundTripTonMiles({
    depthFt,
    standLengthFt: jointLen,
    buoyedPipeWeightLbFt: buoyedCasingWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: excessWeightLbs,
    isOneWay: false,
  });

  const tonMiles = fullRoundTripEquivalent * 0.5;

  return {
    tonMiles,
    fullRoundTripEquivalent,
    buoyancyFactor: bf,
    buoyedCasingWeightLbFt,
    excessWeightLbs,
    formulaBreakdown: `T_CSG = 0.5 × T_RT_casing(${fmt(depthFt, 0)} ft, L_j=${fmt(jointLen, 1)} ft, W_cm=${fmt(buoyedCasingWeightLbFt, 2)} lb/ft) = 0.5 × ${fmt(fullRoundTripEquivalent)} = ${fmt(tonMiles)} TM`,
    warnings,
  };
}

/**
 * API RP 9B Short Trip / Wiper Trip Ton-Miles:
 *   T_ST = T_RT(D_deep) - T_RT(D_shallow)   (× 0.5 if isOneWay)
 *
 * Accepts depths in either order (e.g. pulling from 12,000 ft up to 8,000 ft, or 8,000 -> 12,000 ft).
 */
export function calcShortTripTonMiles(params: ShortTripParams): ShortTripResult {
  const warnings: string[] = [];
  const dA = Math.max(0, Number.isFinite(params.depthFromFt) ? params.depthFromFt : 0);
  const dB = Math.max(0, Number.isFinite(params.depthToFt) ? params.depthToFt : 0);
  const shallowDepthFt = Math.min(dA, dB);
  const deepDepthFt = Math.max(dA, dB);
  const isOneWay = Boolean(params.isOneWay);

  const wShallow = resolveWeightsAtDepth(shallowDepthFt, params);
  const wDeep = resolveWeightsAtDepth(deepDepthFt, params);

  const rtAtShallow = calcRoundTripTonMiles({
    depthFt: shallowDepthFt,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: wShallow.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: wShallow.excessBhaWeightLbs,
  });

  const rtAtDeep = calcRoundTripTonMiles({
    depthFt: deepDepthFt,
    standLengthFt: params.standLengthFt,
    buoyedPipeWeightLbFt: wDeep.buoyedPipeWeightLbFt,
    travelingBlockWeightLbs: params.travelingBlockWeightLbs,
    excessBhaWeightLbs: wDeep.excessBhaWeightLbs,
  });

  if (wShallow.wasBhaCappedByDepth || wDeep.wasBhaCappedByDepth) {
    warnings.push(
      'Short trip depth enters the BHA zone; excess BHA weight (C) was pro-rated bottom-up to each endpoint depth.',
    );
  }

  const fullShortTrip = Math.max(0, rtAtDeep - rtAtShallow);
  const tonMiles = isOneWay ? fullShortTrip * 0.5 : fullShortTrip;
  const multiplierLabel = isOneWay ? '0.5 × ' : '';

  return {
    tonMiles,
    rtAtShallow,
    rtAtDeep,
    shallowDepthFt,
    deepDepthFt,
    isOneWay,
    buoyancyFactor: wDeep.buoyancyFactor,
    buoyedPipeWeightLbFt: wDeep.buoyedPipeWeightLbFt,
    excessBhaWeightLbs: wDeep.excessBhaWeightLbs,
    formulaBreakdown: `T_ST = ${multiplierLabel}(T_RT(${fmt(deepDepthFt, 0)} ft) - T_RT(${fmt(shallowDepthFt, 0)} ft)) = ${multiplierLabel}(${fmt(rtAtDeep)} - ${fmt(rtAtShallow)}) = ${fmt(tonMiles)} TM`,
    warnings,
  };
}

/**
 * Cycle / Stroke Work Ton-Miles (jarring, fishing, working stuck pipe, back-reaming cycles):
 *   T_cycles = (N × 2 × Stroke × HookLoad) / 10,560,000
 */
export function calcCycleWorkTonMiles(params: CycleWorkParams): number {
  const n = Math.max(0, Number.isFinite(params.cycleCount) ? params.cycleCount : 0);
  const stroke = Math.max(
    0,
    Number.isFinite(params.strokeLengthFt) ? params.strokeLengthFt : 0,
  );
  const load = Math.max(
    0,
    Number.isFinite(params.hookLoadLbs) ? params.hookLoadLbs : 0,
  );
  return (n * 2 * stroke * load) / API_RT_PIPE_DIVISOR;
}

// ─── Unified Operation Calculator ─────────────────────────────────────────────

/**
 * Unified API RP 9B ton-mile calculator across all operation types and input modes.
 */
export function calculateOperationTonMiles(
  input: OperationCalculationInput,
): OperationCalculationResult {
  const warnings: string[] = [];
  const mudWeightPpg = Math.max(0, input.mudWeightPpg ?? 0);
  const drillPipeWeightLbFt = Math.max(0, input.drillPipeWeightLbFt ?? 0);
  const standLengthFt = Math.max(0, input.standLengthFt ?? 90);
  const travelingBlockWeightLbs = Math.max(0, input.travelingBlockWeightLbs ?? 0);

  if (mudWeightPpg > 22) {
    warnings.push(`High mud weight (${fmt(mudWeightPpg, 2)} ppg) entered — verify units.`);
  }

  // 1. Custom / Manual Ton-Miles Entry
  if (input.operationType === 'custom' || input.inputMode === 'manual') {
    const bf = resolveBuoyancyFactor(mudWeightPpg, input.buoyancyFactorOverride);
    const wm = drillPipeWeightLbFt * bf;
    const tonMiles = Math.max(
      0,
      Number.isFinite(input.manualTonMiles ?? 0) ? (input.manualTonMiles ?? 0) : 0,
    );
    return {
      tonMiles,
      tonneKm: tonMilesToTonneKm(tonMiles),
      buoyancyFactor: bf,
      buoyedPipeWeightLbFt: wm,
      excessBhaWeightLbs: input.excessBhaWeightLbs ?? 0,
      formulaBreakdown: `Manual entry = ${fmt(tonMiles)} TM`,
      warnings,
    };
  }

  // 2. Jarring / Fishing / Stuck-Pipe Cycles
  if (input.operationType === 'jarring_fishing' || input.inputMode === 'cycles') {
    const bf = resolveBuoyancyFactor(mudWeightPpg, input.buoyancyFactorOverride);
    const wm = drillPipeWeightLbFt * bf;
    const cycleCount = Math.max(0, input.cycleCount ?? 0);
    const strokeLengthFt = Math.max(0, input.strokeLengthFt ?? 0);
    const hookLoadLbs = Math.max(0, input.hookLoadLbs ?? 0);

    if (cycleCount === 0 || strokeLengthFt === 0 || hookLoadLbs === 0) {
      warnings.push('Cycle count, stroke length, and hook load must all be > 0 for cycle work.');
    }

    const tonMiles = calcCycleWorkTonMiles({ cycleCount, strokeLengthFt, hookLoadLbs });
    return {
      tonMiles,
      tonneKm: tonMilesToTonneKm(tonMiles),
      buoyancyFactor: bf,
      buoyedPipeWeightLbFt: wm,
      excessBhaWeightLbs: input.excessBhaWeightLbs ?? 0,
      formulaBreakdown: `T_cycles = (${fmt(cycleCount, 0)} × 2 × ${fmt(strokeLengthFt, 1)} ft × ${fmt(hookLoadLbs, 0)} lbs) / 10,560,000 = ${fmt(tonMiles)} TM`,
      warnings,
    };
  }

  // Filter BHA usage: only use bhaSections when mode is 'bha' (or unspecified with sections provided)
  const useBhaSections =
    input.inputMode !== 'quick' &&
    Array.isArray(input.bhaSections) &&
    input.bhaSections.length > 0;
  const activeSections = useBhaSections ? input.bhaSections : undefined;

  // 3. Round Trip (full or one-way POOH / RIH)
  if (input.operationType === 'round_trip') {
    const rawTo = Math.max(0, input.depthToFt ?? 0);
    const rawFrom = Math.max(0, input.depthFromFt ?? 0);
    const depthFt = rawTo > 0 ? rawTo : rawFrom;
    const isOneWay = Boolean(input.isOneWay);

    const weights = resolveWeightsAtDepth(depthFt, {
      drillPipeWeightLbFt,
      mudWeightPpg,
      buoyancyFactorOverride: input.buoyancyFactorOverride,
      bhaSections: activeSections,
      excessBhaWeightLbs: input.excessBhaWeightLbs,
    });

    if (weights.wasBhaCappedByDepth) {
      warnings.push(
        'Well depth is shallower than total BHA length; excess BHA weight (C) was pro-rated bottom-up to well depth.',
      );
    }
    if (travelingBlockWeightLbs === 0) {
      warnings.push('Traveling block weight (M) is 0 lbs — check rig specifications.');
    }

    const rtFull = calcRoundTripTonMiles({
      depthFt,
      standLengthFt,
      buoyedPipeWeightLbFt: weights.buoyedPipeWeightLbFt,
      travelingBlockWeightLbs,
      excessBhaWeightLbs: weights.excessBhaWeightLbs,
      isOneWay: false,
    });
    const tonMiles = isOneWay ? rtFull * 0.5 : rtFull;
    const prefix = isOneWay ? '0.5 × ' : '';

    return {
      tonMiles,
      tonneKm: tonMilesToTonneKm(tonMiles),
      buoyancyFactor: weights.buoyancyFactor,
      buoyedPipeWeightLbFt: weights.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: weights.excessBhaWeightLbs,
      rtAtEnd: rtFull,
      formulaBreakdown:
        `T_RT = ${prefix}[${fmt(depthFt, 0)}×(${fmt(standLengthFt, 1)}+${fmt(depthFt, 0)})×${fmt(weights.buoyedPipeWeightLbFt, 3)} / 10,560,000` +
        ` + ${fmt(depthFt, 0)}×(${fmt(travelingBlockWeightLbs, 0)}+0.5×${fmt(weights.excessBhaWeightLbs, 1)}) / 2,640,000] = ${fmt(tonMiles)} TM`,
      warnings,
    };
  }

  // 4. Drilling
  if (input.operationType === 'drilling') {
    const res = calcDrillingTonMiles({
      depthFromFt: input.depthFromFt ?? 0,
      depthToFt: input.depthToFt ?? 0,
      standLengthFt,
      drillPipeWeightLbFt,
      mudWeightPpg,
      travelingBlockWeightLbs,
      buoyancyFactorOverride: input.buoyancyFactorOverride,
      bhaSections: activeSections,
      excessBhaWeightLbs: input.excessBhaWeightLbs,
      drillingFactor: input.drillingFactor ?? 3,
    });
    return {
      tonMiles: res.tonMiles,
      tonneKm: tonMilesToTonneKm(res.tonMiles),
      buoyancyFactor: res.buoyancyFactor,
      buoyedPipeWeightLbFt: res.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: res.excessBhaWeightLbs,
      rtAtStart: res.rtAtStart,
      rtAtEnd: res.rtAtEnd,
      formulaBreakdown: res.formulaBreakdown,
      warnings: [...warnings, ...res.warnings],
    };
  }

  // 5. Coring
  if (input.operationType === 'coring') {
    const res = calcCoringTonMiles({
      depthFromFt: input.depthFromFt ?? 0,
      depthToFt: input.depthToFt ?? 0,
      standLengthFt,
      drillPipeWeightLbFt,
      mudWeightPpg,
      travelingBlockWeightLbs,
      buoyancyFactorOverride: input.buoyancyFactorOverride,
      bhaSections: activeSections,
      excessBhaWeightLbs: input.excessBhaWeightLbs,
    });
    return {
      tonMiles: res.tonMiles,
      tonneKm: tonMilesToTonneKm(res.tonMiles),
      buoyancyFactor: res.buoyancyFactor,
      buoyedPipeWeightLbFt: res.buoyedPipeWeightLbFt,
      excessBhaWeightLbs: res.excessBhaWeightLbs,
      rtAtStart: res.rtAtStart,
      rtAtEnd: res.rtAtEnd,
      formulaBreakdown: res.formulaBreakdown,
      warnings: [...warnings, ...res.warnings],
    };
  }

  // 6. Casing
  if (input.operationType === 'casing') {
    const depthFt = Math.max(0, input.depthToFt ?? 0);
    if ((input.depthFromFt ?? 0) > 0) {
      warnings.push(
        'API RP 9B casing calculation assumes running from surface (0 ft) to setting depth.',
      );
    }
    const res = calcCasingTonMiles({
      depthFt,
      casingWeightLbFt: drillPipeWeightLbFt,
      jointLengthFt: input.standLengthFt ?? DEFAULT_CASING_JOINT_LENGTH_FT,
      mudWeightPpg,
      travelingBlockWeightLbs,
      buoyancyFactorOverride: input.buoyancyFactorOverride,
      excessWeightLbs: input.excessBhaWeightLbs ?? 0,
      bhaSections: activeSections,
    });
    return {
      tonMiles: res.tonMiles,
      tonneKm: tonMilesToTonneKm(res.tonMiles),
      buoyancyFactor: res.buoyancyFactor,
      buoyedPipeWeightLbFt: res.buoyedCasingWeightLbFt,
      excessBhaWeightLbs: res.excessWeightLbs,
      rtAtEnd: res.fullRoundTripEquivalent,
      formulaBreakdown: res.formulaBreakdown,
      warnings: [...warnings, ...res.warnings],
    };
  }

  // 7. Short Trip / Wiper Trip
  const res = calcShortTripTonMiles({
    depthFromFt: input.depthFromFt ?? 0,
    depthToFt: input.depthToFt ?? 0,
    standLengthFt,
    drillPipeWeightLbFt,
    mudWeightPpg,
    travelingBlockWeightLbs,
    buoyancyFactorOverride: input.buoyancyFactorOverride,
    bhaSections: activeSections,
    excessBhaWeightLbs: input.excessBhaWeightLbs,
    isOneWay: input.isOneWay,
  });

  return {
    tonMiles: res.tonMiles,
    tonneKm: tonMilesToTonneKm(res.tonMiles),
    buoyancyFactor: res.buoyancyFactor,
    buoyedPipeWeightLbFt: res.buoyedPipeWeightLbFt,
    excessBhaWeightLbs: res.excessBhaWeightLbs,
    rtAtStart: res.rtAtShallow,
    rtAtEnd: res.rtAtDeep,
    formulaBreakdown: res.formulaBreakdown,
    warnings: [...warnings, ...res.warnings],
  };
}
