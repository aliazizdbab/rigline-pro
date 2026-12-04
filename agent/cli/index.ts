#!/usr/bin/env node
/**
 * RigLine Pro CLI (`rigline`)
 *
 * Full-featured command-line interface for AI Agents, automation scripts, and field engineers.
 * Mirrors all RigLine MCP capabilities with `--json`, `--mode auto|cloud|local`, and stdin support.
 */

import fs from 'node:fs';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import {
  buildApi9bSlipCutProgram,
  calcBuoyancyFactor,
  calculateOperationTonMiles,
  getSlipCutStatus,
  toCanonical,
} from '../../src/engine';
import { dispatchWebhookNotification, evaluateAlertRules } from '../../src/services/alerts';
import { exportBackupJson, parseBackupJson } from '../../src/services/localStore';
import type {
  AlertEvent,
  AlertRule,
  AlertRuleType,
  AlertSeverity,
  OperationEntry,
  OperationType,
  Rig,
  SlipCutEvent,
  UnitSystem,
} from '../../src/types/domain';
import { analyzeReelPerformance, auditLogbookIntegrity } from '../analytics/engine';
import {
  clearStoredAuthSession,
  loginWithEmailPassword,
  loginWithGoogleLoopback,
  loginWithServiceAccount,
} from '../core/auth';
import { loadAgentConfig, saveAgentConfig, type TransportMode } from '../core/config';
import {
  assertCanWrite,
  commitStagedBatchViaClient,
  recordAgentAudit,
  resolveSafetyMode,
  rollbackBatchViaClient,
} from '../core/safety';
import { generateAgentId, RigLineClient } from '../core/transport';
import { extractDdrChunk, inspectDdrFiles } from '../ddr/parsers';
import { reconcileDdrBatch, type DdrExtractedDayInput } from '../ddr/reconciler';
import { startMcpCli } from '../mcp/server';
import {
  generateExecutiveMarkdownSummary,
  generateHeadlessExcelReport,
  generateHeadlessPdfReport,
} from '../reports/headlessReport';

