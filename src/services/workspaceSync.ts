/**
 * RigLine Pro — Unified Data & Team Workspace Sync Service
 *
 * Abstracts BOTH Offline Guest Mode (IndexedDB via localStore) AND Cloud Firebase
 * Team Workspaces (Firestore offline-persistent collections + real-time listeners).
 *
 * Strictly aligned with hardened `firestore.rules`:
 *  1. Self-join `lastUsedInviteCode` format: `${uid}:${code}`
 *  2. Admin member-role change includes `lastModifiedMemberUid: targetUid`
 *  3. Document `id` & `workspaceId` parity + strict `hasOnly` allowed keys + `stripUndefined`
 *  4. High-entropy invite codes matching `^[A-Za-z0-9_-]{6,40}$`
 *  5. ISO 8601 / YYYY-MM-DD date strings & raster-only base64 logo validation (<= 350KB, no SVG)
 *  6. Integer coercion (`numberOfLines`, `defaultDrillingFactor`, `slipsBeforeCut`, `slipsSinceLastCut`)
 *     and BHA sections capped at <= 25 items
 *  7. Editor-safe reel counter updates (only the 8 allowed fields on `reels/{reelId}`) &
 *     client-side deterministic chronological replay via `recomputeReelStatsFromLogs`
 */

import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type SnapshotMetadata,
  type Unsubscribe,
} from 'firebase/firestore';
import { recomputeReelStatsFromLogs } from '../engine';
import type {
  AgentAuditEntry,
  AlertEvent,
  AlertRule,
  AppPreferences,
  BhaPreset,
  BhaSection,
  DataEntrySource,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  SlipCutProgram,
  StagedBatch,
  WebhookConfig,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '../types/domain';
import { db, type AuthUser } from './firebase';
import {
  LOCAL_GUEST_NAME,
  LOCAL_GUEST_UID,
  LOCAL_GUEST_WORKSPACE_ID,
  createDefaultGuestWorkspace,
  localStore,
  type WorkspaceDatasetBundle,
} from './localStore';

// ─── Public Types ─────────────────────────────────────────────────────────────

export type WorkspaceMode = 'local' | 'cloud';

export type SyncStatusState =
  | 'synced'
  | 'pending_writes'
  | 'offline_local'
  | 'guest_local'
  | 'connecting'
  | 'error';

export interface SyncMetadata {
  status: SyncStatusState;
  fromCache: boolean;
  hasPendingWrites: boolean;
  isOnline: boolean;
  lastUpdatedAt: string;
  error?: string;
}

export interface SyncContext {
  mode: WorkspaceMode;
  workspaceId: string;
  user?: Pick<AuthUser, 'uid' | 'email' | 'displayName'> | null;
  role?: WorkspaceRole;
}

export interface WorkspaceDataSnapshot {
  workspace: Workspace | null;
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
  sync: SyncMetadata;
}

export interface MigrationResult {
  workspace: Workspace;
  counts: {
    rigs: number;
    reels: number;
    bhaPresets: number;
    operations: number;
    slipCuts: number;
  };
}

// ─── Utility & Sanitization Helpers ───────────────────────────────────────────

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const FIRESTORE_BATCH_LIMIT = 450;
const MAX_BHA_SECTIONS = 25;
const MAX_LOGO_DATA_URL_CHARS = 350_000;

const ALLOWED_RASTER_DATA_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/jpg;base64,',
  'data:image/webp;base64,',
  'data:image/gif;base64,',
] as const;

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Generates a high-entropy invite code formatted as `RLP-XXXX-XXXX-XXXX`
 * matching `^[A-Za-z0-9_-]{6,40}$`.
 */
