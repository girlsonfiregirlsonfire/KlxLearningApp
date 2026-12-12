import { Role, SessionState } from '../types/api';

/**
 * Client HTTP unique vers le backend FastAPI.
 *
 * Section 3.9 / AT15: chaque session a exactement UN rôle et l'identité est fixée par le serveur.
 * On ouvre donc une session par rôle (POST /api/session) et on envoie son jeton dans X-Session-Token.
 * Le client ne transmet jamais d'email: impossible d'usurper une identité ou de combiner des rôles.
 */

// En dev, Vite proxifie /api vers http://127.0.0.1:8000 (vite.config.ts). VITE_API_BASE permet un autre hôte.
const API_BASE: string = (import.meta as any).env?.VITE_API_BASE ?? '';

interface ServerSession {
  token: string;
  role: Role;
  email: string;
}

const sessions: Partial<Record<Role, ServerSession>> = {};
const pending: Partial<Record<Role, Promise<ServerSession>>> = {};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data.detail === 'string') return data.detail;
    if (Array.isArray(data.detail)) {
      // Erreurs de validation Pydantic (422)
      return data.detail.map((d: any) => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`).join('; ');
    }
    return JSON.stringify(data);
  } catch {
    return res.statusText || `HTTP ${res.status}`;
  }
}

/** Ouvre (ou réutilise) la session serveur du rôle demandé. */
export async function openSession(role: Role, force = false): Promise<ServerSession> {
  if (!force && sessions[role]) return sessions[role]!;
  if (!force && pending[role]) return pending[role]!;
  const p = (async () => {
    const res = await fetch(`${API_BASE}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    if (!res.ok) throw new ApiError(res.status, await readError(res));
    const data = (await res.json()) as ServerSession;
    sessions[role] = data;
    return data;
  })();
  pending[role] = p;
  try {
    return await p;
  } finally {
    delete pending[role];
  }
}

type Params = Record<string, string | number | boolean | null | undefined>;

function buildUrl(path: string, isolated: boolean, params?: Params): string {
  const url = new URL(`${API_BASE}${path}`, window.location.origin);
  if (isolated) url.searchParams.set('isolated', 'true');
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function authedFetch(
  path: string,
  session: Pick<SessionState, 'role' | 'isolated'>,
  options: RequestInit = {},
  params?: Params
): Promise<Response> {
  const doFetch = async (force: boolean) => {
    const { token } = await openSession(session.role, force);
    return fetch(buildUrl(path, session.isolated, params), {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
        'X-Session-Token': token,
      },
    });
  };
  let res = await doFetch(false);
  // Jeton expiré (ex: redémarrage du backend): on rouvre la session une fois et on rejoue la requête.
  if (res.status === 401) res = await doFetch(true);
  return res;
}

export async function apiFetch<T = any>(
  path: string,
  session: Pick<SessionState, 'role' | 'isolated'>,
  options?: RequestInit,
  params?: Params
): Promise<T> {
  const res = await authedFetch(path, session, options, params);
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  return res.json() as Promise<T>;
}

/** Envoie un fichier brut (ex. message vocal) comme corps de la requête, avec son type MIME. */
export async function apiUpload<T = any>(
  path: string,
  session: Pick<SessionState, 'role' | 'isolated'>,
  blob: Blob,
  params?: Params
): Promise<T> {
  const res = await authedFetch(path, session, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }, params);
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  return res.json() as Promise<T>;
}

/** Télécharge un fichier protégé (CSV) en conservant l'authentification par jeton. */
export async function apiDownload(
  path: string,
  session: Pick<SessionState, 'role' | 'isolated'>,
  fallbackName: string,
  params?: Params
): Promise<void> {
  const res = await authedFetch(path, session, {}, params);
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = match?.[1] || fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}
