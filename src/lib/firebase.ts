import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

// Strictly in-memory session token & preview scope (never written to localStorage/sessionStorage)
let memorySessionToken: string | null = null;
let previewInstitutionId: number | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export function setPreviewInstitutionId(id: number | null): void {
  previewInstitutionId = id;
}

export function getPreviewInstitutionId(): number | null {
  return previewInstitutionId;
}

export function getDeviceSignature(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const lang = navigator.language || '';
    const platform = navigator.platform || '';
    const screenSize =
      typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '';
    return `${platform}|${lang}|${tz}|${screenSize}`.slice(0, 150);
  } catch {
    return 'browser';
  }
}

async function buildAuthHeaders(initHeaders?: HeadersInit, body?: BodyInit | null): Promise<Headers> {
  await auth.authStateReady();
  const headers = new Headers(initHeaders);
  headers.set('X-Requested-With', 'UPFMS-SPA');
  headers.set('X-Device-Signature', getDeviceSignature());

  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  } else if (auth.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (previewInstitutionId !== null) {
    headers.set('X-Preview-Institution-Id', String(previewInstitutionId));
  }

  if (typeof body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = await buildAuthHeaders(init.headers, init.body);
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export async function optionalAuthFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = await buildAuthHeaders(init.headers, init.body);
  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
}
