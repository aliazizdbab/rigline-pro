'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (err) {
  console.warn('[RigLine] electron-updater unavailable:', err && err.message ? err.message : err);
}

const APP_TITLE = 'RigLine Pro';
const PREFERRED_PORT = 17891;
const GITHUB_OWNER = 'aliazizdbab';
const GITHUB_REPO = 'rigline-pro';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {http.Server | null} */
let staticServer = null;
let updaterInitialized = false;

function isOfflineError(err) {
  const msg = String((err && (err.code || err.message)) || err || '');
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_|net::ERR_/i.test(
    msg
  );
}

function normalizeReleaseNotes(releaseNotes) {
  if (!releaseNotes) return '';
  if (typeof releaseNotes === 'string') return releaseNotes;
  if (Array.isArray(releaseNotes)) {
    return releaseNotes
      .map((entry) => {
        if (!entry) return '';
        if (typeof entry === 'string') return entry;
        const header = entry.version ? `### v${entry.version}\n` : '';
        return `${header}${entry.note || ''}`;
      })
      .filter(Boolean)
      .join('\n\n');
  }
  return String(releaseNotes);
}

function emitUpdaterEvent(type, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('rigline:updater-event', { type, data });
  }
}

function resolveAppIcon() {
  const assetsDir = path.join(__dirname, '..', 'assets');
  const icoPath = path.join(assetsDir, 'icon.ico');
  const pngPath = path.join(assetsDir, 'icon.png');
  if (process.platform === 'win32' && fs.existsSync(icoPath)) {
    return icoPath;
  }
  if (fs.existsSync(pngPath)) {
    return pngPath;
  }
  return undefined;
}

