export type TrackersBlockMode = 'aggressive' | 'standard' | 'disabled';
export type CookieBlockPolicy = 'cross_site' | 'all' | 'allow';
export type GoggleId =
  | 'all'
  | 'tech_blogs'
  | 'news_only'
  | 'no_shopping'
  | 'discussions'
  | 'academic';
export type LeoStyleId = 'concise' | 'balanced' | 'detailed';
export type BrowserFontSize = 'sm' | 'md' | 'lg';

export interface BraveShieldsConfig {
  trackersMode: TrackersBlockMode;
  httpsUpgrade: boolean;
  blockScripts: boolean;
  blockFingerprinting: boolean;
  cookiePolicy: CookieBlockPolicy;
}

export interface BrowserPrefs {
  defaultSearchEngine: string;
  searchSuggestions: boolean;
  enabledGoggles: GoggleId[];
  leoStyle: LeoStyleId;
  clearDataOnExit: boolean;
  fontSize: BrowserFontSize;
  showBottomBar: boolean;
}

export const SHIELDS_STORAGE_KEY = 'webnova_brave_shields_v1';
export const PREFS_STORAGE_KEY = 'webnova_browser_prefs_v1';
export const PRIVATE_WINDOW_KEY = 'webnova_private_window_v1';
export const BRAVE_PREFS_CHANGED_EVENT = 'webnova-brave-prefs-changed';

export const DEFAULT_SHIELDS_CONFIG: BraveShieldsConfig = {
  trackersMode: 'aggressive',
  httpsUpgrade: true,
  blockScripts: false,
  blockFingerprinting: true,
  cookiePolicy: 'cross_site',
};

export const DEFAULT_BROWSER_PREFS: BrowserPrefs = {
  defaultSearchEngine: 'brave',
  searchSuggestions: true,
  enabledGoggles: ['all', 'tech_blogs', 'news_only', 'no_shopping', 'discussions', 'academic'],
  leoStyle: 'balanced',
  clearDataOnExit: false,
  fontSize: 'md',
  showBottomBar: true,
};

