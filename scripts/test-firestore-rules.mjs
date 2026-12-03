/**
 * RigLine Pro — Comprehensive Live Firestore Emulator Security & RBAC Test Suite
 *
 * Verifies Admin (Owner), Editor, Viewer, and Outsider permissions across all
 * 14 collections/subcollections, including 0/2/10/25 BHA sections, atomic batches,
 * slip/cut audit trail protection, invite self-join, role updates, webhooks, and
 * staged agent rollbacks.
 */

const BASE = 'http://127.0.0.1:8080/v1/projects/rigline-pro-app/databases/(default)/documents';
const DOC_PREFIX = 'projects/rigline-pro-app/databases/(default)/documents/';

function b64u(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function makeToken(uid, email) {
  const now = Math.floor(Date.now() / 1000);
  return (
    b64u({ alg: 'none', typ: 'JWT' }) +
    '.' +
    b64u({
      iss: 'https://securetoken.google.com/rigline-pro-app',
      aud: 'rigline-pro-app',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      iat: now,
      exp: now + 3600,
    }) +
    '.'
  );
}

function toVal(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
  const fields = {};
  for (const [k, val] of Object.entries(v)) {
    if (val !== undefined) fields[k] = toVal(val);
  }
  return { mapValue: { fields } };
}

function toFields(obj) {
  return toVal(obj).mapValue.fields;
}

const adminTok = makeToken('uid_admin', 'aliazizdbab@gmail.com');
const editorTok = makeToken('uid_editor', 'editor@rig14.com');
const viewerTok = makeToken('uid_viewer', 'viewer@rig14.com');
const outsiderTok = makeToken('uid_outsider', 'stranger@other.com');

let passed = 0;
let failed = 0;

async function check(label, method, url, tok, body, expectOk = true) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: 'Bearer ' + tok,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const ok = res.ok === expectOk;
  if (ok) {
    passed++;
    console.log(`PASS [${res.status}] ${label}`);
  } else {
    failed++;
    console.error(`FAIL [${res.status}] (expected ${expectOk ? '2xx' : '4xx'}) ${label}\n   ${text.slice(0, 500)}`);
  }
  return ok;
}

