'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('riglineDesktop', {
  isElectron: true,

  /**
   * @returns {Promise<string>}
   */
  getVersion: () => ipcRenderer.invoke('rigline:get-version'),

  /**
   * @returns {Promise<{ status: string; version?: string; releaseNotes?: string; releaseDate?: string; error?: string; offline?: boolean }>}
   */
  checkForUpdates: () => ipcRenderer.invoke('rigline:check-for-updates'),

  /**
   * @returns {Promise<{ ok: boolean; error?: string }>}
   */
  downloadUpdate: () => ipcRenderer.invoke('rigline:download-update'),

  /**
   * @returns {void}
   */
  installUpdate: () => {
    ipcRenderer.send('rigline:install-update');
  },

  /**
   * Subscribe to auto-updater progress and lifecycle events.
   * @param {(event: { type: string; data?: any }) => void} cb
   * @returns {() => void} unsubscribe function
   */
  onUpdaterEvent: (cb) => {
    if (typeof cb !== 'function') {
      return () => {};
    }
    const listener = (_ipcEvent, payload) => {
      cb(payload);
    };
    ipcRenderer.on('rigline:updater-event', listener);
    return () => {
      ipcRenderer.removeListener('rigline:updater-event', listener);
    };
  },

  /**
   * Prompt native Save dialog and write base64-encoded file contents.
   * @param {{ defaultPath: string; filters: Array<{ name: string; extensions: string[] }>; base64Data: string }} options
   * @returns {Promise<{ saved: boolean; filePath?: string; canceled?: boolean }>}
   */
  saveFile: (options) => ipcRenderer.invoke('rigline:save-file', options),

  /**
   * Open an external http/https URL in the OS default browser.
   * @param {string} url
   * @returns {Promise<void>}
   */
  openExternal: (url) => ipcRenderer.invoke('rigline:open-external', url),
});
