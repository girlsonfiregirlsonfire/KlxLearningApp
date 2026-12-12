import { SessionState } from '../types/api';

export async function apiFetch<T = any>(
  path: string,
  session: Pick<SessionState, 'role' | 'email' | 'isolated'>,
  options?: RequestInit,
  extraParams?: Record<string, string | boolean | undefined>
): Promise<T> {
  const url = new URL(path, window.location.origin);
  url.searchParams.set('role', session.role);
  url.searchParams.set('isolated', String(session.isolated));
  if (session.email) {
    url.searchParams.set('email', session.email);
  }
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const res = await fetch(url.toString(), {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      message = data.detail || JSON.stringify(data);
    } catch {
      message = res.statusText || message;
    }
    throw new Error(message);
  }

  return res.json();
}
