'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Notification, safeStorage } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (err) {
  console.warn('[RigLine] electron-updater unavailable:', err && err.message ? err.message : err);
}

const APP_TITLE = 'RigLine Pro';
const PREFERRED_PORT = 17891;
const PREFERRED_BRIDGE_PORT = 17892;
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
/** @type {http.Server | null} */
let bridgeServer = null;
let bridgePort = PREFERRED_BRIDGE_PORT;
let updaterInitialized = false;

/** @type {Map<string, { resolve: (val: any) => void; timer: NodeJS.Timeout }>} */
const pendingDesktopOAuth = new Map();
/** @type {Map<string, { resolve: (val: any) => void; timer: NodeJS.Timeout }>} */
const pendingAgentCommands = new Map();
/** @type {Array<{ id: string; timestamp: string; op: string; collectionName: string; docId: string; data?: any }>} */
const pendingMirrorMutations = [];

function getSharedDataDir() {
  if (process.env.RIGLINE_DATA_DIR && process.env.RIGLINE_DATA_DIR.trim()) {
    return path.resolve(process.env.RIGLINE_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    return path.join(app.getPath('appData'), 'RigLine Pro');
  }
  if (process.platform === 'darwin') {
    return path.join(app.getPath('appData'), 'RigLine Pro');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'rigline-pro');
}

function getBridgeTokenPath() {
  return path.join(getSharedDataDir(), 'bridge-token.json');
}

function getLocalMirrorPath() {
  return path.join(getSharedDataDir(), 'local-state.json');
}

function ensureSharedDir() {
  const dir = getSharedDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadOrCreateBridgeConfig() {
  ensureSharedDir();
  const cfgPath = getBridgeTokenPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 16) {
        return {
          port: Number(parsed.port) || PREFERRED_BRIDGE_PORT,
          token: parsed.token,
          enabled: parsed.enabled !== false,
        };
      }
    }
  } catch {
    // Recreate invalid bridge config below
  }
  const initial = {
    port: PREFERRED_BRIDGE_PORT,
    token: crypto.randomBytes(32).toString('hex'),
    enabled: true,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(cfgPath, JSON.stringify(initial, null, 2), { encoding: 'utf8', mode: 0o600 });
  return initial;
}

