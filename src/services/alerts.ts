/**
 * RigLine Pro — Alert Rule Evaluation Engine, SSRF-Safe Webhooks & OS Notifications
 */

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { calcDesignFactor, getSlipCutStatus } from '../engine';
import type {
  AlertEvent,
  AlertRule,
  AlertSeverity,
  OperationEntry,
  Reel,
  Rig,
  SlipCutEvent,
  WebhookTarget,
} from '../types/domain';
import { getDesktopBridge, getRuntimePlatform } from './updater';

export interface EvaluateAlertsInput {
  workspaceId: string;
  rules: readonly AlertRule[];
  rigs: readonly Rig[];
  reels: readonly Reel[];
  operations: readonly OperationEntry[];
  slipCuts: readonly SlipCutEvent[];
  existingAlerts: readonly AlertEvent[];
  nowIso?: string;
}

export interface EvaluatedAlertCandidate {
  rule: AlertRule;
  alert: Omit<AlertEvent, 'id'>;
}

const SEVERITY_RANK: Record<AlertSeverity, number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

/**
 * Validates external webhook URLs against SSRF / private-network access.
 * Blocks localhost, loopback, link-local (169.254.*), RFC 1918 private IPv4, IPv6 private/link-local, and non-HTTPS.
 */
export function validateWebhookUrl(rawUrl: string): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Webhook URL must use HTTPS.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return { valid: false, reason: 'Loopback and local hostnames are blocked.' };
  }

  // Block private / link-local IPv4 ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { valid: false, reason: 'Private or link-local IPv4 addresses are blocked.' };
    }
  }

  // Block IPv6 ULA / link-local
  if (host.includes(':')) {
    const firstHextet = host.split(':')[0];
    if (
      firstHextet.startsWith('fc') ||
      firstHextet.startsWith('fd') ||
      firstHextet.startsWith('fe8') ||
      firstHextet.startsWith('fe9') ||
      firstHextet.startsWith('fea') ||
      firstHextet.startsWith('feb')
    ) {
      return { valid: false, reason: 'Private or link-local IPv6 addresses are blocked.' };
    }
  }

  return { valid: true };
}

function isRuleOnCooldown(
  rule: AlertRule,
  existingAlerts: readonly AlertEvent[],
  nowMs: number,
  targetReelId?: string,
): boolean {
  const cooldownMs = Math.max(1, rule.cooldownMinutes) * 60_000;
  if (rule.lastTriggeredAt) {
    const lastMs = Date.parse(rule.lastTriggeredAt);
    if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) {
      return true;
    }
  }

  for (const ev of existingAlerts) {
    if (ev.ruleId !== rule.id) continue;
    if (targetReelId && ev.reelId && ev.reelId !== targetReelId) continue;
    if (ev.status === 'active') return true;
    if (ev.status === 'snoozed' && ev.snoozedUntil) {
      const snoozeMs = Date.parse(ev.snoozedUntil);
      if (Number.isFinite(snoozeMs) && nowMs < snoozeMs) return true;
    }
    const trigMs = Date.parse(ev.triggeredAt);
    if (Number.isFinite(trigMs) && nowMs - trigMs < cooldownMs) {
      return true;
    }
  }

  return false;
}

function estimateDailyBurnRateTm(operations: readonly OperationEntry[], nowMs: number): number {
  if (operations.length === 0) return 0;
  const thirtyDaysMs = 30 * 86_400_000;
  const recent = operations.filter((op) => {
    const ts = Date.parse(op.timestamp);
    return Number.isFinite(ts) && nowMs - ts <= thirtyDaysMs;
  });
  const sample = recent.length >= 2 ? recent : operations;
  if (sample.length === 0) return 0;

  let minTs = Infinity;
  let maxTs = -Infinity;
  let sumTm = 0;
  for (const op of sample) {
    const ts = Date.parse(op.timestamp);
    if (Number.isFinite(ts)) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    sumTm += Math.max(0, op.tonMiles);
  }
  const spanDays = Math.max(1, (maxTs - minTs) / 86_400_000);
  return sumTm / spanDays;
}

