import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveAgentConfig } from '../config';
import {
  assertCanWrite,
  commitStagedBatchViaClient,
  rollbackBatchViaClient,
  shouldStageBatch,
} from '../safety';
import { RigLineClient } from '../transport';
import { reconcileDdrBatch } from '../../ddr/reconciler';

let tmpDataDir = '';
const prevDataDir = process.env.RIGLINE_DATA_DIR;

beforeEach(() => {
  tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigline-safety-test-'));
  process.env.RIGLINE_DATA_DIR = tmpDataDir;
  saveAgentConfig({ mode: 'local', safetyMode: 'smart_safe' });
});

afterEach(() => {
  if (prevDataDir === undefined) {
    delete process.env.RIGLINE_DATA_DIR;
  } else {
    process.env.RIGLINE_DATA_DIR = prevDataDir;
  }
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

describe('Agent Safety Policy, Staging Commit & 1-Click Rollback', () => {
  it('enforces read_only blocks and smart_safe bulk staging thresholds', () => {
    expect(() => assertCanWrite('read_only', 'log_operation')).toThrow(/read_only/i);
    expect(() => shouldStageBatch('read_only', 1)).toThrow();
    expect(shouldStageBatch('smart_safe', 3)).toBe(false);
    expect(shouldStageBatch('smart_safe', 6)).toBe(true);
    expect(shouldStageBatch('smart_safe', 1, { isDdrImport: true })).toBe(true);
    expect(shouldStageBatch('autopilot', 80, { isDdrImport: true })).toBe(false);
  });

  it('commits a staged DDR batch and rolls back every record & reel total cleanly', async () => {
    const client = new RigLineClient({ mode: 'local' });
    const initialSnap = await client.loadWorkspaceSnapshot();
    const rig = initialSnap.rigs[0];
    const reel = initialSnap.reels[0];

    const baselineOpCount = initialSnap.operations.length;
    const baselineScCount = initialSnap.slipCuts.length;
    const baselineTm = reel.totalTonMiles;
    const baselineRemaining = reel.remainingLengthFt;

    const staged = reconcileDdrBatch({
      workspaceId: initialSnap.workspace.id,
      rig,
      reel,
      existingOperations: initialSnap.operations,
      existingSlipCuts: initialSnap.slipCuts,
      extractedDays: [
        {
          date: '2026-08-15',
          sourceFile: 'DDR_CommitTest_1.pdf',
          operations: [
            { operationType: 'round_trip', depthFrom: 0, depthTo: 12000, mudWeight: 11.0 },
          ],
          slipCuts: [{ action: 'slip_and_cut', slippedLength: 32, cutLength: 100 }],
        },
      ],
      actorUid: 'agent_1',
      actorName: 'Test Agent',
    });

    await client.writeDoc(
      'stagedBatches',
      staged.id,
      staged as unknown as Record<string, unknown>,
      initialSnap.workspace.id,
    );

    const commitRes = await commitStagedBatchViaClient(client, staged, {
      transport: 'mcp',
      agentClient: 'Vitest',
    });
    expect(commitRes.committedOps).toBe(1);
    expect(commitRes.committedSlipCuts).toBe(1);

    const afterCommit = await client.loadWorkspaceSnapshot();
    expect(afterCommit.operations.length).toBe(baselineOpCount + 1);
    expect(afterCommit.slipCuts.length).toBe(baselineScCount + 1);
    expect(afterCommit.reels[0].remainingLengthFt).toBeCloseTo(baselineRemaining - 100, 1);
    expect(afterCommit.reels[0].totalTonMiles).toBeGreaterThan(baselineTm);

    const rbRes = await rollbackBatchViaClient(client, staged.id, initialSnap.workspace.id);
    expect(rbRes.rolledBackBatchId).toBe(staged.id);

    const afterRollback = await client.loadWorkspaceSnapshot();
    expect(afterRollback.operations.length).toBe(baselineOpCount);
    expect(afterRollback.slipCuts.length).toBe(baselineScCount);
    expect(afterRollback.reels[0].remainingLengthFt).toBeCloseTo(baselineRemaining, 1);
    expect(afterRollback.reels[0].totalTonMiles).toBeCloseTo(baselineTm, 1);
    expect(afterRollback.agentAudit.find((a) => a.batchId === staged.id)?.status).toBe('rolled_back');
  });
});
