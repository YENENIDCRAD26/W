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

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  gpuEnabled: boolean;
  onToggleGpu: () => void;
  theme?: 'dark' | 'light';
  onChangeTheme?: (next: 'dark' | 'light') => void;
  dataSaverEnabled?: boolean;
  onToggleDataSaver?: () => void;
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
}) => {
  const { user, openAccountModal, signInWithGoogle, isSigningIn } = useAuth();
  const [activeSubView, setActiveSubView] = useState<
    'hub' | 'privacy' | 'media' | 'site_settings' | 'search_engines' | 'appearance' | 'about'
  >('hub');
  const [searchQuery, setSearchQuery] = useState('');
  const [settings, setSettings] = useState<AlaghalabSettingsState>(loadSettings());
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
    setApiBaseInput(getCustomApiBaseUrl());
    setHealthStatus('idle');
    setActiveSubView('hub');
    setSearchQuery('');
    setRatingThanks(false);
  }, [isOpen]);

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
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      localStorage.setItem('alaghalab_browser_dark_v1', settings.darkBrowsing ? '1' : '0');
      localStorage.setItem('alaghalab_search_dark_v1', settings.darkBrowsing ? 'dark' : 'light');
      writeSafeSearchOff(settings.safeSearchOff);
      localStorage.setItem('alaghalab_auto_download_videos_v1', settings.autoDownloadVideos ? '1' : '0');
      localStorage.setItem('alaghalab_default_engine_v1', settings.defaultSearchEngine);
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
                {activeSubView === 'hub' && 'إعدادات متصفح Alaghalab Hub'}
                {activeSubView === 'privacy' && 'الحماية والخصوصية و Firewall + VPN'}
                {activeSubView === 'media' && 'إعدادات الوسائط و Widevine DRM'}
                {activeSubView === 'site_settings' && 'إعدادات الموقع والأذونات'}
                {activeSubView === 'search_engines' && 'محركات البحث'}
                {activeSubView === 'appearance' && 'المظهر والعرض والتبويبات'}
                {activeSubView === 'about' && 'لمحة عن Alaghalab Browser'}
              </h3>
              <p className="text-[11px] text-slate-400">
                إدارة شاملة لخيارات الأمان، محركات البحث، والوسائط (Single Source of Truth)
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
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث في الإعدادات (الأمان، الوسائط، المظهر، الخصوصية...)"
                className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-400 outline-none text-right"
                dir="auto"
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
                      <input
                        type="url"
                        dir="ltr"
                        value={apiBaseInput}
                        onChange={(e) => setApiBaseInput(e.target.value)}
                        placeholder="https://your-server.example.com"
                        className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200 placeholder-slate-500 outline-none focus:border-sky-500"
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

              {/* Section 1: Features (الميزات) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-sky-400 px-1 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>الميزات (Features)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setActiveSubView('privacy')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Shield className="w-4 h-4 text-emerald-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">الحماية والخصوصية و VPN</div>
                        <div className="text-[10.5px] text-slate-400">HTTPS-Only, DoH, مانع التتبع</div>
                      </div>
                    </div>
                    <ChevronLeft className="w-4 h-4 text-slate-500 group-hover:text-white" />
                  </div>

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

              {/* Section 2: General (عام) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-sky-400 px-1 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  <span>عام (General)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setActiveSubView('search_engines')}
                    className="p-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/60 cursor-pointer transition flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-2.5">
                      <Search className="w-4 h-4 text-amber-400" />
                      <div>
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">محركات البحث</div>
                        <div className="text-[10.5px] text-slate-400">المحرك الافتراضي والمخصص</div>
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
                        <div className="font-bold text-slate-200 group-hover:text-sky-300">المظهر والتبويبات</div>
                        <div className="text-[10.5px] text-slate-400">ليلي/نهاري، مجموعات التبويبات</div>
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

          {/* Sub-Screen: Privacy & Security */}
          {activeSubView === 'privacy' && (
            <div className="space-y-3">
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">فرض الاتصال المشفر (HTTPS-Only)</span>
                  <span className="text-[11px] text-slate-400">ترقية الروابط تلقائياً ومنع اتصالات HTTP الضعيفة</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.httpsOnly}
                  onChange={(e) => updateSetting('httpsOnly', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">تشفير استعلامات DNS (DoH)</span>
                  <span className="text-[11px] text-slate-400">حماية الاستعلامات عبر Cloudflare / Google DoH</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.dohEnabled}
                  onChange={(e) => updateSetting('dohEnabled', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">حظر التتبع وتقسيم الكوكيز (Tracker Blocker)</span>
                  <span className="text-[11px] text-slate-400">منع بصمات الأصابع الإعلانية والتتبع عبر المواقع</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.trackerBlocker}
                  onChange={(e) => updateSetting('trackerBlocker', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">
                    فلترة البحث الآمن ({settings.safeSearchOff ? 'safe=off' : 'safe=active'})
                  </span>
                  <span className="text-[11px] text-slate-400">
                    إيقاف الفلترة يضيف safe=off لروابط Google وadlt=off لـ Bing — علماً أن إعدادات الحساب أو الشبكة قد تفرض قيوداً إضافية.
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

          {/* Sub-Screen: Search Engines */}
          {activeSubView === 'search_engines' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="font-bold text-slate-200 block">محرك البحث الافتراضي (Default Search Engine)</span>
                <select
                  value={settings.defaultSearchEngine}
                  onChange={(e) => updateSetting('defaultSearchEngine', e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 outline-none"
                >
                  <option value="alghallab">Alaghalab Search (الذكي متعدد المحركات)</option>
                  <option value="google">Google (جوجل)</option>
                  <option value="duckduckgo">DuckDuckGo (خصوصية تامة)</option>
                  <option value="qwant">Qwant (أوروبي آمن)</option>
                  <option value="bing">Bing (مايكروسوفت)</option>
                  <option value="startpage">Startpage (نتائج جوجل بخصوصية)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <span className="font-bold text-slate-200 block">محرك بحث مخصص (Custom Search Engine URL)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.customSearchEngineUrl}
                  onChange={(e) => updateSetting('customSearchEngineUrl', e.target.value)}
                  placeholder="https://example.com/search?q=%s"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-200 outline-none"
                />
                <span className="text-[10.5px] text-slate-400 block">تأكد من وجود رمز %s ليمثل استعلام البحث</span>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                <div>
                  <span className="font-bold text-slate-100 block">اقتراحات البحث التلقائية (Search Suggestions)</span>
                  <span className="text-[11px] text-slate-400">عرض الكلمات الرائجة أثناء الكتابة (تُعطل في الوضع الخاص)</span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.searchSuggestions}
                  onChange={(e) => updateSetting('searchSuggestions', e.target.checked)}
                  className="w-4 h-4 accent-sky-500 cursor-pointer"
                />
              </label>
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

          {/* Sub-Screen: Appearance & Tabs */}
          {activeSubView === 'appearance' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900 border border-slate-800">
                <div>
                  <span className="font-bold text-slate-100 block">مظهر المتصفح (Theme)</span>
                  <span className="text-[11px] text-slate-400">التبديل بين الوضع المظلم والنهاري المريح</span>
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
