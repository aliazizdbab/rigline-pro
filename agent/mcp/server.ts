/**
 * RigLine Pro Official MCP Server (`rigline-mcp`)
 *
 * Transports:
 *  - `stdio` (default for Antigravity, Claude Desktop, Cursor, VS Code, Gemini CLI)
 *  - `--http --port 17893` (StreamableHTTPServerTransport protected by Bearer token)
 *
 * CRITICAL: Never write non-JSON-RPC diagnostics to stdout! Always use stderr.
 */

import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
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
  BhaPreset,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  StagedBatch,
  UnitSystem,
} from '../../src/types/domain';
import { analyzeReelPerformance, auditLogbookIntegrity } from '../analytics/engine';
import { loadAgentConfig, saveAgentConfig } from '../core/config';
import {
  assertCanWrite,
  commitStagedBatchViaClient,
  recordAgentAudit,
  resolveSafetyMode,
  rollbackBatchViaClient,
} from '../core/safety';
import { generateAgentId, RigLineClient } from '../core/transport';
import { extractDdrChunk, inspectDdrFiles } from '../ddr/parsers';
import { reconcileDdrBatch } from '../ddr/reconciler';
import {
  generateExecutiveMarkdownSummary,
  generateHeadlessExcelReport,
  generateHeadlessPdfReport,
} from '../reports/headlessReport';

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `Error: ${msg}` }],
  };
}

function resolveRigAndReel(
  snap: Awaited<ReturnType<RigLineClient['loadWorkspaceSnapshot']>>,
  rigId?: string,
  reelId?: string,
): { rig: Rig; reel: Reel } {
  const cfg = loadAgentConfig();
  const rig =
    (rigId ? snap.rigs.find((r) => r.id === rigId) : undefined) ??
    (cfg.rigId ? snap.rigs.find((r) => r.id === cfg.rigId) : undefined) ??
    snap.rigs[0];
  if (!rig) throw new Error('No drilling rig found in workspace. Create a rig first via upsert_rig.');

  const reel =
    (reelId ? snap.reels.find((rl) => rl.id === reelId) : undefined) ??
    (cfg.reelId ? snap.reels.find((rl) => rl.id === cfg.reelId) : undefined) ??
    (rig.activeReelId ? snap.reels.find((rl) => rl.id === rig.activeReelId) : undefined) ??
    snap.reels.find((rl) => rl.rigId === rig.id && rl.status === 'active') ??
    snap.reels.find((rl) => rl.rigId === rig.id);
  if (!reel) throw new Error(`No wire rope reel found for rig "${rig.name}". Install a reel first.`);

  return { rig, reel };
}

