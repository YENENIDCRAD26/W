// Resolves backend API & proxy URLs transparently on both Web and Capacitor Android APK builds.
// On Web, relative "/api/..." paths hit the same origin.
// Inside a Capacitor Android APK, requests automatically route to the built-in
// native loopback gateway (127.0.0.1:<port>) + nativeAndroidBackend unless a custom remote server URL is saved.

import { handleNativeAndroidApiRequest } from './nativeAndroidBackend';

const STORAGE_KEY = 'alaghalab_api_base_url_v1';

interface AlaghalabAndroidBridge {
  isAndroidNative?: () => boolean;
  getLocalGatewayPort?: () => number;
  getLocalGatewayUrl?: () => string;
  getPlatformVersion?: () => string;
  enqueueDownload?: (url: string, fileName: string, mimeType: string) => void;
}

function getAndroidBridge(): AlaghalabAndroidBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { AlaghalabAndroid?: AlaghalabAndroidBridge }).AlaghalabAndroid;
}

export function getLocalNativeGatewayUrl(): string {
  try {
    const bridge = getAndroidBridge();
    const url = bridge?.getLocalGatewayUrl?.();
    if (url && /^https?:\/\//i.test(url)) {
      return url.replace(/\/+$/, '');
    }
    const port = bridge?.getLocalGatewayPort?.();
    if (typeof port === 'number' && port > 0) {
      return `http://127.0.0.1:${port}`;
    }
  } catch {
    // ignore bridge read errors
  }
  return '';
}

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (getAndroidBridge()?.isAndroidNative?.()) return true;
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

export function getCustomApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.trim();
    if (saved && /^https?:\/\//i.test(saved)) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // ignore storage errors
  }
  const envUrl =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || '';
  if (envUrl && !/ais-(dev|pre)-/i.test(envUrl) && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return '';
}

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  if (!isNativeCapacitorApp()) return '';
  const custom = getCustomApiBaseUrl();
  if (custom) return custom;
  return getLocalNativeGatewayUrl();
}

export function isUsingLocalNativeGateway(): boolean {
  return isNativeCapacitorApp() && !getCustomApiBaseUrl() && Boolean(getLocalNativeGatewayUrl());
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
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let apiPath: string | null = null;
    if (typeof input === 'string' && input.startsWith('/api/')) {
      apiPath = input;
    } else if (
      input instanceof URL &&
      input.origin === window.location.origin &&
      input.pathname.startsWith('/api/')
    ) {
      apiPath = `${input.pathname}${input.search}`;
    }

    if (apiPath) {
      const customBase = getCustomApiBaseUrl();
      if (customBase) {
        return originalFetch(`${customBase}${apiPath}`, init);
      }

      const gatewayBase = getLocalNativeGatewayUrl();
      if (gatewayBase) {
        const localResponse = await handleNativeAndroidApiRequest(
          apiPath,
          init,
          gatewayBase,
          originalFetch
        );
        if (localResponse) return localResponse;
        return originalFetch(`${gatewayBase}${apiPath}`, init);
      }
    }

    return originalFetch(input, init);
  };
}
