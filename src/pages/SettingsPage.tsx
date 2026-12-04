import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  Info,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  GITHUB_RELEASES_PAGE,
  exportBackupJson,
  localStore,
  notifyLocalStoreChanged,
  openExternalUrl,
  parseBackupJson,
  saveJsonBackupFile,
  type RigLineBackupFile,
} from '../services';
import { ConfirmModal } from '../components/ConfirmModal';
import { AgentControlTab } from '../components/AgentControlTab';
import { useApp } from '../context/AppContext';

export const SettingsPage: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    t,
    workspace,
    rigs,
    reels,
    bhaPresets,
    operations,
    slipCuts,
    mode,
    appVersion,
    platform,
    updateCheck,
    isCheckingUpdate,
    downloadState,
    downloadProgress,
    downloadedApkPath,
    updateError,
    runUpdateCheck,
    startUpdateDownload,
    triggerWindowsInstall,
    openAndroidPermissions,
    retryAndroidApkInstall,
    loadSampleData,
    resetLocalGuestData,
    notify,
  } = useApp();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<RigLineBackupFile | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleExportBackup = async () => {
    setExportingBackup(true);
    try {
      const bundle =
        mode === 'local'
          ? await localStore.getFullBundle()
          : {
              workspaces: workspace ? [workspace] : [],
              rigs,
              reels,
              bhaPresets,
              operations,
              slipCuts,
              preferences,
            };
      const json = exportBackupJson(bundle, appVersion);
      const res = await saveJsonBackupFile(json);
      if (res.saved) {
        notify(t('settings.backupExported'), 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      setPendingRestore(parsed);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('settings.backupInvalid'),
        'error',
      );
    }
  };

  const confirmRestoreBackup = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      await localStore.replaceLocalBundle(pendingRestore.data);
      notifyLocalStoreChanged();
      if (pendingRestore.data.preferences) {
        await updatePreferences(pendingRestore.data.preferences);
      }
      setPendingRestore(null);
      notify(t('settings.backupImported'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  const platformLabel =
    platform === 'electron'
      ? t('updater.platformWindows')
      : platform === 'android'
        ? t('updater.platformAndroid')
        : t('updater.platformWeb');

  const PlatformIcon =
    platform === 'electron' ? Monitor : platform === 'android' ? Smartphone : Globe;

  const pct = Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
          {t('settings.title')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
          {t('settings.subtitle')}
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* ─── DISPLAY & REGIONAL PREFERENCES ─── */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            {t('settings.appearance')}
          </h2>

          {/* Language */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('settings.language')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['en', 'ar'] as const).map((lng) => (
                <button
                  key={lng}
                  type="button"
                  onClick={() => void updatePreferences({ language: lng })}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                    preferences.language === lng
                      ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {lng === 'en' ? t('common.english') : t('common.arabic')}
                </button>
              ))}
            </div>
          </div>

          {/* Unit System */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('settings.unitSystem')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['imperial', 'metric'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => void updatePreferences({ unitSystem: u })}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                    preferences.unitSystem === u
                      ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {u === 'imperial' ? t('common.imperial') : t('common.metric')}
                </button>
              ))}
            </div>
          </div>

          {/* Default Ton-Mile Calculation Method */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('settings.calculationMethod')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['api_rp_9b', 'nwd'] as const).map((m) => {
                const active = (preferences.calculationMethod ?? 'api_rp_9b') === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void updatePreferences({ calculationMethod: m })}
                    className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {m === 'nwd'
                      ? t('operations.method.nwd')
                      : t('operations.method.api_rp_9b')}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('settings.theme')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void updatePreferences({ theme: 'dark' })}
                className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                  preferences.theme === 'dark'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                <Moon className="h-4 w-4" />
                {t('common.dark')}
              </button>
              <button
                type="button"
                onClick={() => void updatePreferences({ theme: 'light' })}
                className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                  preferences.theme === 'light'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                <Sun className="h-4 w-4" />
                {t('common.light')}
              </button>
            </div>
          </div>

          {/* Auto-Check Updates Toggle */}
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-900/60">
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {t('updater.autoCheckLabel')}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t('updater.autoCheckDesc')}
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.autoCheckUpdates}
              onChange={(e) => void updatePreferences({ autoCheckUpdates: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded accent-amber-500"
            />
          </label>
        </div>

        {/* ─── DIRECT GITHUB AUTO-UPDATE PANEL ─── */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {t('updater.title')}
              </h2>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <PlatformIcon className="h-3.5 w-3.5 text-sky-500" />
              {platformLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/70">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('updater.currentVersion')}
              </div>
              <div className="font-mono-metric text-xl font-extrabold text-slate-900 dark:text-white">
                v{appVersion}
              </div>
            </div>

            <button
              type="button"
              disabled={isCheckingUpdate}
              onClick={() => void runUpdateCheck(false)}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              <RefreshCw className={`h-4 w-4 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
              {isCheckingUpdate ? t('updater.checking') : t('updater.checkForUpdates')}
            </button>
          </div>

          {/* Update Check Result */}
          {updateCheck && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-4 text-xs dark:border-slate-800">
              {updateCheck.hasUpdate ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-amber-700 dark:text-amber-300">
                      {t('updater.updateAvailable', { version: updateCheck.latestVersion })}
                    </span>
                    <button
                      type="button"
                      onClick={() => void openExternalUrl(updateCheck.releaseUrl)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                    >
                      <ExternalLink className="h-3 w-3" />
                      GitHub
                    </button>
                  </div>

                  {updateCheck.releaseNotes && (
                    <div className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                      {updateCheck.releaseNotes}
                    </div>
                  )}

                  {downloadState === 'downloading' && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between font-bold text-amber-700 dark:text-amber-300">
                        <span>{t('updater.downloading', { percent: pct })}</span>
                        <span className="font-mono-metric">{pct}%</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-amber-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {downloadState === 'needs_permission' && (
                    <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
                      <div className="flex items-start gap-2">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                        <span>
                          Grant <strong>Install Unknown Apps</strong> permission in Android
                          Settings, then tap Retry Install.
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void openAndroidPermissions()}
                          className="rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white dark:bg-amber-500 dark:text-slate-950"
                        >
                          Unknown Sources Settings
                        </button>
                        {downloadedApkPath && (
                          <button
                            type="button"
                            onClick={() => void retryAndroidApkInstall()}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 px-3 py-1.5 text-[11px] font-bold"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry Install APK
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {downloadState === 'downloaded' && platform === 'electron' ? (
                      <button
                        type="button"
                        onClick={triggerWindowsInstall}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-500"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        {t('updater.restartAndInstall')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={downloadState === 'downloading'}
                        onClick={() => void startUpdateDownload()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {platform === 'android'
                          ? t('updater.installApk')
                          : t('updater.downloadUpdate')}
                      </button>
                    )}
                  </div>
                </>
              ) : updateCheck.status === 'up-to-date' ? (
                <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{t('updater.upToDate', { version: appVersion })}</span>
                </div>
              ) : updateCheck.status === 'offline' ? (
                <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{t('updater.offlineSkipped')}</span>
                </div>
              ) : updateCheck.status === 'dev-mode' ? (
                <div className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <Info className="h-4 w-4 shrink-0 text-sky-500" />
                  <span>{t('updater.devModeHint')}</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{updateError || updateCheck.error || 'Error checking updates'}</span>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => void openExternalUrl(GITHUB_RELEASES_PAGE)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('updater.openReleasePage')} (aliazizdbab/rigline-pro)
          </button>
        </div>

        {/* ─── OFFLINE JSON BACKUP & RESTORE ─── */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-sky-500" />
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('settings.backupRestore')}
            </h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={exportingBackup}
              onClick={() => void handleExportBackup()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-xs font-extrabold text-slate-800 transition hover:border-amber-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <Download className="h-4 w-4 text-amber-500" />
              {exportingBackup ? '...' : t('settings.exportBackup')}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleBackupFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 text-xs font-extrabold text-slate-800 transition hover:border-sky-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <Upload className="h-4 w-4 text-sky-500" />
              {t('settings.importBackup')}
            </button>
          </div>

          {/* Sample & Reset Local Guest Data */}
          <div className="flex flex-wrap gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={() => void loadSampleData()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
            >
              <Database className="h-3.5 w-3.5" />
              {t('settings.loadSampleWorkspace')}
            </button>

            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-500/20 dark:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('settings.resetLocalData')}
            </button>
          </div>
        </div>

        {/* ─── AI AGENT CONTROL (MCP & CLI) ─── */}
        <AgentControlTab />

        {/* ─── ABOUT RIGLINE PRO ─── */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6 dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('settings.aboutTitle')}
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t('settings.aboutStandard')}
          </p>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
            <div className="flex justify-between py-1">
              <span>{t('app.name')}</span>
              <span className="font-mono-metric font-bold text-slate-900 dark:text-white">
                v{appVersion}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span>Standard</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400">
                API RP 9B (14th Ed.)
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span>Storage</span>
              <span className="font-semibold">Offline-First IndexedDB + Firebase Firestore</span>
            </div>
          </div>
        </div>
      </div>

      {/* Confirm Restore Backup Modal */}
      <ConfirmModal
        open={Boolean(pendingRestore)}
        title={t('settings.importBackup')}
        message={
          pendingRestore
            ? `Restore backup exported ${pendingRestore.exportedAt.slice(0, 10)} (${pendingRestore.data.rigs.length} rigs, ${pendingRestore.data.reels.length} reels, ${pendingRestore.data.operations.length} operations, ${pendingRestore.data.slipCuts.length} slip/cuts)? This will replace current local guest data.`
            : ''
        }
        destructive={false}
        loading={restoring}
        onConfirm={confirmRestoreBackup}
        onCancel={() => setPendingRestore(null)}
      />

      {/* Confirm Reset Local Data Modal */}
      <ConfirmModal
        open={confirmResetOpen}
        title={t('settings.resetLocalData')}
        message={t('settings.resetConfirm')}
        loading={resetting}
        onConfirm={async () => {
          setResetting(true);
          try {
            await resetLocalGuestData();
            setConfirmResetOpen(false);
          } finally {
            setResetting(false);
          }
        }}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
};
