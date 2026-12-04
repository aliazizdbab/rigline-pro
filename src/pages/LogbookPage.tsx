import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Edit3,
  Scissors,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  auditReelLogbook,
  formatLength,
  formatMudWeight,
  formatTonMiles,
  formatTonMilesPerLength,
  type AuditSeverity,
  type SlipCutComplianceResult,
  type UnifiedTimelineItem,
} from '../engine';
import { formatTimestamp, getOperationTypeLabel, getTourLabel } from '../i18n';
import { deleteOperation, deleteSlipCutEvent } from '../services';
import type { OperationEntry, OperationType, SlipCutAction, SlipCutEvent, TourType } from '../types/domain';
import { ConfirmModal } from '../components/ConfirmModal';
import { useApp } from '../context/AppContext';

const OP_BADGE_CLASSES: Record<OperationType, string> = {
  drilling: 'bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-300',
  round_trip: 'bg-sky-500/15 text-sky-800 border-sky-500/30 dark:text-sky-300',
  short_trip: 'bg-indigo-500/15 text-indigo-800 border-indigo-500/30 dark:text-indigo-300',
  casing: 'bg-emerald-500/15 text-emerald-800 border-emerald-500/30 dark:text-emerald-300',
  coring: 'bg-pink-500/15 text-pink-800 border-pink-500/30 dark:text-pink-300',
  jarring_fishing: 'bg-red-500/15 text-red-800 border-red-500/30 dark:text-red-300',
  custom: 'bg-slate-500/15 text-slate-700 border-slate-500/30 dark:text-slate-300',
};

const ALL_OP_TYPES: OperationType[] = [
  'round_trip',
  'drilling',
  'coring',
  'casing',
  'short_trip',
  'jarring_fishing',
  'custom',
];

