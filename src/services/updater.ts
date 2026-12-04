/**
 * RigLine Pro — Cross-Platform Auto-Updater Client Service
 *
 * Supports:
 *  - Windows Electron: delegates via `window.riglineDesktop` IPC (`electron-updater` + GitHub Releases)
 *  - Android Capacitor: checks GitHub Releases (`android-latest.json` or `.apk` asset) and triggers
 *    our custom native `RiglineUpdater` Capacitor plugin for SHA-256 verified APK download & install
 *  - Web fallback: queries GitHub Releases API and provides direct `.exe` / `.apk` download links
 *
 * Designed for rig-site offline resilience: silent no-op when offline on startup, detailed reporting
 * on manual update checks.
 */

import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { UpdateInfo } from '../types/domain';

// ─── Constants ────────────────────────────────────────────────────────────────

export const APP_VERSION = '3.0.0';
export const GITHUB_OWNER = 'aliazizdbab';
export const GITHUB_REPO = 'rigline-pro';
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;

// ─── Platform & Bridge Types ──────────────────────────────────────────────────

export type RuntimePlatform = 'electron' | 'android' | 'web';

export interface AgentBridgeInfo {
  enabled: boolean;
  port: number;
  token: string;
  mcpCmdPath: string;
  cliCmdPath: string;
  mcpMjsPath: string;
  skillPath: string;
  isPackaged: boolean;
  configs: {
    antigravity: string;
    claudeDesktop: string;
    cursor: string;
    vscode: string;
    geminiCli: string;
  };
}

export interface RiglineDesktopBridge {
  isElectron: true;
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<{
    status: string;
    version?: string;
    releaseNotes?: string;
    releaseDate?: string;
    error?: string;
    offline?: boolean;
  }>;
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate: () => void;
  onUpdaterEvent: (cb: (event: { type: string; data?: Record<string, unknown> }) => void) => () => void;
  saveFile: (options: {
    defaultPath: string;
    filters: Array<{ name: string; extensions: string[] }>;
    base64Data: string;
  }) => Promise<{ saved: boolean; filePath?: string; canceled?: boolean }>;
  openExternal: (url: string) => Promise<void>;
  startGoogleOAuth?: () => Promise<{ ok: boolean; idToken?: string; accessToken?: string; error?: string }>;
  renderPdf?: (options: {
    html: string;
    orientation?: 'portrait' | 'landscape';
  }) => Promise<{ ok: boolean; base64Data?: string; error?: string }>;
  showNotification?: (options: { title: string; body: string; page?: string }) => Promise<void>;
  getAgentBridgeInfo?: () => Promise<AgentBridgeInfo>;
  setAgentBridgeConfig?: (options: {
    enabled?: boolean;
    regenerateToken?: boolean;
  }) => Promise<AgentBridgeInfo>;
  installMcpConfig?: (
    target: 'claude' | 'cursor' | 'antigravity' | 'vscode' | 'gemini',
  ) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  onAgentCommand?: (
    cb: (cmd: { requestId?: string; action: string; payload?: Record<string, unknown> }) => void,
  ) => () => void;
  respondAgentCommand?: (requestId: string, result: unknown) => void;
  syncLocalMirror?: (snapshot: Record<string, unknown>) => Promise<void>;
  getPendingMirrorMutations?: () => Promise<Array<{ id: string; op: string; data: unknown }>>;
  ackMirrorMutations?: (ids: string[]) => Promise<void>;
  secretStore?: (payload: {
    action: 'get' | 'set' | 'delete';
    key: string;
    value?: string;
  }) => Promise<{ ok: boolean; value?: string | null; error?: string }>;
  aiProxyRequest?: (req: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }) => Promise<{ ok: boolean; status: number; body?: string; error?: string }>;
}

