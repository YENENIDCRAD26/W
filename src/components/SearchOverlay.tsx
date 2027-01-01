import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  ArrowRight,
  ArrowUpLeft,
  Clock,
  Mic,
  MicOff,
  Camera,
  X,
  Copy,
  Check,
  Share2,
  Pencil,
  Globe,
  Trash2,
  Loader2,
  Sparkles,
  BookOpen,
  Code2,
} from 'lucide-react';
import { getCachedSuggestions, setCachedSuggestions } from '../utils/searchCache';
import { ImeSafeInput } from './ImeSafeInput';

interface SearchOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  initialValue?: string;
  activeTabTitle: string;
  activeTabUrl: string;
  searchHistory: string[];
  onSubmitSearch: (urlOrQuery: string) => void;
  onDraftChange?: (draft: string) => void;
  onClearDraft?: () => void;
  onRemoveHistoryItem: (query: string) => void;
  onClearHistory: () => void;
  theme?: 'dark' | 'light';
}

interface QuickShortcut {
  id: string;
  label: string;
  url: string;
  colorClass: string;
  icon: React.ComponentType<{ className?: string }>;
  isOnion?: boolean;
}

const QUICK_SHORTCUTS: QuickShortcut[] = [
  {
    id: 'bing',
    label: 'Bing',
    url: 'https://www.bing.com',
    colorClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    icon: Search,
  },
  {
    id: 'yandex',
    label: 'Yandex',
    url: 'https://yandex.com',
    colorClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    icon: Globe,
  },
  {
    id: 'wikipedia',
    label: 'ويكيبيديا',
    url: 'https://ar.wikipedia.org',
    colorClass: 'bg-slate-600/30 text-slate-200 border-slate-500/40',
    icon: BookOpen,
  },
  {
    id: 'google',
    label: 'Google',
    url: 'https://www.google.com',
    colorClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    icon: Globe,
  },
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    url: 'https://duckduckgo.com',
    colorClass: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
    icon: Search,
  },
  {
    id: 'ahmia',
    label: 'Ahmia',
    url: 'https://ahmia.fi/',
    colorClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
    icon: Globe,
  },
  {
    id: 'torch',
    label: 'Torch',
    url: 'https://torch.onion/',
    colorClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
    icon: Globe,
    isOnion: true,
  },
  {
    id: 'darksearch',
    label: 'DarkSearch',
    url: 'https://darksearch.onion/',
    colorClass: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
    icon: Search,
    isOnion: true,
  },
  {
    id: 'notevil',
    label: 'Not Evil',
    url: 'https://notevil.onion/',
    colorClass: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
    icon: Globe,
    isOnion: true,
  },
  {
    id: 'haystak',
    label: 'Haystak',
    url: 'https://haystak.onion/',
    colorClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
    icon: Search,
    isOnion: true,
  },
  {
    id: 'tor66',
    label: 'Tor66',
    url: 'https://tor66.onion/',
    colorClass: 'bg-purple-600/20 text-purple-300 border-purple-500/40',
    icon: Globe,
    isOnion: true,
  },
  {
    id: 'onionland',
    label: 'OnionLand',
    url: 'https://onionland.onion/',
    colorClass: 'bg-fuchsia-600/20 text-fuchsia-200 border-fuchsia-500/40',
    icon: Globe,
    isOnion: true,
  },
  {
    id: 'onion',
    label: 'Onion',
    url: 'https://index.onion/',
    colorClass: 'bg-violet-600/20 text-violet-200 border-violet-500/40',
    icon: Globe,
    isOnion: true,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    url: 'https://gemini.google.com',
    colorClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
    icon: Sparkles,
  },
  {
    id: 'github',
    label: 'GitHub',
    url: 'https://github.com',
    colorClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    icon: Code2,
  },
];

const SEARCH_DRAFT_KEY = 'alaghalab_search_draft_v1';

