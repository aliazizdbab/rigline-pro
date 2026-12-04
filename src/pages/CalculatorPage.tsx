import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Calculator,
  Check,
  Info,
  Layers,
  Minus,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_CASING_JOINT_LENGTH_FT,
  applyOperationToReel,
  calcBuoyancyFactor,
  calculateOperationTonMiles,
  formatNumber,
  formatPipeWeight,
  formatTonMiles,
  formatWeight,
  fromCanonical,
  getSlipCutStatus,
  getUnitLabel,
} from '../engine';
import { getOperationTypeLabel } from '../i18n';
import { deleteBhaPreset, generateId, saveBhaPreset, saveOperation } from '../services';
import type {
  BhaSection,
  BhaSectionType,
  CalculationMethod,
  NwdDrillingSystem,
  OperationInputMode,
  OperationType,
  TourType,
} from '../types/domain';
import { UnitNumberInput } from '../components/UnitNumberInput';
import { useApp } from '../context/AppContext';

const OPERATION_TYPES: OperationType[] = [
  'round_trip',
  'drilling',
  'coring',
  'casing',
  'short_trip',
  'jarring_fishing',
  'custom',
];

function toLocalDateTimeInput(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}T${pad(valid.getHours())}:${pad(valid.getMinutes())}`;
}

export const CalculatorPage: React.FC = () => {
  const {
    preferences,
    t,
    activeRig,
    activeReel,
    activeRigBhaPresets,
    syncCtx,
    canEdit,
    editingOperation,
    clearEditingOperation,
    setActivePage,
    notify,
  } = useApp();

  const unitSystem = preferences.unitSystem;
  const altUnitSystem = unitSystem === 'imperial' ? 'metric' : 'imperial';
  const lenUnit = getUnitLabel('length', unitSystem);
  const pipeWtUnit = getUnitLabel('pipeWeight', unitSystem);
  const wtUnit = getUnitLabel('weight', unitSystem);
  const mwUnit = getUnitLabel('mudWeight', unitSystem);
  const tmUnit = getUnitLabel('tonMiles', unitSystem);

  // Core operation parameters stored in canonical imperial numbers for lossless unit switching
  const [calculationMethod, setCalculationMethod] = useState<CalculationMethod>(
    () => preferences.calculationMethod ?? 'api_rp_9b',
  );
  const [operationType, setOperationType] = useState<OperationType>('round_trip');
  const [inputMode, setInputMode] = useState<OperationInputMode>('bha');
  const [isOneWay, setIsOneWay] = useState<boolean>(false);
  const [drillingFactor, setDrillingFactor] = useState<2 | 3>(3);
  const [nwdDrillingSystem, setNwdDrillingSystem] = useState<NwdDrillingSystem>('kelly');
  const [reamingCount, setReamingCount] = useState<number>(0);

  const [depthFromFt, setDepthFromFt] = useState<number>(0);
  const [depthToFt, setDepthToFt] = useState<number>(10_000);
  const [standLengthFt, setStandLengthFt] = useState<number>(93);
  const [mudWeightPpg, setMudWeightPpg] = useState<number>(10.5);
  const [useCustomBf, setUseCustomBf] = useState<boolean>(false);
  const [customBf, setCustomBf] = useState<number>(0.84);
  const [drillPipeWeightLbFt, setDrillPipeWeightLbFt] = useState<number>(19.5);
  const [travelingBlockWeightLbs, setTravelingBlockWeightLbs] = useState<number>(48_000);
  const [quickExcessBhaLbs, setQuickExcessBhaLbs] = useState<number>(25_000);

  // BHA Sections (canonical units)
  const [bhaSections, setBhaSections] = useState<BhaSection[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [savingPresetMode, setSavingPresetMode] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  // Cycles & Manual
  const [cycleCount, setCycleCount] = useState<number>(25);
  const [strokeLengthFt, setStrokeLengthFt] = useState<number>(30);
  const [hookLoadLbs, setHookLoadLbs] = useState<number>(220_000);
  const [manualTonMiles, setManualTonMiles] = useState<number>(15);

  // Log metadata
  const [wellName, setWellName] = useState<string>('');
  const [tour, setTour] = useState<TourType>(() => {
    const h = new Date().getHours();
    return h >= 6 && h < 18 ? 'day' : 'night';
  });
  const [dateTimeLocal, setDateTimeLocal] = useState<string>(() => toLocalDateTimeInput());
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const initializedRigIdRef = useRef<string | null>(null);

  // Populate from Editing Operation OR Active Rig defaults
  useEffect(() => {
    if (!editingOperation) {
      setCalculationMethod(preferences.calculationMethod ?? 'api_rp_9b');
    }
  }, [preferences.calculationMethod, editingOperation]);

  useEffect(() => {
    if (editingOperation) {
      const editMethod: CalculationMethod = editingOperation.calculationMethod ?? 'api_rp_9b';
      setCalculationMethod(editMethod);
      setOperationType(editingOperation.operationType);
      setInputMode(editingOperation.inputMode);
      setIsOneWay(Boolean(editingOperation.isOneWay));
      setDrillingFactor(editingOperation.drillingFactor === 2 ? 2 : 3);
      setNwdDrillingSystem(editingOperation.nwdDrillingSystem === 'top_drive' ? 'top_drive' : 'kelly');
      setReamingCount(editingOperation.reamingCount ?? 0);
      setDepthFromFt(editingOperation.depthFromFt);
      setDepthToFt(editingOperation.depthToFt);
      setStandLengthFt(editingOperation.standLengthFt);
      setMudWeightPpg(editingOperation.mudWeightPpg);
      const autoBf = calcBuoyancyFactor(editingOperation.mudWeightPpg, editMethod);
      const isOverridden = Math.abs(autoBf - editingOperation.buoyancyFactor) > 0.002;
      setUseCustomBf(isOverridden);
      setCustomBf(editingOperation.buoyancyFactor);
      setDrillPipeWeightLbFt(editingOperation.drillPipeWeightLbFt);
      setTravelingBlockWeightLbs(editingOperation.travelingBlockWeightLbs);
      setQuickExcessBhaLbs(editingOperation.excessBhaWeightLbs);
      setBhaSections(editingOperation.bhaSections ? structuredClone(editingOperation.bhaSections) : []);
      setCycleCount(editingOperation.cycleCount ?? 20);
      setStrokeLengthFt(editingOperation.strokeLengthFt ?? 30);
      setHookLoadLbs(editingOperation.hookLoadLbs ?? 200_000);
      setManualTonMiles(editingOperation.tonMiles);
      setWellName(editingOperation.wellName);
      setTour(editingOperation.tour);
      setDateTimeLocal(toLocalDateTimeInput(editingOperation.timestamp));
      setNotes(editingOperation.notes ?? '');
      return;
    }

    if (activeRig && initializedRigIdRef.current !== activeRig.id) {
      initializedRigIdRef.current = activeRig.id;
      setTravelingBlockWeightLbs(activeRig.travelingBlockWeightLbs);
      setStandLengthFt(activeRig.defaultStandLengthFt);
      setDrillingFactor(activeRig.defaultDrillingFactor);
      setWellName(activeRig.wellName);

      if (activeRigBhaPresets.length > 0) {
        const firstPreset = activeRigBhaPresets[0];
        setSelectedPresetId(firstPreset.id);
        setDrillPipeWeightLbFt(firstPreset.drillPipeWeightLbFt);
        setStandLengthFt(firstPreset.standLengthFt);
        setBhaSections(structuredClone(firstPreset.sections));
      }
    }
  }, [editingOperation, activeRig, activeRigBhaPresets]);

  // Handle Operation Type switch cleanly
  const handleSelectOperationType = (nextType: OperationType) => {
    setOperationType(nextType);
    if (nextType === 'jarring_fishing') {
      setInputMode('cycles');
    } else if (nextType === 'custom') {
      setInputMode('manual');
    } else {
      if (inputMode === 'cycles' || inputMode === 'manual') {
        setInputMode(nextType === 'casing' ? 'quick' : 'bha');
      }
      if (nextType === 'casing') {
        setStandLengthFt(DEFAULT_CASING_JOINT_LENGTH_FT);
        if (drillPipeWeightLbFt < 25) setDrillPipeWeightLbFt(47);
      } else if (activeRig && standLengthFt === DEFAULT_CASING_JOINT_LENGTH_FT) {
        setStandLengthFt(activeRig.defaultStandLengthFt);
      }
    }
  };

  // Load BHA Preset
  const handleLoadPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const found = activeRigBhaPresets.find((p) => p.id === presetId);
    if (!found) return;
    setDrillPipeWeightLbFt(found.drillPipeWeightLbFt);
    setStandLengthFt(found.standLengthFt);
    setBhaSections(structuredClone(found.sections));
    setInputMode('bha');
  };

  const handleSaveCurrentAsPreset = async () => {
    if (!activeRig || !newPresetName.trim()) return;
    try {
      const saved = await saveBhaPreset(syncCtx, {
        rigId: activeRig.id,
        name: newPresetName.trim(),
        drillPipeWeightLbFt,
        standLengthFt,
        sections: bhaSections,
      });
      setSelectedPresetId(saved.id);
      setNewPresetName('');
      setSavingPresetMode(false);
      notify(t('common.save'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDeleteSelectedPreset = async () => {
    if (!selectedPresetId) return;
    try {
      await deleteBhaPreset(syncCtx, selectedPresetId);
      setSelectedPresetId('');
      notify(t('common.delete'), 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const addBhaSection = () => {
    setBhaSections((prev) => [
      ...prev,
      {
        id: generateId('sec'),
        name: 'Drill Collar',
        type: 'drill_collar',
        lengthFt: 90,
        weightPerFtLbs: 90,
      },
    ]);
  };

  const updateBhaSection = (id: string, patch: Partial<BhaSection>) => {
    setBhaSections((prev) => prev.map((sec) => (sec.id === id ? { ...sec, ...patch } : sec)));
  };

  const removeBhaSection = (id: string) => {
    setBhaSections((prev) => prev.filter((sec) => sec.id !== id));
  };

  // Live API RP 9B / NWD Calculation
  const autoBuoyancyFactor = useMemo(
    () => calcBuoyancyFactor(mudWeightPpg, calculationMethod),
    [mudWeightPpg, calculationMethod],
  );

  const calcResult = useMemo(() => {
    return calculateOperationTonMiles({
      operationType,
      inputMode,
      calculationMethod,
      nwdDrillingSystem:
        calculationMethod === 'nwd' && operationType === 'drilling'
          ? nwdDrillingSystem
          : undefined,
      reamingCount:
        calculationMethod === 'nwd' && operationType === 'drilling' ? reamingCount : undefined,
      isOneWay: operationType === 'round_trip' || operationType === 'short_trip' ? isOneWay : false,
      depthFromFt:
        operationType === 'round_trip' || operationType === 'casing' ? 0 : depthFromFt,
      depthToFt,
      standLengthFt,
      mudWeightPpg,
      buoyancyFactorOverride: useCustomBf ? customBf : undefined,
      drillPipeWeightLbFt,
      travelingBlockWeightLbs,
      bhaSections: inputMode === 'bha' ? bhaSections : undefined,
      excessBhaWeightLbs: inputMode === 'quick' ? quickExcessBhaLbs : undefined,
      drillingFactor: operationType === 'drilling' ? drillingFactor : undefined,
      cycleCount,
      strokeLengthFt,
      hookLoadLbs,
      manualTonMiles,
    });
  }, [
    calculationMethod,
    nwdDrillingSystem,
    reamingCount,
    operationType,
    inputMode,
    isOneWay,
    depthFromFt,
    depthToFt,
    standLengthFt,
    mudWeightPpg,
    useCustomBf,
    customBf,
    drillPipeWeightLbFt,
    travelingBlockWeightLbs,
    bhaSections,
    quickExcessBhaLbs,
    drillingFactor,
    cycleCount,
    strokeLengthFt,
    hookLoadLbs,
    manualTonMiles,
  ]);

  // Live Slip/Cut Impact Preview
  const impactPreview = useMemo(() => {
    if (!activeReel || !activeRig) return null;
    const before = getSlipCutStatus(activeReel, activeRig.stringUpLengthFt);
    const deltaTm = editingOperation
      ? Math.max(0, calcResult.tonMiles - editingOperation.tonMiles)
      : calcResult.tonMiles;
    const projectedReel = applyOperationToReel(activeReel, deltaTm);
    const after = getSlipCutStatus(projectedReel, activeRig.stringUpLengthFt);
    return { before, after, projectedReel };
  }, [activeReel, activeRig, calcResult.tonMiles, editingOperation]);

  const handleSaveOperation = async () => {
    if (!activeRig || !activeReel) {
      notify(t('reel.noActiveReel'), 'warning');
      return;
    }
    if (!canEdit) {
      notify(t('validation.insufficientPermissions'), 'error');
      return;
    }

    setSaving(true);
    try {
      const isoTs = dateTimeLocal ? new Date(dateTimeLocal).toISOString() : new Date().toISOString();
      await saveOperation(syncCtx, {
        id: editingOperation?.id,
        createdByUid: editingOperation?.createdByUid,
        createdByName: editingOperation?.createdByName,
        rigId: activeRig.id,
        reelId: activeReel.id,
        wellName: wellName.trim() || activeRig.wellName || '—',
        timestamp: isoTs,
        tour,
        operationType,
        isOneWay:
          operationType === 'round_trip' || operationType === 'short_trip' ? isOneWay : undefined,
        inputMode,
        depthFromFt:
          operationType === 'round_trip' || operationType === 'casing' ? 0 : depthFromFt,
        depthToFt,
        standLengthFt,
        mudWeightPpg,
        buoyancyFactor: calcResult.buoyancyFactor,
        drillPipeWeightLbFt,
        buoyedPipeWeightLbFt: calcResult.buoyedPipeWeightLbFt,
        travelingBlockWeightLbs,
        excessBhaWeightLbs: calcResult.excessBhaWeightLbs,
        drillingFactor:
          operationType === 'drilling' && calculationMethod === 'api_rp_9b'
            ? drillingFactor
            : undefined,
        calculationMethod,
        nwdDrillingSystem:
          operationType === 'drilling' && calculationMethod === 'nwd'
            ? nwdDrillingSystem
            : undefined,
        reamingCount:
          operationType === 'drilling' && calculationMethod === 'nwd' ? reamingCount : undefined,
        bhaSections: inputMode === 'bha' ? bhaSections : undefined,
        cycleCount: inputMode === 'cycles' ? cycleCount : undefined,
        strokeLengthFt: inputMode === 'cycles' ? strokeLengthFt : undefined,
        hookLoadLbs: inputMode === 'cycles' ? hookLoadLbs : undefined,
        tonMiles: calcResult.tonMiles,
        notes: notes.trim() || undefined,
      });

      notify(
        `${editingOperation ? t('common.update') : t('operations.saveOperation')}: ${formatTonMiles(calcResult.tonMiles, unitSystem)}`,
        'success',
      );
      if (editingOperation) {
        clearEditingOperation();
        setActivePage('logbook');
      } else {
        setNotes('');
        setDateTimeLocal(toLocalDateTimeInput());
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const isDepthPairOp =
    operationType === 'drilling' ||
    operationType === 'coring' ||
    operationType === 'short_trip';
  const isSingleDepthOp = operationType === 'round_trip' || operationType === 'casing';
  const supportsBhaOrQuick = isDepthPairOp || isSingleDepthOp;

  const statusColorClass = (st: 'ok' | 'warning' | 'due') =>
    st === 'due'
      ? 'text-red-600 dark:text-red-400'
      : st === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
            {editingOperation ? t('operations.editOperation') : t('operations.calculatorTitle')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
            {t('operations.subtitle')}
          </p>
        </div>

        {editingOperation && (
          <button
            type="button"
            onClick={() => {
              clearEditingOperation();
              setActivePage('logbook');
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <X className="h-4 w-4" />
            {t('common.cancel')}
          </button>
        )}
      </div>

      {/* Calculation Method Switcher (API RP 9B vs NWD) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('operations.calculationMethod')}
            </div>
            {calculationMethod === 'nwd' && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {t('operations.method.nwdHint')}
              </p>
            )}
          </div>
          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-900">
            {(['api_rp_9b', 'nwd'] as const).map((m) => {
              const active = calculationMethod === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCalculationMethod(m)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {m === 'nwd' ? t('operations.method.nwd') : t('operations.method.api_rp_9b')}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Operation Type Selector Pills */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {t('operations.type')}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {OPERATION_TYPES.map((type) => {
            const active = operationType === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => handleSelectOperationType(type)}
                className={`rounded-xl border px-3 py-2.5 text-center text-xs font-bold transition ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 shadow-xs dark:text-amber-300'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {getOperationTypeLabel(preferences.language, type)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main 2-Column Layout: Inputs + Sticky Result Panel */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Input Form */}
        <div className="space-y-5 lg:col-span-7 xl:col-span-8">
          {/* Input Mode Switcher & Operation Options */}
          {supportsBhaOrQuick && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {t('operations.inputMode')}
                  </span>
                </div>
                <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-900">
                  {(['bha', 'quick'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setInputMode(m)}
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                        inputMode === m
                          ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m === 'bha' ? t('operations.mode.bha') : t('operations.mode.quick')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Operation-Specific Toggles (One-Way or Drilling Factor) */}
              {(operationType === 'round_trip' || operationType === 'short_trip') && (
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setIsOneWay(false)}
                    className={`rounded-xl border px-3.5 py-2.5 text-start text-xs font-bold transition ${
                      !isOneWay
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {t('operations.fullRoundTrip')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsOneWay(true)}
                    className={`rounded-xl border px-3.5 py-2.5 text-start text-xs font-bold transition ${
                      isOneWay
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {t('operations.oneWayTrip')}
                  </button>
                </div>
              )}

              {operationType === 'drilling' && calculationMethod === 'api_rp_9b' && (
                <div className="mt-4">
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('operations.drillingFactor')}
                  </label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {([3, 2] as const).map((kd) => (
                      <button
                        key={kd}
                        type="button"
                        onClick={() => setDrillingFactor(kd)}
                        className={`rounded-xl border px-3.5 py-2.5 text-start text-xs font-bold transition ${
                          drillingFactor === kd
                            ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                            : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                        }`}
                      >
                        {kd === 3 ? t('operations.drillingFactor3') : t('operations.drillingFactor2')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {operationType === 'drilling' && calculationMethod === 'nwd' && (
                <div className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('operations.nwdDrillingSystem')}
                    </label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(['kelly', 'top_drive'] as const).map((sys) => (
                        <button
                          key={sys}
                          type="button"
                          onClick={() => setNwdDrillingSystem(sys)}
                          className={`rounded-xl border px-3.5 py-2.5 text-start text-xs font-bold transition ${
                            nwdDrillingSystem === sys
                              ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                          }`}
                        >
                          {sys === 'kelly'
                            ? t('operations.nwdDrillingSystem.kelly')
                            : t('operations.nwdDrillingSystem.top_drive')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('operations.reamingCount')}
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setReamingCount((prev) => Math.max(0, prev - 1))}
                        aria-label="Decrease reaming count"
                        className="rounded-xl border border-slate-300 bg-slate-50 p-2.5 text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <UnitNumberInput
                        canonicalValue={reamingCount}
                        unitSystem={unitSystem}
                        decimals={1}
                        min={0}
                        step="1"
                        onCanonicalChange={(v) => setReamingCount(Math.max(0, v))}
                        className="font-mono-metric w-32 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-center text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setReamingCount((prev) => prev + 1)}
                        aria-label="Increase reaming count"
                        className="rounded-xl border border-slate-300 bg-slate-50 p-2.5 text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Engineering Parameters Grid */}
          {supportsBhaOrQuick && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="grid gap-4 sm:grid-cols-2">
                {isDepthPairOp && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('operations.depthFrom')} ({lenUnit})
                    </label>
                    <UnitNumberInput
                      canonicalValue={depthFromFt}
                      kind="length"
                      unitSystem={unitSystem}
                      decimals={1}
                      min={0}
                      onCanonicalChange={setDepthFromFt}
                      className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {operationType === 'casing'
                      ? t('operations.settingDepth')
                      : operationType === 'round_trip'
                        ? t('operations.depth')
                        : t('operations.depthTo')}{' '}
                    ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={depthToFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={1}
                    min={0}
                    onCanonicalChange={setDepthToFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {operationType === 'casing'
                      ? t('operations.casingWeight')
                      : t('operations.drillPipeWeight')}{' '}
                    ({pipeWtUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={drillPipeWeightLbFt}
                    kind="pipeWeight"
                    unitSystem={unitSystem}
                    decimals={2}
                    min={0}
                    onCanonicalChange={setDrillPipeWeightLbFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                {calculationMethod === 'api_rp_9b' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {operationType === 'casing'
                        ? t('operations.casingJointLength')
                        : t('operations.standLength')}{' '}
                      ({lenUnit})
                    </label>
                    <UnitNumberInput
                      canonicalValue={standLengthFt}
                      kind="length"
                      unitSystem={unitSystem}
                      decimals={1}
                      min={0}
                      onCanonicalChange={setStandLengthFt}
                      className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('operations.travelingBlockWeight')} ({wtUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={travelingBlockWeightLbs}
                    kind="weight"
                    unitSystem={unitSystem}
                    decimals={0}
                    min={0}
                    onCanonicalChange={setTravelingBlockWeightLbs}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                {/* Mud Weight + Live BF + Manual Override */}
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('operations.mudWeight')} ({mwUnit})
                    </label>
                    <span className="font-mono-metric text-[11px] font-bold text-sky-600 dark:text-sky-400">
                      BF = {autoBuoyancyFactor.toFixed(4)}
                    </span>
                  </div>
                  <UnitNumberInput
                    canonicalValue={mudWeightPpg}
                    kind="mudWeight"
                    unitSystem={unitSystem}
                    decimals={2}
                    step="0.01"
                    min={0}
                    onCanonicalChange={setMudWeightPpg}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <div className="mt-2 flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <input
                        type="checkbox"
                        checked={useCustomBf}
                        onChange={(e) => {
                          setUseCustomBf(e.target.checked);
                          if (e.target.checked) setCustomBf(Number(autoBuoyancyFactor.toFixed(4)));
                        }}
                        className="h-3.5 w-3.5 rounded accent-amber-500"
                      />
                      {t('operations.buoyancyFactorOverride')}
                    </label>
                    {useCustomBf && (
                      <UnitNumberInput
                        canonicalValue={customBf}
                        unitSystem={unitSystem}
                        decimals={4}
                        step="0.001"
                        min={0.01}
                        max={1.5}
                        onCanonicalChange={(v) => setCustomBf(Math.max(0.01, v))}
                        className="font-mono-metric w-24 rounded-lg border border-amber-500/60 bg-white px-2 py-1 text-xs font-bold text-slate-900 dark:bg-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                </div>

                {/* Quick Mode Direct C input */}
                {inputMode === 'quick' && (
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t('operations.excessBhaWeight')} ({wtUnit})
                    </label>
                    <UnitNumberInput
                      canonicalValue={quickExcessBhaLbs}
                      kind="weight"
                      unitSystem={unitSystem}
                      decimals={0}
                      onCanonicalChange={setQuickExcessBhaLbs}
                      className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Full BHA Builder Table & Presets */}
          {supportsBhaOrQuick && inputMode === 'bha' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {t('operations.bhaSections')}
                  </h2>
                </div>

                {/* BHA Presets Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={t('operations.selectBhaPreset')}
                    value={selectedPresetId}
                    onChange={(e) => handleLoadPreset(e.target.value)}
                    className="max-w-[210px] rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <option value="">{t('operations.noPreset')}</option>
                    {activeRigBhaPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>

                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSavingPresetMode((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Bookmark className="h-3.5 w-3.5 text-amber-500" />
                        {t('common.save')}
                      </button>
                      {selectedPresetId && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSelectedPreset()}
                          title={t('rig.deletePreset')}
                          className="rounded-xl border border-red-300 p-1.5 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Save New Preset Inline Row */}
              {savingPresetMode && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder={t('rig.presetName')}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveCurrentAsPreset()}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {t('common.save')}
                  </button>
                </div>
              )}

              {/* Sections List */}
              <div className="mt-4 space-y-2.5">
                {bhaSections.map((sec) => {
                  const usesTotalWt = sec.totalWeightLbs !== undefined;
                  return (
                    <div
                      key={sec.id}
                      className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-12 sm:items-end dark:border-slate-800 dark:bg-slate-900/60"
                    >
                      <div className="sm:col-span-4">
                        <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                          {t('operations.sectionName')}
                        </label>
                        <input
                          type="text"
                          value={sec.name}
                          onChange={(e) => updateBhaSection(sec.id, { name: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                          {t('operations.sectionType')}
                        </label>
                        <select
                          value={sec.type}
                          onChange={(e) => {
                            const nextType = e.target.value as BhaSectionType;
                            if (nextType === 'tool') {
                              updateBhaSection(sec.id, {
                                type: nextType,
                                totalWeightLbs:
                                  sec.totalWeightLbs ??
                                  Math.round(sec.lengthFt * (sec.weightPerFtLbs ?? 50)),
                                weightPerFtLbs: undefined,
                              });
                            } else {
                              updateBhaSection(sec.id, {
                                type: nextType,
                                weightPerFtLbs: sec.weightPerFtLbs ?? 50,
                                totalWeightLbs: undefined,
                              });
                            }
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="drill_collar">
                            {t('operations.sectionType.drill_collar')}
                          </option>
                          <option value="hwdp">{t('operations.sectionType.hwdp')}</option>
                          <option value="tool">{t('operations.sectionType.tool')}</option>
                          <option value="drill_pipe">
                            {t('operations.sectionType.drill_pipe')}
                          </option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                          {t('operations.sectionLength')} ({lenUnit})
                        </label>
                        <UnitNumberInput
                          canonicalValue={sec.lengthFt}
                          kind="length"
                          unitSystem={unitSystem}
                          decimals={1}
                          min={0}
                          onCanonicalChange={(v) => updateBhaSection(sec.id, { lengthFt: v })}
                          className="font-mono-metric w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                          {usesTotalWt
                            ? `${t('operations.sectionTotalWeight')} (${wtUnit})`
                            : `${t('operations.sectionWeightPerFt')} (${pipeWtUnit})`}
                        </label>
                        {usesTotalWt ? (
                          <UnitNumberInput
                            canonicalValue={sec.totalWeightLbs ?? 0}
                            kind="weight"
                            unitSystem={unitSystem}
                            decimals={0}
                            min={0}
                            onCanonicalChange={(v) =>
                              updateBhaSection(sec.id, { totalWeightLbs: v })
                            }
                            className="font-mono-metric w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        ) : (
                          <UnitNumberInput
                            canonicalValue={sec.weightPerFtLbs ?? 0}
                            kind="pipeWeight"
                            unitSystem={unitSystem}
                            decimals={1}
                            min={0}
                            onCanonicalChange={(v) =>
                              updateBhaSection(sec.id, { weightPerFtLbs: v })
                            }
                            className="font-mono-metric w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        )}
                      </div>

                      <div className="flex justify-end sm:col-span-1">
                        <button
                          type="button"
                          onClick={() => removeBhaSection(sec.id)}
                          aria-label="Remove section"
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={addBhaSection}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-dashed border-amber-500/60 bg-amber-500/5 px-3.5 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-500/15 dark:text-amber-300"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('operations.addSection')}
              </button>
            </div>
          )}

          {/* Cycles Mode (Jarring / Fishing) */}
          {operationType === 'jarring_fishing' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('operations.cycleCount')}
                  </label>
                  <UnitNumberInput
                    canonicalValue={cycleCount}
                    unitSystem={unitSystem}
                    decimals={0}
                    min={0}
                    step={1}
                    onCanonicalChange={setCycleCount}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('operations.strokeLength')} ({lenUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={strokeLengthFt}
                    kind="length"
                    unitSystem={unitSystem}
                    decimals={1}
                    min={0}
                    onCanonicalChange={setStrokeLengthFt}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('operations.hookLoad')} ({wtUnit})
                  </label>
                  <UnitNumberInput
                    canonicalValue={hookLoadLbs}
                    kind="weight"
                    unitSystem={unitSystem}
                    decimals={0}
                    min={0}
                    onCanonicalChange={setHookLoadLbs}
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Custom / Manual Mode */}
          {operationType === 'custom' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('operations.manualTonMiles')} ({tmUnit})
              </label>
              <UnitNumberInput
                canonicalValue={manualTonMiles}
                kind="tonMiles"
                unitSystem={unitSystem}
                decimals={2}
                min={0}
                onCanonicalChange={setManualTonMiles}
                className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-lg font-extrabold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
          )}

          {/* Formula Breakdown & Warnings */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Info className="h-4 w-4 text-sky-500" />
              {calculationMethod === 'nwd'
                ? t('operations.formulaBreakdownNwd')
                : t('operations.formulaBreakdown')}
            </div>
            <div
              dir="ltr"
              className="font-mono-metric mt-2.5 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
            >
              {calcResult.formulaBreakdown}
            </div>

            {calcResult.warnings.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {calcResult.warnings.map((w, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Sticky Engineering Result & Save Panel */}
        <div className="lg:col-span-5 xl:col-span-4">
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-20 dark:border-slate-700/80 dark:bg-[#111827]">
            {/* Big Ton-Miles Output */}
            <div className="rounded-2xl bg-gradient-to-br from-slate-900 to-slate-800 p-5 text-white dark:from-[#0B1120] dark:to-slate-900 dark:ring-1 dark:ring-amber-500/30">
              <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-amber-400">
                <span>{t('operations.calculatedResult')}</span>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md border border-amber-400/40 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-300">
                    {calculationMethod === 'nwd' ? 'NWD' : 'API RP 9B'}
                  </span>
                  <Calculator className="h-4 w-4" />
                </div>
              </div>
              <div className="font-mono-metric mt-2 text-4xl font-extrabold tracking-tight text-white">
                {formatTonMiles(calcResult.tonMiles, unitSystem)}
              </div>
              <div className="font-mono-metric mt-1 text-sm font-semibold text-slate-300">
                ≈ {formatTonMiles(calcResult.tonMiles, altUnitSystem)}
              </div>

              {/* Engineering Breakdown Pills */}
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 text-[11px]">
                <div>
                  <div className="text-slate-400">BF</div>
                  <div className="font-mono-metric font-bold text-sky-300">
                    {calcResult.buoyancyFactor.toFixed(4)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Wm</div>
                  <div className="font-mono-metric font-bold text-white">
                    {formatPipeWeight(calcResult.buoyedPipeWeightLbFt, unitSystem)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">C (BHA)</div>
                  <div className="font-mono-metric font-bold text-amber-300">
                    {formatWeight(calcResult.excessBhaWeightLbs, unitSystem)}
                  </div>
                </div>
              </div>
              {calculationMethod === 'nwd' &&
                operationType === 'drilling' &&
                calcResult.drillingTonMiles !== undefined && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-white/10 pt-2 text-[11px] text-slate-300">
                    <div>
                      <div className="text-slate-400">{t('operations.drillingWork')}</div>
                      <div className="font-mono-metric font-bold text-white">
                        {formatTonMiles(calcResult.drillingTonMiles, unitSystem)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">
                        {t('operations.reamingWork')} (×{reamingCount})
                      </div>
                      <div className="font-mono-metric font-bold text-amber-300">
                        {formatTonMiles(calcResult.reamingTonMiles ?? 0, unitSystem)}
                      </div>
                    </div>
                  </div>
                )}
              {(calcResult.rtAtStart !== undefined || calcResult.rtAtEnd !== undefined) && (
                <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2 text-[11px] text-slate-300">
                  {calcResult.rtAtStart !== undefined && (
                    <span className="font-mono-metric">
                      T_RT(D1): {formatNumber(fromCanonical(calcResult.rtAtStart, 'tonMiles', unitSystem), 2)}
                    </span>
                  )}
                  {calcResult.rtAtEnd !== undefined && (
                    <span className="font-mono-metric">
                      T_RT(D2): {formatNumber(fromCanonical(calcResult.rtAtEnd, 'tonMiles', unitSystem), 2)}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Live Slip & Cut Impact Preview */}
            {impactPreview && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900/70">
                <div className="mb-2 font-bold text-slate-700 dark:text-slate-200">
                  {t('operations.previewAfterOp')}
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t('operations.afterSlip')}
                    </span>
                    <span className="font-mono-metric font-bold">
                      <span className="text-slate-500">
                        {impactPreview.before.slipProgressPct.toFixed(0)}%
                      </span>{' '}
                      →{' '}
                      <span className={statusColorClass(impactPreview.after.slipStatus)}>
                        {impactPreview.after.slipProgressPct.toFixed(0)}%
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t('operations.afterCut')}
                    </span>
                    <span className="font-mono-metric font-bold">
                      <span className="text-slate-500">
                        {impactPreview.before.cutProgressPct.toFixed(0)}%
                      </span>{' '}
                      →{' '}
                      <span className={statusColorClass(impactPreview.after.cutStatus)}>
                        {impactPreview.after.cutProgressPct.toFixed(0)}%
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Metadata: Well, Tour, Timestamp, Notes */}
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('operations.wellName')}
                </label>
                <input
                  type="text"
                  value={wellName}
                  onChange={(e) => setWellName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['day', 'night'] as const).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => setTour(tr)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      tour === tr
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {tr === 'day' ? t('common.dayTour') : t('common.nightTour')}
                  </button>
                ))}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('common.dateTime')}
                </label>
                <input
                  type="datetime-local"
                  value={dateTimeLocal}
                  onChange={(e) => setDateTimeLocal(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('common.notes')} ({t('common.optional')})
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Bit run, shoe depth, hole condition..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={saving || !canEdit || !activeReel}
              onClick={() => void handleSaveOperation()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-extrabold text-white shadow-md shadow-amber-600/20 transition hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              <Save className="h-4 w-4" />
              {saving
                ? '...'
                : editingOperation
                  ? t('common.update')
                  : t('operations.saveOperation')}
            </button>

            {!canEdit && (
              <p className="text-center text-xs font-semibold text-sky-600 dark:text-sky-400">
                {t('common.readOnlyNotice')}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
