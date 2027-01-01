import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Search,
  Globe,
  Loader2,
  Sparkles,
  Clock,
  AlertCircle,
  Trash2,
  BookOpen,
  Languages,
  X,
  Mic,
  MicOff,
  Camera,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  ArrowLeft,
  MoreVertical,
  Play,
  Sun,
  Moon,
  Copy,
  Check,
  Image as ImageIcon,
  Newspaper,
  Video,
  TrendingUp,
  SlidersHorizontal,
  Download,
  Lock,
  Unlock,
  ShieldOff,
  ShieldCheck,
  Network,
  FileText,
  Maximize2,
  Minimize2,
  Bell,
  LayoutGrid,
  Plus,
  ArrowUpLeft,
  ListFilter,
  Eye,
  RotateCw,
  MessageSquare,
} from 'lucide-react';
import {
  WebSearchResult,
  SearchSource,
  SerpTab,
  SerpWebResult,
  SerpImageResult,
  SerpVideoResult,
  WebSerpResponse,
  TimeSortFilter,
  SearchEngineId,
  SingleSearchEngineId,
} from '../types/browser';
import { classifySiteUrl } from '../utils/siteClassifier';
import { apiUrl } from '../utils/apiBase';
import { SmartVideoPlayer } from './SmartVideoPlayer';
import { useAuth } from './AuthProvider';
import { ImeSafeInput } from './ImeSafeInput';
import {
  isProbablyUrl,
  normalizeExternalUrl,
  extractYouTubeVideoId,
  readSafeSearchOff,
  writeSafeSearchOff,
  SETTINGS_CHANGED_EVENT,
} from '../utils/urlHelpers';
import {
  buildSerpCacheKey,
  getCachedSerp,
  setCachedSerp,
  getCachedSuggestions,
  setCachedSuggestions,
} from '../utils/searchCache';
import {
  fetchHybridPageHtml,
  getCachedHybridHtml,
  prefetchHybridPageHtml,
} from '../utils/hybridHtmlRenderer';
import {
  GOGGLES_CATALOG,
  GoggleId,
  applyGoggleToResults,
  resolveBangQuery,
  readBrowserPrefs,
  BRAVE_PREFS_CHANGED_EVENT,
} from '../utils/braveSettings';

interface WebSearchViewProps {
  initialQuery?: string;
  activeResult?: WebSearchResult;
  isSearching: boolean;
  onSearch: (query: string) => void;
  onOpenSourceInTab?: (source: SearchSource) => void;
  onOpenUrlDirect?: (url: string, title?: string) => void;
  onSummarize?: (content: string, title: string) => void;
  onTranslate?: (text: string) => void;
  onSaveDownload?: (url: string, fileName: string, category: 'video' | 'image' | 'document') => void;
  searchHistory: string[];
  onClearHistory: () => void;
  globalTheme?: 'dark' | 'light';
  onToggleGlobalTheme?: () => void;
  dataSaverEnabled?: boolean;
  onOpenSettings?: () => void;
  onOpenPrivacy?: () => void;
  onScrollDirectionChange?: (dir: 'up' | 'down') => void;
  onInputFocusChange?: (focused: boolean) => void;
  searchDraft?: string;
  onDraftChange?: (draft: string) => void;
  onClearDraft?: () => void;
  onRegisterBackHandler?: (fn: () => boolean) => () => void;
}

type SearchLangMode = 'auto' | 'ar' | 'en';

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

const SERP_TABS_LABELS: Record<'ar' | 'en', Array<{ id: SerpTab; label: string }>> = {
  ar: [
    { id: 'ai', label: 'وضع AI' },
    { id: 'all', label: 'الكل' },
    { id: 'discussions', label: 'المناقشات' },
    { id: 'images', label: 'صور' },
    { id: 'videos', label: 'فيديوهات' },
    { id: 'news', label: 'أخبار' },
    { id: 'shorts', label: 'فيديوهات قصيرة' },
    { id: 'web', label: 'الويب' },
    { id: 'books', label: 'كتب' },
    { id: 'finance', label: 'شؤون مالية' },
  ],
  en: [
    { id: 'ai', label: 'AI Mode' },
    { id: 'all', label: 'All' },
    { id: 'discussions', label: 'Discussions' },
    { id: 'images', label: 'Images' },
    { id: 'videos', label: 'Videos' },
    { id: 'news', label: 'News' },
    { id: 'shorts', label: 'Short videos' },
    { id: 'web', label: 'Web' },
    { id: 'books', label: 'Books' },
    { id: 'finance', label: 'Finance' },
  ],
};

interface InAppReaderPayload {
  title: string;
  description: string;
  text: string;
  images: string[];
  links: Array<{ title: string; url: string }>;
  dir: 'rtl' | 'ltr';
}

interface InAppViewerState {
  url: string;
  title: string;
  domain: string;
  mode: 'youtube' | 'direct' | 'hybrid' | 'reader';
  reloadKey: number;
  hybridHtml?: string;
  readerData?: InAppReaderPayload;
  loading: boolean;
  directLoadedCleanly?: boolean;
}

const UNIFIED_ENGINE_TABS: Array<{
  id: SearchEngineId;
  labelAr: string;
  labelEn: string;
}> = [
  { id: 'all', labelAr: 'بحث شامل (الكل)', labelEn: 'All Engines' },
  { id: 'google', labelAr: 'Google', labelEn: 'Google' },
  { id: 'bing', labelAr: 'Bing', labelEn: 'Bing' },
  { id: 'brave', labelAr: 'Brave', labelEn: 'Brave' },
  { id: 'duckduckgo', labelAr: 'DuckDuckGo', labelEn: 'DuckDuckGo' },
  { id: 'wikipedia', labelAr: 'ويكيبيديا', labelEn: 'Wikipedia' },
  { id: 'yandex', labelAr: 'Yandex', labelEn: 'Yandex' },
];

const KNOWN_FRAME_BLOCKED_HOSTS = [
  'google.',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'wikimedia.org',
  'github.com',
  'reddit.com',
  'x.com',
  'twitter.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'medium.com',
  'quora.com',
  'stackoverflow.com',
  'bbc.com',
  'bbc.co.uk',
  'cnn.com',
  'nytimes.com',
  'forbes.com',
  'bing.com',
  'duckduckgo.com',
  'brave.com',
  'yandex.',
  'news.google.com',
  'aljazeera.net',
  'alarabiya.net',
];

function isLikelyFrameBlockedHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return KNOWN_FRAME_BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`) || host.includes(h));
  } catch {
    return false;
  }
}

function getHostnameClean(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function getEngineDisplayLabel(engine: SingleSearchEngineId | undefined, lang: 'ar' | 'en'): string {
  switch (engine) {
    case 'google':
      return 'Google';
    case 'bing':
      return 'Bing';
    case 'brave':
      return 'Brave';
    case 'duckduckgo':
      return 'DuckDuckGo';
    case 'wikipedia':
      return lang === 'en' ? 'Wikipedia' : 'ويكيبيديا';
    case 'yandex':
      return 'Yandex';
    default:
      return 'Web';
  }
}

const EngineMonogramIcon: React.FC<{ engine: SearchEngineId; className?: string }> = ({
  engine,
  className = 'w-3.5 h-3.5',
}) => {
  switch (engine) {
    case 'google':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
      );
    case 'bing':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path fill="#008373" d="M5 3v16.5l4.2 2.5L19 16.4v-4.2l-6.4-2.3 2 5.1-5.4 3.1V5.2L5 3z" />
        </svg>
      );
    case 'brave':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <path
            fill="#FB542B"
            d="M12 2L4.5 5.2l1.2 9.4L12 22l6.3-7.4 1.2-9.4L12 2zm0 4.5l3.2 2.1-.9 4.5-2.3 2.4-2.3-2.4-.9-4.5L12 6.5z"
          />
        </svg>
      );
    case 'duckduckgo':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#DE5833" />
          <path
            fill="#FFF"
            d="M9.5 9.2c0-1.6 1.2-2.7 2.8-2.7 1.7 0 2.9 1.2 2.9 2.9 0 1.4-.9 2.4-2 2.9l2.9 1.1c.5.2.6.9 0 1.2l-2.7 1.2c-.6.3-1.4.2-1.8-.3-.8-.9-2.1-2.5-2.1-6.3z"
          />
        </svg>
      );
    case 'wikipedia':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#6366F1" opacity="0.16" />
          <text
            x="12"
            y="16.5"
            textAnchor="middle"
            fontSize="13"
            fontWeight="700"
            fontFamily="Georgia, serif"
            fill="currentColor"
          >
            W
          </text>
        </svg>
      );
    case 'yandex':
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="#FC3F1D" />
          <path
            fill="#FFF"
            d="M13.3 18h-2v-5.2L7.7 6h2.2l2.5 4.9L14.7 6h2l-3.4 6.6V18z"
          />
        </svg>
      );
    default:
      return <Sparkles className={`${className} text-sky-500 shrink-0`} />;
  }
};

function getDirectEngines(
  lang: 'ar' | 'en',
  safeSearchOff: boolean,
  _timeSort: TimeSortFilter = 'all'
) {
  const wikiHost = lang === 'en' ? 'en.wikipedia.org' : 'ar.wikipedia.org';
  return [
    {
      id: 'bing',
      label: lang === 'en' ? 'Bing' : 'Bing',
      isOnion: false,
      buildUrl: (q: string) =>
        q
          ? `https://www.bing.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&adlt=off' : ''}`
          : 'https://www.bing.com',
    },
    {
      id: 'yandex',
      label: 'Yandex',
      isOnion: false,
      buildUrl: (q: string) =>
        q
          ? `https://yandex.com/search/?text=${encodeURIComponent(q)}${safeSearchOff ? '&fyandex=0' : ''}`
          : 'https://yandex.com',
    },
    {
      id: 'wiki',
      label: lang === 'en' ? 'Wikipedia' : 'ويكيبيديا',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://${wikiHost}/w/index.php?search=${encodeURIComponent(q)}` : `https://${wikiHost}`,
    },
    {
      id: 'google',
      label: 'Google',
      isOnion: false,
      buildUrl: (q: string) =>
        q
          ? `https://www.google.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&safe=off' : ''}`
          : 'https://www.google.com',
    },
    {
      id: 'ddg',
      label: 'DuckDuckGo',
      isOnion: false,
      buildUrl: (q: string) =>
        q
          ? `https://duckduckgo.com/?q=${encodeURIComponent(q)}${safeSearchOff ? '&kp=-2' : ''}`
          : 'https://duckduckgo.com',
    },
    {
      id: 'brave',
      label: 'Brave',
      isOnion: false,
      buildUrl: (q: string) =>
        q
          ? `https://search.brave.com/search?q=${encodeURIComponent(q)}${safeSearchOff ? '&safesearch=off' : ''}`
          : 'https://search.brave.com',
    },
    {
      id: 'ahmia',
      label: 'Ahmia',
      isOnion: false,
      buildUrl: (q: string) =>
        q ? `https://ahmia.fi/search/?q=${encodeURIComponent(q)}` : 'https://ahmia.fi/',
    },
    {
      id: 'torch',
      label: 'Torch',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://torch.onion/search?q=${encodeURIComponent(q)}` : 'https://torch.onion/',
    },
    {
      id: 'darksearch',
      label: 'DarkSearch',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://darksearch.onion/search?q=${encodeURIComponent(q)}` : 'https://darksearch.onion/',
    },
    {
      id: 'notevil',
      label: 'Not Evil',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://notevil.onion/search?q=${encodeURIComponent(q)}` : 'https://notevil.onion/',
    },
    {
      id: 'haystak',
      label: 'Haystak',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://haystak.onion/search?q=${encodeURIComponent(q)}` : 'https://haystak.onion/',
    },
    {
      id: 'tor66',
      label: 'Tor66',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://tor66.onion/search?q=${encodeURIComponent(q)}` : 'https://tor66.onion/',
    },
    {
      id: 'onionland',
      label: 'OnionLandSearch',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://onionland.onion/search?q=${encodeURIComponent(q)}` : 'https://onionland.onion/',
    },
    {
      id: 'onion',
      label: 'Onion',
      isOnion: true,
      buildUrl: (q: string) =>
        q ? `https://index.onion/search?q=${encodeURIComponent(q)}` : 'https://index.onion/',
    },
  ];
}

const QUICK_TOPICS_BY_LANG: Record<'ar' | 'en', string[]> = {
  ar: [
    'التركة',
    'أخبار الذكاء الاصطناعي اليوم',
    'مواصفات Samsung Galaxy Note 10+',
    'أسعار الذهب اليوم',
    'تطورات WebGPU في المتصفحات',
  ],
  en: [
    'Artificial intelligence news today',
    'Samsung Galaxy Note 10+ specifications',
    'Gold price today',
    'WebGPU browser updates',
    'Modern web standards 2026',
  ],
};

const UI_TEXT = {
  ar: {
    gatewayBtn: 'بوابة المحركات',
    gatewayTooltip: 'بوابة محركات البحث المباشرة',
    gatewayBarTitle: 'فتح الموقع الكامل مباشرة داخل المتصفح:',
    searchPlaceholder: 'ابحث في الويب مباشرة...',
    searchBtn: 'بحث',
    clearBtn: 'مسح',
    voiceBtn: 'بحث صوتي',
    voiceUnsupported: 'البحث الصوتي غير مدعوم في هذا المتصفح.',
    voiceListening: 'تحدث الآن للبحث بالصوت...',
    voiceError: 'تعذر التقاط الصوت. تأكد من إذن الميكروفون.',
    imageBtn: 'البحث بالصورة',
    imageAnalyzing: 'جارٍ تحليل الصورة واستخراج عبارة البحث...',
    imageFailed: 'تعذر البحث بالصورة حالياً',
    darkMode: 'الوضع الداكن للنتائج',
    lightMode: 'الوضع الفاتح للنتائج',
    langAuto: 'تلقائي',
    langAr: 'عربي',
    langEn: 'EN',
    langToggleTitle: 'لغة عرض نتائج الويب',
    tabsAria: 'تصنيفات البحث',
    homeSubtitle: 'ابحث في الويب الحي وافتح أي موقع أو فيديو أو خبر مباشرة داخل التطبيق',
    directEnginesTitle: 'بوابة المحركات المباشرة:',
    quickTopicsTitle: 'مواضيع مقترحة للبحث الفوري:',
    historyTitle: 'سجل البحث الأخير',
    clearHistory: 'مسح السجل',
    loadingText: 'جارٍ جلب نتائج الويب المباشرة لـ',
    errorTitle: 'تعذر جلب نتائج الويب',
    openBingBtn: 'افتح النتائج مباشرة عبر بوابة Bing',
    fetchErrorFallback: 'تعذر جلب نتائج الويب المباشرة',
    connectErrorFallback: 'حدث خطأ أثناء الاتصال بخادم البحث المباشر',
    copyError: 'تعذر نسخ الرابط تلقائياً',
    menuOptions: 'خيارات',
    openDirect: 'فتح مباشر داخل التطبيق',
    copied: 'تم نسخ الرابط',
    copyLink: 'نسخ الرابط',
    summarizeAi: 'تلخيص بالذكاء الاصطناعي',
    noImages: 'لا توجد صور مطابقة حالياً.',
    noVideos: 'لا توجد فيديوهات مطابقة حالياً.',
    aiModeTitle: 'وضع الذكاء الاصطناعي',
    translate: 'ترجمة',
    noOverview: 'لم تتوفر نبذة إضافية لهذا الاستعلام.',
    sourcesUsed: 'المصادر المستخدمة في الإجابة:',
    newsBanner: 'أحدث الأخبار المباشرة',
    financeBanner: 'نتائج وتقارير مالية مرتبطة',
    booksBanner: 'كتب ومراجع مفتوحة',
    relatedTitle: 'تم البحث أيضًا عن',
    aiOverviewTitle: 'نبذة باستخدام الذكاء الاصطناعي',
    showMore: 'عرض المزيد',
    showLess: 'عرض أقل',
    imagesTitle: 'صور',
    videosTitle: 'فيديوهات',
    viewAll: 'عرض الكل',
    noResults: 'لم يتم العثور على نتائج مطابقة مباشرة في هذا التصنيف.',
    openFullGateway: 'افتح بوابة البحث الكاملة مباشرة داخل التطبيق',
    footerGatewayTitle: 'عرض صفحة محرك البحث الكاملة مباشرة داخل التطبيق:',
    openOriginalInApp: 'فتح الصفحة الأصلية داخل التطبيق',
    unlockOn: 'عرض حر ✓',
    unlockOff: 'تصفح مقيد',
    unlockTooltip: 'تفعيل أو إيقاف الموافقة اليدوية على عرض المحتوى والوسائط المحظورة بدون قيود',
    unlockBannerTitle: 'محتوى أو وسائط مقيّدة تتطلب موافقة يدوية للعرض',
    unlockBannerDesc: 'تم حجب بعض الصور أو الروابط تلقائياً. اضغط للموافقة اليدوية وعرض جميع الصور والفيديوهات والمستندات بسهولة بدون قيود.',
    unlockBannerBtn: '✓ موافقة يدوية — عرض بدون قيود',
    cardRestrictedLabel: 'محتوى محظور — اضغط للموافقة اليدوية',
    downloadMedia: 'تنزيل وحفظ',
    quickDocPreview: 'معاينة المستند',
    translateSerpBtn: 'ترجمة للعربية',
    translateSerpActive: 'مترجم للعربية ✓',
    translateSerpTooltip: 'تفعيل أو إيقاف الترجمة الفورية لنتائج البحث إلى اللغة العربية',
    safeSearchOffBtn: 'البحث الآمن: متوقف',
    safeSearchOnBtn: 'البحث الآمن: مفعّل',
    safeSearchTooltip: 'إيقاف البحث والتصفح الآمن بشكل حقيقي في جميع النتائج ومحركات البحث',
    multiRouteBadge: 'شبكة IP متعددة',
  },
  en: {
    gatewayBtn: 'Search Gateways',
    gatewayTooltip: 'Direct Search Engine Gateways',
    gatewayBarTitle: 'Open the full live engine directly inside the browser:',
    searchPlaceholder: 'Search the live web...',
    searchBtn: 'Search',
    clearBtn: 'Clear',
    voiceBtn: 'Voice search',
    voiceUnsupported: 'Voice search is not supported in this browser.',
    voiceListening: 'Listening for voice query...',
    voiceError: 'Could not capture audio. Check microphone permission.',
    imageBtn: 'Search by image',
    imageAnalyzing: 'Analyzing image to extract search query...',
    imageFailed: 'Could not search by image right now',
    darkMode: 'Dark results theme',
    lightMode: 'Light results theme',
    langAuto: 'Auto',
    langAr: 'عربي',
    langEn: 'EN',
    langToggleTitle: 'Web results display language',
    tabsAria: 'Search categories',
    homeSubtitle: 'Search the live web and open any site, video, or article directly inside the app',
    directEnginesTitle: 'Direct Engine Gateways:',
    quickTopicsTitle: 'Suggested instant searches:',
    historyTitle: 'Recent searches',
    clearHistory: 'Clear history',
    loadingText: 'Fetching live web results for',
    errorTitle: 'Could not fetch web results',
    openBingBtn: 'Open results directly via Bing gateway',
    fetchErrorFallback: 'Failed to fetch live web results',
    connectErrorFallback: 'Error connecting to live search server',
    copyError: 'Could not copy link automatically',
    menuOptions: 'Options',
    openDirect: 'Open directly in app',
    copied: 'Link copied',
    copyLink: 'Copy link',
    summarizeAi: 'Summarize with AI',
    noImages: 'No matching images found right now.',
    noVideos: 'No matching videos found right now.',
    aiModeTitle: 'AI Mode',
    translate: 'Translate',
    noOverview: 'No additional overview was available for this query.',
    sourcesUsed: 'Sources referenced:',
    newsBanner: 'Latest live news',
    financeBanner: 'Related finance & market results',
    booksBanner: 'Open books & references',
    relatedTitle: 'People also search for',
    aiOverviewTitle: 'AI Overview',
    showMore: 'Show more',
    showLess: 'Show less',
    imagesTitle: 'Images',
    videosTitle: 'Videos',
    viewAll: 'View all',
    noResults: 'No matching direct results found in this category.',
    openFullGateway: 'Open full search gateway inside the app',
    footerGatewayTitle: 'Open the full search engine page inside the app:',
    openOriginalInApp: 'Open original page inside app',
    unlockOn: 'Unlocked ✓',
    unlockOff: 'Filtered',
    unlockTooltip: 'Toggle manual approval to display blocked/restricted media and sites without restrictions',
    unlockBannerTitle: 'Restricted media requires manual approval to view',
    unlockBannerDesc: 'Some images or links were held by default filtering. Tap to manually approve and display everything smoothly.',
    unlockBannerBtn: '✓ Approve Manually — View Unrestricted',
    cardRestrictedLabel: 'Restricted — Tap to unlock manually',
    downloadMedia: 'Download & Save',
    quickDocPreview: 'Preview Document',
    translateSerpBtn: 'Translate AR',
    translateSerpActive: 'Arabic ON ✓',
    translateSerpTooltip: 'Toggle instant Arabic translation for search results',
    safeSearchOffBtn: 'SafeSearch: OFF',
    safeSearchOnBtn: 'SafeSearch: ON',
    safeSearchTooltip: 'Disable SafeSearch & safe browsing filters across all results and engines',
    multiRouteBadge: 'Multi-IP Pool',
  },
} as const;

function renderFormattedLine(line: string, keyPrefix: string, isLight: boolean) {
  const parts = line.split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      return (
        <span
          key={`${keyPrefix}-${idx}`}
          className={isLight ? 'text-[#1a0dab] underline' : 'text-sky-400 underline'}
        >
          {linkMatch[1]}
        </span>
      );
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong
          key={`${keyPrefix}-${idx}`}
          className={isLight ? 'font-bold text-[#1f1f1f]' : 'font-bold text-white'}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          className={`px-1.5 py-0.5 rounded font-mono text-[12px] ${
            isLight ? 'bg-slate-100 text-slate-800' : 'bg-slate-800 text-sky-300'
          }`}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
}

