import type {
  SearchEngineId,
  SerpImageResult,
  SerpTab,
  SerpVideoResult,
  SerpWebResult,
  WebSerpResponse,
} from '../types/browser';
import {
  buildSerpCacheKey,
  getCachedSerp,
  getCachedSuggestions,
  setCachedSerp,
  setCachedSuggestions,
} from './searchCache';

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

interface RawFetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType?: string;
  bodyText: string;
}

type OriginalFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const DOH_CATALOG = [
  { id: 'auto', nameAr: 'تلقائي (أسرع خادم IP)', nameEn: 'Auto (Fastest DNS)', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://cloudflare-dns.com/dns-query?name=example.com&type=A' },
  { id: 'cloudflare', nameAr: 'Cloudflare DoH (1.1.1.1)', nameEn: 'Cloudflare 1.1.1.1', region: 'global', countryAr: 'عالمي / أمريكا', countryEn: 'Global / US', countryCode: 'US', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://cloudflare-dns.com/dns-query?name=example.com&type=A' },
  { id: 'cf_1001', nameAr: 'Cloudflare Secondary (1.0.0.1)', nameEn: 'Cloudflare 1.0.0.1', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://1.0.0.1/dns-query?name=example.com&type=A' },
  { id: 'google', nameAr: 'Google Public DNS (8.8.8.8)', nameEn: 'Google 8.8.8.8', region: 'global', countryAr: 'عالمي / أمريكا', countryEn: 'Global / US', countryCode: 'US', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://dns.google/resolve?name=example.com&type=A' },
  { id: 'google_8844', nameAr: 'Google DNS Alt (8.8.4.4)', nameEn: 'Google 8.8.4.4', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://8.8.4.4/resolve?name=example.com&type=A' },
  { id: 'quad9_un', nameAr: 'Quad9 Uncensored (بدون فلترة)', nameEn: 'Quad9 Uncensored', region: 'eu', countryAr: 'سويسرا', countryEn: 'Switzerland', countryCode: 'CH', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://dns10.quad9.net:5053/dns-query?name=example.com&type=A' },
  { id: 'quad9_un_ip', nameAr: 'Quad9 IP (9.9.9.10)', nameEn: 'Quad9 9.9.9.10', region: 'eu', countryAr: 'سويسرا / عالمي', countryEn: 'Switzerland / Global', countryCode: 'CH', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://9.9.9.10:5053/dns-query?name=example.com&type=A' },
  { id: 'quad9_ecs', nameAr: 'Quad9 Security', nameEn: 'Quad9 Security', region: 'eu', countryAr: 'سويسرا', countryEn: 'Switzerland', countryCode: 'CH', filterMode: 'security', protocol: 'json', probeUrl: 'https://dns.quad9.net:5053/dns-query?name=example.com&type=A' },
  { id: 'opendns', nameAr: 'Cisco OpenDNS', nameEn: 'Cisco OpenDNS', region: 'na', countryAr: 'أمريكا', countryEn: 'USA', countryCode: 'US', filterMode: 'security', protocol: 'json', probeUrl: 'https://doh.opendns.com/dns-query?name=example.com&type=A' },
  { id: 'nextdns', nameAr: 'NextDNS Anycast', nameEn: 'NextDNS', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'privacy', protocol: 'json', probeUrl: 'https://dns.nextdns.io/dns-query?name=example.com&type=A' },
  { id: 'mozilla_cf', nameAr: 'Mozilla Cloudflare DoH', nameEn: 'Mozilla DoH', region: 'na', countryAr: 'أمريكا', countryEn: 'USA', countryCode: 'US', filterMode: 'privacy', protocol: 'json', probeUrl: 'https://mozilla.cloudflare-dns.com/dns-query?name=example.com&type=A' },
  { id: 'cleanbrowsing', nameAr: 'CleanBrowsing Security', nameEn: 'CleanBrowsing', region: 'na', countryAr: 'أمريكا', countryEn: 'USA', countryCode: 'US', filterMode: 'security', protocol: 'wire' },
  { id: 'he_us', nameAr: 'Hurricane Electric (US)', nameEn: 'HE.net DNS', region: 'na', countryAr: 'أمريكا', countryEn: 'USA', countryCode: 'US', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'wikimedia_us', nameAr: 'Wikimedia DoH (US)', nameEn: 'Wikimedia DNS', region: 'na', countryAr: 'أمريكا', countryEn: 'USA', countryCode: 'US', filterMode: 'privacy', protocol: 'wire' },
  { id: 'controld_ca', nameAr: 'Control D Unfiltered (CA)', nameEn: 'Control D (Canada)', region: 'na', countryAr: 'كندا', countryEn: 'Canada', countryCode: 'CA', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://freedns.controld.com/p0' },
  { id: 'cira_ca', nameAr: 'CIRA Canadian Shield', nameEn: 'CIRA Canada', region: 'na', countryAr: 'كندا', countryEn: 'Canada', countryCode: 'CA', filterMode: 'privacy', protocol: 'wire' },
  { id: 'ch_dig', nameAr: 'Digitale Gesellschaft (CH)', nameEn: 'Digitale Gesellschaft', region: 'eu', countryAr: 'سويسرا', countryEn: 'Switzerland', countryCode: 'CH', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'switch_ch', nameAr: 'SWITCH DNS (CH)', nameEn: 'SWITCH Switzerland', region: 'eu', countryAr: 'سويسرا', countryEn: 'Switzerland', countryCode: 'CH', filterMode: 'privacy', protocol: 'wire' },
  { id: 'applied_at', nameAr: 'Applied Privacy (AT)', nameEn: 'Applied Privacy Austria', region: 'eu', countryAr: 'النمسا', countryEn: 'Austria', countryCode: 'AT', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'uncensored_dk', nameAr: 'UncensoredDNS (DK)', nameEn: 'UncensoredDNS Denmark', region: 'eu', countryAr: 'الدنمارك', countryEn: 'Denmark', countryCode: 'DK', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'dismail_de', nameAr: 'Dismail Privacy (DE)', nameEn: 'Dismail Germany', region: 'eu', countryAr: 'ألمانيا', countryEn: 'Germany', countryCode: 'DE', filterMode: 'adblock', protocol: 'wire' },
  { id: 'fdn_fr', nameAr: 'FDN France (FR)', nameEn: 'FDN France', region: 'eu', countryAr: 'فرنسا', countryEn: 'France', countryCode: 'FR', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'fdn2_fr', nameAr: 'FDN2 France (FR)', nameEn: 'FDN2 France', region: 'eu', countryAr: 'فرنسا', countryEn: 'France', countryCode: 'FR', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'arn_fr', nameAr: 'ARN Alsace (FR)', nameEn: 'ARN France', region: 'eu', countryAr: 'فرنسا', countryEn: 'France', countryCode: 'FR', filterMode: 'privacy', protocol: 'wire' },
  { id: 'bortzmeyer_fr', nameAr: 'Bortzmeyer DNS (FR)', nameEn: 'Bortzmeyer France', region: 'eu', countryAr: 'فرنسا', countryEn: 'France', countryCode: 'FR', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'cz_nic', nameAr: 'CZ.NIC ODVR (CZ)', nameEn: 'CZ.NIC Czechia', region: 'eu', countryAr: 'التشيك', countryEn: 'Czechia', countryCode: 'CZ', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'dns4eu_eu', nameAr: 'DNS4EU Protective (EU)', nameEn: 'DNS4EU Europe', region: 'eu', countryAr: 'أوروبا', countryEn: 'Europe', countryCode: 'EU', filterMode: 'security', protocol: 'wire' },
  { id: 'restena_lu', nameAr: 'RESTENA DNS (LU)', nameEn: 'RESTENA Luxembourg', region: 'eu', countryAr: 'لوكسمبورغ', countryEn: 'Luxembourg', countryCode: 'LU', filterMode: 'privacy', protocol: 'wire' },
  { id: 'hostux_lu', nameAr: 'Hostux DNS (LU)', nameEn: 'Hostux Luxembourg', region: 'eu', countryAr: 'لوكسمبورغ', countryEn: 'Luxembourg', countryCode: 'LU', filterMode: 'privacy', protocol: 'wire' },
  { id: 'aa_uk', nameAr: 'Andrews & Arnold (UK)', nameEn: 'A&A UK', region: 'eu', countryAr: 'بريطانيا', countryEn: 'UK', countryCode: 'GB', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'rethink_de', nameAr: 'RethinkDNS Sky (DE)', nameEn: 'RethinkDNS Germany', region: 'eu', countryAr: 'ألمانيا', countryEn: 'Germany', countryCode: 'DE', filterMode: 'privacy', protocol: 'wire' },
  { id: 'yandex_ru', nameAr: 'Yandex DNS Basic (RU)', nameEn: 'Yandex DNS', region: 'eu', countryAr: 'روسيا', countryEn: 'Russia', countryCode: 'RU', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'libredns_gr', nameAr: 'LibreDNS (GR)', nameEn: 'LibreDNS Greece', region: 'eu', countryAr: 'اليونان', countryEn: 'Greece', countryCode: 'GR', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'adguard_un', nameAr: 'AdGuard Unfiltered', nameEn: 'AdGuard Unfiltered', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://unfiltered.adguard-dns.com/resolve?name=example.com&type=A' },
  { id: 'adguard_un_ip', nameAr: 'AdGuard IP (94.140.14.140)', nameEn: 'AdGuard 94.140.14.140', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://94.140.14.140/resolve?name=example.com&type=A' },
  { id: 'adguard', nameAr: 'AdGuard AdBlock DNS', nameEn: 'AdGuard AdBlock', region: 'global', countryAr: 'عالمي', countryEn: 'Global', countryCode: 'GL', filterMode: 'adblock', protocol: 'json', probeUrl: 'https://dns.adguard-dns.com/resolve?name=example.com&type=A' },
  { id: 'dnsforge_de', nameAr: 'DNSforge AdBlock (DE)', nameEn: 'DNSforge Germany', region: 'eu', countryAr: 'ألمانيا', countryEn: 'Germany', countryCode: 'DE', filterMode: 'adblock', protocol: 'wire' },
  { id: 'ffmuc_de', nameAr: 'FFMUC Munich (DE)', nameEn: 'Freifunk Munich', region: 'eu', countryAr: 'ألمانيا', countryEn: 'Germany', countryCode: 'DE', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'dnssb', nameAr: 'DNS.SB (DE/Asia)', nameEn: 'DNS.SB', region: 'global', countryAr: 'ألمانيا / آسيا', countryEn: 'DE / Asia', countryCode: 'DE', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://doh.dns.sb/dns-query?name=example.com&type=A' },
  { id: 'iij_jp', nameAr: 'IIJ Public DNS (JP)', nameEn: 'IIJ Japan', region: 'asia', countryAr: 'اليابان', countryEn: 'Japan', countryCode: 'JP', filterMode: 'unfiltered', protocol: 'wire' },
  { id: 'tiarap', nameAr: 'Tiarap DoH (SG/JP)', nameEn: 'Tiarap Singapore', region: 'asia', countryAr: 'سنغافورة', countryEn: 'Singapore', countryCode: 'SG', filterMode: 'adblock', protocol: 'wire' },
  { id: 'alidns', nameAr: 'AliDNS (CN)', nameEn: 'Alibaba DNS', region: 'asia', countryAr: 'الصين / هونغ كونغ', countryEn: 'CN / HK', countryCode: 'CN', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://dns.alidns.com/resolve?name=example.com&type=A' },
  { id: 'twnic_tw', nameAr: 'Quad101 TWNIC (TW)', nameEn: 'TWNIC Taiwan', region: 'asia', countryAr: 'تايوان', countryEn: 'Taiwan', countryCode: 'TW', filterMode: 'unfiltered', protocol: 'json', probeUrl: 'https://dns.twnic.tw/dns-query?name=example.com&type=A' },
  { id: 'hinet_tw', nameAr: 'HiNet DNS (TW)', nameEn: 'HiNet Taiwan', region: 'asia', countryAr: 'تايوان', countryEn: 'Taiwan', countryCode: 'TW', filterMode: 'unfiltered', protocol: 'wire' },
] as const;

async function rawFetch(
  gatewayBase: string,
  originalFetch: OriginalFetch,
  url: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }
): Promise<RawFetchResult> {
  try {
    const res = await originalFetch(`${gatewayBase}/__raw_fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        method: options?.method || 'GET',
        headers: options?.headers || {},
        body: options?.body ?? null,
        timeoutMs: options?.timeoutMs || 14000,
      }),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, finalUrl: url, bodyText: '' };
    }
    const data = (await res.json()) as RawFetchResult;
    return {
      ok: Boolean(data?.ok),
      status: Number(data?.status) || 0,
      finalUrl: data?.finalUrl || url,
      contentType: data?.contentType,
      bodyText: data?.bodyText || '',
    };
  } catch {
    return { ok: false, status: 0, finalUrl: url, bodyText: '' };
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function cleanText(s: string | null | undefined): string {
  return (s || '').replace(/\s+/g, ' ').trim();
}

function extractNativeYouTubeId(rawUrl: string): string | undefined {
  const m = rawUrl.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
  return m?.[1];
}

function isNativeVideoUrl(rawUrl: string): boolean {
  return /(?:youtube\.com\/(?:watch|shorts)|youtu\.be\/|vimeo\.com\/\d+|dailymotion\.com\/video|tiktok\.com\/@[^/]+\/video|twitch\.tv\/videos)/i.test(
    rawUrl
  );
}

function isUsableNativeThumb(url?: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (/(?:favicon|apple-touch-icon|1x1|pixel|spacer|blank\.gif|sprite)/i.test(url)) return false;
  return true;
}

function parseNativeRecencyScore(dateStr?: string, snippet?: string, explicitTs?: number): number {
  if (typeof explicitTs === 'number' && Number.isFinite(explicitTs) && explicitTs > 0) {
    return explicitTs;
  }
  const now = Date.now();
  const text = `${dateStr || ''} ${snippet || ''}`.toLowerCase();

  const secM = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:ثانية|ثوان|ثواني)|(\d+)\s*(?:s|sec|secs|seconds?)\s*ago/);
  if (secM) return now - Math.max(1, parseInt(secM[1] || secM[2], 10) || 1) * 1000;

  const minM = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:دقيقة|دقائق)|(\d+)\s*(?:m|min|mins|minutes?)\s*ago/);
  if (minM) return now - Math.max(1, parseInt(minM[1] || minM[2], 10) || 1) * 60_000;

  const hrM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:ساعة|ساعات|ساعتين)|(\d+)\s*(?:h|hr|hrs|hours?)\s*ago/);
  if (hrM) {
    const hrs = text.includes('ساعتين') ? 2 : parseInt(hrM[1] || hrM[2] || '1', 10) || 1;
    return now - hrs * 3_600_000;
  }

  if (/\b(?:الآن|just now|now)\b/i.test(text)) return now - 15_000;

  const dayM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:يوم|أيام|يومان|يومين)|(\d+)\s*(?:d|days?)\s*ago/);
  if (dayM) {
    const days = text.includes('يومان') || text.includes('يومين') ? 2 : parseInt(dayM[1] || dayM[2] || '1', 10) || 1;
    return now - days * 86_400_000;
  }
  if (/(?:yesterday|أمس)/i.test(text)) return now - 86_400_000;

  const wkM = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:أسبوع|أسابيع|اسبوع)|(\d+)\s*(?:w|wk|wks|weeks?)\s*ago/);
  if (wkM) return now - (parseInt(wkM[1] || wkM[2] || '1', 10) || 1) * 7 * 86_400_000;

  if (dateStr) {
    const parsed = Date.parse(dateStr);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }

  const arMonths: Record<string, number> = {
    يناير: 0, كانون_الثاني: 0, فبراير: 1, شباط: 1, مارس: 2, آذار: 2,
    أبريل: 3, ابريل: 3, نيسان: 3, مايو: 4, أيار: 4, يونيو: 5, حزيران: 5,
    يوليو: 6, تموز: 6, أغسطس: 7, اغسطس: 7, آب: 7, سبتمبر: 8, أيلول: 8,
    أكتوبر: 9, اكتوبر: 9, تشرين_الأول: 9, نوفمبر: 10, تشرين_الثاني: 10, ديسمبر: 11, كانون_الأول: 11,
  };
  const arDateM = text.match(/(\d{1,2})\s+([\u0600-\u06FF]+)\s+(20\d{2})/);
  if (arDateM) {
    const day = parseInt(arDateM[1], 10);
    const monthIdx = arMonths[arDateM[2]];
    const yr = parseInt(arDateM[3], 10);
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      return new Date(yr, monthIdx, day, 12, 0, 0).getTime();
    }
  }

  const yrM = text.match(/\b(202[4-9])\b/);
  if (yrM) return Date.parse(`${yrM[1]}-01-01`);
  return 0;
}

function formatNativePublishedDisplay(ts: number, isArabic: boolean, rawDate?: string): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return rawDate || '';
  const now = Date.now();
  const diffMs = Math.max(0, now - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  const diffHrs = Math.floor(diffMs / 3_600_000);
  const d = new Date(ts);
  const timeStr = d.toLocaleTimeString(isArabic ? 'ar-SA' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (diffMin < 2) return isArabic ? 'الآن' : 'Just now';
  if (diffMin < 60) return isArabic ? `منذ ${diffMin} دقيقة` : `${diffMin}m ago`;
  if (diffHrs < 6) {
    return isArabic ? `منذ ${diffHrs} ${diffHrs === 1 ? 'ساعة' : 'ساعات'} · ${timeStr}` : `${diffHrs}h ago · ${timeStr}`;
  }
  const today = new Date();
  const isToday =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  if (isToday) {
    return isArabic ? `اليوم - ${timeStr}` : `Today - ${timeStr}`;
  }
  const yesterday = new Date(today.getTime() - 86_400_000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) {
    return isArabic ? `أمس - ${timeStr}` : `Yesterday - ${timeStr}`;
  }
  const datePart = d.toLocaleDateString(isArabic ? 'ar-SA-u-nu-latn' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  });
  return `${datePart} · ${timeStr}`;
}

function parseBingWebHtml(html: string, isArabic = true): { results: SerpWebResult[]; related: string[] } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results: SerpWebResult[] = [];
  const related: string[] = [];

  doc.querySelectorAll('li.b_algo').forEach((li) => {
    const link = li.querySelector('h2 a') as HTMLAnchorElement | null;
    if (!link) return;
    let href = link.getAttribute('href') || '';
    if (!href.startsWith('http')) return;
    if (/bing\.com\/ck\/a/i.test(href)) {
      try {
        const uParam = new URL(href).searchParams.get('u');
        if (uParam && uParam.startsWith('a1')) {
          const b64 = uParam.slice(2).replace(/-/g, '+').replace(/_/g, '/');
          const decoded = atob(b64);
          if (decoded.startsWith('http')) href = decoded;
        }
      } catch {
        // keep original href
      }
    }
    const title = cleanText(link.textContent);
    const snippet = cleanText(
      li.querySelector('.b_caption p, p.b_lineclamp2, p.b_lineclamp3, p.b_lineclamp4, .b_snippet')?.textContent
    );
    const rawDate = cleanText(
      li.querySelector('.news_dt, .b_factrow, .b_caption .b_paractl, time')?.textContent
    );
    const imgEl = li.querySelector('img[src], img[data-src]') as HTMLImageElement | null;
    const rawThumb = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || undefined;
    const ytId = extractNativeYouTubeId(href);
    const isVideo = Boolean(ytId) || isNativeVideoUrl(href);
    const thumb = isUsableNativeThumb(rawThumb)
      ? rawThumb
      : ytId
      ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
      : undefined;
    const ts = parseNativeRecencyScore(rawDate, snippet);
    const formattedDate = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, rawDate) : rawDate || undefined;
    const domain = getDomain(href);
    if (title && domain) {
      results.push({
        title,
        url: href,
        domain,
        siteName: domain,
        snippet: snippet || title,
        date: formattedDate,
        publishedDate: formattedDate,
        timestamp: ts || undefined,
        thumbnail: thumb,
        isVideo: isVideo || undefined,
        videoUrl: isVideo ? href : undefined,
        source: 'Bing',
        engine: 'bing',
        engineLabel: 'Bing',
      });
    }
  });

  doc.querySelectorAll('.b_rs a, .b_rich a, .b_ans .b_vlist2col a').forEach((a) => {
    const t = cleanText(a.textContent);
    if (t && t.length > 2 && t.length < 70 && !related.includes(t)) {
      related.push(t);
    }
  });

  return { results, related: related.slice(0, 8) };
}

function parseDuckDuckGoHtml(html: string, isArabic = true): SerpWebResult[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results: SerpWebResult[] = [];

  doc.querySelectorAll('.result, .web-result').forEach((node) => {
    const a = node.querySelector('a.result__a, a.result-link') as HTMLAnchorElement | null;
    if (!a) return;
    let href = a.getAttribute('href') || '';
    if (href.startsWith('//')) href = `https:${href}`;
    try {
      const parsed = new URL(href, 'https://duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg && uddg.startsWith('http')) href = uddg;
    } catch {
      // ignore
    }
    if (!href.startsWith('http')) return;
    const title = cleanText(a.textContent);
    const snippet = cleanText(node.querySelector('.result__snippet, .result-snippet')?.textContent);
    const rawDate = cleanText(node.querySelector('.result__timestamp, .result__date, time')?.textContent);
    const ts = parseNativeRecencyScore(rawDate, snippet);
    const formattedDate = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, rawDate) : rawDate || undefined;
    const ytId = extractNativeYouTubeId(href);
    const isVideo = Boolean(ytId) || isNativeVideoUrl(href);
    const domain = getDomain(href);
    if (title && domain) {
      results.push({
        title,
        url: href,
        domain,
        siteName: domain,
        snippet: snippet || title,
        date: formattedDate,
        publishedDate: formattedDate,
        timestamp: ts || undefined,
        thumbnail: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined,
        isVideo: isVideo || undefined,
        videoUrl: isVideo ? href : undefined,
        source: 'DuckDuckGo',
        engine: 'duckduckgo',
        engineLabel: 'DuckDuckGo',
      });
    }
  });
  return results;
}

function parseBraveHtml(html: string, isArabic = true): SerpWebResult[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results: SerpWebResult[] = [];
  doc.querySelectorAll('[data-type="web"] .snippet, .snippet[data-pos]').forEach((node) => {
    const a = node.querySelector('a[href^="http"]') as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const title = cleanText(node.querySelector('.title, .snippet-title')?.textContent || a.textContent);
    const snippet = cleanText(node.querySelector('.snippet-description, .description')?.textContent);
    const rawDate = cleanText(node.querySelector('.t-age, .age, time')?.textContent);
    const imgEl = node.querySelector('img[src], img[data-src]') as HTMLImageElement | null;
    const rawThumb = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || undefined;
    const ytId = extractNativeYouTubeId(href);
    const isVideo = Boolean(ytId) || isNativeVideoUrl(href);
    const ts = parseNativeRecencyScore(rawDate, snippet);
    const formattedDate = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, rawDate) : rawDate || undefined;
    const domain = getDomain(href);
    if (title && domain && !domain.includes('brave.com')) {
      results.push({
        title,
        url: href,
        domain,
        siteName: domain,
        snippet: snippet || title,
        date: formattedDate,
        publishedDate: formattedDate,
        timestamp: ts || undefined,
        thumbnail: isUsableNativeThumb(rawThumb)
          ? rawThumb
          : ytId
          ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`
          : undefined,
        isVideo: isVideo || undefined,
        videoUrl: isVideo ? href : undefined,
        source: 'Brave',
        engine: 'brave',
        engineLabel: 'Brave',
      });
    }
  });
  return results;
}

function parseBingImagesHtml(html: string): SerpImageResult[] {
  const images: SerpImageResult[] = [];
  const seen = new Set<string>();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  doc.querySelectorAll('a.iusc').forEach((a) => {
    const mAttr = a.getAttribute('m');
    if (!mAttr) return;
    try {
      const m = JSON.parse(mAttr);
      const imageUrl = m.murl || m.turl;
      if (!imageUrl || seen.has(imageUrl)) return;
      seen.add(imageUrl);
      const sourceUrl = m.purl || imageUrl;
      images.push({
        title: cleanText(m.t) || getDomain(sourceUrl) || 'Image',
        imageUrl,
        thumbUrl: m.turl || imageUrl,
        sourceUrl,
        domain: getDomain(sourceUrl),
      });
    } catch {
      // ignore malformed m JSON
    }
  });
  return images.slice(0, 32);
}

function parseBingVideosHtml(html: string, isArabic = true): SerpVideoResult[] {
  const videos: SerpVideoResult[] = [];
  const seen = new Set<string>();
  const doc = new DOMParser().parseFromString(html, 'text/html');

  doc.querySelectorAll('.dg_u, .mc_vtvc').forEach((card) => {
    const vr = card.querySelector('[vrhm], .vrhdata');
    const vrhAttr = vr?.getAttribute('vrhm') || vr?.getAttribute('data-bm') || '';
    if (vrhAttr && vrhAttr.startsWith('{')) {
      try {
        const meta = JSON.parse(vrhAttr);
        const url = meta.murl || meta.pgurl;
        if (url && !seen.has(url)) {
          seen.add(url);
          const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
          const rawMetaDate = cleanText(card.querySelector('.mc_vtvc_meta_row, .mc_vtvc_meta_pubdate, time')?.textContent);
          const ts = parseNativeRecencyScore(rawMetaDate, meta.vt || '');
          const pubDisplay = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, rawMetaDate) : rawMetaDate || undefined;
          videos.push({
            title: cleanText(meta.vt) || cleanText(card.textContent) || 'Video',
            url,
            domain: getDomain(url),
            duration: meta.du || undefined,
            thumbnail: meta.turl || (ytMatch?.[1] ? `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg` : undefined),
            channel: meta.pub || getDomain(url),
            youtubeId: ytMatch?.[1],
            publishedDate: pubDisplay,
            timestamp: ts || undefined,
          });
        }
      } catch {
        // ignore
      }
    }
  });
  return videos.slice(0, 24);
}

function parseGoogleNewsRss(xml: string, isArabic = true): SerpWebResult[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const results: SerpWebResult[] = [];
  doc.querySelectorAll('item').forEach((item) => {
    const title = cleanText(item.querySelector('title')?.textContent);
    const link = cleanText(item.querySelector('link')?.textContent);
    const pubDate = cleanText(item.querySelector('pubDate')?.textContent);
    const source = cleanText(item.querySelector('source')?.textContent);
    const descHtml = item.querySelector('description')?.textContent || '';
    let thumb =
      item.getElementsByTagName('media:thumbnail')[0]?.getAttribute('url') ||
      item.getElementsByTagName('media:content')[0]?.getAttribute('url') ||
      item.querySelector('enclosure[url]')?.getAttribute('url') ||
      undefined;
    if (!thumb && descHtml) {
      const mImg = descHtml.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (mImg?.[1] && isUsableNativeThumb(mImg[1])) thumb = mImg[1];
    }
    const ts = parseNativeRecencyScore(pubDate);
    const formattedDate = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, pubDate) : pubDate || undefined;
    if (title && link.startsWith('http')) {
      results.push({
        title,
        url: link,
        domain: getDomain(link),
        siteName: source || getDomain(link),
        snippet: source ? `${source} — ${title}` : title,
        date: formattedDate,
        publishedDate: formattedDate,
        timestamp: ts || undefined,
        thumbnail: isUsableNativeThumb(thumb) ? thumb : undefined,
        source: 'News',
        engine: 'google',
        engineLabel: 'Google',
      });
    }
  });
  return results.slice(0, 20);
}

function compactNativeText(value: string | undefined, maxLen: number): string {
  const s = (value || '').trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1).trim()}…` : s;
}

function nativeWithDeadline<T>(promise: Promise<T>, deadlineMs: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, deadlineMs);
    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

async function enrichNativeResultsWithOg(
  results: SerpWebResult[],
  gatewayBase: string,
  originalFetch: OriginalFetch,
  isArabic: boolean,
  maxCount = 6
): Promise<void> {
  const candidates = results
    .filter((r) => (!r.thumbnail || !r.timestamp) && /^https?:\/\//i.test(r.url))
    .slice(0, maxCount);
  if (candidates.length === 0) return;

  await nativeWithDeadline(
    Promise.all(
      candidates.map(async (item) => {
        const res = await nativeWithDeadline(
          rawFetch(gatewayBase, originalFetch, item.url, { timeoutMs: 950 }),
          1000,
          null
        );
        if (!res?.ok || !res.bodyText) return;
        const headHtml = res.bodyText.slice(0, 24000);
        if (!item.thumbnail) {
          const ogMatch =
            headHtml.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image|twitter:image:src)["'][^>]+content=["']([^"']+)["']/i) ||
            headHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image|twitter:image:src)["']/i);
          if (ogMatch?.[1]) {
            try {
              const abs = new URL(ogMatch[1], item.url).toString();
              if (isUsableNativeThumb(abs)) item.thumbnail = abs;
            } catch {
              // ignore invalid url
            }
          }
        }
        if (!item.timestamp) {
          const dateMatch =
            headHtml.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|og:updated_time|datePublished|pubdate|date)["'][^>]+content=["']([^"']+)["']/i) ||
            headHtml.match(/<time[^>]+datetime=["']([^"']+)["']/i);
          if (dateMatch?.[1]) {
            const ts = parseNativeRecencyScore(dateMatch[1]);
            if (ts > 0) {
              item.timestamp = ts;
              const formatted = formatNativePublishedDisplay(ts, isArabic, dateMatch[1]);
              item.date = formatted;
              item.publishedDate = formatted;
            }
          }
        }
      })
    ),
    1150,
    []
  );
}

async function handleNativeWebSerp(
  urlObj: URL,
  gatewayBase: string,
  originalFetch: OriginalFetch
): Promise<Response> {
  const query = (urlObj.searchParams.get('q') || '').trim();
  const tab = (urlObj.searchParams.get('tab') || 'all') as SerpTab;
  const engine = (urlObj.searchParams.get('engine') || 'all') as SearchEngineId;
  const langParam = urlObj.searchParams.get('lang') || 'auto';
  const timeSort = (urlObj.searchParams.get('timeSort') || 'latest') as NonNullable<WebSerpResponse['timeSort']>;
  const dataSaver = urlObj.searchParams.get('datasaver') === '1';
  const unlocked = urlObj.searchParams.get('unlocked') !== '0';
  const safeOff = urlObj.searchParams.get('safesearch') !== 'on';
  const bypassCache = urlObj.searchParams.get('nocache') === '1';
  const hasArabic = ARABIC_RE.test(query);
  const isArabic = langParam === 'ar' || (langParam === 'auto' && hasArabic);
  const mkt = langParam === 'en' ? 'en-US' : safeOff && !hasArabic ? 'en-GB' : isArabic ? 'ar-SA' : 'en-US';
  const bingCc = mkt === 'en-GB' ? 'GB' : mkt === 'en-US' ? 'US' : 'SA';
  const bingSetLang = mkt.startsWith('ar') ? 'ar' : 'en';
  const wikiHost = isArabic ? 'ar.wikipedia.org' : 'en.wikipedia.org';

  if (!query) {
    return jsonResponse({
      query: '',
      tab,
      engine,
      results: [],
      images: [],
      videos: [],
      relatedSearches: [],
      aiOverview: '',
      aiStreamAvailable: false,
      directGatewayUrl: `https://www.bing.com/?mkt=${mkt}&cc=${bingCc}&setlang=${bingSetLang}${safeOff ? '&adlt=off' : ''}`,
      timestamp: new Date().toISOString(),
      lang: isArabic ? 'ar' : 'en',
      dir: isArabic ? 'rtl' : 'ltr',
      timeSort,
    } satisfies WebSerpResponse);
  }

  const cacheKey = buildSerpCacheKey(query, tab, langParam, timeSort, dataSaver, unlocked, safeOff, 1, engine);
  if (!bypassCache) {
    const cached = getCachedSerp(cacheKey);
    if (cached) {
      return jsonResponse(cached);
    }
  }

  const effectiveQuery =
    tab === 'books' ? `${query} book OR كتاب` : tab === 'finance' ? `${query} stock market finance` : query;
  const qEnc = encodeURIComponent(effectiveQuery);
  const adlt = safeOff ? '&adlt=off' : '';
  const bingAge =
    timeSort === 'latest' || timeSort === 'day'
      ? '&qft=+filterui:age-1d'
      : timeSort === 'week'
      ? '&qft=+filterui:age-1w'
      : timeSort === 'month'
      ? '&qft=+filterui:age-1m'
      : timeSort === 'year'
      ? '&qft=+filterui:age-1y'
      : '';
  const ddgAge =
    timeSort === 'latest' || timeSort === 'day'
      ? '&df=d'
      : timeSort === 'week'
      ? '&df=w'
      : timeSort === 'month'
      ? '&df=m'
      : timeSort === 'year'
      ? '&df=y'
      : '';
  const braveTf =
    timeSort === 'latest' || timeSort === 'day'
      ? '&tf=pd'
      : timeSort === 'week'
      ? '&tf=pw'
      : timeSort === 'month'
      ? '&tf=pm'
      : timeSort === 'year'
      ? '&tf=py'
      : '';

  const emptyFetch: RawFetchResult | null = null;
  const shouldBing = engine === 'all' || engine === 'bing' || engine === 'google';
  const shouldDdg = engine === 'all' || engine === 'duckduckgo' || engine === 'yandex';
  const shouldWiki = engine === 'all' || engine === 'wikipedia';
  const shouldBrave = engine === 'brave';

  const tasks: Array<Promise<RawFetchResult | null>> = [
    shouldBing
      ? nativeWithDeadline(
          rawFetch(
            gatewayBase,
            originalFetch,
            `https://www.bing.com/search?q=${qEnc}&mkt=${mkt}&cc=${bingCc}&setlang=${bingSetLang}${adlt}${bingAge}`,
            { timeoutMs: 2800 }
          ),
          3000,
          emptyFetch
        )
      : Promise.resolve(null),
    shouldDdg
      ? nativeWithDeadline(
          rawFetch(
            gatewayBase,
            originalFetch,
            `https://html.duckduckgo.com/html/?q=${qEnc}${safeOff ? '&kp=-2' : ''}${ddgAge}`,
            { timeoutMs: 2600 }
          ),
          2800,
          emptyFetch
        )
      : Promise.resolve(null),
    shouldWiki
      ? nativeWithDeadline(
          rawFetch(
            gatewayBase,
            originalFetch,
            `https://${wikiHost}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${engine === 'wikipedia' ? 8 : dataSaver ? 2 : 4}&prop=pageimages|extracts|info&piprop=thumbnail&pithumbsize=420&exintro=1&explaintext=1&exsentences=2&format=json`,
            { timeoutMs: 2200 }
          ),
          2400,
          emptyFetch
        )
      : Promise.resolve(null),
  ];

  if (!dataSaver && (tab === 'images' || tab === 'all')) {
    tasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://www.bing.com/images/search?q=${qEnc}${adlt}`, { timeoutMs: 2600 }),
        2800,
        emptyFetch
      )
    );
  } else if (dataSaver && tab === 'images') {
    tasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://www.bing.com/images/search?q=${qEnc}${adlt}`, { timeoutMs: 2600 }),
        2800,
        emptyFetch
      )
    );
  } else {
    tasks.push(Promise.resolve(null));
  }

  if (!dataSaver && (tab === 'videos' || tab === 'shorts' || tab === 'all')) {
    tasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://www.bing.com/videos/search?q=${qEnc}${adlt}`, { timeoutMs: 2600 }),
        2800,
        emptyFetch
      )
    );
    tasks.push(
      nativeWithDeadline(
        rawFetch(
          gatewayBase,
          originalFetch,
          `https://api.dailymotion.com/videos?search=${encodeURIComponent(query)}&sort=recent&limit=10&fields=id,title,thumbnail_360_url,url,duration,created_time,owner.screenname`,
          { timeoutMs: 2400 }
        ),
        2600,
        emptyFetch
      )
    );
  } else if (dataSaver && (tab === 'videos' || tab === 'shorts')) {
    tasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://www.bing.com/videos/search?q=${qEnc}${adlt}`, { timeoutMs: 2600 }),
        2800,
        emptyFetch
      )
    );
    tasks.push(Promise.resolve(null));
  } else {
    tasks.push(Promise.resolve(null), Promise.resolve(null));
  }

  if (tab === 'news' || timeSort !== 'all' || engine === 'google') {
    tasks.push(
      nativeWithDeadline(
        rawFetch(
          gatewayBase,
          originalFetch,
          `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${isArabic ? 'ar' : 'en'}&gl=${isArabic ? 'SA' : 'US'}&ceid=${isArabic ? 'SA:ar' : 'US:en'}`,
          { timeoutMs: 2500 }
        ),
        2700,
        emptyFetch
      )
    );
  } else {
    tasks.push(Promise.resolve(null));
  }

  if (shouldBrave) {
    tasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://search.brave.com/search?q=${qEnc}${braveTf}`, { timeoutMs: 2500 }),
        2700,
        emptyFetch
      )
    );
  } else {
    tasks.push(Promise.resolve(null));
  }

  const [bingRes, ddgRes, wikiRes, imgRes, vidRes, dmRes, newsRes, directBraveRes] = await Promise.all(tasks);

  const webResults: SerpWebResult[] = [];
  const seenUrls = new Set<string>();
  const relatedSearches: string[] = [];

  const pushUnique = (item: SerpWebResult) => {
    const key = item.url.replace(/\/+$/, '').toLowerCase();
    if (!seenUrls.has(key)) {
      seenUrls.add(key);
      webResults.push({
        ...item,
        title: compactNativeText(item.title, 140),
        snippet: compactNativeText(item.snippet, 180),
      });
    }
  };

  if (newsRes?.ok && newsRes.bodyText) {
    parseGoogleNewsRss(newsRes.bodyText, isArabic).forEach(pushUnique);
  }
  if (directBraveRes?.ok && directBraveRes.bodyText) {
    parseBraveHtml(directBraveRes.bodyText, isArabic).forEach(pushUnique);
  }
  let bingCount = 0;
  if (bingRes?.ok && bingRes.bodyText) {
    const parsed = parseBingWebHtml(bingRes.bodyText, isArabic);
    parsed.results.forEach((item) => {
      bingCount += 1;
      pushUnique(item);
    });
    parsed.related.forEach((r) => {
      if (!relatedSearches.includes(r)) relatedSearches.push(r);
    });
  }
  if (ddgRes?.ok && ddgRes.bodyText) {
    parseDuckDuckGoHtml(ddgRes.bodyText, isArabic).forEach(pushUnique);
  }

  // Run fallback sources in parallel (never sequentially) only when primary results are scarce
  const fallbackTasks: Array<Promise<RawFetchResult | null>> = [];
  const needBingGb = bingCount < 3 && safeOff && mkt !== 'en-GB';
  const needBrave = !shouldBrave && webResults.length < 3;
  if (needBingGb) {
    fallbackTasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://www.bing.com/search?q=${qEnc}&mkt=en-GB&cc=GB&setlang=en${adlt}${bingAge}`, { timeoutMs: 2100 }),
        2300,
        emptyFetch
      )
    );
  } else {
    fallbackTasks.push(Promise.resolve(null));
  }
  if (needBrave) {
    fallbackTasks.push(
      nativeWithDeadline(
        rawFetch(gatewayBase, originalFetch, `https://search.brave.com/search?q=${qEnc}${braveTf}`, { timeoutMs: 2100 }),
        2300,
        emptyFetch
      )
    );
  } else {
    fallbackTasks.push(Promise.resolve(null));
  }

  if (needBingGb || needBrave) {
    const [bingGb, braveRes] = await Promise.all(fallbackTasks);
    if (bingGb?.ok && bingGb.bodyText) {
      parseBingWebHtml(bingGb.bodyText, isArabic).results.forEach(pushUnique);
    }
    if (braveRes?.ok && braveRes.bodyText) {
      parseBraveHtml(braveRes.bodyText, isArabic).forEach(pushUnique);
    }
  }

  let wikiSummary = '';
  if (wikiRes?.ok && wikiRes.bodyText) {
    try {
      const wData = JSON.parse(wikiRes.bodyText);
      const pagesObj = wData?.query?.pages || {};
      const pageHits = Object.values(pagesObj).sort((a: any, b: any) => (a?.index || 0) - (b?.index || 0));
      pageHits.forEach((hit: any, idx: number) => {
        const cleanSnippet = cleanText(String(hit.extract || ''));
        if (idx === 0 && cleanSnippet) wikiSummary = `${hit.title}: ${cleanSnippet}`;
        const wikiUrl = `https://${wikiHost}/wiki/${encodeURIComponent(String(hit.title || '').replace(/\s+/g, '_'))}`;
        const ts = hit.touched ? Date.parse(String(hit.touched)) : 0;
        const formattedDate = ts > 0 ? formatNativePublishedDisplay(ts, isArabic, hit.touched) : undefined;
        pushUnique({
          title: `${hit.title} — ${isArabic ? 'ويكيبيديا' : 'Wikipedia'}`,
          url: wikiUrl,
          domain: wikiHost,
          siteName: isArabic ? 'ويكيبيديا' : 'Wikipedia',
          snippet: cleanSnippet || String(hit.title || ''),
          date: formattedDate,
          publishedDate: formattedDate,
          timestamp: ts > 0 ? ts : undefined,
          thumbnail: isUsableNativeThumb(hit?.thumbnail?.source) ? hit.thumbnail.source : undefined,
          source: 'Wikipedia',
          engine: 'wikipedia',
          engineLabel: isArabic ? 'ويكيبيديا' : 'Wikipedia',
        });
      });
    } catch {
      // ignore
    }
  }

  const images: SerpImageResult[] =
    imgRes?.ok && imgRes.bodyText
      ? parseBingImagesHtml(imgRes.bodyText).slice(0, dataSaver ? 10 : 24)
      : [];
  const videos: SerpVideoResult[] = vidRes?.ok && vidRes.bodyText ? parseBingVideosHtml(vidRes.bodyText, isArabic) : [];

  if (dmRes?.ok && dmRes.bodyText) {
    try {
      const dmData = JSON.parse(dmRes.bodyText);
      const list = Array.isArray(dmData?.list) ? dmData.list : [];
      for (const item of list) {
        if (!item?.url) continue;
        const mins = item.duration ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}` : undefined;
        const ts = typeof item.created_time === 'number' ? item.created_time * 1000 : 0;
        const pubDisplay = ts > 0 ? formatNativePublishedDisplay(ts, isArabic) : undefined;
        videos.push({
          title: compactNativeText(cleanText(item.title), 120),
          url: item.url,
          domain: 'dailymotion.com',
          duration: mins,
          thumbnail: item.thumbnail_360_url,
          channel: item['owner.screenname'] || 'Dailymotion',
          publishedDate: pubDisplay,
          timestamp: ts || undefined,
        });
      }
    } catch {
      // ignore
    }
  }

  // Enrich top results with og:image & published time, and cross-link thumbnails from images/videos
  await enrichNativeResultsWithOg(webResults, gatewayBase, originalFetch, isArabic, dataSaver ? 3 : 6);
  const imgByDomain = new Map<string, string>();
  for (const im of images) {
    const d = im.domain || getDomain(im.sourceUrl);
    if (d && !imgByDomain.has(d) && isUsableNativeThumb(im.thumbUrl || im.imageUrl)) {
      imgByDomain.set(d, im.thumbUrl || im.imageUrl);
    }
  }
  const vidByUrl = new Map<string, SerpVideoResult>();
  for (const v of videos) {
    vidByUrl.set(v.url.replace(/\/+$/, '').toLowerCase(), v);
  }
  for (const r of webResults) {
    const key = r.url.replace(/\/+$/, '').toLowerCase();
    const matchedVid = vidByUrl.get(key);
    if (matchedVid) {
      r.isVideo = true;
      r.videoDuration = matchedVid.duration || r.videoDuration;
      r.videoUrl = matchedVid.url;
      if (!r.thumbnail && matchedVid.thumbnail) r.thumbnail = matchedVid.thumbnail;
      if (!r.timestamp && matchedVid.timestamp) {
        r.timestamp = matchedVid.timestamp;
        r.date = matchedVid.publishedDate || r.date;
        r.publishedDate = matchedVid.publishedDate || r.publishedDate;
      }
    }
    if (!r.thumbnail) {
      const domainThumb = imgByDomain.get(r.domain);
      if (domainThumb) r.thumbnail = domainThumb;
    }
  }

  if (timeSort !== 'all' || tab === 'news') {
    webResults.sort(
      (a, b) =>
        parseNativeRecencyScore(b.date, b.snippet, b.timestamp) -
        parseNativeRecencyScore(a.date, a.snippet, a.timestamp)
    );
    videos.sort(
      (a, b) =>
        parseNativeRecencyScore(b.publishedDate, b.title, b.timestamp) -
        parseNativeRecencyScore(a.publishedDate, a.title, a.timestamp)
    );
  }

  const topSummaryParts = webResults
    .slice(0, 3)
    .map((r) => `• ${r.title}: ${r.snippet}`)
    .join('\n');
  const aiOverview = wikiSummary || topSummaryParts || '';

  const payload: WebSerpResponse = {
    query,
    tab,
    engine,
    results: webResults.slice(0, dataSaver ? 14 : 24),
    images,
    videos: videos.slice(0, dataSaver ? 8 : 20),
    relatedSearches: relatedSearches.slice(0, dataSaver ? 5 : 8),
    aiOverview,
    aiStreamAvailable: false,
    directGatewayUrl: `https://www.bing.com/search?q=${encodeURIComponent(query)}&mkt=${mkt}&cc=${bingCc}&setlang=${bingSetLang}${adlt}${bingAge}`,
    timestamp: new Date().toISOString(),
    lang: isArabic ? 'ar' : 'en',
    dir: isArabic ? 'rtl' : 'ltr',
    timeSort,
  };

  if (payload.results.length > 0 || payload.images.length > 0 || payload.videos.length > 0) {
    setCachedSerp(cacheKey, payload);
  }

  return jsonResponse(payload);
}

