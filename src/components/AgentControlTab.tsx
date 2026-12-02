import React, { useEffect, useState } from 'react';
import {
  Bot,
  Copy,
  KeyRound,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import {
  getDesktopBridge,
  rollbackAgentBatch,
  type AgentBridgeInfo,
} from '../services';
import type { AgentAuditEntry, AgentSafetyMode } from '../types/domain';
import { ConfirmModal } from './ConfirmModal';
import { useApp } from '../context/AppContext';

export const AgentControlTab: React.FC = () => {
  const {
    t,
    preferences,
    updatePreferences,
    platform,
    agentAudit,
    pendingStagedCount,
    openStagingModal,
    syncCtx,
    canEdit,
    activeReel,
    notify,
  } = useApp();

  const [bridgeInfo, setBridgeInfo] = useState<AgentBridgeInfo | null>(null);
  const [installingTarget, setInstallingTarget] = useState<string | null>(null);
  const [confirmRollback, setConfirmRollback] = useState<AgentAuditEntry | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const desktop = getDesktopBridge();

  useEffect(() => {
    if (platform === 'electron' && desktop?.getAgentBridgeInfo) {
      void desktop.getAgentBridgeInfo().then(setBridgeInfo).catch(() => {});
    }
  }, [desktop, platform]);

  const handleToggleBridge = async () => {
    if (!desktop?.setAgentBridgeConfig || !bridgeInfo) return;
    const next = await desktop.setAgentBridgeConfig({ enabled: !bridgeInfo.enabled });
    setBridgeInfo(next);
    await updatePreferences({ localBridgeEnabled: next.enabled });
  };

  const handleRegenerateToken = async () => {
    if (!desktop?.setAgentBridgeConfig) return;
    const next = await desktop.setAgentBridgeConfig({ regenerateToken: true });
    setBridgeInfo(next);
    notify(t('common.save'), 'success');
  };

  const handleInstallMcp = async (
    target: 'antigravity' | 'claude' | 'cursor' | 'vscode' | 'gemini',
  ) => {
    if (!desktop?.installMcpConfig) return;
    setInstallingTarget(target);
    try {
      const res = await desktop.installMcpConfig(target);
      if (res.ok && res.filePath) {
        notify(t('agent.configInstalled', { path: res.filePath }), 'success');
      } else {
        notify(res.error || 'Failed to write MCP config', 'error');
      }
    } finally {
      setInstallingTarget(null);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      notify(t('common.copied'), 'success');
    }).catch(() => {});
  };

  const safetyMode: AgentSafetyMode = preferences.agentSafetyMode || 'smart_safe';

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-12 dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-amber-500" />
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {t('agent.tabTitle')}
          </h2>
        </div>

        <button
          type="button"
          onClick={() => openStagingModal()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
        >
          <Layers className="h-3.5 w-3.5" />
          {t('agent.reviewBatch')} ({pendingStagedCount})
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Safety Mode & Bridge Status */}
        <div className="space-y-4 lg:col-span-6">
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              {t('agent.safetyMode')}
            </label>
            <div className="space-y-2">
              {(['smart_safe', 'autopilot', 'read_only'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => void updatePreferences({ agentSafetyMode: m })}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-start text-xs font-semibold transition ${
                    safetyMode === m
                      ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  <span>{t(`agent.safety.${m}`)}</span>
                </button>
              ))}
            </div>
          </div>

          {platform === 'electron' && bridgeInfo && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {t('agent.bridgeStatus')} • :{bridgeInfo.port}
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleBridge()}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold ${
                    bridgeInfo.enabled
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800'
                  }`}
                >
                  {bridgeInfo.enabled ? 'ACTIVE' : 'DISABLED'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('agent.bridgeDesc')}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <code className="flex-1 truncate rounded bg-slate-200/70 px-2 py-1 font-mono text-[11px] dark:bg-slate-800">
                  {bridgeInfo.token.slice(0, 12)}••••••••{bridgeInfo.token.slice(-6)}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(bridgeInfo.token)}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-bold hover:bg-white dark:border-slate-700"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleRegenerateToken()}
                  title={t('agent.regenerateToken')}
                  className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-bold hover:bg-white dark:border-slate-700"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 1-Click MCP Setup */}
        <div className="space-y-3 lg:col-span-6">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
            <Terminal className="h-4 w-4 text-sky-500" />
            {t('agent.quickSetupTitle')}
          </div>

          {platform === 'electron' && bridgeInfo ? (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(
                  [
                    ['antigravity', 'Antigravity'],
                    ['claude', 'Claude Desktop'],
                    ['cursor', 'Cursor'],
                    ['vscode', 'VS Code'],
                    ['gemini', 'Gemini CLI'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={installingTarget === id}
                    onClick={() => void handleInstallMcp(id)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold hover:border-amber-500 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <Wrench className="h-3.5 w-3.5 text-amber-500" />
                    {label}
                  </button>
                ))}
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-950 p-3 text-[11px] font-mono text-slate-200 dark:border-slate-800">
                <div className="mb-1.5 flex items-center justify-between text-slate-400">
                  <span>MCP JSON (stdio)</span>
                  <button
                    type="button"
                    onClick={() => copyText(bridgeInfo.configs.antigravity)}
                    className="inline-flex items-center gap-1 text-amber-400 hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
                <pre className="overflow-x-auto">{bridgeInfo.configs.antigravity}</pre>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-950 p-3 text-[11px] font-mono text-slate-200 dark:border-slate-800">
              <pre className="overflow-x-auto">{`# Install standalone bundle on Linux/macOS/Windows:\nnode dist-agent/cli.mjs login\nnode dist-agent/cli.mjs status --json\nnode dist-agent/mcp.mjs`}</pre>
            </div>
          )}
        </div>
      </div>

      {/* Audit & Rollback Ledger */}
      <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
        <div className="mb-2.5 text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
          {t('agent.auditLogTitle')} ({agentAudit.length})
        </div>
        {agentAudit.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400 dark:border-slate-800">
            No AI agent commits recorded yet.
          </div>
        ) : (
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {agentAudit.slice(0, 20).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">{entry.summary}</div>
                  <div className="text-[11px] text-slate-500">
                    {entry.agentClient} ({entry.transport.toUpperCase()}) •{' '}
                    {entry.timestamp.slice(0, 16).replace('T', ' ')} • {entry.affectedDocPaths.length} docs
                  </div>
                </div>
                {entry.status === 'rolled_back' ? (
                  <span className="rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                    {t('agent.rolledBack')}
                  </span>
                ) : (
                  canEdit && (
                    <button
                      type="button"
                      onClick={() => setConfirmRollback(entry)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-500/20 dark:text-red-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {t('agent.rollback')}
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(confirmRollback)}
        title={t('agent.rollback')}
        message={t('agent.rollbackConfirm')}
        loading={rollingBack}
        onConfirm={async () => {
          if (!confirmRollback) return;
          setRollingBack(true);
          try {
            await rollbackAgentBatch(syncCtx, confirmRollback, activeReel?.id);
            notify(t('agent.rollbackSuccess'), 'success');
            setConfirmRollback(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setRollingBack(false);
          }
        }}
        onCancel={() => setConfirmRollback(null)}
      />
    </div>
  );
};
