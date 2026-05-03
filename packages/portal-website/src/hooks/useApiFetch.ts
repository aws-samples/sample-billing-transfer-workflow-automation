import { useContext } from 'react';
import { RuntimeConfigContext } from '../components/RuntimeConfig';
import { useAuth } from 'react-oidc-context';

/**
 * Returns an authenticated fetch function and the API base URL.
 * Uses the generated client's auth in deployed mode, raw fetch in serve-local.
 */
export function useApiFetch() {
  const runtimeConfig = useContext(RuntimeConfigContext);
  const auth = useAuth();

  const apiBase =
    import.meta.env.MODE === 'serve-local'
      ? 'http://localhost:8000'
      : (runtimeConfig?.apis?.BillingApi ?? '').replace(/\/$/, '');

  const apiFetch = (path: string, init?: RequestInit) => {
    const headers: Record<string, string> = {
      ...(init?.headers as Record<string, string>),
    };
    if (auth.user?.id_token) {
      headers['Authorization'] = auth.user.id_token;
    }
    if (init?.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    return fetch(`${apiBase}${path}`, { ...init, headers });
  };

  return { apiBase, apiFetch };
}
