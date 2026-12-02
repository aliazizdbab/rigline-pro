/**
 * RigLine Pro — Dual Unit System (US Oilfield API RP 9B Canonical <-> Metric SI)
 *
 * Canonical internal storage is always US Oilfield API RP 9B units:
 *  - Length: ft
 *  - Linear pipe weight: lb/ft
 *  - Weight / load: lbs (and klbs = 1,000 lbs)
 *  - Mud density: ppg (lb/gal)
 *  - Rope / drum diameter: in
 *  - Wireline work: short ton-miles (TM)
 *  - Service efficiency: TM/ft
 *  - Rope breaking strength: short tons (2,000 lbs)
 */

export type UnitSystem = 'imperial' | 'metric';

export type QuantityKind =
  | 'length'
  | 'pipeWeight'
  | 'weight'
  | 'weightLarge'
  | 'mudWeight'
  | 'diameter'
  | 'tonMiles'
  | 'tonMilesPerLength'
  | 'breakingStrength';

// ─── Exact Conversion Constants ───────────────────────────────────────────────

/** 1 meter = 3.280839895 feet */
export const FT_PER_M = 3.280839895;

/** 1 kilogram = 2.2046226218 pounds */
export const LB_PER_KG = 2.2046226218;

/** 1 kg/m = 0.6719689751 lb/ft */
export const LB_FT_PER_KG_M = 0.6719689751;

/** 1 g/cm³ (SG) = 8.345404 ppg */
export const PPG_PER_SG = 8.345404;

/** 1 millimeter = 0.0393700787 inches (1 in = 25.4 mm) */
export const IN_PER_MM = 0.0393700787;

/** 1 inch = 25.4 mm */
export const MM_PER_IN = 25.4;

/** 1 short ton-mile = 1.459972 metric tonne-km */
export const TONNE_KM_PER_TON_MILE = 1.459972;

/** 1 short ton = 2,000 lbs */
export const LBS_PER_SHORT_TON = 2000;

/** 1 klb = 1,000 lbs */
export const LBS_PER_KLB = 1000;

/** 1 metric tonne = 1,000 kg */
export const KG_PER_TONNE = 1000;

/** 1 TM/ft = TONNE_KM_PER_TON_MILE * FT_PER_M t-km/m (~4.789934) */
export const TONNE_KM_PER_M_PER_TM_PER_FT = TONNE_KM_PER_TON_MILE * FT_PER_M;

// ─── Primitive Conversion Helpers ─────────────────────────────────────────────

// Length: ft <-> m
export function ftToM(ft: number): number {
  return ft / FT_PER_M;
}

export function mToFt(m: number): number {
  return m * FT_PER_M;
}

// Pipe linear weight: lb/ft <-> kg/m
export function lbFtToKgM(lbFt: number): number {
  return lbFt / LB_FT_PER_KG_M;
}

export function kgMToLbFt(kgM: number): number {
  return kgM * LB_FT_PER_KG_M;
}

// Weight: lbs <-> kg
export function lbsToKg(lbs: number): number {
  return lbs / LB_PER_KG;
}

export function kgToLbs(kg: number): number {
  return kg * LB_PER_KG;
}

// Weight: klbs <-> metric tonnes & lbs helpers
export function lbsToKlbs(lbs: number): number {
  return lbs / LBS_PER_KLB;
}

export function klbsToLbs(klbs: number): number {
  return klbs * LBS_PER_KLB;
}

export function klbsToTonnes(klbs: number): number {
  return klbs / LB_PER_KG;
}

export function tonnesToKlbs(tonnes: number): number {
  return tonnes * LB_PER_KG;
}

export function lbsToTonnes(lbs: number): number {
  return lbs / (LB_PER_KG * KG_PER_TONNE);
}

export function tonnesToLbs(tonnes: number): number {
  return tonnes * LB_PER_KG * KG_PER_TONNE;
}

// Rope breaking strength: short tons <-> metric tonnes
export function shortTonsToTonnes(shortTons: number): number {
  return (shortTons * LBS_PER_SHORT_TON) / (LB_PER_KG * KG_PER_TONNE);
}

export function tonnesToShortTons(tonnes: number): number {
  return (tonnes * LB_PER_KG * KG_PER_TONNE) / LBS_PER_SHORT_TON;
}

// Mud density: ppg <-> sg (g/cm³)
export function ppgToSg(ppg: number): number {
  return ppg / PPG_PER_SG;
}

export function sgToPpg(sg: number): number {
  return sg * PPG_PER_SG;
}

// Diameter (wire rope / drum): in <-> mm
export function inToMm(inches: number): number {
  return inches / IN_PER_MM;
}

export function mmToIn(mm: number): number {
  return mm * IN_PER_MM;
}

// Work: short ton-miles <-> metric tonne-km
export function tonMilesToTonneKm(tonMiles: number): number {
  return tonMiles * TONNE_KM_PER_TON_MILE;
}

export function tonneKmToTonMiles(tonneKm: number): number {
  return tonneKm / TONNE_KM_PER_TON_MILE;
}

// Service goal / efficiency: TM/ft <-> t-km/m
export function tonMilesPerFtToTonneKmPerM(tmPerFt: number): number {
  return tmPerFt * TONNE_KM_PER_M_PER_TM_PER_FT;
}

export function tonneKmPerMToTonMilesPerFt(tkmPerM: number): number {
  return tkmPerM / TONNE_KM_PER_M_PER_TM_PER_FT;
}

