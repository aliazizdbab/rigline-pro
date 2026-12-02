/**
 * RigLine Pro Agent Core — Safety Policy Engine, Staging & 1-Click Batch Rollback
 */

import type {
  AgentAuditEntry,
  AgentAuditSnapshot,
  AgentSafetyMode,
  BhaPreset,
  OperationEntry,
  Reel,
  SlipCutEvent,
  StagedBatch,
} from '../../src/types/domain';
import { loadAgentConfig } from './config';
import type { FirestoreBatchOp } from './firestoreRest';
import { generateAgentId, type RigLineClient } from './transport';

export function resolveSafetyMode(override?: AgentSafetyMode): AgentSafetyMode {
  if (override) return override;
  return loadAgentConfig().safetyMode ?? 'smart_safe';
}

export function assertCanWrite(mode: AgentSafetyMode, actionName: string): void {
  if (mode === 'read_only') {
    throw new Error(
      `Blocked "${actionName}": AI Agent safety policy is set to "read_only". Switch to "smart_safe" or "autopilot" in Settings -> AI Agents.`,
    );
  }
}

export function shouldStageBatch(
  mode: AgentSafetyMode,
  itemCount: number,
  options?: { forceCommit?: boolean; isDdrImport?: boolean },
): boolean {
  if (mode === 'read_only') {
    throw new Error('Blocked write: safety policy is "read_only".');
  }
  if (options?.forceCommit) return false;
  if (mode === 'autopilot') return false;
  // smart_safe: stage DDR imports or bulk operations (> 5 items)
  return Boolean(options?.isDdrImport) || itemCount > 5;
}

export async function recordAgentAudit(
  client: RigLineClient,
  params: {
    workspaceId: string;
    batchId: string;
    agentClient: string;
    transport: 'mcp' | 'cli';
    action: string;
    summary: string;
    affectedDocPaths: string[];
    previousSnapshots: AgentAuditSnapshot[];
  },
): Promise<AgentAuditEntry> {
  const actor = await client.getActorInfo();
  const entry: AgentAuditEntry = {
    id: generateAgentId('audit'),
    batchId: params.batchId,
    workspaceId: params.workspaceId,
    actorUid: actor.uid,
    actorName: actor.displayName,
    agentClient: params.agentClient.slice(0, 120) || 'RigLine Agent',
    transport: params.transport,
    action: params.action.slice(0, 120),
    summary: params.summary.slice(0, 1000),
    affectedDocPaths: params.affectedDocPaths.slice(0, 1000),
    previousSnapshots: params.previousSnapshots.slice(0, 1000),
    status: 'committed',
    timestamp: new Date().toISOString(),
  };

  await client.writeDoc(
    'agentAudit',
    entry.id,
    entry as unknown as Record<string, unknown>,
    params.workspaceId,
  );
  return entry;
}

