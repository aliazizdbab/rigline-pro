import { describe, it, expect } from 'vitest';
import {
  // Units
  FT_PER_M,
  LB_PER_KG,
  LB_FT_PER_KG_M,
  PPG_PER_SG,
  IN_PER_MM,
  TONNE_KM_PER_TON_MILE,
  ftToM,
  mToFt,
  lbFtToKgM,
  kgMToLbFt,
  lbsToKg,
  kgToLbs,
  klbsToTonnes,
  tonnesToKlbs,
  lbsToTonnes,
  tonnesToLbs,
  shortTonsToTonnes,
  tonnesToShortTons,
  ppgToSg,
  sgToPpg,
  inToMm,
  mmToIn,
  tonMilesToTonneKm,
  tonneKmToTonMiles,
  tonMilesPerFtToTonneKmPerM,
  tonneKmPerMToTonMilesPerFt,
  fromCanonical,
  toCanonical,
  getUnitLabel,
  formatLength,
  formatPipeWeight,
  formatWeight,
  formatLargeWeight,
  formatMudWeight,
  formatDiameter,
  formatTonMiles,
  formatTonMilesPerLength,
  // Ton-Mile Engine
  calcBuoyancyFactor,
  calcStringWeights,
  calcRoundTripTonMiles,
  calcDrillingTonMiles,
  calcCoringTonMiles,
  calcCasingTonMiles,
  calcShortTripTonMiles,
  calcCycleWorkTonMiles,
  calculateOperationTonMiles,
} from '../index';

describe('units — Dual Unit System (Imperial <-> Metric SI)', () => {
  it('exports exact canonical API / SI conversion constants', () => {
    expect(FT_PER_M).toBe(3.280839895);
    expect(LB_PER_KG).toBe(2.2046226218);
    expect(LB_FT_PER_KG_M).toBe(0.6719689751);
    expect(PPG_PER_SG).toBe(8.345404);
    expect(IN_PER_MM).toBe(0.0393700787);
    expect(TONNE_KM_PER_TON_MILE).toBe(1.459972);
  });

  it('performs exact round-trip conversions across every physical quantity', () => {
    expect(mToFt(ftToM(10_000))).toBeCloseTo(10_000, 8);
    expect(ftToM(3280.839895)).toBeCloseTo(1000, 8);

    expect(kgMToLbFt(lbFtToKgM(19.5))).toBeCloseTo(19.5, 8);
    expect(lbFtToKgM(19.5)).toBeCloseTo(29.0191968, 5);

    expect(kgToLbs(lbsToKg(25_000))).toBeCloseTo(25_000, 8);
    expect(tonnesToKlbs(klbsToTonnes(250))).toBeCloseTo(250, 8);
    expect(klbsToTonnes(2.2046226218)).toBeCloseTo(1, 8);
    expect(tonnesToLbs(lbsToTonnes(220_462.26218))).toBeCloseTo(220_462.26218, 6);
    expect(lbsToTonnes(220_462.26218)).toBeCloseTo(100, 6);

    expect(tonnesToShortTons(shortTonsToTonnes(100))).toBeCloseTo(100, 8);
    expect(shortTonsToTonnes(100)).toBeCloseTo(90.718474, 4);

    expect(sgToPpg(ppgToSg(12.5))).toBeCloseTo(12.5, 8);
    expect(ppgToSg(8.345404)).toBeCloseTo(1.0, 8);

    expect(mmToIn(inToMm(1.375))).toBeCloseTo(1.375, 8);
    expect(inToMm(1.0)).toBeCloseTo(25.4, 5);

    expect(tonneKmToTonMiles(tonMilesToTonneKm(317.16))).toBeCloseTo(317.16, 8);
    expect(tonMilesToTonneKm(100)).toBeCloseTo(145.9972, 6);

    expect(tonneKmPerMToTonMilesPerFt(tonMilesPerFtToTonneKmPerM(20))).toBeCloseTo(20, 8);
    // 20 TM/ft * 1.459972 t-km/TM * 3.280839895 ft/m = 95.798687 t-km/m
    expect(tonMilesPerFtToTonneKmPerM(20)).toBeCloseTo(95.798687, 4);
  });

  it('round-trips fromCanonical and toCanonical for both imperial and metric', () => {
    const kinds = [
      'length',
      'pipeWeight',
      'weight',
      'weightLarge',
      'mudWeight',
      'diameter',
      'tonMiles',
      'tonMilesPerLength',
      'breakingStrength',
    ] as const;

    for (const kind of kinds) {
      for (const system of ['imperial', 'metric'] as const) {
        const display = fromCanonical(123.45, kind, system);
        const back = toCanonical(display, kind, system);
        expect(back).toBeCloseTo(123.45, 7);
      }
    }
  });

  it('formats quantities with correct unit labels for imperial and metric', () => {
    expect(getUnitLabel('length', 'imperial')).toBe('ft');
    expect(getUnitLabel('length', 'metric')).toBe('m');
    expect(getUnitLabel('tonMiles', 'imperial')).toBe('TM');
    expect(getUnitLabel('tonMiles', 'metric')).toBe('t·km');
    expect(getUnitLabel('tonMilesPerLength', 'imperial')).toBe('TM/ft');
    expect(getUnitLabel('tonMilesPerLength', 'metric')).toBe('t·km/m');

    expect(formatLength(10_000, 'imperial')).toBe('10,000 ft');
    expect(formatLength(3280.839895, 'metric', 0)).toBe('1,000 m');
    expect(formatPipeWeight(19.5, 'imperial')).toBe('19.50 lb/ft');
    expect(formatPipeWeight(19.5, 'metric')).toBe('29.02 kg/m');
    expect(formatWeight(25_000, 'imperial')).toBe('25,000 lbs');
    expect(formatLargeWeight(250_000, 'imperial')).toBe('250.0 klbs');
    expect(formatLargeWeight(220_462.26218, 'metric')).toBe('100.0 t');
    expect(formatMudWeight(8.345404, 'metric')).toBe('1.00 g/cm³');
    expect(formatDiameter(1.5, 'metric')).toBe('38.1 mm');
    expect(formatTonMiles(100, 'metric')).toBe('146.00 t·km');
    expect(formatTonMilesPerLength(20, 'imperial')).toBe('20.00 TM/ft');
  });
});

