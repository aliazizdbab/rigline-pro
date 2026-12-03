import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Cloud,
  CloudUpload,
  Copy,
  HardDrive,
  ImagePlus,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { getRoleLabel } from '../i18n';
import {
  AuthServiceError,
  LOCAL_GUEST_WORKSPACE_ID,
  createCloudWorkspace,
  createWorkspaceInvite,
  deleteCloudWorkspace,
  isValidRasterLogoDataUrl,
  joinWorkspaceByInviteCode,
  leaveWorkspace,
  removeWorkspaceMember,
  resetPassword,
  revokeWorkspaceInvite,
  signInWithEmail,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutUser,
  signUpWithEmail,
  subscribeWorkspaceInvites,
  updateMemberRole,
  updateWorkspaceMeta,
} from '../services';
import type { WorkspaceInvite, WorkspaceMember, WorkspaceRole } from '../types/domain';
import { ConfirmModal } from '../components/ConfirmModal';
import { useApp } from '../context/AppContext';

/**
 * Resizes and encodes an uploaded raster image file into a PNG/JPEG base64 data URL under 250 KB.
 * Explicitly rejects SVG files to satisfy Firestore security rules and avoid XSS vectors.
 */
async function processRasterLogoFile(file: File): Promise<string> {
  const nameLower = file.name.toLowerCase();
  if (file.type === 'image/svg+xml' || nameLower.endsWith('.svg')) {
    throw new Error('SVG files are not allowed. Please upload a PNG, JPEG, or WebP logo.');
  }
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    throw new Error('Unsupported file format. Please upload PNG, JPEG, WebP, or GIF.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode uploaded image.'));
    el.src = rawDataUrl;
  });

  const maxW = 360;
  const maxH = 140;
  const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas image processing is unavailable.');
  }
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  let dataUrl = canvas.toDataURL('image/png');
  if (dataUrl.length > 240_000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.84);
  }
  if (dataUrl.length > 240_000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.65);
  }
  if (!isValidRasterLogoDataUrl(dataUrl) || dataUrl.length > 250_000) {
    throw new Error('Logo image exceeds 250 KB after compression. Please choose a smaller image.');
  }
  return dataUrl;
}