function renderOverviewMarkdown(text: string, isLight: boolean, dir: 'rtl' | 'ltr') {
  const lines = text.split('\n');
  const padCls = dir === 'rtl' ? 'pr-1' : 'pl-1';
  return (
    <div
      dir={dir}
      className={`space-y-2 text-[14.5px] leading-7 ${dir === 'rtl' ? 'text-right' : 'text-left'} ${
        isLight ? 'text-[#202124]' : 'text-slate-200'
      }`}
    >
      {lines.map((raw, i) => {
        const line = raw.trim();
        if (!line) return <div key={i} className="h-0.5" />;

        if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
          const clean = line.replace(/^#{1,3}\s+/, '');
          return (
            <h4
              key={i}
              className={`text-[15.5px] font-bold pt-2 ${isLight ? 'text-[#1f1f1f]' : 'text-sky-200'}`}
            >
              {renderFormattedLine(clean, `h-${i}`, isLight)}
            </h4>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
          return (
            <div key={i} className={`flex items-start gap-2.5 ${padCls}`}>
              <span
                className={`mt-2.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                  isLight ? 'bg-[#1f1f1f]' : 'bg-sky-400'
                }`}
              />
              <p className="flex-1">{renderFormattedLine(line.slice(2), `li-${i}`, isLight)}</p>
            </div>
          );
        }
        const numberedMatch = line.match(/^(\d+)\.\s+(.*)$/);
        if (numberedMatch) {
          return (
            <div key={i} className={`flex items-start gap-2 ${padCls}`}>
              <span className={`font-bold shrink-0 ${isLight ? 'text-[#1f1f1f]' : 'text-sky-400'}`}>
                {numberedMatch[1]}.
              </span>
              <p className="flex-1">{renderFormattedLine(numberedMatch[2], `ol-${i}`, isLight)}</p>
            </div>
          );
        }

        return <p key={i}>{renderFormattedLine(line, `p-${i}`, isLight)}</p>;
      })}
    </div>
  );
}

const FaviconImg: React.FC<{ domain: string; isLight: boolean }> = React.memo(({ domain, isLight }) => {
  const [failed, setFailed] = useState(false);
  if (!domain || failed) {
    return (
      <div
        className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 border ${
          isLight ? 'bg-slate-100 border-slate-200 text-slate-500' : 'bg-slate-800 border-slate-700 text-slate-400'
        }`}
      >
        <Globe className="w-3.5 h-3.5" />
      </div>
    );
  }
  return (
    <div
      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 overflow-hidden border ${
        isLight ? 'bg-[#f1f3f4] border-slate-200' : 'bg-slate-800 border-slate-700'
      }`}
    >
      <img
        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
        alt=""
        width={16}
        height={16}
        className="w-4 h-4 object-contain"
        loading="lazy"
        decoding="async"
        fetchPriority="low"
        onError={() => setFailed(true)}
      />
    </div>
  );
});

const SearchLoadingSkeleton: React.FC<{
  query: string;
  loadingText: string;
  isLightTheme: boolean;
}> = React.memo(({ query, loadingText, isLightTheme }) => {
  const barCls = isLightTheme ? 'bg-slate-200' : 'bg-slate-800';
  const subBarCls = isLightTheme ? 'bg-slate-100' : 'bg-slate-800/60';
  return (
    <div className="px-4 py-6 space-y-5 animate-pulse">
      <div className="flex items-center gap-2 text-xs font-medium text-[#4285F4]">
        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
        <span className="truncate">
          {loadingText} &ldquo;{query}&rdquo;...
        </span>
      </div>
      {[1, 2, 3].map((i) => (
        <div key={i} className="space-y-2">
          <div className="flex items-center gap-2">
            <div className={`w-7 h-7 rounded-full ${barCls}`} />
            <div className={`h-3 w-36 rounded ${barCls}`} />
          </div>
          <div className={`h-4 w-3/4 rounded ${barCls}`} />
          <div className={`h-3 w-full rounded ${subBarCls}`} />
        </div>
      ))}
    </div>
  );
});

function isRestrictedMediaUrl(url?: string): boolean {
  if (!url) return false;
  return /explicit\.bing\.net/i.test(url);
}

function detectFileCategoryFromUrl(url: string): 'video' | 'image' | 'document' | null {
  if (/\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(url)) return 'video';
  if (/\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(url)) return 'image';
  if (/\.(pdf|docx?|xlsx?|pptx?|txt|csv|json|zip|rar)(\?|$)/i.test(url)) return 'document';
  return null;
}

const ProxyResilientImg: React.FC<{
  primaryUrl?: string;
  fallbackUrl?: string;
  alt: string;
  className?: string;
  unlocked?: boolean;
  preferProxy?: boolean;
  isVideo?: boolean;
}> = React.memo(({
  primaryUrl,
  fallbackUrl,
  alt,
  className = '',
  unlocked = true,
  preferProxy = true,
  isVideo = false,
}) => {
  const candidates = React.useMemo(() => {
    const list: string[] = [];
    const push = (u?: string) => {
      if (u && !list.includes(u)) list.push(u);
    };
    const uq = '&unlock=1';
    if (preferProxy) {
      if (primaryUrl) push(apiUrl(`/api/media?url=${encodeURIComponent(primaryUrl)}${uq}`));
      if (fallbackUrl && fallbackUrl !== primaryUrl) push(apiUrl(`/api/media?url=${encodeURIComponent(fallbackUrl)}${uq}`));
      push(primaryUrl);
      push(fallbackUrl);
    } else {
      push(primaryUrl);
      if (primaryUrl) push(apiUrl(`/api/media?url=${encodeURIComponent(primaryUrl)}${uq}`));
      push(fallbackUrl);
      if (fallbackUrl && fallbackUrl !== primaryUrl) push(apiUrl(`/api/media?url=${encodeURIComponent(fallbackUrl)}${uq}`));
    }
    return list;
  }, [primaryUrl, fallbackUrl, unlocked, preferProxy]);

  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setIdx(0);
    setLoaded(false);
  }, [primaryUrl, fallbackUrl, unlocked]);

  if (!candidates.length || idx >= candidates.length) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-slate-800/50 text-slate-400">
        {isVideo ? (
          <Video className="w-6 h-6 opacity-70" />
        ) : (
          <ImageIcon className="w-6 h-6 opacity-60" />
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full">
      {!loaded && (
        <div
          className="absolute inset-0 bg-slate-700/25 animate-pulse pointer-events-none"
          aria-hidden="true"
        />
      )}
      <img
        src={candidates[idx]}
        alt={alt}
        loading="lazy"
        decoding="async"
        fetchPriority="low"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          setIdx((prev) => prev + 1);
        }}
        className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
});

function parseClientRecencyTs(dateStr?: string, snippet?: string, explicitTs?: number): number {
  if (typeof explicitTs === 'number' && Number.isFinite(explicitTs) && explicitTs > 0) {
    return explicitTs;
  }
  const now = Date.now();
  const text = `${dateStr || ''} ${snippet || ''}`.toLowerCase();

  if (/\b(?:الآن|just now)\b/i.test(text)) return now - 15_000;
  const secM = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:ثانية|ثوان|ثواني)|(\d+)\s*(?:s|sec|secs|seconds?)\s*ago/);
  if (secM) return now - Math.max(1, parseInt(secM[1] || secM[2], 10) || 1) * 1000;

  const minM = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:دقيقة|دقائق)|(\d+)\s*(?:m|min|mins|minutes?)\s*ago/);
  if (minM) return now - Math.max(1, parseInt(minM[1] || minM[2], 10) || 1) * 60_000;

  const hrM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:ساعة|ساعات|ساعتين)|(\d+)\s*(?:h|hr|hrs|hours?)\s*ago/);
  if (hrM) {
    const hrs = text.includes('ساعتين') ? 2 : parseInt(hrM[1] || hrM[2] || '1', 10) || 1;
    return now - hrs * 3_600_000;
  }

  if (/(?:اليوم\s*-|today\s*-)/i.test(text)) return now - 6 * 3_600_000;

  const dayM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:يوم|أيام|يومان|يومين)|(\d+)\s*(?:d|days?)\s*ago/);
  if (dayM) {
    const days = text.includes('يومان') || text.includes('يومين') ? 2 : parseInt(dayM[1] || dayM[2] || '1', 10) || 1;
    return now - days * 86_400_000;
  }
  if (/(?:yesterday|أمس)/i.test(text)) return now - 86_400_000;

  const wkM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:أسبوع|أسابيع|اسبوع)|(\d+)\s*(?:w|wk|wks|weeks?)\s*ago/);
  if (wkM) return now - (parseInt(wkM[1] || wkM[2] || '1', 10) || 1) * 7 * 86_400_000;

  if (dateStr) {
    const parsed = Date.parse(dateStr);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  const yrM = text.match(/\b(202[4-9])\b/);
  if (yrM) return Date.parse(`${yrM[1]}-01-01`);
  return 0;
}

