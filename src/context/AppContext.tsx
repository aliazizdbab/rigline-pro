import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getSlipCutStatus, type SlipCutStatus } from '../engine';
import {
  applyDocumentDirection,
  t as translate,
  type TranslationKey,
  type TranslationVars,
} from '../i18n';
import {
  APP_VERSION,
  DEFAULT_PREFERENCES,
  LOCAL_GUEST_WORKSPACE_ID,
  canEditWorkspaceData,
  canManageWorkspaceTeam,
  checkForUpdates,
  dispatchWebhookNotification,
  downloadUpdate,
  evaluateAlertRules,
  getCurrentAppVersion,
  getDesktopBridge,
  getRuntimePlatform,
  getUserRoleInWorkspace,
  installDownloadedWindowsUpdate,
  loadCloudUserPreferences,
  localStore,
  migrateLocalGuestToCloud,
  notifyLocalStoreChanged,
  onAuthChange,
  openAndroidUnknownSourcesSettings,
  resolveGoogleRedirectResult,
  retryInstallDownloadedApk,
  saveAlertEvent,
  saveAlertRule,
  saveCloudUserPreferences,
  sendOsNotification,
  subscribeDesktopUpdaterEvents,
  subscribeWorkspaceData,
  subscribeWorkspaces,
  type AuthUser,
  type MigrationResult,
  type RuntimePlatform,
  type SyncContext,
  type SyncMetadata,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
  type WorkspaceMode,
} from '../services';
import type {
  AgentAuditEntry,
  AlertEvent,
  AlertRule,
  AppPreferences,
  BhaPreset,
  OperationEntry,
  Reel,
  Rig,
  SlipCutAction,
  SlipCutEvent,
  StagedBatch,
  WebhookConfig,
  Workspace,
  WorkspaceRole,
} from '../types/domain';
import { ToastContainer, type ToastItem, type ToastVariant } from '../components/Toast';

export type PageId =
  | 'dashboard'
  | 'calculator'
  | 'logbook'
  | 'rigsReels'
  | 'reports'
  | 'fleet'
  | 'smartImport'
  | 'alerts'
  | 'team'
  | 'settings';

export type UpdateDownloadState =
  | 'idle'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'needs_permission'
  | 'error';

export interface LocalGuestSummary {
  hasData: boolean;
  rigsCount: number;
  reelsCount: number;
  operationsCount: number;
  slipCutsCount: number;
}

interface AppContextValue {
  // Navigation & Global Modals
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  editingOperation: OperationEntry | null;
  startEditingOperation: (op: OperationEntry) => void;
  clearEditingOperation: () => void;
  slipCutModalOpen: boolean;
  slipCutModalDefaultAction: SlipCutAction;
  openSlipCutModal: (defaultAction?: SlipCutAction) => void;
  closeSlipCutModal: () => void;
  updateModalOpen: boolean;
  openUpdateModal: () => void;
  closeUpdateModal: () => void;
  stagingModalOpen: boolean;
  stagingBatchId: string | null;
  openStagingModal: (batchId?: string) => void;
  closeStagingModal: () => void;

  // Preferences & i18n
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => Promise<void>;
  toggleLanguage: () => void;
  toggleUnitSystem: () => void;
  toggleTheme: () => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
  isRtl: boolean;

  // Auth & Workspace Mode
  authUser: AuthUser | null;
  authLoading: boolean;
  mode: WorkspaceMode;
  cloudWorkspaces: Workspace[];
  activeWorkspaceId: string;
  workspace: Workspace | null;
  switchWorkspace: (workspaceId: string, targetMode?: WorkspaceMode) => void;
  userRole: WorkspaceRole;
  canEdit: boolean;
  canManageTeam: boolean;
  syncCtx: SyncContext;
  sync: SyncMetadata;
  bootstrapping: boolean;

  // Live Workspace Data
  rigs: Rig[];
  reels: Reel[];
  bhaPresets: BhaPreset[];
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
  stagedBatches: StagedBatch[];
  agentAudit: AgentAuditEntry[];
  alertRules: AlertRule[];
  alerts: AlertEvent[];
  webhookConfig: WebhookConfig | null;
  pendingStagedCount: number;
  activeAlertsCount: number;

  // Active Rig & Active Reel
  activeRigId: string | null;
  selectActiveRig: (rigId: string) => void;
  activeRig: Rig | null;
  activeRigReels: Reel[];
  activeReelId: string | null;
  selectActiveReel: (reelId: string) => void;
  activeReel: Reel | null;
  activeRigBhaPresets: BhaPreset[];
  activeReelOperations: OperationEntry[];
  activeReelSlipCuts: SlipCutEvent[];
  activeReelStatus: SlipCutStatus | null;

  // Local Guest Data & Migration
  localGuestSummary: LocalGuestSummary;
  migrationDismissed: boolean;
  dismissMigrationBanner: () => void;
  isMigrating: boolean;
  migrateLocalToCloud: (options?: {
    workspaceName?: string;
    companyName?: string;
  }) => Promise<MigrationResult | null>;
  loadSampleData: () => Promise<void>;
  resetLocalGuestData: () => Promise<void>;

