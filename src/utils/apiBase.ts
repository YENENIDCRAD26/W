// Resolves backend API & proxy URLs transparently on both Web and Capacitor Android APK builds.
// On Web, relative "/api/..." paths hit the same origin.
// Inside a Capacitor Android APK (served from https://localhost), requests route to the live backend server.

const DEFAULT_NATIVE_API_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) ||
  'https://ais-pre-3cpjecq3zv4cwpkxswvrr5-277238063895.europe-west1.run.app';

const STORAGE_KEY = 'alaghalab_api_base_url_v1';

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  if (win.Capacitor?.getPlatform && win.Capacitor.getPlatform() !== 'web') return true;
  const { protocol, hostname, port } = window.location;
  // Capacitor Android serves bundled dist/ assets from https://localhost (no port) or capacitor://localhost
  if (protocol === 'capacitor:' || protocol === 'ionic:') return true;
  if (protocol === 'https:' && hostname === 'localhost' && !port) return true;
  return false;
}

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  if (!isNativeCapacitorApp()) return '';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.trim();
    if (saved && /^https?:\/\//i.test(saved)) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_NATIVE_API_BASE.replace(/\/+$/, '');
}

export function setCustomApiBaseUrl(nextUrl: string): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = nextUrl.trim().replace(/\/+$/, '');
    if (!cleaned) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else if (/^https?:\/\//i.test(cleaned)) {
      window.localStorage.setItem(STORAGE_KEY, cleaned);
    }
  } catch {
    // ignore storage errors
  }
}

export function apiUrl(path: string): string {
  if (!path || !path.startsWith('/api/')) return path;
  const base = getApiBaseUrl();
  return base ? `${base}${path}` : path;
}

let fetchBridgeInstalled = false;

export function installNativeFetchBridge(): void {
  if (typeof window === 'undefined' || fetchBridgeInstalled) return;
  fetchBridgeInstalled = true;
  if (!isNativeCapacitorApp()) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return originalFetch(apiUrl(input), init);
    }
    if (input instanceof URL && input.origin === window.location.origin && input.pathname.startsWith('/api/')) {
      return originalFetch(apiUrl(`${input.pathname}${input.search}`), init);
    }
    return originalFetch(input, init);
  };
}
