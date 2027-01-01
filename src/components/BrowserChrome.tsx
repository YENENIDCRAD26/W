import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  Lock,
  ShieldCheck,
  BookOpen,
  Columns,
  Cpu,
  Download,
  Sparkles,
  Settings,
  Plus,
  X,
  Moon,
  Sun,
  Menu,
  Leaf,
  ChevronUp,
  ChevronDown,
  Pin,
  PinOff,
  EyeOff,
  MoreVertical,
} from 'lucide-react';
import { BrowserTab } from '../types/browser';
import { BraveShieldsPopover } from './BraveShieldsPopover';
import {
  BraveShieldsConfig,
  DEFAULT_SHIELDS_CONFIG,
  UNIFIED_SEARCH_ENGINES,
  getUnifiedSearchEngine,
} from '../utils/braveSettings';
import { ImeSafeInput } from './ImeSafeInput';

interface BrowserChromeProps {
  tabs: BrowserTab[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onNavigate: (urlOrQuery: string) => void;
  isSplitView: boolean;
  onToggleSplitView: () => void;
  isReaderMode: boolean;
  onToggleReaderMode: () => void;
  onOpenTaskManager: () => void;
  onOpenSecurityModal: () => void;
  onToggleDownloads: () => void;
  onToggleAI: () => void;
  onToggleSettings: () => void;
  onToggleMobileMenu?: () => void;
  onOpenSearchOverlay?: () => void;
  showDownloads: boolean;
  showAI: boolean;
  activeDownloadsCount: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  vpnEnabled?: boolean;
  onOpenVpnModal?: () => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  dataSaverEnabled?: boolean;
  onToggleDataSaver?: () => void;
  isCollapsed?: boolean;
  isToolbarPinned?: boolean;
  onToggleCollapse?: () => void;
  onTogglePin?: () => void;
  searchDraft?: string;
  shieldsConfig?: BraveShieldsConfig;
  onChangeShields?: (next: BraveShieldsConfig) => void;
  isPrivateMode?: boolean;
  onNewPrivateTab?: () => void;
  defaultSearchEngine?: string;
  onChangeSearchEngine?: (engineId: string) => void;
  onSearchWithEngine?: (engineId: string, query: string) => void;
}

export const BrowserChrome: React.FC<BrowserChromeProps> = React.memo(({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onNavigate,
  isSplitView,
  onToggleSplitView,
  isReaderMode,
  onToggleReaderMode,
  onOpenTaskManager,
  onOpenSecurityModal,
  onToggleDownloads,
  onToggleAI,
  onToggleSettings,
  onToggleMobileMenu,
  onOpenSearchOverlay,
  showDownloads,
  showAI,
  activeDownloadsCount,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  vpnEnabled = true,
  onOpenVpnModal,
  theme = 'light',
  onToggleTheme,
  dataSaverEnabled = false,
  onToggleDataSaver,
  isCollapsed = false,
  isToolbarPinned = false,
  onToggleCollapse,
  onTogglePin,
  searchDraft = '',
  shieldsConfig = DEFAULT_SHIELDS_CONFIG,
  onChangeShields,
  isPrivateMode = false,
  onNewPrivateTab,
  defaultSearchEngine = 'google',
  onChangeSearchEngine,
  onSearchWithEngine,
}) => {
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const [urlInput, setUrlInput] = useState(
    searchDraft || activeTab?.searchQuery || activeTab?.url || 'https://www.google.com'
  );
  const [showTabsDropdown, setShowTabsDropdown] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showEngineMenu, setShowEngineMenu] = useState(false);
  const omniboxInputRef = React.useRef<HTMLInputElement>(null);
  const activeEngine = getUnifiedSearchEngine(defaultSearchEngine);

  React.useEffect(() => {
    if (searchDraft) {
      setUrlInput(searchDraft);
      return;
    }
    if (activeTab) {
      setUrlInput(
        activeTab.tabType === 'search' && activeTab.searchQuery
          ? activeTab.searchQuery
          : activeTab.url
      );
    }
  }, [activeTabId, activeTab?.url, activeTab?.searchQuery, activeTab?.tabType, searchDraft]);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const liveVal = (omniboxInputRef.current?.value ?? urlInput).trim();
    if (liveVal) {
      onNavigate(liveVal);
    }
  };

