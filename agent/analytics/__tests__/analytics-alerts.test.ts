import { describe, expect, it } from 'vitest';
import { createStarterDataset } from '../../../src/services/localStore';
import { evaluateAlertRules, validateWebhookUrl } from '../../../src/services/alerts';
import type { AlertRule } from '../../../src/types/domain';
import { analyzeReelPerformance, auditLogbookIntegrity } from '../engine';

describe('Analytics Forecasting, Integrity Auditor & SSRF-Safe Alert Engine', () => {
  it('computes burn-rate forecasts and audits logbook integrity', () => {
    const starter = createStarterDataset();
    const rig = starter.rigs[0];
    const reel = starter.reels[0];

    const report = analyzeReelPerformance({
      rig,
      reel,
      operations: starter.operations,
      slipCuts: starter.slipCuts,
    });

    expect(report.rigId).toBe(rig.id);
    expect(report.reelId).toBe(reel.id);
    expect(report.totalTonMiles).toBeGreaterThan(0);
    expect(report.burnRateOverallTmPerDay).toBeGreaterThan(0);
    expect(report.targetTmPerFtCut).toBeGreaterThan(0);

    const audit = auditLogbookIntegrity({
      rig,
      reel,
      operations: starter.operations,
      slipCuts: starter.slipCuts,
    });
    expect(audit.score).toBeGreaterThan(70);
    expect(audit.operationCount).toBe(starter.operations.length);
  });

  it('rejects private/loopback/insecure webhook URLs and allows public HTTPS URLs', () => {
    expect(validateWebhookUrl('https://hooks.slack.com/services/T000/B000/XXXX').valid).toBe(true);
    expect(validateWebhookUrl('http://hooks.slack.com/services/insecure').valid).toBe(false);
    expect(validateWebhookUrl('https://127.0.0.1:8080/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://localhost/hook').valid).toBe(false);
    expect(validateWebhookUrl('https://169.254.169.254/latest/meta-data/').valid).toBe(false);
    expect(validateWebhookUrl('https://10.0.0.5/internal').valid).toBe(false);
    expect(validateWebhookUrl('https://192.168.1.50/internal').valid).toBe(false);
  });

  it('triggers cut_threshold alert rule and honors cooldown & active alert dedupe', () => {
    const starter = createStarterDataset();
    const rig = starter.rigs[0];
    const reel = {
      ...starter.reels[0],
      tonMilesSinceLastCut: starter.reels[0].program.targetTonMilesPerCut * 0.96,
    };

    const rule: AlertRule = {
      id: 'rule_cut_90',
      workspaceId: starter.workspaces[0].id,
      rigId: rig.id,
      reelId: reel.id,
      name: 'Cut Target 90%',
      type: 'cut_threshold',
      enabled: true,
      severity: 'critical',
      thresholdValue: 90,
      channels: { inApp: true, osNotification: true, webhook: false },
      cooldownMinutes: 120,
      createdByUid: 'u1',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
    };

    const nowIso = '2026-08-02T12:00:00.000Z';
    const firstEval = evaluateAlertRules({
      workspaceId: starter.workspaces[0].id,
      rules: [rule],
      rigs: [rig],
      reels: [reel],
      operations: starter.operations,
      slipCuts: starter.slipCuts,
      existingAlerts: [],
      nowIso,
    });

    expect(firstEval).toHaveLength(1);
    expect(firstEval[0].alert.severity).toBe('critical');

    // Second eval within cooldown (30m later) must NOT re-fire
    const withinCooldown = evaluateAlertRules({
      workspaceId: starter.workspaces[0].id,
      rules: [{ ...rule, lastTriggeredAt: nowIso }],
      rigs: [rig],
      reels: [reel],
      operations: starter.operations,
      slipCuts: starter.slipCuts,
      existingAlerts: [{ ...firstEval[0].alert, id: 'al_1' }],
      nowIso: '2026-08-02T12:30:00.000Z',
    });

    expect(withinCooldown).toHaveLength(0);
  });
});