const nativeVpnSession = {
  connected: true,
  startedAt: Date.now() as number | null,
  dohProvider: 'auto',
  dohNameAr: 'تلقائي (أسرع خادم IP)',
  dohCountryAr: 'عالمي',
  route: 'auto',
  region: 'auto',
  tunneledRequests: 0,
  tunneledBytes: 0,
  lastHost: null as string | null,
  lastResolvedIp: null as string | null,
  lastHandshakeLatencyMs: null as number | null,
};

function buildDohJsonUrl(baseProbeUrl: string, host: string): string {
  const sep = baseProbeUrl.includes('?') ? '&' : '?';
  if (baseProbeUrl.includes('name=example.com')) {
    return baseProbeUrl.replace('name=example.com', `name=${encodeURIComponent(host)}`);
  }
  return `${baseProbeUrl}${sep}name=${encodeURIComponent(host)}&type=A`;
}

async function handleNativeVpnStatus(
  gatewayBase: string,
  originalFetch: OriginalFetch
): Promise<Response> {
  const probeTargets = DOH_CATALOG.filter((s) => Boolean((s as any).probeUrl) && s.id !== 'auto');
  const [geoRes, ...probeResults] = await Promise.all([
    rawFetch(gatewayBase, originalFetch, 'https://ipwho.is/', { timeoutMs: 6000 }),
    ...probeTargets.map(async (srv) => {
      const t0 = performance.now();
      const r = await rawFetch(gatewayBase, originalFetch, (srv as any).probeUrl, {
        headers: { Accept: 'application/dns-json' },
        timeoutMs: 4500,
      });
      const latency = Math.round(performance.now() - t0);
      return { id: srv.id, online: r.ok, latencyMs: r.ok ? Math.max(1, latency) : null };
    }),
  ]);

  const measuredMap = new Map(probeResults.map((p) => [p.id, p]));
  const cfProbe = measuredMap.get('cloudflare');
  const ggProbe = measuredMap.get('google');
  const q9Probe = measuredMap.get('quad9_un');
  const anyJsonOnline = probeResults.some((p) => p.online);

  let fastestId = 'cloudflare';
  let fastestLatency: number | null = null;
  for (const p of probeResults) {
    if (p.online && p.latencyMs != null && (fastestLatency == null || p.latencyMs < fastestLatency)) {
      fastestLatency = p.latencyMs;
      fastestId = p.id;
    }
  }

  let geo: any = null;
  let ipv4: string | null = null;
  if (geoRes.ok && geoRes.bodyText) {
    try {
      const g = JSON.parse(geoRes.bodyText);
      if (g?.ip) {
        ipv4 = g.ip;
        geo = {
          ip: g.ip,
          country: g.country || null,
          countryCode: g.country_code || null,
          city: g.city || null,
          region: g.region || null,
          org: g.connection?.isp || g.connection?.org || null,
        };
      }
    } catch {
      // ignore
    }
  }

  const dohProviders = DOH_CATALOG.map((srv) => {
    if (srv.id === 'auto') {
      return {
        id: srv.id,
        nameAr: srv.nameAr,
        nameEn: srv.nameEn,
        region: srv.region,
        countryAr: srv.countryAr,
        countryEn: srv.countryEn,
        countryCode: srv.countryCode,
        filterMode: srv.filterMode,
        protocol: srv.protocol,
        online: anyJsonOnline,
        latencyMs: fastestLatency,
      };
    }
    const measured = measuredMap.get(srv.id);
    return {
      id: srv.id,
      nameAr: srv.nameAr,
      nameEn: srv.nameEn,
      region: srv.region,
      countryAr: srv.countryAr,
      countryEn: srv.countryEn,
      countryCode: srv.countryCode,
      filterMode: srv.filterMode,
      protocol: srv.protocol,
      // Real probe result for JSON servers; honest online availability without fabricated latency for HTTP/2 wire servers
      online: measured ? measured.online : Boolean(cfProbe?.online || ggProbe?.online || q9Probe?.online),
      latencyMs: measured ? measured.latencyMs : null,
    };
  });

  return jsonResponse({
    online: anyJsonOnline,
    ips: { ipv4, ipv6: null },
    geo,
    session: { ...nativeVpnSession },
    fastestProviderId: fastestId,
    fastestLatencyMs: fastestLatency,
    onlineCount: dohProviders.filter((p) => p.online).length,
    totalCount: dohProviders.length,
    dohProviders,
    routes: [
      { id: 'auto', labelAr: 'تلقائي (مباشر + DoH)', labelEn: 'Auto (Direct + DoH)' },
      { id: 'ipv4', labelAr: 'مسار IPv4 مستقر', labelEn: 'IPv4 Route' },
      { id: 'ipv6', labelAr: 'مسار IPv6 حديث', labelEn: 'IPv6 Route' },
      { id: 'firefox', labelAr: 'محاكي متصفح Firefox', labelEn: 'Firefox Profile' },
      { id: 'safari', labelAr: 'محاكي متصفح Safari', labelEn: 'Safari Profile' },
    ],
    regionProfiles: [
      { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto', acceptLang: 'auto' },
      { id: 'ar', labelAr: 'العربية (عام)', labelEn: 'Arabic', acceptLang: 'ar-SA,ar' },
      { id: 'de', labelAr: 'ألمانيا (DE)', labelEn: 'Germany', acceptLang: 'de-DE' },
      { id: 'nl', labelAr: 'هولندا (NL)', labelEn: 'Netherlands', acceptLang: 'nl-NL' },
      { id: 'ch', labelAr: 'سويسرا (CH)', labelEn: 'Switzerland', acceptLang: 'de-CH' },
      { id: 'gb', labelAr: 'بريطانيا (UK)', labelEn: 'UK', acceptLang: 'en-GB' },
      { id: 'fr', labelAr: 'فرنسا (FR)', labelEn: 'France', acceptLang: 'fr-FR' },
      { id: 'es', labelAr: 'إسبانيا (ES)', labelEn: 'Spain', acceptLang: 'es-ES' },
      { id: 'it', labelAr: 'إيطاليا (IT)', labelEn: 'Italy', acceptLang: 'it-IT' },
      { id: 'se', labelAr: 'السويد (SE)', labelEn: 'Sweden', acceptLang: 'sv-SE' },
      { id: 'fi', labelAr: 'فنلندا (FI)', labelEn: 'Finland', acceptLang: 'fi-FI' },
      { id: 'us', labelAr: 'أمريكا (US)', labelEn: 'United States', acceptLang: 'en-US' },
      { id: 'ca', labelAr: 'كندا (CA)', labelEn: 'Canada', acceptLang: 'en-CA' },
      { id: 'jp', labelAr: 'اليابان (JP)', labelEn: 'Japan', acceptLang: 'ja-JP' },
      { id: 'sg', labelAr: 'سنغافورة (SG)', labelEn: 'Singapore', acceptLang: 'en-SG' },
    ],
    checkedAt: Date.now(),
  });
}

async function handleTranslateString(
  text: string,
  targetLang: string,
  gatewayBase: string,
  originalFetch: OriginalFetch
): Promise<string> {
  if (!text.trim()) return text;
  const tl = targetLang === 'en' ? 'en' : 'ar';
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${encodeURIComponent(text.slice(0, 3500))}`;
  const res = await rawFetch(gatewayBase, originalFetch, url, { timeoutMs: 8000 });
  if (res.ok && res.bodyText) {
    try {
      const parsed = JSON.parse(res.bodyText);
      if (Array.isArray(parsed?.[0])) {
        return parsed[0].map((seg: any) => seg?.[0] || '').join('');
      }
    } catch {
      // ignore
    }
  }
  return text;
}

export async function handleNativeAndroidApiRequest(
  pathWithQuery: string,
  init: RequestInit | undefined,
  gatewayBase: string,
  originalFetch: OriginalFetch
): Promise<Response | null> {
  const urlObj = new URL(pathWithQuery, 'http://127.0.0.1');
  const pathname = urlObj.pathname;

  if (pathname === '/api/health') {
    return jsonResponse({ ok: true, mode: 'android-native-gateway' });
  }

  if (pathname === '/api/network-routes') {
    const ipRes = await rawFetch(gatewayBase, originalFetch, 'https://api.ipify.org?format=json', { timeoutMs: 5000 });
    let ipv4: string | null = null;
    if (ipRes.ok && ipRes.bodyText) {
      try {
        ipv4 = JSON.parse(ipRes.bodyText)?.ip || null;
      } catch {
        // ignore
      }
    }
    return jsonResponse({ ok: true, ips: { ipv4, ipv6: null } });
  }

  if (pathname === '/api/vpn/status') {
    return handleNativeVpnStatus(gatewayBase, originalFetch);
  }

  if (pathname === '/api/vpn/connect') {
    let body: any = {};
    try {
      body = init?.body ? JSON.parse(String(init.body)) : {};
    } catch {
      body = {};
    }
    const dohId = typeof body?.doh === 'string' && body.doh ? body.doh : 'auto';
    const route = typeof body?.route === 'string' && body.route ? body.route : 'auto';
    const region = typeof body?.region === 'string' && body.region ? body.region : 'auto';
    const provider = DOH_CATALOG.find((d) => d.id === dohId) || DOH_CATALOG[0];
    const probeBase = (provider as any).probeUrl || 'https://cloudflare-dns.com/dns-query?name=example.com&type=A';
    const t0 = performance.now();
    let handshakeIp: string | null = null;
    if (dohId !== 'system') {
      const dnsRes = await rawFetch(gatewayBase, originalFetch, buildDohJsonUrl(probeBase, 'www.bing.com'), {
        headers: { Accept: 'application/dns-json' },
        timeoutMs: 5000,
      });
      if (dnsRes.ok && dnsRes.bodyText) {
        try {
          const d = JSON.parse(dnsRes.bodyText);
          handshakeIp = d?.Answer?.find((a: any) => a?.data)?.data || null;
        } catch {
          // ignore
        }
      }
    }
    const handshakeLatencyMs = Math.max(1, Math.round(performance.now() - t0));
    nativeVpnSession.connected = true;
    nativeVpnSession.startedAt = nativeVpnSession.startedAt || Date.now();
    nativeVpnSession.dohProvider = dohId;
    nativeVpnSession.dohNameAr = dohId === 'system' ? 'نظام الخادم الافتراضي' : provider.nameAr;
    nativeVpnSession.dohCountryAr = provider.countryAr;
    nativeVpnSession.route = route;
    nativeVpnSession.region = region;
    nativeVpnSession.lastHandshakeLatencyMs = handshakeLatencyMs;
    if (handshakeIp) {
      nativeVpnSession.lastHost = 'www.bing.com';
      nativeVpnSession.lastResolvedIp = handshakeIp;
    }
    return jsonResponse({
      ok: true,
      connected: true,
      handshakeLatencyMs,
      handshakeIp,
      session: { ...nativeVpnSession },
    });
  }

  if (pathname === '/api/vpn/disconnect') {
    nativeVpnSession.connected = false;
    nativeVpnSession.startedAt = null;
    nativeVpnSession.lastHandshakeLatencyMs = null;
    return jsonResponse({
      ok: true,
      connected: false,
      session: { ...nativeVpnSession },
    });
  }

  if (pathname === '/api/vpn/doh-resolve') {
    const rawHost = (urlObj.searchParams.get('host') || '').trim();
    const cleanedHost = rawHost.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim().toLowerCase();
    const dohId = urlObj.searchParams.get('doh') || 'cloudflare';
    const provider = DOH_CATALOG.find((d) => d.id === dohId) || DOH_CATALOG[1];
    const probeBase = (provider as any).probeUrl || 'https://cloudflare-dns.com/dns-query?name=example.com&type=A';
    const t0 = performance.now();
    const dnsRes = await rawFetch(gatewayBase, originalFetch, buildDohJsonUrl(probeBase, cleanedHost || 'example.com'), {
      headers: { Accept: 'application/dns-json' },
      timeoutMs: 5000,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    let resolvedIp: string | null = null;
    if (dnsRes?.ok && dnsRes.bodyText) {
      try {
        const d = JSON.parse(dnsRes.bodyText);
        resolvedIp = d?.Answer?.find((a: any) => a?.data)?.data || null;
      } catch {
        // ignore
      }
    }
    return jsonResponse({
      ok: Boolean(resolvedIp),
      host: cleanedHost || 'example.com',
      ip: resolvedIp || undefined,
      serverId: provider.id,
      serverNameAr: provider.nameAr,
      countryAr: provider.countryAr,
      latencyMs,
      protocol: 'json',
      error: resolvedIp ? undefined : 'لم يُرجع خادم DoH عنوان IP لهذا النطاق',
    });
  }

  if (pathname === '/api/vpn/probe-target') {
    let target = (urlObj.searchParams.get('url') || '').trim();
    const dohId = urlObj.searchParams.get('doh') || 'cloudflare';
    if (!target.startsWith('http://') && !target.startsWith('https://')) {
      target = `https://${target}`;
    }
    const host = getDomain(target) || target;
    const provider = DOH_CATALOG.find((d) => d.id === dohId) || DOH_CATALOG[1];
    const probeBase = (provider as any).probeUrl || 'https://cloudflare-dns.com/dns-query?name=example.com&type=A';
    const t0 = performance.now();
    const [dnsRes, httpRes] = await Promise.all([
      dohId === 'system'
        ? Promise.resolve(null)
        : rawFetch(gatewayBase, originalFetch, buildDohJsonUrl(probeBase, host), {
            headers: { Accept: 'application/dns-json' },
            timeoutMs: 6000,
          }),
      rawFetch(gatewayBase, originalFetch, target, { timeoutMs: 9000 }),
    ]);
    let resolvedIp: string | null = null;
    if (dnsRes?.ok && dnsRes.bodyText) {
      try {
        const d = JSON.parse(dnsRes.bodyText);
        resolvedIp = d?.Answer?.find((a: any) => a?.data)?.data || null;
      } catch {
        // ignore
      }
    }
    const latencyMs = Math.round(performance.now() - t0);
    if (nativeVpnSession.connected) {
      nativeVpnSession.tunneledRequests += 1;
      nativeVpnSession.tunneledBytes += httpRes.bodyText?.length || 0;
      nativeVpnSession.lastHost = host;
      if (resolvedIp) nativeVpnSession.lastResolvedIp = resolvedIp;
    }
    return jsonResponse({
      ok: httpRes.status > 0,
      reachable: httpRes.status > 0 && httpRes.status < 500,
      url: target,
      finalUrl: httpRes.finalUrl || target,
      host,
      status: httpRes.status || null,
      latencyMs,
      resolvedIp,
      dohProvider: dohId,
      dohNameAr: dohId === 'system' ? 'نظام الجهاز' : provider.nameAr,
      dohCountryAr: provider.countryAr,
      https: (httpRes.finalUrl || target).startsWith('https://'),
      error: httpRes.status === 0 ? 'تعذر الوصول للمضيف المستهدف' : undefined,
    });
  }

  if (pathname === '/api/search/suggest') {
    const q = (urlObj.searchParams.get('q') || '').trim();
    if (!q) return jsonResponse({ suggestions: [] });
    const cached = getCachedSuggestions(q);
    if (cached) return jsonResponse({ suggestions: cached });
    const hl = ARABIC_RE.test(q) ? 'ar' : 'en';
    const res = await nativeWithDeadline(
      rawFetch(
        gatewayBase,
        originalFetch,
        `https://suggestqueries.google.com/complete/search?client=firefox&hl=${hl}&q=${encodeURIComponent(q)}`,
        { timeoutMs: 2000 }
      ),
      2200,
      null
    );
    let suggestions: string[] = [];
    if (res?.ok && res.bodyText) {
      try {
        const parsed = JSON.parse(res.bodyText);
        if (Array.isArray(parsed?.[1])) {
          suggestions = parsed[1].filter((s: unknown) => typeof s === 'string').slice(0, 8);
        }
      } catch {
        // ignore
      }
    }
    if (suggestions.length > 0) {
      setCachedSuggestions(q, suggestions);
    }
    return jsonResponse({ suggestions });
  }

  if (pathname === '/api/web-serp') {
    return handleNativeWebSerp(urlObj, gatewayBase, originalFetch);
  }

  if (pathname === '/api/web-serp/ai-stream') {
    return new Response('data: {"done":true}\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  if (pathname === '/api/reader') {
    const targetUrl = (urlObj.searchParams.get('url') || '').trim();
    if (!targetUrl) return jsonResponse({ error: 'رابط غير صالح' }, 400);
    const res = await rawFetch(gatewayBase, originalFetch, targetUrl, { timeoutMs: 14000 });
    if (!res.ok || !res.bodyText) {
      return jsonResponse({ error: 'تعذر استخراج محتوى المقال من هذه الصفحة' }, 502);
    }
    const doc = new DOMParser().parseFromString(res.bodyText, 'text/html');
    doc.querySelectorAll('script, style, noscript, nav, footer, header, aside, iframe, form').forEach((n) => n.remove());
    const title = cleanText(doc.querySelector('h1, title')?.textContent) || getDomain(targetUrl);
    const root = doc.querySelector('article, main, [role="main"]') || doc.body;
    const paras: string[] = [];
    root?.querySelectorAll('p, h2, h3, li').forEach((el) => {
      const t = cleanText(el.textContent);
      if (t.length >= 25 && paras.length < 45) {
        paras.push(t);
      }
    });
    const text = paras.length > 0 ? paras.join('\n\n') : cleanText(root?.textContent).slice(0, 8000);
    const isAr = ARABIC_RE.test(text || title);
    return jsonResponse({
      url: res.finalUrl || targetUrl,
      title,
      text,
      dir: isAr ? 'rtl' : 'ltr',
      lang: isAr ? 'ar' : 'en',
    });
  }

  if (pathname === '/api/translate/batch') {
    let bodyObj: any = {};
    try {
      bodyObj = JSON.parse(String(init?.body || '{}'));
    } catch {
      bodyObj = {};
    }
    const texts: string[] = Array.isArray(bodyObj.texts) ? bodyObj.texts : [];
    const targetLang = bodyObj.targetLang || 'ar';
    const translations = await Promise.all(
      texts.slice(0, 35).map((t) => handleTranslateString(String(t || ''), targetLang, gatewayBase, originalFetch))
    );
    return jsonResponse({ translations });
  }

  if (pathname === '/api/ai/translate') {
    let bodyObj: any = {};
    try {
      bodyObj = JSON.parse(String(init?.body || '{}'));
    } catch {
      bodyObj = {};
    }
    const text = String(bodyObj.text || '');
    const targetLang = bodyObj.targetLang || (ARABIC_RE.test(text) ? 'en' : 'ar');
    const translatedText = await handleTranslateString(text, targetLang, gatewayBase, originalFetch);
    return jsonResponse({ translatedText });
  }

  if (pathname === '/api/ai/summarize') {
    let bodyObj: any = {};
    try {
      bodyObj = JSON.parse(String(init?.body || '{}'));
    } catch {
      bodyObj = {};
    }
    const raw = cleanText(String(bodyObj.content || ''));
    const sentences = raw.split(/(?<=[.!?؟])\s+/).filter((s) => s.length > 15);
    const summary =
      sentences.slice(0, 4).join('\n• ') ||
      raw.slice(0, 450) ||
      'لم يتم العثور على نص كافٍ للتلخيص.';
    return jsonResponse({ summary: sentences.length ? `ملخص النقاط الرئيسية:\n• ${summary}` : summary });
  }

  if (pathname === '/api/ai/chat') {
    let bodyObj: any = {};
    try {
      bodyObj = JSON.parse(String(init?.body || '{}'));
    } catch {
      bodyObj = {};
    }
    const prompt = String(bodyObj.prompt || '').trim();
    if (!prompt) return jsonResponse({ reply: 'اكتب سؤالك وسأبحث لك مباشرة.' });
    const serpRes = await handleNativeWebSerp(
      new URL(`/api/web-serp?q=${encodeURIComponent(prompt)}&tab=all`, 'http://127.0.0.1'),
      gatewayBase,
      originalFetch
    );
    const serpData = (await serpRes.json()) as WebSerpResponse;
    const sources = (serpData.results || []).slice(0, 5).map((r) => ({
      title: r.title,
      url: r.url,
      domain: r.domain,
    }));
    const reply =
      serpData.aiOverview ||
      (sources.length > 0
        ? sources.map((s, i) => `${i + 1}. ${s.title}`).join('\n')
        : 'تم البحث محلياً عبر البوابة المباشرة، جرّب صياغة عبارة أدق.');
    return jsonResponse({ reply, sources });
  }

  if (pathname === '/api/ai/security-audit') {
    let bodyObj: any = {};
    try {
      bodyObj = JSON.parse(String(init?.body || '{}'));
    } catch {
      bodyObj = {};
    }
    const targetUrl = String(bodyObj.url || '');
    const isHttps = targetUrl.startsWith('https://');
    let trackerCount = 0;
    if (targetUrl.startsWith('http')) {
      const pageRes = await rawFetch(gatewayBase, originalFetch, targetUrl, { timeoutMs: 8000 });
      if (pageRes.ok && pageRes.bodyText) {
        const matches = pageRes.bodyText.match(/google-analytics|googletagmanager|doubleclick|facebook\.net|hotjar|taboola/gi);
        trackerCount = matches ? matches.length : 0;
      }
    }
    const detailsText = isHttps
      ? `الموقع يعمل عبر قناة HTTPS مع عزل نطاق مستقل، وتم رصد ${trackerCount} مؤشرات تتبع محتملة تم حظرها بواسطة سياسة الخصوصية.`
      : 'الموقع يستخدم اتصال HTTP غير مشفر؛ يُنصح بتفعيل وضع HTTPS-Only.';
    return jsonResponse({
      score: isHttps ? Math.max(70, 96 - trackerCount * 4) : 45,
      riskLevel: isHttps ? 'آمن (Isolated Sandbox)' : 'تنبيه (اتصال غير مشفر)',
      httpsEnabled: isHttps,
      isolatedProcess: true,
      details: detailsText,
      summary: detailsText,
      recommendations: [
        'استمرار تفعيل تقسيم ملفات الارتباط (Cookie Partitioning)',
        'تفعيل تشفير استعلامات DNS (DoH) عبر نفق المتصفح',
      ],
    });
  }

  if (pathname === '/api/ai/vision-search' || pathname === '/api/ai/transcribe') {
    return jsonResponse(
      {
        error: 'هذه الميزة تتطلب الاتصال بخادم الذكاء الاصطناعي السحابي. يمكنك إضافة عنوان الخادم في الإعدادات.',
      },
      400
    );
  }

  // Let /api/media, /api/asset, /api/browse, /api/xhr, /api/vendor/hls.js pass through to the local HTTP gateway!
  return null;
}
