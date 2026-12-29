import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import {
  apiUrl,
  getCustomApiBaseUrl,
  getLocalNativeGatewayUrl,
  isNativeCapacitorApp,
  setCustomApiBaseUrl,
} from '../utils/apiBase';
import { usePWAInstall } from '../hooks/usePWAInstall';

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

const SETTINGS_STORAGE_KEY = 'alaghalab_settings_v1';

interface SavedSettings {
  httpsOnly: boolean;
  dohEnabled: boolean;
  trackerBlocker: boolean;
  tabSleepingAuto: boolean;
}

function loadSavedSettings(): SavedSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        httpsOnly: p.httpsOnly !== false,
        dohEnabled: p.dohEnabled !== false,
        trackerBlocker: p.trackerBlocker !== false,
        tabSleepingAuto: p.tabSleepingAuto !== false,
      };
    }
  } catch {
    // ignore
  }
  return {
    httpsOnly: true,
    dohEnabled: true,
    trackerBlocker: true,
    tabSleepingAuto: true,
  };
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
  const [httpsOnly, setHttpsOnly] = useState(true);
  const [dohEnabled, setDohEnabled] = useState(true);
  const [trackerBlocker, setTrackerBlocker] = useState(true);
  const [tabSleepingAuto, setTabSleepingAuto] = useState(true);
  const [darkBrowsing, setDarkBrowsing] = useState(true);
  const [safeSearchOff, setSafeSearchOff] = useState(true);
  const [autoDownloadVideos, setAutoDownloadVideos] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState('');
  const [healthTesting, setHealthTesting] = useState(false);
  const [healthStatus, setHealthStatus] = useState<'idle' | 'ok' | 'err'>('idle');
  const [savedToast, setSavedToast] = useState(false);

  const isNativeAndroid = isNativeCapacitorApp();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  useEffect(() => {
    if (!isOpen) return;
    const saved = loadSavedSettings();
    setHttpsOnly(saved.httpsOnly);
    setDohEnabled(saved.dohEnabled);
    setTrackerBlocker(saved.trackerBlocker);
    setTabSleepingAuto(saved.tabSleepingAuto);
    setApiBaseInput(getCustomApiBaseUrl());
    setHealthStatus('idle');
    try {
      setDarkBrowsing(theme === 'dark');
      setSafeSearchOff(localStorage.getItem('alaghalab_safesearch_off_v1') !== '0');
      setAutoDownloadVideos(localStorage.getItem('alaghalab_auto_download_videos_v1') === '1');
    } catch {
      // ignore
    }
  }, [isOpen, theme]);

  if (!isOpen) return null;

  const handleTestServer = async () => {
    setHealthTesting(true);
    setHealthStatus('idle');
    try {
      const cleaned = apiBaseInput.trim().replace(/\/+$/, '');
      const targetUrl = cleaned && /^https?:\/\//i.test(cleaned)
        ? `${cleaned}/api/health`
        : apiUrl('/api/health');
      const r = await fetch(targetUrl);
      if (r.ok) {
        setHealthStatus('ok');
      } else {
        setHealthStatus('err');
      }
    } catch {
      setHealthStatus('err');
    } finally {
      setHealthTesting(false);
    }
  };

  const handleSave = () => {
    try {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ httpsOnly, dohEnabled, trackerBlocker, tabSleepingAuto })
      );
      localStorage.setItem('alaghalab_browser_dark_v1', darkBrowsing ? '1' : '0');
      localStorage.setItem('alaghalab_search_dark_v1', darkBrowsing ? 'dark' : 'light');
      localStorage.setItem('alaghalab_safesearch_off_v1', safeSearchOff ? '1' : '0');
      localStorage.setItem('alaghalab_auto_download_videos_v1', autoDownloadVideos ? '1' : '0');
      if (onChangeTheme) {
        onChangeTheme(darkBrowsing ? 'dark' : 'light');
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
    }, 900);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 select-none"
      onClick={onClose}
    >
      <div
        className="bg-[#0f172a] border border-slate-700/80 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden text-right space-y-4 p-5 max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-sky-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-100">
                إعدادات متصفح Alaghalab_mazanweep
              </h3>
              <p className="text-[11px] text-slate-400">
                تهيئة الأمان المتقدم، الوضع المظلم، وحزمة أندرويد (APK / PWA)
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

        {/* Toggles & Android Package Config */}
        <div className="space-y-2.5 text-xs overflow-y-auto flex-1 pr-0.5">
          {/* Android / PWA Package Readiness Card */}
          <div className="p-3 rounded-xl bg-gradient-to-l from-sky-950/60 to-slate-900/90 border border-sky-700/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-400 shrink-0" />
                <div>
                  <span className="font-bold text-slate-100 block">
                    حزمة أندرويد والاتصال السحابي (Android &amp; PWA)
                  </span>
                  <span className="text-[10.5px] text-slate-400">
                    {isNativeAndroid
                      ? 'يعمل حالياً كحزمة أندرويد أصلية (Capacitor Native APK)'
                      : 'الحزمة مهيأة بالكامل للبناء عبر Capacitor 7 / Android API 35'}
                  </span>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold shrink-0">
                {isNativeAndroid ? 'Android APK' : 'PWA Ready'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10px] text-slate-300">
              <div className="px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800">✓ نفق VPN (43 خادم IP عالمي)</div>
              <div className="px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800">✓ تشغيل فيديو مباشر HLS/MP4</div>
              <div className="px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800">✓ حظر الإعلانات + القائمة السوداء</div>
              <div className="px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800">✓ مدير التحميلات والذكاء الاصطناعي</div>
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-1.5 text-[10.5px] text-slate-300 font-semibold">
                <Server className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  {isNativeAndroid && !apiBaseInput
                    ? `البوابة المحلية المدمجة نشطة (${getLocalNativeGatewayUrl() || 'محلي'}) — خادم مخصص اختياري:`
                    : 'عنوان خادم البوابة السحابية المخصص (اختياري):'}
                </span>
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  dir="ltr"
                  value={apiBaseInput}
                  onChange={(e) => setApiBaseInput(e.target.value)}
                  placeholder={isNativeAndroid ? 'اتركه فارغاً للتشغيل المحلي المباشر' : 'https://your-server.example.com'}
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200 placeholder-slate-500 outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={handleTestServer}
                  disabled={healthTesting}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-600/80 hover:bg-sky-600 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  {healthTesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <span>فحص</span>}
                </button>
                {apiBaseInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setApiBaseInput('');
                      setCustomApiBaseUrl('');
                      setHealthStatus('idle');
                    }}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                    title="استعادة العنوان الافتراضي"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
              {healthStatus === 'ok' && (
                <p className="text-[10.5px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>تم الاتصال بالخادم بنجاح وجميع الخدمات جاهزة.</span>
                </p>
              )}
              {healthStatus === 'err' && (
                <p className="text-[10.5px] text-rose-400 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" />
                  <span>تعذر الوصول إلى الخادم بهذا الرابط، تحقق من الاتصال أو الرابط.</span>
                </p>
              )}
            </div>

            {!isNativeAndroid && !isInstalled && isInstallable && (
              <button
                type="button"
                onClick={() => {
                  void install();
                }}
                className="w-full py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تثبيت التطبيق على الهاتف الآن (Android WebAPK / PWA)</span>
              </button>
            )}
          </div>

          {/* Day / Night Mode Selector */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="flex items-center gap-2">
              {darkBrowsing ? (
                <Moon className="w-4 h-4 text-sky-400 shrink-0" />
              ) : (
                <Sun className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <div>
                <span className="font-semibold text-slate-200 block">
                  مظهر التطبيق (ليلي / نهاري)
                </span>
                <span className="text-[10.5px] text-slate-400">
                  تبديل فوري واختياري بين الوضع المظلم والوضع النهاري الواضح
                </span>
              </div>
            </div>
            <div className="flex items-center rounded-lg border border-slate-700 bg-slate-950 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setDarkBrowsing(true);
                  onChangeTheme?.('dark');
                }}
                className={`px-2 py-1 rounded-md text-[10.5px] font-bold flex items-center gap-1 transition ${
                  darkBrowsing ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Moon className="w-3 h-3" />
                <span>ليلي</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDarkBrowsing(false);
                  onChangeTheme?.('light');
                }}
                className={`px-2 py-1 rounded-md text-[10.5px] font-bold flex items-center gap-1 transition ${
                  !darkBrowsing ? 'bg-amber-500 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sun className="w-3 h-3" />
                <span>نهاري</span>
              </button>
            </div>
          </div>

          {/* Data Saver Mode */}
          {onToggleDataSaver && (
            <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
              <div className="flex items-center gap-2">
                <Leaf className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <span className="font-semibold text-slate-200 block">
                    وضع توفير البيانات (Data Saver)
                  </span>
                  <span className="text-[10.5px] text-slate-400">
                    تقليص حجم نتائج البحث والصور ومنع التحميل المسبق لتوفير الإنترنت
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={dataSaverEnabled}
                onChange={onToggleDataSaver}
                className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
              />
            </label>
          )}

          {/* SafeSearch OFF */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <ShieldOff className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  إيقاف البحث الآمن افتراضياً (SafeSearch OFF)
                </span>
                <span className="text-[11px] text-slate-400">
                  عرض نتائج الويب والوسائط الكاملة عبر محركات البحث المباشرة
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={safeSearchOff}
              onChange={(e) => setSafeSearchOff(e.target.checked)}
              className="w-4 h-4 accent-amber-500 cursor-pointer shrink-0"
            />
          </label>

          {/* HTTPS-Only */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  وضع فرض الاتصال المشفر (HTTPS-Only)
                </span>
                <span className="text-[11px] text-slate-400">
                  ترقية جميع الروابط تلقائياً إلى HTTPS ومنع الاتصالات غير الآمنة
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={httpsOnly}
              onChange={(e) => setHttpsOnly(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>

          {/* DoH */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  تشفير استعلامات DNS (DoH)
                </span>
                <span className="text-[11px] text-slate-400">
                  تمرير طلبات ترجمة النطاقات داخل نفق HTTPS مشفر
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={dohEnabled}
              onChange={(e) => setDohEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>

          {/* Tracker Blocker */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <Eye className="w-4 h-4 text-indigo-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  حظر التتبع وتقسيم مخازن الكوكيز
                </span>
                <span className="text-[11px] text-slate-400">
                  منع الشركات الإعلانية من بناء ملفات تعريفية عبر النطاقات
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={trackerBlocker}
              onChange={(e) => setTrackerBlocker(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>

          {/* Tab Sleeping Auto */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  تعليق التبويبات الخاملة التلقائي (Tab Sleeping)
                </span>
                <span className="text-[11px] text-slate-400">
                  تحرير ذاكرة التبويب بعد 15 دقيقة من عدم النشاط
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={tabSleepingAuto}
              onChange={(e) => setTabSleepingAuto(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>

          {/* Video Auto-Download Control */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <Video className="w-4 h-4 text-purple-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  التحميل التلقائي لمقاطع الفيديو
                </span>
                <span className="text-[11px] text-slate-400">
                  {autoDownloadVideos
                    ? 'مفعل: تحميل الفيديو تلقائياً فور ظهوره'
                    : 'معطل: تنزيل يدوي فقط عند النقر (توفير البيانات والذاكرة)'}
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoDownloadVideos}
              onChange={(e) => setAutoDownloadVideos(e.target.checked)}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>

          {/* GPU Hardware Acceleration */}
          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 cursor-pointer hover:border-slate-700 transition">
            <div className="flex items-center gap-2.5">
              <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <span className="font-semibold text-slate-200 block">
                  التسريع العتادي (WebGPU &amp; Hardware Acceleration)
                </span>
                <span className="text-[11px] text-slate-400">
                  تفويض تركيب الطبقات وتصيير المشاهد ثلاثية الأبعاد لـ GPU
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={gpuEnabled}
              onChange={onToggleGpu}
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
            />
          </label>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs shrink-0">
          {savedToast ? (
            <span className="text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              تم حفظ الإعدادات بنجاح
            </span>
          ) : (
            <span className="text-slate-500 text-[11px]">الإصدار: v2.7.0-AndroidAPK</span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-medium shadow"
            >
              حفظ وتطبيق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
