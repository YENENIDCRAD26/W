import React, { useState, useEffect, useCallback } from 'react';
import {
  LayoutDashboard,
  Search,
  Download,
  Sparkles,
  Compass,
} from 'lucide-react';
import { BrowserChrome } from './components/BrowserChrome';
import { Sidebar } from './components/Sidebar';
import { DownloadManager } from './components/DownloadManager';
import { AIAssistant } from './components/AIAssistant';
import { ArchitectureView } from './components/ArchitectureView';
import { WebCanvas } from './components/WebCanvas';
import { WebSearchView } from './components/WebSearchView';
import { SearchOverlay } from './components/SearchOverlay';
import { StatusBar } from './components/StatusBar';
import { ProcessManagerModal } from './components/ProcessManagerModal';
import { SecurityInspectorModal } from './components/SecurityInspectorModal';
import { SettingsModal } from './components/SettingsModal';
import { VpnTunnelModal, VpnTunnelConfig, VALID_DOH_IDS } from './components/VpnTunnelModal';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { apiUrl } from './utils/apiBase';
import { isProbablyUrl, normalizeExternalUrl } from './utils/urlHelpers';
import { applyWebRtcLeakProtection } from './utils/webrtcGuard';
import {
  BraveShieldsConfig,
  BrowserPrefs,
  readShieldsConfig,
  writeShieldsConfig,
  readBrowserPrefs,
  writeBrowserPrefs,
  clearAllLocalBrowserData,
  resolveBangQuery,
  getUnifiedSearchEngine,
  BRAVE_PREFS_CHANGED_EVENT,
} from './utils/braveSettings';
import {
  INITIAL_PROCESSES,
  INITIAL_DOWNLOADS,
  INITIAL_TABS,
  INITIAL_CHAT,
} from './data/mockData';
import {
  BrowserTab,
  DownloadItem,
  DownloadCategory,
  BrowserProcess,
  ChatMessage,
  ActiveView,
  WebSearchResult,
  SearchSource,
} from './types/browser';

const SEARCH_HISTORY_KEY = 'alaghalab_search_history_v1';
const VPN_CONFIG_KEY = 'alaghalab_vpn_config_v1';
const THEME_KEY = 'alaghalab_theme_v1';
const DATA_SAVER_KEY = 'alaghalab_data_saver_v1';

const DEFAULT_VPN_CONFIG: VpnTunnelConfig = {
  enabled: true,
  dohProvider: 'auto',
  route: 'auto',
  region: 'auto',
  proxyRouting: true,
  preventWebRtcLeak: true,
  sendPrivacyHeaders: true,
};

function pushTabHistory(tab: BrowserTab, nextUrl: string): { history: string[]; historyIndex: number } {
  const base = tab.history && tab.history.length > 0 ? tab.history : [tab.url];
  const curIdx =
    typeof tab.historyIndex === 'number' && tab.historyIndex >= 0 && tab.historyIndex < base.length
      ? tab.historyIndex
      : base.length - 1;
  if (base[curIdx] === nextUrl) {
    return { history: base, historyIndex: curIdx };
  }
  const sliced = base.slice(0, curIdx + 1);
  sliced.push(nextUrl);
  const capped = sliced.length > 50 ? sliced.slice(sliced.length - 50) : sliced;
  return { history: capped, historyIndex: capped.length - 1 };
}

function getTabHistoryState(tab?: BrowserTab): { history: string[]; index: number; canGoBack: boolean; canGoForward: boolean } {
  if (!tab) return { history: [], index: 0, canGoBack: false, canGoForward: false };
  const history = tab.history && tab.history.length > 0 ? tab.history : [tab.url];
  const index =
    typeof tab.historyIndex === 'number' && tab.historyIndex >= 0 && tab.historyIndex < history.length
      ? tab.historyIndex
      : history.length - 1;
  return {
    history,
    index,
    canGoBack: index > 0,
    canGoForward: index < history.length - 1,
  };
}

function freezeBackgroundTabs(
  list: BrowserTab[],
  activeId: string,
  keepSecondId?: string
): BrowserTab[] {
  return list.map((t) => {
    if (t.id === activeId || (keepSecondId && t.id === keepSecondId)) {
      return t.isSleeping ? { ...t, isSleeping: false, memoryMB: 120 } : t;
    }
    if (t.isSleeping && !t.searchResult && (!t.content?.body || t.content.body.length <= 200)) {
      return t;
    }
    return {
      ...t,
      isSleeping: true,
      savedMemoryMB: Math.max(t.savedMemoryMB || 0, 180),
      memoryMB: 32,
      searchResult: undefined,
      content: {
        ...t.content,
        body: t.content?.body && t.content.body.length > 200 ? '' : t.content?.body || '',
      },
    };
  });
}

