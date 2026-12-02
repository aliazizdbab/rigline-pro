import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { CheckCircle2, AlertTriangle, LogIn, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../services/firebase';
import { t as translate } from '../i18n';

export const DesktopOAuthBridge: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const state = params.get('state') || '';
  const callbackUrl = params.get('callback') || '/__desktop_oauth_complete';
  const lang = navigator.language?.startsWith('ar') ? 'ar' : 'en';

  const [status, setStatus] = useState<'ready' | 'pending' | 'success' | 'error'>('ready');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const attemptedAutoRef = useRef(false);

  const postCompletion = useCallback(
    async (payload: {
      ok: boolean;
      idToken?: string;
      accessToken?: string;
      error?: string;
    }) => {
      const res = await fetch(callbackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, ...payload }),
      });
      if (!res.ok) {
        throw new Error(`Desktop bridge returned HTTP ${res.status}`);
      }
    },
    [callbackUrl, state],
  );

  const runGooglePopup = useCallback(async () => {
    if (!state) {
      setStatus('error');
      setErrorMsg('Missing OAuth state token.');
      return;
    }
    setStatus('pending');
    setErrorMsg('');
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const idToken = cred?.idToken;
      const accessToken = cred?.accessToken;
      if (!idToken && !accessToken) {
        throw new Error('No Google credential token returned by browser popup.');
      }
      await postCompletion({ ok: true, idToken, accessToken });
      setStatus('success');
      setTimeout(() => {
        window.close();
      }, 1500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus('error');
      setErrorMsg(msg);
      // Only report hard cancellation/failure if the user clicked Cancel; popup-blocked can be retried by button click
      if (!/popup-blocked/i.test(msg)) {
        await postCompletion({ ok: false, error: msg }).catch(() => {});
      }
    }
  }, [postCompletion, state]);

  useEffect(() => {
    if (attemptedAutoRef.current) return;
    attemptedAutoRef.current = true;
    void runGooglePopup();
  }, [runGooglePopup]);

  return (
    <div
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="flex min-h-dvh items-center justify-center bg-[#0B1120] px-4 py-8 text-slate-100"
    >
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-slate-800 bg-[#111827] p-7 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
          {status === 'success' ? (
            <CheckCircle2 className="h-7 w-7 text-emerald-400" />
          ) : status === 'error' ? (
            <AlertTriangle className="h-7 w-7 text-red-400" />
          ) : (
            <ShieldCheck className="h-7 w-7" />
          )}
        </div>

        <div className="space-y-2">
          <h1 className="text-lg font-extrabold text-white">
            {translate(lang, 'oauth.desktopTitle')}
          </h1>
          <p className="text-xs leading-relaxed text-slate-400">
            {status === 'success'
              ? translate(lang, 'oauth.desktopSuccess')
              : status === 'error'
                ? translate(lang, 'oauth.desktopFailed', { error: errorMsg })
                : translate(lang, 'oauth.desktopDesc')}
          </p>
        </div>

        {status !== 'success' && (
          <button
            type="button"
            disabled={status === 'pending'}
            onClick={() => void runGooglePopup()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-extrabold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {status === 'pending' ? 'Connecting Google...' : 'Continue with Google'}
          </button>
        )}
      </div>
    </div>
  );
};