export const SearchOverlay: React.FC<SearchOverlayProps> = ({
  isOpen,
  onClose,
  initialValue = '',
  activeTabTitle,
  activeTabUrl,
  searchHistory,
  onSubmitSearch,
  onDraftChange,
  onClearDraft,
  onRemoveHistoryItem,
  onClearHistory,
  theme = 'light',
}) => {
  const isLight = theme === 'light';
  const [query, setQuery] = useState(initialValue);
  const [debouncedQuery, setDebouncedQuery] = useState(initialValue);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [hasDomText, setHasDomText] = useState(Boolean(initialValue));

  const inputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const isComposingRef = useRef<boolean>(false);

  // Sync & focus when opened (never reset during typing)
  useEffect(() => {
    if (isOpen) {
      let restoredDraft = '';
      try {
        restoredDraft = sessionStorage.getItem(SEARCH_DRAFT_KEY) || '';
      } catch {
        // ignore
      }
      const startVal = initialValue || restoredDraft;
      setQuery(startVal);
      setDebouncedQuery(startVal);
      setHasDomText(Boolean(startVal));
      setSuggestions([]);
      setStatusNotice(null);
      setTimeout(() => {
        const el = inputRef.current;
        if (el) {
          if (el.value !== startVal) el.value = startVal;
          el.focus();
          const len = el.value.length;
          try {
            el.setSelectionRange(len, len);
          } catch {
            // ignore
          }
        }
      }, 60);
    } else if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
    }
  }, [isOpen, initialValue]);

  // Escape key closes overlay
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  // 220ms Debounced Draft Persistence + Autocomplete trigger (paused during IME composition)
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      if (isComposingRef.current) return;
      setDebouncedQuery(query);
      if (onDraftChange) {
        onDraftChange(query);
      } else {
        try {
          if (query) sessionStorage.setItem(SEARCH_DRAFT_KEY, query);
          else sessionStorage.removeItem(SEARCH_DRAFT_KEY);
        } catch {
          // ignore
        }
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [query, isOpen, onDraftChange]);

  // Cached Live Autocomplete fetch keyed off debouncedQuery with AbortController cancellation
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setSuggestions([]);
      setIsLoadingSuggestions(false);
      return;
    }

    const cached = getCachedSuggestions(trimmed);
    if (cached) {
      setSuggestions(cached);
      setIsLoadingSuggestions(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 3000);
    let active = true;
    (async () => {
      setIsLoadingSuggestions(true);
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (active && res.ok) {
          const data = await res.json();
          const items = Array.isArray(data.suggestions) ? data.suggestions.slice(0, 8) : [];
          if (items.length > 0) setCachedSuggestions(trimmed, items);
          setSuggestions(items);
        }
      } catch {
        // ignore aborted or failed fetches
      } finally {
        window.clearTimeout(timeoutId);
        if (active) setIsLoadingSuggestions(false);
      }
    })();

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [debouncedQuery, isOpen]);

  if (!isOpen) return null;

  const clearDraft = () => {
    if (onClearDraft) {
      onClearDraft();
      return;
    }
    try {
      sessionStorage.removeItem(SEARCH_DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = (inputRef.current?.value ?? query).trim();
    if (!trimmed) return;
    clearDraft();
    onSubmitSearch(trimmed);
    onClose();
  };

  const handleSelectItem = (value: string) => {
    clearDraft();
    onSubmitSearch(value);
    onClose();
  };

  const handleFillItem = (value: string) => {
    isComposingRef.current = false;
    setQuery(value);
    setDebouncedQuery(value);
    setHasDomText(Boolean(value));
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        if (el.value !== value) el.value = value;
        el.focus();
        try {
          el.setSelectionRange(value.length, value.length);
        } catch {
          // ignore
        }
      }
    });
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(activeTabUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setStatusNotice('تعذر نسخ الرابط تلقائياً');
      setTimeout(() => setStatusNotice(null), 2000);
    }
  };

  const handleShareUrl = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: activeTabTitle, url: activeTabUrl });
        return;
      } catch {
        // fallback to copy
      }
    }
    await handleCopyUrl();
    setShareToast('تم نسخ الرابط للمشاركة');
    setTimeout(() => setShareToast(null), 2000);
  };

  // Real Voice Search using Web Speech API (Arabic + fallback notice)
  const handleToggleVoiceSearch = () => {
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
      setStatusNotice('البحث الصوتي المباشر غير مدعوم في هذا المتصفح — يمكنك استخدام الميكروفون في المساعد الذكي.');
      setTimeout(() => setStatusNotice(null), 3500);
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.lang = 'ar-SA';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        setIsListening(true);
        setStatusNotice('تحدث الآن للبحث بالصوت...');
      };

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setQuery(transcript);
        if (event.results[event.results.length - 1]?.isFinal && transcript.trim()) {
          setIsListening(false);
          setStatusNotice(null);
          onSubmitSearch(transcript.trim());
          onClose();
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
        setStatusNotice('تعذر التعرف على الصوت. تأكد من منح إذن الميكروفون.');
        setTimeout(() => setStatusNotice(null), 3000);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.start();
    } catch {
      setIsListening(false);
      setStatusNotice('تعذر تشغيل البحث الصوتي حالياً.');
      setTimeout(() => setStatusNotice(null), 3000);
    }
  };

  // Visual / Image Search using Gemini vision identification
  const handleImageSearchFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setIsAnalyzingImage(true);
    setStatusNotice('جارٍ تحليل الصورة واستخراج عبارة البحث...');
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
        if (!res.ok || !data.query) {
          throw new Error(data.error || 'تعذر تحليل الصورة');
        }
        setStatusNotice(null);
        onSubmitSearch(data.query);
        onClose();
      } catch (err: any) {
        setStatusNotice(err?.message || 'تعذر البحث بالصورة حالياً');
        setTimeout(() => setStatusNotice(null), 3500);
      } finally {
        setIsAnalyzingImage(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const trimmedQuery = query.trim();
  const displayDomain = (() => {
    try {
      return new URL(activeTabUrl).hostname.replace(/^www\./, '');
    } catch {
      return activeTabUrl;
    }
  })();

  const matchingHistory = trimmedQuery
    ? searchHistory.filter((item) => item.toLowerCase().includes(trimmedQuery.toLowerCase()))
    : searchHistory;

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col text-right ${
        isLight ? 'bg-white text-[#202124]' : 'bg-[#090d16] text-slate-100'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="نافذة بحث الويب المباشر"
    >
      {/* Top Omnibox Search Header */}
      <div
        className={`border-b px-2.5 sm:px-4 py-2.5 shrink-0 ${
          isLight ? 'bg-white border-[#e8eaed]' : 'bg-[#0f172a] border-slate-800/90'
        }`}
      >
        <form
          onSubmit={handleSubmit}
          className="max-w-3xl mx-auto flex items-center gap-2"
        >
          {/* Close / Back Button */}
          <button
            type="button"
            onClick={onClose}
            className={`h-10 w-10 inline-flex items-center justify-center rounded-full border transition shrink-0 active:scale-95 ${
              isLight
                ? 'bg-[#f8f9fa] border-[#dadce0] text-[#111111] hover:bg-[#e8eaed]'
                : 'bg-slate-800/90 border-slate-700 text-slate-100 hover:bg-slate-700'
            }`}
            title="تراجع وإغلاق البحث"
            aria-label="تراجع وإغلاق البحث"
          >
            <ArrowRight className="w-5 h-5" />
          </button>

          {/* Realistic Pill Search Input */}
          <div
            className={`flex-1 min-w-0 flex items-center gap-2 rounded-full px-3.5 py-2 border transition ${
              isLight
                ? 'bg-white border-[#dfe1e5] shadow-[0_1px_6px_rgba(32,33,36,0.12)] focus-within:border-[#1a73e8]/60 focus-within:ring-2 focus-within:ring-[#1a73e8]/15'
                : 'bg-[#1e293b] border-sky-500/50 focus-within:ring-2 focus-within:ring-sky-500/40 shadow-lg'
            }`}
          >
            {/* Search / Google badge */}
            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-[#4285F4] via-[#34A853] to-[#FBBC05] flex items-center justify-center shrink-0">
              <span className="text-[12px] font-black text-white leading-none">G</span>
            </div>

            <ImeSafeInput
              inputRef={inputRef}
              type="text"
              value={query}
              onValueChange={(nextVal) => setQuery(nextVal)}
              onPresenceChange={(hasText) => setHasDomText(hasText)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              placeholder="ابحث في ⁦Google⁩ أو اكتب عنواناً..."
              className={`bidi-safe flex-1 min-w-0 bg-transparent text-[14px] sm:text-[15px] opacity-100 outline-none ${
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
              enterKeyHint="search"
            />

            {(query || hasDomText) && (
              <button
                type="button"
                onClick={() => {
                  isComposingRef.current = false;
                  if (inputRef.current) inputRef.current.value = '';
                  setHasDomText(false);
                  setQuery('');
                  setDebouncedQuery('');
                  clearDraft();
                  inputRef.current?.focus();
                }}
                className={`p-1 rounded-full transition shrink-0 ${
                  isLight
                    ? 'text-[#5f6368] hover:text-[#202124] hover:bg-[#f1f3f4]'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="مسح"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Voice Search Mic */}
            <button
              type="button"
              onClick={handleToggleVoiceSearch}
              className={`p-1.5 rounded-full transition shrink-0 ${
                isListening
                  ? 'bg-rose-600 text-white animate-pulse'
                  : isLight
                  ? 'text-[#4285F4] hover:bg-[#e8f0fe]'
                  : 'text-slate-300 hover:text-sky-300 hover:bg-slate-700/60'
              }`}
              title="بحث صوتي مباشر"
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {/* Visual / Image Search */}
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              disabled={isAnalyzingImage}
              className={`p-1.5 rounded-full transition shrink-0 disabled:opacity-50 ${
                isLight
                  ? 'text-[#4285F4] hover:bg-[#e8f0fe]'
                  : 'text-slate-300 hover:text-sky-300 hover:bg-slate-700/60'
              }`}
              title="البحث بالصورة (تحليل ذكي)"
            >
              {isAnalyzingImage ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#1a73e8]" />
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

          {/* Submit button */}
          <button
            type="submit"
            disabled={!trimmedQuery && !hasDomText}
            className="hidden sm:flex px-4 py-2 rounded-full bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-sm font-semibold items-center gap-1.5 transition shrink-0"
          >
            <Search className="w-4 h-4" />
            <span>الذهاب</span>
          </button>
        </form>

        {/* Live Voice / Vision Status Notice */}
        {(statusNotice || shareToast) && (
          <div className="max-w-3xl mx-auto mt-2 px-3 py-1.5 rounded-xl bg-sky-950/60 border border-sky-800/50 text-xs text-sky-200 flex items-center gap-2">
            {(isListening || isAnalyzingImage) && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            )}
            <span>{statusNotice || shareToast}</span>
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3">
        <div className="max-w-3xl mx-auto space-y-4">
          {/* Active Page Quick-Action Card (shown when input is empty, matching mobile screenshot) */}
          {!trimmedQuery && (
            <>
              <div className="p-3 rounded-2xl bg-[#0f172a] border border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4 text-sky-400" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-100 truncate">
                      {activeTabTitle}
                    </p>
                    <p className="text-xs text-slate-400 font-mono truncate text-left" dir="ltr">
                      {displayDomain}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0 text-slate-300">
                  <button
                    type="button"
                    onClick={() => handleFillItem(activeTabUrl)}
                    className="p-2 rounded-full hover:bg-slate-800 hover:text-white transition"
                    title="تعديل الرابط"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="p-2 rounded-full hover:bg-slate-800 hover:text-white transition"
                    title="نسخ الرابط"
                  >
                    {copiedUrl ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleShareUrl}
                    className="p-2 rounded-full hover:bg-slate-800 hover:text-white transition"
                    title="مشاركة"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Image Search Quick Row */}
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="w-full p-3 rounded-2xl bg-[#0f172a] border border-slate-800 hover:border-sky-500/40 flex items-center gap-3 text-right transition"
              >
                <div className="w-9 h-9 rounded-full bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
                  <Camera className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-100">البحث بالصورة</p>
                  <p className="text-xs text-slate-400">اختر صورة لتحليلها والبحث عن موضوعها في الويب</p>
                </div>
              </button>

              {/* Organized Search Engine Groups */}
              <div className="space-y-3">
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-slate-400 px-1">محركات الويب المباشرة</p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                    {QUICK_SHORTCUTS.filter((s) => !s.isOnion).map((site) => {
                      const Icon = site.icon;
                      return (
                        <button
                          key={site.id}
                          type="button"
                          onClick={() => handleSelectItem(site.url)}
                          className="p-2.5 rounded-xl bg-[#0f172a] border border-slate-800 hover:border-sky-500/50 hover:bg-slate-800/80 flex flex-col items-center gap-1.5 transition"
                        >
                          <div
                            className={`w-9 h-9 rounded-full border flex items-center justify-center ${site.colorClass}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="text-[11px] text-slate-200 truncate max-w-full whitespace-nowrap">
                            {site.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <p className={`text-[11px] font-semibold ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>محركات شبكة Tor (.onion)</p>
                    <span className={`text-[10px] ${isLight ? 'text-[#5f6368]' : 'text-slate-400'}`}>تُفتح عبر بوابة Ahmia أو متصفح Tor</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {QUICK_SHORTCUTS.filter((s) => s.isOnion).map((site) => {
                      const Icon = site.icon;
                      return (
                        <button
                          key={site.id}
                          type="button"
                          onClick={() => handleSelectItem(site.url)}
                          className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 transition ${
                            isLight
                              ? 'bg-purple-50 border-purple-200 hover:bg-purple-100 text-purple-900'
                              : 'bg-[#141226] border-purple-800/50 hover:border-purple-500/70 hover:bg-purple-950/60 text-purple-100'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Icon className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-purple-700' : 'text-purple-300'}`} />
                            <span className="text-xs font-medium truncate">{site.label}</span>
                          </span>
                          <span className={`text-[10px] shrink-0 ${isLight ? 'text-purple-700' : 'text-purple-300'}`}>Tor</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Direct Search Action Row when typing */}
          {trimmedQuery && (
            <button
              type="button"
              onClick={() => handleSelectItem(trimmedQuery)}
              className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-3 transition ${
                isLight
                  ? 'bg-[#e8f0fe] border-[#d2e3fc] hover:bg-[#d2e3fc]/70 text-[#202124]'
                  : 'bg-sky-950/50 border-sky-700/50 hover:bg-sky-900/50 text-white'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  isLight ? 'bg-[#1a73e8] text-white' : 'bg-sky-600 text-white'
                }`}>
                  <Search className="w-4 h-4" />
                </div>
                <div className="min-w-0 text-right">
                  <p className={`text-sm font-semibold truncate ${isLight ? 'text-[#202124]' : 'text-white'}`} dir="auto">{trimmedQuery}</p>
                  <p className={`text-[11px] ${isLight ? 'text-[#1a73e8]' : 'text-sky-300'}`}>بحث مباشر في الويب</p>
                </div>
              </div>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                isLight ? 'bg-[#1a73e8] text-white' : 'bg-sky-600/40 text-sky-200'
              }`}>
                بحث الآن
              </span>
            </button>
          )}

          {/* Live Google Autocomplete Suggestions — unified opaque theme surface */}
          {trimmedQuery && (
            <div
              className={`rounded-2xl border overflow-hidden divide-y ${
                isLight
                  ? 'bg-white border-[#dfe1e5] divide-[#f1f3f4] shadow-[0_2px_10px_rgba(32,33,36,0.08)]'
                  : 'bg-[#0f172a] border-slate-800 divide-slate-800/70'
              }`}
            >
              <div
                className={`px-4 py-2 flex items-center justify-between text-[11px] ${
                  isLight ? 'bg-[#f8f9fa] text-[#5f6368]' : 'bg-slate-900/60 text-slate-400'
                }`}
              >
                <span>اقتراحات Google الفورية</span>
                {isLoadingSuggestions && (
                  <Loader2 className={`w-3.5 h-3.5 animate-spin ${isLight ? 'text-[#1a73e8]' : 'text-sky-400'}`} />
                )}
              </div>

              {suggestions.length === 0 && !isLoadingSuggestions ? (
                <div className={`px-4 py-3 text-xs ${isLight ? 'text-[#5f6368]' : 'text-slate-500'}`}>
                  اضغط «بحث» للحصول على النتائج المباشرة من الويب.
                </div>
              ) : (
                suggestions.map((suggestion, idx) => (
                  <div
                    key={`${suggestion}-${idx}`}
                    className={`flex items-center gap-2 px-3 py-2.5 transition ${
                      isLight ? 'hover:bg-[#f1f3f4]' : 'hover:bg-slate-800/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectItem(suggestion)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-right"
                    >
                      <Search className={`w-4 h-4 shrink-0 ${isLight ? 'text-[#5f6368]' : 'text-slate-400'}`} />
                      <span
                        dir="auto"
                        className={`text-sm truncate ${isLight ? 'text-[#202124]' : 'text-slate-100'}`}
                      >
                        {suggestion}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFillItem(suggestion)}
                      className={`p-1.5 rounded-lg transition shrink-0 ${
                        isLight
                          ? 'text-[#5f6368] hover:text-[#1a73e8] hover:bg-[#e8f0fe]'
                          : 'text-slate-400 hover:text-sky-300 hover:bg-slate-700/60'
                      }`}
                      title="إدراج في شريط البحث (المؤشر في نهاية النص)"
                    >
                      <ArrowUpLeft className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Search History List (exact Brave/Chrome style with clock + diagonal arrow) */}
          {matchingHistory.length > 0 && (
            <div
              className={`rounded-2xl border overflow-hidden divide-y ${
                isLight
                  ? 'bg-white border-[#dfe1e5] divide-[#f1f3f4]'
                  : 'bg-[#0f172a] border-slate-800 divide-slate-800/70'
              }`}
            >
              <div
                className={`px-4 py-2 flex items-center justify-between text-[11px] ${
                  isLight ? 'bg-[#f8f9fa] text-[#5f6368]' : 'bg-slate-900/60 text-slate-400'
                }`}
              >
                <span>عمليات البحث الأخيرة</span>
                {!trimmedQuery && (
                  <button
                    type="button"
                    onClick={onClearHistory}
                    className={`flex items-center gap-1 transition ${
                      isLight ? 'text-[#5f6368] hover:text-rose-600' : 'text-slate-400 hover:text-rose-400'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>مسح السجل</span>
                  </button>
                )}
              </div>

              {matchingHistory.map((item, idx) => (
                <div
                  key={`${item}-${idx}`}
                  className={`flex items-center gap-1 px-3 py-2.5 transition ${
                    isLight ? 'hover:bg-[#f1f3f4]' : 'hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectItem(item)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-right"
                  >
                    <Clock className={`w-4 h-4 shrink-0 ${isLight ? 'text-[#5f6368]' : 'text-slate-400'}`} />
                    <span dir="auto" className={`text-sm truncate ${isLight ? 'text-[#202124]' : 'text-slate-100'}`}>{item}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFillItem(item)}
                    className={`p-1.5 rounded-lg transition shrink-0 ${
                      isLight
                        ? 'text-[#5f6368] hover:text-[#1a73e8] hover:bg-[#e8f0fe]'
                        : 'text-slate-400 hover:text-sky-300 hover:bg-slate-700/60'
                    }`}
                    title="إدراج في شريط البحث (المؤشر في نهاية النص)"
                  >
                    <ArrowUpLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveHistoryItem(item)}
                    className={`p-1.5 rounded-lg transition shrink-0 ${
                      isLight
                        ? 'text-[#5f6368] hover:text-rose-600 hover:bg-rose-50'
                        : 'text-slate-500 hover:text-rose-400 hover:bg-slate-700/60'
                    }`}
                    title="حذف من السجل"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