export default function App() {
  // Navigation & View States (starts on the clean pure-white Google search viewport)
  const [currentView, setCurrentView] = useState<ActiveView>('search');
  const [tabs, setTabs] = useState<BrowserTab[]>(INITIAL_TABS);
  const [activeTabId, setActiveTabId] = useState<string>(INITIAL_TABS[0].id);

  // Desktop Side Panels visibility
  const [showDownloads, setShowDownloads] = useState<boolean>(true);
  const [showAI, setShowAI] = useState<boolean>(true);
  const [showMobileMenu, setShowMobileMenu] = useState<boolean>(false);
  const [showSearchOverlay, setShowSearchOverlay] = useState<boolean>(false);

  // Split View & Reader Mode
  const [isSplitView, setIsSplitView] = useState<boolean>(false);
  const [isReaderMode, setIsReaderMode] = useState<boolean>(false);

  // Scroll-aware collapsible top toolbar state (auto-pinned while typing)
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState<boolean>(false);
  const [isToolbarPinned, setIsToolbarPinned] = useState<boolean>(false);
  const [isSearchInputFocused, setIsSearchInputFocused] = useState<boolean>(false);

  // Unified SearchInputState stored in ref to prevent full-App re-renders on every keystroke
  const [searchDraft, setSearchDraft] = useState<string>(() => {
    try {
      return sessionStorage.getItem('alaghalab_search_draft_v1') || '';
    } catch {
      return '';
    }
  });
  const searchDraftRef = React.useRef<string>(searchDraft);
  const draftSaveTimerRef = React.useRef<number | null>(null);
  const backExitTimerRef = React.useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
      if (backExitTimerRef.current !== null) window.clearTimeout(backExitTimerRef.current);
    };
  }, []);

  // Global Day / Night Theme (default pure white #FFFFFF matching reference screenshot)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  // Global Data Saver Mode (reduces images, disables eager media/AI fetches, caches aggressively)
  const [dataSaverEnabled, setDataSaverEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DATA_SAVER_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const el = document.documentElement;
    if (theme === 'light') {
      el.classList.remove('dark');
      el.classList.add('light');
    } else {
      el.classList.remove('light');
      el.classList.add('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#ffffff' : '#0b1120');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
      localStorage.setItem('alaghalab_search_dark_v1', theme);
      localStorage.setItem('alaghalab_browser_dark_v1', theme === 'dark' ? '1' : '0');
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(DATA_SAVER_KEY, dataSaverEnabled ? '1' : '0');
    } catch {
      // ignore
    }
  }, [dataSaverEnabled]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleToggleDataSaver = useCallback(() => {
    setDataSaverEnabled((prev) => !prev);
  }, []);

  // Brave Shields & Browser Preferences (persisted locally + synced via event)
  const [shieldsConfig, setShieldsConfig] = useState<BraveShieldsConfig>(() => readShieldsConfig());
  const [browserPrefs, setBrowserPrefs] = useState<BrowserPrefs>(() => readBrowserPrefs());

  useEffect(() => {
    const onPrefsChanged = () => {
      setShieldsConfig(readShieldsConfig());
      setBrowserPrefs(readBrowserPrefs());
    };
    window.addEventListener(BRAVE_PREFS_CHANGED_EVENT, onPrefsChanged);
    return () => window.removeEventListener(BRAVE_PREFS_CHANGED_EVENT, onPrefsChanged);
  }, []);

  const handleChangeShields = useCallback((next: BraveShieldsConfig) => {
    setShieldsConfig(next);
    writeShieldsConfig(next);
  }, []);

  const handleChangeBrowserPrefs = useCallback((next: BrowserPrefs) => {
    setBrowserPrefs(next);
    writeBrowserPrefs(next);
  }, []);

  // Clear Data on Exit when enabled in Settings
  useEffect(() => {
    if (!browserPrefs.clearDataOnExit) return;
    const handleBeforeUnload = () => {
      clearAllLocalBrowserData();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [browserPrefs.clearDataOnExit]);

  const handleToolbarScrollDirection = useCallback(
    (dir: 'up' | 'down') => {
      if (isToolbarPinned || isSearchInputFocused || showSearchOverlay) {
        setIsToolbarCollapsed(false);
        return;
      }
      setIsToolbarCollapsed(dir === 'down');
    },
    [isToolbarPinned, isSearchInputFocused, showSearchOverlay]
  );

  const handleSearchInputFocusChange = useCallback((focused: boolean) => {
    setIsSearchInputFocused(focused);
    if (focused) {
      setIsToolbarCollapsed(false);
    }
  }, []);

  // Zero-lag draft persistence: update ref + debounced sessionStorage without triggering full-App re-renders per keystroke
  const handleSearchDraftChange = useCallback((nextDraft: string) => {
    searchDraftRef.current = nextDraft;
    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
    }
    draftSaveTimerRef.current = window.setTimeout(() => {
      draftSaveTimerRef.current = null;
      try {
        if (nextDraft) {
          sessionStorage.setItem('alaghalab_search_draft_v1', nextDraft);
        } else {
          sessionStorage.removeItem('alaghalab_search_draft_v1');
        }
      } catch {
        // ignore
      }
    }, 300);
  }, []);

  const handleClearSearchDraft = useCallback(() => {
    searchDraftRef.current = '';
    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    setSearchDraft('');
    try {
      sessionStorage.removeItem('alaghalab_search_draft_v1');
      sessionStorage.removeItem('alaghalab_home_search_draft_v1');
    } catch {
      // ignore
    }
  }, []);

  // Modals
  const [showTaskManager, setShowTaskManager] = useState<boolean>(false);
  const [showSecurityModal, setShowSecurityModal] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showVpnModal, setShowVpnModal] = useState<boolean>(false);
  const [vpnConfig, setVpnConfig] = useState<VpnTunnelConfig>(() => {
    try {
      const raw = localStorage.getItem(VPN_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const doh =
          typeof parsed?.dohProvider === 'string' && VALID_DOH_IDS.has(parsed.dohProvider)
            ? parsed.dohProvider
            : 'auto';
        const route =
          parsed?.route === 'ipv4' ||
          parsed?.route === 'ipv6' ||
          parsed?.route === 'firefox' ||
          parsed?.route === 'safari'
            ? parsed.route
            : 'auto';
        const region = typeof parsed?.region === 'string' && parsed.region ? parsed.region : 'auto';
        return {
          enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : true,
          dohProvider: doh,
          route,
          region,
          proxyRouting: typeof parsed?.proxyRouting === 'boolean' ? parsed.proxyRouting : true,
          preventWebRtcLeak:
            typeof parsed?.preventWebRtcLeak === 'boolean' ? parsed.preventWebRtcLeak : true,
          sendPrivacyHeaders:
            typeof parsed?.sendPrivacyHeaders === 'boolean' ? parsed.sendPrivacyHeaders : true,
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_VPN_CONFIG;
  });

  // Apply real client-side WebRTC IP leak protection whenever VPN or guard toggle changes
  useEffect(() => {
    applyWebRtcLeakProtection(vpnConfig.enabled && vpnConfig.preventWebRtcLeak !== false);
  }, [vpnConfig.enabled, vpnConfig.preventWebRtcLeak]);

  useEffect(() => {
    const endpoint = vpnConfig.enabled ? '/api/vpn/connect' : '/api/vpn/disconnect';
    fetch(apiUrl(endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doh: vpnConfig.dohProvider,
        route: vpnConfig.route,
        region: vpnConfig.region || 'auto',
        proxyRouting: vpnConfig.proxyRouting !== false,
        sendPrivacyHeaders: vpnConfig.sendPrivacyHeaders !== false,
        preventWebRtcLeak: vpnConfig.preventWebRtcLeak !== false,
      }),
    }).catch(() => {});
  }, []);

  const handleChangeVpnConfig = useCallback((next: VpnTunnelConfig) => {
    setVpnConfig(next);
    try {
      localStorage.setItem(VPN_CONFIG_KEY, JSON.stringify(next));
      localStorage.setItem('alaghalab_conn_route_v1', next.route);
    } catch {
      // ignore
    }
    const endpoint = next.enabled ? '/api/vpn/connect' : '/api/vpn/disconnect';
    fetch(apiUrl(endpoint), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doh: next.dohProvider,
        route: next.route,
        region: next.region || 'auto',
        proxyRouting: next.proxyRouting !== false,
        sendPrivacyHeaders: next.sendPrivacyHeaders !== false,
        preventWebRtcLeak: next.preventWebRtcLeak !== false,
      }),
    }).catch(() => {});
  }, []);

  // Hardware & Processes state
  const [processes, setProcesses] = useState<BrowserProcess[]>(INITIAL_PROCESSES);
  const [gpuEnabled, setGpuEnabled] = useState<boolean>(true);
  const [cpuUsage] = useState<number>(4.2);

  // Downloads state (persisted in localStorage so deleted videos remain deleted)
  const DOWNLOADS_KEY = 'alaghalab_downloads_v2';
  const [downloads, setDownloads] = useState<DownloadItem[]>(() => {
    try {
      const saved = localStorage.getItem(DOWNLOADS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return INITIAL_DOWNLOADS;
  });

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(downloads));
      } catch {
        // ignore storage quota errors
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [downloads]);

  // AI Chat state
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>(INITIAL_CHAT);

  // Live Web Search state
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [activeSearchQuery, setActiveSearchQuery] = useState<string>('');
  const [activeSearchResult, setActiveSearchResult] = useState<WebSearchResult | undefined>(undefined);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(SEARCH_HISTORY_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(searchHistory));
    } catch {
      // ignore storage quota errors
    }
  }, [searchHistory]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const secondTab = tabs.find((t) => t.id !== activeTabId) || tabs[1] || tabs[0];
  const activeHistoryState = getTabHistoryState(activeTab);
  const activeTabIsPrivateRef = React.useRef<boolean>(Boolean(activeTab?.isPrivate));
  activeTabIsPrivateRef.current = Boolean(activeTab?.isPrivate);

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'resumed'
  ).length;

  const totalSavedMemoryMB = tabs.reduce((acc, t) => acc + (t.isSleeping ? t.savedMemoryMB : 0), 1420);

  // Realistic Download Progress Simulation — runs ONLY while at least one download is active
  useEffect(() => {
    if (activeDownloadsCount === 0) return;

    const interval = setInterval(() => {
      setDownloads((prevDownloads) => {
        let changed = false;
        const next = prevDownloads.map((item) => {
          if (item.status === 'downloading' || item.status === 'resumed') {
            changed = true;
            const increment = Math.round(item.speedBytesPerSec * 0.5);
            const newDownloaded = Math.min(item.downloadedBytes + increment, item.totalBytes);
            const newProgress = Math.min(Math.round((newDownloaded / item.totalBytes) * 100), 100);
            const remainingBytes = item.totalBytes - newDownloaded;
            const remainingSecs = Math.max(Math.round(remainingBytes / item.speedBytesPerSec), 0);

            if (newProgress >= 100) {
              return {
                ...item,
                downloadedBytes: item.totalBytes,
                progress: 100,
                status: 'completed' as const,
                speedBytesPerSec: 0,
                timeRemainingSeconds: 0,
                fileSizeText: `مكتمل - ${(item.totalBytes / (1024 * 1024)).toFixed(1)} MB`,
              };
            }

            return {
              ...item,
              downloadedBytes: newDownloaded,
              progress: newProgress,
              timeRemainingSeconds: remainingSecs,
              fileSizeText: `${(newDownloaded / (1024 * 1024)).toFixed(0)} MB / ${(
                item.totalBytes / (1024 * 1024)
              ).toFixed(0)} MB`,
            };
          }
          return item;
        });
        return changed ? next : prevDownloads;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [activeDownloadsCount]);

  // Real-time Web Search (delegates live multi-vertical SERP fetching to WebSearchView -> /api/web-serp)
  const handleWebSearch = useCallback((rawQuery: string) => {
    const query = rawQuery.trim();
    if (!query) return;

    setActiveSearchQuery(query);
    setCurrentView('search');
    setIsSearching(false);
    setShowMobileMenu(false);

    // Save to history only when NOT in a Private Window (deduplicated, newest first, max 10)
    if (!activeTabIsPrivateRef.current) {
      setSearchHistory((prev) => [query, ...prev.filter((q) => q !== query)].slice(0, 10));
    }

    // Update or create a dedicated search tab using the clean engine URL
    const activeEng = getUnifiedSearchEngine(browserPrefs.defaultSearchEngine);
    const searchUrl = activeEng.buildUrl(query);
    const tabId = `search-${Date.now()}`;
    setTabs((prev) => {
      const existingSearchTab = prev.find((t) => t.tabType === 'search');
      if (existingSearchTab) {
        setActiveTabId(existingSearchTab.id);
        return freezeBackgroundTabs(
          prev.map((t) =>
            t.id === existingSearchTab.id
              ? {
                  ...t,
                  title: `${activeEng.labelAr}: ${query}`,
                  url: searchUrl,
                  isSleeping: false,
                  searchQuery: query,
                  isSearching: false,
                }
              : t
          ),
          existingSearchTab.id
        );
      }
      setActiveTabId(tabId);
      return freezeBackgroundTabs(
        [
          ...prev,
          {
            id: tabId,
            title: `${activeEng.labelAr}: ${query}`,
            url: searchUrl,
            isSleeping: false,
            savedMemoryMB: 0,
            memoryMB: 96,
            processId: `proc-${tabId}`,
            isSecure: true,
            tabType: 'search',
            searchQuery: query,
            isSearching: false,
            content: {
              title: `نتائج بحث الويب: ${query}`,
              description: 'بحث ويب مباشر متعدد التصنيفات داخل التطبيق',
              body: '',
              readingTime: 'فوري',
            },
          },
        ],
        tabId
      );
    });
  }, [browserPrefs.defaultSearchEngine]);

  // Optimistic instant engine switch + optional instant search (never opens blocked engine homepage iframe)
  const handleSearchWithEngine = useCallback(
    (engineId: string, rawQuery: string) => {
      const eng = getUnifiedSearchEngine(engineId);
      handleChangeBrowserPrefs({ ...browserPrefs, defaultSearchEngine: eng.id });
      const query = rawQuery.trim();
      setIsToolbarCollapsed(false);
      setShowMobileMenu(false);
      setCurrentView('search');
      if (!query) {
        setActiveSearchQuery('');
        setSearchDraft('');
        return;
      }
      setActiveSearchQuery(query);
      setIsSearching(false);
      if (!activeTabIsPrivateRef.current) {
        setSearchHistory((prev) => [query, ...prev.filter((q) => q !== query)].slice(0, 10));
      }
      const searchUrl = eng.buildUrl(query);
      const tabId = `search-${Date.now()}`;
      setTabs((prev) => {
        const existingSearchTab = prev.find((t) => t.tabType === 'search');
        if (existingSearchTab) {
          setActiveTabId(existingSearchTab.id);
          return freezeBackgroundTabs(
            prev.map((t) =>
              t.id === existingSearchTab.id
                ? {
                    ...t,
                    title: `${eng.labelAr}: ${query}`,
                    url: searchUrl,
                    isSleeping: false,
                    searchQuery: query,
                    isSearching: false,
                  }
                : t
            ),
            existingSearchTab.id
          );
        }
        setActiveTabId(tabId);
        return freezeBackgroundTabs(
          [
            ...prev,
            {
              id: tabId,
              title: `${eng.labelAr}: ${query}`,
              url: searchUrl,
              isSleeping: false,
              savedMemoryMB: 0,
              memoryMB: 96,
              processId: `proc-${tabId}`,
              isSecure: true,
              tabType: 'search',
              searchQuery: query,
              isSearching: false,
              content: {
                title: `نتائج بحث الويب: ${query}`,
                description: 'بحث ويب مباشر متعدد التصنيفات داخل التطبيق',
                body: '',
                readingTime: 'فوري',
              },
            },
          ],
          tabId
        );
      });
    },
    [browserPrefs, handleChangeBrowserPrefs]
  );

  // Tab management handlers (automatically freezes inactive background tabs to unload DOM/iframe memory)
  const handleSelectTab = (id: string) => {
    setActiveTabId(id);
    const chosen = tabs.find((t) => t.id === id);
    if (chosen?.tabType === 'search') {
      setCurrentView('search');
      if (chosen.searchResult) setActiveSearchResult(chosen.searchResult);
      if (chosen.searchQuery) setActiveSearchQuery(chosen.searchQuery);
    } else {
      setCurrentView('browser');
    }
    setTabs((prev) => freezeBackgroundTabs(prev, id, isSplitView ? secondTab?.id : undefined));
  };

  const handleCloseTab = (id: string) => {
    if (tabs.length <= 1) return;
    const remaining = tabs.filter((t) => t.id !== id);
    const nextActiveId = activeTabId === id ? remaining[0].id : activeTabId;
    if (activeTabId === id) {
      setActiveTabId(nextActiveId);
    }
    setTabs(freezeBackgroundTabs(remaining, nextActiveId));
  };

  const handleNewTab = () => {
    const newId = `tab-${Date.now()}`;
    const newTabObj: BrowserTab = {
      id: newId,
      title: 'تبويب جديد | متصفح Alaghalab',
      url: 'https://alaghalab.internal/new-tab',
      isSleeping: false,
      savedMemoryMB: 180,
      memoryMB: 120,
      processId: `proc-${newId}`,
      isSecure: true,
      readerModeAvailable: true,
      history: ['https://alaghalab.internal/new-tab'],
      historyIndex: 0,
      content: {
        title: 'تبويب جديد - بيئة عزل العمليات الآمنة',
        description: 'تم تخصيص عملية نظام معزولة (Sandboxed Origin) لحماية بياناتك.',
        body: 'أهلاً بك في متصفح Alaghalab_mazanweep الحديث. يمكنك استخدام شريط البحث بالأعلى للبحث الفعلي في الويب عبر Google Search أو فتح أي رابط مباشرة.',
        readingTime: 'دقيقتان',
      },
    };
    setTabs((prev) => freezeBackgroundTabs([...prev, newTabObj], newId));
    setActiveTabId(newId);
    setCurrentView('search');
  };

  const handleNewPrivateTab = () => {
    const newId = `private-${Date.now()}`;
    const newTabObj: BrowserTab = {
      id: newId,
      title: 'نافذة خاصة | متصفح Alaghalab',
      url: 'https://alaghalab.internal/private-tab',
      isSleeping: false,
      savedMemoryMB: 0,
      memoryMB: 110,
      processId: `proc-${newId}`,
      isSecure: true,
      isPrivate: true,
      readerModeAvailable: true,
      history: ['https://alaghalab.internal/private-tab'],
      historyIndex: 0,
      content: {
        title: 'نافذة خاصة (Private Window)',
        description: 'لا يتم حفظ سجل البحث أو ملفات تعريف الارتباط في هذه النافذة.',
        body: 'أنت الآن تتصفح في وضع النافذة الخاصة. أي عمليات بحث تجريها في هذا التبويب لن تُحفظ في سجل البحث المحلي.',
        readingTime: 'خاص',
      },
    };
    setTabs((prev) => freezeBackgroundTabs([...prev, newTabObj], newId));
    setActiveTabId(newId);
    setCurrentView('search');
  };

  // Smart navigation: supports Bangs (!w, !yt, !r...), HTTPS upgrade, and live Web Search
  const handleNavigate = (urlOrQuery: string) => {
    const trimmed = urlOrQuery.trim();
    if (!trimmed) return;

    if (trimmed === 'https://alaghalab.internal/dashboard') {
      setCurrentView('dashboard');
      return;
    }

    const bangMatch = resolveBangQuery(trimmed, 'ar');
    if (bangMatch) {
      handleOpenUrlInBrowser(bangMatch.url, bangMatch.bang.labelAr);
      return;
    }

    if (!isProbablyUrl(trimmed)) {
      handleWebSearch(trimmed);
      return;
    }

    let cleanUrl = normalizeExternalUrl(trimmed);
    if (shieldsConfig.httpsUpgrade && cleanUrl.startsWith('http://')) {
      cleanUrl = 'https://' + cleanUrl.slice('http://'.length);
    }

    setTabs((prev) =>
      prev.map((t) => {
        if (t.id === activeTabId) {
          const domain = cleanUrl.replace(/^https?:\/\//, '').split('/')[0];
          const nextHist = pushTabHistory(t, cleanUrl);
          return {
            ...t,
            url: cleanUrl,
            title: domain,
            tabType: 'page',
            isSleeping: false,
            history: nextHist.history,
            historyIndex: nextHist.historyIndex,
            content: {
              ...t.content,
              title: `تصفح النطاق المعزول: ${domain}`,
              description: `تم ربط هذا النطاق بعملية مستقلة (Site Isolation Sandbox)`,
              body: `تم فتح العنوان ${cleanUrl} تحت حماية طبقة TLS 1.3 مع حظر متتبعات الطرف الثالث وتفعيل تشفير DNS over HTTPS. يمكنك الضغط على "بحث الويب" للبحث الفوري عن محتوى هذا الموقع عبر Google.`,
            },
          };
        }
        return t;
      })
    );
    setCurrentView('browser');
  };

  // Open any external URL directly inside the embedded WebCanvas window
  const handleOpenUrlInBrowser = useCallback((url: string, title?: string) => {
    const newId = `tab-${Date.now()}`;
    let domain = url;
    try {
      domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // keep raw
    }
    const newTabObj: BrowserTab = {
      id: newId,
      title: title || domain || 'صفحة ويب',
      url,
      isSleeping: false,
      savedMemoryMB: 0,
      memoryMB: 132,
      processId: `proc-${newId}`,
      isSecure: url.startsWith('https://'),
      tabType: 'page',
      readerModeAvailable: true,
      history: [url],
      historyIndex: 0,
      content: {
        title: title || domain || url,
        description: `بوابة عبور مباشر: ${domain}`,
        body: '',
        readingTime: 'مباشر',
      },
    };
    setTabs((prev) => freezeBackgroundTabs([...prev, newTabObj], newId));
    setActiveTabId(newId);
    setIsReaderMode(false);
    setCurrentView('browser');
  }, []);

  // Open a search source directly inside the browser engine window
  const handleOpenSourceInTab = useCallback((source: SearchSource) => {
    handleOpenUrlInBrowser(source.url, source.title || source.domain);
  }, [handleOpenUrlInBrowser]);

  // Update tab URL/title when user navigates inside the embedded iframe gateway
  const handleNavigateInTab = useCallback((tabId: string, url: string, title?: string) => {
    let domain = url;
    try {
      domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const nextHist = pushTabHistory(t, url);
        return {
          ...t,
          url,
          title: title || domain || t.title,
          tabType: 'page',
          isSecure: url.startsWith('https://'),
          history: nextHist.history,
          historyIndex: nextHist.historyIndex,
        };
      })
    );
    setIsReaderMode(false);
    setCurrentView('browser');
  }, []);

  const handleTabMetaUpdate = useCallback(
    (tabId: string, url: string, title?: string, opts?: { pushHistory?: boolean }) => {
      let domain = url;
      try {
        domain = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId) return t;
          const nextHist = opts?.pushHistory ? pushTabHistory(t, url) : null;
          return {
            ...t,
            url,
            title: title && title.trim() ? title.trim().slice(0, 60) : domain || t.title,
            isSecure: url.startsWith('https://'),
            ...(nextHist ? { history: nextHist.history, historyIndex: nextHist.historyIndex } : {}),
          };
        })
      );
    },
    []
  );

  const handleTabGoBack = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const st = getTabHistoryState(t);
        if (!st.canGoBack) return t;
        const nextIdx = st.index - 1;
        const nextUrl = st.history[nextIdx];
        let domain = nextUrl;
        try {
          domain = new URL(nextUrl).hostname.replace(/^www\./, '');
        } catch {
          // ignore
        }
        return {
          ...t,
          url: nextUrl,
          title: domain || t.title,
          tabType: 'page',
          isSecure: nextUrl.startsWith('https://'),
          history: st.history,
          historyIndex: nextIdx,
        };
      })
    );
    setIsReaderMode(false);
    setCurrentView('browser');
  }, []);

  const handleTabGoForward = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId) return t;
        const st = getTabHistoryState(t);
        if (!st.canGoForward) return t;
        const nextIdx = st.index + 1;
        const nextUrl = st.history[nextIdx];
        let domain = nextUrl;
        try {
          domain = new URL(nextUrl).hostname.replace(/^www\./, '');
        } catch {
          // ignore
        }
        return {
          ...t,
          url: nextUrl,
          title: domain || t.title,
          tabType: 'page',
          isSecure: nextUrl.startsWith('https://'),
          history: st.history,
          historyIndex: nextIdx,
        };
      })
    );
    setIsReaderMode(false);
    setCurrentView('browser');
  }, []);

  // Tab sleeping simulation
  const handleTriggerTabSleeping = () => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? t
          : {
              ...t,
              isSleeping: true,
              savedMemoryMB: 280,
              memoryMB: 35,
            }
      )
    );
    setProcesses((prev) =>
      prev.map((p) =>
        p.type === 'renderer' && !p.name.includes('Alaghalab')
          ? { ...p, status: 'sleeping', memoryMB: 35, cpu: 0 }
          : p
      )
    );
  };

  // Download manager handlers
  const handleTogglePause = (id: string) => {
    setDownloads((prev) =>
      prev.map((d) => {
        if (d.id === id) {
          const isPaused = d.status === 'paused';
          return {
            ...d,
            status: isPaused ? 'resumed' : 'paused',
            speedBytesPerSec: isPaused ? 12.5 * 1024 * 1024 : 0,
          };
        }
        return d;
      })
    );
  };

  const handleCancelDownload = (id: string) => {
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  };

  const handleDeleteDownload = (id: string) => {
    setDownloads((prev) => prev.filter((d) => d.id !== id));
  };

  const handleDeleteAllVideos = () => {
    setDownloads((prev) => prev.filter((d) => d.category !== 'video'));
  };

  const handleClearCompleted = (cat?: DownloadCategory) => {
    setDownloads((prev) =>
      prev.filter((d) => {
        if (cat && cat !== 'all' && d.category !== cat) return true;
        return d.status !== 'completed';
      })
    );
  };

  const handlePauseAll = () => {
    setDownloads((prev) =>
      prev.map((d) =>
        d.status === 'downloading' || d.status === 'resumed'
          ? { ...d, status: 'paused', speedBytesPerSec: 0 }
          : d
      )
    );
  };

  const handleResumeAll = () => {
    setDownloads((prev) =>
      prev.map((d) =>
        d.status === 'paused'
          ? { ...d, status: 'resumed', speedBytesPerSec: 10.5 * 1024 * 1024 }
          : d
      )
    );
  };

  const handleAddNewDownload = useCallback(
    (
      fileName: string,
      category: 'video' | 'image' | 'document',
      totalBytes: number,
      previewUrl?: string
    ) => {
      const newItem: DownloadItem = {
        id: `dl-${Date.now()}`,
        fileName,
        category,
        totalBytes,
        downloadedBytes: 0,
        speedBytesPerSec: 12.8 * 1024 * 1024,
        status: 'downloading',
        progress: 0,
        mimeType:
          category === 'video'
            ? 'video/mp4'
            : category === 'image'
            ? 'image/png'
            : 'application/pdf',
        fileSizeText: `0 MB / ${(totalBytes / (1024 * 1024)).toFixed(0)} MB`,
        dateAdded: 'الآن',
        timeRemainingSeconds: 35,
        previewUrl,
      };
      setDownloads((prev) => [newItem, ...prev]);
      setShowDownloads(true);
    },
    []
  );

  const handleSaveMediaDownload = useCallback(
    (url: string, fileName: string, category: 'video' | 'image' | 'document') => {
      const estBytes =
        category === 'video'
          ? 24 * 1024 * 1024
          : category === 'image'
          ? 2.4 * 1024 * 1024
          : 4.5 * 1024 * 1024;
      handleAddNewDownload(fileName, category, estBytes, url);
    },
    [handleAddNewDownload]
  );

  // AI Chat message sender (supports live Google Search grounding)
  const handleSendMessage = async (
    message: string,
    mode: 'chat' | 'translate' | 'summarize' | 'search'
  ) => {
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: message,
      timestamp: new Date().toLocaleTimeString('ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      mode,
    };
    setChatHistory((prev) => [...prev, userMsg]);

    try {
      const endpoint =
        mode === 'translate'
          ? '/api/ai/translate'
          : mode === 'summarize'
          ? '/api/ai/summarize'
          : '/api/ai/chat';

      const payload =
        mode === 'translate'
          ? { text: message, targetLang: 'en' }
          : mode === 'summarize'
          ? { content: message, title: activeTab.content.title }
          : {
              prompt: message,
              mode,
              useWebSearch: mode === 'search',
              pageContext: {
                title: activeTab.content.title || activeTab.title,
                url: activeTab.url,
                body: activeTab.content.body,
              },
              leoStyle: browserPrefs.leoStyle,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'تعذر الاتصال بمحرك الذكاء الاصطناعي');
      }

      const replyText =
        data.reply ||
        data.summary ||
        data.translatedText ||
        'تم استلام الإجابة من محرك الذكاء الاصطناعي.';

      const aiMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        role: 'assistant',
        content: replyText,
        timestamp: new Date().toLocaleTimeString('ar-SA', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        mode,
        sources: Array.isArray(data.sources) ? data.sources : [],
      };
      setChatHistory((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        role: 'assistant',
        content: err?.message || 'حدث خطأ أثناء معالجة الطلب عبر الخادم.',
        timestamp: new Date().toLocaleTimeString('ar-SA', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        mode,
      };
      setChatHistory((prev) => [...prev, errMsg]);
    }
  };

  const handleSummarizePage = (content: string, title: string) => {
    setShowAI(true);
    if (window.innerWidth < 1024) setCurrentView('ai');
    handleSendMessage(`قم بتلخيص هذه الوثيقة "${title}":\n${content}`, 'summarize');
  };

  const handleTranslatePage = (text: string) => {
    setShowAI(true);
    if (window.innerWidth < 1024) setCurrentView('ai');
    handleSendMessage(`ترجم النص التالي بدقة:\n${text.slice(0, 600)}`, 'translate');
  };

  const handleClearLeoChat = useCallback(() => {
    setChatHistory([]);
  }, []);

  const handleSelectView = (view: ActiveView) => {
    setCurrentView(view);
    setShowMobileMenu(false);
  };

  // Safe Android/Hardware/PWA Back handler: never exit an open website or the app unintentionally
  const subBackHandlerRef = React.useRef<(() => boolean) | null>(null);
  const registerSubBackHandler = useCallback((fn: () => boolean) => {
    subBackHandlerRef.current = fn;
    return () => {
      if (subBackHandlerRef.current === fn) {
        subBackHandlerRef.current = null;
      }
    };
  }, []);

  const [backExitToast, setBackExitToast] = useState(false);
  const lastRootBackRef = React.useRef(0);

  const backHandlerRef = React.useRef<() => boolean>(() => false);
  backHandlerRef.current = () => {
    if (showSearchOverlay) {
      setShowSearchOverlay(false);
      return true;
    }
    if (showSettingsModal) {
      setShowSettingsModal(false);
      return true;
    }
    if (showSecurityModal) {
      setShowSecurityModal(false);
      return true;
    }
    if (showTaskManager) {
      setShowTaskManager(false);
      return true;
    }
    if (showVpnModal) {
      setShowVpnModal(false);
      return true;
    }
    if (showMobileMenu) {
      setShowMobileMenu(false);
      return true;
    }
    if (subBackHandlerRef.current && subBackHandlerRef.current()) {
      return true;
    }
    if (currentView === 'browser') {
      if (activeHistoryState.canGoBack) {
        handleTabGoBack(activeTab.id);
        return true;
      }
      setCurrentView(activeSearchQuery ? 'search' : 'dashboard');
      return true;
    }
    if (currentView === 'downloads' || currentView === 'ai' || currentView === 'dashboard') {
      setCurrentView('search');
      return true;
    }
    return false;
  };

  useEffect(() => {
    (window as any).__alaghalabHandleBack = () => backHandlerRef.current();
    try {
      if (!window.history.state?.alaghalabGuard) {
        window.history.pushState({ alaghalabGuard: true }, '');
      }
    } catch {
      // ignore
    }

    const onPopState = () => {
      const handled = backHandlerRef.current();
      if (handled) {
        try {
          window.history.pushState({ alaghalabGuard: true }, '');
        } catch {
          // ignore
        }
        return;
      }
      const now = Date.now();
      if (now - lastRootBackRef.current < 2200) {
        lastRootBackRef.current = 0;
        setBackExitToast(false);
        return;
      }
      lastRootBackRef.current = now;
      setBackExitToast(true);
      if (backExitTimerRef.current !== null) window.clearTimeout(backExitTimerRef.current);
      backExitTimerRef.current = window.setTimeout(() => setBackExitToast(false), 2200);
      try {
        window.history.pushState({ alaghalabGuard: true }, '');
      } catch {
        // ignore
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      try {
        delete (window as any).__alaghalabHandleBack;
      } catch {
        // ignore
      }
    };
  }, []);

  const mobileNavItems: Array<{ id: ActiveView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'الرئيسية', icon: LayoutDashboard },
    { id: 'search', label: 'بحث الويب', icon: Search },
    { id: 'downloads', label: 'التحميلات', icon: Download },
    { id: 'ai', label: 'المساعد', icon: Sparkles },
    { id: 'browser', label: 'تصفح', icon: Compass },
  ];

  const fontSizeClass =
    browserPrefs.fontSize === 'sm'
      ? 'text-sm'
      : browserPrefs.fontSize === 'lg'
      ? 'text-lg'
      : 'text-base';

  return (
    <div
      className={`fixed inset-0 flex flex-col h-dvh w-full overflow-hidden font-['Cairo',sans-serif] ${fontSizeClass} ${
        theme === 'light' ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
      }`}
    >
      {/* 1. Top Browser Chrome: Collapsible Single-Row Tabs & Smart Search Omnibox */}
      <BrowserChrome
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={handleSelectTab}
        onCloseTab={handleCloseTab}
        onNewTab={handleNewTab}
        onNavigate={handleNavigate}
        isSplitView={isSplitView}
        onToggleSplitView={() => setIsSplitView(!isSplitView)}
        isReaderMode={isReaderMode}
        onToggleReaderMode={() => setIsReaderMode(!isReaderMode)}
        onOpenTaskManager={() => setShowTaskManager(true)}
        onOpenSecurityModal={() => setShowSecurityModal(true)}
        onToggleDownloads={() => setShowDownloads(!showDownloads)}
        onToggleAI={() => setShowAI(!showAI)}
        onToggleSettings={() => setShowSettingsModal(true)}
        onToggleMobileMenu={() => setShowMobileMenu((prev) => !prev)}
        onOpenSearchOverlay={() => {
          setIsToolbarCollapsed(false);
          setShowSearchOverlay(true);
        }}
        showDownloads={showDownloads}
        showAI={showAI}
        activeDownloadsCount={activeDownloadsCount}
        canGoBack={activeHistoryState.canGoBack}
        canGoForward={activeHistoryState.canGoForward}
        onGoBack={() => handleTabGoBack(activeTab.id)}
        onGoForward={() => handleTabGoForward(activeTab.id)}
        vpnEnabled={vpnConfig.enabled}
        onOpenVpnModal={() => setShowVpnModal(true)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        dataSaverEnabled={dataSaverEnabled}
        onToggleDataSaver={handleToggleDataSaver}
        isCollapsed={isToolbarCollapsed}
        isToolbarPinned={isToolbarPinned}
        onToggleCollapse={() => setIsToolbarCollapsed((c) => !c)}
        onTogglePin={() => {
          setIsToolbarPinned((p) => {
            const next = !p;
            if (next) setIsToolbarCollapsed(false);
            return next;
          });
        }}
        searchDraft={searchDraft}
        shieldsConfig={shieldsConfig}
        onChangeShields={handleChangeShields}
        isPrivateMode={Boolean(activeTab?.isPrivate)}
        onNewPrivateTab={handleNewPrivateTab}
        defaultSearchEngine={browserPrefs.defaultSearchEngine}
        onChangeSearchEngine={(engineId) =>
          handleChangeBrowserPrefs({ ...browserPrefs, defaultSearchEngine: engineId })
        }
        onSearchWithEngine={handleSearchWithEngine}
      />

      {/* 2. Main Workspace Layout */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Desktop Left: Download Manager Column */}
        {showDownloads && (
          <div className="hidden lg:flex h-full">
            <DownloadManager
              downloads={downloads}
              onTogglePause={handleTogglePause}
              onCancelDownload={handleCancelDownload}
              onDeleteDownload={handleDeleteDownload}
              onDeleteAllVideos={handleDeleteAllVideos}
              onClearCompleted={handleClearCompleted}
              onPauseAll={handlePauseAll}
              onResumeAll={handleResumeAll}
              onAddNewDownload={handleAddNewDownload}
              onWebSearch={handleWebSearch}
            />
          </div>
        )}

        {/* Desktop Middle-Left: AI Assistant Column */}
        {showAI && (
          <div className="hidden lg:flex h-full">
            <AIAssistant
              chatHistory={chatHistory}
              onSendMessage={handleSendMessage}
              currentTabContent={{
                title: activeTab.content.title || activeTab.title,
                body: activeTab.content.body,
                url: activeTab.url,
              }}
              onClearChat={handleClearLeoChat}
              onOpenUrl={handleOpenUrlInBrowser}
            />
          </div>
        )}

        {/* Center Main Content Area (Full width on mobile, flexible on desktop) */}
        <main
          className={`flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden relative ${
            theme === 'light' ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
          }`}
        >
          {currentView === 'dashboard' ? (
            <ArchitectureView
              processes={processes}
              onTriggerTabSleeping={handleTriggerTabSleeping}
              onOpenSplitView={() => {
                setCurrentView('browser');
                setIsSplitView(true);
              }}
              onRunSecurityAudit={() => setShowSecurityModal(true)}
              onOpenTaskManager={() => setShowTaskManager(true)}
              onNavigate={handleNavigate}
            />
          ) : currentView === 'search' ? (
            <AppErrorBoundary
              scopeLabel="نافذة البحث"
              onResetToHome={() => setCurrentView('dashboard')}
            >
              <WebSearchView
                initialQuery={activeSearchQuery}
                activeResult={activeSearchResult}
                isSearching={isSearching}
                onSearch={handleWebSearch}
                onOpenSourceInTab={handleOpenSourceInTab}
                onOpenUrlDirect={handleOpenUrlInBrowser}
                onSummarize={handleSummarizePage}
                onTranslate={handleTranslatePage}
                onSaveDownload={handleSaveMediaDownload}
                searchHistory={searchHistory}
                onClearHistory={() => setSearchHistory([])}
                globalTheme={theme}
                onToggleGlobalTheme={handleToggleTheme}
                dataSaverEnabled={dataSaverEnabled}
                onOpenSettings={() => setShowSettingsModal(true)}
                onOpenPrivacy={() => setShowSecurityModal(true)}
                onScrollDirectionChange={handleToolbarScrollDirection}
                onInputFocusChange={handleSearchInputFocusChange}
                searchDraft={searchDraft}
                onDraftChange={handleSearchDraftChange}
                onClearDraft={handleClearSearchDraft}
                onRegisterBackHandler={registerSubBackHandler}
              />
            </AppErrorBoundary>
          ) : currentView === 'downloads' ? (
            <div className="flex-1 flex justify-center overflow-hidden lg:p-4">
              <div className="w-full h-full lg:max-w-lg lg:rounded-2xl lg:overflow-hidden lg:border lg:border-slate-800">
                <DownloadManager
                  downloads={downloads}
                  onTogglePause={handleTogglePause}
                  onCancelDownload={handleCancelDownload}
                  onDeleteDownload={handleDeleteDownload}
                  onDeleteAllVideos={handleDeleteAllVideos}
                  onClearCompleted={handleClearCompleted}
                  onPauseAll={handlePauseAll}
                  onResumeAll={handleResumeAll}
                  onAddNewDownload={handleAddNewDownload}
                  onWebSearch={handleWebSearch}
                />
              </div>
            </div>
          ) : currentView === 'ai' ? (
            <div className="flex-1 flex justify-center overflow-hidden lg:p-4">
              <div className="w-full h-full lg:max-w-2xl lg:rounded-2xl lg:overflow-hidden lg:border lg:border-slate-800">
                <AIAssistant
                  chatHistory={chatHistory}
                  onSendMessage={handleSendMessage}
                  currentTabContent={{
                    title: activeTab.content.title || activeTab.title,
                    body: activeTab.content.body,
                    url: activeTab.url,
                  }}
                  onClearChat={handleClearLeoChat}
                  onOpenUrl={handleOpenUrlInBrowser}
                />
              </div>
            </div>
          ) : (
            <AppErrorBoundary
              scopeLabel="موقع الويب"
              onResetToHome={() => setCurrentView('search')}
            >
              <WebCanvas
                activeTab={activeTab}
                secondTab={secondTab}
                isSplitView={isSplitView}
                onToggleSplitView={() => setIsSplitView((v) => !v)}
                isReaderMode={isReaderMode}
                onToggleReaderMode={() => setIsReaderMode(!isReaderMode)}
                onSummarize={handleSummarizePage}
                onTranslate={handleTranslatePage}
                onNavigateInTab={handleNavigateInTab}
                onTabMetaUpdate={handleTabMetaUpdate}
                onBackToSearch={activeSearchQuery ? () => setCurrentView('search') : undefined}
                onSaveDownload={handleSaveMediaDownload}
                canGoBack={activeHistoryState.canGoBack}
                canGoForward={activeHistoryState.canGoForward}
                onGoBack={handleTabGoBack}
                onGoForward={handleTabGoForward}
                vpnEnabled={vpnConfig.enabled}
                dohProvider={vpnConfig.dohProvider}
                vpnRegion={vpnConfig.region}
                routeOverride={vpnConfig.route}
                onRouteChange={(nextRoute) => handleChangeVpnConfig({ ...vpnConfig, route: nextRoute })}
                onOpenVpnModal={() => setShowVpnModal(true)}
                onRegisterBackHandler={registerSubBackHandler}
                onScrollDirectionChange={handleToolbarScrollDirection}
                onInstantSearch={handleSearchWithEngine}
                appTheme={theme}
              />
            </AppErrorBoundary>
          )}
        </main>

        {/* Desktop Right: Sidebar Navigation */}
        <div className="hidden lg:flex h-full">
          <Sidebar
            currentView={currentView}
            onSelectView={handleSelectView}
            activeDownloadsCount={activeDownloadsCount}
            totalSavedMemoryMB={totalSavedMemoryMB}
            cpuUsage={cpuUsage}
          />
        </div>

        {/* Mobile Drawer Sidebar */}
        {showMobileMenu && (
          <div className="lg:hidden fixed inset-0 z-50 flex justify-end">
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setShowMobileMenu(false)}
            />
            <div className="relative z-10 h-full shadow-2xl">
              <Sidebar
                currentView={currentView}
                onSelectView={handleSelectView}
                activeDownloadsCount={activeDownloadsCount}
                totalSavedMemoryMB={totalSavedMemoryMB}
                cpuUsage={cpuUsage}
                onCloseMobile={() => setShowMobileMenu(false)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Mobile Bottom Navigation Bar — Clean, uniform icons & centered labels */}
      {browserPrefs.showBottomBar !== false && (
        <nav
          className={`lg:hidden px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex items-center justify-around shrink-0 select-none border-t ${
            theme === 'light'
              ? 'bg-[#FFFFFF] border-[#E2E8F0] text-[#0F172A]'
              : 'bg-[#0F172A] border-[#334155] text-[#F8FAFC]'
          }`}
        >
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleSelectView(item.id)}
                className={`relative flex-1 flex flex-col items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-medium transition ${
                  isActive
                    ? theme === 'light'
                      ? 'text-[#2563EB] bg-[#EFF6FF] font-bold'
                      : 'text-[#60A5FA] bg-[#2563EB]/20 font-bold'
                    : theme === 'light'
                    ? 'text-[#475569] hover:text-[#0F172A]'
                    : 'text-[#CBD5E1] hover:text-[#F8FAFC]'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span className="leading-none text-center truncate max-w-full">{item.label}</span>
                {item.id === 'downloads' && activeDownloadsCount > 0 && (
                  <span className="absolute top-0.5 left-1/2 -translate-x-5 bg-[#059669] text-white text-[9px] font-bold px-1 rounded-full leading-tight">
                    {activeDownloadsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* 3. Bottom Status Bar */}
      <StatusBar
        totalSavedMemoryMB={totalSavedMemoryMB}
        gpuEnabled={gpuEnabled}
        dataSaverEnabled={dataSaverEnabled}
      />

      {/* 4. Modals */}
      <ProcessManagerModal
        isOpen={showTaskManager}
        onClose={() => setShowTaskManager(false)}
        processes={processes}
        onKillProcess={(id) =>
          setProcesses((prev) => prev.filter((p) => p.id !== id))
        }
        onToggleSleepProcess={(id) =>
          setProcesses((prev) =>
            prev.map((p) =>
              p.id === id
                ? {
                    ...p,
                    status: p.status === 'sleeping' ? 'active' : 'sleeping',
                    memoryMB: p.status === 'sleeping' ? 140 : 35,
                  }
                : p
            )
          )
        }
      />

      <SecurityInspectorModal
        isOpen={showSecurityModal}
        onClose={() => setShowSecurityModal(false)}
        activeUrl={activeTab.url}
      />

      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        gpuEnabled={gpuEnabled}
        onToggleGpu={() => setGpuEnabled(!gpuEnabled)}
        theme={theme}
        onChangeTheme={setTheme}
        dataSaverEnabled={dataSaverEnabled}
        onToggleDataSaver={handleToggleDataSaver}
        shieldsConfig={shieldsConfig}
        onChangeShields={handleChangeShields}
        browserPrefs={browserPrefs}
        onChangeBrowserPrefs={handleChangeBrowserPrefs}
        onClearLeoChat={handleClearLeoChat}
      />

      <VpnTunnelModal
        isOpen={showVpnModal}
        onClose={() => setShowVpnModal(false)}
        config={vpnConfig}
        onChangeConfig={handleChangeVpnConfig}
        onOpenUrl={(url) => handleOpenUrlInBrowser(url)}
      />

      <SearchOverlay
        isOpen={showSearchOverlay}
        onClose={() => setShowSearchOverlay(false)}
        initialValue={searchDraftRef.current || (activeTab.tabType === 'search' ? activeTab.searchQuery || '' : '')}
        activeTabTitle={activeTab.title}
        activeTabUrl={activeTab.url}
        searchHistory={searchHistory}
        onSubmitSearch={(val) => {
          handleClearSearchDraft();
          handleNavigate(val);
        }}
        onDraftChange={handleSearchDraftChange}
        onClearDraft={handleClearSearchDraft}
        onRemoveHistoryItem={(q) =>
          setSearchHistory((prev) => prev.filter((item) => item !== q))
        }
        onClearHistory={() => setSearchHistory([])}
        theme={theme}
      />

      {backExitToast && (
        <div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-full bg-slate-900/95 text-white text-xs font-semibold shadow-xl border border-slate-700 pointer-events-none">
          اضغط تراجع مرة أخرى للخروج من التطبيق
        </div>
      )}
    </div>
  );
}