function formatClientPublishedDate(
  item: { date?: string; publishedDate?: string; timestamp?: number; snippet?: string },
  lang: 'ar' | 'en'
): string {
  const raw = (item.publishedDate || item.date || '').trim();
  if (raw && (raw.includes('منذ') || raw.includes('اليوم') || raw.includes('أمس') || raw.includes('الآن') || raw.includes('ago') || raw.includes('Today') || raw.includes('Yesterday'))) {
    return raw;
  }
  const ts = parseClientRecencyTs(raw, item.snippet, item.timestamp);
  if (!ts || ts <= 0) return raw;
  const now = Date.now();
  const diffMs = Math.max(0, now - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  const diffHrs = Math.floor(diffMs / 3_600_000);
  const isAr = lang === 'ar';
  const d = new Date(ts);
  const timeStr = d.toLocaleTimeString(isAr ? 'ar-SA' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (diffMin < 2) return isAr ? 'الآن' : 'Just now';
  if (diffMin < 60) return isAr ? `منذ ${diffMin} دقيقة` : `${diffMin}m ago`;
  if (diffHrs < 6) return isAr ? `منذ ${diffHrs} ${diffHrs === 1 ? 'ساعة' : 'ساعات'} · ${timeStr}` : `${diffHrs}h ago · ${timeStr}`;
  const today = new Date();
  const isToday = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  if (isToday) return isAr ? `اليوم - ${timeStr}` : `Today - ${timeStr}`;
  const yesterday = new Date(today.getTime() - 86_400_000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate();
  if (isYesterday) return isAr ? `أمس - ${timeStr}` : `Yesterday - ${timeStr}`;
  const datePart = d.toLocaleDateString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  });
  return `${datePart} · ${timeStr}`;
}

const ResultThumbnail: React.FC<{
  thumbnail?: string;
  domain: string;
  title: string;
  isLightTheme: boolean;
  isVideo?: boolean;
  videoDuration?: string;
  isBook?: boolean;
  isArabic?: boolean;
}> = React.memo(({ thumbnail, domain, title, isLightTheme, isVideo = false, videoDuration, isBook = false, isArabic = true }) => {
  const candidates = React.useMemo(() => {
    const list: string[] = [];
    const push = (u?: string) => {
      if (u && !list.includes(u)) list.push(u);
    };
    if (thumbnail) {
      push(apiUrl(`/api/media?url=${encodeURIComponent(thumbnail)}&unlock=1`));
      push(thumbnail);
    }
    if (domain) {
      push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`);
    }
    return list;
  }, [thumbnail, domain]);

  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setIdx(0);
    setLoaded(false);
  }, [thumbnail, domain]);

  const currentSrc = candidates[idx];
  const isFaviconFallback = Boolean(currentSrc && currentSrc.includes('s2/favicons'));
  const boxCls = isBook ? 'w-16 h-22' : 'w-24 sm:w-32 aspect-video';

  return (
    <div
      className={`relative ${boxCls} rounded-lg overflow-hidden shrink-0 border flex items-center justify-center ${
        isLightTheme ? 'border-slate-200 bg-slate-100' : 'border-slate-700/80 bg-[#0d1424]'
      }`}
    >
      {currentSrc ? (
        <>
          {!loaded && (
            <div className="absolute inset-0 bg-slate-700/20 animate-pulse pointer-events-none" aria-hidden="true" />
          )}
          <img
            src={currentSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => {
              setLoaded(false);
              setIdx((p) => p + 1);
            }}
            className={`transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'} ${
              isFaviconFallback ? 'w-9 h-9 object-contain rounded-md' : 'w-full h-full object-cover'
            }`}
          />
        </>
      ) : (
        <div className="flex flex-col items-center justify-center text-slate-400">
          {isVideo ? <Video className="w-5 h-5 opacity-75" /> : <Globe className="w-5 h-5 opacity-60" />}
        </div>
      )}

      {isVideo && (
        <>
          <div className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none">
            <div className="w-7 h-7 rounded-full bg-black/80 border border-white/30 text-white flex items-center justify-center shadow">
              <Play className="w-3 h-3 fill-white ms-0.5" />
            </div>
          </div>
          <span className="absolute top-1 start-1 px-1.5 py-0.5 rounded bg-rose-600/95 text-white text-[9.5px] font-bold leading-none shadow-sm pointer-events-none">
            ▶ {isArabic ? 'فيديو' : 'Video'}
          </span>
          {videoDuration && (
            <span className="absolute bottom-1 end-1 px-1 py-0.5 rounded bg-black/85 text-white text-[9.5px] font-mono leading-none tabular-nums pointer-events-none">
              {videoDuration}
            </span>
          )}
        </>
      )}
    </div>
  );
});

export const WebSearchView: React.FC<WebSearchViewProps> = ({
  initialQuery = '',
  activeResult,
  isSearching: parentSearching,
  onSearch,
  onOpenSourceInTab,
  onOpenUrlDirect,
  onSummarize,
  onTranslate,
  onSaveDownload,
  searchHistory,
  onClearHistory,
  globalTheme,
  onToggleGlobalTheme,
  dataSaverEnabled = false,
  onOpenSettings,
  onOpenPrivacy,
  onScrollDirectionChange,
  onInputFocusChange,
  searchDraft = '',
  onDraftChange,
  onClearDraft,
  onRegisterBackHandler,
}) => {
  const { user: authUser, openAccountModal } = useAuth();
  const [langMode, setLangMode] = useState<SearchLangMode>(() => {
    try {
      const saved = localStorage.getItem('alaghalab_web_lang_v1');
      if (saved === 'ar' || saved === 'en' || saved === 'auto') return saved;
    } catch {
      // ignore
    }
    return 'ar';
  });
  const [manualUnlocked, setManualUnlocked] = useState<boolean>(true);
  const [safeSearchOff, setSafeSearchOff] = useState<boolean>(() => readSafeSearchOff());
  const [timeSort, setTimeSort] = useState<TimeSortFilter>('latest');
  const [networkIps, setNetworkIps] = useState<{ ipv4: string | null; ipv6: string | null }>({
    ipv4: null,
    ipv6: null,
  });
  const [translateSerpAr, setTranslateSerpAr] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alaghalab_auto_translate_ar_v1') === '1';
    } catch {
      return false;
    }
  });
  const [translatedSerpMap, setTranslatedSerpMap] = useState<Record<string, string>>({});
  const [isTranslatingSerp, setIsTranslatingSerp] = useState(false);
  const [queryInput, setQueryInput] = useState(initialQuery || activeResult?.query || searchDraft || '');
  const [hasDomSearchText, setHasDomSearchText] = useState(
    Boolean(initialQuery || activeResult?.query || searchDraft)
  );
  const [committedQuery, setCommittedQuery] = useState(initialQuery || activeResult?.query || '');
  const [selectedEngine, setSelectedEngine] = useState<SearchEngineId>('all');
  const [activeTab, setActiveTab] = useState<SerpTab>('all');
  const [activeGoggle, setActiveGoggle] = useState<GoggleId>('all');
  const [enabledGoggles, setEnabledGoggles] = useState<GoggleId[]>(() => readBrowserPrefs().enabledGoggles);
  const [serpCache, setSerpCache] = useState<Record<string, WebSerpResponse>>({});
  const [extraResultsByKey, setExtraResultsByKey] = useState<Record<string, SerpWebResult[]>>({});
  const [loadedPageByKey, setLoadedPageByKey] = useState<Record<string, number>>({});
  const [hasMoreByKey, setHasMoreByKey] = useState<Record<string, boolean>>({});
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isLoadingSerp, setIsLoadingSerp] = useState(false);
  const [serpError, setSerpError] = useState<string | null>(null);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [localLightTheme, setLocalLightTheme] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alaghalab_search_dark_v1') === 'light';
    } catch {
      return false;
    }
  });
  const isLightTheme = globalTheme ? globalTheme === 'light' : localLightTheme;
  const [imageZoomed, setImageZoomed] = useState<boolean>(false);
  const [showGatewayBar, setShowGatewayBar] = useState(false);
  const [openMenuUrl, setOpenMenuUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [activeVideo, setActiveVideo] = useState<SerpVideoResult | null>(null);
  const [activeImage, setActiveImage] = useState<SerpImageResult | null>(null);
  const [inAppViewer, setInAppViewer] = useState<InAppViewerState | null>(null);
  const [relatedMediaMap, setRelatedMediaMap] = useState<
    Record<string, { images: SerpImageResult[]; videos: SerpVideoResult[] }>
  >({});
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleToggleSearchTheme = () => {
    if (onToggleGlobalTheme) {
      onToggleGlobalTheme();
      return;
    }
    setLocalLightTheme((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('alaghalab_search_dark_v1', next ? 'light' : 'dark');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleToggleTranslateSerpAr = () => {
    const next = !translateSerpAr;
    setTranslateSerpAr(next);
    try {
      localStorage.setItem('alaghalab_auto_translate_ar_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const trText = useCallback(
    (text?: string) => {
      if (!text) return '';
      if (!translateSerpAr) return text;
      return translatedSerpMap[text] || text;
    },
    [translateSerpAr, translatedSerpMap]
  );

  const imageInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const activeFetchRef = useRef<AbortController | null>(null);
  const activeAiStreamRef = useRef<AbortController | null>(null);
  const viewerFetchAbortRef = useRef<AbortController | null>(null);
  const viewerLoadTimerRef = useRef<number | null>(null);
  const serpCacheRef = useRef<Record<string, WebSerpResponse>>({});
  const attemptedKeyRef = useRef<string>('');
  const isComposingRef = useRef<boolean>(false);
  const resultsScrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number>(0);
  const lastScrollTopRef = useRef<number>(0);
  const [streamedAiOverview, setStreamedAiOverview] = useState<Record<string, string>>({});
  const [isStreamingAi, setIsStreamingAi] = useState(false);
  const [homeSuggestions, setHomeSuggestions] = useState<string[]>([]);
  const [isLoadingHomeSuggestions, setIsLoadingHomeSuggestions] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [showAppsMenu, setShowAppsMenu] = useState(false);

  // Keep serpCacheRef synced so fetchSerpData stays referentially stable (prevents double-fetches & re-render cascades)
  useEffect(() => {
    serpCacheRef.current = serpCache;
  }, [serpCache]);

  // Abort any in-flight search or AI stream when unmounting
  useEffect(() => {
    return () => {
      activeFetchRef.current?.abort();
      activeAiStreamRef.current?.abort();
    };
  }, []);

  // 220ms Debounced Draft Persistence + Dual-Layer Cached Autocomplete suggestions (paused while composing)
  useEffect(() => {
    const controller = new AbortController();
    let timeoutId: number | null = null;
    const timer = setTimeout(async () => {
      if (isComposingRef.current) return;
      if (!committedQuery || queryInput !== committedQuery) {
        if (onDraftChange) {
          onDraftChange(queryInput);
        } else {
          try {
            if (queryInput) sessionStorage.setItem('alaghalab_search_draft_v1', queryInput);
            else sessionStorage.removeItem('alaghalab_search_draft_v1');
          } catch {
            // ignore
          }
        }
      }
      if (committedQuery) {
        setHomeSuggestions([]);
        return;
      }
      const trimmed = queryInput.trim();
      if (!trimmed) {
        setHomeSuggestions([]);
        setIsLoadingHomeSuggestions(false);
        return;
      }
      const cached = getCachedSuggestions(trimmed);
      if (cached) {
        setHomeSuggestions(cached);
        setIsLoadingHomeSuggestions(false);
        return;
      }
      setIsLoadingHomeSuggestions(true);
      timeoutId = window.setTimeout(() => controller.abort(), 2800);
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          const items = Array.isArray(data.suggestions) ? data.suggestions.slice(0, 6) : [];
          if (items.length > 0) setCachedSuggestions(trimmed, items);
          setHomeSuggestions(items);
        }
      } catch {
        // ignore aborted or failed fetches
      } finally {
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        if (!controller.signal.aborted) setIsLoadingHomeSuggestions(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [queryInput, committedQuery, onDraftChange]);

  const handleChangeLangMode = (mode: SearchLangMode) => {
    setLangMode(mode);
    try {
      localStorage.setItem('alaghalab_web_lang_v1', mode);
    } catch {
      // ignore
    }
    if (committedQuery) {
      fetchSerpData(committedQuery, activeTab, false, mode, manualUnlocked, safeSearchOff, timeSort, selectedEngine);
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
    if (committedQuery) {
      fetchSerpData(committedQuery, activeTab, false, langMode, next, safeSearchOff, timeSort, selectedEngine);
    }
  };

  const handleToggleSafeSearchOff = (forceValue?: boolean) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !safeSearchOff;
    setSafeSearchOff(next);
    writeSafeSearchOff(next);
    if (committedQuery) {
      fetchSerpData(committedQuery, activeTab, false, langMode, manualUnlocked, next, timeSort, selectedEngine);
    }
  };

  useEffect(() => {
    const syncSafe = () => setSafeSearchOff(readSafeSearchOff());
    window.addEventListener(SETTINGS_CHANGED_EVENT, syncSafe);
    window.addEventListener('storage', syncSafe);
    return () => {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, syncSafe);
      window.removeEventListener('storage', syncSafe);
    };
  }, []);

  const openReaderFallback = useCallback(
    async (targetUrl: string, fallbackTitle: string) => {
      try {
        const res = await fetch(
          apiUrl(`/api/reader?url=${encodeURIComponent(targetUrl)}&safesearch=${safeSearchOff ? 'off' : 'on'}`)
        );
        const data = await res.json();
        if (res.ok && (data?.text || (Array.isArray(data?.images) && data.images.length > 0))) {
          const textStr = String(data.text || '');
          const isRtlDoc = /[\u0600-\u06FF]/.test(`${data.title || ''} ${textStr.slice(0, 300)}`);
          setInAppViewer((prev) =>
            prev && prev.url === targetUrl
              ? {
                  ...prev,
                  title: data.title || prev.title || fallbackTitle,
                  mode: 'reader',
                  loading: false,
                  readerData: {
                    title: data.title || fallbackTitle,
                    description: data.description || '',
                    text: textStr,
                    images: Array.isArray(data.images) ? data.images : [],
                    links: Array.isArray(data.links) ? data.links : [],
                    dir: isRtlDoc ? 'rtl' : 'ltr',
                  },
                }
              : prev
          );
          return;
        }
      } catch {
        // ignore reader failure
      }
      setInAppViewer((prev) => (prev && prev.url === targetUrl ? { ...prev, loading: false } : prev));
    },
    [safeSearchOff]
  );

  const openInAppSiteViewer = useCallback(
    (rawUrl: string, rawTitle?: string, preserveScroll = true) => {
      const targetUrl = normalizeExternalUrl(rawUrl);
      if (!targetUrl) return;
      if (preserveScroll && resultsScrollRef.current) {
        savedScrollTopRef.current = resultsScrollRef.current.scrollTop;
      }

      if (viewerFetchAbortRef.current) {
        viewerFetchAbortRef.current.abort();
        viewerFetchAbortRef.current = null;
      }
      if (viewerLoadTimerRef.current !== null) {
        window.clearTimeout(viewerLoadTimerRef.current);
        viewerLoadTimerRef.current = null;
      }

      const domain = getHostnameClean(targetUrl);
      const title = (rawTitle || domain || targetUrl).trim();
      const ytId = extractYouTubeVideoId(targetUrl);
      if (ytId) {
        setInAppViewer({
          url: targetUrl,
          title,
          domain,
          mode: 'youtube',
          reloadKey: Date.now(),
          loading: false,
        });
        return;
      }

      // Synchronous instant cache hit from background prefetching
      const cached = getCachedHybridHtml(targetUrl, safeSearchOff);
      if (cached && cached.kind === 'html' && cached.html) {
        setInAppViewer({
          url: cached.finalUrl || targetUrl,
          title: cached.title || title,
          domain: getHostnameClean(cached.finalUrl || targetUrl),
          mode: 'hybrid',
          reloadKey: Date.now(),
          hybridHtml: cached.html,
          loading: false,
        });
        return;
      }

      setInAppViewer({
        url: targetUrl,
        title,
        domain,
        mode: 'hybrid',
        reloadKey: Date.now(),
        loading: true,
      });

      const controller = new AbortController();
      viewerFetchAbortRef.current = controller;

      fetchHybridPageHtml(targetUrl, controller.signal, safeSearchOff)
        .then((res) => {
          if (controller.signal.aborted) return;
          if (viewerLoadTimerRef.current !== null) {
            window.clearTimeout(viewerLoadTimerRef.current);
            viewerLoadTimerRef.current = null;
          }
          const htmlStr = res.html || '';
          const isBlockedOrCloudflare =
            /Just a moment|Cloudflare|Checking your browser|Access Denied|Attention Required|captcha/i.test(htmlStr) ||
            htmlStr.length < 350;

          if (isBlockedOrCloudflare) {
            void openReaderFallback(targetUrl, title);
            return;
          }

          setInAppViewer((prev) => {
            if (!prev || prev.url !== targetUrl) return prev;
            return {
              ...prev,
              title: res.title || prev.title,
              domain: getHostnameClean(res.finalUrl || targetUrl),
              mode: 'hybrid',
              hybridHtml: htmlStr,
              loading: false,
            };
          });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          void openReaderFallback(targetUrl, title);
        });

      viewerLoadTimerRef.current = window.setTimeout(() => {
        setInAppViewer((prev) => {
          if (!prev || prev.url !== targetUrl || !prev.loading) return prev;
          if (!prev.hybridHtml) {
            void openReaderFallback(targetUrl, title);
          }
          return { ...prev, loading: false };
        });
      }, 3800);
    },
    [safeSearchOff, openReaderFallback]
  );

  const closeInAppViewer = useCallback(() => {
    if (viewerFetchAbortRef.current) {
      viewerFetchAbortRef.current.abort();
      viewerFetchAbortRef.current = null;
    }
    if (viewerLoadTimerRef.current !== null) {
      window.clearTimeout(viewerLoadTimerRef.current);
      viewerLoadTimerRef.current = null;
    }
    setInAppViewer(null);
    requestAnimationFrame(() => {
      if (resultsScrollRef.current && savedScrollTopRef.current > 0) {
        resultsScrollRef.current.scrollTop = savedScrollTopRef.current;
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      viewerFetchAbortRef.current?.abort();
      if (viewerLoadTimerRef.current !== null) {
        window.clearTimeout(viewerLoadTimerRef.current);
      }
    };
  }, []);

  // Listen for in-iframe link clicks and layout failure signals from hybrid srcDoc pages
  useEffect(() => {
    if (!inAppViewer) return;
    const onMessage = (evt: MessageEvent) => {
      const payload = evt.data;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'webnova-hybrid-nav' && typeof payload.url === 'string') {
        openInAppSiteViewer(payload.url, undefined, false);
      } else if (payload.type === 'webnova-hybrid-layout-broken') {
        void openReaderFallback(inAppViewer.url, inAppViewer.title);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [inAppViewer, openInAppSiteViewer, openReaderFallback]);

  const searchBackRef = React.useRef<() => boolean>(() => false);
  searchBackRef.current = () => {
    if (inAppViewer) {
      closeInAppViewer();
      return true;
    }
    if (activeVideo) {
      setActiveVideo(null);
      return true;
    }
    if (activeImage) {
      setImageZoomed(false);
      setActiveImage(null);
      return true;
    }
    if (showPlusMenu) {
      setShowPlusMenu(false);
      return true;
    }
    if (showAppsMenu) {
      setShowAppsMenu(false);
      return true;
    }
    if (showGatewayBar) {
      setShowGatewayBar(false);
      return true;
    }
    if (committedQuery) {
      setCommittedQuery('');
      setQueryInput('');
      setSerpError(null);
      if (onClearDraft) onClearDraft();
      return true;
    }
    return false;
  };

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    return onRegisterBackHandler(() => searchBackRef.current());
  }, [onRegisterBackHandler]);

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

  // Stream AI Overview progressively in background AFTER live results are already visible
  const startAiOverviewStream = useCallback(
    async (
      key: string,
      query: string,
      lang: 'ar' | 'en',
      sources: SerpWebResult[]
    ) => {
      if (activeAiStreamRef.current) {
        activeAiStreamRef.current.abort();
      }
      const controller = new AbortController();
      activeAiStreamRef.current = controller;
      setIsStreamingAi(true);
      let accumulated = '';
      const timeoutId = window.setTimeout(() => controller.abort(), 9000);

      try {
        const res = await fetch(apiUrl('/api/web-serp/ai-stream'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            lang,
            sources: sources.slice(0, 6).map((s) => ({
              title: s.title,
              domain: s.domain,
              snippet: s.snippet,
            })),
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let flushRaf: number | null = null;

        const scheduleFlush = () => {
          if (flushRaf !== null) return;
          flushRaf = window.requestAnimationFrame(() => {
            flushRaf = null;
            if (!controller.signal.aborted && accumulated) {
              setStreamedAiOverview((prev) =>
                prev[key] === accumulated ? prev : { ...prev, [key]: accumulated }
              );
            }
          });
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done || controller.signal.aborted) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr) continue;
            try {
              const evt = JSON.parse(jsonStr);
              if (evt.delta) {
                accumulated += evt.delta;
                scheduleFlush();
              }
              if (evt.done) break;
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
        if (flushRaf !== null) {
          window.cancelAnimationFrame(flushRaf);
        }
        if (accumulated && !controller.signal.aborted) {
          setStreamedAiOverview((prev) => ({ ...prev, [key]: accumulated }));
          const existing = serpCacheRef.current[key];
          if (existing) {
            const updated = { ...existing, aiOverview: accumulated, aiStreamAvailable: false };
            serpCacheRef.current = { ...serpCacheRef.current, [key]: updated };
            setCachedSerp(key, updated);
          }
        }
      } catch {
        // Silently keep instant factual overview on abort or network failure
      } finally {
        window.clearTimeout(timeoutId);
        if (activeAiStreamRef.current === controller) {
          setIsStreamingAi(false);
        }
      }
    },
    []
  );

  const fetchSerpData = useCallback(
    async (
      query: string,
      tab: SerpTab,
      force = false,
      langOverride?: SearchLangMode,
      unlockOverride?: boolean,
      safeSearchOffOverride?: boolean,
      timeSortOverride?: TimeSortFilter,
      engineOverride?: SearchEngineId
    ) => {
      const clean = query.trim();
      if (!clean) return;
      const effectiveMode = langOverride || langMode;
      const effectiveUnlock = typeof unlockOverride === 'boolean' ? unlockOverride : manualUnlocked;
      const effectiveSafeOff =
        typeof safeSearchOffOverride === 'boolean' ? safeSearchOffOverride : safeSearchOff;
      const effectiveTimeSort = timeSortOverride || timeSort;
      const effectiveEngine = engineOverride || selectedEngine;
      const cacheKey = buildSerpCacheKey(
        clean,
        tab,
        effectiveMode,
        effectiveTimeSort,
        Boolean(dataSaverEnabled),
        effectiveUnlock,
        effectiveSafeOff,
        1,
        effectiveEngine
      );

      // Always cancel any in-flight search & AI stream immediately when starting a new search/tab fetch
      if (activeFetchRef.current) {
        activeFetchRef.current.abort();
        activeFetchRef.current = null;
      }
      if (activeAiStreamRef.current) {
        activeAiStreamRef.current.abort();
        activeAiStreamRef.current = null;
        setIsStreamingAi(false);
      }

      // Check dual-layer cache (state ref -> global LRU memory + localStorage) for instant results
      if (!force) {
        const hit = serpCacheRef.current[cacheKey] || getCachedSerp(cacheKey);
        if (hit) {
          if (!serpCacheRef.current[cacheKey]) {
            serpCacheRef.current = { ...serpCacheRef.current, [cacheKey]: hit };
            setSerpCache((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: hit }));
          }
          setSerpError(null);
          setIsLoadingSerp(false);
          return;
        }
      }

      const controller = new AbortController();
      activeFetchRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 7500);

      setIsLoadingSerp(true);
      setSerpError(null);
      try {
        const res = await fetch(
          `/api/web-serp?q=${encodeURIComponent(clean)}&tab=${encodeURIComponent(tab)}&engine=${encodeURIComponent(
            effectiveEngine
          )}&lang=${encodeURIComponent(
            effectiveMode
          )}&timeSort=${encodeURIComponent(effectiveTimeSort)}&datasaver=${dataSaverEnabled ? '1' : '0'}${
            effectiveUnlock ? '&unlock=1' : ''
          }&safesearch=${effectiveSafeOff ? 'off' : 'on'}`,
          { signal: controller.signal }
        );
        const data = (await res.json()) as WebSerpResponse;
        if (!res.ok) {
          throw new Error(
            data.error ||
              (effectiveMode === 'en' ? UI_TEXT.en.fetchErrorFallback : UI_TEXT.ar.fetchErrorFallback)
          );
        }
        serpCacheRef.current = { ...serpCacheRef.current, [cacheKey]: data };
        setCachedSerp(cacheKey, data);
        setSerpCache((prev) => ({ ...prev, [cacheKey]: data }));
        setIsLoadingSerp(false);

        // Kick off non-blocking SSE AI Overview stream after results are already rendered
        if (
          data.aiStreamAvailable &&
          !dataSaverEnabled &&
          (tab === 'all' || tab === 'ai') &&
          !controller.signal.aborted
        ) {
          const streamLang: 'ar' | 'en' = data.lang === 'en' ? 'en' : 'ar';
          void startAiOverviewStream(cacheKey, clean, streamLang, data.results || []);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          if (activeFetchRef.current === controller) {
            setSerpError(
              effectiveMode === 'en'
                ? 'Request timed out — please retry.'
                : 'استغرق جلب النتائج وقتاً أطول من المعتاد — يمكنك إعادة المحاولة.'
            );
          }
          return;
        }
        setSerpError(
          err?.message ||
            (effectiveMode === 'en' ? UI_TEXT.en.connectErrorFallback : UI_TEXT.ar.connectErrorFallback)
        );
      } finally {
        window.clearTimeout(timeoutId);
        if (activeFetchRef.current === controller) {
          activeFetchRef.current = null;
          setIsLoadingSerp(false);
        }
      }
    },
    [langMode, manualUnlocked, safeSearchOff, timeSort, selectedEngine, dataSaverEnabled, startAiOverviewStream]
  );

  // Sync incoming initialQuery from App / SearchOverlay / BrowserChrome and fetch on remount if needed
  useEffect(() => {
    if (isComposingRef.current) return;
    const incoming = (initialQuery || activeResult?.query || '').trim();
    if (!incoming) return;
    if (incoming !== committedQuery) {
      setQueryInput(incoming);
      setCommittedQuery(incoming);
      setActiveTab('all');
      setOverviewExpanded(false);
      attemptedKeyRef.current = buildSerpCacheKey(
        incoming,
        'all',
        langMode,
        timeSort,
        Boolean(dataSaverEnabled),
        manualUnlocked,
        safeSearchOff,
        1,
        selectedEngine
      );
      fetchSerpData(incoming, 'all', false, langMode, manualUnlocked, safeSearchOff, timeSort, selectedEngine);
    } else {
      const key = buildSerpCacheKey(
        incoming,
        activeTab,
        langMode,
        timeSort,
        Boolean(dataSaverEnabled),
        manualUnlocked,
        safeSearchOff,
        1,
        selectedEngine
      );
      if (!serpCacheRef.current[key] && !getCachedSerp(key) && attemptedKeyRef.current !== key) {
        attemptedKeyRef.current = key;
        fetchSerpData(incoming, activeTab, false, langMode, manualUnlocked, safeSearchOff, timeSort, selectedEngine);
      }
    }
  }, [
    initialQuery,
    activeResult?.query,
    committedQuery,
    activeTab,
    langMode,
    manualUnlocked,
    safeSearchOff,
    timeSort,
    selectedEngine,
    dataSaverEnabled,
    fetchSerpData,
  ]);

  // Close menus on outside click
  useEffect(() => {
    if (!openMenuUrl) return;
    const handler = () => setOpenMenuUrl(null);
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, [openMenuUrl]);

  useEffect(() => {
    const onPrefs = () => setEnabledGoggles(readBrowserPrefs().enabledGoggles);
    window.addEventListener(BRAVE_PREFS_CHANGED_EVENT, onPrefs);
    return () => window.removeEventListener(BRAVE_PREFS_CHANGED_EVENT, onPrefs);
  }, []);

  const executeSearch = (raw: string, tabOverride?: SerpTab, engineOverride?: SearchEngineId) => {
    const clean = raw.trim();
    if (!clean) return;
    isComposingRef.current = false;
    setHomeSuggestions([]);
    const targetEngine = engineOverride || selectedEngine;
    if (engineOverride) setSelectedEngine(engineOverride);

    // Brave Bangs shortcuts (!w, !yt, !r, !g, !b, !gh, !so, !brave, !ddg)
    const bangLang: 'ar' | 'en' = langMode === 'en' ? 'en' : 'ar';
    const bangHit = resolveBangQuery(clean, bangLang);
    if (bangHit && onOpenUrlDirect) {
      if (onClearDraft) onClearDraft();
      setNotice(
        bangLang === 'en'
          ? `Opening ${bangHit.bang.labelEn} (${bangHit.bang.bang}) for "${bangHit.query}"`
          : `فتح ${bangHit.bang.labelAr} (${bangHit.bang.bang}) للبحث عن "${bangHit.query}"`
      );
      window.setTimeout(() => setNotice(null), 2600);
      openInAppSiteViewer(bangHit.url, `${bangHit.bang.labelAr}: ${bangHit.query}`, false);
      return;
    }

    if (isProbablyUrl(clean)) {
      if (onClearDraft) onClearDraft();
      openInAppSiteViewer(normalizeExternalUrl(clean), clean, false);
      return;
    }
    const targetTab = tabOverride || activeTab;
    setQueryInput(clean);
    setCommittedQuery(clean);
    setOverviewExpanded(false);
    setActiveGoggle('all');
    if (onClearDraft) onClearDraft();
    if (tabOverride) setActiveTab(tabOverride);
    onSearch(clean);
    fetchSerpData(clean, targetTab, false, langMode, manualUnlocked, safeSearchOff, timeSort, targetEngine);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const liveVal = searchInputRef.current?.value ?? queryInput;
    executeSearch(
      liveVal,
      activeTab === 'images' || activeTab === 'videos' || activeTab === 'news' || activeTab === 'discussions'
        ? activeTab
        : 'all'
    );
  };

  const handleSelectTab = (tab: SerpTab) => {
    setActiveTab(tab);
    if (committedQuery) {
      fetchSerpData(committedQuery, tab, false, langMode, manualUnlocked, safeSearchOff, timeSort, selectedEngine);
    }
  };

  const handleSelectEngine = (engId: SearchEngineId) => {
    setSelectedEngine(engId);
    const liveQuery = (searchInputRef.current?.value ?? queryInput).trim();
    if (committedQuery) {
      fetchSerpData(committedQuery, activeTab, false, langMode, manualUnlocked, safeSearchOff, timeSort, engId);
    } else if (liveQuery) {
      executeSearch(liveQuery, activeTab, engId);
    } else {
      searchInputRef.current?.focus();
    }
  };

  const handleLoadMoreResults = async () => {
    if (!committedQuery || !cacheKey || isLoadingMore) return;
    const nextPage = (loadedPageByKey[cacheKey] || currentSerp?.page || 1) + 1;
    setIsLoadingMore(true);
    try {
      const res = await fetch(
        `/api/web-serp?q=${encodeURIComponent(committedQuery)}&tab=${encodeURIComponent(
          activeTab
        )}&engine=${encodeURIComponent(selectedEngine)}&lang=${encodeURIComponent(
          langMode
        )}&timeSort=${encodeURIComponent(timeSort)}&datasaver=${dataSaverEnabled ? '1' : '0'}${
          manualUnlocked ? '&unlock=1' : ''
        }&safesearch=${safeSearchOff ? 'off' : 'on'}&page=${nextPage}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as WebSerpResponse;
      const newItems = Array.isArray(data.results) ? data.results : [];
      if (newItems.length > 0) {
        setExtraResultsByKey((prev) => {
          const existing = [...(currentSerp?.results || []), ...(prev[cacheKey] || [])];
          const seen = new Set(existing.map((r) => r.url.replace(/\/+$/, '').toLowerCase()));
          const uniqueNew = newItems.filter((item) => {
            const k = item.url.replace(/\/+$/, '').toLowerCase();
            if (!k || seen.has(k)) return false;
            seen.add(k);
            return true;
          });
          return { ...prev, [cacheKey]: [...(prev[cacheKey] || []), ...uniqueNew] };
        });
      }
      setLoadedPageByKey((prev) => ({ ...prev, [cacheKey]: nextPage }));
      setHasMoreByKey((prev) => ({ ...prev, [cacheKey]: Boolean(data.hasMore && newItems.length > 0) }));
    } catch {
      // ignore transient load-more error
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleOpenLiveUrl = (url: string, title?: string) => {
    setOpenMenuUrl(null);
    openInAppSiteViewer(url, title, true);
  };

  const handleChangeTimeSort = (next: TimeSortFilter) => {
    setTimeSort(next);
    if (committedQuery) {
      fetchSerpData(committedQuery, activeTab, false, langMode, manualUnlocked, safeSearchOff, next, selectedEngine);
    }
  };

  const cacheKey = committedQuery
    ? buildSerpCacheKey(
        committedQuery,
        activeTab,
        langMode,
        timeSort,
        Boolean(dataSaverEnabled),
        manualUnlocked,
        safeSearchOff,
        1,
        selectedEngine
      )
    : '';
  const currentSerp: WebSerpResponse | undefined = cacheKey
    ? serpCache[cacheKey] || getCachedSerp(cacheKey) || undefined
    : undefined;
  const fallbackAllKey = committedQuery
    ? buildSerpCacheKey(
        committedQuery,
        'all',
        langMode,
        timeSort,
        Boolean(dataSaverEnabled),
        manualUnlocked,
        safeSearchOff,
        1,
        selectedEngine
      )
    : '';
  const cachedAll = fallbackAllKey
    ? serpCache[fallbackAllKey] || getCachedSerp(fallbackAllKey) || undefined
    : undefined;

  const effectiveLang: 'ar' | 'en' = langMode === 'en' ? 'en' : 'ar';
  const serpDir: 'rtl' | 'ltr' = effectiveLang === 'ar' ? 'rtl' : 'ltr';
  const isRtl = serpDir === 'rtl';
  const alignCls = isRtl ? 'text-right' : 'text-left';
  const t = UI_TEXT[effectiveLang];
  const tabsList = SERP_TABS_LABELS[effectiveLang];
  const directEngines = getDirectEngines(effectiveLang, safeSearchOff, timeSort);
  const quickTopics = QUICK_TOPICS_BY_LANG[effectiveLang];

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 1600);
    } catch {
      setNotice(t.copyError);
      setTimeout(() => setNotice(null), 2000);
    }
    setOpenMenuUrl(null);
  };

  const handleVoiceSearch = () => {
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const SpeechRecognitionAPI =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) {
      setNotice(t.voiceUnsupported);
      setTimeout(() => setNotice(null), 3000);
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.lang = effectiveLang === 'en' ? 'en-US' : 'ar-SA';
      recognition.interimResults = true;
      recognitionRef.current = recognition;
      recognition.onstart = () => {
        setIsListening(true);
        setNotice(t.voiceListening);
      };
      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setQueryInput(transcript);
        if (event.results[event.results.length - 1]?.isFinal && transcript.trim()) {
          setIsListening(false);
          setNotice(null);
          executeSearch(transcript.trim(), 'all');
        }
      };
      recognition.onerror = () => {
        setIsListening(false);
        setNotice(t.voiceError);
        setTimeout(() => setNotice(null), 3000);
      };
      recognition.onend = () => setIsListening(false);
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  const handleImageSearchFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setIsAnalyzingImage(true);
    setNotice(t.imageAnalyzing);
    const reader = new FileReader();
    reader.onloadend = async () => {
      try {
        const res = await fetch('/api/ai/vision-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageData: reader.result,
            mimeType: file.type || 'image/jpeg',
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.query) throw new Error(data.error || t.imageFailed);
        setNotice(null);
        executeSearch(data.query, 'all');
      } catch (err: any) {
        setNotice(err?.message || t.imageFailed);
        setTimeout(() => setNotice(null), 3000);
      } finally {
        setIsAnalyzingImage(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const hasWarmCrossTabData =
    (activeTab === 'images' && (cachedAll?.images?.length || 0) > 0) ||
    ((activeTab === 'videos' || activeTab === 'shorts') && (cachedAll?.videos?.length || 0) > 0);
  const loading = (isLoadingSerp && !hasWarmCrossTabData) || (!currentSerp && !hasWarmCrossTabData && parentSearching && !serpError);
  const aiText =
    (cacheKey && streamedAiOverview[cacheKey]) ||
    currentSerp?.aiOverview ||
    (activeTab === 'all' || activeTab === 'ai' ? activeResult?.answer || '' : '');
  const rawWebResults: SerpWebResult[] = [
    ...(currentSerp?.results || []),
    ...((cacheKey && extraResultsByKey[cacheKey]) || []),
  ];
  const goggledResults: SerpWebResult[] =
    activeTab === 'discussions' ? rawWebResults : applyGoggleToResults(rawWebResults, activeGoggle);
  const webResults: SerpWebResult[] = React.useMemo(() => {
    if (timeSort === 'all' && activeTab !== 'news') return goggledResults;
    return goggledResults
      .map((item, idx) => ({
        item,
        idx,
        ts: parseClientRecencyTs(item.publishedDate || item.date, item.snippet, item.timestamp),
      }))
      .sort((a, b) => {
        if (b.ts !== a.ts) return b.ts - a.ts;
        return a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }, [goggledResults, timeSort, activeTab]);

  const discussionResults: SerpWebResult[] =
    activeTab === 'discussions'
      ? webResults
      : currentSerp?.discussions || cachedAll?.discussions || [];
  const aiCitations: SearchSource[] =
    currentSerp?.aiCitations && currentSerp.aiCitations.length > 0
      ? currentSerp.aiCitations
      : webResults.slice(0, 8).map((r) => ({ title: r.title, url: r.url, domain: r.siteName || r.domain }));
  const webSearchQueries: string[] = currentSerp?.webSearchQueries || cachedAll?.webSearchQueries || [];
  const hasMoreResults = cacheKey
    ? hasMoreByKey[cacheKey] !== undefined
      ? hasMoreByKey[cacheKey]
      : Boolean(currentSerp?.hasMore)
    : false;
  const imageResults: SerpImageResult[] =
    currentSerp?.images?.length ? currentSerp.images : activeTab === 'images' ? cachedAll?.images || [] : [];
  const rawVideoResults: SerpVideoResult[] =
    currentSerp?.videos?.length
      ? currentSerp.videos
      : activeTab === 'videos' || activeTab === 'shorts' || activeTab === 'web' || activeTab === 'news'
      ? cachedAll?.videos || []
      : [];
  const videoResults: SerpVideoResult[] = React.useMemo(() => {
    if (timeSort === 'all' && activeTab !== 'news') return rawVideoResults;
    return rawVideoResults
      .map((v, idx) => ({
        v,
        idx,
        ts: parseClientRecencyTs(v.publishedDate, v.title, v.timestamp),
      }))
      .sort((a, b) => {
        if (b.ts !== a.ts) return b.ts - a.ts;
        return a.idx - b.idx;
      })
      .map((entry) => entry.v);
  }, [rawVideoResults, timeSort, activeTab]);
  const relatedSearches: string[] = currentSerp?.relatedSearches || cachedAll?.relatedSearches || [];

  const getMediaRelatedQuery = useCallback(
    (title?: string, domain?: string) => {
      const cleaned = (title || '')
        .replace(/[|•·–—\-_:/\\()[\]{}"'«»]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const words = cleaned.split(' ').filter((w) => w.length > 1).slice(0, 5);
      if (words.length >= 2) return words.join(' ');
      if (committedQuery.trim()) return committedQuery.trim();
      if (cleaned) return cleaned;
      return (domain || '').replace(/^www\./i, '');
    },
    [committedQuery]
  );

  // Fetch live similar images or videos whenever the user opens an image/video modal
  useEffect(() => {
    const isImg = Boolean(activeImage);
    const isVid = Boolean(activeVideo);
    if (!isImg && !isVid) return;

    const key = activeImage ? `img:${activeImage.imageUrl}` : `vid:${activeVideo!.url}`;
    if (relatedMediaMap[key]) {
      setIsLoadingRelated(false);
      return;
    }

    const q = activeImage
      ? getMediaRelatedQuery(activeImage.title, activeImage.domain)
      : getMediaRelatedQuery(activeVideo!.title, activeVideo!.channel);
    if (!q) return;

    const controller = new AbortController();
    setIsLoadingRelated(true);
    const tabParam = activeImage ? 'images' : 'videos';
    const url = apiUrl(
      `/api/web-serp?q=${encodeURIComponent(q)}&tab=${tabParam}&lang=${langMode}&skipAi=1&unlock=1&safesearch=off`
    );

    fetch(url, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WebSerpResponse | null) => {
        if (!data) return;
        setRelatedMediaMap((prev) => ({
          ...prev,
          [key]: {
            images: Array.isArray(data.images) ? data.images : [],
            videos: Array.isArray(data.videos) ? data.videos : [],
          },
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingRelated(false);
      });

    return () => {
      controller.abort();
    };
  }, [activeImage, activeVideo, langMode, getMediaRelatedQuery, relatedMediaMap]);

  // Batch-translate non-Arabic SERP titles, snippets, media titles, & overview when translateSerpAr is ON
  useEffect(() => {
    if (!translateSerpAr || !committedQuery) return;
    const pool: string[] = [];
    const pushCandidate = (s?: string) => {
      const clean = (s || '').trim();
      if (!clean || clean.length < 2 || pool.includes(clean)) return;
      if (translatedSerpMap[clean]) return;
      if (!/[A-Za-z]{2,}/.test(clean)) return;
      pool.push(clean);
    };

    webResults.slice(0, 12).forEach((r) => {
      pushCandidate(r.title);
      pushCandidate(r.snippet);
    });
    imageResults.slice(0, 12).forEach((i) => pushCandidate(i.title));
    videoResults.slice(0, 10).forEach((v) => pushCandidate(v.title));
    relatedSearches.slice(0, 6).forEach((rel) => pushCandidate(rel));
    if (aiText) pushCandidate(aiText.slice(0, 1400));

    if (!pool.length) return;
    const batch = pool.slice(0, 40);
    let cancelled = false;
    setIsTranslatingSerp(true);
    fetch('/api/translate/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: batch, targetLang: 'ar' }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !Array.isArray(data?.translations)) return;
        setTranslatedSerpMap((prev) => {
          const next = { ...prev };
          batch.forEach((orig, idx) => {
            const tr = data.translations[idx];
            if (typeof tr === 'string' && tr.trim()) {
              next[orig] = tr.trim();
            }
          });
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsTranslatingSerp(false);
      });

    return () => {
      cancelled = true;
    };
  }, [translateSerpAr, committedQuery, webResults, imageResults, videoResults, relatedSearches, aiText, translatedSerpMap]);

  // Background prefetcher: silently warm top 3-4 result pages right after results render
  const prefetchSignature = webResults
    .slice(0, 4)
    .map((r) => r.url)
    .join('|');
  useEffect(() => {
    if (!committedQuery || !prefetchSignature || dataSaverEnabled) return;
    const urls = prefetchSignature.split('|').filter(Boolean);
    if (urls.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      urls.forEach((u) => {
        void prefetchHybridPageHtml(u, controller.signal, safeSearchOff);
      });
    }, 260);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [committedQuery, prefetchSignature, dataSaverEnabled, safeSearchOff]);

  // Surface colors matching screenshot (crisp white web SERP) with optional dark mode
  const bgPage = isLightTheme ? 'bg-white text-[#202124]' : 'bg-[#0b101d] text-slate-100';
  const bgHeader = isLightTheme ? 'bg-white border-[#dadce0]' : 'bg-[#0f172a] border-slate-800';
  const bgCard = isLightTheme ? 'bg-white border-[#dadce0]' : 'bg-[#0f172a] border-slate-800';
  const bgPill = isLightTheme
    ? 'bg-white border-[#dfe1e5] shadow-[0_2px_8px_rgba(32,33,36,0.08)]'
    : 'bg-[#1e293b] border-slate-700';
  const linkTitleCls = isLightTheme
    ? 'text-[#1a0dab] hover:underline'
    : 'text-[#8ab4f8] hover:underline';
  const mutedText = isLightTheme ? 'text-[#5f6368]' : 'text-slate-400';
  const urlText = isLightTheme ? 'text-[#4d5156]' : 'text-emerald-400/90';
  const dividerCls = isLightTheme ? 'border-[#ebebeb]' : 'border-slate-800/80';

  const renderResultCard = (item: SerpWebResult, idx: number) => {
    let displayUrl = item.url;
    try {
      const parsed = new URL(item.url);
      displayUrl = `${parsed.protocol}//${parsed.hostname}${parsed.pathname !== '/' ? parsed.pathname.slice(0, 32) : ''}`;
    } catch {
      displayUrl = item.domain || item.url;
    }

    const isMenuOpen = openMenuUrl === item.url;
    const fileCat = detectFileCategoryFromUrl(item.url);
    const siteClass = classifySiteUrl(item.url, item.title);
    const displayTitle = trText(item.title);
    const displaySnippet = trText(item.snippet);
    const ytId = extractYouTubeVideoId(item.url);
    const isVideoItem = Boolean(
      item.isVideo ||
        ytId ||
        /(?:vimeo\.com\/\d+|dailymotion\.com\/video|tiktok\.com\/@[^/]+\/video|twitch\.tv\/videos)/i.test(item.url)
    );
    const resolvedThumb =
      item.thumbnail || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);
    const pubDisplay = formatClientPublishedDate(item, effectiveLang);
    const openVideoInApp = () => {
      setOpenMenuUrl(null);
      setActiveVideo({
        title: item.title,
        url: item.videoUrl || item.url,
        domain: item.domain,
        duration: item.videoDuration,
        thumbnail: resolvedThumb,
        channel: item.siteName || item.domain,
        youtubeId: ytId || undefined,
        publishedDate: pubDisplay || item.publishedDate || item.date,
        timestamp: item.timestamp,
      });
    };
    const handlePrimaryOpen = () => {
      if (isVideoItem) {
        openVideoInApp();
      } else {
        handleOpenLiveUrl(item.url, item.title);
      }
    };
    const guessFileName = (() => {
      const seg = item.url.split('/').pop()?.split('?')[0] || '';
      if (seg.includes('.')) return seg.slice(0, 64);
      const ext = fileCat === 'video' ? '.mp4' : fileCat === 'image' ? '.jpg' : '.pdf';
      return `${(item.title || 'document').replace(/[^\w\u0600-\u06FF.-]+/g, '_').slice(0, 40)}${ext}`;
    })();

    return (
      <article
        key={`${item.url}-${idx}`}
        className={`py-3.5 px-4 border-b ${dividerCls} transition ${
          isLightTheme ? 'hover:bg-[#f8f9fa]' : 'hover:bg-slate-900/50'
        }`}
      >
        {/* Top Row: Favicon + Site Name + Engine + Published Date + 3-dot Menu */}
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <button
            type="button"
            onClick={() => handleOpenLiveUrl(item.url, item.title)}
            className={`flex items-center gap-2.5 min-w-0 flex-1 ${alignCls}`}
          >
            <FaviconImg domain={item.domain} isLight={isLightTheme} />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span
                  dir="auto"
                  className={`text-[13px] font-medium truncate ${
                    isLightTheme ? 'text-[#202124]' : 'text-slate-200'
                  }`}
                >
                  {item.siteName || item.domain}
                </span>
                {item.engine && (
                  <span
                    className={`inline-flex items-center gap-1 shrink-0 text-[10.5px] font-semibold ${
                      isLightTheme ? 'text-[#5f6368]' : 'text-slate-400'
                    }`}
                    title={getEngineDisplayLabel(item.engine, effectiveLang)}
                  >
                    <span aria-hidden="true">·</span>
                    <EngineMonogramIcon engine={item.engine} className="w-3 h-3" />
                    <span>{item.engineLabel || getEngineDisplayLabel(item.engine, effectiveLang)}</span>
                  </span>
                )}
                {pubDisplay && (
                  <span
                    className={`inline-flex items-center gap-1 shrink-0 text-[11px] font-medium ${
                      isLightTheme ? 'text-[#0b57d0]' : 'text-sky-400'
                    }`}
                  >
                    <span aria-hidden="true">·</span>
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>{pubDisplay}</span>
                  </span>
                )}
              </div>
              <div
                className={`text-[11.5px] truncate font-mono ${alignCls} ${urlText}`}
                dir="ltr"
              >
                {displayUrl}
              </div>
            </div>
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenuUrl(isMenuOpen ? null : item.url);
              }}
              className={`p-1.5 rounded-full transition ${
                isLightTheme ? 'text-[#5f6368] hover:bg-slate-100' : 'text-slate-400 hover:bg-slate-800'
              }`}
              title={t.menuOptions}
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {isMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute ${isRtl ? 'left-0' : 'right-0'} top-8 z-30 w-52 rounded-xl border shadow-xl py-1 text-xs ${
                  isLightTheme
                    ? 'bg-white border-slate-200 text-slate-800'
                    : 'bg-[#0f172a] border-slate-700 text-slate-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleOpenLiveUrl(item.url, item.title)}
                  className={`w-full px-3 py-2 flex items-center gap-2 ${alignCls} ${
                    isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>{t.openDirect}</span>
                </button>
                {onOpenUrlDirect && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuUrl(null);
                      onOpenUrlDirect(item.url, item.title);
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2 ${alignCls} ${
                      isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                    }`}
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>{effectiveLang === 'en' ? 'Open in Browser Tab' : 'فتح في تبويب متصفح'}</span>
                  </button>
                )}
                {onSaveDownload && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuUrl(null);
                      onSaveDownload(item.url, guessFileName, fileCat || 'document');
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2 ${alignCls} ${
                      isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{t.downloadMedia}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCopyLink(item.url)}
                  className={`w-full px-3 py-2 flex items-center gap-2 ${alignCls} ${
                    isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                  }`}
                >
                  {copiedUrl === item.url ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>{copiedUrl === item.url ? t.copied : t.copyLink}</span>
                </button>
                {onSummarize && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuUrl(null);
                      onSummarize(`${item.title}\n${item.snippet}\n${item.url}`, item.title);
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2 ${alignCls} ${
                      isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>{t.summarizeAi}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Content Row with Thumbnail / Video Preview & Publication Date */}
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <button
              type="button"
              onClick={handlePrimaryOpen}
              dir="auto"
              className={`text-[17.5px] leading-snug font-medium block w-full text-start ${linkTitleCls}`}
            >
              {displayTitle}
            </button>

            {pubDisplay && (
              <div className={`mt-0.5 flex items-center gap-1.5 text-[11.5px] font-medium ${mutedText}`}>
                <Clock className="w-3 h-3 text-sky-500 shrink-0" />
                <span>{effectiveLang === 'en' ? `Published: ${pubDisplay}` : `تاريخ النشر: ${pubDisplay}`}</span>
                {isVideoItem && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-500 font-bold">▶ {effectiveLang === 'en' ? 'Video' : 'فيديو'}</span>
                  </>
                )}
              </div>
            )}

            {item.source === 'direct' && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleOpenLiveUrl(item.url, item.title)}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition shadow-sm"
                >
                  <Globe className="w-3 h-3 shrink-0" />
                  <span>{effectiveLang === 'en' ? 'Verified Official Site • Open Direct' : 'موقع رسمي مباشر • فتح داخل النافذة'}</span>
                </button>
              </div>
            )}

            {(siteClass.requiresNotice && siteClass.category !== 'web') && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                    siteClass.category === 'adult'
                      ? isLightTheme
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : 'bg-rose-950/60 border-rose-800/60 text-rose-300'
                      : siteClass.category === 'video'
                      ? isLightTheme
                        ? 'bg-purple-50 border-purple-200 text-purple-700'
                        : 'bg-purple-950/60 border-purple-800/60 text-purple-300'
                      : siteClass.category === 'media_stock'
                      ? isLightTheme
                        ? 'bg-amber-50 border-amber-200 text-amber-700'
                        : 'bg-amber-950/60 border-amber-800/60 text-amber-300'
                      : isLightTheme
                      ? 'bg-cyan-50 border-cyan-200 text-cyan-700'
                      : 'bg-cyan-950/60 border-cyan-800/60 text-cyan-300'
                  }`}
                >
                  {effectiveLang === 'en' ? siteClass.labelEn : siteClass.labelAr}
                </span>
              </div>
            )}

            <p
              dir="auto"
              className={`mt-1 text-[13.5px] leading-relaxed line-clamp-3 text-start ${mutedText}`}
            >
              {displaySnippet}
            </p>

            {/* Real direct website / video actions: Instant In-App Viewer */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {isVideoItem ? (
                <button
                  type="button"
                  onClick={openVideoInApp}
                  className="px-2.5 py-1 rounded-full border bg-rose-600 hover:bg-rose-500 border-rose-500 text-white text-[11px] font-semibold flex items-center gap-1 transition shadow-xs"
                >
                  <Play className="w-3 h-3 fill-white shrink-0" />
                  <span>{effectiveLang === 'en' ? 'Watch In-App' : 'تشغيل الفيديو فوراً'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenLiveUrl(item.url, displayTitle || item.title)}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold flex items-center gap-1 transition ${
                    isLightTheme
                      ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                      : 'bg-sky-950/60 border-sky-700/60 text-sky-300 hover:bg-sky-900/60'
                  }`}
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  <span>{effectiveLang === 'en' ? 'Open Site' : 'عرض الموقع فوراً'}</span>
                </button>
              )}
              {fileCat && (
                <button
                  type="button"
                  onClick={() => handleOpenLiveUrl(item.url, item.title)}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold flex items-center gap-1 transition ${
                    isLightTheme
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                      : 'bg-indigo-950/60 border-indigo-700/60 text-indigo-300 hover:bg-indigo-900/60'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span>{t.quickDocPreview}</span>
                </button>
              )}
              {fileCat && onSaveDownload && (
                <button
                  type="button"
                  onClick={() => onSaveDownload(item.url, guessFileName, fileCat)}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold flex items-center gap-1 transition ${
                    isLightTheme
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                      : 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/60'
                  }`}
                >
                  <Download className="w-3 h-3" />
                  <span>{t.downloadMedia}</span>
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrimaryOpen}
            className="shrink-0 focus:outline-none hover:opacity-90 transition"
            aria-label={displayTitle}
          >
            <ResultThumbnail
              thumbnail={resolvedThumb}
              domain={item.domain}
              title={displayTitle || item.title}
              isLightTheme={isLightTheme}
              isVideo={isVideoItem}
              videoDuration={item.videoDuration}
              isBook={activeTab === 'books' || item.source === 'book'}
              isArabic={effectiveLang !== 'en'}
            />
          </button>
        </div>
      </article>
    );
  };

  return (
    <div dir={serpDir} className={`flex-1 flex flex-col min-h-0 overflow-hidden ${alignCls} ${bgPage}`}>
      {/* Sticky Google-style Mobile/Desktop SERP Header (only shown during active search results) */}
      {(committedQuery || loading) && (
      <header className={`sticky top-0 z-20 border-b ${bgHeader} shrink-0`}>
        <div className="max-w-4xl mx-auto px-3 sm:px-4 pt-2 pb-0 space-y-1.5">
          {/* Top Brand + Back + Controls Row */}
          <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  isComposingRef.current = false;
                  setCommittedQuery('');
                  setQueryInput('');
                  setSerpError(null);
                  setHomeSuggestions([]);
                  if (onClearDraft) onClearDraft();
                  else {
                    try {
                      sessionStorage.removeItem('alaghalab_search_draft_v1');
                    } catch {
                      // ignore
                    }
                  }
                }}
                className={`h-8 px-2.5 rounded-full border transition inline-flex items-center gap-1 text-xs font-bold shrink-0 active:scale-95 ${
                  isLightTheme
                    ? 'bg-[#f8f9fa] border-[#dadce0] text-[#111111] hover:bg-[#e8eaed]'
                    : 'bg-slate-800/90 border-slate-700 text-slate-100 hover:bg-slate-700'
                }`}
                title={effectiveLang === 'en' ? 'Back to Search Home' : 'تراجع إلى نافذة البحث'}
                aria-label={effectiveLang === 'en' ? 'Back to Search Home' : 'تراجع إلى نافذة البحث'}
              >
                {effectiveLang === 'en' ? (
                  <ArrowLeft className="w-4 h-4" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                <span>{effectiveLang === 'en' ? 'Back' : 'تراجع'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowGatewayBar((v) => !v)}
                className={`h-8 px-2.5 rounded-full border transition flex items-center gap-1.5 text-xs font-semibold shrink-0 whitespace-nowrap ${
                  showGatewayBar
                    ? 'bg-sky-600/20 border-sky-500/50 text-sky-300'
                    : isLightTheme
                    ? 'border-slate-200 text-[#444746] hover:bg-slate-100'
                    : 'border-slate-700/80 bg-slate-800/70 text-slate-200 hover:bg-slate-800'
                }`}
                title={t.gatewayTooltip}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.gatewayBtn}</span>
              </button>
            </div>

            {/* Clean Wordmark */}
            <button
              type="button"
              onClick={() => {
                isComposingRef.current = false;
                setCommittedQuery('');
                setQueryInput('');
                setSerpError(null);
                if (onClearDraft) onClearDraft();
              }}
              className="text-[22px] font-extrabold tracking-tight select-none flex items-center gap-0.5 shrink-0"
              dir="ltr"
            >
              <span className="text-[#4285F4]">G</span>
              <span className="text-[#EA4335]">o</span>
              <span className="text-[#FBBC05]">o</span>
              <span className="text-[#4285F4]">g</span>
              <span className="text-[#34A853]">l</span>
              <span className="text-[#EA4335]">e</span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleToggleSafeSearchOff()}
                className={`h-7 px-2 rounded-full border text-[10px] font-bold flex items-center gap-1 transition ${
                  safeSearchOff
                    ? 'bg-amber-600 border-amber-500 text-white shadow-xs'
                    : isLightTheme
                    ? 'bg-[#f1f3f4] border-[#dadce0] text-[#5f6368]'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
                title={t.safeSearchTooltip}
              >
                <span>{safeSearchOff ? (effectiveLang === 'en' ? 'Unfiltered' : 'عدم الفلترة') : (effectiveLang === 'en' ? 'Standard' : 'قياسي')}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleTranslateSerpAr}
                className={`px-2 py-1 rounded-full border text-[10px] font-bold flex items-center gap-1 transition ${
                  translateSerpAr ? 'bg-[#1a73e8] text-white' : isLightTheme ? 'bg-[#f1f3f4] border-[#dadce0] text-[#3c4043]' : 'bg-slate-800 text-slate-200'
                }`}
                title="ترجمة فورية"
              >
                <Languages className="w-3 h-3 shrink-0" />
                <span>{translateSerpAr ? 'عربي' : 'ترجمة'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleSearchTheme}
                className={`p-1.5 rounded-full transition ${
                  isLightTheme ? 'text-[#444746] hover:bg-slate-100' : 'text-amber-300 hover:bg-slate-800'
                }`}
                title={isLightTheme ? t.darkMode : t.lightMode}
              >
                {isLightTheme ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Search Pill Bar */}
          <form onSubmit={handleFormSubmit} className="relative">
            <div className={`flex items-center gap-2 rounded-full border px-3.5 py-2 transition ${bgPill}`}>
              <button
                type="submit"
                className={`shrink-0 ${mutedText}`}
                title={t.searchBtn}
              >
                <Search className="w-4 h-4" />
              </button>

              <ImeSafeInput
                inputRef={searchInputRef}
                type="text"
                value={queryInput}
                onValueChange={(nextVal) => setQueryInput(nextVal)}
                onPresenceChange={(hasText) => setHasDomSearchText(hasText)}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                }}
                onFocus={() => onInputFocusChange?.(true)}
                onBlur={() => onInputFocusChange?.(false)}
                placeholder={t.searchPlaceholder}
                dir="auto"
                lang="ar"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="search"
                className={`bidi-safe flex-1 min-w-0 bg-transparent outline-none opacity-100 text-[15px] ${
                  isLightTheme
                    ? 'text-[#111111] caret-[#1a73e8] placeholder-[#6B7280]'
                    : 'text-slate-100 caret-sky-400 placeholder-slate-400'
                }`}
              />

              {(queryInput || hasDomSearchText) && (
                <button
                  type="button"
                  onClick={() => {
                    isComposingRef.current = false;
                    if (searchInputRef.current) searchInputRef.current.value = '';
                    setHasDomSearchText(false);
                    setQueryInput('');
                    if (onClearDraft) onClearDraft();
                    else {
                      try {
                        sessionStorage.removeItem('alaghalab_search_draft_v1');
                      } catch {
                        // ignore
                      }
                    }
                    searchInputRef.current?.focus();
                  }}
                  className={`p-1 rounded-full transition shrink-0 ${
                    isLightTheme ? 'text-[#5f6368] hover:bg-slate-100' : 'text-slate-400 hover:bg-slate-700'
                  }`}
                  title={t.clearBtn}
                >
                  <X className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={handleVoiceSearch}
                className={`p-1 rounded-full transition shrink-0 ${
                  isListening
                    ? 'bg-rose-600 text-white animate-pulse'
                    : isLightTheme
                    ? 'text-[#4285F4] hover:bg-blue-50'
                    : 'text-sky-400 hover:bg-slate-700'
                }`}
                title={t.voiceBtn}
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={isAnalyzingImage}
                className={`p-1 rounded-full transition shrink-0 ${
                  isLightTheme ? 'text-[#4285F4] hover:bg-blue-50' : 'text-sky-400 hover:bg-slate-700'
                }`}
                title={t.imageBtn}
              >
                {isAnalyzingImage ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
              </button>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageSearchFile}
                className="hidden"
              />
            </div>
          </form>

          {/* Unified Multi-Engine Switcher Strip */}
          <div
            dir={serpDir}
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
            role="tablist"
            aria-label={effectiveLang === 'en' ? 'Search Engines' : 'محركات البحث الموحدة'}
          >
            {UNIFIED_ENGINE_TABS.map((eng) => {
              const active = selectedEngine === eng.id;
              return (
                <button
                  key={eng.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectEngine(eng.id)}
                  className={`h-8 px-2.5 rounded-xl border text-[11.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition active:scale-95 ${
                    active
                      ? isLightTheme
                        ? 'bg-[#e8f0fe] border-[#1a73e8] text-[#1a73e8] shadow-xs'
                        : 'bg-sky-500/20 border-sky-400 text-sky-300 shadow-xs'
                      : isLightTheme
                      ? 'bg-[#f8f9fa] border-[#dadce0] text-[#3c4043] hover:bg-[#f1f3f4]'
                      : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <EngineMonogramIcon engine={eng.id} className="w-3.5 h-3.5" />
                  <span>{effectiveLang === 'en' ? eng.labelEn : eng.labelAr}</span>
                </button>
              );
            })}
          </div>

          {/* Optional Direct Engine Gateway Bar */}
          {showGatewayBar && (
            <div
              className={`p-2.5 rounded-2xl border flex flex-wrap items-center gap-1.5 ${
                isLightTheme ? 'bg-[#f8f9fa] border-[#dadce0]' : 'bg-slate-900 border-slate-800'
              }`}
            >
              <span className={`text-[11px] font-semibold ${isRtl ? 'ml-1' : 'mr-1'} ${mutedText}`}>
                {t.gatewayBarTitle}
              </span>
              {directEngines.map((eng) => (
                <button
                  key={eng.id}
                  type="button"
                  onClick={() => {
                    const q = queryInput.trim() || committedQuery;
                    if (!eng.isOnion) {
                      const mapped: SearchEngineId =
                        eng.id === 'bing' ||
                        eng.id === 'yandex' ||
                        eng.id === 'wikipedia' ||
                        eng.id === 'duckduckgo' ||
                        eng.id === 'brave'
                          ? eng.id
                          : 'all';
                      handleSelectEngine(mapped);
                      setShowGatewayBar(false);
                      return;
                    }
                    openInAppSiteViewer(eng.buildUrl(q), q ? `${eng.label}: ${q}` : eng.label, true);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition inline-flex items-center gap-1 ${
                    eng.isOnion
                      ? isLightTheme
                        ? 'bg-purple-50 border-purple-200 text-purple-800 hover:bg-purple-600 hover:text-white'
                        : 'bg-purple-950/60 border-purple-700/60 text-purple-200 hover:bg-purple-600 hover:text-white'
                      : isLightTheme
                      ? 'bg-white border-slate-300 text-slate-700 hover:bg-[#1a73e8] hover:text-white hover:border-[#1a73e8]'
                      : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-sky-600 hover:text-white'
                  }`}
                >
                  <span>{eng.label}</span>
                  {eng.isOnion && (
                    <span className="text-[9px] px-1 rounded bg-purple-500/20 leading-tight">Tor</span>
                  )}
                </button>
              ))}
              {(networkIps.ipv4 || networkIps.ipv6) && (
                <span
                  dir="ltr"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                    isLightTheme
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-emerald-950/50 border-emerald-700/50 text-emerald-300'
                  }`}
                >
                  <Network className="w-3 h-3" />
                  <span>
                    {t.multiRouteBadge}
                    {networkIps.ipv4 ? ` • IPv4:${networkIps.ipv4}` : ''}
                    {networkIps.ipv6 ? ' • IPv6' : ''}
                  </span>
                </span>
              )}
            </div>
          )}

          {/* Voice / Vision Notice */}
          {notice && (
            <div className="px-3 py-1.5 rounded-xl bg-sky-600/10 border border-sky-500/30 text-sky-600 text-xs flex items-center gap-2">
              {(isListening || isAnalyzingImage) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{notice}</span>
            </div>
          )}

          {/* Compact Scrollable Category Tabs + SafeSearch Status + Newest-First Time Filter */}
          <nav
            dir={serpDir}
            className="flex items-center gap-3 overflow-x-auto no-scrollbar scroll-smooth snap-x px-0.5 pe-4 pt-0"
            aria-label={t.tabsAria}
          >
            {tabsList.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectTab(tab.id)}
                  className={`relative snap-start pb-1.5 pt-0.5 text-[12.5px] whitespace-nowrap transition shrink-0 ${
                    isActive
                      ? isLightTheme
                        ? 'font-bold text-[#1f1f1f]'
                        : 'font-bold text-white'
                      : isLightTheme
                      ? 'font-medium text-[#5f6368] hover:text-[#1f1f1f]'
                      : 'font-medium text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                  {isActive && (
                    <span
                      className={`absolute inset-x-0 bottom-0 h-[2.5px] rounded-t-full ${
                        isLightTheme ? 'bg-[#1f1f1f]' : 'bg-sky-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}

            <span className="h-3.5 w-px bg-slate-500/30 shrink-0" aria-hidden="true" />

            {/* Explicit SafeSearch status indicator inside RTL/LTR strip */}
            <button
              type="button"
              onClick={() => handleToggleSafeSearchOff()}
              className={`shrink-0 snap-start px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold whitespace-nowrap transition ${
                safeSearchOff
                  ? 'bg-amber-500 border-amber-400 text-slate-950 hover:bg-amber-400 shadow-sm'
                  : isLightTheme
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-emerald-950/60 border-emerald-700/70 text-emerald-300 hover:bg-emerald-900/60'
              }`}
              title={t.safeSearchTooltip}
            >
              {safeSearchOff
                ? effectiveLang === 'en'
                  ? 'Unfiltered: ON'
                  : 'عدم الفلترة: مفعّل'
                : effectiveLang === 'en'
                ? 'Standard Mode'
                : 'الوضع القياسي'}
            </button>
          </nav>

          {/* Brave Goggles Re-ranking Bar */}
          {committedQuery && (activeTab === 'all' || activeTab === 'web' || activeTab === 'news') && (
            <div
              dir={serpDir}
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1.5 px-0.5 border-t border-slate-500/15"
            >
              <span className={`text-[10.5px] font-bold shrink-0 px-1 ${mutedText}`}>
                {effectiveLang === 'en' ? 'Goggles:' : 'العدسات:'}
              </span>
              {GOGGLES_CATALOG.filter((g) => enabledGoggles.includes(g.id) || g.id === 'all').map((g) => {
                const isSelected = activeGoggle === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setActiveGoggle(g.id)}
                    title={effectiveLang === 'en' ? g.descEn : g.descAr}
                    className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-semibold whitespace-nowrap transition shrink-0 ${
                      isSelected
                        ? 'bg-orange-500 text-white shadow-sm'
                        : isLightTheme
                        ? 'bg-slate-100 text-slate-700 hover:bg-orange-50 hover:text-orange-700'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-orange-950/60 hover:text-orange-300'
                    }`}
                  >
                    {effectiveLang === 'en' ? g.labelEn : g.labelAr}
                  </button>
                );
              })}
              <span className={`text-[10px] shrink-0 px-1.5 font-mono ${mutedText}`}>
                {effectiveLang === 'en' ? `${webResults.length} results` : `${webResults.length} نتيجة`}
              </span>
            </div>
          )}
        </div>
      </header>
      )}

      {/* Exact Pure-White Google Home Viewport (matching reference screenshot 100%) */}
      {!committedQuery && !loading ? (
        <div
          className={`flex-1 flex flex-col min-h-0 overflow-y-auto ${
            isLightTheme ? 'bg-white text-[#202124]' : 'bg-[#0b101d] text-slate-100'
          }`}
          onClick={() => {
            if (showPlusMenu) setShowPlusMenu(false);
            if (showAppsMenu) setShowAppsMenu(false);
          }}
        >
          {/* Reference Google Web Header Row */}
          <div className="flex items-center justify-between px-4 pt-3 pb-2 shrink-0">
            {/* Start side (Right in RTL): Labs/List icon + All (active blue underline) + Images */}
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowPlusMenu((v) => !v);
                  setShowAppsMenu(false);
                }}
                className={`p-1.5 rounded-full transition ${
                  isLightTheme ? 'text-[#444746] hover:bg-[#f1f3f4]' : 'text-slate-300 hover:bg-slate-800'
                }`}
                title="أدوات وبوابات المحركات"
              >
                <ListFilter className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`relative pb-2 pt-1 text-[13px] font-bold transition whitespace-nowrap ${
                    activeTab !== 'images'
                      ? isLightTheme
                        ? 'text-[#1a73e8]'
                        : 'text-sky-400'
                      : isLightTheme
                      ? 'text-[#5f6368] hover:text-[#202124]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {effectiveLang === 'en' ? 'All' : 'الكل'}
                  {activeTab !== 'images' && (
                    <span
                      className={`absolute inset-x-0 bottom-0 h-[2.5px] rounded-full ${
                        isLightTheme ? 'bg-[#1a73e8]' : 'bg-sky-400'
                      }`}
                    />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('images')}
                  className={`relative pb-2 pt-1 text-[13px] font-semibold transition whitespace-nowrap ${
                    activeTab === 'images'
                      ? isLightTheme
                        ? 'text-[#1a73e8]'
                        : 'text-sky-400'
                      : isLightTheme
                      ? 'text-[#5f6368] hover:text-[#202124]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {effectiveLang === 'en' ? 'Images' : 'صور'}
                  {activeTab === 'images' && (
                    <span
                      className={`absolute inset-x-0 bottom-0 h-[2.5px] rounded-full ${
                        isLightTheme ? 'bg-[#1a73e8]' : 'bg-sky-400'
                      }`}
                    />
                  )}
                </button>
              </div>
            </div>

            {/* End side (Left in RTL): Unfiltered toggle pill + Notifications Bell + 9-dot Apps Grid + Avatar */}
            <div className="flex items-center gap-1.5 relative">
              <button
                type="button"
                onClick={() => handleToggleSafeSearchOff()}
                title={t.safeSearchTooltip}
                className={`h-7 px-2.5 rounded-full border text-[10.5px] font-bold flex items-center gap-1 transition whitespace-nowrap ${
                  safeSearchOff
                    ? isLightTheme
                      ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                      : 'bg-amber-600/20 border-amber-500/60 text-amber-300 hover:bg-amber-600/30'
                    : isLightTheme
                    ? 'bg-[#f1f3f4] border-[#dadce0] text-[#5f6368] hover:text-[#1f1f1f]'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                {safeSearchOff ? <ShieldOff className="w-3 h-3 shrink-0" /> : <ShieldCheck className="w-3 h-3 shrink-0" />}
                <span>{safeSearchOff ? (effectiveLang === 'en' ? 'Unfiltered' : 'بدون فلترة') : (effectiveLang === 'en' ? 'Filtered' : 'بحث آمن')}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenPrivacy?.()}
                className={`p-2 rounded-full transition ${
                  isLightTheme ? 'text-[#444746] hover:bg-[#f1f3f4]' : 'text-slate-300 hover:bg-slate-800'
                }`}
                title="الإشعارات والأمان"
              >
                <Bell className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAppsMenu((v) => !v);
                  setShowPlusMenu(false);
                }}
                className={`p-2 rounded-full transition ${
                  isLightTheme ? 'text-[#444746] hover:bg-[#f1f3f4]' : 'text-slate-300 hover:bg-slate-800'
                }`}
                title="التطبيقات ومحركات البحث"
              >
                <LayoutGrid className="w-[18px] h-[18px]" />
              </button>

              <button
                type="button"
                onClick={openAccountModal}
                className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-tr from-[#4285F4] via-[#34A853] to-[#FBBC05] text-white font-bold text-xs flex items-center justify-center shadow-sm hover:opacity-90 transition shrink-0 border border-white/60"
                title={
                  authUser?.email
                    ? `حساب Google: ${authUser.email}`
                    : 'تسجيل الدخول بحساب Google / Gmail المسجّل بالهاتف'
                }
              >
                {authUser?.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName || authUser.email || 'Google'}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  (authUser?.displayName || authUser?.email || 'G').trim().charAt(0).toUpperCase()
                )}
              </button>

              {/* Quick Apps / Direct Search Engines Popover */}
              {showAppsMenu && onOpenUrlDirect && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute top-11 left-0 z-40 w-64 rounded-2xl border p-3 shadow-xl space-y-2.5 ${
                    isLightTheme
                      ? 'bg-white border-[#dadce0] text-[#202124]'
                      : 'bg-[#0f172a] border-slate-700 text-slate-100'
                  }`}
                >
                  <p className={`text-[11px] font-bold ${mutedText}`}>
                    {effectiveLang === 'en' ? 'Search Gateways' : 'بوابات محركات البحث'}
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {UNIFIED_ENGINE_TABS.map((eng) => (
                      <button
                        key={eng.id}
                        type="button"
                        onClick={() => {
                          setShowAppsMenu(false);
                          handleSelectEngine(eng.id);
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-[11.5px] font-semibold flex items-center gap-1.5 transition ${
                          selectedEngine === eng.id
                            ? isLightTheme
                              ? 'bg-[#e8f0fe] border-[#1a73e8] text-[#1a73e8]'
                              : 'bg-sky-900/50 border-sky-400 text-sky-300'
                            : isLightTheme
                            ? 'bg-[#f8f9fa] border-[#e8eaed] hover:bg-[#e8f0fe] hover:border-[#d2e3fc] text-[#202124]'
                            : 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-slate-100'
                        }`}
                      >
                        <EngineMonogramIcon engine={eng.id} className="w-3.5 h-3.5" />
                        <span className="truncate">{effectiveLang === 'en' ? eng.labelEn : eng.labelAr}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center Hero Area: Balanced Google Wordmark + Clean Capsule Pill */}
          <div className="w-full max-w-[584px] mx-auto px-4 pt-10 sm:pt-14 pb-6 flex flex-col items-center">
            {/* Balanced Google Logo */}
            <div
              dir="ltr"
              className="text-[40px] sm:text-[48px] font-semibold tracking-[-0.03em] leading-none mb-6 select-none"
              aria-label="Google"
            >
              <span className="text-[#4285F4]">G</span>
              <span className="text-[#EA4335]">o</span>
              <span className="text-[#FBBC05]">o</span>
              <span className="text-[#4285F4]">g</span>
              <span className="text-[#34A853]">l</span>
              <span className="text-[#EA4335]">e</span>
            </div>

            {/* Clean Capsule Search Input + Inline Theme-Matched Suggestions */}
            <div className="w-full relative">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = (searchInputRef.current?.value ?? queryInput).trim();
                  if (!val) return;
                  if (onClearDraft) onClearDraft();
                  else {
                    try {
                      sessionStorage.removeItem('alaghalab_search_draft_v1');
                    } catch {
                      // ignore
                    }
                  }
                  setHomeSuggestions([]);
                  executeSearch(val, activeTab === 'images' ? 'images' : 'all');
                }}
              >
                <div
                  className={`h-12 flex items-center gap-2 rounded-full border px-3 transition ${
                    isLightTheme
                      ? `bg-white border-[#dfe1e5] ${
                          isSearchFocused
                            ? 'shadow-[0_2px_10px_rgba(32,33,36,0.16)] border-[#dadce0]'
                            : 'shadow-[0_1px_6px_rgba(32,33,36,0.08)]'
                        }`
                      : `bg-[#1e293b] border-slate-700 ${
                          isSearchFocused ? 'ring-2 ring-sky-500/40' : ''
                        }`
                  }`}
                >
                  {/* Start side (+ quick shortcuts & image upload) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowPlusMenu((v) => !v);
                      setShowAppsMenu(false);
                    }}
                    className={`p-1.5 rounded-full transition shrink-0 ${
                      isLightTheme
                        ? 'text-[#5f6368] hover:bg-[#f1f3f4]'
                        : 'text-slate-300 hover:bg-slate-700'
                    }`}
                    title="إضافة / اختصارات ومحركات"
                  >
                    <Plus className="w-5 h-5" />
                  </button>

                  {/* IME-Safe Text Field */}
                  <ImeSafeInput
                    inputRef={searchInputRef}
                    type="text"
                    value={queryInput}
                    onValueChange={(nextVal) => setQueryInput(nextVal)}
                    onPresenceChange={(hasText) => setHasDomSearchText(hasText)}
                    onCompositionStart={() => {
                      isComposingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      isComposingRef.current = false;
                    }}
                    onFocus={() => {
                      setIsSearchFocused(true);
                      onInputFocusChange?.(true);
                    }}
                    onBlur={() => {
                      setIsSearchFocused(false);
                      onInputFocusChange?.(false);
                    }}
                    placeholder={
                      effectiveLang === 'en'
                        ? 'Search Google or type a URL'
                        : 'ابحث في ⁦Google⁩ أو اكتب عنواناً...'
                    }
                    dir="auto"
                    lang="ar"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="search"
                    aria-label="ابحث في Google أو اكتب عنواناً"
                    className={`bidi-safe flex-1 min-w-0 bg-transparent outline-none opacity-100 text-[15px] leading-normal ${
                      isLightTheme
                        ? 'text-[#0F172A] caret-[#2563EB] placeholder-[#64748B]'
                        : 'text-[#F8FAFC] caret-[#60A5FA] placeholder-[#94A3B8]'
                    }`}
                  />

                  {/* Clear Button (cleanly separated from RTL start text) */}
                  {(queryInput || hasDomSearchText) && (
                    <button
                      type="button"
                      onClick={() => {
                        isComposingRef.current = false;
                        if (searchInputRef.current) searchInputRef.current.value = '';
                        setHasDomSearchText(false);
                        setQueryInput('');
                        setHomeSuggestions([]);
                        if (onClearDraft) onClearDraft();
                        else {
                          try {
                            sessionStorage.removeItem('alaghalab_search_draft_v1');
                          } catch {
                            // ignore
                          }
                        }
                        searchInputRef.current?.focus();
                      }}
                      className={`p-1.5 rounded-full transition shrink-0 ${
                        isLightTheme
                          ? 'text-[#5f6368] hover:bg-[#f1f3f4]'
                          : 'text-slate-400 hover:bg-slate-700'
                      }`}
                      title={t.clearBtn}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  {/* End side icons matching reference: AI Search, Mic, Lens */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="submit"
                      className={`p-1.5 rounded-full transition ${
                        isLightTheme
                          ? 'text-[#444746] hover:bg-[#f1f3f4]'
                          : 'text-slate-300 hover:bg-slate-700'
                      }`}
                      title="بحث ذكي"
                    >
                      <Sparkles className="w-[18px] h-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={handleVoiceSearch}
                      className={`p-1.5 rounded-full transition ${
                        isListening
                          ? 'bg-rose-600 text-white animate-pulse'
                          : isLightTheme
                          ? 'text-[#444746] hover:bg-[#f1f3f4]'
                          : 'text-slate-300 hover:bg-slate-700'
                      }`}
                      title={t.voiceBtn}
                    >
                      {isListening ? <MicOff className="w-[18px] h-[18px]" /> : <Mic className="w-[18px] h-[18px]" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      disabled={isAnalyzingImage}
                      className={`p-1.5 rounded-full transition disabled:opacity-50 ${
                        isLightTheme
                          ? 'text-[#444746] hover:bg-[#f1f3f4]'
                          : 'text-slate-300 hover:bg-slate-700'
                      }`}
                      title="Google Lens — البحث بالصورة"
                    >
                      {isAnalyzingImage ? (
                        <Loader2 className="w-[18px] h-[18px] animate-spin text-[#1a73e8]" />
                      ) : (
                        <Camera className="w-[18px] h-[18px]" />
                      )}
                    </button>
                  </div>
                </div>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleImageSearchFile}
                  className="hidden"
                />
              </form>

              {/* Inline Suggestions Dropdown — strictly matches active theme (opaque) */}
              {queryInput.trim() && (isProbablyUrl(queryInput.trim()) || homeSuggestions.length > 0 || isLoadingHomeSuggestions) && (
                <div
                  className={`absolute left-0 right-0 top-14 z-30 rounded-2xl border overflow-hidden divide-y shadow-lg ${
                    isLightTheme
                      ? 'bg-white border-[#dfe1e5] divide-[#f1f3f4]'
                      : 'bg-[#0f172a] border-slate-700 divide-slate-800'
                  }`}
                >
                  {isProbablyUrl(queryInput.trim()) && onOpenUrlDirect && (
                    <button
                      type="button"
                      onClick={() => executeSearch(queryInput.trim())}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-right transition ${
                        isLightTheme ? 'bg-[#e8f0fe]/70 hover:bg-[#e8f0fe]' : 'bg-sky-950/50 hover:bg-sky-900/60'
                      }`}
                    >
                      <Globe className="w-4 h-4 text-[#1a73e8] shrink-0" />
                      <span dir="auto" className="flex-1 text-sm font-semibold text-[#1a73e8] truncate">
                        {effectiveLang === 'en' ? `Open website: ${queryInput.trim()}` : `فتح الموقع مباشرة: ${queryInput.trim()}`}
                      </span>
                      <ArrowUpLeft className="w-3.5 h-3.5 text-[#1a73e8] shrink-0" />
                    </button>
                  )}
                  {isLoadingHomeSuggestions && homeSuggestions.length === 0 ? (
                    <div className={`px-4 py-3 text-xs flex items-center gap-2 ${mutedText}`}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1a73e8]" />
                      <span>جاري تحميل الاقتراحات...</span>
                    </div>
                  ) : (
                    homeSuggestions.map((sug, idx) => (
                      <div
                        key={`${sug}-${idx}`}
                        className={`flex items-center gap-2 px-3 py-2.5 transition ${
                          isLightTheme ? 'hover:bg-[#f1f3f4]' : 'hover:bg-slate-800'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => executeSearch(sug, activeTab === 'images' ? 'images' : 'all')}
                          className="flex-1 min-w-0 flex items-center gap-3 text-right"
                        >
                          <Search className={`w-4 h-4 shrink-0 ${mutedText}`} />
                          <span
                            dir="auto"
                            className={`text-sm truncate ${
                              isLightTheme ? 'text-[#202124]' : 'text-slate-100'
                            }`}
                          >
                            {sug}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            isComposingRef.current = false;
                            setQueryInput(sug);
                            setHasDomSearchText(Boolean(sug));
                            requestAnimationFrame(() => {
                              const el = searchInputRef.current;
                              if (el) {
                                if (el.value !== sug) el.value = sug;
                                el.focus();
                                try {
                                  el.setSelectionRange(sug.length, sug.length);
                                } catch {
                                  // ignore
                                }
                              }
                            });
                          }}
                          className={`p-1.5 rounded-lg transition shrink-0 ${
                            isLightTheme
                              ? 'text-[#5f6368] hover:text-[#1a73e8] hover:bg-[#e8f0fe]'
                              : 'text-slate-400 hover:text-sky-300 hover:bg-slate-700'
                          }`}
                          title="إدراج في الصندوق"
                        >
                          <ArrowUpLeft className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Quick (+) Shortcuts & Direct Engine Popover (keeps home 100% pure white until tapped) */}
              {showPlusMenu && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute left-0 right-0 top-14 z-40 rounded-2xl border p-3.5 shadow-xl space-y-3 ${
                    isLightTheme
                      ? 'bg-white border-[#dadce0] text-[#202124]'
                      : 'bg-[#0f172a] border-slate-700 text-slate-100'
                  }`}
                >
                  <div className="space-y-1.5">
                    <p className={`text-[11px] font-bold ${mutedText}`}>
                      {effectiveLang === 'en' ? 'Unified Search Engines' : 'محركات البحث الموحدة'}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {UNIFIED_ENGINE_TABS.map((eng) => (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => {
                            setShowPlusMenu(false);
                            handleSelectEngine(eng.id);
                          }}
                          className={`px-2.5 py-1 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 transition ${
                            selectedEngine === eng.id
                              ? isLightTheme
                                ? 'bg-[#e8f0fe] border-[#1a73e8] text-[#1a73e8]'
                                : 'bg-sky-900/50 border-sky-400 text-sky-300'
                              : isLightTheme
                              ? 'bg-[#f8f9fa] border-[#dadce0] text-[#202124] hover:bg-[#e8f0fe] hover:text-[#1a73e8]'
                              : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-sky-600 hover:text-white'
                          }`}
                        >
                          <EngineMonogramIcon engine={eng.id} className="w-3.5 h-3.5" />
                          <span>{effectiveLang === 'en' ? eng.labelEn : eng.labelAr}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {searchHistory.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className={`text-[11px] font-bold ${mutedText}`}>{t.historyTitle}</p>
                        <button
                          type="button"
                          onClick={onClearHistory}
                          className="text-[10.5px] text-rose-500 hover:underline"
                        >
                          {t.clearHistory}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {searchHistory.slice(0, 6).map((item, idx) => (
                          <button
                            key={`${item}-${idx}`}
                            type="button"
                            dir="auto"
                            onClick={() => {
                              setShowPlusMenu(false);
                              executeSearch(item, 'all');
                            }}
                            className={`px-2.5 py-1 rounded-full border text-[11px] transition ${
                              isLightTheme
                                ? 'bg-[#f1f3f4] border-[#e8eaed] text-[#3c4043] hover:bg-[#e8f0fe]'
                                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                            }`}
                          >
                            {item}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Unified Multi-Engine Switcher Bar right under home search box */}
            <div
              dir={serpDir}
              className="w-full mt-3.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
              role="tablist"
              aria-label={effectiveLang === 'en' ? 'Search Engines' : 'محركات البحث الموحدة'}
            >
              {UNIFIED_ENGINE_TABS.map((eng) => {
                const active = selectedEngine === eng.id;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSelectEngine(eng.id)}
                    className={`h-9 px-3 rounded-xl border text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition active:scale-95 ${
                      active
                        ? isLightTheme
                          ? 'bg-[#e8f0fe] border-[#1a73e8] text-[#1a73e8] shadow-xs'
                          : 'bg-sky-500/20 border-sky-400 text-sky-300 shadow-xs'
                        : isLightTheme
                        ? 'bg-[#f8f9fa] border-[#dadce0] text-[#3c4043] hover:bg-[#f1f3f4]'
                        : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <EngineMonogramIcon engine={eng.id} className="w-3.5 h-3.5" />
                    <span>{effectiveLang === 'en' ? eng.labelEn : eng.labelAr}</span>
                  </button>
                );
              })}
            </div>

            {/* Subtle Voice / Vision notice */}
            {notice && (
              <div className="mt-3 px-3 py-1.5 rounded-full bg-[#e8f0fe] text-[#1a73e8] text-xs flex items-center gap-2">
                {(isListening || isAnalyzingImage) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{notice}</span>
              </div>
            )}

            {/* Subtle Google Languages Line */}
            <div className={`mt-5 text-[11.5px] text-center ${mutedText}`}>
              محرك بحث Google متوفر باللغة:{' '}
              <button
                type="button"
                onClick={() => handleChangeLangMode('ar')}
                className="text-[#1a73e8] hover:underline mx-1"
              >
                العربية
              </button>
              •
              <button
                type="button"
                onClick={() => handleChangeLangMode('en')}
                className="text-[#1a73e8] hover:underline mx-1"
              >
                English
              </button>
              •
              <span className="text-[#1a73e8] mx-1">Français</span>
              •
              <span className="text-[#1a73e8] mx-1">Deutsch</span>
            </div>
          </div>

          {/* Generous pure white breathing space matching the reference screenshot */}
          <div className="flex-1 min-h-[24vh]" />

          {/* Clean Light Footer Strip (interactive theme toggle, settings, privacy, terms) */}
          <div
            className={`w-full py-2.5 px-4 border-t text-[11.5px] flex items-center justify-center gap-3 flex-wrap shrink-0 ${
              isLightTheme
                ? 'bg-[#f2f2f2] border-[#e4e4e4] text-[#5f6368]'
                : 'bg-[#0f172a] border-slate-800 text-slate-400'
            }`}
          >
            <button
              type="button"
              onClick={handleToggleSearchTheme}
              className="hover:underline transition"
            >
              المظهر الداكن: {isLightTheme ? 'غير مفعّل' : 'مفعّل'}
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings?.()}
              className="hover:underline transition"
            >
              الإعدادات
            </button>
            <button
              type="button"
              onClick={() => onOpenPrivacy?.()}
              className="hover:underline transition"
            >
              الخصوصية
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings?.()}
              className="hover:underline transition"
            >
              البنود
            </button>
          </div>
        </div>
      ) : (
      /* Scrollable Main Results Body (kept mounted underneath Full-Screen In-App Viewer for 0ms Back return) */
      <div
        ref={resultsScrollRef}
        className="flex-1 overflow-y-auto"
        onScroll={(e) => {
          const st = e.currentTarget.scrollTop;
          const delta = st - lastScrollTopRef.current;
          if (st <= 16) {
            onScrollDirectionChange?.('up');
          } else if (delta > 12) {
            onScrollDirectionChange?.('down');
          } else if (delta < -12) {
            onScrollDirectionChange?.('up');
          }
          lastScrollTopRef.current = st;
        }}
      >
        <div className="max-w-4xl mx-auto pb-12">

          {/* Memoized Loading Skeleton (zero redundant re-renders) */}
          {loading && committedQuery && (
            <SearchLoadingSkeleton
              query={committedQuery}
              loadingText={t.loadingText}
              isLightTheme={isLightTheme}
            />
          )}

          {/* Compact Error Banner */}
          {!loading && serpError && (
            <div className="m-2.5 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/40 text-rose-500 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-bold truncate">{t.errorTitle}</p>
                  <p className="text-[11px] opacity-85 truncate">{serpError}</p>
                </div>
              </div>
              {committedQuery && (
                <button
                  type="button"
                  onClick={() => executeSearch(committedQuery, activeTab)}
                  className="px-3 py-1 rounded-full bg-[#1a73e8] hover:bg-blue-700 text-white text-[11px] font-semibold shrink-0 whitespace-nowrap transition"
                >
                  {effectiveLang === 'en' ? 'Retry' : 'إعادة المحاولة'}
                </button>
              )}
            </div>
          )}

          {/* === RESULTS BODY === */}
          {!loading && committedQuery && !serpError && (
            <>
              {/* Dedicated Quick Sort Filter Bar above Results */}
              {activeTab !== 'images' && (
                <div
                  dir={serpDir}
                  className={`px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 overflow-x-auto no-scrollbar ${dividerCls} ${
                    isLightTheme ? 'bg-[#f8f9fa]' : 'bg-[#0f172a]/70'
                  }`}
                >
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(
                      [
                        { id: 'latest', ar: 'الأحدث أولاً', en: 'Latest First' },
                        { id: 'all', ar: 'الأكثر صلة', en: 'Most Relevant' },
                        { id: 'day', ar: 'آخر 24 ساعة', en: 'Last 24h' },
                        { id: 'week', ar: 'هذا الأسبوع', en: 'This Week' },
                      ] as Array<{ id: TimeSortFilter; ar: string; en: string }>
                    ).map((opt) => {
                      const active = timeSort === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleChangeTimeSort(opt.id)}
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition active:scale-95 ${
                            active
                              ? isLightTheme
                                ? 'bg-[#1a73e8] border-[#1a73e8] text-white shadow-xs'
                                : 'bg-sky-600 border-sky-500 text-white shadow-xs'
                              : isLightTheme
                              ? 'bg-white border-[#dadce0] text-[#3c4043] hover:bg-[#e8f0fe]'
                              : 'bg-slate-800/90 border-slate-700 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {opt.id === 'latest' && <Clock className="w-3.5 h-3.5 shrink-0" />}
                          <span>{effectiveLang === 'en' ? opt.en : opt.ar}</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${mutedText}`}>
                    {effectiveLang === 'en'
                      ? `${webResults.length} results`
                      : `${webResults.length} نتيجة${timeSort !== 'all' ? ' · الأحدث أولاً' : ''}`}
                  </span>
                </div>
              )}

              {/* 1. IMAGES TAB */}
              {activeTab === 'images' && (
                <div className="px-3 py-3 space-y-5">
                  {imageResults.length === 0 ? (
                    <div className={`p-8 text-center text-sm space-y-3 ${mutedText}`}>
                      <ImageIcon className="w-8 h-8 mx-auto opacity-50" />
                      <p>{t.noImages}</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                      {imageResults.map((img, idx) => (
                        <button
                          key={`${img.imageUrl}-${idx}`}
                          type="button"
                          onClick={() => setActiveImage(img)}
                          className={`group rounded-xl overflow-hidden border transition ${alignCls} ${bgCard}`}
                        >
                          <div className={`relative aspect-[4/3] overflow-hidden ${isLightTheme ? 'bg-slate-100' : 'bg-[#090d16]'}`}>
                            <ProxyResilientImg
                              primaryUrl={img.thumbUrl || img.imageUrl}
                              fallbackUrl={img.imageUrl}
                              alt={img.title}
                              unlocked={true}
                              preferProxy={true}
                              className="w-full h-full object-cover object-top opacity-100 group-hover:scale-105 transition duration-200"
                            />
                          </div>
                          <div className="p-2 space-y-0.5">
                            <p className={`text-[11px] truncate font-medium ${mutedText}`} dir="ltr">
                              {img.domain}
                            </p>
                            <p dir="auto" className="text-[12px] line-clamp-1 font-medium">
                              {trText(img.title)}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Similar Videos, Related Pages & Searches Underneath Images */}
                  {(videoResults.length > 0 || webResults.length > 0 || relatedSearches.length > 0) && (
                    <section className={`pt-4 border-t ${dividerCls} space-y-4`}>
                      {videoResults.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold flex items-center gap-1.5">
                              <Video className="w-4 h-4 text-sky-400" />
                              <span>{effectiveLang === 'en' ? 'Similar Videos' : 'فيديوهات مشابهة'}</span>
                            </h3>
                            <button
                              type="button"
                              onClick={() => handleSelectTab('videos')}
                              className="text-xs font-semibold text-sky-500 hover:underline"
                            >
                              {t.viewAll}
                            </button>
                          </div>
                          <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                            {videoResults.slice(0, 8).map((vid, idx) => (
                              <button
                                key={`${vid.url}-${idx}`}
                                type="button"
                                onClick={() => setActiveVideo(vid)}
                                className={`w-44 rounded-xl overflow-hidden shrink-0 border ${alignCls} ${bgCard} hover:border-sky-500/70 transition`}
                              >
                                <div className="relative aspect-video bg-slate-900 overflow-hidden">
                                  {vid.thumbnail ? (
                                    <ProxyResilientImg
                                      primaryUrl={vid.thumbnail}
                                      alt={vid.title}
                                      unlocked={true}
                                      preferProxy={true}
                                      isVideo={true}
                                      className="w-full h-full object-cover object-top"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center bg-slate-800/60 text-slate-400">
                                      <Video className="w-6 h-6 opacity-70" />
                                    </div>
                                  )}
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/15 transition">
                                    <span className="w-9 h-9 rounded-full bg-black/80 border border-white/30 text-white flex items-center justify-center shadow-lg">
                                      <Play className="w-4 h-4 fill-white ms-0.5" />
                                    </span>
                                  </span>
                                  {vid.duration && (
                                    <span className="absolute bottom-1.5 end-1.5 px-1.5 py-0.5 rounded bg-black/85 text-white text-[10px] font-mono tabular-nums tracking-tight">
                                      {vid.duration}
                                    </span>
                                  )}
                                </div>
                                <p dir="auto" className="p-2 text-[11px] font-medium line-clamp-2 leading-snug">
                                  {trText(vid.title)}
                                </p>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {relatedSearches.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-sm font-bold flex items-center gap-1.5">
                            <Sparkles className="w-4 h-4 text-sky-400" />
                            <span>{effectiveLang === 'en' ? 'Similar Searches' : 'عمليات بحث ومحتوى مشابه'}</span>
                          </h3>
                          <div className="flex flex-wrap gap-2">
                            {relatedSearches.slice(0, 10).map((rel, idx) => (
                              <button
                                key={`${rel}-${idx}`}
                                type="button"
                                onClick={() => executeSearch(rel, 'images')}
                                className={`px-3 py-1.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition ${
                                  isLightTheme
                                    ? 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-sky-50 hover:border-sky-300'
                                    : 'bg-slate-900 border-slate-800 text-slate-200 hover:bg-slate-800 hover:border-sky-500/60'
                                }`}
                              >
                                <Search className="w-3 h-3 opacity-70" />
                                <span>{trText(rel)}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {webResults.length > 0 && (
                        <div className="space-y-1">
                          <h3 className="text-sm font-bold px-1 flex items-center gap-1.5">
                            <Globe className="w-4 h-4 text-emerald-400" />
                            <span>{effectiveLang === 'en' ? 'Related Pages & Sites' : 'مواقع وصفحات ذات صلة'}</span>
                          </h3>
                          {webResults.map(renderResultCard)}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}

              {/* 2. VIDEOS & SHORTS TABS */}
              {(activeTab === 'videos' || activeTab === 'shorts') && (
                <div className="px-3 py-3 space-y-5">
                  {videoResults.length === 0 ? (
                    <div className={`p-8 text-center text-sm space-y-3 ${mutedText}`}>
                      <Video className="w-8 h-8 mx-auto opacity-50" />
                      <p>{t.noVideos}</p>
                    </div>
                  ) : (
                    <div className={activeTab === 'shorts' ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3' : 'space-y-3'}>
                      {videoResults.map((vid, idx) => {
                        const openVideoItem = () => setActiveVideo(vid);
                        const vidFileName =
                          vid.url.split('/').pop()?.split('?')[0] ||
                          `${(vid.title || 'video').replace(/[^\w\u0600-\u06FF.-]+/g, '_').slice(0, 40)}.mp4`;

                        return (
                          <div
                            key={`${vid.url}-${idx}`}
                            className={`rounded-2xl border overflow-hidden transition hover:border-sky-500/60 ${bgCard} ${
                              activeTab === 'shorts' ? 'flex flex-col' : 'flex flex-row gap-3 p-2.5'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={openVideoItem}
                              className={`relative shrink-0 bg-slate-900 overflow-hidden group ${
                                activeTab === 'shorts'
                                  ? 'w-full aspect-[9/14]'
                                  : 'w-36 sm:w-44 aspect-video rounded-xl'
                              }`}
                            >
                              {vid.thumbnail ? (
                                <ProxyResilientImg
                                  primaryUrl={vid.thumbnail}
                                  alt={vid.title}
                                  unlocked={true}
                                  preferProxy={true}
                                  isVideo={true}
                                  className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-200"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-400">
                                  <Video className="w-7 h-7 opacity-75" />
                                </div>
                              )}
                              <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/10 transition pointer-events-none">
                                <div className="w-10 h-10 rounded-full bg-black/80 border border-white/30 text-white flex items-center justify-center shadow-lg">
                                  <Play className="w-4 h-4 fill-white ms-0.5" />
                                </div>
                              </div>
                              {vid.duration && (
                                <span className="absolute bottom-1.5 end-1.5 px-1.5 py-0.5 rounded bg-black/85 text-white text-[10px] font-mono tabular-nums tracking-tight">
                                  {vid.duration}
                                </span>
                              )}
                            </button>

                            <div className={`min-w-0 flex-1 flex flex-col justify-between ${activeTab === 'shorts' ? 'p-2.5' : 'py-0.5'}`}>
                              <button
                                type="button"
                                dir="auto"
                                onClick={openVideoItem}
                                className={`text-[14.5px] font-semibold leading-snug line-clamp-2 ${alignCls} ${linkTitleCls}`}
                              >
                                {trText(vid.title)}
                              </button>
                              <div className={`mt-1.5 flex items-center justify-between gap-2 text-[11.5px] ${mutedText}`}>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {vid.channel && <p dir="auto" className="truncate font-medium">{vid.channel}</p>}
                                    {(vid.publishedDate || vid.timestamp) && (
                                      <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] text-sky-500 font-medium">
                                        <span aria-hidden="true">·</span>
                                        <Clock className="w-3 h-3 shrink-0" />
                                        <span>{formatClientPublishedDate({ publishedDate: vid.publishedDate, timestamp: vid.timestamp, snippet: vid.title }, effectiveLang)}</span>
                                      </span>
                                    )}
                                  </div>
                                  <p className={`truncate ${alignCls}`} dir="ltr">
                                    {vid.domain}
                                  </p>
                                </div>
                                {onSaveDownload && (
                                  <button
                                    type="button"
                                    onClick={() => onSaveDownload(vid.url, vidFileName, 'video')}
                                    className={`p-1.5 rounded-lg border shrink-0 transition ${
                                      isLightTheme
                                        ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-emerald-50 hover:text-emerald-700'
                                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-emerald-400'
                                    }`}
                                    title={t.downloadMedia}
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Similar Images & Related Searches Underneath Videos */}
                  {(imageResults.length > 0 || relatedSearches.length > 0 || webResults.length > 0) && (
                    <section className={`pt-4 border-t ${dividerCls} space-y-4`}>
                      {imageResults.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold flex items-center gap-1.5">
                              <ImageIcon className="w-4 h-4 text-purple-400" />
                              <span>{effectiveLang === 'en' ? 'Similar Images' : 'صور مشابهة'}</span>
                            </h3>
                            <button
                              type="button"
                              onClick={() => handleSelectTab('images')}
                              className="text-xs font-semibold text-sky-500 hover:underline"
                            >
                              {t.viewAll}
                            </button>
                          </div>
                          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                            {imageResults.slice(0, 12).map((img, idx) => (
                              <button
                                key={`${img.imageUrl}-${idx}`}
                                type="button"
                                onClick={() => setActiveImage(img)}
                                className={`w-32 shrink-0 rounded-xl overflow-hidden border transition hover:border-purple-400/70 ${bgCard}`}
                              >
                                <div className="aspect-[4/3] bg-[#090d16] overflow-hidden">
                                  <ProxyResilientImg
                                    primaryUrl={img.thumbUrl || img.imageUrl}
                                    fallbackUrl={img.imageUrl}
                                    alt={img.title}
                                    unlocked={true}
                                    preferProxy={true}
                                    className="w-full h-full object-cover object-top opacity-100"
                                  />
                                </div>
                                <p className={`px-1.5 py-1 text-[10px] truncate ${mutedText}`} dir="ltr">
                                  {img.domain}
                                </p>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {relatedSearches.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-sm font-bold flex items-center gap-1.5">
                            <Sparkles className="w-4 h-4 text-sky-400" />
                            <span>{effectiveLang === 'en' ? 'Similar Searches' : 'عمليات بحث ومحتوى مشابه'}</span>
                          </h3>
                          <div className="flex flex-wrap gap-2">
                            {relatedSearches.slice(0, 10).map((rel, idx) => (
                              <button
                                key={`${rel}-${idx}`}
                                type="button"
                                onClick={() => executeSearch(rel, activeTab === 'shorts' ? 'shorts' : 'videos')}
                                className={`px-3 py-1.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition ${
                                  isLightTheme
                                    ? 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-sky-50 hover:border-sky-300'
                                    : 'bg-slate-900 border-slate-800 text-slate-200 hover:bg-slate-800 hover:border-sky-500/60'
                                }`}
                              >
                                <Search className="w-3 h-3 opacity-70" />
                                <span>{trText(rel)}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}

              {/* 3. AI MODE TAB (Full Expanded Overview First) */}
              {activeTab === 'ai' && (
                <div className="px-4 py-4 space-y-4">
                  <div
                    className={`rounded-2xl border p-4 space-y-3 ${
                      isLightTheme
                        ? 'bg-gradient-to-b from-[#f0f4ff] to-white border-[#d3e3fd]'
                        : 'bg-gradient-to-b from-sky-950/40 to-[#0f172a] border-sky-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[14px] font-bold">
                        <Sparkles className={`w-4 h-4 text-[#4285F4] ${isStreamingAi ? 'animate-pulse' : ''}`} />
                        <span>{t.aiModeTitle}</span>
                        {isStreamingAi && (
                          <span className="text-[11px] font-normal text-sky-400">
                            {effectiveLang === 'en' ? 'Streaming...' : 'جارٍ البث المباشر...'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {onTranslate && aiText && (
                          <button
                            type="button"
                            onClick={() => onTranslate(aiText)}
                            className={`px-2.5 py-1 rounded-full border text-[11px] flex items-center gap-1 ${
                              isLightTheme ? 'bg-white border-slate-200 text-slate-700' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            <Languages className="w-3 h-3" />
                            <span>{t.translate}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {aiText ? (
                      renderOverviewMarkdown(
                        translateSerpAr ? translatedSerpMap[aiText.slice(0, 1400).trim()] || aiText : aiText,
                        isLightTheme,
                        translateSerpAr ? 'rtl' : serpDir
                      )
                    ) : (
                      <p className={`text-sm ${mutedText}`}>{t.noOverview}</p>
                    )}
                  </div>

                  {webResults.length > 0 && (
                    <div className="space-y-1">
                      <h3 className={`text-xs font-bold px-1 ${mutedText}`}>{t.sourcesUsed} ({webResults.length})</h3>
                      {webResults.map(renderResultCard)}
                    </div>
                  )}
                </div>
              )}

              {/* 3B. DISCUSSIONS TAB (Reddit, Hacker News & Forums) */}
              {activeTab === 'discussions' && (
                <div className="px-3 py-3 space-y-2.5">
                  <div className={`flex items-center justify-between px-1 text-xs font-semibold ${mutedText}`}>
                    <span className="flex items-center gap-1.5">
                      <MessageSquare className="w-4 h-4 text-orange-500" />
                      {effectiveLang === 'en' ? 'Community Discussions & Opinions' : 'مناقشات وآراء المستخدمين (Reddit & Forums)'}
                    </span>
                    <span className="font-mono">{discussionResults.length}</span>
                  </div>
                  {discussionResults.length === 0 ? (
                    <div className={`p-8 text-center text-sm space-y-2 ${mutedText}`}>
                      <MessageSquare className="w-8 h-8 mx-auto opacity-50" />
                      <p>{effectiveLang === 'en' ? 'No forum threads found yet for this query.' : 'لم يتم العثور على مناقشات مطابقة حالياً.'}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {discussionResults.map((d, idx) => (
                        <article
                          key={`${d.url}-${idx}`}
                          onClick={() => handleOpenLiveUrl(d.url, d.title)}
                          className={`p-3.5 rounded-xl border cursor-pointer transition hover:border-orange-500/60 ${bgCard}`}
                        >
                          <div className={`flex items-center gap-2 text-[11.5px] mb-1 ${mutedText}`}>
                            <span className="font-bold text-orange-500">{d.siteName || d.domain}</span>
                            {d.author && <span>· {d.author}</span>}
                            {typeof d.points === 'number' && <span>· ▲ {d.points}</span>}
                            {typeof d.commentsCount === 'number' && <span>· {d.commentsCount} {effectiveLang === 'en' ? 'comments' : 'تعليق'}</span>}
                          </div>
                          <h3 dir="auto" className={`text-[15px] font-semibold leading-snug mb-1 ${linkTitleCls}`}>
                            {trText(d.title)}
                          </h3>
                          <p dir="auto" className={`text-[12.5px] leading-relaxed line-clamp-3 ${mutedText}`}>
                            {trText(d.snippet)}
                          </p>
                        </article>
                      ))}
                    </div>
                  )}
                  {hasMoreResults && (
                    <div className="pt-3 flex justify-center">
                      <button
                        type="button"
                        disabled={isLoadingMore}
                        onClick={handleLoadMoreResults}
                        className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2 shadow-sm transition"
                      >
                        {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{effectiveLang === 'en' ? 'Load more discussions' : 'عرض المزيد من المناقشات'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* 4. ALL / NEWS / WEB / BOOKS / FINANCE TABS */}
              {activeTab !== 'images' && activeTab !== 'videos' && activeTab !== 'shorts' && activeTab !== 'ai' && activeTab !== 'discussions' && (
                <div>
                  {/* Tab Context Banner for News / Finance / Books */}
                  {(activeTab === 'news' || activeTab === 'finance' || activeTab === 'books') && (
                    <div className={`px-4 py-2 border-b text-xs font-semibold flex items-center gap-1.5 ${dividerCls} ${mutedText}`}>
                      {activeTab === 'news' && <Newspaper className="w-3.5 h-3.5 text-[#4285F4]" />}
                      {activeTab === 'finance' && <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />}
                      {activeTab === 'books' && <BookOpen className="w-3.5 h-3.5 text-amber-500" />}
                      <span>
                        {activeTab === 'news' && t.newsBanner}
                        {activeTab === 'finance' && t.financeBanner}
                        {activeTab === 'books' && t.booksBanner}
                      </span>
                    </div>
                  )}

                  {/* Top Brave-Style "Answer with AI" Box with Multi-Source Citations */}
                  {activeTab === 'all' && aiText && (
                    <section
                      className={`px-4 py-4 border-b ${dividerCls} ${
                        isLightTheme
                          ? 'bg-gradient-to-b from-[#fff8f3] to-white'
                          : 'bg-gradient-to-b from-sky-950/30 to-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <div className="flex items-center gap-1.5">
                          <Sparkles className={`w-4 h-4 text-orange-500 ${isStreamingAi ? 'animate-pulse' : ''}`} />
                          <h2 className={`text-[14.5px] font-bold ${isLightTheme ? 'text-[#202124]' : 'text-slate-100'}`}>
                            {effectiveLang === 'en' ? 'Answer with AI' : 'ملخص الذكاء الاصطناعي الفوري (Answer with AI)'}
                          </h2>
                          {isStreamingAi && (
                            <span className="text-[11px] font-normal text-sky-400">
                              {effectiveLang === 'en' ? 'Streaming...' : 'بث مباشر...'}
                            </span>
                          )}
                        </div>
                        {onTranslate && (
                          <button
                            type="button"
                            onClick={() => onTranslate(aiText)}
                            className={`text-[11px] flex items-center gap-1 ${mutedText} hover:underline`}
                          >
                            <Languages className="w-3 h-3" />
                            <span>{t.translate}</span>
                          </button>
                        )}
                      </div>

                      <div className={`relative ${overviewExpanded ? '' : 'max-h-[195px] overflow-hidden'}`}>
                        {renderOverviewMarkdown(
                          translateSerpAr ? translatedSerpMap[aiText.slice(0, 1400).trim()] || aiText : aiText,
                          isLightTheme,
                          translateSerpAr ? 'rtl' : serpDir
                        )}
                        {!overviewExpanded && (
                          <div
                            className={`absolute inset-x-0 bottom-0 h-14 pointer-events-none ${
                              isLightTheme
                                ? 'bg-gradient-to-t from-white via-white/85 to-transparent'
                                : 'bg-gradient-to-t from-[#0b101d] via-[#0b101d]/85 to-transparent'
                            }`}
                          />
                        )}
                      </div>

                      {aiCitations.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          {aiCitations.slice(0, 6).map((src, cIdx) => (
                            <button
                              key={`${src.url}-${cIdx}`}
                              type="button"
                              onClick={() => handleOpenLiveUrl(src.url, src.title)}
                              className={`px-2 py-1 rounded-lg border text-[10.5px] font-medium inline-flex items-center gap-1 max-w-[180px] truncate transition ${
                                isLightTheme
                                  ? 'bg-white border-slate-200 text-slate-700 hover:border-orange-400'
                                  : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-orange-500/60'
                              }`}
                            >
                              <span className="font-mono text-orange-500 font-bold">[{cIdx + 1}]</span>
                              <span className="truncate">{src.domain || src.title}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {webSearchQueries.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span className={mutedText}>{effectiveLang === 'en' ? 'Queries:' : 'استعلامات البحث:'}</span>
                          {webSearchQueries.map((wq, qi) => (
                            <button
                              key={`${wq}-${qi}`}
                              type="button"
                              onClick={() => executeSearch(wq, 'all')}
                              className="text-sky-500 hover:underline"
                            >
                              {wq}
                            </button>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setOverviewExpanded((v) => !v)}
                        className={`mt-3 w-full py-2 rounded-xl border text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition ${
                          isLightTheme
                            ? 'bg-white border-orange-200 text-slate-800 hover:bg-orange-50'
                            : 'bg-slate-900 border-sky-700/60 text-slate-100 hover:bg-slate-800'
                        }`}
                      >
                        <span>{overviewExpanded ? t.showLess : t.showMore}</span>
                        {overviewExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </section>
                  )}

                  {/* First 2 Web Results */}
                  {webResults.slice(0, 2).map((item, idx) => renderResultCard(item, idx))}

                  {/* Chronological Related Videos Carousel on All / Web / News */}
                  {(activeTab === 'all' || activeTab === 'web' || activeTab === 'news') && videoResults.length > 0 && (
                    <section className={`py-3.5 px-4 border-b ${dividerCls} space-y-2.5`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-[15.5px] font-bold flex items-center gap-1.5">
                          <Video className="w-4 h-4 text-rose-500" />
                          <span>
                            {effectiveLang === 'en'
                              ? 'Related Videos · Latest First'
                              : 'فيديوهات ذات صلة · الأحدث أولاً'}
                          </span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('videos')}
                          className="text-xs font-semibold text-[#1a73e8] hover:underline"
                        >
                          {t.viewAll}
                        </button>
                      </div>
                      <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                        {videoResults.slice(0, 12).map((vid, idx) => {
                          const vidDateLabel = formatClientPublishedDate(
                            { publishedDate: vid.publishedDate, timestamp: vid.timestamp, snippet: vid.title },
                            effectiveLang
                          );
                          return (
                            <button
                              key={`${vid.url}-${idx}`}
                              type="button"
                              onClick={() => setActiveVideo(vid)}
                              className={`w-48 rounded-xl overflow-hidden shrink-0 border transition hover:border-sky-500/70 flex flex-col ${alignCls} ${bgCard}`}
                            >
                              <div className="relative aspect-video w-full bg-[#090d16]">
                                {vid.thumbnail && (
                                  <ProxyResilientImg
                                    primaryUrl={vid.thumbnail}
                                    alt={vid.title}
                                    unlocked={true}
                                    preferProxy={true}
                                    isVideo={true}
                                    className="w-full h-full object-cover object-top opacity-100"
                                  />
                                )}
                                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                  <div className="w-9 h-9 rounded-full bg-black/75 border border-white/25 text-white flex items-center justify-center shadow-lg">
                                    <Play className="w-3.5 h-3.5 fill-white ms-0.5" />
                                  </div>
                                </div>
                                <span className="absolute top-1.5 start-1.5 px-1.5 py-0.5 rounded bg-rose-600/95 text-white text-[9.5px] font-bold leading-none">
                                  ▶ {effectiveLang === 'en' ? 'Video' : 'فيديو'}
                                </span>
                                {vid.duration && (
                                  <span className="absolute bottom-1 end-1 px-1.5 py-0.5 rounded bg-black/85 text-white text-[10px] font-mono">
                                    {vid.duration}
                                  </span>
                                )}
                              </div>
                              <div className="p-2 flex-1 flex flex-col justify-between gap-1 w-full">
                                <p dir="auto" className="text-[12px] font-semibold line-clamp-2 leading-snug">
                                  {trText(vid.title)}
                                </p>
                                <div className={`flex items-center justify-between gap-1.5 text-[10.5px] ${mutedText}`}>
                                  <span className="truncate">{vid.channel || vid.domain}</span>
                                  {vidDateLabel && (
                                    <span className="shrink-0 text-sky-500 font-medium">{vidDateLabel}</span>
                                  )}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Related Searches Block */}
                  {activeTab === 'all' && relatedSearches.length > 0 && (
                    <section className={`py-3 px-4 border-b ${dividerCls}`}>
                      <h2
                        className={`text-[18px] font-medium mb-2 ${
                          isLightTheme ? 'text-[#202124]' : 'text-slate-100'
                        }`}
                      >
                        {t.relatedTitle}
                      </h2>
                      <div className={`divide-y ${dividerCls}`}>
                        {relatedSearches.slice(0, 6).map((rel, idx) => (
                          <button
                            key={`${rel}-${idx}`}
                            type="button"
                            onClick={() => executeSearch(rel, 'all')}
                            className={`w-full py-3 flex items-center justify-between gap-3 transition ${alignCls} ${
                              isLightTheme ? 'hover:bg-[#f8f9fa]' : 'hover:bg-slate-900/50'
                            }`}
                          >
                            <span
                              dir="auto"
                              className={`text-[15px] font-medium ${
                                isLightTheme ? 'text-[#202124]' : 'text-slate-200'
                              }`}
                            >
                              {trText(rel)}
                            </span>
                            <div
                              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                isLightTheme ? 'bg-[#f1f3f4] text-[#5f6368]' : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              <Search className="w-4 h-4" />
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Inline Discussions Preview on 'all' */}
                  {activeTab === 'all' && discussionResults.length > 0 && (
                    <section className={`py-3.5 px-4 border-b ${dividerCls} space-y-2`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-[15px] font-bold flex items-center gap-1.5">
                          <MessageSquare className="w-4 h-4 text-orange-500" />
                          <span>{effectiveLang === 'en' ? 'Discussions' : 'المناقشات وآراء المستخدمين'}</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('discussions')}
                          className="text-xs font-semibold text-orange-500 hover:underline"
                        >
                          {t.viewAll}
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {discussionResults.slice(0, 3).map((d, idx) => (
                          <button
                            key={`disc-prev-${d.url}-${idx}`}
                            type="button"
                            onClick={() => handleOpenLiveUrl(d.url, d.title)}
                            className={`w-full p-2.5 rounded-xl border transition hover:border-orange-500/60 ${alignCls} ${bgCard}`}
                          >
                            <div className={`text-[11px] font-semibold mb-0.5 ${mutedText}`}>
                              <span className="text-orange-500">{d.siteName || d.domain}</span>
                              {typeof d.commentsCount === 'number' && <span> · {d.commentsCount} {effectiveLang === 'en' ? 'comments' : 'تعليق'}</span>}
                            </div>
                            <p dir="auto" className="text-[13px] font-semibold line-clamp-1">{trText(d.title)}</p>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Inline Image Carousel Preview on 'all' */}
                  {activeTab === 'all' && imageResults.length > 0 && (
                    <section className={`py-3.5 px-4 border-b ${dividerCls} space-y-2.5`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-[16px] font-medium flex items-center gap-1.5">
                          <ImageIcon className="w-4 h-4 text-purple-400" />
                          <span>{t.imagesTitle}</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('images')}
                          className="text-xs font-semibold text-[#1a73e8] hover:underline"
                        >
                          {t.viewAll}
                        </button>
                      </div>
                      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                        {imageResults.slice(0, 12).map((img, idx) => (
                          <button
                            key={`${img.imageUrl}-${idx}`}
                            type="button"
                            onClick={() => setActiveImage(img)}
                            className={`w-36 shrink-0 rounded-xl overflow-hidden border transition hover:border-purple-400/70 ${alignCls} ${bgCard}`}
                          >
                            <div className="aspect-[4/3] bg-[#090d16] overflow-hidden">
                              <ProxyResilientImg
                                primaryUrl={img.thumbUrl || img.imageUrl}
                                fallbackUrl={img.imageUrl}
                                alt={img.title}
                                unlocked={true}
                                preferProxy={true}
                                className="w-full h-full object-cover object-top opacity-100"
                              />
                            </div>
                            <p className={`px-1.5 py-1 text-[10px] truncate ${mutedText}`} dir="ltr">
                              {img.domain}
                            </p>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Remaining Web Results (ALL retrieved results displayed) */}
                  {webResults.slice(2).map((item, idx) => renderResultCard(item, idx + 2))}

                  {/* Pagination: Load More Results Button */}
                  {webResults.length > 0 && hasMoreResults && (
                    <div className="py-5 px-4 flex justify-center">
                      <button
                        type="button"
                        disabled={isLoadingMore}
                        onClick={handleLoadMoreResults}
                        className={`px-6 py-2.5 rounded-xl border text-sm font-bold inline-flex items-center gap-2 transition shadow-sm disabled:opacity-60 ${
                          isLightTheme
                            ? 'bg-white border-sky-300 text-sky-700 hover:bg-sky-50'
                            : 'bg-slate-900 border-sky-500/60 text-sky-300 hover:bg-sky-950/60'
                        }`}
                      >
                        {isLoadingMore && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>
                          {isLoadingMore
                            ? effectiveLang === 'en'
                              ? 'Loading more results...'
                              : 'جارٍ تحميل المزيد من النتائج...'
                            : effectiveLang === 'en'
                            ? 'Load more results'
                            : 'عرض المزيد من النتائج'}
                        </span>
                      </button>
                    </div>
                  )}

                  {webResults.length === 0 && (
                    <div className={`p-8 text-center text-sm space-y-3 ${mutedText}`}>
                      <p>{t.noResults}</p>
                      {onOpenUrlDirect && (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {/^[a-z0-9-]+$/i.test(committedQuery.trim()) && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenUrlDirect(
                                  `https://${committedQuery.trim().toLowerCase()}.com`,
                                  `${committedQuery.trim()}.com`
                                )
                              }
                              className="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Globe className="w-3.5 h-3.5" />
                              <span>
                                {effectiveLang === 'en'
                                  ? `Open ${committedQuery.trim().toLowerCase()}.com directly`
                                  : `فتح موقع ${committedQuery.trim().toLowerCase()}.com مباشرة`}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenLiveUrl(
                                `https://www.bing.com/search?q=${encodeURIComponent(committedQuery)}`,
                                committedQuery
                              )
                            }
                            className="px-4 py-2 rounded-full bg-[#1a73e8] hover:bg-blue-700 text-white text-xs font-semibold inline-block transition"
                          >
                            {t.openFullGateway}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Comprehensive Similar & Related Content Showcase Underneath Search Results */}
                  {(imageResults.length > 0 || videoResults.length > 0 || relatedSearches.length > 0) && (
                    <section className={`mx-3 my-4 p-3.5 rounded-2xl border space-y-4 ${bgCard}`}>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-sky-400" />
                          <span>{effectiveLang === 'en' ? 'Similar & Related Content' : 'محتوى مشابه وذات صلة أسفل البحث'}</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('images')}
                          className="text-[11px] font-semibold text-sky-500 hover:underline shrink-0"
                        >
                          {effectiveLang === 'en' ? 'Explore all media' : 'عرض كافة الوسائط'}
                        </button>
                      </div>

                      {relatedSearches.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {relatedSearches.slice(0, 10).map((rel, idx) => (
                            <button
                              key={`bot-rel-${rel}-${idx}`}
                              type="button"
                              onClick={() => executeSearch(rel, 'all')}
                              className={`px-3 py-1.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition ${
                                isLightTheme
                                  ? 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-sky-50 hover:border-sky-300'
                                  : 'bg-slate-900 border-slate-700/80 text-slate-200 hover:bg-slate-800 hover:border-sky-500/70'
                              }`}
                            >
                              <Search className="w-3 h-3 opacity-70" />
                              <span>{trText(rel)}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {imageResults.length > 0 && (
                        <div className="space-y-2">
                          <p className={`text-xs font-semibold flex items-center gap-1.5 ${mutedText}`}>
                            <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
                            <span>{effectiveLang === 'en' ? 'Similar Images' : 'صور مشابهة'}</span>
                          </p>
                          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                            {imageResults.slice(0, 12).map((img, idx) => (
                              <button
                                key={`bot-img-${img.imageUrl}-${idx}`}
                                type="button"
                                onClick={() => setActiveImage(img)}
                                className="group rounded-lg overflow-hidden border border-slate-800/80 bg-[#090d16] hover:border-purple-400/70 transition"
                              >
                                <div className="aspect-[4/3] overflow-hidden">
                                  <ProxyResilientImg
                                    primaryUrl={img.thumbUrl || img.imageUrl}
                                    fallbackUrl={img.imageUrl}
                                    alt={img.title}
                                    unlocked={true}
                                    preferProxy={true}
                                    className="w-full h-full object-cover object-top group-hover:scale-105 transition opacity-100"
                                  />
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {videoResults.length > 0 && (
                        <div className="space-y-2">
                          <p className={`text-xs font-semibold flex items-center gap-1.5 ${mutedText}`}>
                            <Video className="w-3.5 h-3.5 text-sky-400" />
                            <span>{effectiveLang === 'en' ? 'Similar Videos' : 'فيديوهات مشابهة'}</span>
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                            {videoResults.slice(0, 8).map((vid, idx) => (
                              <button
                                key={`bot-vid-${vid.url}-${idx}`}
                                type="button"
                                onClick={() => setActiveVideo(vid)}
                                className={`group rounded-lg overflow-hidden border border-slate-800/80 hover:border-sky-400/70 transition text-start ${bgCard}`}
                              >
                                <div className="relative aspect-video bg-black overflow-hidden">
                                  {vid.thumbnail && (
                                    <ProxyResilientImg
                                      primaryUrl={vid.thumbnail}
                                      alt={vid.title}
                                      unlocked={true}
                                      preferProxy={true}
                                      className="w-full h-full object-cover object-top group-hover:scale-105 transition opacity-100"
                                    />
                                  )}
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/20">
                                    <span className="w-7 h-7 rounded-full bg-black/75 border border-white/20 text-white flex items-center justify-center">
                                      <Play className="w-3 h-3 fill-white ms-0.5" />
                                    </span>
                                  </span>
                                </div>
                                <p dir="auto" className="p-1.5 text-[10.5px] font-medium line-clamp-1">
                                  {trText(vid.title)}
                                </p>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  )}

                  {/* Direct Full Engine Gateway Footer Strip */}
                  {onOpenUrlDirect && webResults.length > 0 && (
                    <div className="px-4 pt-2 pb-4 space-y-2">
                      <p className={`text-xs font-semibold ${mutedText}`}>
                        {t.footerGatewayTitle}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {directEngines.map((eng) => (
                          <button
                            key={eng.id}
                            type="button"
                            onClick={() =>
                              onOpenUrlDirect(eng.buildUrl(committedQuery), `${eng.label}: ${committedQuery}`)
                            }
                            className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition inline-flex items-center gap-1 ${
                              eng.isOnion
                                ? isLightTheme
                                  ? 'bg-purple-50 border-purple-200 text-purple-800 hover:bg-purple-600 hover:text-white'
                                  : 'bg-purple-950/60 border-purple-700/60 text-purple-200 hover:bg-purple-600 hover:text-white'
                                : isLightTheme
                                ? 'bg-[#f1f3f4] border-[#dadce0] text-[#3c4043] hover:bg-[#1a73e8] hover:text-white'
                                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-sky-600 hover:text-white'
                            }`}
                          >
                            <span>{eng.label}</span>
                            {eng.isOnion && (
                              <span className="text-[9px] px-1 rounded bg-purple-500/20 leading-tight">Tor</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      )}

      {/* Inline YouTube & Direct HTML5 Video Player Modal */}
      {activeVideo && (() => {
        const vidKey = `vid:${activeVideo.url}`;
        const seenVidUrls = new Set<string>([activeVideo.url]);
        const similarVideos: SerpVideoResult[] = [];
        const pushVid = (v: SerpVideoResult) => {
          if (!v?.url || seenVidUrls.has(v.url) || similarVideos.length >= 12) return;
          seenVidUrls.add(v.url);
          similarVideos.push(v);
        };
        (relatedMediaMap[vidKey]?.videos || []).forEach(pushVid);
        videoResults.forEach(pushVid);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-2 sm:p-5"
            onClick={() => setActiveVideo(null)}
          >
            <div
              className="w-full max-w-4xl max-h-[94vh] flex flex-col bg-[#090d16] border border-slate-800 rounded-2xl overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 text-white shrink-0">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{activeVideo.title}</p>
                  {activeVideo.channel && (
                    <p className="text-[11px] text-slate-400 truncate">{activeVideo.channel}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveVideo(null)}
                  className="p-1.5 rounded-full hover:bg-slate-800 text-slate-300 shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto min-h-0">
                <div className="aspect-video bg-black max-h-[58vh] w-full mx-auto">
                  {activeVideo.youtubeId ? (
                    <div className="relative w-full h-full bg-black flex items-center justify-center">
                      <iframe
                        src={`https://www.youtube.com/embed/${encodeURIComponent(activeVideo.youtubeId)}?playsinline=1&rel=0&modestbranding=1&autoplay=1`}
                        title={activeVideo.title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        allowFullScreen
                        referrerPolicy="strict-origin-when-cross-origin"
                        className="w-full h-full border-0"
                      />
                      <div className="absolute top-2 start-2 pointer-events-none flex items-center gap-1.5 px-2 py-1 rounded bg-black/75 text-white text-[10px] font-medium">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        <span>YouTube Secure Player</span>
                      </div>
                    </div>
                  ) : /vimeo\.com\/(?:video\/)?(\d+)/i.test(activeVideo.url) ? (
                    <iframe
                      src={`https://player.vimeo.com/video/${activeVideo.url.match(/vimeo\.com\/(?:video\/)?(\d+)/i)?.[1]}?autoplay=1`}
                      title={activeVideo.title}
                      allow="autoplay; fullscreen; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full border-0"
                    />
                  ) : /\.(mp4|webm|mov|m4v|mkv|ogv|m3u8)(\?|$)/i.test(activeVideo.url) ? (
                    <SmartVideoPlayer
                      key={activeVideo.url}
                      rawUrl={activeVideo.url}
                      active
                      muted={false}
                      autoPlay
                      loop={false}
                      preload="auto"
                      className="w-full h-full bg-black opacity-100"
                    />
                  ) : (
                    <iframe
                      key={activeVideo.url}
                      src={apiUrl(
                        `/api/browse?url=${encodeURIComponent(activeVideo.url)}&lang=${langMode}&view=mobile&unlock=1&safesearch=${
                          safeSearchOff ? 'off' : 'on'
                        }&dark=1`
                      )}
                      title={activeVideo.title}
                      sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-presentation"
                      allow="autoplay; fullscreen; clipboard-read; clipboard-write"
                      referrerPolicy="no-referrer"
                      className="w-full h-full border-0 bg-[#0b101d]"
                    />
                  )}
                </div>
                <div className="p-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      const u = activeVideo.url;
                      const title = activeVideo.title;
                      setActiveVideo(null);
                      handleOpenLiveUrl(u, title);
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{t.openOriginalInApp}</span>
                  </button>
                  {onSaveDownload && (
                    <button
                      type="button"
                      onClick={() => {
                        const seg = activeVideo.url.split('/').pop()?.split('?')[0] || '';
                        const name = seg.includes('.') ? seg : `${(activeVideo.title || 'video').slice(0, 32)}.mp4`;
                        onSaveDownload(activeVideo.url, name, 'video');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.downloadMedia}</span>
                    </button>
                  )}
                </div>

                {/* Similar Videos Shelf */}
                <div className="p-3 pt-2.5 border-t border-slate-800/90 bg-[#070b14]">
                  <div className="flex items-center justify-between mb-2.5">
                    <h4 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                      <Video className="w-3.5 h-3.5 text-sky-400" />
                      <span>{effectiveLang === 'en' ? 'Similar Videos' : 'فيديوهات مشابهة'}</span>
                    </h4>
                    {isLoadingRelated && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                    )}
                  </div>
                  {similarVideos.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                      {similarVideos.map((vid, idx) => (
                        <button
                          key={`${vid.url}-${idx}`}
                          type="button"
                          onClick={() => setActiveVideo(vid)}
                          className="group text-start rounded-xl overflow-hidden bg-slate-900/90 border border-slate-800 hover:border-sky-500/70 transition flex flex-col"
                        >
                          <div className="relative aspect-video bg-black overflow-hidden">
                            {vid.thumbnail ? (
                              <ProxyResilientImg
                                primaryUrl={vid.thumbnail}
                                alt={vid.title}
                                unlocked={true}
                                preferProxy={true}
                                className="w-full h-full object-cover object-top group-hover:scale-105 transition opacity-100"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-slate-900">
                                <Play className="w-6 h-6 text-slate-500" />
                              </div>
                            )}
                            <span className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/10 transition">
                              <span className="w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center border border-white/20">
                                <Play className="w-3.5 h-3.5 fill-white ms-0.5" />
                              </span>
                            </span>
                            {vid.duration && (
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                                {vid.duration}
                              </span>
                            )}
                          </div>
                          <div className="p-1.5 space-y-0.5">
                            <p className="text-[11px] font-semibold text-slate-100 line-clamp-2 leading-snug">
                              {trText(vid.title)}
                            </p>
                            {vid.channel && (
                              <p className="text-[10px] text-slate-400 truncate">{vid.channel}</p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : isLoadingRelated ? (
                    <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                      <span>{effectiveLang === 'en' ? 'Finding similar videos...' : 'جاري جلب فيديوهات مشابهة...'}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Inline Image Lightbox Modal */}
      {activeImage && (() => {
        const imgKey = `img:${activeImage.imageUrl}`;
        const seenImgUrls = new Set<string>([activeImage.imageUrl]);
        const similarImages: SerpImageResult[] = [];
        const pushImg = (im: SerpImageResult) => {
          if (!im?.imageUrl || seenImgUrls.has(im.imageUrl) || similarImages.length >= 15) return;
          seenImgUrls.add(im.imageUrl);
          similarImages.push(im);
        };
        (relatedMediaMap[imgKey]?.images || []).forEach(pushImg);
        imageResults.forEach(pushImg);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-2 sm:p-5"
            onClick={() => {
              setImageZoomed(false);
              setActiveImage(null);
            }}
          >
            <div
              className="w-full max-w-4xl bg-[#090d16] border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[94vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 text-white shrink-0">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{activeImage.title}</p>
                  <p className="text-[11px] text-slate-400 truncate">{activeImage.domain}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setImageZoomed((z) => !z)}
                    className="p-1.5 rounded-full hover:bg-slate-800 text-slate-200 transition"
                    title={imageZoomed ? 'ملاءمة الشاشة' : 'تكبير بالحجم الكامل'}
                  >
                    {imageZoomed ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImageZoomed(false);
                      setActiveImage(null);
                    }}
                    className="p-1.5 rounded-full hover:bg-slate-800 text-slate-200 transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
                <div
                  className={`bg-[#050811] shrink-0 ${
                    imageZoomed
                      ? 'flex-1 min-h-[300px] overflow-auto block p-2'
                      : 'min-h-[220px] max-h-[54vh] overflow-hidden flex items-center justify-center p-2'
                  }`}
                >
                  <ProxyResilientImg
                    key={activeImage.imageUrl}
                    primaryUrl={activeImage.imageUrl}
                    fallbackUrl={activeImage.thumbUrl}
                    alt={activeImage.title}
                    unlocked={manualUnlocked}
                    preferProxy={true}
                    className={
                      imageZoomed
                        ? 'max-w-none h-auto mx-auto opacity-100'
                        : 'max-w-full max-h-[50vh] object-contain opacity-100'
                    }
                  />
                </div>
                <div className="p-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const url = activeImage.sourceUrl;
                      const title = activeImage.title;
                      setActiveImage(null);
                      handleOpenLiveUrl(url, title);
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{t.openOriginalInApp}</span>
                  </button>
                  {onSaveDownload && (
                    <button
                      type="button"
                      onClick={() => {
                        const seg = activeImage.imageUrl.split('/').pop()?.split('?')[0] || '';
                        const name = seg.includes('.') ? seg : `${(activeImage.title || 'image').slice(0, 32)}.jpg`;
                        onSaveDownload(activeImage.imageUrl, name, 'image');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.downloadMedia}</span>
                    </button>
                  )}
                </div>

                {/* Similar Images Grid */}
                {!imageZoomed && (
                  <div className="p-3 pt-2.5 border-t border-slate-800/90 bg-[#070b14]">
                    <div className="flex items-center justify-between mb-2.5">
                      <h4 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
                        <span>{effectiveLang === 'en' ? 'Similar Images' : 'صور مشابهة'}</span>
                      </h4>
                      {isLoadingRelated && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-400" />
                      )}
                    </div>
                    {similarImages.length > 0 ? (
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                        {similarImages.map((im, idx) => (
                          <button
                            key={`${im.imageUrl}-${idx}`}
                            type="button"
                            onClick={() => {
                              setImageZoomed(false);
                              setActiveImage(im);
                            }}
                            className="group text-start rounded-xl overflow-hidden bg-slate-900/90 border border-slate-800 hover:border-purple-500/70 transition flex flex-col"
                          >
                            <div className="aspect-[4/3] bg-black overflow-hidden">
                              <ProxyResilientImg
                                primaryUrl={im.thumbUrl || im.imageUrl}
                                fallbackUrl={im.imageUrl}
                                alt={im.title}
                                unlocked={true}
                                preferProxy={true}
                                className="w-full h-full object-cover object-top group-hover:scale-105 transition opacity-100"
                              />
                            </div>
                            <p className="px-1.5 py-1 text-[10px] text-slate-300 truncate">
                              {im.domain || trText(im.title)}
                            </p>
                          </button>
                        ))}
                      </div>
                    ) : isLoadingRelated ? (
                      <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                        <span>{effectiveLang === 'en' ? 'Finding similar images...' : 'جاري جلب صور مشابهة...'}</span>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full-Screen In-App Site Viewer (Minimal Floating Top Bar + 0ms Back Scroll Restoration) */}
      {inAppViewer && (
        <div
          dir={serpDir}
          className={`fixed inset-0 z-50 flex flex-col ${
            isLightTheme ? 'bg-white text-[#111111]' : 'bg-[#0b101d] text-slate-100'
          }`}
        >
          {/* Minimal Floating Top Bar: ONLY Quick Back to Results, Domain Name, and Refresh */}
          <header
            className={`relative shrink-0 h-12 px-2.5 flex items-center justify-between gap-2 border-b shadow-sm ${
              isLightTheme
                ? 'bg-white/95 border-slate-200 text-[#111111]'
                : 'bg-[#0f172a]/95 border-slate-800 text-slate-100'
            } backdrop-blur-md`}
          >
            <button
              type="button"
              onClick={closeInAppViewer}
              className={`h-9 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition active:scale-95 ${
                isLightTheme
                  ? 'bg-[#f8f9fa] border-slate-200 text-[#111111] hover:bg-slate-100'
                  : 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
              }`}
              title={effectiveLang === 'en' ? 'Back to results' : 'العودة للنتائج'}
            >
              {effectiveLang === 'en' ? (
                <ArrowLeft className="w-4 h-4 shrink-0" />
              ) : (
                <ArrowRight className="w-4 h-4 shrink-0" />
              )}
              <span>{effectiveLang === 'en' ? 'Results' : 'النتائج'}</span>
            </button>

            <div className="flex-1 min-w-0 flex items-center justify-center px-2">
              <span
                dir="ltr"
                className={`text-[13px] font-semibold truncate font-mono ${
                  isLightTheme ? 'text-[#202124]' : 'text-slate-200'
                }`}
              >
                {inAppViewer.domain}
              </span>
            </div>

            <button
              type="button"
              onClick={() => openInAppSiteViewer(inAppViewer.url, inAppViewer.title, false)}
              className={`h-9 w-9 rounded-xl border inline-flex items-center justify-center shrink-0 transition active:scale-95 ${
                isLightTheme
                  ? 'bg-[#f8f9fa] border-slate-200 text-[#111111] hover:bg-slate-100'
                  : 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
              }`}
              title={effectiveLang === 'en' ? 'Refresh' : 'تحديث'}
              aria-label={effectiveLang === 'en' ? 'Refresh' : 'تحديث'}
            >
              <RotateCw className={`w-4 h-4 ${inAppViewer.loading ? 'animate-spin text-[#1a73e8]' : ''}`} />
            </button>

            {inAppViewer.loading && (
              <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden pointer-events-none">
                <div className="h-full w-2/3 bg-gradient-to-l from-[#2563EB] via-sky-400 to-cyan-400 animate-pulse" />
              </div>
            )}
          </header>

          {/* Page Viewport */}
          <div className="relative flex-1 min-h-0 bg-white">
            {inAppViewer.mode === 'youtube' ? (
              <iframe
                key={`yt-${inAppViewer.url}-${inAppViewer.reloadKey}`}
                src={`https://www.youtube.com/embed/${extractYouTubeVideoId(inAppViewer.url)}?playsinline=1&rel=0&modestbranding=1&autoplay=1`}
                title={inAppViewer.title}
                onLoad={() =>
                  setInAppViewer((prev) =>
                    prev && prev.url === inAppViewer.url ? { ...prev, loading: false } : prev
                  )
                }
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                className="w-full h-full border-0 bg-black"
              />
            ) : inAppViewer.mode === 'hybrid' ? (
              inAppViewer.hybridHtml ? (
                <iframe
                  key={`hyb-${inAppViewer.url}-${inAppViewer.reloadKey}`}
                  srcDoc={inAppViewer.hybridHtml}
                  title={inAppViewer.title}
                  onLoad={() =>
                    setInAppViewer((prev) =>
                      prev && prev.url === inAppViewer.url ? { ...prev, loading: false } : prev
                    )
                  }
                  sandbox="allow-scripts allow-forms"
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  referrerPolicy="no-referrer"
                  className="w-full h-full border-0 bg-white"
                />
              ) : (
                <div
                  className={`h-full w-full p-5 space-y-4 overflow-hidden ${
                    isLightTheme ? 'bg-white' : 'bg-[#0b101d]'
                  }`}
                >
                  <div
                    className={`h-6 w-2/3 rounded-lg animate-pulse ${
                      isLightTheme ? 'bg-slate-200' : 'bg-slate-800'
                    }`}
                  />
                  <div
                    className={`h-44 w-full rounded-xl animate-pulse ${
                      isLightTheme ? 'bg-slate-100' : 'bg-slate-900'
                    }`}
                  />
                  <div className="space-y-2.5">
                    <div
                      className={`h-3.5 w-full rounded animate-pulse ${
                        isLightTheme ? 'bg-slate-200' : 'bg-slate-800'
                      }`}
                    />
                    <div
                      className={`h-3.5 w-11/12 rounded animate-pulse ${
                        isLightTheme ? 'bg-slate-200' : 'bg-slate-800'
                      }`}
                    />
                    <div
                      className={`h-3.5 w-4/5 rounded animate-pulse ${
                        isLightTheme ? 'bg-slate-200' : 'bg-slate-800'
                      }`}
                    />
                  </div>
                </div>
              )
            ) : inAppViewer.mode === 'reader' && inAppViewer.readerData ? (
              <div
                dir={inAppViewer.readerData.dir}
                className={`h-full overflow-y-auto px-4 py-6 ${
                  isLightTheme ? 'bg-white text-[#1f2937]' : 'bg-[#0b101d] text-slate-100'
                }`}
              >
                <article className="max-w-3xl mx-auto space-y-5">
                  <h1 className="text-2xl sm:text-3xl font-extrabold leading-snug">
                    {inAppViewer.readerData.title}
                  </h1>
                  {inAppViewer.readerData.description && (
                    <p
                      className={`text-sm sm:text-base leading-relaxed border-s-4 ps-3 ${
                        isLightTheme
                          ? 'border-[#1a73e8] text-[#4b5563]'
                          : 'border-sky-400 text-slate-300'
                      }`}
                    >
                      {inAppViewer.readerData.description}
                    </p>
                  )}

                  {inAppViewer.readerData.images.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {inAppViewer.readerData.images.slice(0, 6).map((imgSrc, iIdx) => (
                        <div
                          key={`${imgSrc}-${iIdx}`}
                          className={`rounded-xl overflow-hidden border ${
                            isLightTheme ? 'border-slate-200 bg-slate-50' : 'border-slate-800 bg-slate-900'
                          }`}
                        >
                          <ProxyResilientImg
                            primaryUrl={imgSrc}
                            alt={inAppViewer.readerData?.title || inAppViewer.domain}
                            unlocked={true}
                            preferProxy={true}
                            className="w-full max-h-64 object-cover"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-3.5 text-[15.5px] leading-8">
                    {inAppViewer.readerData.text
                      .split(/\n{2,}/)
                      .map((p) => p.trim())
                      .filter(Boolean)
                      .map((paragraph, pIdx) => (
                        <p key={pIdx} dir="auto">
                          {paragraph}
                        </p>
                      ))}
                  </div>

                  {inAppViewer.readerData.links.length > 0 && (
                    <div
                      className={`pt-4 border-t space-y-2 ${
                        isLightTheme ? 'border-slate-200' : 'border-slate-800'
                      }`}
                    >
                      <h2 className="text-sm font-bold">
                        {effectiveLang === 'en' ? 'Related Links on Page' : 'روابط الصفحة'}
                      </h2>
                      <div className="space-y-1.5">
                        {inAppViewer.readerData.links.slice(0, 12).map((lnk, lIdx) => (
                          <button
                            key={`${lnk.url}-${lIdx}`}
                            type="button"
                            onClick={() => openInAppSiteViewer(lnk.url, lnk.title, false)}
                            className={`block w-full text-start text-sm font-medium hover:underline truncate ${
                              isLightTheme ? 'text-[#1a0dab]' : 'text-[#8ab4f8]'
                            }`}
                          >
                            {lnk.title || lnk.url}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              </div>
            ) : inAppViewer.hybridHtml ? (
              <iframe
                key={`hyb-${inAppViewer.url}-${inAppViewer.reloadKey}`}
                srcDoc={inAppViewer.hybridHtml}
                title={inAppViewer.title}
                onLoad={() =>
                  setInAppViewer((prev) =>
                    prev && prev.url === inAppViewer.url ? { ...prev, loading: false } : prev
                  )
                }
                sandbox="allow-scripts allow-forms allow-popups"
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                referrerPolicy="no-referrer"
                className="w-full h-full border-0 bg-white"
              />
            ) : (
              <div
                className={`h-full w-full flex flex-col items-center justify-center p-6 text-center space-y-3 ${
                  isLightTheme ? 'bg-white text-slate-800' : 'bg-[#0b101d] text-slate-100'
                }`}
              >
                <Loader2 className="w-8 h-8 animate-spin text-sky-500 mx-auto" />
                <p className="text-sm font-semibold">
                  {effectiveLang === 'en' ? 'Loading secure view...' : 'جارٍ جلب وتأمين عرض الموقع...'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