/**
 * Pure rule evaluator that checks all enabled rules against live rigs/reels/logs.
 */
export function evaluateAlertRules(input: EvaluateAlertsInput): EvaluatedAlertCandidate[] {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const candidates: EvaluatedAlertCandidate[] = [];

  for (const rule of input.rules) {
    if (!rule.enabled) continue;

    // Scheduled / inactivity rules operate at workspace or rig level
    if (rule.type === 'scheduled_reminder') {
      if (isRuleOnCooldown(rule, input.existingAlerts, nowMs, rule.reelId)) continue;
      const sched = rule.schedule;
      if (!sched) continue;
      let due = false;
      if (sched.kind === 'once' && sched.runAtIso) {
        const runMs = Date.parse(sched.runAtIso);
        due = Number.isFinite(runMs) && nowMs >= runMs && !rule.lastTriggeredAt;
      } else if (sched.kind === 'daily' && sched.timeHHMM) {
        const [hh, mm] = sched.timeHHMM.split(':').map(Number);
        const now = new Date(nowMs);
        const todayTarget = new Date(now);
        todayTarget.setHours(hh || 0, mm || 0, 0, 0);
        const lastTriggerDay = rule.lastTriggeredAt?.slice(0, 10);
        due = nowMs >= todayTarget.getTime() && lastTriggerDay !== nowIso.slice(0, 10);
      } else if (sched.kind === 'weekly' && sched.timeHHMM && sched.dayOfWeek !== undefined) {
        const [hh, mm] = sched.timeHHMM.split(':').map(Number);
        const now = new Date(nowMs);
        const target = new Date(now);
        target.setHours(hh || 0, mm || 0, 0, 0);
        const lastTriggerDay = rule.lastTriggeredAt?.slice(0, 10);
        due =
          now.getDay() === sched.dayOfWeek &&
          nowMs >= target.getTime() &&
          lastTriggerDay !== nowIso.slice(0, 10);
      }
      if (due) {
        candidates.push({
          rule,
          alert: {
            workspaceId: input.workspaceId,
            ruleId: rule.id,
            rigId: rule.rigId,
            reelId: rule.reelId,
            title: rule.name,
            message: `Scheduled rig reminder due (${nowIso.slice(0, 16).replace('T', ' ')}).`,
            severity: rule.severity,
            status: 'active',
            triggeredAt: nowIso,
            metadata: { ruleType: rule.type },
          },
        });
      }
      continue;
    }

    if (rule.type === 'inactivity_reminder') {
      const hours = rule.schedule?.inactivityHours ?? rule.thresholdValue ?? 24;
      const targetOps = rule.reelId
        ? input.operations.filter((o) => o.reelId === rule.reelId)
        : rule.rigId
          ? input.operations.filter((o) => o.rigId === rule.rigId)
          : input.operations;
      if (targetOps.length === 0) continue;
      if (isRuleOnCooldown(rule, input.existingAlerts, nowMs, rule.reelId)) continue;
      const latestOpMs = Math.max(
        ...targetOps.map((o) => Date.parse(o.timestamp)).filter(Number.isFinite),
      );
      const elapsedHrs = (nowMs - latestOpMs) / 3_600_000;
      if (Number.isFinite(elapsedHrs) && elapsedHrs >= hours) {
        candidates.push({
          rule,
          alert: {
            workspaceId: input.workspaceId,
            ruleId: rule.id,
            rigId: rule.rigId,
            reelId: rule.reelId,
            title: rule.name,
            message: `No drilling line operations logged in ${elapsedHrs.toFixed(1)} hours (threshold: ${hours}h).`,
            severity: rule.severity,
            status: 'active',
            triggeredAt: nowIso,
            metadata: { ruleType: rule.type, elapsedHours: Number(elapsedHrs.toFixed(1)) },
          },
        });
      }
      continue;
    }

    // Reel-targeted rules
    const matchingReels = input.reels.filter((reel) => {
      if (reel.status !== 'active') return false;
      if (rule.reelId && reel.id !== rule.reelId) return false;
      if (rule.rigId && reel.rigId !== rule.rigId) return false;
      return true;
    });

    for (const reel of matchingReels) {
      if (isRuleOnCooldown(rule, input.existingAlerts, nowMs, reel.id)) continue;
      const rig = input.rigs.find((r) => r.id === reel.rigId);
      const status = getSlipCutStatus(reel, rig?.stringUpLengthFt ?? 0);
      const reelOps = input.operations.filter((o) => o.reelId === reel.id);

      let triggeredMsg: string | null = null;
      const threshold = rule.thresholdValue ?? 80;

      switch (rule.type) {
        case 'slip_threshold':
          if (status.slipProgressPct >= threshold) {
            triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Slip progress reached ${status.slipProgressPct.toFixed(1)}% (threshold ${threshold}%).`;
          }
          break;
        case 'cut_threshold':
          if (status.cutProgressPct >= threshold) {
            triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Cut progress reached ${status.cutProgressPct.toFixed(1)}% (threshold ${threshold}%).`;
          }
          break;
        case 'reserve_low':
          if (status.reserveAfterStringUpFt <= (rule.thresholdValue ?? reel.program.minReserveLengthFt)) {
            triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Usable reserve is ${status.reserveAfterStringUpFt.toFixed(0)} ft (min threshold ${(rule.thresholdValue ?? reel.program.minReserveLengthFt).toFixed(0)} ft).`;
          }
          break;
        case 'ton_mile_milestone':
          if (reel.totalTonMiles >= (rule.thresholdValue ?? 1000)) {
            triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Cumulative service reached ${reel.totalTonMiles.toFixed(1)} TM (milestone ${rule.thresholdValue ?? 1000} TM).`;
          }
          break;
        case 'efficiency_drop':
          if (status.efficiencyRatioPct > 0 && status.efficiencyRatioPct < threshold) {
            triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Cut efficiency is ${status.efficiencyRatioPct.toFixed(1)}% of target (below ${threshold}%).`;
          }
          break;
        case 'design_factor_low': {
          const latestOp = reelOps[0];
          const maxHookLoad = latestOp?.hookLoadLbs ?? (rig?.travelingBlockWeightLbs ?? 0) + 150_000;
          if (rig && maxHookLoad > 0) {
            const df = calcDesignFactor({
              ropeDiameterIn: reel.ropeDiameterIn,
              grade: reel.grade,
              hookLoadLbs: maxHookLoad,
              numberOfLines: rig.numberOfLines,
            });
            if (df.designFactor < (rule.thresholdValue ?? 3.0)) {
              triggeredMsg = `${rig.name} (${reel.serialNumber}): Fast-line design factor ${df.designFactor.toFixed(2)} is below ${(rule.thresholdValue ?? 3.0).toFixed(1)}.`;
            }
          }
          break;
        }
        case 'forecast_days': {
          const burnRate = estimateDailyBurnRateTm(reelOps, nowMs);
          if (burnRate > 0) {
            const daysToCut = status.remainingTonMilesToCut / burnRate;
            if (daysToCut <= (rule.thresholdValue ?? 3)) {
              triggeredMsg = `${rig?.name ?? 'Rig'} (${reel.serialNumber}): Cut forecasted in ~${daysToCut.toFixed(1)} days at ${burnRate.toFixed(1)} TM/day.`;
            }
          }
          break;
        }
        default:
          break;
      }

      if (triggeredMsg) {
        candidates.push({
          rule,
          alert: {
            workspaceId: input.workspaceId,
            ruleId: rule.id,
            rigId: reel.rigId,
            reelId: reel.id,
            title: rule.name,
            message: triggeredMsg,
            severity: rule.severity,
            status: 'active',
            triggeredAt: nowIso,
            metadata: {
              ruleType: rule.type,
              slipProgressPct: Number(status.slipProgressPct.toFixed(1)),
              cutProgressPct: Number(status.cutProgressPct.toFixed(1)),
              remainingLengthFt: Number(reel.remainingLengthFt.toFixed(1)),
            },
          },
        });
      }
    }
  }

  return candidates;
}

/**
 * Sends a notification through a configured Webhook target (Telegram / Slack / Teams / HTTP).
 */
export async function dispatchWebhookNotification(
  target: WebhookTarget,
  alert: Pick<AlertEvent, 'title' | 'message' | 'severity' | 'triggeredAt'>,
): Promise<{ ok: boolean; statusCode?: number; error?: string }> {
  if (!target.enabled) {
    return { ok: false, error: 'Target is disabled.' };
  }

  if (SEVERITY_RANK[alert.severity] < SEVERITY_RANK[target.minSeverity]) {
    return { ok: true, statusCode: 204 };
  }

  const badge =
    alert.severity === 'critical' ? '🚨 CRITICAL' : alert.severity === 'warning' ? '⚠️ WARNING' : 'ℹ️ INFO';
  const textBody = `${badge} — ${alert.title}\n${alert.message}\n(${alert.triggeredAt})`;

  try {
    if (target.provider === 'telegram') {
      const botToken = target.urlOrBotToken.trim();
      const chatId = target.chatId?.trim();
      if (!botToken || !chatId) {
        return { ok: false, error: 'Telegram bot token and chatId are required.' };
      }
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
      const res = await fetch(tgUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: textBody,
        }),
      });
      if (!res.ok) {
        return { ok: false, statusCode: res.status, error: `Telegram HTTP ${res.status}` };
      }
      return { ok: true, statusCode: res.status };
    }

    const check = validateWebhookUrl(target.urlOrBotToken);
    if (!check.valid) {
      return { ok: false, error: check.reason };
    }

    let payload: Record<string, unknown>;
    if (target.provider === 'slack') {
      payload = { text: textBody };
    } else if (target.provider === 'teams') {
      payload = {
        '@type': 'MessageCard',
        '@context': 'http://schema.org/extensions',
        summary: alert.title,
        themeColor: alert.severity === 'critical' ? 'DC2626' : alert.severity === 'warning' ? 'F59E0B' : '38BDF8',
        title: `${badge}: ${alert.title}`,
        text: alert.message,
      };
    } else {
      payload = {
        app: 'RigLine Pro',
        severity: alert.severity,
        title: alert.title,
        message: alert.message,
        triggeredAt: alert.triggeredAt,
      };
    }

    const bodyString = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (target.secretHeader?.trim()) {
      headers['X-RigLine-Secret'] = target.secretHeader.trim();
    }

    const res = await fetch(target.urlOrBotToken.trim(), {
      method: 'POST',
      headers,
      body: bodyString,
    });
    if (!res.ok) {
      return { ok: false, statusCode: res.status, error: `Webhook HTTP ${res.status}` };
    }
    return { ok: true, statusCode: res.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

let androidChannelInitialized = false;

/**
 * Fires an OS-level notification on Windows Electron or Android Capacitor.
 */
export async function sendOsNotification(params: {
  title: string;
  body: string;
  page?: string;
}): Promise<boolean> {
  const platform = getRuntimePlatform();
  const desktop = getDesktopBridge();

  if (platform === 'electron' && desktop?.showNotification) {
    try {
      await desktop.showNotification(params);
      return true;
    } catch {
      return false;
    }
  }

  if (platform === 'android' || (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform())) {
    try {
      const perms = await LocalNotifications.checkPermissions();
      if (perms.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions();
        if (req.display !== 'granted') return false;
      }
      if (!androidChannelInitialized) {
        await LocalNotifications.createChannel({
          id: 'rigline_alerts',
          name: 'RigLine Pro Alerts',
          description: 'API RP 9B Slip & Cut alerts and rig reminders',
          importance: 4,
          vibration: true,
        }).catch(() => {});
        androidChannelInitialized = true;
      }
      const id = Math.floor(Date.now() % 2_000_000_000);
      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title: params.title,
            body: params.body,
            channelId: 'rigline_alerts',
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(params.title, { body: params.body });
    return true;
  }

  return false;
}
