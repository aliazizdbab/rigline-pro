/**
 * RigLine Pro — Offline Guest IndexedDB Store, Starter Sample Dataset & JSON Backup
 *
 * Uses `idb` (`rigline-pro-db`) for 100% offline-first persistence without requiring login.
 * Automatically falls back to an in-memory store in non-IndexedDB environments (e.g. Node tests).
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  buildApi9bSlipCutProgram,
  calculateOperationTonMiles,
  recomputeReelStatsFromLogs,
} from '../engine';
import type {
  AgentAuditEntry,
  AlertEvent,
  AlertRule,
  AppPreferences,
  BhaPreset,
  BhaSection,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  StagedBatch,
  WebhookConfig,
  Workspace,
} from '../types/domain';

// ─── Constants ────────────────────────────────────────────────────────────────

export const LOCAL_DB_NAME = 'rigline-pro-db';
export const LOCAL_DB_VERSION = 2;
export const LOCAL_GUEST_WORKSPACE_ID = 'local-guest-workspace';
export const LOCAL_GUEST_UID = 'local-guest';
export const LOCAL_GUEST_NAME = 'Rig Crew (Local)';
export const BACKUP_FORMAT = 'rigline-pro-backup';
export const BACKUP_SCHEMA_VERSION = 2;

export const DEFAULT_PREFERENCES: AppPreferences = {
  language: 'en',
  unitSystem: 'imperial',
  theme: 'dark',
  autoCheckUpdates: true,
  companyName: '',
  companyLogoDataUrl: undefined,
  reportLanguage: 'en',
  calculationMethod: 'api_rp_9b',
  agentSafetyMode: 'smart_safe',
  localBridgeEnabled: true,
};

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WorkspaceDatasetBundle {
  workspaces: Workspace[];
  rigs: Rig[];
  reels: Reel[];
  bhaPresets: BhaPreset[];
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
  stagedBatches?: StagedBatch[];
  agentAudit?: AgentAuditEntry[];
  alertRules?: AlertRule[];
  alerts?: AlertEvent[];
  webhookConfig?: WebhookConfig;
  preferences?: AppPreferences;
}

export interface RigLineBackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  appVersion: string;
  data: WorkspaceDatasetBundle;
}

interface PreferenceRecord {
  key: string;
  value: AppPreferences;
}

interface RigLineDBSchema extends DBSchema {
  workspaces: {
    key: string;
    value: Workspace;
  };
  rigs: {
    key: string;
    value: Rig;
    indexes: { 'by-workspace': string };
  };
  reels: {
    key: string;
    value: Reel;
    indexes: { 'by-workspace': string; 'by-rig': string };
  };
  bhaPresets: {
    key: string;
    value: BhaPreset;
    indexes: { 'by-workspace': string; 'by-rig': string };
  };
  operations: {
    key: string;
    value: OperationEntry;
    indexes: { 'by-workspace': string; 'by-rig': string; 'by-reel': string };
  };
  slipCuts: {
    key: string;
    value: SlipCutEvent;
    indexes: { 'by-workspace': string; 'by-rig': string; 'by-reel': string };
  };
  stagedBatches: {
    key: string;
    value: StagedBatch;
    indexes: { 'by-workspace': string };
  };
  agentAudit: {
    key: string;
    value: AgentAuditEntry;
    indexes: { 'by-workspace': string };
  };
  alertRules: {
    key: string;
    value: AlertRule;
    indexes: { 'by-workspace': string };
  };
  alerts: {
    key: string;
    value: AlertEvent;
    indexes: { 'by-workspace': string };
  };
  webhooks: {
    key: string;
    value: { workspaceId: string; config: WebhookConfig };
  };
  preferences: {
    key: string;
    value: PreferenceRecord;
  };
}

// ─── Storage Engine (IndexedDB + In-Memory Fallback) ──────────────────────────

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

let dbPromise: Promise<IDBPDatabase<RigLineDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<RigLineDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<RigLineDBSchema>(LOCAL_DB_NAME, LOCAL_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('workspaces')) {
          db.createObjectStore('workspaces', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('rigs')) {
          const store = db.createObjectStore('rigs', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
        }
        if (!db.objectStoreNames.contains('reels')) {
          const store = db.createObjectStore('reels', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
          store.createIndex('by-rig', 'rigId');
        }
        if (!db.objectStoreNames.contains('bhaPresets')) {
          const store = db.createObjectStore('bhaPresets', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
          store.createIndex('by-rig', 'rigId');
        }
        if (!db.objectStoreNames.contains('operations')) {
          const store = db.createObjectStore('operations', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
          store.createIndex('by-rig', 'rigId');
          store.createIndex('by-reel', 'reelId');
        }
        if (!db.objectStoreNames.contains('slipCuts')) {
          const store = db.createObjectStore('slipCuts', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
          store.createIndex('by-rig', 'rigId');
          store.createIndex('by-reel', 'reelId');
        }
        if (!db.objectStoreNames.contains('stagedBatches')) {
          const store = db.createObjectStore('stagedBatches', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
        }
        if (!db.objectStoreNames.contains('agentAudit')) {
          const store = db.createObjectStore('agentAudit', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
        }
        if (!db.objectStoreNames.contains('alertRules')) {
          const store = db.createObjectStore('alertRules', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
        }
        if (!db.objectStoreNames.contains('alerts')) {
          const store = db.createObjectStore('alerts', { keyPath: 'id' });
          store.createIndex('by-workspace', 'workspaceId');
        }
        if (!db.objectStoreNames.contains('webhooks')) {
          db.createObjectStore('webhooks', { keyPath: 'workspaceId' });
        }
        if (!db.objectStoreNames.contains('preferences')) {
          db.createObjectStore('preferences', { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

// In-memory fallback for environments without IndexedDB (e.g. Vitest in Node)
const memoryStore = {
  workspaces: new Map<string, Workspace>(),
  rigs: new Map<string, Rig>(),
  reels: new Map<string, Reel>(),
  bhaPresets: new Map<string, BhaPreset>(),
  operations: new Map<string, OperationEntry>(),
  slipCuts: new Map<string, SlipCutEvent>(),
  stagedBatches: new Map<string, StagedBatch>(),
  agentAudit: new Map<string, AgentAuditEntry>(),
  alertRules: new Map<string, AlertRule>(),
  alerts: new Map<string, AlertEvent>(),
  webhooks: new Map<string, WebhookConfig>(),
  preferences: { ...DEFAULT_PREFERENCES } as AppPreferences,
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

// ─── Default Guest Workspace Helper ───────────────────────────────────────────

export function createDefaultGuestWorkspace(companyName = ''): Workspace {
  const now = new Date().toISOString();
  return {
    id: LOCAL_GUEST_WORKSPACE_ID,
    name: 'Local Rig Workspace',
    companyName,
    ownerUid: LOCAL_GUEST_UID,
    inviteCode: 'LOCAL-OFFLINE',
    createdAt: now,
    updatedAt: now,
    memberUids: [LOCAL_GUEST_UID],
    members: {
      [LOCAL_GUEST_UID]: {
        uid: LOCAL_GUEST_UID,
        email: '',
        displayName: LOCAL_GUEST_NAME,
        role: 'admin',
        joinedAt: now,
      },
    },
  };
}

// ─── Starter API RP 9B Sample Dataset ─────────────────────────────────────────

/**
 * Creates a realistic, 100% API RP 9B-verified starter dataset ("Rig 42 — Well RUM-108")
 * with a 1-3/8" 6x19 S IWRC EIPS 5,000 ft reel, realistic rotary BHA preset,
 * historical operations, and slip/cut maintenance records.
 */
