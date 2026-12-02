/**
 * RigLine Pro — API RP 9B / API Spec 9A Wire Rope & Slip-and-Cut Reference Tables
 *
 * Includes:
 *  - Standard 6x19 / 6x25 IWRC rotary drilling line specifications (1" through 2")
 *  - Nominal breaking strength (EIPS & EEIPS in short tons) and nominal weight (lb/ft)
 *  - API RP 9B service goal curves (Ton-Miles per foot cut) across Safety Factors 3.0–5.0
 *  - Derrick height cut-off length guidelines & derrick height service adjustment factors
 *  - Drawworks drum circumference & integer-lap avoidance algorithm (±0.15 laps)
 *  - Block reeving efficiency & fast-line Design Factor check
 */

import { LBS_PER_SHORT_TON } from './units';

// ─── Types ────────────────────────────────────────────────────────────────────

export type ApiSafetyFactorPoint = 3.0 | 3.5 | 4.0 | 4.5 | 5.0;

export interface WireRopeSpec {
  label: string;
  diameterIn: number;
  nominalDiameterMm: number;
  weightLbFt: number;
  /** Minimum breaking force for 6x19 class EIPS IWRC in short tons (2,000 lbs) */
  breakingStrengthEipsTons: number;
  /** Minimum breaking force for 6x19 class EEIPS IWRC in short tons (2,000 lbs) */
  breakingStrengthEeipsTons: number;
  /** API RP 9B reference Ton-Miles per foot cut (137–147 ft derrick baseline, EIPS IWRC) */
  tonMilesPerFtBySafetyFactor: Record<ApiSafetyFactorPoint, number>;
}

export interface DerrickCutOffGuideline {
  id: string;
  label: string;
  minHeightFt: number;
  maxHeightFt: number | null;
  minCutFt: number;
  maxCutFt: number;
  defaultCutFt: number;
  /** Adjustment multiplier on reference TM/ft curve based on derrick height bending ratio */
  serviceFactor: number;
}

export interface DrumLapCheckResult {
  cutLengthFt: number;
  drumLapLengthFt: number;
  laps: number;
  nearestIntegerLaps: number;
  fractionalOffsetFromInteger: number;
  isNearIntegerLap: boolean;
  suggestedCutLengthFt: number;
  warning: string | null;
}

export interface RecommendedCutLengthResult {
  recommendedCutLengthFt: number;
  baseCutLengthFt: number;
  minCutFt: number;
  maxCutFt: number;
  wasAdjustedForDrumLap: boolean;
  drumLapCheck: DrumLapCheckResult;
  guideline: DerrickCutOffGuideline;
  warnings: string[];
}

export interface Api9bServiceGoalResult {
  tonMilesPerFt: number;
  baseTonMilesPerFt: number;
  derrickServiceFactor: number;
  gradeFactor: number;
  clampedSafetyFactor: number;
  matchedRopeSpec: WireRopeSpec;
  warnings: string[];
}

export interface DesignFactorResult {
  hookLoadLbs: number;
  numberOfLines: number;
  reevingEfficiency: number;
  fastLineTensionLbs: number;
  breakingStrengthTons: number;
  breakingStrengthLbs: number;
  designFactor: number;
  meetsDrillingMin: boolean;
  meetsCasingMin: boolean;
}

export interface SlipCutProgramConfig {
  targetTonMilesPerSlip: number;
  slipLengthFt: number;
  targetTonMilesPerCut: number;
  cutLengthFt: number;
  slipsBeforeCut: number;
  warningThresholdPct: number;
  safetyFactor: number;
  minReserveLengthFt: number;
  useApiRecommendation: boolean;
}

export interface BuiltApi9bProgram {
  program: SlipCutProgramConfig;
  serviceGoal: Api9bServiceGoalResult;
  cutRecommendation: RecommendedCutLengthResult;
  warnings: string[];
}

// ─── Constants & Reference Tables ─────────────────────────────────────────────

export const API_SAFETY_FACTOR_POINTS: readonly ApiSafetyFactorPoint[] = [
  3.0, 3.5, 4.0, 4.5, 5.0,
] as const;

