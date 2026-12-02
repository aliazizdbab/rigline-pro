/**
 * RigLine Pro Agent Core — Hybrid Dual-Mode Transport (`RigLineClient`)
 *
 * Supports:
 *  - `cloud`: Direct Cloud Firestore REST API v1 (`rigline-pro-app`), works even when desktop app is closed.
 *  - `local`: Live Electron Local Bridge (`127.0.0.1:17892`) or Offline Local Mirror (`local-state.json`).
 *  - `auto`: Prefers Cloud when authenticated & online, falls back to Local Bridge / Local Mirror,
 *            and ALWAYS routes `app_control`, `renderPdf`, and OS notifications through the Bridge when open.
 */

import fs from 'node:fs';
import { recomputeReelStatsFromLogs } from '../../src/engine';
import {
  LOCAL_GUEST_NAME,
  LOCAL_GUEST_UID,
  LOCAL_GUEST_WORKSPACE_ID,
  createStarterDataset,
  type WorkspaceDatasetBundle,
} from '../../src/services/localStore';
import type {
  AgentAuditEntry,
  AlertEvent,
  AlertRule,
  AppControlCommand,
  BhaPreset,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  StagedBatch,
  WebhookConfig,
  Workspace,
  WorkspaceRole,
} from '../../src/types/domain';
import { getValidBearerToken, type StoredAuthSession } from './auth';
import {
  ensureDir,
  getLocalMirrorPath,
  getRigLineAppDataDir,
  loadAgentConfig,
  readBridgeDiscovery,
  saveAgentConfig,
  type TransportMode,
} from './config';
import {
  fsCommitBatch,
  fsDeleteDoc,
  fsGetDoc,
  fsListCollection,
  fsQueryWorkspacesForUser,
  fsSetDoc,
  fsUpdateFields,
  type FirestoreBatchOp,
} from './firestoreRest';

export interface WorkspaceSnapshot {
  source: 'cloud' | 'bridge' | 'mirror';
  workspace: Workspace;
  rigs: Rig[];
  reels: Reel[];
  bhaPresets: BhaPreset[];
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
  stagedBatches: StagedBatch[];
  agentAudit: AgentAuditEntry[];
  alertRules: AlertRule[];
  alerts: AlertEvent[];
  webhookConfig: WebhookConfig | null;
}

export interface ConnectionStatus {
  mode: TransportMode;
  activeSource: 'cloud' | 'bridge' | 'mirror';
  bridgeReachable: boolean;
  bridgePort?: number;
  authenticated: boolean;
  user?: {
    uid: string;
    email: string;
    displayName: string;
    kind: StoredAuthSession['kind'];
  };
  selectedWorkspaceId?: string;
  selectedRigId?: string;
  selectedReelId?: string;
  safetyMode: string;
}