export function createStarterDataset(options?: {
  workspaceId?: string;
  workspaceName?: string;
  companyName?: string;
  createdByUid?: string;
  createdByName?: string;
}): WorkspaceDatasetBundle {
  const workspaceId = options?.workspaceId ?? LOCAL_GUEST_WORKSPACE_ID;
  const createdByUid = options?.createdByUid ?? LOCAL_GUEST_UID;
  const createdByName = options?.createdByName ?? 'Ahmed Al-Mansoor (Toolpusher)';
  const companyName = options?.companyName ?? 'Mesopotamia Energy Drilling Co.';
  const nowMs = Date.now();
  const isoDaysAgo = (days: number, hourOffset = 0) =>
    new Date(nowMs - days * 86_400_000 + hourOffset * 3_600_000).toISOString();

  const workspace: Workspace = {
    id: workspaceId,
    name: options?.workspaceName ?? 'Rig 42 Operations (Sample)',
    companyName,
    ownerUid: createdByUid,
    inviteCode: 'LOCAL-OFFLINE',
    createdAt: isoDaysAgo(21),
    updatedAt: isoDaysAgo(0),
    memberUids: [createdByUid],
    members: {
      [createdByUid]: {
        uid: createdByUid,
        email: '',
        displayName: createdByName,
        role: 'admin',
        joinedAt: isoDaysAgo(21),
      },
    },
  };

  const rigId = `rig-sample-42`;
  const reelId = `reel-sample-1375`;
  const presetId = `bha-sample-1225`;

  const rig: Rig = {
    id: rigId,
    workspaceId,
    name: 'Rig 42 — Well RUM-108',
    wellName: 'RUM-108',
    contractorName: 'Al-Faw Drilling Services',
    derrickHeightFt: 142,
    drumDiameterIn: 28,
    travelingBlockWeightLbs: 48_000,
    stringUpLengthFt: 1_650,
    numberOfLines: 12,
    defaultStandLengthFt: 93,
    defaultDrillingFactor: 3,
    activeReelId: reelId,
    createdAt: isoDaysAgo(21),
    updatedAt: isoDaysAgo(0),
  };

  const builtProgram = buildApi9bSlipCutProgram({
    ropeDiameterIn: 1.375,
    derrickHeightFt: rig.derrickHeightFt,
    drumDiameterIn: rig.drumDiameterIn,
    safetyFactor: 3.5,
    slipsBeforeCut: 4,
    warningThresholdPct: 80,
    minReserveLengthFt: 350,
    grade: 'EIPS',
  });

  const initialReel: Reel = {
    id: reelId,
    workspaceId,
    rigId,
    serialNumber: 'BR-2026-1375-042',
    manufacturer: 'Bridon-Bekaert',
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
    installedDate: isoDaysAgo(21).slice(0, 10),
    status: 'active',
    program: builtProgram.program,
    notes: 'API Spec 9A certified 1-3/8" 6x19 Seale IWRC EIPS rotary drilling line.',
    createdAt: isoDaysAgo(21),
    updatedAt: isoDaysAgo(0),
  };

  const bhaSections: BhaSection[] = [
    {
      id: 'sec-motor-mwd',
      name: '9-5/8" Mud Motor + MWD/LWD',
      type: 'tool',
      lengthFt: 65,
      totalWeightLbs: 6_200,
    },
    {
      id: 'sec-dc-8',
      name: '8" Spiral Drill Collars (6 jts)',
      type: 'drill_collar',
      lengthFt: 180,
      weightPerFtLbs: 147,
    },
    {
      id: 'sec-dc-65',
      name: '6-1/2" Drill Collars (9 jts)',
      type: 'drill_collar',
      lengthFt: 270,
      weightPerFtLbs: 91.5,
    },
    {
      id: 'sec-hwdp-5',
      name: '5" HWDP (15 jts)',
      type: 'hwdp',
      lengthFt: 450,
      weightPerFtLbs: 49.3,
    },
  ];

  const bhaPreset: BhaPreset = {
    id: presetId,
    workspaceId,
    rigId,
    name: '12-1/4" Intermediate BHA (5" 19.5# DP)',
    drillPipeWeightLbFt: 19.5,
    standLengthFt: 93,
    sections: bhaSections,
    notes: 'Standard directional intermediate section assembly for Well RUM-108.',
    updatedAt: isoDaysAgo(18),
  };

  const makeOp = (
    id: string,
    daysAgo: number,
    hourOffset: number,
    tour: 'day' | 'night',
    operationType: OperationEntry['operationType'],
    depthFromFt: number,
    depthToFt: number,
    mudWeightPpg: number,
    notes: string,
    extra?: Partial<OperationEntry>,
  ): OperationEntry => {
    const dpWeight = extra?.drillPipeWeightLbFt ?? 19.5;
    const standLen = extra?.standLengthFt ?? rig.defaultStandLengthFt;
    const calc = calculateOperationTonMiles({
      operationType,
      inputMode: extra?.inputMode ?? 'bha',
      isOneWay: extra?.isOneWay,
      depthFromFt,
      depthToFt,
      standLengthFt: standLen,
      mudWeightPpg,
      drillPipeWeightLbFt: dpWeight,
      travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
      bhaSections: operationType === 'casing' ? undefined : bhaSections,
      drillingFactor: operationType === 'drilling' ? 3 : undefined,
      cycleCount: extra?.cycleCount,
      strokeLengthFt: extra?.strokeLengthFt,
      hookLoadLbs: extra?.hookLoadLbs,
    });

    return {
      id,
      workspaceId,
      rigId,
      reelId,
      wellName: rig.wellName,
      timestamp: isoDaysAgo(daysAgo, hourOffset),
      tour,
      operationType,
      isOneWay: extra?.isOneWay,
      inputMode: extra?.inputMode ?? 'bha',
      depthFromFt,
      depthToFt,
      standLengthFt: standLen,
      mudWeightPpg,
      buoyancyFactor: calc.buoyancyFactor,
      drillPipeWeightLbFt: dpWeight,
      buoyedPipeWeightLbFt: calc.buoyedPipeWeightLbFt,
      travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
      excessBhaWeightLbs: calc.excessBhaWeightLbs,
      drillingFactor: operationType === 'drilling' ? 3 : undefined,
      bhaSections: operationType === 'casing' ? undefined : clone(bhaSections),
      cycleCount: extra?.cycleCount,
      strokeLengthFt: extra?.strokeLengthFt,
      hookLoadLbs: extra?.hookLoadLbs,
      tonMiles: calc.tonMiles,
      cumulativeReelTonMiles: 0,
      tonMilesSinceLastSlipAfter: 0,
      tonMilesSinceLastCutAfter: 0,
      notes,
      createdByUid,
      createdByName,
    };
  };

  const rawOperations: OperationEntry[] = [
    makeOp(
      'op-sample-01',
      16,
      2,
      'day',
      'drilling',
      4_200,
      7_450,
      10.2,
      'Drilled 12-1/4" intermediate section from 4,200 ft to 7,450 ft.',
    ),
    makeOp(
      'op-sample-02',
      14,
      8,
      'night',
      'round_trip',
      0,
      7_450,
      10.4,
      'Bit trip — pulled dull PDC bit and ran new 12-1/4" bit to bottom.',
    ),
    makeOp(
      'op-sample-03',
      11,
      4,
      'day',
      'drilling',
      7_450,
      9_800,
      10.8,
      'Drilled ahead to 9,800 ft MD with controlled ROP.',
    ),
    makeOp(
      'op-sample-04',
      9,
      6,
      'night',
      'short_trip',
      9_800,
      6_200,
      10.8,
      'Wiper trip to 9-5/8" shoe at 6,200 ft and back to bottom before logging.',
    ),
    makeOp(
      'op-sample-05',
      7,
      3,
      'day',
      'round_trip',
      0,
      9_800,
      11.0,
      'POOH for wireline logging & RIH cleanout assembly.',
    ),
    makeOp(
      'op-sample-06',
      5,
      10,
      'night',
      'casing',
      0,
      9_780,
      11.0,
      'Ran 9-5/8" 47 lb/ft L-80 intermediate casing to 9,780 ft.',
      { drillPipeWeightLbFt: 47, standLengthFt: 40, inputMode: 'quick' },
    ),
    makeOp(
      'op-sample-07',
      3,
      5,
      'day',
      'drilling',
      9_780,
      11_350,
      11.6,
      'Drilled out shoe track and 8-1/2" reservoir section to 11,350 ft.',
    ),
    makeOp(
      'op-sample-08',
      1,
      4,
      'day',
      'round_trip',
      0,
      11_350,
      11.8,
      'Round trip for MWD battery swap and bit inspection at 11,350 ft.',
    ),
  ];

  const rawSlipCuts: SlipCutEvent[] = [
    {
      id: 'sc-sample-01',
      workspaceId,
      rigId,
      reelId,
      timestamp: isoDaysAgo(13, 12),
      tour: 'day',
      action: 'slip',
      slippedLengthFt: builtProgram.program.slipLengthFt,
      cutLengthFt: 0,
      tonMilesAtEvent: 0,
      tonMilesSincePrevSlip: 0,
      tonMilesSincePrevCut: 0,
      remainingLengthAfterFt: 5_000,
      notes: 'Routine slip #1 after bit trip at 7,450 ft.',
      createdByUid,
      createdByName,
    },
    {
      id: 'sc-sample-02',
      workspaceId,
      rigId,
      reelId,
      timestamp: isoDaysAgo(8, 12),
      tour: 'day',
      action: 'slip',
      slippedLengthFt: builtProgram.program.slipLengthFt,
      cutLengthFt: 0,
      tonMilesAtEvent: 0,
      tonMilesSincePrevSlip: 0,
      tonMilesSincePrevCut: 0,
      remainingLengthAfterFt: 5_000,
      notes: 'Routine slip #2 prior to casing run.',
      createdByUid,
      createdByName,
    },
    {
      id: 'sc-sample-03',
      workspaceId,
      rigId,
      reelId,
      timestamp: isoDaysAgo(4, 14),
      tour: 'day',
      action: 'slip_and_cut',
      slippedLengthFt: builtProgram.program.slipLengthFt,
      cutLengthFt: builtProgram.program.cutLengthFt,
      tonMilesAtEvent: 0,
      tonMilesSincePrevSlip: 0,
      tonMilesSincePrevCut: 0,
      remainingLengthAfterFt: 5_000,
      notes: 'Scheduled API RP 9B slip & cut post 9-5/8" casing job; dead-line anchor inspected.',
      createdByUid,
      createdByName,
    },
  ];

  const recomputed = recomputeReelStatsFromLogs(initialReel, rawOperations, rawSlipCuts);

  return {
    workspaces: [workspace],
    rigs: [rig],
    reels: [recomputed.reel],
    bhaPresets: [bhaPreset],
    operations: recomputed.operations,
    slipCuts: recomputed.slipCuts,
  };
}

