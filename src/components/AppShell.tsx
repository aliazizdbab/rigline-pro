import React, { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calculator,
  ClipboardList,
  Cloud,
  CloudOff,
  CloudUpload,
  Eye,
  FileText,
  HardDrive,
  Layers,
  LayoutDashboard,
  Menu,
  Moon,
  RefreshCw,
  Scissors,
  Settings,
  Sliders,
  Sparkles,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { getRoleLabel } from '../i18n';
import { useApp, type PageId } from '../context/AppContext';

interface NavItem {
  id: PageId;
  labelKey:
    | 'nav.dashboard'
    | 'nav.calculator'
    | 'nav.operations'
    | 'nav.rigsReels'
    | 'nav.reports'
    | 'nav.fleet'
    | 'nav.smartImport'
    | 'nav.alerts'
    | 'nav.team'
    | 'nav.settings';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
  { id: 'calculator', labelKey: 'nav.calculator', icon: Calculator },
  { id: 'logbook', labelKey: 'nav.operations', icon: ClipboardList },
  { id: 'rigsReels', labelKey: 'nav.rigsReels', icon: Sliders },
  { id: 'reports', labelKey: 'nav.reports', icon: FileText },
  { id: 'fleet', labelKey: 'nav.fleet', icon: Layers },
  { id: 'smartImport', labelKey: 'nav.smartImport', icon: Sparkles },
  { id: 'alerts', labelKey: 'nav.alerts', icon: Bell },
  { id: 'team', labelKey: 'nav.team', icon: Users },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings },
];

