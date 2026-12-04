import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  FileText,
  PenTool,
} from 'lucide-react';
import {
  formatLength,
  formatTonMiles,
  formatTonMilesPerLength,
  getSlipCutStatus,
  getWireRopeSpec,
} from '../engine';
import { exportExcelWorkbook, exportOfficialPdfReport } from '../services';
import type { Language, UnitSystem } from '../types/domain';
import { useApp } from '../context/AppContext';

export const ReportsPage: React.FC = () => {
  const {
    preferences,
    t,
    workspace,
    rigs,
    reels,
    operations,
    slipCuts,
    activeRig,
    activeReel,
    notify,
  } = useApp();

  const [selectedRigId, setSelectedRigId] = useState<string>('');
  const [selectedReelId, setSelectedReelId] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [reportLanguage, setReportLanguage] = useState<Language>(
    preferences.reportLanguage || preferences.language,
  );
  const [reportUnitSystem, setReportUnitSystem] = useState<UnitSystem>(preferences.unitSystem);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [companyName, setCompanyName] = useState<string>(
    workspace?.companyName || preferences.companyName || '',
  );

  const [includeCharts, setIncludeCharts] = useState(true);
  const [includeOperations, setIncludeOperations] = useState(true);
  const [includeSlipCuts, setIncludeSlipCuts] = useState(true);
  const [includeComplianceAudit, setIncludeComplianceAudit] = useState(true);
  const [includeSignatures, setIncludeSignatures] = useState(true);

  // Sign-off personnel reference names
  const [sigDriller, setSigDriller] = useState('');
  const [sigToolpusher, setSigToolpusher] = useState('');
  const [sigRigManager, setSigRigManager] = useState('');
  const [sigCompanyMan, setSigCompanyMan] = useState('');

  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Keep defaults synced with active rig/reel & company info
  useEffect(() => {
    if (!selectedRigId && activeRig) {
      setSelectedRigId(activeRig.id);
    }
  }, [activeRig, selectedRigId]);

  const rigReels = useMemo(
    () => reels.filter((r) => r.rigId === selectedRigId),
    [reels, selectedRigId],
  );

  useEffect(() => {
    if (rigReels.length === 0) {
      setSelectedReelId('');
      return;
    }
    if (!rigReels.some((r) => r.id === selectedReelId)) {
      if (activeReel && rigReels.some((r) => r.id === activeReel.id)) {
        setSelectedReelId(activeReel.id);
      } else {
        setSelectedReelId(rigReels[0].id);
      }
    }
  }, [rigReels, selectedReelId, activeReel]);

  useEffect(() => {
    setCompanyName(workspace?.companyName || preferences.companyName || '');
  }, [workspace?.companyName, preferences.companyName]);

  const selectedRig = rigs.find((r) => r.id === selectedRigId) ?? null;
  const selectedReel = rigReels.find((r) => r.id === selectedReelId) ?? null;
  const companyLogo = workspace?.companyLogoDataUrl || preferences.companyLogoDataUrl;

  // Filtered counts for live preview
  const previewStats = useMemo(() => {
    if (!selectedRig || !selectedReel) return null;
    const fromMs = dateFrom ? Date.parse(`${dateFrom}T00:00:00.000Z`) : null;
    const toMs = dateTo ? Date.parse(`${dateTo}T23:59:59.999Z`) : null;

    const matchDate = (ts: string) => {
      const ms = Date.parse(ts);
      if (fromMs !== null && Number.isFinite(fromMs) && ms < fromMs) return false;
      if (toMs !== null && Number.isFinite(toMs) && ms > toMs) return false;
      return true;
    };

    const filteredOps = operations.filter(
      (op) => op.reelId === selectedReel.id && matchDate(op.timestamp),
    );
    const filteredSc = slipCuts.filter(
      (ev) => ev.reelId === selectedReel.id && matchDate(ev.timestamp),
    );
    const status = getSlipCutStatus(selectedReel, selectedRig.stringUpLengthFt);
    const ropeSpec = getWireRopeSpec(selectedReel.ropeDiameterIn);

    return { filteredOps, filteredSc, status, ropeSpec };
  }, [selectedRig, selectedReel, operations, slipCuts, dateFrom, dateTo]);

  const handleExportPdf = async () => {
    if (!selectedRig || !selectedReel) return;
    setExportingPdf(true);
    try {
      const res = await exportOfficialPdfReport({
        workspace,
        rig: selectedRig,
        reel: selectedReel,
        operations,
        slipCuts,
        unitSystem: reportUnitSystem,
        language: reportLanguage,
        companyName: companyName.trim() || undefined,
        companyLogoDataUrl: companyLogo,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        includeCharts,
        includeOperations,
        includeSlipCuts,
        includeComplianceAudit,
        includeSignatures,
        signatures: {
          driller: sigDriller.trim() || undefined,
          toolpusher: sigToolpusher.trim() || undefined,
          rigManager: sigRigManager.trim() || undefined,
          companyMan: sigCompanyMan.trim() || undefined,
        },
        orientation,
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

  const handleExportExcel = async () => {
    if (!selectedRig || !selectedReel) return;
    setExportingExcel(true);
    try {
      const res = await exportExcelWorkbook({
        workspace,
        rig: selectedRig,
        reel: selectedReel,
        operations,
        slipCuts,
        unitSystem: reportUnitSystem,
        language: reportLanguage,
        companyName: companyName.trim() || undefined,
        companyLogoDataUrl: companyLogo,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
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
      setExportingExcel(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
          {t('reports.title')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
          {t('reports.subtitle')}
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Report Configuration */}
        <div className="space-y-5 lg:col-span-7">
          {/* Rig, Reel & Date Range */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('dashboard.selectRig')}
                </label>
                <select
                  value={selectedRigId}
                  onChange={(e) => setSelectedRigId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {rigs.map((rig) => (
                    <option key={rig.id} value={rig.id}>
                      {rig.name} ({rig.wellName || '—'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('reel.title')}
                </label>
                <select
                  value={selectedReelId}
                  onChange={(e) => setSelectedReelId(e.target.value)}
                  className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  {rigReels.map((rl) => (
                    <option key={rl.id} value={rl.id}>
                      {rl.serialNumber} — {rl.status === 'archived' ? t('common.archived') : t('common.active')}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Range */}
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Calendar className="h-3.5 w-3.5 text-amber-500" />
                  {t('reports.fromDate')}
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <Calendar className="h-3.5 w-3.5 text-amber-500" />
                    {t('reports.toDate')}
                  </label>
                  {(dateFrom || dateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className="text-[11px] font-bold text-amber-600 hover:underline dark:text-amber-400"
                    >
                      {t('reports.allDates')}
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Language, Unit System, Branding & Sections */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('reports.reportLanguage')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['en', 'ar'] as const).map((lng) => (
                    <button
                      key={lng}
                      type="button"
                      onClick={() => setReportLanguage(lng)}
                      className={`rounded-xl border py-2 text-xs font-bold ${
                        reportLanguage === lng
                          ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {lng === 'en' ? t('common.english') : t('common.arabic')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('reports.unitSystemLabel')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['imperial', 'metric'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setReportUnitSystem(u)}
                      className={`rounded-xl border py-2 text-xs font-bold ${
                        reportUnitSystem === u
                          ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {u === 'imperial' ? t('units.imperialShort') : t('units.metricShort')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  A4 Layout
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['portrait', 'landscape'] as const).map((ori) => (
                    <button
                      key={ori}
                      type="button"
                      onClick={() => setOrientation(ori)}
                      className={`rounded-xl border py-2 text-xs font-bold capitalize ${
                        orientation === ori
                          ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {ori}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Company Branding Preview */}
            <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-12 sm:items-center dark:border-slate-800">
              <div className="sm:col-span-8">
                <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Building2 className="h-3.5 w-3.5 text-amber-500" />
                  {t('team.companyName')}
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Operator / Drilling Contractor Name"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end sm:col-span-4">
                {companyLogo ? (
                  <img
                    src={companyLogo}
                    alt="Company logo preview"
                    className="h-12 max-w-[130px] rounded-xl border border-slate-200 bg-white object-contain p-1 dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-12 w-full items-center justify-center rounded-xl border border-dashed border-slate-300 text-[11px] text-slate-400 dark:border-slate-700">
                    {t('team.companyLogo')}
                  </div>
                )}
              </div>
            </div>

            {/* Sections Checkboxes */}
            <div className="grid gap-2.5 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
              {[
                {
                  checked: includeCharts,
                  set: setIncludeCharts,
                  label: t('reports.includeCharts'),
                },
                {
                  checked: includeOperations,
                  set: setIncludeOperations,
                  label: t('reports.includeOperations'),
                },
                {
                  checked: includeSlipCuts,
                  set: setIncludeSlipCuts,
                  label: t('reports.includeSlipCuts'),
                },
                {
                  checked: includeComplianceAudit,
                  set: setIncludeComplianceAudit,
                  label: t('reports.includeComplianceAudit'),
                },
                {
                  checked: includeSignatures,
                  set: setIncludeSignatures,
                  label: t('reports.includeSignatures'),
                },
              ].map((opt) => (
                <label
                  key={opt.label}
                  className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="h-4 w-4 rounded accent-amber-500"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Official Sign-Off Personnel Names */}
          {includeSignatures && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <PenTool className="h-3.5 w-3.5 text-amber-500" />
                {t('reports.signaturesSection')}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {t('reports.sigDriller')}
                  </label>
                  <input
                    type="text"
                    value={sigDriller}
                    onChange={(e) => setSigDriller(e.target.value)}
                    placeholder={t('reports.sigName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {t('reports.sigToolpusher')}
                  </label>
                  <input
                    type="text"
                    value={sigToolpusher}
                    onChange={(e) => setSigToolpusher(e.target.value)}
                    placeholder={t('reports.sigName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {t('reports.sigRigManager')}
                  </label>
                  <input
                    type="text"
                    value={sigRigManager}
                    onChange={(e) => setSigRigManager(e.target.value)}
                    placeholder={t('reports.sigName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {t('reports.sigCompanyMan')}
                  </label>
                  <input
                    type="text"
                    value={sigCompanyMan}
                    onChange={(e) => setSigCompanyMan(e.target.value)}
                    placeholder={t('reports.sigName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Live Report Summary Preview & Export Actions */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-20 dark:border-slate-700/80 dark:bg-[#111827]">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <FileText className="h-5 w-5 text-amber-500" />
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {t('reports.summarySection')}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('reports.standardRef')}
                </p>
              </div>
            </div>

            {selectedRig && selectedReel && previewStats ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/70">
                  <div className="font-extrabold text-slate-900 dark:text-white">
                    {companyName || 'RigLine Pro Operations'}
                  </div>
                  <div className="mt-1 text-slate-600 dark:text-slate-400">
                    {selectedRig.name} • {t('rig.wellName')}: {selectedRig.wellName || '—'}
                  </div>
                  <div className="font-mono-metric mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                    {selectedReel.serialNumber} • {previewStats.ropeSpec.label}{' '}
                    {selectedReel.grade}
                  </div>
                </div>

                {/* Live KPI Preview Grid */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      {t('dashboard.kpiTotalTonMiles')}
                    </div>
                    <div className="font-mono-metric mt-1 text-base font-extrabold text-slate-900 dark:text-white">
                      {formatTonMiles(selectedReel.totalTonMiles, reportUnitSystem)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      {t('dashboard.kpiUsableReserve')}
                    </div>
                    <div className="font-mono-metric mt-1 text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                      {formatLength(previewStats.status.reserveAfterStringUpFt, reportUnitSystem)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      {t('reports.operationsTableTitle')}
                    </div>
                    <div className="font-mono-metric mt-1 text-base font-extrabold text-sky-600 dark:text-sky-400">
                      {previewStats.filteredOps.length} rows
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                    <div className="text-[10px] font-bold uppercase text-slate-400">
                      {t('reports.slipCutsTableTitle')}
                    </div>
                    <div className="font-mono-metric mt-1 text-base font-extrabold text-amber-600 dark:text-amber-400">
                      {previewStats.filteredSc.length} rows
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                  <span className="text-slate-500">{t('dashboard.kpiEfficiency')}</span>
                  <span className="font-mono-metric font-bold text-slate-900 dark:text-white">
                    {previewStats.status.avgTonMilesPerFtCut > 0
                      ? formatTonMilesPerLength(
                          previewStats.status.avgTonMilesPerFtCut,
                          reportUnitSystem,
                        )
                      : '—'}
                  </span>
                </div>

                {includeSignatures && (sigDriller || sigToolpusher || sigRigManager || sigCompanyMan) && (
                  <div className="rounded-xl border border-slate-200 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
                    <div className="mb-1 flex items-center gap-1 font-bold text-slate-800 dark:text-slate-200">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      {t('reports.signaturesSection')}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {sigDriller && <div>• {t('reports.sigDriller')}: {sigDriller}</div>}
                      {sigToolpusher && <div>• {t('reports.sigToolpusher')}: {sigToolpusher}</div>}
                      {sigRigManager && <div>• {t('reports.sigRigManager')}: {sigRigManager}</div>}
                      {sigCompanyMan && <div>• {t('reports.sigCompanyMan')}: {sigCompanyMan}</div>}
                    </div>
                  </div>
                )}

                {/* Prominent Export Action Buttons */}
                <div className="space-y-2.5 pt-2">
                  <button
                    type="button"
                    disabled={exportingPdf}
                    onClick={() => void handleExportPdf()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-extrabold text-white shadow-md shadow-amber-600/20 transition hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                  >
                    <FileDown className="h-4 w-4" />
                    {exportingPdf ? t('reports.exporting') : t('reports.exportPdf')}
                  </button>

                  <button
                    type="button"
                    disabled={exportingExcel}
                    onClick={() => void handleExportExcel()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-600 px-4 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    {exportingExcel ? t('reports.exporting') : t('reports.exportExcel')}
                  </button>
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-slate-500">{t('rig.noRigs')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