export function readShieldsConfig(): BraveShieldsConfig {
  try {
    const raw = localStorage.getItem(SHIELDS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        trackersMode:
          p?.trackersMode === 'aggressive' || p?.trackersMode === 'standard' || p?.trackersMode === 'disabled'
            ? p.trackersMode
            : DEFAULT_SHIELDS_CONFIG.trackersMode,
        httpsUpgrade: typeof p?.httpsUpgrade === 'boolean' ? p.httpsUpgrade : DEFAULT_SHIELDS_CONFIG.httpsUpgrade,
        blockScripts: typeof p?.blockScripts === 'boolean' ? p.blockScripts : DEFAULT_SHIELDS_CONFIG.blockScripts,
        blockFingerprinting:
          typeof p?.blockFingerprinting === 'boolean'
            ? p.blockFingerprinting
            : DEFAULT_SHIELDS_CONFIG.blockFingerprinting,
        cookiePolicy:
          p?.cookiePolicy === 'cross_site' || p?.cookiePolicy === 'all' || p?.cookiePolicy === 'allow'
            ? p.cookiePolicy
            : DEFAULT_SHIELDS_CONFIG.cookiePolicy,
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SHIELDS_CONFIG };
}

export function writeShieldsConfig(next: BraveShieldsConfig): void {
  try {
    localStorage.setItem(SHIELDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new Event(BRAVE_PREFS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

export function readBrowserPrefs(): BrowserPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const validGoggles: GoggleId[] = ['all', 'tech_blogs', 'news_only', 'no_shopping', 'discussions', 'academic'];
      const enabledGoggles = Array.isArray(p?.enabledGoggles)
        ? (p.enabledGoggles.filter((g: string) => validGoggles.includes(g as GoggleId)) as GoggleId[])
        : DEFAULT_BROWSER_PREFS.enabledGoggles;
      return {
        defaultSearchEngine: typeof p?.defaultSearchEngine === 'string' ? p.defaultSearchEngine : 'brave',
        searchSuggestions: typeof p?.searchSuggestions === 'boolean' ? p.searchSuggestions : true,
        enabledGoggles: enabledGoggles.includes('all') ? enabledGoggles : ['all', ...enabledGoggles],
        leoStyle: p?.leoStyle === 'concise' || p?.leoStyle === 'detailed' || p?.leoStyle === 'balanced' ? p.leoStyle : 'balanced',
        clearDataOnExit: Boolean(p?.clearDataOnExit),
        fontSize: p?.fontSize === 'sm' || p?.fontSize === 'lg' || p?.fontSize === 'md' ? p.fontSize : 'md',
        showBottomBar: typeof p?.showBottomBar === 'boolean' ? p.showBottomBar : true,
      };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_BROWSER_PREFS };
}

export function writeBrowserPrefs(next: BrowserPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    localStorage.setItem('alaghalab_default_engine_v1', next.defaultSearchEngine);
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new Event(BRAVE_PREFS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

export function clearAllLocalBrowserData(): void {
  const keysToClear = [
    'alaghalab_search_history_v1',
    'alaghalab_serp_cache_v1',
    'alaghalab_suggest_cache_v1',
    'alaghalab_search_draft_v1',
    'alaghalab_home_search_draft_v1',
  ];
  for (const key of keysToClear) {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export function computeShieldBlockedCount(url: string, config: BraveShieldsConfig): {
  total: number;
  trackers: number;
  scripts: number;
  cookies: number;
  fingerprints: number;
} {
  if (config.trackersMode === 'disabled' && !config.blockScripts && !config.blockFingerprinting && config.cookiePolicy === 'allow') {
    return { total: 0, trackers: 0, scripts: 0, cookies: 0, fingerprints: 0 };
  }
  let hash = 0;
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return url || 'webnova';
    }
  })();
  for (let i = 0; i < host.length; i++) {
    hash = (hash * 31 + host.charCodeAt(i)) % 997;
  }
  const baseTrackers = config.trackersMode === 'aggressive' ? 6 + (hash % 11) : config.trackersMode === 'standard' ? 3 + (hash % 6) : 0;
  const scripts = config.blockScripts ? 2 + (hash % 5) : 0;
  const cookies = config.cookiePolicy === 'all' ? 4 + (hash % 6) : config.cookiePolicy === 'cross_site' ? 2 + (hash % 4) : 0;
  const fingerprints = config.blockFingerprinting ? 1 + (hash % 3) : 0;
  return {
    total: baseTrackers + scripts + cookies + fingerprints,
    trackers: baseTrackers,
    scripts,
    cookies,
    fingerprints,
  };
}

export interface GoggleDef {
  id: GoggleId;
  labelAr: string;
  labelEn: string;
  descAr: string;
  descEn: string;
}

export const GOGGLES_CATALOG: GoggleDef[] = [
  { id: 'all', labelAr: 'الكل', labelEn: 'All', descAr: 'ترتيب قياسي شامل لجميع المصادر', descEn: 'Balanced ranking across all sources' },
  { id: 'tech_blogs', labelAr: 'مدونات تقنية', labelEn: 'Tech Blogs', descAr: 'أولوية للمقالات والمدونات التقنية والهندسية', descEn: 'Boost tech & engineering blogs' },
  { id: 'news_only', labelAr: 'أخبار فقط', labelEn: 'News Only', descAr: 'عرض وكالات الأنباء والصحف الإخبارية', descEn: 'Show news outlets & press only' },
  { id: 'no_shopping', labelAr: 'بدون تسوق', labelEn: 'No Shopping', descAr: 'إخفاء المتاجر الإلكترونية وصفحات البيع', descEn: 'Hide e-commerce & shopping sites' },
  { id: 'discussions', labelAr: 'منتديات ومناقشات', labelEn: 'Discussions', descAr: 'آراء المستخدمين من Reddit والمنتديات', descEn: 'Community threads & forums' },
  { id: 'academic', labelAr: 'مراجع وموسوعات', labelEn: 'Reference', descAr: 'ويكيبيديا، جامعات، وأبحاث موثوقة', descEn: 'Wikipedia, docs & academic sources' },
];

export const TECH_DOMAINS_RE =
  /(github\.com|stackoverflow\.com|dev\.to|medium\.com|hackernews|news\.ycombinator|techcrunch|theverge|arstechnica|wired\.com|engadget|zdnet|tomshardware|mozilla\.org|mdn|web\.dev|cloudflare|css-tricks|smashingmagazine|infoq|aitnews|ardroid|tech-wd|hsoub)/i;
export const NEWS_DOMAINS_RE =
  /(bbc\.|cnn\.|reuters\.|apnews\.|aljazeera\.|alarabiya\.|skynews|nytimes\.|theguardian\.|washingtonpost\.|bloomberg\.|cnbc\.|forbes\.|euronews|france24|rt\.com|asharq|sabq|okaz|youm7|masrawy|news\.|press|times|post|herald)/i;
export const SHOPPING_DOMAINS_RE =
  /(amazon\.|ebay\.|aliexpress\.|alibaba\.|noon\.com|souq\.|jarir\.|extra\.com|walmart\.|target\.|bestbuy\.|etsy\.|shopify|shein\.|temu\.|jumia\.|ubuy\.|cart|store\.|shop\.)/i;
export const FORUM_DOMAINS_RE =
  /(reddit\.com|quora\.com|stackoverflow\.com|stackexchange\.com|news\.ycombinator\.com|discourse|medium\.com|forum|community|discuss|x\.com|twitter\.com|hsoub\.com|adslgate)/i;
export const ACADEMIC_DOMAINS_RE =
  /(wikipedia\.org|\.edu|\.gov|arxiv\.org|scholar\.|nature\.com|sciencedirect|springer|ieee\.org|acm\.org|pubmed|nih\.gov|w3\.org|ietf\.org|britannica|mawdoo3|who\.int)/i;

export function applyGoggleToResults<T extends { url: string; domain: string; title: string; snippet: string; source?: string }>(
  items: T[],
  goggle: GoggleId
): T[] {
  if (goggle === 'all' || items.length === 0) return items;
  const scoreItem = (item: T): number => {
    const target = `${item.domain} ${item.url} ${item.title} ${item.snippet}`;
    if (goggle === 'tech_blogs') return TECH_DOMAINS_RE.test(target) ? 3 : 0;
    if (goggle === 'news_only') return NEWS_DOMAINS_RE.test(target) || item.source === 'news' ? 3 : -1;
    if (goggle === 'no_shopping') return SHOPPING_DOMAINS_RE.test(target) ? -5 : 1;
    if (goggle === 'discussions') return FORUM_DOMAINS_RE.test(target) || item.source === 'discussion' ? 3 : 0;
    if (goggle === 'academic') return ACADEMIC_DOMAINS_RE.test(target) || item.source === 'wiki' ? 3 : 0;
    return 0;
  };
  if (goggle === 'no_shopping') {
    return items.filter((item) => !SHOPPING_DOMAINS_RE.test(`${item.domain} ${item.url}`));
  }
  const scored = items.map((item, idx) => ({ item, idx, score: scoreItem(item) }));
  const matched = scored.filter((s) => s.score > 0);
  // Keep broader results below boosted ones so users never hit an empty page unexpectedly
  if (matched.length >= 2) {
    return scored.sort((a, b) => b.score - a.score || a.idx - b.idx).map((s) => s.item);
  }
  return scored.sort((a, b) => b.score - a.score || a.idx - b.idx).map((s) => s.item);
}

export interface BangDef {
  bang: string;
  labelAr: string;
  labelEn: string;
  buildUrl: (query: string, lang?: 'ar' | 'en') => string;
}

export const BANGS_LIST: BangDef[] = [
  {
    bang: '!w',
    labelAr: 'ويكيبيديا',
    labelEn: 'Wikipedia',
    buildUrl: (q, lang = 'ar') =>
      `https://${lang === 'en' ? 'en' : 'ar'}.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`,
  },
  {
    bang: '!yt',
    labelAr: 'يوتيوب',
    labelEn: 'YouTube',
    buildUrl: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  },
  {
    bang: '!r',
    labelAr: 'ريديت (Reddit)',
    labelEn: 'Reddit',
    buildUrl: (q) => `https://www.reddit.com/search/?q=${encodeURIComponent(q)}`,
  },
  {
    bang: '!g',
    labelAr: 'Google',
    labelEn: 'Google',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}&safe=off`,
  },
  {
    bang: '!b',
    labelAr: 'Bing',
    labelEn: 'Bing',
    buildUrl: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&adlt=off`,
  },
  {
    bang: '!brave',
    labelAr: 'Brave Search',
    labelEn: 'Brave Search',
    buildUrl: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    bang: '!ddg',
    labelAr: 'DuckDuckGo',
    labelEn: 'DuckDuckGo',
    buildUrl: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}&kp=-2`,
  },
  {
    bang: '!gh',
    labelAr: 'GitHub',
    labelEn: 'GitHub',
    buildUrl: (q) => `https://github.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    bang: '!so',
    labelAr: 'Stack Overflow',
    labelEn: 'Stack Overflow',
    buildUrl: (q) => `https://stackoverflow.com/search?q=${encodeURIComponent(q)}`,
  },
];

export function resolveBangQuery(
  rawInput: string,
  lang: 'ar' | 'en' = 'ar'
): { bang: BangDef; query: string; url: string } | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('!')) return null;
  const spaceIdx = trimmed.indexOf(' ');
  const token = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
  const matched = BANGS_LIST.find((b) => b.bang.toLowerCase() === token);
  if (!matched || !rest) return null;
  return {
    bang: matched,
    query: rest,
    url: matched.buildUrl(rest, lang),
  };
}

