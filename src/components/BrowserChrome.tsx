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
  Search,
  Menu,
  Leaf,
  ChevronUp,
  ChevronDown,
  Pin,
  PinOff,
} from 'lucide-react';
import { BrowserTab } from '../types/browser';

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
}

export const BrowserChrome: React.FC<BrowserChromeProps> = ({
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
}) => {
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const [urlInput, setUrlInput] = useState(
    searchDraft || activeTab?.searchQuery || activeTab?.url || 'https://www.google.com'
  );
  const [showTabsDropdown, setShowTabsDropdown] = useState(false);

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
    if (urlInput.trim()) {
      onNavigate(urlInput.trim());
    }
  };

  const isLight = theme === 'light';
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

  return (
    <header
      className={`relative z-30 select-none shrink-0 transition-all duration-200 ease-out ${
        isLight
          ? 'bg-white border-b border-[#e8eaed]'
          : 'bg-[#0f172a] border-b border-slate-800/80'
      }`}
    >
      {/* Collapsed Mini Strip — quick tap to restore toolbar */}
      {isCollapsed && (
        <div
          className={`h-6 px-2.5 flex items-center justify-between gap-2 text-[11px] ${
            isLight ? 'bg-[#f8f9fa] text-[#5f6368]' : 'bg-[#0b1222] text-slate-300'
          }`}
        >
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex items-center gap-1.5 min-w-0 hover:opacity-80 transition"
            title="إظهار شريط الأدوات"
          >
            <Lock className={`w-2.5 h-2.5 shrink-0 ${isLight ? 'text-[#1e8e3e]' : 'text-emerald-400'}`} />
            <span dir="ltr" className="truncate font-medium">
              {displayDomain}
            </span>
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold transition ${
              isLight
                ? 'bg-white border border-[#dadce0] text-[#1a73e8] hover:bg-[#e8f0fe]'
                : 'bg-slate-800 border border-slate-700 text-sky-300 hover:bg-slate-700'
            }`}
            title="إظهار شريط الأدوات العلوي"
          >
            <ChevronDown className="w-3 h-3" />
            <span>إظهار الشريط</span>
          </button>
        </div>
      )}

      {/* Unified Single-Row Top Toolbar (auto-collapsible on scroll) */}
      <div
        className={`flex items-center px-2 gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap transition-all duration-200 ease-out ${
          isCollapsed ? 'h-0 opacity-0 pointer-events-none overflow-hidden' : 'h-12 opacity-100'
        }`}
      >
        {/* Menu (Mobile/Tablet) */}
        {onToggleMobileMenu && (
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className="lg:hidden p-1.5 hover:bg-slate-800 rounded-lg text-slate-300 hover:text-white transition shrink-0"
            title="القائمة"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        {/* Always-visible Back button (mobile + desktop) with clear enabled/disabled state */}
        <button
          type="button"
          disabled={!canGoBack}
          onClick={() => onGoBack?.()}
          className={`h-8 w-8 inline-flex items-center justify-center rounded-full transition shrink-0 active:scale-95 disabled:opacity-30 disabled:pointer-events-none ${
            isLight
              ? 'text-[#111111] hover:bg-[#f1f3f4] active:bg-[#e8eaed] border border-transparent hover:border-[#dadce0]'
              : 'text-slate-100 hover:bg-slate-800 active:bg-slate-700 border border-transparent hover:border-slate-700'
          }`}
          title="تراجع"
          aria-label="تراجع إلى الصفحة السابقة"
        >
          <ArrowRight className="w-4 h-4" />
        </button>

        {/* Secondary Desktop Navigation Cluster */}
        <div className="hidden md:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canGoForward}
            onClick={() => onGoForward?.()}
            className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:pointer-events-none ${
              isLight ? 'text-[#444746] hover:bg-[#f1f3f4]' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
            title="تقدم"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(urlInput)}
            className="p-1.5 hover:bg-slate-800 rounded-lg transition text-slate-400 hover:text-white"
            title="إعادة تحميل"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('https://alaghalab.internal/dashboard')}
            className="p-1.5 hover:bg-slate-800 rounded-lg transition text-slate-400 hover:text-white"
            title="الرئيسية"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Compact Tabs Counter & Switcher (replaces bulky second tab row) */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowTabsDropdown((v) => !v)}
            className="h-7 px-2 rounded-lg border border-slate-700/70 bg-slate-800/70 hover:bg-slate-700/80 text-slate-200 text-[11px] font-bold flex items-center gap-1 transition"
            title="التبويبات المفتوحة"
          >
            <span className="font-mono min-w-[14px] text-center">{tabs.length}</span>
          </button>
          {showTabsDropdown && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowTabsDropdown(false)}
              />
              <div className="fixed sm:absolute top-11 sm:top-9 right-2 left-2 sm:left-auto sm:w-72 z-50 rounded-xl bg-[#0f172a] border border-slate-700 shadow-2xl p-1.5 space-y-1 max-h-72 overflow-y-auto">
                <div className="flex items-center justify-between px-2 py-1 border-b border-slate-800">
                  <span className="text-[11px] font-bold text-slate-300">
                    التبويبات ({tabs.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onNewTab();
                      setShowTabsDropdown(false);
                    }}
                    className="px-2 py-0.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[10.5px] font-bold flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>جديد</span>
                  </button>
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
                      className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-[11.5px] cursor-pointer transition ${
                        isActive
                          ? 'bg-sky-600/20 text-sky-300 border border-sky-500/40 font-semibold'
                          : 'text-slate-300 hover:bg-slate-800/80'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          tab.isSleeping ? 'bg-amber-400' : 'bg-sky-400'
                        }`}
                      />
                      <span className="truncate flex-1 text-right">{tab.title}</span>
                      {tabs.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCloseTab(tab.id);
                          }}
                          className="p-0.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400"
                          title="إغلاق"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Omnibox / Smart Search Bar */}
        <form onSubmit={handleUrlSubmit} className="flex-1 min-w-[130px] max-w-2xl">
          <div
            className={`h-9 flex items-center gap-1.5 rounded-full px-2.5 transition focus-within:ring-2 ${
              isLight
                ? 'bg-[#edf1f5] border border-transparent focus-within:bg-white focus-within:border-[#dadce0] focus-within:ring-[#1a73e8]/25'
                : 'bg-[#1e293b]/90 border border-slate-700/70 focus-within:ring-sky-500/50'
            }`}
          >
            <button
              type="button"
              onClick={onOpenSecurityModal}
              className={`p-0.5 rounded shrink-0 ${
                isLight ? 'text-[#5f6368] hover:text-[#1e8e3e]' : 'text-emerald-400 hover:text-emerald-300'
              }`}
              title="فحص الأمان وعزل العمليات"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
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
              className={`flex-1 min-w-0 bg-transparent text-[13px] opacity-100 outline-none px-1 text-right cursor-pointer ${
                isLight
                  ? 'text-[#111111] caret-[#1a73e8] placeholder-[#6B7280]'
                  : 'text-slate-100 caret-sky-400 placeholder-slate-400'
              }`}
              dir="auto"
              autoComplete="off"
              spellCheck={false}
              placeholder="ابحث أو اكتب رابطاً..."
              readOnly={Boolean(onOpenSearchOverlay)}
            />
            <button
              type="submit"
              className={`h-6 px-2 rounded-full text-[10px] font-bold flex items-center gap-1 shrink-0 transition ${
                isLight
                  ? 'bg-[#1a73e8] hover:bg-[#1765cc] text-white'
                  : 'bg-sky-600 hover:bg-sky-500 text-white'
              }`}
              title="بحث"
            >
              <Search className="w-3 h-3" />
            </button>
          </div>
        </form>

        {/* Action Buttons Cluster — all in ONE clean line */}
        <div className="flex items-center gap-1 shrink-0">
          {/* New Tab (desktop quick add) */}
          <button
            type="button"
            onClick={onNewTab}
            className="hidden sm:inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800/70 hover:bg-slate-700 text-slate-200 transition shrink-0"
            title="تبويب جديد"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {/* VPN Tunnel */}
          {onOpenVpnModal && (
            <button
              type="button"
              onClick={onOpenVpnModal}
              title={vpnEnabled ? 'VPN مشفر مفعّل' : 'تفعيل VPN'}
              className={`h-7 px-1.5 sm:px-2 rounded-lg border text-[10px] font-bold inline-flex items-center gap-1 transition shrink-0 ${
                vpnEnabled
                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-600/60 hover:bg-emerald-900/70'
                  : 'bg-slate-800/80 text-slate-400 border-slate-700/70 hover:text-slate-200'
              }`}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              <span className="font-mono">VPN</span>
            </button>
          )}

          {/* Data Saver Mode Toggle */}
          {onToggleDataSaver && (
            <button
              type="button"
              onClick={onToggleDataSaver}
              title={
                dataSaverEnabled
                  ? 'وضع توفير البيانات: مفعّل (اضغط لإيقافه)'
                  : 'تفعيل وضع توفير البيانات لتقليل استهلاك الإنترنت'
              }
              className={`h-7 px-1.5 sm:px-2 rounded-lg border text-[10px] font-bold inline-flex items-center gap-1 transition shrink-0 ${
                dataSaverEnabled
                  ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                  : 'bg-slate-800/80 text-slate-300 border-slate-700/70 hover:bg-slate-700'
              }`}
            >
              <Leaf className="w-3 h-3 shrink-0" />
              <span className="hidden xl:inline">توفير</span>
            </button>
          )}

          {/* Day / Night Theme Toggle */}
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              title={isLight ? 'التبديل إلى الوضع الليلي' : 'التبديل إلى الوضع النهاري'}
              className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center transition shrink-0 ${
                isLight
                  ? 'bg-amber-100 text-amber-700 border-amber-300 hover:bg-amber-200'
                  : 'bg-slate-800/80 text-amber-300 border-slate-700/70 hover:bg-slate-700'
              }`}
            >
              {isLight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Reader Mode (desktop) */}
          <button
            type="button"
            onClick={onToggleReaderMode}
            className={`hidden xl:inline-flex h-7 w-7 items-center justify-center rounded-lg border transition shrink-0 ${
              isReaderMode
                ? 'bg-amber-950/60 text-amber-400 border-amber-700/60'
                : 'bg-slate-800/80 text-slate-300 border-slate-700/70 hover:bg-slate-700'
            }`}
            title="وضع القراءة"
          >
            <BookOpen className="w-3.5 h-3.5" />
          </button>

          {/* Split View */}
          <button
            type="button"
            onClick={onToggleSplitView}
            className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center transition shrink-0 ${
              isSplitView
                ? 'bg-sky-950/80 text-sky-400 border-sky-700/60'
                : 'bg-slate-800/80 text-slate-300 border-slate-700/70 hover:bg-slate-700'
            }`}
            title="العرض المنقسم"
          >
            <Columns className="w-3.5 h-3.5" />
          </button>

          {/* Task Manager (desktop) */}
          <button
            type="button"
            onClick={onOpenTaskManager}
            className="hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800/80 hover:bg-slate-700 text-cyan-400 transition shrink-0"
            title="مدير العمليات"
          >
            <Cpu className="w-3.5 h-3.5" />
          </button>

          {/* Downloads Drawer (desktop) */}
          <button
            type="button"
            onClick={onToggleDownloads}
            className={`hidden lg:inline-flex relative h-7 w-7 items-center justify-center rounded-lg border transition shrink-0 ${
              showDownloads
                ? 'bg-emerald-950/80 text-emerald-400 border-emerald-700/60'
                : 'bg-slate-800/80 text-slate-300 border-slate-700/70 hover:bg-slate-700'
            }`}
            title="مدير التحميلات"
          >
            <Download className="w-3.5 h-3.5" />
            {activeDownloadsCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-emerald-500 text-black text-[9px] font-bold px-1 rounded-full leading-tight">
                {activeDownloadsCount}
              </span>
            )}
          </button>

          {/* AI Assistant (desktop) */}
          <button
            type="button"
            onClick={onToggleAI}
            className={`hidden lg:inline-flex h-7 px-2 items-center gap-1 rounded-lg border text-[11px] font-bold transition shrink-0 ${
              showAI
                ? 'bg-gradient-to-r from-sky-600 to-indigo-600 text-white border-transparent'
                : 'bg-indigo-950/60 text-indigo-300 border-indigo-800/60 hover:bg-indigo-900/60'
            }`}
            title="مساعد الذكاء الاصطناعي"
          >
            <Sparkles className="w-3 h-3 text-amber-300" />
            <span className="hidden xl:inline">المساعد</span>
          </button>

          {/* Pin Toolbar Toggle */}
          {onTogglePin && (
            <button
              type="button"
              onClick={onTogglePin}
              className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center transition shrink-0 ${
                isToolbarPinned
                  ? isLight
                    ? 'bg-[#e8f0fe] text-[#1a73e8] border-[#1a73e8]/40'
                    : 'bg-sky-950/80 text-sky-400 border-sky-700/60'
                  : 'bg-slate-800/80 text-slate-300 border-slate-700/70 hover:bg-slate-700'
              }`}
              title={isToolbarPinned ? 'إلغاء تثبيت الشريط (يختفي تلقائياً عند التمرير)' : 'تثبيت الشريط العلوي'}
            >
              {isToolbarPinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Hide Toolbar Button */}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="h-7 w-7 rounded-lg border border-slate-700/70 bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white inline-flex items-center justify-center transition shrink-0"
              title="إخفاء شريط الأدوات العلوي"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Settings */}
          <button
            type="button"
            onClick={onToggleSettings}
            className="h-7 w-7 rounded-lg border border-slate-700/70 bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white inline-flex items-center justify-center transition shrink-0"
            title="إعدادات المتصفح"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
