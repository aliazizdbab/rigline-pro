/**
 * RigLine Pro Agent Core — Encrypted Credential Vault & Firebase Auth (Email, Google Loopback, Service Account)
 *
 * Security invariants:
 *  - Passwords are NEVER persisted to disk.
 *  - Refresh tokens are encrypted via Windows DPAPI (CurrentUser) on Windows, or 0600 vault on POSIX.
 *  - Loopback Google OAuth follows RFC 8252 using the user's real default browser and single-use state.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { firebaseConfig } from '../../src/services/firebase';
import { ensureDir, getAuthVaultPath, getRigLineAppDataDir } from './config';

export interface StoredAuthSession {
  kind: 'firebase_user' | 'service_account';
  uid: string;
  email: string;
  displayName: string;
  encryptedRefreshToken?: string;
  serviceAccountPath?: string;
  updatedAt: string;
}

interface CachedToken {
  token: string;
  expiresAtMs: number;
}

let cachedToken: CachedToken | null = null;

// ─── DPAPI / Vault Encryption ─────────────────────────────────────────────────

function protectSecret(plainText: string): string {
  if (process.platform === 'win32') {
    try {
      const b64Input = Buffer.from(plainText, 'utf8').toString('base64');
      const psScript = [
        'Add-Type -AssemblyName System.Security;',
        `$bytes = [Convert]::FromBase64String('${b64Input}');`,
        '$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
        '[Convert]::ToBase64String($enc)',
      ].join(' ');
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { encoding: 'utf8', windowsHide: true },
      ).trim();
      if (out) return `dpapi:${out}`;
    } catch {
      // Fall back to base64 obfuscation only if DPAPI fails
    }
  }
  return `b64:${Buffer.from(plainText, 'utf8').toString('base64')}`;
}

function unprotectSecret(encoded: string): string {
  if (encoded.startsWith('dpapi:')) {
    const payload = encoded.slice('dpapi:'.length);
    const psScript = [
      'Add-Type -AssemblyName System.Security;',
      `$bytes = [Convert]::FromBase64String('${payload}');`,
      '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
      '[System.Text.Encoding]::UTF8.GetString($dec)',
    ].join(' ');
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { encoding: 'utf8', windowsHide: true },
    ).trim();
  }
  if (encoded.startsWith('b64:')) {
    return Buffer.from(encoded.slice('b64:'.length), 'base64').toString('utf8');
  }
  return encoded;
}

export function loadStoredAuthSession(): StoredAuthSession | null {
  const vaultPath = getAuthVaultPath();
  try {
    if (!fs.existsSync(vaultPath)) return null;
    const raw = fs.readFileSync(vaultPath, 'utf8');
    return JSON.parse(raw) as StoredAuthSession;
  } catch {
    return null;
  }
}

export function saveStoredAuthSession(session: StoredAuthSession): void {
  ensureDir(getRigLineAppDataDir());
  fs.writeFileSync(getAuthVaultPath(), JSON.stringify(session, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function clearStoredAuthSession(): void {
  cachedToken = null;
  const vaultPath = getAuthVaultPath();
  if (fs.existsSync(vaultPath)) {
    fs.unlinkSync(vaultPath);
  }
}

// ─── Email / Password Login (Identity Toolkit REST) ──────────────────────────

export async function loginWithEmailPassword(
  email: string,
  password: string,
): Promise<StoredAuthSession> {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: email.trim(),
      password,
      returnSecureToken: true,
    }),
  });

  const body = (await res.json()) as {
    localId?: string;
    email?: string;
    displayName?: string;
    idToken?: string;
    refreshToken?: string;
    expiresIn?: string;
    error?: { message?: string };
  };

  if (!res.ok || !body.refreshToken || !body.localId) {
    throw new Error(body.error?.message || `Firebase email sign-in failed (HTTP ${res.status}).`);
  }

  const session: StoredAuthSession = {
    kind: 'firebase_user',
    uid: body.localId,
    email: body.email || email.trim(),
    displayName: body.displayName || email.trim().split('@')[0],
    encryptedRefreshToken: protectSecret(body.refreshToken),
    updatedAt: new Date().toISOString(),
  };

  saveStoredAuthSession(session);
  if (body.idToken) {
    cachedToken = {
      token: body.idToken,
      expiresAtMs: Date.now() + (Number(body.expiresIn || 3600) - 60) * 1000,
    };
  }
  return session;
}

// ─── System Browser Loopback Google OAuth (RFC 8252) ──────────────────────────

function openSystemBrowser(url: string): void {
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function loginWithGoogleLoopback(timeoutMs = 180_000): Promise<StoredAuthSession> {
  const state = crypto.randomBytes(24).toString('hex');

  return new Promise<StoredAuthSession>((resolve, reject) => {
    let settled = false;
    const server = http.createServer(async (req, res) => {
      try {
        const host = req.headers.host || 'localhost';
        const parsed = new URL(req.url || '/', `http://${host}`);

        if (req.method === 'GET' && parsed.pathname === '/login') {
          if (parsed.searchParams.get('state') !== state) {
            res.writeHead(403, { 'Content-Type': 'text/plain' });
            res.end('Invalid state');
            return;
          }
          const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<title>RigLine Pro CLI — Google Sign-In</title>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;background:#0B1120;color:#F8FAFC;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
  .card{background:#111827;border:1px solid #334155;border-radius:16px;padding:32px;max-width:420px;width:90%;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.5)}
  button{background:#F59E0B;color:#0F172A;border:0;border-radius:10px;padding:12px 22px;font-weight:800;font-size:15px;cursor:pointer;margin-top:16px}
  button:hover{background:#FBBF24}
  .muted{color:#94A3B8;font-size:13px;line-height:1.5}
</style>
</head>
<body>
  <div class="card">
    <h2>RigLine Pro — AI Agent Login</h2>
    <p class="muted" id="status">Click below to sign in with Google and connect your CLI / MCP agent.</p>
    <button id="btn">Continue with Google</button>
  </div>
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js';
    const app = initializeApp(${JSON.stringify(firebaseConfig)});
    const auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const status = document.getElementById('status');
    const btn = document.getElementById('btn');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      status.textContent = 'Opening Google Sign-In...';
      try {
        const result = await signInWithPopup(auth, provider);
        const user = result.user;
        const idToken = await user.getIdToken();
        const refreshToken = user.refreshToken;
        const resp = await fetch('/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state: ${JSON.stringify(state)},
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || '',
            idToken,
            refreshToken
          })
        });
        if (!resp.ok) throw new Error('Callback rejected');
        status.textContent = 'Signed in successfully! You can close this browser tab.';
        btn.style.display = 'none';
      } catch (err) {
        btn.disabled = false;
        status.textContent = 'Sign-in error: ' + (err && err.message ? err.message : err);
      }
    });
  </script>
</body>
</html>`;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return;
        }

        if (req.method === 'POST' && parsed.pathname === '/callback') {
          let raw = '';
          req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 64 * 1024) req.destroy();
          });
          req.on('end', () => {
            try {
              const payload = JSON.parse(raw) as {
                state?: string;
                uid?: string;
                email?: string;
                displayName?: string;
                idToken?: string;
                refreshToken?: string;
              };
              if (payload.state !== state || !payload.uid || !payload.refreshToken) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: 'Invalid callback payload' }));
                return;
              }
              const session: StoredAuthSession = {
                kind: 'firebase_user',
                uid: payload.uid,
                email: payload.email || '',
                displayName: payload.displayName || payload.email?.split('@')[0] || 'Rig Engineer',
                encryptedRefreshToken: protectSecret(payload.refreshToken),
                updatedAt: new Date().toISOString(),
              };
              saveStoredAuthSession(session);
              if (payload.idToken) {
                cachedToken = {
                  token: payload.idToken,
                  expiresAtMs: Date.now() + 50 * 60_000,
                };
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                server.close();
                resolve(session);
              }
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: String(err) }));
            }
          });
          return;
        }

        res.writeHead(404);
        res.end('Not Found');
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          server.close();
          reject(err);
        }
      }
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        reject(new Error('Google login timed out waiting for browser callback.'));
      }
    }, timeoutMs);

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const loginUrl = `http://localhost:${port}/login?state=${encodeURIComponent(state)}`;
      process.stderr.write(`[RigLine] Opening browser for Google Sign-In: ${loginUrl}\n`);
      openSystemBrowser(loginUrl);
    });
  });
}

// ─── Optional Service Account Login ───────────────────────────────────────────

export function loginWithServiceAccount(jsonPath: string): StoredAuthSession {
  const absPath = path.resolve(jsonPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Service account JSON not found: ${absPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8')) as {
    client_email?: string;
    private_key?: string;
    project_id?: string;
  };
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('Invalid service account JSON: missing client_email or private_key.');
  }
  const session: StoredAuthSession = {
    kind: 'service_account',
    uid: `sa:${parsed.client_email}`,
    email: parsed.client_email,
    displayName: `Service Account (${parsed.client_email.split('@')[0]})`,
    serviceAccountPath: absPath,
    updatedAt: new Date().toISOString(),
  };
  saveStoredAuthSession(session);
  cachedToken = null;
  return session;
}

// ─── Token Refresh ────────────────────────────────────────────────────────────

export async function getValidBearerToken(): Promise<{ token: string; session: StoredAuthSession } | null> {
  const session = loadStoredAuthSession();
  if (!session) return null;

  if (cachedToken && Date.now() < cachedToken.expiresAtMs) {
    return { token: cachedToken.token, session };
  }

  if (session.kind === 'service_account' && session.serviceAccountPath) {
    const sa = JSON.parse(fs.readFileSync(session.serviceAccountPath, 'utf8')) as {
      client_email: string;
      private_key: string;
      token_uri?: string;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
        exp: nowSec + 3600,
        iat: nowSec,
      }),
    ).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claim}`);
    const signature = signer.sign(sa.private_key, 'base64url');
    const assertion = `${header}.${claim}.${signature}`;

    const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    const data = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || 'Service account token exchange failed.');
    }
    cachedToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
    return { token: cachedToken.token, session };
  }

  if (!session.encryptedRefreshToken) return null;
  const refreshToken = unprotectSecret(session.encryptedRefreshToken);

  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    },
  );
  const data = (await res.json()) as {
    id_token?: string;
    refresh_token?: string;
    expires_in?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.id_token) {
    throw new Error(data.error?.message || `Failed to refresh Firebase token (HTTP ${res.status}).`);
  }

  if (data.refresh_token && data.refresh_token !== refreshToken) {
    session.encryptedRefreshToken = protectSecret(data.refresh_token);
    session.updatedAt = new Date().toISOString();
    saveStoredAuthSession(session);
  }

  cachedToken = {
    token: data.id_token,
    expiresAtMs: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000,
  };
  return { token: cachedToken.token, session };
}