export async function commitStagedBatchViaClient(
  client: RigLineClient,
  batch: StagedBatch,
  options?: { transport?: 'mcp' | 'cli'; agentClient?: string },
): Promise<{ audit: AgentAuditEntry; reel: Reel | null; committedOps: number; committedSlipCuts: number }> {
  if (batch.status === 'committed') {
    throw new Error(`Batch "${batch.id}" is already committed.`);
  }
  if (batch.status === 'rolled_back') {
    throw new Error(`Batch "${batch.id}" was already rolled back.`);
  }

  const now = new Date().toISOString();
  const actor = await client.getActorInfo();
  const wsId = batch.workspaceId;

  const batchWrites: FirestoreBatchOp[] = [];
  const affectedDocPaths: string[] = [];
  const previousSnapshots: AgentAuditSnapshot[] = [];

  for (const op of batch.operations) {
    const docData: OperationEntry = {
      ...op,
      workspaceId: wsId,
      agentBatchId: batch.id,
      createdByUid: actor.uid,
      createdByName: op.createdByName || actor.displayName,
    };
    const path = `workspaces/${wsId}/operations/${docData.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
    batchWrites.push({ type: 'set', path, data: docData as unknown as Record<string, unknown> });
  }

  for (const sc of batch.slipCuts) {
    const docData: SlipCutEvent = {
      ...sc,
      workspaceId: wsId,
      agentBatchId: batch.id,
      createdByUid: actor.uid,
      createdByName: sc.createdByName || actor.displayName,
    };
    const path = `workspaces/${wsId}/slipCuts/${docData.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
    batchWrites.push({ type: 'set', path, data: docData as unknown as Record<string, unknown> });
  }

  for (const preset of batch.bhaPresets) {
    const docData: BhaPreset = {
      ...preset,
      workspaceId: wsId,
      updatedAt: now,
    };
    const path = `workspaces/${wsId}/bhaPresets/${docData.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
    batchWrites.push({ type: 'set', path, data: docData as unknown as Record<string, unknown> });
  }

  const committedBatch: StagedBatch = {
    ...batch,
    status: 'committed',
    committedAt: now,
    committedByUid: actor.uid,
    updatedAt: now,
  };
  batchWrites.push({
    type: 'set',
    path: `workspaces/${wsId}/stagedBatches/${committedBatch.id}`,
    data: committedBatch as unknown as Record<string, unknown>,
  });

  const audit: AgentAuditEntry = {
    id: generateAgentId('audit'),
    batchId: batch.id,
    workspaceId: wsId,
    actorUid: actor.uid,
    actorName: actor.displayName,
    agentClient: (options?.agentClient || batch.agentClient || 'RigLine Agent').slice(0, 120),
    transport: options?.transport ?? 'cli',
    action: 'commit_staged_batch',
    summary: `${batch.title}: +${batch.operations.length} ops, +${batch.slipCuts.length} slip/cuts, +${batch.bhaPresets.length} BHA presets`,
    affectedDocPaths: affectedDocPaths.slice(0, 1000),
    previousSnapshots: previousSnapshots.slice(0, 1000),
    status: 'committed',
    timestamp: now,
  };
  batchWrites.push({
    type: 'set',
    path: `workspaces/${wsId}/agentAudit/${audit.id}`,
    data: audit as unknown as Record<string, unknown>,
  });

  await client.commitBatchWrites(batchWrites, wsId);
  const updatedReel = await client.recomputeAndPersistReel(batch.reelId, wsId);

  return {
    audit,
    reel: updatedReel,
    committedOps: batch.operations.length,
    committedSlipCuts: batch.slipCuts.length,
  };
}

export async function rollbackBatchViaClient(
  client: RigLineClient,
  batchOrAuditId: string,
  explicitWsId?: string,
): Promise<{ rolledBackBatchId: string; restoredDocs: number; reelIdsUpdated: string[] }> {
  const snap = await client.loadWorkspaceSnapshot(explicitWsId);
  const wsId = snap.workspace.id;

  const audit = snap.agentAudit.find(
    (a) => a.batchId === batchOrAuditId || a.id === batchOrAuditId,
  );
  if (!audit) {
    throw new Error(`No committed agent audit record found for "${batchOrAuditId}".`);
  }
  if (audit.status === 'rolled_back') {
    throw new Error(`Batch "${audit.batchId}" has already been rolled back.`);
  }

  const actor = await client.getActorInfo();
  const now = new Date().toISOString();
  const ops: FirestoreBatchOp[] = [];
  const affectedReelIds = new Set<string>();

  for (const prevSnap of audit.previousSnapshots) {
    const parts = prevSnap.path.split('/');
    const col = parts[2];
    const docId = parts[3];
    if (!col || !docId) continue;

    if (col === 'operations') {
      const existingOp = snap.operations.find((o) => o.id === docId);
      if (existingOp?.reelId) affectedReelIds.add(existingOp.reelId);
    } else if (col === 'slipCuts') {
      const existingSc = snap.slipCuts.find((s) => s.id === docId);
      if (existingSc?.reelId) affectedReelIds.add(existingSc.reelId);
    }

    if (prevSnap.existedBefore && prevSnap.previousData) {
      ops.push({ type: 'set', path: prevSnap.path, data: prevSnap.previousData });
      const prevReelId = (prevSnap.previousData as { reelId?: string }).reelId;
      if (prevReelId) affectedReelIds.add(prevReelId);
    } else {
      ops.push({ type: 'delete', path: prevSnap.path });
    }
  }

  const staged = snap.stagedBatches.find((b) => b.id === audit.batchId);
  if (staged) {
    affectedReelIds.add(staged.reelId);
    ops.push({
      type: 'set',
      path: `workspaces/${wsId}/stagedBatches/${staged.id}`,
      data: {
        ...staged,
        status: 'rolled_back',
        updatedAt: now,
      } as unknown as Record<string, unknown>,
    });
  }

  await client.commitBatchWrites(ops, wsId);

  await client.updateDocFields(
    'agentAudit',
    audit.id,
    {
      status: 'rolled_back',
      rolledBackAt: now,
      rolledBackByUid: actor.uid,
    },
    wsId,
  );

  for (const reelId of affectedReelIds) {
    await client.recomputeAndPersistReel(reelId, wsId);
  }

  return {
    rolledBackBatchId: audit.batchId,
    restoredDocs: audit.previousSnapshots.length,
    reelIdsUpdated: Array.from(affectedReelIds),
  };
}
