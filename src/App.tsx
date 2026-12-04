import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { AppShell } from './components/AppShell';
import { SlipCutModal } from './components/SlipCutModal';
import { UpdateModal } from './components/UpdateModal';
import { DashboardPage } from './pages/DashboardPage';
import { CalculatorPage } from './pages/CalculatorPage';
import { LogbookPage } from './pages/LogbookPage';
import { RigsReelsPage } from './pages/RigsReelsPage';
import { ReportsPage } from './pages/ReportsPage';
import { FleetOverviewPage } from './pages/FleetOverviewPage';
import { SmartImportPage } from './pages/SmartImportPage';
import { AlertsPage } from './pages/AlertsPage';
import { TeamWorkspacePage } from './pages/TeamWorkspacePage';
import { SettingsPage } from './pages/SettingsPage';
import { StagingReviewModal } from './components/StagingReviewModal';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected application error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[#0B1120] p-6 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-[#111827] p-6 text-center shadow-xl">
            <h1 className="text-lg font-extrabold text-red-400">RigLine Pro Error</h1>
            <p className="mt-2 text-xs text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const PageRouter: React.FC = () => {
  const { activePage, bootstrapping, t } = useApp();

  if (bootstrapping) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 2L5 21h14L12 2z" />
            <path d="M8.5 12h7" />
            <path d="M7 16.5h10" />
          </svg>
        </div>
        <div className="text-sm font-bold text-slate-600 dark:text-slate-300">
          {t('app.loading')}
        </div>
      </div>
    );
  }

  return (
    <AppShell>
      {activePage === 'dashboard' && <DashboardPage />}
      {activePage === 'calculator' && <CalculatorPage />}
      {activePage === 'logbook' && <LogbookPage />}
      {activePage === 'rigsReels' && <RigsReelsPage />}
      {activePage === 'reports' && <ReportsPage />}
      {activePage === 'fleet' && <FleetOverviewPage />}
      {activePage === 'smartImport' && <SmartImportPage />}
      {activePage === 'alerts' && <AlertsPage />}
      {activePage === 'team' && <TeamWorkspacePage />}
      {activePage === 'settings' && <SettingsPage />}
      <SlipCutModal />
      <StagingReviewModal />
      <UpdateModal />
    </AppShell>
  );
};

export const App: React.FC = () => {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <PageRouter />
      </AppProvider>
    </AppErrorBoundary>
  );
};

export default App;