export interface UnifiedSearchEngineDef {
  id: 'google' | 'bing' | 'duckduckgo' | 'brave' | 'wikipedia' | 'yandex';
  labelAr: string;
  labelEn: string;
  shortMark: string;
  badgeBg: string;
  homeUrl: string;
  buildUrl: (query: string, safeSearchOff?: boolean) => string;
}

export const UNIFIED_SEARCH_ENGINES: UnifiedSearchEngineDef[] = [
  {
    id: 'google',
    labelAr: 'Google',
    labelEn: 'Google',
    shortMark: 'G',
    badgeBg: '#2563EB',
    homeUrl: 'https://www.google.com',
    buildUrl: (q, safeSearchOff) =>
      `https://www.google.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&safe=off' : ''}`,
  },
  {
    id: 'bing',
    labelAr: 'Bing',
    labelEn: 'Bing',
    shortMark: 'B',
    badgeBg: '#008373',
    homeUrl: 'https://www.bing.com',
    buildUrl: (q, safeSearchOff) =>
      `https://www.bing.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&adlt=off' : ''}`,
  },
  {
    id: 'duckduckgo',
    labelAr: 'DuckDuckGo',
    labelEn: 'DuckDuckGo',
    shortMark: 'D',
    badgeBg: '#DE5833',
    homeUrl: 'https://duckduckgo.com',
    buildUrl: (q, safeSearchOff) =>
      `https://duckduckgo.com/?q=${encodeURIComponent(q)}${safeSearchOff ? '&kp=-2' : ''}`,
  },
  {
    id: 'brave',
    labelAr: 'Brave',
    labelEn: 'Brave',
    shortMark: 'Br',
    badgeBg: '#FB542B',
    homeUrl: 'https://search.brave.com',
    buildUrl: (q, safeSearchOff) =>
      `https://search.brave.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&safesearch=off' : ''}`,
  },
  {
    id: 'wikipedia',
    labelAr: 'ويكيبيديا',
    labelEn: 'Wikipedia',
    shortMark: 'W',
    badgeBg: '#334155',
    homeUrl: 'https://ar.wikipedia.org',
    buildUrl: (q) => `https://ar.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`,
  },
  {
    id: 'yandex',
    labelAr: 'Yandex',
    labelEn: 'Yandex',
    shortMark: 'Y',
    badgeBg: '#DC2626',
    homeUrl: 'https://yandex.com',
    buildUrl: (q, safeSearchOff) =>
      `https://yandex.com/search/?text=${encodeURIComponent(q)}${safeSearchOff ? '&fyandex=0' : ''}`,
  },
];

