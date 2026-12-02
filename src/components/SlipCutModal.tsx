import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, Scissors, X } from 'lucide-react';
import {
  formatLength,
  formatTonMiles,
  formatTonMilesPerLength,
  fromCanonical,
  getUnitLabel,
  toCanonical,
} from '../engine';
import { saveSlipCutEvent } from '../services';
import type { SlipCutAction, TourType } from '../types/domain';
import { useApp } from '../context/AppContext';

function toLocalDateTimeInput(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const SlipCutModal: React.FC = () => {
  const {
    slipCutModalOpen,
    slipCutModalDefaultAction,
    closeSlipCutModal,
    activeRig,
    activeReel,
    preferences,
    syncCtx,
    canEdit,
    t,
    notify,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const lenUnit = getUnitLabel('length', unitSystem);

  const [action, setAction] = useState<SlipCutAction>('slip');
  const [slippedInput, setSlippedInput] = useState<string>('26');
  const [cutInput, setCutInput] = useState<string>('105');
  const [tour, setTour] = useState<TourType>('day');
  const [dateTimeLocal, setDateTimeLocal] = useState<string>(toLocalDateTimeInput());
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slipCutModalOpen || !activeReel) return;
    setAction(slipCutModalDefaultAction);
    const defaultSlipDisplay = fromCanonical(
      activeReel.program.slipLengthFt || 25,
      'length',
      unitSystem,
    );
    const defaultCutDisplay = fromCanonical(
      activeReel.program.cutLengthFt || 100,
      'length',
      unitSystem,
    );
    setSlippedInput(defaultSlipDisplay.toFixed(unitSystem === 'metric' ? 1 : 0));
    setCutInput(defaultCutDisplay.toFixed(unitSystem === 'metric' ? 1 : 0));
    const hour = new Date().getHours();
    setTour(hour >= 6 && hour < 18 ? 'day' : 'night');
    setDateTimeLocal(toLocalDateTimeInput());
    setNotes('');
    setError(null);
  }, [slipCutModalOpen, slipCutModalDefaultAction, activeReel, unitSystem]);

  const parsedSlippedFt = useMemo(() => {
    const num = Number.parseFloat(slippedInput);
    return Number.isFinite(num) && num >= 0 ? toCanonical(num, 'length', unitSystem) : 0;
  }, [slippedInput, unitSystem]);

  const parsedCutFt = useMemo(() => {
    if (action !== 'slip_and_cut') return 0;
    const num = Number.parseFloat(cutInput);
    return Number.isFinite(num) && num >= 0 ? toCanonical(num, 'length', unitSystem) : 0;
  }, [action, cutInput, unitSystem]);

  if (!slipCutModalOpen || !activeRig || !activeReel) return null;

  const remainingAfterFt =
    action === 'slip_and_cut'
      ? Math.max(0, activeReel.remainingLengthFt - parsedCutFt)
      : activeReel.remainingLengthFt;
  const cutExceedsRemaining =
    action === 'slip_and_cut' && parsedCutFt > activeReel.remainingLengthFt + 0.01;
  const projectedTmPerFt =
    action === 'slip_and_cut' && parsedCutFt > 0
      ? activeReel.tonMilesSinceLastCut / parsedCutFt
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) {
      setError(t('validation.insufficientPermissions'));
      return;
    }
    if (parsedSlippedFt <= 0 && action === 'slip') {
      setError(t('validation.mustBePositive'));
      return;
    }
    if (action === 'slip_and_cut' && parsedCutFt <= 0) {
      setError(t('validation.mustBePositive'));
      return;
    }
    if (cutExceedsRemaining) {
      setError(t('validation.cutExceedsRemaining'));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const isoTs = dateTimeLocal ? new Date(dateTimeLocal).toISOString() : new Date().toISOString();
      await saveSlipCutEvent(syncCtx, {
        rigId: activeRig.id,
        reelId: activeReel.id,
        timestamp: isoTs,
        tour,
        action,
        slippedLengthFt: parsedSlippedFt,
        cutLengthFt: parsedCutFt,
        notes: notes.trim() || undefined,
      });
      notify(
        action === 'slip_and_cut' ? t('slipCut.logSlipAndCut') : t('slipCut.logSlip'),
        'success',
      );
      closeSlipCutModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111827]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
              {action === 'slip_and_cut' ? t('slipCut.logSlipAndCut') : t('slipCut.logSlip')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeRig.name} • {activeReel.serialNumber}
            </p>
          </div>
          <button
            type="button"
            onClick={closeSlipCutModal}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {/* Action Type Toggle */}
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('slipCut.action')}
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setAction('slip')}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-bold transition ${
                  action === 'slip'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
                }`}
              >
                <ArrowDownToLine className="h-4 w-4" />
                {t('slipCut.action.slip')}
              </button>
              <button
                type="button"
                onClick={() => setAction('slip_and_cut')}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-bold transition ${
                  action === 'slip_and_cut'
                    ? 'border-red-500 bg-red-500/15 text-red-700 dark:text-red-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
                }`}
              >
                <Scissors className="h-4 w-4" />
                {t('slipCut.action.slip_and_cut')}
              </button>
            </div>
          </div>

          {/* Lengths */}
          <div className={`grid gap-3 ${action === 'slip_and_cut' ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('slipCut.slippedLength')} ({lenUnit})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={slippedInput}
                onChange={(e) => setSlippedInput(e.target.value)}
                required
                className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            {action === 'slip_and_cut' && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('slipCut.cutLength')} ({lenUnit})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={cutInput}
                  onChange={(e) => setCutInput(e.target.value)}
                  required
                  className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Date/Time & Tour */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('common.dateTime')}
              </label>
              <input
                type="datetime-local"
                value={dateTimeLocal}
                onChange={(e) => setDateTimeLocal(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('common.tour')}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['day', 'night'] as const).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => setTour(tr)}
                    className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                      tour === tr
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {tr === 'day' ? t('common.dayTour') : t('common.nightTour')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Live Impact Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/70">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {t('dashboard.kpiSinceLastSlip')}
                </div>
                <div className="font-mono-metric mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                  {formatTonMiles(activeReel.tonMilesSinceLastSlip, unitSystem)} → 0
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">
                  {t('slipCut.remainingAfter')}
                </div>
                <div className="font-mono-metric mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                  {formatLength(remainingAfterFt, unitSystem)}
                </div>
              </div>
              {action === 'slip_and_cut' && (
                <>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {t('dashboard.kpiSinceLastCut')}
                    </div>
                    <div className="font-mono-metric mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                      {formatTonMiles(activeReel.tonMilesSinceLastCut, unitSystem)} → 0
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {t('slipCut.avgTmPerFt')}
                    </div>
                    <div className="font-mono-metric mt-0.5 text-sm font-bold text-amber-600 dark:text-amber-400">
                      {projectedTmPerFt !== null
                        ? formatTonMilesPerLength(projectedTmPerFt, unitSystem)
                        : '—'}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('common.notes')} ({t('common.optional')})
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                action === 'slip_and_cut'
                  ? 'e.g., Inspected dead-line anchor & drum flange crossover...'
                  : 'e.g., Routine slip after bit trip...'
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700 dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={closeSlipCutModal}
              disabled={saving}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !canEdit || cutExceedsRemaining}
              className={`rounded-xl px-5 py-2.5 text-sm font-bold text-white shadow-sm transition disabled:opacity-50 ${
                action === 'slip_and_cut'
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-amber-600 hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400'
              }`}
            >
              {saving ? '...' : t('common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