/** API RP 9B minimum recommended Design Factor for normal drilling & tripping */
export const API_MIN_DRILLING_SAFETY_FACTOR = 3.0;

/** API RP 9B minimum recommended Design Factor for running casing / fishing */
export const API_MIN_CASING_SAFETY_FACTOR = 2.0;

/** Avoidance band around exact integer multiples of drum circumference (±0.15 laps) */
export const DRUM_LAP_AVOIDANCE_TOLERANCE = 0.15;

/**
 * API Spec 9A / API RP 9B standard 6x19 / 6x25 IWRC rotary drilling line table.
 */
export const WIRE_ROPE_SPECS: readonly WireRopeSpec[] = [
  {
    label: '1"',
    diameterIn: 1.0,
    nominalDiameterMm: 25.4,
    weightLbFt: 1.85,
    breakingStrengthEipsTons: 51.7,
    breakingStrengthEeipsTons: 56.9,
    tonMilesPerFtBySafetyFactor: {
      3.0: 7.5,
      3.5: 9.5,
      4.0: 11.5,
      4.5: 13.0,
      5.0: 14.5,
    },
  },
  {
    label: '1-1/8"',
    diameterIn: 1.125,
    nominalDiameterMm: 28.6,
    weightLbFt: 2.34,
    breakingStrengthEipsTons: 65.0,
    breakingStrengthEeipsTons: 71.5,
    tonMilesPerFtBySafetyFactor: {
      3.0: 10.0,
      3.5: 12.5,
      4.0: 15.0,
      4.5: 17.5,
      5.0: 19.5,
    },
  },
  {
    label: '1-1/4"',
    diameterIn: 1.25,
    nominalDiameterMm: 31.8,
    weightLbFt: 2.89,
    breakingStrengthEipsTons: 79.9,
    breakingStrengthEeipsTons: 87.9,
    tonMilesPerFtBySafetyFactor: {
      3.0: 13.0,
      3.5: 16.5,
      4.0: 20.0,
      4.5: 23.0,
      5.0: 26.0,
    },
  },
  {
    label: '1-3/8"',
    diameterIn: 1.375,
    nominalDiameterMm: 34.9,
    weightLbFt: 3.5,
    breakingStrengthEipsTons: 96.0,
    breakingStrengthEeipsTons: 106.0,
    tonMilesPerFtBySafetyFactor: {
      3.0: 16.5,
      3.5: 21.0,
      4.0: 25.5,
      4.5: 29.5,
      5.0: 33.0,
    },
  },
  {
    label: '1-1/2"',
    diameterIn: 1.5,
    nominalDiameterMm: 38.1,
    weightLbFt: 4.16,
    breakingStrengthEipsTons: 114.0,
    breakingStrengthEeipsTons: 125.0,
    tonMilesPerFtBySafetyFactor: {
      3.0: 20.5,
      3.5: 26.0,
      4.0: 31.5,
      4.5: 36.5,
      5.0: 41.0,
    },
  },
  {
    label: '1-5/8"',
    diameterIn: 1.625,
    nominalDiameterMm: 41.3,
    weightLbFt: 4.88,
    breakingStrengthEipsTons: 132.0,
    breakingStrengthEeipsTons: 146.0,
    tonMilesPerFtBySafetyFactor: {
      3.0: 25.0,
      3.5: 32.0,
      4.0: 38.5,
      4.5: 44.5,
      5.0: 50.0,
    },
  },
  {
    label: '1-3/4"',
    diameterIn: 1.75,
    nominalDiameterMm: 44.5,
    weightLbFt: 5.67,
    breakingStrengthEipsTons: 153.0,
    breakingStrengthEeipsTons: 168.0,
    tonMilesPerFtBySafetyFactor: {
      3.0: 30.0,
      3.5: 38.5,
      4.0: 46.5,
      4.5: 53.5,
      5.0: 60.0,
    },
  },
  {
    label: '2"',
    diameterIn: 2.0,
    nominalDiameterMm: 50.8,
    weightLbFt: 7.39,
    breakingStrengthEipsTons: 198.0,
    breakingStrengthEeipsTons: 217.0,
    tonMilesPerFtBySafetyFactor: {
      3.0: 42.0,
      3.5: 53.0,
      4.0: 64.0,
      4.5: 74.0,
      5.0: 83.0,
    },
  },
] as const;

