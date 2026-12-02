import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Info,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Webhook,
  CheckCircle2,
} from 'lucide-react';
import {
  dispatchWebhookNotification,
  generateId,
  saveAlertEvent,
  saveAlertRule,
  deleteAlertRule,
  saveWebhookConfig,
  validateWebhookUrl,
} from '../services';
import type {
  AlertEvent,
  AlertRule,
  AlertRuleType,
  AlertSeverity,
  WebhookProvider,
  WebhookTarget,
} from '../types/domain';
import { useApp } from '../context/AppContext';

const RULE_TYPES: AlertRuleType[] = [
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
];

export const AlertsPage: React.FC = () => {
  const {
    t,
    canEdit,
    canManageTeam,
    syncCtx,
    activeRig,
    activeReel,
    alertRules,
    alerts,
    webhookConfig,
    notify,
  } = useApp();

  const [tab, setTab] = useState<'active' | 'rules' | 'webhooks'>('active');

  // New Rule Form State
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<AlertRuleType>('cut_threshold');
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('warning');
  const [ruleThreshold, setRuleThreshold] = useState('90');
  const [ruleCooldown, setRuleCooldown] = useState('60');
  const [chInApp, setChInApp] = useState(true);
  const [chOs, setChOs] = useState(true);
  const [chWebhook, setChWebhook] = useState(true);
  const [savingRule, setSavingRule] = useState(false);

  // New Webhook Form State
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<WebhookProvider>('telegram');
  const [whUrlOrToken, setWhUrlOrToken] = useState('');
  const [whChatId, setWhChatId] = useState('');
  const [whMinSeverity, setWhMinSeverity] = useState<AlertSeverity>('warning');
  const [testingWhId, setTestingWhId] = useState<string | null>(null);

  const activeList = useMemo(
    () =>
      [...alerts].sort(
        (a, b) => new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime(),
      ),
    [alerts],
  );

  const handleUpdateAlertStatus = async (
    alert: AlertEvent,
    status: AlertEvent['status'],
    snoozeHours?: number,
  ) => {
    if (!canEdit) return;
    try {
      const next: AlertEvent = {
        ...alert,
        status,
        snoozedUntil: snoozeHours
          ? new Date(Date.now() + snoozeHours * 3600_000).toISOString()
          : undefined,
        resolvedAt: status === 'resolved' ? new Date().toISOString() : undefined,
      };
      await saveAlertEvent(syncCtx, next);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingRule(true);
    try {
      await saveAlertRule(syncCtx, {
        name: ruleName.trim() || t(`alerts.type.${ruleType}`),
        type: ruleType,
        enabled: true,
        severity: ruleSeverity,
        rigId: activeRig?.id,
        reelId: activeReel?.id,
        thresholdValue: Number(ruleThreshold) || 85,
        cooldownMinutes: Number(ruleCooldown) || 60,
        channels: {
          inApp: chInApp,
          osNotification: chOs,
          webhook: chWebhook,
        },
        schedule:
          ruleType === 'inactivity_reminder'
            ? { kind: 'interval', inactivityHours: Number(ruleThreshold) || 24 }
            : ruleType === 'scheduled_reminder'
              ? { kind: 'daily', timeHHMM: '06:00' }
              : undefined,
      });
      setRuleName('');
      notify(t('common.save'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: AlertRule) => {
    if (!canEdit) return;
    await saveAlertRule(syncCtx, { ...rule, enabled: !rule.enabled });
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTeam) return;
    if (whProvider !== 'telegram') {
      const check = validateWebhookUrl(whUrlOrToken);
      if (!check.valid) {
        notify(check.reason || 'Invalid HTTPS URL', 'error');
        return;
      }
    } else if (!whUrlOrToken.trim() || !whChatId.trim()) {
      notify('Telegram Bot Token and Chat ID are required.', 'error');
      return;
    }

    const newTarget: WebhookTarget = {
      id: generateId('wh'),
      name: whName.trim() || `${whProvider.toUpperCase()} Target`,
      provider: whProvider,
      urlOrBotToken: whUrlOrToken.trim(),
      chatId: whProvider === 'telegram' ? whChatId.trim() : undefined,
      minSeverity: whMinSeverity,
      enabled: true,
    };

    const nextTargets = [...(webhookConfig?.targets ?? []), newTarget];
    await saveWebhookConfig(syncCtx, {
      enabled: true,
      targets: nextTargets,
      updatedAt: new Date().toISOString(),
    });
    setWhName('');
    setWhUrlOrToken('');
    setWhChatId('');
    notify(t('common.save'), 'success');
  };

  const handleDeleteWebhook = async (targetId: string) => {
    if (!canManageTeam || !webhookConfig) return;
    await saveWebhookConfig(syncCtx, {
      ...webhookConfig,
      targets: webhookConfig.targets.filter((x) => x.id !== targetId),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleTestWebhook = async (target: WebhookTarget) => {
    setTestingWhId(target.id);
    try {
      const res = await dispatchWebhookNotification(target, {
        title: 'RigLine Pro Test Notification',
        message: `Webhook "${target.name}" is connected and working properly.`,
        severity: 'warning',
        triggeredAt: new Date().toISOString(),
      });
      if (res.ok) {
        notify(t('alerts.testSent'), 'success');
      } else {
        notify(res.error || 'Webhook failed', 'error');
      }
    } finally {
      setTestingWhId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {t('alerts.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {t('alerts.subtitle')}
          </p>
        </div>

        <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          {(['active', 'rules', 'webhooks'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === key
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {key === 'active'
                ? t('alerts.activeAlerts')
                : key === 'rules'
                  ? t('alerts.rulesTab')
                  : t('alerts.webhooksTab')}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: ACTIVE ALERTS */}
      {tab === 'active' && (
        <div className="space-y-3">
          {activeList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
              <Bell className="mx-auto mb-2 h-8 w-8 text-emerald-500" />
              {t('alerts.noActiveAlerts')}
            </div>
          ) : (
            activeList.map((alert) => {
              const Icon =
                alert.severity === 'critical'
                  ? ShieldAlert
                  : alert.severity === 'warning'
                    ? AlertTriangle
                    : Info;
              return (
                <div
                  key={alert.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]"
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        alert.severity === 'critical'
                          ? 'bg-red-500/15 text-red-500'
                          : alert.severity === 'warning'
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-sky-500/15 text-sky-500'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {alert.title}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {alert.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {alert.message}
                      </p>
                      <div className="mt-1.5 text-[11px] text-slate-400">
                        {alert.triggeredAt.slice(0, 19).replace('T', ' ')}
                      </div>
                    </div>
                  </div>

                  {canEdit && alert.status !== 'resolved' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {alert.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateAlertStatus(alert, 'acknowledged')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t('alerts.acknowledge')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleUpdateAlertStatus(alert, 'snoozed', 1)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        {t('alerts.snooze1h')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateAlertStatus(alert, 'resolved')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t('alerts.resolve')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: ALERT RULES */}
      {tab === 'rules' && (
        <div className="grid gap-5 lg:grid-cols-12">
          {canEdit && (
            <form
              onSubmit={(e) => void handleCreateRule(e)}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]"
            >
              <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                <Plus className="h-4 w-4 text-amber-500" />
                {t('alerts.newRule')}
              </h2>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {t('alerts.ruleName')}
                </label>
                <input
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="Cut-Off Warning @ 90%"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {t('alerts.ruleType')}
                </label>
                <select
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value as AlertRuleType)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                >
                  {RULE_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {t(`alerts.type.${rt}`)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {t('alerts.severity')}
                  </label>
                  <select
                    value={ruleSeverity}
                    onChange={(e) => setRuleSeverity(e.target.value as AlertSeverity)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="info">{t('alerts.severity.info')}</option>
                    <option value="warning">{t('alerts.severity.warning')}</option>
                    <option value="critical">{t('alerts.severity.critical')}</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {t('alerts.threshold')}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={ruleThreshold}
                    onChange={(e) => setRuleThreshold(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-2 font-mono-metric text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {t('alerts.cooldown')}
                  </label>
                  <input
                    type="number"
                    value={ruleCooldown}
                    onChange={(e) => setRuleCooldown(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-2 font-mono-metric text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="font-semibold text-slate-600 dark:text-slate-300">
                  {t('alerts.channels')}
                </div>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={chInApp} onChange={(e) => setChInApp(e.target.checked)} />
                  <span>{t('alerts.channelInApp')}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={chOs} onChange={(e) => setChOs(e.target.checked)} />
                  <span>{t('alerts.channelOs')}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={chWebhook} onChange={(e) => setChWebhook(e.target.checked)} />
                  <span>{t('alerts.channelWebhook')}</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingRule}
                className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {t('common.save')}
              </button>
            </form>
          )}

          <div className={`space-y-3 ${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
            {alertRules.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827]">
                No custom alert rules yet.
              </div>
            ) : (
              alertRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {rule.name}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {rule.severity}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {t(`alerts.type.${rule.type}`)} • Threshold: {rule.thresholdValue ?? '—'} • Cooldown:{' '}
                      {rule.cooldownMinutes}m
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleRule(rule)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                          rule.enabled
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {rule.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteAlertRule(syncCtx, rule.id)}
                        className="rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: WEBHOOKS & TELEGRAM (ADMIN ONLY) */}
      {tab === 'webhooks' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          {!canManageTeam ? (
            <div className="py-8 text-center text-xs font-semibold text-slate-500">
              {t('alerts.webhooksAdminOnly')}
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              <form onSubmit={(e) => void handleAddWebhook(e)} className="space-y-3 lg:col-span-5">
                <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                  <Webhook className="h-4 w-4 text-amber-500" />
                  {t('alerts.addWebhook')}
                </h2>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t('alerts.webhookProvider')}</label>
                  <select
                    value={whProvider}
                    onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="telegram">Telegram Bot</option>
                    <option value="slack">Slack Incoming Webhook</option>
                    <option value="teams">Microsoft Teams Webhook</option>
                    <option value="generic_http">Custom HTTPS JSON Webhook</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">Name</label>
                  <input
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="Rig 14 Drilling Supervisors"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">{t('alerts.webhookUrlOrToken')}</label>
                  <input
                    value={whUrlOrToken}
                    onChange={(e) => setWhUrlOrToken(e.target.value)}
                    placeholder={whProvider === 'telegram' ? '123456:ABC-DEF...' : 'https://hooks.slack.com/services/...'}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>

                {whProvider === 'telegram' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold">{t('alerts.telegramChatId')}</label>
                    <input
                      value={whChatId}
                      onChange={(e) => setWhChatId(e.target.value)}
                      placeholder="-1001234567890"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold">Minimum Severity</label>
                  <select
                    value={whMinSeverity}
                    onChange={(e) => setWhMinSeverity(e.target.value as AlertSeverity)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="info">{t('alerts.severity.info')}</option>
                    <option value="warning">{t('alerts.severity.warning')}</option>
                    <option value="critical">{t('alerts.severity.critical')}</option>
                  </select>
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  {t('alerts.addWebhook')}
                </button>
              </form>

              <div className="space-y-3 lg:col-span-7">
                {(webhookConfig?.targets ?? []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500 dark:border-slate-700">
                    No external webhooks configured yet.
                  </div>
                ) : (
                  webhookConfig?.targets.map((target) => (
                    <div
                      key={target.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                          {target.name}{' '}
                          <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] uppercase text-amber-500">
                            {target.provider}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[11px] font-mono text-slate-500">
                          {target.provider === 'telegram'
                            ? `Chat ID: ${target.chatId}`
                            : `${target.urlOrBotToken.slice(0, 38)}...`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={testingWhId === target.id}
                          onClick={() => void handleTestWebhook(target)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-bold text-sky-600 hover:bg-sky-500/20 dark:text-sky-300"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {t('alerts.testWebhook')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteWebhook(target.id)}
                          className="rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
