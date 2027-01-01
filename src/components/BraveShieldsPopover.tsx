import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Shield,
  ShieldAlert,
  ShieldOff,
  Lock,
  Code2,
  Fingerprint,
  Cookie,
  X,
} from 'lucide-react';
import {
  BraveShieldsConfig,
  CookieBlockPolicy,
  TrackersBlockMode,
  computeShieldBlockedCount,
} from '../utils/braveSettings';

interface BraveShieldsPopoverProps {
  activeUrl: string;
  config: BraveShieldsConfig;
  onChange: (next: BraveShieldsConfig) => void;
  theme?: 'dark' | 'light';
}

export const BraveShieldsPopover: React.FC<BraveShieldsPopoverProps> = React.memo(({
  activeUrl,
  config,
  onChange,
  theme = 'light',
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const stats = useMemo(
    () => computeShieldBlockedCount(activeUrl, config),
    [activeUrl, config.trackersMode, config.blockScripts, config.blockFingerprinting, config.cookiePolicy]
  );
  const isShieldsActive = config.trackersMode !== 'disabled';
  const isLight = theme === 'light';

  const hostLabel = (() => {
    try {
      const h = new URL(activeUrl).hostname.replace(/^www\./, '');
      return h.includes('alaghalab.internal') ? 'webnova.browser' : h;
    } catch {
      return 'webnova.browser';
    }
  })();

  const setTrackers = (trackersMode: TrackersBlockMode) => onChange({ ...config, trackersMode });
  const setCookiePolicy = (cookiePolicy: CookieBlockPolicy) => onChange({ ...config, cookiePolicy });

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`دروع الحماية والخصوصية — ${stats.total} عناصر محظورة`}
        aria-label={`Brave Shields: ${stats.total} عناصر محظورة`}
        className={`relative h-8 px-2 inline-flex items-center gap-1 rounded-full border text-[11px] font-bold transition shrink-0 ${
          !isShieldsActive
            ? isLight
              ? 'bg-slate-100 text-slate-500 border-slate-300'
              : 'bg-slate-800/80 text-slate-400 border-slate-700'
            : open
            ? isLight
              ? 'bg-[#fff2eb] text-[#c2410c] border-[#fb923c]'
              : 'bg-orange-950/80 text-orange-300 border-orange-500/70'
            : isLight
            ? 'bg-orange-50 text-[#ea580c] border-orange-200 hover:bg-orange-100'
            : 'bg-orange-950/40 text-orange-300 border-orange-500/40 hover:bg-orange-950/70'
        }`}
      >
        {isShieldsActive ? (
          <Shield className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ShieldOff className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="font-mono tabular-nums text-[10.5px] leading-none">{stats.total}</span>
      </button>

      {open && (
        <div
          dir="rtl"
          className={`fixed sm:absolute top-12 sm:top-10 right-2 left-2 sm:left-auto sm:w-80 z-50 rounded-2xl border shadow-2xl p-3.5 space-y-3 text-right ${
            isLight
              ? 'bg-white border-sky-200 text-slate-900'
              : 'bg-[#0f172a] border-sky-500/40 text-slate-100'
          }`}
        >
          {/* Header */}
          <div className={`flex items-start justify-between gap-2 pb-2.5 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  isShieldsActive
                    ? 'bg-orange-500/15 text-orange-500'
                    : 'bg-slate-500/15 text-slate-400'
                }`}
              >
                {isShieldsActive ? <ShieldAlert className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-bold flex items-center gap-1.5">
                  <span>دروع الحماية (Shields)</span>
                </div>
                <p dir="ltr" className={`text-[11px] truncate text-right ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  {hostLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`p-1 rounded-lg transition ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-slate-800 text-slate-400'}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Blocked Stats */}
          <div className={`flex items-center justify-between px-3 py-2 rounded-xl ${isLight ? 'bg-slate-50' : 'bg-slate-900/90'}`}>
            <div>
              <span className="text-[11px] text-slate-400 block">إجمالي العناصر المحظورة</span>
              <span className={`text-lg font-extrabold font-mono tabular-nums ${isShieldsActive ? 'text-orange-500' : 'text-slate-400'}`}>
                {stats.total}
              </span>
            </div>
            <div className={`text-[10.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              <span>متتبعات وإعلانات: {stats.trackers}</span>
              <span className="block">كوكيز: {stats.cookies} · بصمة: {stats.fingerprints}</span>
            </div>
          </div>

          {/* 1. Trackers & Ads Blocking (3 levels) */}
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-bold">حظر المتتبعات والإعلانات (Trackers &amp; Ads)</div>
            <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${isLight ? 'bg-slate-100' : 'bg-slate-900'}`}>
              {([
                { id: 'aggressive', label: 'عدواني' },
                { id: 'standard', label: 'قياسي' },
                { id: 'disabled', label: 'معطّل' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTrackers(opt.id)}
                  className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
                    config.trackersMode === opt.id
                      ? opt.id === 'disabled'
                        ? 'bg-slate-600 text-white shadow-sm'
                        : 'bg-orange-500 text-white shadow-sm'
                      : isLight
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2-4. Toggles */}
          <div className="space-y-2 text-[11.5px]">
            <label className={`flex items-center justify-between gap-2 p-2 rounded-xl cursor-pointer ${isLight ? 'hover:bg-slate-50' : 'hover:bg-slate-800/60'}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <div>
                  <span className="font-semibold block leading-tight">الترقية إلى HTTPS</span>
                  <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>إجبار الاتصالات المشفّرة</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.httpsUpgrade}
                onChange={(e) => onChange({ ...config, httpsUpgrade: e.target.checked })}
                className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
              />
            </label>

            <label className={`flex items-center justify-between gap-2 p-2 rounded-xl cursor-pointer ${isLight ? 'hover:bg-slate-50' : 'hover:bg-slate-800/60'}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <div>
                  <span className="font-semibold block leading-tight">حظر النصوص البرمجية (Block Scripts)</span>
                  <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>تعطيل JS للصفحات الثقيلة</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.blockScripts}
                onChange={(e) => onChange({ ...config, blockScripts: e.target.checked })}
                className="w-4 h-4 accent-orange-500 cursor-pointer shrink-0"
              />
            </label>

            <label className={`flex items-center justify-between gap-2 p-2 rounded-xl cursor-pointer ${isLight ? 'hover:bg-slate-50' : 'hover:bg-slate-800/60'}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Fingerprint className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                <div>
                  <span className="font-semibold block leading-tight">حظر البصمة الرقمية</span>
                  <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>حماية هوية المتصفح</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.blockFingerprinting}
                onChange={(e) => onChange({ ...config, blockFingerprinting: e.target.checked })}
                className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
              />
            </label>
          </div>

          {/* 5. Cookie Blocking */}
          <div className="space-y-1.5 pt-1 border-t border-slate-200/20">
            <div className="text-[11.5px] font-bold flex items-center gap-1.5">
              <Cookie className="w-3.5 h-3.5 text-sky-500" />
              <span>حظر ملفات تعريف الارتباط (Cookies)</span>
            </div>
            <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${isLight ? 'bg-slate-100' : 'bg-slate-900'}`}>
              {([
                { id: 'cross_site', label: 'الطرف الثالث' },
                { id: 'all', label: 'حظر الكل' },
                { id: 'allow', label: 'السماح' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCookiePolicy(opt.id)}
                  className={`py-1.5 rounded-lg text-[10.5px] font-bold transition ${
                    config.cookiePolicy === opt.id
                      ? 'bg-sky-600 text-white shadow-sm'
                      : isLight
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

