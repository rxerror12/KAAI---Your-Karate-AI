/**
 * LOCKED MYSQL PHP API BRIDGE — DO NOT MODIFY ENDPOINT OR FORM ENCODING.
 * - Endpoint is strictly locked to https://vishresh.in/kaai-api/api.php
 * - All POST requests use URLSearchParams (`payload: JSON.stringify(body)`) with NO
 *   `Content-Type: application/json` header so cPanel ModSecurity never returns 403.
 * - All GET requests use `cache: 'no-store'` with `?action=...` query strings.
 */
export const MYSQL_API_BASE_URL = 'https://vishresh.in' + '/kaai-api/api.php';

export const LOCKED_MYSQL_ACTIONS = Object.freeze([
  'save_tournament',
  'load_tournament',
  'list_tournaments',
  'delete_tournament',
  'set_freeze',
  'save_user',
  'get_user',
  'list_users',
  'publish_mat_session',
  'get_mat_session',
  'submit_judge_score',
  'get_judge_scores',
  'clear_judge_scores',
] as const);

export type LockedMysqlAction = (typeof LOCKED_MYSQL_ACTIONS)[number];

export interface MysqlApiError extends Error {
  code?: string;
  status?: number;
}

export function buildMysqlApiUrl(
  action: string,
  query?: Record<string, string | number | boolean | null | undefined>,
): string {
  const params = new URLSearchParams();
  params.set('action', action);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      params.set(key, String(value));
    }
  }
  return `${MYSQL_API_BASE_URL}?${params.toString()}`;
}

function createApiError(message: string, status?: number, code?: string): MysqlApiError {
  const err = new Error(message) as MysqlApiError;
  if (typeof status === 'number') err.status = status;
  if (code) err.code = code;
  return err;
}

async function parseJsonResponse<T>(res: Response, action: string): Promise<T> {
  const rawText = await res.text();
  let parsed: unknown = null;
  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (!res.ok) {
        throw createApiError(
          `MySQL API (${action}) failed with HTTP ${res.status}.`,
          res.status,
          res.status === 403 ? 'forbidden' : 'unavailable',
        );
      }
      throw createApiError(
        `MySQL API (${action}) returned invalid JSON.`,
        res.status,
        'invalid-response',
      );
    }
  }

  if (!res.ok) {
    const serverMsg =
      parsed && typeof parsed === 'object'
        ? String(
            (parsed as { error?: unknown; message?: unknown }).error ??
              (parsed as { message?: unknown }).message ??
              '',
          ).trim()
        : '';
    throw createApiError(
      serverMsg || `MySQL API (${action}) failed with HTTP ${res.status}.`,
      res.status,
      res.status === 403 ? 'forbidden' : res.status >= 500 ? 'unavailable' : 'request-failed',
    );
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as { ok?: unknown; success?: unknown; error?: unknown };
    if (obj.ok === false || obj.success === false) {
      throw createApiError(
        typeof obj.error === 'string' && obj.error.trim()
          ? obj.error.trim()
          : `MySQL API (${action}) reported an error.`,
        res.status,
        'api-error',
      );
    }
  }

  return parsed as T;
}

/**
 * Execute a GET request against the KAAI MySQL PHP API (no-store caching for live sync).
 */
export async function mysqlApiGet<T = Record<string, unknown>>(
  action: string,
  query?: Record<string, string | number | boolean | null | undefined>,
  options?: { signal?: AbortSignal },
): Promise<T> {
  const url = buildMysqlApiUrl(action, query);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: options?.signal,
    });
    return await parseJsonResponse<T>(res, action);
  } catch (err) {
    if (err instanceof Error && 'status' in err) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw createApiError(
      `Network error reaching MySQL API (${action}): ${msg}`,
      undefined,
      'unavailable',
    );
  }
}

/**
 * Execute a POST request against the KAAI MySQL PHP API.
 * Uses URLSearchParams form encoding (`payload: JSON.stringify(body)`) with NO
 * `Content-Type: application/json` header so cPanel ModSecurity never returns 403.
 */
export async function mysqlApiPost<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown>,
  options?: { signal?: AbortSignal; query?: Record<string, string | number | boolean | null | undefined> },
): Promise<T> {
  const url = buildMysqlApiUrl(action, options?.query);
  const formBody = new URLSearchParams();
  formBody.append('payload', JSON.stringify(body));

  try {
    const res = await fetch(url, {
      method: 'POST',
      body: formBody,
      // Intentionally omit Content-Type: application/json for cPanel ModSecurity compatibility.
      signal: options?.signal,
    });
    return await parseJsonResponse<T>(res, action);
  } catch (err) {
    if (err instanceof Error && 'status' in err) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw createApiError(
      `Network error posting to MySQL API (${action}): ${msg}`,
      undefined,
      'unavailable',
    );
  }
}

/**
 * Helper to safely parse a field that MySQL PHP API might return either as a JSON string
 * or as an already-decoded object/array.
 */
export function parseMaybeJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/**
 * Safely coerce MySQL TINYINT / PHP string booleans (`"0"`, `"1"`, `0`, `1`, `"false"`, `"true"`).
 * Prevents JavaScript `Boolean("0") === true` bugs from corrupting tournament/clock state.
 */
export function parseMysqlBool(value: unknown, fallback = false): boolean {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isNaN(value) ? fallback : value !== 0;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    if (!norm) return fallback;
    if (norm === '1' || norm === 'true' || norm === 'yes' || norm === 'on') return true;
    if (norm === '0' || norm === 'false' || norm === 'no' || norm === 'off' || norm === 'null') {
      return false;
    }
  }
  return fallback;
}

/**
 * Safely coerce MySQL INT/DECIMAL fields even when PDO returns numeric strings (e.g. `"8.4"`).
 */
export function parseMysqlNumber(value: unknown, fallback: number | null = null): number | null {
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'object') {
    return fallback;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : fallback;
  }
  return fallback;
}

/**
 * Safely coerce numeric epoch-ms, numeric strings (`"1735390000000"`), or MySQL `DATETIME` strings.
 */
export function parseMysqlTimestamp(value: unknown, fallback = 0): number {
  const num = parseMysqlNumber(value, null);
  if (num !== null && num > 0) return num;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const normalizedIso =
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(trimmed)
        ? `${trimmed.replace(' ', 'T')}Z`
        : trimmed;
    const parsed = Date.parse(normalizedIso);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

/**
 * Safely extract a plain object from a MySQL/PHP JSON column while rejecting PHP's
 * `json_encode([])` empty-array artifact (`[]`).
 */
export function parseMysqlObject<T extends Record<string, unknown>>(value: unknown): T | null {
  const decoded = parseMaybeJson<unknown>(value, null);
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return null;
  }
  return decoded as T;
}

/**
 * Return the full app base URL including Vite base path (e.g. https://your-app.pages.dev).
 */
export function getConfiguredAppBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  let basePath = '/';
  try {
    const env = (import.meta as { env?: { BASE_URL?: string } }).env;
    if (env?.BASE_URL) basePath = env.BASE_URL;
  } catch {
    basePath = '/';
  }
  const cleanBase = basePath.replace(/\/$/, '');
  return `${window.location.origin}${cleanBase}`;
}