export function generateInviteCode(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return `RLP-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/**
 * Validates that a company logo data URL is either empty or a raster base64 data URL
 * (PNG, JPEG, WEBP, GIF) within the Firestore 350 KB limit (SVG is explicitly rejected).
 */
export function isValidRasterLogoDataUrl(val: string | undefined | null): boolean {
  if (!val) return true;
  if (val.length < 24 || val.length > MAX_LOGO_DATA_URL_CHARS) return false;
  return ALLOWED_RASTER_DATA_PREFIXES.some((prefix) => val.startsWith(prefix));
}

function assertValidLogoDataUrl(val: string | undefined | null): string | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  if (!isValidRasterLogoDataUrl(val)) {
    throw new Error(
      'Company logo must be a PNG, JPEG, WEBP, or GIF image under 250 KB (SVG is not allowed).',
    );
  }
  return val;
}

function clampFinite(val: number, min: number, max: number, fallback = 0): number {
  const n = Number.isFinite(val) ? val : fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(val: number, min: number, max: number, fallback = 0): number {
  return Math.round(clampFinite(val, min, max, fallback));
}

function ensureIsoDateString(raw: string | undefined, fallback?: string): string {
  if (raw && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(raw)) {
    return raw.slice(0, 40);
  }
  return fallback ?? new Date().toISOString();
}

/**
 * Deeply strips `undefined` properties because Firestore rejects explicit `undefined` fields.
 */
function stripUndefined<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (input !== null && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (value !== undefined) {
        out[key] = stripUndefined(value);
      }
    }
    return out as T;
  }
  return input;
}

function sanitizeBhaSections(sections: readonly BhaSection[] | undefined): BhaSection[] | undefined {
  if (!sections) return undefined;
  return sections.slice(0, MAX_BHA_SECTIONS).map((sec) =>
    stripUndefined({
      id: (sec.id || generateId('sec')).slice(0, 128),
      name: String(sec.name ?? '').slice(0, 120),
      type: sec.type,
      lengthFt: clampFinite(sec.lengthFt, 0, 50_000, 0),
      weightPerFtLbs:
        sec.weightPerFtLbs !== undefined
          ? clampFinite(sec.weightPerFtLbs, 0, 2_000, 0)
          : undefined,
      totalWeightLbs:
        sec.totalWeightLbs !== undefined
          ? clampFinite(sec.totalWeightLbs, 0, 2_000_000, 0)
          : undefined,
    }),
  );
}

function sanitizeProgram(prog: SlipCutProgram): SlipCutProgram {
  return {
    targetTonMilesPerSlip: clampFinite(prog.targetTonMilesPerSlip, 0, 1_000_000, 0),
    slipLengthFt: clampFinite(prog.slipLengthFt, 0, 10_000, 0),
    targetTonMilesPerCut: clampFinite(prog.targetTonMilesPerCut, 0, 1_000_000, 0),
    cutLengthFt: clampFinite(prog.cutLengthFt, 0, 10_000, 0),
    slipsBeforeCut: clampInt(prog.slipsBeforeCut, 0, 1_000, 4),
    warningThresholdPct: clampFinite(prog.warningThresholdPct, 0, 100, 80),
    safetyFactor: clampFinite(prog.safetyFactor, 0.5, 20, 3.5),
    minReserveLengthFt: clampFinite(prog.minReserveLengthFt, 0, 100_000, 300),
    useApiRecommendation: Boolean(prog.useApiRecommendation),
  };
}

function sanitizeRigDoc(rig: Rig): Rig {
  return stripUndefined({
    id: rig.id.slice(0, 128),
    workspaceId: rig.workspaceId.slice(0, 128),
    name: rig.name.trim().slice(0, 120) || 'Rig',
    wellName: String(rig.wellName ?? '').trim().slice(0, 160),
    contractorName: rig.contractorName !== undefined ? rig.contractorName.trim().slice(0, 160) : undefined,
    derrickHeightFt: clampFinite(rig.derrickHeightFt, 1, 500, 142),
    drumDiameterIn: clampFinite(rig.drumDiameterIn, 1, 120, 28),
    travelingBlockWeightLbs: clampFinite(rig.travelingBlockWeightLbs, 0, 2_000_000, 0),
    stringUpLengthFt: clampFinite(rig.stringUpLengthFt, 0, 50_000, 0),
    numberOfLines: clampInt(rig.numberOfLines, 2, 24, 10),
    defaultStandLengthFt: clampFinite(rig.defaultStandLengthFt, 1, 300, 90),
    defaultDrillingFactor: rig.defaultDrillingFactor === 2 ? 2 : 3,
    activeReelId: rig.activeReelId ? rig.activeReelId.slice(0, 128) : undefined,
    createdAt: ensureIsoDateString(rig.createdAt),
    updatedAt: ensureIsoDateString(rig.updatedAt),
  });
}

function sanitizeReelDoc(reel: Reel): Reel {
  const initialLengthFt = clampFinite(reel.initialLengthFt, 1, 100_000, 5_000);
  return stripUndefined({
    id: reel.id.slice(0, 128),
    workspaceId: reel.workspaceId.slice(0, 128),
    rigId: reel.rigId.slice(0, 128),
    serialNumber: reel.serialNumber.trim().slice(0, 120) || 'REEL-001',
    manufacturer: reel.manufacturer !== undefined ? reel.manufacturer.trim().slice(0, 120) : undefined,
    ropeDiameterIn: clampFinite(reel.ropeDiameterIn, 0.25, 10, 1.375),
    construction: reel.construction.trim().slice(0, 80) || '6x19 S IWRC',
    grade: reel.grade.trim().slice(0, 80) || 'EIPS',
    initialLengthFt,
    remainingLengthFt: clampFinite(reel.remainingLengthFt, 0, initialLengthFt, initialLengthFt),
    totalCutFt: clampFinite(reel.totalCutFt, 0, 100_000, 0),
    accumulatedSlipFtUnCut: clampFinite(reel.accumulatedSlipFtUnCut, 0, 100_000, 0),
    totalTonMiles: clampFinite(reel.totalTonMiles, 0, 100_000_000, 0),
    tonMilesSinceLastSlip: clampFinite(reel.tonMilesSinceLastSlip, 0, 100_000_000, 0),
    tonMilesSinceLastCut: clampFinite(reel.tonMilesSinceLastCut, 0, 100_000_000, 0),
    slipsSinceLastCut: clampInt(reel.slipsSinceLastCut, 0, 100_000, 0),
    installedDate: ensureIsoDateString(reel.installedDate, new Date().toISOString().slice(0, 10)),
    retiredDate: reel.retiredDate ? ensureIsoDateString(reel.retiredDate) : undefined,
    status: reel.status === 'archived' ? 'archived' : 'active',
    program: sanitizeProgram(reel.program),
    notes: reel.notes !== undefined ? reel.notes.slice(0, 2_000) : undefined,
    createdAt: ensureIsoDateString(reel.createdAt),
    updatedAt: ensureIsoDateString(reel.updatedAt),
  });
}

function sanitizeBhaPresetDoc(preset: BhaPreset): BhaPreset {
  return stripUndefined({
    id: preset.id.slice(0, 128),
    workspaceId: preset.workspaceId ? preset.workspaceId.slice(0, 128) : undefined,
    rigId: preset.rigId.slice(0, 128),
    name: preset.name.trim().slice(0, 120) || 'BHA Preset',
    drillPipeWeightLbFt: clampFinite(preset.drillPipeWeightLbFt, 0, 500, 19.5),
    standLengthFt: clampFinite(preset.standLengthFt, 1, 300, 90),
    sections: sanitizeBhaSections(preset.sections) ?? [],
    notes: preset.notes !== undefined ? preset.notes.slice(0, 2_000) : undefined,
    updatedAt: ensureIsoDateString(preset.updatedAt),
  });
}

const ALLOWED_SOURCES: readonly DataEntrySource[] = ['ui', 'ai_mcp', 'ai_cli', 'ddr_import'];

function sanitizeEntrySource(src: DataEntrySource | undefined): DataEntrySource | undefined {
  return src && ALLOWED_SOURCES.includes(src) ? src : undefined;
}

function sanitizeOperationDoc(op: OperationEntry): OperationEntry {
  return stripUndefined({
    id: op.id.slice(0, 128),
    workspaceId: op.workspaceId.slice(0, 128),
    rigId: op.rigId.slice(0, 128),
    reelId: op.reelId.slice(0, 128),
    wellName: String(op.wellName ?? '').trim().slice(0, 160),
    timestamp: ensureIsoDateString(op.timestamp),
    tour: op.tour === 'night' ? 'night' : 'day',
    operationType: op.operationType,
    isOneWay: op.isOneWay !== undefined ? Boolean(op.isOneWay) : undefined,
    inputMode: op.inputMode,
    depthFromFt: clampFinite(op.depthFromFt, 0, 100_000, 0),
    depthToFt: clampFinite(op.depthToFt, 0, 100_000, 0),
    standLengthFt: clampFinite(op.standLengthFt, 0, 300, 90),
    mudWeightPpg: clampFinite(op.mudWeightPpg, 0, 40, 0),
    buoyancyFactor: clampFinite(op.buoyancyFactor, 0.01, 1.5, 1),
    drillPipeWeightLbFt: clampFinite(op.drillPipeWeightLbFt, 0, 500, 0),
    buoyedPipeWeightLbFt: clampFinite(op.buoyedPipeWeightLbFt, 0, 500, 0),
    travelingBlockWeightLbs: clampFinite(op.travelingBlockWeightLbs, 0, 2_000_000, 0),
    excessBhaWeightLbs: clampFinite(op.excessBhaWeightLbs, -1_000_000, 5_000_000, 0),
    drillingFactor:
      op.drillingFactor === 2 || op.drillingFactor === 3 ? op.drillingFactor : undefined,
    calculationMethod:
      op.calculationMethod === 'nwd' || op.calculationMethod === 'api_rp_9b'
        ? op.calculationMethod
        : undefined,
    nwdDrillingSystem:
      op.nwdDrillingSystem === 'kelly' || op.nwdDrillingSystem === 'top_drive'
        ? op.nwdDrillingSystem
        : undefined,
    reamingCount:
      op.reamingCount !== undefined ? clampFinite(op.reamingCount, 0, 1_000, 0) : undefined,
    bhaSections: sanitizeBhaSections(op.bhaSections),
    cycleCount:
      op.cycleCount !== undefined ? clampFinite(op.cycleCount, 0, 1_000_000, 0) : undefined,
    strokeLengthFt:
      op.strokeLengthFt !== undefined ? clampFinite(op.strokeLengthFt, 0, 1_000, 0) : undefined,
    hookLoadLbs:
      op.hookLoadLbs !== undefined ? clampFinite(op.hookLoadLbs, 0, 5_000_000, 0) : undefined,
    tonMiles: clampFinite(op.tonMiles, 0, 10_000_000, 0),
    cumulativeReelTonMiles: clampFinite(op.cumulativeReelTonMiles, 0, 100_000_000, 0),
    tonMilesSinceLastSlipAfter: clampFinite(op.tonMilesSinceLastSlipAfter, 0, 100_000_000, 0),
    tonMilesSinceLastCutAfter: clampFinite(op.tonMilesSinceLastCutAfter, 0, 100_000_000, 0),
    notes: op.notes !== undefined ? op.notes.slice(0, 2_000) : undefined,
    createdByUid: op.createdByUid.slice(0, 128),
    createdByName: String(op.createdByName ?? '').slice(0, 120),
    source: sanitizeEntrySource(op.source),
    agentBatchId: op.agentBatchId ? op.agentBatchId.slice(0, 128) : undefined,
    sourceFile: op.sourceFile ? op.sourceFile.slice(0, 260) : undefined,
    dedupeHash: op.dedupeHash ? op.dedupeHash.slice(0, 128) : undefined,
  });
}

function sanitizeSlipCutDoc(ev: SlipCutEvent): SlipCutEvent {
  return stripUndefined({
    id: ev.id.slice(0, 128),
    workspaceId: ev.workspaceId.slice(0, 128),
    rigId: ev.rigId.slice(0, 128),
    reelId: ev.reelId.slice(0, 128),
    timestamp: ensureIsoDateString(ev.timestamp),
    tour: ev.tour === 'night' ? 'night' : 'day',
    action: ev.action === 'slip_and_cut' ? 'slip_and_cut' : 'slip',
    slippedLengthFt: clampFinite(ev.slippedLengthFt, 0, 10_000, 0),
    cutLengthFt:
      ev.action === 'slip_and_cut' ? clampFinite(ev.cutLengthFt, 0, 10_000, 0) : 0,
    tonMilesAtEvent: clampFinite(ev.tonMilesAtEvent, 0, 100_000_000, 0),
    tonMilesSincePrevSlip: clampFinite(ev.tonMilesSincePrevSlip, 0, 100_000_000, 0),
    tonMilesSincePrevCut: clampFinite(ev.tonMilesSincePrevCut, 0, 100_000_000, 0),
    remainingLengthAfterFt: clampFinite(ev.remainingLengthAfterFt, 0, 100_000, 0),
    averageTonMilesPerFtCut:
      ev.averageTonMilesPerFtCut !== undefined
        ? clampFinite(ev.averageTonMilesPerFtCut, 0, 10_000_000, 0)
        : undefined,
    notes: ev.notes !== undefined ? ev.notes.slice(0, 2_000) : undefined,
    createdByUid: ev.createdByUid.slice(0, 128),
    createdByName: String(ev.createdByName ?? '').slice(0, 120),
    source: sanitizeEntrySource(ev.source),
    agentBatchId: ev.agentBatchId ? ev.agentBatchId.slice(0, 128) : undefined,
    sourceFile: ev.sourceFile ? ev.sourceFile.slice(0, 260) : undefined,
    dedupeHash: ev.dedupeHash ? ev.dedupeHash.slice(0, 128) : undefined,
  });
}

function extractReelCounterUpdate(reel: Reel, updatedAt: string): Record<string, unknown> {
  const initialLen = clampFinite(reel.initialLengthFt, 1, 100_000, 5_000);
  return {
    remainingLengthFt: clampFinite(reel.remainingLengthFt, 0, initialLen, initialLen),
    totalCutFt: clampFinite(reel.totalCutFt, 0, 100_000, 0),
    accumulatedSlipFtUnCut: clampFinite(reel.accumulatedSlipFtUnCut, 0, 100_000, 0),
    totalTonMiles: clampFinite(reel.totalTonMiles, 0, 100_000_000, 0),
    tonMilesSinceLastSlip: clampFinite(reel.tonMilesSinceLastSlip, 0, 100_000_000, 0),
    tonMilesSinceLastCut: clampFinite(reel.tonMilesSinceLastCut, 0, 100_000_000, 0),
    slipsSinceLastCut: clampInt(reel.slipsSinceLastCut, 0, 100_000, 0),
    updatedAt: ensureIsoDateString(updatedAt),
  };
}

function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function sortByTimestampDesc<T extends { timestamp: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0,
  );
}

function sortByUpdatedDesc<T extends { updatedAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
  );
}

/**
 * Deterministically replays all reels' chronological logs client-side so UI & exports
 * always reflect exact cumulative values even after an editor logs/backdates entries.
 */
function deriveConsistentSnapshot(
  reels: readonly Reel[],
  operations: readonly OperationEntry[],
  slipCuts: readonly SlipCutEvent[],
): {
  reels: Reel[];
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
} {
  let derivedOps: OperationEntry[] = operations.map((o) => ({ ...o }));
  let derivedSlipCuts: SlipCutEvent[] = slipCuts.map((e) => ({ ...e }));

  const derivedReels = reels.map((reel) => {
    const res = recomputeReelStatsFromLogs(reel, derivedOps, derivedSlipCuts);
    derivedOps = res.operations;
    derivedSlipCuts = res.slipCuts;
    return res.reel;
  });

  return {
    reels: derivedReels,
    operations: sortByTimestampDesc(derivedOps),
    slipCuts: sortByTimestampDesc(derivedSlipCuts),
  };
}

// ─── Local Change Event Bus (Reactive UI for Guest Mode) ──────────────────────

type LocalListener = () => void;
const localListeners = new Set<LocalListener>();

export function notifyLocalStoreChanged(): void {
  for (const listener of localListeners) {
    try {
      listener();
    } catch {
      // isolate subscriber errors
    }
  }
}

function subscribeLocalStoreChanges(cb: LocalListener): Unsubscribe {
  localListeners.add(cb);
  return () => {
    localListeners.delete(cb);
  };
}

// ─── Firestore Path Helpers & Chunked Batch Commit ────────────────────────────

function wsDocRef(workspaceId: string) {
  return doc(db, 'workspaces', workspaceId);
}

type WorkspaceSubcollectionName =
  | 'rigs'
  | 'reels'
  | 'bhaPresets'
  | 'operations'
  | 'slipCuts'
  | 'stagedBatches'
  | 'agentAudit'
  | 'alertRules'
  | 'alerts'
  | 'integrations';

function wsSubCol(workspaceId: string, name: WorkspaceSubcollectionName) {
  return collection(db, 'workspaces', workspaceId, name);
}

function wsSubDoc(workspaceId: string, name: WorkspaceSubcollectionName, docId: string) {
  return doc(db, 'workspaces', workspaceId, name, docId);
}

function inviteDocRef(code: string) {
  return doc(db, 'workspaceInvites', code);
}

function userDocRef(uid: string) {
  return doc(db, 'users', uid);
}

type BatchOp =
  | { type: 'set'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'delete'; ref: DocumentReference };

async function commitChunkedBatch(ops: BatchOp[]): Promise<void> {
  if (ops.length === 0) return;
  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'set') {
        batch.set(op.ref, stripUndefined(op.data));
      } else if (op.type === 'update') {
        batch.update(op.ref, stripUndefined(op.data));
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

function isLocalMode(ctx: SyncContext): boolean {
  return ctx.mode === 'local' || ctx.workspaceId === LOCAL_GUEST_WORKSPACE_ID;
}

// ─── Role Helpers ─────────────────────────────────────────────────────────────

export function getUserRoleInWorkspace(
  workspace: Workspace | null,
  uid: string | undefined,
  mode: WorkspaceMode,
): WorkspaceRole {
  if (mode === 'local') return 'admin';
  if (!workspace || !uid) return 'viewer';
  if (workspace.ownerUid === uid) return 'admin';
  return workspace.members?.[uid]?.role ?? 'viewer';
}

export function canEditWorkspaceData(role: WorkspaceRole): boolean {
  return role === 'admin' || role === 'editor';
}

export function canManageWorkspaceTeam(role: WorkspaceRole): boolean {
  return role === 'admin';
}

async function resolveIsWorkspaceAdmin(ctx: SyncContext): Promise<boolean> {
  if (isLocalMode(ctx)) return true;
  if (ctx.role) return ctx.role === 'admin';
  if (!ctx.user?.uid) return false;
  try {
    const snap = await getDoc(wsDocRef(ctx.workspaceId));
    if (!snap.exists()) return false;
    const ws = snap.data() as Workspace;
    return ws.ownerUid === ctx.user.uid || ws.members?.[ctx.user.uid]?.role === 'admin';
  } catch {
    return false;
  }
}

// ─── Cloud User Preferences (Optional Sync in `users/{uid}`) ──────────────────

export async function saveCloudUserPreferences(
  user: Pick<AuthUser, 'uid' | 'email' | 'displayName'>,
  prefs: Partial<AppPreferences>,
  activeWorkspaceId?: string,
): Promise<void> {
  const payload = stripUndefined({
    language: prefs.language,
    unitSystem: prefs.unitSystem,
    theme: prefs.theme,
    autoCheckUpdates: prefs.autoCheckUpdates,
    companyName: prefs.companyName !== undefined ? prefs.companyName.slice(0, 160) : undefined,
    companyLogoDataUrl: assertValidLogoDataUrl(prefs.companyLogoDataUrl),
    reportLanguage: prefs.reportLanguage,
    calculationMethod:
      prefs.calculationMethod === 'nwd' || prefs.calculationMethod === 'api_rp_9b'
        ? prefs.calculationMethod
        : undefined,
    agentSafetyMode: prefs.agentSafetyMode,
    localBridgeEnabled: prefs.localBridgeEnabled,
    activeWorkspaceId: activeWorkspaceId ? activeWorkspaceId.slice(0, 128) : undefined,
    email: user.email || '',
    displayName: (user.displayName || '').slice(0, 120),
    updatedAt: new Date().toISOString(),
  });
  await setDoc(userDocRef(user.uid), payload, { merge: true });
}

export async function loadCloudUserPreferences(
  uid: string,
): Promise<(Partial<AppPreferences> & { activeWorkspaceId?: string }) | null> {
  const snap = await getDoc(userDocRef(uid));
  if (!snap.exists()) return null;
  return snap.data() as Partial<AppPreferences> & { activeWorkspaceId?: string };
}

// ─── Cloud Workspace & Team Operations ────────────────────────────────────────

export async function createCloudWorkspace(
  user: Pick<AuthUser, 'uid' | 'email' | 'displayName'>,
  params: {
    name: string;
    companyName?: string;
    companyLogoDataUrl?: string;
  },
): Promise<Workspace> {
  const now = new Date().toISOString();
  const id = generateId('ws');
  const inviteCode = generateInviteCode();
  const logo = assertValidLogoDataUrl(params.companyLogoDataUrl);

  const ownerMember: WorkspaceMember = {
    uid: user.uid,
    email: user.email || '',
    displayName: (user.displayName || user.email.split('@')[0] || 'Admin').slice(0, 120),
    role: 'admin',
    joinedAt: now,
  };

  const workspace: Workspace = stripUndefined({
    id,
    name: (params.name.trim() || 'RigLine Pro Workspace').slice(0, 120),
    companyName: (params.companyName?.trim() ?? '').slice(0, 160),
    companyLogoDataUrl: logo,
    ownerUid: user.uid,
    inviteCode,
    createdAt: now,
    updatedAt: now,
    memberUids: [user.uid],
    members: {
      [user.uid]: ownerMember,
    },
  });

  await setDoc(wsDocRef(id), workspace);
  return workspace;
}

export async function updateWorkspaceMeta(
  ctx: SyncContext,
  patch: {
    name?: string;
    companyName?: string;
    companyLogoDataUrl?: string | null;
  },
): Promise<void> {
  const now = new Date().toISOString();
  const validatedLogo =
    patch.companyLogoDataUrl === null
      ? null
      : patch.companyLogoDataUrl !== undefined
        ? assertValidLogoDataUrl(patch.companyLogoDataUrl)
        : undefined;

  if (isLocalMode(ctx)) {
    const existingList = await localStore.getWorkspaces();
    const current =
      existingList.find((w) => w.id === ctx.workspaceId) ?? createDefaultGuestWorkspace();
    const updated: Workspace = {
      ...current,
      name: patch.name !== undefined ? patch.name.trim().slice(0, 120) : current.name,
      companyName:
        patch.companyName !== undefined
          ? patch.companyName.trim().slice(0, 160)
          : current.companyName,
      companyLogoDataUrl:
        validatedLogo === null
          ? undefined
          : validatedLogo !== undefined
            ? validatedLogo
            : current.companyLogoDataUrl,
      updatedAt: now,
    };
    await localStore.putWorkspace(updated);
    notifyLocalStoreChanged();
    return;
  }

  const updatePayload: Record<string, unknown> = { updatedAt: now };
  if (patch.name !== undefined) updatePayload.name = patch.name.trim().slice(0, 120);
  if (patch.companyName !== undefined) updatePayload.companyName = patch.companyName.trim().slice(0, 160);
  if (validatedLogo === null) {
    updatePayload.companyLogoDataUrl = deleteField();
  } else if (validatedLogo !== undefined) {
    updatePayload.companyLogoDataUrl = validatedLogo;
  }

  await updateDoc(wsDocRef(ctx.workspaceId), updatePayload);
}

/**
 * Generates a high-entropy invite code stored in `workspaceInvites/{code}`
 * and updates the workspace's latest displayed `inviteCode`.
 */
export async function createWorkspaceInvite(
  workspace: Workspace,
  createdByUid: string,
  params: {
    role: WorkspaceRole;
    invitedEmail?: string;
    expiresInDays?: number;
  },
): Promise<WorkspaceInvite> {
  const code = generateInviteCode();
  const now = new Date();
  const expiresAt =
    params.expiresInDays && params.expiresInDays > 0
      ? new Date(now.getTime() + params.expiresInDays * 86_400_000).toISOString()
      : undefined;

  const invite: WorkspaceInvite = stripUndefined({
    code,
    workspaceId: workspace.id,
    workspaceName: workspace.name.slice(0, 120),
    role: params.role,
    createdByUid,
    createdAt: now.toISOString(),
    expiresAt,
    active: true,
    invitedEmail: params.invitedEmail?.trim().toLowerCase() || undefined,
  });

  await setDoc(inviteDocRef(code), invite);
  await updateDoc(wsDocRef(workspace.id), {
    inviteCode: code,
    updatedAt: now.toISOString(),
  }).catch(() => {});

  return invite;
}

export async function listWorkspaceInvites(workspaceId: string): Promise<WorkspaceInvite[]> {
  const q = query(collection(db, 'workspaceInvites'), where('workspaceId', '==', workspaceId));
  const snap = await getDocs(q);
  const invites = snap.docs.map((d) => d.data() as WorkspaceInvite);
  return invites.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function subscribeWorkspaceInvites(
  workspaceId: string,
  onUpdate: (invites: WorkspaceInvite[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'workspaceInvites'), where('workspaceId', '==', workspaceId));
  return onSnapshot(
    q,
    (snap) => {
      const invites = snap.docs
        .map((d) => d.data() as WorkspaceInvite)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      onUpdate(invites);
    },
    (err) => onError?.(err),
  );
}

export async function revokeWorkspaceInvite(code: string): Promise<void> {
  const normalized = code.trim().toUpperCase();
  await updateDoc(inviteDocRef(normalized), { active: false });
}

/**
 * Joins a cloud team workspace via an active invite code in `workspaceInvites/{code}`.
 * Sets `lastUsedInviteCode: "${user.uid}:${code}"`, `memberUids: arrayUnion(user.uid)`,
 * and `members[user.uid]` with `role: invite.role` matching `firestore.rules` `isWorkspaceSelfJoin`.
 */
export async function joinWorkspaceByInviteCode(
  rawCode: string,
  user: Pick<AuthUser, 'uid' | 'email' | 'displayName'>,
): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(code)) {
    throw new Error('Please enter a valid invite code.');
  }

  const invSnap = await getDoc(inviteDocRef(code));
  if (!invSnap.exists()) {
    throw new Error('Invite code not found.');
  }

  const invite = invSnap.data() as WorkspaceInvite;
  if (!invite.active) {
    throw new Error('This invite code has been revoked or is no longer active.');
  }

  if (invite.expiresAt && Date.parse(invite.expiresAt) < Date.now()) {
    throw new Error('This invite code has expired.');
  }

  if (
    invite.invitedEmail &&
    invite.invitedEmail.trim().toLowerCase() !== user.email.trim().toLowerCase()
  ) {
    throw new Error(`This invite code is restricted to ${invite.invitedEmail}.`);
  }

  const now = new Date().toISOString();
  const memberRecord: WorkspaceMember = {
    uid: user.uid,
    email: user.email || '',
    displayName: (user.displayName || user.email.split('@')[0] || 'Team Member').slice(0, 120),
    role: invite.role,
    joinedAt: now,
  };

  await updateDoc(wsDocRef(invite.workspaceId), {
    memberUids: arrayUnion(user.uid),
    [`members.${user.uid}`]: memberRecord,
    lastUsedInviteCode: `${user.uid}:${code}`,
    updatedAt: now,
  });

  return {
    workspaceId: invite.workspaceId,
    workspaceName: invite.workspaceName,
    role: invite.role,
  };
}

/**
 * Admin-only member role update. Includes `lastModifiedMemberUid: targetUid`
 * as required by `firestore.rules` `isWorkspaceAdminUpdate`.
 */
export async function updateMemberRole(
  workspaceId: string,
  targetUid: string,
  role: WorkspaceRole,
): Promise<void> {
  await updateDoc(wsDocRef(workspaceId), {
    [`members.${targetUid}.role`]: role,
    lastModifiedMemberUid: targetUid,
    updatedAt: new Date().toISOString(),
  });
}

export async function removeWorkspaceMember(
  workspaceId: string,
  targetUid: string,
): Promise<void> {
  await updateDoc(wsDocRef(workspaceId), {
    memberUids: arrayRemove(targetUid),
    [`members.${targetUid}`]: deleteField(),
    updatedAt: new Date().toISOString(),
  });
}

export async function leaveWorkspace(workspace: Workspace, userUid: string): Promise<void> {
  if (workspace.ownerUid === userUid) {
    throw new Error('Workspace owner cannot leave the workspace.');
  }
  await updateDoc(wsDocRef(workspace.id), {
    memberUids: arrayRemove(userUid),
    [`members.${userUid}`]: deleteField(),
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Permanently deletes a Cloud Workspace and all its subcollections and invites.
 * Only the workspace owner (`ownerUid == userUid`) is permitted to perform this action.
 * Deletes all child documents FIRST so Firestore RBAC (`isWorkspaceAdmin`) remains valid
 * throughout the cleanup, then deletes the workspace document last.
 */
export async function deleteCloudWorkspace(workspace: Workspace, userUid: string): Promise<void> {
  if (workspace.ownerUid !== userUid) {
    throw new Error('Only the workspace owner can delete this workspace.');
  }

  const subcollections: WorkspaceSubcollectionName[] = [
    'rigs',
    'reels',
    'bhaPresets',
    'operations',
    'slipCuts',
    'stagedBatches',
    'agentAudit',
    'alertRules',
    'alerts',
    'integrations',
  ];

  const [subSnaps, invitesSnap] = await Promise.all([
    Promise.all(subcollections.map((sub) => getDocs(wsSubCol(workspace.id, sub)).catch(() => null))),
    getDocs(query(collection(db, 'workspaceInvites'), where('workspaceId', '==', workspace.id))).catch(
      () => null,
    ),
  ]);

  const childDeletes: BatchOp[] = [];
  for (const snap of subSnaps) {
    if (!snap) continue;
    for (const d of snap.docs) {
      childDeletes.push({ type: 'delete', ref: d.ref });
    }
  }
  if (invitesSnap) {
    for (const d of invitesSnap.docs) {
      childDeletes.push({ type: 'delete', ref: d.ref });
    }
  }

  await commitChunkedBatch(childDeletes);
  await deleteDoc(wsDocRef(workspace.id));
}

// ─── Automatic Reel Recomputation Engine (Rules-Compliant for Admin & Editor) ─

async function loadReelAndLogs(
  ctx: SyncContext,
  reelId: string,
): Promise<{ reel: Reel; ops: OperationEntry[]; slipCuts: SlipCutEvent[] } | null> {
  if (isLocalMode(ctx)) {
    const reel = await localStore.getReel(reelId);
    if (!reel) return null;
    const [ops, slipCuts] = await Promise.all([
      localStore.getOperationsByReel(reelId),
      localStore.getSlipCutsByReel(reelId),
    ]);
    return { reel, ops, slipCuts };
  }

  const reelRef = wsSubDoc(ctx.workspaceId, 'reels', reelId);
  const [reelSnap, opsSnap, scSnap] = await Promise.all([
    getDoc(reelRef),
    getDocs(query(wsSubCol(ctx.workspaceId, 'operations'), where('reelId', '==', reelId))),
    getDocs(query(wsSubCol(ctx.workspaceId, 'slipCuts'), where('reelId', '==', reelId))),
  ]);

  if (!reelSnap.exists()) return null;
  return {
    reel: reelSnap.data() as Reel,
    ops: opsSnap.docs.map((d) => d.data() as OperationEntry),
    slipCuts: scSnap.docs.map((d) => d.data() as SlipCutEvent),
  };
}

/**
 * Replays all logs for `reelId` via `recomputeReelStatsFromLogs` and persists updates:
 * - Local mode: updates reel, operations, and slipCuts in IndexedDB.
 * - Cloud mode:
 *   - Updates ONLY the 8 operational counter fields on `reels/{reelId}` (allowed for both Admin & Editor!)
 *   - Updates changed `operations` snapshots ONLY if Admin or owner of that operation (`createdByUid == uid`)
 *   - Updates changed `slipCuts` snapshots ONLY if Admin (audit trail rule)
 *   - Client subscribers additionally run `deriveConsistentSnapshot` so display snapshots are always 100% exact.
 */
async function recomputeAndPersistReel(
  ctx: SyncContext,
  reelId: string,
  options?: {
    upsertOperation?: OperationEntry;
    deleteOperationId?: string;
    upsertSlipCut?: SlipCutEvent;
    deleteSlipCutId?: string;
  },
): Promise<{ reel: Reel; operations: OperationEntry[]; slipCuts: SlipCutEvent[] } | null> {
  const now = new Date().toISOString();
  const loaded = await loadReelAndLogs(ctx, reelId);

  if (!loaded) {
    // Reel was missing; still perform requested standalone op write/delete if provided
    if (options?.upsertOperation) {
      const cleanOp = sanitizeOperationDoc(options.upsertOperation);
      if (isLocalMode(ctx)) {
        await localStore.putOperation(cleanOp);
        notifyLocalStoreChanged();
      } else {
        await setDoc(wsSubDoc(ctx.workspaceId, 'operations', cleanOp.id), cleanOp);
      }
    } else if (options?.deleteOperationId) {
      if (isLocalMode(ctx)) {
        await localStore.deleteOperation(options.deleteOperationId);
        notifyLocalStoreChanged();
      } else {
        await commitChunkedBatch([
          { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'operations', options.deleteOperationId) },
        ]);
      }
    }
    return null;
  }

  let workingOps = [...loaded.ops];
  let workingSlipCuts = [...loaded.slipCuts];
  const prevOpsById = new Map(loaded.ops.map((o) => [o.id, o]));
  const prevScById = new Map(loaded.slipCuts.map((e) => [e.id, e]));

  if (options?.upsertOperation) {
    const idx = workingOps.findIndex((o) => o.id === options.upsertOperation!.id);
    if (idx >= 0) workingOps[idx] = options.upsertOperation;
    else workingOps.push(options.upsertOperation);
  }
  if (options?.deleteOperationId) {
    workingOps = workingOps.filter((o) => o.id !== options.deleteOperationId);
  }
  if (options?.upsertSlipCut) {
    const idx = workingSlipCuts.findIndex((e) => e.id === options.upsertSlipCut!.id);
    if (idx >= 0) workingSlipCuts[idx] = options.upsertSlipCut;
    else workingSlipCuts.push(options.upsertSlipCut);
  }
  if (options?.deleteSlipCutId) {
    workingSlipCuts = workingSlipCuts.filter((e) => e.id !== options.deleteSlipCutId);
  }

  const recomputed = recomputeReelStatsFromLogs(loaded.reel, workingOps, workingSlipCuts);
  const updatedReel: Reel = sanitizeReelDoc({ ...recomputed.reel, updatedAt: now });
  const cleanOps = recomputed.operations.map(sanitizeOperationDoc);
  const cleanSlipCuts = recomputed.slipCuts.map(sanitizeSlipCutDoc);

  if (isLocalMode(ctx)) {
    const tasks: Promise<unknown>[] = [
      localStore.putReel(updatedReel),
      localStore.putOperationsBatch(cleanOps),
      localStore.putSlipCutsBatch(cleanSlipCuts),
    ];
    if (options?.deleteOperationId) {
      tasks.push(localStore.deleteOperation(options.deleteOperationId));
    }
    if (options?.deleteSlipCutId) {
      tasks.push(localStore.deleteSlipCut(options.deleteSlipCutId));
    }
    await Promise.all(tasks);
    notifyLocalStoreChanged();
    return { reel: updatedReel, operations: cleanOps, slipCuts: cleanSlipCuts };
  }

  // Cloud Firestore atomic writeBatch strictly honoring Admin vs Editor rules
  const isAdmin = await resolveIsWorkspaceAdmin(ctx);
  const currentUid = ctx.user?.uid;
  const batchOps: BatchOp[] = [
    {
      type: 'update',
      ref: wsSubDoc(ctx.workspaceId, 'reels', reelId),
      data: extractReelCounterUpdate(updatedReel, now),
    },
  ];

  if (options?.deleteOperationId) {
    batchOps.push({
      type: 'delete',
      ref: wsSubDoc(ctx.workspaceId, 'operations', options.deleteOperationId),
    });
  }
  if (options?.deleteSlipCutId) {
    batchOps.push({
      type: 'delete',
      ref: wsSubDoc(ctx.workspaceId, 'slipCuts', options.deleteSlipCutId),
    });
  }

  for (const op of cleanOps) {
    const prev = prevOpsById.get(op.id);
    const isTargetUpsert = options?.upsertOperation?.id === op.id;
    const snapshotsChanged =
      !prev ||
      prev.cumulativeReelTonMiles !== op.cumulativeReelTonMiles ||
      prev.tonMilesSinceLastSlipAfter !== op.tonMilesSinceLastSlipAfter ||
      prev.tonMilesSinceLastCutAfter !== op.tonMilesSinceLastCutAfter;

    if (!isTargetUpsert && !snapshotsChanged) continue;

    // Permission check: Admin can update any op; Editor can create new or update own op
    const canWriteOp = isAdmin || !prev || prev.createdByUid === currentUid;
    if (canWriteOp) {
      batchOps.push({
        type: 'set',
        ref: wsSubDoc(ctx.workspaceId, 'operations', op.id),
        data: op as unknown as Record<string, unknown>,
      });
    }
  }

  for (const ev of cleanSlipCuts) {
    const prev = prevScById.get(ev.id);
    const isTargetUpsert = options?.upsertSlipCut?.id === ev.id;
    const snapshotsChanged =
      !prev ||
      prev.tonMilesAtEvent !== ev.tonMilesAtEvent ||
      prev.tonMilesSincePrevSlip !== ev.tonMilesSincePrevSlip ||
      prev.tonMilesSincePrevCut !== ev.tonMilesSincePrevCut ||
      prev.remainingLengthAfterFt !== ev.remainingLengthAfterFt ||
      prev.averageTonMilesPerFtCut !== ev.averageTonMilesPerFtCut;

    if (!isTargetUpsert && !snapshotsChanged) continue;

    // Permission check: Any Editor/Admin can CREATE a new slipCut; ONLY Admin can UPDATE existing slipCuts
    const canWriteEv = isAdmin || !prev;
    if (canWriteEv) {
      batchOps.push({
        type: 'set',
        ref: wsSubDoc(ctx.workspaceId, 'slipCuts', ev.id),
        data: ev as unknown as Record<string, unknown>,
      });
    }
  }

  await commitChunkedBatch(batchOps);

  return {
    reel: updatedReel,
    operations: cleanOps,
    slipCuts: cleanSlipCuts,
  };
}

// ─── Rigs CRUD ────────────────────────────────────────────────────────────────

export async function saveRig(
  ctx: SyncContext,
  rigInput: Omit<Rig, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    createdAt?: string;
  },
): Promise<Rig> {
  const now = new Date().toISOString();
  const rig = sanitizeRigDoc({
    ...rigInput,
    id: rigInput.id || generateId('rig'),
    workspaceId: ctx.workspaceId,
    createdAt: rigInput.createdAt || now,
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putRig(rig);
    notifyLocalStoreChanged();
    return rig;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'rigs', rig.id), rig);
  return rig;
}

export async function deleteRig(ctx: SyncContext, rigId: string): Promise<void> {
  if (isLocalMode(ctx)) {
    const [reels, presets, ops, slipCuts] = await Promise.all([
      localStore.getReels(ctx.workspaceId),
      localStore.getBhaPresets(ctx.workspaceId),
      localStore.getOperations(ctx.workspaceId),
      localStore.getSlipCuts(ctx.workspaceId),
    ]);

    await Promise.all([
      localStore.deleteRig(rigId),
      ...reels.filter((r) => r.rigId === rigId).map((r) => localStore.deleteReel(r.id)),
      ...presets.filter((p) => p.rigId === rigId).map((p) => localStore.deleteBhaPreset(p.id)),
      ...ops.filter((o) => o.rigId === rigId).map((o) => localStore.deleteOperation(o.id)),
      ...slipCuts.filter((e) => e.rigId === rigId).map((e) => localStore.deleteSlipCut(e.id)),
    ]);
    notifyLocalStoreChanged();
    return;
  }

  const [reelsSnap, presetsSnap, opsSnap, scSnap] = await Promise.all([
    getDocs(query(wsSubCol(ctx.workspaceId, 'reels'), where('rigId', '==', rigId))),
    getDocs(query(wsSubCol(ctx.workspaceId, 'bhaPresets'), where('rigId', '==', rigId))),
    getDocs(query(wsSubCol(ctx.workspaceId, 'operations'), where('rigId', '==', rigId))),
    getDocs(query(wsSubCol(ctx.workspaceId, 'slipCuts'), where('rigId', '==', rigId))),
  ]);

  const deletes: BatchOp[] = [
    { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'rigs', rigId) },
    ...reelsSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
    ...presetsSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
    ...opsSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
    ...scSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
  ];

  await commitChunkedBatch(deletes);
}

// ─── Reels CRUD (Including Install New Reel & Archive Reel) ───────────────────

export async function saveReel(
  ctx: SyncContext,
  reelInput: Omit<Reel, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    createdAt?: string;
  },
  options?: { recomputeFromLogs?: boolean },
): Promise<Reel> {
  const now = new Date().toISOString();
  const reel = sanitizeReelDoc({
    ...reelInput,
    id: reelInput.id || generateId('reel'),
    workspaceId: ctx.workspaceId,
    createdAt: reelInput.createdAt || now,
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putReel(reel);
    if (options?.recomputeFromLogs) {
      const res = await recomputeAndPersistReel(ctx, reel.id);
      if (res) return res.reel;
    }
    notifyLocalStoreChanged();
    return reel;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'reels', reel.id), reel);
  if (options?.recomputeFromLogs) {
    const res = await recomputeAndPersistReel(ctx, reel.id);
    if (res) return res.reel;
  }
  return reel;
}

/**
 * Installs a new active wire rope reel on a rig, optionally archiving the previously active reel,
 * and updates `rig.activeReelId`.
 */
export async function installNewReel(
  ctx: SyncContext,
  rig: Rig,
  reelInput: Omit<
    Reel,
    | 'id'
    | 'workspaceId'
    | 'rigId'
    | 'remainingLengthFt'
    | 'totalCutFt'
    | 'accumulatedSlipFtUnCut'
    | 'totalTonMiles'
    | 'tonMilesSinceLastSlip'
    | 'tonMilesSinceLastCut'
    | 'slipsSinceLastCut'
    | 'status'
    | 'createdAt'
    | 'updatedAt'
  >,
  archivePreviousActive = true,
): Promise<Reel> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const newReel = sanitizeReelDoc({
    ...reelInput,
    id: generateId('reel'),
    workspaceId: ctx.workspaceId,
    rigId: rig.id,
    remainingLengthFt: Math.max(0, reelInput.initialLengthFt),
    totalCutFt: 0,
    accumulatedSlipFtUnCut: 0,
    totalTonMiles: 0,
    tonMilesSinceLastSlip: 0,
    tonMilesSinceLastCut: 0,
    slipsSinceLastCut: 0,
    installedDate: reelInput.installedDate || today,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  });

  const updatedRig = sanitizeRigDoc({
    ...rig,
    activeReelId: newReel.id,
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    if (archivePreviousActive && rig.activeReelId) {
      const prev = await localStore.getReel(rig.activeReelId);
      if (prev && prev.status === 'active') {
        await localStore.putReel(
          sanitizeReelDoc({
            ...prev,
            status: 'archived',
            retiredDate: prev.retiredDate || today,
            updatedAt: now,
          }),
        );
      }
    }
    await Promise.all([localStore.putReel(newReel), localStore.putRig(updatedRig)]);
    notifyLocalStoreChanged();
    return newReel;
  }

  const ops: BatchOp[] = [
    {
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'reels', newReel.id),
      data: newReel as unknown as Record<string, unknown>,
    },
    {
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'rigs', rig.id),
      data: updatedRig as unknown as Record<string, unknown>,
    },
  ];

  if (archivePreviousActive && rig.activeReelId) {
    const prevRef = wsSubDoc(ctx.workspaceId, 'reels', rig.activeReelId);
    const prevSnap = await getDoc(prevRef);
    if (prevSnap.exists()) {
      const prev = prevSnap.data() as Reel;
      if (prev.status === 'active') {
        ops.push({
          type: 'set',
          ref: prevRef,
          data: sanitizeReelDoc({
            ...prev,
            status: 'archived',
            retiredDate: prev.retiredDate || today,
            updatedAt: now,
          }) as unknown as Record<string, unknown>,
        });
      }
    }
  }

  await commitChunkedBatch(ops);
  return newReel;
}

export async function archiveReel(ctx: SyncContext, rig: Rig, reel: Reel): Promise<Reel> {
  const now = new Date().toISOString();
  const archived = sanitizeReelDoc({
    ...reel,
    status: 'archived',
    retiredDate: reel.retiredDate || now.slice(0, 10),
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putReel(archived);
    if (rig.activeReelId === reel.id) {
      const siblingReels = (await localStore.getReels(ctx.workspaceId)).filter(
        (r) => r.rigId === rig.id && r.id !== reel.id && r.status === 'active',
      );
      await localStore.putRig(
        sanitizeRigDoc({
          ...rig,
          activeReelId: siblingReels[0]?.id,
          updatedAt: now,
        }),
      );
    }
    notifyLocalStoreChanged();
    return archived;
  }

  const ops: BatchOp[] = [
    {
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'reels', reel.id),
      data: archived as unknown as Record<string, unknown>,
    },
  ];

  if (rig.activeReelId === reel.id) {
    const siblingSnap = await getDocs(
      query(wsSubCol(ctx.workspaceId, 'reels'), where('rigId', '==', rig.id)),
    );
    const nextActive = siblingSnap.docs
      .map((d) => d.data() as Reel)
      .find((r) => r.id !== reel.id && r.status === 'active');

    ops.push({
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'rigs', rig.id),
      data: sanitizeRigDoc({
        ...rig,
        activeReelId: nextActive?.id,
        updatedAt: now,
      }) as unknown as Record<string, unknown>,
    });
  }

  await commitChunkedBatch(ops);
  return archived;
}

export async function setActiveReel(
  ctx: SyncContext,
  rig: Rig,
  reelId: string,
): Promise<void> {
  const now = new Date().toISOString();
  if (isLocalMode(ctx)) {
    const reel = await localStore.getReel(reelId);
    if (reel && reel.status !== 'active') {
      await localStore.putReel(
        sanitizeReelDoc({ ...reel, status: 'active', retiredDate: undefined, updatedAt: now }),
      );
    }
    await localStore.putRig(sanitizeRigDoc({ ...rig, activeReelId: reelId, updatedAt: now }));
    notifyLocalStoreChanged();
    return;
  }

  const reelRef = wsSubDoc(ctx.workspaceId, 'reels', reelId);
  const reelSnap = await getDoc(reelRef);
  const ops: BatchOp[] = [
    {
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'rigs', rig.id),
      data: sanitizeRigDoc({ ...rig, activeReelId: reelId, updatedAt: now }) as unknown as Record<
        string,
        unknown
      >,
    },
  ];
  if (reelSnap.exists()) {
    const reel = reelSnap.data() as Reel;
    if (reel.status !== 'active') {
      const restored = sanitizeReelDoc({
        ...reel,
        status: 'active',
        retiredDate: undefined,
        updatedAt: now,
      });
      ops.push({ type: 'set', ref: reelRef, data: restored as unknown as Record<string, unknown> });
    }
  }
  await commitChunkedBatch(ops);
}

export async function deleteReel(
  ctx: SyncContext,
  rig: Rig | undefined,
  reelId: string,
): Promise<void> {
  const now = new Date().toISOString();
  if (isLocalMode(ctx)) {
    const [ops, slipCuts] = await Promise.all([
      localStore.getOperationsByReel(reelId),
      localStore.getSlipCutsByReel(reelId),
    ]);
    await Promise.all([
      localStore.deleteReel(reelId),
      ...ops.map((o) => localStore.deleteOperation(o.id)),
      ...slipCuts.map((e) => localStore.deleteSlipCut(e.id)),
    ]);
    if (rig && rig.activeReelId === reelId) {
      const remaining = (await localStore.getReels(ctx.workspaceId)).filter(
        (r) => r.rigId === rig.id && r.status === 'active',
      );
      await localStore.putRig(
        sanitizeRigDoc({ ...rig, activeReelId: remaining[0]?.id, updatedAt: now }),
      );
    }
    notifyLocalStoreChanged();
    return;
  }

  const [opsSnap, scSnap] = await Promise.all([
    getDocs(query(wsSubCol(ctx.workspaceId, 'operations'), where('reelId', '==', reelId))),
    getDocs(query(wsSubCol(ctx.workspaceId, 'slipCuts'), where('reelId', '==', reelId))),
  ]);

  const batchOps: BatchOp[] = [
    { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'reels', reelId) },
    ...opsSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
    ...scSnap.docs.map((d) => ({ type: 'delete' as const, ref: d.ref })),
  ];

  if (rig && rig.activeReelId === reelId) {
    const siblingSnap = await getDocs(
      query(wsSubCol(ctx.workspaceId, 'reels'), where('rigId', '==', rig.id)),
    );
    const nextActive = siblingSnap.docs
      .map((d) => d.data() as Reel)
      .find((r) => r.id !== reelId && r.status === 'active');

    batchOps.push({
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'rigs', rig.id),
      data: sanitizeRigDoc({
        ...rig,
        activeReelId: nextActive?.id,
        updatedAt: now,
      }) as unknown as Record<string, unknown>,
    });
  }

  await commitChunkedBatch(batchOps);
}

// ─── BHA Presets CRUD ─────────────────────────────────────────────────────────

export async function saveBhaPreset(
  ctx: SyncContext,
  presetInput: Omit<BhaPreset, 'id' | 'workspaceId' | 'updatedAt'> & { id?: string },
): Promise<BhaPreset> {
  const preset = sanitizeBhaPresetDoc({
    ...presetInput,
    id: presetInput.id || generateId('bha'),
    workspaceId: ctx.workspaceId,
    updatedAt: new Date().toISOString(),
  });

  if (isLocalMode(ctx)) {
    await localStore.putBhaPreset(preset);
    notifyLocalStoreChanged();
    return preset;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'bhaPresets', preset.id), preset);
  return preset;
}

export async function deleteBhaPreset(ctx: SyncContext, presetId: string): Promise<void> {
  if (isLocalMode(ctx)) {
    await localStore.deleteBhaPreset(presetId);
    notifyLocalStoreChanged();
    return;
  }
  await commitChunkedBatch([
    { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'bhaPresets', presetId) },
  ]);
}

// ─── Operations CRUD (Auto-Recomputes Reel Totals) ────────────────────────────

export async function saveOperation(
  ctx: SyncContext,
  operationInput: Omit<
    OperationEntry,
    | 'id'
    | 'workspaceId'
    | 'cumulativeReelTonMiles'
    | 'tonMilesSinceLastSlipAfter'
    | 'tonMilesSinceLastCutAfter'
    | 'createdByUid'
    | 'createdByName'
  > & {
    id?: string;
    createdByUid?: string;
    createdByName?: string;
  },
): Promise<{ operation: OperationEntry; reel: Reel | null }> {
  const isEdit = Boolean(operationInput.id);
  const createdByUid = isEdit
    ? operationInput.createdByUid || ctx.user?.uid || LOCAL_GUEST_UID
    : isLocalMode(ctx)
      ? operationInput.createdByUid || LOCAL_GUEST_UID
      : ctx.user?.uid || operationInput.createdByUid || LOCAL_GUEST_UID;

  const entry = sanitizeOperationDoc({
    ...operationInput,
    id: operationInput.id || generateId('op'),
    workspaceId: ctx.workspaceId,
    cumulativeReelTonMiles: 0,
    tonMilesSinceLastSlipAfter: 0,
    tonMilesSinceLastCutAfter: 0,
    createdByUid,
    createdByName: operationInput.createdByName || ctx.user?.displayName || LOCAL_GUEST_NAME,
  });

  const recomputed = await recomputeAndPersistReel(ctx, entry.reelId, {
    upsertOperation: entry,
  });
  const refreshedOp = recomputed?.operations.find((o) => o.id === entry.id) ?? entry;

  return {
    operation: refreshedOp,
    reel: recomputed?.reel ?? null,
  };
}

export async function deleteOperation(
  ctx: SyncContext,
  reelId: string,
  operationId: string,
): Promise<Reel | null> {
  const recomputed = await recomputeAndPersistReel(ctx, reelId, {
    deleteOperationId: operationId,
  });
  return recomputed?.reel ?? null;
}

// ─── Slip & Cut Events CRUD (Auto-Recomputes Reel Totals) ─────────────────────

export async function saveSlipCutEvent(
  ctx: SyncContext,
  eventInput: Omit<
    SlipCutEvent,
    | 'id'
    | 'workspaceId'
    | 'tonMilesAtEvent'
    | 'tonMilesSincePrevSlip'
    | 'tonMilesSincePrevCut'
    | 'remainingLengthAfterFt'
    | 'averageTonMilesPerFtCut'
    | 'createdByUid'
    | 'createdByName'
  > & {
    id?: string;
    createdByUid?: string;
    createdByName?: string;
  },
): Promise<{ event: SlipCutEvent; reel: Reel | null }> {
  const isEdit = Boolean(eventInput.id);
  const createdByUid = isEdit
    ? eventInput.createdByUid || ctx.user?.uid || LOCAL_GUEST_UID
    : isLocalMode(ctx)
      ? eventInput.createdByUid || LOCAL_GUEST_UID
      : ctx.user?.uid || eventInput.createdByUid || LOCAL_GUEST_UID;

  const event = sanitizeSlipCutDoc({
    ...eventInput,
    id: eventInput.id || generateId('sc'),
    workspaceId: ctx.workspaceId,
    cutLengthFt: eventInput.action === 'slip_and_cut' ? Math.max(0, eventInput.cutLengthFt) : 0,
    slippedLengthFt: Math.max(0, eventInput.slippedLengthFt),
    tonMilesAtEvent: 0,
    tonMilesSincePrevSlip: 0,
    tonMilesSincePrevCut: 0,
    remainingLengthAfterFt: 0,
    createdByUid,
    createdByName: eventInput.createdByName || ctx.user?.displayName || LOCAL_GUEST_NAME,
  });

  const recomputed = await recomputeAndPersistReel(ctx, event.reelId, {
    upsertSlipCut: event,
  });
  const refreshedEvent = recomputed?.slipCuts.find((e) => e.id === event.id) ?? event;

  return {
    event: refreshedEvent,
    reel: recomputed?.reel ?? null,
  };
}

export async function deleteSlipCutEvent(
  ctx: SyncContext,
  reelId: string,
  eventId: string,
): Promise<Reel | null> {
  const recomputed = await recomputeAndPersistReel(ctx, reelId, {
    deleteSlipCutId: eventId,
  });
  return recomputed?.reel ?? null;
}

// ─── Local Guest -> Cloud Workspace Migration ─────────────────────────────────

/**
 * Uploads all local Offline Guest rigs, reels, BHA presets, operations, and slip/cut
 * events into a brand-new Cloud Firebase Workspace owned by the signed-in user.
 * Stamps `createdByUid: user.uid` on migrated logs to satisfy `uidUnchanged('createdByUid')`.
 */
export async function migrateLocalGuestToCloud(
  user: Pick<AuthUser, 'uid' | 'email' | 'displayName'>,
  options?: { workspaceName?: string; companyName?: string },
): Promise<MigrationResult> {
  const bundle: WorkspaceDatasetBundle = await localStore.getFullBundle();
  const localWs = bundle.workspaces[0];

  const candidateLogo = localWs?.companyLogoDataUrl ?? bundle.preferences?.companyLogoDataUrl;
  const safeLogo = isValidRasterLogoDataUrl(candidateLogo) ? candidateLogo : undefined;

  const workspace = await createCloudWorkspace(user, {
    name:
      options?.workspaceName?.trim() ||
      (localWs?.name && localWs.name !== 'Local Rig Workspace'
        ? localWs.name
        : `${user.displayName || 'Rig'} Team Workspace`),
    companyName:
      options?.companyName?.trim() ??
      localWs?.companyName ??
      bundle.preferences?.companyName ??
      '',
    companyLogoDataUrl: safeLogo,
  });

  const batchOps: BatchOp[] = [];
  const wsId = workspace.id;

  for (const rig of bundle.rigs) {
    const cleanRig = sanitizeRigDoc({ ...rig, workspaceId: wsId });
    batchOps.push({
      type: 'set',
      ref: wsSubDoc(wsId, 'rigs', cleanRig.id),
      data: cleanRig as unknown as Record<string, unknown>,
    });
  }

  for (const reel of bundle.reels) {
    const cleanReel = sanitizeReelDoc({ ...reel, workspaceId: wsId });
    batchOps.push({
      type: 'set',
      ref: wsSubDoc(wsId, 'reels', cleanReel.id),
      data: cleanReel as unknown as Record<string, unknown>,
    });
  }

  for (const preset of bundle.bhaPresets) {
    const cleanPreset = sanitizeBhaPresetDoc({ ...preset, workspaceId: wsId });
    batchOps.push({
      type: 'set',
      ref: wsSubDoc(wsId, 'bhaPresets', cleanPreset.id),
      data: cleanPreset as unknown as Record<string, unknown>,
    });
  }

  for (const op of bundle.operations) {
    const cleanOp = sanitizeOperationDoc({
      ...op,
      workspaceId: wsId,
      // Rules require createdByUid == request.auth.uid on create
      createdByUid: user.uid,
      createdByName:
        op.createdByName === LOCAL_GUEST_NAME
          ? user.displayName || LOCAL_GUEST_NAME
          : op.createdByName,
    });
    batchOps.push({
      type: 'set',
      ref: wsSubDoc(wsId, 'operations', cleanOp.id),
      data: cleanOp as unknown as Record<string, unknown>,
    });
  }

  for (const sc of bundle.slipCuts) {
    const cleanSc = sanitizeSlipCutDoc({
      ...sc,
      workspaceId: wsId,
      createdByUid: user.uid,
      createdByName:
        sc.createdByName === LOCAL_GUEST_NAME
          ? user.displayName || LOCAL_GUEST_NAME
          : sc.createdByName,
    });
    batchOps.push({
      type: 'set',
      ref: wsSubDoc(wsId, 'slipCuts', cleanSc.id),
      data: cleanSc as unknown as Record<string, unknown>,
    });
  }

  await commitChunkedBatch(batchOps);

  return {
    workspace,
    counts: {
      rigs: bundle.rigs.length,
      reels: bundle.reels.length,
      bhaPresets: bundle.bhaPresets.length,
      operations: bundle.operations.length,
      slipCuts: bundle.slipCuts.length,
    },
  };
}

// ─── Real-Time Subscriptions with Metadata-Aware Sync Status ──────────────────

/**
 * Subscribes to all cloud workspaces where the user is a member, ordered by `updatedAt desc`.
 * Automatically falls back to an unordered query + client sort if composite index is still building.
 */
export function subscribeWorkspaces(
  userUid: string,
  onUpdate: (workspaces: Workspace[], sync: SyncMetadata) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  let activeUnsub: Unsubscribe | null = null;
  let disposed = false;

  const mapMetadata = (meta: SnapshotMetadata): SyncMetadata => {
    const online = isBrowserOnline();
    let status: SyncStatusState = 'synced';
    if (meta.hasPendingWrites) {
      status = 'pending_writes';
    } else if (meta.fromCache && !online) {
      status = 'offline_local';
    } else if (meta.fromCache) {
      status = 'connecting';
    }
    return {
      status,
      fromCache: meta.fromCache,
      hasPendingWrites: meta.hasPendingWrites,
      isOnline: online,
      lastUpdatedAt: new Date().toISOString(),
    };
  };

  const startFallbackQuery = () => {
    if (disposed) return;
    const fallbackQ = query(
      collection(db, 'workspaces'),
      where('memberUids', 'array-contains', userUid),
    );
    activeUnsub = onSnapshot(
      fallbackQ,
      { includeMetadataChanges: true },
      (snap) => {
        const list = sortByUpdatedDesc(snap.docs.map((d) => d.data() as Workspace));
        onUpdate(list, mapMetadata(snap.metadata));
      },
      (err) => onError?.(err),
    );
  };

  const indexedQ = query(
    collection(db, 'workspaces'),
    where('memberUids', 'array-contains', userUid),
    orderBy('updatedAt', 'desc'),
  );

  activeUnsub = onSnapshot(
    indexedQ,
    { includeMetadataChanges: true },
    (snap) => {
      const list = snap.docs.map((d) => d.data() as Workspace);
      onUpdate(list, mapMetadata(snap.metadata));
    },
    (err) => {
      if (err.code === 'failed-precondition') {
        activeUnsub?.();
        startFallbackQuery();
        return;
      }
      onError?.(err);
    },
  );

  return () => {
    disposed = true;
    activeUnsub?.();
  };
}

/**
 * Subscribes to the full dataset of either the Local Guest Workspace (IndexedDB)
 * or a Cloud Firebase Workspace (Firestore real-time snapshots with metadata changes).
 */
export function subscribeWorkspaceData(
  ctx: SyncContext,
  onUpdate: (snapshot: WorkspaceDataSnapshot) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  if (isLocalMode(ctx)) {
    let active = true;
    const emitLocal = async () => {
      try {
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
          webhookConfig,
        ] = await Promise.all([
          localStore.getWorkspaces(),
          localStore.getRigs(ctx.workspaceId),
          localStore.getReels(ctx.workspaceId),
          localStore.getBhaPresets(ctx.workspaceId),
          localStore.getOperations(ctx.workspaceId),
          localStore.getSlipCuts(ctx.workspaceId),
          localStore.getStagedBatches(ctx.workspaceId),
          localStore.getAgentAudit(ctx.workspaceId),
          localStore.getAlertRules(ctx.workspaceId),
          localStore.getAlerts(ctx.workspaceId),
          localStore.getWebhookConfig(ctx.workspaceId),
        ]);
        if (!active) return;

        const workspace =
          workspaces.find((w) => w.id === ctx.workspaceId) ??
          workspaces[0] ??
          createDefaultGuestWorkspace();

        const consistent = deriveConsistentSnapshot(reels, operations, slipCuts);

        onUpdate({
          workspace,
          rigs: sortByUpdatedDesc(rigs),
          reels: sortByUpdatedDesc(consistent.reels),
          bhaPresets: sortByUpdatedDesc(bhaPresets),
          operations: consistent.operations,
          slipCuts: consistent.slipCuts,
          stagedBatches: [...stagedBatches].sort((a, b) =>
            a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
          ),
          agentAudit: sortByTimestampDesc(agentAudit),
          alertRules: sortByUpdatedDesc(alertRules),
          alerts: [...alerts].sort((a, b) =>
            a.triggeredAt < b.triggeredAt ? 1 : a.triggeredAt > b.triggeredAt ? -1 : 0,
          ),
          webhookConfig,
          sync: {
            status: 'guest_local',
            fromCache: true,
            hasPendingWrites: false,
            isOnline: isBrowserOnline(),
            lastUpdatedAt: new Date().toISOString(),
          },
        });
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    void emitLocal();
    const unsubBus = subscribeLocalStoreChanges(() => {
      void emitLocal();
    });

    return () => {
      active = false;
      unsubBus();
    };
  }

  // Cloud mode: aggregate real-time listeners + network status
  const state: {
    workspace: Workspace | null;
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
    meta: Record<string, { fromCache: boolean; hasPendingWrites: boolean }>;
    error?: string;
  } = {
    workspace: null,
    rigs: [],
    reels: [],
    bhaPresets: [],
    operations: [],
    slipCuts: [],
    stagedBatches: [],
    agentAudit: [],
    alertRules: [],
    alerts: [],
    webhookConfig: null,
    meta: {},
  };

  const emitCloud = () => {
    const online = isBrowserOnline();
    const entries = Object.values(state.meta);
    const anyPending = entries.some((m) => m.hasPendingWrites);
    const anyFromCache = entries.length === 0 || entries.some((m) => m.fromCache);
    const allFromCache = entries.length > 0 && entries.every((m) => m.fromCache);

    let status: SyncStatusState;
    if (state.error) {
      status = 'error';
    } else if (anyPending) {
      status = 'pending_writes';
    } else if (!online || allFromCache) {
      status = online ? 'connecting' : 'offline_local';
    } else {
      status = 'synced';
    }

    const consistent = deriveConsistentSnapshot(state.reels, state.operations, state.slipCuts);

    onUpdate({
      workspace: state.workspace,
      rigs: state.rigs,
      reels: sortByUpdatedDesc(consistent.reels),
      bhaPresets: state.bhaPresets,
      operations: consistent.operations,
      slipCuts: consistent.slipCuts,
      stagedBatches: state.stagedBatches,
      agentAudit: state.agentAudit,
      alertRules: state.alertRules,
      alerts: state.alerts,
      webhookConfig: state.webhookConfig,
      sync: {
        status,
        fromCache: anyFromCache,
        hasPendingWrites: anyPending,
        isOnline: online,
        lastUpdatedAt: new Date().toISOString(),
        error: state.error,
      },
    });
  };

  const handleErr = (err: Error) => {
    state.error = err.message;
    emitCloud();
    onError?.(err);
  };

  const wsId = ctx.workspaceId;
  const unsubs: Unsubscribe[] = [];
  let webhookUnsub: Unsubscribe | null = null;

  const ensureWebhookListener = (ws: Workspace | null) => {
    const uid = ctx.user?.uid;
    const isAdmin = Boolean(ws && uid && (ws.ownerUid === uid || ws.members?.[uid]?.role === 'admin'));
    if (!isAdmin) {
      if (webhookUnsub) {
        webhookUnsub();
        webhookUnsub = null;
      }
      state.webhookConfig = null;
      return;
    }
    if (webhookUnsub) return;
    webhookUnsub = onSnapshot(
      wsSubDoc(wsId, 'integrations', 'webhooks'),
      { includeMetadataChanges: true },
      (snap) => {
        state.webhookConfig = snap.exists() ? (snap.data() as WebhookConfig) : null;
        emitCloud();
      },
      () => {
        // Gracefully ignore permission-denied for non-admins
        state.webhookConfig = null;
      },
    );
  };

  unsubs.push(
    onSnapshot(
      wsDocRef(wsId),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.workspace = snap.exists() ? (snap.data() as Workspace) : null;
        state.meta.workspace = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        ensureWebhookListener(state.workspace);
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'rigs'),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.rigs = sortByUpdatedDesc(snap.docs.map((d) => d.data() as Rig));
        state.meta.rigs = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'reels'),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.reels = sortByUpdatedDesc(snap.docs.map((d) => d.data() as Reel));
        state.meta.reels = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'bhaPresets'),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.bhaPresets = sortByUpdatedDesc(snap.docs.map((d) => d.data() as BhaPreset));
        state.meta.bhaPresets = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'operations'),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.operations = sortByTimestampDesc(snap.docs.map((d) => d.data() as OperationEntry));
        state.meta.operations = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'slipCuts'),
      { includeMetadataChanges: true },
      (snap) => {
        state.error = undefined;
        state.slipCuts = sortByTimestampDesc(snap.docs.map((d) => d.data() as SlipCutEvent));
        state.meta.slipCuts = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      handleErr,
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'stagedBatches'),
      { includeMetadataChanges: true },
      (snap) => {
        state.stagedBatches = snap.docs
          .map((d) => d.data() as StagedBatch)
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
        state.meta.stagedBatches = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      () => {},
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'agentAudit'),
      { includeMetadataChanges: true },
      (snap) => {
        state.agentAudit = sortByTimestampDesc(snap.docs.map((d) => d.data() as AgentAuditEntry));
        state.meta.agentAudit = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      () => {},
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'alertRules'),
      { includeMetadataChanges: true },
      (snap) => {
        state.alertRules = sortByUpdatedDesc(snap.docs.map((d) => d.data() as AlertRule));
        state.meta.alertRules = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      () => {},
    ),
  );

  unsubs.push(
    onSnapshot(
      wsSubCol(wsId, 'alerts'),
      { includeMetadataChanges: true },
      (snap) => {
        state.alerts = snap.docs
          .map((d) => d.data() as AlertEvent)
          .sort((a, b) => (a.triggeredAt < b.triggeredAt ? 1 : a.triggeredAt > b.triggeredAt ? -1 : 0));
        state.meta.alerts = {
          fromCache: snap.metadata.fromCache,
          hasPendingWrites: snap.metadata.hasPendingWrites,
        };
        emitCloud();
      },
      () => {},
    ),
  );

  const onNetworkChange = () => emitCloud();
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onNetworkChange);
    window.addEventListener('offline', onNetworkChange);
  }

  return () => {
    for (const u of unsubs) u();
    if (webhookUnsub) webhookUnsub();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onNetworkChange);
      window.removeEventListener('offline', onNetworkChange);
    }
  };
}

// ─── v2.0 Staging, Audit Rollback, Alerts & Webhooks ─────────────────────────

export async function saveStagedBatch(ctx: SyncContext, batch: StagedBatch): Promise<StagedBatch> {
  const now = new Date().toISOString();
  const clean = stripUndefined({
    ...batch,
    workspaceId: ctx.workspaceId,
    fileCount: clampInt(batch.fileCount, 0, 1000, 0),
    skippedDuplicates: clampInt(batch.skippedDuplicates, 0, 5000, 0),
    createdAt: ensureIsoDateString(batch.createdAt, now),
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putStagedBatch(clean);
    notifyLocalStoreChanged();
    return clean;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'stagedBatches', clean.id), clean);
  return clean;
}

export async function rejectStagedBatch(ctx: SyncContext, batch: StagedBatch): Promise<void> {
  const now = new Date().toISOString();
  const next: StagedBatch = stripUndefined({
    ...batch,
    status: 'rejected',
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putStagedBatch(next);
    notifyLocalStoreChanged();
    return;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'stagedBatches', batch.id), next);
}

export async function commitStagedBatch(
  ctx: SyncContext,
  batch: StagedBatch,
): Promise<{ audit: AgentAuditEntry; reel: Reel | null }> {
  const now = new Date().toISOString();
  const uid = isLocalMode(ctx) ? LOCAL_GUEST_UID : ctx.user?.uid || batch.createdByUid;
  const actorName = ctx.user?.displayName || batch.createdByName || LOCAL_GUEST_NAME;

  const affectedDocPaths: string[] = [];
  const previousSnapshots: AgentAuditEntry['previousSnapshots'] = [];

  const opsToCommit = batch.operations.map((op) =>
    sanitizeOperationDoc({
      ...op,
      workspaceId: ctx.workspaceId,
      agentBatchId: batch.id,
      createdByUid: uid,
      createdByName: op.createdByName || actorName,
    }),
  );
  const scToCommit = batch.slipCuts.map((sc) =>
    sanitizeSlipCutDoc({
      ...sc,
      workspaceId: ctx.workspaceId,
      agentBatchId: batch.id,
      createdByUid: uid,
      createdByName: sc.createdByName || actorName,
    }),
  );
  const presetsToCommit = batch.bhaPresets.map((p) =>
    sanitizeBhaPresetDoc({
      ...p,
      workspaceId: ctx.workspaceId,
      updatedAt: now,
    }),
  );

  for (const op of opsToCommit) {
    const path = `workspaces/${ctx.workspaceId}/operations/${op.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
  }
  for (const sc of scToCommit) {
    const path = `workspaces/${ctx.workspaceId}/slipCuts/${sc.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
  }
  for (const p of presetsToCommit) {
    const path = `workspaces/${ctx.workspaceId}/bhaPresets/${p.id}`;
    affectedDocPaths.push(path);
    previousSnapshots.push({ path, existedBefore: false, previousData: null });
  }

  const audit: AgentAuditEntry = stripUndefined({
    id: generateId('audit'),
    batchId: batch.id,
    workspaceId: ctx.workspaceId,
    actorUid: uid,
    actorName,
    agentClient: batch.agentClient || 'RigLine UI',
    transport: 'ui',
    action: 'commit_staged_batch',
    summary: `${batch.title}: +${opsToCommit.length} ops, +${scToCommit.length} slip/cuts, +${presetsToCommit.length} BHA presets`,
    affectedDocPaths: affectedDocPaths.slice(0, 1000),
    previousSnapshots: previousSnapshots.slice(0, 1000),
    status: 'committed',
    timestamp: now,
  });

  const committedBatch: StagedBatch = stripUndefined({
    ...batch,
    status: 'committed',
    committedAt: now,
    committedByUid: uid,
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putOperationsBatch(opsToCommit);
    await localStore.putSlipCutsBatch(scToCommit);
    for (const p of presetsToCommit) {
      await localStore.putBhaPreset(p);
    }
    const recomputed = await recomputeAndPersistReel(ctx, batch.reelId);
    await localStore.putStagedBatch(committedBatch);
    await localStore.putAgentAudit(audit);
    notifyLocalStoreChanged();
    return { audit, reel: recomputed?.reel ?? null };
  }

  const writeOps: BatchOp[] = [];
  for (const op of opsToCommit) {
    writeOps.push({
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'operations', op.id),
      data: op as unknown as Record<string, unknown>,
    });
  }
  for (const sc of scToCommit) {
    writeOps.push({
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'slipCuts', sc.id),
      data: sc as unknown as Record<string, unknown>,
    });
  }
  for (const p of presetsToCommit) {
    writeOps.push({
      type: 'set',
      ref: wsSubDoc(ctx.workspaceId, 'bhaPresets', p.id),
      data: p as unknown as Record<string, unknown>,
    });
  }
  writeOps.push({
    type: 'set',
    ref: wsSubDoc(ctx.workspaceId, 'stagedBatches', committedBatch.id),
    data: committedBatch as unknown as Record<string, unknown>,
  });
  writeOps.push({
    type: 'set',
    ref: wsSubDoc(ctx.workspaceId, 'agentAudit', audit.id),
    data: audit as unknown as Record<string, unknown>,
  });

  await commitChunkedBatch(writeOps);
  const recomputed = await recomputeAndPersistReel(ctx, batch.reelId);
  return { audit, reel: recomputed?.reel ?? null };
}

export async function rollbackAgentBatch(
  ctx: SyncContext,
  audit: AgentAuditEntry,
  reelId?: string,
): Promise<void> {
  if (audit.status === 'rolled_back') return;
  const now = new Date().toISOString();
  const uid = isLocalMode(ctx) ? LOCAL_GUEST_UID : ctx.user?.uid || audit.actorUid;

  if (isLocalMode(ctx)) {
    for (const snap of audit.previousSnapshots) {
      const parts = snap.path.split('/');
      const colName = parts[2];
      const docId = parts[3];
      if (!colName || !docId) continue;
      if (colName === 'operations') {
        if (snap.existedBefore && snap.previousData) {
          await localStore.putOperation(snap.previousData as unknown as OperationEntry);
        } else {
          await localStore.deleteOperation(docId);
        }
      } else if (colName === 'slipCuts') {
        if (snap.existedBefore && snap.previousData) {
          await localStore.putSlipCut(snap.previousData as unknown as SlipCutEvent);
        } else {
          await localStore.deleteSlipCut(docId);
        }
      } else if (colName === 'bhaPresets') {
        if (snap.existedBefore && snap.previousData) {
          await localStore.putBhaPreset(snap.previousData as unknown as BhaPreset);
        } else {
          await localStore.deleteBhaPreset(docId);
        }
      }
    }

    const staged = await localStore.getStagedBatch(audit.batchId);
    if (staged) {
      await localStore.putStagedBatch({ ...staged, status: 'rolled_back', updatedAt: now });
      if (!reelId) reelId = staged.reelId;
    }
    await localStore.putAgentAudit({
      ...audit,
      status: 'rolled_back',
      rolledBackAt: now,
      rolledBackByUid: uid,
    });
    if (reelId) {
      await recomputeAndPersistReel(ctx, reelId);
    } else {
      const allReels = await localStore.getReels(ctx.workspaceId);
      for (const rl of allReels) {
        await recomputeAndPersistReel(ctx, rl.id);
      }
    }
    notifyLocalStoreChanged();
    return;
  }

  const ops: BatchOp[] = [];
  for (const snap of audit.previousSnapshots) {
    const parts = snap.path.split('/');
    const colName = parts[2];
    const docId = parts[3];
    if (!colName || !docId) continue;
    const ref = doc(db, 'workspaces', ctx.workspaceId, colName, docId);
    if (snap.existedBefore && snap.previousData) {
      ops.push({ type: 'set', ref, data: snap.previousData });
    } else {
      ops.push({ type: 'delete', ref });
    }
  }

  ops.push({
    type: 'update',
    ref: wsSubDoc(ctx.workspaceId, 'agentAudit', audit.id),
    data: {
      status: 'rolled_back',
      rolledBackAt: now,
      rolledBackByUid: uid,
    },
  });

  try {
    const stagedSnap = await getDoc(wsSubDoc(ctx.workspaceId, 'stagedBatches', audit.batchId));
    if (stagedSnap.exists()) {
      const sb = stagedSnap.data() as StagedBatch;
      if (!reelId) reelId = sb.reelId;
      ops.push({
        type: 'set',
        ref: stagedSnap.ref,
        data: { ...sb, status: 'rolled_back', updatedAt: now },
      });
    }
  } catch {
    // ignore if no staged batch doc
  }

  await commitChunkedBatch(ops);
  if (reelId) {
    await recomputeAndPersistReel(ctx, reelId);
  }
}

export async function saveAlertRule(
  ctx: SyncContext,
  ruleInput: Omit<AlertRule, 'id' | 'workspaceId' | 'createdByUid' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    createdByUid?: string;
    createdAt?: string;
  },
): Promise<AlertRule> {
  const now = new Date().toISOString();
  const uid = isLocalMode(ctx) ? LOCAL_GUEST_UID : ctx.user?.uid || ruleInput.createdByUid || LOCAL_GUEST_UID;
  const rule: AlertRule = stripUndefined({
    ...ruleInput,
    id: (ruleInput.id || generateId('rule')).slice(0, 128),
    workspaceId: ctx.workspaceId,
    name: ruleInput.name.trim().slice(0, 160) || 'Rig Alert Rule',
    cooldownMinutes: clampFinite(ruleInput.cooldownMinutes, 0, 100_000, 60),
    createdByUid: ruleInput.createdByUid || uid,
    createdAt: ensureIsoDateString(ruleInput.createdAt, now),
    updatedAt: now,
  });

  if (isLocalMode(ctx)) {
    await localStore.putAlertRule(rule);
    notifyLocalStoreChanged();
    return rule;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'alertRules', rule.id), rule);
  return rule;
}

export async function deleteAlertRule(ctx: SyncContext, ruleId: string): Promise<void> {
  if (isLocalMode(ctx)) {
    await localStore.deleteAlertRule(ruleId);
    notifyLocalStoreChanged();
    return;
  }
  await commitChunkedBatch([
    { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'alertRules', ruleId) },
  ]);
}

export async function saveAlertEvent(
  ctx: SyncContext,
  alertInput: Omit<AlertEvent, 'id' | 'workspaceId'> & { id?: string },
): Promise<AlertEvent> {
  const alert: AlertEvent = stripUndefined({
    ...alertInput,
    id: (alertInput.id || generateId('alert')).slice(0, 128),
    workspaceId: ctx.workspaceId,
    title: alertInput.title.trim().slice(0, 200) || 'RigLine Alert',
    message: alertInput.message.slice(0, 2000),
    triggeredAt: ensureIsoDateString(alertInput.triggeredAt),
  });

  if (isLocalMode(ctx)) {
    await localStore.putAlert(alert);
    notifyLocalStoreChanged();
    return alert;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'alerts', alert.id), alert);
  return alert;
}

export async function deleteAlertEvent(ctx: SyncContext, alertId: string): Promise<void> {
  if (isLocalMode(ctx)) {
    await localStore.deleteAlert(alertId);
    notifyLocalStoreChanged();
    return;
  }
  await commitChunkedBatch([
    { type: 'delete', ref: wsSubDoc(ctx.workspaceId, 'alerts', alertId) },
  ]);
}

export async function saveWebhookConfig(
  ctx: SyncContext,
  config: WebhookConfig,
): Promise<WebhookConfig> {
  const now = new Date().toISOString();
  const clean: WebhookConfig = stripUndefined({
    enabled: Boolean(config.enabled),
    targets: (config.targets ?? []).slice(0, 20),
    updatedAt: now,
    updatedByUid: isLocalMode(ctx) ? LOCAL_GUEST_UID : ctx.user?.uid,
  });

  if (isLocalMode(ctx)) {
    await localStore.saveWebhookConfig(ctx.workspaceId, clean);
    notifyLocalStoreChanged();
    return clean;
  }

  await setDoc(wsSubDoc(ctx.workspaceId, 'integrations', 'webhooks'), clean);
  return clean;
}