function stripUndefined<T>(input: T): T {
  if (Array.isArray(input)) return input.map(stripUndefined) as unknown as T;
  if (input !== null && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return input;
}

export function generateAgentId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Offline Local Mirror Store ───────────────────────────────────────────────

export function loadLocalMirrorBundle(): WorkspaceDatasetBundle {
  const mirrorPath = getLocalMirrorPath();
  if (fs.existsSync(mirrorPath)) {
    try {
      const raw = fs.readFileSync(mirrorPath, 'utf8');
      const parsed = JSON.parse(raw) as WorkspaceDatasetBundle;
      if (parsed && Array.isArray(parsed.rigs)) {
        return {
          workspaces: parsed.workspaces ?? [],
          rigs: parsed.rigs ?? [],
          reels: parsed.reels ?? [],
          bhaPresets: parsed.bhaPresets ?? [],
          operations: parsed.operations ?? [],
          slipCuts: parsed.slipCuts ?? [],
          stagedBatches: parsed.stagedBatches ?? [],
          agentAudit: parsed.agentAudit ?? [],
          alertRules: parsed.alertRules ?? [],
          alerts: parsed.alerts ?? [],
          webhookConfig: parsed.webhookConfig,
          preferences: parsed.preferences,
        };
      }
    } catch {
      // Fallback to starter dataset below
    }
  }
  const starter = createStarterDataset();
  saveLocalMirrorBundle(starter);
  return starter;
}

export function saveLocalMirrorBundle(bundle: WorkspaceDatasetBundle): void {
  ensureDir(getRigLineAppDataDir());
  fs.writeFileSync(getLocalMirrorPath(), JSON.stringify(bundle, null, 2), 'utf8');
}

// ─── Electron Bridge Helpers ──────────────────────────────────────────────────

async function callBridge<T>(
  method: 'GET' | 'POST',
  endpoint: string,
  body?: unknown,
  timeoutMs = 8_000,
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  const bridge = readBridgeDiscovery();
  if (!bridge) {
    return { ok: false, status: 0, error: 'Local bridge not configured or disabled.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${bridge.port}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-RigLine-Token': bridge.token,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as T) : undefined;
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function isBridgeAlive(): Promise<{ alive: boolean; port?: number }> {
  const bridge = readBridgeDiscovery();
  if (!bridge) return { alive: false };
  const res = await callBridge<{ ok: boolean }>('GET', '/api/v1/health', undefined, 1_500);
  return { alive: Boolean(res.ok && res.data?.ok), port: bridge.port };
}

// ─── Unified Hybrid Client ────────────────────────────────────────────────────

export class RigLineClient {
  private modeOverride?: TransportMode;
  private workspaceIdOverride?: string;
  private rigIdOverride?: string;
  private reelIdOverride?: string;

  constructor(options?: {
    mode?: TransportMode;
    workspaceId?: string;
    rigId?: string;
    reelId?: string;
  }) {
    this.modeOverride = options?.mode;
    this.workspaceIdOverride = options?.workspaceId;
    this.rigIdOverride = options?.rigId;
    this.reelIdOverride = options?.reelId;
  }

  getEffectiveConfig() {
    const cfg = loadAgentConfig();
    return {
      ...cfg,
      mode: this.modeOverride ?? cfg.mode,
      workspaceId: this.workspaceIdOverride ?? cfg.workspaceId,
      rigId: this.rigIdOverride ?? cfg.rigId,
      reelId: this.reelIdOverride ?? cfg.reelId,
    };
  }

  async getStatus(): Promise<ConnectionStatus> {
    const cfg = this.getEffectiveConfig();
    const bridge = await isBridgeAlive();
    let auth: { token: string; session: StoredAuthSession } | null = null;
    try {
      auth = await getValidBearerToken();
    } catch {
      auth = null;
    }

    let activeSource: ConnectionStatus['activeSource'] = 'mirror';
    if (cfg.mode === 'cloud') {
      activeSource = auth ? 'cloud' : 'mirror';
    } else if (cfg.mode === 'local') {
      activeSource = bridge.alive ? 'bridge' : 'mirror';
    } else {
      activeSource = auth ? 'cloud' : bridge.alive ? 'bridge' : 'mirror';
    }

    return {
      mode: cfg.mode,
      activeSource,
      bridgeReachable: bridge.alive,
      bridgePort: bridge.port,
      authenticated: Boolean(auth),
      user: auth
        ? {
            uid: auth.session.uid,
            email: auth.session.email,
            displayName: auth.session.displayName,
            kind: auth.session.kind,
          }
        : undefined,
      selectedWorkspaceId: cfg.workspaceId,
      selectedRigId: cfg.rigId,
      selectedReelId: cfg.reelId,
      safetyMode: cfg.safetyMode,
    };
  }

  private async resolveCloudAuth(): Promise<{ token: string; session: StoredAuthSession } | null> {
    const cfg = this.getEffectiveConfig();
    if (cfg.mode === 'local') return null;
    try {
      return await getValidBearerToken();
    } catch {
      if (cfg.mode === 'cloud') {
        throw new Error('Not signed in to Firebase. Run `rigline login` first or pass `--mode local`.');
      }
      return null;
    }
  }

  async listWorkspaces(): Promise<{ source: 'cloud' | 'bridge' | 'mirror'; workspaces: Workspace[] }> {
    const cloudAuth = await this.resolveCloudAuth();
    if (cloudAuth) {
      const workspaces = await fsQueryWorkspacesForUser<Workspace>(
        cloudAuth.session.uid,
        cloudAuth.token,
      );
      return { source: 'cloud', workspaces };
    }

    const bridgeRes = await callBridge<{ workspaces: Workspace[] }>('GET', '/api/v1/state');
    if (bridgeRes.ok && bridgeRes.data?.workspaces?.length) {
      return { source: 'bridge', workspaces: bridgeRes.data.workspaces };
    }

    const bundle = loadLocalMirrorBundle();
    return { source: 'mirror', workspaces: bundle.workspaces };
  }

  async resolveWorkspaceId(explicitWsId?: string): Promise<{
    workspaceId: string;
    source: 'cloud' | 'bridge' | 'mirror';
    cloudAuth: { token: string; session: StoredAuthSession } | null;
  }> {
    const cfg = this.getEffectiveConfig();
    const targetId = explicitWsId || cfg.workspaceId;
    const cloudAuth = await this.resolveCloudAuth();

    if (cloudAuth) {
      if (targetId && targetId !== LOCAL_GUEST_WORKSPACE_ID) {
        return { workspaceId: targetId, source: 'cloud', cloudAuth };
      }
      const list = await fsQueryWorkspacesForUser<Workspace>(cloudAuth.session.uid, cloudAuth.token);
      if (list.length === 0) {
        throw new Error('No cloud workspaces found for your account.');
      }
      saveAgentConfig({ workspaceId: list[0].id });
      return { workspaceId: list[0].id, source: 'cloud', cloudAuth };
    }

    const bridge = await isBridgeAlive();
    const localWsId = targetId || LOCAL_GUEST_WORKSPACE_ID;
    return {
      workspaceId: localWsId,
      source: bridge.alive ? 'bridge' : 'mirror',
      cloudAuth: null,
    };
  }

  async loadWorkspaceSnapshot(explicitWsId?: string): Promise<WorkspaceSnapshot> {
    const { workspaceId, cloudAuth } = await this.resolveWorkspaceId(explicitWsId);

    if (cloudAuth) {
      const ws = await fsGetDoc<Workspace>(`workspaces/${workspaceId}`, cloudAuth.token);
      if (!ws) {
        throw new Error(`Workspace ${workspaceId} not found or access denied.`);
      }
      const role: WorkspaceRole =
        ws.ownerUid === cloudAuth.session.uid
          ? 'admin'
          : ws.members?.[cloudAuth.session.uid]?.role ?? 'viewer';

      const [
        rigs,
        reels,
        bhaPresets,
        operations,
        slipCuts,
        stagedBatches,
        agentAudit,
        alertRules,
        alerts,
        webhookConfig,
      ] = await Promise.all([
        fsListCollection<Rig>(`workspaces/${workspaceId}/rigs`, cloudAuth.token),
        fsListCollection<Reel>(`workspaces/${workspaceId}/reels`, cloudAuth.token),
        fsListCollection<BhaPreset>(`workspaces/${workspaceId}/bhaPresets`, cloudAuth.token),
        fsListCollection<OperationEntry>(`workspaces/${workspaceId}/operations`, cloudAuth.token),
        fsListCollection<SlipCutEvent>(`workspaces/${workspaceId}/slipCuts`, cloudAuth.token),
        fsListCollection<StagedBatch>(`workspaces/${workspaceId}/stagedBatches`, cloudAuth.token).catch(() => []),
        fsListCollection<AgentAuditEntry>(`workspaces/${workspaceId}/agentAudit`, cloudAuth.token).catch(() => []),
        fsListCollection<AlertRule>(`workspaces/${workspaceId}/alertRules`, cloudAuth.token).catch(() => []),
        fsListCollection<AlertEvent>(`workspaces/${workspaceId}/alerts`, cloudAuth.token).catch(() => []),
        role === 'admin'
          ? fsGetDoc<WebhookConfig>(`workspaces/${workspaceId}/integrations/webhooks`, cloudAuth.token).catch(() => null)
          : Promise.resolve(null),
      ]);

      return {
        source: 'cloud',
        workspace: ws,
        rigs,
        reels: this.recomputeAllReels(reels, operations, slipCuts),
        bhaPresets,
        operations: [...operations].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)),
        slipCuts: [...slipCuts].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)),
        stagedBatches: [...stagedBatches].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
        agentAudit: [...agentAudit].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)),
        alertRules,
        alerts: [...alerts].sort((a, b) => (a.triggeredAt < b.triggeredAt ? 1 : -1)),
        webhookConfig,
      };
    }

    // Try live bridge state first
    const bridgeRes = await callBridge<WorkspaceDatasetBundle>('GET', '/api/v1/state');
    if (bridgeRes.ok && bridgeRes.data) {
      const b = bridgeRes.data;
      const ws = b.workspaces.find((w) => w.id === workspaceId) ?? b.workspaces[0];
      if (ws) {
        return {
          source: 'bridge',
          workspace: ws,
          rigs: b.rigs,
          reels: this.recomputeAllReels(b.reels, b.operations, b.slipCuts),
          bhaPresets: b.bhaPresets,
          operations: [...b.operations].sort((a, b2) => (a.timestamp < b2.timestamp ? 1 : -1)),
          slipCuts: [...b.slipCuts].sort((a, b2) => (a.timestamp < b2.timestamp ? 1 : -1)),
          stagedBatches: b.stagedBatches ?? [],
          agentAudit: b.agentAudit ?? [],
          alertRules: b.alertRules ?? [],
          alerts: b.alerts ?? [],
          webhookConfig: b.webhookConfig ?? null,
        };
      }
    }

    // Fallback to offline local mirror
    const mirror = loadLocalMirrorBundle();
    const ws = mirror.workspaces.find((w) => w.id === workspaceId) ?? mirror.workspaces[0];
    return {
      source: 'mirror',
      workspace: ws,
      rigs: mirror.rigs,
      reels: this.recomputeAllReels(mirror.reels, mirror.operations, mirror.slipCuts),
      bhaPresets: mirror.bhaPresets,
      operations: [...mirror.operations].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)),
      slipCuts: [...mirror.slipCuts].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)),
      stagedBatches: mirror.stagedBatches ?? [],
      agentAudit: mirror.agentAudit ?? [],
      alertRules: mirror.alertRules ?? [],
      alerts: mirror.alerts ?? [],
      webhookConfig: mirror.webhookConfig ?? null,
    };
  }

  private recomputeAllReels(
    reels: readonly Reel[],
    operations: readonly OperationEntry[],
    slipCuts: readonly SlipCutEvent[],
  ): Reel[] {
    return reels.map((reel) => recomputeReelStatsFromLogs(reel, operations, slipCuts).reel);
  }

  async getActorInfo(): Promise<{ uid: string; displayName: string; role?: WorkspaceRole }> {
    const cloudAuth = await this.resolveCloudAuth();
    if (cloudAuth) {
      return {
        uid: cloudAuth.session.uid,
        displayName: cloudAuth.session.displayName,
      };
    }
    return {
      uid: LOCAL_GUEST_UID,
      displayName: LOCAL_GUEST_NAME,
      role: 'admin',
    };
  }

  // ─── Mutation Primitives (Cloud Firestore + Bridge/Mirror) ─────────────────

  async writeDoc(collectionName: string, docId: string, data: Record<string, unknown>, explicitWsId?: string): Promise<void> {
    const { workspaceId, cloudAuth } = await this.resolveWorkspaceId(explicitWsId);
    const clean = stripUndefined(data);

    if (cloudAuth) {
      await fsSetDoc(`workspaces/${workspaceId}/${collectionName}/${docId}`, clean, cloudAuth.token);
      return;
    }

    // Local: apply via bridge if running AND update mirror
    await this.applyLocalMutation('put', collectionName, docId, clean);
  }

  async updateDocFields(
    collectionName: string,
    docId: string,
    fields: Record<string, unknown>,
    explicitWsId?: string,
  ): Promise<void> {
    const { workspaceId, cloudAuth } = await this.resolveWorkspaceId(explicitWsId);
    const clean = stripUndefined(fields);

    if (cloudAuth) {
      await fsUpdateFields(`workspaces/${workspaceId}/${collectionName}/${docId}`, clean, cloudAuth.token);
      return;
    }

    await this.applyLocalMutation('patch', collectionName, docId, clean);
  }

  async deleteDoc(collectionName: string, docId: string, explicitWsId?: string): Promise<void> {
    const { workspaceId, cloudAuth } = await this.resolveWorkspaceId(explicitWsId);
    if (cloudAuth) {
      await fsDeleteDoc(`workspaces/${workspaceId}/${collectionName}/${docId}`, cloudAuth.token);
      return;
    }
    await this.applyLocalMutation('delete', collectionName, docId, undefined);
  }

  async commitBatchWrites(ops: readonly FirestoreBatchOp[], explicitWsId?: string): Promise<void> {
    const { cloudAuth } = await this.resolveWorkspaceId(explicitWsId);
    if (cloudAuth) {
      await fsCommitBatch(
        ops.map((o) => ({ ...o, data: o.data ? stripUndefined(o.data) : undefined })),
        cloudAuth.token,
      );
      return;
    }

    for (const op of ops) {
      const parts = op.path.split('/');
      const col = parts[2];
      const docId = parts[3];
      if (!col || !docId) continue;
      if (op.type === 'delete') {
        await this.applyLocalMutation('delete', col, docId, undefined);
      } else {
        await this.applyLocalMutation('put', col, docId, stripUndefined(op.data ?? {}));
      }
    }
  }

  async recomputeAndPersistReel(reelId: string, explicitWsId?: string): Promise<Reel | null> {
    const snap = await this.loadWorkspaceSnapshot(explicitWsId);
    const targetReel = snap.reels.find((r) => r.id === reelId);
    if (!targetReel) return null;

    const res = recomputeReelStatsFromLogs(targetReel, snap.operations, snap.slipCuts);
    const now = new Date().toISOString();

    await this.updateDocFields(
      'reels',
      reelId,
      {
        remainingLengthFt: res.reel.remainingLengthFt,
        totalCutFt: res.reel.totalCutFt,
        accumulatedSlipFtUnCut: res.reel.accumulatedSlipFtUnCut,
        totalTonMiles: res.reel.totalTonMiles,
        tonMilesSinceLastSlip: res.reel.tonMilesSinceLastSlip,
        tonMilesSinceLastCut: res.reel.tonMilesSinceLastCut,
        slipsSinceLastCut: Math.round(res.reel.slipsSinceLastCut),
        updatedAt: now,
      },
      snap.workspace.id,
    );

    return res.reel;
  }

  private async applyLocalMutation(
    op: 'put' | 'patch' | 'delete',
    collectionName: string,
    docId: string,
    data: Record<string, unknown> | undefined,
  ): Promise<void> {
    const mirror = loadLocalMirrorBundle();

    const mutateArray = <T extends { id: string }>(arr: T[]): T[] => {
      if (op === 'delete') {
        return arr.filter((item) => item.id !== docId);
      }
      const idx = arr.findIndex((item) => item.id === docId);
      if (op === 'patch' && idx >= 0) {
        const next = [...arr];
        next[idx] = { ...next[idx], ...data } as T;
        return next;
      }
      const nextItem = (idx >= 0 ? { ...arr[idx], ...data } : data) as T;
      if (idx >= 0) {
        const next = [...arr];
        next[idx] = nextItem;
        return next;
      }
      return [...arr, nextItem];
    };

    switch (collectionName) {
      case 'rigs':
        mirror.rigs = mutateArray(mirror.rigs);
        break;
      case 'reels':
        mirror.reels = mutateArray(mirror.reels);
        break;
      case 'bhaPresets':
        mirror.bhaPresets = mutateArray(mirror.bhaPresets);
        break;
      case 'operations':
        mirror.operations = mutateArray(mirror.operations);
        break;
      case 'slipCuts':
        mirror.slipCuts = mutateArray(mirror.slipCuts);
        break;
      case 'stagedBatches':
        mirror.stagedBatches = mutateArray(mirror.stagedBatches ?? []);
        break;
      case 'agentAudit':
        mirror.agentAudit = mutateArray(mirror.agentAudit ?? []);
        break;
      case 'alertRules':
        mirror.alertRules = mutateArray(mirror.alertRules ?? []);
        break;
      case 'alerts':
        mirror.alerts = mutateArray(mirror.alerts ?? []);
        break;
      case 'integrations':
        if (docId === 'webhooks' && data) {
          mirror.webhookConfig = data as unknown as WebhookConfig;
        }
        break;
      default:
        break;
    }

    saveLocalMirrorBundle(mirror);

    // Push live command to open Electron app if reachable
    await callBridge('POST', '/api/v1/command', {
      action: 'local_mutation',
      payload: { op, collectionName, docId, data },
    });
  }

  // ─── Live App Control & Bridge Features ───────────────────────────────────

  async sendAppControl(cmd: AppControlCommand): Promise<{ delivered: boolean; error?: string }> {
    const res = await callBridge('POST', '/api/v1/command', cmd);
    return {
      delivered: res.ok,
      error: res.ok ? undefined : res.error || `Bridge HTTP ${res.status}`,
    };
  }

  async renderPdfViaBridge(
    html: string,
    orientation: 'portrait' | 'landscape' = 'portrait',
  ): Promise<string | null> {
    const res = await callBridge<{ ok?: boolean; base64Data?: string }>(
      'POST',
      '/api/v1/render-pdf',
      { html, orientation },
      25_000,
    );
    if (res.ok && res.data?.ok && res.data.base64Data) {
      return res.data.base64Data;
    }
    return null;
  }

  async sendBridgeNotification(title: string, body: string, page?: string): Promise<boolean> {
    const res = await callBridge('POST', '/api/v1/notify', { title, body, page }, 4_000);
    return res.ok;
  }
}
