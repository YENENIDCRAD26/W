import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Settings,
  Shield,
  Eye,
  Zap,
  Globe,
  HardDrive,
  CheckCircle2,
  Moon,
  ShieldOff,
  Smartphone,
  Server,
  Download,
  RotateCcw,
  Loader2,
  AlertCircle,
  Video,
  Sun,
  Leaf,
  Search,
  ChevronLeft,
  Lock,
  Sparkles,
  Sliders,
  Bell,
  Key,
  FolderDown,
  Info,
  Star,
  Tv,
  Cpu,
  Layers,
  Code
} from 'lucide-react';
import {
  apiUrl,
  getCustomApiBaseUrl,
  getLocalNativeGatewayUrl,
  isNativeCapacitorApp,
  setCustomApiBaseUrl,
} from '../utils/apiBase';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useAuth } from './AuthProvider';
import {
  readSafeSearchOff,
  writeSafeSearchOff,
  broadcastSettingsChanged,
} from '../utils/urlHelpers';
import {
  BraveShieldsConfig,
  BrowserPrefs,
  DEFAULT_BROWSER_PREFS,
  DEFAULT_SHIELDS_CONFIG,
  GOGGLES_CATALOG,
  GoggleId,
  BANGS_LIST,
  readShieldsConfig,
  writeShieldsConfig,
  readBrowserPrefs,
  writeBrowserPrefs,
  clearAllLocalBrowserData,
} from '../utils/braveSettings';
import { ImeSafeInput } from './ImeSafeInput';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  gpuEnabled: boolean;
  onToggleGpu: () => void;
  theme?: 'dark' | 'light';
  onChangeTheme?: (next: 'dark' | 'light') => void;
  dataSaverEnabled?: boolean;
  onToggleDataSaver?: () => void;
  shieldsConfig?: BraveShieldsConfig;
  onChangeShields?: (next: BraveShieldsConfig) => void;
  browserPrefs?: BrowserPrefs;
  onChangeBrowserPrefs?: (next: BrowserPrefs) => void;
  onClearLeoChat?: () => void;
}

const SETTINGS_STORAGE_KEY = 'alaghalab_settings_v2';

interface AlaghalabSettingsState {
  httpsOnly: boolean;
  dohEnabled: boolean;
  trackerBlocker: boolean;
  tabSleepingAuto: boolean;
  darkBrowsing: boolean;
  safeSearchOff: boolean;
  autoDownloadVideos: boolean;
  widevineDrm: boolean;
  backgroundPlayback: boolean;
  ytFilterShorts: boolean;
  ytFilterGaming: boolean;
  ytFilterSuggested: boolean;
  ytFilterClutter: boolean;
  ytFilterThumbnails: boolean;
  defaultSearchEngine: string;
  customSearchEngineUrl: string;
  searchSuggestions: boolean;
  desktopModeDefault: boolean;
  javascriptEnabled: boolean;
  popupsBlocked: boolean;
  cookiesBlocked: boolean;
  autoRevokePermissions: boolean;
}

const defaultSettings: AlaghalabSettingsState = {
  httpsOnly: true,
  dohEnabled: true,
  trackerBlocker: true,
  tabSleepingAuto: true,
  darkBrowsing: true,
  safeSearchOff: true,
  autoDownloadVideos: false,
  widevineDrm: true,
  backgroundPlayback: true,
  ytFilterShorts: false,
  ytFilterGaming: false,
  ytFilterSuggested: false,
  ytFilterClutter: true,
  ytFilterThumbnails: false,
  defaultSearchEngine: 'alghallab',
  customSearchEngineUrl: '',
  searchSuggestions: true,
  desktopModeDefault: false,
  javascriptEnabled: true,
  popupsBlocked: true,
  cookiesBlocked: false,
  autoRevokePermissions: true,
};

