/**
 * RigLine Pro — Canonical Shared Domain Types
 *
 * All physical quantities stored in canonical domain objects use
 * US Oilfield API RP 9B units:
 *   - Length / Depth: ft
 *   - Diameter: in
 *   - Linear weight: lb/ft
 *   - Force / Weight: lbs
 *   - Mud weight (density): ppg (lb/gal)
 *   - Work: Ton-Miles (short ton-miles)
 *
 * UI presentation converts to/from metric at the boundary via src/engine/units.
 */

export type UnitSystem = 'imperial' | 'metric';
export type Language = 'en' | 'ar';
export type ThemeMode = 'dark' | 'light';
export type TourType = 'day' | 'night';
export type WorkspaceRole = 'admin' | 'editor' | 'viewer';

export type BhaSectionType = 'drill_pipe' | 'hwdp' | 'drill_collar' | 'tool';
export type ReelStatus = 'active' | 'archived';
export type OperationType =
  | 'round_trip'
  | 'drilling'
  | 'coring'
  | 'casing'
  | 'short_trip'
  | 'jarring_fishing'
  | 'custom';
export type OperationInputMode = 'bha' | 'quick' | 'cycles' | 'manual';
export type CalculationMethod = 'api_rp_9b' | 'nwd';
export type NwdDrillingSystem = 'kelly' | 'top_drive';
export type SlipCutAction = 'slip' | 'slip_and_cut';

export interface WorkspaceMember {
  uid: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  companyName: string;
  companyLogoDataUrl?: string;
  ownerUid: string;
  inviteCode: string;
  createdAt: string;
  updatedAt: string;
  memberUids: string[];
  members: Record<string, WorkspaceMember>;
}

export interface WorkspaceInvite {
  code: string;
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  createdByUid: string;
  createdAt: string;
  expiresAt?: string;
  active: boolean;
  invitedEmail?: string;
}

export interface BhaSection {
  id: string;
  name: string;
  type: BhaSectionType;
  lengthFt: number;
  weightPerFtLbs?: number;
  totalWeightLbs?: number;
}

export interface BhaPreset {
  id: string;
  workspaceId?: string;
  rigId: string;
  name: string;
  drillPipeWeightLbFt: number;
  standLengthFt: number;
  sections: BhaSection[];
  notes?: string;
  updatedAt: string;
}