function output(data: unknown, asJson: boolean): void {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  if (typeof data === 'string') {
    process.stdout.write(`${data}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  }
}

async function promptText(question: string, hidden = false): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    if (hidden) {
      process.stderr.write(`${question}: `);
    }
    rl.question(hidden ? '' : `${question}: `, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function readJsonInput(filePathOrDash: string): unknown {
  const raw =
    filePathOrDash === '-'
      ? fs.readFileSync(0, 'utf8')
      : fs.readFileSync(filePathOrDash, 'utf8');
  return JSON.parse(raw);
}

export function buildCliProgram(): Command {
  const program = new Command();
  program
    .name('rigline')
    .description('RigLine Pro CLI — API RP 9B Ton-Mile, Slip & Cut, DDR Ingestion, Reports & AI Control')
    .version('3.0.0')
    .option('--json', 'Output structured JSON', false)
    .option('--mode <mode>', 'Connection mode: auto | cloud | local')
    .option('--workspace <id>', 'Override workspace ID')
    .option('--rig <id>', 'Override rig ID')
    .option('--reel <id>', 'Override reel ID');

  const getOpts = () =>
    program.opts<{
      json: boolean;
      mode?: TransportMode;
      workspace?: string;
      rig?: string;
      reel?: string;
    }>();

  const makeClient = () => {
    const o = getOpts();
    return new RigLineClient({
      mode: o.mode,
      workspaceId: o.workspace,
      rigId: o.rig,
      reelId: o.reel,
    });
  };

  // ── Auth ──
  program
    .command('login')
    .description('Sign in to Firebase for direct Cloud Firestore sync')
    .option('--google', 'Sign in with Google via system browser (RFC 8252)')
    .option('--email <email>', 'Sign in with Email & Password')
    .option('--password <password>', 'Account password (prefer interactive prompt)')
    .option('--service-account <path>', 'Authenticate with a Google Service Account JSON')
    .action(async (cmdOpts) => {
      const asJson = getOpts().json;
      let session;
      if (cmdOpts.serviceAccount) {
        session = loginWithServiceAccount(cmdOpts.serviceAccount);
      } else if (cmdOpts.google) {
        session = await loginWithGoogleLoopback();
      } else {
        const email = cmdOpts.email || (await promptText('Email'));
        const password = cmdOpts.password || (await promptText('Password', true));
        session = await loginWithEmailPassword(email, password);
      }
      output({ ok: true, uid: session.uid, email: session.email, displayName: session.displayName }, asJson);
    });

  program
    .command('logout')
    .description('Clear stored CLI/MCP authentication session')
    .action(() => {
      clearStoredAuthSession();
      output({ ok: true, message: 'Signed out.' }, getOpts().json);
    });

  // ── Status & Context ──
  program
    .command('status')
    .description('Show connection status, auth state, active workspace/rig/reel, and safety mode')
    .action(async () => {
      const status = await makeClient().getStatus();
      output(status, getOpts().json);
    });

  program
    .command('workspaces')
    .description('List accessible workspaces')
    .action(async () => {
      const res = await makeClient().listWorkspaces();
      output(res, getOpts().json);
    });

  program
    .command('use')
    .description('Persist default workspace, rig, reel, mode, or safetyMode')
    .option('--workspace <id>', 'Workspace ID')
    .option('--rig <id>', 'Rig ID')
    .option('--reel <id>', 'Reel ID')
    .option('--mode <mode>', 'auto | cloud | local')
    .option('--safety <mode>', 'smart_safe | autopilot | read_only')
    .action((cmdOpts) => {
      const next = saveAgentConfig({
        ...(cmdOpts.workspace ? { workspaceId: cmdOpts.workspace } : {}),
        ...(cmdOpts.rig ? { rigId: cmdOpts.rig } : {}),
        ...(cmdOpts.reel ? { reelId: cmdOpts.reel } : {}),
        ...(cmdOpts.mode ? { mode: cmdOpts.mode } : {}),
        ...(cmdOpts.safety ? { safetyMode: cmdOpts.safety } : {}),
      });
      output(next, getOpts().json);
    });

  // ── Rigs & Reels ──
  program
    .command('rigs')
    .description('List rigs and active reels with live Slip & Cut progress')
    .action(async () => {
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const reels = snap.reels.map((reel) => {
        const rig = snap.rigs.find((r) => r.id === reel.rigId);
        return {
          ...reel,
          slipCutStatus: getSlipCutStatus(reel, rig?.stringUpLengthFt ?? 0),
        };
      });
      output({ source: snap.source, rigs: snap.rigs, reels }, getOpts().json);
    });

  // ── API RP 9B Calculation ──
  program
    .command('calc')
    .description('Calculate API RP 9B Ton-Miles without modifying logbook')
    .requiredOption('--type <type>', 'round_trip | drilling | coring | casing | short_trip | jarring_fishing | custom')
    .option('--from <n>', 'Depth from', '0')
    .option('--to <n>', 'Depth to', '10000')
    .option('--stand <n>', 'Stand length', '93')
    .option('--mw <n>', 'Mud weight (ppg or g/cm3)', '10.5')
    .option('--dp <n>', 'Drill pipe weight', '19.5')
    .option('--block <n>', 'Traveling block weight', '48000')
    .option('--bha <n>', 'Excess BHA weight', '0')
    .option('--kd <n>', 'Drilling factor (2 or 3)', '3')
    .option('--method <method>', 'Calculation method (api_rp_9b | nwd)', 'api_rp_9b')
    .option('--drilling-system <sys>', 'NWD drilling system (kelly | top_drive)', 'kelly')
    .option('--reaming <n>', 'Number of reaming passes (NWD drilling)', '0')
    .option('--one-way', 'One-way trip (0.5x)', false)
    .option('--units <uSys>', 'imperial | metric', 'imperial')
    .action((cmdOpts) => {
      const u = cmdOpts.units as UnitSystem;
      const method = cmdOpts.method === 'nwd' ? 'nwd' : 'api_rp_9b';
      const drillingSystem = cmdOpts.drillingSystem === 'top_drive' ? 'top_drive' : 'kelly';
      const reamingCount = Math.max(0, Number(cmdOpts.reaming) || 0);
      const result = calculateOperationTonMiles({
        operationType: cmdOpts.type as OperationType,
        inputMode: cmdOpts.type === 'custom' ? 'manual' : 'quick',
        calculationMethod: method,
        nwdDrillingSystem: drillingSystem,
        reamingCount,
        isOneWay: Boolean(cmdOpts.oneWay),
        depthFromFt: toCanonical(Number(cmdOpts.from), 'length', u),
        depthToFt: toCanonical(Number(cmdOpts.to), 'length', u),
        standLengthFt: toCanonical(Number(cmdOpts.stand), 'length', u),
        mudWeightPpg: toCanonical(Number(cmdOpts.mw), 'mudWeight', u),
        drillPipeWeightLbFt: toCanonical(Number(cmdOpts.dp), 'pipeWeight', u),
        travelingBlockWeightLbs: toCanonical(Number(cmdOpts.block), 'weight', u),
        excessBhaWeightLbs: toCanonical(Number(cmdOpts.bha), 'weight', u),
        drillingFactor: Number(cmdOpts.kd) === 2 ? 2 : 3,
      });
      output(result, getOpts().json);
    });

  // ── Log Operation & Slip/Cut ──
  const opCmd = program.command('op').description('Log or manage drilling line operations');
  opCmd
    .command('add')
    .requiredOption('--type <type>', 'Operation type')
    .option('--from <n>', 'Depth from', '0')
    .requiredOption('--to <n>', 'Depth to')
    .option('--mw <n>', 'Mud weight', '10.5')
    .option('--dp <n>', 'Drill pipe weight', '19.5')
    .option('--bha <n>', 'Excess BHA weight', '0')
    .option('--method <method>', 'Calculation method (api_rp_9b | nwd)', 'api_rp_9b')
    .option('--drilling-system <sys>', 'NWD drilling system (kelly | top_drive)', 'kelly')
    .option('--reaming <n>', 'Number of reaming passes (NWD drilling)', '0')
    .option('--tour <tour>', 'day | night', 'day')
    .option('--units <uSys>', 'imperial | metric', 'imperial')
    .option('--notes <text>', 'Notes')
    .action(async (cmdOpts) => {
      assertCanWrite(resolveSafetyMode(), 'op add');
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const cfg = client.getEffectiveConfig();
      const rig: Rig | undefined = (cfg.rigId ? snap.rigs.find((r) => r.id === cfg.rigId) : undefined) ?? snap.rigs[0];
      if (!rig) throw new Error('No rig found.');
      const reel =
        (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
        snap.reels.find((r) => r.id === rig.activeReelId) ??
        snap.reels.find((r) => r.rigId === rig.id);
      if (!reel) throw new Error('No reel found.');
      const actor = await client.getActorInfo();
      const u = cmdOpts.units as UnitSystem;
      const method = cmdOpts.method === 'nwd' ? 'nwd' : 'api_rp_9b';
      const drillingSystem = cmdOpts.drillingSystem === 'top_drive' ? 'top_drive' : 'kelly';
      const reamingCount = Math.max(0, Number(cmdOpts.reaming) || 0);

      const depthFromFt = toCanonical(Number(cmdOpts.from), 'length', u);
      const depthToFt = toCanonical(Number(cmdOpts.to), 'length', u);
      const mudWeightPpg = toCanonical(Number(cmdOpts.mw), 'mudWeight', u);
      const dpWt = toCanonical(Number(cmdOpts.dp), 'pipeWeight', u);
      const excessLbs = toCanonical(Number(cmdOpts.bha), 'weight', u);

      const calc = calculateOperationTonMiles({
        operationType: cmdOpts.type as OperationType,
        inputMode: 'quick',
        calculationMethod: method,
        nwdDrillingSystem: drillingSystem,
        reamingCount,
        depthFromFt,
        depthToFt,
        standLengthFt: rig.defaultStandLengthFt,
        mudWeightPpg,
        drillPipeWeightLbFt: dpWt,
        travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
        excessBhaWeightLbs: excessLbs,
        drillingFactor: rig.defaultDrillingFactor,
      });

      const op: OperationEntry = {
        id: generateAgentId('op'),
        workspaceId: snap.workspace.id,
        rigId: rig.id,
        reelId: reel.id,
        wellName: rig.wellName,
        timestamp: new Date().toISOString(),
        tour: cmdOpts.tour === 'night' ? 'night' : 'day',
        operationType: cmdOpts.type as OperationType,
        inputMode: 'quick',
        depthFromFt,
        depthToFt,
        standLengthFt: rig.defaultStandLengthFt,
        mudWeightPpg,
        buoyancyFactor: calc.buoyancyFactor ?? calcBuoyancyFactor(mudWeightPpg, method),
        drillPipeWeightLbFt: dpWt,
        buoyedPipeWeightLbFt: calc.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
        excessBhaWeightLbs: calc.excessBhaWeightLbs,
        drillingFactor:
          cmdOpts.type === 'drilling' && method === 'api_rp_9b'
            ? rig.defaultDrillingFactor
            : undefined,
        calculationMethod: method,
        nwdDrillingSystem:
          cmdOpts.type === 'drilling' && method === 'nwd' ? drillingSystem : undefined,
        reamingCount:
          cmdOpts.type === 'drilling' && method === 'nwd' ? reamingCount : undefined,
        tonMiles: Number(calc.tonMiles.toFixed(4)),
        cumulativeReelTonMiles: 0,
        tonMilesSinceLastSlipAfter: 0,
        tonMilesSinceLastCutAfter: 0,
        notes: cmdOpts.notes,
        createdByUid: actor.uid,
        createdByName: actor.displayName,
        source: 'ai_cli',
      };

      await client.writeDoc('operations', op.id, op as unknown as Record<string, unknown>, snap.workspace.id);
      const updatedReel = await client.recomputeAndPersistReel(reel.id, snap.workspace.id);
      const batchId = generateAgentId('batch');
      await recordAgentAudit(client, {
        workspaceId: snap.workspace.id,
        batchId,
        agentClient: 'RigLine CLI',
        transport: 'cli',
        action: 'op_add',
        summary: `Logged ${op.operationType} (${op.tonMiles.toFixed(2)} TM)`,
        affectedDocPaths: [`workspaces/${snap.workspace.id}/operations/${op.id}`],
        previousSnapshots: [
          { path: `workspaces/${snap.workspace.id}/operations/${op.id}`, existedBefore: false, previousData: null },
        ],
      });
      output({ ok: true, operation: op, reel: updatedReel, rollbackId: batchId }, getOpts().json);
    });

  const scCmd = program.command('slip-cut').description('Record Slip or Slip & Cut event');
  scCmd
    .command('add')
    .requiredOption('--action <action>', 'slip | slip_and_cut')
    .requiredOption('--slip <ft>', 'Slipped length (ft)')
    .option('--cut <ft>', 'Cut length (ft)', '0')
    .option('--tour <tour>', 'day | night', 'day')
    .option('--notes <text>', 'Notes')
    .action(async (cmdOpts) => {
      assertCanWrite(resolveSafetyMode(), 'slip-cut add');
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const cfg = client.getEffectiveConfig();
      const rig = (cfg.rigId ? snap.rigs.find((r) => r.id === cfg.rigId) : undefined) ?? snap.rigs[0];
      if (!rig) throw new Error('No rig found.');
      const reel =
        (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
        snap.reels.find((r) => r.id === rig.activeReelId) ??
        snap.reels.find((r) => r.rigId === rig.id);
      if (!reel) throw new Error('No reel found.');
      const actor = await client.getActorInfo();

      const action = cmdOpts.action === 'slip_and_cut' ? 'slip_and_cut' : 'slip';
      const sc: SlipCutEvent = {
        id: generateAgentId('sc'),
        workspaceId: snap.workspace.id,
        rigId: rig.id,
        reelId: reel.id,
        timestamp: new Date().toISOString(),
        tour: cmdOpts.tour === 'night' ? 'night' : 'day',
        action,
        slippedLengthFt: Number(cmdOpts.slip),
        cutLengthFt: action === 'slip_and_cut' ? Number(cmdOpts.cut) : 0,
        tonMilesAtEvent: 0,
        tonMilesSincePrevSlip: 0,
        tonMilesSincePrevCut: 0,
        remainingLengthAfterFt: 0,
        notes: cmdOpts.notes,
        createdByUid: actor.uid,
        createdByName: actor.displayName,
        source: 'ai_cli',
      };
      await client.writeDoc('slipCuts', sc.id, sc as unknown as Record<string, unknown>, snap.workspace.id);
      const updatedReel = await client.recomputeAndPersistReel(reel.id, snap.workspace.id);
      output({ ok: true, slipCut: sc, reel: updatedReel }, getOpts().json);
    });

  // ── 80+ DDR Ingestion & Staging ──
  const ddrCmd = program.command('ddr').description('Inspect, extract, and reconcile Daily Drilling Reports');
  ddrCmd
    .command('inspect <path>')
    .option('--chunk-size <n>', 'Files per chunk', '10')
    .action((targetPath, cmdOpts) => {
      output(inspectDdrFiles(targetPath, Number(cmdOpts.chunkSize) || 10), getOpts().json);
    });

  ddrCmd
    .command('extract <path>')
    .option('--offset <n>', 'Start offset', '0')
    .option('--limit <n>', 'Chunk size', '10')
    .option('--max-chars <n>', 'Max chars per file', '18000')
    .action(async (targetPath, cmdOpts) => {
      const res = await extractDdrChunk({
        pathsOrFolders: targetPath,
        offset: Number(cmdOpts.offset) || 0,
        limit: Number(cmdOpts.limit) || 10,
        maxCharsPerFile: Number(cmdOpts.maxChars) || 18000,
      });
      output(res, getOpts().json);
    });

  ddrCmd
    .command('stage')
    .description('Reconcile extracted DDR days JSON (file or "-" stdin) and stage or commit')
    .requiredOption('--input <fileOrDash>', 'JSON file path or "-" for stdin')
    .option('--title <title>', 'Batch title')
    .option('--commit', 'Commit immediately (bypass staging review)', false)
    .option('--dry-run', 'Preview reconciliation only without saving', false)
    .action(async (cmdOpts) => {
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const cfg = client.getEffectiveConfig();
      const rig = (cfg.rigId ? snap.rigs.find((r) => r.id === cfg.rigId) : undefined) ?? snap.rigs[0];
      if (!rig) throw new Error('No rig found.');
      const reel =
        (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
        snap.reels.find((r) => r.id === rig.activeReelId) ??
        snap.reels.find((r) => r.rigId === rig.id);
      if (!reel) throw new Error('No reel found.');
      const actor = await client.getActorInfo();

      const rawInput = readJsonInput(cmdOpts.input) as
        | DdrExtractedDayInput[]
        | { extractedDays: DdrExtractedDayInput[] };
      const extractedDays = Array.isArray(rawInput) ? rawInput : rawInput.extractedDays;

      const staged = reconcileDdrBatch({
        workspaceId: snap.workspace.id,
        rig,
        reel,
        existingOperations: snap.operations.filter((o) => o.reelId === reel.id),
        existingSlipCuts: snap.slipCuts.filter((s) => s.reelId === reel.id),
        extractedDays,
        actorUid: actor.uid,
        actorName: actor.displayName,
        agentClient: 'RigLine CLI DDR Analyst',
        title: cmdOpts.title,
      });

      if (cmdOpts.dryRun) {
        output({ dryRun: true, staged }, getOpts().json);
        return;
      }

      const safety = resolveSafetyMode();
      assertCanWrite(safety, 'ddr stage');
      await client.writeDoc('stagedBatches', staged.id, staged as unknown as Record<string, unknown>, snap.workspace.id);

      if (cmdOpts.commit || safety === 'autopilot') {
        const committed = await commitStagedBatchViaClient(client, staged, { transport: 'cli' });
        output({ status: 'committed', batchId: staged.id, ...committed }, getOpts().json);
      } else {
        output({
          status: 'pending_review',
          batchId: staged.id,
          operationsStaged: staged.operations.length,
          slipCutsStaged: staged.slipCuts.length,
          skippedDuplicates: staged.skippedDuplicates,
          issues: staged.issues,
          beforeStats: staged.beforeStats,
          afterStats: staged.afterStats,
        }, getOpts().json);
      }
    });

  // ── Batch Commit / Reject / Rollback ──
  const batchCmd = program.command('batch').description('Manage staged AI batches & 1-click rollback');
  batchCmd
    .command('list')
    .action(async () => {
      const snap = await makeClient().loadWorkspaceSnapshot();
      output(snap.stagedBatches, getOpts().json);
    });

  batchCmd
    .command('commit <batchId>')
    .action(async (batchId) => {
      assertCanWrite(resolveSafetyMode(), 'batch commit');
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const batch = snap.stagedBatches.find((b) => b.id === batchId);
      if (!batch) throw new Error(`Batch "${batchId}" not found.`);
      output(await commitStagedBatchViaClient(client, batch, { transport: 'cli' }), getOpts().json);
    });

  batchCmd
    .command('rollback <batchOrAuditId>')
    .action(async (batchOrAuditId) => {
      assertCanWrite(resolveSafetyMode(), 'batch rollback');
      output(await rollbackBatchViaClient(makeClient(), batchOrAuditId), getOpts().json);
    });

  // ── Analytics & Audit ──
  program
    .command('analyze [reelId]')
    .description('Analyze burn rate and forecast Next Slip / Next Cut / Reel Exhaustion dates')
    .action(async (reelIdArg) => {
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const cfg = client.getEffectiveConfig();
      const reel =
        (reelIdArg ? snap.reels.find((r) => r.id === reelIdArg) : undefined) ??
        (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
        snap.reels.find((r) => r.status === 'active') ??
        snap.reels[0];
      if (!reel) throw new Error('No reel found.');
      const rig = snap.rigs.find((r) => r.id === reel.rigId) ?? snap.rigs[0];
      output(analyzeReelPerformance({ rig, reel, operations: snap.operations, slipCuts: snap.slipCuts }), getOpts().json);
    });

  program
    .command('audit [reelId]')
    .description('Audit logbook integrity for overdue cuts, gaps, duplicates, and anomalies')
    .action(async (reelIdArg) => {
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const cfg = client.getEffectiveConfig();
      const reel =
        (reelIdArg ? snap.reels.find((r) => r.id === reelIdArg) : undefined) ??
        (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
        snap.reels[0];
      if (!reel) throw new Error('No reel found.');
      const rig = snap.rigs.find((r) => r.id === reel.rigId) ?? snap.rigs[0];
      output(auditLogbookIntegrity({ rig, reel, operations: snap.operations, slipCuts: snap.slipCuts }), getOpts().json);
    });

  // ── Alerts & Webhooks ──
  const alertCmd = program.command('alert').description('Manage alert rules, active alerts, and webhooks');
  alertCmd
    .command('list')
    .action(async () => {
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const candidates = evaluateAlertRules({
        workspaceId: snap.workspace.id,
        rules: snap.alertRules,
        rigs: snap.rigs,
        reels: snap.reels,
        operations: snap.operations,
        slipCuts: snap.slipCuts,
        existingAlerts: snap.alerts,
      });
      output({ existing: snap.alerts, newlyEvaluated: candidates.map((c) => c.alert) }, getOpts().json);
    });

  alertCmd
    .command('add')
    .requiredOption('--name <name>', 'Alert rule name')
    .requiredOption('--type <type>', 'Rule type (e.g. cut_threshold, reserve_low, forecast_days, scheduled_reminder)')
    .option('--value <n>', 'Threshold value')
    .option('--severity <sev>', 'info | warning | critical', 'warning')
    .option('--channels <list>', 'Comma-separated: inapp,os,webhook', 'inapp,os')
    .action(async (cmdOpts) => {
      assertCanWrite(resolveSafetyMode(), 'alert add');
      const client = makeClient();
      const snap = await client.loadWorkspaceSnapshot();
      const actor = await client.getActorInfo();
      const chs = String(cmdOpts.channels).toLowerCase().split(',');
      const now = new Date().toISOString();
      const rule: AlertRule = {
        id: generateAgentId('rule'),
        workspaceId: snap.workspace.id,
        rigId: getOpts().rig,
        reelId: getOpts().reel,
        name: cmdOpts.name,
        type: cmdOpts.type as AlertRuleType,
        enabled: true,
        severity: cmdOpts.severity as AlertSeverity,
        thresholdValue: cmdOpts.value !== undefined ? Number(cmdOpts.value) : undefined,
        channels: {
          inApp: chs.includes('inapp'),
          osNotification: chs.includes('os'),
          webhook: chs.includes('webhook'),
        },
        cooldownMinutes: 60,
        createdByUid: actor.uid,
        createdAt: now,
        updatedAt: now,
      };
      await client.writeDoc('alertRules', rule.id, rule as unknown as Record<string, unknown>, snap.workspace.id);
      output({ ok: true, rule }, getOpts().json);
    });

  alertCmd
    .command('test-webhook')
    .action(async () => {
      const snap = await makeClient().loadWorkspaceSnapshot();
      if (!snap.webhookConfig || snap.webhookConfig.targets.length === 0) {
        throw new Error('No webhook targets configured in workspace.');
      }
      const results = [];
      for (const t of snap.webhookConfig.targets) {
        results.push({
          target: t.name,
          ...(await dispatchWebhookNotification(t, {
            title: 'RigLine Pro CLI Test Alert',
            message: 'Webhook integration test succeeded.',
            severity: 'info',
            triggeredAt: new Date().toISOString(),
          })),
        });
      }
      output(results, getOpts().json);
    });

  // ── Reports ──
  const reportCmd = program.command('report').description('Generate official PDF, Excel, or Markdown reports');
  for (const fmt of ['pdf', 'excel', 'summary'] as const) {
    reportCmd
      .command(fmt)
      .option('--lang <lang>', 'en | ar', 'en')
      .option('--units <uSys>', 'imperial | metric', 'imperial')
      .option('--orientation <ori>', 'portrait | landscape', 'portrait')
      .option('--out <file>', 'Output file path')
      .action(async (cmdOpts) => {
        const client = makeClient();
        const snap = await client.loadWorkspaceSnapshot();
        const cfg = client.getEffectiveConfig();
        const rig = (cfg.rigId ? snap.rigs.find((r) => r.id === cfg.rigId) : undefined) ?? snap.rigs[0];
        if (!rig) throw new Error('No rig found.');
        const reel =
          (cfg.reelId ? snap.reels.find((r) => r.id === cfg.reelId) : undefined) ??
          snap.reels.find((r) => r.id === rig.activeReelId) ??
          snap.reels.find((r) => r.rigId === rig.id);
        if (!reel) throw new Error('No reel found.');

        const params = {
          workspace: snap.workspace,
          rig,
          reel,
          operations: snap.operations,
          slipCuts: snap.slipCuts,
          unitSystem: cmdOpts.units as UnitSystem,
          language: cmdOpts.lang as 'en' | 'ar',
          orientation: cmdOpts.orientation as 'portrait' | 'landscape',
        };

        if (fmt === 'summary') {
          output(generateExecutiveMarkdownSummary(params), getOpts().json);
        } else if (fmt === 'excel') {
          output(generateHeadlessExcelReport(params, cmdOpts.out), getOpts().json);
        } else {
          output(await generateHeadlessPdfReport(client, params, cmdOpts.out), getOpts().json);
        }
      });
  }

  // ── Backup ──
  const backupCmd = program.command('backup').description('Export or validate JSON backups');
  backupCmd
    .command('export <outFile>')
    .action(async (outFile) => {
      const snap = await makeClient().loadWorkspaceSnapshot();
      const text = exportBackupJson(
        {
          workspaces: [snap.workspace],
          rigs: snap.rigs,
          reels: snap.reels,
          bhaPresets: snap.bhaPresets,
          operations: snap.operations,
          slipCuts: snap.slipCuts,
          stagedBatches: snap.stagedBatches,
          agentAudit: snap.agentAudit,
          alertRules: snap.alertRules,
          alerts: snap.alerts,
        },
        '3.0.0',
      );
      fs.writeFileSync(outFile, text, 'utf8');
      output({ ok: true, filePath: outFile, bytes: Buffer.byteLength(text, 'utf8') }, getOpts().json);
    });

  backupCmd
    .command('validate <inFile>')
    .action((inFile) => {
      const parsed = parseBackupJson(fs.readFileSync(inFile, 'utf8'));
      output({ ok: true, format: parsed.format, exportedAt: parsed.exportedAt }, getOpts().json);
    });

  // ── Live App Control ──
  const appCmd = program.command('app').description('Control the open RigLine Pro desktop app UI');
  appCmd
    .command('navigate')
    .requiredOption('--page <page>', 'dashboard | calculator | logbook | rigsReels | reports | alerts | team | settings')
    .option('--rig <id>', 'Select rig')
    .action(async (cmdOpts) => {
      const client = makeClient();
      if (cmdOpts.rig) {
        await client.sendAppControl({ action: 'select_rig', payload: { rigId: cmdOpts.rig } });
      }
      output(await client.sendAppControl({ action: 'navigate', payload: { page: cmdOpts.page } }), getOpts().json);
    });

  appCmd
    .command('notify')
    .requiredOption('--title <title>', 'Notification title')
    .requiredOption('--body <body>', 'Notification message')
    .action(async (cmdOpts) => {
      const ok = await makeClient().sendBridgeNotification(cmdOpts.title, cmdOpts.body);
      output({ ok }, getOpts().json);
    });

  // ── MCP Server Subcommand ──
  const mcpCmd = program.command('mcp').description('Run the RigLine Pro MCP server');
  mcpCmd
    .command('serve')
    .option('--http', 'Run Streamable HTTP transport instead of stdio', false)
    .option('--port <port>', 'HTTP port', '17893')
    .action(async (cmdOpts) => {
      const argv: string[] = [];
      if (cmdOpts.http) argv.push('--http', '--port', String(cmdOpts.port));
      if (getOpts().mode) argv.push('--mode', String(getOpts().mode));
      await startMcpCli(argv);
    });

  void loadAgentConfig();
  return program;
}

declare const __RIGLINE_TARGET__: string | undefined;

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  (typeof __RIGLINE_TARGET__ !== 'undefined'
    ? __RIGLINE_TARGET__ === 'cli'
    : import.meta.url === pathToFileURL(process.argv[1]).href);

if (isEntrypoint) {
  buildCliProgram()
    .parseAsync(process.argv)
    .catch((err) => {
      process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