/**
 * API RP 9B cut-off length guidelines by derrick/mast height.
 */
export const DERRICK_CUTOFF_GUIDELINES: readonly DerrickCutOffGuideline[] = [
  {
    id: 'under_100',
    label: '< 100 ft',
    minHeightFt: 0,
    maxHeightFt: 99.999,
    minCutFt: 45,
    maxCutFt: 60,
    defaultCutFt: 52,
    serviceFactor: 0.8,
  },
  {
    id: '100_125',
    label: '100–125 ft',
    minHeightFt: 100,
    maxHeightFt: 125,
    minCutFt: 60,
    maxCutFt: 75,
    defaultCutFt: 68,
    serviceFactor: 0.9,
  },
  {
    id: '126_136',
    label: '126–136 ft',
    minHeightFt: 126,
    maxHeightFt: 136,
    minCutFt: 75,
    maxCutFt: 90,
    defaultCutFt: 82,
    serviceFactor: 0.95,
  },
  {
    id: '137_147',
    label: '137–147 ft',
    minHeightFt: 137,
    maxHeightFt: 147,
    minCutFt: 95,
    maxCutFt: 115,
    defaultCutFt: 105,
    serviceFactor: 1.0,
  },
  {
    id: '148_plus',
    label: '>= 148 ft',
    minHeightFt: 148,
    maxHeightFt: null,
    minCutFt: 115,
    maxCutFt: 140,
    defaultCutFt: 125,
    serviceFactor: 1.08,
  },
] as const;

// ─── Lookup & Interpolation Helpers ───────────────────────────────────────────

/**
 * Returns the nearest standard API wire rope specification for a given diameter (in inches).
 */
