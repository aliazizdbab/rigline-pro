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
}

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
}

export interface AppPreferences {
  language: Language;
  unitSystem: UnitSystem;
  theme: ThemeMode;
  autoCheckUpdates: boolean;
  companyName?: string;
  companyLogoDataUrl?: string;
  reportLanguage: Language;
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
