import React, { useState } from 'react';
import {
  LayoutDashboard,
  ShieldAlert,
  Globe2,
  Activity,
  Download,
  Sparkles,
  Settings,
  Compass,
  Cpu,
  Zap,
  Search,
  X,
  Mail,
  Smartphone,
  CheckCircle2,
} from 'lucide-react';
import { ActiveView } from '../types/browser';
import { useAuth } from './AuthProvider';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isNativeCapacitorApp } from '../utils/apiBase';

interface SidebarProps {
  currentView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  activeDownloadsCount: number;
  totalSavedMemoryMB: number;
  cpuUsage: number;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  currentView,
  onSelectView,
  activeDownloadsCount,
  totalSavedMemoryMB,
  cpuUsage,
  onCloseMobile,
}) => {
  const { user, openAccountModal } = useAuth();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isNativeAndroid = isNativeCapacitorApp();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [installSuccess, setInstallSuccess] = useState(false);

  const initials = (user?.displayName || user?.email || 'G').trim().charAt(0).toUpperCase();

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
        setInstallSuccess(true);
        if (installTimerRef.current) window.clearTimeout(installTimerRef.current);
        installTimerRef.current = window.setTimeout(() => setInstallSuccess(false), 3000);
      }
    } else if (isIOS) {
      setShowIOSGuide(true);
    } else {
      setShowAndroidGuide(true);
    }
  };

  const menuItems = [
    {
      id: 'dashboard' as ActiveView,
      label: 'لوحة التحكم الرئيسية',
      icon: LayoutDashboard,
      badge: null,
    },
    {
      id: 'search' as ActiveView,
      label: 'بحث الويب المباشر',
      icon: Search,
      badge: 'Google',
      badgeColor: 'text-[#2563EB] bg-[#EFF6FF] border-[#BFDBFE] dark:text-[#93C5FD] dark:bg-[#2563EB]/20 dark:border-[#3B82F6]/40',
    },
    {
      id: 'security' as ActiveView,
      label: 'الأمن وعزل العمليات',
      icon: ShieldAlert,
      badge: 'Shields',
      badgeColor: 'text-[#C2410C] bg-[#FFF7ED] border-[#FED7AA] dark:text-[#FDBA74] dark:bg-[#FB542B]/20 dark:border-[#FB542B]/40',
    },
    {
      id: 'privacy' as ActiveView,
      label: 'الخصوصية وإدارة الشبكة',
      icon: Globe2,
      badge: 'DoH نشط',
      badgeColor: 'text-[#047857] bg-[#ECFDF5] border-[#A7F3D0] dark:text-[#6EE7B7] dark:bg-[#059669]/20 dark:border-[#10B981]/40',
    },
    {
      id: 'performance' as ActiveView,
      label: 'الأداء وموارد النظام',
      icon: Activity,
      badge: `${totalSavedMemoryMB} MB`,
      badgeColor: 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A] dark:text-[#FCD34D] dark:bg-amber-500/20 dark:border-amber-500/40',
    },
    {
      id: 'downloads' as ActiveView,
      label: 'إدارة التحميلات',
      icon: Download,
      badge: activeDownloadsCount > 0 ? `${activeDownloadsCount} نشط` : 'مكتمل',
      badgeColor: 'text-[#047857] bg-[#ECFDF5] border-[#A7F3D0] dark:text-[#6EE7B7] dark:bg-[#059669]/20 dark:border-[#10B981]/40',
    },
    {
      id: 'ai' as ActiveView,
      label: 'مساعد Leo AI',
      icon: Sparkles,
      badge: 'AI',
      badgeColor: 'text-[#2563EB] bg-[#EFF6FF] border-[#BFDBFE] dark:text-[#93C5FD] dark:bg-[#2563EB]/20 dark:border-[#3B82F6]/40',
    },
    {
      id: 'browser' as ActiveView,
      label: 'تصفح الويب والمواقع',
      icon: Compass,
      badge: null,
    },
    {
      id: 'settings' as ActiveView,
      label: 'الإعدادات والمزامنة',
      icon: Settings,
      badge: null,
    },
  ];

  return (
    <>
      <aside className="w-64 h-full bg-[#FFFFFF] dark:bg-[#0B0F19] border-r lg:border-r-0 lg:border-l border-[#E2E8F0] dark:border-[#334155] flex flex-col justify-between select-none shrink-0">
        <div className="overflow-y-auto flex-1">
          {/* User Profile Card */}
          <div className="p-4 border-b border-[#E2E8F0] dark:border-[#334155] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={openAccountModal}
              className="flex items-center gap-3 min-w-0 flex-1 text-right hover:opacity-90 transition"
            >
              <div className="relative shrink-0">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || user.email || 'Google'}
                    className="w-10 h-10 rounded-full object-cover shadow-sm border border-[#E2E8F0] dark:border-[#334155]"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#2563EB] flex items-center justify-center text-white font-bold text-sm shadow-sm">
                    {user ? initials : <Mail className="w-4 h-4" />}
                  </div>
                )}
                <span
                  className={`absolute bottom-0 left-0 w-3 h-3 border-2 border-[#FFFFFF] dark:border-[#0B0F19] rounded-full ${
                    user ? 'bg-[#059669]' : 'bg-amber-400'
                  }`}
                />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-[14px] font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {user ? user.displayName || 'حساب Google' : 'تسجيل الدخول بـ Gmail'}
                </h2>
                <span
                  dir={user?.email ? 'ltr' : 'rtl'}
                  className="inline-block mt-0.5 text-[11px] font-medium px-2 py-0.5 bg-[#F8FAFC] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1] rounded-full border border-[#E2E8F0] dark:border-[#334155] truncate max-w-full"
                >
                  {user?.email || 'اختر جيميل الهاتف'}
                </span>
              </div>
            </button>
            {onCloseMobile && (
              <button
                onClick={onCloseMobile}
                className="lg:hidden p-1.5 text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F9] dark:hover:bg-[#1E293B] rounded-lg transition"
                aria-label="إغلاق القائمة"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Navigation List */}
          <nav className="p-2.5 space-y-1">
            {menuItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectView(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-[13px] transition-all border ${
                    isActive
                      ? 'bg-[#2563EB] text-white border-[#2563EB] font-bold shadow-xs'
                      : 'border-transparent text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B] font-medium'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-[#475569] dark:text-[#CBD5E1]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>

                  {item.badge && (
                    <span
                      className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-md border shrink-0 ${
                        isActive ? 'bg-white/20 text-white border-white/30' : item.badgeColor
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Integrated PWA Install Card (moved out of bottom bar for clean screen space) */}
          <div className="px-2.5 pb-2">
            {isNativeAndroid ? (
              <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] flex items-center gap-2.5 text-[12px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                <Smartphone className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>نسخة تطبيق أندرويد</span>
              </div>
            ) : isInstalled || installSuccess ? (
              <div className="p-3 rounded-xl bg-[#ECFDF5] dark:bg-[#059669]/20 border border-[#A7F3D0] dark:border-[#10B981]/40 flex items-center gap-2.5 text-[12px] font-bold text-[#047857] dark:text-[#6EE7B7]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>تم تثبيت التطبيق بنجاح</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="w-full p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#1E293B] hover:bg-[#EFF6FF] dark:hover:bg-[#334155] border border-[#E2E8F0] dark:border-[#334155] flex items-center justify-between gap-2 text-right transition"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold text-[#0F172A] dark:text-[#F8FAFC] truncate">
                      تثبيت WebNova (PWA)
                    </div>
                    <div className="text-[11px] text-[#475569] dark:text-[#CBD5E1] truncate">
                      تشغيل سريع كتطبيق مستقل
                    </div>
                  </div>
                </div>
              </button>
            )}
          </div>
        </div>

        {/* System Hardware & Resource Indicators */}
        <div className="p-3 m-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] space-y-2">
          <div className="flex items-center justify-between text-[12px]">
            <span className="flex items-center gap-1.5 text-[#475569] dark:text-[#CBD5E1] font-medium">
              <Cpu className="w-3.5 h-3.5 text-[#2563EB]" />
              حمولة المعالج:
            </span>
            <span className="font-mono text-[#047857] dark:text-[#34D399] font-bold">
              {cpuUsage}%
            </span>
          </div>

          <div className="w-full bg-[#E2E8F0] dark:bg-[#334155] h-1.5 rounded-full overflow-hidden">
            <div
              className="bg-[#059669] h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.min(cpuUsage * 10, 100)}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11.5px] pt-1.5 border-t border-[#E2E8F0] dark:border-[#334155]">
            <span className="flex items-center gap-1 text-[#475569] dark:text-[#CBD5E1] font-medium">
              <Zap className="w-3.5 h-3.5 text-[#FB542B]" />
              توفير الذاكرة:
            </span>
            <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC] font-bold">
              {totalSavedMemoryMB} MB
            </span>
          </div>
        </div>
      </aside>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] rounded-xl w-full max-w-sm p-5 shadow-lg text-right space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0] dark:border-[#334155]">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#2563EB]" />
                <h3 className="text-[15px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  تثبيت على iPhone / iPad
                </h3>
              </div>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="text-[#475569] dark:text-[#CBD5E1] hover:opacity-75"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-[13px] text-[#475569] dark:text-[#CBD5E1] space-y-2 list-decimal list-inside leading-relaxed">
              <li>اضغط على زر المشاركة (Share) في Safari.</li>
              <li>اختر «إضافة إلى الصفحة الرئيسية» (Add to Home Screen).</li>
              <li>اضغط «إضافة» للتثبيت كتطبيق مستقل.</li>
            </ol>
            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg text-[13px] font-bold transition"
            >
              فهمت
            </button>
          </div>
        </div>
      )}

      {/* Android / Desktop Install Guide Modal */}
      {showAndroidGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowAndroidGuide(false)}
        >
          <div
            className="bg-white dark:bg-[#1E293B] border border-[#E2E8F0] dark:border-[#334155] rounded-xl w-full max-w-sm p-5 shadow-lg text-right space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0] dark:border-[#334155]">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#059669]" />
                <h3 className="text-[15px] font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  تثبيت WebNova كتطبيق (PWA)
                </h3>
              </div>
              <button
                onClick={() => setShowAndroidGuide(false)}
                className="text-[#475569] dark:text-[#CBD5E1] hover:opacity-75"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ol className="text-[13px] text-[#475569] dark:text-[#CBD5E1] space-y-2 list-decimal list-inside leading-relaxed">
              <li>افتح الرابط في متصفح Chrome أو Brave أو Edge.</li>
              <li>اضغط على قائمة المتصفح (⋮) ثم اختر «تثبيت التطبيق».</li>
              <li>أو استخدم مشروع Capacitor 7 لبناء ملف APK لأندرويد.</li>
            </ol>
            <button
              onClick={() => setShowAndroidGuide(false)}
              className="w-full py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg text-[13px] font-bold transition"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
});

