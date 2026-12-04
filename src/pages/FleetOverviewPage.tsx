import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { analyzeFleetOverview, formatLength, formatTonMiles } from '../engine';
import { useApp } from '../context/AppContext';

export const FleetOverviewPage: React.FC = () => {
  const {
    rigs,
    reels,
    operations,
    slipCuts,
    preferences,
    t,
    selectActiveRig,
    setActivePage,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const [searchQuery, setSearchQuery] = useState('');

  const fleet = useMemo(
    () =>
      analyzeFleetOverview({
        rigs,
        reels,
        operations,
        slipCuts,
      }),
    [rigs, reels, operations, slipCuts],
  );

  const filteredRigs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return fleet.rigSummaries;
    return fleet.rigSummaries.filter(
      (r) =>
        r.rigName.toLowerCase().includes(q) ||
        r.wellName.toLowerCase().includes(q) ||
        (r.reelSerial ?? '').toLowerCase().includes(q),
    );
  }, [fleet.rigSummaries, searchQuery]);

  const handleOpenRig = (rigId: string, page: 'dashboard' | 'logbook' = 'dashboard') => {
    selectActiveRig(rigId);
    setActivePage(page);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {t('fleet.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {t('fleet.subtitle')}
          </p>
        </div>

        <div className="relative min-w-[220px] sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('common.search')}
            className="w-full rounded-xl border border-slate-300 bg-white py-2 pe-3 ps-9 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-[#111827] dark:text-white"
          />
        </div>
      </div>

      {/* Fleet Top KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('fleet.totalRigs')}</span>
            <Activity className="h-4 w-4 text-sky-500" />
          </div>
          <div className="font-mono-metric mt-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            {fleet.totalRigs}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('fleet.overdueRigs')}</span>
            <AlertTriangle className="h-4 w-4 text-red-500" />
          </div>
          <div
            className={`font-mono-metric mt-2 text-2xl font-extrabold ${
              fleet.overdueRigsCount > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {fleet.overdueRigsCount}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('fleet.lowReserveRigs')}</span>
            <CalendarClock className="h-4 w-4 text-amber-500" />
          </div>
          <div
            className={`font-mono-metric mt-2 text-2xl font-extrabold ${
              fleet.lowReserveRigsCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {fleet.lowReserveRigsCount}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>{t('fleet.avgCompliance')}</span>
            {fleet.avgCompliancePct >= 85 ? (
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-500" />
            )}
          </div>
          <div
            className={`font-mono-metric mt-2 text-2xl font-extrabold ${
              fleet.avgCompliancePct >= 85
                ? 'text-emerald-600 dark:text-emerald-400'
                : fleet.avgCompliancePct >= 65
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-red-600 dark:text-red-400'
            }`}
          >
            {fleet.avgCompliancePct}%
          </div>
        </div>
      </div>

      {/* Fleet Comparison Table */}
      {filteredRigs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">
          {t('rig.noRigs')}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400">
                  <th className="px-4 py-3 text-start">{t('rig.name')}</th>
                  <th className="px-3 py-3 text-start">{t('reel.activeReels')}</th>
                  <th className="px-3 py-3 text-end">{t('dashboard.kpiUsableReserve')}</th>
                  <th className="px-3 py-3 text-end">{t('forecast.burnRate')}</th>
                  <th className="px-3 py-3 text-start">{t('forecast.nextCut')}</th>
                  <th className="px-3 py-3 text-start">{t('forecast.exhaustion')}</th>
                  <th className="px-3 py-3 text-end">{t('audit.complianceScore')}</th>
                  <th className="px-3 py-3 text-start">{t('common.status')}</th>
                  <th className="px-4 py-3 text-end">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredRigs.map((item) => {
                  const st = item.status;
                  return (
                    <tr
                      key={item.rigId}
                      onClick={() => handleOpenRig(item.rigId)}
                      className="cursor-pointer transition hover:bg-slate-50/90 dark:hover:bg-slate-800/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {item.rigName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.wellName || '—'}
                        </div>
                      </td>
                      <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                        {item.reelSerial ?? (
                          <span className="text-slate-400">{t('fleet.noReel')}</span>
                        )}
                      </td>
                      <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold">
                        {st ? formatLength(st.reserveAfterStringUpFt, unitSystem, 0) : '—'}
                      </td>
                      <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end text-slate-700 dark:text-slate-300">
                        {item.activeBurnRateTmPerDay > 0
                          ? `${formatTonMiles(item.activeBurnRateTmPerDay, unitSystem)}/d`
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {item.forecastNextCutDate ? (
                          <div>
                            <div className="font-mono-metric font-bold text-slate-900 dark:text-white">
                              {item.forecastNextCutDate}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {t('forecast.daysLeft', { days: String(item.daysToNextCut ?? 0) })}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {item.forecastExhaustionDate ? (
                          <div>
                            <div className="font-mono-metric font-bold text-slate-900 dark:text-white">
                              {item.forecastExhaustionDate}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {t('forecast.daysLeft', { days: String(item.daysToExhaustion ?? 0) })}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-extrabold">
                        <span
                          className={
                            item.complianceScorePct >= 85
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : item.complianceScorePct >= 65
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {item.complianceScorePct}%
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {!st ? (
                          <span className="text-slate-400">—</span>
                        ) : st.overallStatus === 'due' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-red-700 dark:text-red-300">
                            <AlertTriangle className="h-3 w-3" />
                            {t('common.due')}
                          </span>
                        ) : st.overallStatus === 'warning' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            {t('common.warning')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {t('common.normal')}
                          </span>
                        )}
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3 text-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenRig(item.rigId, 'dashboard')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {t('fleet.openRig')}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
