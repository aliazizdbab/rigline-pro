/**
 * RigLine Pro — Firebase Initialization, Offline Firestore Persistence & Auth Helpers
 *
 * Connected to dedicated Firebase project: rigline-pro-app
 * Offline-first Firestore persistent multi-tab local cache with safe fallback.
 */

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type Auth,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { TranslationKey } from '../i18n';

export const FIREBASE_WEB_CLIENT_ID =
  '363530597169-50fa8512411tsl00klcmrqch4fmlmpr5.apps.googleusercontent.com';

interface RiglineGoogleAuthPlugin {
  signIn(options: { webClientId: string }): Promise<{
    idToken: string;
    email?: string;
    displayName?: string;
  }>;
  signOut(): Promise<void>;
}

const RiglineGoogleAuth = registerPlugin<RiglineGoogleAuthPlugin>('RiglineGoogleAuth');

// ─── Firebase Configuration (firebase-setup/web-config.json) ─────────────────

export const firebaseConfig = {
  apiKey: 'AIzaSyCmAsy0WS7f99M0KG1OmFrJY8tr0wnLLUQ',
  authDomain: 'rigline-pro-app.firebaseapp.com',
  projectId: 'rigline-pro-app',
  storageBucket: 'rigline-pro-app.firebasestorage.app',
  messagingSenderId: '363530597169',
  appId: '1:363530597169:web:668482ec3dea42682b3610',
} as const;

// ─── Singleton App, Auth & Persistent Offline Firestore ───────────────────────

export const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);

let persistentCacheEnabled = false;

function initOfflineFirestore(firebaseApp: FirebaseApp): Firestore {
  try {
    const instance = initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
    persistentCacheEnabled = true;
    return instance;
  } catch {
    // Fallback when Firestore was already initialized (e.g. HMR) or running in a
    // restricted environment without IndexedDB (e.g. unit tests / private mode).
    try {
      const existing = getFirestore(firebaseApp);
      return existing;
    } catch {
      return getFirestore(firebaseApp);
    }
  }
}

export const db: Firestore = initOfflineFirestore(app);

export function isFirebasePersistenceEnabled(): boolean {
  return persistentCacheEnabled;
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// ─── Normalized Auth Types & Error Handling ───────────────────────────────────

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  providerIds: string[];
}

export class AuthServiceError extends Error {
  readonly code: string;
  readonly translationKey: TranslationKey;
  readonly canFallbackToRedirect: boolean;

  constructor(
    code: string,
    message: string,
    translationKey: TranslationKey,
    canFallbackToRedirect = false,
  ) {
    super(message);
    this.name = 'AuthServiceError';
    this.code = code;
    this.translationKey = translationKey;
    this.canFallbackToRedirect = canFallbackToRedirect;
  }
}

export function mapFirebaseUser(user: User | null): AuthUser | null {
  if (!user) return null;
  const email = user.email ?? '';
  const fallbackName = email ? email.split('@')[0] : 'Rig Engineer';
  return {
    uid: user.uid,
    email,
    displayName: user.displayName?.trim() || fallbackName,
    photoURL: user.photoURL ?? undefined,
    providerIds: user.providerData.map((p) => p.providerId),
  };
}

export function normalizeAuthError(err: unknown): AuthServiceError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? 'auth/unknown')
      : 'auth/unknown';
  const rawMessage =
    err instanceof Error ? err.message : String(err ?? 'Authentication failed');

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return new AuthServiceError(code, rawMessage, 'auth.errInvalidCredentials');
    case 'auth/email-already-in-use':
      return new AuthServiceError(code, rawMessage, 'auth.errEmailInUse');
    case 'auth/weak-password':
      return new AuthServiceError(code, rawMessage, 'auth.errWeakPassword');
    case 'auth/popup-blocked':
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/unauthorized-domain':
      return new AuthServiceError(
        code,
        'Google Sign-In popup is blocked or unsupported in this environment. You may use Email & Password sign-in or retry via redirect.',
        'auth.errPopupBlocked',
        code !== 'auth/unauthorized-domain',
      );
    case 'auth/network-request-failed':
      return new AuthServiceError(code, rawMessage, 'auth.errNetwork');
    default:
      return new AuthServiceError(code, rawMessage, 'auth.errGeneric');
  }
}