// ─── Unit-System-Aware Converters ─────────────────────────────────────────────

/**
 * Convert a canonical Imperial value into the display unit for the chosen unit system.
 * Note: for 'weightLarge', canonical value is in lbs; imperial display is klbs, metric display is tonnes.
 */
export function fromCanonical(
  canonicalValue: number,
  kind: QuantityKind,
  unitSystem: UnitSystem,
): number {
  if (unitSystem === 'imperial') {
    if (kind === 'weightLarge') {
      return lbsToKlbs(canonicalValue);
    }
    return canonicalValue;
  }

  switch (kind) {
    case 'length':
      return ftToM(canonicalValue);
    case 'pipeWeight':
      return lbFtToKgM(canonicalValue);
    case 'weight':
      return lbsToKg(canonicalValue);
    case 'weightLarge':
      return lbsToTonnes(canonicalValue);
    case 'mudWeight':
      return ppgToSg(canonicalValue);
    case 'diameter':
      return inToMm(canonicalValue);
    case 'tonMiles':
      return tonMilesToTonneKm(canonicalValue);
    case 'tonMilesPerLength':
      return tonMilesPerFtToTonneKmPerM(canonicalValue);
    case 'breakingStrength':
      return shortTonsToTonnes(canonicalValue);
  }
}

/**
 * Convert a user-entered value in the chosen unit system back into canonical Imperial units.
 * Note: for 'weightLarge', input is klbs (imperial) or tonnes (metric) and returns canonical lbs.
 */
export function toCanonical(
  displayValue: number,
  kind: QuantityKind,
  unitSystem: UnitSystem,
): number {
  if (unitSystem === 'imperial') {
    if (kind === 'weightLarge') {
      return klbsToLbs(displayValue);
    }
    return displayValue;
  }

  switch (kind) {
    case 'length':
      return mToFt(displayValue);
    case 'pipeWeight':
      return kgMToLbFt(displayValue);
    case 'weight':
      return kgToLbs(displayValue);
    case 'weightLarge':
      return tonnesToLbs(displayValue);
    case 'mudWeight':
      return sgToPpg(displayValue);
    case 'diameter':
      return mmToIn(displayValue);
    case 'tonMiles':
      return tonneKmToTonMiles(displayValue);
    case 'tonMilesPerLength':
      return tonneKmPerMToTonMilesPerFt(displayValue);
    case 'breakingStrength':
      return tonnesToShortTons(displayValue);
  }
}

// ─── Unit Labels & Formatting Helpers ─────────────────────────────────────────

const UNIT_LABELS: Record<QuantityKind, Record<UnitSystem, string>> = {
  length: { imperial: 'ft', metric: 'm' },
  pipeWeight: { imperial: 'lb/ft', metric: 'kg/m' },
  weight: { imperial: 'lbs', metric: 'kg' },
  weightLarge: { imperial: 'klbs', metric: 't' },
  mudWeight: { imperial: 'ppg', metric: 'g/cm³' },
  diameter: { imperial: 'in', metric: 'mm' },
  tonMiles: { imperial: 'TM', metric: 't·km' },
  tonMilesPerLength: { imperial: 'TM/ft', metric: 't·km/m' },
  breakingStrength: { imperial: 'tons', metric: 't' },
};

const DEFAULT_DECIMALS: Record<QuantityKind, Record<UnitSystem, number>> = {
  length: { imperial: 0, metric: 1 },
  pipeWeight: { imperial: 2, metric: 2 },
  weight: { imperial: 0, metric: 0 },
  weightLarge: { imperial: 1, metric: 1 },
  mudWeight: { imperial: 2, metric: 2 },
  diameter: { imperial: 3, metric: 1 },
  tonMiles: { imperial: 2, metric: 2 },
  tonMilesPerLength: { imperial: 2, metric: 2 },
  breakingStrength: { imperial: 1, metric: 1 },
};

export function getUnitLabel(kind: QuantityKind, unitSystem: UnitSystem): string {
  return UNIT_LABELS[kind][unitSystem];
}

export function formatNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatQuantity(
  canonicalValue: number,
  kind: QuantityKind,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  const converted = fromCanonical(canonicalValue, kind, unitSystem);
  const precision = decimals ?? DEFAULT_DECIMALS[kind][unitSystem];
  return `${formatNumber(converted, precision)} ${getUnitLabel(kind, unitSystem)}`;
}

export function formatLength(
  ft: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(ft, 'length', unitSystem, decimals);
}

export function formatPipeWeight(
  lbFt: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(lbFt, 'pipeWeight', unitSystem, decimals);
}

export function formatWeight(
  lbs: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(lbs, 'weight', unitSystem, decimals);
}

export function formatLargeWeight(
  lbs: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(lbs, 'weightLarge', unitSystem, decimals);
}

export function formatMudWeight(
  ppg: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(ppg, 'mudWeight', unitSystem, decimals);
}

export function formatDiameter(
  inches: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(inches, 'diameter', unitSystem, decimals);
}

export function formatTonMiles(
  tonMiles: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(tonMiles, 'tonMiles', unitSystem, decimals);
}

export function formatTonMilesPerLength(
  tmPerFt: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(tmPerFt, 'tonMilesPerLength', unitSystem, decimals);
}

export function formatBreakingStrength(
  shortTons: number,
  unitSystem: UnitSystem,
  decimals?: number,
): string {
  return formatQuantity(shortTons, 'breakingStrength', unitSystem, decimals);
}