// ─── Local IndexedDB CRUD Operations ──────────────────────────────────────────

export const localStore = {
  // Preferences
  async getPreferences(): Promise<AppPreferences> {
    if (!hasIndexedDb()) {
      return clone(memoryStore.preferences);
    }
    const db = await getDb();
    const record = await db.get('preferences', 'app');
    return record?.value
      ? { ...DEFAULT_PREFERENCES, ...record.value }
      : { ...DEFAULT_PREFERENCES };
  },

  async savePreferences(prefs: Partial<AppPreferences>): Promise<AppPreferences> {
    const current = await this.getPreferences();
    const next: AppPreferences = { ...current, ...prefs };
    if (!hasIndexedDb()) {
      memoryStore.preferences = clone(next);
      return next;
    }
    const db = await getDb();
    await db.put('preferences', { key: 'app', value: next });
    return next;
  },

  // Workspaces
  async getWorkspaces(): Promise<Workspace[]> {
    if (!hasIndexedDb()) {
      const list = Array.from(memoryStore.workspaces.values()).map(clone);
      if (list.length === 0) {
        const ws = createDefaultGuestWorkspace();
        memoryStore.workspaces.set(ws.id, clone(ws));
        return [ws];
      }
      return list;
    }
    const db = await getDb();
    const list = await db.getAll('workspaces');
    if (list.length === 0) {
      const ws = createDefaultGuestWorkspace();
      await db.put('workspaces', ws);
      return [ws];
    }
    return list;
  },

  async putWorkspace(workspace: Workspace): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.workspaces.set(workspace.id, clone(workspace));
      return;
    }
    const db = await getDb();
    await db.put('workspaces', workspace);
  },

  // Rigs
  async getRigs(workspaceId?: string): Promise<Rig[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.rigs.values()).map(clone);
      return workspaceId ? all.filter((r) => r.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('rigs', 'by-workspace', workspaceId)
      : db.getAll('rigs');
  },

  async putRig(rig: Rig): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.rigs.set(rig.id, clone(rig));
      return;
    }
    const db = await getDb();
    await db.put('rigs', rig);
  },

  async deleteRig(rigId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.rigs.delete(rigId);
      return;
    }
    const db = await getDb();
    await db.delete('rigs', rigId);
  },

  // Reels
  async getReels(workspaceId?: string): Promise<Reel[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.reels.values()).map(clone);
      return workspaceId ? all.filter((r) => r.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('reels', 'by-workspace', workspaceId)
      : db.getAll('reels');
  },

  async getReel(reelId: string): Promise<Reel | undefined> {
    if (!hasIndexedDb()) {
      const item = memoryStore.reels.get(reelId);
      return item ? clone(item) : undefined;
    }
    const db = await getDb();
    return db.get('reels', reelId);
  },

  async putReel(reel: Reel): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.reels.set(reel.id, clone(reel));
      return;
    }
    const db = await getDb();
    await db.put('reels', reel);
  },

  async deleteReel(reelId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.reels.delete(reelId);
      return;
    }
    const db = await getDb();
    await db.delete('reels', reelId);
  },

  // BHA Presets
  async getBhaPresets(workspaceId?: string): Promise<BhaPreset[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.bhaPresets.values()).map(clone);
      return workspaceId ? all.filter((p) => p.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('bhaPresets', 'by-workspace', workspaceId)
      : db.getAll('bhaPresets');
  },

  async putBhaPreset(preset: BhaPreset): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.bhaPresets.set(preset.id, clone(preset));
      return;
    }
    const db = await getDb();
    await db.put('bhaPresets', preset);
  },

  async deleteBhaPreset(presetId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.bhaPresets.delete(presetId);
      return;
    }
    const db = await getDb();
    await db.delete('bhaPresets', presetId);
  },

  // Operations
  async getOperations(workspaceId?: string): Promise<OperationEntry[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.operations.values()).map(clone);
      return workspaceId ? all.filter((o) => o.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('operations', 'by-workspace', workspaceId)
      : db.getAll('operations');
  },

  async getOperationsByReel(reelId: string): Promise<OperationEntry[]> {
    if (!hasIndexedDb()) {
      return Array.from(memoryStore.operations.values())
        .filter((o) => o.reelId === reelId)
        .map(clone);
    }
    const db = await getDb();
    return db.getAllFromIndex('operations', 'by-reel', reelId);
  },

  async putOperation(operation: OperationEntry): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.operations.set(operation.id, clone(operation));
      return;
    }
    const db = await getDb();
    await db.put('operations', operation);
  },

  async putOperationsBatch(operations: readonly OperationEntry[]): Promise<void> {
    if (operations.length === 0) return;
    if (!hasIndexedDb()) {
      for (const op of operations) memoryStore.operations.set(op.id, clone(op));
      return;
    }
    const db = await getDb();
    const tx = db.transaction('operations', 'readwrite');
    for (const op of operations) {
      await tx.store.put(op);
    }
    await tx.done;
  },

  async deleteOperation(operationId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.operations.delete(operationId);
      return;
    }
    const db = await getDb();
    await db.delete('operations', operationId);
  },

  // Slip & Cut Events
  async getSlipCuts(workspaceId?: string): Promise<SlipCutEvent[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.slipCuts.values()).map(clone);
      return workspaceId ? all.filter((e) => e.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('slipCuts', 'by-workspace', workspaceId)
      : db.getAll('slipCuts');
  },

  async getSlipCutsByReel(reelId: string): Promise<SlipCutEvent[]> {
    if (!hasIndexedDb()) {
      return Array.from(memoryStore.slipCuts.values())
        .filter((e) => e.reelId === reelId)
        .map(clone);
    }
    const db = await getDb();
    return db.getAllFromIndex('slipCuts', 'by-reel', reelId);
  },

  async putSlipCut(event: SlipCutEvent): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.slipCuts.set(event.id, clone(event));
      return;
    }
    const db = await getDb();
    await db.put('slipCuts', event);
  },

  async putSlipCutsBatch(events: readonly SlipCutEvent[]): Promise<void> {
    if (events.length === 0) return;
    if (!hasIndexedDb()) {
      for (const ev of events) memoryStore.slipCuts.set(ev.id, clone(ev));
      return;
    }
    const db = await getDb();
    const tx = db.transaction('slipCuts', 'readwrite');
    for (const ev of events) {
      await tx.store.put(ev);
    }
    await tx.done;
  },

  async deleteSlipCut(eventId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.slipCuts.delete(eventId);
      return;
    }
    const db = await getDb();
    await db.delete('slipCuts', eventId);
  },

  // Staged Batches
  async getStagedBatches(workspaceId?: string): Promise<StagedBatch[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.stagedBatches.values()).map(clone);
      return workspaceId ? all.filter((b) => b.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('stagedBatches', 'by-workspace', workspaceId)
      : db.getAll('stagedBatches');
  },

  async getStagedBatch(batchId: string): Promise<StagedBatch | undefined> {
    if (!hasIndexedDb()) {
      const item = memoryStore.stagedBatches.get(batchId);
      return item ? clone(item) : undefined;
    }
    const db = await getDb();
    return db.get('stagedBatches', batchId);
  },

  async putStagedBatch(batch: StagedBatch): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.stagedBatches.set(batch.id, clone(batch));
      return;
    }
    const db = await getDb();
    await db.put('stagedBatches', batch);
  },

  async deleteStagedBatch(batchId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.stagedBatches.delete(batchId);
      return;
    }
    const db = await getDb();
    await db.delete('stagedBatches', batchId);
  },

  // Agent Audit Log
  async getAgentAudit(workspaceId?: string): Promise<AgentAuditEntry[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.agentAudit.values()).map(clone);
      return workspaceId ? all.filter((a) => a.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('agentAudit', 'by-workspace', workspaceId)
      : db.getAll('agentAudit');
  },

  async putAgentAudit(entry: AgentAuditEntry): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.agentAudit.set(entry.id, clone(entry));
      return;
    }
    const db = await getDb();
    await db.put('agentAudit', entry);
  },

  // Alert Rules
  async getAlertRules(workspaceId?: string): Promise<AlertRule[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.alertRules.values()).map(clone);
      return workspaceId ? all.filter((r) => r.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('alertRules', 'by-workspace', workspaceId)
      : db.getAll('alertRules');
  },

  async putAlertRule(rule: AlertRule): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.alertRules.set(rule.id, clone(rule));
      return;
    }
    const db = await getDb();
    await db.put('alertRules', rule);
  },

  async deleteAlertRule(ruleId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.alertRules.delete(ruleId);
      return;
    }
    const db = await getDb();
    await db.delete('alertRules', ruleId);
  },

  // Alert Events
  async getAlerts(workspaceId?: string): Promise<AlertEvent[]> {
    if (!hasIndexedDb()) {
      const all = Array.from(memoryStore.alerts.values()).map(clone);
      return workspaceId ? all.filter((a) => a.workspaceId === workspaceId) : all;
    }
    const db = await getDb();
    return workspaceId
      ? db.getAllFromIndex('alerts', 'by-workspace', workspaceId)
      : db.getAll('alerts');
  },

  async putAlert(alert: AlertEvent): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.alerts.set(alert.id, clone(alert));
      return;
    }
    const db = await getDb();
    await db.put('alerts', alert);
  },

  async deleteAlert(alertId: string): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.alerts.delete(alertId);
      return;
    }
    const db = await getDb();
    await db.delete('alerts', alertId);
  },

  // Webhooks Config
  async getWebhookConfig(workspaceId: string): Promise<WebhookConfig | null> {
    if (!hasIndexedDb()) {
      const cfg = memoryStore.webhooks.get(workspaceId);
      return cfg ? clone(cfg) : null;
    }
    const db = await getDb();
    const row = await db.get('webhooks', workspaceId);
    return row?.config ?? null;
  },

  async saveWebhookConfig(workspaceId: string, config: WebhookConfig): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.webhooks.set(workspaceId, clone(config));
      return;
    }
    const db = await getDb();
    await db.put('webhooks', { workspaceId, config });
  },

  // Full Bundle Helpers
  async getFullBundle(): Promise<WorkspaceDatasetBundle> {
    const [
      workspaces,
      rigs,
      reels,
      bhaPresets,
      operations,
      slipCuts,
      stagedBatches,
      agentAudit,
      alertRules,
      alerts,
      preferences,
    ] = await Promise.all([
      this.getWorkspaces(),
      this.getRigs(),
      this.getReels(),
      this.getBhaPresets(),
      this.getOperations(),
      this.getSlipCuts(),
      this.getStagedBatches(),
      this.getAgentAudit(),
      this.getAlertRules(),
      this.getAlerts(),
      this.getPreferences(),
    ]);

    return {
      workspaces,
      rigs,
      reels,
      bhaPresets,
      operations,
      slipCuts,
      stagedBatches,
      agentAudit,
      alertRules,
      alerts,
      preferences,
    };
  },

  async clearWorkspaceData(keepPreferences = true): Promise<void> {
    if (!hasIndexedDb()) {
      memoryStore.workspaces.clear();
      memoryStore.rigs.clear();
      memoryStore.reels.clear();
      memoryStore.bhaPresets.clear();
      memoryStore.operations.clear();
      memoryStore.slipCuts.clear();
      memoryStore.stagedBatches.clear();
      memoryStore.agentAudit.clear();
      memoryStore.alertRules.clear();
      memoryStore.alerts.clear();
      memoryStore.webhooks.clear();
      if (!keepPreferences) {
        memoryStore.preferences = { ...DEFAULT_PREFERENCES };
      }
      return;
    }
    const db = await getDb();
    const stores = keepPreferences
      ? ([
          'workspaces',
          'rigs',
          'reels',
          'bhaPresets',
          'operations',
          'slipCuts',
          'stagedBatches',
          'agentAudit',
          'alertRules',
          'alerts',
          'webhooks',
        ] as const)
      : ([
          'workspaces',
          'rigs',
          'reels',
          'bhaPresets',
          'operations',
          'slipCuts',
          'stagedBatches',
          'agentAudit',
          'alertRules',
          'alerts',
          'webhooks',
          'preferences',
        ] as const);

    const tx = db.transaction(stores, 'readwrite');
    for (const name of stores) {
      await tx.objectStore(name).clear();
    }
    await tx.done;
  },

  async replaceLocalBundle(bundle: WorkspaceDatasetBundle): Promise<void> {
    await this.clearWorkspaceData(!bundle.preferences);

    const workspaces =
      bundle.workspaces.length > 0 ? bundle.workspaces : [createDefaultGuestWorkspace()];

    if (!hasIndexedDb()) {
      for (const w of workspaces) memoryStore.workspaces.set(w.id, clone(w));
      for (const r of bundle.rigs) memoryStore.rigs.set(r.id, clone(r));
      for (const rl of bundle.reels) memoryStore.reels.set(rl.id, clone(rl));
      for (const bp of bundle.bhaPresets) memoryStore.bhaPresets.set(bp.id, clone(bp));
      for (const op of bundle.operations) memoryStore.operations.set(op.id, clone(op));
      for (const sc of bundle.slipCuts) memoryStore.slipCuts.set(sc.id, clone(sc));
      for (const sb of bundle.stagedBatches ?? []) memoryStore.stagedBatches.set(sb.id, clone(sb));
      for (const au of bundle.agentAudit ?? []) memoryStore.agentAudit.set(au.id, clone(au));
      for (const ar of bundle.alertRules ?? []) memoryStore.alertRules.set(ar.id, clone(ar));
      for (const al of bundle.alerts ?? []) memoryStore.alerts.set(al.id, clone(al));
      if (bundle.preferences) {
        memoryStore.preferences = { ...DEFAULT_PREFERENCES, ...clone(bundle.preferences) };
      }
      return;
    }

    const db = await getDb();
    const tx = db.transaction(
      [
        'workspaces',
        'rigs',
        'reels',
        'bhaPresets',
        'operations',
        'slipCuts',
        'stagedBatches',
        'agentAudit',
        'alertRules',
        'alerts',
        'preferences',
      ],
      'readwrite',
    );
    for (const w of workspaces) await tx.objectStore('workspaces').put(w);
    for (const r of bundle.rigs) await tx.objectStore('rigs').put(r);
    for (const rl of bundle.reels) await tx.objectStore('reels').put(rl);
    for (const bp of bundle.bhaPresets) await tx.objectStore('bhaPresets').put(bp);
    for (const op of bundle.operations) await tx.objectStore('operations').put(op);
    for (const sc of bundle.slipCuts) await tx.objectStore('slipCuts').put(sc);
    for (const sb of bundle.stagedBatches ?? []) await tx.objectStore('stagedBatches').put(sb);
    for (const au of bundle.agentAudit ?? []) await tx.objectStore('agentAudit').put(au);
    for (const ar of bundle.alertRules ?? []) await tx.objectStore('alertRules').put(ar);
    for (const al of bundle.alerts ?? []) await tx.objectStore('alerts').put(al);
    if (bundle.preferences) {
      await tx.objectStore('preferences').put({
        key: 'app',
        value: { ...DEFAULT_PREFERENCES, ...bundle.preferences },
      });
    }
    await tx.done;
  },

  async seedStarterDataset(): Promise<WorkspaceDatasetBundle> {
    const starter = createStarterDataset();
    await this.replaceLocalBundle(starter);
    return starter;
  },
};