// ─── Auth Actions ─────────────────────────────────────────────────────────────

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<AuthUser> {
  try {
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const trimmedName = displayName.trim();
    if (trimmedName) {
      await updateProfile(credential.user, { displayName: trimmedName });
    }
    return (
      mapFirebaseUser(credential.user) ?? {
        uid: credential.user.uid,
        email: email.trim(),
        displayName: trimmedName || email.trim().split('@')[0],
        providerIds: ['password'],
      }
    );
  } catch (err) {
    throw normalizeAuthError(err);
  }
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    const mapped = mapFirebaseUser(credential.user);
    if (!mapped) {
      throw new Error('Signed in user object was empty.');
    }
    return mapped;
  } catch (err) {
    throw normalizeAuthError(err);
  }
}

/**
 * Signs in with Google following RFC 8252:
 *  - Windows Electron: opens real system browser via loopback OAuth and exchanges ID token via `signInWithCredential`.
 *  - Android Capacitor: invokes native AndroidX Credential Manager (`RiglineGoogleAuth`) and exchanges ID token.
 *  - Web Browser: standard `signInWithPopup` (with optional redirect fallback).
 */
export async function signInWithGoogle(options?: {
  allowRedirectFallback?: boolean;
}): Promise<AuthUser | null> {
  // 1. Electron Desktop RFC 8252 System Browser OAuth
  const desktop =
    typeof window !== 'undefined'
      ? (window as unknown as {
          riglineDesktop?: {
            isElectron?: boolean;
            startGoogleOAuth?: () => Promise<{ ok: boolean; idToken?: string; accessToken?: string; error?: string }>;
          };
        }).riglineDesktop
      : undefined;

  if (desktop?.isElectron && typeof desktop.startGoogleOAuth === 'function') {
    try {
      const res = await desktop.startGoogleOAuth();
      if (!res?.ok || (!res.idToken && !res.accessToken)) {
        throw new Error(res?.error || 'Google Sign-In was canceled or failed in browser.');
      }
      const cred = GoogleAuthProvider.credential(res.idToken || null, res.accessToken || undefined);
      const userCred = await signInWithCredential(auth, cred);
      return mapFirebaseUser(userCred.user);
    } catch (err) {
      throw normalizeAuthError(err);
    }
  }

  // 2. Android Capacitor Native Credential Manager Sign-In
  const isCapacitorNative =
    typeof Capacitor !== 'undefined' &&
    typeof Capacitor.isNativePlatform === 'function' &&
    Capacitor.isNativePlatform();

  if (isCapacitorNative && Capacitor.getPlatform() === 'android') {
    try {
      const nativeRes = await RiglineGoogleAuth.signIn({
        webClientId: FIREBASE_WEB_CLIENT_ID,
      });
      if (!nativeRes?.idToken) {
        throw new Error('Google Sign-In did not return an ID token.');
      }
      const cred = GoogleAuthProvider.credential(nativeRes.idToken);
      const userCred = await signInWithCredential(auth, cred);
      return mapFirebaseUser(userCred.user);
    } catch (err) {
      throw normalizeAuthError(err);
    }
  }

  // 3. Standard Web Browser Popup
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    return mapFirebaseUser(credential.user);
  } catch (err) {
    const normalized = normalizeAuthError(err);
    const shouldTryRedirect =
      Boolean(options?.allowRedirectFallback) &&
      normalized.canFallbackToRedirect &&
      (normalized.code === 'auth/popup-blocked' ||
        normalized.code === 'auth/operation-not-supported-in-this-environment' ||
        isCapacitorNative);

    if (shouldTryRedirect) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }

    throw normalized;
  }
}

/**
 * Explicit redirect-based Google sign-in helper for WebViews where popups are blocked.
 */
export async function signInWithGoogleRedirect(): Promise<void> {
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (err) {
    throw normalizeAuthError(err);
  }
}

/**
 * Resolves a pending Google redirect sign-in result on app startup (if any).
 */
export async function resolveGoogleRedirectResult(): Promise<AuthUser | null> {
  try {
    const result = await getRedirectResult(auth);
    return result ? mapFirebaseUser(result.user) : null;
  } catch (err) {
    throw normalizeAuthError(err);
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function resetPassword(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    throw normalizeAuthError(err);
  }
}

export function onAuthChange(cb: (user: AuthUser | null, rawUser: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, (rawUser) => {
    cb(mapFirebaseUser(rawUser), rawUser);
  });
}
