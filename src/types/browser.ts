export type ProcessType = 'browser' | 'renderer' | 'gpu' | 'network' | 'storage' | 'ai-engine';

export interface BrowserProcess {
  id: string;
  pid: number;
  name: string;
  nameAr: string;
  type: ProcessType;
  cpu: number; // percentage
  memoryMB: number;
  sandboxed: boolean;
  status: 'active' | 'sleeping' | 'suspended';
  origin?: string;
}

export interface SearchSource {
  title: string;
  url: string;
  domain?: string;
}

export interface WebSearchResult {
  query: string;
  answer: string;
  sources: SearchSource[];
  timestamp: string;
  searchedQueries?: string[];
  error?: string;
}

export type SerpTab =
  | 'ai'
  | 'all'
  | 'discussions'
  | 'images'
  | 'videos'
  | 'news'
  | 'shorts'
  | 'web'
  | 'books'
  | 'finance';

export type SearchEngineId =
  | 'all'
  | 'google'
  | 'bing'
  | 'brave'
  | 'duckduckgo'
  | 'wikipedia'
  | 'yandex';

export type SingleSearchEngineId = Exclude<SearchEngineId, 'all'>;

export interface SerpWebResult {
  title: string;
  url: string;
  domain: string;
  siteName: string;
  snippet: string;
  date?: string;
  publishedDate?: string;
  timestamp?: number;
  source?: string;
  engine?: SingleSearchEngineId;
  engineLabel?: string;
  thumbnail?: string;
  isVideo?: boolean;
  videoDuration?: string;
  videoUrl?: string;
  author?: string;
  points?: number;
  commentsCount?: number;
}

export interface SerpImageResult {
  title: string;
  imageUrl: string;
  sourceUrl: string;
  domain: string;
  thumbUrl?: string;
}

export interface SerpVideoResult {
  title: string;
  url: string;
  domain: string;
  duration?: string;
  thumbnail?: string;
  channel?: string;
  youtubeId?: string;
  publishedDate?: string;
  timestamp?: number;
}

export type TimeSortFilter = 'all' | 'latest' | 'day' | 'week' | 'month' | 'year';

export interface WebSerpResponse {
  query: string;
  engine?: SearchEngineId;
  tab: SerpTab;
  results: SerpWebResult[];
  images: SerpImageResult[];
  videos: SerpVideoResult[];
  discussions?: SerpWebResult[];
  relatedSearches: string[];
  aiOverview: string;
  aiCitations?: SearchSource[];
  webSearchQueries?: string[];
  directGatewayUrl: string;
  timestamp: string;
  lang?: 'ar' | 'en';
  dir?: 'rtl' | 'ltr';
  error?: string;
  timeSort?: TimeSortFilter;
  aiStreamAvailable?: boolean;
  page?: number;
  hasMore?: boolean;
  totalFound?: number;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  pinned?: boolean;
  isPrivate?: boolean;
  isSleeping: boolean;
  savedMemoryMB: number;
  memoryMB: number;
  processId: string;
  isSecure: boolean;
  readerModeAvailable?: boolean;
  tabType?: 'page' | 'search';
  searchQuery?: string;
  searchResult?: WebSearchResult;
  isSearching?: boolean;
  history?: string[];
  historyIndex?: number;
  content: {
    title: string;
    description: string;
    body: string;
    readingTime: string;
    author?: string;
    date?: string;
  };
}

export type DownloadCategory = 'all' | 'video' | 'image' | 'document';

export interface DownloadItem {
  id: string;
  fileName: string;
  category: 'video' | 'image' | 'document';
  totalBytes: number;
  downloadedBytes: number;
  speedBytesPerSec: number;
  status: 'downloading' | 'paused' | 'completed' | 'cancelled' | 'resumed';
  progress: number; // 0 - 100
  mimeType: string;
  previewUrl?: string;
  fileSizeText: string;
  dateAdded: string;
  timeRemainingSeconds?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  mode?: 'chat' | 'translate' | 'summarize' | 'transcribe' | 'search';
  translatedText?: string;
  sources?: SearchSource[];
}

export type ActiveView = 
  | 'dashboard' // Architecture & overview
  | 'security'  // Security & Site isolation
  | 'privacy'   // Privacy & DoH
  | 'performance' // Performance & Tab Sleeping
  | 'downloads' // Full downloads view
  | 'ai'        // Full AI studio view
  | 'browser'   // Live browsing / tab view
  | 'search'    // Live Google Web Search view
  | 'settings'; // Settings & Sync