  const isLight = theme === 'light' && !isPrivateMode;
  const displayDomain = (() => {
    try {
      const raw = activeTab?.searchQuery || activeTab?.url || 'google.com';
      if (raw.includes('alaghalab.internal')) return 'google.com';
      if (/^https?:\/\//i.test(raw)) return new URL(raw).hostname.replace(/^www\./, '');
      return raw;
    } catch {
      return 'google.com';
    }
  })();

  const surfaceBtnCls = isLight
    ? 'bg-[#F8FAFC] hover:bg-[#F1F5F9] border-[#E2E8F0] text-[#0F172A]'
    : 'bg-[#1E293B] hover:bg-[#334155] border-[#334155] text-[#F8FAFC]';

  const menuItemCls = isLight
    ? 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] transition text-right'
    : 'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[#F8FAFC] hover:bg-[#334155] transition text-right';

  const popoverCls = isLight
    ? 'bg-[#FFFFFF] border border-[#E2E8F0] text-[#0F172A] shadow-lg rounded-xl'
    : 'bg-[#1E293B] border border-[#334155] text-[#F8FAFC] shadow-lg rounded-xl';

  return (
    <header
      className={`relative z-30 select-none shrink-0 transition-all duration-200 ease-out border-b ${
        isPrivateMode
          ? 'bg-[#1a102e] border-violet-500/40'
          : isLight
          ? 'bg-[#FFFFFF] border-[#E2E8F0]'
          : 'bg-[#0B0F19] border-[#334155]'
      }`}
    >
      {/* Collapsed Mini Strip */}
      {isCollapsed && (
        <div
          className={`h-7 px-3 flex items-center justify-between gap-2 text-[12px] ${
            isLight ? 'bg-[#F8FAFC] text-[#475569]' : 'bg-[#0B0F19] text-[#CBD5E1]'
          }`}
        >
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex items-center gap-1.5 min-w-0 hover:opacity-80 transition"
            title="إظهار شريط الأدوات"
          >
            <Lock className="w-3 h-3 shrink-0 text-[#059669]" />
            <span dir="ltr" className="truncate font-medium">
              {displayDomain}
            </span>
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition ${
              isLight
                ? 'bg-white border-[#E2E8F0] text-[#2563EB] hover:bg-[#EFF6FF]'
                : 'bg-[#1E293B] border-[#334155] text-[#60A5FA] hover:bg-[#334155]'
            }`}
          >
            <ChevronDown className="w-3 h-3" />
            <span>إظهار الشريط</span>
          </button>
        </div>
      )}

      {/* Clean, Uncluttered Single-Row Top Toolbar */}
      <div
        className={`flex items-center px-2.5 sm:px-3 gap-2 transition-all duration-200 ease-out ${
          isCollapsed ? 'h-0 opacity-0 pointer-events-none overflow-hidden' : 'h-14 opacity-100'
        }`}
      >
        {/* Mobile Menu Button */}
        {onToggleMobileMenu && (
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className={`lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg border transition shrink-0 ${surfaceBtnCls}`}
            title="القائمة"
            aria-label="فتح القائمة الجانبية"
          >
            <Menu className="w-4.5 h-4.5" />
          </button>
        )}

        {/* Back button */}
        <button
          type="button"
          disabled={!canGoBack}
          onClick={() => onGoBack?.()}
          className={`hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-lg border transition shrink-0 disabled:opacity-35 disabled:pointer-events-none ${surfaceBtnCls}`}
          title="تراجع"
          aria-label="تراجع"
        >
          <ArrowRight className="w-4 h-4" />
        </button>

        {/* Primary Wide Omnibox (rounded-full) with inline Search Engine Logo Dropdown + bidi-safe input */}
        <form onSubmit={handleUrlSubmit} className="relative flex-1 min-w-0">
          <div
            className={`h-10 flex items-center gap-1.5 rounded-full px-2 border transition focus-within:ring-2 ${
              isLight
                ? 'bg-[#F8FAFC] border-[#E2E8F0] focus-within:bg-[#FFFFFF] focus-within:border-[#2563EB] focus-within:ring-[#2563EB]/20'
                : 'bg-[#1E293B] border-[#334155] focus-within:border-[#3B82F6] focus-within:ring-[#3B82F6]/25'
            }`}
          >
            {/* Active Search Engine Selector Badge */}
            <button
              type="button"
              onClick={() => {
                setShowMoreMenu(false);
                setShowTabsDropdown(false);
                setShowEngineMenu((v) => !v);
              }}
              className="h-7 min-w-[28px] px-1.5 rounded-full text-white text-[11px] font-extrabold inline-flex items-center justify-center shrink-0 transition hover:opacity-90 shadow-xs"
              style={{ backgroundColor: activeEngine.badgeBg }}
              title={`محرك البحث النشط: ${activeEngine.labelAr} (اضغط للتبديل)`}
              aria-label={`محرك البحث النشط: ${activeEngine.labelAr}`}
            >
              {activeEngine.shortMark}
            </button>

            <button
              type="button"
              onClick={onOpenSecurityModal}
              className="p-0.5 rounded-full shrink-0 text-[#059669] hover:bg-[#059669]/10 transition hidden xs:inline-flex"
              title="فحص الأمان وعزل العمليات (HTTPS)"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
            <ImeSafeInput
              inputRef={omniboxInputRef}
              type="text"
              value={urlInput}
              onValueChange={(nextVal) => setUrlInput(nextVal)}
              onFocus={(e) => {
                if (onOpenSearchOverlay) {
                  e.currentTarget.blur();
                  onOpenSearchOverlay();
                } else {
                  e.currentTarget.select();
                }
              }}
              onClick={() => {
                if (onOpenSearchOverlay) onOpenSearchOverlay();
              }}
              className={`bidi-safe flex-1 min-w-0 bg-transparent text-[14px] font-normal outline-none px-1 cursor-pointer ${
                isLight
                  ? 'text-[#0F172A] caret-[#2563EB] placeholder-[#64748B]'
                  : 'text-[#F8FAFC] caret-[#60A5FA] placeholder-[#94A3B8]'
              }`}
              dir="auto"
              lang="ar"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={`ابحث في \u2066${activeEngine.labelAr}\u2069 أو اكتب رابطاً...`}
              readOnly={Boolean(onOpenSearchOverlay)}
            />
            <button
              type="submit"
              onClick={(e) => {
                if (onOpenSearchOverlay) return;
                e.preventDefault();
                const liveVal = (omniboxInputRef.current?.value ?? urlInput).trim();
                onNavigate(liveVal || activeTab?.url || '');
              }}
              className={`h-7 w-7 rounded-full inline-flex items-center justify-center shrink-0 transition ${
                isLight
                  ? 'text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                  : 'text-[#CBD5E1] hover:bg-[#334155] hover:text-[#F8FAFC]'
              }`}
              title="تحديث أو انتقال"
              aria-label="تحديث"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Search Engine Switcher Dropdown */}
          {showEngineMenu && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowEngineMenu(false)}
              />
              <div
                className={`absolute top-12 right-0 w-60 z-50 p-2 space-y-1 ${popoverCls}`}
              >
                <div
                  className={`px-2.5 py-1.5 text-[11.5px] font-bold border-b mb-1 ${
                    isLight ? 'text-[#475569] border-[#E2E8F0]' : 'text-[#CBD5E1] border-[#334155]'
                  }`}
                >
                  اختر محرك البحث المباشر
                </div>
                {UNIFIED_SEARCH_ENGINES.map((eng) => {
                  const selected = eng.id === activeEngine.id;
                  return (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => {
                        onChangeSearchEngine?.(eng.id);
                        setShowEngineMenu(false);
                        const trimmed = urlInput.trim();
                        const isQueryText =
                          trimmed &&
                          !/^https?:\/\//i.test(trimmed) &&
                          !trimmed.includes('alaghalab.internal');
                        if (onSearchWithEngine) {
                          onSearchWithEngine(eng.id, isQueryText ? trimmed : '');
                        } else if (isQueryText) {
                          onNavigate(trimmed);
                        }
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition border ${
                        selected
                          ? isLight
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#2563EB] font-bold'
                            : 'bg-[#2563EB]/20 border-[#3B82F6]/50 text-[#93C5FD] font-bold'
                          : isLight
                          ? 'border-transparent text-[#0F172A] hover:bg-[#F1F5F9] font-medium'
                          : 'border-transparent text-[#F8FAFC] hover:bg-[#334155] font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className="w-6 h-6 rounded-md text-white text-[10.5px] font-extrabold inline-flex items-center justify-center shrink-0"
                          style={{ backgroundColor: eng.badgeBg }}
                        >
                          {eng.shortMark}
                        </span>
                        <span>{eng.labelAr}</span>
                      </span>
                      {selected && (
                        <span className="text-[11px] font-bold">✓</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </form>

        {/* Core Controls Beside Omnibox: Shields + VPN + Tabs Counter + More (⋮) */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Shields */}
          {onChangeShields && (
            <BraveShieldsPopover
              activeUrl={activeTab?.url || 'https://webnova.browser'}
              config={shieldsConfig}
              onChange={onChangeShields}
              theme={isPrivateMode ? 'dark' : theme}
            />
          )}

          {/* VPN */}
          {onOpenVpnModal && (
            <button
              type="button"
              onClick={onOpenVpnModal}
              title={vpnEnabled ? 'VPN مشفر مفعّل' : 'تفعيل VPN'}
              className={`h-9 px-2.5 rounded-lg border text-[12px] font-bold inline-flex items-center gap-1 transition shrink-0 ${
                vpnEnabled
                  ? 'bg-[#059669] border-[#047857] text-white hover:bg-[#047857]'
                  : surfaceBtnCls
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono hidden sm:inline">VPN</span>
            </button>
          )}

          {/* Tabs Counter & Switcher */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowMoreMenu(false);
                setShowTabsDropdown((v) => !v);
              }}
              className={`h-9 min-w-[36px] px-2 rounded-lg border text-[12px] font-bold inline-flex items-center justify-center transition ${surfaceBtnCls}`}
              title="التبويبات المفتوحة"
              aria-label={`التبويبات المفتوحة: ${tabs.length}`}
            >
              <span className="font-mono">{tabs.length}</span>
            </button>
            {showTabsDropdown && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowTabsDropdown(false)}
                />
                <div
                  className={`fixed sm:absolute top-14 sm:top-11 left-2 right-2 sm:right-auto sm:left-0 sm:w-72 z-50 p-2 space-y-1.5 max-h-80 overflow-y-auto ${popoverCls}`}
                >
                  <div
                    className={`flex items-center justify-between px-2 pb-2 border-b gap-1 ${
                      isLight ? 'border-[#E2E8F0]' : 'border-[#334155]'
                    }`}
                  >
                    <span className="text-[13px] font-bold">التبويبات ({tabs.length})</span>
                    <div className="flex items-center gap-1.5">
                      {onNewPrivateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            onNewPrivateTab();
                            setShowTabsDropdown(false);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[12px] font-semibold flex items-center gap-1 transition"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>خاصة</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onNewTab();
                          setShowTabsDropdown(false);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[12px] font-semibold flex items-center gap-1 transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>جديد</span>
                      </button>
                    </div>
                  </div>
                  {tabs.map((tab) => {
                    const isActive = tab.id === activeTabId;
                    return (
                      <div
                        key={tab.id}
                        onClick={() => {
                          onSelectTab(tab.id);
                          setShowTabsDropdown(false);
                        }}
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] cursor-pointer transition border ${
                          isActive
                            ? isLight
                              ? 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE] font-bold'
                              : 'bg-[#2563EB]/20 text-[#93C5FD] border-[#3B82F6]/50 font-bold'
                            : isLight
                            ? 'border-transparent text-[#0F172A] hover:bg-[#F1F5F9]'
                            : 'border-transparent text-[#F8FAFC] hover:bg-[#334155]'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            tab.isPrivate
                              ? 'bg-violet-500'
                              : tab.isSleeping
                              ? 'bg-amber-400'
                              : 'bg-[#2563EB]'
                          }`}
                        />
                        <span className="bidi-safe truncate flex-1">{tab.title}</span>
                        {tabs.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCloseTab(tab.id);
                            }}
                            className="p-1 rounded-lg hover:bg-rose-500/15 text-[#64748B] hover:text-rose-500 transition"
                            title="إغلاق التبويب"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* More / Page Tools Menu (⋮) */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowTabsDropdown(false);
                setShowMoreMenu((v) => !v);
              }}
              className={`h-9 w-9 rounded-lg border inline-flex items-center justify-center transition ${surfaceBtnCls}`}
              title="المزيد وأدوات الصفحة"
              aria-label="المزيد وأدوات الصفحة"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {showMoreMenu && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowMoreMenu(false)}
                />
                <div
                  className={`fixed sm:absolute top-14 sm:top-11 left-2 sm:left-0 w-[calc(100vw-16px)] sm:w-64 z-50 p-2 space-y-1 max-h-[78vh] overflow-y-auto ${popoverCls}`}
                >
                  <div
                    className={`px-3 py-1.5 text-[12px] font-bold border-b mb-1 ${
                      isLight
                        ? 'text-[#475569] border-[#E2E8F0]'
                        : 'text-[#CBD5E1] border-[#334155]'
                    }`}
                  >
                    أدوات الصفحة والمزيد
                  </div>

                  {/* Navigation row inside menu */}
                  <div className="grid grid-cols-3 gap-1.5 px-1 pb-1.5">
                    <button
                      type="button"
                      disabled={!canGoBack}
                      onClick={() => {
                        onGoBack?.();
                        setShowMoreMenu(false);
                      }}
                      className={`py-2 rounded-lg border flex flex-col items-center gap-0.5 text-[11px] font-medium disabled:opacity-35 transition ${surfaceBtnCls}`}
                    >
                      <ArrowRight className="w-4 h-4" />
                      <span>تراجع</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canGoForward}
                      onClick={() => {
                        onGoForward?.();
                        setShowMoreMenu(false);
                      }}
                      className={`py-2 rounded-lg border flex flex-col items-center gap-0.5 text-[11px] font-medium disabled:opacity-35 transition ${surfaceBtnCls}`}
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>تقدم</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigate('https://alaghalab.internal/dashboard');
                        setShowMoreMenu(false);
                      }}
                      className={`py-2 rounded-lg border flex flex-col items-center gap-0.5 text-[11px] font-medium transition ${surfaceBtnCls}`}
                    >
                      <Home className="w-4 h-4" />
                      <span>الرئيسية</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onToggleReaderMode();
                      setShowMoreMenu(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="flex items-center gap-2.5">
                      <BookOpen className="w-4 h-4 text-[#FB542B]" />
                      <span>وضع القراءة السريعة (Speedreader)</span>
                    </span>
                    {isReaderMode && (
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#FB542B]/15 text-[#FB542B]">
                        مفعّل
                      </span>
                    )}
                  </button>

                  {onToggleTheme && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleTheme();
                        setShowMoreMenu(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2.5">
                        {isLight ? (
                          <Moon className="w-4 h-4 text-[#2563EB]" />
                        ) : (
                          <Sun className="w-4 h-4 text-amber-400" />
                        )}
                        <span>{isLight ? 'تفعيل الوضع الليلي' : 'تفعيل الوضع النهاري'}</span>
                      </span>
                    </button>
                  )}

                  {onToggleDataSaver && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleDataSaver();
                        setShowMoreMenu(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2.5">
                        <Leaf className="w-4 h-4 text-[#059669]" />
                        <span>توفير البيانات ومنع التتبع</span>
                      </span>
                      {dataSaverEnabled && (
                        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#059669]/15 text-[#059669]">
                          نشط
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onToggleSplitView();
                      setShowMoreMenu(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="flex items-center gap-2.5">
                      <Columns className="w-4 h-4 text-[#2563EB]" />
                      <span>العرض المنقسم (Split View)</span>
                    </span>
                    {isSplitView && (
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#2563EB]/15 text-[#2563EB]">
                        نشط
                      </span>
                    )}
                  </button>

                  {onNewPrivateTab && (
                    <button
                      type="button"
                      onClick={() => {
                        onNewPrivateTab();
                        setShowMoreMenu(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2.5">
                        <EyeOff className="w-4 h-4 text-violet-500" />
                        <span>نافذة خاصة (Private Window)</span>
                      </span>
                    </button>
                  )}

                  <div
                    className={`my-1 border-t ${
                      isLight ? 'border-[#E2E8F0]' : 'border-[#334155]'
                    }`}
                  />

                  <button
                    type="button"
                    onClick={() => {
                      onToggleDownloads();
                      setShowMoreMenu(false);
                    }}
                    className={`hidden lg:flex ${menuItemCls}`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Download className="w-4 h-4 text-[#059669]" />
                      <span>مدير التحميلات</span>
                    </span>
                    {activeDownloadsCount > 0 ? (
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#059669] text-white">
                        {activeDownloadsCount}
                      </span>
                    ) : showDownloads ? (
                      <span className="text-[11px] text-[#475569]">مفتوح</span>
                    ) : null}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onToggleAI();
                      setShowMoreMenu(false);
                    }}
                    className={`hidden lg:flex ${menuItemCls}`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 text-[#2563EB]" />
                      <span>مساعد Leo AI</span>
                    </span>
                    {showAI && (
                      <span className="text-[11px] text-[#2563EB] font-semibold">مفتوح</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onOpenTaskManager();
                      setShowMoreMenu(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="flex items-center gap-2.5">
                      <Cpu className="w-4 h-4 text-cyan-500" />
                      <span>مدير العمليات والموارد</span>
                    </span>
                  </button>

                  {onTogglePin && (
                    <button
                      type="button"
                      onClick={() => {
                        onTogglePin();
                        setShowMoreMenu(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2.5">
                        {isToolbarPinned ? (
                          <Pin className="w-4 h-4 text-[#2563EB]" />
                        ) : (
                          <PinOff className="w-4 h-4 text-[#64748B]" />
                        )}
                        <span>{isToolbarPinned ? 'إلغاء تثبيت الشريط العلوي' : 'تثبيت الشريط العلوي'}</span>
                      </span>
                    </button>
                  )}

                  {onToggleCollapse && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleCollapse();
                        setShowMoreMenu(false);
                      }}
                      className={menuItemCls}
                    >
                      <span className="flex items-center gap-2.5">
                        <ChevronUp className="w-4 h-4 text-[#64748B]" />
                        <span>إخفاء الشريط مؤقتاً</span>
                      </span>
                    </button>
                  )}

                  <div
                    className={`my-1 border-t ${
                      isLight ? 'border-[#E2E8F0]' : 'border-[#334155]'
                    }`}
                  />

                  <button
                    type="button"
                    onClick={() => {
                      onToggleSettings();
                      setShowMoreMenu(false);
                    }}
                    className={menuItemCls}
                  >
                    <span className="flex items-center gap-2.5">
                      <Settings className="w-4 h-4 text-[#2563EB]" />
                      <span>إعدادات المتصفح</span>
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
});