function loadSettings(): AlaghalabSettingsState {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return { ...defaultSettings, ...p, safeSearchOff: readSafeSearchOff() };
    }
  } catch {
    // fallback
  }
  return { ...defaultSettings, safeSearchOff: readSafeSearchOff() };
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  gpuEnabled,
  onToggleGpu,
  theme = 'dark',
  onChangeTheme,
  dataSaverEnabled = false,
  onToggleDataSaver,
  shieldsConfig: propShields,
  onChangeShields,
  browserPrefs: propPrefs,
  onChangeBrowserPrefs,
  onClearLeoChat,
}) => {
  const { user, openAccountModal, signInWithGoogle, isSigningIn } = useAuth();
  const [activeSubView, setActiveSubView] = useState<
    'hub' | 'privacy' | 'leo_ai' | 'media' | 'site_settings' | 'search_engines' | 'appearance' | 'about'
  >('hub');
  const [searchQuery, setSearchQuery] = useState('');
  const [settings, setSettings] = useState<AlaghalabSettingsState>(loadSettings());
  const [shields, setShields] = useState<BraveShieldsConfig>(() => propShields || readShieldsConfig());
  const [prefs, setPrefs] = useState<BrowserPrefs>(() => propPrefs || readBrowserPrefs());
  const [chatClearedMsg, setChatClearedMsg] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState('');
  const [healthTesting, setHealthTesting] = useState(false);
  const [healthStatus, setHealthStatus] = useState<'idle' | 'ok' | 'err'>('idle');
  const [savedToast, setSavedToast] = useState(false);
  const [ratingThanks, setRatingThanks] = useState(false);

  const isNativeAndroid = isNativeCapacitorApp();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  useEffect(() => {
    if (!isOpen) return;
    const loaded = loadSettings();
    setSettings(loaded);
    setShields(propShields || readShieldsConfig());
    setPrefs(propPrefs || readBrowserPrefs());
    setApiBaseInput(getCustomApiBaseUrl());
    setHealthStatus('idle');
    setActiveSubView('hub');
    setSearchQuery('');
    setRatingThanks(false);
    setChatClearedMsg(false);
  }, [isOpen, propShields, propPrefs]);

  if (!isOpen) return null;

  const updateSetting = <K extends keyof AlaghalabSettingsState>(key: K, val: AlaghalabSettingsState[K]) => {
    setSettings((prev) => ({ ...prev, [key]: val }));
    if (key === 'safeSearchOff') {
      writeSafeSearchOff(Boolean(val));
    }
  };

  const handleTestServer = async () => {
    setHealthTesting(true);
    setHealthStatus('idle');
    try {
      const cleaned = apiBaseInput.trim().replace(/\/+$/, '');
      const targetUrl = cleaned && /^https?:\/\//i.test(cleaned)
        ? `${cleaned}/api/health`
        : apiUrl('/api/health');
      const r = await fetch(targetUrl);
      if (r.ok) setHealthStatus('ok');
      else setHealthStatus('err');
    } catch {
      setHealthStatus('err');
    } finally {
      setHealthTesting(false);
    }
  };

  const handleSaveAll = () => {
    try {
      const mergedPrefs: BrowserPrefs = {
        ...prefs,
        defaultSearchEngine: settings.defaultSearchEngine,
        searchSuggestions: settings.searchSuggestions,
      };
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      localStorage.setItem('alaghalab_browser_dark_v1', settings.darkBrowsing ? '1' : '0');
      localStorage.setItem('alaghalab_search_dark_v1', settings.darkBrowsing ? 'dark' : 'light');
      writeSafeSearchOff(settings.safeSearchOff);
      localStorage.setItem('alaghalab_auto_download_videos_v1', settings.autoDownloadVideos ? '1' : '0');
      localStorage.setItem('alaghalab_default_engine_v1', settings.defaultSearchEngine);
      writeShieldsConfig(shields);
      writeBrowserPrefs(mergedPrefs);
      onChangeShields?.(shields);
      onChangeBrowserPrefs?.(mergedPrefs);
      broadcastSettingsChanged();

      if (onChangeTheme) {
        onChangeTheme(settings.darkBrowsing ? 'dark' : 'light');
      }
      if (isNativeAndroid || apiBaseInput.trim()) {
        setCustomApiBaseUrl(apiBaseInput);
      }
    } catch {
      // ignore
    }
    setSavedToast(true);
    setTimeout(() => {
      setSavedToast(false);
      onClose();
    }, 800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 select-none"
      onClick={onClose}
    >
      <div
        className="bg-[#0f172a] border border-slate-700/80 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden text-right space-y-3 p-4 sm:p-5 max-h-[92vh] flex flex-col text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            {activeSubView !== 'hub' ? (
              <button
                type="button"
                onClick={() => setActiveSubView('hub')}
                className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-400 text-xs flex items-center gap-1 transition"
                title="الرجوع إلى لوحة الإعدادات الرئيسية"
              >
                <ChevronLeft className="w-4 h-4 rotate-180" />
                <span>الرئيسية</span>
              </button>
            ) : (
              <Settings className="w-5 h-5 text-sky-400" />
            )}
            <div>
              <h3 className="text-sm font-bold text-slate-100">
                {activeSubView === 'hub' && 'إعدادات متصفح WebNova Browser'}
                {activeSubView === 'privacy' && 'Shields & Privacy — الدروع والخصوصية'}
                {activeSubView === 'search_engines' && 'Search Engine — محرك البحث والعدسات'}
                {activeSubView === 'leo_ai' && 'Leo AI — إعدادات المساعد الذكي'}
                {activeSubView === 'appearance' && 'Appearance — المظهر والخط والأشرطة'}
                {activeSubView === 'media' && 'إعدادات الوسائط و Widevine DRM'}
                {activeSubView === 'site_settings' && 'إعدادات الموقع والأذونات'}
                {activeSubView === 'about' && 'لمحة عن WebNova Browser'}
              </h3>
              <p className="text-[11px] text-slate-400">
                دروع الخصوصية، محرك البحث، Leo AI، والمظهر
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Instant Search Bar (Active on Hub) */}
        {activeSubView === 'hub' && (
          <div className="relative shrink-0">
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-700/80 focus-within:border-sky-500 rounded-xl px-3 py-2 transition">
              <Search className="w-4 h-4 text-sky-400 shrink-0" />
              <ImeSafeInput
                type="text"
                value={searchQuery}
                onValueChange={(nextVal) => setSearchQuery(nextVal)}
                placeholder="بحث في الإعدادات (الأمان، الوسائط، المظهر، الخصوصية...)"
                className="bidi-safe flex-1 bg-transparent text-xs text-slate-100 caret-sky-400 placeholder-slate-400 outline-none"
                dir="auto"
                lang="ar"
                autoComplete="off"
                autoCorrect="off"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        )}

        {/* Content Area */}
        <div className="space-y-3 overflow-y-auto flex-1 pr-1 text-xs">
          {activeSubView === 'hub' && (
            <div className="space-y-3">
              {/* Google / Gmail Account Card */}
              {(!searchQuery || 'جيميل gmail google حساب تسجيل دخول'.includes(searchQuery.toLowerCase())) && (
                <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {user?.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.displayName || user.email || 'Google'}
                        className="w-10 h-10 rounded-full object-cover border border-sky-400/50 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-[#4285F4] via-[#34A853] to-[#FBBC05] text-white font-bold text-sm flex items-center justify-center shrink-0">
                        {user ? (user.displayName || user.email || 'G').trim().charAt(0).toUpperCase() : 'G'}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-slate-100 text-xs truncate">
                        {user ? user.displayName || 'حساب Google' : 'حساب Google / Gmail'}
                      </p>
                      <p
                        dir={user?.email ? 'ltr' : 'rtl'}
                        className="text-[11px] font-mono text-sky-400 truncate text-right"
                      >
                        {user?.email || 'اختر جيميل الهاتف لتسجيل الدخول والموافقة'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => (user ? openAccountModal() : void signInWithGoogle())}
                    className="px-3 py-1.5 rounded-lg bg-[#1a73e8] hover:bg-blue-600 text-white text-[11px] font-bold shrink-0 transition disabled:opacity-60"
                  >
                    {user ? 'إدارة الحساب' : 'تسجيل الدخول'}
                  </button>
                </div>
              )}

              {/* Android & PWA Status Card */}
              {(!searchQuery || 'أندرويد apk pwa الخادم البوابة'.includes(searchQuery.toLowerCase())) && (
                <div className="p-3 rounded-xl bg-gradient-to-l from-sky-950/60 to-slate-900/90 border border-sky-700/40 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                      <div>
                        <span className="font-bold text-slate-100 block">
                          حزمة أندرويد والاتصال السحابي (Android &amp; PWA)
                        </span>
                        <span className="text-[10.5px] text-slate-400">
                          {isNativeAndroid ? 'يعمل حالياً كحزمة أندرويد أصلية' : 'مهيأة بالكامل عبر Capacitor 7 / Android API 35'}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold shrink-0">
                      {isNativeAndroid ? 'APK نشط' : 'PWA جاهز'}
                    </span>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <label className="flex items-center gap-1.5 text-[10.5px] text-slate-300 font-semibold">
                      <Server className="w-3.5 h-3.5 text-cyan-400" />
                      <span>عنوان خادم البوابة المخصص (اختياري):</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <ImeSafeInput
                        type="url"
                        dir="auto"
                        lang="ar"
                        autoComplete="off"
                        autoCorrect="off"
                        value={apiBaseInput}
                        onValueChange={(nextVal) => setApiBaseInput(nextVal)}
                        placeholder="https://your-server.example.com"
                        className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200 caret-sky-400 placeholder-slate-500 outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={handleTestServer}
                        disabled={healthTesting}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        {healthTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <span>فحص</span>}
                      </button>
                    </div>
                    {healthStatus === 'ok' && (
                      <p className="text-[10px] text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> تم الاتصال بنجاح.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Primary 4 Brave-Style Settings Sections */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-orange-400 px-1 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>الأقسام الرئيسية</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setActiveSubView('privacy')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-orange-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Shield className="w-4 h-4 text-orange-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-orange-300">Shields &amp; Privacy</div>
                        <div className="text-[10.5px] text-slate-400">الدروع، HTTPS، البصمة، مسح عند الخروج</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>

                  <div
                    onClick={() => setActiveSubView('search_engines')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Search className="w-4 h-4 text-amber-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">Search Engine</div>
                        <div className="text-[10.5px] text-slate-400">المحرك الافتراضي، الاقتراحات، Goggles</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>

                  <div
                    onClick={() => setActiveSubView('leo_ai')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-rose-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 text-rose-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-rose-300">Leo AI</div>
                        <div className="text-[10.5px] text-slate-400">أسلوب المساعد ومسح المحادثات</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>

                  <div
                    onClick={() => setActiveSubView('appearance')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Moon className="w-4 h-4 text-sky-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">Appearance</div>
                        <div className="text-[10.5px] text-slate-400">المظهر، الشريط السفلي، حجم الخط</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>
                </div>
              </div>

              {/* Additional Features */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-sky-400 px-1 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  <span>خيارات إضافية</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setActiveSubView('media')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Tv className="w-4 h-4 text-purple-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">الوسائط و Widevine DRM</div>
                        <div className="text-[10.5px] text-slate-400">تشغيل الخلفية، مرشحات يوتيوب</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>
                </div>
              </div>

              {/* Section 3: Site & Data (الموقع والبيانات) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-sky-400 px-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>الموقع والبيانات (Site &amp; Data)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setActiveSubView('site_settings')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Key className="w-4 h-4 text-cyan-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">إعدادات الموقع والأذونات</div>
                        <div className="text-[10.5px] text-slate-400">الكاميرا، الموقع، الميكروفون</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>

                  <div
                    onClick={() => setActiveSubView('about')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Info className="w-4 h-4 text-indigo-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">الدعم وحول Alaghalab</div>
                        <div className="text-[10.5px] text-slate-400">إصدار المتصفح والتقييم</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Screen: Shields & Privacy */}
          {activeSubView === 'privacy' && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-slate-100">مستوى حظر المتتبعات والإعلانات الافتراضي</div>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl">
                  {([
                    { id: 'aggressive', label: 'عدواني (Aggressive)' },
                    { id: 'standard', label: 'قياسي (Standard)' },
                    { id: 'disabled', label: 'معطّل (Disabled)' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setShields((prev) => ({ ...prev, trackersMode: opt.id }))}
                      className={`py-1.5 rounded-lg text-[10.5px] font-bold transition ${
                        shields.trackersMode === opt.id ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">الترقية إلى اتصال آمن (HTTPS-Only)</span>
                  <span className="text-[11px] text-slate-400">ترقية الروابط تلقائياً ومنع اتصالات HTTP غير المشفرة</span>
                </div>
                <input
                  type="checkbox"
                  checked={shields.httpsUpgrade}
                  onChange={(e) => {
                    setShields((prev) => ({ ...prev, httpsUpgrade: e.target.checked }));
                    updateSetting('httpsOnly', e.target.checked);
                  }}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">حظر النصوص البرمجية (Block Scripts)</span>
                  <span className="text-[11px] text-slate-400">تعطيل الجافاسكربت في الصفحات الثقيلة لتسريع الاستعراض</span>
                </div>
                <input
                  type="checkbox"
                  checked={shields.blockScripts}
                  onChange={(e) => setShields((prev) => ({ ...prev, blockScripts: e.target.checked }))}
                  className="w-4 h-4 accent-orange-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">حظر البصمة الرقمية (Block Fingerprinting)</span>
                  <span className="text-[11px] text-slate-400">حماية هوية المتصفح ومنع التتبع عبر خصائص الجهاز</span>
                </div>
                <input
                  type="checkbox"
                  checked={shields.blockFingerprinting}
                  onChange={(e) => setShields((prev) => ({ ...prev, blockFingerprinting: e.target.checked }))}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-slate-100">سياسة ملفات تعريف الارتباط (Cookies)</div>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl">
                  {([
                    { id: 'cross_site', label: 'الطرف الثالث فقط' },
                    { id: 'all', label: 'حظر الكل' },
                    { id: 'allow', label: 'السماح' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setShields((prev) => ({ ...prev, cookiePolicy: opt.id }))}
                      className={`py-1.5 rounded-lg text-[10.5px] font-bold transition ${
                        shields.cookiePolicy === opt.id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-rose-950/25 border border-rose-500/40 cursor-pointer">
                <div>
                  <span className="font-bold text-rose-200 block">مسح البيانات عند الخروج (Clear Data on Exit)</span>
                  <span className="text-[11px] text-rose-300/80">حذف سجل البحث والذاكرة المؤقتة تلقائياً عند إغلاق المتصفح</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.clearDataOnExit}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, clearDataOnExit: e.target.checked }))}
                  className="w-4 h-4 accent-rose-500 cursor-pointer"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  clearAllLocalBrowserData();
                  setSavedToast(true);
                  window.setTimeout(() => setSavedToast(false), 1800);
                }}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-rose-900/60 border border-slate-700 text-rose-300 font-bold text-xs transition"
              >
                مسح السجل والذاكرة المؤقتة الآن
              </button>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">
                    فلترة البحث الآمن ({settings.safeSearchOff ? 'safe=off' : 'safe=active'})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    إيقاف الفلترة يضيف safe=off لروابط Google وadlt=off لـ Bing
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.safeSearchOff}
                  onChange={(e) => updateSetting('safeSearchOff', e.target.checked)}
                  className="w-4 h-4 accent-amber-500 cursor-pointer"
                />
              </label>
            </div>
          )}

          {/* Sub-Screen: Leo AI */}
          {activeSubView === 'leo_ai' && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-slate-100">أسلوب ردود Leo AI</div>
                <p className="text-[11px] text-slate-400">اختر درجة الاختصار والتفصيل في التلخيص وإجابات الصفحة الحالية.</p>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl">
                  {([
                    { id: 'concise', label: 'مختصر' },
                    { id: 'balanced', label: 'متوازن' },
                    { id: 'detailed', label: 'مفصّل' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPrefs((prev) => ({ ...prev, leoStyle: opt.id }))}
                      className={`py-1.5 rounded-lg text-xs font-bold transition ${
                        prefs.leoStyle === opt.id ? 'bg-orange-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-slate-100">سجل محادثات Leo AI المحلية</div>
                <p className="text-[11px] text-slate-400">لا يتم تخزين محادثاتك في الخادم. يمكنك مسح السجل المحلي في أي وقت.</p>
                <button
                  type="button"
                  onClick={() => {
                    onClearLeoChat?.();
                    setChatClearedMsg(true);
                    window.setTimeout(() => setChatClearedMsg(false), 2500);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-300 text-xs font-bold transition"
                >
                  {chatClearedMsg ? 'تم مسح سجل المحادثات ✓' : 'مسح سجل محادثات Leo AI'}
                </button>
              </div>
            </div>
          )}

          {/* Sub-Screen: Media & Widevine DRM */}
          {activeSubView === 'media' && (
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">دعم تشفير الوسائط Widevine DRM</span>
                  <span className="text-[11px] text-slate-400">تشغيل فيديوهات البث المحمي (Netflix, Prime, YouTube) بدقة عالية</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.widevineDrm}
                  onChange={(e) => updateSetting('widevineDrm', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">التشغيل في الخلفية (Background Playback)</span>
                  <span className="text-[11px] text-slate-400">مواصلة تشغيل الصوت والفيديو عند مغادرة التطبيق أو إغلاق الشاشة</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.backgroundPlayback}
                  onChange={(e) => updateSetting('backgroundPlayback', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-sky-300">مرشحات يوتيوب والمحتوى المشتت</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ytFilterShorts}
                      onChange={(e) => updateSetting('ytFilterShorts', e.target.checked)}
                      className="accent-sky-500"
                    />
                    <span>حجب الفيديوهات القصيرة (Shorts)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ytFilterGaming}
                      onChange={(e) => updateSetting('ytFilterGaming', e.target.checked)}
                      className="accent-sky-500"
                    />
                    <span>حجب بثوث الألعاب</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ytFilterSuggested}
                      onChange={(e) => updateSetting('ytFilterSuggested', e.target.checked)}
                      className="accent-sky-500"
                    />
                    <span>إخفاء المقترحات المشتتة</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.ytFilterClutter}
                      onChange={(e) => updateSetting('ytFilterClutter', e.target.checked)}
                      className="accent-sky-500"
                    />
                    <span>وضع القراءة الهادئة (Clutter Cleaner)</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Screen: Search Engines & Goggles */}
          {activeSubView === 'search_engines' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="font-bold text-slate-200 block">محرك البحث الافتراضي (Default Search Engine)</span>
                <select
                  value={settings.defaultSearchEngine}
                  onChange={(e) => updateSetting('defaultSearchEngine', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none"
                >
                  <option value="brave">Brave Search (خصوصية + Goggles + مناقشات)</option>
                  <option value="alghallab">WebNova Multi-Engine (الذكي متعدد المحركات)</option>
                  <option value="google">Google (جوجل)</option>
                  <option value="duckduckgo">DuckDuckGo (خصوصية تامة)</option>
                  <option value="bing">Bing (مايكروسوفت)</option>
                  <option value="startpage">Startpage (نتائج جوجل بخصوصية)</option>
                </select>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">اقتراحات البحث التلقائية (Search Suggestions)</span>
                  <span className="text-[11px] text-slate-400">عرض الاقتراحات أثناء الكتابة (تُعطل في النافذة الخاصة)</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.searchSuggestions}
                  onChange={(e) => updateSetting('searchSuggestions', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              {/* Goggles Management */}
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                <div className="font-bold text-orange-300">إدارة العدسات المخصصة (Goggles)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                  {GOGGLES_CATALOG.filter((g) => g.id !== 'all').map((g) => {
                    const checked = prefs.enabledGoggles.includes(g.id);
                    return (
                      <label key={g.id} className="flex items-center gap-2 cursor-pointer p-1.5 rounded-lg hover:bg-slate-800/70">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setPrefs((prev) => {
                              const nextSet = new Set<GoggleId>(prev.enabledGoggles);
                              nextSet.add('all');
                              if (e.target.checked) nextSet.add(g.id);
                              else nextSet.delete(g.id);
                              return { ...prev, enabledGoggles: Array.from(nextSet) };
                            });
                          }}
                          className="accent-orange-500"
                        />
                        <span>{g.labelAr}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Bangs Cheat-Sheet */}
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
                <div className="font-bold text-sky-300">اختصارات البحث السريع (Bangs)</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300">
                  {BANGS_LIST.slice(0, 6).map((b) => (
                    <span key={b.bang}>
                      <code className="text-orange-400 font-mono">{b.bang}</code> {b.labelAr}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Sub-Screen: Site Settings & Permissions */}
          {activeSubView === 'site_settings' && (
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">تفعيل الجافاسكريبت (JavaScript)</span>
                  <span className="text-[11px] text-slate-400">مطلوب لتشغيل التطبيقات التفاعلية وصفحات الويب</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.javascriptEnabled}
                  onChange={(e) => updateSetting('javascriptEnabled', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">حظر النوافذ المنبثقة التلقائية (Block Popups)</span>
                  <span className="text-[11px] text-slate-400">منع النوافذ المزعجة والإعلانات المنبثقة</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.popupsBlocked}
                  onChange={(e) => updateSetting('popupsBlocked', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">إزالة الأذونات تلقائياً للمواقع غير المستخدمة</span>
                  <span className="text-[11px] text-slate-400">سحب صلاحيات الميكروفون والكاميرا بعد 30 يوماً</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoRevokePermissions}
                  onChange={(e) => updateSetting('autoRevokePermissions', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>
            </div>
          )}

          {/* Sub-Screen: Appearance, Bottom Bar & Font Size */}
          {activeSubView === 'appearance' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900 border border-slate-800">
                <div>
                  <span className="font-bold text-slate-100 block">مظهر المتصفح (Theme)</span>
                  <span className="text-[11px] text-slate-400">التبديل بين الوضع المظلم والنهاري</span>
                </div>
                <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      updateSetting('darkBrowsing', true);
                      onChangeTheme?.('dark');
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-bold ${settings.darkBrowsing ? 'bg-sky-600 text-white' : 'text-slate-400'}`}
                  >
                    ليلي
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateSetting('darkBrowsing', false);
                      onChangeTheme?.('light');
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-bold ${!settings.darkBrowsing ? 'bg-amber-500 text-white' : 'text-slate-400'}`}
                  >
                    نهاري
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900 border border-slate-800">
                <div>
                  <span className="font-bold text-slate-100 block">حجم الخط (Font Size)</span>
                  <span className="text-[11px] text-slate-400">ضبط حجم الخط الأساسي في واجهة المتصفح</span>
                </div>
                <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-lg p-0.5">
                  {([
                    { id: 'sm', label: 'صغير' },
                    { id: 'md', label: 'متوسط' },
                    { id: 'lg', label: 'كبير' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPrefs((prev) => ({ ...prev, fontSize: opt.id }))}
                      className={`px-2.5 py-1 rounded text-xs font-bold ${
                        prefs.fontSize === opt.id ? 'bg-sky-600 text-white' : 'text-slate-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">إظهار شريط الأدوات السفلي</span>
                  <span className="text-[11px] text-slate-400">شريط التنقل السريع (البحث، التحميلات، Leo AI)</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.showBottomBar}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, showBottomBar: e.target.checked }))}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">تعليق التبويبات الخاملة التلقائي (Tab Sleeping)</span>
                  <span className="text-[11px] text-slate-400">توفير الذاكرة العشوائية ورام الجهاز</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.tabSleepingAuto}
                  onChange={(e) => updateSetting('tabSleepingAuto', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">التسريع العتادي (WebGPU &amp; GPU Acceleration)</span>
                  <span className="text-[11px] text-slate-400">تسريع الرسوميات ومشاهد الويب ثلاثية الأبعاد</span>
                </div>
                <input
                  type="checkbox"
                  checked={gpuEnabled}
                  onChange={onToggleGpu}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>
            </div>
          )}

          {/* Sub-Screen: About */}
          {activeSubView === 'about' && (
            <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3 text-center">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-tr from-sky-600 to-indigo-600 flex items-center justify-center text-white text-xl font-black shadow-lg">
                A
              </div>
              <div className="space-y-1">
                <h4 className="font-bold text-slate-100 text-sm">Alaghalab Browser - أندرويد متطور</h4>
                <p className="text-[11px] text-slate-400 font-mono">الإصدار v2.7.0 (Android API 35 &amp; PWA)</p>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                متصفح ويب متكامل عالي الأداء مع بنية متعددة العمليات وعزل أمني تام (Sandbox)، نفق VPN مشفر، وحماية متقدمة ضد التتبع والإعلانات.
              </p>
              <div className="pt-2 border-t border-slate-800 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRatingThanks(true);
                    window.setTimeout(() => setRatingThanks(false), 3000);
                  }}
                  className="px-3 py-1.5 bg-amber-500/20 border border-amber-500/40 text-amber-300 rounded-lg text-xs font-semibold flex items-center gap-1"
                >
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  <span>تقييم المتصفح</span>
                </button>
                {ratingThanks && (
                  <p className="text-[11px] text-emerald-400 font-medium">
                    شكراً لتقييمك متصفح Alaghalab بـ 5 نجوم!
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-800 text-xs shrink-0">
          {savedToast ? (
            <span className="text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>تم حفظ الإعدادات وتطبيقها فوراً</span>
            </span>
          ) : (
            <span className="text-slate-500 text-[11px]">مزامنة فورية (Single Source of Truth)</span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl"
            >
              إغلاق
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-medium shadow"
            >
              حفظ الكل
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