export interface AndroidDownloadProgressEvent {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface RiglineUpdaterPlugin {
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openUnknownSourcesSettings(): Promise<void>;
  downloadAndInstall(options: {
    url: string;
    fileName?: string;
    sha256?: string;
  }): Promise<{ status: string; filePath?: string }>;
  installDownloadedApk(options: { filePath: string }): Promise<{ status?: string }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: AndroidDownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

const RiglineUpdater = registerPlugin<RiglineUpdaterPlugin>('RiglineUpdater');

export interface UpdateCheckResult extends UpdateInfo {
  platform: RuntimePlatform;
  status: 'available' | 'up-to-date' | 'offline' | 'dev-mode' | 'error';
  offline: boolean;
  sha256?: string;
  windowsDownloadUrl?: string;
  androidDownloadUrl?: string;
  error?: string;
}

export interface UpdateDownloadProgress {
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  bytesPerSecond?: number;
}

export interface UpdateDownloadResult {
  status: 'downloaded' | 'installing' | 'needs_permission' | 'opened_external' | 'error';
  filePath?: string;
  error?: string;
}

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

interface AndroidLatestManifest {
  version?: string;
  versionCode?: number;
  tag?: string;
  assetName?: string;
  downloadUrl?: string;
  sha256?: string;
  releaseNotes?: string;
  publishedAt?: string;
}

// ─── Platform Helpers ─────────────────────────────────────────────────────────

export function getDesktopBridge(): RiglineDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { riglineDesktop?: RiglineDesktopBridge }).riglineDesktop;
  return candidate && candidate.isElectron ? candidate : null;
}

export function getRuntimePlatform(): RuntimePlatform {
  if (getDesktopBridge()) return 'electron';
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      return 'android';
    }
  } catch {
    // ignore in non-Capacitor test contexts
  }
  return 'web';
}

export async function getCurrentAppVersion(): Promise<string> {
  const desktop = getDesktopBridge();
  if (desktop) {
    try {
      const version = await desktop.getVersion();
      if (version) return normalizeVersion(version);
    } catch {
      return APP_VERSION;
    }
  }

  if (getRuntimePlatform() === 'android') {
    try {
      const info = await CapacitorApp.getInfo();
      if (info?.version) return normalizeVersion(info.version);
    } catch {
      return APP_VERSION;
    }
  }

  return APP_VERSION;
}

export async function openExternalUrl(url: string): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    await desktop.openExternal(url);
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

// ─── Semver Utilities ─────────────────────────────────────────────────────────

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