function isAllowedAuthPopup(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'accounts.google.com' ||
      host === 'apis.google.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

/**
 * Starts a local loopback HTTP server bound strictly to 127.0.0.1 serving dist/.
 * Prefers port 17891 and falls back to an OS-assigned ephemeral port if unavailable.
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
function startStaticServer() {
  const distDir = path.resolve(__dirname, '..', 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');

  const requestHandler = (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let pathname = '/';
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (pathname === '/' || pathname === '') {
      pathname = '/index.html';
    }

    const candidatePath = path.resolve(distDir, `.${pathname}`);
    const isInsideDist =
      candidatePath === distDir || candidatePath.startsWith(distDir + path.sep);

    if (!isInsideDist) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let filePath = candidatePath;
    let stat = null;
    try {
      stat = fs.statSync(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        stat = fs.statSync(filePath);
      }
    } catch {
      // SPA fallback for client-side routes without file extensions
      const ext = path.extname(pathname);
      if (!ext && fs.existsSync(indexHtmlPath)) {
        filePath = indexHtmlPath;
        stat = fs.statSync(filePath);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isImmutableAsset = pathname.startsWith('/assets/') && ext !== '.html';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': isImmutableAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    });
    stream.pipe(res);
  };

  const listenOnPort = (port) =>
    new Promise((resolve, reject) => {
      const server = http.createServer(requestHandler);
      server.once('error', (err) => {
        server.close();
        reject(err);
      });
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve({ server, port: boundPort });
      });
    });

  return listenOnPort(PREFERRED_PORT).catch((err) => {
    if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
      return listenOnPort(0);
    }
    throw err;
  });
}

function setupAutoUpdater() {
  if (!autoUpdater || updaterInitialized) return;
  updaterInitialized = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  if (app.isPackaged) {
    try {
      autoUpdater.setFeedURL({
        provider: 'github',
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        releaseType: 'release',
      });
    } catch (err) {
      console.warn('[RigLine] Failed to set updater feed URL:', err && err.message ? err.message : err);
    }
  }

  autoUpdater.on('checking-for-update', () => {
    emitUpdaterEvent('checking');
  });

  autoUpdater.on('update-available', (info) => {
    emitUpdaterEvent('available', {
      version: info && info.version ? info.version : undefined,
      releaseNotes: normalizeReleaseNotes(info && info.releaseNotes),
      releaseDate: info && info.releaseDate ? String(info.releaseDate) : undefined,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    emitUpdaterEvent('not-available', {
      version: (info && info.version) || app.getVersion(),
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    emitUpdaterEvent('progress', {
      percent: progress && typeof progress.percent === 'number' ? progress.percent : 0,
      bytesPerSecond: progress && progress.bytesPerSecond ? progress.bytesPerSecond : 0,
      transferred: progress && progress.transferred ? progress.transferred : 0,
      total: progress && progress.total ? progress.total : 0,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    emitUpdaterEvent('downloaded', {
      version: info && info.version ? info.version : undefined,
      releaseNotes: normalizeReleaseNotes(info && info.releaseNotes),
      releaseDate: info && info.releaseDate ? String(info.releaseDate) : undefined,
    });
  });

  autoUpdater.on('error', (err) => {
    const message = (err && err.message) || String(err || 'Unknown updater error');
    emitUpdaterEvent('error', {
      message,
      offline: isOfflineError(err),
    });
  });
}

function registerIpcHandlers() {
  ipcMain.handle('rigline:get-version', () => app.getVersion());

  ipcMain.handle('rigline:check-for-updates', async () => {
    const currentVersion = app.getVersion();
    if (!autoUpdater) {
      return {
        status: 'unavailable',
        version: currentVersion,
        error: 'Auto-updater module is not available.',
      };
    }
    if (!app.isPackaged) {
      return {
        status: 'dev-mode',
        version: currentVersion,
        error: 'Auto-updater runs only in packaged builds.',
      };
    }

    try {
      const result = await autoUpdater.checkForUpdates();
      const info = result && result.updateInfo ? result.updateInfo : null;
      const latestVersion = info && info.version ? String(info.version) : currentVersion;
      const isAvailable =
        Boolean(result && result.isUpdateAvailable) ||
        (latestVersion !== currentVersion && Boolean(info && info.version));

      if (isAvailable) {
        return {
          status: 'available',
          version: latestVersion,
          releaseNotes: normalizeReleaseNotes(info && info.releaseNotes),
          releaseDate: info && info.releaseDate ? String(info.releaseDate) : undefined,
        };
      }

      return {
        status: 'up-to-date',
        version: currentVersion,
      };
    } catch (err) {
      const offline = isOfflineError(err);
      const message = (err && err.message) || String(err || 'Update check failed');
      return {
        status: offline ? 'offline' : 'error',
        version: currentVersion,
        offline,
        error: message,
      };
    }
  });

  ipcMain.handle('rigline:download-update', async () => {
    if (!autoUpdater) {
      return { ok: false, error: 'Auto-updater module is not available.' };
    }
    if (!app.isPackaged) {
      return { ok: false, error: 'Update download is only available in packaged builds.' };
    }
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: (err && err.message) || String(err || 'Failed to download update'),
      };
    }
  });

  ipcMain.on('rigline:install-update', () => {
    if (!autoUpdater || !app.isPackaged) return;
    try {
      autoUpdater.quitAndInstall(false, true);
    } catch (err) {
      console.error('[RigLine] quitAndInstall error:', err);
    }
  });

  ipcMain.handle('rigline:save-file', async (_event, options) => {
    try {
      const safeOptions = options && typeof options === 'object' ? options : {};
      const dialogResult = await dialog.showSaveDialog(mainWindow || undefined, {
        defaultPath: typeof safeOptions.defaultPath === 'string' ? safeOptions.defaultPath : undefined,
        filters: Array.isArray(safeOptions.filters) ? safeOptions.filters : undefined,
      });

      if (dialogResult.canceled || !dialogResult.filePath) {
        return { saved: false, canceled: true };
      }

      const rawBase64 = typeof safeOptions.base64Data === 'string' ? safeOptions.base64Data : '';
      const cleanBase64 = rawBase64.includes(',') && rawBase64.startsWith('data:')
        ? rawBase64.slice(rawBase64.indexOf(',') + 1)
        : rawBase64;
      const buffer = Buffer.from(cleanBase64, 'base64');

      await fs.promises.writeFile(dialogResult.filePath, buffer);
      return { saved: true, filePath: dialogResult.filePath, canceled: false };
    } catch (err) {
      console.error('[RigLine] save-file error:', err);
      return { saved: false, canceled: false };
    }
  });

  ipcMain.handle('rigline:open-external', async (_event, rawUrl) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
        await shell.openExternal(parsed.toString());
      }
    } catch (err) {
      console.warn('[RigLine] Blocked invalid external URL:', err && err.message ? err.message : err);
    }
  });
}

async function createMainWindow() {
  const win = new BrowserWindow({
    title: APP_TITLE,
    icon: resolveAppIcon(),
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0B1120',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          backgroundColor: '#0B1120',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }

    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.toString()).catch(() => {});
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await win.loadURL(devServerUrl);
    return;
  }

  if (!staticServer) {
    const started = await startStaticServer();
    staticServer = started.server;
    await win.loadURL(`http://localhost:${started.port}`);
  } else {
    const addr = staticServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT;
    await win.loadURL(`http://localhost:${port}`);
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    setupAutoUpdater();
    registerIpcHandlers();
    await createMainWindow();

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createMainWindow();
      }
    });
  }).catch((err) => {
    console.error('[RigLine] Failed during startup:', err);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('will-quit', () => {
    if (staticServer) {
      try {
        staticServer.close();
      } catch {
        // ignore close errors during shutdown
      }
      staticServer = null;
    }
  });
}
