import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  BarChart3,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Database,
  FileDown,
  Gauge,
  Layers,
  Plus,
  Scissors,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  analyzeReelForecastAndCompliance,
  formatLength,
  formatTonMiles,
  formatTonMilesPerLength,
  fromCanonical,
  getUnitLabel,
  getWireRopeSpec,
} from '../engine';
import { formatDateOnly, formatTimestamp, getOperationTypeLabel, getTourLabel } from '../i18n';
import { exportOfficialPdfReport } from '../services';
import type { OperationType } from '../types/domain';
import { CircularGauge } from '../components/CircularGauge';
import { useApp } from '../context/AppContext';

const OP_TYPE_COLORS: Record<OperationType, string> = {
  drilling: '#F59E0B',
  round_trip: '#38BDF8',
  short_trip: '#818CF8',
  casing: '#10B981',
  coring: '#EC4899',
  jarring_fishing: '#EF4444',
  custom: '#94A3B8',
};

export const DashboardPage: React.FC = () => {
  const {
    preferences,
    t,
    workspace,
    activeRig,
    activeReel,
    activeReelOperations,
    activeReelSlipCuts,
    activeReelStatus,
    canEdit,
    canManageTeam,
    setActivePage,
    openSlipCutModal,
    loadSampleData,
    notify,
  } = useApp();

  const [exportingPdf, setExportingPdf] = useState(false);

  const unitSystem = preferences.unitSystem;
  const altUnitSystem = unitSystem === 'imperial' ? 'metric' : 'imperial';
  const isDark = preferences.theme === 'dark';
  const tmUnit = getUnitLabel('tonMiles', unitSystem);

  // Chronological chart data for Cumulative Trend AreaChart
  const cumulativeChartData = useMemo(() => {
    const asc = [...activeReelOperations].sort((a, b) =>
      a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0,
    );
    return asc.map((op) => ({
      date: formatDateOnly(op.timestamp, preferences.language),
      fullDate: formatTimestamp(op.timestamp, preferences.language),
      opLabel: getOperationTypeLabel(preferences.language, op.operationType),
      cumulative: Number(
        fromCanonical(op.cumulativeReelTonMiles, 'tonMiles', unitSystem).toFixed(2),
      ),
      delta: Number(fromCanonical(op.tonMiles, 'tonMiles', unitSystem).toFixed(2)),
    }));
  }, [activeReelOperations, preferences.language, unitSystem]);

  // Operations Breakdown BarChart data
  const breakdownChartData = useMemo(() => {
    const sums = new Map<OperationType, number>();
    for (const op of activeReelOperations) {
      sums.set(op.operationType, (sums.get(op.operationType) ?? 0) + op.tonMiles);
    }
    return Array.from(sums.entries())
      .map(([type, tm]) => ({
        type,
        name: getOperationTypeLabel(preferences.language, type),
        value: Number(fromCanonical(tm, 'tonMiles', unitSystem).toFixed(2)),
        color: OP_TYPE_COLORS[type] ?? '#F59E0B',
      }))
      .sort((a, b) => b.value - a.value);
  }, [activeReelOperations, preferences.language, unitSystem]);

  const forecast = useMemo(() => {
    if (!activeRig || !activeReel) return null;
    return analyzeReelForecastAndCompliance({
      rig: activeRig,
      reel: activeReel,
      operations: activeReelOperations,
      slipCuts: activeReelSlipCuts,
    });
  }, [activeRig, activeReel, activeReelOperations, activeReelSlipCuts]);

  const handleQuickPdfExport = async () => {
    if (!activeRig || !activeReel) return;
    setExportingPdf(true);
    try {
      const res = await exportOfficialPdfReport({
        workspace,
        rig: activeRig,
        reel: activeReel,
        operations: activeReelOperations,
        slipCuts: activeReelSlipCuts,
        unitSystem,
        language: preferences.reportLanguage || preferences.language,
        companyName: workspace?.companyName || preferences.companyName,
        companyLogoDataUrl: workspace?.companyLogoDataUrl || preferences.companyLogoDataUrl,
        includeCharts: true,
        includeOperations: true,
        includeSlipCuts: true,
        includeSignatures: true,
      });
      if (res.canceled) {
        notify(t('reports.exportCanceled'), 'info');
      } else if (res.saved) {
        notify(t('reports.exportSuccess'), 'success');
      }
    } catch (err) {
      notify(
        t('reports.exportError', { error: err instanceof Error ? err.message : String(err) }),
        'error',
      );
    } finally {
      setExportingPdf(false);
    }
  };

  // Empty Workspace State
  if (!activeRig || !activeReel || !activeReelStatus) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Gauge className="h-8 w-8" />
          </div>
          <h1 className="mt-5 text-2xl font-extrabold text-slate-900 dark:text-white">
            {t('dashboard.noRigTitle')}
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            {t('dashboard.noRigDesc')}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadSampleData()}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              <Database className="h-4 w-4" />
              {t('common.loadSample')}
            </button>
            {canManageTeam && (
              <button
                type="button"
                onClick={() => setActivePage('rigsReels')}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <Plus className="h-4 w-4" />
                {t('dashboard.createFirstRig')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const ropeSpec = getWireRopeSpec(activeReel.ropeDiameterIn);
  const status = activeReelStatus;
  const reservePct =
    activeReel.initialLengthFt > 0
      ? Math.min(100, Math.max(0, (status.reserveAfterStringUpFt / activeReel.initialLengthFt) * 100))
      : 0;

  // Determine alert banner state
  const isUrgent =
    status.cutStatus === 'due' || status.slipStatus === 'due' || status.lowReserveWarning;
  const isWarning = !isUrgent && (status.overallStatus === 'warning' || status.cutRequiredOnNextSlip);

  const alertMessage =
    status.cutStatus === 'due'
      ? t('dashboard.alertCutDue', {
          overdue: formatTonMiles(status.overdueTonMilesCut, unitSystem),
        })
      : status.slipStatus === 'due'
        ? t('dashboard.alertSlipDue', {
            overdue: formatTonMiles(status.overdueTonMilesSlip, unitSystem),
          })
        : status.lowReserveWarning
          ? t('dashboard.alertLowReserve', {
              reserve: formatLength(status.reserveAfterStringUpFt, unitSystem),
            })
          : status.cutRequiredOnNextSlip
            ? t('dashboard.alertCutRequiredNext', {
                count: activeReel.slipsSinceLastCut,
                max: activeReel.program.slipsBeforeCut,
              })
            : status.overallStatus === 'warning'
              ? t('dashboard.alertWarning')
              : t('dashboard.alertOk');

  const statusBadgeLabel = (st: 'ok' | 'warning' | 'due') =>
    st === 'due' ? t('common.due') : st === 'warning' ? t('common.warning') : t('common.normal');

  const recentOps = activeReelOperations.slice(0, 5);
  const recentSc = activeReelSlipCuts.slice(0, 4);

  return (
    <div className="space-y-5">
      {/* Page Header & Quick Actions */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {t('dashboard.title')}
          </h1>
          <p className="mt-0.5 text-xs font-medium text-slate-500 sm:text-sm dark:text-slate-400">
            {activeRig.name} • {t('rig.wellName')}:{' '}
            <span className="font-bold text-slate-800 dark:text-slate-200">
              {activeRig.wellName || '—'}
            </span>{' '}
            • <span className="font-mono-metric">{activeReel.serialNumber}</span> ({ropeSpec.label}{' '}
            {activeReel.grade})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActivePage('calculator')}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-amber-500 sm:text-sm dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
          >
            <Calculator className="h-4 w-4" />
            {t('dashboard.quickLogOp')}
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={() =>
                openSlipCutModal(
                  status.cutStatus === 'due' || status.cutRequiredOnNextSlip
                    ? 'slip_and_cut'
                    : 'slip',
                )
              }
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 transition hover:border-amber-500/60 hover:bg-slate-50 sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Scissors className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              {t('nav.slipCut')}
            </button>
          )}

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleQuickPdfExport()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 transition hover:border-sky-500/60 hover:bg-slate-50 disabled:opacity-50 sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <FileDown className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            {exportingPdf ? t('reports.exporting') : 'PDF'}
          </button>
        </div>
      </div>

      {/* Alert Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-xs ${
          isUrgent
            ? 'border-red-500/40 bg-red-50 text-red-900 dark:bg-red-950/50 dark:text-red-100'
            : isWarning
              ? 'border-amber-500/40 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100'
              : 'border-emerald-500/30 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/35 dark:text-emerald-100'
        }`}
      >
        <div className="flex items-center gap-3">
          {isUrgent ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          ) : isWarning ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}
          <span className="text-sm font-bold leading-snug">{alertMessage}</span>
        </div>

        {canEdit && (isUrgent || isWarning) && (
          <button
            type="button"
            onClick={() =>
              openSlipCutModal(
                status.cutStatus === 'due' || status.cutRequiredOnNextSlip
                  ? 'slip_and_cut'
                  : 'slip',
              )
            }
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition ${
              isUrgent ? 'bg-red-600 hover:bg-red-500' : 'bg-amber-600 hover:bg-amber-500'
            }`}
          >
            {status.cutStatus === 'due' || status.cutRequiredOnNextSlip ? (
              <>
                <Scissors className="h-3.5 w-3.5" />
                {t('dashboard.quickLogCut')}
              </>
            ) : (
              <>
                <ArrowDownToLine className="h-3.5 w-3.5" />
                {t('dashboard.quickLogSlip')}
              </>
            )}
          </button>
        )}
      </div>

      {/* Circular Gauges + 4 KPI Cards */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Two Circular Progress Gauges */}
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-5">
          <CircularGauge
            title={t('dashboard.slipGaugeTitle')}
            subtitle={`${t('slipCut.slipLengthTarget')}: ${formatLength(activeReel.program.slipLengthFt, unitSystem)}`}
            progressPct={status.slipProgressPct}
            status={status.slipStatus}
            badgeText={statusBadgeLabel(status.slipStatus)}
            currentLabel={formatTonMiles(activeReel.tonMilesSinceLastSlip, unitSystem)}
            targetLabel={`${t('common.target')}: ${formatTonMiles(activeReel.program.targetTonMilesPerSlip, unitSystem)}`}
            footerLabel={
              status.overdueTonMilesSlip > 0
                ? `+${formatTonMiles(status.overdueTonMilesSlip, unitSystem)} ${t('common.overdue')}`
                : `${formatTonMiles(status.remainingTonMilesToSlip, unitSystem)} ${t('common.remaining')}`
            }
          />

          <CircularGauge
            title={t('dashboard.cutGaugeTitle')}
            subtitle={`${t('slipCut.cutLengthTarget')}: ${formatLength(activeReel.program.cutLengthFt, unitSystem)}`}
            progressPct={status.cutProgressPct}
            status={status.cutStatus}
            badgeText={statusBadgeLabel(status.cutStatus)}
            currentLabel={formatTonMiles(activeReel.tonMilesSinceLastCut, unitSystem)}
            targetLabel={`${t('common.target')}: ${formatTonMiles(activeReel.program.targetTonMilesPerCut, unitSystem)}`}
            footerLabel={
              status.overdueTonMilesCut > 0
                ? `+${formatTonMiles(status.overdueTonMilesCut, unitSystem)} ${t('common.overdue')}`
                : `${formatTonMiles(status.remainingTonMilesToCut, unitSystem)} ${t('common.remaining')}`
            }
          />
        </div>

        {/* 4 Industrial KPI Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
          {/* KPI 1: Total Reel Ton-Miles */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('dashboard.kpiTotalTonMiles')}
              </span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <TrendingUp className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <div className="font-mono-metric text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {formatTonMiles(activeReel.totalTonMiles, unitSystem)}
              </div>
              <div className="font-mono-metric mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                ≈ {formatTonMiles(activeReel.totalTonMiles, altUnitSystem)}
              </div>
            </div>
            <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {t('operations.totalEntries', { count: activeReelOperations.length })} •{' '}
              {activeReelSlipCuts.length} {t('nav.slipCut')}
            </div>
          </div>

          {/* KPI 2: Remaining Reel Reserve */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('dashboard.kpiUsableReserve')}
              </span>
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                  status.lowReserveWarning
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                <Layers className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <div
                className={`font-mono-metric text-2xl font-extrabold tracking-tight ${
                  status.lowReserveWarning
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {formatLength(status.reserveAfterStringUpFt, unitSystem)}
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all ${
                    status.lowReserveWarning ? 'bg-red-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${reservePct}%` }}
                />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">
                {t('dashboard.kpiReelRemaining')}:{' '}
                <strong className="font-mono-metric text-slate-800 dark:text-slate-200">
                  {formatLength(activeReel.remainingLengthFt, unitSystem)}
                </strong>
              </span>
              <span className="font-mono-metric font-bold text-sky-600 dark:text-sky-400">
                ~{status.estimatedCutsRemaining} cuts
              </span>
            </div>
          </div>

          {/* KPI 3: Cut Efficiency (TM/ft vs API Target) */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('dashboard.kpiEfficiency')}
              </span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <BarChart3 className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <div className="font-mono-metric text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {status.avgTonMilesPerFtCut > 0
                  ? formatTonMilesPerLength(status.avgTonMilesPerFtCut, unitSystem)
                  : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {t('slipCut.targetTmPerFt')}:{' '}
                <span className="font-mono-metric font-bold text-amber-600 dark:text-amber-400">
                  {formatTonMilesPerLength(status.targetTonMilesPerFtCut, unitSystem)}
                </span>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">
                {t('reel.totalCut')}: {formatLength(activeReel.totalCutFt, unitSystem)}
              </span>
              {status.efficiencyRatioPct > 0 && (
                <span className="font-mono-metric font-bold text-emerald-600 dark:text-emerald-400">
                  {status.efficiencyRatioPct.toFixed(0)}%
                </span>
              )}
            </div>
          </div>

          {/* KPI 4: Slips Since Cut & Active Well */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('dashboard.kpiSlipsSinceCut')}
              </span>
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                <Scissors className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-3">
              <div className="flex items-baseline gap-2">
                <span
                  className={`font-mono-metric text-3xl font-extrabold ${
                    status.cutRequiredOnNextSlip
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {activeReel.slipsSinceLastCut}
                </span>
                <span className="font-mono-metric text-sm font-semibold text-slate-500 dark:text-slate-400">
                  / {activeReel.program.slipsBeforeCut}
                </span>
              </div>
              <div className="mt-1 truncate text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t('rig.wellName')}: {activeRig.wellName || '—'} • SF{' '}
                {activeReel.program.safetyFactor.toFixed(1)}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">
                {t('reel.accumulatedSlipUnCut')}
              </span>
              <span className="font-mono-metric font-bold text-amber-600 dark:text-amber-400">
                {formatLength(activeReel.accumulatedSlipFtUnCut, unitSystem)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Smart Forecast & Burn Rate Strip */}
      {forecast && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-500" />
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                {t('forecast.title')}
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t('audit.complianceScore')}:{' '}
                <strong
                  className={
                    forecast.complianceScorePct >= 85
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : forecast.complianceScorePct >= 65
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400'
                  }
                >
                  {forecast.complianceScorePct}%
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setActivePage('fleet')}
                className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 hover:underline dark:text-amber-400"
              >
                {t('nav.fleet')}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {forecast.activeBurnRateTmPerDay <= 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">{t('forecast.noRate')}</div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('forecast.burnRate')}
                </div>
                <div className="font-mono-metric mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                  {formatTonMiles(forecast.activeBurnRateTmPerDay, unitSystem)} / d
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('forecast.nextSlip')}
                </div>
                <div className="font-mono-metric mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                  {forecast.forecastNextSlipDate ?? '—'}
                </div>
                {forecast.daysToNextSlip !== undefined && (
                  <div className="text-[11px] text-slate-500">
                    {t('forecast.daysLeft', { days: String(forecast.daysToNextSlip) })}
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('forecast.nextCut')}
                </div>
                <div className="font-mono-metric mt-1 text-base font-extrabold text-amber-600 dark:text-amber-400">
                  {forecast.forecastNextCutDate ?? '—'}
                </div>
                {forecast.daysToNextCut !== undefined && (
                  <div className="text-[11px] text-slate-500">
                    {t('forecast.daysLeft', { days: String(forecast.daysToNextCut) })}
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  {t('forecast.exhaustion')}
                </div>
                <div className="font-mono-metric mt-1 text-base font-extrabold text-sky-600 dark:text-sky-400">
                  {forecast.forecastExhaustionDate ?? '—'}
                </div>
                {forecast.daysToExhaustion !== undefined && (
                  <div className="text-[11px] text-slate-500">
                    {t('forecast.daysLeft', { days: String(forecast.daysToExhaustion) })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Interactive Recharts Analytics */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Cumulative Ton-Miles Trend AreaChart */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {t('dashboard.chartCumulativeTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeReel.serialNumber} ({tmUnit})
              </p>
            </div>
          </div>
          {cumulativeChartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {t('dashboard.noOperationsYet')}
            </div>
          ) : (
            <div className="h-64 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={cumulativeChartData}
                  margin={{ top: 8, right: 14, left: 0, bottom: 4 }}
                >
                  <defs>
                    <linearGradient id="rlpAmberFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={isDark ? '#1E293B' : '#E2E8F0'}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={52}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      borderColor: isDark ? '#334155' : '#CBD5E1',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: isDark ? '#F8FAFC' : '#0F172A',
                    }}
                    formatter={(value) => [`${Number(value ?? 0).toLocaleString()} ${tmUnit}`, t('operations.cumulative')]}
                    labelFormatter={(_, payload) => {
                      const row = payload?.[0]?.payload as
                        | { fullDate?: string; opLabel?: string }
                        | undefined;
                      return row ? `${row.fullDate} — ${row.opLabel}` : '';
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulative"
                    stroke="#F59E0B"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#rlpAmberFill)"
                    activeDot={{ r: 5, fill: '#F59E0B', stroke: isDark ? '#0B1120' : '#FFFFFF', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Operations Breakdown BarChart */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-4">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('operations.type')} ({tmUnit})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('dashboard.kpiTotalTonMiles')}
            </p>
          </div>
          {breakdownChartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {t('dashboard.noOperationsYet')}
            </div>
          ) : (
            <div className="h-64 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={breakdownChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 6, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={isDark ? '#1E293B' : '#E2E8F0'}
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: isDark ? '#94A3B8' : '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={96}
                    tick={{ fontSize: 11, fill: isDark ? '#CBD5E1' : '#334155' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(51,65,85,0.35)' : 'rgba(226,232,240,0.5)' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      borderColor: isDark ? '#334155' : '#CBD5E1',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: isDark ? '#F8FAFC' : '#0F172A',
                    }}
                    formatter={(value) => [`${Number(value ?? 0).toLocaleString()} ${tmUnit}`, t('common.total')]}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={24}>
                    {breakdownChartData.map((entry) => (
                      <Cell key={entry.type} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Recent Operations & Recent Slip/Cut Events */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Recent Operations */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('dashboard.recentOperations')}
            </h2>
            <button
              type="button"
              onClick={() => setActivePage('logbook')}
              className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 hover:text-amber-500 dark:text-amber-400"
            >
              {t('dashboard.viewAll')}
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </button>
          </div>
          {recentOps.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('dashboard.noOperationsYet')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentOps.map((op) => (
                <div
                  key={op.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: OP_TYPE_COLORS[op.operationType] ?? '#F59E0B' }}
                      />
                      <span className="truncate font-bold text-slate-800 dark:text-slate-100">
                        {getOperationTypeLabel(preferences.language, op.operationType)}
                      </span>
                      <span className="font-mono-metric text-[11px] text-slate-500 dark:text-slate-400">
                        {formatLength(op.depthFromFt, unitSystem, 0)} →{' '}
                        {formatLength(op.depthToFt, unitSystem, 0)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {formatTimestamp(op.timestamp, preferences.language)} •{' '}
                      {getTourLabel(preferences.language, op.tour)} • {op.createdByName}
                    </div>
                  </div>
                  <div className="shrink-0 text-end">
                    <div className="font-mono-metric text-sm font-extrabold text-amber-600 dark:text-amber-400">
                      +{formatTonMiles(op.tonMiles, unitSystem)}
                    </div>
                    <div className="font-mono-metric text-[10px] text-slate-500 dark:text-slate-400">
                      Σ {formatTonMiles(op.cumulativeReelTonMiles, unitSystem)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Slip & Cut Events */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('dashboard.recentSlipCuts')}
            </h2>
            <button
              type="button"
              onClick={() => setActivePage('logbook')}
              className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 hover:text-amber-500 dark:text-amber-400"
            >
              {t('dashboard.viewAll')}
              <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
            </button>
          </div>
          {recentSc.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('dashboard.noSlipCutsYet')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentSc.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        ev.action === 'slip_and_cut'
                          ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {ev.action === 'slip_and_cut'
                        ? t('slipCut.action.slip_and_cut')
                        : t('slipCut.action.slip')}
                    </span>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {formatTimestamp(ev.timestamp, preferences.language)} •{' '}
                      {getTourLabel(preferences.language, ev.tour)}
                    </div>
                  </div>
                  <div className="shrink-0 text-end">
                    <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-100">
                      {ev.action === 'slip_and_cut'
                        ? `✂ ${formatLength(ev.cutLengthFt, unitSystem)}`
                        : `↓ ${formatLength(ev.slippedLengthFt, unitSystem)}`}
                    </div>
                    {ev.averageTonMilesPerFtCut !== undefined && (
                      <div className="font-mono-metric text-[10px] text-emerald-600 dark:text-emerald-400">
                        {formatTonMilesPerLength(ev.averageTonMilesPerFtCut, unitSystem)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
