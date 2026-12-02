import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { openExternalUrl } from '../services';
import { useApp } from '../context/AppContext';

export const UpdateModal: React.FC = () => {
  const {
    updateModalOpen,
    closeUpdateModal,
    appVersion,
    platform,
    updateCheck,
    downloadState,
    downloadProgress,
    downloadedApkPath,
    updateError,
    startUpdateDownload,
    triggerWindowsInstall,
    openAndroidPermissions,
    retryAndroidApkInstall,
    t,
  } = useApp();

  if (!updateModalOpen || !updateCheck) return null;

  const pct = Math.min(100, Math.max(0, Math.round(downloadProgress?.percent ?? 0)));

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111827]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-amber-500/15 to-transparent px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                {t('updater.updateAvailable', { version: updateCheck.latestVersion })}
              </h2>
              <p className="font-mono-metric text-xs text-slate-500 dark:text-slate-400">
                v{appVersion} → v{updateCheck.latestVersion}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeUpdateModal}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          {/* Release notes */}
          <div>
            <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('updater.releaseNotes')}
            </h3>
            <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300">
              {updateCheck.releaseNotes || 'Bug fixes, performance improvements, and API RP 9B enhancements.'}
            </div>
          </div>

          {/* Progress Bar */}
          {downloadState === 'downloading' && (
            <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
              <div className="flex items-center justify-between text-xs font-bold text-amber-800 dark:text-amber-300">
                <span className="flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  {t('updater.downloading', { percent: pct })}
                </span>
                <span className="font-mono-metric">{pct}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-amber-950/20 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}

          {/* Windows Downloaded Ready */}
          {downloadState === 'downloaded' && (
            <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>{t('updater.readyToInstall')}</span>
            </div>
          )}

          {/* Android Unknown Sources Permission Prompt */}
          {downloadState === 'needs_permission' && (
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="leading-relaxed">
                  Android requires <strong>Install Unknown Apps</strong> permission for RigLine Pro
                  to install the downloaded APK. Enable it in Settings, then return and tap Retry
                  Install.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void openAndroidPermissions()}
                  className="rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950"
                >
                  Open Android Settings
                </button>
                {downloadedApkPath && (
                  <button
                    type="button"
                    onClick={() => void retryAndroidApkInstall()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry APK Install
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Error */}
          {updateError && (
            <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{updateError}</span>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => void openExternalUrl(updateCheck.releaseUrl)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t('updater.openReleasePage')}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closeUpdateModal}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {t('updater.remindLater')}
              </button>

              {downloadState === 'downloaded' && platform === 'electron' ? (
                <button
                  type="button"
                  onClick={triggerWindowsInstall}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-emerald-500"
                >
                  <RefreshCw className="h-4 w-4" />
                  {t('updater.restartAndInstall')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startUpdateDownload()}
                  disabled={downloadState === 'downloading'}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                >
                  <Download className="h-4 w-4" />
                  {platform === 'android'
                    ? t('updater.installApk')
                    : t('updater.downloadUpdate')}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
