import { describe, it, expect } from 'vitest';
import { reconcileDdrExtraction } from '../index';
import type { Reel, Rig } from '../../types/domain';

const rig: Rig = {
  id: 'rig-1',
  workspaceId: 'ws-1',
  name: 'Rig 42',
  wellName: 'WELL-1',
  derrickHeightFt: 142,
  drumDiameterIn: 28,
  travelingBlockWeightLbs: 45_000,
  stringUpLengthFt: 1_500,
  numberOfLines: 12,
  defaultStandLengthFt: 93,
  defaultDrillingFactor: 3,
  activeReelId: 'reel-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const reel: Reel = {
  id: 'reel-1',
  workspaceId: 'ws-1',
  rigId: 'rig-1',
  serialNumber: 'REEL-001',
  ropeDiameterIn: 1.375,
  construction: '6x19 S IWRC',
  grade: 'EIPS',
  initialLengthFt: 5_000,
  remainingLengthFt: 5_000,
  totalCutFt: 0,
  accumulatedSlipFtUnCut: 0,
  totalTonMiles: 0,
  tonMilesSinceLastSlip: 0,
  tonMilesSinceLastCut: 0,
  slipsSinceLastCut: 0,
  installedDate: '2026-01-01',
  status: 'active',
  program: {
    targetTonMilesPerSlip: 200,
    slipLengthFt: 30,
    targetTonMilesPerCut: 800,
    cutLengthFt: 100,
    slipsBeforeCut: 3,
    warningThresholdPct: 80,
    safetyFactor: 3.5,
    minReserveLengthFt: 350,
    useApiRecommendation: true,
  },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('ddrReconciler — Pure Cross-Platform Reconciliation', () => {
  it('recalculates NWD drilling with reaming, flags reported TM delta, and computes before/after stats', () => {
    const batch = reconcileDdrExtraction({
      workspaceId: 'ws-1',
      rig,
      reel,
      existingOperations: [],
      existingSlipCuts: [],
      actorUid: 'u-1',
      actorName: 'Tester',
      calculationMethod: 'nwd',
      extractedDays: [
        {
          date: '2026-02-01',
          sourceFile: 'ddr-01.pdf',
          operations: [
            {
              operationType: 'drilling',
              nwdDrillingSystem: 'kelly',
              reamingCount: 2,
              depthFrom: 8_897,
              depthTo: 9_015,
              mudWeight: 11.0,
              drillPipeWeight: 15.5,
              bhaSections: [{ name: 'HWDP', type: 'hwdp', length: 1364, weightPerLength: 25 }],
              reportedTonMiles: 25.0, // differs from ~13.90 TM
            },
          ],
          slipCuts: [{ action: 'slip_and_cut', slippedLength: 30, cutLength: 100 }],
        },
      ],
    });

    expect(batch.operations).toHaveLength(1);
    expect(batch.operations[0].calculationMethod).toBe('nwd');
    expect(batch.operations[0].tonMiles).toBeCloseTo(13.899, 2);
    expect(batch.operations[0].notes).toContain('[Report: 25.00 TM]');
    expect(batch.slipCuts).toHaveLength(1);
    expect(batch.issues.some((i) => i.code === 'TON_MILE_DELTA')).toBe(true);
    expect(batch.afterStats.remainingLengthFt).toBe(4_900);
  });

  it('skips duplicate operations and slip/cuts deterministically', () => {
    const first = reconcileDdrExtraction({
      workspaceId: 'ws-1',
      rig,
      reel,
      existingOperations: [],
      existingSlipCuts: [],
      actorUid: 'u-1',
      actorName: 'Tester',
      extractedDays: [
        {
          date: '2026-02-01',
          sourceFile: 'ddr-01.pdf',
          operations: [{ operationType: 'round_trip', depthFrom: 0, depthTo: 9000, mudWeight: 10.5 }],
        },
      ],
    });

    const second = reconcileDdrExtraction({
      workspaceId: 'ws-1',
      rig,
      reel,
      existingOperations: first.operations,
      existingSlipCuts: first.slipCuts,
      actorUid: 'u-1',
      actorName: 'Tester',
      extractedDays: [
        {
          date: '2026-02-01',
          sourceFile: 'ddr-01.pdf',
          operations: [{ operationType: 'round_trip', depthFrom: 0, depthTo: 9000, mudWeight: 10.5 }],
        },
      ],
    });

    expect(second.operations).toHaveLength(0);
    expect(second.skippedDuplicates).toBe(1);
  });
});
