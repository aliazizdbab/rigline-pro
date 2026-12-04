'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('riglineDesktop', {
  isElectron: true,

  /** @returns {Promise<string>} */
  getVersion: () => ipcRenderer.invoke('rigline:get-version'),

  /** @returns {Promise<any>} */
  checkForUpdates: () => ipcRenderer.invoke('rigline:check-for-updates'),

  /** @returns {Promise<{ ok: boolean; error?: string }>} */
  downloadUpdate: () => ipcRenderer.invoke('rigline:download-update'),

  /** @returns {void} */
  installUpdate: () => {
    ipcRenderer.send('rigline:install-update');
  },

  /** @param {(event: { type: string; data?: any }) => void} cb */
  onUpdaterEvent: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_ipcEvent, payload) => cb(payload);
    ipcRenderer.on('rigline:updater-event', listener);
    return () => ipcRenderer.removeListener('rigline:updater-event', listener);
  },

  /** @param {{ defaultPath: string; filters: Array<{ name: string; extensions: string[] }>; base64Data: string }} options */
  saveFile: (options) => ipcRenderer.invoke('rigline:save-file', options),

  /** @param {string} url */
  openExternal: (url) => ipcRenderer.invoke('rigline:open-external', url),

  /** @returns {Promise<{ ok: boolean; idToken?: string; accessToken?: string; error?: string }>} */
  startGoogleOAuth: () => ipcRenderer.invoke('rigline:google-oauth-start'),

  /** @param {{ html: string; orientation?: 'portrait' | 'landscape' }} options */
  renderPdf: (options) => ipcRenderer.invoke('rigline:render-pdf', options),

  /** @param {{ title: string; body: string; page?: string }} options */
  showNotification: (options) => ipcRenderer.invoke('rigline:show-notification', options),

  /** @returns {Promise<any>} */
  getAgentBridgeInfo: () => ipcRenderer.invoke('rigline:get-agent-bridge-info'),

  /** @param {{ enabled?: boolean; regenerateToken?: boolean }} options */
  setAgentBridgeConfig: (options) => ipcRenderer.invoke('rigline:set-agent-bridge-config', options),

  /** @param {'claude' | 'cursor' | 'antigravity' | 'vscode' | 'gemini'} target */
  installMcpConfig: (target) => ipcRenderer.invoke('rigline:install-mcp-config', target),

  /** @param {(cmd: { requestId?: string; action: string; payload?: any }) => void} cb */
  onAgentCommand: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const listener = (_ipcEvent, payload) => cb(payload);
    ipcRenderer.on('rigline:agent-command', listener);
    return () => ipcRenderer.removeListener('rigline:agent-command', listener);
  },

  /** @param {string} requestId @param {any} result */
  respondAgentCommand: (requestId, result) => {
    ipcRenderer.send('rigline:agent-command-response', { requestId, result });
  },

  /** @param {any} snapshot */
  syncLocalMirror: (snapshot) => ipcRenderer.invoke('rigline:sync-local-mirror', snapshot),

  /** @returns {Promise<Array<any>>} */
  getPendingMirrorMutations: () => ipcRenderer.invoke('rigline:get-pending-mirror-mutations'),

  /** @param {string[]} ids */
  ackMirrorMutations: (ids) => ipcRenderer.invoke('rigline:ack-mirror-mutations', ids),

  /** @param {{ action: 'get' | 'set' | 'delete'; key: string; value?: string }} payload */
  secretStore: (payload) => ipcRenderer.invoke('rigline:secret-store', payload),

  /** @param {{ url: string; method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number }} req */
  aiProxyRequest: (req) => ipcRenderer.invoke('rigline:ai-proxy-request', req),
});