export function getWireRopeSpec(diameterIn: number): WireRopeSpec {
  let best = WIRE_ROPE_SPECS[0];
  let bestDist = Math.abs(diameterIn - best.diameterIn);
  for (let i = 1; i < WIRE_ROPE_SPECS.length; i++) {
    const spec = WIRE_ROPE_SPECS[i];
    const dist = Math.abs(diameterIn - spec.diameterIn);
    if (dist < bestDist) {
      best = spec;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Returns the API RP 9B cut-off length guideline band for a given derrick/mast height (ft).
 */
export function getDerrickCutOffGuideline(derrickHeightFt: number): DerrickCutOffGuideline {
  const h = Number.isFinite(derrickHeightFt) ? Math.max(0, derrickHeightFt) : 142;
  if (h < 100) return DERRICK_CUTOFF_GUIDELINES[0];
  if (h <= 125) return DERRICK_CUTOFF_GUIDELINES[1];
  if (h <= 136) return DERRICK_CUTOFF_GUIDELINES[2];
  if (h <= 147) return DERRICK_CUTOFF_GUIDELINES[3];
  return DERRICK_CUTOFF_GUIDELINES[4];
}

function interpolateSafetyFactorTmPerFt(spec: WireRopeSpec, safetyFactor: number): number {
  const pts = API_SAFETY_FACTOR_POINTS;
  const clamped = Math.min(pts[pts.length - 1], Math.max(pts[0], safetyFactor));

  for (let i = 0; i < pts.length - 1; i++) {
    const sfLow = pts[i];
    const sfHigh = pts[i + 1];
    if (clamped >= sfLow && clamped <= sfHigh) {
      const t = (clamped - sfLow) / (sfHigh - sfLow);
      const vLow = spec.tonMilesPerFtBySafetyFactor[sfLow];
      const vHigh = spec.tonMilesPerFtBySafetyFactor[sfHigh];
      return vLow + t * (vHigh - vLow);
    }
  }

  return spec.tonMilesPerFtBySafetyFactor[pts[pts.length - 1]];
}

/**
 * Computes the API RP 9B reference service goal (Ton-Miles per foot cut)
 * interpolated over wire rope diameter and Safety Factor (3.0–5.0),
 * adjusted for derrick height and wire rope grade (EIPS vs EEIPS).
 */
export function getApi9bTonMilesPerFt(params: {
  ropeDiameterIn: number;
  safetyFactor: number;
  derrickHeightFt?: number;
  grade?: string;
}): Api9bServiceGoalResult {
  const warnings: string[] = [];
  const rawSf = Number.isFinite(params.safetyFactor) ? params.safetyFactor : 3.5;
  const clampedSf = Math.min(5.0, Math.max(3.0, rawSf));

  if (rawSf < 3.0) {
    warnings.push(
      `Safety factor ${rawSf.toFixed(2)} is below API RP 9B drilling minimum (3.0); curve clamped to 3.0.`,
    );
  } else if (rawSf > 5.0) {
    warnings.push(
      `Safety factor ${rawSf.toFixed(2)} exceeds API RP 9B reference curve maximum (5.0); curve clamped to 5.0.`,
    );
  }

  const diameter = Number.isFinite(params.ropeDiameterIn) ? params.ropeDiameterIn : 1.375;
  const matchedRopeSpec = getWireRopeSpec(diameter);

  // Interpolate between adjacent standard wire rope sizes when diameter falls between two table entries
  let baseTonMilesPerFt: number;
  const first = WIRE_ROPE_SPECS[0];
  const last = WIRE_ROPE_SPECS[WIRE_ROPE_SPECS.length - 1];

  if (diameter <= first.diameterIn) {
    if (diameter < first.diameterIn) {
      warnings.push(
        `Rope diameter ${diameter}" is smaller than API reference minimum (${first.label}); using ${first.label} curve.`,
      );
    }
    baseTonMilesPerFt = interpolateSafetyFactorTmPerFt(first, clampedSf);
  } else if (diameter >= last.diameterIn) {
    if (diameter > last.diameterIn) {
      warnings.push(
        `Rope diameter ${diameter}" exceeds API reference maximum (${last.label}); using ${last.label} curve.`,
      );
    }
    baseTonMilesPerFt = interpolateSafetyFactorTmPerFt(last, clampedSf);
  } else {
    baseTonMilesPerFt = interpolateSafetyFactorTmPerFt(matchedRopeSpec, clampedSf);
    for (let i = 0; i < WIRE_ROPE_SPECS.length - 1; i++) {
      const low = WIRE_ROPE_SPECS[i];
      const high = WIRE_ROPE_SPECS[i + 1];
      if (diameter >= low.diameterIn && diameter <= high.diameterIn) {
        const t = (diameter - low.diameterIn) / (high.diameterIn - low.diameterIn);
        const vLow = interpolateSafetyFactorTmPerFt(low, clampedSf);
        const vHigh = interpolateSafetyFactorTmPerFt(high, clampedSf);
        baseTonMilesPerFt = vLow + t * (vHigh - vLow);
        break;
      }
    }
  }

  const derrickServiceFactor =
    params.derrickHeightFt !== undefined
      ? getDerrickCutOffGuideline(params.derrickHeightFt).serviceFactor
      : 1.0;

  const isEeips = (params.grade ?? '').toUpperCase().includes('EEIPS');
  const gradeFactor = isEeips ? 1.05 : 1.0;

  const tonMilesPerFt = baseTonMilesPerFt * derrickServiceFactor * gradeFactor;

  return {
    tonMilesPerFt,
    baseTonMilesPerFt,
    derrickServiceFactor,
    gradeFactor,
    clampedSafetyFactor: clampedSf,
    matchedRopeSpec,
    warnings,
  };
}

// ─── Drum Circumference & Lap-Avoidance Logic ─────────────────────────────────

/**
 * First-layer drawworks drum circumference (pitch diameter = D_drum + d_rope), in feet:
 *   L_lap = pi * (D_drum + d_rope) / 12
 */
export function calcDrumLapLengthFt(drumDiameterIn: number, ropeDiameterIn: number): number {
  const dDrum = Math.max(0, Number.isFinite(drumDiameterIn) ? drumDiameterIn : 0);
  const dRope = Math.max(0, Number.isFinite(ropeDiameterIn) ? ropeDiameterIn : 0);
  return (Math.PI * (dDrum + dRope)) / 12;
}

/**
 * Checks whether a cut-off length lands within ±0.15 drum laps of an exact integer multiple
 * of drum circumference. If so, suggests an adjusted whole-foot cut length near a half-lap
 * so pick-up and flange crossover wear points shift cleanly around the drum.
 */
export function checkCutLengthDrumLap(params: {
  cutLengthFt: number;
  drumDiameterIn: number;
  ropeDiameterIn: number;
  minCutFt?: number;
  maxCutFt?: number;
}): DrumLapCheckResult {
  const cutLen = Math.max(0, Number.isFinite(params.cutLengthFt) ? params.cutLengthFt : 0);
  const lapLen = calcDrumLapLengthFt(params.drumDiameterIn, params.ropeDiameterIn);

  if (lapLen <= 0 || cutLen <= 0) {
    return {
      cutLengthFt: cutLen,
      drumLapLengthFt: lapLen,
      laps: 0,
      nearestIntegerLaps: 0,
      fractionalOffsetFromInteger: 0.5,
      isNearIntegerLap: false,
      suggestedCutLengthFt: cutLen,
      warning: null,
    };
  }

  const laps = cutLen / lapLen;
  const nearestIntegerLaps = Math.round(laps);
  const fractionalOffsetFromInteger = Math.abs(laps - nearestIntegerLaps);
  const isNearIntegerLap = fractionalOffsetFromInteger <= DRUM_LAP_AVOIDANCE_TOLERANCE;

  if (!isNearIntegerLap) {
    return {
      cutLengthFt: cutLen,
      drumLapLengthFt: lapLen,
      laps,
      nearestIntegerLaps,
      fractionalOffsetFromInteger,
      isNearIntegerLap: false,
      suggestedCutLengthFt: cutLen,
      warning: null,
    };
  }

  // Pick the nearest half-lap candidate (N - 0.5 or N + 0.5) staying within [minCutFt, maxCutFt] if supplied
  const minAllowed = params.minCutFt ?? 1;
  const maxAllowed = params.maxCutFt ?? Number.POSITIVE_INFINITY;

  const candidates = [
    Math.round((nearestIntegerLaps + 0.5) * lapLen),
    Math.round((nearestIntegerLaps - 0.5) * lapLen),
    Math.round((nearestIntegerLaps + 1.5) * lapLen),
    Math.round((nearestIntegerLaps - 1.5) * lapLen),
  ].filter((c) => c > 0);

  const isSafeLap = (c: number) => {
    const l = c / lapLen;
    return Math.abs(l - Math.round(l)) > DRUM_LAP_AVOIDANCE_TOLERANCE;
  };

  // Prefer in-range safe candidates closest to original cutLen
  const inRangeSafe = candidates
    .filter((c) => c >= minAllowed && c <= maxAllowed && isSafeLap(c))
    .sort((a, b) => Math.abs(a - cutLen) - Math.abs(b - cutLen));

  let suggestedCutLengthFt: number;
  if (inRangeSafe.length > 0) {
    suggestedCutLengthFt = inRangeSafe[0];
  } else {
    // Fallback: search whole-foot offsets ±1, ±2, ... within range
    let fallback: number | null = null;
    for (let delta = 1; delta <= Math.ceil(lapLen); delta++) {
      for (const candidate of [Math.round(cutLen + delta), Math.round(cutLen - delta)]) {
        if (candidate >= minAllowed && candidate <= maxAllowed && isSafeLap(candidate)) {
          fallback = candidate;
          break;
        }
      }
      if (fallback !== null) break;
    }
    suggestedCutLengthFt =
      fallback ??
      candidates.find(isSafeLap) ??
      Math.max(1, Math.round((nearestIntegerLaps + 0.5) * lapLen));
  }

  const warning =
    `Cut length ${cutLen.toFixed(0)} ft is ${laps.toFixed(2)} drum laps (within ±${DRUM_LAP_AVOIDANCE_TOLERANCE} of ${nearestIntegerLaps} exact laps; ` +
    `1 lap = ${lapLen.toFixed(2)} ft). Adjust to ~${suggestedCutLengthFt} ft to shift drum crossover & pick-up wear points.`;

  return {
    cutLengthFt: cutLen,
    drumLapLengthFt: lapLen,
    laps,
    nearestIntegerLaps,
    fractionalOffsetFromInteger,
    isNearIntegerLap: true,
    suggestedCutLengthFt,
    warning,
  };
}

/**
 * Recommends an API RP 9B cut-off length from derrick height AND automatically adjusts
 * if the base cut length falls within ±0.15 drum laps of an exact integer drum lap.
 */
export function getRecommendedCutLength(params: {
  derrickHeightFt: number;
  drumDiameterIn: number;
  ropeDiameterIn: number;
  preferredCutFt?: number;
}): RecommendedCutLengthResult {
  const warnings: string[] = [];
  const guideline = getDerrickCutOffGuideline(params.derrickHeightFt);
  const baseCutLengthFt =
    params.preferredCutFt !== undefined && Number.isFinite(params.preferredCutFt) && params.preferredCutFt > 0
      ? params.preferredCutFt
      : guideline.defaultCutFt;

  if (baseCutLengthFt < guideline.minCutFt || baseCutLengthFt > guideline.maxCutFt) {
    warnings.push(
      `Cut length ${baseCutLengthFt.toFixed(0)} ft is outside API RP 9B guideline (${guideline.minCutFt}–${guideline.maxCutFt} ft) for ${guideline.label} derrick.`,
    );
  }

  const initialCheck = checkCutLengthDrumLap({
    cutLengthFt: baseCutLengthFt,
    drumDiameterIn: params.drumDiameterIn,
    ropeDiameterIn: params.ropeDiameterIn,
    minCutFt: guideline.minCutFt,
    maxCutFt: guideline.maxCutFt,
  });

  if (initialCheck.isNearIntegerLap) {
    if (initialCheck.warning) warnings.push(initialCheck.warning);
    const adjustedCheck = checkCutLengthDrumLap({
      cutLengthFt: initialCheck.suggestedCutLengthFt,
      drumDiameterIn: params.drumDiameterIn,
      ropeDiameterIn: params.ropeDiameterIn,
      minCutFt: guideline.minCutFt,
      maxCutFt: guideline.maxCutFt,
    });
    return {
      recommendedCutLengthFt: initialCheck.suggestedCutLengthFt,
      baseCutLengthFt,
      minCutFt: guideline.minCutFt,
      maxCutFt: guideline.maxCutFt,
      wasAdjustedForDrumLap: true,
      drumLapCheck: adjustedCheck,
      guideline,
      warnings,
    };
  }

  return {
    recommendedCutLengthFt: baseCutLengthFt,
    baseCutLengthFt,
    minCutFt: guideline.minCutFt,
    maxCutFt: guideline.maxCutFt,
    wasAdjustedForDrumLap: false,
    drumLapCheck: initialCheck,
    guideline,
    warnings,
  };
}

// ─── Block Reeving Efficiency & Design Factor ─────────────────────────────────

/**
 * API RP 9B block reeving efficiency factor (roller-bearing sheaves, K = 1.04):
 *   E_f = (K^n - 1) / (K^n * n * (K - 1))
 */
export function calcBlockReevingEfficiency(numberOfLines: number): number {
  const n = Math.max(1, Math.round(numberOfLines));
  if (n === 1) return 1.0;
  const k = 1.04;
  const kn = Math.pow(k, n);
  return (kn - 1) / (kn * n * (k - 1));
}

/**
 * Computes fast-line tension and API RP 9B Design Factor (Safety Factor) for a given hook load.
 */
export function calcDesignFactor(params: {
  hookLoadLbs: number;
  numberOfLines: number;
  ropeDiameterIn: number;
  grade?: string;
  useEfficiency?: boolean;
}): DesignFactorResult {
  const hookLoadLbs = Math.max(0, params.hookLoadLbs);
  const numberOfLines = Math.max(1, Math.round(params.numberOfLines));
  const useEfficiency = params.useEfficiency ?? true;
  const reevingEfficiency = useEfficiency ? calcBlockReevingEfficiency(numberOfLines) : 1.0;

  const spec = getWireRopeSpec(params.ropeDiameterIn);
  const isEeips = (params.grade ?? '').toUpperCase().includes('EEIPS');
  const breakingStrengthTons = isEeips
    ? spec.breakingStrengthEeipsTons
    : spec.breakingStrengthEipsTons;
  const breakingStrengthLbs = breakingStrengthTons * LBS_PER_SHORT_TON;

  const fastLineTensionLbs =
    hookLoadLbs > 0 ? hookLoadLbs / (numberOfLines * reevingEfficiency) : 0;
  const designFactor =
    fastLineTensionLbs > 0 ? breakingStrengthLbs / fastLineTensionLbs : Number.POSITIVE_INFINITY;

  return {
    hookLoadLbs,
    numberOfLines,
    reevingEfficiency,
    fastLineTensionLbs,
    breakingStrengthTons,
    breakingStrengthLbs,
    designFactor,
    meetsDrillingMin: designFactor >= API_MIN_DRILLING_SAFETY_FACTOR,
    meetsCasingMin: designFactor >= API_MIN_CASING_SAFETY_FACTOR,
  };
}

// ─── Complete Slip-and-Cut Program Builder ────────────────────────────────────

/**
 * Generates a complete API RP 9B recommended Slip-and-Cut program configuration
 * from rig and wire rope parameters.
 */
export function buildApi9bSlipCutProgram(params: {
  ropeDiameterIn: number;
  derrickHeightFt: number;
  drumDiameterIn: number;
  safetyFactor?: number;
  slipsBeforeCut?: number;
  warningThresholdPct?: number;
  minReserveLengthFt?: number;
  grade?: string;
}): BuiltApi9bProgram {
  const safetyFactor = params.safetyFactor ?? 3.5;
  const slipsBeforeCut = Math.max(1, Math.round(params.slipsBeforeCut ?? 4));
  const warningThresholdPct = params.warningThresholdPct ?? 80;
  const minReserveLengthFt = params.minReserveLengthFt ?? 300;

  const serviceGoal = getApi9bTonMilesPerFt({
    ropeDiameterIn: params.ropeDiameterIn,
    safetyFactor,
    derrickHeightFt: params.derrickHeightFt,
    grade: params.grade,
  });

  const cutRecommendation = getRecommendedCutLength({
    derrickHeightFt: params.derrickHeightFt,
    drumDiameterIn: params.drumDiameterIn,
    ropeDiameterIn: params.ropeDiameterIn,
  });

  const cutLengthFt = cutRecommendation.recommendedCutLengthFt;
  const targetTonMilesPerCut = Math.round(cutLengthFt * serviceGoal.tonMilesPerFt);
  const targetTonMilesPerSlip = Math.round(targetTonMilesPerCut / slipsBeforeCut);
  const slipLengthFt = Math.max(1, Math.round(cutLengthFt / slipsBeforeCut));

  const program: SlipCutProgramConfig = {
    targetTonMilesPerSlip,
    slipLengthFt,
    targetTonMilesPerCut,
    cutLengthFt,
    slipsBeforeCut,
    warningThresholdPct,
    safetyFactor: serviceGoal.clampedSafetyFactor,
    minReserveLengthFt,
    useApiRecommendation: true,
  };

  return {
    program,
    serviceGoal,
    cutRecommendation,
    warnings: [...serviceGoal.warnings, ...cutRecommendation.warnings],
  };
}
