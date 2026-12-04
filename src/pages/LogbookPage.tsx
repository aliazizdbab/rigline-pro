import React, { useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  Calculator,
  ClipboardList,
  Edit3,
  Scissors,
  Search,
  Trash2,
} from 'lucide-react';
import {
  formatLength,
  formatMudWeight,
  formatTonMiles,
  formatTonMilesPerLength,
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

  const filteredOperations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeReelOperations.filter((op) => {
      if (typeFilter !== 'all' && op.operationType !== typeFilter) return false;
      if (tourFilter !== 'all' && op.tour !== tourFilter) return false;
      if (q) {
        const hay = `${op.wellName} ${op.createdByName} ${op.notes ?? ''} ${getOperationTypeLabel(lang, op.operationType)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeReelOperations, typeFilter, tourFilter, searchQuery, lang]);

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

      {/* ─── TAB 1: OPERATIONS LOG ─── */}
      {tab === 'operations' && (
        <>
          {filteredOperations.length === 0 ? (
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
                        <th className="px-3 py-3 text-start">{t('operations.mudWeight')}</th>
                        <th className="px-3 py-3 text-end">{t('operations.calculatedResult')}</th>
                        <th className="px-3 py-3 text-end">{t('operations.cumulative')}</th>
                        <th className="px-3 py-3 text-start">{t('operations.loggedBy')}</th>
                        {canEdit && <th className="px-4 py-3 text-end">{t('common.actions')}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredOperations.map((op) => {
                        const editable = canModifyOperation(op);
                        return (
                          <tr
                            key={op.id}
                            className="transition hover:bg-slate-50/90 dark:hover:bg-slate-800/40"
                          >
                            <td className="whitespace-nowrap px-4 py-3">
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {formatTimestamp(op.timestamp, lang)}
                              </div>
                              {op.notes && (
                                <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-slate-500 dark:text-slate-400">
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
                                    {op.operationType === 'drilling' && (op.reamingCount ?? 0) > 0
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
                            <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                              {formatMudWeight(op.mudWeightPpg, unitSystem)}
                            </td>
                            <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-extrabold text-amber-600 dark:text-amber-400">
                              +{formatTonMiles(op.tonMiles, unitSystem)}
                            </td>
                            <td className="font-mono-metric whitespace-nowrap px-3 py-3 text-end font-bold text-slate-900 dark:text-white">
                              {formatTonMiles(op.cumulativeReelTonMiles, unitSystem)}
                            </td>
                            <td className="max-w-[140px] truncate px-3 py-3 text-slate-600 dark:text-slate-400">
                              {op.createdByName}
                            </td>
                            {canEdit && (
                              <td className="whitespace-nowrap px-4 py-3 text-end">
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
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Card View */}
              <div className="space-y-3 md:hidden">
                {filteredOperations.map((op) => {
                  const editable = canModifyOperation(op);
                  return (
                    <div
                      key={op.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-[#111827]"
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

                      {op.notes && (
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{op.notes}</p>
                      )}

                      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800">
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
