export interface SavedServerEntry {
  id: string;
  name: string;
  url: string;
  lastConnectedAt: string;
}

export interface ServerHealthPayload {
  ok: boolean;
  mode: 'public' | 'lan';
  publicUrl: string | null;
  lanUrls: string[];
  stats: {
    athletes: number;
    brackets: number;
    divisions: number;
  };
  serverTime: number;
}

export interface ServerPingResult {
  online: boolean;
  url: string;
  latencyMs?: number;
  mode?: 'public' | 'lan';
  publicUrl?: string | null;
  lanUrls?: string[];
  stats?: {
    athletes: number;
    brackets: number;
    divisions: number;
  };
  error?: string;
}

const ACTIVE_SERVER_STORAGE_KEY = 'kaai_active_server_url_v1';
const SAVED_SERVERS_STORAGE_KEY = 'kaai_saved_servers_v1';

export function normalizeServerUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;

  let candidate = raw.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(candidate)) {
    const isPrivateOrLocal =
      /^(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
        candidate,
      ) || /:\d+$/.test(candidate);
    candidate = `${isPrivateOrLocal ? 'http' : 'https'}://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getJoinedRemoteServerUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_SERVER_STORAGE_KEY);
    if (!raw) return null;
    const norm = normalizeServerUrl(raw);
    if (!norm) return null;
    if (
      (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      norm === window.location.origin
    ) {
      return null;
    }
    return norm;
  } catch {
    return null;
  }
}

export function setActiveServerUrl(url: string | null): string | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!url || !url.trim()) {
      window.localStorage.removeItem(ACTIVE_SERVER_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent('kaai-server-changed', { detail: { url: null } }));
      return null;
    }
    const norm = normalizeServerUrl(url);
    if (!norm) {
      throw new Error('Invalid server URL. Enter a valid domain, tunnel URL, or IP:port.');
    }
    if (
      (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      norm === window.location.origin
    ) {
      window.localStorage.removeItem(ACTIVE_SERVER_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent('kaai-server-changed', { detail: { url: null } }));
      return null;
    }
    window.localStorage.setItem(ACTIVE_SERVER_STORAGE_KEY, norm);
    window.dispatchEvent(new CustomEvent('kaai-server-changed', { detail: { url: norm } }));
    return norm;
  } catch (err) {
    if (err instanceof Error) throw err;
    return null;
  }
}

export function hasActiveBackendServer(): boolean {
  if (typeof window === 'undefined') return false;
  if (getJoinedRemoteServerUrl()) return true;
  return window.location.protocol !== 'file:';
}

export function getEffectiveServerOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  const remote = getJoinedRemoteServerUrl();
  if (remote) return remote;
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    return window.location.origin;
  }
  return null;
}

export function resolveApiUrl(apiPath: string): string {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const remote = getJoinedRemoteServerUrl();
  if (remote) {
    return `${remote}${cleanPath}`;
  }
  return cleanPath;
}

export function resolveWsUrl(wsPath: string): string | null {
  if (typeof window === 'undefined') return null;
  const cleanPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const origin = getEffectiveServerOrigin();
  if (!origin) return null;
  try {
    const u = new URL(origin);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}${cleanPath}`;
  } catch {
    return null;
  }
}

export function getSavedServers(): SavedServerEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_SERVERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedServerEntry =>
        Boolean(item && typeof item.id === 'string' && typeof item.url === 'string'),
    );
  } catch {
    return [];
  }
}

export function saveServerEntry(name: string, rawUrl: string): SavedServerEntry | null {
  if (typeof window === 'undefined') return null;
  const url = normalizeServerUrl(rawUrl);
  if (!url) return null;
  const list = getSavedServers();
  const cleanName = name.trim() || new URL(url).host;
  const now = new Date().toISOString();
  const existingIdx = list.findIndex((s) => s.url === url);
  const entry: SavedServerEntry = {
    id: existingIdx >= 0 ? list[existingIdx].id : `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    url,
    lastConnectedAt: now,
  };
  const next =
    existingIdx >= 0
      ? [entry, ...list.filter((_, idx) => idx !== existingIdx)]
      : [entry, ...list];
  try {
    window.localStorage.setItem(SAVED_SERVERS_STORAGE_KEY, JSON.stringify(next.slice(0, 20)));
  } catch {
    // ignore storage errors
  }
  return entry;
}

export function removeServerEntry(id: string): SavedServerEntry[] {
  if (typeof window === 'undefined') return [];
  const next = getSavedServers().filter((s) => s.id !== id);
  try {
    window.localStorage.setItem(SAVED_SERVERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function initServerFromLocation(): void {
  if (typeof window === 'undefined') return;
  try {
    let paramVal: string | null = null;
    const search = new URLSearchParams(window.location.search);
    paramVal = search.get('server');
    if (!paramVal && window.location.hash) {
      const match = window.location.hash.match(/(?:^|[&#?])server=([^&#]+)/);
      if (match?.[1]) {
        paramVal = decodeURIComponent(match[1]);
      }
    }
    if (!paramVal) return;

    const clean = paramVal.trim();
    if (clean === 'local' || clean === 'self' || clean === 'reset') {
      setActiveServerUrl(null);
      return;
    }
    const norm = normalizeServerUrl(clean);
    if (norm) {
      setActiveServerUrl(norm);
      saveServerEntry(new URL(norm).host, norm);
    }
  } catch {
    // ignore URL parse errors
  }
}

export async function pingServer(rawUrl?: string): Promise<ServerPingResult> {
  const targetOrigin = rawUrl?.trim()
    ? normalizeServerUrl(rawUrl)
    : getEffectiveServerOrigin();

  if (!targetOrigin) {
    return {
      online: false,
      url: rawUrl || '',
      error: 'Enter a valid server URL (e.g. https://... or http://192.168.1.5:3000).',
    };
  }

  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);

  try {
    const res = await fetch(`${targetOrigin}/api/health`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    const elapsed = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start,
    );
    if (!res.ok) {
      return {
        online: false,
        url: targetOrigin,
        latencyMs: elapsed,
        error: `Server responded with status ${res.status}`,
      };
    }
    const data = (await res.json()) as ServerHealthPayload;
    if (!data || !data.ok) {
      return {
        online: false,
        url: targetOrigin,
        latencyMs: elapsed,
        error: 'Not a valid KAAI Tournament server.',
      };
    }
    return {
      online: true,
      url: targetOrigin,
      latencyMs: elapsed,
      mode: data.mode,
      publicUrl: data.publicUrl,
      lanUrls: data.lanUrls,
      stats: data.stats,
    };
  } catch (err) {
    return {
      online: false,
      url: targetOrigin,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out (server unreachable or blocked).'
          : 'Could not reach server. Check the address or internet connection.',
    };
  } finally {
    clearTimeout(timer);
  }
}
