import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Lock,
  Unlock,
  ShieldCheck,
  BookOpen,
  Sparkles,
  Languages,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Loader2,
  Globe,
  Clock,
  User,
  ArrowRight,
  ArrowLeft,
  Moon,
  Sun,
  Smartphone,
  Monitor,
  AlertTriangle,
  Download,
  CheckCircle2,
  ShieldAlert,
  ShieldOff,
  Network,
  FileDown,
  Video as VideoIcon,
  Image as ImageIcon,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
  Play,
  Pause,
  Copy,
  Check,
  Film,
  Volume2,
  VolumeX,
  Columns,
  Ban,
  Crosshair,
  Trash2,
  Plus,
  Shield,
  Layers,
  Maximize2,
  Minimize2,
  MoreVertical,
  LayoutGrid,
} from 'lucide-react';
import { BrowserTab } from '../types/browser';
import { classifySiteUrl, SiteClassification } from '../utils/siteClassifier';
import type { DohProviderId } from './VpnTunnelModal';
import { apiUrl } from '../utils/apiBase';
import { SmartVideoPlayer } from './SmartVideoPlayer';
import { ImeSafeInput } from './ImeSafeInput';
import {
  readSafeSearchOff,
  writeSafeSearchOff,
  extractYouTubeVideoId,
  SETTINGS_CHANGED_EVENT,
} from '../utils/urlHelpers';
import {
  detectSearchEngineFromUrl,
  getUnifiedSearchEngine,
  UNIFIED_SEARCH_ENGINES,
} from '../utils/braveSettings';
import { fetchHybridPageHtml, isFeedUrl, type ParsedFeed } from '../utils/hybridHtmlRenderer';

interface WebCanvasProps {
  activeTab: BrowserTab;
  secondTab?: BrowserTab;
  isSplitView: boolean;
  onToggleSplitView?: () => void;
  isReaderMode: boolean;
  onToggleReaderMode: () => void;
  onSummarize: (content: string, title: string) => void;
  onTranslate: (text: string) => void;
  onNavigateInTab?: (tabId: string, url: string, title?: string) => void;
  onTabMetaUpdate?: (tabId: string, url: string, title?: string, opts?: { pushHistory?: boolean }) => void;
  onBackToSearch?: () => void;
  onSaveDownload?: (url: string, fileName: string, category: 'video' | 'image' | 'document') => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: (tabId: string) => void;
  onGoForward?: (tabId: string) => void;
  vpnEnabled?: boolean;
  dohProvider?: DohProviderId;
  vpnRegion?: string;
  routeOverride?: ConnectionRouteId;
  onRouteChange?: (next: ConnectionRouteId) => void;
  onOpenVpnModal?: () => void;
  onRegisterBackHandler?: (fn: () => boolean) => () => void;
  onScrollDirectionChange?: (dir: 'up' | 'down') => void;
  onInstantSearch?: (engineId: string, query: string) => void;
  appTheme?: 'dark' | 'light';
}

type WebDisplayLang = 'auto' | 'ar' | 'en';
type ReaderDirOverride = 'auto' | 'rtl' | 'ltr';
type WebViewMode = 'auto' | 'desktop' | 'mobile';
type ConnectionRouteId = 'auto' | 'ipv4' | 'ipv6' | 'firefox' | 'safari';

interface PageMediaItem {
  url: string;
  title?: string;
  width?: number;
  height?: number;
  poster?: string;
  youtubeId?: string;
  kind?: 'direct' | 'embed' | 'page';
}

export interface AdBlacklistRule {
  id: string;
  host: string;
  selector?: string;
  urlPattern?: string;
  label: string;
  createdAt: number;
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function buildSiteRelatedQuery(rawUrl: string, title?: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const p of ['q', 'query', 'text', 'p', 'search', 'wd', 'keyword']) {
      const val = parsed.searchParams.get(p);
      if (val && val.trim().length > 1) return val.trim().slice(0, 80);
    }
    const cleanTitle = (title || '')
      .split(/\s[|\-–—•·]\s/)[0]
      .replace(/[|•·–—_:/\\()[\]{}"'«»]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const isGenericTitle =
      !cleanTitle ||
      cleanTitle.length < 3 ||
      /^https?:\/\//i.test(cleanTitle) ||
      /^www\./i.test(cleanTitle) ||
      /^(new tab|loading|تبويب جديد|جاري)/i.test(cleanTitle);
    if (!isGenericTitle) {
      return cleanTitle.split(' ').slice(0, 6).join(' ');
    }
    const host = parsed.hostname.replace(/^www\./i, '').split('.')[0] || parsed.hostname;
    const segs = parsed.pathname
      .split('/')
      .filter((s) => s.length > 2 && !/^\d+$/.test(s) && !/^(photo|video|watch|search|index|page|en|ar|html?|php)$/i.test(s))
      .slice(0, 2)
      .map((s) => decodeURIComponent(s).replace(/[-_]+/g, ' ').replace(/\.(html?|php|aspx?)$/i, ''));
    return [host, ...segs].join(' ').trim().slice(0, 80);
  } catch {
    return (title || rawUrl || '').replace(/https?:\/\//i, '').slice(0, 60);
  }
}

function getSearchEngines(lang: 'ar' | 'en', _safeSearchOff: boolean) {
  const wikiHost = lang === 'en' ? 'en.wikipedia.org' : 'ar.wikipedia.org';
  return [
    {
      id: 'bing',
      label: 'Bing',
      hostMatch: 'bing.com',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://www.bing.com/search?q=${encodeURIComponent(q)}` : 'https://www.bing.com',
    },
    {
      id: 'yandex',
      label: 'Yandex',
      hostMatch: 'yandex.com',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://yandex.com/search/?text=${encodeURIComponent(q)}` : 'https://yandex.com',
    },
    {
      id: 'wiki',
      label: lang === 'en' ? 'Wikipedia' : 'ويكيبيديا',
      hostMatch: 'wikipedia.org',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://${wikiHost}/w/index.php?search=${encodeURIComponent(q)}` : `https://${wikiHost}`,
    },
    {
      id: 'google',
      label: 'Google',
      hostMatch: 'google.com',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://www.google.com/search?q=${encodeURIComponent(q)}` : 'https://www.google.com',
    },
    {
      id: 'ddg',
      label: 'DuckDuckGo',
      hostMatch: 'duckduckgo.com',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://duckduckgo.com/?q=${encodeURIComponent(q)}` : 'https://duckduckgo.com',
    },
    {
      id: 'brave',
      label: 'Brave',
      hostMatch: 'search.brave.com',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://search.brave.com/search?q=${encodeURIComponent(q)}` : 'https://search.brave.com',
    },
    {
      id: 'ahmia',
      label: 'Ahmia',
      hostMatch: 'ahmia.fi',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://ahmia.fi/search/?q=${encodeURIComponent(q)}` : 'https://ahmia.fi/',
    },
    {
      id: 'torch',
      label: 'Torch',
      hostMatch: 'torch.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://torch.onion/search?q=${encodeURIComponent(q)}` : 'https://torch.onion/',
    },
    {
      id: 'darksearch',
      label: 'DarkSearch',
      hostMatch: 'darksearch.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://darksearch.onion/search?q=${encodeURIComponent(q)}` : 'https://darksearch.onion/',
    },
    {
      id: 'notevil',
      label: 'Not Evil',
      hostMatch: 'notevil.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://notevil.onion/search?q=${encodeURIComponent(q)}` : 'https://notevil.onion/',
    },
    {
      id: 'haystak',
      label: 'Haystak',
      hostMatch: 'haystak.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://haystak.onion/search?q=${encodeURIComponent(q)}` : 'https://haystak.onion/',
    },
    {
      id: 'tor66',
      label: 'Tor66',
      hostMatch: 'tor66.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://tor66.onion/search?q=${encodeURIComponent(q)}` : 'https://tor66.onion/',
    },
    {
      id: 'onionland',
      label: 'OnionLandSearch',
      hostMatch: 'onionland.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://onionland.onion/search?q=${encodeURIComponent(q)}` : 'https://onionland.onion/',
    },
    {
      id: 'onion',
      label: 'Onion',
      hostMatch: 'index.onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://index.onion/search?q=${encodeURIComponent(q)}` : 'https://index.onion/',
    },
  ];
}

function getHostnameSafe(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

const CANVAS_TEXT = {
  ar: {
    resultsBtn: 'النتائج',
    resultsTooltip: 'العودة إلى نتائج البحث',
    enginesLabel: 'بوابة المحركات:',
    reloadTooltip: 'إعادة تحميل الصفحة',
    readerLabel: 'قراءة',
    readerTooltip: 'وضع القراءة',
    summarizeLabel: 'تلخيص',
    summarizeTooltip: 'تلخيص بالذكاء الاصطناعي',
    translateTooltip: 'ترجمة فورية',
    externalTooltip: 'فتح في تبويب مستقل خارج الإطار',
    langTitle: 'لغة عرض الموقع',
    langAuto: 'تلقائي',
    langAr: 'عربي',
    langEn: 'EN',
    autoView: 'متجاوب',
    mobileView: 'جوال',
    desktopView: 'سطح المكتب',
    webModeTooltip: 'تبديل وضع العرض تلقائياً حسب الشاشة أو اختيار الجوال / سطح المكتب',
    loadingPrefix: 'جارٍ فتح',
    slowNotice: 'يستغرق الموقع وقتاً أطول للتحميل',
    retryBtn: 'إعادة المحاولة',
    openReaderBtn: 'وضع القراءة',
    readerBanner: 'وضع القراءة المستخرج من الموقع الحي',
    readerLoading: 'جارٍ استخراج نص الصفحة...',
    readerErrorFallback: 'عرض مبسّط لصفحة الويب',
    readerConnectError: 'عرض مبسّط لصفحة الويب',
    backToLive: 'العودة للعرض المباشر',
    openEngineHeading: 'افتح أي محرك بحث مباشرة داخل هذه النافذة:',
    gatewayNotice:
      'تعمل بوابة العبور عبر خادم Alaghalab مع حماية ضد طلبات النطاقات المحلية وعزل الإطار داخل بيئة Sandbox آمنة.',
    unlockOn: 'عرض حر ✓',
    unlockOff: 'مقيد',
    unlockTooltip: 'تفعيل أو إيقاف الموافقة اليدوية لعرض المواقع والوسائط المحظورة بدون قيود',
    downloadLabel: 'حفظ',
    downloadTooltip: 'تنزيل وحفظ المحتوى أو الملف في مدير التحميلات',
    translateArBtn: 'ترجمة للعربية',
    translateArActive: 'مترجم للعربية ✓',
    translateArTooltip: 'تفعيل أو إيقاف الترجمة الفورية لصفحة الويب إلى اللغة العربية',
    siteTypeLabel: 'نوع الموقع:',
    preNoticeTitle: 'تنبيه بنوع الموقع قبل العرض',
    approveAndViewBtn: 'موافقة وعرض بوضع الويب (بدون قيود)',
    approveAndTranslateBtn: 'موافقة + ترجمة فورية للعربية',
    alwaysApproveBtn: 'الموافقة الدائمة وتخطي التنبيه مستقبلاً',
    directDownloadFileBtn: 'تنزيل الملف مباشرة',
    translatingReader: 'جارٍ الترجمة الفورية للعربية...',
    safeSearchOffLabel: 'عدم الفلترة: مفعّل',
    safeSearchOnLabel: 'الوضع القياسي',
    safeSearchTooltip: 'التبديل بنقرة واحدة بين عدم الفلترة (وضوح كامل وبدون حجب safe=off) والوضع القياسي',
    routeTooltip: 'اختيار مسار الاتصال متعدد IP والمتصفحات لفك القيود',
    routeAuto: 'IP متعدد (تلقائي)',
    routeIpv4: 'IPv4 مباشر',
    routeIpv6: 'IPv6 مباشر',
    routeFirefox: 'مسار Firefox',
    routeSafari: 'مسار Safari',
    goBackLabel: 'تراجع',
    goForwardLabel: 'تقدم',
    darkModeOn: 'مظلم',
    darkModeOff: 'فاتح',
    darkModeTooltip: 'تفعيل أو إيقاف وضع التصفح المظلم (بدون تمويه الصور والفيديو)',
  },
  en: {
    resultsBtn: 'Results',
    resultsTooltip: 'Back to search results',
    enginesLabel: 'Gateways:',
    reloadTooltip: 'Reload page',
    readerLabel: 'Reader',
    readerTooltip: 'Reader Mode',
    summarizeLabel: 'Summarize',
    summarizeTooltip: 'Summarize with AI',
    translateTooltip: 'Instant Arabic translation',
    externalTooltip: 'Open in a new external tab',
    langTitle: 'Website display language',
    langAuto: 'Auto',
    langAr: 'عربي',
    langEn: 'EN',
    autoView: 'Auto Fit',
    mobileView: 'Mobile',
    desktopView: 'Desktop',
    webModeTooltip: 'Automatically adapt page size to screen or switch Mobile / Desktop mode',
    loadingPrefix: 'Loading',
    slowNotice: 'This site is taking longer than usual to respond',
    retryBtn: 'Retry',
    openReaderBtn: 'Reader Mode',
    readerBanner: 'Reader Mode extracted from the live website',
    readerLoading: 'Extracting clean page text...',
    readerErrorFallback: 'Simplified in-app page view',
    readerConnectError: 'Simplified in-app page view',
    backToLive: 'Back to live view',
    openEngineHeading: 'Open any search engine directly inside this window:',
    gatewayNotice:
      'The Alaghalab gateway fetches pages server-side with SSRF protection and renders them inside a sandboxed iframe.',
    unlockOn: 'Unlocked ✓',
    unlockOff: 'Filtered',
    unlockTooltip: 'Toggle manual approval to open and view restricted sites & media without restrictions',
    downloadLabel: 'Save',
    downloadTooltip: 'Download & save file into Download Manager',
    translateArBtn: 'Translate AR',
    translateArActive: 'Arabic ON ✓',
    translateArTooltip: 'Toggle instant live Arabic translation for this page',
    siteTypeLabel: 'Site Type:',
    preNoticeTitle: 'Site Type Alert Before Display',
    approveAndViewBtn: 'Approve & Open in Web Mode (Unrestricted)',
    approveAndTranslateBtn: 'Approve + Instant Arabic Translation',
    alwaysApproveBtn: 'Always Approve & Skip Notice Next Time',
    directDownloadFileBtn: 'Download File Directly',
    translatingReader: 'Translating to Arabic...',
    safeSearchOffLabel: 'Unfiltered: ON',
    safeSearchOnLabel: 'Standard Mode',
    safeSearchTooltip: 'One-click toggle between Unfiltered Mode (full clarity, safe=off) and Standard Mode',
    routeTooltip: 'Switch multi-IP egress & browser profile route',
    routeAuto: 'Multi-IP Auto',
    routeIpv4: 'Direct IPv4',
    routeIpv6: 'Direct IPv6',
    routeFirefox: 'Firefox Route',
    routeSafari: 'Safari Route',
    goBackLabel: 'Back',
    goForwardLabel: 'Forward',
    darkModeOn: 'Dark',
    darkModeOff: 'Light',
    darkModeTooltip: 'Toggle dark browsing mode (keeps images & videos crisp)',
  },
} as const;

function isExternalWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.hostname.endsWith('.internal')
    );
  } catch {
    return false;
  }
}

function extractQueryFromUrl(url: string, fallback?: string): string {
  const cleanQuery = (raw: string) => {
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) return '';
    if (/^[a-z0-9.-]+\.[a-z]{2,}\s+search\s+redirect$/i.test(trimmed)) return '';
    if (/^(search\s+redirect|redirect|index|home|login|signup)$/i.test(trimmed)) return '';
    return trimmed;
  };
  try {
    const u = new URL(url);
    const fromUrl = cleanQuery(
      u.searchParams.get('q') ||
        u.searchParams.get('text') ||
        u.searchParams.get('search') ||
        u.searchParams.get('p') ||
        ''
    );
    if (fromUrl) return fromUrl;
  } catch {
    // ignore
  }
  return fallback ? cleanQuery(fallback) : '';
}

const FRAME_RESTRICTED_HOST_PATTERNS = [
  /(^|\.)news\.google\./i,
  /(^|\.)mail\.google\./i,
  /(^|\.)accounts\.google\./i,
  /(^|\.)drive\.google\./i,
  /(^|\.)docs\.google\./i,
  /(^|\.)calendar\.google\./i,
  /(^|\.)photos\.google\./i,
  /(^|\.)play\.google\./i,
  /(^|\.)outlook\.(live|office)\.com$/i,
  /(^|\.)login\.microsoftonline\.com$/i,
  /(^|\.)facebook\.com$/i,
  /(^|\.)instagram\.com$/i,
  /(^|\.)twitter\.com$/i,
  /(^|\.)x\.com$/i,
  /(^|\.)linkedin\.com$/i,
  /(^|\.)yandex\.(com|ru|by|kz|ua)$/i,
  /(^|\.)google\.[a-z.]{2,6}$/i,
  /(^|\.)bing\.com$/i,
  /(^|\.)search\.brave\.com$/i,
  /(^|\.)duckduckgo\.com$/i,
  /(^|\.)youtube\.com$/i,
  /(^|\.)reddit\.com$/i,
];

function isFrameRestrictedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return FRAME_RESTRICTED_HOST_PATTERNS.some((re) => re.test(host));
  } catch {
    return false;
  }
}

