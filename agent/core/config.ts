/**
 * RigLine Pro Agent Core — Configuration & Paths
 *
 * Resolves %APPDATA%/RigLine Pro (Windows) or ~/.config/rigline-pro (POSIX)
 * for persistent agent config, bridge token discovery, and offline local mirror.
 * NEVER writes anything to stdout (MCP stdio safety).
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { AgentSafetyMode, Language, UnitSystem } from '../../src/types/domain';

export type TransportMode = 'auto' | 'cloud' | 'local';

export interface AgentConfig {
  mode: TransportMode;
  safetyMode: AgentSafetyMode;
  workspaceId?: string;
  rigId?: string;
  reelId?: string;
  language: Language;
  unitSystem: UnitSystem;
  bridgePort: number;
  updatedAt: string;
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  mode: 'auto',
  safetyMode: 'smart_safe',
  language: 'en',
  unitSystem: 'imperial',
  bridgePort: 17892,
  updatedAt: new Date(0).toISOString(),
};

export function getRigLineAppDataDir(): string {
  if (process.env.RIGLINE_DATA_DIR?.trim()) {
    return path.resolve(process.env.RIGLINE_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'RigLine Pro');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'RigLine Pro');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'rigline-pro');
}

export function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function getAgentConfigPath(): string {
  return path.join(getRigLineAppDataDir(), 'agent-config.json');
}

export function getAuthVaultPath(): string {
  return path.join(getRigLineAppDataDir(), 'agent-auth.vault.json');
}

export function getBridgeTokenFilePath(): string {
  return path.join(getRigLineAppDataDir(), 'bridge-token.json');
}

export function getLocalMirrorPath(): string {
  return path.join(getRigLineAppDataDir(), 'local-state.json');
}

export function loadAgentConfig(): AgentConfig {
  const cfgPath = getAgentConfigPath();
  try {
    if (!fs.existsSync(cfgPath)) {
      return { ...DEFAULT_AGENT_CONFIG };
    }
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AgentConfig>;
    return {
      ...DEFAULT_AGENT_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_AGENT_CONFIG };
  }
}

export function saveAgentConfig(patch: Partial<AgentConfig>): AgentConfig {
  const dir = getRigLineAppDataDir();
  ensureDir(dir);
  const next: AgentConfig = {
    ...loadAgentConfig(),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(getAgentConfigPath(), JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  return next;
}

export function readBridgeDiscovery(): { port: number; token: string; enabled: boolean } | null {
  const filePath = getBridgeTokenFilePath();
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as { port?: number; token?: string; enabled?: boolean };
    if (!parsed.token || parsed.enabled === false) return null;
    return {
      port: Number(parsed.port) || 17892,
      token: String(parsed.token),
      enabled: true,
    };
  } catch {
    return null;
  }
}