  // Auto-Updater
  appVersion: string;
  platform: RuntimePlatform;
  updateCheck: UpdateCheckResult | null;
  isCheckingUpdate: boolean;
  downloadState: UpdateDownloadState;
  downloadProgress: UpdateDownloadProgress | null;
  downloadedApkPath: string | null;
  updateError: string | null;
  runUpdateCheck: (silent?: boolean) => Promise<UpdateCheckResult | null>;
  startUpdateDownload: () => Promise<void>;
  triggerWindowsInstall: () => void;
  openAndroidPermissions: () => Promise<void>;
  retryAndroidApkInstall: () => Promise<void>;

  // Toasts
  notify: (message: string, variant?: ToastVariant) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const LS_SEEDED_KEY = 'rigline_pro_seeded_v1';
const LS_ACTIVE_WS_KEY = 'rigline_pro_active_workspace';
const LS_ACTIVE_RIG_PREFIX = 'rigline_pro_active_rig_';
const LS_MIGRATION_DISMISSED = 'rigline_pro_migration_dismissed';

function applyThemeToDocument(theme: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0B1120' : '#F8FAFC');
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // ── Navigation & Modals ──
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [editingOperation, setEditingOperation] = useState<OperationEntry | null>(null);
  const [slipCutModalOpen, setSlipCutModalOpen] = useState(false);
  const [slipCutModalDefaultAction, setSlipCutModalDefaultAction] =
    useState<SlipCutAction>('slip');
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [stagingModalOpen, setStagingModalOpen] = useState(false);
  const [stagingBatchId, setStagingBatchId] = useState<string | null>(null);

  // ── Toasts ──
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const notify = useCallback((message: string, variant: ToastVariant = 'info') => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // ── Preferences ──
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  // ── Auth & Workspaces ──
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [mode, setMode] = useState<WorkspaceMode>('local');
  const [cloudWorkspaces, setCloudWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(LOCAL_GUEST_WORKSPACE_ID);
  const [bootstrapping, setBootstrapping] = useState(true);

  // ── Live Workspace Snapshot ──
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [rigs, setRigs] = useState<Rig[]>([]);
  const [reels, setReels] = useState<Reel[]>([]);
  const [bhaPresets, setBhaPresets] = useState<BhaPreset[]>([]);
  const [operations, setOperations] = useState<OperationEntry[]>([]);
  const [slipCuts, setSlipCuts] = useState<SlipCutEvent[]>([]);
  const [stagedBatches, setStagedBatches] = useState<StagedBatch[]>([]);
  const [agentAudit, setAgentAudit] = useState<AgentAuditEntry[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRule[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [webhookConfig, setWebhookConfig] = useState<WebhookConfig | null>(null);
  const [sync, setSync] = useState<SyncMetadata>({
    status: 'guest_local',
    fromCache: true,
    hasPendingWrites: false,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    lastUpdatedAt: new Date().toISOString(),
  });

  // ── Active Rig & Active Reel Selection ──
  const [selectedRigId, setSelectedRigId] = useState<string | null>(null);
  const [selectedReelId, setSelectedReelId] = useState<string | null>(null);

  // ── Local Guest Data Summary & Migration ──
  const [localGuestSummary, setLocalGuestSummary] = useState<LocalGuestSummary>({
    hasData: false,
    rigsCount: 0,
    reelsCount: 0,
    operationsCount: 0,
    slipCutsCount: 0,
  });
  const [migrationDismissed, setMigrationDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LS_MIGRATION_DISMISSED) === '1';
    } catch {
      return false;
    }
  });
  const [isMigrating, setIsMigrating] = useState(false);

  // ── Updater State ──
  const [appVersion, setAppVersion] = useState<string>(APP_VERSION);
  const platform = useMemo<RuntimePlatform>(() => getRuntimePlatform(), []);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [downloadState, setDownloadState] = useState<UpdateDownloadState>('idle');
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [downloadedApkPath, setDownloadedApkPath] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;
  const activeWorkspaceIdRef = useRef<string>(activeWorkspaceId);
  activeWorkspaceIdRef.current = activeWorkspaceId;
  const autoCheckedRef = useRef(false);

  const t = useCallback(
    (key: TranslationKey, vars?: TranslationVars) => translate(preferences.language, key, vars),
    [preferences.language],
  );

  const isRtl = preferences.language === 'ar';

  const refreshLocalGuestSummary = useCallback(async () => {
    try {
      const [localRigs, localReels, localOps, localSc] = await Promise.all([
        localStore.getRigs(LOCAL_GUEST_WORKSPACE_ID),
        localStore.getReels(LOCAL_GUEST_WORKSPACE_ID),
        localStore.getOperations(LOCAL_GUEST_WORKSPACE_ID),
        localStore.getSlipCuts(LOCAL_GUEST_WORKSPACE_ID),
      ]);
      setLocalGuestSummary({
        hasData: localRigs.length > 0 || localOps.length > 0,
        rigsCount: localRigs.length,
        reelsCount: localReels.length,
        operationsCount: localOps.length,
        slipCutsCount: localSc.length,
      });
    } catch {
      // ignore
    }
  }, []);

  // ── Bootstrap Preferences, Sample Dataset & App Version ──
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedPrefs, ver] = await Promise.all([
          localStore.getPreferences(),
          getCurrentAppVersion(),
        ]);
        if (!active) return;

        setPreferences(loadedPrefs);
        applyThemeToDocument(loadedPrefs.theme);
        applyDocumentDirection(loadedPrefs.language);
        setAppVersion(ver);
        setPrefsLoaded(true);

        // First-launch automatic seeding of realistic API RP 9B sample Rig ("Rig 42 — Well RUM-108")
        const existingRigs = await localStore.getRigs();
        let wasSeeded = false;
        try {
          wasSeeded = localStorage.getItem(LS_SEEDED_KEY) === '1';
        } catch {
          wasSeeded = false;
        }
        if (existingRigs.length === 0 && !wasSeeded) {
          await localStore.seedStarterDataset();
          try {
            localStorage.setItem(LS_SEEDED_KEY, '1');
          } catch {
            // ignore storage errors
          }
          notifyLocalStoreChanged();
        }
        await refreshLocalGuestSummary();
      } finally {
        if (active) setBootstrapping(false);
      }
    })();

    // Resolve pending Google redirect sign-in if any
    resolveGoogleRedirectResult().catch(() => {});

    return () => {
      active = false;
    };
  }, [refreshLocalGuestSummary]);

  // ── Apply Theme & Direction on Preference Change ──
  useEffect(() => {
    applyThemeToDocument(preferences.theme);
    applyDocumentDirection(preferences.language);
  }, [preferences.theme, preferences.language]);

  const updatePreferences = useCallback(async (patch: Partial<AppPreferences>) => {
    setPreferences((prev) => {
      const next = { ...prev, ...patch };
      applyThemeToDocument(next.theme);
      applyDocumentDirection(next.language);
      return next;
    });
    const saved = await localStore.savePreferences(patch);
    const currentUser = authUserRef.current;
    if (currentUser) {
      saveCloudUserPreferences(
        currentUser,
        saved,
        activeWorkspaceIdRef.current !== LOCAL_GUEST_WORKSPACE_ID
          ? activeWorkspaceIdRef.current
          : undefined,
      ).catch(() => {});
    }
  }, []);

  const toggleLanguage = useCallback(() => {
    const nextLang = preferences.language === 'en' ? 'ar' : 'en';
    void updatePreferences({ language: nextLang });
  }, [preferences.language, updatePreferences]);

  const toggleUnitSystem = useCallback(() => {
    const nextUnit = preferences.unitSystem === 'imperial' ? 'metric' : 'imperial';
    void updatePreferences({ unitSystem: nextUnit });
  }, [preferences.unitSystem, updatePreferences]);

  const toggleTheme = useCallback(() => {
    const nextTheme = preferences.theme === 'dark' ? 'light' : 'dark';
    void updatePreferences({ theme: nextTheme });
  }, [preferences.theme, updatePreferences]);

  // ── Firebase Auth Listener ──
  useEffect(() => {
    const unsub = onAuthChange((user) => {
      setAuthUser(user);
      setAuthLoading(false);
      if (!user) {
        setCloudWorkspaces([]);
        setMode('local');
        setActiveWorkspaceId(LOCAL_GUEST_WORKSPACE_ID);
      } else {
        void refreshLocalGuestSummary();
        // Pull user cloud preferences if present
        loadCloudUserPreferences(user.uid)
          .then((cloudPrefs) => {
            if (!cloudPrefs) return;
            const { activeWorkspaceId: savedWsId, ...prefFields } = cloudPrefs;
            const cleanPatch: Partial<AppPreferences> = {};
            if (prefFields.language) cleanPatch.language = prefFields.language;
            if (prefFields.unitSystem) cleanPatch.unitSystem = prefFields.unitSystem;
            if (prefFields.theme) cleanPatch.theme = prefFields.theme;
            if (prefFields.autoCheckUpdates !== undefined)
              cleanPatch.autoCheckUpdates = prefFields.autoCheckUpdates;
            if (prefFields.companyName !== undefined)
              cleanPatch.companyName = prefFields.companyName;
            if (prefFields.companyLogoDataUrl !== undefined)
              cleanPatch.companyLogoDataUrl = prefFields.companyLogoDataUrl;
            if (prefFields.reportLanguage) cleanPatch.reportLanguage = prefFields.reportLanguage;

            if (Object.keys(cleanPatch).length > 0) {
              setPreferences((prev) => ({ ...prev, ...cleanPatch }));
              void localStore.savePreferences(cleanPatch);
            }
            if (savedWsId) {
              try {
                localStorage.setItem(LS_ACTIVE_WS_KEY, savedWsId);
              } catch {
                // ignore
              }
            }
          })
          .catch(() => {});
      }
    });
    return unsub;
  }, [refreshLocalGuestSummary]);

  // ── Subscribe to Cloud Workspaces when signed in ──
  useEffect(() => {
    if (!authUser) return;
    const unsub = subscribeWorkspaces(
      authUser.uid,
      (list) => {
        setCloudWorkspaces(list);
        if (list.length > 0) {
          let preferredId: string | null = null;
          try {
            preferredId = localStorage.getItem(LS_ACTIVE_WS_KEY);
          } catch {
            preferredId = null;
          }
          setActiveWorkspaceId((currentId) => {
            if (currentId !== LOCAL_GUEST_WORKSPACE_ID && list.some((w) => w.id === currentId)) {
              return currentId;
            }
            if (preferredId && list.some((w) => w.id === preferredId)) {
              return preferredId;
            }
            return list[0].id;
          });
          setMode('cloud');
        } else {
          // Signed in with no cloud workspaces yet: keep local guest data accessible until they create/join/migrate
          setMode('local');
          setActiveWorkspaceId(LOCAL_GUEST_WORKSPACE_ID);
        }
      },
      () => {
        // Offline / rules fallback
      },
    );
    return unsub;
  }, [authUser]);

  const userRole = useMemo<WorkspaceRole>(
    () => getUserRoleInWorkspace(workspace, authUser?.uid, mode),
    [workspace, authUser?.uid, mode],
  );
  const canEdit = useMemo(() => canEditWorkspaceData(userRole), [userRole]);
  const canManageTeam = useMemo(() => canManageWorkspaceTeam(userRole), [userRole]);

  const syncCtx = useMemo<SyncContext>(
    () => ({
      mode,
      workspaceId: activeWorkspaceId,
      user: authUser
        ? { uid: authUser.uid, email: authUser.email, displayName: authUser.displayName }
        : null,
      role: userRole,
    }),
    [mode, activeWorkspaceId, authUser, userRole],
  );

  // ── Subscribe to Active Workspace Data (Local Guest OR Cloud Firestore) ──
  useEffect(() => {
    const targetWs = cloudWorkspaces.find((w) => w.id === activeWorkspaceId) ?? null;
    const inferredRole = getUserRoleInWorkspace(targetWs, authUser?.uid, mode);
    const unsub = subscribeWorkspaceData(
      {
        mode,
        workspaceId: activeWorkspaceId,
        user: authUser
          ? { uid: authUser.uid, email: authUser.email, displayName: authUser.displayName }
          : null,
        role: inferredRole,
      },
      (snapshot) => {
        setWorkspace(snapshot.workspace);
        setRigs(snapshot.rigs);
        setReels(snapshot.reels);
        setBhaPresets(snapshot.bhaPresets);
        setOperations(snapshot.operations);
        setSlipCuts(snapshot.slipCuts);
        setStagedBatches(snapshot.stagedBatches);
        setAgentAudit(snapshot.agentAudit);
        setAlertRules(snapshot.alertRules);
        setAlerts(snapshot.alerts);
        setWebhookConfig(snapshot.webhookConfig);
        setSync(snapshot.sync);
        if (mode === 'local') {
          setLocalGuestSummary({
            hasData: snapshot.rigs.length > 0 || snapshot.operations.length > 0,
            rigsCount: snapshot.rigs.length,
            reelsCount: snapshot.reels.length,
            operationsCount: snapshot.operations.length,
            slipCutsCount: snapshot.slipCuts.length,
          });
        }
      },
      (err) => {
        setSync((prev) => ({ ...prev, status: 'error', error: err.message }));
      },
    );
    return unsub;
  }, [mode, activeWorkspaceId, authUser, cloudWorkspaces]);

  // ── Resolve Active Rig & Active Reel ──
  useEffect(() => {
    if (rigs.length === 0) {
      setSelectedRigId(null);
      return;
    }
    setSelectedRigId((prev) => {
      if (prev && rigs.some((r) => r.id === prev)) return prev;
      try {
        const stored = localStorage.getItem(`${LS_ACTIVE_RIG_PREFIX}${activeWorkspaceId}`);
        if (stored && rigs.some((r) => r.id === stored)) return stored;
      } catch {
        // ignore
      }
      return rigs[0].id;
    });
  }, [rigs, activeWorkspaceId]);

  const activeRig = useMemo(
    () => rigs.find((r) => r.id === selectedRigId) ?? rigs[0] ?? null,
    [rigs, selectedRigId],
  );

  const activeRigReels = useMemo(
    () => (activeRig ? reels.filter((rl) => rl.rigId === activeRig.id) : []),
    [reels, activeRig],
  );

  useEffect(() => {
    if (!activeRig || activeRigReels.length === 0) {
      setSelectedReelId(null);
      return;
    }
    setSelectedReelId((prev) => {
      if (prev && activeRigReels.some((rl) => rl.id === prev)) return prev;
      if (activeRig.activeReelId && activeRigReels.some((rl) => rl.id === activeRig.activeReelId)) {
        return activeRig.activeReelId;
      }
      const firstActive = activeRigReels.find((rl) => rl.status === 'active');
      return firstActive?.id ?? activeRigReels[0].id;
    });
  }, [activeRig, activeRigReels]);

  const activeReel = useMemo(
    () => activeRigReels.find((rl) => rl.id === selectedReelId) ?? activeRigReels[0] ?? null,
    [activeRigReels, selectedReelId],
  );

  const activeRigBhaPresets = useMemo(
    () => (activeRig ? bhaPresets.filter((p) => p.rigId === activeRig.id) : []),
    [bhaPresets, activeRig],
  );

  const activeReelOperations = useMemo(
    () => (activeReel ? operations.filter((o) => o.reelId === activeReel.id) : []),
    [operations, activeReel],
  );

  const activeReelSlipCuts = useMemo(
    () => (activeReel ? slipCuts.filter((e) => e.reelId === activeReel.id) : []),
    [slipCuts, activeReel],
  );

  const activeReelStatus = useMemo<SlipCutStatus | null>(() => {
    if (!activeReel || !activeRig) return null;
    return getSlipCutStatus(activeReel, activeRig.stringUpLengthFt);
  }, [activeReel, activeRig]);

  const selectActiveRig = useCallback(
    (rigId: string) => {
      setSelectedRigId(rigId);
      setSelectedReelId(null);
      try {
        localStorage.setItem(`${LS_ACTIVE_RIG_PREFIX}${activeWorkspaceId}`, rigId);
      } catch {
        // ignore
      }
    },
    [activeWorkspaceId],
  );

  const selectActiveReel = useCallback((reelId: string) => {
    setSelectedReelId(reelId);
  }, []);

  const switchWorkspace = useCallback(
    (workspaceId: string, targetMode?: WorkspaceMode) => {
      const nextMode: WorkspaceMode =
        targetMode ?? (workspaceId === LOCAL_GUEST_WORKSPACE_ID ? 'local' : 'cloud');
      setMode(nextMode);
      setActiveWorkspaceId(workspaceId);
      setSelectedRigId(null);
      setSelectedReelId(null);
      if (nextMode === 'cloud') {
        try {
          localStorage.setItem(LS_ACTIVE_WS_KEY, workspaceId);
        } catch {
          // ignore
        }
        if (authUserRef.current) {
          saveCloudUserPreferences(authUserRef.current, preferences, workspaceId).catch(() => {});
        }
      }
    },
    [preferences],
  );

  // ── Editing Operation Shortcut ──
  const startEditingOperation = useCallback((op: OperationEntry) => {
    setEditingOperation(op);
    setActivePage('calculator');
  }, []);

  const clearEditingOperation = useCallback(() => {
    setEditingOperation(null);
  }, []);

  const openSlipCutModal = useCallback((defaultAction: SlipCutAction = 'slip') => {
    setSlipCutModalDefaultAction(defaultAction);
    setSlipCutModalOpen(true);
  }, []);

  const closeSlipCutModal = useCallback(() => {
    setSlipCutModalOpen(false);
  }, []);

  const openUpdateModal = useCallback(() => setUpdateModalOpen(true), []);
  const closeUpdateModal = useCallback(() => setUpdateModalOpen(false), []);

  const openStagingModal = useCallback((batchId?: string) => {
    setStagingBatchId(batchId ?? null);
    setStagingModalOpen(true);
  }, []);

  const closeStagingModal = useCallback(() => {
    setStagingModalOpen(false);
    setStagingBatchId(null);
  }, []);

  const pendingStagedCount = useMemo(
    () => stagedBatches.filter((b) => b.status === 'pending_review').length,
    [stagedBatches],
  );

  const activeAlertsCount = useMemo(
    () => alerts.filter((a) => a.status === 'active').length,
    [alerts],
  );

  // ── Electron Local Mirror Sync (debounced 800ms) ──
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.syncLocalMirror || bootstrapping) return;
    const timer = setTimeout(() => {
      void desktop.syncLocalMirror?.({
        workspaces: workspace ? [workspace] : [],
        rigs,
        reels,
        bhaPresets,
        operations,
        slipCuts,
        stagedBatches,
        agentAudit,
        alertRules,
        alerts,
        webhookConfig,
        preferences,
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [
    bootstrapping,
    workspace,
    rigs,
    reels,
    bhaPresets,
    operations,
    slipCuts,
    stagedBatches,
    agentAudit,
    alertRules,
    alerts,
    webhookConfig,
    preferences,
  ]);

  // ── Electron Live Agent Command Listener ──
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.onAgentCommand) return;

    const applyMirrorMutation = async (payload: {
      op?: string;
      collectionName?: string;
      docId?: string;
      data?: Record<string, unknown>;
    }) => {
      if (!payload?.collectionName || !payload?.docId) return;
      const isDel = payload.op === 'delete';
      const d = payload.data as unknown;
      switch (payload.collectionName) {
        case 'rigs':
          if (isDel) await localStore.deleteRig(payload.docId);
          else if (d) await localStore.putRig(d as Rig);
          break;
        case 'reels':
          if (isDel) await localStore.deleteReel(payload.docId);
          else if (d) await localStore.putReel(d as Reel);
          break;
        case 'bhaPresets':
          if (isDel) await localStore.deleteBhaPreset(payload.docId);
          else if (d) await localStore.putBhaPreset(d as BhaPreset);
          break;
        case 'operations':
          if (isDel) await localStore.deleteOperation(payload.docId);
          else if (d) await localStore.putOperation(d as OperationEntry);
          break;
        case 'slipCuts':
          if (isDel) await localStore.deleteSlipCut(payload.docId);
          else if (d) await localStore.putSlipCut(d as SlipCutEvent);
          break;
        case 'stagedBatches':
          if (isDel) await localStore.deleteStagedBatch(payload.docId);
          else if (d) await localStore.putStagedBatch(d as StagedBatch);
          break;
        case 'agentAudit':
          if (d) await localStore.putAgentAudit(d as AgentAuditEntry);
          break;
        case 'alertRules':
          if (isDel) await localStore.deleteAlertRule(payload.docId);
          else if (d) await localStore.putAlertRule(d as AlertRule);
          break;
        case 'alerts':
          if (isDel) await localStore.deleteAlert(payload.docId);
          else if (d) await localStore.putAlert(d as AlertEvent);
          break;
        default:
          break;
      }
      notifyLocalStoreChanged();
    };

    const unsub = desktop.onAgentCommand((cmd) => {
      const p = cmd.payload ?? {};
      switch (cmd.action) {
        case 'navigate':
          if (typeof p.page === 'string') setActivePage(p.page as PageId);
          break;
        case 'select_rig':
          if (typeof p.rigId === 'string') selectActiveRig(p.rigId);
          break;
        case 'select_reel':
          if (typeof p.reelId === 'string') selectActiveReel(p.reelId);
          break;
        case 'open_staging_review':
          openStagingModal(typeof p.batchId === 'string' ? p.batchId : undefined);
          break;
        case 'show_toast':
          if (typeof p.message === 'string') notify(p.message, 'info');
          break;
        case 'local_mutation':
          void applyMirrorMutation(p as Parameters<typeof applyMirrorMutation>[0]);
          break;
        default:
          break;
      }
      if (cmd.requestId && desktop.respondAgentCommand) {
        desktop.respondAgentCommand(cmd.requestId, { ok: true });
      }
    });
    return unsub;
  }, [notify, openStagingModal, selectActiveReel, selectActiveRig]);

  // ── Periodic Alert Rule Evaluation & OS / Webhook Dispatch (60s) ──
  const alertStateRef = useRef({
    canEdit,
    canManageTeam,
    syncCtx,
    activeWorkspaceId,
    alertRules,
    rigs,
    reels,
    operations,
    slipCuts,
    alerts,
    webhookConfig,
  });
  alertStateRef.current = {
    canEdit,
    canManageTeam,
    syncCtx,
    activeWorkspaceId,
    alertRules,
    rigs,
    reels,
    operations,
    slipCuts,
    alerts,
    webhookConfig,
  };

  useEffect(() => {
    const runEval = async () => {
      const s = alertStateRef.current;
      if (!s.canEdit || s.alertRules.length === 0) return;
      const candidates = evaluateAlertRules({
        workspaceId: s.activeWorkspaceId,
        rules: s.alertRules,
        rigs: s.rigs,
        reels: s.reels,
        operations: s.operations,
        slipCuts: s.slipCuts,
        existingAlerts: s.alerts,
      });
      for (const { rule, alert } of candidates) {
        try {
          const saved = await saveAlertEvent(s.syncCtx, alert);
          await saveAlertRule(s.syncCtx, {
            ...rule,
            lastTriggeredAt: saved.triggeredAt,
          });
          if (rule.channels.osNotification) {
            void sendOsNotification({
              title: saved.title,
              body: saved.message,
              page: 'alerts',
            });
          }
          if (rule.channels.webhook && s.canManageTeam && s.webhookConfig?.enabled) {
            for (const target of s.webhookConfig.targets) {
              if (target.enabled) {
                void dispatchWebhookNotification(target, saved);
              }
            }
          }
        } catch {
          // ignore transient alert persistence errors
        }
      }
    };

    const initialTimer = setTimeout(() => void runEval(), 5000);
    const interval = setInterval(() => void runEval(), 60_000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [activeWorkspaceId, alertRules.length, operations.length, slipCuts.length]);

  // ── Local Data & Migration Helpers ──
  const dismissMigrationBanner = useCallback(() => {
    setMigrationDismissed(true);
    try {
      localStorage.setItem(LS_MIGRATION_DISMISSED, '1');
    } catch {
      // ignore
    }
  }, []);

  const migrateLocalToCloud = useCallback(
    async (options?: { workspaceName?: string; companyName?: string }) => {
      if (!authUser) return null;
      setIsMigrating(true);
      try {
        const res = await migrateLocalGuestToCloud(authUser, options);
        switchWorkspace(res.workspace.id, 'cloud');
        dismissMigrationBanner();
        notify(
          translate(preferences.language, 'team.migrateSuccess', { name: res.workspace.name }),
          'success',
        );
        return res;
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error');
        return null;
      } finally {
        setIsMigrating(false);
      }
    },
    [authUser, dismissMigrationBanner, notify, preferences.language, switchWorkspace],
  );

  const loadSampleData = useCallback(async () => {
    await localStore.seedStarterDataset();
    try {
      localStorage.setItem(LS_SEEDED_KEY, '1');
    } catch {
      // ignore
    }
    notifyLocalStoreChanged();
    await refreshLocalGuestSummary();
    if (mode !== 'local') {
      switchWorkspace(LOCAL_GUEST_WORKSPACE_ID, 'local');
    }
    notify(translate(preferences.language, 'common.loadSample'), 'success');
  }, [mode, notify, preferences.language, refreshLocalGuestSummary, switchWorkspace]);

  const resetLocalGuestData = useCallback(async () => {
    await localStore.clearWorkspaceData(true);
    try {
      localStorage.setItem(LS_SEEDED_KEY, '1');
    } catch {
      // ignore
    }
    notifyLocalStoreChanged();
    await refreshLocalGuestSummary();
    notify(translate(preferences.language, 'settings.resetLocalData'), 'info');
  }, [notify, preferences.language, refreshLocalGuestSummary]);

  // ── Auto-Updater Logic ──
  const runUpdateCheck = useCallback(
    async (silent = false): Promise<UpdateCheckResult | null> => {
      setIsCheckingUpdate(true);
      setUpdateError(null);
      try {
        const result = await checkForUpdates({ silent });
        setUpdateCheck(result);
        if (!silent) {
          if (result.hasUpdate) {
            setUpdateModalOpen(true);
          } else if (result.status === 'up-to-date') {
            notify(
              translate(preferences.language, 'updater.upToDate', {
                version: result.currentVersion,
              }),
              'success',
            );
          } else if (result.status === 'offline') {
            notify(translate(preferences.language, 'updater.offlineSkipped'), 'warning');
          } else if (result.status === 'dev-mode') {
            notify(translate(preferences.language, 'updater.devModeHint'), 'info');
          } else if (result.status === 'error' && result.error) {
            setUpdateError(result.error);
            notify(
              translate(preferences.language, 'updater.checkError', { error: result.error }),
              'error',
            );
          }
        }
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!silent) {
          setUpdateError(msg);
          notify(translate(preferences.language, 'updater.checkError', { error: msg }), 'error');
        }
        return null;
      } finally {
        setIsCheckingUpdate(false);
      }
    },
    [notify, preferences.language],
  );

  // Silent auto-check on launch
  useEffect(() => {
    if (!prefsLoaded || autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    if (!preferences.autoCheckUpdates) return;
    const timer = setTimeout(() => {
      void runUpdateCheck(true);
    }, 1800);
    return () => clearTimeout(timer);
  }, [prefsLoaded, preferences.autoCheckUpdates, runUpdateCheck]);

  // Electron desktop updater event subscription
  useEffect(() => {
    return subscribeDesktopUpdaterEvents((ev) => {
      if (ev.type === 'progress' && ev.data) {
        setDownloadState('downloading');
        setDownloadProgress({
          percent: Number(ev.data.percent ?? 0),
          transferredBytes: Number(ev.data.transferred ?? 0),
          totalBytes: Number(ev.data.total ?? 0),
          bytesPerSecond: Number(ev.data.bytesPerSecond ?? 0),
        });
      } else if (ev.type === 'downloaded') {
        setDownloadState('downloaded');
        setDownloadProgress({ percent: 100, transferredBytes: 1, totalBytes: 1 });
      } else if (ev.type === 'error' && ev.data?.message) {
        setDownloadState('error');
        setUpdateError(String(ev.data.message));
      }
    });
  }, []);

  const startUpdateDownload = useCallback(async () => {
    if (!updateCheck) return;
    setDownloadState('downloading');
    setDownloadProgress({ percent: 0, transferredBytes: 0, totalBytes: updateCheck.assetSize ?? 0 });
    setUpdateError(null);
    const res = await downloadUpdate(updateCheck, (prog) => {
      setDownloadProgress(prog);
    });

    if (res.status === 'downloaded') {
      setDownloadState('downloaded');
      notify(translate(preferences.language, 'updater.readyToInstall'), 'success');
    } else if (res.status === 'installing') {
      setDownloadState('installing');
      if (res.filePath) setDownloadedApkPath(res.filePath);
    } else if (res.status === 'needs_permission') {
      setDownloadState('needs_permission');
      if (res.filePath) setDownloadedApkPath(res.filePath);
    } else if (res.status === 'opened_external') {
      setDownloadState('idle');
    } else {
      setDownloadState('error');
      setUpdateError(res.error || 'Download failed');
      notify(res.error || 'Download failed', 'error');
    }
  }, [notify, preferences.language, updateCheck]);

  const triggerWindowsInstall = useCallback(() => {
    installDownloadedWindowsUpdate();
  }, []);

  const openAndroidPermissions = useCallback(async () => {
    await openAndroidUnknownSourcesSettings();
  }, []);

  const retryAndroidApkInstall = useCallback(async () => {
    if (!downloadedApkPath) return;
    try {
      const status = await retryInstallDownloadedApk(downloadedApkPath);
      if (status === 'installing') {
        setDownloadState('installing');
      } else if (status === 'needs_permission') {
        setDownloadState('needs_permission');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setUpdateError(msg);
      notify(msg, 'error');
    }
  }, [downloadedApkPath, notify]);

  const value = useMemo<AppContextValue>(
    () => ({
      activePage,
      setActivePage,
      editingOperation,
      startEditingOperation,
      clearEditingOperation,
      slipCutModalOpen,
      slipCutModalDefaultAction,
      openSlipCutModal,
      closeSlipCutModal,
      updateModalOpen,
      openUpdateModal,
      closeUpdateModal,
      stagingModalOpen,
      stagingBatchId,
      openStagingModal,
      closeStagingModal,
      preferences,
      updatePreferences,
      toggleLanguage,
      toggleUnitSystem,
      toggleTheme,
      t,
      isRtl,
      authUser,
      authLoading,
      mode,
      cloudWorkspaces,
      activeWorkspaceId,
      workspace,
      switchWorkspace,
      userRole,
      canEdit,
      canManageTeam,
      syncCtx,
      sync,
      bootstrapping,
      rigs,
      reels,
      bhaPresets,
      operations,
      slipCuts,
      stagedBatches,
      agentAudit,
      alertRules,
      alerts,
      webhookConfig,
      pendingStagedCount,
      activeAlertsCount,
      activeRigId: activeRig?.id ?? null,
      selectActiveRig,
      activeRig,
      activeRigReels,
      activeReelId: activeReel?.id ?? null,
      selectActiveReel,
      activeReel,
      activeRigBhaPresets,
      activeReelOperations,
      activeReelSlipCuts,
      activeReelStatus,
      localGuestSummary,
      migrationDismissed,
      dismissMigrationBanner,
      isMigrating,
      migrateLocalToCloud,
      loadSampleData,
      resetLocalGuestData,
      appVersion,
      platform,
      updateCheck,
      isCheckingUpdate,
      downloadState,
      downloadProgress,
      downloadedApkPath,
      updateError,
      runUpdateCheck,
      startUpdateDownload,
      triggerWindowsInstall,
      openAndroidPermissions,
      retryAndroidApkInstall,
      notify,
    }),
    [
      activePage,
      editingOperation,
      startEditingOperation,
      clearEditingOperation,
      slipCutModalOpen,
      slipCutModalDefaultAction,
      openSlipCutModal,
      closeSlipCutModal,
      updateModalOpen,
      openUpdateModal,
      closeUpdateModal,
      stagingModalOpen,
      stagingBatchId,
      openStagingModal,
      closeStagingModal,
      preferences,
      updatePreferences,
      toggleLanguage,
      toggleUnitSystem,
      toggleTheme,
      t,
      isRtl,
      authUser,
      authLoading,
      mode,
      cloudWorkspaces,
      activeWorkspaceId,
      workspace,
      switchWorkspace,
      userRole,
      canEdit,
      canManageTeam,
      syncCtx,
      sync,
      bootstrapping,
      rigs,
      reels,
      bhaPresets,
      operations,
      slipCuts,
      stagedBatches,
      agentAudit,
      alertRules,
      alerts,
      webhookConfig,
      pendingStagedCount,
      activeAlertsCount,
      activeRig,
      selectActiveRig,
      activeRigReels,
      activeReel,
      selectActiveReel,
      activeRigBhaPresets,
      activeReelOperations,
      activeReelSlipCuts,
      activeReelStatus,
      localGuestSummary,
      migrationDismissed,
      dismissMigrationBanner,
      isMigrating,
      migrateLocalToCloud,
      loadSampleData,
      resetLocalGuestData,
      appVersion,
      platform,
      updateCheck,
      isCheckingUpdate,
      downloadState,
      downloadProgress,
      downloadedApkPath,
      updateError,
      runUpdateCheck,
      startUpdateDownload,
      triggerWindowsInstall,
      openAndroidPermissions,
      retryAndroidApkInstall,
      notify,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