export function createRigLineMcpServer(injectedClient?: RigLineClient): McpServer {
  const client = injectedClient ?? new RigLineClient();
  const server = new McpServer({
    name: 'rigline-pro',
    version: '3.0.0',
  });

  // ── 1. Context & Connection ────────────────────────────────────────────────

  server.registerTool(
    'get_connection_status',
    {
      description: 'Inspect RigLine Pro connection mode (cloud/bridge/mirror), auth user, active workspace/rig/reel, and safety mode.',
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await client.getStatus());
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'list_workspaces',
    {
      description: 'List all accessible RigLine Pro workspaces (cloud team workspaces or offline local workspace).',
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await client.listWorkspaces());
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'select_context',
    {
      description: 'Set default active workspaceId, rigId, reelId, mode, safetyMode, language, or unitSystem for subsequent tool calls.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        mode: z.enum(['auto', 'cloud', 'local']).optional(),
        safetyMode: z.enum(['smart_safe', 'autopilot', 'read_only']).optional(),
        language: z.enum(['en', 'ar']).optional(),
        unitSystem: z.enum(['imperial', 'metric']).optional(),
      },
    },
    async (args) => {
      try {
        const updated = saveAgentConfig(args);
        return jsonResult(updated);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 2. Rigs, Reels & BHA Presets ──────────────────────────────────────────

  server.registerTool(
    'list_rigs_reels',
    {
      description: 'List all drilling rigs, wire rope reels (with live Slip & Cut status), and BHA presets in the workspace.',
      inputSchema: {
        workspaceId: z.string().optional(),
      },
    },
    async ({ workspaceId }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const reelsWithStatus = snap.reels.map((reel) => {
          const rig = snap.rigs.find((r) => r.id === reel.rigId);
          return {
            ...reel,
            slipCutStatus: getSlipCutStatus(reel, rig?.stringUpLengthFt ?? 0),
          };
        });
        return jsonResult({
          source: snap.source,
          workspace: { id: snap.workspace.id, name: snap.workspace.name, companyName: snap.workspace.companyName },
          rigs: snap.rigs,
          reels: reelsWithStatus,
          bhaPresets: snap.bhaPresets,
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'upsert_rig',
    {
      description: 'Create or update a drilling rig specification in the workspace.',
      inputSchema: {
        workspaceId: z.string().optional(),
        id: z.string().optional(),
        name: z.string().min(1),
        wellName: z.string().default(''),
        contractorName: z.string().optional(),
        derrickHeightFt: z.number().positive().default(142),
        drumDiameterIn: z.number().positive().default(28),
        travelingBlockWeightLbs: z.number().nonnegative().default(48000),
        stringUpLengthFt: z.number().nonnegative().default(1650),
        numberOfLines: z.number().int().min(2).max(24).default(12),
        defaultStandLengthFt: z.number().positive().default(93),
        defaultDrillingFactor: z.union([z.literal(2), z.literal(3)]).default(3),
        activeReelId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'upsert_rig');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const existing = args.id ? snap.rigs.find((r) => r.id === args.id) : undefined;
        const now = new Date().toISOString();
        const rig: Rig = {
          id: existing?.id ?? args.id ?? generateAgentId('rig'),
          workspaceId: snap.workspace.id,
          name: args.name,
          wellName: args.wellName,
          contractorName: args.contractorName ?? existing?.contractorName,
          derrickHeightFt: args.derrickHeightFt,
          drumDiameterIn: args.drumDiameterIn,
          travelingBlockWeightLbs: args.travelingBlockWeightLbs,
          stringUpLengthFt: args.stringUpLengthFt,
          numberOfLines: Math.round(args.numberOfLines),
          defaultStandLengthFt: args.defaultStandLengthFt,
          defaultDrillingFactor: args.defaultDrillingFactor,
          activeReelId: args.activeReelId ?? existing?.activeReelId,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        await client.writeDoc('rigs', rig.id, rig as unknown as Record<string, unknown>, snap.workspace.id);
        return jsonResult({ ok: true, rig });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'install_or_update_reel',
    {
      description: 'Install a new wire rope reel (automatically building API RP 9B Slip & Cut targets if omitted) or update reel specs/program.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string(),
        id: z.string().optional(),
        serialNumber: z.string().min(1),
        manufacturer: z.string().optional(),
        ropeDiameterIn: z.number().positive().default(1.375),
        construction: z.string().default('6x19 S IWRC'),
        grade: z.string().default('EIPS'),
        initialLengthFt: z.number().positive().default(5000),
        installedDate: z.string().optional(),
        safetyFactor: z.number().min(1).max(10).default(3.5),
        slipsBeforeCut: z.number().int().min(1).max(50).default(4),
        minReserveLengthFt: z.number().nonnegative().default(350),
        warningThresholdPct: z.number().min(10).max(100).default(80),
        targetTonMilesPerSlip: z.number().positive().optional(),
        slipLengthFt: z.number().positive().optional(),
        targetTonMilesPerCut: z.number().positive().optional(),
        cutLengthFt: z.number().positive().optional(),
        setAsActive: z.boolean().default(true),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'install_or_update_reel');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const rig = snap.rigs.find((r) => r.id === args.rigId);
        if (!rig) throw new Error(`Rig "${args.rigId}" not found.`);
        const existing = args.id ? snap.reels.find((rl) => rl.id === args.id) : undefined;
        const now = new Date().toISOString();

        const apiRec = buildApi9bSlipCutProgram({
          ropeDiameterIn: args.ropeDiameterIn,
          derrickHeightFt: rig.derrickHeightFt,
          drumDiameterIn: rig.drumDiameterIn,
          safetyFactor: args.safetyFactor,
          slipsBeforeCut: args.slipsBeforeCut,
          warningThresholdPct: args.warningThresholdPct,
          minReserveLengthFt: args.minReserveLengthFt,
          grade: args.grade,
        }).program;

        const program = {
          ...apiRec,
          ...(existing?.program ?? {}),
          targetTonMilesPerSlip: args.targetTonMilesPerSlip ?? existing?.program.targetTonMilesPerSlip ?? apiRec.targetTonMilesPerSlip,
          slipLengthFt: args.slipLengthFt ?? existing?.program.slipLengthFt ?? apiRec.slipLengthFt,
          targetTonMilesPerCut: args.targetTonMilesPerCut ?? existing?.program.targetTonMilesPerCut ?? apiRec.targetTonMilesPerCut,
          cutLengthFt: args.cutLengthFt ?? existing?.program.cutLengthFt ?? apiRec.cutLengthFt,
          slipsBeforeCut: args.slipsBeforeCut,
          safetyFactor: args.safetyFactor,
          minReserveLengthFt: args.minReserveLengthFt,
          warningThresholdPct: args.warningThresholdPct,
        };

        const reel: Reel = {
          id: existing?.id ?? args.id ?? generateAgentId('reel'),
          workspaceId: snap.workspace.id,
          rigId: rig.id,
          serialNumber: args.serialNumber,
          manufacturer: args.manufacturer ?? existing?.manufacturer,
          ropeDiameterIn: args.ropeDiameterIn,
          construction: args.construction,
          grade: args.grade,
          initialLengthFt: args.initialLengthFt,
          remainingLengthFt: existing?.remainingLengthFt ?? args.initialLengthFt,
          totalCutFt: existing?.totalCutFt ?? 0,
          accumulatedSlipFtUnCut: existing?.accumulatedSlipFtUnCut ?? 0,
          totalTonMiles: existing?.totalTonMiles ?? 0,
          tonMilesSinceLastSlip: existing?.tonMilesSinceLastSlip ?? 0,
          tonMilesSinceLastCut: existing?.tonMilesSinceLastCut ?? 0,
          slipsSinceLastCut: existing?.slipsSinceLastCut ?? 0,
          installedDate: args.installedDate ?? existing?.installedDate ?? now.slice(0, 10),
          retiredDate: existing?.retiredDate,
          status: existing?.status ?? 'active',
          program,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        await client.writeDoc('reels', reel.id, reel as unknown as Record<string, unknown>, snap.workspace.id);
        if (args.setAsActive) {
          await client.updateDocFields('rigs', rig.id, { activeReelId: reel.id, updatedAt: now }, snap.workspace.id);
        }
        return jsonResult({ ok: true, reel });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'archive_reel',
    {
      description: 'Archive a retired wire rope reel and optionally switch the rig activeReelId.',
      inputSchema: {
        workspaceId: z.string().optional(),
        reelId: z.string(),
        retiredDate: z.string().optional(),
      },
    },
    async ({ workspaceId, reelId, retiredDate }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'archive_reel');
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const reel = snap.reels.find((r) => r.id === reelId);
        if (!reel) throw new Error(`Reel "${reelId}" not found.`);
        const now = new Date().toISOString();
        const archived: Reel = {
          ...reel,
          status: 'archived',
          retiredDate: retiredDate ?? now.slice(0, 10),
          updatedAt: now,
        };
        await client.writeDoc('reels', archived.id, archived as unknown as Record<string, unknown>, snap.workspace.id);
        return jsonResult({ ok: true, reel: archived });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'upsert_bha_preset',
    {
      description: 'Create or update a reusable Bottom Hole Assembly (BHA) preset for a rig.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string(),
        id: z.string().optional(),
        name: z.string().min(1),
        drillPipeWeightLbFt: z.number().nonnegative().default(19.5),
        standLengthFt: z.number().positive().default(93),
        sections: z.array(
          z.object({
            id: z.string().optional(),
            name: z.string().min(1),
            type: z.enum(['drill_pipe', 'hwdp', 'drill_collar', 'tool']),
            lengthFt: z.number().nonnegative(),
            weightPerFtLbs: z.number().nonnegative().optional(),
            totalWeightLbs: z.number().nonnegative().optional(),
          }),
        ).max(25),
        notes: z.string().optional(),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'upsert_bha_preset');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const now = new Date().toISOString();
        const preset: BhaPreset = {
          id: args.id ?? generateAgentId('bha'),
          workspaceId: snap.workspace.id,
          rigId: args.rigId,
          name: args.name,
          drillPipeWeightLbFt: args.drillPipeWeightLbFt,
          standLengthFt: args.standLengthFt,
          sections: args.sections.map((s, idx) => ({
            ...s,
            id: s.id ?? `sec_${idx + 1}`,
          })),
          notes: args.notes,
          updatedAt: now,
        };
        await client.writeDoc('bhaPresets', preset.id, preset as unknown as Record<string, unknown>, snap.workspace.id);
        return jsonResult({ ok: true, preset });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 3. API RP 9B Calculation & Individual Logging ──────────────────────────

  server.registerTool(
    'calculate_ton_mile',
    {
      description: 'Calculate pure API RP 9B Ton-Miles (and Tonne-km) without writing to the logbook.',
      inputSchema: {
        operationType: z.enum(['round_trip', 'drilling', 'coring', 'casing', 'short_trip', 'jarring_fishing', 'custom']),
        unitSystem: z.enum(['imperial', 'metric']).default('imperial'),
        isOneWay: z.boolean().optional(),
        depthFrom: z.number().nonnegative().default(0),
        depthTo: z.number().nonnegative().default(10000),
        standLength: z.number().positive().default(93),
        mudWeight: z.number().nonnegative().default(10.5),
        buoyancyFactorOverride: z.number().positive().optional(),
        drillPipeWeight: z.number().nonnegative().default(19.5),
        travelingBlockWeight: z.number().nonnegative().default(48000),
        excessBhaWeight: z.number().default(0),
        drillingFactor: z.union([z.literal(2), z.literal(3)]).optional(),
        calculationMethod: z.enum(['api_rp_9b', 'nwd']).optional(),
        nwdDrillingSystem: z.enum(['kelly', 'top_drive']).optional(),
        reamingCount: z.number().nonnegative().max(1000).optional(),
        bhaSections: z.array(
          z.object({
            id: z.string().optional(),
            name: z.string(),
            type: z.enum(['drill_pipe', 'hwdp', 'drill_collar', 'tool']),
            length: z.number().nonnegative(),
            weightPerLength: z.number().nonnegative().optional(),
            totalWeight: z.number().nonnegative().optional(),
          }),
        ).optional(),
        cycleCount: z.number().nonnegative().optional(),
        strokeLength: z.number().nonnegative().optional(),
        hookLoad: z.number().nonnegative().optional(),
        manualTonMiles: z.number().nonnegative().optional(),
      },
    },
    async (args) => {
      try {
        const u: UnitSystem = args.unitSystem;
        const result = calculateOperationTonMiles({
          operationType: args.operationType,
          inputMode: args.bhaSections?.length
            ? 'bha'
            : args.operationType === 'jarring_fishing' && args.cycleCount
              ? 'cycles'
              : args.operationType === 'custom'
                ? 'manual'
                : 'quick',
          isOneWay: args.isOneWay,
          depthFromFt: toCanonical(args.depthFrom, 'length', u),
          depthToFt: toCanonical(args.depthTo, 'length', u),
          standLengthFt: toCanonical(args.standLength, 'length', u),
          mudWeightPpg: toCanonical(args.mudWeight, 'mudWeight', u),
          buoyancyFactorOverride: args.buoyancyFactorOverride,
          drillPipeWeightLbFt: toCanonical(args.drillPipeWeight, 'pipeWeight', u),
          travelingBlockWeightLbs: toCanonical(args.travelingBlockWeight, 'weight', u),
          excessBhaWeightLbs: toCanonical(args.excessBhaWeight, 'weight', u),
          drillingFactor: args.drillingFactor,
          calculationMethod: args.calculationMethod,
          nwdDrillingSystem: args.nwdDrillingSystem,
          reamingCount: args.reamingCount,
          bhaSections: args.bhaSections?.map((s, i) => ({
            id: s.id ?? `s_${i}`,
            name: s.name,
            type: s.type,
            lengthFt: toCanonical(s.length, 'length', u),
            weightPerFtLbs: s.weightPerLength !== undefined ? toCanonical(s.weightPerLength, 'pipeWeight', u) : undefined,
            totalWeightLbs: s.totalWeight !== undefined ? toCanonical(s.totalWeight, 'weight', u) : undefined,
          })),
          cycleCount: args.cycleCount,
          strokeLengthFt: args.strokeLength !== undefined ? toCanonical(args.strokeLength, 'length', u) : undefined,
          hookLoadLbs: args.hookLoad !== undefined ? toCanonical(args.hookLoad, 'weight', u) : undefined,
          manualTonMiles: args.manualTonMiles !== undefined ? toCanonical(args.manualTonMiles, 'tonMiles', u) : undefined,
        });
        return jsonResult(result);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'get_api9b_recommendation',
    {
      description: 'Compute API RP 9B recommended Slip & Cut targets, cut length (with drum-lap crossover check), and breaking strength.',
      inputSchema: {
        ropeDiameterIn: z.number().positive().default(1.375),
        derrickHeightFt: z.number().positive().default(142),
        drumDiameterIn: z.number().positive().default(28),
        safetyFactor: z.number().min(2).max(8).default(3.5),
        slipsBeforeCut: z.number().int().min(1).max(20).default(4),
        grade: z.string().default('EIPS'),
      },
    },
    async (args) => {
      try {
        return jsonResult(buildApi9bSlipCutProgram(args));
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'log_operation',
    {
      description: 'Compute API RP 9B Ton-Miles and record a single drilling line operation to the logbook, updating reel totals.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        timestamp: z.string().optional(),
        tour: z.enum(['day', 'night']).default('day'),
        operationType: z.enum(['round_trip', 'drilling', 'coring', 'casing', 'short_trip', 'jarring_fishing', 'custom']),
        isOneWay: z.boolean().optional(),
        unitSystem: z.enum(['imperial', 'metric']).default('imperial'),
        depthFrom: z.number().nonnegative().default(0),
        depthTo: z.number().nonnegative(),
        standLength: z.number().positive().optional(),
        mudWeight: z.number().nonnegative().default(10.0),
        drillPipeWeight: z.number().nonnegative().default(19.5),
        excessBhaWeight: z.number().default(0),
        drillingFactor: z.union([z.literal(2), z.literal(3)]).optional(),
        calculationMethod: z.enum(['api_rp_9b', 'nwd']).optional(),
        nwdDrillingSystem: z.enum(['kelly', 'top_drive']).optional(),
        reamingCount: z.number().nonnegative().max(1000).optional(),
        manualTonMiles: z.number().nonnegative().optional(),
        notes: z.string().optional(),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'log_operation');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, args.rigId, args.reelId);
        const actor = await client.getActorInfo();
        const u: UnitSystem = args.unitSystem;

        const depthFromFt = toCanonical(args.depthFrom, 'length', u);
        const depthToFt = toCanonical(args.depthTo, 'length', u);
        const standLengthFt =
          args.standLength !== undefined ? toCanonical(args.standLength, 'length', u) : rig.defaultStandLengthFt;
        const mudWeightPpg = toCanonical(args.mudWeight, 'mudWeight', u);
        const dpWt = toCanonical(args.drillPipeWeight, 'pipeWeight', u);
        const excessLbs = toCanonical(args.excessBhaWeight, 'weight', u);

        const calc = calculateOperationTonMiles({
          operationType: args.operationType,
          inputMode: args.operationType === 'custom' ? 'manual' : 'quick',
          calculationMethod: args.calculationMethod,
          nwdDrillingSystem: args.nwdDrillingSystem,
          reamingCount: args.reamingCount,
          isOneWay: args.isOneWay,
          depthFromFt,
          depthToFt,
          standLengthFt,
          mudWeightPpg,
          drillPipeWeightLbFt: dpWt,
          travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
          excessBhaWeightLbs: excessLbs,
          drillingFactor: args.drillingFactor ?? rig.defaultDrillingFactor,
          manualTonMiles: args.manualTonMiles !== undefined ? toCanonical(args.manualTonMiles, 'tonMiles', u) : undefined,
        });

        const methodUsed = args.calculationMethod ?? 'api_rp_9b';
        const op: OperationEntry = {
          id: generateAgentId('op'),
          workspaceId: snap.workspace.id,
          rigId: rig.id,
          reelId: reel.id,
          wellName: rig.wellName,
          timestamp: args.timestamp ?? new Date().toISOString(),
          tour: args.tour,
          operationType: args.operationType,
          isOneWay: args.isOneWay,
          inputMode: args.operationType === 'custom' ? 'manual' : 'quick',
          depthFromFt,
          depthToFt,
          standLengthFt,
          mudWeightPpg,
          buoyancyFactor: calc.buoyancyFactor ?? calcBuoyancyFactor(mudWeightPpg, methodUsed),
          drillPipeWeightLbFt: dpWt,
          buoyedPipeWeightLbFt: calc.buoyedPipeWeightLbFt,
          travelingBlockWeightLbs: rig.travelingBlockWeightLbs,
          excessBhaWeightLbs: calc.excessBhaWeightLbs,
          drillingFactor:
            args.operationType === 'drilling' && methodUsed === 'api_rp_9b'
              ? (args.drillingFactor ?? rig.defaultDrillingFactor)
              : undefined,
          calculationMethod: args.calculationMethod,
          nwdDrillingSystem:
            args.operationType === 'drilling' && methodUsed === 'nwd'
              ? (args.nwdDrillingSystem ?? 'kelly')
              : undefined,
          reamingCount:
            args.operationType === 'drilling' && methodUsed === 'nwd'
              ? (args.reamingCount ?? 0)
              : undefined,
          tonMiles: Number(calc.tonMiles.toFixed(4)),
          cumulativeReelTonMiles: 0,
          tonMilesSinceLastSlipAfter: 0,
          tonMilesSinceLastCutAfter: 0,
          notes: args.notes,
          createdByUid: actor.uid,
          createdByName: actor.displayName,
          source: 'ai_mcp',
        };

        await client.writeDoc('operations', op.id, op as unknown as Record<string, unknown>, snap.workspace.id);
        const updatedReel = await client.recomputeAndPersistReel(reel.id, snap.workspace.id);

        const batchId = generateAgentId('batch');
        await recordAgentAudit(client, {
          workspaceId: snap.workspace.id,
          batchId,
          agentClient: 'RigLine MCP',
          transport: 'mcp',
          action: 'log_operation',
          summary: `Logged ${op.operationType} (${op.tonMiles.toFixed(2)} TM) on ${rig.name}`,
          affectedDocPaths: [`workspaces/${snap.workspace.id}/operations/${op.id}`],
          previousSnapshots: [
            { path: `workspaces/${snap.workspace.id}/operations/${op.id}`, existedBefore: false, previousData: null },
          ],
        });

        return jsonResult({ ok: true, operation: op, reel: updatedReel, rollbackId: batchId });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'update_or_delete_operation',
    {
      description: 'Update notes/tour/tonMiles of an existing operation or delete it (with automatic reel stats recomputation and audit snapshot).',
      inputSchema: {
        workspaceId: z.string().optional(),
        operationId: z.string(),
        action: z.enum(['update', 'delete']),
        patch: z
          .object({
            tour: z.enum(['day', 'night']).optional(),
            notes: z.string().optional(),
            tonMiles: z.number().nonnegative().optional(),
            timestamp: z.string().optional(),
          })
          .optional(),
      },
    },
    async ({ workspaceId, operationId, action, patch }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'update_or_delete_operation');
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const existing = snap.operations.find((o) => o.id === operationId);
        if (!existing) throw new Error(`Operation "${operationId}" not found.`);

        const docPath = `workspaces/${snap.workspace.id}/operations/${operationId}`;
        const batchId = generateAgentId('batch');

        if (action === 'delete') {
          await client.deleteDoc('operations', operationId, snap.workspace.id);
        } else {
          const updated: OperationEntry = {
            ...existing,
            tour: patch?.tour ?? existing.tour,
            notes: patch?.notes ?? existing.notes,
            tonMiles: patch?.tonMiles ?? existing.tonMiles,
            timestamp: patch?.timestamp ?? existing.timestamp,
          };
          await client.writeDoc('operations', operationId, updated as unknown as Record<string, unknown>, snap.workspace.id);
        }

        const updatedReel = await client.recomputeAndPersistReel(existing.reelId, snap.workspace.id);
        await recordAgentAudit(client, {
          workspaceId: snap.workspace.id,
          batchId,
          agentClient: 'RigLine MCP',
          transport: 'mcp',
          action: `${action}_operation`,
          summary: `${action} operation ${operationId}`,
          affectedDocPaths: [docPath],
          previousSnapshots: [
            { path: docPath, existedBefore: true, previousData: existing as unknown as Record<string, unknown> },
          ],
        });

        return jsonResult({ ok: true, action, operationId, reel: updatedReel, rollbackId: batchId });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'log_slip_cut',
    {
      description: 'Record a Slip or Slip & Cut maintenance event and recompute reel remaining length and counters.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        action: z.enum(['slip', 'slip_and_cut']),
        slippedLengthFt: z.number().nonnegative(),
        cutLengthFt: z.number().nonnegative().default(0),
        tour: z.enum(['day', 'night']).default('day'),
        timestamp: z.string().optional(),
        notes: z.string().optional(),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'log_slip_cut');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, args.rigId, args.reelId);
        const actor = await client.getActorInfo();

        const sc: SlipCutEvent = {
          id: generateAgentId('sc'),
          workspaceId: snap.workspace.id,
          rigId: rig.id,
          reelId: reel.id,
          timestamp: args.timestamp ?? new Date().toISOString(),
          tour: args.tour,
          action: args.action,
          slippedLengthFt: args.slippedLengthFt,
          cutLengthFt: args.action === 'slip_and_cut' ? args.cutLengthFt : 0,
          tonMilesAtEvent: 0,
          tonMilesSincePrevSlip: 0,
          tonMilesSincePrevCut: 0,
          remainingLengthAfterFt: 0,
          notes: args.notes,
          createdByUid: actor.uid,
          createdByName: actor.displayName,
          source: 'ai_mcp',
        };

        await client.writeDoc('slipCuts', sc.id, sc as unknown as Record<string, unknown>, snap.workspace.id);
        const updatedReel = await client.recomputeAndPersistReel(reel.id, snap.workspace.id);

        const batchId = generateAgentId('batch');
        await recordAgentAudit(client, {
          workspaceId: snap.workspace.id,
          batchId,
          agentClient: 'RigLine MCP',
          transport: 'mcp',
          action: 'log_slip_cut',
          summary: `Logged ${sc.action} (slip ${sc.slippedLengthFt} ft, cut ${sc.cutLengthFt} ft)`,
          affectedDocPaths: [`workspaces/${snap.workspace.id}/slipCuts/${sc.id}`],
          previousSnapshots: [
            { path: `workspaces/${snap.workspace.id}/slipCuts/${sc.id}`, existedBefore: false, previousData: null },
          ],
        });

        return jsonResult({ ok: true, slipCut: sc, reel: updatedReel, rollbackId: batchId });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'update_or_delete_slip_cut',
    {
      description: 'Update notes/lengths of a Slip & Cut record or delete it (with automatic reel recomputation and audit snapshot).',
      inputSchema: {
        workspaceId: z.string().optional(),
        eventId: z.string(),
        action: z.enum(['update', 'delete']),
        patch: z
          .object({
            slippedLengthFt: z.number().nonnegative().optional(),
            cutLengthFt: z.number().nonnegative().optional(),
            notes: z.string().optional(),
            timestamp: z.string().optional(),
          })
          .optional(),
      },
    },
    async ({ workspaceId, eventId, action, patch }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'update_or_delete_slip_cut');
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const existing = snap.slipCuts.find((s) => s.id === eventId);
        if (!existing) throw new Error(`Slip/Cut event "${eventId}" not found.`);

        const docPath = `workspaces/${snap.workspace.id}/slipCuts/${eventId}`;
        const batchId = generateAgentId('batch');

        if (action === 'delete') {
          await client.deleteDoc('slipCuts', eventId, snap.workspace.id);
        } else {
          const updated: SlipCutEvent = {
            ...existing,
            slippedLengthFt: patch?.slippedLengthFt ?? existing.slippedLengthFt,
            cutLengthFt: existing.action === 'slip_and_cut' ? (patch?.cutLengthFt ?? existing.cutLengthFt) : 0,
            notes: patch?.notes ?? existing.notes,
            timestamp: patch?.timestamp ?? existing.timestamp,
          };
          await client.writeDoc('slipCuts', eventId, updated as unknown as Record<string, unknown>, snap.workspace.id);
        }

        const updatedReel = await client.recomputeAndPersistReel(existing.reelId, snap.workspace.id);
        await recordAgentAudit(client, {
          workspaceId: snap.workspace.id,
          batchId,
          agentClient: 'RigLine MCP',
          transport: 'mcp',
          action: `${action}_slip_cut`,
          summary: `${action} slip/cut event ${eventId}`,
          affectedDocPaths: [docPath],
          previousSnapshots: [
            { path: docPath, existedBefore: true, previousData: existing as unknown as Record<string, unknown> },
          ],
        });

        return jsonResult({ ok: true, action, eventId, reel: updatedReel, rollbackId: batchId });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 4. 80+ DDR Bulk Ingestion, Reconciliation & Rollback ──────────────────

  server.registerTool(
    'ddr_inspect_files',
    {
      description: 'Scan a folder or list of Daily Drilling Report (DDR) files (PDF, Excel, Word, CSV) and return a natural-sorted manifest + chunking plan for 80+ files.',
      inputSchema: {
        paths: z.union([z.string(), z.array(z.string())]),
        chunkSize: z.number().int().min(1).max(25).default(10),
      },
    },
    async ({ paths, chunkSize }) => {
      try {
        return jsonResult(inspectDdrFiles(paths, chunkSize));
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'ddr_extract_chunk',
    {
      description: 'Extract compact table/text content from a slice of DDR files (e.g., offset=0, limit=10) without overflowing context. Flags scanned PDFs.',
      inputSchema: {
        paths: z.union([z.string(), z.array(z.string())]),
        offset: z.number().int().nonnegative().default(0),
        limit: z.number().int().min(1).max(20).default(10),
        maxCharsPerFile: z.number().int().min(2000).max(60000).default(18000),
      },
    },
    async ({ paths, offset, limit, maxCharsPerFile }) => {
      try {
        return jsonResult(
          await extractDdrChunk({
            pathsOrFolders: paths,
            offset,
            limit,
            maxCharsPerFile,
          }),
        );
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'ddr_reconcile_and_stage',
    {
      description: 'Reconcile extracted DDR days against API RP 9B math, detect duplicates & missing cuts / reel length mismatches, and stage a StagedBatch (or auto-commit if safetyMode=autopilot or commitImmediately=true).',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        title: z.string().optional(),
        agentClient: z.string().default('RigLine MCP Analyst'),
        commitImmediately: z.boolean().default(false),
        extractedDays: z.array(
          z.object({
            date: z.string(),
            sourceFile: z.string(),
            wellName: z.string().optional(),
            unitSystem: z.enum(['imperial', 'metric']).optional(),
            reportedRemainingLength: z.number().optional(),
            reportedDailyTonMiles: z.number().optional(),
            reportedCumulativeTonMiles: z.number().optional(),
            bhaName: z.string().optional(),
            operations: z
              .array(
                z.object({
                  timestamp: z.string().optional(),
                  tour: z.enum(['day', 'night']).optional(),
                  operationType: z.enum([
                    'round_trip',
                    'drilling',
                    'coring',
                    'casing',
                    'short_trip',
                    'jarring_fishing',
                    'custom',
                  ]),
                  isOneWay: z.boolean().optional(),
                  inputMode: z.enum(['bha', 'quick', 'cycles', 'manual']).optional(),
                  depthFrom: z.number().default(0),
                  depthTo: z.number().default(0),
                  standLength: z.number().optional(),
                  mudWeight: z.number().optional(),
                  buoyancyFactorOverride: z.number().optional(),
                  drillPipeWeight: z.number().optional(),
                  travelingBlockWeight: z.number().optional(),
                  excessBhaWeight: z.number().optional(),
                  drillingFactor: z.union([z.literal(2), z.literal(3)]).optional(),
                  bhaSections: z
                    .array(
                      z.object({
                        name: z.string(),
                        type: z.enum(['drill_pipe', 'hwdp', 'drill_collar', 'tool']),
                        length: z.number(),
                        weightPerLength: z.number().optional(),
                        totalWeight: z.number().optional(),
                      }),
                    )
                    .optional(),
                  cycleCount: z.number().optional(),
                  strokeLength: z.number().optional(),
                  hookLoad: z.number().optional(),
                  reportedTonMiles: z.number().optional(),
                  notes: z.string().optional(),
                }),
              )
              .optional(),
            slipCuts: z
              .array(
                z.object({
                  timestamp: z.string().optional(),
                  tour: z.enum(['day', 'night']).optional(),
                  action: z.enum(['slip', 'slip_and_cut']),
                  slippedLength: z.number().nonnegative(),
                  cutLength: z.number().nonnegative().optional(),
                  notes: z.string().optional(),
                }),
              )
              .optional(),
          }),
        ),
      },
    },
    async (args) => {
      try {
        const safety = resolveSafetyMode();
        assertCanWrite(safety, 'ddr_reconcile_and_stage');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, args.rigId, args.reelId);
        const actor = await client.getActorInfo();

        const staged = reconcileDdrBatch({
          workspaceId: snap.workspace.id,
          rig,
          reel,
          existingOperations: snap.operations.filter((o) => o.reelId === reel.id),
          existingSlipCuts: snap.slipCuts.filter((s) => s.reelId === reel.id),
          extractedDays: args.extractedDays,
          actorUid: actor.uid,
          actorName: actor.displayName,
          agentClient: args.agentClient,
          title: args.title,
        });

        await client.writeDoc('stagedBatches', staged.id, staged as unknown as Record<string, unknown>, snap.workspace.id);

        if (args.commitImmediately || safety === 'autopilot') {
          const committed = await commitStagedBatchViaClient(client, staged, {
            transport: 'mcp',
            agentClient: args.agentClient,
          });
          return jsonResult({
            status: 'committed',
            batchId: staged.id,
            operationsAdded: committed.committedOps,
            slipCutsAdded: committed.committedSlipCuts,
            skippedDuplicates: staged.skippedDuplicates,
            issues: staged.issues,
            beforeStats: staged.beforeStats,
            afterStats: staged.afterStats,
            auditId: committed.audit.id,
          });
        }

        await client.sendAppControl({
          action: 'open_staging_review',
          payload: { batchId: staged.id },
        });

        return jsonResult({
          status: 'pending_review',
          batchId: staged.id,
          title: staged.title,
          fileCount: staged.fileCount,
          operationsStaged: staged.operations.length,
          slipCutsStaged: staged.slipCuts.length,
          bhaPresetsProposed: staged.bhaPresets.length,
          skippedDuplicates: staged.skippedDuplicates,
          issues: staged.issues,
          beforeStats: staged.beforeStats,
          afterStats: staged.afterStats,
          nextAction: 'Ask user to approve in Staging Review UI or call commit_staged_batch.',
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'list_staged_batches',
    {
      description: 'List pending or historical AI staged batches for review.',
      inputSchema: {
        workspaceId: z.string().optional(),
        status: z.enum(['all', 'pending_review', 'committed', 'rejected', 'rolled_back']).default('all'),
      },
    },
    async ({ workspaceId, status }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const filtered =
          status === 'all' ? snap.stagedBatches : snap.stagedBatches.filter((b) => b.status === status);
        return jsonResult(
          filtered.map((b) => ({
            id: b.id,
            title: b.title,
            status: b.status,
            rigId: b.rigId,
            reelId: b.reelId,
            fileCount: b.fileCount,
            operationsCount: b.operations.length,
            slipCutsCount: b.slipCuts.length,
            skippedDuplicates: b.skippedDuplicates,
            issuesCount: b.issues.length,
            beforeStats: b.beforeStats,
            afterStats: b.afterStats,
            createdAt: b.createdAt,
          })),
        );
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'commit_staged_batch',
    {
      description: 'Approve and commit a pending StagedBatch into the live logbook and recompute reel stats.',
      inputSchema: {
        workspaceId: z.string().optional(),
        batchId: z.string(),
      },
    },
    async ({ workspaceId, batchId }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'commit_staged_batch');
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const batch = snap.stagedBatches.find((b) => b.id === batchId);
        if (!batch) throw new Error(`Staged batch "${batchId}" not found.`);
        const res = await commitStagedBatchViaClient(client, batch, { transport: 'mcp' });
        return jsonResult({ ok: true, ...res });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'rollback_agent_batch',
    {
      description: 'Atomically undo a committed AI batch (by batchId or auditId) and restore exact prior reel & logbook state.',
      inputSchema: {
        workspaceId: z.string().optional(),
        batchOrAuditId: z.string(),
      },
    },
    async ({ workspaceId, batchOrAuditId }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'rollback_agent_batch');
        return jsonResult({
          ok: true,
          ...(await rollbackBatchViaClient(client, batchOrAuditId, workspaceId)),
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 5. Analytics, Forecasting & Integrity Audit ───────────────────────────

  server.registerTool(
    'analyze_reel_performance',
    {
      description: 'Compute 7-day/30-day/overall burn rate (TM/day), forecast dates for Next Slip, Next Cut, and Reel Exhaustion, plus Tour & Operation breakdown.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
      },
    },
    async ({ workspaceId, rigId, reelId }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, rigId, reelId);
        return jsonResult(
          analyzeReelPerformance({
            rig,
            reel,
            operations: snap.operations,
            slipCuts: snap.slipCuts,
          }),
        );
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'audit_logbook_integrity',
    {
      description: 'Audit logbook for overdue slip/cut cycles, duplicate entries, missing mud weights, depth regressions, date gaps, and low design factor.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
      },
    },
    async ({ workspaceId, rigId, reelId }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, rigId, reelId);
        return jsonResult(
          auditLogbookIntegrity({
            rig,
            reel,
            operations: snap.operations,
            slipCuts: snap.slipCuts,
          }),
        );
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'query_logbook',
    {
      description: 'Filter operations and slip/cut maintenance events by reel, date range, operationType, or tour.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        operationType: z.string().optional(),
        tour: z.enum(['day', 'night']).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      },
    },
    async (args) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const { reel } = resolveRigAndReel(snap, args.rigId, args.reelId);
        let ops = snap.operations.filter((o) => o.reelId === reel.id);
        let scs = snap.slipCuts.filter((s) => s.reelId === reel.id);

        if (args.dateFrom) {
          ops = ops.filter((o) => o.timestamp.slice(0, 10) >= args.dateFrom!);
          scs = scs.filter((s) => s.timestamp.slice(0, 10) >= args.dateFrom!);
        }
        if (args.dateTo) {
          ops = ops.filter((o) => o.timestamp.slice(0, 10) <= args.dateTo!);
          scs = scs.filter((s) => s.timestamp.slice(0, 10) <= args.dateTo!);
        }
        if (args.operationType) {
          ops = ops.filter((o) => o.operationType === args.operationType);
        }
        if (args.tour) {
          ops = ops.filter((o) => o.tour === args.tour);
          scs = scs.filter((s) => s.tour === args.tour);
        }

        return jsonResult({
          reelId: reel.id,
          totalOperationsMatched: ops.length,
          totalSlipCutsMatched: scs.length,
          operations: ops.slice(0, args.limit),
          slipCuts: scs.slice(0, args.limit),
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 6. Official Reports & JSON Backup ─────────────────────────────────────

  server.registerTool(
    'generate_official_report',
    {
      description: 'Generate an official API RP 9B PDF (vector Arabic RTL / English LTR), 4-sheet Excel (.xlsx), or Markdown summary.',
      inputSchema: {
        workspaceId: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        format: z.enum(['pdf', 'excel', 'summary']).default('pdf'),
        language: z.enum(['en', 'ar']).default('en'),
        unitSystem: z.enum(['imperial', 'metric']).default('imperial'),
        orientation: z.enum(['portrait', 'landscape']).default('portrait'),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        outPath: z.string().optional(),
        signatures: z
          .object({
            driller: z.string().optional(),
            toolpusher: z.string().optional(),
            rigManager: z.string().optional(),
            companyMan: z.string().optional(),
          })
          .optional(),
      },
    },
    async (args) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const { rig, reel } = resolveRigAndReel(snap, args.rigId, args.reelId);
        const reportParams = {
          workspace: snap.workspace,
          rig,
          reel,
          operations: snap.operations,
          slipCuts: snap.slipCuts,
          unitSystem: args.unitSystem,
          language: args.language,
          orientation: args.orientation,
          dateFrom: args.dateFrom,
          dateTo: args.dateTo,
          signatures: args.signatures,
        };

        if (args.format === 'summary') {
          return {
            content: [{ type: 'text' as const, text: generateExecutiveMarkdownSummary(reportParams) }],
          };
        }
        if (args.format === 'excel') {
          return jsonResult(generateHeadlessExcelReport(reportParams, args.outPath));
        }
        return jsonResult(await generateHeadlessPdfReport(client, reportParams, args.outPath));
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'export_or_import_backup',
    {
      description: 'Export full workspace JSON backup to disk or validate/import a JSON backup file.',
      inputSchema: {
        action: z.enum(['export', 'validate']),
        workspaceId: z.string().optional(),
        filePath: z.string(),
      },
    },
    async ({ action, workspaceId, filePath }) => {
      try {
        if (action === 'export') {
          const snap = await client.loadWorkspaceSnapshot(workspaceId);
          const jsonText = exportBackupJson(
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
          fs.writeFileSync(filePath, jsonText, 'utf8');
          return jsonResult({ ok: true, filePath, bytes: Buffer.byteLength(jsonText, 'utf8') });
        }

        const parsed = parseBackupJson(fs.readFileSync(filePath, 'utf8'));
        return jsonResult({
          ok: true,
          format: parsed.format,
          exportedAt: parsed.exportedAt,
          counts: {
            rigs: parsed.data.rigs.length,
            reels: parsed.data.reels.length,
            operations: parsed.data.operations.length,
            slipCuts: parsed.data.slipCuts.length,
          },
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 7. Alerts, Reminders & Webhooks ───────────────────────────────────────

  server.registerTool(
    'list_alert_rules',
    {
      description: 'List configured alert rules and scheduled reminders for the workspace.',
      inputSchema: { workspaceId: z.string().optional() },
    },
    async ({ workspaceId }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        return jsonResult(snap.alertRules);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'upsert_alert_rule',
    {
      description: 'Create or update an automated alert rule or scheduled reminder (slip/cut threshold, low reserve, ton-mile milestone, inactivity, forecast days, or scheduled reminder).',
      inputSchema: {
        workspaceId: z.string().optional(),
        id: z.string().optional(),
        rigId: z.string().optional(),
        reelId: z.string().optional(),
        name: z.string().min(1),
        type: z.enum([
          'slip_threshold',
          'cut_threshold',
          'reserve_low',
          'ton_mile_milestone',
          'efficiency_drop',
          'design_factor_low',
          'scheduled_reminder',
          'inactivity_reminder',
          'forecast_days',
          'ddr_anomaly',
        ]),
        enabled: z.boolean().default(true),
        severity: z.enum(['info', 'warning', 'critical']).default('warning'),
        thresholdValue: z.number().optional(),
        unit: z.string().optional(),
        schedule: z
          .object({
            kind: z.enum(['once', 'daily', 'weekly', 'interval']),
            runAtIso: z.string().optional(),
            dayOfWeek: z.number().int().min(0).max(6).optional(),
            timeHHMM: z.string().optional(),
            inactivityHours: z.number().positive().optional(),
          })
          .optional(),
        channels: z
          .object({
            inApp: z.boolean().default(true),
            osNotification: z.boolean().default(true),
            webhook: z.boolean().default(false),
          })
          .default({ inApp: true, osNotification: true, webhook: false }),
        cooldownMinutes: z.number().nonnegative().default(60),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'upsert_alert_rule');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const actor = await client.getActorInfo();
        const existing = args.id ? snap.alertRules.find((r) => r.id === args.id) : undefined;
        const now = new Date().toISOString();

        const rule: AlertRule = {
          id: existing?.id ?? args.id ?? generateAgentId('rule'),
          workspaceId: snap.workspace.id,
          rigId: args.rigId,
          reelId: args.reelId,
          name: args.name,
          type: args.type,
          enabled: args.enabled,
          severity: args.severity,
          thresholdValue: args.thresholdValue,
          unit: args.unit,
          schedule: args.schedule,
          channels: args.channels,
          cooldownMinutes: args.cooldownMinutes,
          lastTriggeredAt: existing?.lastTriggeredAt,
          createdByUid: existing?.createdByUid ?? actor.uid,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        await client.writeDoc('alertRules', rule.id, rule as unknown as Record<string, unknown>, snap.workspace.id);
        return jsonResult({ ok: true, rule });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'delete_alert_rule',
    {
      description: 'Delete an alert rule by ID.',
      inputSchema: {
        workspaceId: z.string().optional(),
        ruleId: z.string(),
      },
    },
    async ({ workspaceId, ruleId }) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'delete_alert_rule');
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        await client.deleteDoc('alertRules', ruleId, snap.workspace.id);
        return jsonResult({ ok: true, deletedRuleId: ruleId });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'list_alerts',
    {
      description: 'Evaluate rules live and return active/snoozed/resolved alerts in the workspace.',
      inputSchema: {
        workspaceId: z.string().optional(),
        evaluateNow: z.boolean().default(true),
      },
    },
    async ({ workspaceId, evaluateNow }) => {
      try {
        const snap = await client.loadWorkspaceSnapshot(workspaceId);
        const newlyTriggered: AlertEvent[] = [];

        if (evaluateNow && snap.alertRules.length > 0) {
          const candidates = evaluateAlertRules({
            workspaceId: snap.workspace.id,
            rules: snap.alertRules,
            rigs: snap.rigs,
            reels: snap.reels,
            operations: snap.operations,
            slipCuts: snap.slipCuts,
            existingAlerts: snap.alerts,
          });
          for (const c of candidates) {
            const ev: AlertEvent = { id: generateAgentId('alert'), ...c.alert };
            newlyTriggered.push(ev);
            await client.writeDoc('alerts', ev.id, ev as unknown as Record<string, unknown>, snap.workspace.id);
            if (c.rule.channels.osNotification) {
              await client.sendBridgeNotification(ev.title, ev.message, 'alerts');
            }
            if (c.rule.channels.webhook && snap.webhookConfig?.enabled) {
              for (const t of snap.webhookConfig.targets) {
                await dispatchWebhookNotification(t, ev).catch(() => {});
              }
            }
          }
        }

        return jsonResult({
          newlyTriggeredCount: newlyTriggered.length,
          alerts: [...newlyTriggered, ...snap.alerts],
        });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.registerTool(
    'manage_alert',
    {
      description: 'Acknowledge, snooze, resolve, or fire an immediate manual alert/reminder notification.',
      inputSchema: {
        workspaceId: z.string().optional(),
        action: z.enum(['acknowledge', 'snooze', 'resolve', 'trigger_now']),
        alertId: z.string().optional(),
        snoozeMinutes: z.number().int().positive().default(60),
        title: z.string().optional(),
        message: z.string().optional(),
        severity: z.enum(['info', 'warning', 'critical']).default('info'),
      },
    },
    async (args) => {
      try {
        assertCanWrite(resolveSafetyMode(), 'manage_alert');
        const snap = await client.loadWorkspaceSnapshot(args.workspaceId);
        const now = new Date();

        if (args.action === 'trigger_now') {
          const ev: AlertEvent = {
            id: generateAgentId('alert'),
            workspaceId: snap.workspace.id,
            title: args.title || 'RigLine AI Reminder',
            message: args.message || 'Scheduled reminder from AI Assistant.',
            severity: args.severity,
            status: 'active',
            triggeredAt: now.toISOString(),
          };
          await client.writeDoc('alerts', ev.id, ev as unknown as Record<string, unknown>, snap.workspace.id);
          await client.sendBridgeNotification(ev.title, ev.message, 'alerts');
          return jsonResult({ ok: true, alert: ev });
        }

        if (!args.alertId) throw new Error('alertId is required for acknowledge/snooze/resolve.');
        const existing = snap.alerts.find((a) => a.id === args.alertId);
        if (!existing) throw new Error(`Alert "${args.alertId}" not found.`);

        const updated: AlertEvent = {
          ...existing,
          status:
            args.action === 'acknowledge'
              ? 'acknowledged'
              : args.action === 'snooze'
                ? 'snoozed'
                : 'resolved',
          snoozedUntil:
            args.action === 'snooze'
              ? new Date(now.getTime() + args.snoozeMinutes * 60_000).toISOString()
              : existing.snoozedUntil,
          resolvedAt: args.action === 'resolve' ? now.toISOString() : existing.resolvedAt,
        };
        await client.writeDoc('alerts', updated.id, updated as unknown as Record<string, unknown>, snap.workspace.id);
        return jsonResult({ ok: true, alert: updated });
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── 8. Live App Control (Electron UI Bridge) ──────────────────────────────

  server.registerTool(
    'app_control',
    {
      description: 'Control the live RigLine Pro desktop UI (navigate pages, switch rig/reel, change language/theme/units, prefill calculator, open staging review, or show toast/OS notification).',
      inputSchema: {
        action: z.enum([
          'navigate',
          'select_rig',
          'select_reel',
          'set_language',
          'set_theme',
          'set_units',
          'prefill_calculator',
          'open_staging_review',
          'show_toast',
        ]),
        payload: z.record(z.string(), z.unknown()).optional(),
      },
    },
    async ({ action, payload }) => {
      try {
        const res = await client.sendAppControl({ action, payload });
        return jsonResult(res);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ── MCP Resources (6) ─────────────────────────────────────────────────────

  server.registerResource(
    'status',
    'rigline://status',
    { title: 'RigLine Pro Connection Status', mimeType: 'application/json' },
    async (uri) => ({
      contents: [{ uri: uri.href, text: JSON.stringify(await client.getStatus(), null, 2) }],
    }),
  );

  server.registerResource(
    'workspaces',
    'rigline://workspaces',
    { title: 'Accessible Workspaces', mimeType: 'application/json' },
    async (uri) => ({
      contents: [{ uri: uri.href, text: JSON.stringify(await client.listWorkspaces(), null, 2) }],
    }),
  );

  server.registerResource(
    'rigs',
    'rigline://rigs',
    { title: 'Workspace Rigs & Active Reels', mimeType: 'application/json' },
    async (uri) => {
      const snap = await client.loadWorkspaceSnapshot();
      return {
        contents: [
          {
            uri: uri.href,
            text: JSON.stringify({ rigs: snap.rigs, reels: snap.reels }, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'reel-summary',
    new ResourceTemplate('rigline://reels/{reelId}/summary', { list: undefined }),
    { title: 'Reel Summary & Forecast', mimeType: 'application/json' },
    async (uri, vars) => {
      const reelId = String(vars.reelId || '');
      const snap = await client.loadWorkspaceSnapshot();
      const { rig, reel } = resolveRigAndReel(snap, undefined, reelId || undefined);
      const summary = analyzeReelPerformance({
        rig,
        reel,
        operations: snap.operations,
        slipCuts: snap.slipCuts,
      });
      return { contents: [{ uri: uri.href, text: JSON.stringify(summary, null, 2) }] };
    },
  );

  server.registerResource(
    'active-alerts',
    'rigline://alerts/active',
    { title: 'Active Alerts', mimeType: 'application/json' },
    async (uri) => {
      const snap = await client.loadWorkspaceSnapshot();
      return {
        contents: [
          {
            uri: uri.href,
            text: JSON.stringify(
              snap.alerts.filter((a) => a.status === 'active' || a.status === 'snoozed'),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    'staged-batches',
    'rigline://batches/staged',
    { title: 'Pending Staged Batches', mimeType: 'application/json' },
    async (uri) => {
      const snap = await client.loadWorkspaceSnapshot();
      return {
        contents: [{ uri: uri.href, text: JSON.stringify(snap.stagedBatches, null, 2) }],
      };
    },
  );

  // ── MCP Prompts (4) ───────────────────────────────────────────────────────

  server.registerPrompt(
    'ingest-ddr-folder',
    {
      description: 'Step-by-step workflow to extract operations, BHA, Slip & Cut, and remaining reel footage from 80+ Daily Drilling Reports (DDRs).',
      argsSchema: { folderPath: z.string(), rigId: z.string().optional(), reelId: z.string().optional() },
    },
    ({ folderPath, rigId, reelId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Ingest all Daily Drilling Reports (DDRs) from "${folderPath}" into RigLine Pro (${rigId ? `rigId=${rigId}` : 'active rig'}, ${reelId ? `reelId=${reelId}` : 'active reel'}).`,
              `1. Call ddr_inspect_files to get total file count and chunk plan.`,
              `2. Loop through ddr_extract_chunk with limit=10 per call. Extract every drilling-line operation (Round Trip, Drilling, Coring, Casing, Short Trip, Jarring), BHA weights/sections, mud weight, Slip & Cut lengths, and reported remaining rope length.`,
              `3. Call ddr_reconcile_and_stage with all extracted days to verify API RP 9B math, skip duplicates, and surface any MISSING_CUT_SUSPECTED or TON_MILE_DELTA anomalies.`,
              `4. Present a clear summary of anomalies and before/after reel KPIs to the user before committing.`,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'audit-drilling-line',
    {
      description: 'Run a comprehensive API RP 9B integrity audit on the active reel logbook and summarize findings.',
      argsSchema: { reelId: z.string().optional() },
    },
    ({ reelId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Run audit_logbook_integrity and analyze_reel_performance${reelId ? ` for reelId=${reelId}` : ''}. Summarize overdue Slip/Cut status, date gaps, anomalies, and actionable recommendations.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'forecast-slip-cut',
    {
      description: 'Forecast exact upcoming dates for Next Slip, Next Cut, and Reel Exhaustion based on recent burn rate.',
      argsSchema: { reelId: z.string().optional() },
    },
    ({ reelId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Call analyze_reel_performance${reelId ? ` for reelId=${reelId}` : ''} and present 7-day vs 30-day TM/day burn rates and predicted calendar dates for Next Slip, Next Cut, and Reel Exhaustion.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'company-man-summary',
    {
      description: 'Generate an executive Company Man summary and official PDF/Excel report for the active well & reel.',
      argsSchema: { language: z.enum(['en', 'ar']).optional() },
    },
    ({ language }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Call list_rigs_reels, analyze_reel_performance, and generate_official_report (format="summary", language="${language ?? 'en'}") to produce a crisp Company Man drilling line briefing.`,
          },
        },
      ],
    }),
  );

  return server;
}

// ─── CLI Entrypoint (stdio or Streamable HTTP) ────────────────────────────────

export async function startMcpCli(argv: string[] = process.argv.slice(2)) {
  const args = argv;
  const useHttp = args.includes('--http');
  const portIdx = args.indexOf('--port');
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) || 17893 : 17893;

  const modeIdx = args.indexOf('--mode');
  const modeArg = modeIdx >= 0 ? (args[modeIdx + 1] as 'auto' | 'cloud' | 'local') : undefined;
  const client = new RigLineClient({ mode: modeArg });
  const server = createRigLineMcpServer(client);

  if (!useHttp) {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write('[RigLine MCP] Connected via stdio.\n');
    return;
  }

  const bearerSecret = process.env.RIGLINE_MCP_TOKEN?.trim() || crypto.randomBytes(24).toString('hex');
  process.stderr.write(`[RigLine MCP] Streamable HTTP listening on http://127.0.0.1:${port}/mcp\n`);
  process.stderr.write(`[RigLine MCP] Bearer Token: ${bearerSecret}\n`);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);

  const httpServer = http.createServer(async (req, res) => {
    const authHdr = req.headers.authorization || '';
    if (authHdr !== `Bearer ${bearerSecret}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: invalid Bearer token' }));
      return;
    }
    if ((req.url || '').split('?')[0] !== '/mcp') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    await transport.handleRequest(req, res);
  });

  httpServer.listen(port, '127.0.0.1');
}

declare const __RIGLINE_TARGET__: string | undefined;

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  (typeof __RIGLINE_TARGET__ !== 'undefined'
    ? __RIGLINE_TARGET__ === 'mcp'
    : import.meta.url === pathToFileURL(process.argv[1]).href);

if (isEntrypoint) {
  startMcpCli().catch((err) => {
    process.stderr.write(`[RigLine MCP] Fatal error: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}
