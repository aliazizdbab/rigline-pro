/**
 * RigLine Pro — Local-Only Secret & AI Provider Configuration Store
 *
 * Security Guarantee: API keys are NEVER synced to Firebase/Firestore.
 *  - Windows Desktop (Electron): encrypted via OS DPAPI (`safeStorage`)
 *  - Android (Capacitor): stored locally via `@capacitor/preferences`
 *  - Web preview: stored in browser `localStorage`
 */

import { Preferences } from '@capacitor/preferences';
import { getDesktopBridge, getRuntimePlatform } from './updater';

export type AiProviderKind =
  | 'local_rules'
  | 'ollama'
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'openai'
  | 'claude'
  | 'custom';

export interface SmartImportProviderConfig {
  provider: AiProviderKind;
  endpointUrl: string;
  model: string;
  apiKey: string;
}

const CONFIG_STORAGE_KEY = 'rigline_smart_import_config_v1';
const API_KEY_SECRET_NAME = 'smart_import_api_key';

export const DEFAULT_PROVIDER_SETTINGS: Record<
  AiProviderKind,
  { endpointUrl: string; model: string; requiresKey: boolean; supportsVision: boolean }
> = {
  local_rules: {
    endpointUrl: '',
    model: 'built-in-parser',
    requiresKey: false,
    supportsVision: false,
  },
  ollama: {
    endpointUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:7b',
    requiresKey: false,
    supportsVision: true,
  },
  gemini: {
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    requiresKey: true,
    supportsVision: true,
  },
  groq: {
    endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'llama-3.3-70b-versatile',
    requiresKey: true,
    supportsVision: false,
  },
  openrouter: {
    endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'google/gemma-3-27b-it:free',
    requiresKey: true,
    supportsVision: true,
  },
  openai: {
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    requiresKey: true,
    supportsVision: true,
  },
  claude: {
    endpointUrl: 'https://api.anthropic.com/v1/messages',
    model: 'claude-3-5-sonnet-latest',
    requiresKey: true,
    supportsVision: true,
  },
  custom: {
    endpointUrl: 'http://127.0.0.1:1234/v1/chat/completions',
    model: 'local-model',
    requiresKey: false,
    supportsVision: false,
  },
};

async function readSecret(name: string): Promise<string> {
  const bridge = getDesktopBridge();
  if (bridge?.secretStore) {
    const res = await bridge.secretStore({ action: 'get', key: name });
    return res.ok && res.value ? res.value : '';
  }
  const platform = getRuntimePlatform();
  if (platform === 'android') {
    const { value } = await Preferences.get({ key: `secret_${name}` });
    return value ?? '';
  }
  if (typeof localStorage !== 'undefined') {
    return localStorage.getItem(`rigline_secret_${name}`) ?? '';
  }
  return '';
}

async function writeSecret(name: string, value: string): Promise<void> {
  const bridge = getDesktopBridge();
  if (bridge?.secretStore) {
    await bridge.secretStore({ action: value ? 'set' : 'delete', key: name, value });
    return;
  }
  const platform = getRuntimePlatform();
  if (platform === 'android') {
    if (value) {
      await Preferences.set({ key: `secret_${name}`, value });
    } else {
      await Preferences.remove({ key: `secret_${name}` });
    }
    return;
  }
  if (typeof localStorage !== 'undefined') {
    if (value) localStorage.setItem(`rigline_secret_${name}`, value);
    else localStorage.removeItem(`rigline_secret_${name}`);
  }
}

export async function loadSmartImportConfig(): Promise<SmartImportProviderConfig> {
  let provider: AiProviderKind = 'local_rules';
  let endpointUrl = DEFAULT_PROVIDER_SETTINGS.local_rules.endpointUrl;
  let model = DEFAULT_PROVIDER_SETTINGS.local_rules.model;

  try {
    let raw: string | null = null;
    if (getRuntimePlatform() === 'android') {
      const res = await Preferences.get({ key: CONFIG_STORAGE_KEY });
      raw = res.value;
    } else if (typeof localStorage !== 'undefined') {
      raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    }
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SmartImportProviderConfig>;
      if (parsed.provider && parsed.provider in DEFAULT_PROVIDER_SETTINGS) {
        provider = parsed.provider;
        endpointUrl = parsed.endpointUrl ?? DEFAULT_PROVIDER_SETTINGS[provider].endpointUrl;
        model = parsed.model ?? DEFAULT_PROVIDER_SETTINGS[provider].model;
      }
    }
  } catch {
    // ignore malformed local config
  }

  const apiKey = await readSecret(`${API_KEY_SECRET_NAME}_${provider}`);
  return { provider, endpointUrl, model, apiKey };
}

export async function saveSmartImportConfig(config: SmartImportProviderConfig): Promise<void> {
  const meta = JSON.stringify({
    provider: config.provider,
    endpointUrl: config.endpointUrl,
    model: config.model,
  });

  if (getRuntimePlatform() === 'android') {
    await Preferences.set({ key: CONFIG_STORAGE_KEY, value: meta });
  } else if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CONFIG_STORAGE_KEY, meta);
  }

  await writeSecret(`${API_KEY_SECRET_NAME}_${config.provider}`, config.apiKey.trim());
}
