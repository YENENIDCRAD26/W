import React, { useState } from 'react';
import {
  ShieldCheck,
  Lock,
  Columns,
  Activity,
  Cpu,
  Layers,
  CheckCircle2,
  Zap,
  Globe,
  Search,
  ChevronDown,
  ChevronUp,
  Sparkles,
  ExternalLink,
  BookOpen
} from 'lucide-react';
import { BrowserProcess } from '../types/browser';
import { ImeSafeInput } from './ImeSafeInput';

interface ArchitectureViewProps {
  processes: BrowserProcess[];
  onTriggerTabSleeping: () => void;
  onOpenSplitView: () => void;
  onRunSecurityAudit: () => void;
  onOpenTaskManager: () => void;
  onNavigate: (urlOrQuery: string) => void;
}

export const ArchitectureView: React.FC<ArchitectureViewProps> = ({
  processes,
  onTriggerTabSleeping,
  onOpenSplitView,
  onRunSecurityAudit,
  onOpenTaskManager,
  onNavigate,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [showStatusCard, setShowStatusCard] = useState(true);
  const [showToast, setShowToast] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  const browserProc = processes.find((p) => p.type === 'browser');

  const triggerToast = (msg: string) => {
    setToastMsg(msg);
    setShowToast(true);
    setTimeout(() => setShowToast(false), 3500);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const liveVal = (searchInputRef.current?.value ?? searchQuery).trim();
    if (liveVal) {
      onNavigate(liveVal);
    }
  };

  const shortcuts = [
    { label: 'جوجل', url: 'https://www.google.com/?hl=ar&safe=off', icon: '🌐', color: 'from-blue-600/20 to-sky-600/20 border-blue-500/40 text-blue-400' },
    { label: 'بحث Bing', url: 'https://www.bing.com', icon: '🔍', color: 'from-emerald-600/20 to-teal-600/20 border-emerald-500/40 text-emerald-400' },
    { label: 'ويكيبيديا', url: 'https://ar.wikipedia.org', icon: '📚', color: 'from-slate-700/30 to-slate-800/30 border-slate-600/40 text-slate-300' },
    { label: 'DuckDuckGo', url: 'https://duckduckgo.com', icon: '🦆', color: 'from-amber-600/20 to-orange-600/20 border-amber-500/40 text-amber-400' },
    { label: 'GitHub', url: 'https://github.com', icon: '💻', color: 'from-indigo-600/25 to-purple-600/25 border-indigo-500/40 text-indigo-300' },
    { label: 'أرشيف الإنترنت', url: 'https://archive.org', icon: '🏛️', color: 'from-cyan-600/20 to-blue-600/20 border-cyan-500/40 text-cyan-400' },
    { label: 'مترجم جوجل', url: 'https://translate.google.com/?sl=en&tl=ar', icon: '🔤', color: 'from-sky-600/20 to-indigo-600/20 border-sky-500/40 text-sky-300' },
    { label: 'لوحة التحكم', url: 'https://alaghalab.internal/dashboard', icon: '⚡', color: 'from-rose-600/20 to-pink-600/20 border-rose-500/40 text-rose-300' },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4 md:space-y-6 text-right select-none bg-[#090d16] text-slate-100">
      {/* Toast */}
      {showToast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-emerald-950/95 border border-emerald-500 text-emerald-200 px-4 py-2 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Header & Central Search Bar */}
      <div className="max-w-2xl mx-auto text-center space-y-3 pt-2">
        <div className="space-y-1">
          <h1 className="text-base sm:text-lg font-black text-slate-100 flex items-center justify-center gap-2">
            <span>Alaghalab Browser</span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-950 text-sky-400 border border-sky-800/50">أندرويد متطور</span>
          </h1>
          <p className="text-[11px] sm:text-xs text-slate-400">
            متصفح ويب سريع، آمن، متعدد العمليات مع جدار حماية محلي ومانع تتبع
          </p>
        </div>

        {/* Central Search Box */}
        <form onSubmit={handleSearchSubmit} className="relative shadow-2xl">
          <div className="flex items-center gap-2 bg-[#131b2e] border border-slate-700/80 focus-within:border-sky-500 rounded-2xl px-3 py-2.5 transition">
            <Search className="w-4 h-4 text-sky-400 shrink-0" />
            <ImeSafeInput
              inputRef={searchInputRef}
              type="text"
              value={searchQuery}
              onValueChange={(nextVal) => setSearchQuery(nextVal)}
              placeholder="ابحث في الويب أو أدخل رابطاً مباشراً..."
              className="bidi-safe flex-1 bg-transparent text-xs sm:text-sm opacity-100 text-slate-100 caret-sky-400 placeholder-slate-400 outline-none"
              dir="auto"
              lang="ar"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition shrink-0"
            >
              بحث سريع
            </button>
          </div>
        </form>
      </div>

      {/* Quick Shortcuts Grid (4x2 max) */}
      <div className="max-w-3xl mx-auto space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-sky-400" />
            <span>الاختصارات السريعة</span>
          </span>
          <span className="text-[10px] text-slate-500">وصول فوري للمواقع الشهيرة</span>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
          {shortcuts.map((item, idx) => (
            <button
              key={idx}
              onClick={() => onNavigate(item.url)}
              className={`flex flex-col items-center justify-center p-2.5 rounded-xl bg-gradient-to-b ${item.color} border hover:scale-105 active:scale-95 transition shadow-sm text-center group`}
              title={item.label}
            >
              <span className="text-lg mb-1">{item.icon}</span>
              <span className="text-[10px] font-medium text-slate-200 group-hover:text-white truncate w-full">
                {item.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Collapsible Engine & Task Status Card */}
      <div className="max-w-3xl mx-auto rounded-2xl bg-[#111827]/90 border border-slate-800 shadow-xl overflow-hidden">
        <div
          onClick={() => setShowStatusCard(!showStatusCard)}
          className="flex items-center justify-between p-3.5 bg-slate-900/80 border-b border-slate-800/80 cursor-pointer hover:bg-slate-850 transition"
        >
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400" />
            <h2 className="text-xs sm:text-sm font-bold text-slate-200">
              حالة المحرك والعمليات (Multi-Process & Gateway Status)
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-800/50">
              نشط (184 MB)
            </span>
            {showStatusCard ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </div>
        </div>

        {showStatusCard && (
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[11px]">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-slate-400 text-[10px]">عملية المتصفح</div>
                <div className="font-bold text-sky-300 font-mono mt-0.5">PID {browserProc?.pid || 1042}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-slate-400 text-[10px]">العزل الأمني</div>
                <div className="font-bold text-emerald-400 mt-0.5">Sandbox نشط</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-slate-400 text-[10px]">استعلامات DNS</div>
                <div className="font-bold text-cyan-300 font-mono mt-0.5">DoH تشفير تام</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-slate-400 text-[10px]">حظر الإعلانات</div>
                <div className="font-bold text-amber-400 mt-0.5">مفعل تلقائياً</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
              <div className="flex items-center gap-1.5 text-xs text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>البوابة المحلية تعمل بمهملات منخفضة (6 ثوانٍ) وسرعة استجابة فائقة</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    onRunSecurityAudit();
                    triggerToast('تم فحص سلامة العمليات وعزل النطاق بنجاح');
                  }}
                  className="px-3 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold transition"
                >
                  فحص الأمان
                </button>
                <button
                  onClick={() => {
                    onTriggerTabSleeping();
                    triggerToast('تم تنشيط وضع السكون وتحرير الذاكرة');
                  }}
                  className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold transition"
                >
                  تعليق الخاملة
                </button>
                <button
                  onClick={onOpenTaskManager}
                  className="px-3 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold transition flex items-center gap-1"
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>مدير المهام</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Features Summary */}
      <div className="max-w-3xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-slate-400">
        <div className="p-3 rounded-xl bg-[#111827]/60 border border-slate-800 flex items-center gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>حماية تامة من التتبع و البرمجيات الخبيثة</span>
        </div>
        <div className="p-3 rounded-xl bg-[#111827]/60 border border-slate-800 flex items-center gap-2.5">
          <Zap className="w-4 h-4 text-amber-400 shrink-0" />
          <span>تسريع عتادي WebGPU ومحرك بحث ذكي</span>
        </div>
        <div className="p-3 rounded-xl bg-[#111827]/60 border border-slate-800 flex items-center gap-2.5">
          <Columns className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>دعم العرض المنقسم ومساحات العمل المتعددة</span>
        </div>
      </div>
    </div>
  );
};