/**
 * Compares two semver strings (e.g. "1.2.0" vs "1.1.9").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const cleanA = normalizeVersion(a).split('-')[0];
  const cleanB = normalizeVersion(b).split('-')[0];
  const partsA = cleanA.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const partsB = cleanB.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const maxLen = Math.max(partsA.length, partsB.length, 3);

  for (let i = 0; i < maxLen; i++) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}

// ─── Network Helpers ──────────────────────────────────────────────────────────

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isLikelyNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /Failed to fetch|NetworkError|Load failed|ENOTFOUND|ETIMEDOUT|ECONN|AbortError|offline|internet/i.test(
    msg,
  );
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 12_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGitHubLatestRelease(): Promise<{
  latestVersion: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt?: string;
  windowsAsset?: GitHubReleaseAsset;
  androidApkAsset?: GitHubReleaseAsset;
  androidManifest?: AndroidLatestManifest;
}> {
  const release = await fetchJsonWithTimeout<GitHubReleaseResponse>(GITHUB_RELEASES_API);
  const assets = Array.isArray(release.assets) ? release.assets : [];

  const windowsAsset = assets.find((a) => /\.exe$/i.test(a.name));
  const androidApkAsset = assets.find((a) => /\.apk$/i.test(a.name));
  const manifestAsset = assets.find((a) => a.name.toLowerCase() === 'android-latest.json');

  let androidManifest: AndroidLatestManifest | undefined;
  if (manifestAsset?.browser_download_url) {
    try {
      androidManifest = await fetchJsonWithTimeout<AndroidLatestManifest>(
        manifestAsset.browser_download_url,
        8_000,
      );
    } catch {
      // Fallback gracefully to direct APK asset metadata
    }
  }

  const tagVersion = normalizeVersion(release.tag_name || release.name || APP_VERSION);
  const latestVersion = androidManifest?.version
    ? normalizeVersion(androidManifest.version)
    : tagVersion;

  return {
    latestVersion,
    releaseNotes: androidManifest?.releaseNotes || release.body || '',
    releaseUrl: release.html_url || GITHUB_RELEASES_PAGE,
    publishedAt: androidManifest?.publishedAt || release.published_at,
    windowsAsset,
    androidApkAsset,
    androidManifest,
  };
}

// ─── Main Update Check API ────────────────────────────────────────────────────

export async function checkForUpdates(options?: {
  silent?: boolean;
}): Promise<UpdateCheckResult> {
  const platform = getRuntimePlatform();
  const currentVersion = await getCurrentAppVersion();
  const silent = Boolean(options?.silent);

  const offlineResult = (): UpdateCheckResult => ({
    platform,
    status: 'offline',
    offline: true,
    currentVersion,
    latestVersion: currentVersion,
    hasUpdate: false,
    releaseNotes: '',
    releaseUrl: GITHUB_RELEASES_PAGE,
  });

  if (isNavigatorOffline()) {
    return offlineResult();
  }

  // 1. Windows Electron path
  const desktop = getDesktopBridge();
  if (platform === 'electron' && desktop) {
    try {
      const res = await desktop.checkForUpdates();
      if (res.offline || res.status === 'offline') {
        return offlineResult();
      }
      if (res.status === 'dev-mode' || res.status === 'unavailable') {
        return {
          platform,
          status: 'dev-mode',
          offline: false,
          currentVersion,
          latestVersion: currentVersion,
          hasUpdate: false,
          releaseNotes: '',
          releaseUrl: GITHUB_RELEASES_PAGE,
          error: silent ? undefined : res.error,
        };
      }
      if (res.status === 'available' && res.version) {
        const latestVersion = normalizeVersion(res.version);
        const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
        return {
          platform,
          status: hasUpdate ? 'available' : 'up-to-date',
          offline: false,
          currentVersion,
          latestVersion: hasUpdate ? latestVersion : currentVersion,
          hasUpdate,
          releaseNotes: hasUpdate ? res.releaseNotes || '' : '',
          releaseUrl: GITHUB_RELEASES_PAGE,
          publishedAt: hasUpdate ? res.releaseDate : undefined,
        };
      }
      if (res.status === 'up-to-date') {
        return {
          platform,
          status: 'up-to-date',
          offline: false,
          currentVersion,
          latestVersion: currentVersion,
          hasUpdate: false,
          releaseNotes: '',
          releaseUrl: GITHUB_RELEASES_PAGE,
        };
      }
      return {
        platform,
        status: 'error',
        offline: false,
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseNotes: '',
        releaseUrl: GITHUB_RELEASES_PAGE,
        error: silent ? undefined : res.error || 'Update check failed.',
      };
    } catch (err) {
      const offline = isLikelyNetworkError(err);
      if (silent || offline) return offlineResult();
      return {
        platform,
        status: 'error',
        offline: false,
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseNotes: '',
        releaseUrl: GITHUB_RELEASES_PAGE,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // 2. Android Capacitor & Web path (GitHub Releases API)
  try {
    const release = await fetchGitHubLatestRelease();
    const hasUpdate = compareSemver(release.latestVersion, currentVersion) > 0;

    const androidDownloadUrl =
      release.androidManifest?.downloadUrl || release.androidApkAsset?.browser_download_url;
    const windowsDownloadUrl = release.windowsAsset?.browser_download_url;

    const preferredDownloadUrl =
      platform === 'android' ? androidDownloadUrl : windowsDownloadUrl || androidDownloadUrl;
    const assetName =
      platform === 'android'
        ? release.androidManifest?.assetName || release.androidApkAsset?.name
        : release.windowsAsset?.name;
    const assetSize =
      platform === 'android' ? release.androidApkAsset?.size : release.windowsAsset?.size;

    return {
      platform,
      status: hasUpdate ? 'available' : 'up-to-date',
      offline: false,
      currentVersion,
      latestVersion: release.latestVersion,
      hasUpdate,
      releaseNotes: release.releaseNotes,
      releaseUrl: release.releaseUrl,
      publishedAt: release.publishedAt,
      downloadUrl: preferredDownloadUrl,
      assetName,
      assetSize,
      sha256: release.androidManifest?.sha256,
      windowsDownloadUrl,
      androidDownloadUrl,
    };
  } catch (err) {
    const offline = isLikelyNetworkError(err);
    if (silent || offline) {
      return offlineResult();
    }
    return {
      platform,
      status: 'error',
      offline: false,
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseNotes: '',
      releaseUrl: GITHUB_RELEASES_PAGE,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ─── Download & Install Flow ──────────────────────────────────────────────────

/**
 * Downloads (and on Android, directly launches PackageInstaller for) an available update.
 */
