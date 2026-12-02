import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Edit3,
  Plus,
  Save,
  Scissors,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  API_SAFETY_FACTOR_POINTS,
  WIRE_ROPE_SPECS,
  buildApi9bSlipCutProgram,
  calcDesignFactor,
  calcDrumLapLengthFt,
  checkCutLengthDrumLap,
  formatBreakingStrength,
  formatDiameter,
  formatLength,
  formatTonMiles,
  formatTonMilesPerLength,
  formatWeight,
  getApi9bTonMilesPerFt,
  getRecommendedCutLength,
  getUnitLabel,
  getWireRopeSpec,
} from '../engine';
import {
  archiveReel,
  deleteReel,
  deleteRig,
  installNewReel,
  saveReel,
  saveRig,
  setActiveReel,
} from '../services';
import type { Reel, Rig, SlipCutProgram } from '../types/domain';
import { ConfirmModal } from '../components/ConfirmModal';
import { UnitNumberInput } from '../components/UnitNumberInput';
import { useApp } from '../context/AppContext';

export const RigsReelsPage: React.FC = () => {
  const {
    preferences,
    t,
    syncCtx,
    canEdit,
    canManageTeam,
    rigs,
    activeRig,
    selectActiveRig,
    activeRigReels,
    activeReel,
    selectActiveReel,
    openSlipCutModal,
    notify,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const lenUnit = getUnitLabel('length', unitSystem);
  const diaUnit = getUnitLabel('diameter', unitSystem);
  const wtUnit = getUnitLabel('weight', unitSystem);
  const tmUnit = getUnitLabel('tonMiles', unitSystem);

  // ── Rig Form Modal State ──
  const [rigModalOpen, setRigModalOpen] = useState(false);
  const [editingRig, setEditingRig] = useState<Rig | null>(null);
  const [rigName, setRigName] = useState('');
  const [wellName, setWellName] = useState('');
  const [contractorName, setContractorName] = useState('');
  const [derrickHeightFt, setDerrickHeightFt] = useState(142);
  const [drumDiameterIn, setDrumDiameterIn] = useState(28);
  const [travelingBlockWeightLbs, setTravelingBlockWeightLbs] = useState(48_000);
  const [stringUpLengthFt, setStringUpLengthFt] = useState(1_650);
  const [numberOfLines, setNumberOfLines] = useState(12);
  const [defaultStandLengthFt, setDefaultStandLengthFt] = useState(93);
  const [defaultDrillingFactor, setDefaultDrillingFactor] = useState<2 | 3>(3);
  const [savingRig, setSavingRig] = useState(false);

  // ── Install / Edit Reel Modal State ──
  const [reelModalOpen, setReelModalOpen] = useState(false);
  const [editingReel, setEditingReel] = useState<Reel | null>(null);
  const [reelSerial, setReelSerial] = useState('');
  const [reelManufacturer, setReelManufacturer] = useState('');
  const [reelDiameterIn, setReelDiameterIn] = useState(1.375);
  const [reelConstruction, setReelConstruction] = useState('6x19 S IWRC');
  const [reelGrade, setReelGrade] = useState('EIPS');
  const [reelInitialLengthFt, setReelInitialLengthFt] = useState(5_000);
  const [reelInstalledDate, setReelInstalledDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [reelNotes, setReelNotes] = useState('');
  const [savingReel, setSavingReel] = useState(false);

  // ── API RP 9B Slip & Cut Program Configurator State (bound to activeReel) ──
  const [progRopeDiameterIn, setProgRopeDiameterIn] = useState(1.375);
  const [progGrade, setProgGrade] = useState('EIPS');
  const [progDraft, setProgDraft] = useState<SlipCutProgram | null>(null);
  const [savingProgram, setSavingProgram] = useState(false);

  // Design Factor quick checker input
  const [designCheckHookLoadLbs, setDesignCheckHookLoadLbs] = useState(350_000);

  // Confirm delete modals
  const [rigToDelete, setRigToDelete] = useState<Rig | null>(null);
  const [reelToDelete, setReelToDelete] = useState<Reel | null>(null);
  const [reelToArchive, setReelToArchive] = useState<Reel | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (!activeReel) {
      setProgDraft(null);
      return;
    }
    setProgRopeDiameterIn(activeReel.ropeDiameterIn);
    setProgGrade(activeReel.grade || 'EIPS');
    setProgDraft({ ...activeReel.program });
  }, [activeReel]);

  // Open Rig Create/Edit Modal
  const openCreateRig = () => {
    setEditingRig(null);
    setRigName('');
    setWellName('');
    setContractorName('');
    setDerrickHeightFt(142);
    setDrumDiameterIn(28);
    setTravelingBlockWeightLbs(48_000);
    setStringUpLengthFt(1_650);
    setNumberOfLines(12);
    setDefaultStandLengthFt(93);
    setDefaultDrillingFactor(3);
    setRigModalOpen(true);
  };

  const openEditRig = (rig: Rig) => {
    setEditingRig(rig);
    setRigName(rig.name);
    setWellName(rig.wellName);
    setContractorName(rig.contractorName ?? '');
    setDerrickHeightFt(rig.derrickHeightFt);
    setDrumDiameterIn(rig.drumDiameterIn);
    setTravelingBlockWeightLbs(rig.travelingBlockWeightLbs);
    setStringUpLengthFt(rig.stringUpLengthFt);
    setNumberOfLines(rig.numberOfLines);
    setDefaultStandLengthFt(rig.defaultStandLengthFt);
    setDefaultDrillingFactor(rig.defaultDrillingFactor);
    setRigModalOpen(true);
  };

  const handleSaveRig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rigName.trim()) return;
    setSavingRig(true);
    try {
      const saved = await saveRig(syncCtx, {
        id: editingRig?.id,
        createdAt: editingRig?.createdAt,
        activeReelId: editingRig?.activeReelId,
        name: rigName.trim(),
        wellName: wellName.trim(),
        contractorName: contractorName.trim() || undefined,
        derrickHeightFt,
        drumDiameterIn,
        travelingBlockWeightLbs,
        stringUpLengthFt,
        numberOfLines,
        defaultStandLengthFt,
        defaultDrillingFactor,
      });
      selectActiveRig(saved.id);
      setRigModalOpen(false);
      notify(editingRig ? t('common.update') : t('rig.addRig'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingRig(false);
    }
  };

  // Open Install New Reel OR Edit Reel Modal
  const openInstallReel = () => {
    setEditingReel(null);
    setReelSerial(`RL-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900) + 100)}`);
    setReelManufacturer('Bridon-Bekaert');
    setReelDiameterIn(activeReel?.ropeDiameterIn ?? 1.375);
    setReelConstruction('6x19 S IWRC');
    setReelGrade('EIPS');
    setReelInitialLengthFt(5_000);
    setReelInstalledDate(new Date().toISOString().slice(0, 10));
    setReelNotes('');
    setReelModalOpen(true);
  };

  const openEditReel = (reel: Reel) => {
    setEditingReel(reel);
    setReelSerial(reel.serialNumber);
    setReelManufacturer(reel.manufacturer ?? '');
    setReelDiameterIn(reel.ropeDiameterIn);
    setReelConstruction(reel.construction);
    setReelGrade(reel.grade);
    setReelInitialLengthFt(reel.initialLengthFt);
    setReelInstalledDate(reel.installedDate);
    setReelNotes(reel.notes ?? '');
    setReelModalOpen(true);
  };

  const handleSaveReelModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRig || !reelSerial.trim()) return;
    setSavingReel(true);
    try {
      if (editingReel) {
        const updated = await saveReel(
          syncCtx,
          {
            ...editingReel,
            serialNumber: reelSerial.trim(),
            manufacturer: reelManufacturer.trim() || undefined,
            ropeDiameterIn: reelDiameterIn,
            construction: reelConstruction.trim() || '6x19 S IWRC',
            grade: reelGrade,
            initialLengthFt: reelInitialLengthFt,
            installedDate: reelInstalledDate,
            notes: reelNotes.trim() || undefined,
          },
          { recomputeFromLogs: editingReel.initialLengthFt !== reelInitialLengthFt },
        );
        selectActiveReel(updated.id);
        notify(t('common.update'), 'success');
      } else {
        const built = buildApi9bSlipCutProgram({
          ropeDiameterIn: reelDiameterIn,
          derrickHeightFt: activeRig.derrickHeightFt,
          drumDiameterIn: activeRig.drumDiameterIn,
          safetyFactor: 3.5,
          slipsBeforeCut: 4,
          grade: reelGrade,
        });
        const installed = await installNewReel(
          syncCtx,
          activeRig,
          {
            serialNumber: reelSerial.trim(),
            manufacturer: reelManufacturer.trim() || undefined,
            ropeDiameterIn: reelDiameterIn,
            construction: reelConstruction.trim() || '6x19 S IWRC',
            grade: reelGrade,
            initialLengthFt: reelInitialLengthFt,
            installedDate: reelInstalledDate,
            program: built.program,
            notes: reelNotes.trim() || undefined,
          },
          true,
        );
        selectActiveReel(installed.id);
        notify(t('reel.installNew'), 'success');
      }
      setReelModalOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingReel(false);
    }
  };

  // Live API RP 9B Engineering Insights for Configurator
  const apiConfigInsights = useMemo(() => {
    if (!activeRig || !progDraft) return null;
    const ropeSpec = getWireRopeSpec(progRopeDiameterIn);
    const serviceGoal = getApi9bTonMilesPerFt({
      ropeDiameterIn: progRopeDiameterIn,
      safetyFactor: progDraft.safetyFactor,
      derrickHeightFt: activeRig.derrickHeightFt,
      grade: progGrade,
    });
    const cutRec = getRecommendedCutLength({
      derrickHeightFt: activeRig.derrickHeightFt,
      drumDiameterIn: activeRig.drumDiameterIn,
      ropeDiameterIn: progRopeDiameterIn,
    });
    const currentCutLapCheck = checkCutLengthDrumLap({
      cutLengthFt: progDraft.cutLengthFt,
      drumDiameterIn: activeRig.drumDiameterIn,
      ropeDiameterIn: progRopeDiameterIn,
      minCutFt: cutRec.minCutFt,
      maxCutFt: cutRec.maxCutFt,
    });
    const drumLapFt = calcDrumLapLengthFt(activeRig.drumDiameterIn, progRopeDiameterIn);
    const breakingTons = progGrade.toUpperCase().includes('EEIPS')
      ? ropeSpec.breakingStrengthEeipsTons
      : ropeSpec.breakingStrengthEipsTons;
    const designFactor = calcDesignFactor({
      hookLoadLbs: designCheckHookLoadLbs,
      numberOfLines: activeRig.numberOfLines,
      ropeDiameterIn: progRopeDiameterIn,
      grade: progGrade,
    });

    return {
      ropeSpec,
      serviceGoal,
      cutRec,
      currentCutLapCheck,
      drumLapFt,
      breakingTons,
      designFactor,
    };
  }, [activeRig, progDraft, progRopeDiameterIn, progGrade, designCheckHookLoadLbs]);

  const handleApplyApiRecommendation = () => {
    if (!activeRig || !progDraft) return;
    const built = buildApi9bSlipCutProgram({
      ropeDiameterIn: progRopeDiameterIn,
      derrickHeightFt: activeRig.derrickHeightFt,
      drumDiameterIn: activeRig.drumDiameterIn,
      safetyFactor: progDraft.safetyFactor,
      slipsBeforeCut: progDraft.slipsBeforeCut || 4,
      warningThresholdPct: progDraft.warningThresholdPct || 80,
      minReserveLengthFt: progDraft.minReserveLengthFt || 350,
      grade: progGrade,
    });
    setProgDraft(built.program);
    notify(t('slipCut.applyApiRecommendation'), 'success');
  };

  const handleSaveProgram = async () => {
    if (!activeReel || !progDraft || !canManageTeam) return;
    setSavingProgram(true);
    try {
      await saveReel(syncCtx, {
        ...activeReel,
        ropeDiameterIn: progRopeDiameterIn,
        grade: progGrade,
        program: progDraft,
      });
      notify(t('common.save'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingProgram(false);
    }
  };

  const activeReelsList = activeRigReels.filter((r) => r.status === 'active');
  const archivedReelsList = activeRigReels.filter((r) => r.status === 'archived');

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {t('rig.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {t('rig.subtitle')}
          </p>
        </div>

        {canManageTeam && (
          <button
            type="button"
            onClick={openCreateRig}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            {t('rig.addRig')}
          </button>
        )}
      </div>

      {/* ─── SECTION 1: MULTI-RIG MANAGER ─── */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {t('dashboard.activeRig')} ({rigs.length})
        </h2>

        {rigs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827]">
            {t('rig.noRigs')}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rigs.map((rig) => {
              const isSelected = activeRig?.id === rig.id;
              return (
                <div
                  key={rig.id}
                  onClick={() => selectActiveRig(rig.id)}
                  className={`cursor-pointer rounded-2xl border p-4 transition ${
                    isSelected
                      ? 'border-amber-500 bg-amber-500/5 shadow-sm ring-1 ring-amber-500/30 dark:bg-amber-500/10'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-sm font-extrabold text-slate-900 dark:text-white">
                          {rig.name}
                        </h3>
                        {isSelected && (
                          <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                            {t('common.active')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {t('rig.wellName')}: <strong>{rig.wellName || '—'}</strong>
                        {rig.contractorName ? ` • ${rig.contractorName}` : ''}
                      </p>
                    </div>
                    {canManageTeam && (
                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openEditRig(rig)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-amber-600 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRigToDelete(rig)}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-[11px] dark:border-slate-800">
                    <div>
                      <div className="text-slate-400">{t('rig.derrickHeight')}</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {formatLength(rig.derrickHeightFt, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">{t('rig.drumDiameter')}</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {formatDiameter(rig.drumDiameterIn, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">{t('rig.numberOfLines')}</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {rig.numberOfLines} lines
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Block (M)</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {formatWeight(rig.travelingBlockWeightLbs, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">String-Up</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {formatLength(rig.stringUpLengthFt, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Stand / Kd</div>
                      <div className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                        {formatLength(rig.defaultStandLengthFt, unitSystem)} / {rig.defaultDrillingFactor}×
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ─── SECTION 2: REELS MANAGER FOR ACTIVE RIG ─── */}
      {activeRig && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              {t('reel.title')} — {activeRig.name}
            </h2>
            {canManageTeam && (
              <button
                type="button"
                onClick={openInstallReel}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3.5 py-2 text-xs font-extrabold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <Plus className="h-4 w-4" />
                {t('reel.installNew')}
              </button>
            )}
          </div>

          {activeRigReels.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827]">
              {t('reel.noActiveReel')}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Active Reels List */}
              <div className="space-y-3 lg:col-span-5">
                {activeReelsList.map((reel) => {
                  const selected = activeReel?.id === reel.id;
                  const spec = getWireRopeSpec(reel.ropeDiameterIn);
                  return (
                    <div
                      key={reel.id}
                      onClick={() => selectActiveReel(reel.id)}
                      className={`cursor-pointer rounded-2xl border p-4 transition ${
                        selected
                          ? 'border-amber-500 bg-white shadow-sm ring-1 ring-amber-500/30 dark:bg-[#111827]'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-metric text-sm font-extrabold text-slate-900 dark:text-white">
                              {reel.serialNumber}
                            </span>
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              {t('common.active')}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {spec.label} ({formatDiameter(reel.ropeDiameterIn, unitSystem)}) •{' '}
                            {reel.construction} • {reel.grade}
                          </div>
                        </div>

                        {canManageTeam && (
                          <div
                            className="flex items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => openEditReel(reel)}
                              title={t('reel.editReel')}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-amber-600 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setReelToArchive(reel)}
                              title={t('reel.archiveReel')}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-800"
                            >
                              <Archive className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setReelToDelete(reel)}
                              title={t('reel.deleteReel')}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                        <div>
                          <div className="text-[11px] text-slate-400">{t('reel.remainingLength')}</div>
                          <div className="font-mono-metric font-bold">
                            {formatLength(reel.remainingLengthFt, unitSystem)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">{t('reel.totalCut')}</div>
                          <div className="font-mono-metric font-bold text-red-600 dark:text-red-400">
                            {formatLength(reel.totalCutFt, unitSystem)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">{t('common.total')}</div>
                          <div className="font-mono-metric font-bold text-amber-600 dark:text-amber-400">
                            {formatTonMiles(reel.totalTonMiles, unitSystem)}
                          </div>
                        </div>
                      </div>

                      {canEdit && selected && (
                        <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openSlipCutModal('slip');
                            }}
                            className="flex-1 rounded-xl border border-amber-500/40 bg-amber-500/10 py-2 text-xs font-extrabold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
                          >
                            {t('slipCut.logSlip')}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openSlipCutModal('slip_and_cut');
                            }}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-600 py-2 text-xs font-extrabold text-white hover:bg-red-500"
                          >
                            <Scissors className="h-3.5 w-3.5" />
                            {t('slipCut.logSlipAndCut')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Archived Reels */}
                {archivedReelsList.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('reel.archivedReels')} ({archivedReelsList.length})
                    </h3>
                    {archivedReelsList.map((reel) => (
                      <div
                        key={reel.id}
                        onClick={() => selectActiveReel(reel.id)}
                        className={`cursor-pointer rounded-xl border p-3.5 text-xs transition ${
                          activeReel?.id === reel.id
                            ? 'border-sky-500 bg-sky-500/5'
                            : 'border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono-metric font-bold text-slate-800 dark:text-slate-200">
                              {reel.serialNumber}
                            </span>
                            <span className="ms-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                              {t('common.archived')}
                            </span>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {reel.installedDate} → {reel.retiredDate ?? '—'} •{' '}
                              {formatTonMiles(reel.totalTonMiles, unitSystem)}
                            </div>
                          </div>
                          {canManageTeam && (
                            <div
                              className="flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={async () => {
                                  await setActiveReel(syncCtx, activeRig, reel.id);
                                  selectActiveReel(reel.id);
                                  notify(t('reel.setAsActive'), 'success');
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                {t('reel.setAsActive')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setReelToDelete(reel)}
                                className="rounded-lg p-1.5 text-slate-400 hover:text-red-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ─── SECTION 3: INTERACTIVE API RP 9B SLIP & CUT PROGRAM CONFIGURATOR ─── */}
              {activeReel && progDraft && apiConfigInsights && (
                <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 text-amber-500" />
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {t('slipCut.programConfig')} — {activeReel.serialNumber}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('slipCut.subtitle')}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canManageTeam}
                      onClick={handleApplyApiRecommendation}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {t('slipCut.applyApiRecommendation')}
                    </button>
                  </div>

                  {/* Wire Rope Size, Grade & Safety Factor Controls */}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {t('reel.ropeDiameter')}
                      </label>
                      <select
                        value={progRopeDiameterIn}
                        disabled={!canManageTeam}
                        onChange={(e) => setProgRopeDiameterIn(Number.parseFloat(e.target.value))}
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        {WIRE_ROPE_SPECS.map((sp) => (
                          <option key={sp.diameterIn} value={sp.diameterIn}>
                            {sp.label} ({sp.nominalDiameterMm} mm)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {t('reel.grade')}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['EIPS', 'EEIPS'] as const).map((gr) => (
                          <button
                            key={gr}
                            type="button"
                            disabled={!canManageTeam}
                            onClick={() => setProgGrade(gr)}
                            className={`rounded-xl border py-2 text-xs font-bold transition ${
                              progGrade.toUpperCase() === gr
                                ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                            }`}
                          >
                            {gr}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {t('slipCut.safetyFactor')}
                      </label>
                      <select
                        value={progDraft.safetyFactor}
                        disabled={!canManageTeam}
                        onChange={(e) =>
                          setProgDraft({
                            ...progDraft,
                            safetyFactor: Number.parseFloat(e.target.value),
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        {API_SAFETY_FACTOR_POINTS.map((sf) => (
                          <option key={sf} value={sf}>
                            SF {sf.toFixed(1)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* API RP 9B Telemetry Cards */}
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900/70">
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        {t('slipCut.breakingStrength')}
                      </div>
                      <div className="font-mono-metric mt-0.5 text-sm font-extrabold text-slate-900 dark:text-white">
                        {formatBreakingStrength(apiConfigInsights.breakingTons, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        {t('slipCut.drumCircumference')}
                      </div>
                      <div className="font-mono-metric mt-0.5 text-sm font-extrabold text-sky-600 dark:text-sky-400">
                        {formatLength(apiConfigInsights.drumLapFt, unitSystem, 2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        {t('slipCut.apiRecommendation')}
                      </div>
                      <div className="font-mono-metric mt-0.5 text-sm font-extrabold text-amber-600 dark:text-amber-400">
                        {formatTonMilesPerLength(
                          apiConfigInsights.serviceGoal.tonMilesPerFt,
                          unitSystem,
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        {t('slipCut.cutLengthTarget')}
                      </div>
                      <div className="font-mono-metric mt-0.5 text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                        {formatLength(
                          apiConfigInsights.cutRec.recommendedCutLengthFt,
                          unitSystem,
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Drum-Lap Crossover Check Banner */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                      apiConfigInsights.currentCutLapCheck.isNearIntegerLap
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-950 dark:text-amber-200'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      {apiConfigInsights.currentCutLapCheck.isNearIntegerLap ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      )}
                      <span>
                        {apiConfigInsights.currentCutLapCheck.isNearIntegerLap
                          ? t('slipCut.drumLapWarning', {
                              laps: apiConfigInsights.currentCutLapCheck.laps.toFixed(2),
                              suggested: formatLength(
                                apiConfigInsights.currentCutLapCheck.suggestedCutLengthFt,
                                unitSystem,
                              ),
                            })
                          : t('slipCut.drumLapSafe', {
                              laps: apiConfigInsights.currentCutLapCheck.laps.toFixed(2),
                            })}
                      </span>
                    </div>

                    {apiConfigInsights.currentCutLapCheck.isNearIntegerLap && canManageTeam && (
                      <button
                        type="button"
                        onClick={() =>
                          setProgDraft({
                            ...progDraft,
                            cutLengthFt: apiConfigInsights.currentCutLapCheck.suggestedCutLengthFt,
                            useApiRecommendation: false,
                          })
                        }
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950"
                      >
                        {t('common.apply')}{' '}
                        {formatLength(
                          apiConfigInsights.currentCutLapCheck.suggestedCutLengthFt,
                          unitSystem,
                        )}
                      </button>
                    )}
                  </div>

                  {/* Manual Override Fields */}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.targetTonMilesPerSlip')} ({tmUnit})
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.targetTonMilesPerSlip}
                        kind="tonMiles"
                        unitSystem={unitSystem}
                        decimals={1}
                        min={0}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            targetTonMilesPerSlip: v,
                            useApiRecommendation: false,
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.slipLengthTarget')} ({lenUnit})
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.slipLengthFt}
                        kind="length"
                        unitSystem={unitSystem}
                        decimals={1}
                        min={0}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            slipLengthFt: v,
                            useApiRecommendation: false,
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.targetTonMilesPerCut')} ({tmUnit})
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.targetTonMilesPerCut}
                        kind="tonMiles"
                        unitSystem={unitSystem}
                        decimals={1}
                        min={0}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            targetTonMilesPerCut: v,
                            useApiRecommendation: false,
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.cutLengthTarget')} ({lenUnit})
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.cutLengthFt}
                        kind="length"
                        unitSystem={unitSystem}
                        decimals={1}
                        min={0}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            cutLengthFt: v,
                            useApiRecommendation: false,
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.slipsBeforeCut')}
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.slipsBeforeCut}
                        unitSystem={unitSystem}
                        decimals={0}
                        min={1}
                        max={20}
                        step={1}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            slipsBeforeCut: Math.max(1, Math.round(v)),
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        {t('slipCut.minReserveLength')} ({lenUnit})
                      </label>
                      <UnitNumberInput
                        canonicalValue={progDraft.minReserveLengthFt}
                        kind="length"
                        unitSystem={unitSystem}
                        decimals={0}
                        min={0}
                        disabled={!canManageTeam}
                        onCanonicalChange={(v) =>
                          setProgDraft({
                            ...progDraft,
                            minReserveLengthFt: v,
                          })
                        }
                        className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {/* Fast-Line Design Factor Mini-Checker */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                        <ShieldCheck className="h-4 w-4 text-sky-500" />
                        {t('slipCut.designFactorCalc')} ({activeRig.numberOfLines} lines)
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500">
                          {t('operations.hookLoad')} ({wtUnit}):
                        </span>
                        <UnitNumberInput
                          canonicalValue={designCheckHookLoadLbs}
                          kind="weight"
                          unitSystem={unitSystem}
                          decimals={0}
                          min={0}
                          onCanonicalChange={setDesignCheckHookLoadLbs}
                          className="font-mono-metric w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                      <div className="flex flex-wrap gap-4">
                        <span>
                          {t('slipCut.fastLineTension')}:{' '}
                          <strong className="font-mono-metric">
                            {formatWeight(apiConfigInsights.designFactor.fastLineTensionLbs, unitSystem)}
                          </strong>
                        </span>
                        <span>
                          {t('slipCut.reevingEfficiency')}:{' '}
                          <strong className="font-mono-metric">
                            {(apiConfigInsights.designFactor.reevingEfficiency * 100).toFixed(1)}%
                          </strong>
                        </span>
                      </div>
                      <span
                        className={`font-mono-metric rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                          apiConfigInsights.designFactor.meetsDrillingMin
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : apiConfigInsights.designFactor.meetsCasingMin
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        SF{' '}
                        {Number.isFinite(apiConfigInsights.designFactor.designFactor)
                          ? apiConfigInsights.designFactor.designFactor.toFixed(2)
                          : '∞'}
                      </span>
                    </div>
                  </div>

                  {canManageTeam && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={savingProgram}
                        onClick={() => void handleSaveProgram()}
                        className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
                      >
                        <Save className="h-4 w-4" />
                        {savingProgram ? '...' : t('common.save')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ─── RIG CREATE / EDIT MODAL ─── */}
      {rigModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111827]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingRig ? t('rig.editRig') : t('rig.addRig')}
              </h2>
              <button
                type="button"
                onClick={() => setRigModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRig} className="space-y-4 p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.name')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={rigName}
                    onChange={(e) => setRigName(e.target.value)}
                    placeholder="Rig 42"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.wellName')}
                  </label>
                  <input
                    type="text"
                    value={wellName}
                    onChange={(e) => setWellName(e.target.value)}
                    placeholder="RUM-108"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.contractorName')} ({t('common.optional')})
                  </label>
                  <input
                    type="text"
                    value={contractorName}
                    onChange={(e) => setContractorName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.derrickHeight')} ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={derrickHeightFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={1}
                    min={1}
                    onCanonicalChange={setDerrickHeightFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.drumDiameter')} ({diaUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={drumDiameterIn}
                    kind="diameter"
                    unitSystem={unitSystem}
                    decimals={2}
                    min={1}
                    onCanonicalChange={setDrumDiameterIn}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.travelingBlockWeight')} ({wtUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={travelingBlockWeightLbs}
                    kind="weight"
                    unitSystem={unitSystem}
                    decimals={0}
                    min={0}
                    onCanonicalChange={setTravelingBlockWeightLbs}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.stringUpLength')} ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={stringUpLengthFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={0}
                    min={0}
                    onCanonicalChange={setStringUpLengthFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.numberOfLines')}
                  </label>
                  <UnitNumberInput
                    canonicalValue={numberOfLines}
                    unitSystem={unitSystem}
                    decimals={0}
                    min={2}
                    max={24}
                    step={2}
                    onCanonicalChange={(v) => setNumberOfLines(Math.max(2, Math.round(v)))}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.defaultStandLength')} ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={defaultStandLengthFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={1}
                    min={1}
                    onCanonicalChange={setDefaultStandLengthFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('rig.defaultDrillingFactor')}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {([3, 2] as const).map((kd) => (
                      <button
                        key={kd}
                        type="button"
                        onClick={() => setDefaultDrillingFactor(kd)}
                        className={`rounded-xl border py-2 text-xs font-bold ${
                          defaultDrillingFactor === kd
                            ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                        }`}
                      >
                        {kd === 3 ? t('operations.drillingFactor3') : t('operations.drillingFactor2')}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRigModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingRig}
                  className="rounded-xl bg-amber-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {savingRig ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── INSTALL / EDIT REEL MODAL ─── */}
      {reelModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-[#111827]">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingReel ? t('reel.editReel') : t('reel.installNew')}
              </h2>
              <button
                type="button"
                onClick={() => setReelModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveReelModal} className="space-y-4 p-6">
              {!editingReel && activeRig?.activeReelId && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-medium text-amber-900 dark:text-amber-200">
                  Installing a new reel will automatically archive the current active reel while
                  preserving all of its audit history.
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.serialNumber')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={reelSerial}
                    onChange={(e) => setReelSerial(e.target.value)}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.manufacturer')}
                  </label>
                  <input
                    type="text"
                    value={reelManufacturer}
                    onChange={(e) => setReelManufacturer(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.ropeDiameter')}
                  </label>
                  <select
                    value={reelDiameterIn}
                    onChange={(e) => setReelDiameterIn(Number.parseFloat(e.target.value))}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {WIRE_ROPE_SPECS.map((sp) => (
                      <option key={sp.diameterIn} value={sp.diameterIn}>
                        {sp.label} ({sp.nominalDiameterMm} mm)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.grade')}
                  </label>
                  <select
                    value={reelGrade}
                    onChange={(e) => setReelGrade(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="EIPS">EIPS</option>
                    <option value="EEIPS">EEIPS</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.construction')}
                  </label>
                  <input
                    type="text"
                    value={reelConstruction}
                    onChange={(e) => setReelConstruction(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.initialLength')} ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={reelInitialLengthFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={0}
                    min={1}
                    onCanonicalChange={setReelInitialLengthFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('reel.installedDate')}
                  </label>
                  <input
                    type="date"
                    value={reelInstalledDate}
                    onChange={(e) => setReelInstalledDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('common.notes')}
                  </label>
                  <textarea
                    rows={2}
                    value={reelNotes}
                    onChange={(e) => setReelNotes(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReelModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingReel}
                  className="rounded-xl bg-amber-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {savingReel ? '...' : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modals */}
      <ConfirmModal
        open={Boolean(rigToDelete)}
        title={t('rig.deleteRig')}
        message={t('rig.deleteRigConfirm', { name: rigToDelete?.name ?? '' })}
        loading={busyAction}
        onConfirm={async () => {
          if (!rigToDelete) return;
          setBusyAction(true);
          try {
            await deleteRig(syncCtx, rigToDelete.id);
            notify(t('rig.deleteRig'), 'info');
            setRigToDelete(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusyAction(false);
          }
        }}
        onCancel={() => setRigToDelete(null)}
      />

      <ConfirmModal
        open={Boolean(reelToArchive)}
        title={t('reel.archiveReel')}
        message={t('reel.archiveConfirm', { serial: reelToArchive?.serialNumber ?? '' })}
        destructive={false}
        loading={busyAction}
        onConfirm={async () => {
          if (!reelToArchive || !activeRig) return;
          setBusyAction(true);
          try {
            await archiveReel(syncCtx, activeRig, reelToArchive);
            notify(t('reel.archiveReel'), 'info');
            setReelToArchive(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusyAction(false);
          }
        }}
        onCancel={() => setReelToArchive(null)}
      />

      <ConfirmModal
        open={Boolean(reelToDelete)}
        title={t('reel.deleteReel')}
        message={t('reel.deleteConfirm', { serial: reelToDelete?.serialNumber ?? '' })}
        loading={busyAction}
        onConfirm={async () => {
          if (!reelToDelete) return;
          setBusyAction(true);
          try {
            await deleteReel(syncCtx, activeRig ?? undefined, reelToDelete.id);
            notify(t('reel.deleteReel'), 'info');
            setReelToDelete(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusyAction(false);
          }
        }}
        onCancel={() => setReelToDelete(null)}
      />
    </div>
  );
};