export const TeamWorkspacePage: React.FC = () => {
  const {
    preferences,
    updatePreferences,
    t,
    authUser,
    mode,
    cloudWorkspaces,
    activeWorkspaceId,
    workspace,
    switchWorkspace,
    userRole,
    canManageTeam,
    syncCtx,
    localGuestSummary,
    isMigrating,
    migrateLocalToCloud,
    notify,
  } = useApp();

  const lang = preferences.language;

  // ── Auth Form State ──
  const [authTab, setAuthTab] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showRedirectFallback, setShowRedirectFallback] = useState(false);

  // ── Workspace Creation & Join State ──
  const [newWsName, setNewWsName] = useState('');
  const [newWsCompany, setNewWsCompany] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);

  const [joinCode, setJoinCode] = useState('');
  const [joiningWs, setJoiningWs] = useState(false);

  // ── Company Branding Editor ──
  const [brandWsName, setBrandWsName] = useState('');
  const [brandCompanyName, setBrandCompanyName] = useState('');
  const [brandLogo, setBrandLogo] = useState<string | undefined>(undefined);
  const [savingBrand, setSavingBrand] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // ── Invites (Admin in Cloud Mode) ──
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('editor');
  const [inviteEmail, setInviteEmail] = useState('');
  const [generatingInvite, setGeneratingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // ── Confirm Modals ──
  const [memberToRemove, setMemberToRemove] = useState<WorkspaceMember | null>(null);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [busyMemberAction, setBusyMemberAction] = useState(false);
  const [deleteWsModalOpen, setDeleteWsModalOpen] = useState(false);
  const [deleteWsConfirmInput, setDeleteWsConfirmInput] = useState('');
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);

  useEffect(() => {
    setBrandWsName(workspace?.name ?? '');
    setBrandCompanyName(workspace?.companyName || preferences.companyName || '');
    setBrandLogo(workspace?.companyLogoDataUrl || preferences.companyLogoDataUrl);
  }, [workspace, preferences.companyName, preferences.companyLogoDataUrl]);

  useEffect(() => {
    if (mode !== 'cloud' || !workspace || !canManageTeam) {
      setInvites([]);
      return;
    }
    return subscribeWorkspaceInvites(
      workspace.id,
      (list) => setInvites(list),
      () => {},
    );
  }, [mode, workspace, canManageTeam]);

  // ── Auth Handlers ──
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setShowRedirectFallback(false);

    if (!email.trim()) {
      setAuthError(t('validation.invalidEmail'));
      return;
    }

    if (authTab === 'reset') {
      setAuthBusy(true);
      try {
        await resetPassword(email);
        notify(t('auth.resetSent'), 'success');
        setAuthTab('signin');
      } catch (err) {
        setAuthError(err instanceof AuthServiceError ? t(err.translationKey) : String(err));
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      setAuthError(t('validation.passwordTooShort'));
      return;
    }
    if (authTab === 'signup' && password !== confirmPassword) {
      setAuthError(t('validation.passwordsDoNotMatch'));
      return;
    }

    setAuthBusy(true);
    try {
      if (authTab === 'signup') {
        await signUpWithEmail(email, password, displayName || email.split('@')[0]);
        notify(t('auth.signUp'), 'success');
      } else {
        await signInWithEmail(email, password);
        notify(t('auth.signIn'), 'success');
      }
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setAuthError(err instanceof AuthServiceError ? t(err.translationKey) : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setShowRedirectFallback(false);
    setAuthBusy(true);
    try {
      await signInWithGoogle({ allowRedirectFallback: false });
      notify(t('auth.signIn'), 'success');
    } catch (err) {
      if (err instanceof AuthServiceError) {
        setAuthError(t(err.translationKey));
        if (err.canFallbackToRedirect) setShowRedirectFallback(true);
      } else {
        setAuthError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setAuthBusy(false);
    }
  };

  // ── Workspace Handlers ──
  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !newWsName.trim()) return;
    setCreatingWs(true);
    try {
      const ws = await createCloudWorkspace(authUser, {
        name: newWsName.trim(),
        companyName: newWsCompany.trim(),
      });
      switchWorkspace(ws.id, 'cloud');
      setNewWsName('');
      setNewWsCompany('');
      notify(t('team.createWorkspace'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCreatingWs(false);
    }
  };

  const handleJoinWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser || !joinCode.trim()) return;
    setJoiningWs(true);
    try {
      const joined = await joinWorkspaceByInviteCode(joinCode, authUser);
      switchWorkspace(joined.workspaceId, 'cloud');
      setJoinCode('');
      notify(t('team.joinedSuccess', { name: joined.workspaceName }), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setJoiningWs(false);
    }
  };

  // ── Company Branding Handlers ──
  const handleLogoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await processRasterLogoFile(file);
      setBrandLogo(dataUrl);
      notify(t('team.uploadLogo'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleSaveBranding = async () => {
    if (!canManageTeam) return;
    setSavingBrand(true);
    try {
      await updateWorkspaceMeta(syncCtx, {
        name: brandWsName.trim() || workspace?.name,
        companyName: brandCompanyName.trim(),
        companyLogoDataUrl: brandLogo ?? null,
      });
      await updatePreferences({
        companyName: brandCompanyName.trim(),
        companyLogoDataUrl: brandLogo,
      });
      notify(t('common.save'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingBrand(false);
    }
  };

  // ── Invite Handlers ──
  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !authUser) return;
    setGeneratingInvite(true);
    try {
      await createWorkspaceInvite(workspace, authUser.uid, {
        role: inviteRole,
        invitedEmail: inviteEmail.trim() || undefined,
        expiresInDays: 14,
      });
      setInviteEmail('');
      notify(t('team.generateInvite'), 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setGeneratingInvite(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
      notify(`${t('common.copied')}: ${code}`, 'success');
    } catch {
      notify(code, 'info');
    }
  };

  const membersList = workspace ? Object.values(workspace.members ?? {}) : [];
  const activeInvites = invites.filter((inv) => inv.active);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-white">
          {t('team.title')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-500 sm:text-sm dark:text-slate-400">
          {t('team.subtitle')}
        </p>
      </div>

      {/* ─── AUTHENTICATION SECTION (Guest Mode) ─── */}
      {!authUser ? (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Guest Mode Banner */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5">
              <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-300">
                <HardDrive className="h-5 w-5" />
                <h2 className="text-sm font-extrabold">{t('team.guestBannerTitle')}</h2>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-amber-950/90 dark:text-amber-100/90">
                {t('team.guestBannerDesc')}
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-white/70 p-2.5 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Local Rigs</div>
                  <div className="font-mono-metric text-lg font-extrabold text-slate-900 dark:text-white">
                    {localGuestSummary.rigsCount}
                  </div>
                </div>
                <div className="rounded-xl bg-white/70 p-2.5 dark:bg-slate-900/70">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Operations</div>
                  <div className="font-mono-metric text-lg font-extrabold text-slate-900 dark:text-white">
                    {localGuestSummary.operationsCount}
                  </div>
                </div>
              </div>
            </div>

            {/* Company Branding even in Local Guest Mode */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                <Building2 className="h-4 w-4 text-amber-500" />
                {t('settings.companyBranding')}
              </div>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {t('team.companyName')}
                  </label>
                  <input
                    type="text"
                    value={brandCompanyName}
                    onChange={(e) => setBrandCompanyName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {brandLogo ? (
                    <img
                      src={brandLogo}
                      alt="Company logo"
                      className="h-12 max-w-[140px] rounded-lg border border-slate-200 bg-white object-contain p-1 dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-12 w-24 items-center justify-center rounded-lg border border-dashed border-slate-300 text-[10px] text-slate-400 dark:border-slate-700">
                      No Logo
                    </div>
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleLogoSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:text-slate-200"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {t('team.uploadLogo')}
                  </button>
                  {brandLogo && (
                    <button
                      type="button"
                      onClick={() => setBrandLogo(undefined)}
                      className="text-xs font-semibold text-red-600 hover:underline dark:text-red-400"
                    >
                      {t('team.removeLogo')}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={savingBrand}
                  onClick={() => void handleSaveBranding()}
                  className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-500 dark:bg-amber-500 dark:text-slate-950"
                >
                  {savingBrand ? '...' : t('common.save')}
                </button>
              </div>
            </div>
          </div>

          {/* Auth Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]">
            <div className="mb-5 flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-amber-500" />
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {t('team.signInToCollaborate')}
                </h2>
              </div>
              <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signin');
                    setAuthError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 ${
                    authTab === 'signin'
                      ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t('auth.signIn')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('signup');
                    setAuthError(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 ${
                    authTab === 'signup'
                      ? 'bg-white text-amber-700 shadow-xs dark:bg-amber-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t('auth.signUp')}
                </button>
              </div>
            </div>

            {/* Google Sign-In */}
            {authTab !== 'reset' && (
              <>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleGoogleSignIn()}
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-800 shadow-xs transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:hover:bg-slate-700"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                  {t('auth.continueWithGoogle')}
                </button>

                <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
                  <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                  <span>{t('auth.or')}</span>
                  <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                </div>
              </>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {authTab === 'signup' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('auth.displayName')}
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g., Ali Aziz (Toolpusher)"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('auth.email')}
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              {authTab !== 'reset' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('auth.password')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              )}

              {authTab === 'signup' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t('auth.confirmPassword')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              )}

              {authError && (
                <div className="space-y-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-500/40 dark:bg-red-950/60 dark:text-red-300">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{authError}</span>
                  </div>
                  {showRedirectFallback && (
                    <button
                      type="button"
                      onClick={() => void signInWithGoogleRedirect()}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-500"
                    >
                      Try Google Redirect Sign-In
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                {authTab === 'signin' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('reset');
                      setAuthError(null);
                    }}
                    className="text-xs font-semibold text-amber-600 hover:underline dark:text-amber-400"
                  >
                    {t('auth.forgotPassword')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('signin');
                      setAuthError(null);
                    }}
                    className="text-xs font-semibold text-slate-500 hover:underline"
                  >
                    {t('common.back')}
                  </button>
                )}

                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-extrabold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  <LogIn className="h-4 w-4" />
                  {authBusy
                    ? '...'
                    : authTab === 'signup'
                      ? t('auth.signUp')
                      : authTab === 'reset'
                        ? t('common.confirm')
                        : t('auth.signIn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        /* ─── SIGNED-IN CLOUD TEAM WORKSPACE VIEW ─── */
        <div className="space-y-6">
          {/* Account Bar + Local Guest Migration Prompt */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15 text-base font-extrabold text-amber-700 dark:text-amber-300">
                {(authUser.displayName || authUser.email || 'U').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {authUser.displayName}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('auth.signedInAs')} {authUser.email}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {localGuestSummary.hasData && (
                <button
                  type="button"
                  disabled={isMigrating}
                  onClick={() => void migrateLocalToCloud()}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-extrabold text-amber-800 hover:bg-amber-500/25 disabled:opacity-50 dark:text-amber-300"
                >
                  <CloudUpload className="h-4 w-4" />
                  {isMigrating ? t('team.migratingData') : t('team.migrateToCloud')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4" />
                {t('auth.signOut')}
              </button>
            </div>
          </div>

          {/* Workspace Switcher + Create Workspace + Join by Code */}
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Switcher */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {t('team.workspaces')}
              </h2>

              <div className="space-y-2">
                {cloudWorkspaces.map((ws) => {
                  const selected = mode === 'cloud' && activeWorkspaceId === ws.id;
                  const role = ws.ownerUid === authUser.uid ? 'admin' : (ws.members?.[authUser.uid]?.role ?? 'viewer');
                  return (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => switchWorkspace(ws.id, 'cloud')}
                      className={`flex w-full items-center justify-between rounded-xl border p-3 text-start transition ${
                        selected
                          ? 'border-amber-500 bg-amber-500/10'
                          : 'border-slate-200 bg-slate-50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-extrabold text-slate-900 dark:text-white">
                          {ws.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {ws.companyName || 'Cloud Workspace'} • {Object.keys(ws.members ?? {}).length}{' '}
                          members
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-amber-300">
                        {getRoleLabel(lang, role)}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => switchWorkspace(LOCAL_GUEST_WORKSPACE_ID, 'local')}
                  className={`flex w-full items-center justify-between rounded-xl border p-3 text-start transition ${
                    mode === 'local'
                      ? 'border-sky-500 bg-sky-500/10'
                      : 'border-slate-200 bg-slate-50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60'
                  }`}
                >
                  <div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                      {t('app.guestMode')}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {localGuestSummary.rigsCount} rigs • {localGuestSummary.operationsCount} ops
                    </div>
                  </div>
                  <HardDrive className="h-4 w-4 text-slate-400" />
                </button>
              </div>
            </div>

            {/* Create Workspace + Join by Invite Code */}
            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <form
                onSubmit={handleCreateWorkspace}
                className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]"
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                    <Plus className="h-4 w-4 text-amber-500" />
                    {t('team.createWorkspace')}
                  </div>
                  <input
                    type="text"
                    required
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                    placeholder={t('team.workspaceName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={newWsCompany}
                    onChange={(e) => setNewWsCompany(e.target.value)}
                    placeholder={t('team.companyName')}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creatingWs}
                  className="w-full rounded-xl bg-amber-600 py-2.5 text-xs font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                >
                  {creatingWs ? '...' : t('team.createWorkspace')}
                </button>
              </form>

              <form
                onSubmit={handleJoinWorkspace}
                className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]"
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                    <KeyRound className="h-4 w-4 text-sky-500" />
                    {t('team.joinWorkspace')}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('team.enterInviteCode')}
                  </p>
                  <input
                    type="text"
                    required
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="RLP-XXXX-XXXX-XXXX"
                    className="font-mono-metric w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold uppercase tracking-wider text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={joiningWs}
                  className="w-full rounded-xl bg-sky-600 py-2.5 text-xs font-extrabold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {joiningWs ? '...' : t('team.joinButton')}
                </button>
              </form>
            </div>
          </div>

          {/* Active Workspace Branding + Members + Invites */}
          {workspace && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Company Branding Editor */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]">
                <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                  <Building2 className="h-4 w-4 text-amber-500" />
                  {t('settings.companyBranding')}
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {t('team.workspaceName')}
                    </label>
                    <input
                      type="text"
                      disabled={!canManageTeam}
                      value={brandWsName}
                      onChange={(e) => setBrandWsName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {t('team.companyName')}
                    </label>
                    <input
                      type="text"
                      disabled={!canManageTeam}
                      value={brandCompanyName}
                      onChange={(e) => setBrandCompanyName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {t('team.companyLogo')} (PNG / JPEG / WebP &lt; 250 KB)
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      {brandLogo ? (
                        <img
                          src={brandLogo}
                          alt="Company Logo"
                          className="h-14 max-w-[150px] rounded-xl border border-slate-200 bg-white object-contain p-1.5 dark:border-slate-700"
                        />
                      ) : (
                        <div className="flex h-14 w-28 items-center justify-center rounded-xl border border-dashed border-slate-300 text-[11px] text-slate-400 dark:border-slate-700">
                          No Logo
                        </div>
                      )}
                      {canManageTeam && (
                        <>
                          <input
                            ref={logoInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={handleLogoSelected}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => logoInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:text-slate-200"
                          >
                            <ImagePlus className="h-4 w-4" />
                            {t('team.uploadLogo')}
                          </button>
                          {brandLogo && (
                            <button
                              type="button"
                              onClick={() => setBrandLogo(undefined)}
                              className="text-xs font-bold text-red-600 hover:underline dark:text-red-400"
                            >
                              {t('team.removeLogo')}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {canManageTeam && (
                  <button
                    type="button"
                    disabled={savingBrand}
                    onClick={() => void handleSaveBranding()}
                    className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                  >
                    {savingBrand ? '...' : t('common.save')}
                  </button>
                )}

                {mode === 'cloud' && workspace.ownerUid === authUser.uid && (
                  <div className="mt-4 border-t border-red-500/20 pt-4">
                    <p className="mb-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {t('team.deleteWorkspaceDesc')}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteWsConfirmInput('');
                        setDeleteWsModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs font-extrabold text-red-600 transition hover:bg-red-500/20 dark:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t('team.deleteWorkspace')}
                    </button>
                  </div>
                )}
              </div>

              {/* Members & Invites (Cloud Mode) */}
              {mode === 'cloud' && (
                <div className="space-y-5 lg:col-span-7">
                  {/* Members Card */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                        <Users className="h-4 w-4 text-amber-500" />
                        {t('team.membersTitle')} ({membersList.length})
                      </div>
                      {workspace.ownerUid !== authUser.uid && (
                        <button
                          type="button"
                          onClick={() => setConfirmLeaveOpen(true)}
                          className="text-xs font-bold text-red-600 hover:underline dark:text-red-400"
                        >
                          {t('team.leaveWorkspace')}
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {membersList.map((member) => {
                        const isOwner = member.uid === workspace.ownerUid;
                        const isSelf = member.uid === authUser.uid;
                        return (
                          <div
                            key={member.uid}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {member.displayName}
                                </span>
                                {isOwner && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 dark:text-amber-300">
                                    <Shield className="h-3 w-3" />
                                    {t('team.ownerBadge')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500">{member.email}</div>
                            </div>

                            <div className="flex items-center gap-2">
                              {canManageTeam && !isOwner && !isSelf ? (
                                <>
                                  <select
                                    value={member.role}
                                    onChange={async (e) => {
                                      const nextRole = e.target.value as WorkspaceRole;
                                      try {
                                        await updateMemberRole(workspace.id, member.uid, nextRole);
                                        notify(t('team.changeRole'), 'success');
                                      } catch (err) {
                                        notify(
                                          err instanceof Error ? err.message : String(err),
                                          'error',
                                        );
                                      }
                                    }}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                  >
                                    <option value="admin">{t('team.role.admin')}</option>
                                    <option value="editor">{t('team.role.editor')}</option>
                                    <option value="viewer">{t('team.role.viewer')}</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => setMemberToRemove(member)}
                                    title={t('team.removeMember')}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </>
                              ) : (
                                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                  {getRoleLabel(lang, isOwner ? 'admin' : member.role)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Admin Invite Codes Card */}
                  {canManageTeam && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
                      <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                        <UserPlus className="h-4 w-4 text-amber-500" />
                        {t('team.inviteMember')}
                      </div>

                      <form onSubmit={handleCreateInvite} className="grid gap-2.5 sm:grid-cols-12">
                        <div className="sm:col-span-4">
                          <select
                            value={inviteRole}
                            onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          >
                            <option value="editor">{t('team.role.editor')}</option>
                            <option value="viewer">{t('team.role.viewer')}</option>
                            <option value="admin">{t('team.role.admin')}</option>
                          </select>
                        </div>
                        <div className="sm:col-span-5">
                          <input
                            type="email"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder={t('team.invitedEmailOptional')}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <button
                            type="submit"
                            disabled={generatingInvite}
                            className="w-full rounded-xl bg-amber-600 py-2 text-xs font-extrabold text-white hover:bg-amber-500 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950"
                          >
                            {generatingInvite ? '...' : t('common.create')}
                          </button>
                        </div>
                      </form>

                      <div className="mt-4 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {t('team.activeInvites')} ({activeInvites.length})
                        </div>
                        {activeInvites.length === 0 ? (
                          <p className="text-xs text-slate-500">{t('team.noInvites')}</p>
                        ) : (
                          activeInvites.map((inv) => (
                            <div
                              key={inv.code}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/60"
                            >
                              <div>
                                <div className="font-mono-metric font-extrabold text-amber-700 dark:text-amber-300">
                                  {inv.code}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {getRoleLabel(lang, inv.role)}
                                  {inv.invitedEmail ? ` • ${inv.invitedEmail}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCopyCode(inv.code)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-amber-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                                >
                                  {copiedCode === inv.code ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                  {copiedCode === inv.code ? t('common.copied') : t('common.copy')}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await revokeWorkspaceInvite(inv.code);
                                    notify(t('team.revokeInvite'), 'info');
                                  }}
                                  className="rounded-lg bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-700 hover:bg-red-500/25 dark:text-red-300"
                                >
                                  {t('team.revokeInvite')}
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modals */}
      <ConfirmModal
        open={Boolean(memberToRemove)}
        title={t('team.removeMember')}
        message={t('team.removeMemberConfirm', { name: memberToRemove?.displayName ?? '' })}
        loading={busyMemberAction}
        onConfirm={async () => {
          if (!memberToRemove || !workspace) return;
          setBusyMemberAction(true);
          try {
            await removeWorkspaceMember(workspace.id, memberToRemove.uid);
            notify(t('team.removeMember'), 'info');
            setMemberToRemove(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusyMemberAction(false);
          }
        }}
        onCancel={() => setMemberToRemove(null)}
      />

      <ConfirmModal
        open={confirmLeaveOpen}
        title={t('team.leaveWorkspace')}
        message={t('team.leaveWorkspaceConfirm', { name: workspace?.name ?? '' })}
        loading={busyMemberAction}
        onConfirm={async () => {
          if (!workspace || !authUser) return;
          setBusyMemberAction(true);
          try {
            await leaveWorkspace(workspace, authUser.uid);
            switchWorkspace(LOCAL_GUEST_WORKSPACE_ID, 'local');
            notify(t('team.leaveWorkspace'), 'info');
            setConfirmLeaveOpen(false);
          } catch (err) {
            notify(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusyMemberAction(false);
          }
        }}
        onCancel={() => setConfirmLeaveOpen(false)}
      />

      {deleteWsModalOpen && workspace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => !deletingWorkspace && setDeleteWsModalOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-red-500/40 bg-white p-6 shadow-2xl dark:bg-[#0F172A]">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-500">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {t('team.deleteWorkspaceConfirmTitle')}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  {t('team.deleteWorkspaceConfirmPrompt', { name: workspace.name })}
                </p>
              </div>
            </div>

            <input
              type="text"
              value={deleteWsConfirmInput}
              onChange={(e) => setDeleteWsConfirmInput(e.target.value)}
              placeholder={t('team.deleteWorkspaceTypeHint')}
              disabled={deletingWorkspace}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:border-red-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingWorkspace}
                onClick={() => setDeleteWsModalOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={
                  deletingWorkspace ||
                  deleteWsConfirmInput.trim() !== workspace.name.trim()
                }
                onClick={async () => {
                  if (!authUser) return;
                  setDeletingWorkspace(true);
                  try {
                    const nextWs = cloudWorkspaces.find((w) => w.id !== workspace.id);
                    await deleteCloudWorkspace(workspace, authUser.uid);
                    if (nextWs) {
                      switchWorkspace(nextWs.id, 'cloud');
                    } else {
                      switchWorkspace(LOCAL_GUEST_WORKSPACE_ID, 'local');
                    }
                    setDeleteWsModalOpen(false);
                    setDeleteWsConfirmInput('');
                    notify(t('team.workspaceDeleted'), 'info');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : String(err), 'error');
                  } finally {
                    setDeletingWorkspace(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-500 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deletingWorkspace ? '...' : t('team.deleteWorkspace')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
