import { WebSerpResponse } from '../types/browser';

interface CacheEnvelope<T> {
  v: 1;
  expiresAt: number;
  savedAt: number;
  data: T;
}

const SERP_STORAGE_KEY = 'alaghalab_serp_cache_v1';
const SUGGEST_STORAGE_KEY = 'alaghalab_suggest_cache_v1';
const MAX_SERP_MEMORY_ENTRIES = 60;
const MAX_SERP_STORAGE_ENTRIES = 18;
const MAX_SUGGEST_MEMORY_ENTRIES = 80;
const MAX_SUGGEST_STORAGE_ENTRIES = 40;

export const SERP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SERP_FRESH_NEWS_TTL_MS = 90 * 1000; // 90 seconds for time-sorted / news
export const SUGGEST_TTL_MS = 15 * 60 * 1000; // 15 minutes

const memorySerpCache = new Map<string, CacheEnvelope<WebSerpResponse>>();
const memorySuggestCache = new Map<string, CacheEnvelope<string[]>>();
let storageHydrated = false;

function safeReadJson<T>(storageKey: string): Record<string, CacheEnvelope<T>> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function hydrateOnce(): void {
  if (storageHydrated || typeof window === 'undefined') return;
  storageHydrated = true;
  const now = Date.now();

  const storedSerp = safeReadJson<WebSerpResponse>(SERP_STORAGE_KEY);
  for (const [k, env] of Object.entries(storedSerp)) {
    if (env && env.v === 1 && env.expiresAt > now && env.data) {
      memorySerpCache.set(k, env);
    }
  }

  const storedSuggest = safeReadJson<string[]>(SUGGEST_STORAGE_KEY);
  for (const [k, env] of Object.entries(storedSuggest)) {
    if (env && env.v === 1 && env.expiresAt > now && Array.isArray(env.data)) {
      memorySuggestCache.set(k, env);
    }
  }
}

let serpPersistTimer: number | null = null;
function schedulePersistSerp(): void {
  if (typeof window === 'undefined') return;
  if (serpPersistTimer !== null) return;
  serpPersistTimer = window.setTimeout(() => {
    serpPersistTimer = null;
    try {
      const now = Date.now();
      const entries = Array.from(memorySerpCache.entries())
        .filter(([, env]) => env.expiresAt > now)
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, MAX_SERP_STORAGE_ENTRIES);
      const compact: Record<string, CacheEnvelope<WebSerpResponse>> = {};
      for (const [k, env] of entries) {
        compact[k] = {
          ...env,
          data: {
            ...env.data,
            results: (env.data.results || []).slice(0, 14),
            images: (env.data.images || []).slice(0, 12),
            videos: (env.data.videos || []).slice(0, 8),
            relatedSearches: (env.data.relatedSearches || []).slice(0, 6),
          },
        };
      }
      localStorage.setItem(SERP_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota errors gracefully
    }
  }, 450);
}

let suggestPersistTimer: number | null = null;
function schedulePersistSuggest(): void {
  if (typeof window === 'undefined') return;
  if (suggestPersistTimer !== null) return;
  suggestPersistTimer = window.setTimeout(() => {
    suggestPersistTimer = null;
    try {
      const now = Date.now();
      const entries = Array.from(memorySuggestCache.entries())
        .filter(([, env]) => env.expiresAt > now)
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, MAX_SUGGEST_STORAGE_ENTRIES);
      const obj: Record<string, CacheEnvelope<string[]>> = {};
      for (const [k, env] of entries) obj[k] = env;
      localStorage.setItem(SUGGEST_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // Ignore quota errors gracefully
    }
  }, 600);
}

export function getCachedSerp(key: string): WebSerpResponse | null {
  hydrateOnce();
  const env = memorySerpCache.get(key);
  if (!env) return null;
  if (env.expiresAt <= Date.now()) {
    memorySerpCache.delete(key);
    return null;
  }
  // Refresh LRU order
  memorySerpCache.delete(key);
  memorySerpCache.set(key, env);
  return env.data;
}

export function setCachedSerp(key: string, data: WebSerpResponse, ttlMs?: number): void {
  hydrateOnce();
  const isVolatile = data.tab === 'news' || (data.timeSort && data.timeSort !== 'all');
  const now = Date.now();
  const env: CacheEnvelope<WebSerpResponse> = {
    v: 1,
    savedAt: now,
    expiresAt: now + (ttlMs ?? (isVolatile ? SERP_FRESH_NEWS_TTL_MS : SERP_TTL_MS)),
    data,
  };
  if (memorySerpCache.has(key)) memorySerpCache.delete(key);
  while (memorySerpCache.size >= MAX_SERP_MEMORY_ENTRIES) {
    const oldest = memorySerpCache.keys().next().value;
    if (oldest !== undefined) memorySerpCache.delete(oldest);
    else break;
  }
  memorySerpCache.set(key, env);
  schedulePersistSerp();
}

export function getCachedSuggestions(query: string): string[] | null {
  hydrateOnce();
  const key = query.trim().toLowerCase();
  if (!key) return null;
  const env = memorySuggestCache.get(key);
  if (!env) return null;
  if (env.expiresAt <= Date.now()) {
    memorySuggestCache.delete(key);
    return null;
  }
  memorySuggestCache.delete(key);
  memorySuggestCache.set(key, env);
  return env.data;
}

export function setCachedSuggestions(query: string, items: string[]): void {
  hydrateOnce();
  const key = query.trim().toLowerCase();
  if (!key) return;
  const now = Date.now();
  const env: CacheEnvelope<string[]> = {
    v: 1,
    savedAt: now,
    expiresAt: now + SUGGEST_TTL_MS,
    data: items.slice(0, 8),
  };
  if (memorySuggestCache.has(key)) memorySuggestCache.delete(key);
  while (memorySuggestCache.size >= MAX_SUGGEST_MEMORY_ENTRIES) {
    const oldest = memorySuggestCache.keys().next().value;
    if (oldest !== undefined) memorySuggestCache.delete(oldest);
    else break;
  }
  memorySuggestCache.set(key, env);
  schedulePersistSuggest();
}

export function buildSerpCacheKey(
  query: string,
  tab: string,
  langMode: string,
  timeSort: string,
  dataSaver: boolean,
  unlocked: boolean,
  safeSearchOff: boolean,
  page = 1,
  engine = 'all'
): string {
  return `${query.trim().toLowerCase()}::${engine}::${tab}::${langMode}::${timeSort}::${dataSaver ? 'ds1' : 'ds0'}::${
    unlocked ? 'u' : 's'
  }::${safeSearchOff ? 'ss0' : 'ss1'}::p${page}`;
}