export interface Rig {
  id: string;
  workspaceId: string;
  name: string;
  wellName: string;
  contractorName?: string;
  derrickHeightFt: number;
  drumDiameterIn: number;
  travelingBlockWeightLbs: number;
  stringUpLengthFt: number;
  numberOfLines: number;
  defaultStandLengthFt: number;
  defaultDrillingFactor: 2 | 3;
  activeReelId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SlipCutProgram {
  targetTonMilesPerSlip: number;
  slipLengthFt: number;
  targetTonMilesPerCut: number;
  cutLengthFt: number;
  slipsBeforeCut: number;
  warningThresholdPct: number;
  safetyFactor: number;
  minReserveLengthFt: number;
  useApiRecommendation: boolean;
}

export interface Reel {
  id: string;
  workspaceId: string;
  rigId: string;
  serialNumber: string;
  manufacturer?: string;
  ropeDiameterIn: number;
  construction: string;
  grade: string;
  initialLengthFt: number;
  remainingLengthFt: number;
  totalCutFt: number;
  accumulatedSlipFtUnCut: number;
  totalTonMiles: number;
  tonMilesSinceLastSlip: number;
  tonMilesSinceLastCut: number;
  slipsSinceLastCut: number;
  installedDate: string;
  retiredDate?: string;
  status: ReelStatus;
  program: SlipCutProgram;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OperationEntry {
  id: string;
  workspaceId: string;
  rigId: string;
  reelId: string;
  wellName: string;
  timestamp: string;
  tour: TourType;
  operationType: OperationType;
  isOneWay?: boolean;
  inputMode: OperationInputMode;
  depthFromFt: number;
  depthToFt: number;
  standLengthFt: number;
  mudWeightPpg: number;
  buoyancyFactor: number;
  drillPipeWeightLbFt: number;
  buoyedPipeWeightLbFt: number;
  travelingBlockWeightLbs: number;
  excessBhaWeightLbs: number;
  drillingFactor?: number;
  calculationMethod?: CalculationMethod;
  nwdDrillingSystem?: NwdDrillingSystem;
  reamingCount?: number;
  bhaSections?: BhaSection[];
  cycleCount?: number;
  strokeLengthFt?: number;
  hookLoadLbs?: number;
  tonMiles: number;
  cumulativeReelTonMiles: number;
  tonMilesSinceLastSlipAfter: number;
  tonMilesSinceLastCutAfter: number;
  notes?: string;
  createdByUid: string;
  createdByName: string;
  source?: DataEntrySource;
  agentBatchId?: string;
  sourceFile?: string;
  dedupeHash?: string;
}

export type DataEntrySource = 'ui' | 'ai_mcp' | 'ai_cli' | 'ddr_import';

export interface SlipCutEvent {
  id: string;
  workspaceId: string;
  rigId: string;
  reelId: string;
  timestamp: string;
  tour: TourType;
  action: SlipCutAction;
  slippedLengthFt: number;
  cutLengthFt: number;
  tonMilesAtEvent: number;
  tonMilesSincePrevSlip: number;
  tonMilesSincePrevCut: number;
  remainingLengthAfterFt: number;
  averageTonMilesPerFtCut?: number;
  notes?: string;
  createdByUid: string;
  createdByName: string;
  source?: DataEntrySource;
  agentBatchId?: string;
  sourceFile?: string;
  dedupeHash?: string;
}

export type AgentSafetyMode = 'smart_safe' | 'autopilot' | 'read_only';

export interface AppPreferences {
  language: Language;
  unitSystem: UnitSystem;
  theme: ThemeMode;
  autoCheckUpdates: boolean;
  companyName?: string;
  companyLogoDataUrl?: string;
  reportLanguage: Language;
  calculationMethod?: CalculationMethod;
  agentSafetyMode?: AgentSafetyMode;
  localBridgeEnabled?: boolean;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt?: string;
  downloadUrl?: string;
  assetName?: string;
  assetSize?: number;
}

// ─── AI Agent Staging, Audit & Rollback ───────────────────────────────────────

export type StagedBatchStatus = 'pending_review' | 'committed' | 'rejected' | 'rolled_back';

export type ReconciliationIssueCode =
  | 'DUPLICATE_SKIPPED'
  | 'MISSING_CUT_SUSPECTED'
  | 'TON_MILE_DELTA'
  | 'REEL_LENGTH_MISMATCH'
  | 'MISSING_MUD_WEIGHT'
  | 'DEPTH_REGRESSION'
  | 'LOW_DESIGN_FACTOR'
  | 'DDR_GAP';

export interface ReconciliationIssue {
  severity: 'info' | 'warning' | 'error';
  code: ReconciliationIssueCode;
  message: string;
  sourceFile?: string;
  date?: string;
  suggestedFix?: Record<string, unknown>;
}

export interface StagedBatchStats {
  totalTonMiles: number;
  remainingLengthFt: number;
  totalCutFt: number;
  tonMilesSinceLastSlip: number;
  tonMilesSinceLastCut: number;
  slipProgressPct: number;
  cutProgressPct: number;
}

export interface StagedBatch {
  id: string;
  workspaceId: string;
  rigId: string;
  reelId: string;
  title: string;
  sourceType: 'ddr_import' | 'agent_bulk' | 'manual_stage';
  agentClient: string;
  status: StagedBatchStatus;
  fileCount: number;
  sourceFiles: string[];
  operations: OperationEntry[];
  slipCuts: SlipCutEvent[];
  bhaPresets: BhaPreset[];
  skippedDuplicates: number;
  issues: ReconciliationIssue[];
  beforeStats: StagedBatchStats;
  afterStats: StagedBatchStats;
  createdByUid: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  committedAt?: string;
  committedByUid?: string;
}

export interface AgentAuditSnapshot {
  path: string;
  existedBefore: boolean;
  previousData?: Record<string, unknown> | null;
}

export interface AgentAuditEntry {
  id: string;
  batchId: string;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  agentClient: string;
  transport: 'mcp' | 'cli' | 'ui';
  action: string;
  summary: string;
  affectedDocPaths: string[];
  previousSnapshots: AgentAuditSnapshot[];
  status: 'committed' | 'rolled_back';
  timestamp: string;
  rolledBackAt?: string;
  rolledBackByUid?: string;
}

// ─── Alerts, Reminders & Webhooks ─────────────────────────────────────────────

export type AlertRuleType =
  | 'slip_threshold'
  | 'cut_threshold'
  | 'reserve_low'
  | 'ton_mile_milestone'
  | 'efficiency_drop'
  | 'design_factor_low'
  | 'scheduled_reminder'
  | 'inactivity_reminder'
  | 'forecast_days'
  | 'ddr_anomaly';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AlertSchedule {
  kind: 'once' | 'daily' | 'weekly' | 'interval';
  runAtIso?: string;
  dayOfWeek?: number;
  timeHHMM?: string;
  inactivityHours?: number;
}

export interface AlertRule {
  id: string;
  workspaceId: string;
  rigId?: string;
  reelId?: string;
  name: string;
  type: AlertRuleType;
  enabled: boolean;
  severity: AlertSeverity;
  thresholdValue?: number;
  unit?: string;
  schedule?: AlertSchedule;
  channels: {
    inApp: boolean;
    osNotification: boolean;
    webhook: boolean;
  };
  cooldownMinutes: number;
  lastTriggeredAt?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export type AlertEventStatus = 'active' | 'snoozed' | 'acknowledged' | 'resolved';

export interface AlertEvent {
  id: string;
  workspaceId: string;
  ruleId?: string;
  rigId?: string;
  reelId?: string;
  title: string;
  message: string;
  severity: AlertSeverity;
  status: AlertEventStatus;
  snoozedUntil?: string;
  triggeredAt: string;
  resolvedAt?: string;
  metadata?: Record<string, unknown>;
}

export type WebhookProvider = 'telegram' | 'slack' | 'teams' | 'generic_http';

export interface WebhookTarget {
  id: string;
  name: string;
  provider: WebhookProvider;
  urlOrBotToken: string;
  chatId?: string;
  secretHeader?: string;
  minSeverity: AlertSeverity;
  enabled: boolean;
}

export interface WebhookConfig {
  enabled: boolean;
  targets: WebhookTarget[];
  updatedAt: string;
  updatedByUid?: string;
}

// ─── Live App Control & Analytics ─────────────────────────────────────────────

export type AppControlAction =
  | 'navigate'
  | 'select_rig'
  | 'select_reel'
  | 'set_language'
  | 'set_theme'
  | 'set_units'
  | 'prefill_calculator'
  | 'open_staging_review'
  | 'show_toast';

export interface AppControlCommand {
  action: AppControlAction;
  payload?: Record<string, unknown>;
}

export interface ReelAnalyticsReport {
  rigId: string;
  rigName: string;
  reelId: string;
  reelSerial: string;
  generatedAt: string;
  totalTonMiles: number;
  remainingLengthFt: number;
  totalCutFt: number;
  burnRate7dTmPerDay: number;
  burnRate30dTmPerDay: number;
  burnRateOverallTmPerDay: number;
  forecastNextSlipDate?: string;
  forecastNextCutDate?: string;
  forecastExhaustionDate?: string;
  daysToNextSlip?: number;
  daysToNextCut?: number;
  daysToExhaustion?: number;
  actualTmPerFtCut?: number;
  targetTmPerFtCut: number;
  tourBreakdown: {
    day: { count: number; tonMiles: number };
    night: { count: number; tonMiles: number };
  };
  operationBreakdown: Array<{
    operationType: OperationType;
    count: number;
    tonMiles: number;
    sharePct: number;
  }>;
}

export interface LogbookIntegrityAudit {
  rigId: string;
  reelId: string;
  auditedAt: string;
  operationCount: number;
  slipCutCount: number;
  score: number;
  issues: ReconciliationIssue[];
}
