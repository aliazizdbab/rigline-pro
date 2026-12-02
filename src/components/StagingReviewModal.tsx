import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  GitCompare,
  Layers,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { commitStagedBatch, rejectStagedBatch } from '../services';
import type { StagedBatch } from '../types/domain';
import { useApp } from '../context/AppContext';

export const StagingReviewModal: React.FC = () => {
  const {
    stagingModalOpen,
    stagingBatchId,
    closeStagingModal,
    stagedBatches,
    syncCtx,
    canEdit,
    t,
    notify,
  } = useApp();

  const [busyId, setBusyId] = useState<string | null>(null);

  const pendingBatches = useMemo<StagedBatch[]>(
    () => stagedBatches.filter((b) => b.status === 'pending_review'),
    [stagedBatches],
  );

  const activeBatch = useMemo<StagedBatch | null>(() => {
    if (pendingBatches.length === 0) return null;
    if (stagingBatchId) {
      return pendingBatches.find((b) => b.id === stagingBatchId) ?? pendingBatches[0];
    }
    return pendingBatches[0];
  }, [pendingBatches, stagingBatchId]);

  if (!stagingModalOpen) return null;

  const handleCommit = async (batch: StagedBatch) => {
    if (!canEdit) return;
    setBusyId(batch.id);
    try {
      await commitStagedBatch(syncCtx, batch);
      notify(t('agent.batchCommitted'), 'success');
      if (pendingBatches.length <= 1) {
        closeStagingModal();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (batch: StagedBatch) => {
    if (!canEdit) return;
    setBusyId(batch.id);
    try {
      await rejectStagedBatch(syncCtx, batch);
      notify(t('agent.batchRejected'), 'info');
      if (pendingBatches.length <= 1) {
        closeStagingModal();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
        onClick={closeStagingModal}
      />
      <div className="relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#0F172A]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                {t('agent.stagingTitle')}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pendingBatches.length > 0
                  ? t('agent.pendingBadge', { count: pendingBatches.length })
                  : t('agent.noPendingBatches')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeStagingModal}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {!activeBatch ? (
            <div className="rounded-2xl border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              {t('agent.noPendingBatches')}
            </div>
          ) : (
            <>
              {/* Batch Title & Meta */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {activeBatch.title}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {activeBatch.agentClient} • {activeBatch.createdAt.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-extrabold text-amber-700 dark:text-amber-300">
                    {activeBatch.operations.length} ops • {activeBatch.slipCuts.length} slip/cuts
                  </span>
                </div>

                {/* Summary KPIs */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
                    <div className="text-[10px] font-bold uppercase text-slate-500">
                      {t('agent.filesProcessed')}
                    </div>
                    <div className="mt-1 font-mono-metric text-lg font-extrabold text-slate-900 dark:text-white">
                      {activeBatch.fileCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
                    <div className="text-[10px] font-bold uppercase text-slate-500">
                      {t('agent.skippedDuplicates')}
                    </div>
                    <div className="mt-1 font-mono-metric text-lg font-extrabold text-sky-600 dark:text-sky-400">
                      {activeBatch.skippedDuplicates}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
                    <div className="text-[10px] font-bold uppercase text-slate-500">
                      Staged Ops
                    </div>
                    <div className="mt-1 font-mono-metric text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                      +{activeBatch.operations.length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
                    <div className="text-[10px] font-bold uppercase text-slate-500">
                      Slip & Cut
                    </div>
                    <div className="mt-1 font-mono-metric text-lg font-extrabold text-amber-600 dark:text-amber-400">
                      +{activeBatch.slipCuts.length}
                    </div>
                  </div>
                </div>
              </div>

              {/* Before vs After Impact */}
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  <GitCompare className="h-4 w-4 text-amber-500" />
                  {t('agent.beforeAfter')}
                </div>
                <div className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <div className="text-slate-500">Cumulative Ton-Miles</div>
                    <div className="mt-1 font-mono-metric font-bold text-slate-900 dark:text-white">
                      {activeBatch.beforeStats.totalTonMiles.toFixed(1)} →{' '}
                      <span className="text-amber-500">
                        {activeBatch.afterStats.totalTonMiles.toFixed(1)}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <div className="text-slate-500">Remaining Rope (ft)</div>
                    <div className="mt-1 font-mono-metric font-bold text-slate-900 dark:text-white">
                      {activeBatch.beforeStats.remainingLengthFt.toFixed(0)} →{' '}
                      <span className="text-emerald-500">
                        {activeBatch.afterStats.remainingLengthFt.toFixed(0)}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <div className="text-slate-500">Cut Progress</div>
                    <div className="mt-1 font-mono-metric font-bold text-slate-900 dark:text-white">
                      {activeBatch.beforeStats.cutProgressPct.toFixed(0)}% →{' '}
                      <span className="text-sky-500">
                        {activeBatch.afterStats.cutProgressPct.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* API RP 9B Reconciliation Findings */}
              {activeBatch.issues.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
                  <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    {t('agent.anomaliesTitle')} ({activeBatch.issues.length})
                  </div>
                  <div className="max-h-48 space-y-2 overflow-y-auto">
                    {activeBatch.issues.slice(0, 40).map((issue, idx) => (
                      <div
                        key={`${issue.code}_${idx}`}
                        className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div>
                          <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {issue.code}
                          </span>
                          <span className="text-slate-700 dark:text-slate-200">{issue.message}</span>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            issue.severity === 'error'
                              ? 'bg-red-500/15 text-red-500'
                              : issue.severity === 'warning'
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-sky-500/15 text-sky-500'
                          }`}
                        >
                          {issue.severity}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Preview Table of Staged Records */}
              {activeBatch.operations.length > 0 && (
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    <FileSpreadsheet className="h-4 w-4 text-sky-500" />
                    Preview Operations (First {Math.min(12, activeBatch.operations.length)})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 dark:border-slate-800">
                          <th className="py-2 pr-3">Date</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Depth</th>
                          <th className="py-2 pr-3">TM</th>
                          <th className="py-2">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {activeBatch.operations.slice(0, 12).map((op) => (
                          <tr key={op.id}>
                            <td className="py-2 pr-3 font-mono text-[11px]">{op.timestamp.slice(0, 10)}</td>
                            <td className="py-2 pr-3 font-semibold">{op.operationType}</td>
                            <td className="py-2 pr-3 font-mono-metric">
                              {op.depthFromFt}–{op.depthToFt}
                            </td>
                            <td className="py-2 pr-3 font-mono-metric font-bold text-amber-600 dark:text-amber-400">
                              {op.tonMiles.toFixed(2)}
                            </td>
                            <td className="py-2 truncate max-w-[160px] text-slate-500">{op.sourceFile || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        {activeBatch && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span>1-click rollback snapshot created on commit</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={!canEdit || busyId === activeBatch.id}
                onClick={() => void handleReject(activeBatch)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-bold text-red-600 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('agent.rejectBatch')}
              </button>
              <button
                type="button"
                disabled={!canEdit || busyId === activeBatch.id}
                onClick={() => void handleCommit(activeBatch)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-5 py-2 text-xs font-extrabold text-slate-950 shadow-sm hover:bg-amber-400 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {t('agent.approveCommit')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