export async function downloadUpdate(
  update: UpdateCheckResult,
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<UpdateDownloadResult> {
  const platform = getRuntimePlatform();

  // 1. Windows Electron via electron-updater IPC
  const desktop = getDesktopBridge();
  if (platform === 'electron' && desktop) {
    let unsub: (() => void) | null = null;
    try {
      unsub = desktop.onUpdaterEvent((ev) => {
        if (ev.type === 'progress' && ev.data && onProgress) {
          onProgress({
            percent: Number(ev.data.percent ?? 0),
            transferredBytes: Number(ev.data.transferred ?? 0),
            totalBytes: Number(ev.data.total ?? 0),
            bytesPerSecond: Number(ev.data.bytesPerSecond ?? 0),
          });
        }
      });

      const res = await desktop.downloadUpdate();
      if (!res.ok) {
        return { status: 'error', error: res.error || 'Failed to download Windows update.' };
      }
      onProgress?.({ percent: 100, transferredBytes: 1, totalBytes: 1 });
      return { status: 'downloaded' };
    } catch (err) {
      return {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      unsub?.();
    }
  }

  // 2. Android Capacitor via native RiglineUpdater plugin
  if (platform === 'android') {
    const apkUrl = update.androidDownloadUrl || update.downloadUrl;
    if (!apkUrl) {
      await openExternalUrl(update.releaseUrl || GITHUB_RELEASES_PAGE);
      return { status: 'opened_external' };
    }

    let listenerHandle: PluginListenerHandle | null = null;
    try {
      if (onProgress) {
        listenerHandle = await RiglineUpdater.addListener('downloadProgress', (ev) => {
          onProgress({
            percent: Number(ev.percent ?? 0),
            transferredBytes: Number(ev.downloadedBytes ?? 0),
            totalBytes: Number(ev.totalBytes ?? 0),
          });
        });
      }

      const fileName = update.assetName || `RigLine-Pro-${update.latestVersion}.apk`;
      const result = await RiglineUpdater.downloadAndInstall({
        url: apkUrl,
        fileName,
        sha256: update.sha256,
      });

      if (result.status === 'needs_permission') {
        return {
          status: 'needs_permission',
          filePath: result.filePath,
        };
      }

      return {
        status: 'installing',
        filePath: result.filePath,
      };
    } catch (err) {
      return {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (listenerHandle) {
        await listenerHandle.remove().catch(() => {});
      }
    }
  }

  // 3. Web fallback: open direct asset or GitHub release page
  await openExternalUrl(update.downloadUrl || update.releaseUrl || GITHUB_RELEASES_PAGE);
  return { status: 'opened_external' };
}

/**
 * Triggers Electron quitAndInstall after update has been downloaded.
 */
export function installDownloadedWindowsUpdate(): void {
  const desktop = getDesktopBridge();
  desktop?.installUpdate();
}

/**
 * Android helpers for "Install Unknown Apps" permission flow when `needs_permission` is returned.
 */
export async function canAndroidInstallPackages(): Promise<boolean> {
  if (getRuntimePlatform() !== 'android') return false;
  try {
    const res = await RiglineUpdater.canRequestPackageInstalls();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function openAndroidUnknownSourcesSettings(): Promise<void> {
  if (getRuntimePlatform() !== 'android') return;
  await RiglineUpdater.openUnknownSourcesSettings();
}

export async function retryInstallDownloadedApk(
  filePath: string,
): Promise<'installing' | 'needs_permission' | 'noop'> {
  if (getRuntimePlatform() !== 'android') return 'noop';
  const res = await RiglineUpdater.installDownloadedApk({ filePath });
  return res?.status === 'needs_permission' ? 'needs_permission' : 'installing';
}

/**
 * Subscribes to native desktop updater events (noop on non-Electron platforms).
 */
export function subscribeDesktopUpdaterEvents(
  cb: (event: { type: string; data?: Record<string, unknown> }) => void,
): () => void {
  const desktop = getDesktopBridge();
  if (!desktop) return () => {};
  return desktop.onUpdaterEvent(cb);
}