// ─── Full JSON Backup Export & Validated Import ───────────────────────────────

export function exportBackupJson(
  bundle: WorkspaceDatasetBundle,
  appVersion = '1.0.0',
): string {
  const payload: RigLineBackupFile = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion,
    data: {
      workspaces: bundle.workspaces ?? [],
      rigs: bundle.rigs ?? [],
      reels: bundle.reels ?? [],
      bhaPresets: bundle.bhaPresets ?? [],
      operations: bundle.operations ?? [],
      slipCuts: bundle.slipCuts ?? [],
      preferences: bundle.preferences,
    },
  };
  return JSON.stringify(payload, null, 2);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertArrayOfRecords(value: unknown, fieldName: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new Error(`Invalid backup: "${fieldName}" must be an array.`);
  }
  for (let i = 0; i < value.length; i++) {
    if (!isObjectRecord(value[i])) {
      throw new Error(`Invalid backup: "${fieldName}[${i}]" must be an object.`);
    }
  }
  return value as Record<string, unknown>[];
}

/**
 * Parses and validates a RigLine Pro JSON backup file, recomputing reel totals
 * from logs so restored state is guaranteed 100% consistent.
 */
export function parseBackupJson(jsonText: string): RigLineBackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON syntax in backup file.');
  }

  if (!isObjectRecord(parsed)) {
    throw new Error('Invalid backup: root must be a JSON object.');
  }

  if (parsed.format !== BACKUP_FORMAT) {
    throw new Error(
      `Invalid backup format: expected "${BACKUP_FORMAT}", got "${String(parsed.format ?? '')}".`,
    );
  }

  if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion < 1) {
    throw new Error('Invalid backup: unsupported schemaVersion.');
  }

  if (!isObjectRecord(parsed.data)) {
    throw new Error('Invalid backup: missing "data" object.');
  }

  const data = parsed.data;
  const workspacesRaw = assertArrayOfRecords(data.workspaces ?? [], 'data.workspaces');
  const rigsRaw = assertArrayOfRecords(data.rigs ?? [], 'data.rigs');
  const reelsRaw = assertArrayOfRecords(data.reels ?? [], 'data.reels');
  const bhaPresetsRaw = assertArrayOfRecords(data.bhaPresets ?? [], 'data.bhaPresets');
  const operationsRaw = assertArrayOfRecords(data.operations ?? [], 'data.operations');
  const slipCutsRaw = assertArrayOfRecords(data.slipCuts ?? [], 'data.slipCuts');

  // Spot-validate essential required keys on every domain record
  for (const r of rigsRaw) {
    if (typeof r.id !== 'string' || typeof r.name !== 'string') {
      throw new Error('Invalid backup: rig record missing required "id" or "name".');
    }
  }
  for (const rl of reelsRaw) {
    if (
      typeof rl.id !== 'string' ||
      typeof rl.rigId !== 'string' ||
      typeof rl.initialLengthFt !== 'number' ||
      !isObjectRecord(rl.program)
    ) {
      throw new Error('Invalid backup: reel record missing required fields or slip-cut program.');
    }
  }
  for (const op of operationsRaw) {
    if (
      typeof op.id !== 'string' ||
      typeof op.reelId !== 'string' ||
      typeof op.tonMiles !== 'number' ||
      typeof op.timestamp !== 'string'
    ) {
      throw new Error('Invalid backup: operation record missing required fields.');
    }
  }
  for (const sc of slipCutsRaw) {
    if (
      typeof sc.id !== 'string' ||
      typeof sc.reelId !== 'string' ||
      (sc.action !== 'slip' && sc.action !== 'slip_and_cut')
    ) {
      throw new Error('Invalid backup: slip/cut record missing required fields.');
    }
  }

  const workspaces = workspacesRaw as unknown as Workspace[];
  const rigs = rigsRaw as unknown as Rig[];
  let reels = reelsRaw as unknown as Reel[];
  const bhaPresets = bhaPresetsRaw as unknown as BhaPreset[];
  let operations = operationsRaw as unknown as OperationEntry[];
  let slipCuts = slipCutsRaw as unknown as SlipCutEvent[];

  // Recompute all reels deterministically from logs to guarantee integrity after restore
  reels = reels.map((reel) => {
    const res = recomputeReelStatsFromLogs(reel, operations, slipCuts);
    operations = res.operations;
    slipCuts = res.slipCuts;
    return res.reel;
  });

  const preferences = isObjectRecord(data.preferences)
    ? ({ ...DEFAULT_PREFERENCES, ...(data.preferences as Partial<AppPreferences>) } as AppPreferences)
    : undefined;

  return {
    format: BACKUP_FORMAT,
    schemaVersion: parsed.schemaVersion,
    exportedAt:
      typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : '1.0.0',
    data: {
      workspaces,
      rigs,
      reels,
      bhaPresets,
      operations,
      slipCuts,
      preferences,
    },
  };
}
