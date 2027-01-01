export const SAFE_SEARCH_OFF_STORAGE_KEY = 'alaghalab_safesearch_off_v1';
export const SETTINGS_STORAGE_KEY = 'alaghalab_settings_v2';
export const SETTINGS_CHANGED_EVENT = 'alaghalab-settings-changed';

export function isProbablyUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(trimmed)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(trimmed)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(trimmed);
}

export function normalizeExternalUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl.trim())) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{6,20}$/.test(seg) ? seg : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v') || '';
        return /^[A-Za-z0-9_-]{6,20}$/.test(v) ? v : null;
      }
      const match = parsed.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{6,20})/);
      if (match?.[1]) return match[1];
    }
    return null;
  } catch {
    return null;
  }
}

export function readSafeSearchOff(): boolean {
  try {
    const raw = localStorage.getItem(SAFE_SEARCH_OFF_STORAGE_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
    const settingsRaw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (settingsRaw) {
      const parsed = JSON.parse(settingsRaw);
      if (parsed && typeof parsed.safeSearchOff === 'boolean') {
        return parsed.safeSearchOff;
      }
    }
  } catch {
    // ignore
  }
  return true;
}

export function writeSafeSearchOff(value: boolean): void {
  try {
    localStorage.setItem(SAFE_SEARCH_OFF_STORAGE_KEY, value ? '1' : '0');
    const settingsRaw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (settingsRaw) {
      const parsed = JSON.parse(settingsRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsed.safeSearchOff = value;
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parsed));
      }
    }
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

export function broadcastSettingsChanged(): void {
  try {
    window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT));
  } catch {
    // ignore
  }
}