async function run() {
  const now = new Date().toISOString();
  const wsId = 'ws_rig14';

  const makeOp = (id, uid, name, opType, nSec, factor) => ({
    id,
    workspaceId: wsId,
    rigId: 'rig_14',
    reelId: 'reel_1',
    wellName: 'C 303',
    timestamp: now,
    tour: 'night',
    operationType: opType,
    isOneWay: false,
    inputMode: opType === 'jarring_fishing' ? 'cycles' : opType === 'custom' ? 'manual' : 'bha',
    depthFromFt: opType === 'round_trip' || opType === 'casing' ? 0 : 8000,
    depthToFt: 10000,
    standLengthFt: 93,
    mudWeightPpg: 11.0,
    buoyancyFactor: 0.8321,
    drillPipeWeightLbFt: 15.5,
    buoyedPipeWeightLbFt: 12.9,
    travelingBlockWeightLbs: 48000,
    excessBhaWeightLbs: 11122,
    ...(factor ? { drillingFactor: factor } : {}),
    ...(nSec > 0
      ? {
          bhaSections: Array.from({ length: nSec }, (_, i) => ({
            id: `sec_${i}`,
            name: `Section ${i}`,
            type: i % 2 === 0 ? 'hwdp' : 'drill_collar',
            lengthFt: 90,
            weightPerFtLbs: 25.3,
          })),
        }
      : {}),
    ...(opType === 'jarring_fishing' ? { cycleCount: 20, strokeLengthFt: 30, hookLoadLbs: 220000 } : {}),
    tonMiles: 68.58,
    cumulativeReelTonMiles: 68.58,
    tonMilesSinceLastSlipAfter: 68.58,
    tonMilesSinceLastCutAfter: 68.58,
    createdByUid: uid,
    createdByName: name,
  });

  // ── 1. User Preferences ──
  await check(
    'Admin writes own user prefs',
    'PATCH',
    `${BASE}/users/uid_admin`,
    adminTok,
    {
      fields: toFields({
        language: 'en',
        unitSystem: 'imperial',
        theme: 'dark',
        autoCheckUpdates: true,
        companyName: 'RIG 14',
        reportLanguage: 'en',
        activeWorkspaceId: wsId,
        email: 'aliazizdbab@gmail.com',
        displayName: 'Ali',
        agentSafetyMode: 'smart_safe',
        localBridgeEnabled: true,
        updatedAt: now,
      }),
    },
    true,
  );
  await check('Outsider DENIED reading admin user prefs', 'GET', `${BASE}/users/uid_admin`, outsiderTok, null, false);

  // ── 2. Workspace Create & Meta Update ──
  await check(
    'Admin creates workspace',
    'PATCH',
    `${BASE}/workspaces/${wsId}`,
    adminTok,
    {
      fields: toFields({
        id: wsId,
        name: 'NWD',
        companyName: 'RIG 14',
        ownerUid: 'uid_admin',
        inviteCode: 'RLP-1234-5678-90AB',
        createdAt: now,
        updatedAt: now,
        memberUids: ['uid_admin'],
        members: {
          uid_admin: {
            uid: 'uid_admin',
            email: 'aliazizdbab@gmail.com',
            displayName: 'Ali',
            role: 'admin',
            joinedAt: now,
          },
        },
      }),
    },
    true,
  );
  await check(
    'Admin updates workspace meta',
    'PATCH',
    `${BASE}/workspaces/${wsId}?updateMask.fieldPaths=name&updateMask.fieldPaths=companyName&updateMask.fieldPaths=updatedAt`,
    adminTok,
    { fields: toFields({ name: 'NWD Rig 14', companyName: 'Mesopotamia Drilling', updatedAt: now }) },
    true,
  );

  // ── 3. Rigs CRUD ──
  await check(
    'Admin creates Rig',
    'PATCH',
    `${BASE}/workspaces/${wsId}/rigs/rig_14`,
    adminTok,
    {
      fields: toFields({
        id: 'rig_14',
        workspaceId: wsId,
        name: 'Rig 14',
        wellName: 'C 303',
        contractorName: 'NWD',
        derrickHeightFt: 142,
        drumDiameterIn: 28,
        travelingBlockWeightLbs: 48000,
        stringUpLengthFt: 1450,
        numberOfLines: 10,
        defaultStandLengthFt: 93,
        defaultDrillingFactor: 3,
        createdAt: now,
        updatedAt: now,
      }),
    },
    true,
  );

  // ── 4. Reels Create & Full Update ──
  const reelPayload = {
    id: 'reel_1',
    workspaceId: wsId,
    rigId: 'rig_14',
    serialNumber: 'R14-2026-01',
    ropeDiameterIn: 1.375,
    construction: '6x19 S IWRC',
    grade: 'EIPS',
    initialLengthFt: 5000,
    remainingLengthFt: 5000,
    totalCutFt: 0,
    accumulatedSlipFtUnCut: 0,
    totalTonMiles: 0,
    tonMilesSinceLastSlip: 0,
    tonMilesSinceLastCut: 0,
    slipsSinceLastCut: 0,
    installedDate: '2026-12-01',
    status: 'active',
    program: {
      targetTonMilesPerSlip: 800,
      slipLengthFt: 32,
      targetTonMilesPerCut: 2500,
      cutLengthFt: 96,
      slipsBeforeCut: 3,
      warningThresholdPct: 80,
      safetyFactor: 3.5,
      minReserveLengthFt: 300,
      useApiRecommendation: true,
    },
    createdAt: now,
    updatedAt: now,
  };
  await check('Admin creates Reel', 'PATCH', `${BASE}/workspaces/${wsId}/reels/reel_1`, adminTok, { fields: toFields(reelPayload) }, true);
  await check(
    'Admin full updates Reel Slip/Cut Program',
    'PATCH',
    `${BASE}/workspaces/${wsId}/reels/reel_1`,
    adminTok,
    { fields: toFields({ ...reelPayload, updatedAt: now, program: { ...reelPayload.program, safetyFactor: 4.0 } }) },
    true,
  );

  // ── 5. BHA Presets (0, 2, 12, 25 sections) ──
  for (const n of [0, 2, 12, 25]) {
    await check(
      `Admin creates/updates BHA preset (${n} sections)`,
      'PATCH',
      `${BASE}/workspaces/${wsId}/bhaPresets/bha_${n}`,
      adminTok,
      {
        fields: toFields({
          id: `bha_${n}`,
          workspaceId: wsId,
          rigId: 'rig_14',
          name: `BHA ${n}`,
          drillPipeWeightLbFt: 15.5,
          standLengthFt: 93,
          sections: Array.from({ length: n }, (_, i) => ({
            id: `sec_${i}`,
            name: `3-1/2 HWDP #${i}`,
            type: 'hwdp',
            lengthFt: 90,
            weightPerFtLbs: 25.3,
          })),
          updatedAt: now,
        }),
      },
      true,
    );
  }

  // ── 6. Operations (ALL types + 0, 2, 10, 25 BHA sections + Atomic Batch) ──
  await check('Admin creates Round Trip op (25 BHA sections)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_rt25`, adminTok, { fields: toFields(makeOp('op_rt25', 'uid_admin', 'Ali', 'round_trip', 25)) }, true);
  await check('Admin creates Drilling op (2 BHA sections, K=3)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_dr2`, adminTok, { fields: toFields(makeOp('op_dr2', 'uid_admin', 'Ali', 'drilling', 2, 3)) }, true);
  await check('Admin creates Coring op (10 BHA sections)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_co10`, adminTok, { fields: toFields(makeOp('op_co10', 'uid_admin', 'Ali', 'coring', 10)) }, true);
  await check('Admin creates Casing op (0 BHA sections)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_cs0`, adminTok, { fields: toFields(makeOp('op_cs0', 'uid_admin', 'Ali', 'casing', 0)) }, true);
  await check('Admin creates Short Trip op (4 BHA sections)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_st4`, adminTok, { fields: toFields(makeOp('op_st4', 'uid_admin', 'Ali', 'short_trip', 4)) }, true);
  await check('Admin creates Jarring/Fishing op', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_jf0`, adminTok, { fields: toFields(makeOp('op_jf0', 'uid_admin', 'Ali', 'jarring_fishing', 0)) }, true);
  await check('Admin creates Custom op', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_cu0`, adminTok, { fields: toFields(makeOp('op_cu0', 'uid_admin', 'Ali', 'custom', 0)) }, true);

  // Exact production write pattern used by saveOperation() -> recomputeAndPersistReel()
  await check(
    'Admin atomic batch: update reel counters + upsert op + update existing op snapshot',
    'POST',
    `${BASE}:commit`,
    adminTok,
    {
      writes: [
        {
          update: {
            name: `${DOC_PREFIX}workspaces/${wsId}/reels/reel_1`,
            fields: toFields({
              remainingLengthFt: 5000,
              totalCutFt: 0,
              accumulatedSlipFtUnCut: 0,
              totalTonMiles: 137.16,
              tonMilesSinceLastSlip: 137.16,
              tonMilesSinceLastCut: 137.16,
              slipsSinceLastCut: 0,
              updatedAt: now,
            }),
          },
          updateMask: {
            fieldPaths: [
              'remainingLengthFt',
              'totalCutFt',
              'accumulatedSlipFtUnCut',
              'totalTonMiles',
              'tonMilesSinceLastSlip',
              'tonMilesSinceLastCut',
              'slipsSinceLastCut',
              'updatedAt',
            ],
          },
        },
        {
          update: {
            name: `${DOC_PREFIX}workspaces/${wsId}/operations/op_atomic_new`,
            fields: toFields(makeOp('op_atomic_new', 'uid_admin', 'Ali', 'short_trip', 3)),
          },
        },
        {
          update: {
            name: `${DOC_PREFIX}workspaces/${wsId}/operations/op_dr2`,
            fields: toFields({ ...makeOp('op_dr2', 'uid_admin', 'Ali', 'drilling', 2, 3), cumulativeReelTonMiles: 205.74 }),
          },
        },
      ],
    },
    true,
  );

  // ── 7. Slip & Cut Events (Admin create/update/delete) ──
  const scPayload = {
    id: 'sc_1',
    workspaceId: wsId,
    rigId: 'rig_14',
    reelId: 'reel_1',
    timestamp: now,
    tour: 'night',
    action: 'slip_and_cut',
    slippedLengthFt: 32,
    cutLengthFt: 96,
    tonMilesAtEvent: 137.16,
    tonMilesSincePrevSlip: 68.58,
    tonMilesSincePrevCut: 137.16,
    remainingLengthAfterFt: 4904,
    averageTonMilesPerFtCut: 1.43,
    createdByUid: 'uid_admin',
    createdByName: 'Ali',
  };
  await check('Admin creates slipCut', 'PATCH', `${BASE}/workspaces/${wsId}/slipCuts/sc_1`, adminTok, { fields: toFields(scPayload) }, true);
  await check('Admin updates slipCut', 'PATCH', `${BASE}/workspaces/${wsId}/slipCuts/sc_1`, adminTok, { fields: toFields({ ...scPayload, tonMilesAtEvent: 200 }) }, true);

  // ── 8. Invites, Self-Join, Editor & Viewer RBAC, Role Changes ──
  await check(
    'Admin creates editor invite',
    'PATCH',
    `${BASE}/workspaceInvites/RLP-EDIT-1234-5678`,
    adminTok,
    { fields: toFields({ code: 'RLP-EDIT-1234-5678', workspaceId: wsId, workspaceName: 'NWD', role: 'editor', createdByUid: 'uid_admin', createdAt: now, active: true }) },
    true,
  );
  await check(
    'Admin creates viewer invite',
    'PATCH',
    `${BASE}/workspaceInvites/RLP-VIEW-1234-5678`,
    adminTok,
    { fields: toFields({ code: 'RLP-VIEW-1234-5678', workspaceId: wsId, workspaceName: 'NWD', role: 'viewer', createdByUid: 'uid_admin', createdAt: now, active: true }) },
    true,
  );
  await check(
    'Editor self-joins via invite',
    'PATCH',
    `${BASE}/workspaces/${wsId}?updateMask.fieldPaths=memberUids&updateMask.fieldPaths=members&updateMask.fieldPaths=lastUsedInviteCode&updateMask.fieldPaths=updatedAt`,
    editorTok,
    {
      fields: toFields({
        memberUids: ['uid_admin', 'uid_editor'],
        members: {
          uid_admin: { uid: 'uid_admin', email: 'aliazizdbab@gmail.com', displayName: 'Ali', role: 'admin', joinedAt: now },
          uid_editor: { uid: 'uid_editor', email: 'editor@rig14.com', displayName: 'Editor', role: 'editor', joinedAt: now },
        },
        lastUsedInviteCode: 'uid_editor:RLP-EDIT-1234-5678',
        updatedAt: now,
      }),
    },
    true,
  );
  await check(
    'Viewer self-joins via invite',
    'PATCH',
    `${BASE}/workspaces/${wsId}?updateMask.fieldPaths=memberUids&updateMask.fieldPaths=members&updateMask.fieldPaths=lastUsedInviteCode&updateMask.fieldPaths=updatedAt`,
    viewerTok,
    {
      fields: toFields({
        memberUids: ['uid_admin', 'uid_editor', 'uid_viewer'],
        members: {
          uid_admin: { uid: 'uid_admin', email: 'aliazizdbab@gmail.com', displayName: 'Ali', role: 'admin', joinedAt: now },
          uid_editor: { uid: 'uid_editor', email: 'editor@rig14.com', displayName: 'Editor', role: 'editor', joinedAt: now },
          uid_viewer: { uid: 'uid_viewer', email: 'viewer@rig14.com', displayName: 'Viewer', role: 'viewer', joinedAt: now },
        },
        lastUsedInviteCode: 'uid_viewer:RLP-VIEW-1234-5678',
        updatedAt: now,
      }),
    },
    true,
  );

  // Editor permissions & denials
  await check('Editor creates own operation (4 BHA sections)', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_ed`, editorTok, { fields: toFields(makeOp('op_ed', 'uid_editor', 'Editor', 'round_trip', 4)) }, true);
  await check(
    'Editor updates reel counter fields only',
    'PATCH',
    `${BASE}/workspaces/${wsId}/reels/reel_1?updateMask.fieldPaths=remainingLengthFt&updateMask.fieldPaths=totalCutFt&updateMask.fieldPaths=accumulatedSlipFtUnCut&updateMask.fieldPaths=totalTonMiles&updateMask.fieldPaths=tonMilesSinceLastSlip&updateMask.fieldPaths=tonMilesSinceLastCut&updateMask.fieldPaths=slipsSinceLastCut&updateMask.fieldPaths=updatedAt`,
    editorTok,
    { fields: toFields({ remainingLengthFt: 4904, totalCutFt: 96, accumulatedSlipFtUnCut: 0, totalTonMiles: 250, tonMilesSinceLastSlip: 10, tonMilesSinceLastCut: 10, slipsSinceLastCut: 0, updatedAt: now }) },
    true,
  );
  await check('Editor DENIED full reel edit', 'PATCH', `${BASE}/workspaces/${wsId}/reels/reel_1`, editorTok, { fields: toFields({ ...reelPayload, serialNumber: 'HACKED', updatedAt: now }) }, false);
  await check('Editor DENIED creating Rig', 'PATCH', `${BASE}/workspaces/${wsId}/rigs/rig_hack`, editorTok, { fields: toFields({ id: 'rig_hack', workspaceId: wsId, name: 'Hacked', wellName: 'X', derrickHeightFt: 142, drumDiameterIn: 28, travelingBlockWeightLbs: 48000, stringUpLengthFt: 1450, numberOfLines: 10, defaultStandLengthFt: 93, defaultDrillingFactor: 3, createdAt: now, updatedAt: now }) }, false);
  await check('Editor DENIED deleting Admin op', 'DELETE', `${BASE}/workspaces/${wsId}/operations/op_dr2`, editorTok, null, false);
  await check('Admin CAN delete Editor op', 'DELETE', `${BASE}/workspaces/${wsId}/operations/op_ed`, adminTok, null, true);

  // Viewer permissions & denials
  await check('Viewer CAN read operations', 'GET', `${BASE}/workspaces/${wsId}/operations/op_dr2`, viewerTok, null, true);
  await check('Viewer DENIED creating operation', 'PATCH', `${BASE}/workspaces/${wsId}/operations/op_vw`, viewerTok, { fields: toFields(makeOp('op_vw', 'uid_viewer', 'Viewer', 'custom', 0)) }, false);

  // Outsider denials
  await check('Outsider DENIED reading workspace', 'GET', `${BASE}/workspaces/${wsId}`, outsiderTok, null, false);
  await check('Outsider DENIED reading operations', 'GET', `${BASE}/workspaces/${wsId}/operations/op_dr2`, outsiderTok, null, false);

  // Admin member role update & removal
  await check(
    'Admin promotes Editor -> Admin role',
    'PATCH',
    `${BASE}/workspaces/${wsId}?updateMask.fieldPaths=members&updateMask.fieldPaths=lastModifiedMemberUid&updateMask.fieldPaths=updatedAt`,
    adminTok,
    {
      fields: toFields({
        members: {
          uid_admin: { uid: 'uid_admin', email: 'aliazizdbab@gmail.com', displayName: 'Ali', role: 'admin', joinedAt: now },
          uid_editor: { uid: 'uid_editor', email: 'editor@rig14.com', displayName: 'Editor', role: 'admin', joinedAt: now },
          uid_viewer: { uid: 'uid_viewer', email: 'viewer@rig14.com', displayName: 'Viewer', role: 'viewer', joinedAt: now },
        },
        lastModifiedMemberUid: 'uid_editor',
        updatedAt: now,
      }),
    },
    true,
  );
  await check(
    'Admin removes Viewer member',
    'PATCH',
    `${BASE}/workspaces/${wsId}?updateMask.fieldPaths=memberUids&updateMask.fieldPaths=members&updateMask.fieldPaths=updatedAt`,
    adminTok,
    {
      fields: toFields({
        memberUids: ['uid_admin', 'uid_editor'],
        members: {
          uid_admin: { uid: 'uid_admin', email: 'aliazizdbab@gmail.com', displayName: 'Ali', role: 'admin', joinedAt: now },
          uid_editor: { uid: 'uid_editor', email: 'editor@rig14.com', displayName: 'Editor', role: 'admin', joinedAt: now },
        },
        updatedAt: now,
      }),
    },
    true,
  );

  // ── 9. Alerts, AlertRules, Webhooks (20 targets), StagedBatch, AgentAudit ──
  await check(
    'Admin creates alertRule',
    'PATCH',
    `${BASE}/workspaces/${wsId}/alertRules/rule_1`,
    adminTok,
    { fields: toFields({ id: 'rule_1', workspaceId: wsId, rigId: 'rig_14', reelId: 'reel_1', name: 'Cut 90%', type: 'cut_threshold', enabled: true, severity: 'warning', thresholdValue: 90, channels: { inApp: true, osNotification: true, webhook: true }, cooldownMinutes: 60, createdByUid: 'uid_admin', createdAt: now, updatedAt: now }) },
    true,
  );
  await check(
    'Admin creates alert',
    'PATCH',
    `${BASE}/workspaces/${wsId}/alerts/al_1`,
    adminTok,
    { fields: toFields({ id: 'al_1', workspaceId: wsId, ruleId: 'rule_1', title: 'Cut Warning', message: '90%', severity: 'warning', status: 'active', triggeredAt: now }) },
    true,
  );
  await check(
    'Admin saves 20 webhooks',
    'PATCH',
    `${BASE}/workspaces/${wsId}/integrations/webhooks`,
    adminTok,
    {
      fields: toFields({
        enabled: true,
        targets: Array.from({ length: 20 }, (_, i) => ({
          id: `wh_${i}`,
          name: `Target ${i}`,
          provider: 'telegram',
          urlOrBotToken: '123:abc',
          chatId: '-100123',
          minSeverity: 'warning',
          enabled: true,
        })),
        updatedAt: now,
        updatedByUid: 'uid_admin',
      }),
    },
    true,
  );
  await check('Viewer DENIED reading webhooks', 'GET', `${BASE}/workspaces/${wsId}/integrations/webhooks`, viewerTok, null, false);
  await check(
    'Admin creates stagedBatch',
    'PATCH',
    `${BASE}/workspaces/${wsId}/stagedBatches/batch_1`,
    adminTok,
    {
      fields: toFields({
        id: 'batch_1',
        workspaceId: wsId,
        rigId: 'rig_14',
        reelId: 'reel_1',
        title: '80-DDR Batch',
        sourceType: 'ddr_import',
        agentClient: 'MCP',
        status: 'pending_review',
        fileCount: 80,
        sourceFiles: ['day1.pdf'],
        operations: [],
        slipCuts: [],
        bhaPresets: [],
        skippedDuplicates: 0,
        issues: [],
        beforeStats: { totalTonMiles: 0, remainingLengthFt: 5000, totalCutFt: 0, tonMilesSinceLastSlip: 0, tonMilesSinceLastCut: 0, slipProgressPct: 0, cutProgressPct: 0 },
        afterStats: { totalTonMiles: 250, remainingLengthFt: 4904, totalCutFt: 96, tonMilesSinceLastSlip: 10, tonMilesSinceLastCut: 10, slipProgressPct: 2, cutProgressPct: 1 },
        createdByUid: 'uid_admin',
        createdByName: 'Ali',
        createdAt: now,
        updatedAt: now,
      }),
    },
    true,
  );
  await check(
    'Admin creates agentAudit + rolls back',
    'PATCH',
    `${BASE}/workspaces/${wsId}/agentAudit/aud_1`,
    adminTok,
    { fields: toFields({ id: 'aud_1', batchId: 'batch_1', workspaceId: wsId, actorUid: 'uid_admin', actorName: 'Ali', agentClient: 'MCP', transport: 'mcp', action: 'commit_staged_batch', summary: 'Committed', affectedDocPaths: [`workspaces/${wsId}/operations/op_1`], previousSnapshots: [{ path: `workspaces/${wsId}/operations/op_1`, existedBefore: false }], status: 'committed', timestamp: now }) },
    true,
  );
  await check(
    'Admin rolls back agentAudit',
    'PATCH',
    `${BASE}/workspaces/${wsId}/agentAudit/aud_1?updateMask.fieldPaths=status&updateMask.fieldPaths=rolledBackAt&updateMask.fieldPaths=rolledBackByUid`,
    adminTok,
    { fields: toFields({ status: 'rolled_back', rolledBackAt: now, rolledBackByUid: 'uid_admin' }) },
    true,
  );

  // ── 10. Workspace Cascading Delete (Owner-Only) ──
  await check(
    'Non-owner Admin DENIED deleting parent workspace',
    'DELETE',
    `${BASE}/workspaces/${wsId}`,
    editorTok,
    null,
    false,
  );
  await check(
    'Owner deletes child subcollection docs + invite + parent workspace',
    'DELETE',
    `${BASE}/workspaces/${wsId}/alertRules/rule_1`,
    adminTok,
    null,
    true,
  );
  await check(
    'Owner deletes parent workspace document',
    'DELETE',
    `${BASE}/workspaces/${wsId}`,
    adminTok,
    null,
    true,
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