export const WebCanvas: React.FC<WebCanvasProps> = ({
  activeTab,
  secondTab,
  isSplitView,
  onToggleSplitView,
  isReaderMode,
  onToggleReaderMode,
  onSummarize,
  onTranslate,
  onNavigateInTab,
  onTabMetaUpdate,
  onBackToSearch,
  onSaveDownload,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  vpnEnabled = true,
  dohProvider = 'auto',
  vpnRegion = 'auto',
  routeOverride,
  onRouteChange,
  onOpenVpnModal,
  onRegisterBackHandler,
  onScrollDirectionChange,
  onInstantSearch,
  appTheme = 'light',
}) => {
  const isAppLight = appTheme === 'light';
  const [webLang, setWebLang] = useState<WebDisplayLang>(() => {
    try {
      const saved = localStorage.getItem('alaghalab_web_lang_v1');
      if (saved === 'ar' || saved === 'en' || saved === 'auto') return saved;
    } catch {
      // ignore
    }
    return 'ar';
  });
  const [manualUnlocked, setManualUnlocked] = useState<boolean>(true);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [webViewMode, setWebViewMode] = useState<WebViewMode>(() => {
    try {
      const saved = localStorage.getItem('alaghalab_web_view_v2');
      if (saved === 'auto' || saved === 'mobile' || saved === 'desktop') return saved;
    } catch {
      // ignore
    }
    return 'auto';
  });
  const [splitRatio, setSplitRatio] = useState<50 | 65 | 35>(50);
  const [autoTranslateAr, setAutoTranslateAr] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alaghalab_auto_translate_ar_v1') === '1';
    } catch {
      return false;
    }
  });
  const [approvedHosts, setApprovedHosts] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alaghalab_approved_hosts_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [alwaysSkipSiteNotice, setAlwaysSkipSiteNotice] = useState<boolean>(true);
  const [safeSearchOff, setSafeSearchOff] = useState<boolean>(() => readSafeSearchOff());
  const [connectionRoute, setConnectionRoute] = useState<ConnectionRouteId>(() => {
    try {
      const saved = localStorage.getItem('alaghalab_conn_route_v1');
      if (saved === 'auto' || saved === 'ipv4' || saved === 'ipv6' || saved === 'firefox' || saved === 'safari') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'auto';
  });
  const [browserDarkMode, setBrowserDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alaghalab_browser_dark_v1') !== '0';
    } catch {
      return true;
    }
  });
  const [networkIps, setNetworkIps] = useState<{ ipv4: string | null; ipv6: string | null }>({
    ipv4: null,
    ipv6: null,
  });
  const [readerDirOverride, setReaderDirOverride] = useState<ReaderDirOverride>('auto');
  const [fontSize, setFontSize] = useState<number>(16);
  const [showToolsPanel, setShowToolsPanel] = useState<boolean>(false);
  const [showEnginesBar, setShowEnginesBar] = useState<boolean>(false);
  const [isCanvasBarCollapsed, setIsCanvasBarCollapsed] = useState<boolean>(false);
  const [isRelatedBarHidden, setIsRelatedBarHidden] = useState<boolean>(false);
  const [instantEngineOverride, setInstantEngineOverride] = useState<Record<string, string>>({});
  const [instantQueryMap, setInstantQueryMap] = useState<Record<string, string>>({});
  const [instantResultsMap, setInstantResultsMap] = useState<
    Record<
      string,
      {
        engineId: string;
        query: string;
        loading: boolean;
        error: string | null;
        items: Array<{ title: string; url: string; domain: string; siteName?: string; snippet: string }>;
      }
    >
  >({});
  const instantAbortRef = useRef<AbortController | null>(null);
  const instantSerpCacheRef = useRef<
    Map<string, Array<{ title: string; url: string; domain: string; siteName?: string; snippet: string }>>
  >(new Map());
  const [hybridActiveMap, setHybridActiveMap] = useState<Record<string, boolean>>({});
  const [hybridDocMap, setHybridDocMap] = useState<
    Record<
      string,
      {
        url: string;
        title: string;
        html: string;
        feed?: ParsedFeed;
        loading: boolean;
        error: string | null;
        source?: string;
      }
    >
  >({});
  const hybridAbortRef = useRef<AbortController | null>(null);
  const [ytMetaMap, setYtMetaMap] = useState<Record<string, { title?: string; author?: string }>>({});
  const isReaderModeRef = useRef<boolean>(isReaderMode);
  isReaderModeRef.current = isReaderMode;
  const activeTabIdRef = useRef<string>(activeTab.id);
  activeTabIdRef.current = activeTab.id;
  const onToggleReaderModeRef = useRef(onToggleReaderMode);
  onToggleReaderModeRef.current = onToggleReaderMode;
  const autoReaderFallbackUrlRef = useRef<string>('');
  const [proxyFallbackMap, setProxyFallbackMap] = useState<Record<string, boolean>>({});
  const [layoutBrokenMap, setLayoutBrokenMap] = useState<
    Record<string, { url: string; reason: 'css' | 'spa' }>
  >({});
  const findInputRef = useRef<HTMLInputElement>(null);
  const instantInputRef = useRef<HTMLInputElement>(null);
  const blacklistInputRef = useRef<HTMLInputElement>(null);
  const [showMediaPanel, setShowMediaPanel] = useState<boolean>(false);
  const [showVideoStudio, setShowVideoStudio] = useState<boolean>(false);
  const [studioActiveIdx, setStudioActiveIdx] = useState<number>(0);
  const [studioMuted, setStudioMuted] = useState<boolean>(true);
  const [studioPlaying, setStudioPlaying] = useState<boolean>(true);
  const [mediaTab, setMediaTab] = useState<'all' | 'images' | 'videos'>('all');
  const [mediaFilter, setMediaFilter] = useState<string>('');
  const [pageMediaMap, setPageMediaMap] = useState<
    Record<string, { url: string; images: PageMediaItem[]; videos: PageMediaItem[] }>
  >({});
  const [activeLightbox, setActiveLightbox] = useState<{
    kind: 'image' | 'video';
    items: PageMediaItem[];
    index: number;
  } | null>(null);
  const [showRelatedBar, setShowRelatedBar] = useState<boolean>(false);
  const [relatedTab, setRelatedTab] = useState<'all' | 'images' | 'videos' | 'web'>('all');
  const [relatedDataMap, setRelatedDataMap] = useState<
    Record<
      string,
      {
        query: string;
        images: PageMediaItem[];
        videos: PageMediaItem[];
        web: Array<{ title: string; url: string; domain: string; snippet?: string }>;
      }
    >
  >({});
  const [isLoadingRelated, setIsLoadingRelated] = useState<boolean>(false);
  const [copiedMediaUrl, setCopiedMediaUrl] = useState<boolean>(false);
  const [showFindBar, setShowFindBar] = useState<boolean>(false);
  const [findMode, setFindMode] = useState<'page' | 'web'>('page');
  const [findQuery, setFindQuery] = useState<string>('');
  const [findNotFound, setFindNotFound] = useState<boolean>(false);
  const [frameReloadKey, setFrameReloadKey] = useState<number>(0);
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [slowLoadMap, setSlowLoadMap] = useState<Record<string, boolean>>({});
  const [loadProgressMap, setLoadProgressMap] = useState<Record<string, number>>({});
  const [dismissedPreviewMap, setDismissedPreviewMap] = useState<Record<string, boolean>>({});
  const readerCacheRef = React.useRef<
    Map<
      string,
      {
        url: string;
        langMode: WebDisplayLang;
        title: string;
        description?: string;
        images?: string[];
        text: string;
        dir?: 'rtl' | 'ltr';
        lang?: 'ar' | 'en';
        error?: string;
      }
    >
  >(new Map());
  const [readerData, setReaderData] = useState<{
    url: string;
    langMode: WebDisplayLang;
    title: string;
    description?: string;
    images?: string[];
    text: string;
    dir?: 'rtl' | 'ltr';
    lang?: 'ar' | 'en';
    error?: string;
  } | null>(null);
  const [translatedReaderMap, setTranslatedReaderMap] = useState<
    Record<string, { title: string; paragraphs: string[] }>
  >({});
  const [isTranslatingReader, setIsTranslatingReader] = useState<boolean>(false);
  const [isLoadingReader, setIsLoadingReader] = useState<boolean>(false);
  // Manual Ad-Blocker & Element Blacklist state
  const [adBlockEnabled, setAdBlockEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alaghalab_adblock_enabled_v1') !== '0';
    } catch {
      return true;
    }
  });
  const [adBlacklist, setAdBlacklist] = useState<AdBlacklistRule[]>(() => {
    try {
      const raw = localStorage.getItem('alaghalab_ad_blacklist_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [adblockWhitelist, setAdblockWhitelist] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('alaghalab_adblock_whitelist_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((h: any): h is string => typeof h === 'string' && h.length > 0).map((h) => h.toLowerCase())
        : [];
    } catch {
      return [];
    }
  });
  const [detectedAdblockHost, setDetectedAdblockHost] = useState<string | null>(null);
  const [adPickerActive, setAdPickerActive] = useState<boolean>(false);
  const [showBlacklistModal, setShowBlacklistModal] = useState<boolean>(false);
  const [adBlockedToast, setAdBlockedToast] = useState<string | null>(null);
  const [newBlacklistInput, setNewBlacklistInput] = useState<string>('');
  const [newBlacklistScope, setNewBlacklistScope] = useState<'site' | 'global'>('site');

  const isHostWhitelisted = (rawHost?: string) => {
    if (!rawHost) return false;
    const h = rawHost.toLowerCase().replace(/^www\./, '');
    return adblockWhitelist.some((w) => {
      const nw = w.toLowerCase().replace(/^www\./, '');
      return h === nw || h.endsWith(`.${nw}`);
    });
  };

  const toggleOriginWhitelist = (rawHost: string, forceAllow?: boolean) => {
    const clean = rawHost.trim().toLowerCase().replace(/^www\./, '');
    if (!clean) return;
    setAdblockWhitelist((prev) => {
      const exists = prev.includes(clean);
      const shouldAllow = typeof forceAllow === 'boolean' ? forceAllow : !exists;
      const next = shouldAllow
        ? exists
          ? prev
          : [clean, ...prev]
        : prev.filter((item) => item !== clean);
      try {
        localStorage.setItem('alaghalab_adblock_whitelist_v1', JSON.stringify(next));
      } catch {}
      if (iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.postMessage(
            {
              type: 'alaghalab-apply-adblock',
              enabled: adBlockEnabled && !shouldAllow,
              rules: adBlacklist,
              whitelistedHosts: next,
            },
            '*'
          );
        } catch {}
      }
      return next;
    });
    if (detectedAdblockHost && detectedAdblockHost.toLowerCase().replace(/^www\./, '') === clean) {
      setDetectedAdblockHost(null);
    }
  };

  // Track the exact URL last requested by the iframe itself so React doesn't destroy/recreate it mid-navigation
  const [iframeSrcMap, setIframeSrcMap] = useState<Record<string, string>>({});
  const internalNavUrlsRef = React.useRef<Set<string>>(new Set());
  const activeTabUrlRef = React.useRef<string>(activeTab.url);
  activeTabUrlRef.current = activeTab.url;
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const popupIframeRef = React.useRef<HTMLIFrameElement | null>(null);
  const studioFeedRef = React.useRef<HTMLDivElement | null>(null);
  const studioVideoRefs = React.useRef<Record<number, HTMLVideoElement | null>>({});
  const [activePopupWindow, setActivePopupWindow] = useState<{
    popupId: string;
    url?: string;
    html?: string;
    title?: string;
    maximized?: boolean;
  } | null>(null);
  const [overlayDismissToast, setOverlayDismissToast] = useState<string | null>(null);
  const overlayToastTimerRef = useRef<number | null>(null);
  const adToastTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      if (overlayToastTimerRef.current) window.clearTimeout(overlayToastTimerRef.current);
      if (adToastTimerRef.current) window.clearTimeout(adToastTimerRef.current);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      hybridAbortRef.current?.abort();
      instantAbortRef.current?.abort();
    };
  }, []);

  const handleScrollContainer = useCallback(
    (tabId: string, e: React.UIEvent<HTMLDivElement>) => {
      const top = e.currentTarget.scrollTop;
      const prev = lastScrollTopRef.current[tabId] ?? 0;
      const delta = top - prev;
      lastScrollTopRef.current[tabId] = top;
      if (top < 16) {
        setIsCanvasBarCollapsed(false);
        onScrollDirectionChange?.('up');
        return;
      }
      if (Math.abs(delta) < 12) return;
      const dir = delta > 0 ? 'down' : 'up';
      setIsCanvasBarCollapsed(dir === 'down');
      onScrollDirectionChange?.(dir);
    },
    [onScrollDirectionChange]
  );

  const closePopupWindow = useCallback(() => {
    setActivePopupWindow((prev) => {
      if (prev && iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.postMessage(
            { type: 'alaghalab-popup-closed', popupId: prev.popupId },
            '*'
          );
        } catch {}
      }
      return null;
    });
  }, []);

  const handleDismissFrontOverlays = useCallback(() => {
    if (activePopupWindow) {
      closePopupWindow();
    }
    if (iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage({ type: 'alaghalab-dismiss-overlays' }, '*');
        return;
      } catch {}
    }
    setOverlayDismissToast(webLang === 'en' ? 'Overlay dismissal requested' : 'تم إرسال أمر إغلاق النوافذ');
    if (overlayToastTimerRef.current) window.clearTimeout(overlayToastTimerRef.current);
    overlayToastTimerRef.current = window.setTimeout(() => setOverlayDismissToast(null), 2600);
  }, [activePopupWindow, closePopupWindow, webLang]);

  useEffect(() => {
    const syncSafe = () => setSafeSearchOff(readSafeSearchOff());
    window.addEventListener(SETTINGS_CHANGED_EVENT, syncSafe);
    window.addEventListener('storage', syncSafe);
    return () => {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, syncSafe);
      window.removeEventListener('storage', syncSafe);
    };
  }, []);

  const webCanvasBackRef = React.useRef<() => boolean>(() => false);
  webCanvasBackRef.current = () => {
    if (activePopupWindow) {
      closePopupWindow();
      return true;
    }
    if (activeLightbox) {
      setActiveLightbox(null);
      return true;
    }
    if (showVideoStudio) {
      setShowVideoStudio(false);
      return true;
    }
    if (showMediaPanel) {
      setShowMediaPanel(false);
      return true;
    }
    if (showBlacklistModal) {
      setShowBlacklistModal(false);
      return true;
    }
    if (adPickerActive) {
      setAdPickerActive(false);
      return true;
    }
    if (showFindBar) {
      setShowFindBar(false);
      return true;
    }
    if (showToolsPanel) {
      setShowToolsPanel(false);
      return true;
    }
    if (showRelatedBar) {
      setShowRelatedBar(false);
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    return onRegisterBackHandler(() => webCanvasBackRef.current());
  }, [onRegisterBackHandler]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resolvedViewMode: 'desktop' | 'mobile' =
    webViewMode === 'auto'
      ? viewportWidth < 768 || isSplitView
        ? 'mobile'
        : 'desktop'
      : webViewMode;

  useEffect(() => {
    fetch('/api/network-routes')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ips) {
          setNetworkIps({ ipv4: data.ips.ipv4 || null, ipv6: data.ips.ipv6 || null });
        }
      })
      .catch(() => {});
  }, []);

  // Lazy-fetch live similar sites, images, and videos for the active URL when the related shelf is open
  useEffect(() => {
    if (!showRelatedBar || !isExternalWebUrl(activeTab.url)) return;
    const q = buildSiteRelatedQuery(activeTab.url, activeTab.title);
    if (!q) return;
    const key = q.toLowerCase();
    if (relatedDataMap[key]) {
      setIsLoadingRelated(false);
      return;
    }

    const controller = new AbortController();
    setIsLoadingRelated(true);
    const reqUrl = apiUrl(
      `/api/web-serp?q=${encodeURIComponent(q)}&tab=all&skipAi=1&unlock=1&safesearch=${
        safeSearchOff ? 'off' : 'on'
      }`
    );
    fetch(reqUrl, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        const images: PageMediaItem[] = Array.isArray(data.images)
          ? data.images
              .filter((im: any) => im?.imageUrl || im?.thumbUrl)
              .map((im: any) => ({
                url: im.imageUrl || im.thumbUrl,
                poster: im.thumbUrl || im.imageUrl,
                title: im.title || im.domain || '',
              }))
          : [];
        const videos: PageMediaItem[] = Array.isArray(data.videos)
          ? data.videos
              .filter((v: any) => v?.url)
              .map((v: any) => ({
                url: v.url,
                poster: v.thumbnail || v.thumbUrl || '',
                title: v.title || v.channel || '',
                youtubeId: v.youtubeId || undefined,
              }))
          : [];
        const web = Array.isArray(data.results)
          ? data.results
              .filter((w: any) => w?.url)
              .map((w: any) => ({
                title: w.title || w.domain || w.url,
                url: w.url,
                domain: w.domain || '',
                snippet: w.snippet || '',
              }))
          : [];
        setRelatedDataMap((prev) => ({
          ...prev,
          [key]: { query: q, images, videos, web },
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingRelated(false);
      });

    return () => {
      controller.abort();
    };
  }, [showRelatedBar, activeTab.url, activeTab.title, relatedDataMap]);

  const effectiveUiLang: 'ar' | 'en' = webLang === 'en' ? 'en' : 'ar';
  const uiDir: 'rtl' | 'ltr' = effectiveUiLang === 'ar' ? 'rtl' : 'ltr';
  const t = CANVAS_TEXT[effectiveUiLang];
  const searchEngines = getSearchEngines(effectiveUiLang, safeSearchOff);

  const handleChangeWebLang = (next: WebDisplayLang) => {
    setWebLang(next);
    try {
      localStorage.setItem('alaghalab_web_lang_v1', next);
    } catch {
      // ignore
    }
    if (isExternalWebUrl(activeTab.url)) {
      internalNavUrlsRef.current.delete(activeTab.url);
      setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: activeTab.url }));
      setFrameReloadKey((k) => k + 1);
      setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
      setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
    }
  };

  const handleToggleManualUnlock = (forceValue?: boolean) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !manualUnlocked;
    setManualUnlocked(next);
    try {
      localStorage.setItem('alaghalab_manual_unlock_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
    if (isExternalWebUrl(activeTab.url)) {
      internalNavUrlsRef.current.delete(activeTab.url);
      setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: activeTab.url }));
      setFrameReloadKey((k) => k + 1);
      setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
      setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
    }
  };

  const handleToggleWebViewMode = (forceMode?: WebViewMode) => {
    const next: WebViewMode =
      forceMode ||
      (webViewMode === 'auto' ? 'desktop' : webViewMode === 'desktop' ? 'mobile' : 'auto');
    setWebViewMode(next);
    try {
      localStorage.setItem('alaghalab_web_view_v2', next);
    } catch {
      // ignore
    }
    if (isReaderMode) {
      onToggleReaderMode();
    }
    if (isExternalWebUrl(activeTab.url)) {
      internalNavUrlsRef.current.delete(activeTab.url);
      setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: activeTab.url }));
      setFrameReloadKey((k) => k + 1);
      setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
      setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
    }
  };

  const handleToggleAutoTranslateAr = (forceValue?: boolean) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !autoTranslateAr;
    setAutoTranslateAr(next);
    try {
      localStorage.setItem('alaghalab_auto_translate_ar_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
    if (!isReaderMode && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          { type: 'alaghalab-translate-page', active: next, targetLang: 'ar' },
          '*'
        );
      } catch {
        // ignore
      }
    }
  };

  const handleToggleBrowserDarkMode = (forceValue?: boolean) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !browserDarkMode;
    setBrowserDarkMode(next);
    try {
      localStorage.setItem('alaghalab_browser_dark_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
    if (!isReaderMode && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          { type: 'alaghalab-dark-mode', active: next },
          '*'
        );
      } catch {
        // ignore
      }
    }
  };

  const handleToggleSafeSearchOff = (forceValue?: boolean) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !safeSearchOff;
    setSafeSearchOff(next);
    writeSafeSearchOff(next);
    if (isExternalWebUrl(activeTab.url)) {
      if (isFeedUrl(activeTab.url) || hybridActiveRef.current[activeTab.id]) {
        void loadHybridForTab(activeTab.id, activeTab.url, activeTab.title, next);
      } else {
        internalNavUrlsRef.current.delete(activeTab.url);
        setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: activeTab.url }));
        setFrameReloadKey((k) => k + 1);
        setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
        setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
      }
    }
  };

  const handleChangeConnectionRoute = (nextRoute: ConnectionRouteId) => {
    setConnectionRoute(nextRoute);
    onRouteChange?.(nextRoute);
    try {
      localStorage.setItem('alaghalab_conn_route_v1', nextRoute);
    } catch {
      // ignore
    }
    if (isExternalWebUrl(activeTab.url)) {
      internalNavUrlsRef.current.delete(activeTab.url);
      setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: activeTab.url }));
      setFrameReloadKey((k) => k + 1);
      setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
      setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
    }
  };

  const syncedCookieHostsRef = useRef<Set<string>>(new Set());

  const persistApprovedCookieHost = (rawHost: string, extraCookies?: Record<string, string>) => {
    const normalized = rawHost.trim().toLowerCase();
    if (!normalized) return;
    setApprovedHosts((prev) => {
      if (prev.includes(normalized)) return prev;
      const updated = [...prev, normalized].slice(-120);
      try {
        localStorage.setItem('alaghalab_approved_hosts_v1', JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
    try {
      const rawCookieHosts = localStorage.getItem('alaghalab_cookie_approved_v1');
      const parsedCookieHosts = rawCookieHosts ? JSON.parse(rawCookieHosts) : [];
      const arr: string[] = Array.isArray(parsedCookieHosts) ? parsedCookieHosts : [];
      if (!arr.includes(normalized)) {
        const nextCookieHosts = [...arr, normalized].slice(-200);
        localStorage.setItem('alaghalab_cookie_approved_v1', JSON.stringify(nextCookieHosts));
      }
    } catch {
      // ignore
    }
    const hasExtra = Boolean(extraCookies && Object.keys(extraCookies).length > 0);
    if (hasExtra || !syncedCookieHostsRef.current.has(normalized)) {
      syncedCookieHostsRef.current.add(normalized);
      fetch(apiUrl('/api/cookies/approve'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: normalized, cookies: extraCookies }),
      }).catch(() => {});
    }
  };

  const handleApproveHost = (
    host: string,
    opts?: { withTranslateAr?: boolean; skipFutureNotices?: boolean }
  ) => {
    const normalized = host.toLowerCase();
    persistApprovedCookieHost(normalized);
    if (opts?.skipFutureNotices) {
      setAlwaysSkipSiteNotice(true);
      try {
        localStorage.setItem('alaghalab_skip_site_notice_v1', '1');
      } catch {
        // ignore
      }
    }
    if (!manualUnlocked) {
      setManualUnlocked(true);
      try {
        localStorage.setItem('alaghalab_manual_unlock_v1', '1');
      } catch {
        // ignore
      }
    }
    if (!safeSearchOff) {
      setSafeSearchOff(true);
      try {
        localStorage.setItem('alaghalab_safesearch_off_v1', '1');
      } catch {
        // ignore
      }
    }
    if (opts?.withTranslateAr) {
      setAutoTranslateAr(true);
      try {
        localStorage.setItem('alaghalab_auto_translate_ar_v1', '1');
      } catch {
        // ignore
      }
    }
    setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
    setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
  };

  const loadHybridForTab = useCallback(
    async (tabId: string, targetUrl: string, hintTitle?: string, unfilteredOverride?: boolean) => {
      if (!isExternalWebUrl(targetUrl)) return;
      if (extractYouTubeVideoId(targetUrl)) {
        hybridActiveRef.current[tabId] = false;
        setHybridActiveMap((prev) => (prev[tabId] ? { ...prev, [tabId]: false } : prev));
        setLoadingMap((prev) => (prev[tabId] === false ? prev : { ...prev, [tabId]: false }));
        return;
      }
      if (hybridAbortRef.current) {
        hybridAbortRef.current.abort();
      }
      const controller = new AbortController();
      hybridAbortRef.current = controller;
      const isUnfiltered = typeof unfilteredOverride === 'boolean' ? unfilteredOverride : safeSearchOff;

      hybridDocUrlRef.current[tabId] = targetUrl;
      setSlowLoadMap((prev) => (prev[tabId] === false ? prev : { ...prev, [tabId]: false }));
      setDismissedPreviewMap((prev) => ({ ...prev, [tabId]: false }));
      setHybridDocMap((prev) => ({
        ...prev,
        [tabId]: {
          url: targetUrl,
          title: hintTitle || getHostnameSafe(targetUrl),
          html: prev[tabId]?.url === targetUrl ? prev[tabId].html : '',
          feed: prev[tabId]?.url === targetUrl ? prev[tabId].feed : undefined,
          loading: true,
          error: null,
        },
      }));

      const clearHybridQuietly = () => {
        hybridActiveRef.current[tabId] = false;
        setHybridActiveMap((prev) => (prev[tabId] ? { ...prev, [tabId]: false } : prev));
        setLoadingMap((prev) => ({ ...prev, [tabId]: false }));
        setSlowLoadMap((prev) => ({ ...prev, [tabId]: false }));
        setHybridDocMap((prev) => {
          if (!prev[tabId]) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
      };

      try {
        const result = await fetchHybridPageHtml(targetUrl, controller.signal, isUnfiltered);
        if (controller.signal.aborted) return;
        const hasRenderableContent = Boolean(
          (result.html && result.html.trim().length > 0) || (result.feed && result.feed.items.length > 0)
        );
        if (!hasRenderableContent) {
          clearHybridQuietly();
          return;
        }
        const resolvedUrl = result.finalUrl || targetUrl;
        hybridDocUrlRef.current[tabId] = resolvedUrl;
        hybridActiveRef.current[tabId] = true;
        setHybridActiveMap((prev) => ({ ...prev, [tabId]: true }));
        setLoadingMap((prev) => (prev[tabId] === false ? prev : { ...prev, [tabId]: false }));
        setLoadProgressMap((prev) => ({ ...prev, [tabId]: 100 }));
        setHybridDocMap((prev) => ({
          ...prev,
          [tabId]: {
            url: resolvedUrl,
            title: result.title || hintTitle || getHostnameSafe(targetUrl),
            html: result.html,
            feed: result.feed,
            loading: false,
            error: null,
            source: result.source,
          },
        }));
        if (onTabMetaUpdate && result.title) {
          onTabMetaUpdate(tabId, resolvedUrl, result.title);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || controller.signal.aborted) return;
        clearHybridQuietly();
      }
    },
    [onTabMetaUpdate, safeSearchOff]
  );

  // Smooth 2px top progress bar animation + safety auto-hide (never blocks or aborts direct iframe)
  useEffect(() => {
    const isLoading = Boolean(loadingMap[activeTab.id]);
    if (
      !isLoading ||
      !isExternalWebUrl(activeTab.url) ||
      isReaderMode ||
      Boolean(detectSearchEngineFromUrl(activeTab.url)) ||
      Boolean(extractYouTubeVideoId(activeTab.url))
    ) {
      return;
    }

    setLoadProgressMap((prev) => ({ ...prev, [activeTab.id]: 32 }));
    const step1 = window.setTimeout(() => {
      setLoadProgressMap((prev) => ({ ...prev, [activeTab.id]: 72 }));
    }, 350);
    const step2 = window.setTimeout(() => {
      setLoadProgressMap((prev) => ({ ...prev, [activeTab.id]: 90 }));
    }, 1100);
    const safetyHide = window.setTimeout(() => {
      setLoadProgressMap((prev) => ({ ...prev, [activeTab.id]: 100 }));
      setLoadingMap((prev) => ({ ...prev, [activeTab.id]: false }));
    }, 2800);

    return () => {
      window.clearTimeout(step1);
      window.clearTimeout(step2);
      window.clearTimeout(safetyHide);
    };
  }, [loadingMap, activeTab.id, activeTab.url, isReaderMode, frameReloadKey]);

  // Track active hybrid doc URLs in a ref so Back/Forward and navigation stay synced without re-render loops
  const hybridActiveRef = useRef<Record<string, boolean>>({});
  const hybridDocUrlRef = useRef<Record<string, string>>({});
  useEffect(() => {
    hybridActiveRef.current = hybridActiveMap;
  }, [hybridActiveMap]);
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries(hybridDocMap)) {
      next[k] = v.url;
    }
    hybridDocUrlRef.current = next;
  }, [hybridDocMap]);

  // Preconnect hint, reset collapsed bar, and sync Hybrid HTML / YouTube viewer with tab URL changes
  useEffect(() => {
    setIsCanvasBarCollapsed(false);
    autoReaderFallbackUrlRef.current = '';
    setProxyFallbackMap((prev) => (prev[activeTab.id] ? { ...prev, [activeTab.id]: false } : prev));
    setLayoutBrokenMap((prev) => {
      if (!prev[activeTab.id]) return prev;
      const next = { ...prev };
      delete next[activeTab.id];
      return next;
    });
    const loadedHybridUrl = hybridDocUrlRef.current[activeTab.id];
    const isCurrentHybridActive = Boolean(hybridActiveRef.current[activeTab.id]);

    if (!isExternalWebUrl(activeTab.url) || detectSearchEngineFromUrl(activeTab.url)) {
      if (isCurrentHybridActive) {
        hybridAbortRef.current?.abort();
        setHybridActiveMap((prev) => (prev[activeTab.id] ? { ...prev, [activeTab.id]: false } : prev));
      }
      return;
    }

    // Direct YouTube Embed Mode (skip proxy & reader pre-fetch completely)
    const ytId = extractYouTubeVideoId(activeTab.url);
    if (ytId) {
      if (isCurrentHybridActive) {
        hybridAbortRef.current?.abort();
        hybridActiveRef.current[activeTab.id] = false;
        setHybridActiveMap((prev) => (prev[activeTab.id] ? { ...prev, [activeTab.id]: false } : prev));
      }
      setLoadingMap((prev) => (prev[activeTab.id] === false ? prev : { ...prev, [activeTab.id]: false }));
      setSlowLoadMap((prev) => (prev[activeTab.id] === false ? prev : { ...prev, [activeTab.id]: false }));
      if (!ytMetaMap[ytId]) {
        const ytAbort = new AbortController();
        const ytTimer = window.setTimeout(() => ytAbort.abort(), 3500);
        fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(activeTab.url)}&format=json`, {
          signal: ytAbort.signal,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data || typeof data.title !== 'string') return;
            setYtMetaMap((prev) => ({
              ...prev,
              [ytId]: {
                title: data.title,
                author: typeof data.author_name === 'string' ? data.author_name : undefined,
              },
            }));
            onTabMetaUpdate?.(activeTab.id, activeTab.url, data.title);
          })
          .catch(() => {})
          .finally(() => window.clearTimeout(ytTimer));
        return () => {
          window.clearTimeout(ytTimer);
          ytAbort.abort();
        };
      }
      return;
    }

    let origin = '';
    try {
      origin = new URL(activeTab.url).origin;
    } catch {
      return;
    }
    const existing = document.head.querySelector(`link[rel="preconnect"][data-webnova-origin="${origin}"]`);
    if (!existing) {
      const link = document.createElement('link');
      link.rel = 'preconnect';
      link.href = origin;
      link.setAttribute('data-webnova-origin', origin);
      document.head.appendChild(link);
    }

    let cancelled = false;
    let readerPreAbort: AbortController | null = null;
    let readerPreTimer: number | undefined;

    const isFeed = isFeedUrl(activeTab.url);
    const isRestricted =
      (isFeed || isFrameRestrictedHost(activeTab.url)) && !instantEngineOverride[activeTab.id];
    if (isRestricted) {
      if (!isCurrentHybridActive || loadedHybridUrl !== activeTab.url) {
        void loadHybridForTab(activeTab.id, activeTab.url, activeTab.title);
      }
      if (!isFeed) {
        const cacheKey = `${activeTab.url}::${webLang}`;
        if (!readerCacheRef.current.has(cacheKey)) {
          readerPreAbort = new AbortController();
          readerPreTimer = window.setTimeout(() => readerPreAbort?.abort(), 4000);
          fetch(`/api/reader?url=${encodeURIComponent(activeTab.url)}&lang=${encodeURIComponent(webLang)}`, {
            signal: readerPreAbort.signal,
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (cancelled || !data) return;
              const entry = {
                url: activeTab.url,
                langMode: webLang,
                title: data.title || activeTab.title,
                description: data.description || '',
                images: Array.isArray(data.images) ? data.images : [],
                text: data.text || '',
                dir: data.dir === 'ltr' || data.dir === 'rtl' ? data.dir : undefined,
                lang: data.lang === 'en' || data.lang === 'ar' ? data.lang : undefined,
              };
              readerCacheRef.current.set(cacheKey, entry);
              if (activeTab.url === entry.url) {
                setReaderData(entry);
              }
            })
            .catch(() => {})
            .finally(() => {
              if (readerPreTimer) window.clearTimeout(readerPreTimer);
            });
        }
      }
    } else if (isCurrentHybridActive && loadedHybridUrl !== activeTab.url) {
      hybridAbortRef.current?.abort();
      hybridActiveRef.current[activeTab.id] = false;
      setHybridActiveMap((prev) => (prev[activeTab.id] ? { ...prev, [activeTab.id]: false } : prev));
    }

    return () => {
      cancelled = true;
      if (readerPreTimer) window.clearTimeout(readerPreTimer);
      readerPreAbort?.abort();
    };
  }, [activeTab.id, activeTab.url, activeTab.title, webLang]);

  // Memory Unloading: keep only active tab (and split pane) rendered DOM/HTML payloads in state;
  // background frozen tabs keep URL/title and reload on demand (or hit the 25-entry LRU memory cache).
  useEffect(() => {
    const keepIds = new Set<string>([activeTab.id]);
    if (isSplitView && secondTab?.id) keepIds.add(secondTab.id);

    setHybridDocMap((prev) => {
      const keys = Object.keys(prev);
      if (!keys.some((k) => !keepIds.has(k))) return prev;
      const next: typeof prev = {};
      for (const k of keys) {
        if (keepIds.has(k)) next[k] = prev[k];
      }
      return next;
    });

    setPageMediaMap((prev) => {
      const keys = Object.keys(prev);
      if (!keys.some((k) => !keepIds.has(k))) return prev;
      const next: typeof prev = {};
      for (const k of keys) {
        if (keepIds.has(k)) next[k] = prev[k];
      }
      return next;
    });
  }, [activeTab.id, isSplitView, secondTab?.id]);

  // Listen to navigation, title, & manual-unlock updates sent by the proxied iframe bridge script
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'alaghalab-navigate' && typeof data.url === 'string') {
        internalNavUrlsRef.current.add(data.url);
        setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
        setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
        setFindNotFound(false);
        setPageMediaMap((prev) => {
          const next = { ...prev };
          delete next[activeTab.id];
          return next;
        });
        if (onTabMetaUpdate) {
          onTabMetaUpdate(activeTab.id, data.url, data.title || undefined, { pushHistory: true });
        }
      } else if (data.type === 'alaghalab-loaded' && typeof data.url === 'string') {
        setLoadingMap((prev) => ({ ...prev, [activeTab.id]: false }));
        setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
        if (onTabMetaUpdate && data.title) {
          if (data.url !== activeTabUrlRef.current) {
            internalNavUrlsRef.current.add(data.url);
          }
          onTabMetaUpdate(activeTab.id, data.url, data.title);
        }
        const loadedHost = getHostnameSafe(data.url).toLowerCase().replace(/^www\./, '');
        const effectiveAdBlock =
          adBlockEnabled &&
          !adblockWhitelist.some((w) => loadedHost === w || loadedHost.endsWith(`.${w}`));
        if (iframeRef.current?.contentWindow) {
          try {
            iframeRef.current.contentWindow.postMessage(
              { type: 'alaghalab-dark-mode', active: browserDarkMode },
              '*'
            );
            iframeRef.current.contentWindow.postMessage(
              {
                type: 'alaghalab-apply-adblock',
                enabled: effectiveAdBlock,
                rules: adBlacklist,
                whitelistedHosts: adblockWhitelist,
              },
              '*'
            );
            if (autoTranslateAr) {
              iframeRef.current.contentWindow.postMessage(
                { type: 'alaghalab-translate-page', active: true, targetLang: 'ar' },
                '*'
              );
            }
          } catch {
            // ignore
          }
        }
      } else if (data.type === 'alaghalab-page-meta' && typeof data.url === 'string') {
        setLoadingMap((prev) => ({ ...prev, [activeTab.id]: false }));
        setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
        if (onTabMetaUpdate && data.title) {
          if (data.url !== activeTabUrlRef.current) {
            internalNavUrlsRef.current.add(data.url);
          }
          onTabMetaUpdate(activeTab.id, data.url, data.title);
        }
        const imgs = Array.isArray(data.images)
          ? data.images.filter((it: any) => it && typeof it.url === 'string' && /^https?:\/\//i.test(it.url))
          : [];
        const vids = Array.isArray(data.videos)
          ? data.videos.filter((it: any) => it && typeof it.url === 'string' && /^https?:\/\//i.test(it.url))
          : [];
        if (imgs.length > 0 || vids.length > 0) {
          setPageMediaMap((prev) => ({
            ...prev,
            [activeTab.id]: { url: data.url, images: imgs, videos: vids },
          }));
        }
      } else if (data.type === 'alaghalab-ad-picked' && data.rule && typeof data.rule === 'object') {
        const pickedRule: AdBlacklistRule = {
          id: `ad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          host: typeof data.rule.host === 'string' && data.rule.host ? data.rule.host.toLowerCase() : '*',
          selector: typeof data.rule.selector === 'string' ? data.rule.selector : undefined,
          urlPattern: typeof data.rule.urlPattern === 'string' ? data.rule.urlPattern : undefined,
          label: typeof data.rule.label === 'string' && data.rule.label ? data.rule.label : 'عنصر محظور',
          createdAt: Date.now(),
        };
        setAdPickerActive(false);
        if (!adBlockEnabled) {
          setAdBlockEnabled(true);
          try {
            localStorage.setItem('alaghalab_adblock_enabled_v1', '1');
          } catch {}
        }
        setAdBlacklist((prev) => {
          const exists = prev.some(
            (r) =>
              r.host === pickedRule.host &&
              ((pickedRule.selector && r.selector === pickedRule.selector) ||
                (pickedRule.urlPattern && r.urlPattern === pickedRule.urlPattern))
          );
          if (exists) return prev;
          const next = [pickedRule, ...prev].slice(0, 200);
          try {
            localStorage.setItem('alaghalab_ad_blacklist_v1', JSON.stringify(next));
          } catch {}
          return next;
        });
        setAdBlockedToast(pickedRule.label);
        if (adToastTimerRef.current) window.clearTimeout(adToastTimerRef.current);
        adToastTimerRef.current = window.setTimeout(() => setAdBlockedToast(null), 3200);
      } else if (data.type === 'alaghalab-manual-unlock') {
        setManualUnlocked(true);
        try {
          localStorage.setItem('alaghalab_manual_unlock_v1', '1');
        } catch {
          // ignore
        }
        setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
      } else if (data.type === 'alaghalab-media' && typeof data.url === 'string') {
        const imgs = Array.isArray(data.images)
          ? data.images.filter((it: any) => it && typeof it.url === 'string' && /^https?:\/\//i.test(it.url))
          : [];
        const vids = Array.isArray(data.videos)
          ? data.videos.filter((it: any) => it && typeof it.url === 'string' && /^https?:\/\//i.test(it.url))
          : [];
        setPageMediaMap((prev) => ({
          ...prev,
          [activeTab.id]: { url: data.url, images: imgs, videos: vids },
        }));
      } else if (data.type === 'alaghalab-find-result') {
        setFindNotFound(Boolean(data.query) && !data.found);
      } else if (data.type === 'alaghalab-adblock-detected' && typeof data.host === 'string' && data.host) {
        const cleanHost = data.host.toLowerCase().replace(/^www\./, '');
        if (adBlockEnabled && !adblockWhitelist.includes(cleanHost)) {
          setDetectedAdblockHost(cleanHost);
        }
      } else if (data.type === 'alaghalab-spa-url' && typeof data.url === 'string') {
        internalNavUrlsRef.current.add(data.url);
        if (onTabMetaUpdate) {
          onTabMetaUpdate(activeTab.id, data.url, data.title || undefined, { pushHistory: true });
        }
      } else if (data.type === 'alaghalab-open-popup' && typeof data.popupId === 'string') {
        setActivePopupWindow({
          popupId: data.popupId,
          url: typeof data.url === 'string' && data.url ? data.url : undefined,
          html: typeof data.html === 'string' && data.html ? data.html : undefined,
          title: typeof data.title === 'string' && data.title ? data.title : undefined,
        });
      } else if (data.type === 'alaghalab-close-popup') {
        closePopupWindow();
      } else if (data.type === 'alaghalab-popup-send-message') {
        if (popupIframeRef.current?.contentWindow) {
          try {
            popupIframeRef.current.contentWindow.postMessage(
              { type: 'alaghalab-popup-relay-message', payload: data.payload, origin: data.origin || activeTabUrlRef.current },
              '*'
            );
          } catch {}
        }
      } else if (data.type === 'alaghalab-popup-opener-message') {
        if (iframeRef.current?.contentWindow) {
          try {
            iframeRef.current.contentWindow.postMessage(
              { type: 'alaghalab-popup-relay-message', payload: data.payload, origin: data.origin || activePopupWindow?.url || '' },
              '*'
            );
          } catch {}
        }
      } else if (data.type === 'alaghalab-overlays-dismissed') {
        const cnt = Number(data.count || 0);
        setOverlayDismissToast(
          cnt > 0
            ? effectiveUiLang === 'en'
              ? `Closed front overlay (${cnt})`
              : `تم إغلاق النافذة الظاهرة أمام الموقع (${cnt})`
            : effectiveUiLang === 'en'
            ? 'Page scroll & controls unlocked'
            : 'تم فك التجميد وتمرير الموقع'
        );
        if (overlayToastTimerRef.current) window.clearTimeout(overlayToastTimerRef.current);
        overlayToastTimerRef.current = window.setTimeout(() => setOverlayDismissToast(null), 2800);
      } else if (data.type === 'alaghalab-cookie-approved' && typeof data.host === 'string' && data.host) {
        const incomingCookies =
          data.cookies && typeof data.cookies === 'object' && !Array.isArray(data.cookies)
            ? (data.cookies as Record<string, string>)
            : undefined;
        persistApprovedCookieHost(data.host, incomingCookies);
      } else if (
        data.type === 'webnova-hybrid-nav' &&
        typeof data.url === 'string' &&
        /^https?:\/\//i.test(data.url)
      ) {
        internalNavUrlsRef.current.add(data.url);
        setIframeSrcMap((prev) => ({ ...prev, [activeTab.id]: data.url }));
        onTabMetaUpdate?.(activeTab.id, data.url, typeof data.title === 'string' ? data.title : undefined, {
          pushHistory: true,
        });
        void loadHybridForTab(activeTab.id, data.url, typeof data.title === 'string' ? data.title : undefined);
      } else if (
        data.type === 'webnova-hybrid-layout-broken'
      ) {
        const brokenUrl =
          typeof data.url === 'string' && /^https?:\/\//i.test(data.url)
            ? data.url
            : activeTabUrlRef.current;
        const reason: 'css' | 'spa' = data.reason === 'spa' ? 'spa' : 'css';
        hybridActiveRef.current[activeTab.id] = false;
        setHybridActiveMap((prev) => (prev[activeTab.id] ? { ...prev, [activeTab.id]: false } : prev));
        setLayoutBrokenMap((prev) => ({
          ...prev,
          [activeTab.id]: { url: brokenUrl, reason },
        }));
        const useDirectLive = reason === 'spa' && !isFrameRestrictedHost(brokenUrl);
        setProxyFallbackMap((prev) => ({ ...prev, [activeTab.id]: !useDirectLive }));
        setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
        setFrameReloadKey((k) => k + 1);
      } else if (
        data.type === 'webnova-scroll-dir' &&
        (data.dir === 'up' || data.dir === 'down')
      ) {
        setIsCanvasBarCollapsed(data.dir === 'down');
        onScrollDirectionChange?.(data.dir);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeTab.id, onTabMetaUpdate, autoTranslateAr, browserDarkMode, adBlockEnabled, adBlacklist, adblockWhitelist, closePopupWindow, activePopupWindow, effectiveUiLang, onScrollDirectionChange, loadHybridForTab]);

  // Keep proxied iframe synchronized with Ad-Blocker rules, per-origin whitelist & picker mode
  useEffect(() => {
    try {
      localStorage.setItem('alaghalab_adblock_enabled_v1', adBlockEnabled ? '1' : '0');
      localStorage.setItem('alaghalab_ad_blacklist_v1', JSON.stringify(adBlacklist));
      localStorage.setItem('alaghalab_adblock_whitelist_v1', JSON.stringify(adblockWhitelist));
    } catch {}
    const activeHost = getHostnameSafe(activeTab.url).toLowerCase().replace(/^www\./, '');
    const effectiveEnabled =
      adBlockEnabled &&
      !adblockWhitelist.some((w) => activeHost === w || activeHost.endsWith(`.${w}`));
    if (iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          {
            type: 'alaghalab-apply-adblock',
            enabled: effectiveEnabled,
            rules: adBlacklist,
            whitelistedHosts: adblockWhitelist,
          },
          '*'
        );
      } catch {}
    }
  }, [adBlockEnabled, adBlacklist, adblockWhitelist, activeTab.id, activeTab.url]);

  useEffect(() => {
    if (iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          { type: 'alaghalab-ad-picker', active: adPickerActive },
          '*'
        );
      } catch {}
    }
  }, [adPickerActive, activeTab.id]);

  // Turn off picker mode if switching tabs
  useEffect(() => {
    setAdPickerActive(false);
  }, [activeTab.id, activeTab.url]);

  // Keyboard navigation for lightbox and quick find bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeLightbox) setActiveLightbox(null);
        else if (showMediaPanel) setShowMediaPanel(false);
        else if (showFindBar) setShowFindBar(false);
      } else if (activeLightbox && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        setActiveLightbox((prev) => {
          if (!prev || prev.items.length <= 1) return prev;
          const nextIdx = (prev.index + delta + prev.items.length) % prev.items.length;
          return { ...prev, index: nextIdx };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLightbox, showMediaPanel, showFindBar]);

  const sendPageFind = useCallback((query: string, direction: 'next' | 'prev' = 'next') => {
    if (!iframeRef.current?.contentWindow) return;
    try {
      iframeRef.current.contentWindow.postMessage(
        { type: 'alaghalab-find', query, direction },
        '*'
      );
    } catch {
      // ignore
    }
  }, []);

  const requestMediaRescan = useCallback(() => {
    if (!iframeRef.current?.contentWindow) return;
    try {
      iframeRef.current.contentWindow.postMessage({ type: 'alaghalab-scan-media' }, '*');
    } catch {
      // ignore
    }
  }, []);

  // Video Studio IntersectionObserver: pause previous clip and auto-play the clip user scrolls/stops onto
  useEffect(() => {
    if (!showVideoStudio) return;
    const container = studioFeedRef.current;
    if (!container) return;

    const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-studio-idx]'));
    if (cards.length === 0) return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = Number((entry.target as HTMLElement).dataset.studioIdx);
          if (!Number.isNaN(idx)) {
            ratios.set(idx, entry.isIntersecting ? entry.intersectionRatio : 0);
          }
        }
        let bestIdx = -1;
        let bestRatio = 0.45;
        ratios.forEach((ratio, idx) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestIdx = idx;
          }
        });
        if (bestIdx !== -1) {
          setStudioActiveIdx((prev) => (prev === bestIdx ? prev : bestIdx));
        }
      },
      { root: container, threshold: [0.25, 0.5, 0.75] }
    );

    cards.forEach((c) => observer.observe(c));
    return () => observer.disconnect();
  }, [showVideoStudio, activeTab.id, pageMediaMap]);

  // Synchronize HTML5 <video> play/pause state inside Video Studio whenever active clip or mute state changes
  useEffect(() => {
    if (!showVideoStudio) {
      Object.values(studioVideoRefs.current).forEach((v) => {
        try {
          v?.pause();
        } catch {}
      });
      return;
    }
    Object.entries(studioVideoRefs.current).forEach(([key, vid]) => {
      if (!vid) return;
      const idx = Number(key);
      if (idx === studioActiveIdx && studioPlaying) {
        vid.muted = studioMuted;
        vid.play().catch(() => {});
      } else {
        try {
          vid.pause();
        } catch {}
      }
    });
  }, [showVideoStudio, studioActiveIdx, studioMuted, studioPlaying]);

  // Only update iframe src when navigation originates from OUTSIDE the iframe (e.g. clicking a link/tab/engine button)
  useEffect(() => {
    if (!isExternalWebUrl(activeTab.url)) return;
    if (internalNavUrlsRef.current.has(activeTab.url)) {
      internalNavUrlsRef.current.delete(activeTab.url);
      return;
    }
    setIframeSrcMap((prev) => {
      if (prev[activeTab.id] === activeTab.url) return prev;
      return { ...prev, [activeTab.id]: activeTab.url };
    });
    setLoadingMap((prev) => ({ ...prev, [activeTab.id]: true }));
    setSlowLoadMap((prev) => ({ ...prev, [activeTab.id]: false }));
  }, [activeTab.id, activeTab.url, activeTab.historyIndex, frameReloadKey]);

  // Extract clean reader mode content (with instant in-memory cache + primary images) when Reader Mode is toggled ON
  useEffect(() => {
    if (!isReaderMode || !isExternalWebUrl(activeTab.url)) {
      return;
    }
    const cacheKey = `${activeTab.url}::${webLang}`;
    const memCached = readerCacheRef.current.get(cacheKey);
    if (memCached && !memCached.error) {
      setReaderData(memCached);
      setIsLoadingReader(false);
      return;
    }
    if (readerData?.url === activeTab.url && readerData.langMode === webLang && !readerData.error) return;

    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4000);
    setIsLoadingReader(true);
    fetch(`/api/reader?url=${encodeURIComponent(activeTab.url)}&lang=${encodeURIComponent(webLang)}`, {
      signal: controller.signal,
    })
      .then((res) => res.json().then((d) => ({ ok: res.ok, data: d })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) {
          setReaderData({
            url: activeTab.url,
            langMode: webLang,
            title: activeTab.title,
            text: '',
            error: data.error || t.readerErrorFallback,
          });
        } else {
          const entry = {
            url: activeTab.url,
            langMode: webLang,
            title: data.title || activeTab.title,
            description: data.description || '',
            images: Array.isArray(data.images) ? data.images : [],
            text: data.text || '',
            dir: data.dir === 'ltr' || data.dir === 'rtl' ? data.dir : undefined,
            lang: data.lang === 'en' || data.lang === 'ar' ? data.lang : undefined,
          };
          readerCacheRef.current.set(cacheKey, entry);
          setReaderData(entry);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setReaderData({
          url: activeTab.url,
          langMode: webLang,
          title: activeTab.title,
          text: '',
          error:
            err?.name === 'AbortError'
              ? effectiveUiLang === 'en'
                ? 'Page took too long. Open directly in browser tab.'
                : 'تجاوزت الصفحة المهلة المحددة. يمكنك فتحها مباشرة في تبويب المتصفح.'
              : err?.message || t.readerConnectError,
        });
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (!cancelled) setIsLoadingReader(false);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isReaderMode, activeTab.url, activeTab.title, webLang, readerData, t.readerErrorFallback, t.readerConnectError, effectiveUiLang]);

  // Translate Reader Mode content immediately into Arabic when autoTranslateAr is enabled
  useEffect(() => {
    if (!isReaderMode || !autoTranslateAr || !readerData || readerData.error || !readerData.text) return;
    if (translatedReaderMap[readerData.url]) return;
    const rawParas = readerData.text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 35);
    const itemsToTranslate = [readerData.title || '', ...rawParas];
    const hasLatin = itemsToTranslate.some((s) => /[A-Za-z]{3,}/.test(s));
    if (!hasLatin) return;

    let cancelled = false;
    setIsTranslatingReader(true);
    fetch('/api/translate/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: itemsToTranslate, targetLang: 'ar' }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !Array.isArray(data?.translations)) return;
        const [trTitle, ...trParas] = data.translations;
        setTranslatedReaderMap((prev) => ({
          ...prev,
          [readerData.url]: {
            title: trTitle || readerData.title,
            paragraphs: trParas.map((p: string, idx: number) => p || rawParas[idx]),
          },
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsTranslatingReader(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isReaderMode, autoTranslateAr, readerData, translatedReaderMap]);

  const runInstantEngineSearch = useCallback(
    async (tabId: string, engineId: string, rawQuery: string) => {
      const q = rawQuery.trim();
      const eng = getUnifiedSearchEngine(engineId);
      setInstantEngineOverride((prev) => ({ ...prev, [tabId]: eng.id }));
      setInstantQueryMap((prev) => ({ ...prev, [tabId]: q }));
      setLoadingMap((prev) => ({ ...prev, [tabId]: false }));
      setSlowLoadMap((prev) => ({ ...prev, [tabId]: false }));
      if (!q) {
        setInstantResultsMap((prev) => ({
          ...prev,
          [tabId]: { engineId: eng.id, query: '', loading: false, error: null, items: [] },
        }));
        return;
      }

      const cacheKey = `${eng.id}::${q.toLowerCase()}::${effectiveUiLang}`;
      const cached = instantSerpCacheRef.current.get(cacheKey);
      if (cached) {
        setInstantResultsMap((prev) => ({
          ...prev,
          [tabId]: { engineId: eng.id, query: q, loading: false, error: null, items: cached },
        }));
        return;
      }

      if (instantAbortRef.current) {
        instantAbortRef.current.abort();
      }
      const controller = new AbortController();
      instantAbortRef.current = controller;

      setInstantResultsMap((prev) => ({
        ...prev,
        [tabId]: { engineId: eng.id, query: q, loading: true, error: null, items: [] },
      }));

      try {
        const res = await fetch(
          apiUrl(
            `/api/web-serp?q=${encodeURIComponent(q)}&engine=${encodeURIComponent(eng.id)}&tab=all&lang=${encodeURIComponent(effectiveUiLang)}&skipAi=1`
          ),
          { signal: controller.signal }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const items = Array.isArray(data?.results)
          ? data.results.map((r: Record<string, unknown>) => ({
              title: String(r.title || r.url || ''),
              url: String(r.url || ''),
              domain: String(r.domain || ''),
              siteName: r.siteName ? String(r.siteName) : undefined,
              snippet: String(r.snippet || ''),
            }))
          : [];
        instantSerpCacheRef.current.set(cacheKey, items);
        if (!controller.signal.aborted) {
          setInstantResultsMap((prev) => ({
            ...prev,
            [tabId]: { engineId: eng.id, query: q, loading: false, error: null, items },
          }));
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setInstantResultsMap((prev) => ({
          ...prev,
          [tabId]: {
            engineId: eng.id,
            query: q,
            loading: false,
            error:
              effectiveUiLang === 'en'
                ? 'Could not fetch instant results right now. Try again.'
                : 'تعذّر جلب النتائج الفورية الآن، يمكنك إعادة المحاولة.',
            items: [],
          },
        }));
      }
    },
    [effectiveUiLang]
  );

  // Auto-trigger instant search when a tab URL is a search engine homepage/results page (never load blocked iframe)
  useEffect(() => {
    const detected = detectSearchEngineFromUrl(activeTab.url);
    if (!detected) return;
    if (instantEngineOverride[activeTab.id]) return;
    setLoadingMap((prev) => (prev[activeTab.id] === false ? prev : { ...prev, [activeTab.id]: false }));
    setSlowLoadMap((prev) => (prev[activeTab.id] === false ? prev : { ...prev, [activeTab.id]: false }));
    if (detected.query) {
      const existing = instantResultsMap[activeTab.id];
      if (!existing || existing.query !== detected.query || existing.engineId !== detected.engine.id) {
        void runInstantEngineSearch(activeTab.id, detected.engine.id, detected.query);
      }
    } else if (instantQueryMap[activeTab.id] === undefined) {
      setInstantQueryMap((prev) => (prev[activeTab.id] !== undefined ? prev : { ...prev, [activeTab.id]: '' }));
    }
  }, [activeTab.id, activeTab.url, instantEngineOverride, instantQueryMap, instantResultsMap, runInstantEngineSearch]);

  const handleSwitchEngine = useCallback(
    (tab: BrowserTab, buildUrl: (q: string) => string, engineId?: string) => {
      const q = instantQueryMap[tab.id] || extractQueryFromUrl(tab.url, tab.searchQuery);
      const isStandardEngine =
        engineId === 'google' ||
        engineId === 'bing' ||
        engineId === 'yandex' ||
        engineId === 'brave' ||
        engineId === 'ddg' ||
        engineId === 'duckduckgo' ||
        engineId === 'wiki' ||
        engineId === 'wikipedia';
      if (isStandardEngine) {
        const eng = getUnifiedSearchEngine(engineId);
        // Optimistic instant switch — NEVER load blocked search engine homepage in iframe
        setDismissedPreviewMap((prev) => ({ ...prev, [tab.id]: false }));
        void runInstantEngineSearch(tab.id, eng.id, q);
        if (onInstantSearch && !q) {
          onInstantSearch(eng.id, '');
        }
        return;
      }
      const nextUrl = buildUrl(q);
      // Force reload into iframe only for Onion / non-standard gateways
      setInstantEngineOverride((prev) => {
        const copy = { ...prev };
        delete copy[tab.id];
        return copy;
      });
      internalNavUrlsRef.current.delete(nextUrl);
      setIframeSrcMap((prev) => ({ ...prev, [tab.id]: nextUrl }));
      if (onNavigateInTab) {
        onNavigateInTab(tab.id, nextUrl);
      }
    },
    [onNavigateInTab, onInstantSearch, instantQueryMap, runInstantEngineSearch]
  );

  const renderSinglePage = (tab: BrowserTab, inSplitPane = false) => {
    const isLiveExternal = isExternalWebUrl(tab.url);
    const effectiveIframeUrl = iframeSrcMap[tab.id] || tab.url;
    const loadingHost = getHostnameSafe(effectiveIframeUrl);
    const currentHostnameLower = loadingHost.toLowerCase();
    const siteInfo: SiteClassification = classifySiteUrl(effectiveIframeUrl, tab.title);
    const needsPreViewNotice = false;

    const effectiveDoh: DohProviderId = vpnEnabled ? dohProvider : 'system';
    const effectiveRoute: ConnectionRouteId = routeOverride || connectionRoute;
    const effectiveVpnRegion = vpnEnabled && vpnRegion ? vpnRegion : 'auto';
    const paneViewMode: 'desktop' | 'mobile' = inSplitPane ? 'mobile' : resolvedViewMode;
    const isHostCookieAutoApproved =
      alwaysSkipSiteNotice ||
      (currentHostnameLower
        ? approvedHosts.some(
            (h) => currentHostnameLower === h || currentHostnameLower.endsWith(`.${h}`)
          )
        : false);
    const proxySrc =
      isLiveExternal && !needsPreViewNotice
        ? apiUrl(
            `/api/browse?url=${encodeURIComponent(effectiveIframeUrl)}&lang=${encodeURIComponent(webLang)}&view=${paneViewMode}&unlock=1&safesearch=${
              safeSearchOff ? 'off' : 'on'
            }&dark=${browserDarkMode ? '1' : '0'}${
              isHostCookieAutoApproved ? '&approved=1&cookieConsent=auto' : ''
            }&route=${encodeURIComponent(
              effectiveRoute
            )}&doh=${encodeURIComponent(effectiveDoh)}&vpn=${vpnEnabled ? '1' : '0'}${
              effectiveVpnRegion !== 'auto' ? `&region=${encodeURIComponent(effectiveVpnRegion)}` : ''
            }${autoTranslateAr ? '&translate=ar' : ''}`
          )
        : '';
    const needsHttpProxy =
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      /^http:\/\//i.test(effectiveIframeUrl);
    const directIframeSrc =
      isLiveExternal && !needsPreViewNotice
        ? proxyFallbackMap[tab.id] || needsHttpProxy
          ? proxySrc
          : effectiveIframeUrl
        : '';
    const isFrameLoading = Boolean(loadingMap[tab.id]) && !needsPreViewNotice;
    const isSlowLoad = Boolean(slowLoadMap[tab.id]) && !needsPreViewNotice;
    const inferredDownloadCat: 'video' | 'image' | 'document' = /\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(effectiveIframeUrl)
      ? 'video'
      : /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(effectiveIframeUrl)
      ? 'image'
      : 'document';

    const translatedReader = autoTranslateAr && readerData?.url ? translatedReaderMap[readerData.url] : undefined;

    const effectiveReaderDir: 'rtl' | 'ltr' =
      readerDirOverride === 'rtl' || readerDirOverride === 'ltr'
        ? readerDirOverride
        : translatedReader
        ? 'rtl'
        : readerData?.dir === 'ltr' || readerData?.dir === 'rtl'
        ? readerData.dir
        : ARABIC_RE.test(readerData?.text || readerData?.title || tab.title || '')
        ? 'rtl'
        : 'ltr';

    const readerParagraphs = translatedReader
      ? translatedReader.paragraphs
      : (readerData?.text || tab.content.body || '')
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter(Boolean);

    const badgeToneCls: Record<SiteClassification['badgeTone'], string> = {
      rose: 'bg-rose-950/80 text-rose-200 border-rose-700/60',
      purple: 'bg-purple-950/80 text-purple-200 border-purple-700/60',
      amber: 'bg-amber-950/80 text-amber-200 border-amber-700/60',
      cyan: 'bg-cyan-950/80 text-cyan-200 border-cyan-700/60',
      emerald: 'bg-emerald-950/80 text-emerald-200 border-emerald-700/60',
      slate: 'bg-slate-800/90 text-slate-200 border-slate-700/70',
    };

    const btnSizeCls = inSplitPane ? 'h-6 min-w-6 text-[10px]' : 'h-7 min-w-7 text-[11px]';
    const iconBtnCls = inSplitPane ? 'h-6 min-w-6 w-6' : 'h-7 min-w-7 w-7';
    const iconCls = inSplitPane ? 'w-3 h-3' : 'w-3.5 h-3.5';

    const hdrBarBg = isAppLight
      ? 'bg-[#FFFFFF] border-[#E2E8F0] text-[#0F172A]'
      : 'bg-[#0F172A] border-[#334155] text-[#F8FAFC]';
    const hdrBtnCls = isAppLight
      ? 'bg-[#F8FAFC] hover:bg-[#E2E8F0] text-[#0F172A] border-[#CBD5E1]'
      : 'bg-[#1E293B] hover:bg-[#334155] text-[#F8FAFC] border-[#334155]';
    const popoverSurfaceCls = isAppLight
      ? 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] shadow-2xl'
      : 'bg-[#1E293B] border-[#334155] text-[#F8FAFC] shadow-2xl';
    const menuItemCls = isAppLight
      ? 'w-full px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 bg-[#F8FAFC] hover:bg-[#EFF6FF] text-[#0F172A] border border-[#E2E8F0] transition'
      : 'w-full px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 bg-[#0F172A]/80 hover:bg-[#334155] text-[#F8FAFC] border border-[#334155] transition';

    return (
      <div
        dir={uiDir}
        className={`flex-1 flex flex-col h-full min-h-0 min-w-0 overflow-hidden ${
          isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
        }`}
      >
        {/* Clean Minimal Single Browser Viewport Header (auto-hides on scroll down, overflow-visible for ⋮ menu) */}
        <div
          className={`relative z-30 shrink-0 transition-all duration-200 ease-out ${hdrBarBg} ${
            isCanvasBarCollapsed && !inSplitPane && !showToolsPanel
              ? 'max-h-0 overflow-hidden opacity-0 border-b-0 pointer-events-none'
              : 'opacity-100 border-b'
          }`}
        >
          {/* Single Uncluttered Row: Back, Forward, Reload, Results, Unfiltered Status, Reader Toggle, ⋮ More Menu */}
          <div className={`flex items-center justify-between gap-1.5 ${inSplitPane ? 'px-1.5 py-1' : 'px-2.5 py-1.5'}`}>
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
              <button
                type="button"
                disabled={!canGoBack}
                onClick={() => {
                  if (onGoBack) onGoBack(tab.id);
                }}
                title={t.goBackLabel}
                aria-label={t.goBackLabel}
                className={`${iconBtnCls} rounded-lg border ${hdrBtnCls} disabled:opacity-35 disabled:pointer-events-none inline-flex items-center justify-center shrink-0 transition`}
              >
                <ArrowRight className={`${iconCls} ${uiDir === 'ltr' ? 'rotate-180' : ''}`} />
              </button>
              <button
                type="button"
                disabled={!canGoForward}
                onClick={() => {
                  if (onGoForward) onGoForward(tab.id);
                }}
                title={t.goForwardLabel}
                aria-label={t.goForwardLabel}
                className={`${iconBtnCls} rounded-lg border ${hdrBtnCls} disabled:opacity-35 disabled:pointer-events-none inline-flex items-center justify-center shrink-0 transition`}
              >
                <ArrowLeft className={`${iconCls} ${uiDir === 'ltr' ? 'rotate-180' : ''}`} />
              </button>
              {isLiveExternal && (
                <button
                  type="button"
                  onClick={() => {
                    if (hybridActiveMap[tab.id]) {
                      void loadHybridForTab(tab.id, tab.url, tab.title);
                      return;
                    }
                    internalNavUrlsRef.current.delete(tab.url);
                    setIframeSrcMap((prev) => ({ ...prev, [tab.id]: tab.url }));
                    setFrameReloadKey((k) => k + 1);
                    setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                    setSlowLoadMap((prev) => ({ ...prev, [tab.id]: false }));
                  }}
                  className={`${iconBtnCls} rounded-lg border ${hdrBtnCls} inline-flex items-center justify-center shrink-0 transition`}
                  title={t.reloadTooltip}
                  aria-label={t.reloadTooltip}
                >
                  <RotateCw
                    className={`${iconCls} ${
                      isFrameLoading || hybridDocMap[tab.id]?.loading ? 'animate-spin text-[#2563EB]' : ''
                    }`}
                  />
                </button>
              )}
              {onBackToSearch && !inSplitPane && (
                <button
                  type="button"
                  onClick={onBackToSearch}
                  className={`${btnSizeCls} px-2.5 rounded-lg font-bold border inline-flex items-center gap-1 shrink-0 transition whitespace-nowrap ${
                    isAppLight
                      ? 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border-[#BFDBFE]'
                      : 'bg-[#1E293B] hover:bg-[#2563EB] text-[#F8FAFC] border-[#334155]'
                  }`}
                  title={t.resultsTooltip}
                >
                  <Globe className={`${iconCls} shrink-0`} />
                  <span>{t.resultsBtn}</span>
                </button>
              )}
              {(isLiveExternal || hybridActiveMap[tab.id]) && (
                <button
                  type="button"
                  onClick={() => handleToggleSafeSearchOff()}
                  title={t.safeSearchTooltip}
                  className={`${btnSizeCls} px-2.5 rounded-full font-extrabold border inline-flex items-center gap-1 shrink-0 transition whitespace-nowrap ${
                    safeSearchOff
                      ? 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-[#0F172A] shadow-xs'
                      : hdrBtnCls
                  }`}
                >
                  {safeSearchOff ? <ShieldOff className={`${iconCls} shrink-0`} /> : <ShieldCheck className={`${iconCls} shrink-0`} />}
                  <span>{safeSearchOff ? t.safeSearchOffLabel : t.safeSearchOnLabel}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {isLiveExternal && (
                <button
                  type="button"
                  onClick={onToggleReaderMode}
                  className={`${btnSizeCls} px-2 rounded-lg font-bold border inline-flex items-center gap-1 shrink-0 transition whitespace-nowrap ${
                    isReaderMode
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : hdrBtnCls
                  }`}
                  title={isReaderMode ? t.backToLive : effectiveUiLang === 'en' ? 'Reader Mode' : 'وضع القراءة'}
                >
                  <BookOpen className={`${iconCls} shrink-0`} />
                  <span className="hidden sm:inline">
                    {isReaderMode
                      ? effectiveUiLang === 'en' ? 'Full Web' : 'الموقع'
                      : effectiveUiLang === 'en' ? 'Reader' : 'القراءة'}
                  </span>
                </button>
              )}

              {/* Clean ⋮ Page Tools & More Menu Trigger */}
              <button
                type="button"
                onClick={() => setShowToolsPanel((v) => !v)}
                className={`${iconBtnCls} rounded-lg border inline-flex items-center justify-center shrink-0 transition ${
                  showToolsPanel ? 'bg-[#2563EB] border-[#2563EB] text-white' : hdrBtnCls
                }`}
                title={effectiveUiLang === 'en' ? 'Page Tools & More (⋮)' : 'أدوات الصفحة والمزيد (⋮)'}
                aria-label={effectiveUiLang === 'en' ? 'Page Tools & More' : 'أدوات الصفحة والمزيد'}
              >
                <MoreVertical className={iconCls} />
              </button>
            </div>
          </div>

          {/* Floating Clean "⋮ Page Tools" Popup Menu */}
          {showToolsPanel && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowToolsPanel(false)}
                aria-hidden="true"
              />
              <div
                dir={uiDir}
                className={`absolute top-full mt-1 ${
                  uiDir === 'rtl' ? 'left-2.5' : 'right-2.5'
                } z-40 w-[min(320px,calc(100vw-1.25rem))] max-h-[75vh] overflow-y-auto rounded-2xl border p-3 space-y-2.5 ${popoverSurfaceCls}`}
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-current/10">
                  <span className="text-xs font-extrabold">
                    {effectiveUiLang === 'en' ? 'Page Tools' : 'أدوات الصفحة'}
                  </span>
                  {isLiveExternal && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeToneCls[siteInfo.badgeTone]}`}
                    >
                      {effectiveUiLang === 'en' ? siteInfo.labelEn : siteInfo.labelAr}
                    </span>
                  )}
                </div>

                {/* Primary Quick Actions Grid */}
                {isLiveExternal && !isReaderMode && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowFindBar((v) => !v);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>{effectiveUiLang === 'en' ? 'Find in page' : 'بحث بالصفحة'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showMediaPanel;
                        setShowMediaPanel(next);
                        if (next) requestMediaRescan();
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-purple-500" />
                        <span>{effectiveUiLang === 'en' ? 'Media' : 'الوسائط'}</span>
                      </span>
                      {(() => {
                        const pm = pageMediaMap[tab.id];
                        const count = pm ? pm.images.length + pm.videos.length : 0;
                        return count > 0 ? <span className="text-[10px] font-mono opacity-75">{count}</span> : null;
                      })()}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        requestMediaRescan();
                        setStudioActiveIdx(0);
                        setStudioPlaying(true);
                        setShowVideoStudio((v) => !v);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Film className="w-3.5 h-3.5 text-rose-500" />
                        <span>{effectiveUiLang === 'en' ? 'Video Studio' : 'استديو الفيديو'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleDismissFrontOverlays();
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-amber-500" />
                        <span>{effectiveUiLang === 'en' ? 'Close Overlay' : 'إغلاق العوائق'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAdPickerActive((v) => !v);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Crosshair className="w-3.5 h-3.5 text-rose-500" />
                        <span>{effectiveUiLang === 'en' ? 'Block Ad' : 'حظر إعلان'}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowBlacklistModal(true);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Ban className="w-3.5 h-3.5 text-rose-500" />
                        <span>{effectiveUiLang === 'en' ? 'Blacklist' : 'القائمة السوداء'}</span>
                      </span>
                      {adBlacklist.length > 0 && (
                        <span className="text-[10px] font-mono opacity-75">{adBlacklist.length}</span>
                      )}
                    </button>
                  </div>
                )}

                {/* Display & Privacy Toggles */}
                <div className="space-y-1.5">
                  {isLiveExternal && (
                    <button
                      type="button"
                      onClick={() => handleToggleAutoTranslateAr()}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {isTranslatingReader ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                        ) : (
                          <Languages className="w-3.5 h-3.5 text-[#2563EB]" />
                        )}
                        <span>{autoTranslateAr ? t.translateArActive : t.translateArBtn}</span>
                      </span>
                      <span className={`text-[10px] font-bold ${autoTranslateAr ? 'text-[#2563EB]' : 'opacity-60'}`}>
                        {autoTranslateAr ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  )}

                  {isLiveExternal && (
                    <button
                      type="button"
                      onClick={() => handleToggleBrowserDarkMode()}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {browserDarkMode ? <Moon className="w-3.5 h-3.5 text-sky-500" /> : <Sun className="w-3.5 h-3.5 text-amber-500" />}
                        <span>{browserDarkMode ? t.darkModeOn : t.darkModeOff}</span>
                      </span>
                    </button>
                  )}

                  {isLiveExternal && (
                    <button
                      type="button"
                      onClick={() => handleToggleWebViewMode()}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {paneViewMode === 'desktop' ? <Monitor className="w-3.5 h-3.5 text-indigo-500" /> : <Smartphone className="w-3.5 h-3.5 text-indigo-500" />}
                        <span>
                          {webViewMode === 'auto' ? t.autoView : webViewMode === 'desktop' ? t.desktopView : t.mobileView}
                        </span>
                      </span>
                    </button>
                  )}

                  {onOpenVpnModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowToolsPanel(false);
                        onOpenVpnModal();
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className={`w-3.5 h-3.5 ${vpnEnabled ? 'text-emerald-500' : 'opacity-60'}`} />
                        <span>{effectiveUiLang === 'en' ? 'Encrypted VPN Tunnel' : 'النفق المشفر VPN'}</span>
                      </span>
                      <span className={`text-[10px] font-mono ${vpnEnabled ? 'text-emerald-500' : 'opacity-60'}`}>
                        {vpnEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  )}

                  {isLiveExternal && (
                    <button
                      type="button"
                      onClick={() => handleToggleManualUnlock()}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {manualUnlocked ? <Unlock className="w-3.5 h-3.5 text-emerald-500" /> : <Lock className="w-3.5 h-3.5 opacity-60" />}
                        <span>{manualUnlocked ? t.unlockOn : t.unlockOff}</span>
                      </span>
                    </button>
                  )}

                  {isLiveExternal && !detectSearchEngineFromUrl(effectiveIframeUrl) && !extractYouTubeVideoId(effectiveIframeUrl) && (
                    <div
                      className={`px-2.5 py-2 rounded-lg border space-y-1.5 ${
                        isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#0F172A]/80 border-[#334155]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <LayoutGrid className="w-3.5 h-3.5 text-[#2563EB]" />
                          <span>{effectiveUiLang === 'en' ? 'Page Layout Mode' : 'وضع عرض وتنسيق الصفحة'}</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            if (isReaderMode) onToggleReaderMode();
                            hybridActiveRef.current[tab.id] = false;
                            setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                            setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: false }));
                            setLayoutBrokenMap((prev) => {
                              if (!prev[tab.id]) return prev;
                              const next = { ...prev };
                              delete next[tab.id];
                              return next;
                            });
                            setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                            setFrameReloadKey((k) => k + 1);
                            setShowToolsPanel(false);
                          }}
                          className={`px-2 py-1 rounded-md font-bold border transition ${
                            !isReaderMode && !hybridActiveMap[tab.id] && !proxyFallbackMap[tab.id]
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : hdrBtnCls
                          }`}
                        >
                          {effectiveUiLang === 'en' ? 'Direct' : 'عرض مباشر'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isReaderMode) onToggleReaderMode();
                            hybridActiveRef.current[tab.id] = false;
                            setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                            setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: true }));
                            setLayoutBrokenMap((prev) => {
                              if (!prev[tab.id]) return prev;
                              const next = { ...prev };
                              delete next[tab.id];
                              return next;
                            });
                            setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                            setFrameReloadKey((k) => k + 1);
                            setShowToolsPanel(false);
                          }}
                          className={`px-2 py-1 rounded-md font-bold border transition ${
                            !isReaderMode && !hybridActiveMap[tab.id] && proxyFallbackMap[tab.id]
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : hdrBtnCls
                          }`}
                        >
                          {effectiveUiLang === 'en' ? 'Full Style Proxy' : 'تنسيق كامل (بروكسي)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isReaderMode) onToggleReaderMode();
                            setLayoutBrokenMap((prev) => {
                              if (!prev[tab.id]) return prev;
                              const next = { ...prev };
                              delete next[tab.id];
                              return next;
                            });
                            void loadHybridForTab(tab.id, effectiveIframeUrl, tab.title);
                            setShowToolsPanel(false);
                          }}
                          className={`px-2 py-1 rounded-md font-bold border transition ${
                            !isReaderMode && hybridActiveMap[tab.id]
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : hdrBtnCls
                          }`}
                        >
                          {effectiveUiLang === 'en' ? 'Hybrid Render' : 'عارض مدمج'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isReaderMode) onToggleReaderMode();
                            setShowToolsPanel(false);
                          }}
                          className={`px-2 py-1 rounded-md font-bold border transition ${
                            isReaderMode
                              ? 'bg-[#2563EB] border-[#2563EB] text-white'
                              : hdrBtnCls
                          }`}
                        >
                          {effectiveUiLang === 'en' ? 'Reader Cards' : 'بطاقات قراءة'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Connection Route & Web Language */}
                {isLiveExternal && (
                  <div className={`px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs ${isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#0F172A]/80 border-[#334155]'}`}>
                    <span className="inline-flex items-center gap-1.5 font-semibold shrink-0">
                      <Network className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{effectiveUiLang === 'en' ? 'Route' : 'المسار'}</span>
                    </span>
                    <select
                      value={routeOverride || connectionRoute}
                      onChange={(e) => handleChangeConnectionRoute(e.target.value as ConnectionRouteId)}
                      aria-label={t.routeTooltip}
                      className="bg-transparent outline-none cursor-pointer text-xs font-bold min-w-0 truncate"
                    >
                      <option value="auto" className={isAppLight ? 'bg-white text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'}>
                        {t.routeAuto}
                      </option>
                      <option value="ipv4" className={isAppLight ? 'bg-white text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'}>
                        {networkIps.ipv4 ? `${t.routeIpv4} (${networkIps.ipv4})` : t.routeIpv4}
                      </option>
                      <option value="ipv6" className={isAppLight ? 'bg-white text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'}>
                        {t.routeIpv6}
                      </option>
                      <option value="firefox" className={isAppLight ? 'bg-white text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'}>
                        {t.routeFirefox}
                      </option>
                      <option value="safari" className={isAppLight ? 'bg-white text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'}>
                        {t.routeSafari}
                      </option>
                    </select>
                  </div>
                )}

                <div className={`px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs ${isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#0F172A]/80 border-[#334155]'}`}>
                  <span className="font-semibold">{effectiveUiLang === 'en' ? 'Language' : 'لغة العرض'}</span>
                  <div className="inline-flex items-center gap-1">
                    {(['auto', 'ar', 'en'] as WebDisplayLang[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => handleChangeWebLang(mode)}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold transition ${
                          webLang === mode
                            ? 'bg-[#2563EB] text-white'
                            : isAppLight
                            ? 'text-[#475569] hover:text-[#0F172A]'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {mode === 'auto' ? t.langAuto : mode === 'ar' ? t.langAr : t.langEn}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Summarize, Download, Engines Bar, External */}
                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-current/10">
                  <button
                    type="button"
                    onClick={() => {
                      const body =
                        readerData?.url === tab.url && readerData.text ? readerData.text : tab.content.body || tab.url;
                      onSummarize(body, tab.title);
                      setShowToolsPanel(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>{t.summarizeLabel}</span>
                    </span>
                  </button>

                  {isLiveExternal && onSaveDownload ? (
                    <button
                      type="button"
                      onClick={() => {
                        const rawName = effectiveIframeUrl.split('/').pop()?.split('?')[0] || '';
                        const ext =
                          inferredDownloadCat === 'video' ? '.mp4' : inferredDownloadCat === 'image' ? '.jpg' : '.html';
                        const fileName = rawName.includes('.')
                          ? rawName.slice(0, 64)
                          : `${getHostnameSafe(effectiveIframeUrl)}${ext}`;
                        onSaveDownload(effectiveIframeUrl, fileName, inferredDownloadCat);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Download className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{t.downloadLabel}</span>
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const body =
                          readerData?.url === tab.url && readerData.text ? readerData.text : tab.content.body || tab.title;
                        onTranslate(body);
                        setShowToolsPanel(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Languages className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>{t.translateArBtn}</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowEnginesBar((v) => !v);
                      setShowToolsPanel(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{showEnginesBar ? (effectiveUiLang === 'en' ? 'Hide Engines' : 'إخفاء المحركات') : (effectiveUiLang === 'en' ? 'Engines' : 'المحركات')}</span>
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Compact Dual-Mode Find-in-Page & Quick Web Search Bar */}
          {showFindBar && isLiveExternal && !isReaderMode && (
            <div
              className={`px-2.5 sm:px-3 py-2 border-t flex flex-wrap items-center gap-2 ${
                isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]' : 'bg-[#0F172A] border-[#334155] text-[#F8FAFC]'
              }`}
            >
              <div
                className={`flex items-center rounded-lg border p-0.5 text-[11px] font-semibold shrink-0 ${
                  isAppLight ? 'bg-[#FFFFFF] border-[#CBD5E1]' : 'bg-[#1E293B] border-[#334155]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setFindMode('page');
                    setFindNotFound(false);
                  }}
                  className={`px-2 py-1 rounded-md transition ${
                    findMode === 'page'
                      ? 'bg-[#2563EB] text-white'
                      : isAppLight
                      ? 'text-[#475569] hover:text-[#0F172A]'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {effectiveUiLang === 'en' ? 'In Page' : 'داخل الصفحة'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFindMode('web');
                    setFindNotFound(false);
                  }}
                  className={`px-2 py-1 rounded-md transition ${
                    findMode === 'web'
                      ? 'bg-[#2563EB] text-white'
                      : isAppLight
                      ? 'text-[#475569] hover:text-[#0F172A]'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {effectiveUiLang === 'en' ? 'Web Search' : 'بحث ويب'}
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = (findInputRef.current?.value ?? findQuery).trim();
                  if (!q) return;
                  if (findMode === 'page') {
                    sendPageFind(q, 'next');
                  } else {
                    const hasAr = /[\u0600-\u06FF]/.test(q);
                    const bingMkt = effectiveUiLang === 'en' ? 'en-US' : safeSearchOff ? 'en-GB' : hasAr ? 'ar-SA' : 'en-GB';
                    const bingCc = effectiveUiLang === 'en' ? 'US' : safeSearchOff ? 'GB' : hasAr ? 'SA' : 'GB';
                    const bingSetLang = effectiveUiLang === 'en' ? 'en' : hasAr ? 'ar' : 'en';
                    const url = `https://www.bing.com/search?q=${encodeURIComponent(q)}&mkt=${bingMkt}&cc=${bingCc}&setlang=${bingSetLang}${safeSearchOff ? '&adlt=off' : ''}`;
                    internalNavUrlsRef.current.delete(url);
                    setIframeSrcMap((prev) => ({ ...prev, [tab.id]: url }));
                    onNavigateInTab?.(tab.id, url);
                  }
                }}
                className="flex-1 min-w-[160px] flex items-center gap-1.5"
              >
                <ImeSafeInput
                  inputRef={findInputRef}
                  type="text"
                  value={findQuery}
                  onValueChange={(v) => {
                    setFindQuery(v);
                    setFindNotFound(false);
                    if (findMode === 'page' && !v.trim()) sendPageFind('', 'next');
                  }}
                  autoFocus
                  dir="auto"
                  lang="ar"
                  autoComplete="off"
                  autoCorrect="off"
                  placeholder={
                    findMode === 'page'
                      ? effectiveUiLang === 'en'
                        ? 'Find text inside this site...'
                        : 'ابحث عن كلمة داخل الموقع...'
                      : effectiveUiLang === 'en'
                      ? 'Search web, images, or videos...'
                      : 'ابحث في الويب أو الصور أو الفيديو...'
                  }
                  className={`bidi-safe flex-1 min-w-0 px-3 py-1.5 rounded-lg border text-xs outline-none focus:border-[#2563EB] ${
                    isAppLight
                      ? 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] caret-[#2563EB] placeholder-[#64748B]'
                      : 'bg-[#1E293B] border-[#334155] text-[#F8FAFC] caret-[#60A5FA] placeholder-[#94A3B8]'
                  }`}
                />

                {findMode === 'page' ? (
                  <>
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-bold shrink-0"
                    >
                      {effectiveUiLang === 'en' ? 'Next' : 'التالي'}
                    </button>
                    <button
                      type="button"
                      onClick={() => sendPageFind(findQuery.trim(), 'prev')}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold shrink-0 ${hdrBtnCls}`}
                    >
                      {effectiveUiLang === 'en' ? 'Prev' : 'السابق'}
                    </button>
                  </>
                ) : (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="submit"
                      className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-bold"
                    >
                      {effectiveUiLang === 'en' ? 'Web' : 'ويب'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const q = findQuery.trim() || extractQueryFromUrl(tab.url, tab.searchQuery);
                        if (!q) return;
                        const hasAr = /[\u0600-\u06FF]/.test(q);
                        const bingMkt = effectiveUiLang === 'en' ? 'en-US' : safeSearchOff ? 'en-GB' : hasAr ? 'ar-SA' : 'en-GB';
                        const bingCc = effectiveUiLang === 'en' ? 'US' : safeSearchOff ? 'GB' : hasAr ? 'SA' : 'GB';
                        const bingSetLang = effectiveUiLang === 'en' ? 'en' : hasAr ? 'ar' : 'en';
                        const url = `https://www.bing.com/images/search?q=${encodeURIComponent(q)}&mkt=${bingMkt}&cc=${bingCc}&setlang=${bingSetLang}${safeSearchOff ? '&adlt=off' : ''}`;
                        internalNavUrlsRef.current.delete(url);
                        setIframeSrcMap((prev) => ({ ...prev, [tab.id]: url }));
                        onNavigateInTab?.(tab.id, url);
                      }}
                      className="px-2 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                    >
                      {effectiveUiLang === 'en' ? 'Images' : 'صور'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const q = findQuery.trim() || extractQueryFromUrl(tab.url, tab.searchQuery);
                        if (!q) return;
                        const hasAr = /[\u0600-\u06FF]/.test(q);
                        const bingMkt = effectiveUiLang === 'en' ? 'en-US' : safeSearchOff ? 'en-GB' : hasAr ? 'ar-SA' : 'en-GB';
                        const bingCc = effectiveUiLang === 'en' ? 'US' : safeSearchOff ? 'GB' : hasAr ? 'SA' : 'GB';
                        const bingSetLang = effectiveUiLang === 'en' ? 'en' : hasAr ? 'ar' : 'en';
                        const url = `https://www.bing.com/videos/search?q=${encodeURIComponent(q)}&mkt=${bingMkt}&cc=${bingCc}&setlang=${bingSetLang}${safeSearchOff ? '&adlt=off' : ''}`;
                        internalNavUrlsRef.current.delete(url);
                        setIframeSrcMap((prev) => ({ ...prev, [tab.id]: url }));
                        onNavigateInTab?.(tab.id, url);
                      }}
                      className="px-2 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold"
                    >
                      {effectiveUiLang === 'en' ? 'Videos' : 'فيديو'}
                    </button>
                  </div>
                )}
              </form>

              {findNotFound && (
                <span className="text-[11px] text-amber-500 font-bold">
                  {effectiveUiLang === 'en' ? 'No match' : 'لا توجد مطابقة'}
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowFindBar(false)}
                className={`p-1 rounded-lg transition ${isAppLight ? 'hover:bg-[#E2E8F0] text-[#475569]' : 'hover:bg-[#334155] text-[#94A3B8]'}`}
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Optional Engine Switcher Strip (toggled from ⋮ Page Tools) */}
          {showEnginesBar && !inSplitPane && (
            <div
              className={`px-2.5 py-1.5 border-t flex items-center gap-1 overflow-x-auto no-scrollbar snap-x ${
                isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#0F172A] border-[#334155]'
              }`}
            >
              {searchEngines
                .filter((e) => !e.isOnion)
                .map((engine) => {
                  const isActiveEng =
                    (instantEngineOverride[tab.id] || detectSearchEngineFromUrl(tab.url)?.engine.id || '') ===
                      (engine.id === 'ddg' ? 'duckduckgo' : engine.id === 'wiki' ? 'wikipedia' : engine.id) ||
                    (!instantEngineOverride[tab.id] && tab.url.toLowerCase().includes(engine.hostMatch));
                  return (
                    <button
                      key={engine.id}
                      type="button"
                      onClick={() => handleSwitchEngine(tab, engine.buildUrl, engine.id)}
                      title={engine.label}
                      className={`snap-start shrink-0 px-2.5 py-0.5 rounded-lg text-[10.5px] font-semibold transition border whitespace-nowrap ${
                        isActiveEng
                          ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                          : hdrBtnCls
                      }`}
                    >
                      {engine.label}
                    </button>
                  );
                })}
              <span className="w-px h-4 bg-current/15 shrink-0 mx-0.5" aria-hidden="true" />
              {searchEngines
                .filter((e) => e.isOnion)
                .map((engine) => {
                  const isCurrent = tab.url.toLowerCase().includes(engine.hostMatch);
                  return (
                    <button
                      key={engine.id}
                      type="button"
                      onClick={() => handleSwitchEngine(tab, engine.buildUrl, engine.id)}
                      title={`${engine.label} (Tor .onion)`}
                      className={`snap-start shrink-0 px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition border whitespace-nowrap inline-flex items-center gap-1 ${
                        isCurrent
                          ? 'bg-purple-600 text-white border-purple-400 shadow-xs'
                          : isAppLight
                          ? 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100'
                          : 'bg-purple-950/60 text-purple-200 border-purple-700/50 hover:bg-purple-900/80'
                      }`}
                    >
                      <span>{engine.label}</span>
                      <span className="text-[9px] font-bold">Tor</span>
                    </button>
                  );
                })}
            </div>
          )}
        </div>

        {/* Main Viewport: Pre-Display Site Type Alert OR Real Proxied Website Iframe OR Reader Mode OR Internal Document */}
        {isLiveExternal && !isReaderMode && needsPreViewNotice ? (
          <div className="flex-1 overflow-y-auto bg-[#0b101d] flex items-center justify-center p-2.5 sm:p-4">
            <div className="w-full max-w-md rounded-xl bg-[#0f172a] border border-slate-700/80 shadow-xl p-3 sm:p-4 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center shrink-0">
                  {siteInfo.category === 'video' ? (
                    <VideoIcon className="w-4 h-4" />
                  ) : siteInfo.category === 'media_stock' ? (
                    <ImageIcon className="w-4 h-4" />
                  ) : siteInfo.category === 'file' ? (
                    <FileDown className="w-4 h-4" />
                  ) : (
                    <ShieldAlert className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-[11px] font-bold text-amber-300">{t.preNoticeTitle}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold ${badgeToneCls[siteInfo.badgeTone]}`}>
                      {t.siteTypeLabel} {effectiveUiLang === 'en' ? siteInfo.labelEn : siteInfo.labelAr}
                    </span>
                    <span className="text-[10.5px] font-mono text-sky-300 truncate" dir="ltr">
                      {loadingHost}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed">
                {effectiveUiLang === 'en' ? siteInfo.descEn : siteInfo.descAr}
              </p>

              <div className="px-3 py-2 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px] font-mono text-slate-400 break-all" dir="ltr">
                {effectiveIframeUrl}
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleApproveHost(currentHostnameLower)}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{t.approveAndViewBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleApproveHost(currentHostnameLower, { withTranslateAr: true })}
                  className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition"
                >
                  <Languages className="w-4 h-4 shrink-0" />
                  <span>{t.approveAndTranslateBtn}</span>
                </button>

                {(siteInfo.category === 'file' || siteInfo.category === 'video' || siteInfo.category === 'media_stock') &&
                  onSaveDownload && (
                    <button
                      type="button"
                      onClick={() => {
                        const rawName = effectiveIframeUrl.split('/').pop()?.split('?')[0] || '';
                        const ext =
                          inferredDownloadCat === 'video'
                            ? '.mp4'
                            : inferredDownloadCat === 'image'
                            ? '.jpg'
                            : '.apk';
                        const fileName = rawName.includes('.')
                          ? rawName.slice(0, 64)
                          : `${currentHostnameLower}${ext}`;
                        onSaveDownload(effectiveIframeUrl, fileName, inferredDownloadCat);
                      }}
                      className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-700/50 text-xs font-semibold flex items-center justify-center gap-2 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.directDownloadFileBtn}</span>
                    </button>
                  )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleApproveHost(currentHostnameLower, { skipFutureNotices: true })}
                    className="text-slate-400 hover:text-slate-200 underline"
                  >
                    {t.alwaysApproveBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextRoute: ConnectionRouteId = connectionRoute === 'firefox' ? 'ipv4' : 'firefox';
                      handleChangeConnectionRoute(nextRoute);
                      handleApproveHost(currentHostnameLower);
                    }}
                    className="text-sky-400 hover:text-sky-300 flex items-center gap-1 font-semibold"
                  >
                    <span>{effectiveUiLang === 'en' ? 'Open via alternate route' : 'فتح مباشر بمسار بديل'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : isLiveExternal && !isReaderMode ? (
          <div className="relative flex-1 w-full min-h-0 bg-slate-950 flex flex-col overflow-hidden">
          {adPickerActive && (
            <div className="px-2 py-1 bg-rose-950/95 border-b border-rose-700/80 text-rose-100 text-[10px] flex items-center justify-between gap-2 shrink-0 z-20">
              <div className="flex items-center gap-1 font-semibold min-w-0">
                <Crosshair className="w-3 h-3 text-rose-400 shrink-0" />
                <span className="truncate">
                  {effectiveUiLang === 'en'
                    ? 'Ad Picker: tap any ad to block'
                    : 'تحديد الإعلانات: المس أي إعلان لحجبه'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowBlacklistModal(true)}
                  className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-rose-200 border border-rose-700/60 font-bold text-[10px]"
                >
                  {effectiveUiLang === 'en' ? `List (${adBlacklist.length})` : `القائمة (${adBlacklist.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setAdPickerActive(false)}
                  className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px]"
                >
                  {effectiveUiLang === 'en' ? 'Cancel' : 'إلغاء'}
                </button>
              </div>
            </div>
          )}
          <div className="relative flex-1 w-full min-h-0 flex justify-center overflow-hidden">
            {adBlockedToast && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 px-2.5 py-0.5 rounded-full bg-rose-950/95 border border-rose-500/70 text-rose-100 text-[10px] font-bold shadow-lg flex items-center gap-1 pointer-events-none">
                <Ban className="w-3 h-3 text-rose-400 shrink-0" />
                <span className="truncate max-w-[180px]">تم الحظر: {adBlockedToast}</span>
              </div>
            )}
            {overlayDismissToast && (
              <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-amber-950/95 border border-amber-500/70 text-amber-100 text-[10.5px] font-bold shadow-lg flex items-center gap-1.5 pointer-events-none">
                <Layers className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="truncate max-w-[240px]">{overlayDismissToast}</span>
              </div>
            )}
            {detectedAdblockHost && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 max-w-[92%] flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-amber-950/95 border border-amber-500/70 text-amber-100 text-[11px] shadow-xl">
                <span className="font-bold">
                  {effectiveUiLang === 'en'
                    ? `Ad-blocker wall detected on ${detectedAdblockHost}`
                    : `اكتُشفت رسالة مانع إعلانات في ${detectedAdblockHost}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    toggleOriginWhitelist(detectedAdblockHost, true);
                    setFrameReloadKey((k) => k + 1);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10.5px] transition"
                >
                  {effectiveUiLang === 'en'
                    ? 'Disable for this site only'
                    : 'إيقاف الحجب لهذا الموقع فقط'}
                </button>
                <button
                  type="button"
                  onClick={() => setDetectedAdblockHost(null)}
                  className="p-0.5 rounded hover:bg-amber-900/60 text-amber-200"
                  title="إغلاق"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {(isFrameLoading || Boolean(hybridDocMap[tab.id]?.loading)) &&
              !detectSearchEngineFromUrl(effectiveIframeUrl) &&
              !extractYouTubeVideoId(effectiveIframeUrl) && (
              <div className="absolute inset-x-0 top-0 z-40 h-[2px] bg-transparent overflow-hidden pointer-events-none">
                <div
                  className="h-full bg-gradient-to-l from-[#2563EB] via-sky-400 to-cyan-400 transition-all duration-300 ease-out"
                  style={{ width: `${loadProgressMap[tab.id] ?? 32}%` }}
                />
              </div>
            )}
            {layoutBrokenMap[tab.id] &&
              !detectSearchEngineFromUrl(effectiveIframeUrl) &&
              !extractYouTubeVideoId(effectiveIframeUrl) && (
              <div
                dir={uiDir}
                className={`absolute top-1.5 inset-x-2 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-[11px] shadow-lg backdrop-blur ${
                  isAppLight
                    ? 'bg-white/95 border-[#CBD5E1] text-[#0F172A]'
                    : 'bg-[#0F172A]/95 border-[#334155] text-[#F8FAFC]'
                }`}
              >
                <span className="font-bold truncate">
                  {effectiveUiLang === 'en'
                    ? 'Switched view for full styling'
                    : 'تم ضبط العرض لإظهار التنسيق الكامل'}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      hybridActiveRef.current[tab.id] = false;
                      setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                      setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: false }));
                      setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                      setFrameReloadKey((k) => k + 1);
                    }}
                    className={`px-2 py-0.5 rounded-md border font-bold transition ${
                      !proxyFallbackMap[tab.id] && !hybridActiveMap[tab.id]
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : hdrBtnCls
                    }`}
                  >
                    {effectiveUiLang === 'en' ? 'Direct' : 'مباشر'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      hybridActiveRef.current[tab.id] = false;
                      setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                      setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: true }));
                      setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                      setFrameReloadKey((k) => k + 1);
                    }}
                    className={`px-2 py-0.5 rounded-md border font-bold transition ${
                      proxyFallbackMap[tab.id] && !hybridActiveMap[tab.id]
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : hdrBtnCls
                    }`}
                  >
                    {effectiveUiLang === 'en' ? 'Full Style' : 'تنسيق كامل'}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleReaderMode}
                    className={`px-2 py-0.5 rounded-md border font-bold transition ${hdrBtnCls}`}
                  >
                    {effectiveUiLang === 'en' ? 'Reader' : 'بطاقات قراءة'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLayoutBrokenMap((prev) => {
                        const next = { ...prev };
                        delete next[tab.id];
                        return next;
                      })
                    }
                    className="p-0.5 rounded hover:bg-current/10"
                    title={effectiveUiLang === 'en' ? 'Dismiss' : 'إغلاق'}
                    aria-label={effectiveUiLang === 'en' ? 'Dismiss' : 'إغلاق'}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Instant Native-like Engine Search Panel (replaces blocked Google/Yandex/Bing/Brave/DDG iframes) */}
            {(() => {
              const detectedEng = detectSearchEngineFromUrl(effectiveIframeUrl);
              const activeEngId = instantEngineOverride[tab.id] || detectedEng?.engine.id || null;
              if (!activeEngId) return null;
              const engDef = getUnifiedSearchEngine(activeEngId);
              const queryVal =
                instantQueryMap[tab.id] !== undefined
                  ? instantQueryMap[tab.id]
                  : detectedEng?.query || '';
              const resultState = instantResultsMap[tab.id];
              const cleanTargetUrl = queryVal.trim() ? engDef.buildUrl(queryVal.trim(), safeSearchOff) : engDef.homeUrl;

              return (
                <div
                  dir={uiDir}
                  onScroll={(e) => handleScrollContainer(tab.id, e)}
                  className={`absolute inset-0 z-30 flex flex-col overflow-y-auto ${
                    isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
                  }`}
                >
                  <div className="max-w-3xl w-full mx-auto px-3 sm:px-5 py-4 space-y-4">
                    {/* Optimistic Engine Switcher Pills */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {UNIFIED_SEARCH_ENGINES.map((eng) => {
                        const selected = eng.id === engDef.id;
                        return (
                          <button
                            key={eng.id}
                            type="button"
                            onClick={() => void runInstantEngineSearch(tab.id, eng.id, queryVal)}
                            className={`px-3 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 transition ${
                              selected
                                ? isAppLight
                                  ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-xs'
                                  : 'bg-[#2563EB] text-white border-[#2563EB] shadow-xs'
                                : isAppLight
                                ? 'bg-[#FFFFFF] text-[#0F172A] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                                : 'bg-[#1E293B] text-[#F8FAFC] border-[#334155] hover:bg-[#334155]'
                            }`}
                          >
                            <span
                              className="w-4 h-4 rounded-full text-white text-[9.5px] font-extrabold inline-flex items-center justify-center shrink-0"
                              style={{ backgroundColor: eng.badgeBg }}
                            >
                              {eng.shortMark}
                            </span>
                            <span>{eng.labelAr}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Ready-to-type Instant Search Form */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const liveQ = instantInputRef.current?.value ?? queryVal;
                        void runInstantEngineSearch(tab.id, engDef.id, liveQ);
                      }}
                      className={`flex items-center gap-2 border focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-[#2563EB]/20 rounded-full px-3.5 py-2 shadow-xs ${
                        isAppLight ? 'bg-[#FFFFFF] border-[#CBD5E1]' : 'bg-[#1E293B] border-[#334155]'
                      }`}
                    >
                      <span
                        className="w-7 h-7 rounded-full text-white text-xs font-extrabold inline-flex items-center justify-center shrink-0"
                        style={{ backgroundColor: engDef.badgeBg }}
                      >
                        {engDef.shortMark}
                      </span>
                      <ImeSafeInput
                        inputRef={instantInputRef}
                        type="text"
                        value={queryVal}
                        onValueChange={(nextVal) =>
                          setInstantQueryMap((prev) => ({ ...prev, [tab.id]: nextVal }))
                        }
                        placeholder={`ابحث فوراً في \u2066${engDef.labelAr}\u2069...`}
                        className={`bidi-safe flex-1 min-w-0 bg-transparent text-sm outline-none ${
                          isAppLight
                            ? 'text-[#0F172A] caret-[#2563EB] placeholder-[#64748B]'
                            : 'text-[#F8FAFC] caret-[#60A5FA] placeholder-[#94A3B8]'
                        }`}
                        dir="auto"
                        lang="ar"
                        autoComplete="off"
                        autoCorrect="off"
                        autoFocus={!queryVal}
                        enterKeyHint="search"
                      />
                      <button
                        type="submit"
                        className="px-4 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold shrink-0 transition"
                      >
                        بحث
                      </button>
                    </form>

                    {/* Status Bar */}
                    <div className={`flex flex-wrap items-center justify-between gap-2 text-xs ${isAppLight ? 'text-[#475569]' : 'text-[#CBD5E1]'}`}>
                      <span>
                        نتائج فورية داخل التطبيق عبر <strong className={isAppLight ? 'text-[#0F172A]' : 'text-[#F8FAFC]'}>{engDef.labelAr}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const liveQ = instantInputRef.current?.value ?? queryVal;
                          void runInstantEngineSearch(tab.id, engDef.id, liveQ);
                        }}
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full border font-bold transition ${
                          isAppLight
                            ? 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
                            : 'bg-[#1E293B] border-[#334155] text-[#F8FAFC] hover:bg-[#334155]'
                        }`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>تحديث النتائج</span>
                      </button>
                    </div>

                    {/* Instant Native-like Cards */}
                    {resultState?.loading ? (
                      <div className="space-y-2.5">
                        {[1, 2, 3, 4].map((n) => (
                          <div
                            key={n}
                            className={`p-4 rounded-xl border animate-pulse space-y-2 ${
                              isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                            }`}
                          >
                            <div className={`h-3 w-28 rounded ${isAppLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                            <div className={`h-4 w-3/4 rounded ${isAppLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                            <div className={`h-3 w-full rounded ${isAppLight ? 'bg-slate-100' : 'bg-slate-800'}`} />
                          </div>
                        ))}
                      </div>
                    ) : resultState?.error ? (
                      <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm flex flex-wrap items-center justify-between gap-2">
                        <span>{resultState.error}</span>
                        <button
                          type="button"
                          onClick={() => void runInstantEngineSearch(tab.id, engDef.id, queryVal)}
                          className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1 transition"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          <span>إعادة المحاولة</span>
                        </button>
                      </div>
                    ) : resultState && resultState.items.length > 0 ? (
                      <div className="space-y-2.5">
                        {resultState.items.map((item, idx) => {
                          const openItemInApp = () => {
                            setInstantEngineOverride((prev) => {
                              const copy = { ...prev };
                              delete copy[tab.id];
                              return copy;
                            });
                            setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: false }));
                            setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                            setIframeSrcMap((prev) => ({ ...prev, [tab.id]: item.url }));
                            onNavigateInTab?.(tab.id, item.url, item.title);
                            if (extractYouTubeVideoId(item.url)) {
                              setLoadingMap((prev) => ({ ...prev, [tab.id]: false }));
                              setSlowLoadMap((prev) => ({ ...prev, [tab.id]: false }));
                            } else {
                              setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                              setSlowLoadMap((prev) => ({ ...prev, [tab.id]: false }));
                              if (isFrameRestrictedHost(item.url) || isFeedUrl(item.url)) {
                                void loadHybridForTab(tab.id, item.url, item.title);
                              }
                            }
                          };
                          return (
                            <div
                              key={`${item.url}-${idx}`}
                              onClick={openItemInApp}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openItemInApp();
                                }
                              }}
                              className={`p-4 rounded-xl border hover:border-[#2563EB] hover:shadow-sm cursor-pointer transition space-y-1.5 ${
                                isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                              }`}
                            >
                              <div className={`flex items-center justify-between gap-2 text-[11.5px] ${isAppLight ? 'text-[#475569]' : 'text-[#CBD5E1]'}`}>
                                <span dir="ltr" className="truncate font-mono text-emerald-500 font-semibold">
                                  {item.siteName || item.domain}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openItemInApp();
                                    }}
                                    className="px-2.5 py-0.5 rounded-md bg-[#2563EB]/15 hover:bg-[#2563EB] text-[#2563EB] hover:text-white text-[11px] font-bold transition"
                                  >
                                    عرض هنا
                                  </button>
                                </div>
                              </div>
                              <p className={`text-[15px] font-bold hover:underline leading-snug ${isAppLight ? 'text-[#1D4ED8]' : 'text-[#60A5FA]'}`}>
                                {item.title}
                              </p>
                              {item.snippet && (
                                <p className={`text-[13px] leading-relaxed line-clamp-2 ${isAppLight ? 'text-[#475569]' : 'text-[#CBD5E1]'}`}>
                                  {item.snippet}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        className={`p-8 rounded-2xl border text-center space-y-2 ${
                          isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                        }`}
                      >
                        <p className="text-sm font-bold">
                          اكتب عبارة بحث بالأعلى للحصول على نتائج فورية عبر {engDef.labelAr}
                        </p>
                        <p className={`text-xs ${isAppLight ? 'text-[#475569]' : 'text-[#94A3B8]'}`}>
                          يتم عرض النتائج في بطاقات سريعة بدلاً من فتح صفحة المحرك داخل إطار محجوب.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Hybrid In-App HTML Injection Viewer (renders silently ONLY once ready; never shows center loading or reader overlays) */}
            {!instantEngineOverride[tab.id] &&
              !detectSearchEngineFromUrl(effectiveIframeUrl) &&
              hybridActiveMap[tab.id] && (() => {
                const hDoc = hybridDocMap[tab.id];
                if (!hDoc || hDoc.loading) return null;
                if (hDoc.feed && hDoc.feed.items.length > 0) {
                  const feed = hDoc.feed;
                  const openArticleInApp = (artUrl: string, artTitle: string) => {
                    internalNavUrlsRef.current.add(artUrl);
                    setHybridActiveMap((prev) => ({ ...prev, [tab.id]: false }));
                    setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: false }));
                    setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
                    setIframeSrcMap((prev) => ({ ...prev, [tab.id]: artUrl }));
                    onTabMetaUpdate?.(tab.id, artUrl, artTitle, { pushHistory: true });
                    if (isFrameRestrictedHost(artUrl) || isFeedUrl(artUrl)) {
                      void loadHybridForTab(tab.id, artUrl, artTitle);
                    }
                  };
                  return (
                    <div
                      dir={uiDir}
                      onScroll={(e) => handleScrollContainer(tab.id, e)}
                      className={`absolute inset-0 z-20 overflow-y-auto ${
                        isAppLight ? 'bg-[#F8FAFC] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
                      }`}
                    >
                      <div
                        className={`sticky top-0 z-10 backdrop-blur border-b px-4 py-3 flex items-center justify-between gap-3 ${
                          isAppLight ? 'bg-white/95 border-[#E2E8F0]' : 'bg-[#1E293B]/95 border-[#334155]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-[#2563EB]/15 border border-[#2563EB]/30 text-[#2563EB] flex items-center justify-center shrink-0">
                            <Globe className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <h2 className="text-sm font-extrabold truncate">
                              {feed.feedTitle || loadingHost}
                            </h2>
                            <p className={`text-[11px] truncate font-mono ${isAppLight ? 'text-[#64748B]' : 'text-[#94A3B8]'}`} dir="ltr">
                              {loadingHost}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="px-2.5 py-1 rounded-full bg-[#2563EB]/15 text-[#2563EB] text-[11px] font-bold">
                            {feed.items.length} {effectiveUiLang === 'en' ? 'articles' : 'مقال'}
                          </span>
                          <button
                            type="button"
                            onClick={() => void loadHybridForTab(tab.id, effectiveIframeUrl, tab.title)}
                            title={effectiveUiLang === 'en' ? 'Refresh feed' : 'تحديث الخلاصة'}
                            className={`p-2 rounded-full transition ${
                              isAppLight ? 'bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A]' : 'bg-[#0F172A] hover:bg-[#334155] text-[#F8FAFC]'
                            }`}
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="max-w-3xl mx-auto p-3 sm:p-4 space-y-2.5">
                        {feed.items.map((art) => (
                          <div
                            key={art.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openArticleInApp(art.url, art.title)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openArticleInApp(art.url, art.title);
                              }
                            }}
                            className={`p-3.5 sm:p-4 rounded-2xl border hover:border-[#2563EB] hover:shadow-md transition cursor-pointer space-y-2 ${
                              isAppLight ? 'bg-[#FFFFFF] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/15 text-[#2563EB] font-bold truncate max-w-[200px]">
                                  {art.source}
                                </span>
                                {art.pubDate && (
                                  <span className={`inline-flex items-center gap-1 ${isAppLight ? 'text-[#64748B]' : 'text-[#94A3B8]'}`}>
                                    <Clock className="w-3 h-3" />
                                    <span>{art.pubDate}</span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <p className="text-[15px] font-bold leading-snug">
                              {art.title}
                            </p>
                            {art.summary && (
                              <p className={`text-[13px] leading-relaxed line-clamp-2 ${isAppLight ? 'text-[#475569]' : 'text-[#CBD5E1]'}`}>
                                {art.summary}
                              </p>
                            )}
                            <div className="pt-1 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openArticleInApp(art.url, art.title);
                                }}
                                className="px-3.5 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>{effectiveUiLang === 'en' ? 'Read in app' : 'اقرأ داخل التطبيق'}</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }
                if (!hDoc.html) return null;
                return (
                  <div className="absolute inset-0 z-20 w-full h-full bg-white">
                    <iframe
                      key={`hybrid-${tab.id}-${hDoc.url}-${safeSearchOff ? 'u1' : 'u0'}`}
                      srcDoc={hDoc.html}
                      loading="eager"
                      title={hDoc.title || tab.title}
                      sandbox="allow-scripts allow-forms"
                      referrerPolicy="no-referrer"
                      className="w-full h-full border-0 bg-white opacity-100"
                    />
                  </div>
                );
              })()}

            {/* Direct Native YouTube In-App Player (youtube-nocookie.com/embed/{VIDEO_ID}?autoplay=1) */}
            {!instantEngineOverride[tab.id] &&
              !detectSearchEngineFromUrl(effectiveIframeUrl) &&
              (() => {
                const ytId = extractYouTubeVideoId(effectiveIframeUrl);
                if (!ytId) return null;
                const ytMeta = ytMetaMap[ytId];
                const videoTitle = ytMeta?.title || tab.title || 'YouTube Video';
                return (
                  <div
                    dir={uiDir}
                    onScroll={(e) => handleScrollContainer(tab.id, e)}
                    className={`absolute inset-0 z-20 overflow-y-auto ${
                      isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
                    }`}
                  >
                    <div className="max-w-4xl mx-auto p-3 sm:p-5 space-y-4">
                      <div className="w-full aspect-video rounded-2xl overflow-hidden bg-black shadow-xl border border-[#334155]">
                        <iframe
                          key={`yt-direct-${ytId}`}
                          src={`https://www.youtube.com/embed/${encodeURIComponent(ytId)}?playsinline=1&rel=0&modestbranding=1&autoplay=1`}
                          title={videoTitle}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          referrerPolicy="strict-origin-when-cross-origin"
                          className="w-full h-full border-0"
                        />
                      </div>

                      <div
                        className={`p-4 rounded-2xl border space-y-3 ${
                          isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <h1 className="text-base sm:text-lg font-extrabold leading-snug" dir="auto">
                              {videoTitle}
                            </h1>
                            <div className={`flex flex-wrap items-center gap-2 text-xs ${isAppLight ? 'text-[#475569]' : 'text-[#94A3B8]'}`}>
                              {ytMeta?.author && (
                                <span className="font-bold text-[#2563EB]">{ytMeta.author}</span>
                              )}
                              <span dir="ltr" className="font-mono opacity-80">
                                youtube-nocookie.com • {ytId}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {onBackToSearch && (
                            <button
                              type="button"
                              onClick={onBackToSearch}
                              className="px-3.5 py-1.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                            >
                              <Globe className="w-3.5 h-3.5" />
                              <span>{t.resultsBtn}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSummarize(`${videoTitle}\n${effectiveIframeUrl}`, videoTitle)}
                            className={`px-3.5 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                              isAppLight
                                ? 'bg-white hover:bg-[#EFF6FF] border-[#CBD5E1] text-[#0F172A]'
                                : 'bg-[#0F172A] hover:bg-[#334155] border-[#334155] text-[#F8FAFC]'
                            }`}
                          >
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            <span>{t.summarizeLabel}</span>
                          </button>
                          {onSaveDownload && (
                            <button
                              type="button"
                              onClick={() => onSaveDownload(effectiveIframeUrl, `${videoTitle.slice(0, 48)}.mp4`, 'video')}
                              className={`px-3.5 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                                isAppLight
                                  ? 'bg-white hover:bg-emerald-50 border-[#CBD5E1] text-emerald-700'
                                  : 'bg-[#0F172A] hover:bg-[#334155] border-[#334155] text-emerald-400'
                              }`}
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{t.downloadLabel}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {!instantEngineOverride[tab.id] &&
              !detectSearchEngineFromUrl(effectiveIframeUrl) &&
              !extractYouTubeVideoId(effectiveIframeUrl) &&
              !(
                hybridActiveMap[tab.id] &&
                hybridDocMap[tab.id] &&
                !hybridDocMap[tab.id].loading &&
                ((hybridDocMap[tab.id].html && hybridDocMap[tab.id].html.trim().length > 0) ||
                  (hybridDocMap[tab.id].feed && hybridDocMap[tab.id].feed!.items.length > 0))
              ) && (
              <div
                className={`h-full transition-all duration-200 ${
                  browserDarkMode ? 'bg-[#0b101d]' : 'bg-white'
                } ${
                  paneViewMode === 'mobile' && viewportWidth >= 768 && !inSplitPane
                    ? 'w-[412px] max-w-full border-x border-slate-700 shadow-2xl mx-auto'
                    : 'w-full'
                }`}
              >
                <iframe
                  ref={iframeRef}
                  key={`${tab.id}-${proxyFallbackMap[tab.id] ? 'px' : 'dr'}-${webLang}-${paneViewMode}-${manualUnlocked ? 'u' : 's'}-${safeSearchOff ? 'ss0' : 'ss1'}-${effectiveRoute}-${effectiveDoh}-${effectiveVpnRegion}-${vpnEnabled ? 'v1' : 'v0'}-${frameReloadKey}`}
                  src={
                    !tab.isSleeping && (tab.id === activeTab.id || (isSplitView && tab.id === secondTab?.id))
                      ? directIframeSrc
                      : 'about:blank'
                  }
                  loading="eager"
                  title={tab.title}
                  sandbox={
                    safeSearchOff
                      ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-presentation'
                      : 'allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation'
                  }
                  allow="fullscreen; autoplay; encrypted-media; picture-in-picture; camera; microphone; display-capture; speaker-selection; clipboard-read; clipboard-write"
                  referrerPolicy="no-referrer"
                  onError={() => {
                    setLoadingMap((prev) => ({ ...prev, [tab.id]: false }));
                    if (!proxyFallbackMap[tab.id]) {
                      setProxyFallbackMap((prev) => ({ ...prev, [tab.id]: true }));
                    }
                    if (layoutBrokenMap[tab.id]?.url !== effectiveIframeUrl) {
                      void loadHybridForTab(tab.id, effectiveIframeUrl, tab.title);
                    }
                  }}
                  onLoad={() => {
                    setLoadProgressMap((prev) => ({ ...prev, [tab.id]: 100 }));
                    setLoadingMap((prev) => ({ ...prev, [tab.id]: false }));
                    setSlowLoadMap((prev) => ({ ...prev, [tab.id]: false }));
                    if (iframeRef.current?.contentWindow) {
                      try {
                        iframeRef.current.contentWindow.postMessage(
                          { type: 'alaghalab-dark-mode', active: browserDarkMode },
                          '*'
                        );
                        iframeRef.current.contentWindow.postMessage(
                          {
                            type: 'alaghalab-apply-adblock',
                            enabled: adBlockEnabled && !isHostWhitelisted(currentHostnameLower),
                            rules: adBlacklist,
                            whitelistedHosts: adblockWhitelist,
                          },
                          '*'
                        );
                        if (adPickerActive) {
                          iframeRef.current.contentWindow.postMessage(
                            { type: 'alaghalab-ad-picker', active: true },
                            '*'
                          );
                        }
                        if (autoTranslateAr) {
                          iframeRef.current.contentWindow.postMessage(
                            { type: 'alaghalab-translate-page', active: true, targetLang: 'ar' },
                            '*'
                          );
                        }
                      } catch {
                        // ignore
                      }
                    }
                  }}
                  className={`w-full h-full border-0 ${browserDarkMode ? 'bg-[#0b101d]' : 'bg-white'}`}
                />
              </div>
            )}

            {/* Live In-Site Media Gallery Drawer (images & videos extracted directly from the active site) */}
            {showMediaPanel && (() => {
              const pm = pageMediaMap[tab.id] || { url: tab.url, images: [], videos: [] };
              const q = mediaFilter.trim().toLowerCase();
              const filteredImgs = pm.images.filter(
                (it) => !q || (it.title || '').toLowerCase().includes(q) || it.url.toLowerCase().includes(q)
              );
              const filteredVids = pm.videos.filter(
                (it) => !q || (it.title || '').toLowerCase().includes(q) || it.url.toLowerCase().includes(q)
              );
              const displayImgs = mediaTab === 'videos' ? [] : filteredImgs;
              const displayVids = mediaTab === 'images' ? [] : filteredVids;

              return (
                <aside className="absolute inset-y-0 left-0 z-30 w-full sm:w-[360px] max-w-full bg-[#0f172a] border-r border-slate-700/90 shadow-2xl flex flex-col">
                  <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#0b1120]">
                    <div className="flex items-center gap-2 min-w-0">
                      <ImageIcon className="w-4 h-4 text-purple-400 shrink-0" />
                      <span className="text-xs font-bold text-white truncate">
                        {effectiveUiLang === 'en' ? 'Page Media Gallery' : 'وسائط الموقع المباشرة'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {pm.videos.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowMediaPanel(false);
                            setStudioActiveIdx(0);
                            setStudioPlaying(true);
                            setShowVideoStudio(true);
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-bold inline-flex items-center gap-1"
                        >
                          <Film className="w-3 h-3" />
                          <span>{effectiveUiLang === 'en' ? 'Studio' : 'استديو'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={requestMediaRescan}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition"
                        title={effectiveUiLang === 'en' ? 'Rescan page media' : 'إعادة فحص الوسائط'}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowMediaPanel(false)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition"
                        aria-label="إغلاق"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Filter & Tabs */}
                  <div className="p-2.5 border-b border-slate-800 space-y-2 bg-[#0d1322]">
                    <div className="grid grid-cols-3 gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setMediaTab('all')}
                        className={`py-1 rounded-md transition ${mediaTab === 'all' ? 'bg-purple-600 text-white' : 'text-slate-300 hover:text-white'}`}
                      >
                        {effectiveUiLang === 'en' ? 'All' : 'الكل'} ({pm.images.length + pm.videos.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMediaTab('images')}
                        className={`py-1 rounded-md transition ${mediaTab === 'images' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'}`}
                      >
                        {effectiveUiLang === 'en' ? 'Images' : 'صور'} ({pm.images.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMediaTab('videos')}
                        className={`py-1 rounded-md transition ${mediaTab === 'videos' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'}`}
                      >
                        {effectiveUiLang === 'en' ? 'Videos' : 'فيديو'} ({pm.videos.length})
                      </button>
                    </div>
                    <ImeSafeInput
                      type="text"
                      value={mediaFilter}
                      onValueChange={(nextVal) => setMediaFilter(nextVal)}
                      dir="auto"
                      lang="ar"
                      autoComplete="off"
                      autoCorrect="off"
                      placeholder={effectiveUiLang === 'en' ? 'Filter images/videos...' : 'تصفية الصور والفيديوهات...'}
                      className="bidi-safe w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11.5px] text-slate-100 caret-purple-400 placeholder-slate-500 outline-none focus:border-purple-500"
                    />
                  </div>

                  {/* Vivid, Unblurred Media Grid */}
                  <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
                    {displayVids.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold text-sky-300 flex items-center gap-1">
                          <VideoIcon className="w-3.5 h-3.5" />
                          <span>{effectiveUiLang === 'en' ? 'Videos' : 'مقاطع الفيديو'} ({displayVids.length})</span>
                        </p>
                        <div className="grid grid-cols-1 gap-2">
                          {displayVids.map((vid, idx) => (
                            <div
                              key={`${vid.url}-${idx}`}
                              className="group relative rounded-xl overflow-hidden bg-black border border-slate-700/80 hover:border-sky-500 transition"
                            >
                              <button
                                type="button"
                                onClick={() => setActiveLightbox({ kind: 'video', items: displayVids, index: idx })}
                                className="w-full text-right block"
                              >
                                <div className="relative aspect-video bg-slate-950 flex items-center justify-center overflow-hidden">
                                  {vid.poster ? (
                                    <img
                                      src={apiUrl(`/api/media?url=${encodeURIComponent(vid.poster)}&unlock=1`)}
                                      alt={vid.title || 'video'}
                                      onError={(e) => {
                                        const el = e.currentTarget;
                                        if (el.dataset.fb !== '1') {
                                          el.dataset.fb = '1';
                                          el.src = vid.poster || '';
                                        }
                                      }}
                                      className="w-full h-full object-cover opacity-100"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <VideoIcon className="w-8 h-8 text-sky-400/70" />
                                  )}
                                  <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                                    <span className="w-10 h-10 rounded-full bg-sky-600/95 text-white flex items-center justify-center shadow-lg">
                                      <Play className="w-4 h-4 fill-white" />
                                    </span>
                                  </div>
                                </div>
                                <div className="px-2.5 py-1.5 bg-slate-900 flex items-center justify-between gap-2">
                                  <span className="text-[11px] text-slate-200 truncate">{vid.title || vid.url}</span>
                                </div>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {displayImgs.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-bold text-emerald-300 flex items-center gap-1">
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>{effectiveUiLang === 'en' ? 'Images' : 'الصور'} ({displayImgs.length})</span>
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {displayImgs.map((img, idx) => (
                            <button
                              key={`${img.url}-${idx}`}
                              type="button"
                              onClick={() => setActiveLightbox({ kind: 'image', items: displayImgs, index: idx })}
                              className="group relative aspect-square rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-emerald-500 transition"
                              title={img.title || img.url}
                            >
                              <img
                                src={apiUrl(`/api/media?url=${encodeURIComponent(img.url)}&unlock=1`)}
                                alt={img.title || ''}
                                onError={(e) => {
                                  const el = e.currentTarget;
                                  if (el.dataset.fb !== '1') {
                                    el.dataset.fb = '1';
                                    el.src = img.url;
                                  }
                                }}
                                className="w-full h-full object-cover opacity-100"
                                loading="lazy"
                              />
                              {img.width && img.height ? (
                                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-slate-100">
                                  {img.width}×{img.height}
                                </span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {displayImgs.length === 0 && displayVids.length === 0 && (
                      <div className="text-center py-10 px-4 space-y-2 text-slate-400">
                        <ImageIcon className="w-8 h-8 mx-auto opacity-50" />
                        <p className="text-xs font-semibold">
                          {effectiveUiLang === 'en'
                            ? 'No images or videos detected yet on this page.'
                            : 'لم يتم رصد صور أو مقاطع فيديو في هذه الصفحة بعد.'}
                        </p>
                        <button
                          type="button"
                          onClick={requestMediaRescan}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 text-[11px] font-semibold"
                        >
                          {effectiveUiLang === 'en' ? 'Scan Again' : 'إعادة الفحص الآن'}
                        </button>
                      </div>
                    )}
                  </div>
                </aside>
              );
            })()}

            {/* Video Studio Auto-Play Feed Overlay (scroll/snap pauses previous & plays focused video automatically) */}
            {showVideoStudio && (() => {
              const pm = pageMediaMap[tab.id] || { url: tab.url, images: [], videos: [] };
              const studioVideos = pm.videos;
              const scrollToCard = (targetIdx: number) => {
                const clamped = Math.max(0, Math.min(studioVideos.length - 1, targetIdx));
                setStudioActiveIdx(clamped);
                setStudioPlaying(true);
                const el = studioFeedRef.current?.querySelector<HTMLElement>(`[data-studio-idx="${clamped}"]`);
                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              };

              return (
                <div
                  className="absolute inset-0 z-40 bg-[#050811] flex flex-col overflow-hidden"
                  dir={uiDir}
                >
                  {/* Video Studio Compact Header */}
                  <div className="h-10 px-2.5 sm:px-3 border-b border-slate-800 bg-[#0b1120] flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10.5px] font-bold flex items-center gap-1 shrink-0">
                        <Film className="w-3 h-3" />
                        <span>{effectiveUiLang === 'en' ? 'Video Studio' : 'استديو الفيديو'}</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-300 shrink-0">
                        {studioVideos.length > 0 ? `${studioActiveIdx + 1} / ${studioVideos.length}` : '0'}
                      </span>
                      <span className="hidden sm:inline text-[10.5px] text-emerald-300 truncate">
                        {effectiveUiLang === 'en'
                          ? 'Auto-plays focused clip on scroll'
                          : 'تشغيل تلقائي للمقطع عند التوقف عليه'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setStudioPlaying((p) => !p)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[10.5px] font-semibold inline-flex items-center gap-1"
                        title={studioPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
                      >
                        {studioPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                        <span className="hidden sm:inline">{studioPlaying ? 'إيقاف' : 'تشغيل'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setStudioMuted((m) => !m)}
                        className={`px-2 py-1 rounded-lg border text-[10.5px] font-semibold inline-flex items-center gap-1 ${
                          studioMuted
                            ? 'bg-slate-800 text-slate-300 border-slate-700'
                            : 'bg-sky-600 text-white border-sky-500'
                        }`}
                        title={studioMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                      >
                        {studioMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                        <span className="hidden sm:inline">{studioMuted ? 'صامت' : 'صوت'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={requestMediaRescan}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                        title={effectiveUiLang === 'en' ? 'Rescan videos' : 'تحديث قائمة الفيديوهات'}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowVideoStudio(false)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-700 text-white"
                        aria-label="إغلاق استديو الفيديو"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Snap-Scroll Auto-Play Feed */}
                  {studioVideos.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3 text-slate-400">
                      <Film className="w-10 h-10 text-rose-400/70" />
                      <p className="text-xs sm:text-sm font-semibold text-slate-200">
                        {effectiveUiLang === 'en'
                          ? 'No real video streams detected yet on this page.'
                          : 'لم يتم رصد مقاطع فيديو حقيقية في هذه الصفحة بعد.'}
                      </p>
                      <button
                        type="button"
                        onClick={requestMediaRescan}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>{effectiveUiLang === 'en' ? 'Scan Page Again' : 'إعادة استشعار الفيديوهات'}</span>
                      </button>
                    </div>
                  ) : (
                    <div
                      ref={studioFeedRef}
                      className="flex-1 overflow-y-auto snap-y snap-mandatory p-2 sm:p-4 space-y-3 sm:space-y-4 scroll-smooth"
                    >
                      {studioVideos.map((vid, idx) => {
                        const isFocused = idx === studioActiveIdx;
                        const isDirectFile = /\.(mp4|webm|mov|m4v|mkv|ogv|m3u8)(\?|$)/i.test(vid.url);
                        const posterSrc = vid.poster
                          ? apiUrl(`/api/media?url=${encodeURIComponent(vid.poster)}&inline=1&unlock=1`)
                          : '';

                        return (
                          <div
                            key={`${vid.url}-${idx}`}
                            data-studio-idx={idx}
                            onClick={() => {
                              if (studioActiveIdx !== idx) scrollToCard(idx);
                            }}
                            className={`snap-center max-w-2xl mx-auto rounded-2xl overflow-hidden border transition-all ${
                              isFocused
                                ? 'bg-[#0a0f1d] border-rose-500/80 shadow-2xl ring-1 ring-rose-500/30'
                                : 'bg-[#080c17] border-slate-800/80 opacity-75 hover:opacity-100'
                            }`}
                          >
                            {/* Stage */}
                            <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                              {isDirectFile ? (
                                <SmartVideoPlayer
                                  rawUrl={vid.url}
                                  poster={vid.poster}
                                  active={isFocused && studioPlaying}
                                  muted={studioMuted}
                                  autoPlay={isFocused && studioPlaying}
                                  loop
                                  preload={Math.abs(idx - studioActiveIdx) <= 1 ? 'auto' : 'metadata'}
                                  videoRef={(el) => {
                                    studioVideoRefs.current[idx] = el;
                                  }}
                                  className="w-full h-full object-contain bg-black opacity-100"
                                />
                              ) : isFocused && studioPlaying ? (
                                vid.youtubeId ? (
                                  <iframe
                                    src={`https://www.youtube.com/embed/${encodeURIComponent(vid.youtubeId)}?playsinline=1&rel=0&modestbranding=1&autoplay=1&mute=${studioMuted ? 1 : 0}`}
                                    title={vid.title || 'YouTube'}
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                                    allowFullScreen
                                    referrerPolicy="strict-origin-when-cross-origin"
                                    className="w-full h-full border-0"
                                  />
                                ) : /player\.vimeo\.com\/video\//i.test(vid.url) ? (
                                  <iframe
                                    src={`${vid.url}${vid.url.includes('?') ? '&' : '?'}autoplay=1&muted=${studioMuted ? 1 : 0}`}
                                    title={vid.title || 'Vimeo'}
                                    allow="autoplay; fullscreen; picture-in-picture"
                                    allowFullScreen
                                    className="w-full h-full border-0"
                                  />
                                ) : (
                                  <iframe
                                    src={apiUrl(
                                      `/api/browse?url=${encodeURIComponent(vid.url)}&lang=${encodeURIComponent(webLang)}&view=mobile&unlock=1&safesearch=${safeSearchOff ? 'off' : 'on'}&dark=${browserDarkMode ? '1' : '0'}`
                                    )}
                                    title={vid.title || 'Video'}
                                    sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-presentation"
                                    allow="autoplay; fullscreen"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full border-0 bg-[#0b101d]"
                                  />
                                )
                              ) : (
                                <>
                                  {posterSrc ? (
                                    <img
                                      src={posterSrc}
                                      alt={vid.title || ''}
                                      className="w-full h-full object-cover opacity-100"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <VideoIcon className="w-10 h-10 text-slate-600" />
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      scrollToCard(idx);
                                    }}
                                    className="absolute inset-0 flex items-center justify-center bg-black/35 hover:bg-black/20 transition"
                                  >
                                    <span className="w-12 h-12 rounded-full bg-rose-600/95 text-white flex items-center justify-center shadow-xl">
                                      <Play className="w-5 h-5 fill-white ms-0.5" />
                                    </span>
                                  </button>
                                </>
                              )}

                              <span
                                className={`absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold pointer-events-none ${
                                  isFocused
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-black/75 text-slate-300'
                                }`}
                              >
                                {isFocused
                                  ? effectiveUiLang === 'en' ? 'Playing Now' : 'يعمل الآن'
                                  : `#${idx + 1}`}
                              </span>
                            </div>

                            {/* Compact Action Bar per Clip */}
                            <div className="px-3 py-2 bg-[#0f172a] flex items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="text-[11.5px] font-bold text-slate-100 truncate">
                                  {vid.title || vid.url}
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      scrollToCard(idx - 1);
                                    }}
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                                    title="المقطع السابق"
                                  >
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {idx < studioVideos.length - 1 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      scrollToCard(idx + 1);
                                    }}
                                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                                    title="المقطع التالي"
                                  >
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {onSaveDownload && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const rawName = vid.url.split('/').pop()?.split('?')[0] || '';
                                      const fileName = rawName.includes('.') ? rawName.slice(0, 64) : `video-${Date.now()}.mp4`;
                                      onSaveDownload(vid.url, fileName, 'video');
                                    }}
                                    className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] font-bold inline-flex items-center gap-1"
                                    title="حفظ في التحميلات"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span className="hidden sm:inline">{t.downloadLabel}</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Full-Screen Crisp Image / Video Lightbox Modal */}
            {activeLightbox && (() => {
              const current = activeLightbox.items[activeLightbox.index];
              if (!current) return null;
              const isVid = activeLightbox.kind === 'video';
              const proxiedUrl = apiUrl(`/api/media?url=${encodeURIComponent(current.url)}&inline=1&unlock=1`);
              return (
                <div
                  className="fixed inset-0 z-50 bg-black/95 flex flex-col"
                  onClick={() => setActiveLightbox(null)}
                  dir={uiDir}
                >
                  <div
                    className="px-4 py-3 border-b border-slate-800 bg-[#090d16] flex items-center justify-between gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-xs font-mono text-sky-300 shrink-0">
                        {activeLightbox.index + 1} / {activeLightbox.items.length}
                      </span>
                      <span className="text-xs font-semibold text-white truncate">
                        {current.title || current.url}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(current.url).catch(() => {});
                          setCopiedMediaUrl(true);
                          if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
                          copiedTimerRef.current = window.setTimeout(() => setCopiedMediaUrl(false), 1600);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        {copiedMediaUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{copiedMediaUrl ? 'تم النسخ' : 'نسخ'}</span>
                      </button>
                      {onSaveDownload && (
                        <button
                          type="button"
                          onClick={() => {
                            const rawName = current.url.split('/').pop()?.split('?')[0] || '';
                            const fileName = rawName.includes('.')
                              ? rawName.slice(0, 64)
                              : isVid
                              ? `video-${Date.now()}.mp4`
                              : `image-${Date.now()}.jpg`;
                            onSaveDownload(current.url, fileName, isVid ? 'video' : 'image');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{effectiveUiLang === 'en' ? 'Download' : 'تنزيل'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveLightbox(null)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-700 text-white"
                        aria-label="إغلاق"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div
                    className="relative flex-1 flex items-center justify-center p-3 sm:p-6 min-h-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {activeLightbox.items.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveLightbox((prev) =>
                              prev ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length } : null
                            )
                          }
                          className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-white flex items-center justify-center"
                          aria-label="السابق"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveLightbox((prev) =>
                              prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null
                            )
                          }
                          className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-white flex items-center justify-center"
                          aria-label="التالي"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                      </>
                    )}

                    {isVid ? (
                      current.youtubeId ? (
                        <iframe
                          src={`https://www.youtube.com/embed/${encodeURIComponent(current.youtubeId)}?playsinline=1&rel=0&modestbranding=1&autoplay=1`}
                          title={current.title || 'YouTube Video'}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          referrerPolicy="strict-origin-when-cross-origin"
                          className="w-full max-w-4xl aspect-video rounded-xl border-0 bg-black"
                        />
                      ) : /player\.vimeo\.com\/video\//i.test(current.url) ? (
                        <iframe
                          src={current.url}
                          title={current.title || 'Vimeo Video'}
                          allow="autoplay; fullscreen; picture-in-picture"
                          allowFullScreen
                          className="w-full max-w-4xl aspect-video rounded-xl border-0 bg-black"
                        />
                      ) : /\.(mp4|webm|mov|m4v|mkv|ogv|m3u8)(\?|$)/i.test(current.url) ? (
                        <SmartVideoPlayer
                          key={current.url}
                          rawUrl={current.url}
                          poster={current.poster}
                          active
                          muted={false}
                          autoPlay
                          loop={false}
                          preload="auto"
                          className="max-w-full max-h-[80vh] rounded-xl bg-black opacity-100"
                        />
                      ) : (
                        <iframe
                          key={current.url}
                          src={apiUrl(
                            `/api/browse?url=${encodeURIComponent(current.url)}&lang=${encodeURIComponent(webLang)}&view=mobile&unlock=1&safesearch=${safeSearchOff ? 'off' : 'on'}&dark=${browserDarkMode ? '1' : '0'}`
                          )}
                          title={current.title || 'Video'}
                          sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-presentation"
                          allow="autoplay; fullscreen; clipboard-read; clipboard-write"
                          referrerPolicy="no-referrer"
                          className="w-full max-w-4xl aspect-video rounded-xl border-0 bg-[#0b101d]"
                        />
                      )
                    ) : (
                      <img
                        key={current.url}
                        src={proxiedUrl}
                        alt={current.title || ''}
                        onError={(e) => {
                          const el = e.currentTarget;
                          if (el.dataset.fb !== '1') {
                            el.dataset.fb = '1';
                            el.src = current.url;
                          }
                        }}
                        className="max-w-full max-h-[84vh] object-contain rounded-xl opacity-100"
                      />
                    )}
                  </div>

                  {/* Horizontal Similar Items Thumbnail Strip */}
                  {activeLightbox.items.length > 1 && (
                    <div
                      className="shrink-0 bg-[#070b14]/95 border-t border-slate-800 px-3 py-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-bold text-slate-200 flex items-center gap-1.5">
                          <Sparkles className="w-3 h-3 text-sky-400" />
                          <span>{effectiveUiLang === 'en' ? 'Similar items' : 'عناصر مشابهة'}</span>
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {activeLightbox.items.length}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                        {activeLightbox.items.map((it, idx) => {
                          const isCurrent = idx === activeLightbox.index;
                          const thumbSrc = it.poster
                            ? apiUrl(`/api/media?url=${encodeURIComponent(it.poster)}&inline=1&unlock=1`)
                            : !isVid
                            ? apiUrl(`/api/media?url=${encodeURIComponent(it.url)}&inline=1&unlock=1`)
                            : '';
                          return (
                            <button
                              key={`${it.url}-${idx}`}
                              type="button"
                              onClick={() =>
                                setActiveLightbox((prev) => (prev ? { ...prev, index: idx } : null))
                              }
                              className={`relative w-16 h-12 rounded-lg overflow-hidden shrink-0 border-2 transition ${
                                isCurrent
                                  ? 'border-sky-400 ring-2 ring-sky-400/30 scale-[1.03]'
                                  : 'border-slate-700/80 opacity-70 hover:opacity-100 hover:border-slate-500'
                              } bg-slate-900`}
                              title={it.title || it.url}
                            >
                              {thumbSrc ? (
                                <img
                                  src={thumbSrc}
                                  alt={it.title || ''}
                                  loading="lazy"
                                  onError={(e) => {
                                    const el = e.currentTarget;
                                    if (el.dataset.fb !== '1') {
                                      el.dataset.fb = '1';
                                      el.src = it.poster || it.url;
                                    }
                                  }}
                                  className="w-full h-full object-cover object-top"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                  <Play className="w-4 h-4 text-slate-400" />
                                </div>
                              )}
                              {isVid && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                                  <Play className="w-3.5 h-3.5 text-white fill-white" />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Collapsible Related / Similar Sites, Images, Videos & Links Shelf */}
          {(() => {
            const relQuery = buildSiteRelatedQuery(tab.url, tab.title);
            const relKey = relQuery.toLowerCase();
            const relData = relatedDataMap[relKey];
            const relImages = relData?.images || [];
            const relVideos = relData?.videos || [];
            const relWeb = (relData?.web || []).filter((w) => w.url !== tab.url);

            const navigateDirect = (url: string, title?: string) => {
              internalNavUrlsRef.current.delete(url);
              setIframeSrcMap((prev) => ({ ...prev, [tab.id]: url }));
              setLoadingMap((prev) => ({ ...prev, [tab.id]: true }));
              setSlowLoadMap((prev) => ({ ...prev, [tab.id]: false }));
              setFrameReloadKey((k) => k + 1);
              onNavigateInTab?.(tab.id, url, title);
              onTabMetaUpdate?.(tab.id, url, title, { pushHistory: true });
            };

            const openRelVideo = (_vid: PageMediaItem, list: PageMediaItem[], idx: number) => {
              setActiveLightbox({ kind: 'video', items: list, index: idx });
            };

            const showImages = relatedTab === 'all' || relatedTab === 'images';
            const showVideos = relatedTab === 'all' || relatedTab === 'videos';
            const showWeb = relatedTab === 'all' || relatedTab === 'web';
            const totalCount = relImages.length + relVideos.length + relWeb.length;

            if (isRelatedBarHidden) {
              return (
                <div className="shrink-0 flex justify-end px-2 py-1 bg-transparent z-10" dir={uiDir}>
                  <button
                    type="button"
                    onClick={() => setIsRelatedBarHidden(false)}
                    className="px-2.5 py-1 rounded-full bg-[#0b1120] border border-[#334155] text-[10.5px] font-bold inline-flex items-center gap-1 shadow-md hover:bg-[#1E293B] transition"
                    style={{ color: '#FFFFFF' }}
                  >
                    <Sparkles className="w-3 h-3 text-[#38BDF8]" />
                    <span style={{ color: '#FFFFFF' }}>
                      {effectiveUiLang === 'en' ? 'Related ▲' : 'مشابهة ▲'}
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <div
                className="shrink-0 bg-[#0b1120] border-t border-slate-800/90 flex flex-col z-10"
                dir={uiDir}
              >
                {/* Compact Toggle Strip — Forced Crisp White Text on Dark Bar */}
                <div className={`${inSplitPane ? 'h-8 px-2' : 'h-9 px-2.5 sm:px-3'} flex items-center justify-between gap-2 bg-[#0b1120]`}>
                  <button
                    type="button"
                    onClick={() => setShowRelatedBar((v) => !v)}
                    className="flex items-center gap-1.5 text-[11px] font-bold text-[#FFFFFF]! hover:text-[#7DD3FC]! transition min-w-0"
                    style={{ color: '#FFFFFF' }}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                    <span className="truncate text-[#FFFFFF] font-bold" style={{ color: '#FFFFFF' }}>
                      {effectiveUiLang === 'en' ? 'Similar & Related' : 'مشابهة وذات صلة'}
                    </span>
                    {relQuery && (
                      <span
                        className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#1E293B] text-[10px] font-medium truncate max-w-[160px]"
                        style={{ color: '#F1F5F9' }}
                      >
                        {relQuery}
                      </span>
                    )}
                    {totalCount > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded-full bg-[#0284C7] text-[10px] font-mono font-bold"
                        style={{ color: '#FFFFFF' }}
                      >
                        {totalCount}
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {(['images', 'videos', 'web'] as const).map((k) => {
                      const active = showRelatedBar && relatedTab === k;
                      const label =
                        k === 'images'
                          ? effectiveUiLang === 'en' ? 'Images' : 'صور'
                          : k === 'videos'
                          ? effectiveUiLang === 'en' ? 'Videos' : 'فيديو'
                          : effectiveUiLang === 'en' ? 'Links' : 'روابط';
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            setRelatedTab(k);
                            if (!showRelatedBar) setShowRelatedBar(true);
                          }}
                          className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-bold transition border ${
                            active
                              ? 'bg-[#0284C7] border-[#38BDF8] hover:bg-[#0369A1]'
                              : 'bg-[#1E293B] border-[#334155] hover:bg-[#334155]'
                          }`}
                          style={{ color: '#FFFFFF' }}
                        >
                          {label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setShowRelatedBar((v) => !v)}
                      className="p-1 rounded-md bg-[#1E293B] hover:bg-[#334155] transition"
                      style={{ color: '#FFFFFF' }}
                      aria-label={showRelatedBar ? 'إخفاء المشابهة' : 'عرض المشابهة'}
                    >
                      {showRelatedBar ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronUp className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRelatedBar(false);
                        setIsRelatedBarHidden(true);
                      }}
                      className="p-1 rounded-md bg-[#1E293B] hover:bg-rose-600 transition"
                      style={{ color: '#FFFFFF' }}
                      aria-label={effectiveUiLang === 'en' ? 'Hide bar' : 'إخفاء الشريط بالكامل'}
                      title={effectiveUiLang === 'en' ? 'Hide bar' : 'إخفاء الشريط بالكامل'}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expandable Related Drawer */}
                {showRelatedBar && (
                  <div className="h-56 max-h-[40vh] overflow-y-auto px-2.5 sm:px-3 pb-2.5 pt-1 border-t border-slate-800/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                        {(
                          [
                            ['all', effectiveUiLang === 'en' ? 'All' : 'الكل'],
                            ['images', effectiveUiLang === 'en' ? `Images (${relImages.length})` : `صور (${relImages.length})`],
                            ['videos', effectiveUiLang === 'en' ? `Videos (${relVideos.length})` : `فيديو (${relVideos.length})`],
                            ['web', effectiveUiLang === 'en' ? `Sites (${relWeb.length})` : `روابط ومواقع (${relWeb.length})`],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setRelatedTab(id)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 transition ${
                              relatedTab === id
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRelatedDataMap((prev) => {
                            const next = { ...prev };
                            delete next[relKey];
                            return next;
                          });
                        }}
                        className="p-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white shrink-0"
                        title={effectiveUiLang === 'en' ? 'Refresh related' : 'تحديث العناصر المشابهة'}
                      >
                        <RotateCw className={`w-3 h-3 ${isLoadingRelated ? 'animate-spin text-sky-400' : ''}`} />
                      </button>
                    </div>

                    {isLoadingRelated && !relData ? (
                      <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                        <span>
                          {effectiveUiLang === 'en'
                            ? 'Loading similar sites and media...'
                            : 'جاري جلب مواقع وصور وفيديوهات مشابهة...'}
                        </span>
                      </div>
                    ) : totalCount === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        {effectiveUiLang === 'en'
                          ? 'No similar items found for this page yet.'
                          : 'لا توجد عناصر مشابهة متاحة حالياً لهذه الصفحة.'}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {showImages && relImages.length > 0 && (
                          <div>
                            {relatedTab === 'all' && (
                              <p className="text-[10px] font-bold text-purple-300 mb-1 flex items-center gap-1">
                                <ImageIcon className="w-3 h-3" />
                                <span>{effectiveUiLang === 'en' ? 'Similar Images' : 'صور مشابهة'}</span>
                              </p>
                            )}
                            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                              {relImages.slice(0, 14).map((im, idx) => (
                                <button
                                  key={`${im.url}-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    setActiveLightbox({ kind: 'image', items: relImages, index: idx })
                                  }
                                  className="group w-28 shrink-0 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 hover:border-purple-400/70 transition text-start"
                                >
                                  <div className="relative aspect-[4/3] bg-slate-950 overflow-hidden flex items-center justify-center">
                                    <ImageIcon className="w-5 h-5 text-slate-600" />
                                    <img
                                      src={apiUrl(`/api/media?url=${encodeURIComponent(im.poster || im.url)}&inline=1&unlock=1`)}
                                      alt={im.title || ''}
                                      loading="lazy"
                                      onError={(e) => {
                                        const el = e.currentTarget;
                                        if (el.dataset.fb !== '1') {
                                          el.dataset.fb = '1';
                                          const fallback = im.poster || im.url;
                                          if (fallback) {
                                            el.src = fallback;
                                            return;
                                          }
                                        }
                                        el.style.display = 'none';
                                      }}
                                      className="absolute inset-0 w-full h-full object-cover object-top group-hover:scale-105 transition"
                                    />
                                  </div>
                                  <p className="px-1.5 py-1 text-[10px] text-slate-300 truncate">
                                    {im.title || 'صورة'}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {showVideos && relVideos.length > 0 && (
                          <div>
                            {relatedTab === 'all' && (
                              <p className="text-[10px] font-bold text-sky-300 mb-1 flex items-center gap-1">
                                <VideoIcon className="w-3 h-3" />
                                <span>{effectiveUiLang === 'en' ? 'Similar Videos' : 'فيديوهات مشابهة'}</span>
                              </p>
                            )}
                            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                              {relVideos.slice(0, 12).map((vid, idx) => (
                                <button
                                  key={`${vid.url}-${idx}`}
                                  type="button"
                                  onClick={() => openRelVideo(vid, relVideos, idx)}
                                  className="group w-36 shrink-0 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 hover:border-sky-400/70 transition text-start"
                                >
                                  <div className="relative aspect-video bg-slate-950 overflow-hidden flex items-center justify-center">
                                    <VideoIcon className="w-5 h-5 text-slate-600" />
                                    {vid.poster && (
                                      <img
                                        src={apiUrl(`/api/media?url=${encodeURIComponent(vid.poster)}&inline=1&unlock=1`)}
                                        alt={vid.title || ''}
                                        loading="lazy"
                                        onError={(e) => {
                                          const el = e.currentTarget;
                                          if (el.dataset.fb !== '1') {
                                            el.dataset.fb = '1';
                                            if (vid.poster) {
                                              el.src = vid.poster;
                                              return;
                                            }
                                          }
                                          el.style.display = 'none';
                                        }}
                                        className="absolute inset-0 w-full h-full object-cover object-top group-hover:scale-105 transition"
                                      />
                                    )}
                                    <span className="absolute inset-0 z-[2] flex items-center justify-center bg-black/25">
                                      <span className="w-6 h-6 rounded-full bg-black/70 border border-white/20 flex items-center justify-center">
                                        <Play className="w-3 h-3 text-white fill-white ms-0.5" />
                                      </span>
                                    </span>
                                  </div>
                                  <p className="px-1.5 py-1 text-[10px] text-slate-200 truncate">
                                    {vid.title || 'فيديو'}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {showWeb && relWeb.length > 0 && (
                          <div>
                            {relatedTab === 'all' && (
                              <p className="text-[10px] font-bold text-emerald-300 mb-1 flex items-center gap-1">
                                <Globe className="w-3 h-3" />
                                <span>{effectiveUiLang === 'en' ? 'Similar Sites & Links' : 'مواقع وروابط مشابهة'}</span>
                              </p>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                              {relWeb.slice(0, 9).map((w, idx) => (
                                <button
                                  key={`${w.url}-${idx}`}
                                  type="button"
                                  onClick={() => navigateDirect(w.url, w.title)}
                                  className="p-2 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-emerald-500/60 hover:bg-slate-800/80 transition text-start min-w-0"
                                >
                                  <p className="text-[11px] font-bold text-sky-300 truncate">{w.title}</p>
                                  <p className="text-[10px] text-emerald-400/90 truncate" dir="ltr">
                                    {w.domain || w.url}
                                  </p>
                                  {w.snippet && (
                                    <p className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">
                                      {w.snippet}
                                    </p>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
          </div>
        ) : isLiveExternal && isReaderMode ? (
          <div
            onScroll={(e) => handleScrollContainer(tab.id, e)}
            className={`flex-1 overflow-y-auto p-4 md:p-8 select-text ${
              isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
            }`}
          >
            <div className="max-w-3xl mx-auto space-y-4">
              <div
                className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                  isAppLight
                    ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]'
                    : 'bg-[#1E293B] border-[#334155] text-[#F8FAFC]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span>{t.readerBanner}</span>
                </div>
                <div className="flex items-center gap-2">
                  {/* Manual RTL / LTR / Auto Reader Direction Toggle */}
                  <div
                    className={`flex items-center rounded-lg border p-0.5 text-[10px] font-bold ${
                      isAppLight ? 'bg-white border-[#CBD5E1]' : 'bg-[#0F172A] border-[#334155]'
                    }`}
                  >
                    {(['auto', 'rtl', 'ltr'] as ReaderDirOverride[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setReaderDirOverride(d)}
                        className={`px-1.5 py-0.5 rounded uppercase transition ${
                          readerDirOverride === d
                            ? 'bg-[#2563EB] text-white'
                            : isAppLight
                            ? 'text-[#475569] hover:text-[#0F172A]'
                            : 'text-[#CBD5E1] hover:text-white'
                        }`}
                      >
                        {d === 'auto' ? t.langAuto : d}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setFontSize((f) => Math.min(f + 2, 24))}
                      className="p-1 hover:bg-[#2563EB]/15 rounded"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFontSize((f) => Math.max(f - 2, 12))}
                      className="p-1 hover:bg-[#2563EB]/15 rounded"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {isLoadingReader ? (
                <div className="py-12 flex flex-col items-center gap-2 text-sm opacity-75">
                  <Loader2 className="w-6 h-6 animate-spin text-[#2563EB]" />
                  <span>{t.readerLoading}</span>
                </div>
              ) : readerData?.error ? (
                <div
                  className={`p-5 rounded-2xl border space-y-3 ${
                    isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                  }`}
                >
                  <h2 className="text-base font-extrabold leading-snug" dir="auto">
                    {tab.title || loadingHost}
                  </h2>
                  <p className={`text-xs font-mono break-all ${isAppLight ? 'text-[#475569]' : 'text-[#94A3B8]'}`} dir="ltr">
                    {tab.url}
                  </p>
                  {tab.content?.body && (
                    <p className="text-sm leading-relaxed whitespace-pre-line" dir="auto">
                      {tab.content.body}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setReaderData(null)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${hdrBtnCls}`}
                    >
                      {t.retryBtn}
                    </button>
                    <button
                      type="button"
                      onClick={onToggleReaderMode}
                      className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] text-xs font-bold"
                    >
                      {t.backToLive}
                    </button>
                  </div>
                </div>
              ) : (
                <article
                  dir={effectiveReaderDir}
                  className={`space-y-4 ${effectiveReaderDir === 'rtl' ? 'text-right' : 'text-left'}`}
                >
                  {isTranslatingReader && (
                    <div className="px-3 py-1.5 rounded-lg bg-[#2563EB]/15 border border-[#2563EB]/30 text-xs flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                      <span>{t.translatingReader}</span>
                    </div>
                  )}
                  <h1 className="font-bold leading-tight" style={{ fontSize: `${fontSize * 1.4}px` }}>
                    {translatedReader?.title || readerData?.title || tab.title}
                  </h1>
                  <p className={`text-xs font-mono break-all ${isAppLight ? 'text-[#475569]' : 'text-[#94A3B8]'}`} dir="ltr">
                    {tab.url}
                  </p>
                  {readerData?.images && readerData.images.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {readerData.images.slice(0, 6).map((imgUrl, idx) => (
                        <img
                          key={imgUrl}
                          src={imgUrl}
                          alt={`${readerData.title || tab.title} ${idx + 1}`}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className={`w-full rounded-xl object-cover border ${
                            isAppLight ? 'border-[#E2E8F0] bg-[#F8FAFC]' : 'border-[#334155] bg-[#1E293B]'
                          } ${idx === 0 ? 'sm:col-span-2 max-h-80' : 'h-44'}`}
                        />
                      ))}
                    </div>
                  )}
                  <div className="space-y-4 leading-loose" style={{ fontSize: `${fontSize}px` }}>
                    {readerParagraphs.length > 0 ? (
                      readerParagraphs.map((para, i) => (
                        <p key={i} className="whitespace-pre-line">
                          {para}
                        </p>
                      ))
                    ) : (
                      <p className="whitespace-pre-line">{readerData?.text || tab.content.body}</p>
                    )}
                  </div>
                </article>
              )}
            </div>
          </div>
        ) : (
          /* Internal App Page (Welcome / Sandbox Info) */
          <div
            onScroll={(e) => handleScrollContainer(tab.id, e)}
            className={`flex-1 overflow-y-auto p-4 md:p-8 select-text ${
              isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
            }`}
          >
            <div className="max-w-3xl mx-auto space-y-5">
              <div
                className={`flex items-center gap-2 pb-3 border-b text-xs ${
                  isAppLight ? 'border-[#E2E8F0] text-[#475569]' : 'border-[#334155] text-[#94A3B8]'
                }`}
              >
                <span className="flex items-center gap-1 text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30 text-[11px] font-mono">
                  <Lock className="w-3 h-3" />
                  TLS 1.3 / Sandboxed
                </span>
                <span className="font-mono text-[11px] truncate" dir="ltr">
                  {tab.url}
                </span>
              </div>

              <article className="space-y-4">
                <h1 className="text-xl md:text-2xl font-bold" dir="auto">
                  {tab.content.title}
                </h1>
                <p className="text-[#2563EB] text-sm font-medium" dir="auto">
                  {tab.content.description}
                </p>
                <div className={`flex items-center gap-4 text-xs font-mono ${isAppLight ? 'text-[#475569]' : 'text-[#94A3B8]'}`}>
                  {tab.content.readingTime && (
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
                      {tab.content.readingTime}
                    </span>
                  )}
                  {tab.content.author && (
                    <span className="flex items-center gap-1">
                      <User className="w-3.5 h-3.5 text-indigo-500" />
                      {tab.content.author}
                    </span>
                  )}
                </div>
                <p className="leading-loose text-sm" dir="auto">
                  {tab.content.body}
                </p>

                <div
                  className={`p-4 rounded-xl border space-y-3 ${
                    isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0]' : 'bg-[#1E293B] border-[#334155]'
                  }`}
                >
                  <h4 className="font-bold text-[#2563EB] text-sm flex items-center gap-1.5">
                    <Globe className="w-4 h-4" />
                    <span>{t.openEngineHeading}</span>
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {searchEngines.map((engine) => (
                      <button
                        key={engine.id}
                        type="button"
                        onClick={() => handleSwitchEngine(tab, engine.buildUrl, engine.id)}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition ${
                          isAppLight
                            ? 'bg-white hover:bg-[#2563EB] text-[#0F172A] hover:text-white border-[#CBD5E1]'
                            : 'bg-[#0F172A] hover:bg-[#2563EB] text-[#F8FAFC] border-[#334155]'
                        }`}
                      >
                        {engine.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className={`p-4 rounded-xl border text-xs flex items-start gap-2 ${
                    isAppLight
                      ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]'
                      : 'bg-[#1E293B] border-[#334155] text-[#F8FAFC]'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{t.gatewayNotice}</span>
                </div>
              </article>
            </div>
          </div>
        )}
      </div>
    );
  };

  const currentHostForBlacklist = getHostnameSafe(activeTab.url).toLowerCase();
  const handleAddManualBlacklistRule = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = (blacklistInputRef.current?.value ?? newBlacklistInput).trim();
    if (!raw) return;
    const isSelector = /^[.#\[]/.test(raw) || raw.includes('>');
    const cleanPattern = !isSelector
      ? raw.replace(/^https?:\/\//i, '').split('/')[0].trim()
      : undefined;
    const rule: AdBlacklistRule = {
      id: `ad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      host: newBlacklistScope === 'global' ? '*' : currentHostForBlacklist || '*',
      selector: isSelector ? raw : undefined,
      urlPattern: cleanPattern || undefined,
      label: raw,
      createdAt: Date.now(),
    };
    setAdBlacklist((prev) => [rule, ...prev].slice(0, 200));
    if (!adBlockEnabled) setAdBlockEnabled(true);
    if (blacklistInputRef.current) blacklistInputRef.current.value = '';
    setNewBlacklistInput('');
  };

  const blacklistModal = showBlacklistModal ? (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={() => setShowBlacklistModal(false)}
      dir={uiDir}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-[#0f172a] border border-slate-700/90 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#0b1120] border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Ban className="w-4 h-4 text-rose-400 shrink-0" />
            <h3 className="text-sm font-bold text-white truncate">
              {effectiveUiLang === 'en' ? 'Manual Ad-Blocker & Blacklist' : 'القائمة السوداء وحظر الإعلانات اليدوي'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowBlacklistModal(false)}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-700 text-white"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 sm:p-4 space-y-3 overflow-y-auto flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
            <div className="flex items-center gap-2">
              <Shield className={`w-4 h-4 ${adBlockEnabled ? 'text-emerald-400' : 'text-slate-500'}`} />
              <div>
                <p className="text-xs font-bold text-slate-100">
                  {adBlockEnabled
                    ? effectiveUiLang === 'en'
                      ? 'Manual Blacklist Active'
                      : 'حظر عناصر القائمة السوداء مفعّل'
                    : effectiveUiLang === 'en'
                    ? 'Manual Blacklist Paused'
                    : 'الحظر اليدوي متوقف مؤقتاً'}
                </p>
                <p className="text-[10.5px] text-slate-400">
                  {effectiveUiLang === 'en'
                    ? `${adBlacklist.length} rule(s) saved`
                    : `${adBlacklist.length} عنصر أو نطاق محظور`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAdBlockEnabled((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                  adBlockEnabled
                    ? 'bg-emerald-600 border-emerald-500 text-white'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                {adBlockEnabled ? (effectiveUiLang === 'en' ? 'Enabled' : 'مفعّل') : (effectiveUiLang === 'en' ? 'Paused' : 'معطّل')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowBlacklistModal(false);
                  setAdPickerActive(true);
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{effectiveUiLang === 'en' ? 'Pick from Page' : 'تحديد من الصفحة'}</span>
              </button>
            </div>
          </div>

          {/* Per-Origin AdBlock Whitelist Control (Single Source of Truth) */}
          {currentHostForBlacklist && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-950/25 border border-amber-800/50">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-amber-200 truncate" dir="ltr">
                  {currentHostForBlacklist}
                </p>
                <p className="text-[10px] text-slate-400">
                  {isHostWhitelisted(currentHostForBlacklist)
                    ? effectiveUiLang === 'en'
                      ? 'Excluded from blocking on this site only'
                      : 'مستثنى من الحجب لهذا الموقع فقط'
                    : effectiveUiLang === 'en'
                    ? 'Blocking rules apply to this site'
                    : 'قواعد الحجب نشطة على هذا النطاق'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => toggleOriginWhitelist(currentHostForBlacklist)}
                className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition ${
                  isHostWhitelisted(currentHostForBlacklist)
                    ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
                    : 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-slate-950'
                }`}
              >
                {isHostWhitelisted(currentHostForBlacklist)
                  ? effectiveUiLang === 'en'
                    ? 'Re-enable Blocking'
                    : 'إعادة تفعيل الحجب للموقع'
                  : effectiveUiLang === 'en'
                  ? 'Disable for This Site Only'
                  : 'إيقاف الحجب لهذا الموقع فقط'}
              </button>
            </div>
          )}

          {adblockWhitelist.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-bold text-slate-300">
                {effectiveUiLang === 'en'
                  ? `Whitelisted Sites (${adblockWhitelist.length})`
                  : `المواقع المستثناة (${adblockWhitelist.length})`}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {adblockWhitelist.map((host) => (
                  <span
                    key={host}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] text-slate-200 font-mono"
                    dir="ltr"
                  >
                    <span>{host}</span>
                    <button
                      type="button"
                      onClick={() => toggleOriginWhitelist(host, false)}
                      className="text-rose-400 hover:text-rose-300"
                      title="إزالة الاستثناء"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleAddManualBlacklistRule} className="space-y-2">
            <div className="flex items-center gap-1.5">
              <ImeSafeInput
                inputRef={blacklistInputRef}
                type="text"
                value={newBlacklistInput}
                onValueChange={(nextVal) => setNewBlacklistInput(nextVal)}
                placeholder={
                  effectiveUiLang === 'en'
                    ? 'Enter ad domain (e.g. trafficstars.com) or CSS selector...'
                    : 'أدخل نطاق الإعلان (مثل trafficstars.com) أو محدّد عنصر...'
                }
                dir="auto"
                lang="ar"
                autoComplete="off"
                autoCorrect="off"
                className="bidi-safe flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 caret-rose-400 placeholder-slate-500 outline-none focus:border-rose-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{effectiveUiLang === 'en' ? 'Add' : 'إضافة'}</span>
              </button>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>{effectiveUiLang === 'en' ? 'Scope:' : 'النطاق:'}</span>
              <button
                type="button"
                onClick={() => setNewBlacklistScope('site')}
                className={`px-2 py-0.5 rounded-md border ${
                  newBlacklistScope === 'site'
                    ? 'bg-sky-600 border-sky-500 text-white font-bold'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                {currentHostForBlacklist || 'الموقع الحالي'}
              </button>
              <button
                type="button"
                onClick={() => setNewBlacklistScope('global')}
                className={`px-2 py-0.5 rounded-md border ${
                  newBlacklistScope === 'global'
                    ? 'bg-sky-600 border-sky-500 text-white font-bold'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                {effectiveUiLang === 'en' ? 'All Sites (*)' : 'كل المواقع (*)'}
              </button>
            </div>
          </form>

          {adBlacklist.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 space-y-2 border border-dashed border-slate-800 rounded-xl">
              <Ban className="w-8 h-8 text-slate-600 mx-auto" />
              <p>
                {effectiveUiLang === 'en'
                  ? 'No ads blacklisted yet. Tap "Pick from Page" and click any unwanted ad.'
                  : 'القائمة السوداء فارغة. اضغط على «تحديد من الصفحة» ثم المس أي إعلان لحجبه فوراً.'}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {adBlacklist.map((rule) => (
                <div
                  key={rule.id}
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-slate-100 truncate">{rule.label}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] font-mono text-slate-400">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">
                        {rule.host === '*' ? 'كل المواقع' : rule.host}
                      </span>
                      {rule.urlPattern && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-950/60 text-rose-300 truncate max-w-[180px]">
                          {rule.urlPattern}
                        </span>
                      )}
                      {rule.selector && (
                        <span className="truncate max-w-[180px] text-slate-500" dir="ltr">
                          {rule.selector}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAdBlacklist((prev) => prev.filter((item) => item.id !== rule.id))}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-700 text-slate-300 hover:text-white shrink-0 transition"
                    title={effectiveUiLang === 'en' ? 'Remove from blacklist' : 'إزالة من القائمة السوداء'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {adBlacklist.length > 0 && (
          <div className="px-4 py-2.5 bg-[#0b1120] border-t border-slate-800 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setAdBlacklist([])}
              className="text-[11px] font-bold text-rose-400 hover:text-rose-300"
            >
              {effectiveUiLang === 'en' ? 'Clear All Blacklist' : 'مسح كل القائمة السوداء'}
            </button>
            <button
              type="button"
              onClick={() => setShowBlacklistModal(false)}
              className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold"
            >
              {effectiveUiLang === 'en' ? 'Done' : 'تم'}
            </button>
          </div>
        )}
      </div>
    </div>
  ) : null;

  const popupModal = activePopupWindow ? (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      dir={uiDir}
    >
      <div
        className={`flex flex-col rounded-2xl bg-[#0f172a] border border-slate-700 shadow-2xl overflow-hidden transition-all ${
          activePopupWindow.maximized ? 'w-full h-full' : 'w-full max-w-lg h-[82vh] max-h-[700px]'
        }`}
      >
        <div className="px-3 py-2 bg-[#0b1120] border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">
                {activePopupWindow.title ||
                  (effectiveUiLang === 'en' ? 'Sign-in / Chat Window' : 'نافذة تسجيل الدخول / الدردشة')}
              </p>
              {activePopupWindow.url && (
                <p className="text-[10px] font-mono text-sky-300 truncate" dir="ltr">
                  {activePopupWindow.url}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                setActivePopupWindow((prev) => (prev ? { ...prev, maximized: !prev.maximized } : null))
              }
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition"
              title={activePopupWindow.maximized ? 'تصغير' : 'تكبير'}
            >
              {activePopupWindow.maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={closePopupWindow}
              className="p-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-800/60 transition"
              title={effectiveUiLang === 'en' ? 'Close popup' : 'إغلاق النافذة'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 bg-white">
          <iframe
            ref={popupIframeRef}
            key={activePopupWindow.popupId}
            src={
              activePopupWindow.url
                ? apiUrl(
                    `/api/browse?url=${encodeURIComponent(activePopupWindow.url)}&popupId=${encodeURIComponent(
                      activePopupWindow.popupId
                    )}&lang=${encodeURIComponent(webLang)}&view=${resolvedViewMode}&unlock=1&safesearch=${
                      safeSearchOff ? 'off' : 'on'
                    }&dark=${browserDarkMode ? '1' : '0'}&approved=1&cookieConsent=auto&route=${encodeURIComponent(
                      routeOverride || connectionRoute
                    )}&doh=${encodeURIComponent(vpnEnabled ? dohProvider : 'system')}&vpn=${
                      vpnEnabled ? '1' : '0'
                    }${vpnEnabled && vpnRegion && vpnRegion !== 'auto' ? `&region=${encodeURIComponent(vpnRegion)}` : ''}`
                  )
                : undefined
            }
            srcDoc={!activePopupWindow.url && activePopupWindow.html ? activePopupWindow.html : undefined}
            title={activePopupWindow.title || 'Popup'}
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-presentation"
            allow="fullscreen; autoplay; camera; microphone; display-capture; speaker-selection; clipboard-read; clipboard-write"
            referrerPolicy="no-referrer"
            className="w-full h-full border-0"
          />
        </div>
      </div>
    </div>
  ) : null;

  if (isSplitView && secondTab) {
    const primaryBasis = splitRatio === 65 ? 'flex-[65]' : splitRatio === 35 ? 'flex-[35]' : 'flex-1';
    const secondaryBasis = splitRatio === 65 ? 'flex-[35]' : splitRatio === 35 ? 'flex-[65]' : 'flex-1';
    return (
      <div
        className={`flex-1 flex flex-col h-full min-h-0 overflow-hidden ${
          isAppLight ? 'bg-[#FFFFFF] text-[#0F172A]' : 'bg-[#0F172A] text-[#F8FAFC]'
        }`}
        dir={uiDir}
      >
        {blacklistModal}
        {popupModal}
        {/* Ultra-Slim Responsive Split View Control Strip */}
        <div
          className={`h-6 px-2 border-b flex items-center justify-between gap-2 shrink-0 text-[10px] ${
            isAppLight ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]' : 'bg-[#0F172A] border-[#334155] text-[#F8FAFC]'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[#2563EB] font-bold min-w-0">
            <Columns className="w-3 h-3 shrink-0" />
            <span className="truncate">{effectiveUiLang === 'en' ? 'Split View' : 'العرض المنقسم'}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {([50, 65, 35] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSplitRatio(r)}
                className={`px-1.5 py-0.5 rounded font-mono transition ${
                  splitRatio === r
                    ? 'bg-[#2563EB] text-white'
                    : isAppLight
                    ? 'bg-white border border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                    : 'bg-[#1E293B] text-[#F8FAFC] hover:bg-[#334155]'
                }`}
              >
                {r}/{100 - r}
              </button>
            ))}
            {onToggleSplitView && (
              <button
                type="button"
                onClick={onToggleSplitView}
                className="px-1.5 py-0.5 rounded bg-rose-950/70 hover:bg-rose-700 text-rose-200 hover:text-white border border-rose-800/50 inline-flex items-center gap-0.5"
                title={effectiveUiLang === 'en' ? 'Close Split View' : 'إغلاق التقسيم'}
              >
                <X className="w-2.5 h-2.5" />
                <span className="hidden xs:inline">{effectiveUiLang === 'en' ? 'Close' : 'إغلاق'}</span>
              </button>
            )}
          </div>
        </div>
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-700">
          <div className={`${primaryBasis} flex flex-col min-h-0 min-w-0 overflow-hidden`}>
            {renderSinglePage(activeTab, true)}
          </div>
          <div className={`${secondaryBasis} flex flex-col min-h-0 min-w-0 overflow-hidden`}>
            {renderSinglePage(secondTab, true)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {blacklistModal}
      {popupModal}
      {renderSinglePage(activeTab, false)}
    </>
  );
};
