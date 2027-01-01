import React, { useState } from 'react';
import {
  Lock,
  Zap,
  Activity,
  Wifi,
  WifiOff,
  Download,
  Smartphone,
  CheckCircle2,
  X,
  Leaf
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { isNativeCapacitorApp } from '../utils/apiBase';

interface StatusBarProps {
  totalSavedMemoryMB: number;
  gpuEnabled: boolean;
  dataSaverEnabled?: boolean;
}

export const StatusBar: React.FC<StatusBarProps> = React.memo(({
  totalSavedMemoryMB,
  gpuEnabled,
  dataSaverEnabled = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const isNativeAndroid = isNativeCapacitorApp();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidWebApkGuide, setShowAndroidWebApkGuide] = useState(false);
  const [showInstallSuccess, setShowInstallSuccess] = useState(false);

  const installTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (installTimerRef.current) window.clearTimeout(installTimerRef.current);
    };
  }, []);

  const handleInstallClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        setShowInstallSuccess(true);
        if (installTimerRef.current) window.clearTimeout(installTimerRef.current);
        installTimerRef.current = window.setTimeout(() => setShowInstallSuccess(false), 3000);
      }
    } else if (isIOS) {
      setShowIOSGuide(true);
    } else {
      setShowAndroidWebApkGuide(true);
    }
  };

  return (
    <>
      <footer className="hidden lg:flex h-6 bg-[#FFFFFF] dark:bg-[#0F172A] border-t border-[#E2E8F0] dark:border-[#334155] px-3 items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#F8FAFC] select-none font-mono shrink-0 overflow-hidden">
        {/* Right side items in RTL */}
        <div className="flex items-center gap-2.5 min-w-0 overflow-hidden whitespace-nowrap">
          <div className="flex items-center gap-1 text-[#0F172A] dark:text-[#F8FAFC] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] dark:bg-sky-400" />
            <span className="font-sans font-semibold text-[#0F172A] dark:text-[#F8FAFC] truncate">
              Alaghalab
            </span>
          </div>

          <div className="flex items-center gap-1 text-[#059669] dark:text-emerald-400 shrink-0 font-semibold">
            <Lock className="w-2.5 h-2.5" />
            <span>HTTPS</span>
          </div>

          {dataSaverEnabled && (
            <div className="flex items-center gap-1 text-[#047857] dark:text-emerald-300 shrink-0 bg-[#ECFDF5] dark:bg-emerald-950/60 px-1.5 py-0.5 rounded border border-[#A7F3D0] dark:border-emerald-700/40">
              <Leaf className="w-2.5 h-2.5" />
              <span className="font-sans">توفير البيانات</span>
            </div>
          )}

          <div className="hidden md:flex items-center gap-1 text-[#B45309] dark:text-amber-300 shrink-0 font-semibold">
            <Activity className="w-3 h-3" />
            <span>
              توفير {totalSavedMemoryMB} MB
            </span>
          </div>

          {gpuEnabled && (
            <div className="hidden lg:flex items-center gap-1 text-[#0369A1] dark:text-cyan-400 shrink-0 font-semibold">
              <Zap className="w-3 h-3" />
              <span>WebGPU مفعل</span>
            </div>
          )}

          <div className="hidden xl:flex items-center gap-1 text-[#334155] dark:text-indigo-300 shrink-0">
            {isOnline ? (
              <>
                <Wifi className="w-3 h-3 text-[#059669] dark:text-emerald-400" />
                <span>PWA جاهز بدون اتصال</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3 h-3 text-[#B45309] dark:text-amber-400 animate-pulse" />
                <span className="text-[#B45309] dark:text-amber-400">وضع غير متصل</span>
              </>
            )}
          </div>
        </div>

        {/* Left side: PWA Install Button or Native APK badge */}
        <div className="flex items-center gap-2 shrink-0">
          {showInstallSuccess && (
            <span className="text-[#059669] dark:text-emerald-400 flex items-center gap-1 text-[11px] whitespace-nowrap font-semibold">
              <CheckCircle2 className="w-3 h-3" />
              تم التثبيت
            </span>
          )}

          {isNativeAndroid ? (
            <span className="text-[#0369A1] dark:text-sky-300 font-sans text-[10px] flex items-center gap-1 bg-[#EFF6FF] dark:bg-sky-950/50 px-2 py-0.5 rounded border border-[#BFDBFE] dark:border-sky-700/40 whitespace-nowrap">
              <Smartphone className="w-3 h-3" />
              <span>تطبيق أندرويد</span>
            </span>
          ) : !isInstalled ? (
            <button
              onClick={handleInstallClick}
              className="flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#EFF6FF] hover:bg-[#2563EB] text-[#2563EB] hover:text-white dark:bg-sky-600/30 dark:hover:bg-sky-600/50 dark:text-sky-300 dark:hover:text-white border border-[#BFDBFE] dark:border-sky-500/40 transition font-sans text-[11px] font-semibold whitespace-nowrap"
              title="تثبيت متصفح Alaghalab كتطبيق ويب تقدمي (PWA)"
            >
              <Download className="w-3 h-3" />
              <span>تثبيت PWA</span>
            </button>
          ) : (
            <span className="text-[#047857] dark:text-emerald-400/90 font-sans text-[10px] flex items-center gap-1 bg-[#ECFDF5] dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-[#A7F3D0] dark:border-emerald-900/40 whitespace-nowrap">
              <CheckCircle2 className="w-3 h-3" />
              <span>مثبت</span>
            </span>
          )}
        </div>
      </footer>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-slate-700 rounded-2xl w-full max-w-sm p-5 shadow-2xl text-right space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-sky-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  تثبيت على أجهزة iPhone / iPad
                </h3>
              </div>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside pr-1 leading-relaxed">
              <li>
                اضغط على زر <strong className="text-sky-400">مشاركة (Share)</strong> في شريط متصفح Safari.
              </li>
              <li>مرر للأسفل واضغط على <strong className="text-sky-400">إضافة إلى الصفحة الرئيسية (Add to Home Screen)</strong>.</li>
              <li>اضغط على <strong className="text-sky-400">إضافة (Add)</strong> بالأعلى لتثبيت التطبيق على هاتفك.</li>
            </ol>

            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold transition"
            >
              فهمت ذلك
            </button>
          </div>
        </div>
      )}

      {/* Android / Chromium WebAPK Install Guide Modal (when browser prompt deferred) */}
      {showAndroidWebApkGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAndroidWebApkGuide(false)}
        >
          <div
            className="bg-[#0f172a] border border-slate-700 rounded-2xl w-full max-w-sm p-5 shadow-2xl text-right space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  تثبيت التطبيق على أندرويد والكمبيوتر
                </h3>
              </div>
              <button
                onClick={() => setShowAndroidWebApkGuide(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside pr-1 leading-relaxed">
              <li>افتح الرابط المباشر للتطبيق في نافذة مستقلة على متصفح Chrome أو Brave.</li>
              <li>
                اضغط على قائمة المتصفح <strong className="text-sky-400">(⋮)</strong> ثم اختر{' '}
                <strong className="text-emerald-400">تثبيت التطبيق (Install app)</strong> لإنشاء حزمة WebAPK أصلية على أندرويد.
              </li>
              <li>لبناء ملف التثبيت الكامل <strong className="text-sky-400">APK</strong>، تتضمن الحزمة إعدادات Capacitor 7 ومشروع أندرويد جاهز للبناء عبر GitHub Actions أو Android Studio.</li>
            </ol>

            <button
              onClick={() => setShowAndroidWebApkGuide(false)}
              className="w-full py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-semibold transition"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
});

