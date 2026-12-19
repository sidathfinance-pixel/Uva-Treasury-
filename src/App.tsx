import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  auth,
  authFetch,
  getDeviceSignature,
  logOut,
  optionalAuthFetch,
  setMemorySessionToken,
  setPreviewInstitutionId,
  signInWithGoogle,
} from './lib/firebase.ts';
import { pickLang, translations, type Lang } from './i18n/translations.ts';
import type { AuthUser, InstitutionRecord } from './types/upfms.ts';
import { PublicWebsite } from './components/PublicWebsite.tsx';
import { PortalShell } from './components/PortalShell.tsx';
import { OfficialOfficeLogo, UvaProvincialFlag } from './components/BrandEmblems.tsx';
import { AiAssistantWidget } from './components/AiAssistantWidget.tsx';

interface StepUpChallenge {
  reason: string;
  identifier: string;
  email: string;
  fullName: string;
  hasPassword: boolean;
  hasGoogle: boolean;
}

interface PublicInstOption {
  id: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
}

function getSuspiciousReasonText(reason: string, lang: Lang): string {
  switch (reason) {
    case 'unrecognized_network_location':
      return pickLang(lang, {
        si: 'හඳුනා නොගත් නව ජාල/IP ස්ථානයකින් පිවිසීමට උත්සාහ කරන බව හඳුනා ගන්නා ලදී.',
        ta: 'புதிய அல்லது அடையாளம் காணப்படாத நெட்வொர்க்/IP இடத்திலிருந்து அணுகல் முயற்சி கண்டறியப்பட்டது.',
        en: 'Access from an unrecognized network or IP location was detected.',
      });
    case 'device_or_browser_changed':
    case 'device_fingerprint_mismatch':
      return pickLang(lang, {
        si: 'පෙර සුරැකි උපාංගය හෝ බ්‍රව්සරය වෙනස් වී ඇති බව හඳුනා ගන්නා ලදී.',
        ta: 'முன்பு சேமிக்கப்பட்ட சாதனம் அல்லது உலாவி மாறியிருப்பது கண்டறியப்பட்டது.',
        en: 'A change in browser or device signature was detected for this saved session.',
      });
    case 'multiple_failed_login_attempts':
      return pickLang(lang, {
        si: 'මෑතකදී අසාර්ථක මුරපද උත්සාහයන් කිහිපයක් වාර්තා වී ඇති බැවින් ආරක්ෂක තහවුරු කිරීම අවශ්‍ය වේ.',
        ta: 'சமீபத்தில் பல தவறிய கடவுச்சொல் முயற்சிகள் பதிவாகியுள்ளதால் பாதுகாப்பு சரிபார்ப்பு தேவை.',
        en: 'Multiple recent failed login attempts were detected. Password re-verification is required.',
      });
    case 'periodic_security_recheck':
      return pickLang(lang, {
        si: 'ආරක්ෂක ප්‍රතිපත්ති අනුව දින 7කට වරක් මුරපදය නැවත තහවුරු කිරීම අවශ්‍ය වේ.',
        ta: 'பாதுகாப்பு கொள்கையின்படி 7 நாட்களுக்கு ஒருமுறை கடவுச்சொல் மறுசரிபார்ப்பு தேவை.',
        en: 'Periodic security policy requires re-verifying your saved login.',
      });
    default:
      return pickLang(lang, {
        si: 'ඔබගේ ගිණුමේ ආරක්ෂාව සඳහා මුරපදය නැවත ඇතුළත් කර අනන්‍යතාව තහවුරු කරන්න.',
        ta: 'உங்கள் கணக்கின் பாதுகாப்பிற்காக கடவுச்சொல்லை மீண்டும் உள்ளிட்டு சரிபார்க்கவும்.',
        en: 'Please re-verify your credentials to confirm your identity.',
      });
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>('si');
  const [viewMode, setViewMode] = useState<'public' | 'portal'>('public');
  const [portalModule, setPortalModule] = useState('dashboard');
  const [refreshKey, setRefreshKey] = useState(0);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [authTab, setAuthTab] = useState<'signin' | 'register'>('signin');

  const [authReady, setAuthReady] = useState(false);
  const [dbUser, setDbUser] = useState<AuthUser | null>(null);
  const [institution, setInstitution] = useState<InstitutionRecord | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [authError, setAuthError] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  // Username + Password Login State
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Registration State
  const [publicInsts, setPublicInsts] = useState<PublicInstOption[]>([]);
  const [regForm, setRegForm] = useState({
    fullName: '',
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    designation: '',
    telephone: '',
    requestedRole: 'institution_user',
    requestedInstitutionId: '',
    registrationNote: '',
  });

  // Suspicious Activity Step-Up Challenge Modal
  const [stepUpChallenge, setStepUpChallenge] = useState<StepUpChallenge | null>(null);
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpError, setStepUpError] = useState('');
  const [verifyingStepUp, setVerifyingStepUp] = useState(false);

  const initialAutoRestoreDone = useRef(false);

  const applyAuthenticatedPayload = useCallback(
    (data: {
      user: AuthUser;
      institution?: InstitutionRecord | null;
      unreadCount?: number;
      sessionToken?: string;
    }) => {
      if (data.sessionToken) {
        setMemorySessionToken(data.sessionToken);
      }
      setDbUser(data.user);
      setInstitution(data.institution || null);
      setUnreadCount(data.unreadCount || 0);
      setStepUpChallenge(null);
      if (
        data.user?.preferredLanguage === 'en' ||
        data.user?.preferredLanguage === 'si' ||
        data.user?.preferredLanguage === 'ta'
      ) {
        setLang(data.user.preferredLanguage);
      }
    },
    [],
  );

  const syncUserProfile = useCallback(
    async (opts?: { silentUnauth?: boolean; enterPortalIfSession?: boolean }) => {
      try {
        const res = await optionalAuthFetch('/api/auth/me');
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (res.status === 401 && err.code === 'STEP_UP_REQUIRED') {
            setStepUpChallenge({
              reason: err.reason || 'suspicious_activity',
              identifier: err.identifier || '',
              email: err.email || '',
              fullName: err.fullName || '',
              hasPassword: Boolean(err.hasPassword),
              hasGoogle: Boolean(err.hasGoogle),
            });
            setDbUser(null);
            return false;
          }
          if (opts?.silentUnauth && res.status === 401) {
            setDbUser(null);
            setInstitution(null);
            setUnreadCount(0);
            return false;
          }
          throw new Error(err.error || 'Failed to verify session');
        }
        const data = await res.json();
        applyAuthenticatedPayload(data);
        if (opts?.enterPortalIfSession && data.authMethod === 'session') {
          setViewMode('portal');
        }
        return true;
      } catch (err) {
        if (!opts?.silentUnauth) {
          setAuthError(err instanceof Error ? err.message : 'Authentication failed');
        }
        setDbUser(null);
        return false;
      }
    },
    [applyAuthenticatedPayload],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      const enterOnRestore = !initialAutoRestoreDone.current;
      initialAutoRestoreDone.current = true;
      if (fbUser) {
        await syncUserProfile({ silentUnauth: true });
      } else {
        // Also check persistent HttpOnly session cookie (auto-login when saved on first visit)
        await syncUserProfile({ silentUnauth: true, enterPortalIfSession: enterOnRestore });
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [syncUserProfile]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (!showLoginModal || publicInsts.length > 0) return;
    fetch('/api/public/institutions')
      .then((r) => (r.ok ? r.json() : { institutions: [] }))
      .then((j) => setPublicInsts(j.institutions || []))
      .catch(() => {});
  }, [showLoginModal, publicInsts.length]);

  async function handleLanguageChange(nextLang: Lang) {
    setLang(nextLang);
    if (dbUser) {
      try {
        await authFetch('/api/auth/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ preferredLanguage: nextLang }),
        });
      } catch {
        // Ignore preference sync error
      }
    }
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthMessage('');
    setSigningIn(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'UPFMS-SPA',
          'X-Device-Signature': getDeviceSignature(),
        },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          rememberMe,
          deviceSignature: getDeviceSignature(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Invalid username or password.');
      }
      applyAuthenticatedPayload(data);
      setPassword('');
      setShowLoginModal(false);
      setViewMode('portal');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthMessage('');

    if (regForm.password !== regForm.confirmPassword) {
      setAuthError(
        pickLang(lang, {
          si: 'මුරපද දෙක නොගැලපේ. කරුණාකර නැවත පරීක්ෂා කරන්න.',
          ta: 'கடவுச்சொற்கள் பொருந்தவில்லை.',
          en: 'Passwords do not match.',
        }),
      );
      return;
    }

    setSigningIn(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'UPFMS-SPA',
          'X-Device-Signature': getDeviceSignature(),
        },
        body: JSON.stringify({
          fullName: regForm.fullName,
          username: regForm.username,
          email: regForm.email,
          password: regForm.password,
          designation: regForm.designation,
          telephone: regForm.telephone,
          requestedRole: regForm.requestedRole,
          requestedInstitutionId: regForm.requestedInstitutionId
            ? Number(regForm.requestedInstitutionId)
            : null,
          registrationNote: regForm.registrationNote,
          rememberMe,
          deviceSignature: getDeviceSignature(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Registration failed.');
      }
      applyAuthenticatedPayload(data);
      setShowLoginModal(false);
      setViewMode('portal');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleGoogleLogin() {
    setAuthError('');
    setAuthMessage('');
    setSigningIn(true);
    try {
      const cred = await signInWithGoogle();
      if (rememberMe && cred?.user) {
        const fbToken = await cred.user.getIdToken();
        await fetch('/api/auth/google-session', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${fbToken}`,
            'X-Requested-With': 'UPFMS-SPA',
            'X-Device-Signature': getDeviceSignature(),
          },
          body: JSON.stringify({
            rememberMe: true,
            deviceSignature: getDeviceSignature(),
          }),
        }).catch(() => {});
      }
      const ok = await syncUserProfile();
      if (ok) {
        setShowLoginModal(false);
        setViewMode('portal');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleVerifyStepUpPassword(e: React.FormEvent) {
    e.preventDefault();
    setStepUpError('');
    setVerifyingStepUp(true);
    try {
      const res = await fetch('/api/auth/verify-step-up', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'UPFMS-SPA',
          'X-Device-Signature': getDeviceSignature(),
        },
        body: JSON.stringify({
          password: stepUpPassword,
          deviceSignature: getDeviceSignature(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Verification failed.');
      }
      setStepUpPassword('');
      applyAuthenticatedPayload(data);
      setViewMode('portal');
    } catch (err) {
      setStepUpError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifyingStepUp(false);
    }
  }

  async function handleVerifyStepUpGoogle() {
    setStepUpError('');
    setVerifyingStepUp(true);
    try {
      const cred = await signInWithGoogle();
      const fbToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/verify-step-up', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'UPFMS-SPA',
          'X-Device-Signature': getDeviceSignature(),
        },
        body: JSON.stringify({
          firebaseIdToken: fbToken,
          deviceSignature: getDeviceSignature(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Google re-verification failed.');
      }
      applyAuthenticatedPayload(data);
      setViewMode('portal');
    } catch (err) {
      setStepUpError(err instanceof Error ? err.message : 'Google re-verification failed.');
    } finally {
      setVerifyingStepUp(false);
    }
  }

  async function handleSignOut() {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error
    }
    setMemorySessionToken(null);
    setPreviewInstitutionId(null);
    setStepUpChallenge(null);
    await logOut().catch(() => {});
    setDbUser(null);
    setInstitution(null);
    setUnreadCount(0);
    setViewMode('public');
  }

  const t = translations[lang];

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        {t.portal.loading}
      </div>
    );
  }

  function handleNavigatePublicSection(sectionId: string) {
    setViewMode('public');
    window.setTimeout(() => {
      const el = document.getElementById(sectionId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  }

  function handleNavigatePortalModule(moduleId: string) {
    if (!dbUser) {
      setShowLoginModal(true);
      return;
    }
    setPortalModule(moduleId);
    setViewMode('portal');
  }

  function handleDataMutated() {
    setRefreshKey((k) => k + 1);
    if (dbUser) {
      void syncUserProfile({ silentUnauth: true });
    }
  }

  return (
    <>
      {viewMode === 'portal' && dbUser ? (
        <PortalShell
          lang={lang}
          onChangeLang={handleLanguageChange}
          user={dbUser}
          institution={institution}
          unreadCount={unreadCount}
          activeModule={portalModule}
          onChangeModule={setPortalModule}
          refreshKey={refreshKey}
          onBackToPublic={() => setViewMode('public')}
          onSignOut={handleSignOut}
          onProfileUpdated={() => void syncUserProfile({ silentUnauth: true })}
        />
      ) : (
        <PublicWebsite
          lang={lang}
          onChangeLang={handleLanguageChange}
          onOpenLogin={() => {
            setAuthTab('signin');
            setAuthError('');
            setShowLoginModal(true);
          }}
          isAuthenticated={Boolean(dbUser)}
          onEnterPortal={() => setViewMode('portal')}
          refreshKey={refreshKey}
        />
      )}

      <AiAssistantWidget
        lang={lang}
        user={dbUser}
        onNavigatePublicSection={handleNavigatePublicSection}
        onOpenLogin={() => setShowLoginModal(true)}
        onNavigatePortalModule={handleNavigatePortalModule}
        onDataMutated={handleDataMutated}
      />

      {/* Suspicious Activity / Step-Up Security Verification Modal */}
      {stepUpChallenge && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-amber-400 rounded-lg max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-amber-950 text-white px-5 py-4 flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0" />
              <div>
                <h2 className="text-sm font-bold">
                  {pickLang(lang, {
                    si: 'සැක කටයුතු පිවිසුම් ආරක්ෂක පරීක්ෂාව',
                    ta: 'சந்தேகத்திற்கிடமான உள்நுழைவு பாதுகாப்பு சரிபார்ப்பு',
                    en: 'Security Verification Required',
                  })}
                </h2>
                <p className="text-[11px] text-amber-200 truncate">
                  {stepUpChallenge.fullName || stepUpChallenge.identifier} ({stepUpChallenge.email})
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 leading-relaxed">
                {getSuspiciousReasonText(stepUpChallenge.reason, lang)}
              </div>

              {stepUpError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
                  {stepUpError}
                </div>
              )}

              {stepUpChallenge.hasPassword && (
                <form onSubmit={handleVerifyStepUpPassword} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {pickLang(lang, {
                        si: 'ඉදිරියට යාමට ඔබගේ මුරපදය නැවත ඇතුළත් කරන්න',
                        ta: 'தொடர உங்கள் கடவுச்சொல்லை மீண்டும் உள்ளிடவும்',
                        en: 'Re-enter your password to continue',
                      })}
                    </label>
                    <input
                      type="password"
                      required
                      autoFocus
                      value={stepUpPassword}
                      onChange={(e) => setStepUpPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={verifyingStepUp}
                    className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-xs font-semibold rounded cursor-pointer disabled:opacity-60"
                  >
                    {verifyingStepUp
                      ? t.portal.loading
                      : pickLang(lang, {
                          si: 'මුරපදය තහවුරු කර ඇතුළු වන්න',
                          ta: 'கடவுச்சொல்லை சரிபார்த்து உள்நுழைக',
                          en: 'Verify Password & Continue',
                        })}
                  </button>
                </form>
              )}

              {stepUpChallenge.hasGoogle && (
                <button
                  type="button"
                  disabled={verifyingStepUp}
                  onClick={handleVerifyStepUpGoogle}
                  className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 text-xs font-semibold rounded cursor-pointer disabled:opacity-60"
                >
                  {pickLang(lang, {
                    si: 'Google ගිණුමෙන් නැවත තහවුරු කරන්න',
                    ta: 'Google கணக்கின் மூலம் மீண்டும் சரிபார்க்கவும்',
                    en: 'Re-verify with Google Account',
                  })}
                </button>
              )}

              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2 text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
              >
                {pickLang(lang, {
                  si: 'මෙම සැසියෙන් ඉවත් වන්න (Sign Out)',
                  ta: 'வெளியேறு (Sign Out)',
                  en: 'Cancel & Sign Out of Saved Session',
                })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dual Authentication & New User Registration Modal */}
      {showLoginModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full overflow-hidden shadow-xl relative my-4">
            <div className="bg-[#0B1F3A] text-white border-b-2 border-[#C69214] px-5 py-4 pt-8 sm:pt-5 grid grid-cols-[auto_1fr_auto] items-center gap-3">
              <OfficialOfficeLogo className="w-16 h-16 shrink-0" label={t.officialUnitName} />
              <div className="text-center min-w-0 px-1">
                <div className="text-[11px] font-semibold text-amber-300">UPFMS</div>
                <div className="text-sm font-bold text-white leading-snug">
                  {t.officialUnitName}
                </div>
              </div>
              <UvaProvincialFlag className="w-20 h-14 shrink-0" label={t.provincialCouncil} />
            </div>
            <button
              type="button"
              onClick={() => setShowLoginModal(false)}
              className="absolute right-2.5 top-2.5 p-1 text-slate-300 hover:text-white rounded cursor-pointer"
              aria-label="Close login modal"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Sign In / Register Switcher */}
            <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('signin');
                  setAuthError('');
                }}
                className={`py-3 flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
                  authTab === 'signin'
                    ? 'border-[#0B1F3A] text-[#0B1F3A] bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, { si: 'පිවිසීම (Sign In)', ta: 'உள்நுழைவு', en: 'Sign In' })}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('register');
                  setAuthError('');
                }}
                className={`py-3 flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
                  authTab === 'register'
                    ? 'border-[#0B1F3A] text-[#0B1F3A] bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'නව ලියාපදිංචිය',
                    ta: 'புதிய பதிவு',
                    en: 'Register / Request Access',
                  })}
                </span>
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {authError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
                  {authError}
                </div>
              )}
              {authMessage && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  {authMessage}
                </div>
              )}

              {authTab === 'signin' ? (
                <div className="space-y-4">
                  <form onSubmit={handlePasswordLogin} className="space-y-3 text-sm">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {pickLang(lang, {
                          si: 'පරිශීලක නාමය හෝ විද්‍යුත් තැපෑල (Username / Email)',
                          ta: 'பயனர் பெயர் அல்லது மின்னஞ்சல்',
                          en: 'Username or Official Email',
                        })}
                      </label>
                      <input
                        required
                        type="text"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="e.g. badulla.acct or user@uva.gov.lk"
                        className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {pickLang(lang, {
                          si: 'මුරපදය (Password)',
                          ta: 'கடவுச்சொல்',
                          en: 'Password',
                        })}
                      </label>
                      <div className="relative">
                        <input
                          required
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3 py-2 pr-10 border border-slate-300 rounded text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                          aria-label="Toggle password visibility"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>
                        {pickLang(lang, {
                          si: 'මෙම උපාංගයේ තොරතුරු සුරැකිව තබා ඊළඟ වතාවේ ස්වයංක්‍රීයව ඇතුළු වන්න (සැක කටයුතු අවස්ථාවලදී නැවත මුරපදය විමසනු ලැබේ)',
                          ta: 'இந்த சாதனத்தில் உள்நுழைவைச் சேமித்து அடுத்த முறை தானாக உள்நுழையவும் (சந்தேகத்திற்கிடமான செயல்பாட்டில் கடவுச்சொல் கேட்கப்படும்)',
                          en: 'Save login on this trusted device for automatic sign-in next time (password re-check triggers on suspicious activity)',
                        })}
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={signingIn}
                      className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white font-semibold text-sm rounded flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <Lock className="w-4 h-4 text-amber-400" />
                      <span>
                        {signingIn
                          ? t.portal.loading
                          : pickLang(lang, {
                              si: 'Username සහ Password මඟින් පිවිසෙන්න',
                              ta: 'பயனர் பெயர் & கடவுச்சொல் மூலம் உள்நுழைக',
                              en: 'Sign In with Username & Password',
                            })}
                      </span>
                    </button>
                  </form>

                  <div className="relative flex items-center py-1">
                    <div className="grow border-t border-slate-200" />
                    <span className="shrink mx-3 text-[11px] text-slate-400 uppercase font-medium">
                      {pickLang(lang, { si: 'හෝ', ta: 'அல்லது', en: 'OR' })}
                    </span>
                    <div className="grow border-t border-slate-200" />
                  </div>

                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={handleGoogleLogin}
                    className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 text-[#0B1F3A] border border-slate-300 font-semibold text-sm rounded flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#B47B09]" />
                    <span>{signingIn ? t.portal.loading : t.portal.signInGoogle}</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleRegister} className="space-y-3 text-xs">
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-amber-900 leading-relaxed">
                    {pickLang(lang, {
                      si: 'ලියාපදිංචි වීමෙන් පසු සුපර් ඇඩ්මින් විසින් ඔබගේ ඉල්ලීම පරීක්ෂා කර සුදුසු පරිශීලක ගණය සහ ආයතනය පවරනු ලැබේ.',
                      ta: 'பதிவு செய்த பிறகு, சூப்பர் நிர்வாகி உங்கள் கோரிக்கையை பரிசீலித்து பொருத்தமான பயனர் வகையை ஒதுக்குவார்.',
                      en: 'After registering, a Super Admin will review your request and assign your official user category and institution.',
                    })}
                  </div>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      required
                      placeholder={pickLang(lang, {
                        si: 'සම්පූර්ණ නම *',
                        ta: 'முழுப் பெயர் *',
                        en: 'Full Name *',
                      })}
                      value={regForm.fullName}
                      onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                    <input
                      required
                      placeholder={pickLang(lang, {
                        si: 'පරිශීලක නාමය (Username) *',
                        ta: 'பயனர் பெயர் *',
                        en: 'Username (3-32 chars) *',
                      })}
                      value={regForm.username}
                      onChange={(e) => setRegForm({ ...regForm, username: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                    <input
                      required
                      type="email"
                      placeholder={pickLang(lang, {
                        si: 'නිල විද්‍යුත් තැපෑල *',
                        ta: 'மின்னஞ்சல் *',
                        en: 'Official Email *',
                      })}
                      value={regForm.email}
                      onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                    <input
                      placeholder={pickLang(lang, {
                        si: 'තනතුර (Designation)',
                        ta: 'பதவி',
                        en: 'Designation',
                      })}
                      value={regForm.designation}
                      onChange={(e) => setRegForm({ ...regForm, designation: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                    <input
                      required
                      type="password"
                      minLength={8}
                      placeholder={pickLang(lang, {
                        si: 'මුරපදය (අවම අක්ෂර 8) *',
                        ta: 'கடவுச்சொல் (குறைந்தது 8) *',
                        en: 'Password (min 8 chars) *',
                      })}
                      value={regForm.password}
                      onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                    <input
                      required
                      type="password"
                      minLength={8}
                      placeholder={pickLang(lang, {
                        si: 'මුරපදය තහවුරු කරන්න *',
                        ta: 'கடவுச்சொல்லை உறுதிப்படுத்து *',
                        en: 'Confirm Password *',
                      })}
                      value={regForm.confirmPassword}
                      onChange={(e) => setRegForm({ ...regForm, confirmPassword: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <select
                      value={regForm.requestedRole}
                      onChange={(e) => setRegForm({ ...regForm, requestedRole: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      <option value="institution_user">
                        {pickLang(lang, {
                          si: 'ආයතන පරිශීලක (ප්‍රාදේශීය කාර්යාලය)',
                          ta: 'நிறுவனப் பயனர் (பிராந்திய அலுவலகம்)',
                          en: 'Institution User (Regional Office)',
                        })}
                      </option>
                      <option value="financial_officer">
                        {pickLang(lang, {
                          si: 'මූල්‍ය කළමනාකරණ නිලධාරී (ප්‍රධාන කාර්යාලය)',
                          ta: 'நிதி முகாமைத்துவ அதிகாரி (தலைமை அலுவலகம்)',
                          en: 'Financial Management Officer (Head Office)',
                        })}
                      </option>
                    </select>
                    <input
                      placeholder={pickLang(lang, {
                        si: 'දුරකථන අංකය',
                        ta: 'தொலைபேசி இலக்கம்',
                        en: 'Telephone Number',
                      })}
                      value={regForm.telephone}
                      onChange={(e) => setRegForm({ ...regForm, telephone: e.target.value })}
                      className="px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>

                  {regForm.requestedRole === 'institution_user' && (
                    <select
                      required
                      value={regForm.requestedInstitutionId}
                      onChange={(e) =>
                        setRegForm({ ...regForm, requestedInstitutionId: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                    >
                      <option value="">
                        {pickLang(lang, {
                          si: '-- ඔබගේ ප්‍රාදේශීය කාර්යාලය / ආයතනය තෝරන්න --',
                          ta: '-- உங்கள் நிறுவனத்தைத் தெரிவு செய்க --',
                          en: '-- Select Your Regional Office / Institution * --',
                        })}
                      </option>
                      {publicInsts.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.institutionCode} -{' '}
                          {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                        </option>
                      ))}
                    </select>
                  )}

                  <textarea
                    rows={2}
                    placeholder={pickLang(lang, {
                      si: 'ප්‍රවේශ ඉල්ලීම පිළිබඳ කෙටි සටහනක් (විකල්ප)',
                      ta: 'அணுகல் கோரிக்கை குறிப்பு (விருப்பத்தேர்வு)',
                      en: 'Reason / Note for Super Admin Review (Optional)',
                    })}
                    value={regForm.registrationNote}
                    onChange={(e) => setRegForm({ ...regForm, registrationNote: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />

                  <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      {pickLang(lang, {
                        si: 'මෙම උපාංගයේ තොරතුරු සුරැකිව තබන්න (Remember Device)',
                        ta: 'இந்த சாதனத்தில் உள்நுழைவைச் சேமிக்கவும்',
                        en: 'Save login on this device',
                      })}
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={signingIn}
                    className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white font-semibold text-sm rounded cursor-pointer disabled:opacity-60"
                  >
                    {signingIn
                      ? t.portal.loading
                      : pickLang(lang, {
                          si: 'ලියාපදිංචි ඉල්ලීම ඉදිරිපත් කරන්න',
                          ta: 'பதிவு கோரிக்கையை சமர்ப்பி',
                          en: 'Submit Registration Request',
                        })}
                  </button>
                </form>
              )}

              <p className="text-[11px] text-slate-500 text-center">
                {t.emblemPlaceholderNotice}
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