function saveBridgeConfig(next) {
  ensureSharedDir();
  const cfgPath = getBridgeTokenPath();
  const payload = {
    port: Number(next.port) || bridgePort || PREFERRED_BRIDGE_PORT,
    token: String(next.token),
    enabled: next.enabled !== false,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  return payload;
}

function buildAgentBridgeInfo() {
  const cfg = loadOrCreateBridgeConfig();
  const resourcesBase = app.isPackaged
    ? process.resourcesPath
    : path.resolve(__dirname, '..');
  const mcpCmdPath = app.isPackaged
    ? path.join(resourcesBase, 'bin', 'rigline-mcp.cmd')
    : path.join(resourcesBase, 'scripts', 'bin', 'rigline-mcp.cmd');
  const cliCmdPath = app.isPackaged
    ? path.join(resourcesBase, 'bin', 'rigline.cmd')
    : path.join(resourcesBase, 'scripts', 'bin', 'rigline.cmd');
  const mcpMjsPath = app.isPackaged
    ? path.join(resourcesBase, 'dist-agent', 'mcp.mjs')
    : path.join(resourcesBase, 'dist-agent', 'mcp.mjs');
  const skillPath = app.isPackaged
    ? path.join(resourcesBase, 'skills', 'rigline-ddr-analyst', 'SKILL.md')
    : path.join(resourcesBase, 'skills', 'rigline-ddr-analyst', 'SKILL.md');

  const serverCommand = app.isPackaged
    ? { command: mcpCmdPath, args: [] }
    : { command: 'node', args: [mcpMjsPath] };

  return {
    enabled: cfg.enabled,
    port: bridgePort || cfg.port,
    token: cfg.token,
    mcpCmdPath,
    cliCmdPath,
    mcpMjsPath,
    skillPath,
    isPackaged: app.isPackaged,
    configs: {
      antigravity: JSON.stringify({ mcpServers: { 'rigline-pro': serverCommand } }, null, 2),
      claudeDesktop: JSON.stringify({ mcpServers: { 'rigline-pro': serverCommand } }, null, 2),
      cursor: JSON.stringify({ mcpServers: { 'rigline-pro': serverCommand } }, null, 2),
      vscode: JSON.stringify({ servers: { 'rigline-pro': { type: 'stdio', ...serverCommand } } }, null, 2),
      geminiCli: JSON.stringify({ mcpServers: { 'rigline-pro': serverCommand } }, null, 2),
    },
  };
}

function getMcpConfigTargetPath(target) {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  switch (target) {
    case 'antigravity':
      return path.join(home, '.gemini', 'antigravity', 'mcp_config.json');
    case 'claude':
      return path.join(appData, 'Claude', 'claude_desktop_config.json');
    case 'cursor':
      return path.join(home, '.cursor', 'mcp.json');
    case 'vscode':
      return path.join(appData, 'Code', 'User', 'mcp.json');
    case 'gemini':
      return path.join(home, '.gemini', 'settings.json');
    default:
      return null;
  }
}

function isOfflineError(err) {
  const msg = String((err && (err.code || err.message)) || err || '');
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_|net::ERR_/i.test(
    msg,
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

function readJsonRequestBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const host = hostHeader.split(':')[0].toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
}

function isAllowedLocalOrigin(originHeader) {
  if (!originHeader) return true; // Non-browser CLI / MCP requests omit Origin
  try {
    const u = new URL(originHeader);
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

function timingSafeTokenEqual(provided, expected) {
  if (!provided || !expected || typeof provided !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Render self-contained HTML into a real vector PDF using hidden Electron BrowserWindow.
 * @param {string} html
 * @param {'portrait' | 'landscape'} orientation
 * @returns {Promise<{ ok: boolean; base64Data?: string; error?: string }>}
 */
async function renderHtmlToPdfBase64(html, orientation = 'portrait') {
  if (typeof html !== 'string' || !html.trim()) {
    return { ok: false, error: 'Empty HTML report content.' };
  }
  const tempFile = path.join(os.tmpdir(), `rigline_report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.html`);
  let pdfWin = null;
  try {
    fs.writeFileSync(tempFile, html, 'utf8');
    pdfWin = new BrowserWindow({
      show: false,
      width: orientation === 'landscape' ? 1280 : 900,
      height: 1100,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await pdfWin.loadFile(tempFile);
    await new Promise((r) => setTimeout(r, 150));

    const pdfBuffer = await pdfWin.webContents.printToPDF({
      landscape: orientation === 'landscape',
      printBackground: true,
      pageSize: 'A4',
      margins: {
        top: 0.35,
        bottom: 0.35,
        left: 0.35,
        right: 0.35,
      },
    });

    return { ok: true, base64Data: pdfBuffer.toString('base64') };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  } finally {
    if (pdfWin && !pdfWin.isDestroyed()) {
      pdfWin.destroy();
    }
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch {
      // ignore temp cleanup errors
    }
  }
}

function showDesktopNotification({ title, body, page }) {
  try {
    if (Notification && Notification.isSupported()) {
      const notif = new Notification({
        title: String(title || APP_TITLE),
        body: String(body || ''),
        icon: resolveAppIcon(),
      });
      notif.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
          if (page) {
            mainWindow.webContents.send('rigline:agent-command', {
              action: 'navigate',
              payload: { page },
            });
          }
        }
      });
      notif.show();
    }
  } catch (err) {
    console.warn('[RigLine] Notification error:', err && err.message ? err.message : err);
  }
}

/**
 * Dispatch an app-control command to the live Electron renderer and await ACK when needed.
 */
function dispatchAgentCommandToRenderer(cmd, timeoutMs = 4000) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve({ delivered: false, reason: 'Main window is unavailable.' });
  }
  const requestId = cmd.requestId || `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingAgentCommands.delete(requestId);
      resolve({ delivered: true, timedOutAck: true });
    }, timeoutMs);
    pendingAgentCommands.set(requestId, { resolve, timer });
    mainWindow.webContents.send('rigline:agent-command', {
      ...cmd,
      requestId,
    });
  });
}

/**
 * Starts a local loopback HTTP server bound strictly to 127.0.0.1 serving dist/
 * plus the RFC 8252 Desktop Google OAuth loopback completion endpoint.
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
function startStaticServer() {
  const distDir = path.resolve(__dirname, '..', 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');

  const requestHandler = async (req, res) => {
    let pathname = '/';
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    // Handle RFC 8252 OAuth loopback callback from OS browser
    if (pathname === '/__desktop_oauth_complete') {
      const origin = req.headers.origin;
      const corsHeaders = isAllowedLocalOrigin(origin) && origin
        ? {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          }
        : {};

      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders });
        res.end('Method Not Allowed');
        return;
      }

      try {
        const body = await readJsonRequestBody(req, 256 * 1024);
        const state = typeof body.state === 'string' ? body.state : '';
        const pending = pendingDesktopOAuth.get(state);
        if (!pending) {
          res.writeHead(400, { 'Content-Type': 'application/json', ...corsHeaders });
          res.end(JSON.stringify({ ok: false, error: 'Invalid or expired OAuth state.' }));
          return;
        }
        clearTimeout(pending.timer);
        pendingDesktopOAuth.delete(state);
        pending.resolve({
          ok: Boolean(body.ok),
          idToken: typeof body.idToken === 'string' ? body.idToken : undefined,
          accessToken: typeof body.accessToken === 'string' ? body.accessToken : undefined,
          error: typeof body.error === 'string' ? body.error : undefined,
        });

        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }

        res.writeHead(200, { 'Content-Type': 'application/json', ...corsHeaders });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json', ...corsHeaders });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Invalid payload' }));
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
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
      'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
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

/**
 * Starts the local Agent Bridge HTTP server strictly on 127.0.0.1:17892.
 * Protected by Host header validation, Origin rejection, and X-RigLine-Token.
 */
function startAgentBridgeServer() {
  const initialCfg = loadOrCreateBridgeConfig();
  if (!initialCfg.enabled) {
    return Promise.resolve(null);
  }

  const handler = async (req, res) => {
    if (!isLoopbackHostHeader(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden Host header' }));
      return;
    }
    if (!isAllowedLocalOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden Origin header' }));
      return;
    }

    const cfg = loadOrCreateBridgeConfig();
    if (!cfg.enabled) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Local Agent Bridge is disabled' }));
      return;
    }

    const providedToken = req.headers['x-rigline-token'];
    if (!timingSafeTokenEqual(typeof providedToken === 'string' ? providedToken : '', cfg.token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized: invalid X-RigLine-Token' }));
      return;
    }

    const pathname = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && pathname === '/api/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, version: app.getVersion(), port: bridgePort }));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/v1/state') {
      try {
        const mirrorPath = getLocalMirrorPath();
        const data = fs.existsSync(mirrorPath)
          ? JSON.parse(fs.readFileSync(mirrorPath, 'utf8'))
          : { workspaces: [], rigs: [], reels: [], bhaPresets: [], operations: [], slipCuts: [] };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Failed reading mirror' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/command') {
      try {
        const body = await readJsonRequestBody(req, 512 * 1024);
        if (body && body.action === 'local_mutation' && body.payload) {
          pendingMirrorMutations.push({
            id: `mut_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: new Date().toISOString(),
            ...body.payload,
          });
          if (pendingMirrorMutations.length > 200) {
            pendingMirrorMutations.splice(0, pendingMirrorMutations.length - 200);
          }
        }
        const ack = await dispatchAgentCommandToRenderer(body || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...ack }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Invalid command' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/render-pdf') {
      try {
        const body = await readJsonRequestBody(req, 8 * 1024 * 1024);
        const result = await renderHtmlToPdfBase64(body.html, body.orientation === 'landscape' ? 'landscape' : 'portrait');
        res.writeHead(result.ok ? 200 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'PDF render failed' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/notify') {
      try {
        const body = await readJsonRequestBody(req, 64 * 1024);
        showDesktopNotification({
          title: body.title || APP_TITLE,
          body: body.body || '',
          page: body.page,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Notify failed' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  };

  const tryListen = (port) =>
    new Promise((resolve, reject) => {
      const server = http.createServer(handler);
      server.once('error', (err) => {
        server.close();
        reject(err);
      });
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        bridgePort = boundPort;
        saveBridgeConfig({ ...initialCfg, port: boundPort });
        resolve(server);
      });
    });

  return tryListen(initialCfg.port || PREFERRED_BRIDGE_PORT).catch((err) => {
    if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
      return tryListen(0);
    }
    console.warn('[RigLine] Bridge server failed to start:', err);
    return null;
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

  autoUpdater.on('checking-for-update', () => emitUpdaterEvent('checking'));
  autoUpdater.on('update-available', (info) => {
    emitUpdaterEvent('available', {
      version: info && info.version ? info.version : undefined,
      releaseNotes: normalizeReleaseNotes(info && info.releaseNotes),
      releaseDate: info && info.releaseDate ? String(info.releaseDate) : undefined,
    });
  });
  autoUpdater.on('update-not-available', (info) => {
    emitUpdaterEvent('not-available', { version: (info && info.version) || app.getVersion() });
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
    emitUpdaterEvent('error', { message, offline: isOfflineError(err) });
  });
}

function registerIpcHandlers() {
  ipcMain.handle('rigline:get-version', () => app.getVersion());

  ipcMain.handle('rigline:check-for-updates', async () => {
    const currentVersion = app.getVersion();
    if (!autoUpdater) {
      return { status: 'unavailable', version: currentVersion, error: 'Auto-updater module is not available.' };
    }
    if (!app.isPackaged) {
      return { status: 'dev-mode', version: currentVersion, error: 'Auto-updater runs only in packaged builds.' };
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
      return { status: 'up-to-date', version: currentVersion };
    } catch (err) {
      const offline = isOfflineError(err);
      return {
        status: offline ? 'offline' : 'error',
        version: currentVersion,
        offline,
        error: (err && err.message) || String(err || 'Update check failed'),
      };
    }
  });

  ipcMain.handle('rigline:download-update', async () => {
    if (!autoUpdater) return { ok: false, error: 'Auto-updater module is not available.' };
    if (!app.isPackaged) return { ok: false, error: 'Update download is only available in packaged builds.' };
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err || 'Failed to download update') };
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
      const cleanBase64 =
        rawBase64.includes(',') && rawBase64.startsWith('data:')
          ? rawBase64.slice(rawBase64.indexOf(',') + 1)
          : rawBase64;
      await fs.promises.writeFile(dialogResult.filePath, Buffer.from(cleanBase64, 'base64'));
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

  // ── RFC 8252 System Browser Google OAuth ──
  ipcMain.handle('rigline:google-oauth-start', async () => {
    try {
      if (!staticServer) {
        const started = await startStaticServer();
        staticServer = started.server;
      }
      const addr = staticServer.address();
      const staticPort = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT;
      const state = crypto.randomBytes(24).toString('hex');

      const devOrigin = process.env.VITE_DEV_SERVER_URL;
      const oauthUrl = devOrigin
        ? `${devOrigin.replace(/\/$/, '')}/?desktopOAuth=1&state=${encodeURIComponent(state)}&callback=${encodeURIComponent(`http://localhost:${staticPort}/__desktop_oauth_complete`)}`
        : `http://localhost:${staticPort}/?desktopOAuth=1&state=${encodeURIComponent(state)}`;

      return await new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingDesktopOAuth.delete(state);
          resolve({ ok: false, error: 'Google Sign-In timed out waiting for browser completion.' });
        }, 180_000);
        pendingDesktopOAuth.set(state, { resolve, timer });
        shell.openExternal(oauthUrl).catch((err) => {
          clearTimeout(timer);
          pendingDesktopOAuth.delete(state);
          resolve({ ok: false, error: err && err.message ? err.message : 'Failed to open browser.' });
        });
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Failed to start Google Sign-In.' };
    }
  });

  // ── Headless Chromium Vector PDF Rendering ──
  ipcMain.handle('rigline:render-pdf', async (_event, options) => {
    const safe = options && typeof options === 'object' ? options : {};
    return renderHtmlToPdfBase64(
      safe.html,
      safe.orientation === 'landscape' ? 'landscape' : 'portrait',
    );
  });

  // ── OS Native Notification ──
  ipcMain.handle('rigline:show-notification', (_event, options) => {
    if (options && typeof options === 'object') {
      showDesktopNotification(options);
    }
  });

  // ── Agent Bridge Info & Config ──
  ipcMain.handle('rigline:get-agent-bridge-info', () => buildAgentBridgeInfo());

  ipcMain.handle('rigline:set-agent-bridge-config', async (_event, options) => {
    const safe = options && typeof options === 'object' ? options : {};
    const current = loadOrCreateBridgeConfig();
    const nextToken = safe.regenerateToken ? crypto.randomBytes(32).toString('hex') : current.token;
    const nextEnabled = typeof safe.enabled === 'boolean' ? safe.enabled : current.enabled;
    saveBridgeConfig({
      port: bridgePort || current.port,
      token: nextToken,
      enabled: nextEnabled,
    });

    if (nextEnabled && !bridgeServer) {
      bridgeServer = await startAgentBridgeServer();
    } else if (!nextEnabled && bridgeServer) {
      try {
        bridgeServer.close();
      } catch {
        // ignore close errors
      }
      bridgeServer = null;
    }

    return buildAgentBridgeInfo();
  });

  // ── 1-Click MCP Config Installer ──
  ipcMain.handle('rigline:install-mcp-config', (_event, target) => {
    try {
      const targetPath = getMcpConfigTargetPath(target);
      if (!targetPath) {
        return { ok: false, error: `Unknown MCP target: ${String(target)}` };
      }
      const dir = path.dirname(targetPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      let existing = {};
      if (fs.existsSync(targetPath)) {
        try {
          existing = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
          if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
            existing = {};
          }
        } catch {
          return { ok: false, error: `Existing file is not valid JSON: ${targetPath}` };
        }
      }

      const info = buildAgentBridgeInfo();
      const serverEntry = app.isPackaged
        ? { command: info.mcpCmdPath, args: [] }
        : { command: 'node', args: [info.mcpMjsPath] };

      if (target === 'vscode') {
        existing.servers = existing.servers && typeof existing.servers === 'object' ? existing.servers : {};
        existing.servers['rigline-pro'] = { type: 'stdio', ...serverEntry };
      } else {
        existing.mcpServers = existing.mcpServers && typeof existing.mcpServers === 'object' ? existing.mcpServers : {};
        existing.mcpServers['rigline-pro'] = serverEntry;
      }

      fs.writeFileSync(targetPath, JSON.stringify(existing, null, 2), 'utf8');
      return { ok: true, filePath: targetPath };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  // ── Renderer Command ACKs & Local Mirror Sync ──
  ipcMain.on('rigline:agent-command-response', (_event, payload) => {
    if (!payload || !payload.requestId) return;
    const pending = pendingAgentCommands.get(payload.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingAgentCommands.delete(payload.requestId);
    pending.resolve(payload.result ?? { ok: true });
  });

  ipcMain.handle('rigline:sync-local-mirror', (_event, snapshot) => {
    try {
      ensureSharedDir();
      fs.writeFileSync(getLocalMirrorPath(), JSON.stringify(snapshot || {}, null, 2), 'utf8');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('rigline:get-pending-mirror-mutations', () => [...pendingMirrorMutations]);

  ipcMain.handle('rigline:ack-mirror-mutations', (_event, ids) => {
    if (!Array.isArray(ids) || ids.length === 0) return { ok: true };
    const set = new Set(ids);
    for (let i = pendingMirrorMutations.length - 1; i >= 0; i--) {
      if (set.has(pendingMirrorMutations[i].id)) {
        pendingMirrorMutations.splice(i, 1);
      }
    }
    return { ok: true };
  });

  // ── Local Encrypted Secret Store (API Keys never leave the device) ──
  const secretsFilePath = () => path.join(app.getPath('userData'), 'rigline-secrets.json');
  const readSecretsMap = () => {
    try {
      if (!fs.existsSync(secretsFilePath())) return {};
      return JSON.parse(fs.readFileSync(secretsFilePath(), 'utf8')) || {};
    } catch {
      return {};
    }
  };
  const writeSecretsMap = (map) => {
    fs.writeFileSync(secretsFilePath(), JSON.stringify(map, null, 2), 'utf8');
  };

  ipcMain.handle('rigline:secret-store', (_event, payload) => {
    try {
      const action = payload && payload.action;
      const key = String((payload && payload.key) || '').trim();
      if (!key) return { ok: false, error: 'Secret key is required.' };
      const map = readSecretsMap();

      if (action === 'get') {
        const entry = map[key];
        if (!entry) return { ok: true, value: null };
        if (entry.encrypted && safeStorage && safeStorage.isEncryptionAvailable()) {
          return {
            ok: true,
            value: safeStorage.decryptString(Buffer.from(entry.data, 'base64')),
          };
        }
        return { ok: true, value: Buffer.from(entry.data, 'base64').toString('utf8') };
      }

      if (action === 'set') {
        const val = String((payload && payload.value) || '');
        if (!val) {
          delete map[key];
          writeSecretsMap(map);
          return { ok: true };
        }
        if (safeStorage && safeStorage.isEncryptionAvailable()) {
          map[key] = {
            encrypted: true,
            data: safeStorage.encryptString(val).toString('base64'),
          };
        } else {
          map[key] = {
            encrypted: false,
            data: Buffer.from(val, 'utf8').toString('base64'),
          };
        }
        writeSecretsMap(map);
        return { ok: true };
      }

      if (action === 'delete') {
        delete map[key];
        writeSecretsMap(map);
        return { ok: true };
      }

      return { ok: false, error: 'Unknown secret-store action.' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  // ── AI / Ollama HTTP Proxy (bypasses browser CORS cleanly) ──
  ipcMain.handle('rigline:ai-proxy-request', async (_event, req) => {
    try {
      const rawUrl = String((req && req.url) || '').trim();
      const parsed = new URL(rawUrl);
      const isHttps = parsed.protocol === 'https:';
      const isLocalHttp =
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
      if (!isHttps && !isLocalHttp) {
        return { ok: false, status: 0, error: 'Only HTTPS or localhost HTTP endpoints are allowed.' };
      }

      const controller = new AbortController();
      const timeoutMs = Math.min(120_000, Math.max(5_000, Number(req.timeoutMs) || 60_000));
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(rawUrl, {
          method: req.method || 'POST',
          headers: req.headers || {},
          body: req.body !== undefined ? req.body : undefined,
          signal: controller.signal,
        });
        const text = await resp.text();
        return { ok: resp.ok, status: resp.status, body: text };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return { ok: false, status: 0, error: err && err.message ? err.message : String(err) };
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
    if (!win.isDestroyed()) win.show();
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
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
    bridgeServer = await startAgentBridgeServer();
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
    for (const entry of pendingDesktopOAuth.values()) clearTimeout(entry.timer);
    pendingDesktopOAuth.clear();
    for (const entry of pendingAgentCommands.values()) clearTimeout(entry.timer);
    pendingAgentCommands.clear();

    if (bridgeServer) {
      try {
        bridgeServer.close();
      } catch {
        // ignore close errors
      }
      bridgeServer = null;
    }
    if (staticServer) {
      try {
        staticServer.close();
      } catch {
        // ignore close errors
      }
      staticServer = null;
    }
  });
}