const MOBILE_PRIMARY_TABS: PageId[] = ['dashboard', 'calculator', 'logbook', 'rigsReels'];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activePage,
    setActivePage,
    clearEditingOperation,
    preferences,
    toggleLanguage,
    toggleUnitSystem,
    toggleTheme,
    t,
    authUser,
    mode,
    workspace,
    cloudWorkspaces,
    userRole,
    canEdit,
    sync,
    rigs,
    activeRig,
    selectActiveRig,
    activeRigReels,
    activeReel,
    selectActiveReel,
    activeReelStatus,
    openSlipCutModal,
    pendingStagedCount,
    activeAlertsCount,
    openStagingModal,
    updateCheck,
    openUpdateModal,
    appVersion,
    localGuestSummary,
    migrationDismissed,
    dismissMigrationBanner,
    isMigrating,
    migrateLocalToCloud,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigate = (page: PageId) => {
    if (page !== 'calculator') {
      clearEditingOperation();
    }
    setActivePage(page);
    setMobileMenuOpen(false);
  };

  const renderSyncBadge = () => {
    switch (sync.status) {
      case 'synced':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            <Cloud className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('sync.synced')}</span>
          </span>
        );
      case 'pending_writes':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span className="hidden sm:inline">{t('sync.pendingWrites')}</span>
          </span>
        );
      case 'offline_local':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
            <CloudOff className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('sync.offlineLocal')}</span>
          </span>
        );
      case 'connecting':
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-700 dark:text-sky-300">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span className="hidden sm:inline">{t('sync.connecting')}</span>
          </span>
        );
      case 'error':
        return (
          <span
            title={sync.error}
            className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[11px] font-bold text-red-700 dark:text-red-300"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('sync.error')}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <HardDrive className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('sync.guestLocal')}</span>
          </span>
        );
    }
  };

  const showMigrationBanner =
    Boolean(authUser) &&
    localGuestSummary.hasData &&
    !migrationDismissed &&
    cloudWorkspaces.length === 0;

  return (
    <div className="flex min-h-dvh bg-slate-50 text-slate-900 transition-colors dark:bg-[#0B1120] dark:text-slate-100">
      {/* ─── Desktop Sidebar (>=1024px) ─── */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:border-e lg:border-slate-200 lg:bg-white dark:lg:border-slate-800 dark:lg:bg-[#0F172A]">
        {/* Brand */}
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-slate-950 shadow-md shadow-amber-500/20">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L5 21h14L12 2z" />
              <path d="M8.5 12h7" />
              <path d="M7 16.5h10" />
              <circle cx="12" cy="7.5" r="1.4" fill="currentColor" stroke="none" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="truncate text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
              {t('app.name')}
            </div>
            <div className="truncate text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              API RP 9B • v{appVersion}
            </div>
          </div>
        </div>

        {/* Workspace Summary Pill */}
        <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => navigate('team')}
            className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-start transition hover:border-amber-500/50 dark:border-slate-800 dark:bg-slate-900/70"
          >
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-slate-800 dark:text-slate-100">
                {workspace?.name || t('app.guestMode')}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                <span>{mode === 'cloud' ? t('app.cloudMode') : t('app.guestMode')}</span>
                <span>•</span>
                <span className="text-amber-600 dark:text-amber-400">
                  {getRoleLabel(preferences.language, userRole)}
                </span>
              </div>
            </div>
            <Users className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
        </div>

        {/* Nav Links */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'bg-amber-500/15 text-amber-800 shadow-xs ring-1 ring-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    active ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                  }`}
                />
                <span className="flex-1 truncate text-start">{t(item.labelKey)}</span>
                {item.id === 'alerts' && activeAlertsCount > 0 && (
                  <span className="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    {activeAlertsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer Quick Action */}
        <div className="space-y-2.5 border-t border-slate-200 p-4 dark:border-slate-800">
          {activeReel && canEdit && (
            <button
              type="button"
              onClick={() =>
                openSlipCutModal(
                  activeReelStatus?.cutStatus === 'due' || activeReelStatus?.cutRequiredOnNextSlip
                    ? 'slip_and_cut'
                    : 'slip',
                )
              }
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              <Scissors className="h-4 w-4" />
              {t('dashboard.quickLogCut')}
            </button>
          )}

          {updateCheck?.hasUpdate && (
            <button
              type="button"
              onClick={openUpdateModal}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-800 transition hover:bg-amber-500/20 dark:text-amber-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t('updater.updateAvailable', { version: updateCheck.latestVersion })}
            </button>
          )}
        </div>
      </aside>

      {/* ─── Main Content Column ─── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-[#0F172A]/90 pt-safe">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
            {/* Left: Mobile Menu + Active Rig / Reel Quick Switchers */}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Menu className="h-5 w-5" />
              </button>

              {/* Rig Selector */}
              {rigs.length > 0 ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <select
                    aria-label={t('dashboard.activeRig')}
                    value={activeRig?.id ?? ''}
                    onChange={(e) => selectActiveRig(e.target.value)}
                    className="max-w-[160px] truncate rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:border-amber-500 focus:outline-none sm:max-w-[220px] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {rigs.map((rig) => (
                      <option key={rig.id} value={rig.id}>
                        {rig.name}
                      </option>
                    ))}
                  </select>

                  {activeRigReels.length > 0 && (
                    <select
                      aria-label={t('dashboard.activeReel')}
                      value={activeReel?.id ?? ''}
                      onChange={(e) => selectActiveReel(e.target.value)}
                      className="hidden max-w-[175px] truncate rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono-metric text-xs font-semibold text-slate-700 focus:border-amber-500 focus:outline-none md:block dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      {activeRigReels.map((rl) => (
                        <option key={rl.id} value={rl.id}>
                          {rl.serialNumber} ({rl.status === 'archived' ? t('common.archived') : t('common.active')})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <span className="truncate text-sm font-extrabold text-slate-800 lg:hidden dark:text-slate-100">
                  {t('app.name')}
                </span>
              )}
            </div>

            {/* Right: Staging Pill + Sync Pill + Quick Toggles + Update Badge */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {pendingStagedCount > 0 && (
                <button
                  type="button"
                  onClick={() => openStagingModal()}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-extrabold text-sky-700 transition hover:bg-sky-500/25 dark:text-sky-300"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>{t('agent.pendingBadge', { count: pendingStagedCount })}</span>
                </button>
              )}
              {updateCheck?.hasUpdate && (
                <button
                  type="button"
                  onClick={openUpdateModal}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-extrabold text-amber-800 transition hover:bg-amber-500/25 dark:text-amber-300"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">v{updateCheck.latestVersion}</span>
                </button>
              )}

              {renderSyncBadge()}

              {/* Unit System Toggle */}
              <button
                type="button"
                onClick={toggleUnitSystem}
                title={t('settings.unitSystem')}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-extrabold tracking-wide text-slate-700 transition hover:border-amber-500/60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {preferences.unitSystem === 'imperial' ? 'API' : 'SI'}
              </button>

              {/* Language Toggle */}
              <button
                type="button"
                onClick={toggleLanguage}
                title={t('settings.language')}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-700 transition hover:border-amber-500/60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {preferences.language === 'en' ? 'عربي' : 'EN'}
              </button>

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={t('settings.theme')}
                title={t('settings.theme')}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-amber-500/60 hover:text-amber-600 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-400"
              >
                {preferences.theme === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Read-Only Viewer Banner */}
          {!canEdit && mode === 'cloud' && (
            <div className="flex items-center justify-center gap-2 border-t border-sky-500/20 bg-sky-500/10 px-4 py-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
              <Eye className="h-3.5 w-3.5" />
              <span>{t('common.readOnlyNotice')}</span>
            </div>
          )}

          {/* First-Time Guest -> Cloud Migration Banner */}
          {showMigrationBanner && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-950 dark:text-amber-100">
              <div className="flex items-center gap-2 font-semibold">
                <CloudUpload className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  {t('team.migrateToCloud')} ({localGuestSummary.rigsCount} rig,{' '}
                  {localGuestSummary.operationsCount} ops)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isMigrating}
                  onClick={() => void migrateLocalToCloud()}
                  className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {isMigrating ? t('team.migratingData') : t('common.apply')}
                </button>
                <button
                  type="button"
                  onClick={dismissMigrationBanner}
                  className="rounded-lg p-1 opacity-70 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 pb-24 sm:px-5 sm:py-6 lg:px-7 lg:pb-8">
          {children}
        </main>
      </div>

      {/* ─── Mobile Bottom Navigation (<1024px) ─── */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden dark:border-slate-800 dark:bg-[#0F172A]/95 pb-safe">
        <div className="grid grid-cols-5">
          {MOBILE_PRIMARY_TABS.map((pageId) => {
            const item = NAV_ITEMS.find((n) => n.id === pageId)!;
            const Icon = item.icon;
            const active = activePage === pageId;
            return (
              <button
                key={pageId}
                type="button"
                onClick={() => navigate(pageId)}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-bold transition ${
                  active
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="max-w-full truncate">{t(item.labelKey)}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-bold transition ${
              ['reports', 'team', 'settings'].includes(activePage)
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Menu className="h-5 w-5" />
            <span>{t('nav.settings')}</span>
          </button>
        </div>
      </nav>

      {/* ─── Mobile Slide-Over Drawer ─── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-e border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <div className="text-base font-extrabold text-slate-900 dark:text-white">
                  {t('app.name')}
                </div>
                <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                  {workspace?.name || t('app.guestMode')}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeRigReels.length > 0 && (
              <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                  {t('dashboard.activeReel')}
                </label>
                <select
                  value={activeReel?.id ?? ''}
                  onChange={(e) => selectActiveReel(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono-metric text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {activeRigReels.map((rl) => (
                    <option key={rl.id} value={rl.id}>
                      {rl.serialNumber}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold transition ${
                      active
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span className="flex-1 text-start">{t(item.labelKey)}</span>
                    {item.id === 'alerts' && activeAlertsCount > 0 && (
                      <span className="rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                        {activeAlertsCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="border-t border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {t('app.name')} v{appVersion} • API RP 9B
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
