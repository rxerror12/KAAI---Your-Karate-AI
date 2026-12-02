export interface TatamiConfig {
  activeCount: number;
  customMats: string[];
  ageCutoffDate?: string;
}

const TATAMI_CONFIG_STORAGE_KEY = 'kaai_tatami_config_v1';
const LEGACY_CUSTOM_MATS_KEY = 'kaai_custom_mats_v1';

export const MIN_TATAMI_COUNT = 1;
export const MAX_TATAMI_COUNT = 16;

export function clampTatamiCount(count: number): number {
  if (!Number.isFinite(count)) return 4;
  return Math.max(MIN_TATAMI_COUNT, Math.min(MAX_TATAMI_COUNT, Math.round(count)));
}

export function loadTatamiConfig(): TatamiConfig {
  const defaults: TatamiConfig = { activeCount: 4, customMats: [], ageCutoffDate: '' };
  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(TATAMI_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TatamiConfig>;
      return {
        activeCount: clampTatamiCount(
          typeof parsed.activeCount === 'number' ? parsed.activeCount : 4,
        ),
        customMats: Array.isArray(parsed.customMats)
          ? parsed.customMats
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s) => s.trim())
          : [],
        ageCutoffDate: typeof parsed.ageCutoffDate === 'string' ? parsed.ageCutoffDate : '',
      };
    }

    // Backwards-compatible migration from legacy custom mats list
    const legacyRaw = window.localStorage.getItem(LEGACY_CUSTOM_MATS_KEY);
    if (legacyRaw) {
      const parsedLegacy = JSON.parse(legacyRaw);
      if (Array.isArray(parsedLegacy)) {
        const customMats = parsedLegacy
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim());
        const migrated: TatamiConfig = { activeCount: 4, customMats };
        saveTatamiConfig(migrated);
        return migrated;
      }
    }
  } catch {
    // ignore storage errors
  }

  return defaults;
}

export function saveTatamiConfig(config: TatamiConfig): TatamiConfig {
  const normalized: TatamiConfig = {
    activeCount: clampTatamiCount(config.activeCount),
    customMats: Array.from(
      new Set(
        config.customMats
          .map((s) => s.trim())
          .filter((s) => s.length > 0),
      ),
    ),
    ageCutoffDate: typeof config.ageCutoffDate === 'string' ? config.ageCutoffDate.trim() : '',
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TATAMI_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }

  return normalized;
}

export function getActiveMatNames(config?: TatamiConfig): string[] {
  const cfg = config ?? loadTatamiConfig();
  const numbered = Array.from({ length: cfg.activeCount }, (_, idx) => `Tatami ${idx + 1}`);
  const seen = new Set(numbered.map((m) => m.toLowerCase()));
  const extras = cfg.customMats.filter((m) => {
    const key = m.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...numbered, ...extras];
}
