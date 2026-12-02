import { describe, expect, it } from 'vitest';
import { createStarterDataset } from '../../../src/services/localStore';
import { reconcileDdrBatch, type DdrExtractedDayInput } from '../reconciler';

describe('80-Day DDR API RP 9B Reconciliation Engine', () => {
  it('ingests 80 consecutive daily drilling reports, tracks Slip & Cut, deduplicates, and flags anomalies', () => {
    const starter = createStarterDataset();
    const rig = starter.rigs[0];
    const reel = starter.reels[0];
    const startRemaining = reel.remainingLengthFt;

    const extractedDays: DdrExtractedDayInput[] = [];
    const baseDate = new Date('2026-06-01T08:00:00.000Z');

    for (let day = 0; day < 80; day++) {
      // Introduce an intentional 1-day gap between day 39 and 41
      const dateOffsetDays = day >= 40 ? day + 1 : day;
      const d = new Date(baseDate.getTime() + dateOffsetDays * 86_400_000);
      const dateStr = d.toISOString().slice(0, 10);
      const depth = 6000 + day * 110;

      const ops = [
        {
          operationType: 'drilling' as const,
          depthFrom: depth - 110,
          depthTo: depth,
          mudWeight: day === 12 ? undefined : 10.6,
          drillingFactor: 3 as const,
          // Deliberate large math discrepancy on day 20 to verify TON_MILE_DELTA detection
          reportedTonMiles: day === 20 ? 950 : undefined,
        },
        {
          operationType: 'round_trip' as const,
          depthFrom: 0,
          depthTo: depth,
          mudWeight: 10.6,
        },
      ];

      // Slip 32 ft every 5 days, cut 85 ft every 15 days
      const slipCuts = [];
      if (day > 0 && day % 15 === 0) {
        slipCuts.push({
          action: 'slip_and_cut' as const,
          slippedLength: 32,
          cutLength: 85,
          notes: `Scheduled 15-day cut on day ${day}`,
        });
      } else if (day > 0 && day % 5 === 0) {
        slipCuts.push({
          action: 'slip' as const,
          slippedLength: 32,
          notes: `Scheduled 5-day slip on day ${day}`,
        });
      }

      extractedDays.push({
        date: dateStr,
        sourceFile: `DDR_Day_${day + 1}.pdf`,
        unitSystem: 'imperial',
        operations: ops,
        slipCuts,
      });
    }

    const staged = reconcileDdrBatch({
      workspaceId: starter.workspaces[0].id,
      rig,
      reel,
      existingOperations: [],
      existingSlipCuts: [],
      extractedDays,
      actorUid: 'agent_test',
      actorName: 'DDR Test Agent',
    });

    expect(staged.status).toBe('pending_review');
    expect(staged.fileCount).toBe(80);
    expect(staged.operations).toHaveLength(160);
    // Days 15,30,45,60,75 are cuts (5 * 85 = 425 ft) + slips on multiples of 5 excluding those (10 events)
    expect(staged.slipCuts).toHaveLength(15);
    expect(staged.afterStats.totalCutFt).toBeCloseTo(425, 1);
    expect(staged.afterStats.remainingLengthFt).toBeCloseTo(reel.initialLengthFt - 425, 1);

    const issueCodes = new Set(staged.issues.map((i) => i.code));
    expect(issueCodes.has('DDR_GAP')).toBe(true);
    expect(issueCodes.has('MISSING_MUD_WEIGHT')).toBe(true);
    expect(issueCodes.has('TON_MILE_DELTA')).toBe(true);

    // Re-running with existing committed ops must deduplicate 100% cleanly
    const secondRun = reconcileDdrBatch({
      workspaceId: starter.workspaces[0].id,
      rig,
      reel,
      existingOperations: staged.operations,
      existingSlipCuts: staged.slipCuts,
      extractedDays,
      actorUid: 'agent_test',
      actorName: 'DDR Test Agent',
    });

    expect(secondRun.operations).toHaveLength(0);
    expect(secondRun.slipCuts).toHaveLength(0);
    expect(secondRun.skippedDuplicates).toBe(175);
  });

  it('flags remaining reel length mismatch when reported DDR footage diverges from logbook math', () => {
    const starter = createStarterDataset();
    const rig = starter.rigs[0];
    const reel = starter.reels[0];

    const staged = reconcileDdrBatch({
      workspaceId: starter.workspaces[0].id,
      rig,
      reel,
      existingOperations: [],
      existingSlipCuts: [],
      extractedDays: [
        {
          date: '2026-07-10',
          sourceFile: 'DDR_Mismatch.pdf',
          reportedRemainingLength: reel.remainingLengthFt - 250,
          operations: [{ operationType: 'round_trip', depthFrom: 0, depthTo: 9000, mudWeight: 10.2 }],
        },
      ],
      actorUid: 'u1',
      actorName: 'Tester',
    });

    expect(staged.issues.some((i) => i.code === 'REEL_LENGTH_MISMATCH')).toBe(true);
  });
});