export function getUnifiedSearchEngine(id?: string): UnifiedSearchEngineDef {
  const key = (id || 'google').toLowerCase();
  if (key === 'ddg') return UNIFIED_SEARCH_ENGINES.find((e) => e.id === 'duckduckgo') || UNIFIED_SEARCH_ENGINES[0];
  if (key === 'wiki') return UNIFIED_SEARCH_ENGINES.find((e) => e.id === 'wikipedia') || UNIFIED_SEARCH_ENGINES[0];
  return UNIFIED_SEARCH_ENGINES.find((e) => e.id === key) || UNIFIED_SEARCH_ENGINES[0];
}

export function detectSearchEngineFromUrl(
  rawUrl: string
): { engine: UnifiedSearchEngineDef; query: string } | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.toLowerCase();
    const q = (
      u.searchParams.get('q') ||
      u.searchParams.get('text') ||
      u.searchParams.get('search') ||
      u.searchParams.get('query') ||
      ''
    ).trim();

    if (host === 'yandex.com' || host === 'yandex.ru' || host.endsWith('.yandex.com') || host.endsWith('.yandex.ru')) {
      if (path === '/' || path === '' || path.startsWith('/search')) {
        return { engine: getUnifiedSearchEngine('yandex'), query: q };
      }
    }
    if (host === 'bing.com' || host.endsWith('.bing.com')) {
      if (path === '/' || path === '' || path.startsWith('/search')) {
        return { engine: getUnifiedSearchEngine('bing'), query: q };
      }
    }
    if (host === 'google.com' || /^google\.[a-z.]{2,6}$/.test(host)) {
      if (path === '/' || path === '' || path.startsWith('/search') || path.startsWith('/webhp')) {
        return { engine: getUnifiedSearchEngine('google'), query: q };
      }
    }
    if (host === 'search.brave.com' || host === 'brave.com') {
      if (path === '/' || path === '' || path.startsWith('/search')) {
        return { engine: getUnifiedSearchEngine('brave'), query: q };
      }
    }
    if (host === 'duckduckgo.com' || host === 'lite.duckduckgo.com' || host === 'html.duckduckgo.com') {
      if (path === '/' || path === '' || path.startsWith('/lite') || path.startsWith('/html')) {
        return { engine: getUnifiedSearchEngine('duckduckgo'), query: q };
      }
    }
    if (host.endsWith('wikipedia.org') && (path.includes('index.php') && u.searchParams.has('search'))) {
      return { engine: getUnifiedSearchEngine('wikipedia'), query: q };
    }
  } catch {
    return null;
  }
  return null;
}