export const LogbookPage: React.FC = () => {
  const {
    preferences,
    t,
    authUser,
    mode,
    userRole,
    canEdit,
    syncCtx,
    activeRig,
    activeReel,
    activeReelOperations,
    activeReelSlipCuts,
    startEditingOperation,
    openSlipCutModal,
    setActivePage,
    notify,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const lang = preferences.language;

  const [tab, setTab] = useState<'operations' | 'slipCuts'>('operations');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<OperationType | 'all'>('all');
  const [tourFilter, setTourFilter] = useState<TourType | 'all'>('all');
  const [actionFilter, setActionFilter] = useState<SlipCutAction | 'all'>('all');

  const [deletingOp, setDeletingOp] = useState<OperationEntry | null>(null);
  const [deletingSc, setDeletingSc] = useState<SlipCutEvent | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [showSlipCutsInLog, setShowSlipCutsInLog] = useState(true);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const auditResult = useMemo(() => {
    if (!activeRig || !activeReel) return null;
    return auditReelLogbook({
      rig: activeRig,
      reel: activeReel,
      operations: activeReelOperations,
      slipCuts: activeReelSlipCuts,
    });
  }, [activeRig, activeReel, activeReelOperations, activeReelSlipCuts]);

  const filteredTimeline = useMemo<UnifiedTimelineItem[]>(() => {
    const items = auditResult?.timelineNewestFirst ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (item.kind === 'slip_cut') {
        if (!showSlipCutsInLog) return false;
        if (typeFilter !== 'all') return false;
        const ev = item.slipCut;
        if (tourFilter !== 'all' && ev.tour !== tourFilter) return false;
        if (onlyIssues && item.compliance.severity === 'ok') return false;
        if (q) {
          const hay = `${ev.createdByName} ${ev.notes ?? ''} ${ev.action}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }

      const op = item.operation;
      if (typeFilter !== 'all' && op.operationType !== typeFilter) return false;
      if (tourFilter !== 'all' && op.tour !== tourFilter) return false;
      if (onlyIssues && item.audit.severity === 'ok') return false;
      if (q) {
        const hay = `${op.wellName} ${op.createdByName} ${op.notes ?? ''} ${getOperationTypeLabel(lang, op.operationType)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditResult, showSlipCutsInLog, onlyIssues, typeFilter, tourFilter, searchQuery, lang]);

  const filteredSlipCuts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeReelSlipCuts.filter((ev) => {
      if (actionFilter !== 'all' && ev.action !== actionFilter) return false;
      if (tourFilter !== 'all' && ev.tour !== tourFilter) return false;
      if (q) {
        const hay = `${ev.createdByName} ${ev.notes ?? ''} ${ev.action}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeReelSlipCuts, actionFilter, tourFilter, searchQuery]);

  const canModifyOperation = (op: OperationEntry) => {
    if (!canEdit) return false;
    if (mode === 'local' || userRole === 'admin') return true;
    return op.createdByUid === authUser?.uid;
  };

  const canDeleteSlipCut = () => {
    if (!canEdit) return false;
    return mode === 'local' || userRole === 'admin';
  };

  const confirmDeleteOp = async () => {
    if (!deletingOp) return;
    setBusyDelete(true);
    try {
      await deleteOperation(syncCtx, deletingOp.reelId, deletingOp.id);
      notify(t('common.delete'), 'info');
      setDeletingOp(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyDelete(false);
    }
  };

  const confirmDeleteSc = async () => {
    if (!deletingSc) return;
    setBusyDelete(true);
    try {
      await deleteSlipCutEvent(syncCtx, deletingSc.reelId, deletingSc.id);
      notify(t('common.delete'), 'info');
      setDeletingSc(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyDelete(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {t('operations.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {activeRig ? `${activeRig.name} • ${activeReel?.serialNumber ?? '—'}` : t('rig.noRigs')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActivePage('smartImport')}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
          >
            <Sparkles className="h-4 w-4" />
            {t('nav.smartImport')}
          </button>
          <button
            type="button"
            onClick={() => setActivePage('calculator')}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
          >
            <Calculator className="h-4 w-4" />
            {t('operations.logNew')}
          </button>
          {canEdit && activeReel && (
            <button
              type="button"
              onClick={() => openSlipCutModal('slip')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <Scissors className="h-4 w-4 text-amber-500" />
              {t('nav.slipCut')}
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tabs + Filters Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Sub-tabs */}
          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setTab('operations')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                tab === 'operations'
                  ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              {t('nav.operations')}
              <span className="font-mono-metric rounded-full bg-black/10 px-1.5 py-0.5 text-[10px]">
                {activeReelOperations.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('slipCuts')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                tab === 'slipCuts'
                  ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              {t('slipCut.historyTitle')}
              <span className="font-mono-metric rounded-full bg-black/10 px-1.5 py-0.5 text-[10px]">
                {activeReelSlipCuts.length}
              </span>
            </button>
          </div>

          {/* Search & Dropdown Filters */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('common.search')}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pe-3 ps-9 text-xs text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            {tab === 'operations' ? (
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as OperationType | 'all')}
                className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="all">{t('operations.filterByType')}</option>
                {ALL_OP_TYPES.map((tp) => (
                  <option key={tp} value={tp}>
                    {getOperationTypeLabel(lang, tp)}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value as SlipCutAction | 'all')}
                className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="all">{t('common.all')}</option>
                <option value="slip">{t('slipCut.action.slip')}</option>
                <option value="slip_and_cut">{t('slipCut.action.slip_and_cut')}</option>
              </select>
            )}

            <select
              value={tourFilter}
              onChange={(e) => setTourFilter(e.target.value as TourType | 'all')}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="all">{t('operations.filterByTour')}</option>
              <option value="day">{t('common.dayTour')}</option>
              <option value="night">{t('common.nightTour')}</option>
            </select>
          </div>
        </div>
      </div>

      {/* ─── TAB 1: OPERATIONS LOG (UNIFIED TIMELINE + AUDIT) ─── */}
      {tab === 'operations' && (
        <>
          {auditResult && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {auditResult.summary.errorCount > 0 ? (
                    <ShieldAlert className="h-4 w-4 text-red-500" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  )}
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    {t('audit.summaryTitle')}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSlipCutsInLog((v) => !v)}
                    className={`rounded-xl border px-3 py-1.5 text-[11px] font-bold transition ${
                      showSlipCutsInLog
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {t('audit.showSlipCuts')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyIssues((v) => !v)}
                    className={`rounded-xl border px-3 py-1.5 text-[11px] font-bold transition ${
                      onlyIssues
                        ? 'border-red-500 bg-red-500/15 text-red-700 dark:text-red-300'
                        : 'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {t('audit.onlyIssues')} ({auditResult.summary.totalFindings})
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    {t('audit.complianceScore')}
                  </div>
                  <div
                    className={`font-mono-metric mt-0.5 text-lg font-extrabold ${
                      auditResult.summary.complianceScorePct >= 85
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : auditResult.summary.complianceScorePct >= 65
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {auditResult.summary.complianceScorePct}%
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    {t('audit.lateEvents')}
                  </div>
                  <div className="font-mono-metric mt-0.5 text-lg font-extrabold text-slate-900 dark:text-white">
                    {auditResult.summary.lateSlipCuts}{' '}
                    <span className="text-xs font-semibold text-slate-500">
                      / {auditResult.summary.totalSlipCuts}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    {t('audit.calcDiscrepancies')}
                  </div>
                  <div className="font-mono-metric mt-0.5 text-lg font-extrabold text-slate-900 dark:text-white">
                    {auditResult.summary.calculationDiscrepancies}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    {t('audit.netDiscrepancy')}
                  </div>
                  <div className="font-mono-metric mt-0.5 text-lg font-extrabold text-slate-900 dark:text-white">
                    {auditResult.summary.netTonMileDiscrepancy >= 0 ? '+' : ''}
                    {formatTonMiles(auditResult.summary.netTonMileDiscrepancy, unitSystem)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {filteredTimeline.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">
              {t('operations.emptyState')}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block dark:border-slate-800 dark:bg-[#111827]">
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400">
                        <th className="px-4 py-3 text-start">{t('common.dateTime')}</th>
                        <th className="px-3 py-3 text-start">{t('common.tour')}</th>
                        <th className="px-3 py-3 text-start">{t('operations.type')}</th>
                        <th className="px-3 py-3 text-start">{t('operations.depth')}</th>
                        <th className="px-3 py-3 text-end">{t('operations.calculatedResult')}</th>
                        <th className="px-3 py-3 text-end">{t('operations.cumulative')}</th>
                        <th className="px-3 py-3 text-end">{t('audit.sinceSlipCut')}</th>
                        <th className="px-3 py-3 text-start">{t('audit.status')}</th>
                        <th className="px-3 py-3 text-start">{t('operations.loggedBy')}</th>
                        {canEdit && <th className="px-4 py-3 text-end">{t('common.actions')}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredTimeline.map((item) => {
                        const isExpanded = expandedId === item.id;
                        const renderAuditBadge = (sev: AuditSeverity, label?: string) => {
                          if (sev === 'error') {
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-extrabold text-red-700 dark:text-red-300">
                                <AlertTriangle className="h-3 w-3" />
                                {label ?? t('audit.statusError')}
                              </span>
                            );
                          }
                          if (sev === 'warning' || sev === 'info') {
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                                <AlertTriangle className="h-3 w-3" />
                                {label ?? t('audit.statusWarning')}
                              </span>
                            );
                          }
                          return (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              {label ?? t('audit.statusOk')}
                            </span>
                          );
                        };

                        if (item.kind === 'slip_cut') {
                          const ev = item.slipCut;
                          const comp = item.compliance;
                          const timingLabel =
                            comp.timingStatus === 'late'
                              ? `${t('audit.late')} (+${comp.deltaTonMiles.toFixed(0)})`
                              : comp.timingStatus === 'early'
                                ? `${t('audit.early')} (${comp.pctOfTarget.toFixed(0)}%)`
                                : t('audit.onTime');
                          return (
                            <React.Fragment key={item.id}>
                              <tr
                                onClick={() => setExpandedId(isExpanded ? null : item.id)}
                                className={`cursor-pointer transition ${
                                  ev.action === 'slip_and_cut'
                                    ? 'bg-red-500/5 hover:bg-red-500/10'
                                    : 'bg-amber-500/5 hover:bg-amber-500/10'
                                }`}
                              >
                                <td className="whitespace-nowrap px-4 py-3">
                                  <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                                    {isExpanded ? (
                                      <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                                    )}
                                    {formatTimestamp(ev.timestamp, lang)}
                                  </div>
                                  {ev.notes && (
                                    <div className="mt-0.5 max-w-[200px] truncate ps-5 text-[11px] text-slate-500 dark:text-slate-400">
                                      {ev.notes}
                                    </div>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-3 py-3">
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      ev.tour === 'day'
                                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                        : 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300'
                                    }`}
                                  >
                                    {getTourLabel(lang, ev.tour)}
                                  </span>
                                </td>
                                <td className="whitespace-nowrap px-3 py-3">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                                      ev.action === 'slip_and_cut'
                                        ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    {ev.action === 'slip_and_cut' ? (
                                      <Scissors className="h-3 w-3" />
                                    ) : (
                                      <ArrowDownToLine className="h-3 w-3" />
                                    )}
                                    {ev.action === 'slip_and_cut'
                                      ? t('slipCut.action.slip_and_cut')
                                      : t('slipCut.action.slip')}
                                  </span>
                                </td>
                                <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                                  {t('slipCut.slippedLength')}: {formatLength(ev.slippedLengthFt, unitSystem, 1)}
                                  {ev.cutLengthFt > 0
                                    ? ` · Cut: ${formatLength(ev.cutLengthFt, unitSystem, 1)}`
                                    : ''}
                                </td>
                                <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end text-slate-500">
                                  —
                                </td>
                                <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold text-slate-900 dark:text-white">
                                  {formatTonMiles(ev.tonMilesAtEvent, unitSystem)}
                                </td>
                                <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end text-[11px]">
                                  {formatTonMiles(comp.actualTonMiles, unitSystem)} /{' '}
                                  {formatTonMiles(comp.targetTonMiles, unitSystem)}
                                </td>
                                <td className="whitespace-nowrap px-3 py-3">
                                  {renderAuditBadge(comp.severity, timingLabel)}
                                </td>
                                <td className="max-w-[140px] truncate px-3 py-3 text-slate-600 dark:text-slate-400">
                                  {ev.createdByName}
                                </td>
                                {canEdit && (
                                  <td
                                    className="whitespace-nowrap px-4 py-3 text-end"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {canDeleteSlipCut() && (
                                      <button
                                        type="button"
                                        onClick={() => setDeletingSc(ev)}
                                        title={t('common.delete')}
                                        className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/15 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    )}
                                  </td>
                                )}
                              </tr>
                              {isExpanded && (
                                <tr className="bg-slate-50/90 dark:bg-slate-900/70">
                                  <td colSpan={canEdit ? 10 : 9} className="px-6 py-3">
                                    <div className="space-y-1.5 text-xs">
                                      <div className="font-bold text-slate-700 dark:text-slate-200">
                                        {t('audit.findingsTitle')}
                                      </div>
                                      {comp.findings.length === 0 ? (
                                        <div className="text-emerald-700 dark:text-emerald-400">
                                          {t('audit.noFindings')}
                                        </div>
                                      ) : (
                                        comp.findings.map((f) => (
                                          <div
                                            key={f.id}
                                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-[#111827]"
                                          >
                                            <span>{lang === 'ar' ? f.messageAr : f.messageEn}</span>
                                            <span className="shrink-0 text-[11px] text-slate-500">
                                              {f.actorName} • {getTourLabel(lang, f.tour)}
                                            </span>
                                          </div>
                                        ))
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        }

                        const op = item.operation;
                        const audit = item.audit;
                        const editable = canModifyOperation(op);
                        const slipTarget = activeReel?.program.targetTonMilesPerSlip ?? 0;
                        const cutTarget = activeReel?.program.targetTonMilesPerCut ?? 0;
                        const slipPct =
                          slipTarget > 0 ? (op.tonMilesSinceLastSlipAfter / slipTarget) * 100 : 0;
                        const cutPct =
                          cutTarget > 0 ? (op.tonMilesSinceLastCutAfter / cutTarget) * 100 : 0;

                        return (
                          <React.Fragment key={op.id}>
                            <tr
                              onClick={() => setExpandedId(isExpanded ? null : op.id)}
                              className="cursor-pointer transition hover:bg-slate-50/90 dark:hover:bg-slate-800/40"
                            >
                              <td className="whitespace-nowrap px-4 py-3">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                                  {isExpanded ? (
                                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                                  )}
                                  {formatTimestamp(op.timestamp, lang)}
                                </div>
                                {op.notes && (
                                  <div className="mt-0.5 max-w-[200px] truncate ps-5 text-[11px] text-slate-500 dark:text-slate-400">
                                    {op.notes}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <span
                                  className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    op.tour === 'day'
                                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      : 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300'
                                  }`}
                                >
                                  {getTourLabel(lang, op.tour)}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span
                                    className={`inline-block rounded-lg border px-2 py-0.5 text-[11px] font-bold ${OP_BADGE_CLASSES[op.operationType]}`}
                                  >
                                    {getOperationTypeLabel(lang, op.operationType)}
                                  </span>
                                  {op.calculationMethod === 'nwd' && (
                                    <span className="inline-block rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                                      NWD
                                      {op.operationType === 'drilling' &&
                                      (op.reamingCount ?? 0) > 0
                                        ? ` · Ream ×${op.reamingCount}`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                                {op.operationType === 'jarring_fishing'
                                  ? `${op.cycleCount ?? 0} cyc`
                                  : `${formatLength(op.depthFromFt, unitSystem, 0)} → ${formatLength(op.depthToFt, unitSystem, 0)}`}
                              </td>
                              <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-extrabold text-amber-600 dark:text-amber-400">
                                +{formatTonMiles(op.tonMiles, unitSystem)}
                              </td>
                              <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold text-slate-900 dark:text-white">
                                {formatTonMiles(op.cumulativeReelTonMiles, unitSystem)}
                              </td>
                              <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end text-[11px]">
                                <div
                                  className={
                                    slipPct >= 100
                                      ? 'font-bold text-red-600 dark:text-red-400'
                                      : slipPct >= 80
                                        ? 'font-bold text-amber-600 dark:text-amber-400'
                                        : 'text-slate-600 dark:text-slate-400'
                                  }
                                >
                                  S: {formatTonMiles(op.tonMilesSinceLastSlipAfter, unitSystem)}
                                </div>
                                <div
                                  className={
                                    cutPct >= 100
                                      ? 'font-bold text-red-600 dark:text-red-400'
                                      : cutPct >= 80
                                        ? 'font-bold text-amber-600 dark:text-amber-400'
                                        : 'text-slate-500 dark:text-slate-500'
                                  }
                                >
                                  C: {formatTonMiles(op.tonMilesSinceLastCutAfter, unitSystem)}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3">
                                {renderAuditBadge(audit.severity)}
                              </td>
                              <td className="max-w-[140px] truncate px-3 py-3 text-slate-600 dark:text-slate-400">
                                {op.createdByName}
                              </td>
                              {canEdit && (
                                <td
                                  className="whitespace-nowrap px-4 py-3 text-end"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="inline-flex items-center gap-1">
                                    {editable && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => startEditingOperation(op)}
                                          title={t('common.edit')}
                                          className="rounded-lg p-1.5 text-slate-500 hover:bg-amber-500/15 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-400"
                                        >
                                          <Edit3 className="h-4 w-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setDeletingOp(op)}
                                          title={t('common.delete')}
                                          className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/15 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                            {isExpanded && (
                              <tr className="bg-slate-50/90 dark:bg-slate-900/70">
                                <td colSpan={canEdit ? 10 : 9} className="px-6 py-3.5">
                                  <div className="grid gap-3 md:grid-cols-2">
                                    <div className="space-y-1.5 text-xs">
                                      <div className="font-bold text-slate-700 dark:text-slate-200">
                                        {t('audit.findingsTitle')}
                                      </div>
                                      {audit.findings.length === 0 ? (
                                        <div className="text-emerald-700 dark:text-emerald-400">
                                          {t('audit.noFindings')}
                                        </div>
                                      ) : (
                                        audit.findings.map((f) => (
                                          <div
                                            key={f.id}
                                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-[#111827]"
                                          >
                                            {lang === 'ar' ? f.messageAr : f.messageEn}
                                          </div>
                                        ))
                                      )}
                                    </div>
                                    <div className="space-y-1.5 text-xs">
                                      <div className="font-bold text-slate-700 dark:text-slate-200">
                                        {t('audit.apiVsNwd')}
                                      </div>
                                      <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-[#111827]">
                                        <div>
                                          <div className="text-[10px] text-slate-500">
                                            {t('audit.recordedVsRecalc')}
                                          </div>
                                          <div className="font-mono-metric font-bold">
                                            {formatTonMiles(audit.recordedTonMiles, unitSystem)} /{' '}
                                            {formatTonMiles(audit.recalculatedTonMiles, unitSystem)}
                                          </div>
                                        </div>
                                        {audit.apiRp9bTonMiles !== undefined &&
                                          audit.nwdTonMiles !== undefined && (
                                            <div>
                                              <div className="text-[10px] text-slate-500">
                                                API RP 9B vs NWD
                                              </div>
                                              <div className="font-mono-metric font-bold">
                                                {formatTonMiles(audit.apiRp9bTonMiles, unitSystem)} vs{' '}
                                                {formatTonMiles(audit.nwdTonMiles, unitSystem)}
                                              </div>
                                            </div>
                                          )}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Card View */}
              <div className="space-y-3 md:hidden">
                {filteredTimeline.map((item) => {
                  const isExpanded = expandedId === item.id;
                  if (item.kind === 'slip_cut') {
                    const ev = item.slipCut;
                    const comp = item.compliance;
                    return (
                      <div
                        key={item.id}
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        className="cursor-pointer rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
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
                              {formatTimestamp(ev.timestamp, lang)} • {getTourLabel(lang, ev.tour)}
                            </div>
                          </div>
                          <div className="text-end text-xs font-bold">
                            {comp.timingStatus === 'late'
                              ? t('audit.late')
                              : comp.timingStatus === 'early'
                                ? t('audit.early')
                                : t('audit.onTime')}
                          </div>
                        </div>
                        <div className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                          {t('slipCut.slippedLength')}: {formatLength(ev.slippedLengthFt, unitSystem, 1)}
                          {ev.cutLengthFt > 0
                            ? ` · ${t('slipCut.cutLength')}: ${formatLength(ev.cutLengthFt, unitSystem, 1)}`
                            : ''}
                        </div>
                        {isExpanded && comp.findings.length > 0 && (
                          <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-700">
                            {comp.findings.map((f) => (
                              <div key={f.id}>{lang === 'ar' ? f.messageAr : f.messageEn}</div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const op = item.operation;
                  const audit = item.audit;
                  const editable = canModifyOperation(op);
                  return (
                    <div
                      key={op.id}
                      onClick={() => setExpandedId(isExpanded ? null : op.id)}
                      className="cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111827]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <span
                              className={`inline-block rounded-lg border px-2 py-0.5 text-[11px] font-bold ${OP_BADGE_CLASSES[op.operationType]}`}
                            >
                              {getOperationTypeLabel(lang, op.operationType)}
                            </span>
                            {op.calculationMethod === 'nwd' && (
                              <span className="inline-block rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                                NWD
                                {op.operationType === 'drilling' && (op.reamingCount ?? 0) > 0
                                  ? ` · Ream ×${op.reamingCount}`
                                  : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatTimestamp(op.timestamp, lang)} • {getTourLabel(lang, op.tour)}
                          </div>
                        </div>
                        <div className="text-end">
                          <div className="font-mono-metric text-base font-extrabold text-amber-600 dark:text-amber-400">
                            +{formatTonMiles(op.tonMiles, unitSystem)}
                          </div>
                          <div className="font-mono-metric text-[11px] text-slate-500 dark:text-slate-400">
                            Σ {formatTonMiles(op.cumulativeReelTonMiles, unitSystem)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">
                            {t('operations.depth')}:{' '}
                          </span>
                          <span className="font-mono-metric font-bold">
                            {formatLength(op.depthFromFt, unitSystem, 0)} →{' '}
                            {formatLength(op.depthToFt, unitSystem, 0)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">MW: </span>
                          <span className="font-mono-metric font-bold">
                            {formatMudWeight(op.mudWeightPpg, unitSystem)}
                          </span>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
                          {audit.findings.length === 0 ? (
                            <div className="text-emerald-700 dark:text-emerald-400">
                              {t('audit.noFindings')}
                            </div>
                          ) : (
                            audit.findings.map((f) => (
                              <div key={f.id}>{lang === 'ar' ? f.messageAr : f.messageEn}</div>
                            ))
                          )}
                          {audit.apiRp9bTonMiles !== undefined &&
                            audit.nwdTonMiles !== undefined && (
                              <div className="font-mono-metric text-slate-600 dark:text-slate-300">
                                API RP 9B: {formatTonMiles(audit.apiRp9bTonMiles, unitSystem)} | NWD:{' '}
                                {formatTonMiles(audit.nwdTonMiles, unitSystem)}
                              </div>
                            )}
                        </div>
                      )}

                      {op.notes && (
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{op.notes}</p>
                      )}

                      <div
                        className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>{op.createdByName}</span>
                        {editable && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditingOperation(op)}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              {t('common.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingOp(op)}
                              className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 font-bold text-red-700 dark:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {t('common.delete')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* ─── TAB 2: SLIP & CUT HISTORY ─── */}
      {tab === 'slipCuts' && (
        <>
          {filteredSlipCuts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">
              {t('slipCut.emptyHistory')}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:block dark:border-slate-800 dark:bg-[#111827]">
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400">
                        <th className="px-4 py-3 text-start">{t('common.dateTime')}</th>
                        <th className="px-3 py-3 text-start">{t('common.tour')}</th>
                        <th className="px-3 py-3 text-start">{t('slipCut.action')}</th>
                        <th className="px-3 py-3 text-end">{t('slipCut.slippedLength')}</th>
                        <th className="px-3 py-3 text-end">{t('slipCut.cutLength')}</th>
                        <th className="px-3 py-3 text-end">{t('slipCut.tonMilesAtEvent')}</th>
                        <th className="px-3 py-3 text-end">{t('slipCut.avgTmPerFt')}</th>
                        <th className="px-3 py-3 text-end">{t('slipCut.remainingAfter')}</th>
                        <th className="px-3 py-3 text-start">{t('audit.status')}</th>
                        <th className="px-3 py-3 text-start">{t('operations.loggedBy')}</th>
                        {canDeleteSlipCut() && (
                          <th className="px-4 py-3 text-end">{t('common.actions')}</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredSlipCuts.map((ev) => (
                        <tr
                          key={ev.id}
                          className="transition hover:bg-slate-50/90 dark:hover:bg-slate-800/40"
                        >
                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {formatTimestamp(ev.timestamp, lang)}
                            </div>
                            {ev.notes && (
                              <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {ev.notes}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {getTourLabel(lang, ev.tour)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                ev.action === 'slip_and_cut'
                                  ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {ev.action === 'slip_and_cut' ? (
                                <Scissors className="h-3 w-3" />
                              ) : (
                                <ArrowDownToLine className="h-3 w-3" />
                              )}
                              {ev.action === 'slip_and_cut'
                                ? t('slipCut.action.slip_and_cut')
                                : t('slipCut.action.slip')}
                            </span>
                          </td>
                          <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-semibold">
                            {formatLength(ev.slippedLengthFt, unitSystem)}
                          </td>
                          <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold text-red-600 dark:text-red-400">
                            {ev.cutLengthFt > 0 ? formatLength(ev.cutLengthFt, unitSystem) : '—'}
                          </td>
                          <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-semibold">
                            {formatTonMiles(ev.tonMilesAtEvent, unitSystem)}
                          </td>
                          <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold text-emerald-600 dark:text-emerald-400">
                            {ev.averageTonMilesPerFtCut !== undefined
                              ? formatTonMilesPerLength(ev.averageTonMilesPerFtCut, unitSystem)
                              : '—'}
                          </td>
                          <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold">
                            {formatLength(ev.remainingLengthAfterFt, unitSystem)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            {(() => {
                              const comp: SlipCutComplianceResult | undefined =
                                auditResult?.slipCutCompliances[ev.id];
                              if (!comp) return '—';
                              if (comp.timingStatus === 'late') {
                                return (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-extrabold text-red-700 dark:text-red-300">
                                    {t('audit.late')} (+{comp.deltaTonMiles.toFixed(0)})
                                  </span>
                                );
                              }
                              if (comp.timingStatus === 'early') {
                                return (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                                    {t('audit.early')} ({comp.pctOfTarget.toFixed(0)}%)
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                  {t('audit.onTime')}
                                </span>
                              );
                            })()}
                          </td>
                          <td className="max-w-[130px] truncate px-3 py-3 text-slate-600 dark:text-slate-400">
                            {ev.createdByName}
                          </td>
                          {canDeleteSlipCut() && (
                            <td className="whitespace-nowrap px-4 py-3 text-end">
                              <button
                                type="button"
                                onClick={() => setDeletingSc(ev)}
                                title={t('common.delete')}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/15 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {filteredSlipCuts.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111827]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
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
                          {formatTimestamp(ev.timestamp, lang)} • {getTourLabel(lang, ev.tour)}
                        </div>
                      </div>
                      <div className="font-mono-metric text-end text-sm font-extrabold text-slate-900 dark:text-white">
                        {formatTonMiles(ev.tonMilesAtEvent, unitSystem)}
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
                      <div>
                        <span className="text-slate-500">{t('slipCut.slippedLength')}: </span>
                        <strong className="font-mono-metric">
                          {formatLength(ev.slippedLengthFt, unitSystem)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500">{t('slipCut.cutLength')}: </span>
                        <strong className="font-mono-metric text-red-600 dark:text-red-400">
                          {ev.cutLengthFt > 0 ? formatLength(ev.cutLengthFt, unitSystem) : '—'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-500">{t('slipCut.remainingAfter')}: </span>
                        <strong className="font-mono-metric">
                          {formatLength(ev.remainingLengthAfterFt, unitSystem)}
                        </strong>
                      </div>
                      {ev.averageTonMilesPerFtCut !== undefined && (
                        <div>
                          <span className="text-slate-500">{t('slipCut.avgTmPerFt')}: </span>
                          <strong className="font-mono-metric text-emerald-600 dark:text-emerald-400">
                            {formatTonMilesPerLength(ev.averageTonMilesPerFtCut, unitSystem)}
                          </strong>
                        </div>
                      )}
                    </div>

                    {ev.notes && (
                      <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{ev.notes}</p>
                    )}

                    <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-slate-800">
                      <span>{ev.createdByName}</span>
                      {canDeleteSlipCut() && (
                        <button
                          type="button"
                          onClick={() => setDeletingSc(ev)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 font-bold text-red-700 dark:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {/* Confirmation Modals */}
      <ConfirmModal
        open={Boolean(deletingOp)}
        title={t('common.delete')}
        message={t('operations.deleteConfirm')}
        loading={busyDelete}
        onConfirm={confirmDeleteOp}
        onCancel={() => setDeletingOp(null)}
      />

      <ConfirmModal
        open={Boolean(deletingSc)}
        title={t('common.delete')}
        message={t('slipCut.deleteEventConfirm')}
        loading={busyDelete}
        onConfirm={confirmDeleteSc}
        onCancel={() => setDeletingSc(null)}
      />
    </div>
  );
};