describe('tonMile — Strict API RP 9B Calculation Engine', () => {
  describe('Buoyancy Factor', () => {
    it('computes exact BF = 1 - MW / 65.5 for standard mud weights', () => {
      expect(calcBuoyancyFactor(0)).toBe(1);
      expect(calcBuoyancyFactor(10)).toBeCloseTo(1 - 10 / 65.5, 10);
      expect(calcBuoyancyFactor(10)).toBeCloseTo(0.847328244, 7);
      expect(calcBuoyancyFactor(12)).toBeCloseTo(0.816793893, 7);
    });

    it('clamps extreme or negative mud weights safely', () => {
      expect(calcBuoyancyFactor(-5)).toBe(1);
      expect(calcBuoyancyFactor(65.5)).toBe(0.01);
      expect(calcBuoyancyFactor(100)).toBe(0.01);
    });
  });

  describe('Classic Published API RP 9B Textbook Worked Example', () => {
    // 10,000 ft well, 90 ft stands, 19.5 lb/ft DP, 10 ppg mud, 25,000 lb block, 500 ft of 100 lb/ft DC
    const depthFt = 10_000;
    const standLengthFt = 90;
    const drillPipeWeightLbFt = 19.5;
    const mudWeightPpg = 10;
    const travelingBlockWeightLbs = 25_000;
    const bhaSections = [
      {
        name: 'Drill Collars 6-1/2"',
        type: 'drill_collar' as const,
        lengthFt: 500,
        weightPerFtLbs: 100,
      },
    ];

    it('matches exact textbook BF, Wm, C, and T_RT within 0.01 ton-miles', () => {
      const sw = calcStringWeights({
        depthFt,
        drillPipeWeightLbFt,
        mudWeightPpg,
        sections: bhaSections,
      });

      // Hand-checked exact values:
      // BF = 1 - 10 / 65.5 = 0.8473282443
      // Wm = 19.5 * BF = 16.5229007634 lb/ft
      // C  = 500 * (100 - 19.5) * BF = 34,104.961832 lbs
      expect(sw.buoyancyFactor).toBeCloseTo(0.8473282443, 6);
      expect(sw.buoyedPipeWeightLbFt).toBeCloseTo(16.52290076, 5);
      expect(sw.totalBhaLengthFt).toBe(500);
      expect(sw.effectiveBhaLengthFt).toBe(500);
      expect(sw.wasBhaCappedByDepth).toBe(false);
      expect(sw.excessBhaWeightLbs).toBeCloseTo(34_104.9618, 2);

      // T_RT = [10000 * (90 + 10000) * 16.52290076] / 10,560,000
      //      + [10000 * (25000 + 0.5 * 34104.9618)] / 2,640,000
      //      = 157.875065 + 159.289700 = 317.164765 TM
      const tRt = calcRoundTripTonMiles({
        depthFt,
        standLengthFt,
        buoyedPipeWeightLbFt: sw.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs,
        excessBhaWeightLbs: sw.excessBhaWeightLbs,
      });

      expect(tRt).toBeCloseTo(317.1648, 3);
      expect(Math.abs(tRt - 317.16)).toBeLessThan(0.05);

      // Verify unified calculateOperationTonMiles produces identical results + metric tonne-km
      const unified = calculateOperationTonMiles({
        operationType: 'round_trip',
        inputMode: 'bha',
        depthToFt: depthFt,
        standLengthFt,
        mudWeightPpg,
        drillPipeWeightLbFt,
        travelingBlockWeightLbs,
        bhaSections,
      });

      expect(unified.tonMiles).toBeCloseTo(317.1648, 3);
      expect(unified.tonneKm).toBeCloseTo(317.164765 * TONNE_KM_PER_TON_MILE, 3);
      expect(unified.buoyancyFactor).toBeCloseTo(0.847328, 5);
      expect(unified.buoyedPipeWeightLbFt).toBeCloseTo(16.5229, 4);
      expect(unified.excessBhaWeightLbs).toBeCloseTo(34_104.96, 1);
      expect(unified.warnings).toHaveLength(0);
    });

    it('halves ton-miles for one-way POOH or RIH trips (including POOH logged depthFrom -> 0)', () => {
      const sw = calcStringWeights({
        depthFt,
        drillPipeWeightLbFt,
        mudWeightPpg,
        sections: bhaSections,
      });

      const oneWayDirect = calcRoundTripTonMiles({
        depthFt,
        standLengthFt,
        buoyedPipeWeightLbFt: sw.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs,
        excessBhaWeightLbs: sw.excessBhaWeightLbs,
        isOneWay: true,
      });

      expect(oneWayDirect).toBeCloseTo(317.1648 / 2, 3);

      const poohUnified = calculateOperationTonMiles({
        operationType: 'round_trip',
        inputMode: 'bha',
        isOneWay: true,
        depthFromFt: 10_000,
        depthToFt: 0,
        standLengthFt,
        mudWeightPpg,
        drillPipeWeightLbFt,
        travelingBlockWeightLbs,
        bhaSections,
      });

      expect(poohUnified.tonMiles).toBeCloseTo(oneWayDirect, 4);
    });
  });

  describe('Multi-Section BHA & Shallow-Depth Pro-Rating (D < L_BHA)', () => {
    const sections = [
      // Bottom-up from bit to surface:
      { name: '8" DC', type: 'drill_collar' as const, lengthFt: 300, weightPerFtLbs: 150 },
      { name: 'MWD/Motor', type: 'tool' as const, lengthFt: 100, totalWeightLbs: 8_000 },
      { name: '5" HWDP', type: 'hwdp' as const, lengthFt: 400, weightPerFtLbs: 50 },
    ];
    // Total BHA length = 800 ft; DP = 20 lb/ft; MW = 10 ppg (BF = 55.5 / 65.5)

    it('computes exact full BHA excess weight including fixed-weight tool section', () => {
      const res = calcStringWeights({
        depthFt: 5_000,
        drillPipeWeightLbFt: 20,
        mudWeightPpg: 10,
        sections,
      });

      const bf = 1 - 10 / 65.5;
      const expectedExcessAir =
        300 * (150 - 20) + // 39,000
        (8_000 - 100 * 20) + // 6,000
        400 * (50 - 20); // 12,000 -> total 57,000 lbs
      expect(res.totalBhaLengthFt).toBe(800);
      expect(res.effectiveBhaLengthFt).toBe(800);
      expect(res.wasBhaCappedByDepth).toBe(false);
      expect(res.excessBhaWeightLbs).toBeCloseTo(expectedExcessAir * bf, 4);
    });

    it('caps and pro-rates BHA bottom-up when depthFt < totalBhaLengthFt without overestimating C', () => {
      // Depth = 350 ft: all 300 ft of DC + half (50 ft) of 100 ft fixed-weight tool + 0 ft of HWDP!
      const res = calcStringWeights({
        depthFt: 350,
        drillPipeWeightLbFt: 20,
        mudWeightPpg: 10,
        sections,
      });

      const bf = 1 - 10 / 65.5;
      const expectedExcessAir =
        300 * (150 - 20) + // 39,000
        (4_000 - 50 * 20); // 3,000 -> total 42,000 lbs (NOT 57,000!)

      expect(res.totalBhaLengthFt).toBe(800);
      expect(res.effectiveBhaLengthFt).toBe(350);
      expect(res.wasBhaCappedByDepth).toBe(true);
      expect(res.sectionBreakdowns[0].effectiveLengthFt).toBe(300);
      expect(res.sectionBreakdowns[1].effectiveLengthFt).toBe(50);
      expect(res.sectionBreakdowns[2].effectiveLengthFt).toBe(0);
      expect(res.excessBhaWeightLbs).toBeCloseTo(expectedExcessAir * bf, 4);

      // Total buoyed weight of string in hole = 300*150*bf + 4000*bf = 49,000 * bf
      expect(res.totalBuoyedStringWeightLbs).toBeCloseTo(49_000 * bf, 4);

      // Unified calculator emits a clear warning when BHA is capped
      const op = calculateOperationTonMiles({
        operationType: 'round_trip',
        inputMode: 'bha',
        depthToFt: 350,
        standLengthFt: 90,
        drillPipeWeightLbFt: 20,
        mudWeightPpg: 10,
        travelingBlockWeightLbs: 30_000,
        bhaSections: sections,
      });
      expect(op.warnings.some((w) => w.toLowerCase().includes('pro-rated'))).toBe(true);
      expect(op.excessBhaWeightLbs).toBeCloseTo(expectedExcessAir * bf, 4);
    });

    it('returns zero excess weight at depth 0 ft', () => {
      const res = calcStringWeights({
        depthFt: 0,
        drillPipeWeightLbFt: 20,
        mudWeightPpg: 10,
        sections,
      });
      expect(res.effectiveBhaLengthFt).toBe(0);
      expect(res.excessBhaWeightLbs).toBe(0);
      expect(res.totalBuoyedStringWeightLbs).toBe(0);
    });
  });

  describe('Drilling, Coring, Casing, Short Trip, and Cycle Work Operations', () => {
    const baseRig = {
      standLengthFt: 93,
      drillPipeWeightLbFt: 19.5,
      mudWeightPpg: 11.5,
      travelingBlockWeightLbs: 40_000,
      bhaSections: [
        { type: 'drill_collar' as const, lengthFt: 450, weightPerFtLbs: 91 },
        { type: 'hwdp' as const, lengthFt: 360, weightPerFtLbs: 49.3 },
      ],
    };

    it('computes Drilling Ton-Miles with K_D = 3 (default) and K_D = 2, and returns 0 if D2 <= D1', () => {
      const d3 = calcDrillingTonMiles({
        ...baseRig,
        depthFromFt: 8_000,
        depthToFt: 9_000,
      });

      expect(d3.drillingFactor).toBe(3);
      expect(d3.rtAtEnd).toBeGreaterThan(d3.rtAtStart);
      expect(d3.tonMiles).toBeCloseTo(3 * (d3.rtAtEnd - d3.rtAtStart), 8);
      expect(d3.formulaBreakdown).toContain('T_D = 3');

      const d2 = calcDrillingTonMiles({
        ...baseRig,
        depthFromFt: 8_000,
        depthToFt: 9_000,
        drillingFactor: 2,
      });
      expect(d2.drillingFactor).toBe(2);
      expect(d2.tonMiles).toBeCloseTo((d3.tonMiles * 2) / 3, 8);

      // Invalid/non-advancing depths D2 <= D1
      const zeroEqual = calcDrillingTonMiles({
        ...baseRig,
        depthFromFt: 9_000,
        depthToFt: 9_000,
      });
      expect(zeroEqual.tonMiles).toBe(0);
      expect(zeroEqual.warnings.length).toBeGreaterThan(0);

      const zeroReversed = calcDrillingTonMiles({
        ...baseRig,
        depthFromFt: 9_500,
        depthToFt: 9_000,
      });
      expect(zeroReversed.tonMiles).toBe(0);
      expect(zeroReversed.warnings.length).toBeGreaterThan(0);
    });

    it('computes Coring Ton-Miles as exact 2 * (T_RT(D2) - T_RT(D1))', () => {
      const coring = calcCoringTonMiles({
        ...baseRig,
        depthFromFt: 10_000,
        depthToFt: 10_060,
      });

      const drill2 = calcDrillingTonMiles({
        ...baseRig,
        depthFromFt: 10_000,
        depthToFt: 10_060,
        drillingFactor: 2,
      });

      expect(coring.tonMiles).toBeCloseTo(2 * (coring.rtAtEnd - coring.rtAtStart), 8);
      expect(coring.tonMiles).toBeCloseTo(drill2.tonMiles, 8);
      expect(coring.formulaBreakdown).toContain('T_C = 2');

      const unified = calculateOperationTonMiles({
        operationType: 'coring',
        ...baseRig,
        depthFromFt: 10_000,
        depthToFt: 10_060,
      });
      expect(unified.tonMiles).toBeCloseTo(coring.tonMiles, 8);
    });

    it('computes Casing Ton-Miles as 0.5 * T_RT_casing with C = 0 and supports combo-casing excess', () => {
      // 9-5/8" 47 lb/ft casing set at 8,000 ft, 40 ft joints, 10 ppg mud, 40,000 lb block
      const csg = calcCasingTonMiles({
        depthFt: 8_000,
        casingWeightLbFt: 47,
        jointLengthFt: 40,
        mudWeightPpg: 10,
        travelingBlockWeightLbs: 40_000,
      });

      const bf = calcBuoyancyFactor(10);
      const wcm = 47 * bf;
      const expectedRt =
        (8_000 * (40 + 8_000) * wcm) / 10_560_000 + (8_000 * 40_000) / 2_640_000;

      expect(csg.fullRoundTripEquivalent).toBeCloseTo(expectedRt, 6);
      expect(csg.tonMiles).toBeCloseTo(0.5 * expectedRt, 6);
      expect(csg.excessWeightLbs).toBe(0);

      // Combo casing with heavier bottom section increases ton-miles
      const comboCsg = calcCasingTonMiles({
        depthFt: 8_000,
        casingWeightLbFt: 47,
        jointLengthFt: 40,
        mudWeightPpg: 10,
        travelingBlockWeightLbs: 40_000,
        excessWeightLbs: 15_000,
      });
      expect(comboCsg.tonMiles).toBeGreaterThan(csg.tonMiles);
      expect(comboCsg.tonMiles - csg.tonMiles).toBeCloseTo(
        0.5 * ((8_000 * (0.5 * 15_000)) / 2_640_000),
        6,
      );
    });

    it('computes Short/Wiper Trip Ton-Miles cleanly regardless of depth order and supports one-way', () => {
      // Pulling from 12,000 ft up to 8,000 ft casing shoe and back to 12,000 ft
      const stUpDown = calcShortTripTonMiles({
        ...baseRig,
        depthFromFt: 12_000,
        depthToFt: 8_000,
      });

      const stOrdered = calcShortTripTonMiles({
        ...baseRig,
        depthFromFt: 8_000,
        depthToFt: 12_000,
      });

      expect(stUpDown.shallowDepthFt).toBe(8_000);
      expect(stUpDown.deepDepthFt).toBe(12_000);
      expect(stUpDown.tonMiles).toBeCloseTo(stUpDown.rtAtDeep - stUpDown.rtAtShallow, 8);
      expect(stUpDown.tonMiles).toBeCloseTo(stOrdered.tonMiles, 8);

      const stOneWay = calcShortTripTonMiles({
        ...baseRig,
        depthFromFt: 12_000,
        depthToFt: 8_000,
        isOneWay: true,
      });
      expect(stOneWay.tonMiles).toBeCloseTo(stUpDown.tonMiles * 0.5, 8);
    });

    it('computes Jarring / Stuck-Pipe Cycle Work Ton-Miles accurately', () => {
      // 100 cycles × 2 × 30 ft stroke × 200,000 lbs / 10,560,000 = 113.636364 TM
      const tm = calcCycleWorkTonMiles({
        cycleCount: 100,
        strokeLengthFt: 30,
        hookLoadLbs: 200_000,
      });
      expect(tm).toBeCloseTo(1_200_000_000 / 10_560_000, 6);
      expect(tm).toBeCloseTo(113.636364, 5);

      const unified = calculateOperationTonMiles({
        operationType: 'jarring_fishing',
        inputMode: 'cycles',
        cycleCount: 100,
        strokeLengthFt: 30,
        hookLoadLbs: 200_000,
      });
      expect(unified.tonMiles).toBeCloseTo(tm, 6);
      expect(unified.tonneKm).toBeCloseTo(tm * TONNE_KM_PER_TON_MILE, 5);
    });

    it('supports quick-mode direct excess weight C and custom/manual entry mode', () => {
      const quick = calculateOperationTonMiles({
        operationType: 'round_trip',
        inputMode: 'quick',
        depthToFt: 10_000,
        standLengthFt: 90,
        drillPipeWeightLbFt: 19.5,
        mudWeightPpg: 10,
        travelingBlockWeightLbs: 25_000,
        excessBhaWeightLbs: 34_104.9618,
      });
      expect(quick.tonMiles).toBeCloseTo(317.1648, 3);

      const manual = calculateOperationTonMiles({
        operationType: 'custom',
        inputMode: 'manual',
        manualTonMiles: 42.75,
      });
      expect(manual.tonMiles).toBe(42.75);
      expect(manual.tonneKm).toBeCloseTo(42.75 * TONNE_KM_PER_TON_MILE, 5);
    });
  });
});
