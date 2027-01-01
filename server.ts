import express from 'express';
import http from 'http';
import https from 'https';
import http2 from 'http2';
import zlib from 'zlib';
import dns from 'dns/promises';
import net from 'net';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Middleware for parsing JSON and URL-encoded form payloads
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Allowlist Capacitor Android / iOS WebView origins so APK builds reach /api/* cleanly
const NATIVE_APP_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
]);

app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && NATIVE_APP_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
  }
  next();
});

// Shared Gemini clients
let geminiCooldownUntil = 0;

// Bounded in-memory LRU caches for ultra-fast browsing, search, and media display
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  constructor(private maxEntries: number) {}

  get(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.map.has(key)) this.map.delete(key);
    while (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
      else break;
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  deleteWhere(predicate: (key: string) => boolean): void {
    for (const key of Array.from(this.map.keys())) {
      if (predicate(key)) {
        this.map.delete(key);
      }
    }
  }
}

const browseHtmlCache = new BoundedTtlCache<{ html: string; finalUrl: string; status: number }>(350);
const mediaAssetCache = new BoundedTtlCache<{ buf: Buffer; contentType: string }>(400);
const cssAssetCache = new BoundedTtlCache<{ css: string; contentType: string }>(300);
const dohCache = new BoundedTtlCache<string>(500);
const serpResponseCache = new BoundedTtlCache<Record<string, any>>(400);
const suggestResponseCache = new BoundedTtlCache<string[]>(500);
const inFlightSerpRequests = new Map<string, Promise<Record<string, any>>>();
const translationCache = new BoundedTtlCache<string>(1000);

// Pooled Keep-Alive agents eliminate repeated TCP+TLS handshakes during search and browsing
const keepAliveHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 16, timeout: 15000 });
const keepAliveHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 16, timeout: 15000 });

const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
};

const getAudioGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
};

type ConnectionRouteId = 'auto' | 'ipv4' | 'ipv6' | 'firefox' | 'safari';

const serverEgressIps: { ipv4: string | null; ipv6: string | null; updatedAt: number } = {
  ipv4: null,
  ipv6: null,
  updatedAt: 0,
};

async function refreshServerEgressIps(): Promise<{ ipv4: string | null; ipv6: string | null }> {
  if (serverEgressIps.updatedAt && Date.now() - serverEgressIps.updatedAt < 300_000) {
    return { ipv4: serverEgressIps.ipv4, ipv6: serverEgressIps.ipv6 };
  }
  const probe = (host: string, family: 4 | 6) =>
    new Promise<string | null>((resolve) => {
      const req = https.request({ hostname: host, path: '/', family, timeout: 3000, maxHeaderSize: 65536 }, (r) => {
        let out = '';
        r.on('data', (c) => (out += c));
        r.on('end', () => resolve(out.trim() || null));
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
      req.end();
    });
  const [v4, v6] = await Promise.all([probe('api4.ipify.org', 4), probe('api6.ipify.org', 6)]);
  if (v4) serverEgressIps.ipv4 = v4;
  if (v6) serverEgressIps.ipv6 = v6;
  serverEgressIps.updatedAt = Date.now();
  return { ipv4: serverEgressIps.ipv4, ipv6: serverEgressIps.ipv6 };
}

void refreshServerEgressIps();

// Health check & Multi-IP Network Routes inspection endpoints
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
});

app.get('/api/network-routes', async (req, res) => {
  const ips = await refreshServerEgressIps();
  res.json({
    ips,
    routes: [
      { id: 'auto', labelAr: 'تلقائي (تبديل متعدد IPv4/IPv6)', labelEn: 'Auto Multi-IP Pool' },
      { id: 'ipv4', labelAr: `IPv4 مباشر${ips.ipv4 ? ` (${ips.ipv4})` : ''}`, labelEn: `Direct IPv4${ips.ipv4 ? ` (${ips.ipv4})` : ''}` },
      { id: 'ipv6', labelAr: `IPv6 مباشر${ips.ipv6 ? ` (${ips.ipv6.slice(0, 18)}…)` : ''}`, labelEn: `Direct IPv6` },
      { id: 'firefox', labelAr: 'مسار Firefox + IPv4', labelEn: 'Firefox Gecko + IPv4' },
      { id: 'safari', labelAr: 'مسار Safari + IPv4', labelEn: 'Safari macOS + IPv4' },
    ],
  });
});

type GlobalDohRegion = 'global' | 'na' | 'eu' | 'asia';
type DohFilterMode = 'unfiltered' | 'adblock' | 'security' | 'privacy';

interface GlobalDohServer {
  id: Exclude<DohProviderId, 'auto' | 'system'>;
  nameAr: string;
  nameEn: string;
  region: GlobalDohRegion;
  countryAr: string;
  countryEn: string;
  countryCode: string;
  filterMode: DohFilterMode;
  protocol: 'json' | 'wire';
  url: string;
}

type DohProviderId =
  | 'auto'
  | 'system'
  | 'cloudflare'
  | 'cf_1001'
  | 'google'
  | 'google_8844'
  | 'quad9_un'
  | 'quad9_un_ip'
  | 'quad9_ecs'
  | 'opendns'
  | 'nextdns'
  | 'mozilla_cf'
  | 'cleanbrowsing'
  | 'he_us'
  | 'wikimedia_us'
  | 'controld_ca'
  | 'cira_ca'
  | 'ch_dig'
  | 'switch_ch'
  | 'applied_at'
  | 'uncensored_dk'
  | 'dismail_de'
  | 'fdn_fr'
  | 'fdn2_fr'
  | 'arn_fr'
  | 'bortzmeyer_fr'
  | 'cz_nic'
  | 'dns4eu_eu'
  | 'restena_lu'
  | 'hostux_lu'
  | 'aa_uk'
  | 'rethink_de'
  | 'yandex_ru'
  | 'libredns_gr'
  | 'adguard_un'
  | 'adguard_un_ip'
  | 'adguard'
  | 'dnsforge_de'
  | 'ffmuc_de'
  | 'dnssb'
  | 'iij_jp'
  | 'tiarap'
  | 'alidns'
  | 'twnic_tw'
  | 'hinet_tw';

// Strictly allowlisted, live-verified global DNS-over-HTTPS servers (no user-supplied DoH URLs)
const GLOBAL_DOH_SERVERS: GlobalDohServer[] = [
  {
    id: 'quad9_un_ip',
    nameAr: 'Quad9 Unfiltered (9.9.9.10)',
    nameEn: 'Quad9 Unfiltered (9.9.9.10)',
    region: 'global',
    countryAr: 'سويسرا / عالمي (IP مباشر)',
    countryEn: 'Switzerland / Global Direct IP',
    countryCode: 'CH',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://9.9.9.10/dns-query',
  },
  {
    id: 'cf_1001',
    nameAr: 'Cloudflare Secondary (1.0.0.1)',
    nameEn: 'Cloudflare Secondary (1.0.0.1)',
    region: 'global',
    countryAr: 'عالمي (Anycast · مجاني)',
    countryEn: 'Global Anycast Free',
    countryCode: 'GL',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://1.0.0.1/dns-query',
  },
  {
    id: 'google_8844',
    nameAr: 'Google Secondary (8.8.4.4)',
    nameEn: 'Google Secondary (8.8.4.4)',
    region: 'global',
    countryAr: 'أمريكا / عالمي (Anycast)',
    countryEn: 'US / Global Anycast',
    countryCode: 'US',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://8.8.4.4/dns-query',
  },
  {
    id: 'adguard_un_ip',
    nameAr: 'AdGuard Unfiltered (94.140.14.140)',
    nameEn: 'AdGuard Unfiltered (94.140.14.140)',
    region: 'eu',
    countryAr: 'قبرص / أوروبا (IP مباشر)',
    countryEn: 'Cyprus / EU Direct IP',
    countryCode: 'CY',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://94.140.14.140/dns-query',
  },
  {
    id: 'quad9_ecs',
    nameAr: 'Quad9 ECS Global (9.9.9.11)',
    nameEn: 'Quad9 ECS Global (9.9.9.11)',
    region: 'global',
    countryAr: 'سويسرا / عالمي (ECS)',
    countryEn: 'Switzerland / Global ECS',
    countryCode: 'CH',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns11.quad9.net/dns-query',
  },
  {
    id: 'dns4eu_eu',
    nameAr: 'DNS4EU Unfiltered (الاتحاد الأوروبي)',
    nameEn: 'DNS4EU Unfiltered (Official EU)',
    region: 'eu',
    countryAr: 'الاتحاد الأوروبي (إسبانيا/ألمانيا/أوروبا)',
    countryEn: 'European Union (ES/DE/EU)',
    countryCode: 'EU',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://unfiltered.joindns4.eu/dns-query',
  },
  {
    id: 'fdn_fr',
    nameAr: 'FDN France #1',
    nameEn: 'FDN France #1',
    region: 'eu',
    countryAr: 'فرنسا (باريس)',
    countryEn: 'France (Paris)',
    countryCode: 'FR',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://ns0.fdn.fr/dns-query',
  },
  {
    id: 'fdn2_fr',
    nameAr: 'FDN France #2',
    nameEn: 'FDN France #2',
    region: 'eu',
    countryAr: 'فرنسا',
    countryEn: 'France',
    countryCode: 'FR',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://ns1.fdn.fr/dns-query',
  },
  {
    id: 'arn_fr',
    nameAr: 'Aquilenet DNS',
    nameEn: 'Aquilenet DNS',
    region: 'eu',
    countryAr: 'فرنسا (بوردو)',
    countryEn: 'France (Bordeaux)',
    countryCode: 'FR',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns.aquilenet.fr/dns-query',
  },
  {
    id: 'bortzmeyer_fr',
    nameAr: 'Bortzmeyer DNS',
    nameEn: 'Bortzmeyer DNS',
    region: 'eu',
    countryAr: 'فرنسا',
    countryEn: 'France',
    countryCode: 'FR',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://doh.bortzmeyer.fr/',
  },
  {
    id: 'cz_nic',
    nameAr: 'CZ.NIC ODVR',
    nameEn: 'CZ.NIC ODVR',
    region: 'eu',
    countryAr: 'التشيك / وسط أوروبا',
    countryEn: 'Czechia / Central EU',
    countryCode: 'CZ',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://odvr.nic.cz/dns-query',
  },
  {
    id: 'switch_ch',
    nameAr: 'SWITCH Swiss DNS',
    nameEn: 'SWITCH Swiss DNS',
    region: 'eu',
    countryAr: 'سويسرا (زيورخ)',
    countryEn: 'Switzerland (Zurich)',
    countryCode: 'CH',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://dns.switch.ch/dns-query',
  },
  {
    id: 'dismail_de',
    nameAr: 'Dismail Privacy DNS',
    nameEn: 'Dismail Privacy DNS',
    region: 'eu',
    countryAr: 'ألمانيا',
    countryEn: 'Germany',
    countryCode: 'DE',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://fdns1.dismail.de/dns-query',
  },
  {
    id: 'rethink_de',
    nameAr: 'RethinkDNS Europe',
    nameEn: 'RethinkDNS Europe',
    region: 'eu',
    countryAr: 'ألمانيا / عالمي',
    countryEn: 'Germany / Global',
    countryCode: 'DE',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://sky.rethinkdns.com/dns-query',
  },
  {
    id: 'restena_lu',
    nameAr: 'RESTENA National DNS',
    nameEn: 'RESTENA National DNS',
    region: 'eu',
    countryAr: 'لوكسمبورغ / أوروبا',
    countryEn: 'Luxembourg / EU',
    countryCode: 'LU',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dnspub.restena.lu/dns-query',
  },
  {
    id: 'hostux_lu',
    nameAr: 'Hostux Privacy DNS',
    nameEn: 'Hostux Privacy DNS',
    region: 'eu',
    countryAr: 'لوكسمبورغ / أوروبا',
    countryEn: 'Luxembourg / EU',
    countryCode: 'LU',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://dns.hostux.net/dns-query',
  },
  {
    id: 'aa_uk',
    nameAr: 'Andrews & Arnold UK',
    nameEn: 'Andrews & Arnold UK',
    region: 'eu',
    countryAr: 'المملكة المتحدة (لندن)',
    countryEn: 'United Kingdom (London)',
    countryCode: 'GB',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns.aa.net.uk/dns-query',
  },
  {
    id: 'yandex_ru',
    nameAr: 'Yandex Basic (77.88.8.8)',
    nameEn: 'Yandex Basic (77.88.8.8)',
    region: 'asia',
    countryAr: 'روسيا / أوراسيا',
    countryEn: 'Russia / Eurasia',
    countryCode: 'RU',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://77.88.8.8/dns-query',
  },
  {
    id: 'hinet_tw',
    nameAr: 'HiNet Taiwan DNS',
    nameEn: 'HiNet Taiwan DNS',
    region: 'asia',
    countryAr: 'تايوان / شرق آسيا',
    countryEn: 'Taiwan / East Asia',
    countryCode: 'TW',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns.hinet.net/dns-query',
  },
  {
    id: 'quad9_un',
    nameAr: 'Quad9 Unsecured (9.9.9.10)',
    nameEn: 'Quad9 Unsecured (9.9.9.10)',
    region: 'global',
    countryAr: 'سويسرا / عالمي (Anycast)',
    countryEn: 'Switzerland / Global Anycast',
    countryCode: 'CH',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns10.quad9.net/dns-query',
  },
  {
    id: 'opendns',
    nameAr: 'Cisco OpenDNS (208.67.222.222)',
    nameEn: 'Cisco OpenDNS (208.67.222.222)',
    region: 'global',
    countryAr: 'عالمي (Anycast)',
    countryEn: 'Global Anycast',
    countryCode: 'GL',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://doh.opendns.com/dns-query',
  },
  {
    id: 'nextdns',
    nameAr: 'NextDNS Anycast',
    nameEn: 'NextDNS Anycast',
    region: 'global',
    countryAr: 'عالمي (Anycast)',
    countryEn: 'Global Anycast',
    countryCode: 'GL',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://dns.nextdns.io/dns-query',
  },
  {
    id: 'he_us',
    nameAr: 'Hurricane Electric DNS',
    nameEn: 'Hurricane Electric DNS',
    region: 'na',
    countryAr: 'الولايات المتحدة',
    countryEn: 'United States',
    countryCode: 'US',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://ordns.he.net/dns-query',
  },
  {
    id: 'ch_dig',
    nameAr: 'Digitale Gesellschaft CH',
    nameEn: 'Digitale Gesellschaft CH',
    region: 'eu',
    countryAr: 'سويسرا',
    countryEn: 'Switzerland',
    countryCode: 'CH',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns.digitale-gesellschaft.ch/dns-query',
  },
  {
    id: 'uncensored_dk',
    nameAr: 'UncensoredDNS Anycast',
    nameEn: 'UncensoredDNS Anycast',
    region: 'eu',
    countryAr: 'الدنمارك / أوروبا',
    countryEn: 'Denmark / EU',
    countryCode: 'DK',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://anycast.uncensoreddns.org/dns-query',
  },
  {
    id: 'applied_at',
    nameAr: 'Applied Privacy DNS',
    nameEn: 'Applied Privacy DNS',
    region: 'eu',
    countryAr: 'النمسا / أوروبا',
    countryEn: 'Austria / EU',
    countryCode: 'AT',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://doh.applied-privacy.net/query',
  },
  {
    id: 'cira_ca',
    nameAr: 'CIRA Canadian Shield',
    nameEn: 'CIRA Canadian Shield',
    region: 'na',
    countryAr: 'كندا',
    countryEn: 'Canada',
    countryCode: 'CA',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://private.canadianshield.cira.ca/dns-query',
  },
  {
    id: 'cloudflare',
    nameAr: 'Cloudflare DoH (1.1.1.1)',
    nameEn: 'Cloudflare DoH (1.1.1.1)',
    region: 'global',
    countryAr: 'عالمي (Anycast)',
    countryEn: 'Global Anycast',
    countryCode: 'GL',
    filterMode: 'unfiltered',
    protocol: 'json',
    url: 'https://cloudflare-dns.com/dns-query',
  },
  {
    id: 'google',
    nameAr: 'Google DoH (8.8.8.8)',
    nameEn: 'Google DoH (8.8.8.8)',
    region: 'global',
    countryAr: 'عالمي (Anycast)',
    countryEn: 'Global Anycast',
    countryCode: 'GL',
    filterMode: 'unfiltered',
    protocol: 'json',
    url: 'https://dns.google/resolve',
  },
  {
    id: 'mozilla_cf',
    nameAr: 'Mozilla TRR (Cloudflare)',
    nameEn: 'Mozilla TRR (Cloudflare)',
    region: 'global',
    countryAr: 'عالمي (خصوصية Firefox)',
    countryEn: 'Global Firefox TRR',
    countryCode: 'GL',
    filterMode: 'privacy',
    protocol: 'json',
    url: 'https://mozilla.cloudflare-dns.com/dns-query',
  },
  {
    id: 'cleanbrowsing',
    nameAr: 'CleanBrowsing Security',
    nameEn: 'CleanBrowsing Security',
    region: 'global',
    countryAr: 'عالمي (حماية التصيد)',
    countryEn: 'Global Security',
    countryCode: 'GL',
    filterMode: 'security',
    protocol: 'wire',
    url: 'https://doh.cleanbrowsing.org/doh/security-filter/',
  },
  {
    id: 'wikimedia_us',
    nameAr: 'Wikimedia Privacy DNS',
    nameEn: 'Wikimedia Privacy DNS',
    region: 'na',
    countryAr: 'الولايات المتحدة',
    countryEn: 'United States',
    countryCode: 'US',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://wikimedia-dns.org/dns-query',
  },
  {
    id: 'controld_ca',
    nameAr: 'ControlD Unfiltered',
    nameEn: 'ControlD Unfiltered',
    region: 'na',
    countryAr: 'كندا',
    countryEn: 'Canada',
    countryCode: 'CA',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://freedns.controld.com/p0',
  },
  {
    id: 'adguard_un',
    nameAr: 'AdGuard Unfiltered',
    nameEn: 'AdGuard Unfiltered',
    region: 'eu',
    countryAr: 'قبرص / أوروبا',
    countryEn: 'Cyprus / EU',
    countryCode: 'CY',
    filterMode: 'unfiltered',
    protocol: 'json',
    url: 'https://unfiltered.adguard-dns.com/resolve',
  },
  {
    id: 'adguard',
    nameAr: 'AdGuard (مانع إعلانات وتتبع)',
    nameEn: 'AdGuard AdBlock',
    region: 'eu',
    countryAr: 'قبرص / أوروبا',
    countryEn: 'Cyprus / EU',
    countryCode: 'CY',
    filterMode: 'adblock',
    protocol: 'json',
    url: 'https://dns.adguard-dns.com/resolve',
  },
  {
    id: 'libredns_gr',
    nameAr: 'LibreDNS',
    nameEn: 'LibreDNS',
    region: 'eu',
    countryAr: 'اليونان',
    countryEn: 'Greece',
    countryCode: 'GR',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://doh.libredns.gr/dns-query',
  },
  {
    id: 'dnsforge_de',
    nameAr: 'DNSForge',
    nameEn: 'DNSForge',
    region: 'eu',
    countryAr: 'ألمانيا',
    countryEn: 'Germany',
    countryCode: 'DE',
    filterMode: 'adblock',
    protocol: 'wire',
    url: 'https://dnsforge.de/dns-query',
  },
  {
    id: 'ffmuc_de',
    nameAr: 'Freifunk München',
    nameEn: 'Freifunk Munich',
    region: 'eu',
    countryAr: 'ألمانيا (ميونخ)',
    countryEn: 'Germany (Munich)',
    countryCode: 'DE',
    filterMode: 'privacy',
    protocol: 'wire',
    url: 'https://doh.ffmuc.net/dns-query',
  },
  {
    id: 'dnssb',
    nameAr: 'DNS.SB',
    nameEn: 'DNS.SB',
    region: 'eu',
    countryAr: 'ألمانيا / أوروبا',
    countryEn: 'Germany / Global',
    countryCode: 'DE',
    filterMode: 'privacy',
    protocol: 'json',
    url: 'https://doh.dns.sb/dns-query',
  },
  {
    id: 'iij_jp',
    nameAr: 'IIJ Public DNS',
    nameEn: 'IIJ Public DNS',
    region: 'asia',
    countryAr: 'اليابان',
    countryEn: 'Japan',
    countryCode: 'JP',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://public.dns.iij.jp/dns-query',
  },
  {
    id: 'tiarap',
    nameAr: 'Tiarap Uncensored',
    nameEn: 'Tiarap Uncensored',
    region: 'asia',
    countryAr: 'سنغافورة',
    countryEn: 'Singapore',
    countryCode: 'SG',
    filterMode: 'unfiltered',
    protocol: 'json',
    url: 'https://doh.tiarap.org/dns-query',
  },
  {
    id: 'alidns',
    nameAr: 'AliDNS',
    nameEn: 'AliDNS',
    region: 'asia',
    countryAr: 'الصين / شرق آسيا',
    countryEn: 'China / East Asia',
    countryCode: 'CN',
    filterMode: 'unfiltered',
    protocol: 'json',
    url: 'https://dns.alidns.com/resolve',
  },
  {
    id: 'twnic_tw',
    nameAr: 'TWNIC Quad101',
    nameEn: 'TWNIC Quad101',
    region: 'asia',
    countryAr: 'تايوان',
    countryEn: 'Taiwan',
    countryCode: 'TW',
    filterMode: 'unfiltered',
    protocol: 'wire',
    url: 'https://dns.twnic.tw/dns-query',
  },
];

const GLOBAL_DOH_MAP = new Map<string, GlobalDohServer>(GLOBAL_DOH_SERVERS.map((s) => [s.id, s]));

const REGION_PROFILES: Array<{ id: string; labelAr: string; labelEn: string; acceptLang: string }> = [
  { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto', acceptLang: 'auto' },
  { id: 'ar', labelAr: 'العربية (عام)', labelEn: 'Arabic', acceptLang: 'ar-SA,ar;q=0.95,en;q=0.6' },
  { id: 'de', labelAr: 'ألمانيا (DE)', labelEn: 'Germany (DE)', acceptLang: 'de-DE,de;q=0.9,en;q=0.8' },
  { id: 'nl', labelAr: 'هولندا (NL)', labelEn: 'Netherlands (NL)', acceptLang: 'nl-NL,nl;q=0.9,en;q=0.8' },
  { id: 'ch', labelAr: 'سويسرا (CH)', labelEn: 'Switzerland (CH)', acceptLang: 'de-CH,de;q=0.9,fr-CH;q=0.8,en;q=0.7' },
  { id: 'gb', labelAr: 'بريطانيا (UK)', labelEn: 'UK (EN)', acceptLang: 'en-GB,en;q=0.95' },
  { id: 'fr', labelAr: 'فرنسا (FR)', labelEn: 'France (FR)', acceptLang: 'fr-FR,fr;q=0.9,en;q=0.8' },
  { id: 'es', labelAr: 'إسبانيا (ES)', labelEn: 'Spain (ES)', acceptLang: 'es-ES,es;q=0.9,en;q=0.8' },
  { id: 'it', labelAr: 'إيطاليا (IT)', labelEn: 'Italy (IT)', acceptLang: 'it-IT,it;q=0.9,en;q=0.8' },
  { id: 'se', labelAr: 'السويد (SE)', labelEn: 'Sweden (SE)', acceptLang: 'sv-SE,sv;q=0.9,en;q=0.8' },
  { id: 'fi', labelAr: 'فنلندا (FI)', labelEn: 'Finland (FI)', acceptLang: 'fi-FI,fi;q=0.9,en;q=0.8' },
  { id: 'pl', labelAr: 'بولندا (PL)', labelEn: 'Poland (PL)', acceptLang: 'pl-PL,pl;q=0.9,en;q=0.8' },
  { id: 'cz', labelAr: 'التشيك (CZ)', labelEn: 'Czechia (CZ)', acceptLang: 'cs-CZ,cs;q=0.9,en;q=0.8' },
  { id: 'tr', labelAr: 'تركيا (TR)', labelEn: 'Turkey (TR)', acceptLang: 'tr-TR,tr;q=0.9,en;q=0.8' },
  { id: 'us', labelAr: 'أمريكا (US)', labelEn: 'US (EN)', acceptLang: 'en-US,en;q=0.95' },
  { id: 'ca', labelAr: 'كندا (CA)', labelEn: 'Canada (CA)', acceptLang: 'en-CA,en;q=0.9,fr-CA;q=0.7' },
  { id: 'br', labelAr: 'البرازيل (BR)', labelEn: 'Brazil (BR)', acceptLang: 'pt-BR,pt;q=0.9,en;q=0.8' },
  { id: 'mx', labelAr: 'المكسيك (MX)', labelEn: 'Mexico (MX)', acceptLang: 'es-MX,es;q=0.9,en;q=0.8' },
  { id: 'jp', labelAr: 'اليابان (JP)', labelEn: 'Japan (JP)', acceptLang: 'ja-JP,ja;q=0.9,en;q=0.8' },
  { id: 'kr', labelAr: 'كوريا (KR)', labelEn: 'South Korea (KR)', acceptLang: 'ko-KR,ko;q=0.9,en;q=0.8' },
  { id: 'sg', labelAr: 'سنغافورة (SG)', labelEn: 'Singapore (SG)', acceptLang: 'en-SG,en;q=0.9' },
  { id: 'in', labelAr: 'الهند (IN)', labelEn: 'India (IN)', acceptLang: 'en-IN,en;q=0.9,hi;q=0.8' },
  { id: 'au', labelAr: 'أستراليا (AU)', labelEn: 'Australia (AU)', acceptLang: 'en-AU,en;q=0.9' },
];

const REGION_BING_MARKET_MAP: Record<string, { mkt: string; cc: string; setlang: string }> = {
  ar: { mkt: 'ar-SA', cc: 'SA', setlang: 'ar' },
  de: { mkt: 'de-DE', cc: 'DE', setlang: 'de' },
  nl: { mkt: 'nl-NL', cc: 'NL', setlang: 'nl' },
  ch: { mkt: 'de-CH', cc: 'CH', setlang: 'de' },
  gb: { mkt: 'en-GB', cc: 'GB', setlang: 'en' },
  fr: { mkt: 'fr-FR', cc: 'FR', setlang: 'fr' },
  es: { mkt: 'es-ES', cc: 'ES', setlang: 'es' },
  it: { mkt: 'it-IT', cc: 'IT', setlang: 'it' },
  se: { mkt: 'sv-SE', cc: 'SE', setlang: 'sv' },
  fi: { mkt: 'fi-FI', cc: 'FI', setlang: 'fi' },
  pl: { mkt: 'pl-PL', cc: 'PL', setlang: 'pl' },
  cz: { mkt: 'cs-CZ', cc: 'CZ', setlang: 'cs' },
  tr: { mkt: 'tr-TR', cc: 'TR', setlang: 'tr' },
  us: { mkt: 'en-US', cc: 'US', setlang: 'en' },
  ca: { mkt: 'en-CA', cc: 'CA', setlang: 'en' },
  br: { mkt: 'pt-BR', cc: 'BR', setlang: 'pt' },
  mx: { mkt: 'es-MX', cc: 'MX', setlang: 'es' },
  jp: { mkt: 'ja-JP', cc: 'JP', setlang: 'ja' },
  kr: { mkt: 'ko-KR', cc: 'KR', setlang: 'ko' },
  sg: { mkt: 'en-SG', cc: 'SG', setlang: 'en' },
  in: { mkt: 'en-IN', cc: 'IN', setlang: 'en' },
  au: { mkt: 'en-AU', cc: 'AU', setlang: 'en' },
};

const REGION_PROFILE_MAP = new Map(REGION_PROFILES.map((r) => [r.id, r]));

function normalizeDohProvider(raw: unknown): DohProviderId {
  if (typeof raw !== 'string') return 'auto';
  const v = raw.trim().toLowerCase();
  if (v === 'auto' || v === 'system') return v;
  if (GLOBAL_DOH_MAP.has(v)) return v as DohProviderId;
  return 'auto';
}

function normalizeConnectionRoute(raw: unknown): ConnectionRouteId {
  return raw === 'ipv4' || raw === 'ipv6' || raw === 'firefox' || raw === 'safari' ? raw : 'auto';
}

interface ActiveVpnSession {
  connected: boolean;
  startedAt: number | null;
  dohProvider: DohProviderId;
  dohNameAr: string;
  dohCountryAr: string;
  route: ConnectionRouteId;
  region: string;
  tunneledRequests: number;
  tunneledBytes: number;
  lastHost: string | null;
  lastResolvedIp: string | null;
  lastHandshakeLatencyMs: number | null;
  proxyRouting: boolean;
  sendPrivacyHeaders: boolean;
  preventWebRtcLeak: boolean;
}

const vpnSession: ActiveVpnSession = {
  connected: true,
  startedAt: Date.now(),
  dohProvider: 'auto',
  dohNameAr: 'الأسرع تلقائياً (تبديل عالمي ذكي)',
  dohCountryAr: 'جميع السيرفرات العالمية',
  route: 'auto',
  region: 'auto',
  tunneledRequests: 0,
  tunneledBytes: 0,
  lastHost: null,
  lastResolvedIp: null,
  lastHandshakeLatencyMs: null,
  proxyRouting: true,
  sendPrivacyHeaders: true,
  preventWebRtcLeak: true,
};

function recordVpnTunnelActivity(
  host: string,
  resolvedIp: string | null,
  serverNameAr?: string,
  bytes = 0
): void {
  if (!vpnSession.connected) return;
  vpnSession.tunneledRequests += 1;
  if (bytes > 0) vpnSession.tunneledBytes += bytes;
  if (host) vpnSession.lastHost = host;
  if (resolvedIp) vpnSession.lastResolvedIp = resolvedIp;
  if (serverNameAr && vpnSession.dohProvider === 'auto') {
    vpnSession.dohNameAr = serverNameAr;
  }
}

interface ServerGeoInfo {
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  city: string | null;
  region: string | null;
  org: string | null;
}

const geoInfoCache = new BoundedTtlCache<ServerGeoInfo>(2);
const vpnStatusCache = new BoundedTtlCache<any>(2);
const dohLatencyMemory = new Map<string, number>();

async function fetchServerGeoInfo(): Promise<ServerGeoInfo | null> {
  const cached = geoInfoCache.get('self');
  if (cached) return cached;
  try {
    const res = await fetch('https://ipwho.is/', {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      success?: boolean;
      ip?: string;
      country?: string;
      country_code?: string;
      city?: string;
      region?: string;
      connection?: { org?: string; isp?: string };
    };
    if (data.success === false) return null;
    const info: ServerGeoInfo = {
      ip: typeof data.ip === 'string' ? data.ip : null,
      country: typeof data.country === 'string' ? data.country : null,
      countryCode: typeof data.country_code === 'string' ? data.country_code : null,
      city: typeof data.city === 'string' ? data.city : null,
      region: typeof data.region === 'string' ? data.region : null,
      org: typeof data.connection?.org === 'string' ? data.connection.org : typeof data.connection?.isp === 'string' ? data.connection.isp : null,
    };
    geoInfoCache.set('self', info, 10 * 60_000);
    return info;
  } catch {
    return null;
  }
}

// Strict RFC 1035 DNS A-record query encoder (base64url) for RFC 8484 DoH GET requests
function encodeDnsQueryBase64Url(hostname: string, type = 1): string | null {
  const clean = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!clean || clean.length > 253 || !/^[a-z0-9.-]+$/.test(clean)) return null;
  const labels = clean.split('.').filter(Boolean);
  if (labels.length === 0 || labels.some((l) => l.length > 63)) return null;
  const parts: Buffer[] = [Buffer.from([0x00, 0x00, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])];
  for (const label of labels) {
    const b = Buffer.from(label, 'ascii');
    parts.push(Buffer.from([b.length]), b);
  }
  parts.push(Buffer.from([0x00, (type >> 8) & 0xff, type & 0xff, 0x00, 0x01]));
  return Buffer.concat(parts).toString('base64url');
}

// Safe RFC 1035 DNS answer parser returning first public IPv4 A record
function parseDnsARecord(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  const qdcount = buf.readUInt16BE(4);
  const ancount = buf.readUInt16BE(6);
  let off = 12;
  const skipName = () => {
    let jumps = 0;
    while (off < buf.length && jumps < 16) {
      const len = buf[off];
      if (len === 0) {
        off += 1;
        return;
      }
      if ((len & 0xc0) === 0xc0) {
        off += 2;
        return;
      }
      off += len + 1;
      jumps += 1;
    }
  };
  for (let q = 0; q < qdcount && off < buf.length; q++) {
    skipName();
    off += 4; // QTYPE + QCLASS
  }
  for (let i = 0; i < ancount && off + 12 <= buf.length; i++) {
    skipName();
    if (off + 10 > buf.length) break;
    const type = buf.readUInt16BE(off);
    const rdlen = buf.readUInt16BE(off + 8);
    off += 10;
    if (off + rdlen > buf.length) break;
    if (type === 1 && rdlen === 4) {
      const ip = `${buf[off]}.${buf[off + 1]}.${buf[off + 2]}.${buf[off + 3]}`;
      if (net.isIPv4(ip) && !isPrivateIp(ip)) {
        return ip;
      }
    }
    off += rdlen;
  }
  return null;
}

function getOrderedAutoDohServers(): GlobalDohServer[] {
  return [...GLOBAL_DOH_SERVERS].sort((a, b) => {
    // Always prioritize unfiltered global servers for unrestricted access, then fastest real latency
    const ua = a.filterMode === 'unfiltered' ? 0 : a.filterMode === 'privacy' ? 1 : 2;
    const ub = b.filterMode === 'unfiltered' ? 0 : b.filterMode === 'privacy' ? 1 : 2;
    if (ua !== ub) return ua - ub;
    const la = dohLatencyMemory.get(a.id) ?? 9999;
    const lb = dohLatencyMemory.get(b.id) ?? 9999;
    if (la !== lb) return la - lb;
    return 0;
  });
}

// Native HTTP/2 RFC 8484 DoH wire query — prevents HTTP 505 on strict HTTP/2 global DNS servers
function queryDohWireHttp2(
  serverUrl: string,
  encodedDns: string,
  timeoutMs: number
): Promise<{ status: number; buf: Buffer } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { status: number; buf: Buffer } | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    let parsed: URL;
    try {
      parsed = new URL(serverUrl);
    } catch {
      return finish(null);
    }

    const client = http2.connect(parsed.origin);
    const timer = setTimeout(() => {
      try {
        client.destroy();
      } catch {
        // ignore
      }
      finish(null);
    }, timeoutMs);

    client.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });

    const queryPath = `${parsed.pathname}${parsed.search ? `${parsed.search}&` : '?'}dns=${encodedDns}`;
    let req: http2.ClientHttp2Stream;
    try {
      req = client.request({
        ':path': queryPath,
        accept: 'application/dns-message',
      });
    } catch {
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        // ignore
      }
      return finish(null);
    }

    let status = 0;
    const chunks: Buffer[] = [];
    req.on('response', (headers) => {
      status = Number(headers[':status'] || 0);
    });
    req.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => {
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        // ignore
      }
      finish({ status, buf: Buffer.concat(chunks) });
    });
    req.on('error', () => {
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        // ignore
      }
      finish(null);
    });
    req.end();
  });
}

async function querySingleDohServer(
  server: GlobalDohServer,
  hostname: string,
  timeoutMs = 3200
): Promise<{ ip: string | null; online: boolean; latencyMs: number | null }> {
  const start = Date.now();
  try {
    if (server.protocol === 'wire') {
      const encoded = encodeDnsQueryBase64Url(hostname, 1);
      if (!encoded) return { ip: null, online: false, latencyMs: null };

      // Prefer native HTTP/2 for RFC 8484 wire endpoints (fixes 505 on Quad9, HE, Wikimedia, DNSForge, FFMUC, IIJ, etc.)
      const h2Res = await queryDohWireHttp2(server.url, encoded, timeoutMs);
      if (h2Res && h2Res.status >= 200 && h2Res.status < 300) {
        const ip = parseDnsARecord(h2Res.buf);
        const latencyMs = Math.max(1, Date.now() - start);
        if (ip) {
          dohLatencyMemory.set(server.id, latencyMs);
          return { ip, online: true, latencyMs };
        }
      }

      // Fallback to HTTP/1.1 fetch for servers like OpenDNS / ControlD / NextDNS
      const res = await fetch(`${server.url}?dns=${encoded}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/dns-message' },
      });
      if (!res.ok) return { ip: null, online: false, latencyMs: null };
      const buf = Buffer.from(await res.arrayBuffer());
      const ip = parseDnsARecord(buf);
      const latencyMs = Math.max(1, Date.now() - start);
      if (ip) dohLatencyMemory.set(server.id, latencyMs);
      return { ip, online: Boolean(ip), latencyMs: ip ? latencyMs : null };
    }

    const res = await fetch(`${server.url}?name=${encodeURIComponent(hostname)}&type=A`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/dns-json' },
    });
    if (!res.ok) return { ip: null, online: false, latencyMs: null };
    const data = (await res.json()) as { Answer?: Array<{ type?: number; data?: string }> };
    const answers = Array.isArray(data.Answer) ? data.Answer : [];
    const latencyMs = Math.max(1, Date.now() - start);
    for (const ans of answers) {
      if (ans.type === 1 && typeof ans.data === 'string' && net.isIPv4(ans.data) && !isPrivateIp(ans.data)) {
        dohLatencyMemory.set(server.id, latencyMs);
        return { ip: ans.data, online: true, latencyMs };
      }
    }
    return { ip: null, online: false, latencyMs: null };
  } catch {
    return { ip: null, online: false, latencyMs: null };
  }
}

// Real DNS-over-HTTPS (DoH) lookup with automatic multi-server failover & strict SSRF private-IP validation
async function resolveViaDoH(
  hostname: string,
  provider: DohProviderId
): Promise<{ ip: string; serverId: string; serverNameAr: string; countryAr: string } | null> {
  if (provider === 'system' || net.isIP(hostname)) return null;
  const cacheKey = `${provider}:${hostname.toLowerCase()}`;
  const cached = dohCache.get(cacheKey);
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as { ip: string; serverId: string; serverNameAr: string; countryAr: string };
      if (parsed?.ip && !isPrivateIp(parsed.ip)) return parsed;
    } catch {
      if (net.isIPv4(cached) && !isPrivateIp(cached)) {
        return { ip: cached, serverId: provider, serverNameAr: provider, countryAr: 'عالمي' };
      }
    }
  }

  const ordered =
    provider === 'auto'
      ? getOrderedAutoDohServers().slice(0, 3)
      : [
          GLOBAL_DOH_MAP.get(provider)!,
          ...getOrderedAutoDohServers().filter((s) => s.id !== provider).slice(0, 2),
        ].filter(Boolean);

  for (const srv of ordered) {
    const out = await querySingleDohServer(srv, hostname, 2800);
    if (out.ip) {
      const payload = {
        ip: out.ip,
        serverId: srv.id,
        serverNameAr: srv.nameAr,
        countryAr: srv.countryAr,
      };
      dohCache.set(cacheKey, JSON.stringify(payload), 120_000);
      return payload;
    }
  }
  return null;
}

// Real built-in encrypted tunnel & global DoH network health/latency probe (no mock metrics)
app.get('/api/vpn/status', async (req, res) => {
  const forceRefresh = req.query.refresh === '1';
  if (!forceRefresh) {
    const cached = vpnStatusCache.get('latest');
    if (cached) {
      return res.json({
        ...cached,
        session: { ...vpnSession },
      });
    }
  }

  const [ips, geo, ...probes] = await Promise.all([
    refreshServerEgressIps(),
    fetchServerGeoInfo(),
    ...GLOBAL_DOH_SERVERS.map((srv) => querySingleDohServer(srv, 'example.com', 2400)),
  ]);

  const dohProviders = GLOBAL_DOH_SERVERS.map((srv, idx) => ({
    id: srv.id,
    nameAr: srv.nameAr,
    nameEn: srv.nameEn,
    region: srv.region,
    countryAr: srv.countryAr,
    countryEn: srv.countryEn,
    countryCode: srv.countryCode,
    filterMode: srv.filterMode,
    protocol: srv.protocol,
    online: probes[idx].online,
    latencyMs: probes[idx].latencyMs,
  }));

  let fastest: { id: string; latencyMs: number } | null = null;
  for (const p of dohProviders) {
    if (p.online && typeof p.latencyMs === 'number') {
      if (!fastest || p.latencyMs < fastest.latencyMs) {
        fastest = { id: p.id, latencyMs: p.latencyMs };
      }
    }
  }

  const payload = {
    online: Boolean(ips.ipv4 || ips.ipv6 || fastest),
    ips,
    geo,
    session: { ...vpnSession },
    fastestProviderId: fastest?.id || 'cloudflare',
    fastestLatencyMs: fastest?.latencyMs ?? null,
    onlineCount: dohProviders.filter((p) => p.online).length,
    totalCount: dohProviders.length,
    dohProviders: [
      {
        id: 'auto',
        nameAr: 'الأسرع تلقائياً (تبديل عالمي ذكي)',
        nameEn: 'Auto Fastest (Global Failover)',
        region: 'global',
        countryAr: 'جميع السيرفرات العالمية',
        countryEn: 'All Global Servers',
        countryCode: 'GL',
        filterMode: 'unfiltered',
        protocol: 'json',
        online: Boolean(fastest),
        latencyMs: fastest?.latencyMs ?? null,
      },
      ...dohProviders,
      {
        id: 'system',
        nameAr: 'نظام الخادم الافتراضي',
        nameEn: 'Server Default DNS',
        region: 'global',
        countryAr: geo?.country || 'خادم البوابة',
        countryEn: geo?.country || 'Gateway Host',
        countryCode: geo?.countryCode || 'GL',
        filterMode: 'unfiltered',
        protocol: 'json',
        online: true,
        latencyMs: null,
      },
    ],
    routes: [
      { id: 'auto', labelAr: 'تلقائي (تبديل متعدد IPv4/IPv6)', labelEn: 'Auto Multi-IP Failover' },
      { id: 'ipv4', labelAr: `IPv4 مباشر${ips.ipv4 ? ` (${ips.ipv4})` : ''}`, labelEn: `Direct IPv4` },
      { id: 'ipv6', labelAr: 'IPv6 مباشر', labelEn: 'Direct IPv6' },
      { id: 'firefox', labelAr: 'ملف متصفح Firefox', labelEn: 'Firefox Profile' },
      { id: 'safari', labelAr: 'ملف متصفح Safari', labelEn: 'Safari Profile' },
    ],
    regionProfiles: REGION_PROFILES,
    checkedAt: Date.now(),
  };

  vpnStatusCache.set('latest', payload, 20_000);
  res.json(payload);
});

// Real encrypted DoH tunnel handshake & activation endpoint
app.post('/api/vpn/connect', async (req, res) => {
  const dohProvider = normalizeDohProvider(req.body?.doh);
  const route = normalizeConnectionRoute(req.body?.route);
  const rawRegion = typeof req.body?.region === 'string' ? req.body.region.trim().toLowerCase() : 'auto';
  const regionProfile = REGION_PROFILE_MAP.get(rawRegion) || REGION_PROFILES[0];

  const changedRouteOrRegion =
    vpnSession.dohProvider !== dohProvider ||
    vpnSession.route !== route ||
    vpnSession.region !== regionProfile.id ||
    !vpnSession.connected;

  const t0 = Date.now();
  let handshakeIp: string | null = null;
  let activeServerNameAr =
    dohProvider === 'system'
      ? 'نظام الخادم الافتراضي'
      : GLOBAL_DOH_MAP.get(dohProvider)?.nameAr || 'الأسرع تلقائياً (تبديل عالمي ذكي)';
  let activeCountryAr = GLOBAL_DOH_MAP.get(dohProvider)?.countryAr || 'عالمي';

  if (dohProvider !== 'system') {
    const dohRes = await resolveViaDoH('www.bing.com', dohProvider).catch(() => null);
    if (dohRes) {
      handshakeIp = dohRes.ip;
      activeServerNameAr = dohRes.serverNameAr;
      activeCountryAr = dohRes.countryAr;
    }
  }
  const handshakeLatencyMs = Math.max(1, Date.now() - t0);

  if (!vpnSession.connected || changedRouteOrRegion) {
    vpnSession.startedAt = vpnSession.connected && vpnSession.startedAt ? vpnSession.startedAt : Date.now();
    if (changedRouteOrRegion) {
      browseHtmlCache.deleteWhere(() => true);
    }
  }
  vpnSession.connected = true;
  vpnSession.dohProvider = dohProvider;
  vpnSession.dohNameAr = activeServerNameAr;
  vpnSession.dohCountryAr = activeCountryAr;
  vpnSession.route = route;
  vpnSession.region = regionProfile.id;
  vpnSession.lastHandshakeLatencyMs = handshakeLatencyMs;
  if (typeof req.body?.proxyRouting === 'boolean') {
    vpnSession.proxyRouting = req.body.proxyRouting;
  }
  if (typeof req.body?.sendPrivacyHeaders === 'boolean') {
    vpnSession.sendPrivacyHeaders = req.body.sendPrivacyHeaders;
  }
  if (typeof req.body?.preventWebRtcLeak === 'boolean') {
    vpnSession.preventWebRtcLeak = req.body.preventWebRtcLeak;
  }
  if (handshakeIp) {
    vpnSession.lastHost = 'www.bing.com';
    vpnSession.lastResolvedIp = handshakeIp;
  }

  const [ips, geo] = await Promise.all([refreshServerEgressIps(), fetchServerGeoInfo()]);
  res.json({
    ok: true,
    connected: true,
    handshakeLatencyMs,
    handshakeIp,
    ips,
    geo,
    session: { ...vpnSession },
  });
});

app.post('/api/vpn/disconnect', (_req, res) => {
  vpnSession.connected = false;
  vpnSession.startedAt = null;
  vpnSession.lastHandshakeLatencyMs = null;
  browseHtmlCache.deleteWhere(() => true);
  res.json({
    ok: true,
    connected: false,
    session: { ...vpnSession },
  });
});

// Real live encrypted DoH lookup endpoint (JSON API / RFC 8484 Wire)
app.get('/api/vpn/doh-resolve', async (req, res) => {
  const rawHost = typeof req.query.host === 'string' ? req.query.host.trim() : '';
  const cleanedHost = rawHost.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim().toLowerCase();
  if (!cleanedHost || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanedHost) || cleanedHost.length > 253) {
    return res.status(400).json({ ok: false, error: 'أدخل اسم نطاق صالحاً مثل example.com' });
  }
  const dohProvider = normalizeDohProvider(req.query.doh);
  const t0 = Date.now();
  try {
    const dohRes = await resolveViaDoH(cleanedHost, dohProvider);
    const latencyMs = Math.max(1, Date.now() - t0);
    if (!dohRes || !dohRes.ip) {
      return res.json({
        ok: false,
        host: cleanedHost,
        dohProvider,
        latencyMs,
        error: 'لم يُرجع خادم DoH عنوان IP لهذا النطاق',
      });
    }
    return res.json({
      ok: true,
      host: cleanedHost,
      ip: dohRes.ip,
      serverId: dohRes.serverId,
      serverNameAr: dohRes.serverNameAr,
      countryAr: dohRes.countryAr,
      latencyMs,
      protocol: GLOBAL_DOH_MAP.get(dohRes.serverId)?.protocol || 'json',
    });
  } catch (err: any) {
    return res.json({
      ok: false,
      host: cleanedHost,
      dohProvider,
      latencyMs: Math.max(1, Date.now() - t0),
      error: err?.message || 'تعذر حل النطاق عبر DoH',
    });
  }
});

// Real live connectivity & unblock tester through the chosen global DoH server, gateway route, and optional free Web Proxy fallback
app.get('/api/vpn/probe-target', async (req, res) => {
  const rawInput = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawInput || rawInput.length > 500) {
    return res.status(400).json({ ok: false, reachable: false, error: 'أدخل رابط أو نطاقاً صالحاً للفحص' });
  }
  const normalizedUrl = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;
  const dohProvider = normalizeDohProvider(req.query.doh);
  const route = normalizeConnectionRoute(req.query.route);
  const allowProxyFallback =
    req.query.proxyRouting === '1' ||
    req.query.proxyRouting === 'true' ||
    (req.query.proxyRouting == null && vpnSession.proxyRouting);

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return res.status(400).json({ ok: false, reachable: false, error: 'صيغة الرابط غير صالحة' });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return res.status(400).json({ ok: false, reachable: false, error: 'يُسمح فقط ببروتوكول HTTP و HTTPS' });
  }
  const validatedTarget = await resolveValidatedExternalTarget(parsed.toString(), dohProvider);
  if (!validatedTarget) {
    return res.status(400).json({ ok: false, reachable: false, error: 'هذا النطاق محلي أو غير مسموح به أمنياً' });
  }

  const start = Date.now();
  const dohRes = validatedTarget.dohInfo;
  try {
    const fetched = await safeFetchExternal(parsed.toString(), 6000, 'auto', 'desktop', {
      safeSearchOff: true,
      route,
      doh: dohProvider,
      sendPrivacyHeaders: vpnSession.sendPrivacyHeaders,
    });
    const latencyMs = Math.max(1, Date.now() - start);
    const status = fetched.response.status;
    return res.json({
      ok: true,
      reachable: status > 0 && status < 500,
      url: parsed.toString(),
      finalUrl: fetched.finalUrl,
      host: parsed.hostname,
      status,
      latencyMs,
      resolvedIp: dohRes?.ip || validatedTarget.resolvedIp || null,
      dohProvider: dohRes?.serverId || dohProvider,
      dohNameAr: dohRes?.serverNameAr || (dohProvider === 'system' ? 'نظام الخادم' : dohProvider),
      dohCountryAr: dohRes?.countryAr || 'عالمي',
      https: fetched.finalUrl.startsWith('https://'),
      viaProxy: false,
      privacyHeadersSent: vpnSession.sendPrivacyHeaders,
    });
  } catch (err: any) {
    // Optional Free Web Proxy Fallback (AllOrigins / Jina Open Reader Gateway)
    if (allowProxyFallback) {
      const proxyCandidates: Array<{ name: string; url: string }> = [
        { name: 'AllOrigins CORS Proxy', url: `https://api.allorigins.win/raw?url=${encodeURIComponent(parsed.toString())}` },
        { name: 'Jina Open Reader Gateway', url: `https://r.jina.ai/${parsed.toString()}` },
      ];
      for (const cand of proxyCandidates) {
        try {
          const pStart = Date.now();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const pRes = await fetch(cand.url, {
            method: 'GET',
            headers: {
              Accept: 'text/html,text/plain,*/*',
              DNT: '1',
              'Sec-GPC': '1',
            },
            signal: controller.signal,
          }).finally(() => clearTimeout(timer));
          if (pRes.ok) {
            return res.json({
              ok: true,
              reachable: true,
              url: parsed.toString(),
              finalUrl: parsed.toString(),
              proxyUrl: cand.url,
              proxyGateway: cand.name,
              viaProxy: true,
              host: parsed.hostname,
              status: pRes.status,
              latencyMs: Math.max(1, Date.now() - pStart),
              resolvedIp: dohRes?.ip || validatedTarget.resolvedIp || null,
              dohProvider: dohRes?.serverId || dohProvider,
              dohNameAr: dohRes?.serverNameAr || dohProvider,
              dohCountryAr: dohRes?.countryAr || 'عالمي',
              https: true,
              privacyHeadersSent: vpnSession.sendPrivacyHeaders,
            });
          }
        } catch {
          // try next public proxy gateway
        }
      }
    }

    return res.json({
      ok: true,
      reachable: false,
      url: parsed.toString(),
      finalUrl: parsed.toString(),
      host: parsed.hostname,
      status: null,
      latencyMs: Math.max(1, Date.now() - start),
      resolvedIp: dohRes?.ip || validatedTarget.resolvedIp || null,
      dohProvider: dohRes?.serverId || dohProvider,
      dohNameAr: dohRes?.serverNameAr || dohProvider,
      dohCountryAr: dohRes?.countryAr || 'عالمي',
      https: parsed.protocol === 'https:',
      viaProxy: false,
      privacyHeadersSent: vpnSession.sendPrivacyHeaders,
      error: err?.message || 'تعذر الوصول إلى الموقع عبر المسار الحالي',
    });
  }
});

// Real-time Google Search Autocomplete suggestions endpoint (LRU-cached, fast timeout)
app.get('/api/search/suggest', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) {
    return res.json({ query: '', suggestions: [] });
  }

  const cacheKey = q.toLowerCase();
  const cached = suggestResponseCache.get(cacheKey);
  if (cached) {
    res.setHeader('X-Cache', 'HIT');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ query: q, suggestions: cached });
  }

  const controller = new AbortController();
  const onClose = () => controller.abort();
  req.once('close', onClose);
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const hasArabic = /[\u0600-\u06FF]/.test(q);
    const hl = hasArabic ? 'ar' : 'en';
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&hl=${hl}&q=${encodeURIComponent(q)}`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36',
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return res.json({ query: q, suggestions: [] });
    }

    const data = await response.json();
    const suggestions = Array.isArray(data?.[1])
      ? data[1].filter((item: unknown) => typeof item === 'string').slice(0, 8)
      : [];

    if (suggestions.length > 0) {
      suggestResponseCache.set(cacheKey, suggestions, 10 * 60 * 1000);
    }
    res.setHeader('X-Cache', 'MISS');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ query: q, suggestions });
  } catch {
    if (!res.headersSent) res.json({ query: q, suggestions: [] });
  } finally {
    clearTimeout(timer);
    req.off('close', onClose);
  }
});

// Visual Search endpoint: identify an uploaded image with Gemini and return a search query
app.post('/api/ai/vision-search', async (req, res) => {
  try {
    const { imageData, mimeType } = req.body;
    if (!imageData || typeof imageData !== 'string') {
      return res.status(400).json({ error: 'لم يتم استلام صورة صالحة' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ' });
    }

    const base64Data = imageData.includes(',') ? imageData.split(',')[1] : imageData;
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'image',
          mime_type: mimeType || 'image/jpeg',
          data: base64Data,
        },
        {
          type: 'text',
          text: 'حدد العنصر أو الموضوع الرئيسي في هذه الصورة وأعطني عبارة بحث قصيرة ودقيقة (من 2 إلى 6 كلمات فقط باللغة العربية أو الإنجليزية حسب الأوضح) للبحث عنها في الويب. أعد عبارة البحث فقط بدون أي مقدمات أو علامات اقتباس.',
        },
      ],
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const detectedQuery = (interaction.output_text || '').trim().replace(/^["«']|["»']$/g, '');
    if (!detectedQuery) {
      return res.status(422).json({ error: 'تعذر التعرف على موضوع الصورة' });
    }

    res.json({ query: detectedQuery });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/vision-search] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'تعذر تحليل الصورة للبحث' });
  }
});

// Escape HTML entities safely for server-rendered fallback pages
function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Check whether an IPv4 or IPv6 address is private, loopback, link-local, or reserved
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

// Strict SSRF validation + encrypted DoH bypass resolution for external HTTP(S) URLs
async function resolveValidatedExternalTarget(
  rawUrl: string,
  dohProvider: DohProviderId = 'system'
): Promise<{
  url: URL;
  resolvedIp: string | null;
  dohInfo: { ip: string; serverId: string; serverNameAr: string; countryAr: string } | null;
} | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return null;
  }

  if (net.isIP(host)) {
    return isPrivateIp(host) ? null : { url: parsed, resolvedIp: host, dohInfo: null };
  }

  // When encrypted DoH tunnel is enabled, resolve via DoH first so blocked/poisoned local DNS never stops access
  if (dohProvider !== 'system') {
    try {
      const dohRes = await resolveViaDoH(host, dohProvider);
      if (dohRes?.ip && !isPrivateIp(dohRes.ip)) {
        return { url: parsed, resolvedIp: dohRes.ip, dohInfo: dohRes };
      }
    } catch {
      // fall through to OS DNS validation
    }
  }

  try {
    const addresses = await dns.lookup(host, { all: true });
    if (!addresses.length) return null;
    if (addresses.some((entry) => isPrivateIp(entry.address))) return null;
    const v4 = addresses.find((entry) => net.isIPv4(entry.address));
    return {
      url: parsed,
      resolvedIp: v4?.address || addresses[0].address || null,
      dohInfo: null,
    };
  } catch {
    return null;
  }
}

async function validateExternalUrl(rawUrl: string, dohProvider: DohProviderId = 'system'): Promise<URL | null> {
  const out = await resolveValidatedExternalTarget(rawUrl, dohProvider);
  return out ? out.url : null;
}

// Choose appropriate User-Agent across multi-browser & multi-route profiles
function getUpstreamUserAgent(
  hostname: string,
  viewMode: 'desktop' | 'mobile' = 'desktop',
  profile: 'chrome' | 'firefox' | 'safari' = 'chrome'
): string {
  if (hostname.endsWith('wikipedia.org') || hostname.endsWith('wikimedia.org')) {
    return 'AlaghalabBrowser/1.0 (+https://alaghalab.internal; contact@alaghalab.internal)';
  }
  if (profile === 'firefox') {
    return viewMode === 'mobile'
      ? 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0'
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
  }
  if (profile === 'safari') {
    return viewMode === 'mobile'
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
      : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  }
  if (viewMode === 'mobile') {
    return 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  }
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
}

// Enforce real SafeSearch=OFF & unrestricted global market parameters on search engines
function applySafeSearchOffToUrl(rawUrl: string, safeSearchOff: boolean, regionId = 'auto'): string {
  if (!safeSearchOff && (!regionId || regionId === 'auto')) return rawUrl;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const regionBing = regionId && regionId !== 'auto' ? REGION_BING_MARKET_MAP[regionId] : undefined;

    if (
      host.endsWith('bing.com') &&
      (u.pathname.startsWith('/search') ||
        u.pathname.startsWith('/images') ||
        u.pathname.startsWith('/videos') ||
        u.pathname.startsWith('/news') ||
        u.pathname === '/')
    ) {
      if (safeSearchOff) {
        u.searchParams.set('adlt', 'off');
      }
      const queryText = (u.searchParams.get('q') || '').trim();
      const queryHasArabic = /[\u0600-\u06FF]/.test(queryText);
      const curMkt = (u.searchParams.get('mkt') || '').toLowerCase();
      const curCc = (u.searchParams.get('cc') || '').toLowerCase();
      const curSetLang = (u.searchParams.get('setlang') || '').toLowerCase();
      const strictMarkets = new Set([
        'ar-sa',
        'ar-eg',
        'ar-ae',
        'ar-jo',
        'ar-kw',
        'ar-qa',
        'ar-om',
        'ar-bh',
        'ar-ye',
        'ar-iq',
        'ar-lb',
        'ar-sy',
      ]);
      const strictCcs = new Set(['sa', 'eg', 'ae', 'jo', 'kw', 'qa', 'om', 'bh', 'ye', 'iq', 'lb', 'sy']);

      if (regionBing && (!safeSearchOff || regionId !== 'ar')) {
        u.searchParams.set('mkt', regionBing.mkt);
        u.searchParams.set('cc', regionBing.cc);
        if (!queryHasArabic) {
          u.searchParams.set('setlang', regionBing.setlang);
        }
      } else if (safeSearchOff) {
        if (!curMkt || strictMarkets.has(curMkt)) {
          u.searchParams.set('mkt', 'en-GB');
        }
        if (!curCc || strictCcs.has(curCc)) {
          u.searchParams.set('cc', 'GB');
        }
        // Keep Arabic UI when user searches in Arabic, otherwise avoid setlang=ar on Latin queries which triggers Bing MENA filtering
        if (queryHasArabic) {
          if (!curSetLang) u.searchParams.set('setlang', 'ar');
        } else if (curSetLang === 'ar' || !curSetLang) {
          u.searchParams.set('setlang', 'en');
        }
      }
      return u.toString();
    }
    if (host.endsWith('duckduckgo.com')) {
      if (safeSearchOff) u.searchParams.set('kp', '-2');
      return u.toString();
    }
    if (host.endsWith('google.com') && (u.pathname.startsWith('/search') || u.pathname === '/')) {
      if (safeSearchOff) {
        u.searchParams.set('safe', 'off');
        u.searchParams.set('pws', '0');
        const curGl = (u.searchParams.get('gl') || '').toLowerCase();
        if (!curGl || ['sa', 'eg', 'ae', 'jo', 'kw', 'qa', 'om', 'bh', 'ye', 'iq', 'lb', 'sy'].includes(curGl)) {
          u.searchParams.set('gl', 'US');
        }
      }
      if (regionBing) u.searchParams.set('gl', regionBing.cc);
      return u.toString();
    }
    if (host.endsWith('yandex.com') || host.endsWith('yandex.ru')) {
      if (safeSearchOff) u.searchParams.set('fyandex', '0');
      return u.toString();
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

const PERSISTENT_HOST_COOKIES = new Map<string, Map<string, string>>();
const APPROVED_COOKIE_HOSTS = new Set<string>([
  'google.com',
  'youtube.com',
  'bing.com',
  'duckduckgo.com',
  'brave.com',
  'yandex.com',
  'yandex.ru',
  'wikipedia.org',
  'instagram.com',
  'facebook.com',
  'meta.com',
  'tiktok.com',
  'reddit.com',
  'x.com',
  'twitter.com',
]);

function normalizeCookieHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\.+/, '');
}

function getRegistrableBaseDomain(hostname: string): string {
  const h = normalizeCookieHost(hostname);
  const parts = h.split('.').filter(Boolean);
  if (parts.length <= 2) return h;
  const lastTwo = parts.slice(-2).join('.');
  if (parts.length >= 3 && /^(co|com|org|net|gov|edu|ac)\.[a-z]{2}$/i.test(lastTwo)) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function isValidHostnameInput(host: string): boolean {
  const h = normalizeCookieHost(host);
  if (!h || h.length > 253 || h.includes('..')) return false;
  return /^[a-z0-9.-]+$/i.test(h) && !net.isIP(h) && !['localhost', '127.0.0.1'].includes(h);
}

function isHostCookieApproved(hostname: string): boolean {
  const h = normalizeCookieHost(hostname);
  if (!h) return false;
  const base = getRegistrableBaseDomain(h);
  if (APPROVED_COOKIE_HOSTS.has(h) || APPROVED_COOKIE_HOSTS.has(base)) return true;
  for (const approved of APPROVED_COOKIE_HOSTS) {
    if (h === approved || h.endsWith(`.${approved}`)) return true;
  }
  return false;
}

function approveHostCookies(hostname: string, extraCookies?: Record<string, string>): void {
  const h = normalizeCookieHost(hostname);
  if (!isValidHostnameInput(h)) return;
  const base = getRegistrableBaseDomain(h);
  if (APPROVED_COOKIE_HOSTS.size > 600) {
    const first = APPROVED_COOKIE_HOSTS.values().next().value;
    if (first && first !== 'google.com' && first !== 'bing.com') {
      APPROVED_COOKIE_HOSTS.delete(first);
    }
  }
  APPROVED_COOKIE_HOSTS.add(h);
  if (base && base !== h && !base.endsWith('.arpa')) {
    APPROVED_COOKIE_HOSTS.add(base);
  }
  if (extraCookies && typeof extraCookies === 'object') {
    const bucket = getOrCreateHostCookieBucket(PERSISTENT_HOST_COOKIES, base || h);
    for (const [rawKey, rawVal] of Object.entries(extraCookies)) {
      const k = String(rawKey || '').replace(/[;\r\n=]/g, '').trim();
      const v = String(rawVal || '').replace(/[;\r\n]/g, '').trim();
      if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (bucket.size < 50 || bucket.has(k)) {
        bucket.set(k, v);
      }
    }
  }
  browseHtmlCache.deleteWhere((cacheKey) => cacheKey.includes(h) || (base ? cacheKey.includes(base) : false));
}

function getOrCreateHostCookieBucket(store: Map<string, Map<string, string>>, hostKey: string): Map<string, string> {
  const existing = store.get(hostKey);
  if (existing) {
    store.delete(hostKey);
    store.set(hostKey, existing);
    return existing;
  }
  while (store.size >= 500) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
    else break;
  }
  const created = new Map<string, string>();
  store.set(hostKey, created);
  return created;
}

function buildUnrestrictedCookies(
  hostname: string,
  safeSearchOff: boolean,
  autoAcceptCookies = true,
  regionId = 'auto'
): string | undefined {
  const h = normalizeCookieHost(hostname);
  const parts: string[] = [];
  const shouldConsent = autoAcceptCookies || isHostCookieApproved(h);
  const regionBing = regionId && regionId !== 'auto' ? REGION_BING_MARKET_MAP[regionId] : undefined;
  const bingCc = regionBing && (!safeSearchOff || regionId !== 'ar') ? regionBing.cc : 'GB';
  const bingMkt = regionBing && (!safeSearchOff || regionId !== 'ar') ? regionBing.mkt : 'en-GB';

  if (h.endsWith('google.com') || /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(h)) {
    if (shouldConsent) {
      parts.push('CONSENT=YES+cb.20210720-07-p0.en+FX+410');
      parts.push('SOCS=CAISHAgBEhJnd3NfMjAyNTAxMDctMF9SQzIaAmFyIAEaBgiA_MC2Bg');
    }
    if (safeSearchOff) {
      parts.push('PREF=f6=40000000&hl=ar');
    }
  } else if (h.endsWith('youtube.com') || h.endsWith('youtu.be')) {
    if (shouldConsent) {
      parts.push('CONSENT=YES+cb.20210720-07-p0.en+FX+410');
      parts.push('SOCS=CAISHAgBEhJnd3NfMjAyNTAxMDctMF9SQzIaAmFyIAEaBgiA_MC2Bg');
    }
    if (safeSearchOff) {
      parts.push('PREF=f2=8000000&hl=ar');
    }
  } else if (h.endsWith('bing.com')) {
    if (shouldConsent) {
      parts.push('BCP=AD=1&AL=1&SM=1');
      parts.push('MSCC=1');
      parts.push('MUIDB=1');
      parts.push('_UR=MC=1');
      parts.push('WLS=C=1');
      parts.push('SRCHUSR=DOB=20250101&T=1767000000');
      parts.push(`_EDGE_S=mkt=${bingMkt}&F=1`);
      parts.push(`_EDGE_CD=u=${bingMkt}`);
      parts.push('_SS=SID=1');
    }
    if (safeSearchOff) {
      parts.push(`SRCHHPGUSR=ADLT=OFF&NRSLT=20&CW=412&CH=915&BRW=XW&BRH=MT&CC=${bingCc}`);
      if (!shouldConsent) {
        parts.push('_SS=SID=1');
        parts.push('SRCHUSR=DOB=20250101');
        parts.push(`_EDGE_S=mkt=${bingMkt}&F=1`);
        parts.push('MUIDB=1');
      }
    }
  } else if (h.endsWith('instagram.com') && shouldConsent) {
    parts.push('ig_cb=2');
    parts.push('ig_nrcb=1');
  } else if (h.endsWith('duckduckgo.com') && safeSearchOff) {
    parts.push('kp=-2');
  } else if (h.endsWith('brave.com') && safeSearchOff) {
    parts.push('safesearch=off');
    parts.push('useLocation=false');
  } else if ((h.endsWith('yandex.com') || h.endsWith('yandex.ru')) && safeSearchOff) {
    parts.push('yp=1999999999.sp.aflt%3A1');
  }

  if (shouldConsent) {
    parts.push('OptanonAlertBoxClosed=2026-01-01T00:00:00.000Z');
    parts.push('cookieconsent_status=allow');
  }

  return parts.length > 0 ? parts.join('; ') : undefined;
}

interface NodeHttpResponse {
  status: number;
  ok: boolean;
  headers: { get: (name: string) => string | null };
  rawSetCookies?: string[];
  arrayBuffer: () => Promise<ArrayBuffer>;
}

function createDohLookupFn(resolvedIp: string, family: 4 | 6 = 4) {
  return (
    _hostname: string,
    options: number | { all?: boolean } | ((...args: any[]) => void),
    cb?: (...args: any[]) => void
  ) => {
    const callback = typeof options === 'function' ? options : cb;
    if (!callback) return;
    const wantAll = typeof options === 'object' && options !== null && options.all === true;
    if (wantAll) {
      callback(null, [{ address: resolvedIp, family }]);
    } else {
      callback(null, resolvedIp, family);
    }
  };
}

function decompressHttpBody(rawBuf: Buffer, encodingHeader: string, cb: (decoded: Buffer) => void): void {
  const enc = encodingHeader.toLowerCase();
  try {
    if (enc.includes('br')) {
      zlib.brotliDecompress(rawBuf, (err, d) => cb(err ? rawBuf : d));
    } else if (enc.includes('gzip')) {
      zlib.gunzip(rawBuf, (err, d) => cb(err ? rawBuf : d));
    } else if (enc.includes('deflate')) {
      zlib.inflate(rawBuf, (err, d) => cb(err ? rawBuf : d));
    } else {
      cb(rawBuf);
    }
  } catch {
    cb(rawBuf);
  }
}

// Fast native HTTP/2 (ALPN h2) client for modern CDNs — supports real DoH-resolved IP socket binding
function nodeHttp2Fetch(
  targetUrl: string,
  opts: { headers: Record<string, string>; timeoutMs: number; resolvedIp?: string | null }
): Promise<NodeHttpResponse> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      return reject(e);
    }
    if (parsed.protocol !== 'https:') {
      return reject(new Error('HTTP/2 requires HTTPS'));
    }

    let settled = false;
    let client: http2.ClientHttp2Session | null = null;
    const cleanup = () => {
      try {
        if (client && !client.destroyed) client.destroy();
      } catch {
        // ignore
      }
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => fail(new Error('Upstream HTTP/2 timeout')), opts.timeoutMs);

    try {
      const connectOpts: http2.SecureClientSessionOptions = {
        settings: { enablePush: false },
      };
      if (opts.resolvedIp && net.isIP(opts.resolvedIp) && !isPrivateIp(opts.resolvedIp)) {
        const fam: 4 | 6 = net.isIPv6(opts.resolvedIp) ? 6 : 4;
        (connectOpts as any).lookup = createDohLookupFn(opts.resolvedIp, fam);
      }
      client = http2.connect(parsed.origin, connectOpts);
    } catch (err: any) {
      return fail(err instanceof Error ? err : new Error('HTTP/2 connect failed'));
    }

    client.on('error', (err) => fail(err instanceof Error ? err : new Error('HTTP/2 session error')));

    const reqHeaders: http2.OutgoingHttpHeaders = {
      ':method': 'GET',
      ':path': `${parsed.pathname}${parsed.search}`,
      ':scheme': 'https',
      ':authority': parsed.host,
      'accept-encoding': 'gzip, deflate, br',
    };
    for (const [k, v] of Object.entries(opts.headers)) {
      const lower = k.toLowerCase();
      if (lower === 'connection' || lower === 'keep-alive' || lower === 'host' || lower === 'upgrade') continue;
      reqHeaders[lower] = v;
    }

    let h2Req: http2.ClientHttp2Stream;
    try {
      h2Req = client.request(reqHeaders);
    } catch (err: any) {
      return fail(err instanceof Error ? err : new Error('HTTP/2 request failed'));
    }

    let resHeaders: http2.IncomingHttpHeaders = {};
    const chunks: Buffer[] = [];

    h2Req.on('response', (headers) => {
      resHeaders = headers;
    });
    h2Req.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    h2Req.on('error', (err) => fail(err instanceof Error ? err : new Error('HTTP/2 stream error')));
    h2Req.on('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const rawBuf = Buffer.concat(chunks);
      const enc = String(resHeaders['content-encoding'] || '');
      const setCookieRaw = resHeaders['set-cookie'];
      const rawSetCookies = Array.isArray(setCookieRaw)
        ? setCookieRaw.map(String)
        : typeof setCookieRaw === 'string'
        ? [setCookieRaw]
        : [];
      const status = Number(resHeaders[':status'] || 500);
      decompressHttpBody(rawBuf, enc, (decoded) => {
        cleanup();
        resolve({
          status,
          ok: status >= 200 && status < 300,
          rawSetCookies,
          headers: {
            get: (name: string) => {
              const v = resHeaders[name.toLowerCase()];
              if (Array.isArray(v)) return v[0] ?? null;
              return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
            },
          },
          arrayBuffer: async () =>
            decoded.buffer.slice(decoded.byteOffset, decoded.byteOffset + decoded.byteLength) as ArrayBuffer,
        });
      });
    });
    h2Req.end();
  });
}

// Low-level multi-IP (IPv4 / IPv6) HTTP(S) client supporting real DoH-resolved IP socket binding and gzip/br/deflate decoding
function nodeHttpFetch(
  targetUrl: string,
  opts: {
    method?: string;
    headers: Record<string, string>;
    body?: string | Buffer;
    family?: 4 | 6;
    timeoutMs: number;
    resolvedIp?: string | null;
  }
): Promise<NodeHttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const mod = parsed.protocol === 'http:' ? http : https;
    const validDohIp =
      opts.resolvedIp && net.isIP(opts.resolvedIp) && !isPrivateIp(opts.resolvedIp) ? opts.resolvedIp : null;
    const reqOpts: https.RequestOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
      path: `${parsed.pathname}${parsed.search}`,
      method: opts.method || 'GET',
      headers: {
        ...opts.headers,
        'Accept-Encoding': 'gzip, deflate, br',
      },
      family: validDohIp ? (net.isIPv6(validDohIp) ? 6 : 4) : opts.family,
      timeout: opts.timeoutMs,
      agent: validDohIp ? false : parsed.protocol === 'http:' ? keepAliveHttpAgent : keepAliveHttpsAgent,
      // Allow large upstream CSP/Link/Set-Cookie headers (e.g. gemini.google.com sends ~30KB, exceeding Node's 16KB default)
      maxHeaderSize: 131072,
    };
    if (validDohIp) {
      const fam: 4 | 6 = net.isIPv6(validDohIp) ? 6 : 4;
      reqOpts.lookup = createDohLookupFn(validDohIp, fam) as any;
      if (parsed.protocol === 'https:') {
        reqOpts.servername = parsed.hostname;
      }
    }

    const req = mod.request(reqOpts, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const rawBuf = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '');
        const sc = res.headers['set-cookie'];
        const rawSetCookies = Array.isArray(sc) ? sc.map(String) : typeof sc === 'string' ? [sc] : [];
        decompressHttpBody(rawBuf, enc, (decoded) => {
          const status = res.statusCode || 500;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            rawSetCookies,
            headers: {
              get: (name: string) => {
                const v = res.headers[name.toLowerCase()];
                if (Array.isArray(v)) return v[0] ?? null;
                return typeof v === 'string' ? v : null;
              },
            },
            arrayBuffer: async () =>
              decoded.buffer.slice(decoded.byteOffset, decoded.byteOffset + decoded.byteLength) as ArrayBuffer,
          });
        });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Upstream request timeout'));
    });
    req.on('error', (err) => reject(err));
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

// Unwrap known search-engine click-tracking redirects (e.g. Bing /ck/a?!&u=a1<base64url> or news apiclick)
function unwrapKnownRedirectUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // Bing click tracker: https://www.bing.com/ck/a?!&...&u=a1<base64url>
    if (host.endsWith('bing.com') && parsed.pathname.startsWith('/ck/a')) {
      const u = parsed.searchParams.get('u');
      if (u && u.length > 2) {
        let b64Part = u.startsWith('a1') ? u.slice(2) : u;
        b64Part = b64Part.replace(/-/g, '+').replace(/_/g, '/');
        while (b64Part.length % 4) {
          b64Part += '=';
        }
        try {
          const decoded = Buffer.from(b64Part, 'base64').toString('utf8').trim();
          if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
            return decoded;
          }
          if (decoded.startsWith('/')) {
            return new URL(decoded, 'https://www.bing.com').toString();
          }
        } catch {
          // fallback
        }
      }
    }

    // Bing News apiclick redirect: https://www.bing.com/news/apiclick.aspx?...&url=<encoded>
    if (host.endsWith('bing.com') && parsed.pathname.includes('apiclick')) {
      const target = parsed.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }

    // Unwrap accidental nested/corrupted /api/browse?url=... paths (e.g. from <base href> resolution)
    if (parsed.pathname === '/api/browse' && parsed.searchParams.get('url')) {
      const inner = parsed.searchParams.get('url')!;
      if (/^https?:\/\//i.test(inner)) {
        return unwrapKnownRedirectUrl(inner);
      }
    }

    // Google / YouTube consent wall redirect: https://consent.google.com/m?continue=https%3A%2F%2F...
    if ((host.startsWith('consent.google.') || host.startsWith('consent.youtube.')) && parsed.searchParams.get('continue')) {
      const cont = parsed.searchParams.get('continue')!;
      if (/^https?:\/\//i.test(cont)) {
        approveHostCookies(host.includes('youtube') ? 'youtube.com' : 'google.com');
        return unwrapKnownRedirectUrl(cont);
      }
    }

    // Google outbound redirect: https://www.google.com/url?q=<encoded>
    if (host.endsWith('google.com') && parsed.pathname === '/url') {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // ignore malformed URL
  }
  return rawUrl;
}

// Safely extract a redirect URL from Bing/JS interstitial redirect HTML pages
function extractInterstitialRedirectUrl(html: string, currentUrl: string): string | null {
  // 1. Bing /ck/a interstitial JS redirect: var u = "https://...";
  try {
    const u = new URL(currentUrl);
    if (u.hostname.toLowerCase().endsWith('bing.com') && u.pathname.startsWith('/ck/a')) {
      const m = html.match(/var\s+u\s*=\s*["'](https?:\/\/[^"']+)["']/i);
      if (m?.[1]) return decodeHtmlEntities(m[1]);
    }
  } catch {
    // ignore
  }

  // 2. Tiny HTML pages whose sole purpose is a <meta http-equiv="refresh" content="0;url=..."> or simple JS redirect
  if (html.length < 18000) {
    const refreshMatch = html.match(
      /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url\s*=\s*([^"'\s>]+)/i
    ) || html.match(
      /<meta[^>]+content=["'][^"']*url\s*=\s*([^"'\s>]+)[^>]*http-equiv=["']?refresh["']?/i
    );
    if (refreshMatch?.[1]) {
      const rawTarget = decodeHtmlEntities(refreshMatch[1]).replace(/^['"]|['"]$/g, '').trim();
      try {
        const resolved = new URL(rawTarget, currentUrl).toString();
        if (/^https?:\/\//i.test(resolved) && resolved !== currentUrl) return resolved;
      } catch {
        // ignore
      }
    }

    // 3. Simple JS redirect on tiny interstitial/shortener pages (avoid false triggers on real apps)
    const strippedTextLen = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim().length;
    if (strippedTextLen < 350) {
      const jsMatch = html.match(
        /(?:window\.|document\.)?location(?:\.href)?\s*(?:=|\.replace\(|\.assign\()\s*["'](https?:\/\/[^"'\\]+)["']/i
      );
      if (jsMatch?.[1]) {
        const candidate = decodeHtmlEntities(jsMatch[1]).trim();
        if (/^https?:\/\//i.test(candidate) && candidate !== currentUrl) return candidate;
      }
    }
  }

  // 4. Stub embed redirectors (e.g. embed pages where xplayerSettings is null & shareLink points to actual watch page)
  if (/"embedType"\s*:\s*"direct"/i.test(html) && /"xplayerSettings"\s*:\s*null/i.test(html)) {
    const shareMatch = html.match(/"shareLink"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/i);
    if (shareMatch?.[1]) {
      const shareUrl = decodeHtmlEntities(shareMatch[1].replace(/\\\//g, '/')).trim();
      try {
        const cur = new URL(currentUrl);
        const nxt = new URL(shareUrl);
        if (nxt.hostname === cur.hostname && nxt.pathname !== cur.pathname && /^https?:$/i.test(nxt.protocol)) {
          return nxt.toString();
        }
      } catch {
        // ignore
      }
    }
  }

  return null;
}

// Decode HTML buffer respecting Content-Type or <meta charset> (fixes garbled windows-1256 Arabic pages!)
async function decodeResponseHtml(response: { headers: { get: (n: string) => string | null }; arrayBuffer: () => Promise<ArrayBuffer> }): Promise<string> {
  const buf = await response.arrayBuffer();
  const contentType = response.headers.get('content-type') || '';
  const headerCharset = contentType.match(/charset=([^\s;]+)/i)?.[1]?.replace(/["']/g, '');
  let charset = headerCharset || '';

  if (!charset) {
    const peek = new TextDecoder('latin1').decode(buf.slice(0, 2048));
    charset =
      peek.match(/<meta[^>]+charset=["']?\s*([a-zA-Z0-9_-]+)/i)?.[1] ||
      peek.match(/content=["'][^"']*charset=([a-zA-Z0-9_-]+)/i)?.[1] ||
      'utf-8';
  }

  try {
    return new TextDecoder(charset.toLowerCase()).decode(buf);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
}

function getAcceptLanguageHeader(lang?: string): string {
  if (lang === 'en') return 'en-US,en;q=0.9,ar;q=0.5';
  if (lang === 'ar') return 'ar-SA,ar;q=0.95,en-US;q=0.7,en;q=0.6';
  if (lang && lang !== 'auto' && /^[a-zA-Z]{2}(-[a-zA-Z]{2})?(,[a-zA-Z]{2}(-[a-zA-Z]{2})?(;q=[0-9.]+)?)*$/.test(lang)) {
    return lang;
  }
  return 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7';
}

function detectTextDirection(text: string): 'rtl' | 'ltr' {
  const arCount = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const enCount = (text.match(/[A-Za-z]/g) || []).length;
  return arCount > enCount * 0.4 && arCount > 5 ? 'rtl' : 'ltr';
}

// Detect genuine anti-bot JS verification challenges or search engine CAPTCHAs WITHOUT false-positiving on real HTTP 200 websites
// (e.g. sites mentioning hcaptcha.com inside CSP <meta> tags or "datadome" inside JS config/feature flags)
function isAntiBotChallengeHtml(status: number, html: string, finalUrl = ''): boolean {
  const lowerUrl = finalUrl.toLowerCase();
  if (
    /google\.[^/]+\/sorry\//i.test(lowerUrl) ||
    /yandex\.[^/]+\/showcaptcha/i.test(lowerUrl) ||
    /\/bot-wall(\?|$|\/)/i.test(lowerUrl) ||
    /geo\.captcha-delivery\.com|validate\.perfdrive\.com|challenges\.cloudflare\.com|_incapsula_resource|distil_r_captcha/i.test(lowerUrl)
  ) {
    return true;
  }
  // Catch Google's empty JS-only search bootstrap shell (0 results, infinite enablejs redirect loop inside iframe)
  if (/httpservice\/retry\/enablejs/i.test(lowerUrl) || /httpservice\/retry\/enablejs/i.test(html)) {
    return true;
  }
  if (
    /google\.[^/]+\/search/i.test(lowerUrl) &&
    (/إذا لم تتم إعادة توجيهك خلال بضع ثوانٍ|If you are not redirected within a few seconds|Please click here if you are not redirected|في حال مواجهة مشاكل في الوصول إلى "بحث Google"|If you're having trouble accessing Google Search/i.test(html))
  ) {
    return true;
  }
  if (/duckduckgo\.com/i.test(lowerUrl) && (status === 202 || /anomaly\.js|If this error persists/i.test(html))) {
    return true;
  }

  const isBlockedCode = status === 403 || status === 406 || status === 429 || status === 202 || status === 451 || status === 503;

  // Strip <script>, <style>, <meta>, <noscript>, <template>, and HTML comments before inspecting visible challenge text
  const sanitized = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<template[\s\S]*?<\/template>/gi, ' ')
    .replace(/<meta\b[^>]*>/gi, ' ');
  const visibleText = sanitized.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const titleText = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const imgCount = (html.match(/<img\b/gi) || []).length;

  // Never reject rich real HTTP 200 content pages (e.g. SSR galleries/apps with real images & text)
  if (status === 200 && ((html.length >= 25000 && (imgCount >= 2 || visibleText.length >= 350)) || visibleText.length >= 1600)) {
    return false;
  }

  if (isBlockedCode && html.trim().length < 28000) {
    if (
      /Just a moment|cf-browser-verification|Checking your browser|is loading \.\.\.|Enable JavaScript and cookies|Attention Required|Access Denied|px-captcha|PerimeterX|challenge-platform|Verify you are human|unusual traffic|showcaptchafast|smartcaptcha|Are you a robot\?/i.test(
        `${titleText} ${visibleText}`
      ) ||
      visibleText.length < 400
    ) {
      return true;
    }
  }

  // Only detect captcha widgets on short/interstitial pages where the widget IS the whole page
  if (visibleText.length < 1500) {
    if (
      /g-recaptcha|hcaptcha|cf-turnstile|datadome|px-captcha|PerimeterX|_Incapsula_Resource|showcaptchafast|smartcaptcha/i.test(
        sanitized
      ) ||
      /unusual traffic from your computer|حركة مرور غير معتادة|Access to this page has been denied|Please verify you are a human|Are you a robot\?/i.test(
        visibleText
      ) ||
      /^(Just a moment|Attention Required|Access Denied|Dreamstime is loading|Please Wait|Cloudflare|Verification)/i.test(
        titleText
      )
    ) {
      return true;
    }
  }

  return isBlockedCode && visibleText.length < 250;
}

function storeCookiesInJar(
  jar: Map<string, Map<string, string>>,
  hostname: string,
  setCookies?: string[],
  persistStore?: Map<string, Map<string, string>>
): void {
  if (!setCookies || setCookies.length === 0) return;
  const reqHost = normalizeCookieHost(hostname);
  if (!reqHost) return;
  for (const raw of setCookies) {
    const segments = raw.split(';');
    const firstPart = segments[0]?.trim();
    if (!firstPart) continue;
    const eq = firstPart.indexOf('=');
    if (eq <= 0) continue;
    const name = firstPart.slice(0, eq).trim();
    const val = firstPart.slice(eq + 1).trim();
    if (!name || name === '__proto__' || name === 'constructor' || name === 'prototype') continue;

    // Respect cookie Domain attribute only when it is valid suffix of the responding host (prevents cross-domain injection)
    let targetHost = reqHost;
    for (let i = 1; i < segments.length; i++) {
      const attr = segments[i].trim();
      const lower = attr.toLowerCase();
      if (lower.startsWith('domain=')) {
        const attrHost = normalizeCookieHost(attr.slice(7));
        if (attrHost && (reqHost === attrHost || reqHost.endsWith(`.${attrHost}`)) && attrHost.includes('.')) {
          targetHost = attrHost;
        }
        break;
      }
    }

    const targets = persistStore ? [jar, persistStore] : [jar];
    for (const store of targets) {
      const bucket = getOrCreateHostCookieBucket(store, targetHost);
      if (bucket.size < 50 || bucket.has(name)) {
        bucket.set(name, val);
      }
    }
  }
}

function getCookieHeaderFromJar(
  jar: Map<string, Map<string, string>>,
  hostname: string,
  baseCookie?: string,
  persistStore?: Map<string, Map<string, string>>
): string | undefined {
  const parts: string[] = [];
  const host = normalizeCookieHost(hostname);
  const seen = new Set<string>();

  // Priority 1: actual server-issued cookies for this session (request jar), then persistent host jar
  const stores = persistStore ? [jar, persistStore] : [jar];
  for (const store of stores) {
    for (const [k, map] of store.entries()) {
      if (host === k || host.endsWith(`.${k}`)) {
        for (const [ck, cv] of map.entries()) {
          if (!seen.has(ck)) {
            seen.add(ck);
            parts.push(`${ck}=${cv}`);
          }
        }
      }
    }
  }

  // Priority 2: pre-seeded consent / SafeSearch defaults for cookies not yet stored from server
  if (baseCookie) {
    for (const pair of baseCookie.split(';')) {
      const trimmed = pair.trim();
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const ck = trimmed.slice(0, eq).trim();
      if (ck && !seen.has(ck)) {
        seen.add(ck);
        parts.push(trimmed);
      }
    }
  }

  return parts.length > 0 ? parts.join('; ') : undefined;
}

function raceFirstGoodResponse<T>(
  tasks: Array<Promise<T>>,
  isGood: (val: T) => boolean
): Promise<T | null> {
  if (tasks.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let remaining = tasks.length;
    let firstAny: T | null = null;
    let done = false;
    for (const task of tasks) {
      task
        .then((val) => {
          if (done) return;
          if (isGood(val)) {
            done = true;
            resolve(val);
            return;
          }
          if (firstAny === null) firstAny = val;
          remaining--;
          if (remaining === 0) {
            done = true;
            resolve(firstAny);
          }
        })
        .catch(() => {
          if (done) return;
          remaining--;
          if (remaining === 0) {
            done = true;
            resolve(firstAny);
          }
        });
    }
  });
}

// Safely follow redirects up to 7 hops with SSRF validation, persistent host cookies, auto-consent,
// native HTTP/2 primary transport, and parallel IPv4/IPv6 + multi-browser route racing
async function safeFetchExternal(
  startUrl: string,
  timeoutMs = 10000,
  lang: string = 'auto',
  viewMode: 'desktop' | 'mobile' = 'desktop',
  options?: {
    safeSearchOff?: boolean;
    route?: ConnectionRouteId;
    autoAcceptCookies?: boolean;
    method?: string;
    body?: string | Buffer;
    contentType?: string;
    doh?: DohProviderId;
    region?: string;
    sendPrivacyHeaders?: boolean;
  }
): Promise<{ response: NodeHttpResponse; finalUrl: string }> {
  const safeSearchOff = options?.safeSearchOff !== false;
  const route: ConnectionRouteId = options?.route || 'auto';
  const autoAcceptCookies = options?.autoAcceptCookies !== false;
  const effectiveDoh: DohProviderId =
    options?.doh ?? (vpnSession.connected ? vpnSession.dohProvider : 'system');
  const effectiveRegion = options?.region ?? (vpnSession.connected ? vpnSession.region : 'auto');
  let currentMethod = (options?.method || 'GET').toUpperCase();
  let currentBody = options?.body;
  let currentContentType = options?.contentType;
  let currentUrl = applySafeSearchOffToUrl(unwrapKnownRedirectUrl(startUrl), safeSearchOff, effectiveRegion);
  const acceptLang = getAcceptLanguageHeader(lang);
  const cookieJar = new Map<string, Map<string, string>>();

  const attemptProfiles: Array<{ family?: 4 | 6; profile: 'chrome' | 'firefox' | 'safari'; mode: 'desktop' | 'mobile'; useH2?: boolean }> =
    route === 'ipv4'
      ? [
          { family: 4, profile: 'chrome', mode: viewMode, useH2: true },
          { family: 4, profile: 'firefox', mode: viewMode, useH2: true },
          { family: 4, profile: 'chrome', mode: viewMode, useH2: false },
        ]
      : route === 'ipv6'
      ? [
          { family: 6, profile: 'chrome', mode: viewMode, useH2: false },
          { family: 4, profile: 'chrome', mode: viewMode, useH2: true },
        ]
      : route === 'firefox'
      ? [
          { family: 4, profile: 'firefox', mode: viewMode, useH2: true },
          { family: 4, profile: 'firefox', mode: viewMode, useH2: false },
          { family: 6, profile: 'firefox', mode: viewMode, useH2: false },
        ]
      : route === 'safari'
      ? [
          { family: 4, profile: 'safari', mode: viewMode, useH2: true },
          { family: 4, profile: 'safari', mode: viewMode, useH2: false },
          { family: 6, profile: 'safari', mode: viewMode, useH2: false },
        ]
      : [
          { family: 4, profile: 'chrome', mode: viewMode, useH2: true },
          { family: 4, profile: 'firefox', mode: viewMode, useH2: true },
          { family: 4, profile: 'safari', mode: viewMode === 'desktop' ? 'mobile' : 'desktop', useH2: true },
          { family: 6, profile: 'chrome', mode: viewMode, useH2: false },
        ];

  for (let hop = 0; hop < 7; hop++) {
    currentUrl = applySafeSearchOffToUrl(unwrapKnownRedirectUrl(currentUrl), safeSearchOff, effectiveRegion);
    const validatedTarget = await resolveValidatedExternalTarget(currentUrl, effectiveDoh);
    if (!validatedTarget) {
      throw new Error('تم حظر هذا العنوان لأسباب أمنية (نطاق محلي أو غير مسموح به)');
    }
    const validated = validatedTarget.url;
    // Use DoH-resolved public IP directly on sockets when IPv6 route isn't specifically forcing v6
    const dohResolvedIp =
      effectiveDoh !== 'system' && route !== 'ipv6' && validatedTarget.dohInfo?.ip
        ? validatedTarget.dohInfo.ip
        : null;

    let hopAcceptLang = acceptLang;
    if (
      validated.hostname.toLowerCase().endsWith('bing.com') &&
      safeSearchOff &&
      (!effectiveRegion || effectiveRegion === 'auto')
    ) {
      const qTxt = validated.searchParams.get('q') || '';
      if (!/[\u0600-\u06FF]/.test(qTxt)) {
        hopAcceptLang = 'en-GB,en;q=0.95';
      }
    }

    const doFetch = async (
      attempt: {
        family?: 4 | 6;
        profile: 'chrome' | 'firefox' | 'safari';
        mode: 'desktop' | 'mobile';
        useH2?: boolean;
      },
      perAttemptMs: number
    ): Promise<NodeHttpResponse> => {
      const ua = getUpstreamUserAgent(validated.hostname, attempt.mode, attempt.profile);
      const headers: Record<string, string> = {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': hopAcceptLang,
        'Upgrade-Insecure-Requests': '1',
        'Cache-Control': 'no-cache',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1',
      };
      if (options?.sendPrivacyHeaders ?? vpnSession.sendPrivacyHeaders) {
        headers.DNT = '1';
        headers['Sec-GPC'] = '1';
      }
      if (currentMethod === 'POST') {
        if (currentContentType) {
          headers['Content-Type'] = currentContentType;
        }
        if (currentBody !== undefined) {
          const bodyLen = Buffer.isBuffer(currentBody) ? currentBody.byteLength : Buffer.byteLength(currentBody);
          headers['Content-Length'] = String(bodyLen);
        }
        headers.Origin = validated.origin;
        headers.Referer = validated.toString();
      }
      const hostApproved = autoAcceptCookies || isHostCookieApproved(validated.hostname);
      const baseCookie = buildUnrestrictedCookies(validated.hostname, safeSearchOff, hostApproved, effectiveRegion);
      const cookieHeader = getCookieHeaderFromJar(cookieJar, validated.hostname, baseCookie, PERSISTENT_HOST_COOKIES);
      if (cookieHeader) {
        headers.Cookie = cookieHeader;
      }
      const boundIp = attempt.family === 6 ? null : dohResolvedIp;
      if (currentMethod === 'GET' && attempt.useH2 && validated.protocol === 'https:') {
        try {
          return await nodeHttp2Fetch(validated.toString(), {
            headers,
            timeoutMs: perAttemptMs,
            resolvedIp: boundIp,
          });
        } catch {
          // Seamless fallback to HTTP/1.1 if server rejects HTTP/2 ALPN or stream
        }
      }
      try {
        return await nodeHttpFetch(validated.toString(), {
          method: currentMethod,
          headers,
          body: currentBody,
          family: attempt.family,
          timeoutMs: perAttemptMs,
          resolvedIp: boundIp,
        });
      } catch (err) {
        if (boundIp) {
          return await nodeHttpFetch(validated.toString(), {
            method: currentMethod,
            headers,
            body: currentBody,
            family: attempt.family,
            timeoutMs: perAttemptMs,
          });
        }
        throw err;
      }
    };

    const primaryTimeout = Math.min(timeoutMs, 5000);
    const retryTimeout = Math.min(timeoutMs, 4200);
    const isWiki = validated.hostname.endsWith('wikipedia.org') || validated.hostname.endsWith('wikimedia.org');

    const needsRotate = (r: NodeHttpResponse) => {
      if (
        r.status === 403 ||
        r.status === 406 ||
        r.status === 429 ||
        r.status === 202 ||
        r.status === 451 ||
        r.status === 502 ||
        r.status === 503 ||
        r.status === 504 ||
        (r.status >= 520 && r.status <= 526)
      ) return true;
      const loc = r.headers.get('location') || '';
      if (/google\.[^/]+\/sorry\/|yandex\.[^/]+\/showcaptcha/i.test(loc)) return true;
      return false;
    };

    let response: NodeHttpResponse | null = null;
    try {
      response = await doFetch(attemptProfiles[0], primaryTimeout);
    } catch {
      response = null;
    }

    // Parallel route racing when primary GET attempt fails or returns a restricted status
    if (currentMethod === 'GET' && (!response || (!isWiki && needsRotate(response))) && attemptProfiles.length > 1) {
      const raced = await raceFirstGoodResponse(
        attemptProfiles.slice(1).map((p) => doFetch(p, retryTimeout)),
        (r) => r.ok || (!needsRotate(r) && r.status >= 300 && r.status < 400)
      );
      if (raced && (!response || raced.ok || (!needsRotate(raced) && raced.status >= 300 && raced.status < 400))) {
        response = raced;
      }
    }

    if (!response) {
      throw new Error('تعذر الاتصال بالموقع عبر مسارات النفق المتاحة');
    }

    recordVpnTunnelActivity(
      validated.hostname,
      validatedTarget.dohInfo?.ip || validatedTarget.resolvedIp,
      validatedTarget.dohInfo?.serverNameAr
    );

    storeCookiesInJar(cookieJar, validated.hostname, response.rawSetCookies, PERSISTENT_HOST_COOKIES);

    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      const resolvedLoc = new URL(location, validated.toString()).toString();
      // If upstream redirects straight to CAPTCHA/bot-wall, return immediately so gateway recovers seamlessly
      if (
        /google\.[^/]+\/sorry\/|yandex\.[^/]+\/showcaptcha|httpservice\/retry\/enablejs|\/bot-wall(\?|$|\/)|geo\.captcha-delivery\.com|validate\.perfdrive\.com|challenges\.cloudflare\.com|_incapsula_resource|distil_r_captcha/i.test(
          resolvedLoc
        )
      ) {
        return { response, finalUrl: resolvedLoc };
      }
      // Automatically bypass Google/YouTube consent wall redirects when consent cookies are approved
      if (
        (autoAcceptCookies || isHostCookieApproved(validated.hostname)) &&
        /consent\.(?:google|youtube)\./i.test(resolvedLoc)
      ) {
        const contParam = new URL(resolvedLoc).searchParams.get('continue');
        if (contParam && /^https?:\/\//i.test(contParam)) {
          approveHostCookies(resolvedLoc.includes('youtube') ? 'youtube.com' : 'google.com');
          currentMethod = 'GET';
          currentBody = undefined;
          currentContentType = undefined;
          currentUrl = applySafeSearchOffToUrl(unwrapKnownRedirectUrl(contParam), safeSearchOff, effectiveRegion);
          continue;
        }
      }
      if (response.status === 301 || response.status === 302 || response.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
        currentContentType = undefined;
      }
      currentUrl = applySafeSearchOffToUrl(unwrapKnownRedirectUrl(resolvedLoc), safeSearchOff, effectiveRegion);
      continue;
    }

    return { response, finalUrl: validated.toString() };
  }
  throw new Error('تم تجاوز الحد الأقصى لعمليات إعادة التوجيه');
}

// Inject <base href>, fast preconnects, broken-image proxy fallback, live Arabic DOM translator, desktop fit-zoom, and navigation bridge
function rewriteHtmlForGateway(
  html: string,
  finalUrl: string,
  unlock = false,
  viewMode: 'desktop' | 'mobile' = 'desktop',
  autoTranslateAr = false,
  safeSearchOff = true,
  route: ConnectionRouteId = 'auto',
  darkMode = true,
  dohProvider: DohProviderId = 'auto',
  region = 'auto',
  proxyOrigin = '',
  autoAcceptCookies = true
): string {
  const safeBase = escapeHtml(finalUrl);
  const normalizedProxyOrigin = (proxyOrigin || '').replace(/\/+$/, '');
  let originHint = '';
  try {
    originHint = new URL(finalUrl).origin;
  } catch {
    originHint = '';
  }
  const refQs = originHint ? `&ref=${encodeURIComponent(originHint)}` : '';
  const gatewaySuffix = `${unlock ? '&unlock=1' : ''}&view=${viewMode}${autoTranslateAr ? '&translate=ar' : ''}${
    safeSearchOff ? '&safesearch=off' : '&safesearch=on'
  }&dark=${darkMode ? '1' : '0'}${route !== 'auto' ? `&route=${encodeURIComponent(route)}` : ''}&doh=${encodeURIComponent(dohProvider)}${
    region && region !== 'auto' ? `&region=${encodeURIComponent(region)}` : ''
  }`;
  const mediaSuffix = `&inline=1${unlock ? '&unlock=1' : ''}${refQs}`;
  const layoutFixCss = `
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  max-width: 100%;
  overflow-x: hidden;
}
img, video, canvas, iframe, table, pre, embed, object {
  max-width: 100% !important;
}
@media (max-width: 640px) {
  html, body {
    max-width: 100vw !important;
    overflow-x: hidden !important;
  }
  [class*="sidebar"], aside {
    max-width: 100% !important;
  }
}
/* Clean Search Engine Results: hide Bing Wallpaper, app-install banners, popups & ad blocks */
#bgDiv, #bgLink, .hp_body .img_cont, .hp_top_cover, .img_uhd, .vs_cont,
#b_hp_promo, #bnp_container, .bnp_rich_div, .bnp_dlog, .bnp_btn_accept,
.b_bing_wallpaper, [aria-label*="Wallpaper" i], [href*="bingwallpaper" i],
.bottom_row .scroll_cont, .musCardCont, #id_mobile, .mobile-upsell,
#b_notificationContainer_bop, .s-mobile-app-banner, .js-badge-promo,
.distribution__item, .badge-link, .b_ad, .b_adTop, .b_adBottom,
.b_msg, .m-ad, .serp-ad, .organic__ad {
  display: none !important;
  visibility: hidden !important;
  height: 0 !important;
  max-height: 0 !important;
  overflow: hidden !important;
}
body.b_hp, .hp_body, .hp_cont {
  background-image: none !important;
  background-color: ${darkMode ? '#0b0f19' : '#ffffff'} !important;
}
.hp_body .sbox, .b_searchboxForm {
  position: relative !important;
  z-index: 50 !important;
  visibility: visible !important;
  opacity: 1 !important;
}
h1 img, h2 img, header img, .ahmia-home-logo img {
  max-width: 100% !important;
  height: auto !important;
}
/* Guard against unstyled inline SVG icons blowing up to full viewport width while CSS loads or fails */
svg:not([width]):not([height]) {
  max-width: 100%;
  max-height: 160px;
}
header svg:not([width]),
nav svg:not([width]),
[role="banner"] svg:not([width]) {
  max-width: 28px !important;
  max-height: 28px !important;
  width: auto;
}
button > svg:not([width]),
a > svg:not([width]),
[class*="icon"] svg:not([width]),
[class*="menu"] svg:not([width]),
[class*="search"] svg:not([width]) {
  max-width: 26px !important;
  max-height: 26px !important;
  width: auto;
}
[class*="logo"] svg:not([width]),
[class*="brand"] svg:not([width]) {
  max-height: 36px !important;
  max-width: 150px !important;
  width: auto;
}
[class*="play"] svg:not([width]),
.player-container svg:not([width]),
.video-player svg:not([width]) {
  max-width: 72px;
  max-height: 72px;
}
video[data-alaghalab-preview-video="1"] {
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  object-fit: cover !important;
  z-index: 4 !important;
  background: #000 !important;
  pointer-events: none !important;
  border-radius: inherit;
}
[data-alaghalab-studio-active="1"] {
  outline: 2px solid rgba(56, 189, 248, 0.72) !important;
  outline-offset: -2px;
}
/* Suppress Ahmia's fake-clone warning overlay caused by proxy hostname mismatch */
#warning {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
/* Clean Google homepage alignment and sizing across mobile & RTL */
.RNNXgb {
  display: flex !important;
  align-items: center !important;
  max-width: min(584px, 94vw) !important;
  min-height: 48px !important;
  margin-left: auto !important;
  margin-right: auto !important;
  padding: 0 10px !important;
  gap: 4px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
}
.A8SBwf {
  max-width: 100% !important;
  margin-left: auto !important;
  margin-right: auto !important;
}
.SDkEP, .a4bIc, .M8H8pb, .ClJ9Yb {
  display: flex !important;
  align-items: center !important;
  min-width: 0 !important;
}
.a4bIc {
  flex: 1 1 auto !important;
}
textarea.gLFyf, input.gLFyf {
  min-height: 36px !important;
  line-height: 1.4 !important;
  padding-top: 6px !important;
  padding-bottom: 6px !important;
  margin: 0 !important;
  font-size: 15px !important;
  box-sizing: border-box !important;
}
.plR5qb .bvUkz, .plR5qb button, .plR5qb a {
  min-height: 34px !important;
  padding: 0 12px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 6px !important;
  white-space: nowrap !important;
}
.FPdoLc, .lJ9FBc, .kZtr1b {
  display: flex !important;
  flex-wrap: wrap !important;
  justify-content: center !important;
  align-items: center !important;
  gap: 8px !important;
}
.gNO89b, .RNmpXc, .FPdoLc input[type="submit"], .kZtr1b input[type="submit"] {
  height: 38px !important;
  padding: 0 18px !important;
  margin: 2px 4px !important;
  font-size: 13.5px !important;
  border-radius: 10px !important;
  line-height: normal !important;
}
.g55egf.xQQEXb {
  display: flex !important;
  flex-wrap: wrap !important;
  justify-content: center !important;
  gap: 4px 10px !important;
  padding: 6px 10px !important;
}
.O3yKUb {
  padding: 10px 16px !important;
  font-size: 13.5px !important;
}
.eQtdDf, a.eQtdDf {
  padding: 8px 10px !important;
  font-size: 13px !important;
}
/* Suppress Bing/Microsoft & common GDPR cookie consent overlays blocking the search box */
#bnp_container, #bnp_cookie_banner, #bnp_overlay, #bnp_ttc_div, #bnp_btn_accept, #bnp_btn_reject,
.bnp_banner, .bnp_hfly_cta, [id^="bnp_"], [class^="bnp_"], .msccBannerV2, #msccBannerV2, .b_cookie_banner,
#onetrust-consent-sdk, #onetrust-banner-sdk, #CybotCookiebotDialog, .fc-consent-root, #qc-cmp2-container, [data-alaghalab-dismissed="1"] {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
  opacity: 0 !important;
  width: 0 !important;
  height: 0 !important;
  max-width: 0 !important;
  overflow: hidden !important;
  z-index: -1 !important;
}
/* Clean Bing mobile viewport, search window & high-contrast search input */
.hp_body, .hp_cont, #hp_container, .sbox_wrapper, #b_header, #b_content, #b_results, .b_scopebar {
  max-width: 100vw !important;
  box-sizing: border-box !important;
}
#b_header {
  width: 100% !important;
  overflow: visible !important;
}
#sw_as {
  z-index: 9999 !important;
}
/* Ensure login, signup, & voice/video chat modal dialogs stay interactive, visible, and within viewport */
[role="dialog"], [aria-modal="true"], dialog[open] {
  max-width: min(96vw, 680px) !important;
  max-height: 94vh !important;
  overflow-y: auto !important;
  box-sizing: border-box !important;
}
#sb_form, .b_searchboxForm, .sbox {
  display: flex !important;
  align-items: center !important;
  width: min(640px, calc(100vw - 24px)) !important;
  max-width: calc(100vw - 24px) !important;
  min-height: 48px !important;
  margin-left: auto !important;
  margin-right: auto !important;
  padding: 2px 10px !important;
  box-sizing: border-box !important;
  border-radius: 24px !important;
  overflow: visible !important;
  gap: 6px !important;
}
#sb_form .b_searchboxForm, .sbox #sb_form {
  width: 100% !important;
  max-width: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  box-shadow: none !important;
  background: transparent !important;
}
#sb_form_q, .b_searchbox, input.b_searchbox, textarea.b_searchbox,
#sb_form_q:focus, .b_searchbox:focus {
  flex: 1 1 auto !important;
  width: 100% !important;
  min-width: 0 !important;
  min-height: 44px !important;
  height: 44px !important;
  padding: 8px 10px !important;
  margin: 0 !important;
  font-size: 16px !important;
  line-height: 1.4 !important;
  color: #111111 !important;
  -webkit-text-fill-color: #111111 !important;
  caret-color: #1a73e8 !important;
  background: transparent !important;
  background-color: transparent !important;
  opacity: 1 !important;
  box-shadow: none !important;
  border: none !important;
  outline: none !important;
  unicode-bidi: plaintext !important;
}
#sb_form_q::placeholder, .b_searchbox::placeholder {
  color: #6b7280 !important;
  -webkit-text-fill-color: #6b7280 !important;
  opacity: 1 !important;
}
#sb_form_go, #search_icon, .search.icon.tooltip, #sb_clt, #b_mic, .mic_cont {
  flex: 0 0 auto !important;
}
.b_searchboxForm .b_searchboxSubmit, #sb_form_go {
  min-width: 36px !important;
  min-height: 36px !important;
}
#b_results {
  padding-left: 10px !important;
  padding-right: 10px !important;
}
.b_algo, .b_ans, .b_topborder {
  max-width: 100% !important;
  overflow-wrap: anywhere !important;
}
/* Strictly preserve crisp, vivid, unblurred images and videos in BOTH light and dark modes */
img, video, picture, source, canvas, figure, figure img, a img, [role="img"], video::-webkit-media-controls {
  filter: none !important;
  -webkit-filter: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  opacity: 1 !important;
  mix-blend-mode: normal !important;
}
[class*="blur"], [class*="blurred"], [class*="nsfw"], [class*="sensitive"], [class*="spoiler"],
[class*="censor"], [class*="dim"], [data-blur], [style*="blur("] {
  filter: none !important;
  -webkit-filter: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
[class*="blur"] img, [class*="blur"] video,
[class*="blurred"] img, [class*="blurred"] video,
[class*="nsfw"] img, [class*="nsfw"] video,
[class*="sensitive"] img, [class*="sensitive"] video,
[class*="spoiler"] img, [class*="spoiler"] video,
[class*="censor"] img, [class*="censor"] video,
[data-blur] img, [data-blur] video,
[style*="blur("] img, [style*="blur("] video {
  filter: none !important;
  -webkit-filter: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  opacity: 1 !important;
  visibility: visible !important;
}
.nsfw-overlay, .blur-overlay, .sensitive-overlay, .spoiler-overlay, .censor-overlay, [class*="blur-mask"], [class*="nsfw-mask"] {
  display: none !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
`;
  const darkModeCss = `
html, body {
  color-scheme: dark !important;
  background-color: #0b101d !important;
  color: #e2e8f0 !important;
}
main, article, section, header, nav, footer, aside, table, thead, tbody, tr, th, td, ul, ol, dl, form, fieldset, dialog,
#ahmiaHeader, #ahmiaMainContent, #ahmiaSearchArea, #ahmiaDescriptionArea, .searchResults, .result,
#b_header, #b_content, #b_results, .b_algo, .b_no, .b_ans, .b_context, .b_msg, .b_pag, .b_topborder, .b_caption, .b_rich, .b_entityTP, .b_vList, .b_focusTextSmall,
div[role="main"], div[id*="content"], div[id*="main"], div[class*="content"], div[class*="container"], div[class*="wrapper"], div[class*="card"], div[class*="panel"], div[class*="modal"], div[class*="dropdown"], div[class*="result"] {
  background-color: #0f172a !important;
  color: #e2e8f0 !important;
  border-color: #1e293b !important;
}
#ahmiaHeader nav ul, #ahmiaHeader ul.primary, #ahmiaHeader ul.secondary {
  list-style: none !important;
  display: flex !important;
  flex-wrap: wrap !important;
  gap: 8px 14px !important;
  padding: 8px 12px !important;
  margin: 0 !important;
}
#ahmiaSearchArea {
  padding: 16px !important;
  text-align: center !important;
}
#ahmiaMainContent .result, ul.searchResults > li {
  padding: 12px 14px !important;
  margin: 8px 0 !important;
  border: 1px solid #1e293b !important;
  border-radius: 12px !important;
  background-color: #0f172a !important;
  list-style: none !important;
}
#b_results > li, #b_context > li, .b_no > div, .b_algo header, .b_algo h2, .b_attribution {
  background-color: transparent !important;
  color: #e2e8f0 !important;
}
h1, h2, h3, h4, h5, h6 {
  color: #f8fafc !important;
}
body, div, article, main, section, p, li, dt, dd, blockquote, td, th, figcaption, [class*="review"], [class*="desc"], [class*="summary"], [class*="text"] {
  color: #e2e8f0 !important;
}
span, label, legend, strong, em, b, i, small, caption {
  color: inherit;
}
[role="alert"], [aria-live="assertive"], [class*="error-banner"], [class*="alert-danger"] {
  background-color: #450a0a !important;
  color: #fecaca !important;
  border-color: #dc2626 !important;
}
[role="alert"] *, [aria-live="assertive"] * {
  color: #fecaca !important;
}
a, a:visited, a span, .result h4 a {
  color: #7dd3fc !important;
}
a:hover {
  color: #bae6fd !important;
}
input, textarea, select, button {
  background-color: #1e293b !important;
  color: #f1f5f9 !important;
  border-color: #334155 !important;
}
input::placeholder, textarea::placeholder {
  color: #94a3b8 !important;
}
pre, code, kbd, samp {
  background-color: #020617 !important;
  color: #e2e8f0 !important;
  border-color: #1e293b !important;
}
/* Strictly preserve crisp, vivid, unblurred images and videos in dark mode */
img, video, picture, source, canvas, figure, figure img, a img, [role="img"], video::-webkit-media-controls {
  filter: none !important;
  -webkit-filter: none !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  opacity: 1 !important;
  mix-blend-mode: normal !important;
}
img, video, canvas {
  background-color: transparent !important;
}
[class*="blur"], [class*="dim"], [style*="blur("] {
  filter: none !important;
  -webkit-filter: none !important;
}
[class*="blur"] img, [class*="blur"] video, [style*="blur("] img, [style*="blur("] video {
  filter: none !important;
  -webkit-filter: none !important;
  opacity: 1 !important;
}
/* Dedicated Google homepage dark-mode normalization (search pill, AI Mode, icons, top bar, buttons, footer) */
.gb_y, .gb_2d, .gb_da, .gb_ea, .gb_L {
  background-color: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
}
a.gb_Aa, a.gb_Vd, a.gb_Zd, a.gb_Oa, .gb_4d {
  background-color: #2563eb !important;
  color: #ffffff !important;
  border: 1px solid #3b82f6 !important;
  border-radius: 9999px !important;
}
a.gb_Aa span, a.gb_Vd span, a.gb_Zd span, a.gb_Oa span, .gb_4d span {
  color: #ffffff !important;
}
.gb_D svg, .gb_C svg {
  fill: #cbd5e1 !important;
  color: #cbd5e1 !important;
}
.RNNXgb {
  background: #1e293b !important;
  background-color: #1e293b !important;
  border: 1px solid #334155 !important;
  border-radius: 9999px !important;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35) !important;
  color: #f8fafc !important;
}
.RNNXgb:hover, .RNNXgb:focus-within {
  border-color: #38bdf8 !important;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45) !important;
}
.A8SBwf, .SDkEP, .a4bIc, .M8H8pb, .ClJ9Yb, textarea.gLFyf, input.gLFyf, .gLFyf {
  background: transparent !important;
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
  color: #f8fafc !important;
  caret-color: #38bdf8 !important;
  outline: none !important;
}
.RNNXgb button, .RNNXgb a, .RNNXgb [role="button"] {
  background: transparent !important;
  background-color: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
  color: #e2e8f0 !important;
}
.RNNXgb svg, .SDkEP svg, .M8H8pb svg {
  fill: #cbd5e1 !important;
  color: #cbd5e1 !important;
}
.RNNXgb svg path {
  fill: currentColor;
}
.plR5qb, .plR5qb .bvUkz, .plR5qb button, .plR5qb a {
  background: #0f172a !important;
  background-image: none !important;
  border: 1px solid #475569 !important;
  border-radius: 9999px !important;
  color: #f1f5f9 !important;
  box-shadow: none !important;
}
.plR5qb .lTxWLe, .plR5qb span, .plR5qb button span, .plR5qb a span {
  color: #f1f5f9 !important;
  -webkit-text-fill-color: #f1f5f9 !important;
}
.plR5qb svg {
  fill: #7dd3fc !important;
  color: #7dd3fc !important;
}
.gNO89b, .RNmpXc, .FPdoLc input[type="submit"], .kZtr1b input[type="submit"] {
  background-color: #1e293b !important;
  color: #f8fafc !important;
  border: 1px solid #334155 !important;
}
.gNO89b:hover, .RNmpXc:hover, .FPdoLc input[type="submit"]:hover, .kZtr1b input[type="submit"]:hover {
  background-color: #334155 !important;
  border-color: #475569 !important;
}
.O3yKUb, .g55egf, .xQQEXb, .osh6F, .rWLVme, .o3j99.c93Gbe, div[class*="c93Gbe"], .uU7dJb, .KxwPGc, .fbar {
  background-color: #090d16 !important;
  background-image: none !important;
  color: #94a3b8 !important;
  border-color: #1e293b !important;
}
.O3yKUb {
  border-top: 1px solid #1e293b !important;
  border-bottom: 1px solid #1e293b !important;
  color: #cbd5e1 !important;
}
.eQtdDf, a.eQtdDf, .KxwPGc a, .fbar a {
  color: #94a3b8 !important;
}
.eQtdDf:hover, a.eQtdDf:hover, .KxwPGc a:hover, .fbar a:hover {
  color: #7dd3fc !important;
}
/* Dedicated Bing search box dark-mode normalization */
#sb_form, .b_searchboxForm, .sbox {
  background-color: #1e293b !important;
  border: 1px solid #334155 !important;
  color: #f8fafc !important;
}
#sb_form:focus-within, .b_searchboxForm:focus-within, .sbox:focus-within {
  border-color: #38bdf8 !important;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.22) !important;
}
#sb_form_q, .b_searchbox, input.b_searchbox, textarea.b_searchbox,
#sb_form_q:focus, .b_searchbox:focus {
  color: #f8fafc !important;
  -webkit-text-fill-color: #f8fafc !important;
  caret-color: #38bdf8 !important;
  background-color: transparent !important;
  opacity: 1 !important;
}
#sb_form_q::placeholder, .b_searchbox::placeholder {
  color: #94a3b8 !important;
  -webkit-text-fill-color: #94a3b8 !important;
  opacity: 1 !important;
}
#sb_form svg, #sb_form svg path, .b_searchboxForm svg, .b_searchboxForm svg path,
.sbox svg, .sbox svg path, #b_header svg, #b_header svg path, .b_icon {
  fill: #e2e8f0 !important;
  stroke: #e2e8f0 !important;
  color: #e2e8f0 !important;
}
#sb_form_go, #search_icon, .search.icon.tooltip, #sb_clt, #b_mic, .mic_cont, .b_searchboxSubmit {
  background: transparent !important;
  background-color: transparent !important;
  color: #e2e8f0 !important;
  opacity: 1 !important;
}
#b_content {
  width: 100% !important;
  max-width: 100% !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
  padding-left: 12px !important;
  padding-right: 12px !important;
  box-sizing: border-box !important;
}
`;
  const layoutStyleTag = `<style id="alaghalab-layout-fix">${layoutFixCss}</style>`;
  const darkStyleTag = `<style id="alaghalab-dark-style"${darkMode ? '' : ' media="not all"'}>${darkModeCss}</style>`;
  const bridgeScript = `
<script>
(function() {
  var BASE_URL = ${JSON.stringify(finalUrl)};
  var PROXY_ORIGIN = window.location.origin;
  var GATEWAY_QS = ${JSON.stringify(gatewaySuffix)};
  var MEDIA_QS = ${JSON.stringify(mediaSuffix)};
  var VIEW_MODE = ${JSON.stringify(viewMode)};
  var SAFE_SEARCH_OFF = ${JSON.stringify(safeSearchOff)};
  var COOKIE_AUTO_ACCEPT = ${JSON.stringify(autoAcceptCookies)};
  var TRANSLATE_ACTIVE = ${JSON.stringify(autoTranslateAr)};
  var ARABIC_RE = /[\\u0600-\\u06FF]/;
  var ORIG_TEXT_MAP = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var ORIG_HTML_DIR = document.documentElement ? document.documentElement.getAttribute('dir') : null;
  var ORIG_HTML_LANG = document.documentElement ? document.documentElement.getAttribute('lang') : null;
  var TRANSLATING = false;
  var BASE_HOST = '';
  try { BASE_HOST = new URL(BASE_URL).hostname.toLowerCase(); } catch (e) {}
  var AD_BLOCK_ENABLED = true;
  var AD_BLACKLIST_RULES = [];
  var AD_PICKER_ACTIVE = false;
  var AD_PICKER_BOX = null;
  var AD_PICKER_LABEL = null;
  var HLS_LOADING_CBS = [];
  var HLS_LOADED = false;
  var HLS_LOADING = false;

  function matchesBlacklistedUrl(rawUrl) {
    if (!AD_BLOCK_ENABLED || !AD_BLACKLIST_RULES.length || !rawUrl) return false;
    var lower = String(rawUrl).toLowerCase();
    for (var i = 0; i < AD_BLACKLIST_RULES.length; i++) {
      var r = AD_BLACKLIST_RULES[i];
      if (!r || !r.urlPattern) continue;
      if (r.host && r.host !== '*' && BASE_HOST && BASE_HOST.indexOf(r.host) === -1 && r.host.indexOf(BASE_HOST) === -1) continue;
      if (lower.indexOf(String(r.urlPattern).toLowerCase()) !== -1) return true;
    }
    return false;
  }

  function applyManualAdBlacklist() {
    try {
      var styleEl = document.getElementById('alaghalab-ad-blacklist-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'alaghalab-ad-blacklist-style';
        (document.head || document.documentElement).appendChild(styleEl);
      }
      var hiddenNodes = document.querySelectorAll('[data-alaghalab-ad-hidden="1"]');
      for (var hi = 0; hi < hiddenNodes.length; hi++) {
        hiddenNodes[hi].style.display = '';
        hiddenNodes[hi].removeAttribute('data-alaghalab-ad-hidden');
      }
      if (!AD_BLOCK_ENABLED || !AD_BLACKLIST_RULES.length) {
        styleEl.textContent = '';
        return;
      }
      var selectors = [];
      var urlPatterns = [];
      for (var i = 0; i < AD_BLACKLIST_RULES.length; i++) {
        var rule = AD_BLACKLIST_RULES[i];
        if (!rule) continue;
        if (rule.host && rule.host !== '*' && BASE_HOST && BASE_HOST.indexOf(rule.host) === -1 && rule.host.indexOf(BASE_HOST) === -1) {
          continue;
        }
        if (rule.selector && typeof rule.selector === 'string') {
          selectors.push(rule.selector);
        }
        if (rule.urlPattern && typeof rule.urlPattern === 'string') {
          urlPatterns.push(rule.urlPattern.toLowerCase());
        }
      }
      styleEl.textContent = selectors.length
        ? selectors.join(', ') + ' { display: none !important; visibility: hidden !important; pointer-events: none !important; opacity: 0 !important; width: 0 !important; height: 0 !important; overflow: hidden !important; }'
        : '';

      if (urlPatterns.length && document.body) {
        var candidates = document.querySelectorAll('a[href], img[src], iframe[src], video[src], [data-src], [onclick]');
        for (var ci = 0; ci < candidates.length; ci++) {
          var el = candidates[ci];
          if (el.id && el.id.indexOf('alaghalab-') === 0) continue;
          var attrText = [
            el.getAttribute('href') || '',
            el.getAttribute('src') || '',
            el.getAttribute('data-alaghalab-orig') || '',
            el.getAttribute('data-src') || '',
            el.getAttribute('onclick') || ''
          ].join(' ').toLowerCase();
          for (var pi = 0; pi < urlPatterns.length; pi++) {
            if (attrText.indexOf(urlPatterns[pi]) !== -1) {
              el.setAttribute('data-alaghalab-ad-hidden', '1');
              el.style.setProperty('display', 'none', 'important');
              break;
            }
          }
        }
      }
    } catch (e) {}
  }

  function ensureAdPickerUi() {
    if (!AD_PICKER_BOX && document.documentElement) {
      AD_PICKER_BOX = document.createElement('div');
      AD_PICKER_BOX.id = 'alaghalab-picker-box';
      AD_PICKER_BOX.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2.5px dashed #f43f5e;background:rgba(244,63,94,0.16);border-radius:6px;display:none;box-shadow:0 0 0 9999px rgba(0,0,0,0.08);transition:all 60ms ease;';
      AD_PICKER_LABEL = document.createElement('div');
      AD_PICKER_LABEL.style.cssText = 'position:absolute;top:-22px;right:0;background:#e11d48;color:#fff;font-family:system-ui,sans-serif;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.4);';
      AD_PICKER_LABEL.textContent = 'انقر لحظر الإعلان';
      AD_PICKER_BOX.appendChild(AD_PICKER_LABEL);
      document.documentElement.appendChild(AD_PICKER_BOX);
    }
  }

  function resolvePickTargetElement(rawTarget) {
    var el = rawTarget;
    if (!el || !el.tagName) return null;
    if (el.id && el.id.indexOf('alaghalab-') === 0) return null;
    var vw = window.innerWidth || 380;
    var vh = window.innerHeight || 700;
    var cur = el;
    for (var step = 0; step < 4 && cur && cur.parentElement; step++) {
      var tag = cur.tagName.toUpperCase();
      if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN') break;
      var cls = (typeof cur.className === 'string' ? cur.className : '').toLowerCase();
      var idStr = (cur.id || '').toLowerCase();
      var isAdContainer =
        tag === 'A' ||
        tag === 'IFRAME' ||
        tag === 'ASIDE' ||
        /(^|[-_ ])(ad|ads|adv|banner|promo|sponsor|popup|sticky|float|widget|teaser|overlay|deal|chat)([-_ ]|$)/i.test(cls + ' ' + idStr);
      if (isAdContainer) {
        var r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
        if (!r || (r.width < vw * 0.94 && r.height < vh * 0.78)) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    var origRect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (origRect && origRect.width >= vw * 0.96 && origRect.height >= vh * 0.85) return null;
    return el;
  }

  function buildCleanCssSelector(el) {
    try {
      if (el.id && !/[0-9]{5,}|__|:/.test(el.id)) {
        return '#' + CSS.escape(el.id);
      }
      var parts = [];
      var cur = el;
      for (var depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
        var tag = cur.tagName.toLowerCase();
        if (tag === 'body' || tag === 'html') break;
        if (cur.id && !/[0-9]{5,}|__|:/.test(cur.id)) {
          parts.unshift('#' + CSS.escape(cur.id));
          break;
        }
        var seg = tag;
        if (typeof cur.className === 'string' && cur.className.trim()) {
          var validClasses = cur.className
            .trim()
            .split(/\\s+/)
            .filter(function(c) {
              return c && c.length <= 32 && !/^(hover|active|focus|selected|open|show|visible|alaghalab)/i.test(c) && !/[0-9]{5,}/.test(c);
            })
            .slice(0, 2);
          if (validClasses.length) {
            seg += '.' + validClasses.map(function(c) { return CSS.escape(c); }).join('.');
          }
        }
        if (cur.parentElement && seg.indexOf('.') === -1) {
          var sibs = cur.parentElement.children;
          var idx = 1;
          for (var si = 0; si < sibs.length; si++) {
            if (sibs[si] === cur) break;
            if (sibs[si].tagName === cur.tagName) idx++;
          }
          seg += ':nth-of-type(' + idx + ')';
        }
        parts.unshift(seg);
        cur = cur.parentElement;
      }
      return parts.join(' > ') || el.tagName.toLowerCase();
    } catch (e) {
      return el && el.tagName ? el.tagName.toLowerCase() : 'div';
    }
  }

  function extractExternalAdHost(el) {
    try {
      var urls = [];
      var checkAttrs = [el.getAttribute('href'), el.getAttribute('src'), el.getAttribute('data-alaghalab-orig'), el.getAttribute('data-src')];
      var subNodes = el.querySelectorAll ? el.querySelectorAll('a[href], img[src], iframe[src]') : [];
      for (var i = 0; i < subNodes.length && i < 4; i++) {
        checkAttrs.push(subNodes[i].getAttribute('href') || subNodes[i].getAttribute('src') || subNodes[i].getAttribute('data-alaghalab-orig'));
      }
      for (var j = 0; j < checkAttrs.length; j++) {
        var raw = checkAttrs[j];
        if (!raw) continue;
        var orig = extractOrigFromProxy(raw) || unwrapUrl(raw);
        if (orig && /^https?:\\/\\//i.test(orig)) {
          var u = new URL(orig);
          var h = u.hostname.toLowerCase();
          if (h && BASE_HOST && h !== BASE_HOST && h.indexOf(BASE_HOST) === -1 && BASE_HOST.indexOf(h) === -1) {
            return h;
          }
        }
      }
    } catch (e) {}
    return '';
  }

  function setAdPickerActive(active) {
    AD_PICKER_ACTIVE = Boolean(active);
    if (AD_PICKER_ACTIVE) {
      ensureAdPickerUi();
      if (document.body) document.body.style.cursor = 'crosshair';
    } else {
      if (AD_PICKER_BOX) AD_PICKER_BOX.style.display = 'none';
      if (document.body) document.body.style.cursor = '';
    }
  }

  document.addEventListener('pointermove', function(e) {
    if (!AD_PICKER_ACTIVE) return;
    ensureAdPickerUi();
    var target = resolvePickTargetElement(e.target);
    if (!target || !AD_PICKER_BOX) {
      if (AD_PICKER_BOX) AD_PICKER_BOX.style.display = 'none';
      return;
    }
    var r = target.getBoundingClientRect();
    AD_PICKER_BOX.style.display = 'block';
    AD_PICKER_BOX.style.left = Math.max(0, r.left) + 'px';
    AD_PICKER_BOX.style.top = Math.max(0, r.top) + 'px';
    AD_PICKER_BOX.style.width = Math.max(20, r.width) + 'px';
    AD_PICKER_BOX.style.height = Math.max(20, r.height) + 'px';
    var extHost = extractExternalAdHost(target);
    if (AD_PICKER_LABEL) {
      AD_PICKER_LABEL.textContent = extHost ? 'حظر: ' + extHost : 'انقر لحظره (' + target.tagName.toLowerCase() + ')';
    }
  }, true);

  document.addEventListener('click', function(e) {
    if (!AD_PICKER_ACTIVE) return;
    var target = resolvePickTargetElement(e.target);
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    if (!target) {
      setAdPickerActive(false);
      return;
    }
    var selector = buildCleanCssSelector(target);
    var urlPattern = extractExternalAdHost(target);
    var labelText = (target.getAttribute('alt') || target.getAttribute('title') || target.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 42);
    var label = urlPattern ? (labelText ? urlPattern + ' — ' + labelText : urlPattern) : (labelText || selector.slice(0, 48));
    target.setAttribute('data-alaghalab-ad-hidden', '1');
    target.style.setProperty('display', 'none', 'important');
    setAdPickerActive(false);
    try {
      window.parent.postMessage({
        type: 'alaghalab-ad-picked',
        host: BASE_HOST || '*',
        rule: {
          host: BASE_HOST || '*',
          selector: selector,
          urlPattern: urlPattern || undefined,
          label: label
        }
      }, '*');
    } catch (err) {}
  }, true);

  function loadHlsLib(cb) {
    if (window.Hls) return cb(window.Hls);
    HLS_LOADING_CBS.push(cb);
    if (HLS_LOADING) return;
    HLS_LOADING = true;
    var s = document.createElement('script');
    s.src = PROXY_ORIGIN + '/api/vendor/hls.js';
    s.onload = function() {
      HLS_LOADED = Boolean(window.Hls);
      HLS_LOADING = false;
      var cbs = HLS_LOADING_CBS.splice(0, HLS_LOADING_CBS.length);
      for (var i = 0; i < cbs.length; i++) {
        try { cbs[i](window.Hls || null); } catch (e) {}
      }
    };
    s.onerror = function() {
      HLS_LOADING = false;
      var cbs = HLS_LOADING_CBS.splice(0, HLS_LOADING_CBS.length);
      for (var i = 0; i < cbs.length; i++) {
        try { cbs[i](null); } catch (e) {}
      }
    };
    (document.head || document.documentElement).appendChild(s);
  }

  function attachHlsToVideoElement(videoEl, rawStreamUrl, autoPlay) {
    if (!videoEl || !rawStreamUrl) return;
    var abs = unwrapUrl(rawStreamUrl) || rawStreamUrl;
    var proxied = isAlreadyProxied(abs) ? abs : toMediaProxyUrl(abs);
    if (videoEl.getAttribute('data-alaghalab-hls-url') === proxied) return;
    videoEl.setAttribute('data-alaghalab-hls-url', proxied);
    videoEl.controls = true;
    videoEl.playsInline = true;
    if (/\\.m3u8(\\?|$|#)/i.test(abs)) {
      if (videoEl.canPlayType && videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        videoEl.src = proxied;
        if (autoPlay) videoEl.play().catch(function() {});
        return;
      }
      loadHlsLib(function(HlsCtor) {
        if (!HlsCtor || !HlsCtor.isSupported()) {
          videoEl.src = proxied;
          if (autoPlay) videoEl.play().catch(function() {});
          return;
        }
        try {
          if (videoEl._alaghalabHls) {
            try { videoEl._alaghalabHls.destroy(); } catch (e) {}
          }
          var hls = new HlsCtor({ enableWorker: false, lowLatencyMode: false });
          videoEl._alaghalabHls = hls;
          hls.loadSource(proxied);
          hls.attachMedia(videoEl);
          hls.on(HlsCtor.Events.MANIFEST_PARSED, function() {
            if (autoPlay) {
              videoEl.muted = true;
              videoEl.play().catch(function() {});
            }
          });
        } catch (err) {}
      });
    } else {
      videoEl.src = proxied;
      if (autoPlay) videoEl.play().catch(function() {});
    }
  }

  // Intercept window.fetch, navigator.sendBeacon & XMLHttpRequest so site video players (.m3u8), CMP consent, SPA auth modals & chat APIs work seamlessly across origins
  var XHR_BLOCKED_REQ_HEADERS = {
    'host': 1, 'origin': 1, 'referer': 1, 'cookie': 1, 'connection': 1,
    'content-length': 1, 'accept-encoding': 1, 'user-agent': 1, 'sec-fetch-site': 1,
    'sec-fetch-mode': 1, 'sec-fetch-dest': 1
  };
  function buildXhrRelayUrl(absTarget) {
    return PROXY_ORIGIN + '/api/xhr?url=' + encodeURIComponent(absTarget) + (GATEWAY_QS.indexOf('unlock=1') !== -1 ? '&unlock=1' : '') + '&ref=' + encodeURIComponent(BASE_URL);
  }
  function sanitizeFetchHeaders(rawHeaders) {
    if (!rawHeaders) return undefined;
    var clean = {};
    try {
      if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
        rawHeaders.forEach(function(val, key) {
          var lk = String(key || '').toLowerCase();
          if (lk && !XHR_BLOCKED_REQ_HEADERS[lk]) clean[key] = val;
        });
        return clean;
      }
      if (Array.isArray(rawHeaders)) {
        for (var i = 0; i < rawHeaders.length; i++) {
          var pair = rawHeaders[i];
          if (Array.isArray(pair) && pair.length >= 2) {
            var lk2 = String(pair[0] || '').toLowerCase();
            if (lk2 && !XHR_BLOCKED_REQ_HEADERS[lk2]) clean[pair[0]] = pair[1];
          }
        }
        return clean;
      }
      if (typeof rawHeaders === 'object') {
        var keys = Object.keys(rawHeaders);
        for (var k = 0; k < keys.length; k++) {
          var keyName = keys[k];
          var lk3 = String(keyName || '').toLowerCase();
          if (lk3 && !XHR_BLOCKED_REQ_HEADERS[lk3]) clean[keyName] = rawHeaders[keyName];
        }
        return clean;
      }
    } catch (e) {}
    return undefined;
  }
  try {
    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          var isReqObj = typeof Request !== 'undefined' && input instanceof Request;
          var reqUrl = typeof input === 'string'
            ? input
            : (typeof URL !== 'undefined' && input instanceof URL)
            ? input.href
            : (input && input.url ? input.url : '');
          if (reqUrl && reqUrl.indexOf('data:') !== 0 && reqUrl.indexOf('blob:') !== 0 && !isAlreadyProxied(reqUrl)) {
            var absFetch = unwrapUrl(reqUrl);
            if (absFetch && /^https?:\\/\\//i.test(absFetch)) {
              if (matchesBlacklistedUrl(absFetch)) {
                return Promise.reject(new Error('Blocked by Alaghalab Blacklist'));
              }
              var proxiedXhr = buildXhrRelayUrl(absFetch);
              var nextInit = init ? Object.assign({}, init) : {};
              if (isReqObj) {
                if (!nextInit.method && input.method) nextInit.method = input.method;
                if (!nextInit.headers && input.headers) nextInit.headers = input.headers;
                if (nextInit.headers) nextInit.headers = sanitizeFetchHeaders(nextInit.headers);
                delete nextInit.integrity;
                delete nextInit.mode;
                if (nextInit.body === undefined && input.method && input.method !== 'GET' && input.method !== 'HEAD') {
                  try {
                    return input.clone().arrayBuffer().then(function(ab) {
                      if (ab && ab.byteLength > 0) nextInit.body = ab;
                      return origFetch(proxiedXhr, nextInit);
                    }).catch(function() {
                      return origFetch(proxiedXhr, nextInit);
                    });
                  } catch (cloneErr) {}
                }
              } else {
                if (nextInit.headers) nextInit.headers = sanitizeFetchHeaders(nextInit.headers);
                delete nextInit.integrity;
                delete nextInit.mode;
              }
              return origFetch(proxiedXhr, nextInit);
            }
          }
        } catch (e) {}
        return origFetch(input, init);
      };
    }
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      var origSendBeacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = function(url, data) {
        try {
          if (typeof url === 'string' && url && !isAlreadyProxied(url)) {
            var absBeacon = unwrapUrl(url);
            if (absBeacon && /^https?:\\/\\//i.test(absBeacon)) {
              if (matchesBlacklistedUrl(absBeacon)) return true;
              return origSendBeacon(buildXhrRelayUrl(absBeacon), data);
            }
          }
        } catch (e) {}
        return origSendBeacon(url, data);
      };
    }
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype && XMLHttpRequest.prototype.open) {
      var origXhrOpen = XMLHttpRequest.prototype.open;
      var origXhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
      XMLHttpRequest.prototype.open = function(method, url) {
        var args = Array.prototype.slice.call(arguments);
        try {
          if (typeof url === 'string' && url && url.indexOf('data:') !== 0 && url.indexOf('blob:') !== 0 && !isAlreadyProxied(url)) {
            var absXhr = unwrapUrl(url);
            if (absXhr && /^https?:\\/\\//i.test(absXhr)) {
              if (matchesBlacklistedUrl(absXhr)) {
                args[1] = 'data:text/plain,blocked';
              } else {
                args[1] = buildXhrRelayUrl(absXhr);
              }
            }
          }
        } catch (e) {}
        return origXhrOpen.apply(this, args);
      };
      if (origXhrSetHeader) {
        XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
          try {
            if (name && XHR_BLOCKED_REQ_HEADERS[String(name).toLowerCase()]) return;
            return origXhrSetHeader.call(this, name, value);
          } catch (e) {}
        };
      }
    }
  } catch (e) {}

  function unwrapUrl(raw) {
    try {
      var p = new URL(raw, BASE_URL);
      var h = p.hostname.toLowerCase();
      if (h.endsWith('bing.com') && p.pathname.indexOf('/ck/a') === 0) {
        var u = p.searchParams.get('u');
        if (u && u.length > 2) {
          var b = u.indexOf('a1') === 0 ? u.slice(2) : u;
          b = b.replace(/-/g, '+').replace(/_/g, '/');
          while (b.length % 4) b += '=';
          var dec = atob(b);
          if (/^https?:\\/\\//i.test(dec)) return dec;
          if (dec.charAt(0) === '/') return new URL(dec, 'https://www.bing.com').toString();
        }
      }
      if (h.endsWith('bing.com') && p.pathname.indexOf('apiclick') !== -1) {
        var t = p.searchParams.get('url');
        if (t && /^https?:\\/\\//i.test(t)) return t;
      }
      if ((p.pathname === '/api/browse' || p.pathname === '/api/media') && p.searchParams.get('url')) {
        var nested = p.searchParams.get('url');
        if (/^https?:\\/\\//i.test(nested)) return unwrapUrl(nested);
      }
      if (h.endsWith('google.com') && p.pathname === '/url') {
        var g = p.searchParams.get('q') || p.searchParams.get('url');
        if (g && /^https?:\\/\\//i.test(g)) return g;
      }
      return p.toString();
    } catch (e) {
      return null;
    }
  }

  function toProxyUrl(absUrl) {
    return PROXY_ORIGIN + '/api/browse?url=' + encodeURIComponent(absUrl) + GATEWAY_QS + (TRANSLATE_ACTIVE && GATEWAY_QS.indexOf('translate=ar') === -1 ? '&translate=ar' : '');
  }

  function toMediaProxyUrl(absUrl) {
    return PROXY_ORIGIN + '/api/media?url=' + encodeURIComponent(absUrl) + MEDIA_QS;
  }

  function isAlreadyProxied(rawUrl) {
    try {
      var u = new URL(rawUrl, window.location.href);
      return u.origin === PROXY_ORIGIN && u.pathname.indexOf('/api/') === 0;
    } catch (e) {
      return false;
    }
  }

  function proxyMediaElementOnce(el) {
    if (!el || el.getAttribute('data-alaghalab-retried') === '1') return;
    var rawSrc = el.getAttribute('src') || el.currentSrc || '';
    if (!rawSrc || rawSrc.indexOf('data:') === 0 || rawSrc.indexOf('blob:') === 0 || isAlreadyProxied(rawSrc)) return;
    var abs = unwrapUrl(rawSrc);
    if (!abs || !/^https?:\\/\\//i.test(abs)) return;
    el.setAttribute('data-alaghalab-retried', '1');
    el.setAttribute('src', toMediaProxyUrl(abs));
  }

  // Live DOM Instant Arabic Translator (zero-reload toggle + SPA MutationObserver support)
  function restoreOriginalDomText() {
    if (!ORIG_TEXT_MAP || !document.body) return;
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = w.nextNode())) {
      if (ORIG_TEXT_MAP.has(node)) {
        node.nodeValue = ORIG_TEXT_MAP.get(node);
      }
    }
    var els = document.querySelectorAll('[data-alaghalab-orig-placeholder],[data-alaghalab-orig-title]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.hasAttribute('data-alaghalab-orig-placeholder')) {
        el.setAttribute('placeholder', el.getAttribute('data-alaghalab-orig-placeholder'));
      }
      if (el.hasAttribute('data-alaghalab-orig-title')) {
        el.setAttribute('title', el.getAttribute('data-alaghalab-orig-title'));
      }
    }
    if (document.documentElement) {
      if (ORIG_HTML_DIR) document.documentElement.setAttribute('dir', ORIG_HTML_DIR);
      else document.documentElement.removeAttribute('dir');
      if (ORIG_HTML_LANG) document.documentElement.setAttribute('lang', ORIG_HTML_LANG);
    }
  }

  function translateLivePageToArabic() {
    if (!TRANSLATE_ACTIVE || TRANSLATING || !document.body) return;
    TRANSLATING = true;
    var targets = [];
    var uniqueTexts = [];
    var textIndex = Object.create(null);

    function addTarget(setter, str) {
      var clean = (str || '').replace(/\\s+/g, ' ').trim();
      if (!clean || clean.length < 2 || clean.length > 500) return;
      if (!/[A-Za-z]{2,}/.test(clean)) return;
      if (ARABIC_RE.test(clean) && !/[A-Za-z]{4,}/.test(clean)) return;
      if (/^(https?:\\/\\/|www\\.|\\d+[.,\\d]*$)/.test(clean)) return;
      if (textIndex[clean] === undefined) {
        if (uniqueTexts.length >= 45) return;
        textIndex[clean] = uniqueTexts.length;
        uniqueTexts.push(clean);
      }
      targets.push({ setter: setter, key: clean });
    }

    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = w.nextNode())) {
      var p = node.parentElement;
      if (!p) continue;
      var tag = p.tagName ? p.tagName.toUpperCase() : '';
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'CODE' || tag === 'PRE') continue;
      if (p.getAttribute('data-alaghalab-tr') === '1') continue;
      var origVal = node.nodeValue || '';
      if (ORIG_TEXT_MAP && !ORIG_TEXT_MAP.has(node)) ORIG_TEXT_MAP.set(node, origVal);
      (function(n, parentEl) {
        addTarget(function(tr) {
          n.nodeValue = tr;
          parentEl.setAttribute('data-alaghalab-tr', '1');
        }, origVal);
      })(node, p);
    }

    var attrEls = document.querySelectorAll('input[placeholder],textarea[placeholder],[title]');
    for (var i = 0; i < attrEls.length; i++) {
      var el = attrEls[i];
      var ph = el.getAttribute('placeholder');
      if (ph && el.getAttribute('data-alaghalab-tr-ph') !== '1') {
        if (!el.hasAttribute('data-alaghalab-orig-placeholder')) el.setAttribute('data-alaghalab-orig-placeholder', ph);
        (function(eEl) {
          addTarget(function(tr) {
            eEl.setAttribute('placeholder', tr);
            eEl.setAttribute('data-alaghalab-tr-ph', '1');
          }, ph);
        })(el);
      }
    }

    if (!uniqueTexts.length) {
      TRANSLATING = false;
      return;
    }

    fetch(PROXY_ORIGIN + '/api/translate/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: uniqueTexts, targetLang: 'ar' })
    })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (!TRANSLATE_ACTIVE || !Array.isArray(data && data.translations)) return;
        for (var j = 0; j < targets.length; j++) {
          var idx = textIndex[targets[j].key];
          var translated = data.translations[idx];
          if (translated && typeof translated === 'string') {
            targets[j].setter(translated);
          }
        }
        if (document.documentElement) {
          document.documentElement.setAttribute('lang', 'ar');
        }
      })
      .catch(function() {})
      .finally(function() { TRANSLATING = false; });
  }

  window.addEventListener('message', function(ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'alaghalab-translate-page') {
      TRANSLATE_ACTIVE = Boolean(d.active);
      if (TRANSLATE_ACTIVE) {
        var marked = document.querySelectorAll('[data-alaghalab-tr],[data-alaghalab-tr-ph]');
        for (var i = 0; i < marked.length; i++) {
          marked[i].removeAttribute('data-alaghalab-tr');
          marked[i].removeAttribute('data-alaghalab-tr-ph');
        }
        translateLivePageToArabic();
      } else {
        restoreOriginalDomText();
      }
    } else if (d.type === 'alaghalab-dark-mode') {
      var ds = document.getElementById('alaghalab-dark-style');
      if (ds) {
        if (d.active) {
          ds.removeAttribute('media');
          if (document.documentElement) document.documentElement.style.colorScheme = 'dark';
        } else {
          ds.setAttribute('media', 'not all');
          if (document.documentElement) document.documentElement.style.colorScheme = '';
        }
      }
    } else if (d.type === 'alaghalab-scan-media') {
      extractAndSendPageMedia(true);
    } else if (d.type === 'alaghalab-apply-adblock') {
      AD_BLOCK_ENABLED = d.enabled !== false;
      AD_BLACKLIST_RULES = Array.isArray(d.rules) ? d.rules : [];
      applyManualAdBlacklist();
    } else if (d.type === 'alaghalab-ad-picker') {
      setAdPickerActive(Boolean(d.active));
    } else if (d.type === 'alaghalab-popup-closed' && d.popupId) {
      try {
        var stub = OPEN_POPUP_STUBS[d.popupId];
        if (stub) stub.closed = true;
      } catch (e) {}
    } else if (d.type === 'alaghalab-popup-relay-message') {
      try {
        var evObj = new MessageEvent('message', { data: d.payload, origin: d.origin || BASE_URL });
        window.dispatchEvent(evObj);
      } catch (e) {}
    } else if (d.type === 'alaghalab-dismiss-overlays') {
      var closedCount = typeof dismissBlockingOverlaysNow === 'function' ? dismissBlockingOverlaysNow() : 0;
      try {
        window.parent.postMessage({ type: 'alaghalab-overlays-dismissed', count: closedCount }, '*');
      } catch (e) {}
    } else if (d.type === 'alaghalab-find' && typeof d.query === 'string') {
      var fq = d.query.trim();
      var found = false;
      try {
        if (!fq) {
          if (window.getSelection) window.getSelection().removeAllRanges();
        } else if (typeof window.find === 'function') {
          found = Boolean(window.find(fq, false, d.direction === 'prev', true, false, true, false));
        }
      } catch (err) {}
      try {
        window.parent.postMessage({ type: 'alaghalab-find-result', query: fq, found: found }, '*');
      } catch (err) {}
    }
  });

  function extractOrigFromProxy(u) {
    if (!u || typeof u !== 'string') return '';
    try {
      if (u.indexOf('/api/media?') !== -1 || u.indexOf('/api/browse?') !== -1) {
        var parsed = new URL(u, PROXY_ORIGIN);
        var inner = parsed.searchParams.get('url');
        if (inner && /^https?:\\/\\//i.test(inner)) return inner;
      }
    } catch (e) {}
    return unwrapUrl(u);
  }

  function extractBestSrcsetUrl(srcset) {
    if (!srcset || typeof srcset !== 'string') return '';
    var parts = srcset.split(',');
    var bestUrl = '';
    var bestW = -1;
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].trim().split(/\\s+/);
      if (!seg[0]) continue;
      var w = 0;
      if (seg[1] && /\\d+w$/i.test(seg[1])) w = parseInt(seg[1], 10) || 0;
      else if (seg[1] && /[\\d.]+x$/i.test(seg[1])) w = Math.round((parseFloat(seg[1]) || 1) * 500);
      if (w >= bestW) {
        bestW = w;
        bestUrl = seg[0];
      }
    }
    return bestUrl;
  }

  function extractYtId(urlStr) {
    if (!urlStr) return '';
    var m = urlStr.match(/(?:youtube\\.com\\/(?:watch\\?v=|embed\\/|shorts\\/)|youtu\\.be\\/)([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : '';
  }

  function isLikelyJunkImageUrl(u) {
    if (!u || !/^https?:\\/\\//i.test(u)) return true;
    if (/data:image\\//i.test(u)) return true;
    if (/(\\.svg)(\\?|$)/i.test(u) && !/photo|image|cover|banner|poster/i.test(u)) return true;
    if (/(1x1|pixel|spacer|blank\\.gif|favicon|sprite|tracking|doubleclick|analytics)/i.test(u)) return true;
    return false;
  }

  function promoteLazyMediaNodes() {
    try {
      var imgs = document.querySelectorAll('img[data-src], img[data-lazy-src], img[data-original], img[data-srcset]');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        var cur = img.getAttribute('src') || '';
        if (!cur || cur.indexOf('data:image/') === 0 || cur.indexOf('blank') !== -1 || cur.indexOf('spacer') !== -1) {
          var next = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || extractBestSrcsetUrl(img.getAttribute('data-srcset') || '');
          if (next) img.setAttribute('src', next);
        }
        var dss = img.getAttribute('data-srcset');
        if (dss && !img.getAttribute('srcset')) {
          img.setAttribute('srcset', dss);
        }
      }
      var vids = document.querySelectorAll('video');
      for (var vi = 0; vi < vids.length; vi++) {
        var v = vids[vi];
        if (!v.getAttribute('src')) {
          var vNext = v.getAttribute('data-src') || v.getAttribute('data-mp4') || v.getAttribute('data-webm') || v.getAttribute('data-preview') || '';
          if (vNext) {
            var vAbs = unwrapUrl(vNext);
            if (vAbs && /^https?:\\/\\//i.test(vAbs) && !/\\.(m3u8|mpd)(\\?|$|#)/i.test(vAbs)) {
              v.setAttribute('src', toMediaProxyUrl(vAbs));
            }
          }
        }
        var pAttr = v.getAttribute('data-poster');
        if (pAttr && !v.getAttribute('poster')) {
          var pAbs = unwrapUrl(pAttr);
          if (pAbs && /^https?:\\/\\//i.test(pAbs)) v.setAttribute('poster', toMediaProxyUrl(pAbs));
        }
        var srcs = v.querySelectorAll('source[data-src]');
        for (var si = 0; si < srcs.length; si++) {
          if (!srcs[si].getAttribute('src')) {
            var sAbs = unwrapUrl(srcs[si].getAttribute('data-src') || '');
            if (sAbs && /^https?:\\/\\//i.test(sAbs) && !/\\.(m3u8|mpd)(\\?|$|#)/i.test(sAbs)) {
              srcs[si].setAttribute('src', toMediaProxyUrl(sAbs));
              try { v.load(); } catch (err) {}
            }
          }
        }
      }
    } catch (e) {}
  }

  var lastMediaSig = '';
  function extractAndSendPageMedia(forceSend) {
    try {
      var seenImg = {};
      var seenVid = {};
      var images = [];
      var videos = [];

      function pushImg(rawUrl, alt, w, h) {
        if (images.length >= 60) return;
        var clean = extractOrigFromProxy(rawUrl);
        if (isLikelyJunkImageUrl(clean) || seenImg[clean]) return;
        if (w > 0 && h > 0 && w < 85 && h < 85) return;
        seenImg[clean] = true;
        images.push({
          url: clean,
          title: (alt || '').trim().slice(0, 90),
          width: w || 0,
          height: h || 0
        });
      }

      function isLikelyJunkVideoUrl(u) {
        if (!u || !/^https?:\\/\\//i.test(u)) return true;
        if (/(doubleclick|googlesyndication|google-analytics|googletagmanager|adsystem|adservice|telemetry|pixel|tracking|analytics)/i.test(u)) return true;
        return false;
      }

      function pushVid(rawUrl, title, poster, ytId) {
        if (videos.length >= 40) return;
        var clean = extractOrigFromProxy(rawUrl);
        if (isLikelyJunkVideoUrl(clean) || seenVid[clean]) return;
        seenVid[clean] = true;
        videos.push({
          url: clean,
          title: (title || document.title || '').trim().slice(0, 90),
          poster: poster ? extractOrigFromProxy(poster) : '',
          youtubeId: ytId || extractYtId(clean) || ''
        });
      }

      // Meta OG / Twitter images & videos
      var metas = document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"], meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"]');
      for (var mi = 0; mi < metas.length; mi++) {
        var mProp = (metas[mi].getAttribute('property') || metas[mi].getAttribute('name') || '').toLowerCase();
        var mVal = metas[mi].getAttribute('content') || '';
        if (!mVal) continue;
        if (mProp.indexOf('video') !== -1) pushVid(mVal, document.title || '', '');
        else pushImg(mVal, document.title || '', 0, 0);
      }

      // Preload HLS / Video manifests in <head> (e.g. <link rel="preload" href="...m3u8" as="fetch">)
      var preloadLinks = document.querySelectorAll('link[href]');
      var headImgPoster = '';
      for (var pli = 0; pli < preloadLinks.length; pli++) {
        var plHref = extractOrigFromProxy(preloadLinks[pli].getAttribute('href') || '');
        if (!plHref) continue;
        if (!headImgPoster && /\\.(jpe?g|png|webp|avif)(\\?|$)/i.test(plHref)) {
          headImgPoster = plHref;
        }
      }
      for (var pli2 = 0; pli2 < preloadLinks.length; pli2++) {
        var plHref2 = extractOrigFromProxy(preloadLinks[pli2].getAttribute('href') || '');
        if (plHref2 && /\\.(m3u8|mp4|webm|m4v)(\\?|$)/i.test(plHref2)) {
          pushVid(plHref2, document.title || '', headImgPoster);
        }
      }

      // Structured JSON-LD VideoObject sensing
      var ldNodes = document.querySelectorAll('script[type="application/ld+json"]');
      for (var ldi = 0; ldi < ldNodes.length; ldi++) {
        try {
          var rawJson = ldNodes[ldi].textContent || '';
          if (!rawJson || rawJson.length > 180000) continue;
          var parsedLd = JSON.parse(rawJson);
          var ldItems = Array.isArray(parsedLd) ? parsedLd : [parsedLd];
          for (var ldk = 0; ldk < ldItems.length; ldk++) {
            var item = ldItems[ldk];
            if (!item || typeof item !== 'object') continue;
            var objList = Array.isArray(item['@graph']) ? item['@graph'] : [item];
            for (var ogi = 0; ogi < objList.length; ogi++) {
              var vo = objList[ogi];
              if (!vo || typeof vo !== 'object') continue;
              var tVal = String(vo['@type'] || '').toLowerCase();
              if (tVal.indexOf('video') !== -1 || vo.contentUrl || vo.embedUrl) {
                var vPoster = Array.isArray(vo.thumbnailUrl) ? vo.thumbnailUrl[0] : (vo.thumbnailUrl || headImgPoster || '');
                if (typeof vo.contentUrl === 'string') pushVid(vo.contentUrl, vo.name || document.title || '', vPoster);
                if (typeof vo.embedUrl === 'string') pushVid(vo.embedUrl, vo.name || document.title || '', vPoster);
              }
            }
          }
        } catch (err) {}
      }

      // DOM <img> elements
      var domImgs = document.querySelectorAll('img');
      for (var ii = 0; ii < domImgs.length; ii++) {
        var el = domImgs[ii];
        var bestSrc =
          extractBestSrcsetUrl(el.getAttribute('data-srcset') || el.getAttribute('srcset') || '') ||
          el.getAttribute('data-original') ||
          el.getAttribute('data-lazy-src') ||
          el.getAttribute('data-src') ||
          el.currentSrc ||
          el.getAttribute('src') ||
          '';
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        var rw = el.naturalWidth || (rect ? Math.round(rect.width) : 0);
        var rh = el.naturalHeight || (rect ? Math.round(rect.height) : 0);
        pushImg(bestSrc, el.getAttribute('alt') || el.getAttribute('title') || '', rw, rh);
      }

      // Video preview cards (data-preview, data-mp4, data-webm, data-trailer, data-video-url, data-video)
      var previewCards = document.querySelectorAll('[data-preview],[data-mp4],[data-webm],[data-trailer],[data-video-url],[data-video],[data-hls]');
      for (var pi = 0; pi < previewCards.length; pi++) {
        var pc = previewCards[pi];
        var pVid =
          pc.getAttribute('data-mp4') ||
          pc.getAttribute('data-webm') ||
          pc.getAttribute('data-video-url') ||
          pc.getAttribute('data-video') ||
          pc.getAttribute('data-preview') ||
          pc.getAttribute('data-trailer') ||
          pc.getAttribute('data-hls') ||
          '';
        if (!pVid) continue;
        var pcImg = pc.querySelector ? pc.querySelector('img') : null;
        var pcPoster =
          pc.getAttribute('data-poster') ||
          (pcImg ? (pcImg.getAttribute('data-alaghalab-orig') || pcImg.getAttribute('src') || '') : '') ||
          '';
        var pcTitle =
          pc.getAttribute('title') ||
          pc.getAttribute('data-title') ||
          (pcImg ? pcImg.getAttribute('alt') : '') ||
          (pc.textContent || '').trim().slice(0, 80) ||
          document.title ||
          '';
        pushVid(pVid, pcTitle, pcPoster);
      }

      // Direct image & video links
      var links = document.querySelectorAll('a[href]');
      for (var li = 0; li < links.length; li++) {
        var href = extractOrigFromProxy(links[li].getAttribute('href') || '');
        if (!href) continue;
        var lText = (links[li].getAttribute('title') || links[li].textContent || '').trim().slice(0, 80);
        if (/\\.(jpe?g|png|webp|gif|avif)(\\?|$)/i.test(href)) {
          pushImg(href, lText, 0, 0);
        } else if (/\\.(mp4|webm|mov|m4v|mkv|ogv|m3u8)(\\?|$)/i.test(href)) {
          var lImg = links[li].querySelector ? links[li].querySelector('img') : null;
          pushVid(href, lText, lImg ? (lImg.getAttribute('data-alaghalab-orig') || lImg.getAttribute('src') || '') : '');
        } else {
          var ytLink = extractYtId(href);
          if (ytLink) pushVid('https://www.youtube.com/watch?v=' + ytLink, lText, 'https://i.ytimg.com/vi/' + ytLink + '/hqdefault.jpg', ytLink);
        }
      }

      // DOM <video> & <source> elements (including data-src/data-mp4/data-webm/data-preview/data-hls)
      var domVids = document.querySelectorAll('video');
      for (var vi = 0; vi < domVids.length; vi++) {
        var vel = domVids[vi];
        var poster = vel.getAttribute('poster') || vel.getAttribute('data-poster') || headImgPoster || '';
        var vsrc =
          vel.currentSrc ||
          vel.getAttribute('src') ||
          vel.getAttribute('data-src') ||
          vel.getAttribute('data-mp4') ||
          vel.getAttribute('data-webm') ||
          vel.getAttribute('data-preview') ||
          vel.getAttribute('data-hls') ||
          '';
        if (vsrc) {
          pushVid(vsrc, vel.getAttribute('title') || document.title || '', poster);
          if (/\\.m3u8(\\?|$|#)/i.test(extractOrigFromProxy(vsrc) || '')) {
            attachHlsToVideoElement(vel, vsrc, false);
          }
        }
        var sources = vel.querySelectorAll('source[src], source[data-src]');
        for (var si = 0; si < sources.length; si++) {
          var sSrc = sources[si].getAttribute('src') || sources[si].getAttribute('data-src') || '';
          if (sSrc) {
            pushVid(sSrc, vel.getAttribute('title') || document.title || '', poster);
            if (/\\.m3u8(\\?|$|#)/i.test(extractOrigFromProxy(sSrc) || '')) {
              attachHlsToVideoElement(vel, sSrc, false);
            }
          }
        }
      }

      // Embedded video iframes (YouTube / Vimeo / Dailymotion / xHamster / Pornhub / Xvideos / Streamable / Ok.ru)
      var iframes = document.querySelectorAll('iframe[src], iframe[data-src]');
      for (var fi = 0; fi < iframes.length; fi++) {
        var isrc = extractOrigFromProxy(iframes[fi].getAttribute('src') || iframes[fi].getAttribute('data-src') || '');
        if (!isrc) continue;
        var yti = extractYtId(isrc);
        if (yti) {
          pushVid('https://www.youtube.com/watch?v=' + yti, iframes[fi].getAttribute('title') || 'YouTube Video', 'https://i.ytimg.com/vi/' + yti + '/hqdefault.jpg', yti);
        } else if (/(player\\.vimeo\\.com\\/video\\/|dailymotion\\.com\\/embed\\/video\\/|xhamster\\..*\\/embed\\/|pornhub\\.com\\/embed\\/|xvideos\\.com\\/embedframe\\/|streamable\\.com\\/[eo]\\/|ok\\.ru\\/videoembed\\/|twitch\\.tv\\/embed|redtube\\.com\\/embed|spankbang\\.com\\/.*\\/embed|eporner\\.com\\/embed)/i.test(isrc)) {
          pushVid(isrc, iframes[fi].getAttribute('title') || 'Embedded Video', '');
        }
      }

      // Deep inline script scan for real direct .mp4 / .webm / .m3u8 media URLs (bounded up to 25 streams)
      if (videos.length < 25) {
        var scripts = document.querySelectorAll('script:not([src])');
        var urlRx = /https?:\\\\?\\/\\\\?\\/[^"'\\s<>\\\\)]+\\.(?:mp4|webm|m4v|m3u8)(?:\\?[^"'\\s<>\\\\)]*)?/gi;
        for (var sci = 0; sci < scripts.length && videos.length < 25; sci++) {
          var stxt = scripts[sci].textContent || '';
          if (!stxt || stxt.length > 220000 || !/(mp4|webm|m4v|m3u8)/i.test(stxt)) continue;
          var matches = stxt.match(urlRx);
          if (!matches) continue;
          for (var mi2 = 0; mi2 < matches.length && videos.length < 25; mi2++) {
            var decodedUrl = matches[mi2].replace(/\\\\\\//g, '/').replace(/\\\\u0026/gi, '&');
            pushVid(decodedUrl, document.title || '', headImgPoster);
          }
        }
      }

      var sig = images.length + ':' + videos.length + ':' + (images[0] ? images[0].url : '') + ':' + (videos[0] ? videos[0].url : '');
      if (!forceSend && sig === lastMediaSig) return;
      lastMediaSig = sig;
      window.parent.postMessage({ type: 'alaghalab-media', url: BASE_URL, images: images, videos: videos }, '*');
      maybeMountDirectPlayer(videos, headImgPoster);
    } catch (e) {}
  }

  function maybeMountDirectPlayer(videos, defaultPoster) {
    try {
      if (!videos || !videos.length || !document.body) return;
      var existing = document.getElementById('alaghalab-direct-player-wrap');
      if (existing) return;
      // Only mount direct player automatically on video watch/embed pages when no native <video> is playing
      var isWatchOrEmbed = /(\\/videos\\/|\\/embed|\\/watch|view_video|player)/i.test(BASE_URL);
      var primary = null;
      for (var i = 0; i < videos.length; i++) {
        if (/\\.(m3u8|mp4|webm|m4v)(\\?|$)/i.test(videos[i].url) && !/\\.(t|thumb)\\.(av1\\.)?mp4$/i.test(videos[i].url)) {
          primary = videos[i];
          break;
        }
      }
      if (!primary && isWatchOrEmbed) {
        for (var j = 0; j < videos.length; j++) {
          if (/\\.(m3u8|mp4|webm|m4v)(\\?|$)/i.test(videos[j].url)) {
            primary = videos[j];
            break;
          }
        }
      }
      if (!primary || !isWatchOrEmbed) return;
      var nativeVids = document.querySelectorAll('video:not([data-alaghalab-preview-video])');
      for (var k = 0; k < nativeVids.length; k++) {
        if (nativeVids[k].readyState >= 2 && nativeVids[k].videoWidth > 120) return;
      }
      var wrap = document.createElement('div');
      wrap.id = 'alaghalab-direct-player-wrap';
      wrap.style.cssText = 'position:relative;width:100%;max-width:920px;margin:8px auto 12px;background:#050811;border:1px solid #1e293b;border-radius:14px;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,0.65);z-index:20;';
      var topBar = document.createElement('div');
      topBar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 12px;background:#0b1222;border-bottom:1px solid #1e293b;font-family:system-ui,sans-serif;font-size:11.5px;color:#e2e8f0;direction:rtl;';
      topBar.innerHTML = '<span style="font-weight:700;color:#38bdf8;">▶ المشغل المباشر داخل النافذة</span><span style="font-size:10px;color:#94a3b8;direction:ltr;">HLS / MP4 Direct</span>';
      var vEl = document.createElement('video');
      vEl.id = 'alaghalab-direct-video';
      vEl.controls = true;
      vEl.playsInline = true;
      vEl.muted = true;
      vEl.autoplay = true;
      if (primary.poster || defaultPoster) {
        vEl.poster = toMediaProxyUrl(primary.poster || defaultPoster);
      }
      vEl.style.cssText = 'width:100%;aspect-ratio:16/9;max-height:70vh;background:#000;display:block;';
      wrap.appendChild(topBar);
      wrap.appendChild(vEl);
      var anchorHost = document.querySelector('#player, .player-container, .video-player, [class*="player"], main, article') || document.body.firstElementChild;
      if (anchorHost && anchorHost.parentNode && anchorHost !== document.body) {
        anchorHost.parentNode.insertBefore(wrap, anchorHost);
      } else {
        document.body.insertBefore(wrap, document.body.firstChild);
      }
      attachHlsToVideoElement(vEl, primary.url, true);
    } catch (e) {}
  }

  // Video Studio In-Page Scroll Auto-Play: pauses inactive clips & plays focused video box on stop/scroll
  var activeStudioVideo = null;
  var studioVideoObserver = null;
  function pauseAllExceptVideo(keepVideo) {
    try {
      var allVids = document.querySelectorAll('video');
      for (var i = 0; i < allVids.length; i++) {
        var v = allVids[i];
        if (v !== keepVideo) {
          if (!v.paused) {
            try { v.pause(); } catch (e) {}
          }
          if (v.parentElement) v.parentElement.removeAttribute('data-alaghalab-studio-active');
        }
      }
      if (keepVideo) {
        activeStudioVideo = keepVideo;
        if (keepVideo.parentElement) keepVideo.parentElement.setAttribute('data-alaghalab-studio-active', '1');
      } else {
        activeStudioVideo = null;
      }
    } catch (e) {}
  }

  function playStudioVideo(v) {
    if (!v || v.getAttribute('data-alaghalab-user-paused') === '1') return;
    try {
      pauseAllExceptVideo(v);
      if (v.getAttribute('data-alaghalab-user-unmuted') !== '1') {
        v.muted = true;
      }
      v.playsInline = true;
      var p = v.play();
      if (p && typeof p.catch === 'function') p.catch(function() {});
    } catch (e) {}
  }

  function mountPreviewVideoOnCard(card) {
    if (!card) return null;
    var existing = card.querySelector('video[data-alaghalab-preview-video="1"]');
    if (existing) return existing;
    var rawVid =
      card.getAttribute('data-mp4') ||
      card.getAttribute('data-webm') ||
      card.getAttribute('data-video-url') ||
      card.getAttribute('data-video') ||
      card.getAttribute('data-preview') ||
      card.getAttribute('data-trailer') ||
      '';
    if (!rawVid || /\\.(m3u8|mpd)(\\?|$|#)/i.test(rawVid)) return null;
    var absVid = unwrapUrl(rawVid);
    if (!absVid || !/^https?:\\/\\//i.test(absVid)) return null;
    try {
      var cs = window.getComputedStyle ? window.getComputedStyle(card) : null;
      if (cs && cs.position === 'static') card.style.position = 'relative';
      var pv = document.createElement('video');
      pv.setAttribute('data-alaghalab-preview-video', '1');
      pv.muted = true;
      pv.loop = true;
      pv.playsInline = true;
      pv.preload = 'metadata';
      pv.src = toMediaProxyUrl(absVid);
      card.appendChild(pv);
      return pv;
    } catch (e) {
      return null;
    }
  }

  var studioScrollBound = false;
  var studioScrollTimer = null;
  function pickCenteredVideoStudioTarget() {
    try {
      var vh = window.innerHeight || document.documentElement.clientHeight || 800;
      var centerY = vh * 0.48;
      var candidates = document.querySelectorAll('video, [data-preview], [data-mp4], [data-webm], [data-trailer], [data-video-url]');
      var bestEl = null;
      var bestDist = Infinity;
      for (var i = 0; i < candidates.length; i++) {
        var el = candidates[i];
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!rect || rect.width < 90 || rect.height < 60) continue;
        var visTop = Math.max(0, rect.top);
        var visBot = Math.min(vh, rect.bottom);
        var visH = visBot - visTop;
        if (visH < Math.min(90, rect.height * 0.45)) continue;
        var elCenter = rect.top + rect.height * 0.5;
        var dist = Math.abs(elCenter - centerY);
        if (dist < bestDist) {
          bestDist = dist;
          bestEl = el;
        }
      }
      if (!bestEl) return;
      if (bestEl.tagName && bestEl.tagName.toUpperCase() === 'VIDEO') {
        playStudioVideo(bestEl);
      } else {
        var pv = mountPreviewVideoOnCard(bestEl);
        if (pv) playStudioVideo(pv);
      }
    } catch (e) {}
  }

  function setupVideoStudioScrollAutoPlay() {
    try {
      if (typeof IntersectionObserver !== 'undefined' && !studioVideoObserver) {
        studioVideoObserver = new IntersectionObserver(function(entries) {
          var bestVideo = null;
          var bestRatio = 0;
          for (var i = 0; i < entries.length; i++) {
            var ent = entries[i];
            var target = ent.target;
            if (target.tagName && target.tagName.toUpperCase() === 'VIDEO') {
              if (ent.isIntersecting && ent.intersectionRatio >= 0.55) {
                if (ent.intersectionRatio > bestRatio) {
                  bestRatio = ent.intersectionRatio;
                  bestVideo = target;
                }
              } else if (target === activeStudioVideo && (!ent.isIntersecting || ent.intersectionRatio < 0.25)) {
                try { target.pause(); } catch (e) {}
                if (target.parentElement) target.parentElement.removeAttribute('data-alaghalab-studio-active');
                activeStudioVideo = null;
              }
            }
          }
          if (bestVideo) {
            playStudioVideo(bestVideo);
          }
        }, { threshold: [0.2, 0.55, 0.8] });
      }

      if (!studioScrollBound) {
        studioScrollBound = true;
        var lastScrollDirY = window.scrollY || document.documentElement.scrollTop || 0;
        var lastSentScrollDir = '';
        window.addEventListener('scroll', function() {
          if (studioScrollTimer) clearTimeout(studioScrollTimer);
          studioScrollTimer = setTimeout(pickCenteredVideoStudioTarget, 180);
          try {
            var curY = window.scrollY || document.documentElement.scrollTop || 0;
            var deltaY = curY - lastScrollDirY;
            if (curY < 24 && lastSentScrollDir !== 'up') {
              lastSentScrollDir = 'up';
              lastScrollDirY = curY;
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'up' }, '*');
              }
            } else if (deltaY > 18 && curY > 60 && lastSentScrollDir !== 'down') {
              lastSentScrollDir = 'down';
              lastScrollDirY = curY;
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'down' }, '*');
              }
            } else if (deltaY < -12 && lastSentScrollDir !== 'up') {
              lastSentScrollDir = 'up';
              lastScrollDirY = curY;
              if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'up' }, '*');
              }
            } else if (Math.abs(deltaY) > 20) {
              lastScrollDirY = curY;
            }
          } catch (e) {}
        }, { passive: true });
      }

      var domVids = document.querySelectorAll('video');
      for (var i = 0; i < domVids.length; i++) {
        var v = domVids[i];
        if (v.getAttribute('data-alaghalab-studio-bound') === '1') continue;
        v.setAttribute('data-alaghalab-studio-bound', '1');
        v.playsInline = true;
        v.addEventListener('volumechange', function() {
          if (!this.muted) this.setAttribute('data-alaghalab-user-unmuted', '1');
        });
        v.addEventListener('pause', function() {
          if (this === activeStudioVideo && document.visibilityState === 'visible') {
            var rect = this.getBoundingClientRect ? this.getBoundingClientRect() : null;
            if (rect && rect.top >= -40 && rect.bottom <= (window.innerHeight || 900) + 40) {
              this.setAttribute('data-alaghalab-user-paused', '1');
            }
          }
        });
        v.addEventListener('play', function() {
          this.removeAttribute('data-alaghalab-user-paused');
          pauseAllExceptVideo(this);
        });
        if (studioVideoObserver) studioVideoObserver.observe(v);
      }

      var cards = document.querySelectorAll('[data-preview],[data-mp4],[data-webm],[data-trailer],[data-video-url]');
      for (var c = 0; c < cards.length; c++) {
        var card = cards[c];
        if (card.getAttribute('data-alaghalab-card-bound') === '1') continue;
        card.setAttribute('data-alaghalab-card-bound', '1');
        var activateCard = function() {
          var pv = mountPreviewVideoOnCard(this);
          if (pv) playStudioVideo(pv);
        };
        card.addEventListener('pointerenter', activateCard);
        card.addEventListener('touchstart', activateCard, { passive: true });
      }
    } catch (e) {}
  }

  // Transparently rescue hotlink/ISP/CORS-blocked images & videos inside proxied websites
  document.addEventListener('error', function(e) {
    var target = e.target;
    if (!target || !target.tagName) return;
    var tag = target.tagName.toUpperCase();
    if (tag === 'IMG' || tag === 'VIDEO' || tag === 'AUDIO' || tag === 'SOURCE') {
      proxyMediaElementOnce(target);
      if (tag === 'SOURCE' && target.parentElement && target.parentElement.load) {
        try { target.parentElement.load(); } catch (err) {}
      }
    }
  }, true);

  function navigateInsideGateway(rawUrl, useReplace) {
    if (!rawUrl) return;
    if (isAlreadyProxied(rawUrl)) {
      if (useReplace) window.location.replace(rawUrl);
      else window.location.assign(rawUrl);
      return;
    }
    var abs = unwrapUrl(rawUrl);
    if (!abs || !/^https?:\\/\\//i.test(abs)) return;
    // Block infinite Google enablejs JS-redirect loops inside the embedded frame
    if (/httpservice\\/retry\\/enablejs/i.test(abs)) return;
    if (abs === BASE_URL && useReplace) return;
    try {
      window.parent.postMessage({ type: 'alaghalab-navigate', url: abs, title: document.title || '' }, '*');
    } catch (e) {}
    var proxied = toProxyUrl(abs);
    if (useReplace) {
      window.location.replace(proxied);
    } else {
      window.location.assign(proxied);
    }
  }

  // Prevent proxied websites from showing native "Leave site?" dialogs or breaking out of the frame
  try {
    window.onbeforeunload = null;
    Object.defineProperty(window, 'onbeforeunload', {
      configurable: true,
      get: function() { return null; },
      set: function() {}
    });
  } catch (e) {}

  // Override window.open so popups open as stable in-app modal dialogs instead of returning null or hijacking the parent page
  var OPEN_POPUP_STUBS = Object.create(null);
  function makeSafePopupHandle(popupId, initialUrl, winName) {
    var curUrl = initialUrl || 'about:blank';
    var docObj = {
      open: function() { return docObj; },
      write: function(markup) {
        try {
          window.parent.postMessage({
            type: 'alaghalab-open-popup',
            popupId: popupId,
            html: String(markup || ''),
            url: curUrl && curUrl !== 'about:blank' ? curUrl : BASE_URL,
            title: winName || document.title || ''
          }, '*');
        } catch (e) {}
      },
      writeln: function(markup) { docObj.write(markup); },
      close: function() {}
    };
    var locObj = {
      get href() { return curUrl; },
      set href(val) {
        var next = unwrapUrl(String(val || ''));
        if (next && /^https?:\\/\\//i.test(next)) {
          curUrl = next;
          try {
            window.parent.postMessage({
              type: 'alaghalab-open-popup',
              popupId: popupId,
              url: next,
              title: winName || document.title || ''
            }, '*');
          } catch (e) {}
        }
      },
      assign: function(val) { locObj.href = val; },
      replace: function(val) { locObj.href = val; }
    };
    var stub = {
      closed: false,
      name: winName || '',
      focus: function() {},
      blur: function() {},
      close: function() {
        stub.closed = true;
        try { window.parent.postMessage({ type: 'alaghalab-close-popup', popupId: popupId }, '*'); } catch (e) {}
      },
      postMessage: function(msg, targetOrigin) {
        try {
          window.parent.postMessage({
            type: 'alaghalab-popup-send-message',
            popupId: popupId,
            payload: msg,
            targetOrigin: targetOrigin || '*'
          }, '*');
        } catch (e) {}
      },
      location: locObj,
      document: docObj,
      opener: window
    };
    OPEN_POPUP_STUBS[popupId] = stub;
    return stub;
  }

  try {
    var curParamsForPopup = new URLSearchParams(window.location.search || '');
    var MY_POPUP_ID = curParamsForPopup.get('popupId') || '';
    if (MY_POPUP_ID && (!window.opener || window.opener === window)) {
      window.opener = {
        closed: false,
        postMessage: function(msg, targetOrigin) {
          try {
            window.parent.postMessage({
              type: 'alaghalab-popup-opener-message',
              popupId: MY_POPUP_ID,
              payload: msg,
              origin: BASE_URL,
              targetOrigin: targetOrigin || '*'
            }, '*');
          } catch (e) {}
        },
        focus: function() {},
        location: { href: BASE_URL }
      };
      var origWinClose = typeof window.close === 'function' ? window.close.bind(window) : null;
      window.close = function() {
        try { window.parent.postMessage({ type: 'alaghalab-close-popup', popupId: MY_POPUP_ID }, '*'); } catch (e) {}
        if (origWinClose) { try { origWinClose(); } catch (e) {} }
      };
    }
  } catch (e) {}

  try {
    window.open = function(u, name, specs) {
      var popupId = 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      var rawStr = typeof u === 'string' ? u.trim() : '';
      var isBlank = !rawStr || /^(about:blank|javascript:|#)/i.test(rawStr);
      var absPopup = !isBlank ? unwrapUrl(rawStr) : '';
      if (absPopup && /^https?:\\/\\//i.test(absPopup)) {
        try {
          window.parent.postMessage({
            type: 'alaghalab-open-popup',
            popupId: popupId,
            url: absPopup,
            title: typeof name === 'string' && name && name !== '_blank' ? name : (document.title || ''),
            specs: typeof specs === 'string' ? specs : ''
          }, '*');
        } catch (e) {}
        return makeSafePopupHandle(popupId, absPopup, name);
      }
      return makeSafePopupHandle(popupId, 'about:blank', name);
    };
  } catch (e) {}

  // Keep history.pushState/replaceState SPA route transitions intact without cross-origin SecurityError or iframe reload
  try {
    var origPush = history.pushState.bind(history);
    var origReplace = history.replaceState.bind(history);
    function syncSpaHistoryUrl(rawNextUrl, fn) {
      return function(state, title, url) {
        try {
          if (url === undefined || url === null || url === '') {
            return fn(state, title);
          }
          var strUrl = String(url);
          if (strUrl.charAt(0) === '#') {
            var baseNoHash = BASE_URL.split('#')[0];
            BASE_URL = baseNoHash + strUrl;
            try { window.parent.postMessage({ type: 'alaghalab-spa-url', url: BASE_URL, title: document.title || '' }, '*'); } catch (pmErr) {}
            return fn(state, title, strUrl);
          }
          var absNext = unwrapUrl(strUrl);
          if (absNext && /^https?:\\/\\//i.test(absNext)) {
            BASE_URL = absNext;
            try { BASE_HOST = new URL(BASE_URL).hostname.toLowerCase(); } catch (hErr) {}
            try { window.parent.postMessage({ type: 'alaghalab-spa-url', url: BASE_URL, title: document.title || '' }, '*'); } catch (pmErr) {}
            var uParsed = new URL(absNext);
            var hashSuffix = uParsed.hash || '';
            var withoutHash = absNext.split('#')[0];
            return fn(state, title, toProxyUrl(withoutHash) + hashSuffix);
          }
          return fn(state, title, undefined);
        } catch (e) {
          try { return fn(state, title); } catch (e2) {}
        }
      };
    }
    history.pushState = syncSpaHistoryUrl(origPush, origPush);
    history.replaceState = syncSpaHistoryUrl(origReplace, origReplace);
  } catch (e) {}

  // Intercept Chromium Navigation API (ignores SPA push/replace & same-document hash changes so modals stay open!)
  try {
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigate', function(e) {
        if (!e.destination || !e.destination.url) return;
        if (!e.cancelable || e.hashChange || e.downloadRequest) return;
        if (e.navigationType === 'push' && e.destination.sameDocument) return;
        var dest = e.destination.url;
        if (isAlreadyProxied(dest)) return;
        var destBase = dest.split('#')[0];
        var curBase = BASE_URL.split('#')[0];
        if (destBase === curBase) return;
        if (/httpservice\\/retry\\/enablejs/i.test(dest)) {
          e.preventDefault();
          return;
        }
        if (/^https?:\\/\\//i.test(dest)) {
          e.preventDefault();
          navigateInsideGateway(dest, e.navigationType === 'replace');
        }
      });
    }
  } catch (e) {}

  // Fit wide desktop sites gently only if content genuinely overflows inside mobile iframes
  function fitDesktopViewportIfNeeded() {
    if (VIEW_MODE !== 'desktop' || !document.documentElement) return;
    try {
      var vw = window.innerWidth || 0;
      if (vw > 0 && vw < 720) {
        document.documentElement.style.zoom = '';
        var sw = document.documentElement.scrollWidth || 0;
        if (sw > vw + 48) {
          var ratio = Math.max(0.55, Math.min(1, vw / Math.min(1180, sw)));
          document.documentElement.style.zoom = ratio.toFixed(3);
        }
      }
    } catch (e) {}
  }

  function onAlaghalabReady() {
    try {
      applyManualAdBlacklist();
      promoteLazyMediaNodes();
      setupVideoStudioScrollAutoPlay();
      fitDesktopViewportIfNeeded();
      setTimeout(fitDesktopViewportIfNeeded, 650);
      setTimeout(function() { extractAndSendPageMedia(true); setupVideoStudioScrollAutoPlay(); applyManualAdBlacklist(); }, 250);
      setTimeout(function() { promoteLazyMediaNodes(); setupVideoStudioScrollAutoPlay(); extractAndSendPageMedia(false); applyManualAdBlacklist(); }, 1100);
      setTimeout(function() { extractAndSendPageMedia(false); setupVideoStudioScrollAutoPlay(); }, 2600);
      if (TRANSLATE_ACTIVE) {
        setTimeout(translateLivePageToArabic, 180);
      }
      if (typeof MutationObserver !== 'undefined' && document.body) {
        var moTimer = null;
        var mediaTimer = null;
        var adTimer = null;
        var mo = new MutationObserver(function() {
          if (adTimer) clearTimeout(adTimer);
          adTimer = setTimeout(applyManualAdBlacklist, 500);
          if (mediaTimer) clearTimeout(mediaTimer);
          mediaTimer = setTimeout(function() {
            promoteLazyMediaNodes();
            extractAndSendPageMedia(false);
          }, 1200);
          if (!TRANSLATE_ACTIVE) return;
          if (moTimer) clearTimeout(moTimer);
          moTimer = setTimeout(translateLivePageToArabic, 600);
        });
        mo.observe(document.body, { childList: true, subtree: true });
        setTimeout(function() {
          try { if (!TRANSLATE_ACTIVE) mo.disconnect(); } catch (e) {}
        }, 15000);
      }
      window.parent.postMessage({ type: 'alaghalab-loaded', url: BASE_URL, title: document.title || '' }, '*');
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', onAlaghalabReady);
  } else {
    onAlaghalabReady();
  }
  window.addEventListener('resize', fitDesktopViewportIfNeeded);

  // Intercept fallback anchor clicks in BUBBLE phase AFTER React/SPA handlers so login/signup/chat modals open cleanly without navigating away
  document.addEventListener('click', function(e) {
    if (AD_PICKER_ACTIVE || e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = (a.getAttribute('href') || '').trim();
    if (!href || href.charAt(0) === '#' || /^javascript:/i.test(href) || /^mailto:/i.test(href) || /^tel:/i.test(href)) return;
    var abs = unwrapUrl(href);
    if (abs && /^https?:\\/\\//i.test(abs)) {
      if (matchesBlacklistedUrl(abs)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Same-document hash jumps should not reload the iframe
      var absBase = abs.split('#')[0];
      var curBase = BASE_URL.split('#')[0];
      if (absBase === curBase && abs.indexOf('#') !== -1) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      try { a.removeAttribute('target'); } catch (tErr) {}
      navigateInsideGateway(abs, false);
    }
  }, false);

  // Intercept GET and POST forms so searches & consent/session forms stay inside gateway and persist cookies
  document.addEventListener('submit', function(e) {
    var form = e.target;
    if (!form || form.tagName !== 'FORM' || e.defaultPrevented) return;
    if (form.getAttribute('data-alaghalab-proxied-form') === '1') return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    var action = form.getAttribute('action') || BASE_URL;
    if (isAlreadyProxied(action)) return;
    var target = unwrapUrl(action);
    if (!target || !/^https?:\\/\\//i.test(target)) return;
    try {
      var u = new URL(target);
      var fd = new FormData(form);
      if (e.submitter && e.submitter.name) {
        try { fd.append(e.submitter.name, e.submitter.value || ''); } catch (subErr) {}
      }
      if (method === 'get') {
        var replacedKeys = Object.create(null);
        fd.forEach(function(val, key) {
          if (typeof val !== 'string') return;
          if (!replacedKeys[key]) {
            replacedKeys[key] = 1;
            u.searchParams.set(key, val);
          } else {
            u.searchParams.append(key, val);
          }
        });
        if (SAFE_SEARCH_OFF) {
          var h = u.hostname.toLowerCase();
          if (h.indexOf('bing.com') !== -1) {
            u.searchParams.set('adlt', 'off');
            var qForm = (u.searchParams.get('q') || '').trim();
            var qFormAr = /[\u0600-\u06FF]/.test(qForm);
            var curMkt = (u.searchParams.get('mkt') || '').toLowerCase();
            var curCc = (u.searchParams.get('cc') || '').toLowerCase();
            var curLang = (u.searchParams.get('setlang') || '').toLowerCase();
            if (!curMkt || /^ar-(sa|eg|ae|jo|kw|qa|om|bh|ye|iq|lb|sy)$/i.test(curMkt)) {
              u.searchParams.set('mkt', 'en-GB');
            }
            if (!curCc || /^(sa|eg|ae|jo|kw|qa|om|bh|ye|iq|lb|sy)$/i.test(curCc)) {
              u.searchParams.set('cc', 'GB');
            }
            if (!qFormAr && (!curLang || curLang === 'ar')) {
              u.searchParams.set('setlang', 'en');
            }
          }
          else if (h.indexOf('duckduckgo.com') !== -1) u.searchParams.set('kp', '-2');
          else if (h.indexOf('google.com') !== -1) u.searchParams.set('safe', 'off');
          else if (h.indexOf('yandex.') !== -1) u.searchParams.set('fyandex', '0');
        }
        e.preventDefault();
        e.stopPropagation();
        navigateInsideGateway(u.toString(), false);
      } else if (method === 'post') {
        e.preventDefault();
        e.stopPropagation();
        try {
          window.parent.postMessage({ type: 'alaghalab-navigate', url: u.toString(), title: document.title || '' }, '*');
        } catch (pmErr) {}
        var postAction = PROXY_ORIGIN + '/api/browse?url=' + encodeURIComponent(u.toString()) + GATEWAY_QS + '&approved=1&nocache=1';
        var tmpForm = document.createElement('form');
        tmpForm.method = 'POST';
        tmpForm.action = postAction;
        tmpForm.setAttribute('data-alaghalab-proxied-form', '1');
        tmpForm.style.display = 'none';
        fd.forEach(function(val, key) {
          if (typeof val === 'string') {
            var inp = document.createElement('input');
            inp.type = 'hidden';
            inp.name = key;
            inp.value = val;
            tmpForm.appendChild(inp);
          }
        });
        (document.body || document.documentElement).appendChild(tmpForm);
        tmpForm.submit();
      }
    } catch (err) {}
  }, false);

  // Neutralize dynamically mounted Bing/GDPR cookie banners, auto-accept approved hosts once, & enhance search inputs
  var COOKIE_BANNER_SEL = '#bnp_container,#bnp_cookie_banner,#bnp_overlay,#bnp_ttc_div,.bnp_banner,[id^="bnp_"],.msccBannerV2,#msccBannerV2,.b_cookie_banner,#onetrust-consent-sdk,#onetrust-banner-sdk,#CybotCookiebotDialog,.fc-consent-root,#qc-cmp2-container';
  var CONSENT_HANDLED_THIS_PAGE = false;
  function extractDocCookiesObj() {
    var obj = {};
    try {
      var raw = document.cookie || '';
      if (!raw) return obj;
      var pairs = raw.split(';');
      for (var i = 0; i < pairs.length && i < 40; i++) {
        var part = pairs[i].trim();
        var eq = part.indexOf('=');
        if (eq <= 0) continue;
        var k = part.slice(0, eq).trim();
        var v = part.slice(eq + 1).trim();
        if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        obj[k] = v;
      }
    } catch (e) {}
    return obj;
  }

  function markCookieHostApprovedLocally(host, extraCookies) {
    if (!host) return;
    var payloadCookies = extraCookies || extractDocCookiesObj();
    try {
      var list = JSON.parse(localStorage.getItem('alaghalab_cookie_approved_v1') || '[]');
      if (!Array.isArray(list)) list = [];
      if (list.indexOf(host) === -1) {
        list.push(host);
        if (list.length > 200) list = list.slice(-200);
        localStorage.setItem('alaghalab_cookie_approved_v1', JSON.stringify(list));
      }
    } catch (e) {}
    try {
      fetch(PROXY_ORIGIN + '/api/cookies/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: host, cookies: payloadCookies })
      }).catch(function() {});
    } catch (e) {}
    try {
      window.parent.postMessage({ type: 'alaghalab-cookie-approved', host: host, cookies: payloadCookies }, '*');
    } catch (e) {}
  }

  function isCookieHostLocallyApproved(host) {
    if (COOKIE_AUTO_ACCEPT) return true;
    if (!host) return false;
    try {
      var list = JSON.parse(localStorage.getItem('alaghalab_cookie_approved_v1') || '[]');
      if (Array.isArray(list)) {
        for (var i = 0; i < list.length; i++) {
          var h = String(list[i] || '').toLowerCase();
          if (h && (host === h || host.slice(-h.length - 1) === '.' + h)) return true;
        }
      }
    } catch (e) {}
    return false;
  }

  var CONSENT_ACCEPT_RE = /^(السماح بكل ملفات تعريف الارتباط|السماح بجميع ملفات تعريف الارتباط|السماح بملفات تعريف الارتباط|قبول الكل|قبول جميع ملفات تعريف الارتباط|قبول ملفات تعريف الارتباط|أوافق على الكل|accept all|accept all cookies|allow all|allow all cookies|allow essential and optional cookies|i agree|accept cookies|accept & continue|accept and continue|ik ga akkoord|alles accepteren|alle cookies accepteren|alle akzeptieren|tout accepter|accepter et continuer|aceptar todo)$/i;

  function isAuthOrChatDialogElement(el) {
    try {
      if (!el || !el.closest) return false;
      var box = el.closest('[role="dialog"], [aria-modal="true"], dialog, form, [class*="modal"], [class*="login"], [class*="signup"], [class*="auth"]');
      if (!box) return false;
      if (box.querySelector('input[type="password"], input[type="email"], input[name*="password" i], input[name*="username" i], input[name*="login" i]')) {
        return true;
      }
      var bText = (box.textContent || '').slice(0, 650);
      if (/(تسجيل الدخول|إنشاء حساب|كلمة المرور|sign in|log in|sign up|create account|forgot password)/i.test(bText) && !/(ملفات تعريف الارتباط|ملفات الارتباط|cookie|cookies)/i.test(bText)) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function hideOverlayNodeSafely(node) {
    if (!node || !node.style || node === document.body || node === document.documentElement) return false;
    if (node.getAttribute('data-alaghalab-dismissed') === '1') return false;
    try {
      if (node.tagName === 'DIALOG' && typeof node.close === 'function') {
        try { node.close(); } catch (e) {}
      }
      node.setAttribute('data-alaghalab-dismissed', '1');
      node.setAttribute('aria-hidden', 'true');
      node.style.setProperty('display', 'none', 'important');
      node.style.setProperty('visibility', 'hidden', 'important');
      node.style.setProperty('opacity', '0', 'important');
      node.style.setProperty('pointer-events', 'none', 'important');
      return true;
    } catch (e) {
      return false;
    }
  }

  function dismissBlockingOverlaysNow() {
    var count = 0;
    try {
      var vw = window.innerWidth || document.documentElement.clientWidth || 380;
      var vh = window.innerHeight || document.documentElement.clientHeight || 640;
      var explicitSel = '[role="dialog"], [aria-modal="true"], dialog[open], #bnp_container, #onetrust-consent-sdk, #onetrust-banner-sdk, #CybotCookiebotDialog, .fc-consent-root, #qc-cmp2-container, [class*="cookie" i][class*="modal" i], [class*="cookie" i][class*="banner" i], [class*="consent" i][class*="modal" i], [class*="consent" i][class*="overlay" i], [class*="backdrop" i], [class*="modal-backdrop" i], [class*="modal-overlay" i], [class*="age-gate" i], [class*="agegate" i], [id*="cookie" i], [id*="consent" i]';
      var explicitNodes = document.querySelectorAll(explicitSel);
      for (var i = 0; i < explicitNodes.length; i++) {
        var el = explicitNodes[i];
        if (!el || el === document.body || el === document.documentElement) continue;
        if (el.tagName === 'HEADER' || el.tagName === 'NAV' || el.tagName === 'MAIN' || el.tagName === 'ARTICLE') continue;
        var st = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (st && st.display === 'none') continue;
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        var isModalSemantics = el.matches('[role="dialog"], [aria-modal="true"], dialog[open], [class*="backdrop" i], [class*="overlay" i]');
        if (!isModalSemantics && r && (r.width < 120 || r.height < 60)) continue;
        if (hideOverlayNodeSafely(el)) count++;
      }

      // Also catch generic fixed/sticky overlays or curtains covering the viewport
      var candidates = document.querySelectorAll('div, section, aside');
      for (var j = 0; j < candidates.length && j < 900; j++) {
        var cand = candidates[j];
        if (!cand || cand === document.body || cand === document.documentElement) continue;
        if (cand.getAttribute('data-alaghalab-dismissed') === '1') continue;
        if (cand.id === 'root' || cand.id === 'app' || cand.id === '__next' || cand.id === 'main') continue;
        var cs = window.getComputedStyle ? window.getComputedStyle(cand) : null;
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
        var zi = parseInt(cs.zIndex || '0', 10) || 0;
        if (zi < 9) continue;
        var rect = cand.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 70) continue;
        // Preserve normal top navigation headers unless they clearly belong to cookie/consent banners
        var hintStr = ((cand.id || '') + ' ' + (cand.className && typeof cand.className === 'string' ? cand.className : '')).toLowerCase();
        var isTopHeader = rect.top <= 24 && rect.height <= 96 && !/(cookie|consent|popup|modal|gate|promo|banner)/i.test(hintStr);
        if (isTopHeader) continue;
        // Never strip active video players unless it is clearly a popup/modal/consent box
        if (cand.querySelector('video') && !/(modal|popup|cookie|consent|overlay|gate)/i.test(hintStr)) continue;
        var isCurtain = rect.width >= vw * 0.6 && rect.height >= vh * 0.45;
        var isCenterCard = rect.width >= vw * 0.4 && rect.height >= vh * 0.2 && /(modal|popup|dialog|consent|cookie|overlay|backdrop|gate|disclaimer|blocker)/i.test(hintStr);
        if (isCurtain || isCenterCard) {
          if (hideOverlayNodeSafely(cand)) count++;
        }
      }

      // Restore body/root scrolling, pointer events, and clear blur locks
      unlockBodyScroll(false);
      var wrappers = [document.documentElement, document.body, document.getElementById('root'), document.getElementById('app'), document.getElementById('__next')];
      for (var wi = 0; wi < wrappers.length; wi++) {
        var wEl = wrappers[wi];
        if (!wEl || !wEl.style) continue;
        wEl.removeAttribute('inert');
        wEl.style.removeProperty('overflow');
        wEl.style.removeProperty('overflow-y');
        wEl.style.removeProperty('position');
        wEl.style.removeProperty('filter');
        wEl.style.removeProperty('-webkit-filter');
        wEl.style.removeProperty('pointer-events');
        if (wEl.classList) {
          wEl.classList.remove('modal-open', 'overflow-hidden', 'no-scroll', 'noscroll', 'fixed', 'bnp_no_scroll');
        }
      }
    } catch (e) {}
    return count;
  }

  function unlockBodyScroll(onlyForCookieBanner) {
    try {
      if (onlyForCookieBanner) {
        var openModal = document.querySelector('[role="dialog"]:not(#bnp_container):not([data-alaghalab-dismissed="1"]), [aria-modal="true"]:not(#bnp_container):not([data-alaghalab-dismissed="1"]), dialog[open]:not([data-alaghalab-dismissed="1"])');
        if (openModal && openModal.offsetParent !== null) return;
      }
      if (document.body) {
        if (document.body.classList) document.body.classList.remove('bnp_no_scroll');
        if (!onlyForCookieBanner || document.querySelector('#bnp_container, .bnp_banner')) {
          document.body.style.removeProperty('overflow');
          document.body.style.removeProperty('overflow-y');
        }
      }
      if (document.documentElement) {
        if (document.documentElement.classList) document.documentElement.classList.remove('bnp_no_scroll');
        if (!onlyForCookieBanner || document.querySelector('#bnp_container, .bnp_banner')) {
          document.documentElement.style.removeProperty('overflow');
        }
      }
    } catch (e) {}
  }

  function tryAutoAcceptApprovedCookies() {
    if (CONSENT_HANDLED_THIS_PAGE) return;
    if (!BASE_HOST || !isCookieHostLocallyApproved(BASE_HOST)) return;
    try {
      var loopKey = 'alaghalab_cc_ts_' + BASE_HOST + '_' + (window.location.pathname || '');
      var prevTs = Number(sessionStorage.getItem(loopKey) || '0');
      if (prevTs && (Date.now() - prevTs) < 12000) return;

      var acceptTarget = null;
      // 1. Specific consent selectors (Google/YouTube Consent, OneTrust, Cookiebot, FundingChoices, Bing, Meta)
      var googleAcceptFormBtn = document.querySelector('form[action*="consent.google.com/save"] input[name="set_aps"][value="true"], form[action*="consent.youtube.com/save"] input[name="set_aps"][value="true"]');
      if (googleAcceptFormBtn && googleAcceptFormBtn.form) {
        acceptTarget = googleAcceptFormBtn.form.querySelector('button[type="submit"], input[type="submit"], button');
      }
      if (!acceptTarget) {
        var directSels = [
          '#L2AGLb',
          '#onetrust-accept-btn-handler',
          '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
          '.fc-cta-consent',
          '#bnp_btn_accept',
          'a#bnp_btn_accept',
          '.bnp_btn_accept',
          '.msccBannerV2 .cc_b_ok',
          '[data-cookiebanner="accept_button"]',
          'button[data-testid="cookie-policy-dialog-accept-button"]',
          'button[aria-label*="Accept all" i]',
          'button[aria-label*="قبول الكل"]',
          '[role="dialog"] button',
          '[role="dialog"] [role="button"]'
        ];
        for (var si = 0; si < directSels.length; si++) {
          var cands = document.querySelectorAll(directSels[si]);
          for (var ci = 0; ci < cands.length; ci++) {
            var cand = cands[ci];
            if (!cand || cand.offsetParent === null || isAuthOrChatDialogElement(cand)) continue;
            if (si >= directSels.length - 2) {
              var dialogEl = cand.closest ? cand.closest('[role="dialog"]') : null;
              var dText = dialogEl ? (dialogEl.textContent || '') : '';
              if (!/(ملفات تعريف الارتباط|ملفات الارتباط|cookies|cookie|consent|leveranciers)/i.test(dText)) continue;
              var cText = (cand.textContent || cand.value || cand.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
              if (!CONSENT_ACCEPT_RE.test(cText)) continue;
            }
            acceptTarget = cand;
            break;
          }
          if (acceptTarget) break;
        }
      }
      if (!acceptTarget) {
        var btns = document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], a.bnp_btn_accept');
        for (var bi = 0; bi < btns.length; bi++) {
          var btn = btns[bi];
          if (!btn || btn.offsetParent === null || isAuthOrChatDialogElement(btn)) continue;
          var txt = (btn.textContent || btn.value || btn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
          if (CONSENT_ACCEPT_RE.test(txt)) {
            acceptTarget = btn;
            break;
          }
        }
      }
      if (acceptTarget) {
        CONSENT_HANDLED_THIS_PAGE = true;
        sessionStorage.setItem(loopKey, String(Date.now()));
        var cookieOverlayRoot = acceptTarget.closest ? acceptTarget.closest('[role="dialog"], [aria-modal="true"], dialog, [class*="cookie" i], [class*="consent" i], [class*="modal" i]') : null;
        acceptTarget.click();
        setTimeout(function() {
          unlockBodyScroll(true);
          markCookieHostApprovedLocally(BASE_HOST, extractDocCookiesObj());
        }, 220);
        // Watchdog: if a third-party CMP modal freezes with an infinite spinner > 3.2s after accept, clear just that cookie overlay
        if (cookieOverlayRoot && !isAuthOrChatDialogElement(cookieOverlayRoot)) {
          setTimeout(function() {
            try {
              if (cookieOverlayRoot && cookieOverlayRoot.offsetParent !== null) {
                var boxText = cookieOverlayRoot.textContent || '';
                if (/(ملفات تعريف الارتباط|ملفات الارتباط|cookie|cookies|consent)/i.test(boxText) && !isAuthOrChatDialogElement(cookieOverlayRoot)) {
                  hideOverlayNodeSafely(cookieOverlayRoot);
                  unlockBodyScroll(false);
                }
              }
            } catch (e) {}
          }, 3200);
        }
      }
    } catch (e) {}
  }

  document.addEventListener('click', function(ev) {
    try {
      var targetEl = ev.target && ev.target.closest ? ev.target.closest('button, [role="button"], a, input[type="submit"], input[type="button"]') : ev.target;
      if (!targetEl || isAuthOrChatDialogElement(targetEl)) return;
      var labelTxt = (targetEl.textContent || targetEl.value || targetEl.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      var isBnpBtn = targetEl.id === 'bnp_btn_accept' || (targetEl.className && String(targetEl.className).indexOf('bnp_btn_accept') !== -1);
      if (isBnpBtn || CONSENT_ACCEPT_RE.test(labelTxt)) {
        setTimeout(function() {
          unlockBodyScroll(true);
          if (BASE_HOST) markCookieHostApprovedLocally(BASE_HOST, extractDocCookiesObj());
        }, 180);
      }
    } catch (e) {}
  }, true);

  function purgeCookieBannersAndEnhanceSearch() {
    try {
      tryAutoAcceptApprovedCookies();
      var nodes = document.querySelectorAll(COOKIE_BANNER_SEL);
      var hidAnyBanner = false;
      for (var i = 0; i < nodes.length; i++) {
        if (isAuthOrChatDialogElement(nodes[i])) continue;
        nodes[i].style.setProperty('display', 'none', 'important');
        nodes[i].style.setProperty('visibility', 'hidden', 'important');
        nodes[i].style.setProperty('pointer-events', 'none', 'important');
        nodes[i].setAttribute('aria-hidden', 'true');
        hidAnyBanner = true;
      }
      if (hidAnyBanner) {
        unlockBodyScroll(true);
      }
      var inputs = document.querySelectorAll('#sb_form_q, .b_searchbox, input[name="q"], textarea[name="q"]');
      for (var j = 0; j < inputs.length; j++) {
        var inp = inputs[j];
        if (inp.getAttribute('data-alaghalab-ime') === '1') continue;
        inp.setAttribute('data-alaghalab-ime', '1');
        inp.setAttribute('dir', 'auto');
        inp.setAttribute('enterkeyhint', 'search');
        inp.addEventListener('compositionstart', function() { this.dataset.alaghalabComposing = '1'; }, true);
        inp.addEventListener('compositionend', function() { this.dataset.alaghalabComposing = '0'; }, true);
      }
      // Strip inline CSS blur / dim / censor filters from images, videos, and their immediate wrappers
      var media = document.querySelectorAll('img, video, picture, source, canvas, [style*="blur("], [class*="blur"], [class*="blurred"], [class*="nsfw"], [class*="sensitive"], [data-blur]');
      for (var m = 0; m < media.length; m++) {
        var el = media[m];
        if (!el || !el.style) continue;
        var inlineFilter = (el.style.filter || el.style.webkitFilter || '').toLowerCase();
        var inlineBackdrop = (el.style.backdropFilter || el.style.webkitBackdropFilter || '').toLowerCase();
        var isImgOrVid = el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'PICTURE' || el.tagName === 'CANVAS';
        if (isImgOrVid) {
          el.style.setProperty('filter', 'none', 'important');
          el.style.setProperty('-webkit-filter', 'none', 'important');
          el.style.setProperty('opacity', '1', 'important');
          el.style.setProperty('visibility', 'visible', 'important');
        } else if (inlineFilter.indexOf('blur') !== -1 || inlineBackdrop.indexOf('blur') !== -1) {
          el.style.setProperty('filter', 'none', 'important');
          el.style.setProperty('-webkit-filter', 'none', 'important');
          el.style.setProperty('backdrop-filter', 'none', 'important');
          el.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
        }
      }
    } catch (e) {}
  }
  purgeCookieBannersAndEnhanceSearch();
  dismissBlockingOverlaysNow();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      purgeCookieBannersAndEnhanceSearch();
      dismissBlockingOverlaysNow();
    }, { once: true });
  }
  if (typeof MutationObserver !== 'undefined') {
    try {
      var bannerDebounce = null;
      var bannerObs = new MutationObserver(function() {
        if (bannerDebounce) return;
        bannerDebounce = setTimeout(function() {
          bannerDebounce = null;
          purgeCookieBannersAndEnhanceSearch();
          dismissBlockingOverlaysNow();
        }, 650);
      });
      bannerObs.observe(document.documentElement, { childList: true, subtree: true });
      // Disconnect automatically after initial hydration to keep CPU/memory near zero
      setTimeout(function() {
        try { bannerObs.disconnect(); } catch (e) {}
      }, 10000);
    } catch (e) {}
  }
  // One-shot cleanup passes instead of an infinite setInterval watchdog
  [900, 2800].forEach(function(delayMs) {
    setTimeout(function() {
      try {
        purgeCookieBannersAndEnhanceSearch();
        dismissBlockingOverlaysNow();
      } catch (e) {}
    }, delayMs);
  });
})();
</script>`;

  // Strip ALL framing-restriction & auto-refresh meta tags
  let cleaned = html
    .replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?X-Frame-Options["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+name=["']?referrer["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/target=(["'])?_(top|parent|blank)\1?/gi, 'target="_self"');

  // Normalize viewport tag in both desktop & mobile modes so fixed-width pages auto-fit any screen size
  cleaned = cleaned.replace(/<meta[^>]+name=["']?viewport["']?[^>]*>/gi, '');

  // Remove noisy data:text/css anti-MITM Firefox-only links & Ahmia's #warning fake-clone banner div
  cleaned = cleaned
    .replace(/<link[^>]+href=["']data:text\/css;[^"']*["'][^>]*>/gi, '')
    .replace(/<div[^>]+id=["']warning["'][^>]*>[\s\S]*?<\/div>/gi, '');

  // Strip heavy third-party ad & tracking scripts server-side for dramatically lower CPU/RAM usage (keeps 100% of real content intact)
  cleaned = cleaned.replace(
    /<script\b[^>]*\bsrc=["'][^"']*(googlesyndication|doubleclick|googletagmanager|google-analytics|adsbygoogle|connect\.facebook\.net|analytics\.tiktok|taboola|outbrain|criteo|popads|adnxs|mc\.yandex\.ru|hotjar|clarity\.ms|scorecardresearch|quantserve|amazon-adsystem|rubiconproject|pubmatic|openx|adservice\.google|mgid|revcontent|yandex\.ru\/ads|popcash|propellerads|exoclick|juicyads|trafficjunky|pagead2|adsterra|clickadu|hilltopads)[^"']*["'][^>]*>[\s\S]*?<\/script>/gi,
    ''
  );

  const buildAssetProxy = (absUrl: string) =>
    `${normalizedProxyOrigin}/api/asset?url=${encodeURIComponent(absUrl)}${refQs}`;
  const buildMediaProxy = (absUrl: string) =>
    `${normalizedProxyOrigin}/api/media?url=${encodeURIComponent(absUrl)}&inline=1&unlock=1${refQs}`;

  const getAttr = (tag: string, name: string): string => {
    const re = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    const m = tag.match(re);
    return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
  };
  const setAttr = (tag: string, name: string, value: string): string => {
    const escaped = value.replace(/"/g, '&quot;');
    const re = new RegExp(`\\b${name}=(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
    if (re.test(tag)) {
      return tag.replace(re, `${name}="${escaped}"`);
    }
    return tag.replace(/\s*(\/?)>$/, ` ${name}="${escaped}"$1>`);
  };
  const removeAttr = (tag: string, name: string): string => {
    const re = new RegExp(`\\s+${name}(?:=(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'gi');
    return tag.replace(re, '');
  };
  const resolveExternalMedia = (rawVal: string): string | null => {
    const decoded = decodeHtmlEntities(rawVal || '').trim();
    if (!decoded || /^(data:|blob:|javascript:|mailto:|#)/i.test(decoded)) return null;
    if (decoded.includes('/api/media?') || decoded.includes('/api/asset?')) return null;
    try {
      const abs = new URL(decoded, finalUrl).toString();
      if (!/^https?:\/\//i.test(abs)) return null;
      return abs;
    } catch {
      return null;
    }
  };
  const isStreamingManifest = (u: string): boolean => /\.(m3u8|mpd)(\?|$|#)/i.test(u);
  const rewriteSrcsetAttr = (rawSrcset: string): string => {
    if (!rawSrcset || rawSrcset.includes('/api/media?')) return rawSrcset;
    const parts = rawSrcset.split(',');
    const rewritten: string[] = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const spaceIdx = trimmed.search(/\s/);
      const urlPart = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
      const desc = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx).trim();
      const abs = resolveExternalMedia(urlPart);
      if (abs) {
        rewritten.push(desc ? `${buildMediaProxy(abs)} ${desc}` : buildMediaProxy(abs));
      }
    }
    return rewritten.join(', ');
  };

  // Proxy external/relative stylesheets (and preload-as-style) through absolute proxyOrigin /api/asset
  // so <base href> never hijacks them and Brave Shields / ISP / CORS never strip page layout CSS
  cleaned = cleaned.replace(/<link\b[^>]*>/gi, (tag) => {
    const relVal = getAttr(tag, 'rel').toLowerCase();
    const asVal = getAttr(tag, 'as').toLowerCase();
    const mediaVal = getAttr(tag, 'media').toLowerCase();
    const onloadVal = getAttr(tag, 'onload').toLowerCase();
    const isStylesheet = /\bstylesheet\b/.test(relVal);
    const isPreloadStyle = /\bpreload\b/.test(relVal) && asVal === 'style';
    const isAsyncPrintStyle = isStylesheet && mediaVal === 'print' && onloadVal.includes('media');
    if (!isStylesheet && !isPreloadStyle) return tag;
    const rawHref = getAttr(tag, 'href');
    if (!rawHref || rawHref.startsWith('data:') || rawHref.includes('/api/asset?')) return tag;
    try {
      const absCss = new URL(decodeHtmlEntities(rawHref), finalUrl).toString();
      if (!/^https?:\/\//i.test(absCss)) return tag;
      let updated = removeAttr(tag, 'integrity');
      updated = removeAttr(updated, 'crossorigin');
      if (isPreloadStyle) {
        updated = setAttr(updated, 'rel', 'stylesheet');
        updated = removeAttr(updated, 'as');
        updated = removeAttr(updated, 'onload');
      }
      if (isAsyncPrintStyle) {
        updated = setAttr(updated, 'media', 'all');
        updated = removeAttr(updated, 'onload');
      }
      updated = setAttr(updated, 'href', buildAssetProxy(absCss));
      return updated;
    } catch {
      return tag;
    }
  });

  // Proxy <img> tags (including lazy data-src/data-original/srcset) directly in HTML via absolute /api/media
  cleaned = cleaned.replace(/<img\b[^>]*>/gi, (tag) => {
    const curSrc = getAttr(tag, 'src');
    const lazySrc =
      getAttr(tag, 'data-src') ||
      getAttr(tag, 'data-original') ||
      getAttr(tag, 'data-thumb') ||
      getAttr(tag, 'data-lazy-src') ||
      getAttr(tag, 'data-lazy') ||
      getAttr(tag, 'data-echo') ||
      '';
    const isPlaceholder = !curSrc || /^data:image\//i.test(curSrc) || /(blank|spacer|pixel|transparent)\.(gif|png)/i.test(curSrc);
    const chosenSrc = isPlaceholder && lazySrc ? lazySrc : curSrc;
    let updated = removeAttr(tag, 'integrity');
    updated = removeAttr(updated, 'crossorigin');
    const absImg = resolveExternalMedia(chosenSrc);
    if (absImg) {
      updated = setAttr(updated, 'src', buildMediaProxy(absImg));
      if (!getAttr(updated, 'data-alaghalab-orig')) {
        updated = setAttr(updated, 'data-alaghalab-orig', absImg);
      }
      updated = setAttr(updated, 'loading', 'lazy');
      updated = setAttr(updated, 'decoding', 'async');
    }
    const rawSrcset = getAttr(updated, 'srcset');
    if (rawSrcset) {
      const nextSrcset = rewriteSrcsetAttr(rawSrcset);
      updated = nextSrcset ? setAttr(updated, 'srcset', nextSrcset) : removeAttr(updated, 'srcset');
    }
    for (const lazyAttr of ['data-src', 'data-original', 'data-thumb', 'data-lazy-src', 'data-srcset']) {
      if (getAttr(updated, lazyAttr)) {
        updated = removeAttr(updated, lazyAttr);
      }
    }
    return updated;
  });

  // Proxy <video poster> and direct non-HLS <video src> through absolute /api/media
  cleaned = cleaned.replace(/<video\b[^>]*>/gi, (tag) => {
    let updated = removeAttr(tag, 'crossorigin');
    const poster = getAttr(updated, 'poster') || getAttr(updated, 'data-poster');
    const absPoster = resolveExternalMedia(poster);
    if (absPoster) {
      updated = setAttr(updated, 'poster', buildMediaProxy(absPoster));
      if (getAttr(updated, 'data-poster')) updated = removeAttr(updated, 'data-poster');
    }
    const src = getAttr(updated, 'src');
    const absSrc = resolveExternalMedia(src);
    if (absSrc && !isStreamingManifest(absSrc)) {
      updated = setAttr(updated, 'src', buildMediaProxy(absSrc));
    }
    if (!getAttr(updated, 'preload')) {
      updated = setAttr(updated, 'preload', 'none');
    }
    updated = removeAttr(updated, 'autoplay');
    return updated;
  });

  // Ensure nested iframes lazy-load so heavy pages never freeze the browser
  cleaned = cleaned.replace(/<iframe\b[^>]*>/gi, (tag) => {
    let updated = tag;
    if (!getAttr(updated, 'loading')) {
      updated = setAttr(updated, 'loading', 'lazy');
    }
    return updated;
  });

  // Proxy <source src> and <source srcset> (for <picture>, <video>, <audio>)
  cleaned = cleaned.replace(/<source\b[^>]*>/gi, (tag) => {
    let updated = removeAttr(tag, 'crossorigin');
    updated = removeAttr(updated, 'integrity');
    const src = getAttr(updated, 'src');
    const absSrc = resolveExternalMedia(src);
    if (absSrc && !isStreamingManifest(absSrc)) {
      updated = setAttr(updated, 'src', buildMediaProxy(absSrc));
    }
    const rawSrcset = getAttr(updated, 'srcset');
    if (rawSrcset) {
      const nextSrcset = rewriteSrcsetAttr(rawSrcset);
      updated = nextSrcset ? setAttr(updated, 'srcset', nextSrcset) : removeAttr(updated, 'srcset');
    }
    return updated;
  });

  // Proxy inline style="background-image:url(...)" thumbnails through absolute /api/media
  cleaned = cleaned.replace(/\bstyle=(["'])([^"']*url\([^)]+\)[^"']*)\1/gi, (full, quote, styleVal) => {
    const nextStyle = String(styleVal).replace(/url\(\s*(?:&quot;|["']?)([^"')]+?)(?:&quot;|["']?)\s*\)/gi, (uFull, rawRef) => {
      const absImg = resolveExternalMedia(rawRef);
      if (!absImg || !/\.(png|jpe?g|webp|avif|gif|bmp|svg)(\?|$|#)|\/thumb|\/preview|\/img|\/cdn/i.test(absImg)) {
        return uFull;
      }
      return `url('${buildMediaProxy(absImg)}')`;
    });
    return nextStyle === styleVal ? full : `style=${quote}${nextStyle}${quote}`;
  });

  // Strip crossorigin & integrity from <script> tags so video players load cleanly inside proxied frames
  cleaned = cleaned.replace(/<script\b[^>]*>/gi, (tag) => {
    let updated = removeAttr(tag, 'integrity');
    updated = removeAttr(updated, 'crossorigin');
    return updated;
  });

  // Unwrap Bing /ck/a click-tracker href attributes right in the HTML
  cleaned = cleaned.replace(
    /href=(["'])(https?:\/\/www\.bing\.com\/ck\/a\?[^"']+)\1/gi,
    (full, quote, rawHref) => {
      const decoded = unwrapKnownRedirectUrl(decodeHtmlEntities(rawHref));
      return decoded !== rawHref ? `href=${quote}${escapeHtml(decoded)}${quote}` : full;
    }
  );

  // Inject viewport (desktop scaling vs responsive mobile auto-fit) + fast preconnects
  const viewportTag =
    viewMode === 'desktop'
      ? '<meta name="viewport" content="width=1100,initial-scale=0.38,maximum-scale=4,user-scalable=yes">'
      : '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=4,user-scalable=yes">';
  const preconnectTag = originHint
    ? `<link rel="dns-prefetch" href="${escapeHtml(originHint)}"><link rel="preconnect" href="${escapeHtml(originHint)}" crossorigin>`
    : '';

  const topInjection = `<meta charset="UTF-8">${darkMode ? '<meta name="color-scheme" content="dark">' : ''}${viewportTag}${preconnectTag}<base href="${safeBase}" target="_self">${layoutStyleTag}${darkStyleTag}${bridgeScript}`;
  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head([^>]*)>/i, `<head$1>${topInjection}`);
  } else {
    cleaned = `<head>${topInjection}</head>${cleaned}`;
  }

  // Place layout & dark mode style tags last inside </head> too so they win specificity over proxied site stylesheets
  if (/<\/head>/i.test(cleaned)) {
    const tailLayoutStyle = `<style id="alaghalab-layout-fix-tail">${layoutFixCss}</style>`;
    cleaned = cleaned.replace(/<\/head>/i, `${tailLayoutStyle}${darkStyleTag}</head>`);
  }

  return cleaned;
}

// Rich embedded HTML viewer when a browsed URL points directly to a video, image, audio, PDF, or downloadable file
function renderDirectMediaOrDocViewer(finalUrl: string, contentType: string, lang: string, unlock: boolean): string | null {
  const lowerCt = contentType.toLowerCase();
  const cleanPath = finalUrl.split('?')[0].split('#')[0].toLowerCase();
  const isEn = lang === 'en';
  const dir = isEn ? 'ltr' : 'rtl';
  const unlockQs = unlock ? '&unlock=1' : '';
  const mediaInlineUrl = `/api/media?url=${encodeURIComponent(finalUrl)}&inline=1${unlockQs}`;
  const mediaDownloadUrl = `/api/media?url=${encodeURIComponent(finalUrl)}&download=1${unlockQs}`;
  const safeUrl = escapeHtml(finalUrl);
  const titleName = escapeHtml(decodeURIComponent(finalUrl.split('/').pop()?.split('?')[0] || finalUrl));

  const isImg = lowerCt.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/.test(cleanPath);
  const isVid = lowerCt.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv)$/.test(cleanPath);
  const isAud = lowerCt.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac)$/.test(cleanPath);
  const isPdf = lowerCt.includes('application/pdf') || /\.pdf$/.test(cleanPath);
  const isDownloadableFile =
    lowerCt.includes('application/octet-stream') ||
    lowerCt.includes('application/zip') ||
    lowerCt.includes('application/x-rar') ||
    lowerCt.includes('application/vnd.android') ||
    /\.(apk|zip|rar|7z|tar|gz|docx?|xlsx?|pptx?|exe|dmg|iso|csv)$/.test(cleanPath);

  let bodyMarkup = '';
  if (isImg) {
    bodyMarkup = `<div class="stage"><img src="${mediaInlineUrl}" onerror="if(this.dataset.f!=='1'){this.dataset.f='1';this.src='${safeUrl}'}" alt="${titleName}" style="max-width:100%;max-height:84vh;object-fit:contain;border-radius:10px;filter:none;opacity:1" /></div>`;
  } else if (isVid) {
    bodyMarkup = `<div class="stage"><video src="${mediaInlineUrl}" onerror="if(this.dataset.f!=='1'){this.dataset.f='1';this.src='${safeUrl}';this.load()}" controls autoplay playsinline style="width:100%;max-width:1040px;max-height:84vh;border-radius:12px;background:#000;filter:none;opacity:1"></video></div>`;
  } else if (isAud) {
    bodyMarkup = `<div class="stage"><div class="audio-box"><div style="font-size:15px;font-weight:700;margin-bottom:14px">${titleName}</div><audio src="${mediaInlineUrl}" onerror="if(this.dataset.f!=='1'){this.dataset.f='1';this.src='${safeUrl}';this.load()}" controls autoplay style="width:100%"></audio></div></div>`;
  } else if (isPdf) {
    bodyMarkup = `<iframe src="${mediaInlineUrl}" style="width:100%;height:calc(100vh - 54px);border:0;background:#0f172a"></iframe>`;
  } else if (isDownloadableFile) {
    bodyMarkup = `<div class="stage"><div class="audio-box"><div style="font-size:16px;font-weight:800;margin-bottom:8px;word-break:break-word" dir="ltr">${titleName}</div><div style="font-size:12.5px;color:#94a3b8;margin-bottom:18px;line-height:1.6">${isEn ? 'This file is ready for direct unrestricted download.' : 'الملف جاهز للتنزيل المباشر بدون قيود.'}</div><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><a class="btn" href="${mediaDownloadUrl}">${isEn ? 'Download File Now' : 'تنزيل الملف الآن'}</a><a class="btn sec" href="${mediaInlineUrl}" target="_self">${isEn ? 'Preview Inside Window' : 'معاينة داخل النافذة'}</a></div></div></div>`;
  } else {
    return null;
  }

  return `<!doctype html>
<html lang="${isEn ? 'en' : 'ar'}" dir="${dir}" class="dark">
<head>
<meta charset="UTF-8">
<meta name="color-scheme" content="dark">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titleName}</title>
<style>
  html,body{margin:0;color-scheme:dark;background:#090d16;color:#f1f5f9;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;flex-direction:column;min-height:100vh}
  .bar{height:54px;padding:0 14px;background:#0f172a;border-bottom:1px solid #1e293b;display:flex;align-items:center;justify-content:space-between;gap:10px}
  .name{font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .actions{display:flex;gap:8px;flex-shrink:0}
  a.btn{text-decoration:none;padding:7px 14px;border-radius:10px;font-size:12px;font-weight:700;background:#0284c7;color:#fff;display:inline-flex;align-items:center}
  a.btn.sec{background:#1e293b;color:#e2e8f0}
  .stage{flex:1;display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;background:#050811}
  img,video{filter:none !important;-webkit-filter:none !important;opacity:1 !important}
  .audio-box{width:100%;max-width:480px;background:#0f172a;border:1px solid #1e293b;border-radius:18px;padding:24px;text-align:center}
</style>
</head>
<body>
  <div class="bar">
    <div class="name" dir="ltr">${titleName}</div>
    <div class="actions">
      <a class="btn" href="${mediaDownloadUrl}">${isEn ? 'Download File' : 'تنزيل الملف'}</a>
      <a class="btn sec" href="${mediaInlineUrl}" target="_self">${isEn ? 'View Direct' : 'عرض مباشر'}</a>
    </div>
  </div>
  ${bodyMarkup}
</body>
</html>`;
}

function classifyGatewaySiteLabel(targetUrl: string): string {
  const lower = targetUrl.toLowerCase();
  if (/stripchat|stchat|pornhub|xvideos|xhamster|chaturbate|redtube|youporn|xnxx|brazzers|onlyfans|cam4|bongacams|livejasmin|explicit/.test(lower)) {
    return 'محتوى غير مفلتر / للبالغين (+18)';
  }
  if (/\.(mp4|webm|mov|m4v|mkv)(\?|$)|youtube\.|youtu\.be|vimeo\.|tiktok\.|dailymotion\./.test(lower)) {
    return 'منصة فيديو وبث مرئي';
  }
  if (/\.(png|jpe?g|webp|gif|svg|avif)(\?|$)|dreamstime\.|shutterstock\.|gettyimages\.|istockphoto\.|pinterest\.|unsplash\.|pexels\./.test(lower)) {
    return 'معرض صور ووسائط مرئية';
  }
  if (/\.(pdf|apk|zip|rar|docx?|xlsx?|pptx?)(\?|$)|download-apk/.test(lower)) {
    return 'ملف أو تطبيق للتنزيل';
  }
  return 'موقع ويب عام';
}

function buildSlugQueryFromUrl(targetUrl: string): string {
  try {
    const u = new URL(targetUrl);
    const shortenerHosts = /^(pdude|bit|tinyurl|t|is|ow|buff|rebrand|cutt|shorturl|lnkd|goo|rb|s)\.(link|ly|com|gd|co|gy|me|io|to)$/i;
    const rawHost = u.hostname.replace(/^www\./, '');
    const hostWords = shortenerHosts.test(rawHost)
      ? ''
      : rawHost
          .replace(/\.(com|net|org|io|co|uk|tv|me|fi|onion|desi|link|club|live|cam|xxx|adult|porn|sex|video|videos|tube)$/i, '')
          .replace(/[._-]+/g, ' ')
          .trim();
    const pathWords = decodeURIComponent(u.pathname)
      .replace(/[-_/+]+/g, ' ')
      .replace(/(stripchat|chaturbate|xhamster|xvideos|xnxx|pornhub|redtube|youporn|eporner|spankbang|bongacams|cam4|camsoda|livejasmin)(trans|girls|boys|couples|men|women|live|cams|official|free|hd)?/gi, '$1 $2')
      .replace(
        /\b(image\d+|html?|php|aspx|zh|ar|en|redirect|search|login|signin|signup|register|user|users|account|index|home|page|error|notfound|view|watch|go|out|url|api|browse|media|ck|a|auth|callback|session|default|channels?|embed)\b/gi,
        ' '
      )
      .replace(/\b\d{3,}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return `${hostWords} ${pathWords}`.trim().slice(0, 120) || rawHost;
  } catch {
    return '';
  }
}

async function tryFetchWaybackSnapshotHtml(
  targetUrl: string,
  lang: string,
  viewMode: 'desktop' | 'mobile'
): Promise<{ html: string; snapshotUrl: string } | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const metaResp = await fetch(
      `https://archive.org/wayback/available?url=${encodeURIComponent(targetUrl)}`,
      { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    clearTimeout(timer);
    if (!metaResp.ok) return null;
    const data = (await metaResp.json()) as {
      archived_snapshots?: { closest?: { available?: boolean; url?: string; status?: string } };
    };
    const closest = data?.archived_snapshots?.closest;
    if (!closest?.available || !closest.url || (closest.status && closest.status !== '200')) return null;
    const snapshotHttps = closest.url.replace(/^http:\/\//i, 'https://');
    const validated = await validateExternalUrl(snapshotHttps);
    if (!validated) return null;
    const snapRes = await safeFetchExternal(validated.toString(), 5200, lang, viewMode, { safeSearchOff: true, route: 'ipv4' });
    if (!snapRes.response.ok) return null;
    let html = await decodeResponseHtml(snapRes.response);
    if (html.length < 400) return null;
    // Strip Wayback toolbar markup for clean in-window viewing
    html = html
      .replace(/<!-- BEGIN WAYBACK TOOLBAR INSERT -->[\s\S]*?<!-- END WAYBACK TOOLBAR INSERT -->/gi, '')
      .replace(/<script[^>]*archive\.org\/_static\/js\/[^>]*><\/script>/gi, '');
    return { html, snapshotUrl: validated.toString() };
  } catch {
    return null;
  }
}

function extractQueryFromGatewayUrl(rawUrl: string, depth = 0): { query: string; domain: string; isSearchEngine: boolean } {
  if (depth > 3) return { query: '', domain: rawUrl, isSearchEngine: false };
  try {
    const u = new URL(rawUrl);
    const domain = u.hostname.replace(/^www\./, '');
    // Unwrap Google /sorry/index?continue=... or Yandex ?retpath=...
    if (/\/sorry\//i.test(u.pathname) || /\/showcaptcha/i.test(u.pathname)) {
      const inner = u.searchParams.get('continue') || u.searchParams.get('retpath') || u.searchParams.get('u');
      if (inner && /^https?:\/\//i.test(inner)) {
        return extractQueryFromGatewayUrl(inner, depth + 1);
      }
      if (inner && /^[a-zA-Z0-9_-]+/.test(inner) && /retpath/i.test(rawUrl)) {
        try {
          const decoded = Buffer.from(inner.split(',')[0], 'base64').toString('utf8');
          if (/^https?:\/\//i.test(decoded)) return extractQueryFromGatewayUrl(decoded, depth + 1);
        } catch {
          // ignore
        }
      }
    }
    const q =
      u.searchParams.get('q') ||
      u.searchParams.get('p') ||
      u.searchParams.get('text') ||
      u.searchParams.get('search') ||
      '';
    const isSearchEngine = Boolean(q) && /google\.|bing\.|brave\.|duckduckgo\.|yandex\.|ahmia\.fi|\.onion$/i.test(domain);
    return { query: q, domain, isSearchEngine };
  } catch {
    return { query: '', domain: rawUrl, isSearchEngine: false };
  }
}

function renderOnionNetworkNoticeHtml(
  rawUrl: string,
  lang: string,
  unlock: boolean,
  viewMode: 'desktop' | 'mobile',
  autoTranslateAr: boolean,
  safeSearchOff: boolean,
  route: ConnectionRouteId
): string {
  const isEn = lang === 'en';
  const dir = isEn ? 'ltr' : 'rtl';
  let host = rawUrl;
  let query = '';
  try {
    const u = new URL(rawUrl);
    host = u.hostname;
    query = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('text') || u.searchParams.get('search') || '';
  } catch {
    // ignore
  }
  const engineNameMap: Record<string, string> = {
    'torch.onion': 'Torch',
    'darksearch.onion': 'DarkSearch',
    'notevil.onion': 'Not Evil',
    'haystak.onion': 'Haystak',
    'tor66.onion': 'Tor66',
    'onionland.onion': 'OnionLandSearch',
    'index.onion': 'Onion Directory',
  };
  const displayName = engineNameMap[host.toLowerCase()] || host;
  const qEnc = encodeURIComponent(query);
  const qs = `${unlock ? '&unlock=1' : ''}&view=${viewMode}${autoTranslateAr ? '&translate=ar' : ''}${
    safeSearchOff ? '&safesearch=off' : '&safesearch=on'
  }${route !== 'auto' ? `&route=${encodeURIComponent(route)}` : ''}&lang=${encodeURIComponent(lang)}`;

  const ahmiaTarget = query ? `https://ahmia.fi/search/?q=${qEnc}` : 'https://ahmia.fi/';
  const bingTarget = query
    ? `https://www.bing.com/search?q=${qEnc}${safeSearchOff ? '&adlt=off' : ''}&mkt=${isEn ? 'en-US' : 'ar-SA'}`
    : `https://www.bing.com/${safeSearchOff ? '?adlt=off' : ''}`;
  const ddgTarget = query
    ? `https://lite.duckduckgo.com/lite/?q=${qEnc}${safeSearchOff ? '&kp=-2' : ''}`
    : `https://duckduckgo.com/${safeSearchOff ? '?kp=-2' : ''}`;

  const ahmiaHref = `/api/browse?url=${encodeURIComponent(ahmiaTarget)}${qs}`;
  const bingHref = `/api/browse?url=${encodeURIComponent(bingTarget)}${qs}`;
  const ddgHref = `/api/browse?url=${encodeURIComponent(ddgTarget)}${qs}`;

  return `<!doctype html>
<html lang="${isEn ? 'en' : 'ar'}" dir="${dir}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(displayName)} — ${isEn ? 'Tor Network Notice' : 'تنبيه شبكة Tor'}</title>
<style>
  body { margin:0; font-family:system-ui,-apple-system,"Segoe UI",sans-serif; background:#0b1120; color:#e2e8f0; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:16px; box-sizing:border-box; }
  .card { max-width:540px; width:100%; background:#0f172a; border:1px solid #334155; border-radius:20px; padding:24px; text-align:center; box-shadow:0 20px 50px rgba(0,0,0,.45); }
  .badge { display:inline-block; background:#581c87; color:#f3e8ff; border:1px solid #9333ea; padding:4px 12px; border-radius:999px; font-size:11.5px; font-weight:700; margin-bottom:12px; }
  h2 { margin:0 0 8px; font-size:19px; color:#f8fafc; }
  p { margin:0 0 14px; font-size:13px; line-height:1.75; color:#cbd5e1; }
  .box { background:#020617; border:1px solid #1e293b; border-radius:12px; padding:10px 12px; font-size:12px; color:#94a3b8; margin-bottom:18px; line-height:1.65; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
  a.btn { display:block; padding:11px 12px; border-radius:12px; text-decoration:none; font-size:13px; font-weight:700; transition:.15s; }
  .primary { background:linear-gradient(135deg,#7c3aed,#2563eb); color:#fff; grid-column:span 2; }
  .sec { background:#1e293b; color:#e2e8f0; border:1px solid #334155; }
  code { direction:ltr; display:inline-block; background:#1e293b; padding:2px 8px; border-radius:6px; color:#c084fc; font-size:11.5px; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">${isEn ? 'Tor Hidden Service (.onion)' : 'محرك شبكة Tor (.onion)'}</div>
    <h2>${escapeHtml(displayName)}</h2>
    <p>${
      isEn
        ? `<code>${escapeHtml(displayName)}</code> operates exclusively on the <strong>Tor network (.onion)</strong> and does not have an official public clearnet website. Standard web servers cannot resolve <code>.onion</code> addresses directly.`
        : `يعمل محرك <strong>${escapeHtml(displayName)}</strong> حصرياً داخل شبكة <strong>Tor (.onion)</strong> ولا يملك واجهة ويب عامة رسمية على الإنترنت العادي. تتطلب عناوين <code>.onion</code> استخدام متصفح Tor الرسمي للاتصال بها بأمان.`
    }</p>
    <div class="box">${
      isEn
        ? 'Tip: Use <strong>Ahmia</strong> below — it is the official clearnet search index for Tor onion services and works directly inside this browser.'
        : 'بديل فوري يعمل مباشرة الآن: يمكنك استخدام محرك <strong>Ahmia</strong> أدناه لأنه يمتلك بوابة رسمية على الويب العام تفهرس خدمات Tor وتعمل مباشرة داخل المتصفح.'
    }</div>
    <div class="grid">
      <a class="btn primary" href="${ahmiaHref}">${
        isEn
          ? query ? `Search "${escapeHtml(query)}" on Ahmia (Live)` : 'Open Ahmia Official Gateway (Live)'
          : query ? `ابحث عن "${escapeHtml(query)}" عبر Ahmia (مباشر)` : 'فتح بوابة Ahmia الرسمية (مباشر)'
      }</a>
      <a class="btn sec" href="${bingHref}">${isEn ? 'Search on Bing' : 'فتح عبر Bing'}</a>
      <a class="btn sec" href="${ddgHref}">${isEn ? 'Search on DuckDuckGo' : 'فتح عبر DuckDuckGo'}</a>
    </div>
  </div>
</body>
</html>`;
}

// Clean Arabic/English multi-IP unrestricted gateway renderer for blocked/CAPTCHA search engines & 403/Cloudflare sites
async function renderGatewayFallbackHtml(
  targetUrl: string,
  statusCode: number,
  originalUrl?: string,
  unlock = false,
  lang = 'auto',
  viewMode: 'desktop' | 'mobile' = 'desktop',
  autoTranslateAr = false,
  safeSearchOff = true,
  route: ConnectionRouteId = 'auto'
): Promise<string> {
  const fromOrig = originalUrl ? extractQueryFromGatewayUrl(originalUrl) : { query: '', domain: '', isSearchEngine: false };
  const fromTarget = extractQueryFromGatewayUrl(targetUrl);
  const query = fromTarget.query || fromOrig.query || '';
  const domain = fromOrig.domain || fromTarget.domain || targetUrl;
  const isSearchEngine = fromTarget.isSearchEngine || fromOrig.isSearchEngine;

  const siteCategoryLabel = classifyGatewaySiteLabel(originalUrl || targetUrl);
  const slugQuery = isSearchEngine && query ? query : buildSlugQueryFromUrl(originalUrl || targetUrl);
  const effectiveLang: 'ar' | 'en' = lang === 'en' ? 'en' : 'ar';

  let resolvedImages: SerpImageItem[] = [];
  let resolvedPages: SerpWebItem[] = [];
  let resolvedVideos: SerpVideoItem[] = [];

  const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
    Promise.race([promise.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

  const fetchBundle = async (q: string) => {
    const [bingOrganic, wikiDdg, imgPages, vidList, news, directSite] = await Promise.all([
      withTimeout(fetchBingWebResults(q, 14, effectiveLang, true), 3800, [] as SerpWebItem[]),
      withTimeout(fetchLiveWebSources(q), 3600, []),
      withTimeout(fetchBingImagesAndPages(q, 16, effectiveLang, true), 3800, { images: [] as SerpImageItem[], pages: [] as SerpWebItem[] }),
      withTimeout(fetchBingVideos(q, false, 8, effectiveLang, true), 3800, [] as SerpVideoItem[]),
      isSearchEngine && query ? withTimeout(fetchBingNewsRss(query, 4, effectiveLang), 2800, [] as SerpWebItem[]) : Promise.resolve([]),
      withTimeout(fetchDirectSiteMatch(q, effectiveLang), 3200, null as SerpWebItem | null),
    ]);
    return { bingOrganic, wikiDdg, imgPages, vidList, news, directSite };
  };

  try {
    let bundle = await fetchBundle(slugQuery);
    // If specific URL slug returned zero media/results, retry cleanly with simplified domain or first 2 meaningful words
    if (bundle.imgPages.images.length === 0 && bundle.bingOrganic.length === 0 && bundle.vidList.length === 0 && !bundle.directSite) {
      const simplerQuery = slugQuery.split(/\s+/).filter((w) => w.length > 2).slice(0, 2).join(' ') || domain.split('.')[0] || slugQuery;
      if (simplerQuery && simplerQuery !== slugQuery) {
        bundle = await fetchBundle(simplerQuery);
      }
    }
    resolvedImages = bundle.imgPages.images.slice(0, 16);
    resolvedVideos = bundle.vidList.slice(0, 8);
    const seen = new Set<string>();
    if (bundle.directSite && !seen.has(bundle.directSite.url)) {
      seen.add(bundle.directSite.url);
      resolvedPages.push(bundle.directSite);
    }
    for (const p of bundle.bingOrganic) {
      if (!seen.has(p.url)) {
        seen.add(p.url);
        resolvedPages.push(p);
      }
    }
    for (const p of bundle.imgPages.pages) {
      if (!seen.has(p.url)) {
        seen.add(p.url);
        resolvedPages.push(p);
      }
    }
    for (const w of bundle.wikiDdg) {
      if (!seen.has(w.url)) {
        seen.add(w.url);
        resolvedPages.push({ title: w.title, url: w.url, domain: w.domain, siteName: w.domain, snippet: w.snippet, source: 'web' });
      }
    }
    for (const n of bundle.news) {
      if (!seen.has(n.url)) {
        seen.add(n.url);
        resolvedPages.push(n);
      }
    }
  } catch {
    // keep graceful fallback card below
  }

  const encodedQ = encodeURIComponent(query || slugQuery || domain);
  let originHomeUrl = '';
  try {
    const parsedRetry = new URL(originalUrl || targetUrl);
    if (parsedRetry.pathname && parsedRetry.pathname !== '/' && !/search|redirect/i.test(parsedRetry.pathname)) {
      originHomeUrl = `${parsedRetry.origin}/`;
    }
  } catch {
    originHomeUrl = '';
  }
  const qsSuffix = `${unlock ? '&unlock=1' : ''}&view=${viewMode}${autoTranslateAr ? '&translate=ar' : ''}${
    safeSearchOff ? '&safesearch=off' : '&safesearch=on'
  }&dark=1${route !== 'auto' ? `&route=${encodeURIComponent(route)}` : ''}`;
  const queryIsArabic = /[\u0600-\u06FF]/.test(query || slugQuery || '');
  const bingLocale = safeSearchOff
    ? `mkt=en-GB&cc=GB&setlang=${queryIsArabic ? 'ar' : 'en'}`
    : effectiveLang === 'en'
    ? 'mkt=en-US&setlang=en&cc=US'
    : 'mkt=ar-SA&setlang=ar&cc=SA';
  const bingHref = `/api/browse?url=${encodeURIComponent(`https://www.bing.com/search?q=${encodedQ}&adlt=off&${bingLocale}`)}&unlock=1&safesearch=off&dark=1&view=${viewMode}`;
  const wikiHref = `/api/browse?url=${encodeURIComponent(`https://ar.wikipedia.org/w/index.php?search=${encodedQ}`)}&unlock=1&safesearch=off&dark=1&view=${viewMode}`;
  const originHomeHref = originHomeUrl
    ? `/api/browse?url=${encodeURIComponent(originHomeUrl)}&unlock=1&safesearch=off&dark=1&view=${viewMode}`
    : '';
  const retryTarget = originalUrl || targetUrl;
  const retryWebHref = `/api/browse?url=${encodeURIComponent(retryTarget)}&unlock=1&safesearch=off&dark=1&nocache=1&view=${viewMode}&route=ipv4${autoTranslateAr ? '&translate=ar' : ''}`;
  const safeTarget = escapeHtml(retryTarget);
  const safeDomain = escapeHtml(domain);

  if (resolvedImages.length > 0 || resolvedPages.length > 0 || resolvedVideos.length > 0) {
    const imgCards = resolvedImages.map((img) => {
      const mediaSrc = `/api/media?url=${encodeURIComponent(img.imageUrl)}&inline=1&unlock=1`;
      const thumbSrc = img.thumbUrl ? `/api/media?url=${encodeURIComponent(img.thumbUrl)}&inline=1&unlock=1` : mediaSrc;
      const dlSrc = `/api/media?url=${encodeURIComponent(img.imageUrl)}&download=1&unlock=1`;
      return `<div class="mcard">
        <a href="${mediaSrc}" target="_self"><img src="${thumbSrc}" onerror="if(this.src!=='${mediaSrc}')this.src='${mediaSrc}'" alt="${escapeHtml(img.title)}" loading="lazy"/></a>
        <div class="mmeta">
          <div class="mtitle">${escapeHtml(img.title)}</div>
          <div class="macts">
            <a href="${mediaSrc}">عرض الصورة</a>
            <a href="${dlSrc}">تنزيل</a>
          </div>
        </div>
      </div>`;
    }).join('');

    const vidCards = resolvedVideos.map((vid) => {
      const thumbSrc = vid.thumbnail ? `/api/media?url=${encodeURIComponent(vid.thumbnail)}&inline=1&unlock=1` : '';
      const browseVid = `/api/browse?url=${encodeURIComponent(vid.url)}${qsSuffix}`;
      return `<a class="vcard" href="${browseVid}">
        ${thumbSrc ? `<img src="${thumbSrc}" alt="${escapeHtml(vid.title)}" loading="lazy"/>` : ''}
        <div class="vtitle">${escapeHtml(vid.title)}</div>
        <div class="vdom">${escapeHtml(vid.domain)} ${vid.duration ? '• ' + escapeHtml(vid.duration) : ''}</div>
      </a>`;
    }).join('');

    const pageCards = resolvedPages.slice(0, 14).map((it) => {
      const proxied = `/api/browse?url=${encodeURIComponent(it.url)}${qsSuffix}`;
      return `<div class="res">
        <div class="dom">${escapeHtml(it.domain)}</div>
        <a class="rtitle" href="${proxied}">${escapeHtml(it.title)}</a>
        <div class="snip">${escapeHtml(it.snippet.slice(0, 240))}</div>
      </div>`;
    }).join('');

    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${isSearchEngine ? `${escapeHtml(query)} — بوابة البحث الحر` : `استعراض مباشر — ${safeDomain}`}</title>
<style>
  body { margin:0; font-family:system-ui,-apple-system,"Segoe UI",sans-serif; background:#0b1120; color:#e2e8f0; }
  .top { position:sticky; top:0; z-index:10; background:#0f172a; border-bottom:1px solid #1e293b; padding:12px 16px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  .brand { font-weight:800; font-size:14px; color:#38bdf8; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .badge { background:#065f46; color:#a7f3d0; padding:3px 10px; border-radius:999px; font-size:11px; font-weight:700; }
  .badge.blue { background:#0c4a6e; color:#bae6fd; }
  .bar { display:flex; gap:6px; flex-wrap:wrap; }
  a.pill { text-decoration:none; padding:6px 12px; border-radius:999px; font-size:11.5px; font-weight:700; background:#1e293b; color:#e2e8f0; border:1px solid #334155; }
  a.pill.primary { background:#059669; border-color:#10b981; color:#fff; }
  a.pill.ext { background:#0284c7; border-color:#38bdf8; color:#fff; }
  .wrap { max-width:960px; margin:0 auto; padding:14px 16px 40px; }
  .notice { background:#0f172a; border:1px solid #1e293b; border-radius:14px; padding:12px 14px; font-size:12.5px; color:#cbd5e1; margin-bottom:16px; line-height:1.7; }
  h3 { font-size:14px; color:#38bdf8; margin:18px 0 10px; }
  .mgrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:10px; }
  .mcard { background:#0f172a; border:1px solid #1e293b; border-radius:14px; overflow:hidden; display:flex; flex-direction:column; }
  .mcard img { width:100%; height:145px; object-fit:cover; display:block; background:#020617; }
  .mmeta { padding:8px; display:flex; flex-direction:column; gap:6px; }
  .mtitle { font-size:11.5px; color:#f1f5f9; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .macts { display:flex; gap:6px; }
  .macts a { flex:1; text-align:center; padding:5px 6px; border-radius:8px; background:#1e293b; color:#38bdf8; text-decoration:none; font-size:11px; font-weight:700; }
  .vgrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(210px,1fr)); gap:10px; }
  .vcard { text-decoration:none; background:#0f172a; border:1px solid #1e293b; border-radius:14px; overflow:hidden; color:#e2e8f0; display:block; }
  .vcard img { width:100%; aspect-ratio:16/9; object-fit:cover; display:block; }
  .vtitle { padding:8px 10px 2px; font-size:12.5px; font-weight:700; }
  .vdom { padding:0 10px 10px; font-size:11px; color:#94a3b8; }
  .res { padding:12px 0; border-bottom:1px solid #1e293b; }
  .dom { font-size:11.5px; color:#34d399; direction:ltr; text-align:right; margin-bottom:2px; }
  .rtitle { display:block; font-size:16px; color:#60a5fa; text-decoration:none; font-weight:700; line-height:1.4; }
  .snip { font-size:12.5px; color:#94a3b8; line-height:1.6; margin-top:4px; }
</style>
</head>
<body>
  <div class="top">
    <div class="brand">
      <span>${isSearchEngine ? `بوابة البحث الحر لـ "${escapeHtml(query)}"` : `تم تجاوز التحقق (${statusCode}) — ${safeDomain}`}</span>
      <span class="badge">${safeSearchOff ? 'البحث الآمن: متوقف 🔓' : 'الوضع القياسي'}</span>
      <span class="badge blue">نوع الموقع: ${escapeHtml(siteCategoryLabel)}</span>
    </div>
    <div class="bar">
      ${originHomeHref ? `<a class="pill primary" href="${originHomeHref}" target="_self">الصفحة الرئيسية للموقع</a>` : ''}
      <a class="pill ${originHomeHref ? '' : 'primary'}" href="${bingHref}" target="_self">بحث Bing (بدون فلتر)</a>
      <a class="pill" href="${retryWebHref}" target="_self">تبديل مسار IP</a>
      <a class="pill ext" href="${wikiHref}" target="_self">ويكيبيديا</a>
    </div>
  </div>
  <div class="wrap">
    <form class="sbox" onsubmit="var v=this.q.value.trim();if(v){var hasAr=/[\u0600-\u06FF]/.test(v);location.href='/api/browse?url='+encodeURIComponent('https://www.bing.com/search?q='+encodeURIComponent(v)+'&adlt=off&mkt=en-GB&cc=GB&setlang='+(hasAr?'ar':'en'))+'&unlock=1&safesearch=off&dark=1&view=${viewMode}';}return false;" style="display:flex;gap:8px;margin-bottom:14px;">
      <input name="q" value="${escapeHtml(query || slugQuery || '')}" placeholder="ابحث مباشرة داخل النافذة بدون قيود..." style="flex:1;padding:10px 14px;border-radius:12px;border:1px solid #334155;background:#0f172a;color:#f8fafc;font-size:13.5px;outline:none;" />
      <button type="submit" style="padding:0 18px;border-radius:12px;border:0;background:#0284c7;color:#fff;font-weight:700;font-size:13px;cursor:pointer;">بحث</button>
    </form>
    <div class="notice">
      ${
        isSearchEngine
          ? `تم تجاوز صفحة التحقق الخاصة بـ <strong>${safeDomain}</strong> تلقائياً وجلب النتائج المباشرة داخل النافذة مع إيقاف البحث الآمن (ADLT=OFF) لعرض الروابط والصور والفيديو فوراً.`
          : `فرض <strong>${safeDomain}</strong> تحقق حماية (${statusCode}). تم جلب الصفحات والصور والروابط المرتبطة مباشرة داخل النافذة للعرض والتنزيل بدون قيود.`
      }
    </div>
    ${resolvedPages.length > 0 ? `<h3>النتائج والروابط المباشرة (${resolvedPages.length})</h3>${pageCards}` : ''}
    ${resolvedImages.length > 0 ? `<h3>الصور والوسائط المستخلصة (${resolvedImages.length})</h3><div class="mgrid">${imgCards}</div>` : ''}
    ${resolvedVideos.length > 0 ? `<h3>مقاطع الفيديو المرتبطة (${resolvedVideos.length})</h3><div class="vgrid">${vidCards}</div>` : ''}
  </div>
  <script>try{window.parent.postMessage({type:'alaghalab-loaded',url:${JSON.stringify(retryTarget).replace(/</g, '\\u003c')},title:document.title},'*');}catch(e){}</script>
</body>
</html>`;
  }

  const unlockHref = `/api/browse?url=${encodeURIComponent(retryTarget)}&unlock=1&safesearch=off&nocache=1&view=${viewMode}${autoTranslateAr ? '&translate=ar' : ''}`;
  const altFirefoxHref = `/api/browse?url=${encodeURIComponent(retryTarget)}&unlock=1&safesearch=off&nocache=1&route=firefox&view=${viewMode}${autoTranslateAr ? '&translate=ar' : ''}`;

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>فتح مباشر داخل النافذة — ${safeDomain}</title>
<style>
  body { margin:0; font-family:system-ui,-apple-system,"Segoe UI",sans-serif; background:#0b1120; color:#e2e8f0; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:16px; box-sizing:border-box; }
  .card { max-width:520px; width:100%; background:#0f172a; border:1px solid #1e293b; border-radius:20px; padding:24px; text-align:center; box-shadow:0 20px 50px rgba(0,0,0,.45); }
  h2 { margin:0 0 8px; font-size:18px; color:#f8fafc; }
  p { margin:0 0 18px; font-size:13px; line-height:1.7; color:#94a3b8; }
  .badge { display:inline-block; background:#065f46; color:#a7f3d0; padding:4px 12px; border-radius:999px; font-size:11.5px; font-weight:700; margin-bottom:10px; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px; }
  a.btn { display:block; padding:11px 12px; border-radius:12px; text-decoration:none; font-size:13px; font-weight:700; transition:.15s; }
  .unlock { background:linear-gradient(135deg,#059669,#0284c7); color:#fff; grid-column:span 2; margin-bottom:4px; box-shadow:0 6px 20px rgba(2,132,199,.35); }
  .bing { background:#1e293b; color:#e2e8f0; border:1px solid #334155; }
  .wiki { background:#334155; color:#f8fafc; }
  .ext { background:#0c4a6e; color:#bae6fd; border:1px solid #0284c7; }
  code { direction:ltr; display:inline-block; background:#090d16; padding:2px 8px; border-radius:6px; color:#38bdf8; font-size:11px; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">نوع الموقع: ${escapeHtml(siteCategoryLabel)}</div>
    <h2>إعادة توجيه داخل النافذة (${statusCode})</h2>
    <p>فرض <strong style="color:#f8fafc">${safeDomain}</strong> قيوداً على الطلب الآلي.<br><code>${safeTarget}</code><br>اختر مساراً بديلاً للاستمرار داخل النافذة مباشرة بدون خروج:</p>
    <div class="grid">
      <a class="btn unlock" href="${unlockHref}" target="_self" onclick="try{window.parent.postMessage({type:'alaghalab-manual-unlock',url:${JSON.stringify(retryTarget)}},'*')}catch(e){}">✓ فتح مباشر داخل النافذة بمسار متعدد IP</a>
      ${originHomeHref ? `<a class="btn bing" href="${originHomeHref}" target="_self">الصفحة الرئيسية للموقع</a>` : `<a class="btn bing" href="${bingHref}" target="_self">فتح عبر Bing (ADLT=OFF)</a>`}
      <a class="btn wiki" href="${wikiHref}" target="_self">فتح في ويكيبيديا</a>
    </div>
    <a class="btn ext" href="${altFirefoxHref}" target="_self">تبديل الهوية والمسار (Firefox) داخل النافذة</a>
  </div>
  <script>try{window.parent.postMessage({type:'alaghalab-loaded',url:${JSON.stringify(retryTarget).replace(/</g, '\\u003c')},title:document.title},'*');}catch(e){}</script>
</body>
</html>`;
}

function getRequestProxyOrigin(req: express.Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  return host ? `${proto}://${host}`.replace(/\/+$/, '') : '';
}

function parseSafeRefOrigin(rawRef: unknown): string {
  if (typeof rawRef !== 'string' || !rawRef.trim()) return '';
  try {
    const u = new URL(rawRef.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return `${u.origin}/`;
    }
  } catch {
    // ignore invalid ref
  }
  return '';
}

// Fast SSRF-safe CSS Stylesheet Proxy (/api/asset?url=...&ref=...) so proxied websites keep crisp layout inside iframes
app.get('/api/asset', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).send('Missing url');
  }
  const refOrigin = parseSafeRefOrigin(req.query.ref);
  const assetProxyOrigin = getRequestProxyOrigin(req);
  const refQs = refOrigin ? `&ref=${encodeURIComponent(refOrigin.replace(/\/$/, ''))}` : '';
  const dohProvider: DohProviderId =
    typeof req.query.doh === 'string'
      ? normalizeDohProvider(req.query.doh)
      : vpnSession.connected
      ? vpnSession.dohProvider
      : 'system';
  const cacheKey = `${rawUrl}|${refOrigin}|${assetProxyOrigin}|${dohProvider}`;
  try {
    const cached = cssAssetCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(200).send(cached.css);
    }

    let currentUrl = unwrapKnownRedirectUrl(rawUrl);
    let response: (Response | NodeHttpResponse) | null = null;
    let finalUrl = currentUrl;
    let boundDohIp: string | null = null;

    for (let hop = 0; hop < 4; hop++) {
      const validatedTarget = await resolveValidatedExternalTarget(currentUrl, dohProvider);
      if (!validatedTarget) return res.status(403).send('');
      const validated = validatedTarget.url;
      boundDohIp = dohProvider !== 'system' && validatedTarget.dohInfo?.ip ? validatedTarget.dohInfo.ip : null;
      finalUrl = validated.toString();
      const effectiveReferer = refOrigin || `${validated.origin}/`;

      const baseHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/css,*/*;q=0.1',
        'Accept-Language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: effectiveReferer,
      };

      if (boundDohIp) {
        try {
          response = await nodeHttpFetch(finalUrl, {
            family: net.isIPv6(boundDohIp) ? 6 : 4,
            timeoutMs: 8000,
            headers: baseHeaders,
            resolvedIp: boundDohIp,
          });
        } catch {
          response = null;
        }
      }
      if (!response) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          response = await fetch(finalUrl, { redirect: 'manual', signal: controller.signal, headers: baseHeaders });
        } catch {
          response = null;
        } finally {
          clearTimeout(timer);
        }
      }

      if (!response || response.status === 403 || response.status === 406 || response.status === 429) {
        const altStrategies: Array<{ ua: string; referer?: string }> = [
          {
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
            referer: effectiveReferer,
          },
          {
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
            referer: `${validated.origin}/`,
          },
          {
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
          },
        ];
        for (const strat of altStrategies) {
          try {
            const altHeaders: Record<string, string> = {
              'User-Agent': strat.ua,
              Accept: 'text/css,*/*;q=0.1',
              'Accept-Language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
            };
            if (strat.referer) altHeaders.Referer = strat.referer;
            const alt = await nodeHttpFetch(finalUrl, {
              family: 4,
              timeoutMs: 8000,
              headers: altHeaders,
              resolvedIp: boundDohIp,
            });
            if (alt.ok || (alt.status >= 300 && alt.status < 400)) {
              response = alt;
              break;
            }
          } catch {
            // try next strategy
          }
        }
      }

      if (!response) break;
      const loc = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && loc) {
        currentUrl = new URL(loc, finalUrl).toString();
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      return res.status(response?.status || 502).type('text/css').send('');
    }

    let css = new TextDecoder('utf-8', { fatal: false }).decode(await response.arrayBuffer());
    try {
      recordVpnTunnelActivity(new URL(finalUrl).hostname, boundDohIp, undefined, Buffer.byteLength(css, 'utf8'));
    } catch {
      // ignore
    }
    // Strip Firefox-only @-moz-document anti-clone warning rule that confuses parsers/validators
    css = css.replace(/@-moz-document[\s\S]*?\}\s*\}/gi, '');
    // Rewrite url(...) assets inside CSS: resolve relative URLs and route images/fonts through absolute /api/media
    css = css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (full, _quote, ref) => {
      const trimmed = String(ref || '').trim();
      if (!trimmed || /^(data:|blob:|#)/i.test(trimmed) || trimmed.includes('/api/media?')) return full;
      try {
        const abs = new URL(trimmed, finalUrl).toString();
        if (!/^https?:\/\//i.test(abs)) return full;
        if (assetProxyOrigin && /\.(png|jpe?g|webp|avif|gif|svg|ico|bmp|woff2?|ttf|otf|eot)(\?|$|#)/i.test(abs)) {
          return `url("${assetProxyOrigin}/api/media?url=${encodeURIComponent(abs)}&inline=1&unlock=1${refQs}")`;
        }
        return `url("${abs}")`;
      } catch {
        return full;
      }
    });

    const contentType = 'text/css; charset=utf-8';
    if (css.length < 1_000_000) {
      cssAssetCache.set(cacheKey, { css, contentType }, 600_000);
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).send(css);
  } catch {
    return res.status(502).type('text/css').send('');
  }
});

// Rewrite HLS .m3u8 manifest playlists so relative variants & .ts/.m4s segments route via CORS-free /api/media
function rewriteM3u8Manifest(
  manifestText: string,
  baseUrl: string,
  proxyOrigin: string,
  refQs: string
): string {
  const buildSegProxy = (rawRef: string): string => {
    try {
      const abs = new URL(rawRef.trim(), baseUrl).toString();
      if (!/^https?:\/\//i.test(abs)) return rawRef;
      return `${proxyOrigin}/api/media?url=${encodeURIComponent(abs)}&inline=1&unlock=1${refQs}`;
    } catch {
      return rawRef;
    }
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI=(["'])([^"']+)\1/gi, (_m, q, uriVal) => `URI=${q}${buildSegProxy(uriVal)}${q}`);
      }
      return buildSegProxy(trimmed);
    })
    .join('\n');
}

let cachedHlsVendorJs: string | null = null;
app.get('/api/vendor/hls.js', async (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  if (cachedHlsVendorJs) {
    return res.status(200).send(cachedHlsVendorJs);
  }
  const cdnUrls = [
    'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.17/hls.min.js',
  ];
  for (const url of cdnUrls) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (r.ok) {
        const js = await r.text();
        if (js.length > 50_000) {
          cachedHlsVendorJs = js;
          return res.status(200).send(js);
        }
      }
    } catch {
      // try next mirror
    }
  }
  return res.status(502).send('/* hls.js unavailable */');
});

const XHR_ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const XHR_SAFE_FORWARD_HEADERS = new Set([
  'accept',
  'content-type',
  'authorization',
  'x-csrf-token',
  'x-xsrf-token',
  'x-requested-with',
  'x-api-key',
  'x-client-version',
  'x-app-version',
  'x-device-id',
  'range',
  'if-none-match',
  'if-modified-since',
]);

function resolveAllowedXhrCorsOrigin(req: express.Request): string | null {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const proxyOrigin = getRequestProxyOrigin(req);
  if (!origin) return proxyOrigin || null;
  if (NATIVE_APP_ORIGINS.has(origin) || (proxyOrigin && origin === proxyOrigin)) {
    return origin;
  }
  try {
    const parsed = new URL(origin);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname === 'localhost') {
      return origin;
    }
  } catch {
    // invalid origin
  }
  return null;
}

app.options('/api/xhr', (req, res) => {
  const allowedOrigin = resolveAllowedXhrCorsOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-CSRF-Token, X-XSRF-Token, X-Requested-With, X-Api-Key, X-Client-Version, X-App-Version, X-Device-Id, Accept, Range'
  );
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, X-Final-Url');
  return res.status(204).end();
});

// Transparent SSRF-safe XHR/Fetch proxy for in-page video players, modals & web apps (/api/xhr?url=...&ref=...)
app.all(
  '/api/xhr',
  express.text({ type: ['text/*', 'application/xml', 'application/csp-report'], limit: '5mb' }),
  express.raw({ type: ['application/octet-stream', 'multipart/form-data'], limit: '5mb' }),
  async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) return res.status(400).send('Missing url');

    const reqMethod = String(req.method || 'GET').toUpperCase();
    if (!XHR_ALLOWED_METHODS.has(reqMethod)) {
      return res.status(405).send('Method Not Allowed');
    }

    const refOrigin = parseSafeRefOrigin(req.query.ref);
    const xhrProxyOrigin = getRequestProxyOrigin(req);
    const refQs = refOrigin ? `&ref=${encodeURIComponent(refOrigin.replace(/\/$/, ''))}` : '';
    const activeRegion = vpnSession.connected ? vpnSession.region : 'auto';
    const dohProvider: DohProviderId =
      typeof req.query.doh === 'string'
        ? normalizeDohProvider(req.query.doh)
        : vpnSession.connected
        ? vpnSession.dohProvider
        : 'system';

    const allowedOrigin = resolveAllowedXhrCorsOrigin(req);
    if (req.headers.origin && !allowedOrigin) {
      return res.status(403).send('CORS origin not allowed');
    }
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Type, X-Final-Url');
    }

    try {
      let currentUrl = applySafeSearchOffToUrl(unwrapKnownRedirectUrl(rawUrl), true, activeRegion);
      let currentMethod = reqMethod;

      const safeForwardedHeaders: Record<string, string> = {};
      for (const [rawKey, rawVal] of Object.entries(req.headers)) {
        const lowerKey = rawKey.toLowerCase();
        const isSafe =
          XHR_SAFE_FORWARD_HEADERS.has(lowerKey) ||
          ((lowerKey.startsWith('x-client-') || lowerKey.startsWith('x-app-')) && lowerKey.length <= 40);
        if (!isSafe) continue;
        const valStr = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal || '');
        const cleanVal = valStr.replace(/[\r\n]+/g, ' ').trim();
        if (cleanVal && cleanVal.length <= 4096) {
          safeForwardedHeaders[lowerKey] = cleanVal;
        }
      }

      let currentBody: string | Buffer | undefined;
      if (currentMethod === 'POST' || currentMethod === 'PUT' || currentMethod === 'PATCH' || currentMethod === 'DELETE') {
        if (Buffer.isBuffer(req.body)) {
          if (req.body.byteLength > 5 * 1024 * 1024) return res.status(413).send('Payload too large');
          currentBody = req.body;
        } else if (typeof req.body === 'string') {
          if (Buffer.byteLength(req.body, 'utf8') > 5 * 1024 * 1024) return res.status(413).send('Payload too large');
          currentBody = req.body;
        } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          const reqCt = String(req.headers['content-type'] || '').toLowerCase();
          if (reqCt.includes('application/x-www-form-urlencoded')) {
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
              if (Array.isArray(v)) {
                for (const item of v) params.append(k, String(item));
              } else if (v !== undefined && v !== null) {
                params.append(k, String(v));
              }
            }
            currentBody = params.toString();
          } else {
            currentBody = JSON.stringify(req.body);
            if (!safeForwardedHeaders['content-type']) {
              safeForwardedHeaders['content-type'] = 'application/json';
            }
          }
        }
      }

      const xhrCookieJar = new Map<string, Map<string, string>>();
      let finalValidated: URL | null = null;
      let boundDohIp: string | null = null;
      let r: NodeHttpResponse | null = null;
      let initialHost = '';

      for (let hop = 0; hop < 4; hop++) {
        const validatedTarget = await resolveValidatedExternalTarget(currentUrl, dohProvider);
        if (!validatedTarget) return res.status(403).send('Blocked private/invalid URL');
        const validated = validatedTarget.url;
        if (hop === 0) initialHost = validated.hostname;
        finalValidated = validated;
        boundDohIp = dohProvider !== 'system' && validatedTarget.dohInfo?.ip ? validatedTarget.dohInfo.ip : null;

        const headers: Record<string, string> = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: safeForwardedHeaders.accept || '*/*',
          Referer: refOrigin || `${validated.origin}/`,
        };
        if (refOrigin) headers.Origin = refOrigin.replace(/\/$/, '');

        for (const [hk, hv] of Object.entries(safeForwardedHeaders)) {
          if (hk === 'authorization' && validated.hostname !== initialHost) continue;
          if (hk === 'accept') continue;
          headers[hk] = hv;
        }

        const xhrBaseCookie = buildUnrestrictedCookies(validated.hostname, true, true, activeRegion);
        const xhrCookieHeader = getCookieHeaderFromJar(xhrCookieJar, validated.hostname, xhrBaseCookie, PERSISTENT_HOST_COOKIES);
        if (xhrCookieHeader) {
          headers.Cookie = xhrCookieHeader;
        }

        try {
          r = await nodeHttpFetch(validated.toString(), {
            method: currentMethod,
            headers,
            body: currentBody,
            timeoutMs: 12000,
            resolvedIp: boundDohIp,
          });
        } catch (err) {
          if (boundDohIp) {
            r = await nodeHttpFetch(validated.toString(), {
              method: currentMethod,
              headers,
              body: currentBody,
              timeoutMs: 12000,
            });
          } else {
            throw err;
          }
        }
        storeCookiesInJar(xhrCookieJar, validated.hostname, r.rawSetCookies, PERSISTENT_HOST_COOKIES);

        const loc = r.headers.get('location');
        if (r.status >= 300 && r.status < 400 && loc) {
          const nextUrl = new URL(loc, validated.toString()).toString();
          if (r.status === 303 || ((r.status === 301 || r.status === 302) && currentMethod !== 'GET' && currentMethod !== 'HEAD')) {
            currentMethod = 'GET';
            currentBody = undefined;
            delete safeForwardedHeaders['content-type'];
          }
          currentUrl = nextUrl;
          continue;
        }
        break;
      }

      if (!r || !finalValidated) {
        return res.status(502).send('Upstream request failed');
      }

      const ct = r.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', ct);
      res.setHeader('X-Final-Url', finalValidated.toString());

      const buf = Buffer.from(await r.arrayBuffer());
      recordVpnTunnelActivity(finalValidated.hostname, boundDohIp, undefined, buf.byteLength);
      const looksLikeM3u8 =
        /\.m3u8(\?|$|#)/i.test(finalValidated.toString()) ||
        /mpegurl/i.test(ct) ||
        buf.slice(0, 12).toString('utf8').startsWith('#EXTM3U');

      if (looksLikeM3u8) {
        const text = buf.toString('utf8');
        const rewritten = rewriteM3u8Manifest(text, finalValidated.toString(), xhrProxyOrigin, refQs);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        return res.status(r.status).send(rewritten);
      }
      return res.status(r.status).send(buf);
    } catch (err: any) {
      const info = getCleanErrorInfo(err);
      return res.status(info.status).send(info.message);
    }
  }
);

app.options('/api/media', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  return res.status(204).end();
});

// Fast SSRF-safe Media, Image, Video (HTTP Range + HLS .m3u8 rewriting), Audio, and Document Proxy (/api/media?url=...&inline=1&download=1&unlock=1&ref=...)
app.get('/api/media', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  const isDownload = req.query.download === '1';
  const isInline = req.query.inline === '1';
  const refOrigin = parseSafeRefOrigin(req.query.ref);
  const mediaProxyOrigin = getRequestProxyOrigin(req);
  const refQs = refOrigin ? `&ref=${encodeURIComponent(refOrigin.replace(/\/$/, ''))}` : '';
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
  const dohProvider: DohProviderId =
    typeof req.query.doh === 'string'
      ? normalizeDohProvider(req.query.doh)
      : vpnSession.connected
      ? vpnSession.dohProvider
      : 'system';

  try {
    let currentUrl = unwrapKnownRedirectUrl(rawUrl);
    const cacheKey = `${currentUrl}|${mediaProxyOrigin}|${refQs}`;
    if (!rangeHeader && !isDownload) {
      const cached = mediaAssetCache.get(cacheKey);
      if (cached) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Cache-Control', 'public, max-age=180');
        res.setHeader('X-Cache', 'HIT');
        if (isInline) res.setHeader('Content-Disposition', 'inline');
        return res.status(200).send(cached.buf);
      }
    }

    let response: (Response | NodeHttpResponse) | null = null;
    let finalUrl = currentUrl;
    let boundDohIp: string | null = null;

    for (let hop = 0; hop < 5; hop++) {
      currentUrl = unwrapKnownRedirectUrl(currentUrl);
      const validatedTarget = await resolveValidatedExternalTarget(currentUrl, dohProvider);
      if (!validatedTarget) {
        return res.status(403).send('Blocked private/invalid URL');
      }
      const validated = validatedTarget.url;
      boundDohIp = dohProvider !== 'system' && validatedTarget.dohInfo?.ip ? validatedTarget.dohInfo.ip : null;
      finalUrl = validated.toString();
      const effectiveReferer = refOrigin || `${validated.origin}/`;

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,video/*,audio/*,application/vnd.apple.mpegurl,application/pdf,*/*;q=0.8',
        'Accept-Language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: effectiveReferer,
      };
      if (rangeHeader) {
        headers.Range = rangeHeader;
      }

      if (boundDohIp) {
        try {
          response = await nodeHttpFetch(finalUrl, {
            family: net.isIPv6(boundDohIp) ? 6 : 4,
            timeoutMs: 14000,
            headers,
            resolvedIp: boundDohIp,
          });
        } catch {
          response = null;
        }
      }
      if (!response) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);
        try {
          response = await fetch(finalUrl, {
            redirect: 'manual',
            signal: controller.signal,
            headers,
          });
        } catch {
          response = null;
        } finally {
          clearTimeout(timer);
        }
      }

      if (!response || response.status === 403 || response.status === 404 || response.status === 406 || response.status === 429) {
        const fallbackStrategies: Array<{ family: 4 | 6; ua: string; referer?: string }> = [
          {
            family: 4,
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
            referer: effectiveReferer,
          },
          {
            family: 4,
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            referer: 'https://www.bing.com/',
          },
          {
            family: 4,
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
            referer: effectiveReferer,
          },
          {
            family: 4,
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
          },
        ];
        for (const strat of fallbackStrategies) {
          try {
            const altHeaders: Record<string, string> = {
              'User-Agent': strat.ua,
              Accept: 'image/avif,image/webp,image/apng,video/*,audio/*,application/vnd.apple.mpegurl,application/pdf,*/*;q=0.8',
              'Accept-Language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
            };
            if (strat.referer) altHeaders.Referer = strat.referer;
            if (rangeHeader) altHeaders.Range = rangeHeader;
            const altResp = await nodeHttpFetch(finalUrl, {
              family: strat.family,
              timeoutMs: 12000,
              headers: altHeaders,
              resolvedIp: boundDohIp,
            });
            if (altResp.ok || altResp.status === 206 || (altResp.status >= 300 && altResp.status < 400)) {
              response = altResp;
              break;
            }
          } catch {
            // try next strategy
          }
        }
      }

      if (!response) break;

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        currentUrl = new URL(location, finalUrl).toString();
        continue;
      }
      break;
    }

    if (!response || (!response.ok && response.status !== 206)) {
      return res.status(response?.status || 502).send('Unable to fetch remote media');
    }

    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.removeHeader('Cross-Origin-Resource-Policy');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=180');

    const isM3u8Url = /\.m3u8(\?|$|#)/i.test(finalUrl) || /mpegurl/i.test(contentType);
    if (isM3u8Url && !isDownload && !rangeHeader) {
      const m3u8Buf = Buffer.from(await response.arrayBuffer());
      const m3u8Text = m3u8Buf.toString('utf8');
      if (m3u8Text.trimStart().startsWith('#EXTM3U')) {
        const refForSegments = `&ref=${encodeURIComponent(new URL(finalUrl).origin)}`;
        const rewrittenM3u8 = rewriteM3u8Manifest(m3u8Text, finalUrl, mediaProxyOrigin, refForSegments);
        const outBuf = Buffer.from(rewrittenM3u8, 'utf8');
        const m3u8Ct = 'application/vnd.apple.mpegurl; charset=utf-8';
        res.setHeader('Content-Type', m3u8Ct);
        mediaAssetCache.set(cacheKey, { buf: outBuf, contentType: m3u8Ct }, 60_000);
        return res.status(200).send(outBuf);
      }
      return res.status(response.status).send(m3u8Buf);
    }

    const acceptRanges = response.headers.get('accept-ranges');
    const contentRange = response.headers.get('content-range');
    const contentLength = response.headers.get('content-length');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    if (contentLength) res.setHeader('Content-Length', contentLength);

    if (isDownload) {
      const safeFileName = (finalUrl.split('/').pop()?.split('?')[0] || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    } else if (isInline) {
      res.setHeader('Content-Disposition', 'inline');
    }

    // Stream video/audio chunks or large files cleanly without buffering entire 100MB payload in RAM
    if (rangeHeader || (contentLength && Number(contentLength) > 3 * 1024 * 1024) || contentType.startsWith('video/') || contentType.startsWith('audio/')) {
      res.status(response.status);
      if ('body' in response && response.body) {
        const reader = response.body.getReader();
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              res.end();
              break;
            }
            if (!res.destroyed) res.write(Buffer.from(value));
            else {
              await reader.cancel().catch(() => {});
              break;
            }
          }
        };
        await pump();
        return;
      }
    }

    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > 40 * 1024 * 1024) {
      return res.status(413).send('Media file exceeds 40MB limit');
    }
    try {
      recordVpnTunnelActivity(new URL(finalUrl).hostname, boundDohIp, undefined, buf.byteLength);
    } catch {
      // ignore
    }
    if (!rangeHeader && !isDownload && buf.byteLength <= 2 * 1024 * 1024 && !contentType.toLowerCase().includes('text/html')) {
      mediaAssetCache.set(cacheKey, { buf, contentType }, 180_000);
    }
    return res.status(response.status).send(buf);
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/media] url=${rawUrl.slice(0, 70)} status=${info.status} ${info.message}`);
    return res.status(info.status).send('Media proxy error');
  }
});

// Record host cookie approval & optional consent cookies so approved sites stay unlocked without repeat prompts
app.post('/api/cookies/approve', (req, res) => {
  const rawHost = typeof req.body?.host === 'string' ? req.body.host.trim() : '';
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  let host = normalizeCookieHost(rawHost);
  if (!host && rawUrl) {
    try {
      host = normalizeCookieHost(new URL(rawUrl).hostname);
    } catch {
      host = '';
    }
  }
  if (!isValidHostnameInput(host)) {
    return res.status(400).json({ ok: false, error: 'Invalid host' });
  }
  const extraCookies =
    req.body?.cookies && typeof req.body.cookies === 'object' && !Array.isArray(req.body.cookies)
      ? (req.body.cookies as Record<string, string>)
      : undefined;
  approveHostCookies(host, extraCookies);
  return res.json({ ok: true, host });
});

// Server-side Web Engine Proxy Gateway (/api/browse?url=...&lang=ar|en|auto&unlock=1&view=desktop|mobile&translate=ar&safesearch=off|on&route=auto|ipv4|ipv6|firefox|safari)
app.all('/api/browse', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const lang = typeof req.query.lang === 'string' ? req.query.lang.trim() : 'auto';
  const unlock = req.query.unlock !== '0';
  const safeSearchOff = req.query.safesearch !== 'on';
  const rawRoute = typeof req.query.route === 'string' ? req.query.route : 'auto';
  const route: ConnectionRouteId =
    rawRoute === 'ipv4' || rawRoute === 'ipv6' || rawRoute === 'firefox' || rawRoute === 'safari' ? rawRoute : 'auto';
  const vpnActive = req.query.vpn !== '0';
  const dohProvider: DohProviderId = vpnActive
    ? typeof req.query.doh === 'string'
      ? normalizeDohProvider(req.query.doh)
      : vpnSession.connected
      ? vpnSession.dohProvider
      : 'auto'
    : 'system';
  const rawRegion = typeof req.query.region === 'string' ? req.query.region.trim().toLowerCase() : vpnSession.region || 'auto';
  const regionProfile = REGION_PROFILE_MAP.get(rawRegion) || REGION_PROFILES[0];
  const effectiveLang = vpnActive && regionProfile.id !== 'auto' ? regionProfile.acceptLang : lang;
  const viewMode: 'desktop' | 'mobile' = req.query.view === 'mobile' ? 'mobile' : 'desktop';
  const autoTranslateAr = req.query.translate === 'ar';
  const darkMode = req.query.dark !== '0';
  const isPost = req.method === 'POST';
  const skipCache = req.query.nocache === '1' || isPost;
  const explicitlyApproved = req.query.approved === '1' || req.query.cookieConsent === 'auto';
  if (!rawUrl) {
    return res.status(400).send('Missing url parameter');
  }

  try {
    let targetUrl = applySafeSearchOffToUrl(
      unwrapKnownRedirectUrl(rawUrl),
      safeSearchOff,
      vpnActive ? regionProfile.id : 'auto'
    );
    let parsedHost = '';
    try {
      parsedHost = new URL(targetUrl).hostname.toLowerCase();
      if (explicitlyApproved && parsedHost) {
        approveHostCookies(parsedHost);
      }
      if (parsedHost === 'onion' || parsedHost.endsWith('.onion')) {
        res.removeHeader('X-Frame-Options');
        res.removeHeader('Content-Security-Policy');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res
          .status(200)
          .send(renderOnionNetworkNoticeHtml(targetUrl, lang, unlock, viewMode, autoTranslateAr, safeSearchOff, route));
      }
    } catch {
      // let downstream validation handle malformed URLs
    }
    const autoAcceptCookies = explicitlyApproved || (parsedHost ? isHostCookieApproved(parsedHost) : true);
    const cacheKey = `${targetUrl}::${effectiveLang}::${viewMode}::${unlock ? 'u' : 's'}::${safeSearchOff ? 'ss0' : 'ss1'}::${route}::${dohProvider}::${regionProfile.id}::${autoTranslateAr ? 'tr' : 'raw'}::${darkMode ? 'd1' : 'd0'}`;
    if (!skipCache) {
      const cached = browseHtmlCache.get(cacheKey);
      if (cached) {
        res.removeHeader('X-Frame-Options');
        res.removeHeader('Content-Security-Policy');
        res.removeHeader('Cross-Origin-Resource-Policy');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Cache', 'HIT');
        res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=300');
        res.setHeader('X-Alaghalab-DoH', dohProvider);
        return res.status(cached.status).send(cached.html);
      }
    }

    // Run encrypted DoH resolution in parallel with upstream fetch so it never adds blocking latency
    const dohPromise: Promise<{ ip: string; serverId: string; serverNameAr: string; countryAr: string } | null> =
      vpnActive && dohProvider !== 'system' && parsedHost && !net.isIP(parsedHost)
        ? resolveViaDoH(parsedHost, dohProvider).catch(() => null)
        : Promise.resolve(null);

    let forwardBody: string | undefined;
    let forwardContentType: string | undefined;
    if (isPost && req.body && typeof req.body === 'object') {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          for (const item of v) params.append(k, String(item ?? ''));
        } else if (v !== undefined && v !== null) {
          params.append(k, String(v));
        }
      }
      forwardBody = params.toString();
      forwardContentType = 'application/x-www-form-urlencoded';
    } else if (isPost && typeof req.body === 'string') {
      forwardBody = req.body;
      forwardContentType = req.headers['content-type'] || 'application/x-www-form-urlencoded';
    }

    let result: { response: NodeHttpResponse; finalUrl: string };
    const effectiveDohParam: DohProviderId = vpnActive ? dohProvider : 'system';
    const effectiveRegionParam: string = vpnActive ? regionProfile.id : 'auto';
    try {
      result = await safeFetchExternal(targetUrl, 6500, effectiveLang, viewMode, {
        safeSearchOff,
        route,
        autoAcceptCookies,
        method: isPost ? 'POST' : 'GET',
        body: forwardBody,
        contentType: forwardContentType,
        doh: effectiveDohParam,
        region: effectiveRegionParam,
      });
    } catch (firstErr) {
      // Automatic multi-route unblock failover when tunnel mode is active
      if (!vpnActive || isPost) throw firstErr;
      const altRoute: ConnectionRouteId = route === 'ipv4' ? 'ipv6' : route === 'firefox' ? 'safari' : 'firefox';
      result = await safeFetchExternal(targetUrl, 6000, effectiveLang, viewMode, {
        safeSearchOff,
        route: altRoute,
        autoAcceptCookies,
        doh: effectiveDohParam,
        region: effectiveRegionParam,
      });
    }
    const isRetryableOriginStatus = (code: number) =>
      code === 403 ||
      code === 406 ||
      code === 429 ||
      code === 451 ||
      code === 502 ||
      code === 503 ||
      code === 504 ||
      (code >= 520 && code <= 526);

    if (!isPost && isRetryableOriginStatus(result.response.status)) {
      const altRoutes: Array<{ r: ConnectionRouteId; vm: 'desktop' | 'mobile' }> = [
        { r: route === 'firefox' ? 'safari' : route === 'safari' ? 'auto' : 'firefox', vm: viewMode },
        { r: route === 'safari' ? 'firefox' : 'safari', vm: viewMode === 'desktop' ? 'mobile' : 'desktop' },
      ];
      for (const alt of altRoutes) {
        try {
          const retryResult = await safeFetchExternal(targetUrl, 6000, effectiveLang, alt.vm, {
            safeSearchOff,
            route: alt.r,
            autoAcceptCookies,
            doh: effectiveDohParam,
            region: effectiveRegionParam,
          });
          if (retryResult.response.status < 400 || retryResult.response.status < result.response.status) {
            result = retryResult;
            if (!isRetryableOriginStatus(result.response.status)) break;
          }
        } catch {
          // keep best response so far
        }
      }
    }
    const resolvedDoh = await Promise.race([
      dohPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 150)),
    ]);
    res.setHeader('X-Alaghalab-DoH', resolvedDoh?.serverId || dohProvider);
    if (resolvedDoh) {
      res.setHeader('X-Alaghalab-DoH-Resolved', '1');
    }

    // Strip all framing/isolation headers so websites render cleanly inside the embedded browser window
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.removeHeader('Content-Security-Policy-Report-Only');
    res.removeHeader('Cross-Origin-Opener-Policy');
    res.removeHeader('Cross-Origin-Embedder-Policy');
    res.removeHeader('Cross-Origin-Resource-Policy');
    res.setHeader('Referrer-Policy', 'no-referrer');

    let contentType = result.response.headers.get('content-type') || 'text/html; charset=utf-8';

    // Catch immediate redirect to Google /sorry/ or Yandex /showcaptcha before serving broken captcha
    if (/google\.[^/]+\/sorry\/|yandex\.[^/]+\/showcaptcha/i.test(result.finalUrl)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res
        .status(200)
        .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
    }

    // Direct Image / Video / Audio / PDF viewer when user navigates to a direct media/document URL
    const directViewerHtml = renderDirectMediaOrDocViewer(result.finalUrl, contentType, lang, unlock);
    if (directViewerHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(directViewerHtml);
    }

    // Smart RSS / Atom / XML feed parser: render structured interactive article cards instead of raw XML
    const ctLower = contentType.toLowerCase();
    const looksLikeFeedUrl =
      /\/rss(\/|$|\?)|\/feed(\/|$|\?)|\.(rss|xml|atom)(\?|$)|[?&](format|output|alt)=(rss|atom|xml)\b/i.test(result.finalUrl);
    if (
      looksLikeFeedUrl ||
      ctLower.includes('rss+xml') ||
      ctLower.includes('atom+xml') ||
      ctLower.includes('application/xml') ||
      ctLower.includes('text/xml')
    ) {
      const xmlText = await decodeResponseHtml(result.response);
      if (/<(rss|feed|rdf:rdf|channel|entry)\b/i.test(xmlText.slice(0, 3000))) {
        const renderedFeed = renderInteractiveRssHtmlServer(xmlText, result.finalUrl, lang);
        if (renderedFeed) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'public, max-age=180');
          return res.status(200).send(renderedFeed);
        }
      }
      if (!ctLower.includes('text/html') && !ctLower.includes('application/xhtml+xml')) {
        res.setHeader('Content-Type', contentType);
        return res.status(result.response.status).send(xmlText);
      }
    }

    // If a search request (e.g. ahmia.fi/search/?q=...) got redirected back to homepage discarding the query, render live unrestricted results immediately
    const origExtracted = extractQueryFromGatewayUrl(targetUrl);
    if (origExtracted.isSearchEngine && origExtracted.query) {
      try {
        const finalParsed = new URL(result.finalUrl);
        if (finalParsed.pathname === '/' && !finalParsed.searchParams.get('q') && !finalParsed.searchParams.get('text')) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res
            .status(200)
            .send(
              await renderGatewayFallbackHtml(targetUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route)
            );
        }
      } catch {
        // ignore
      }
    }

    // Recover gracefully from HTTP 404 / 410 dead links (show homepage button + related live links/media instead of dead error screen)
    if (result.response.status === 404 || result.response.status === 410) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res
        .status(200)
        .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
    }

    const isRestrictedStatus =
      result.response.status === 403 ||
      result.response.status === 406 ||
      result.response.status === 429 ||
      result.response.status === 202 ||
      result.response.status === 451 ||
      result.response.status === 502 ||
      result.response.status === 503 ||
      result.response.status === 504 ||
      (result.response.status >= 520 && result.response.status <= 526);

    if (isRestrictedStatus && contentType.includes('text/html')) {
      const snap = await tryFetchWaybackSnapshotHtml(targetUrl, lang, viewMode);
      if (snap) {
        const proxyOrigin = getRequestProxyOrigin(req);
        const rewrittenSnap = rewriteHtmlForGateway(snap.html, snap.snapshotUrl, unlock, viewMode, autoTranslateAr, safeSearchOff, route, darkMode, dohProvider, regionProfile.id, proxyOrigin);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Alaghalab-Archive', '1');
        return res.status(200).send(rewrittenSnap);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res
        .status(200)
        .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
    }

    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      let html = await decodeResponseHtml(result.response);

      // Detect Bing regional Strict SafeSearch or zero-result MENA suppression (b_no / "لا توجد نتائج لـ") and automatically recover with unfiltered results
      const hasBingQueryParam = (() => {
        try {
          const bu = new URL(result.finalUrl);
          return bu.hostname.toLowerCase().endsWith('bing.com') && Boolean((bu.searchParams.get('q') || '').trim());
        } catch {
          return false;
        }
      })();
      const hasBingOrganicContent = (body: string, checkUrl: string): boolean => {
        if (/bing\.com\/images\/search/i.test(checkUrl)) {
          return /class="[^"]*\biusc\b|m="\{/i.test(body);
        }
        if (/bing\.com\/videos\/search/i.test(checkUrl)) {
          return /vrhm="/i.test(body);
        }
        return /<li[^>]*class="[^"]*\bb_algo\b|<li[^>]+data-bm="[^"]*"[\s\S]*?<h2[^>]*>[\s\S]*?<a/i.test(body);
      };
      const isBingStrictOrSuppressedWall =
        /bing\.com/i.test(result.finalUrl) &&
        (/البحث الآمن الصارم في Bing|requires the strict Bing SafeSearch|strict Bing SafeSearch setting/i.test(html) ||
          (hasBingQueryParam &&
            (/class="[^"]*\bb_no\b/i.test(html) ||
              /لا توجد نتائج لـ|There are no results for/i.test(html) ||
              !hasBingOrganicContent(html, result.finalUrl))));
      if (isBingStrictOrSuppressedWall && safeSearchOff) {
        let recoveredBing = false;
        const bingQueryVal = (() => {
          try {
            return new URL(result.finalUrl).searchParams.get('q') || '';
          } catch {
            return '';
          }
        })();
        const recoverySetLang = /[\u0600-\u06FF]/.test(bingQueryVal) ? 'ar' : 'en';
        const recoveryMarkets: Array<{ mkt: string; cc: string; route: ConnectionRouteId; vm: 'desktop' | 'mobile'; reg: string }> = [
          { mkt: 'en-GB', cc: 'GB', route: 'safari', vm: 'mobile', reg: 'gb' },
          { mkt: 'en-US', cc: 'US', route: 'firefox', vm: 'desktop', reg: 'us' },
        ];
        for (const rec of recoveryMarkets) {
          try {
            const uRetry = new URL(result.finalUrl);
            uRetry.searchParams.set('adlt', 'off');
            uRetry.searchParams.set('mkt', rec.mkt);
            uRetry.searchParams.set('cc', rec.cc);
            uRetry.searchParams.set('setlang', recoverySetLang);
            const unfiltRes = await safeFetchExternal(uRetry.toString(), 6000, 'en-GB,en;q=0.95', rec.vm, {
              safeSearchOff: true,
              route: rec.route,
              autoAcceptCookies,
              doh: effectiveDohParam,
              region: rec.reg,
            });
            const unfiltHtml = await decodeResponseHtml(unfiltRes.response);
            const stillBlocked =
              /البحث الآمن الصارم في Bing|requires the strict Bing SafeSearch|strict Bing SafeSearch setting/i.test(unfiltHtml) ||
              (hasBingQueryParam &&
                (/class="[^"]*\bb_no\b/i.test(unfiltHtml) ||
                  /لا توجد نتائج لـ|There are no results for/i.test(unfiltHtml) ||
                  !hasBingOrganicContent(unfiltHtml, unfiltRes.finalUrl)));
            if (unfiltRes.response.ok && !stillBlocked) {
              result = unfiltRes;
              html = unfiltHtml;
              recoveredBing = true;
              break;
            }
          } catch {
            // try next recovery market
          }
        }
        if (!recoveredBing) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res
            .status(200)
            .send(await renderGatewayFallbackHtml(result.finalUrl, 200, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
        }
      }

      const isCloudflareHostErr =
        /cf-error-details|Error code 52[0-6]|Web server is returning an unknown error/i.test(html);
      if (isCloudflareHostErr || isAntiBotChallengeHtml(result.response.status, html, result.finalUrl)) {
        const snap = await tryFetchWaybackSnapshotHtml(result.finalUrl || targetUrl, lang, viewMode);
        if (snap) {
          const proxyOrigin = getRequestProxyOrigin(req);
          const rewrittenSnap = rewriteHtmlForGateway(snap.html, snap.snapshotUrl, unlock, viewMode, autoTranslateAr, safeSearchOff, route, darkMode, dohProvider, regionProfile.id, proxyOrigin);
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('X-Alaghalab-Archive', '1');
          return res.status(200).send(rewrittenSnap);
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res
          .status(200)
          .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
      }

      // Server-side follow of Bing /ck/a JS redirects or tiny <meta http-equiv="refresh"> interstitials
      for (let step = 0; step < 2; step++) {
        const nextUrl = extractInterstitialRedirectUrl(html, result.finalUrl);
        if (!nextUrl || nextUrl === result.finalUrl) break;
        const nextResult = await safeFetchExternal(nextUrl, 10000, effectiveLang, viewMode, {
          safeSearchOff,
          route,
          autoAcceptCookies,
          doh: effectiveDohParam,
          region: effectiveRegionParam,
        });
        result = nextResult;
        contentType = result.response.headers.get('content-type') || 'text/html; charset=utf-8';
        if (/google\.[^/]+\/sorry\/|yandex\.[^/]+\/showcaptcha/i.test(result.finalUrl)) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res
            .status(200)
            .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
        }
        const nestedViewer = renderDirectMediaOrDocViewer(result.finalUrl, contentType, lang, unlock);
        if (nestedViewer) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.status(200).send(nestedViewer);
        }
        if (
          (result.response.status === 403 ||
            result.response.status === 406 ||
            result.response.status === 429 ||
            result.response.status === 202 ||
            result.response.status === 451 ||
            result.response.status === 502 ||
            result.response.status === 503 ||
            result.response.status === 504 ||
            (result.response.status >= 520 && result.response.status <= 526)) &&
          contentType.includes('text/html')
        ) {
          const snap = await tryFetchWaybackSnapshotHtml(result.finalUrl || targetUrl, lang, viewMode);
          if (snap) {
            const proxyOrigin = getRequestProxyOrigin(req);
            const rewrittenSnap = rewriteHtmlForGateway(snap.html, snap.snapshotUrl, unlock, viewMode, autoTranslateAr, safeSearchOff, route, darkMode, dohProvider, regionProfile.id, proxyOrigin);
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('X-Alaghalab-Archive', '1');
            return res.status(200).send(rewrittenSnap);
          }
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res
            .status(200)
            .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
        }
        if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
          html = await decodeResponseHtml(result.response);
          if (isAntiBotChallengeHtml(result.response.status, html, result.finalUrl)) {
            const snap = await tryFetchWaybackSnapshotHtml(result.finalUrl || targetUrl, lang, viewMode);
            if (snap) {
              const proxyOrigin = getRequestProxyOrigin(req);
              const rewrittenSnap = rewriteHtmlForGateway(snap.html, snap.snapshotUrl, unlock, viewMode, autoTranslateAr, safeSearchOff, route, darkMode, dohProvider, regionProfile.id, proxyOrigin);
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.setHeader('X-Alaghalab-Archive', '1');
              return res.status(200).send(rewrittenSnap);
            }
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res
              .status(200)
              .send(await renderGatewayFallbackHtml(result.finalUrl, result.response.status, targetUrl, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
          }
        } else {
          break;
        }
      }

      if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        const proxyOrigin = getRequestProxyOrigin(req);
        const rewritten = rewriteHtmlForGateway(html, result.finalUrl, unlock, viewMode, autoTranslateAr, safeSearchOff, route, darkMode, dohProvider, regionProfile.id, proxyOrigin, autoAcceptCookies);
        const outStatus = result.response.status === 200 || unlock ? 200 : result.response.status;
        if (!isPost && outStatus === 200 && rewritten.length < 1_500_000) {
          browseHtmlCache.set(cacheKey, { html: rewritten, finalUrl: result.finalUrl, status: 200 }, 600_000);
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Cache', 'MISS');
        return res.status(outStatus).send(rewritten);
      }
    }

    // Stream/forward non-HTML assets (CSS/images/JSON/text documents) safely with a 12 MB cap
    const arrayBuffer = await result.response.arrayBuffer();
    if (arrayBuffer.byteLength > 12 * 1024 * 1024) {
      return res.status(413).send('Resource too large for embedded gateway');
    }
    res.setHeader('Content-Type', contentType);
    return res.status(result.response.status).send(Buffer.from(arrayBuffer));
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/browse] url=${rawUrl.slice(0, 80)} status=${info.status} ${info.message}`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res
      .status(200)
      .send(await renderGatewayFallbackHtml(rawUrl, info.status, undefined, unlock, lang, viewMode, autoTranslateAr, safeSearchOff, route));
  }
});

// Server-side Smart RSS/Atom XML parser & interactive HTML renderer (used by /api/browse)
function renderInteractiveRssHtmlServer(rawXml: string, feedUrl: string, lang: string): string | null {
  const isEn = lang === 'en';
  const decodeXmlText = (val: string) =>
    stripHtml(
      decodeHtmlEntities(
        (val || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      )
    );
  const feedTitle =
    decodeXmlText(rawXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 120) ||
    extractDomain(feedUrl) ||
    feedUrl;
  const items: Array<{ title: string; url: string; source: string; date: string; summary: string }> = [];
  const seen = new Set<string>();
  const blockRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(rawXml)) !== null && items.length < 60) {
    const block = m[2];
    const titleRaw = decodeXmlText(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
    const linkText = decodeHtmlEntities(
      (block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    ).trim();
    const linkHref = decodeHtmlEntities(block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || '').trim();
    const link = /^https?:\/\//i.test(linkText) ? linkText : /^https?:\/\//i.test(linkHref) ? linkHref : '';
    if (!link || seen.has(link)) continue;
    seen.add(link);
    const sourceText =
      decodeXmlText(block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '') ||
      extractDomain(link) ||
      'web';
    const cleanTitle =
      sourceText && titleRaw.endsWith(` - ${sourceText}`)
        ? titleRaw.slice(0, -(` - ${sourceText}`).length).trim()
        : titleRaw || link;
    const pubRaw = decodeXmlText(
      block.match(/<(?:pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/i)?.[1] || ''
    );
    const parsedTs = pubRaw ? Date.parse(pubRaw) : NaN;
    const dateStr = Number.isFinite(parsedTs)
      ? new Date(parsedTs).toLocaleString(isEn ? 'en-US' : 'ar', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
    const summaryRaw = decodeXmlText(
      block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i)?.[1] || ''
    ).slice(0, 220);
    items.push({
      title: cleanTitle,
      url: link,
      source: sourceText,
      date: dateStr,
      summary: summaryRaw && summaryRaw !== cleanTitle ? summaryRaw : '',
    });
  }
  if (items.length === 0) return null;

  const cardsHtml = items
    .map(
      (it) => `<article class="card" data-url="${escapeHtml(it.url)}" data-title="${escapeHtml(it.title)}">
  <div class="meta">
    <span class="src">${escapeHtml(it.source)}</span>
    ${it.date ? `<span class="dt">${escapeHtml(it.date)}</span>` : ''}
  </div>
  <h2>${escapeHtml(it.title)}</h2>
  ${it.summary ? `<p>${escapeHtml(it.summary)}</p>` : ''}
  <div class="actions">
    <button type="button" class="btn-read">${isEn ? 'Read in app' : 'اقرأ داخل التطبيق'}</button>
  </div>
</article>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="${isEn ? 'en' : 'ar'}" dir="${isEn ? 'ltr' : 'rtl'}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(feedTitle)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #F8FAFC; color: #0F172A; }
  header { position: sticky; top: 0; z-index: 10; background: #FFFFFF; border-bottom: 1px solid #E2E8F0; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  header h1 { margin: 0; font-size: 16px; font-weight: 800; color: #0F172A; }
  header span { font-size: 12px; font-weight: 700; color: #2563EB; background: #EFF6FF; padding: 4px 10px; border-radius: 999px; white-space: nowrap; }
  main { max-width: 860px; margin: 0 auto; padding: 14px; display: grid; gap: 10px; }
  .card { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 14px; cursor: pointer; transition: border-color .15s, box-shadow .15s; }
  .card:hover { border-color: #93C5FD; box-shadow: 0 4px 14px rgba(15,23,42,.06); }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 11px; }
  .src { font-weight: 700; color: #2563EB; background: #EFF6FF; padding: 2px 8px; border-radius: 999px; }
  .dt { color: #64748B; }
  .card h2 { margin: 0 0 6px; font-size: 15px; line-height: 1.5; color: #0F172A; }
  .card p { margin: 0 0 10px; font-size: 13px; line-height: 1.6; color: #475569; }
  .actions { display: flex; justify-content: flex-start; }
  .btn-read { border: 0; border-radius: 999px; background: #2563EB; color: #FFFFFF; font-size: 12px; font-weight: 700; padding: 7px 14px; cursor: pointer; }
  .btn-read:hover { background: #1D4ED8; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(feedTitle)}</h1>
    <span>${items.length} ${isEn ? 'articles' : 'مقال'}</span>
  </header>
  <main>${cardsHtml}</main>
  <script>
    document.addEventListener('click', function(e) {
      var card = e.target && e.target.closest ? e.target.closest('.card') : null;
      if (!card) return;
      var url = card.getAttribute('data-url') || '';
      var title = card.getAttribute('data-title') || '';
      if (!/^https?:\\/\\//i.test(url)) return;
      try {
        window.parent.postMessage({ type: 'webnova-hybrid-nav', url: url, title: title }, '*');
      } catch (err) {
        window.location.href = '/api/browse?url=' + encodeURIComponent(url);
      }
    });
  </script>
</body>
</html>`;
}

// Fast SSRF-safe HTML & RSS/XML fetcher for Hybrid In-App Web Viewer (srcDoc rendering & Smart RSS parser)
const hybridHtmlCache = new Map<string, { data: { html: string; finalUrl: string; title: string; contentType: string; isFeed: boolean }; expiresAt: number }>();

app.get('/api/hybrid-html', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const lang = typeof req.query.lang === 'string' ? req.query.lang.trim() : 'auto';
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return res.status(400).json({ error: 'رابط غير صالح' });
  }
  const cached = hybridHtmlCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('X-Cache', 'HIT');
    res.setHeader('Cache-Control', 'public, max-age=180');
    return res.json(cached.data);
  }
  try {
    const { response, finalUrl } = await safeFetchExternal(rawUrl, 4500, lang);
    if (!response.ok) {
      return res.status(response.status).json({ error: `HTTP ${response.status}` });
    }
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    const isHtmlType = !ct || ct.includes('text/html') || ct.includes('application/xhtml+xml');
    const isXmlType =
      ct.includes('rss+xml') ||
      ct.includes('atom+xml') ||
      ct.includes('application/xml') ||
      ct.includes('text/xml') ||
      /\/rss(\/|$|\?)|\/feed(\/|$|\?)|\.(rss|xml|atom)(\?|$)/i.test(finalUrl);
    if (!isHtmlType && !isXmlType) {
      return res.status(415).json({ error: 'Not HTML or XML feed' });
    }
    const html = await decodeResponseHtml(response);
    if (!html || html.length > 2_000_000) {
      return res.status(413).json({ error: 'Page too large' });
    }
    const isFeed = isXmlType && /<(rss|feed|rdf:rdf|channel|entry)\b/i.test(html.slice(0, 3000));
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = stripHtml(decodeHtmlEntities((titleMatch?.[1] || finalUrl).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))).slice(0, 120);
    const data = { html, finalUrl, title, contentType: ct, isFeed };
    if (hybridHtmlCache.size >= 60) {
      const oldest = hybridHtmlCache.keys().next().value;
      if (oldest) hybridHtmlCache.delete(oldest);
    }
    hybridHtmlCache.set(rawUrl, { data, expiresAt: Date.now() + 300_000 });
    res.setHeader('Cache-Control', 'public, max-age=180');
    return res.json(data);
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    return res.status(info.status || 502).json({ error: info.message });
  }
});

// Article Reader Mode Extractor (/api/reader?url=...&lang=ar|en|auto) with fast caching, images, charset & direction detection
const readerExtractCache = new Map<string, { data: any; expiresAt: number }>();

app.get('/api/reader', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const lang = typeof req.query.lang === 'string' ? req.query.lang.trim() : 'auto';
  if (!rawUrl) {
    return res.status(400).json({ error: 'الرابط مطلوب' });
  }
  const cacheKey = `${rawUrl}::${lang}`;
  const cached = readerExtractCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader('X-Cache', 'HIT');
    res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=300');
    return res.json(cached.data);
  }
  try {
    const { response, finalUrl } = await safeFetchExternal(rawUrl, 5000, lang);
    if (!response.ok) {
      return res.status(response.status).json({ error: `تعذر تحميل الصفحة (${response.status})` });
    }
    const html = await decodeResponseHtml(response);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = stripHtml(decodeHtmlEntities(titleMatch?.[1] || finalUrl));

    const descMatch =
      html.match(/<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([^"']{10,400})["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']{10,400})["'][^>]+(?:name=["']description["']|property=["']og:description["'])/i);
    const description = descMatch?.[1] ? stripHtml(decodeHtmlEntities(descMatch[1])) : '';

    // Extract primary article images (og:image + <img> inside main/article)
    const imageUrls: string[] = [];
    const seenImgs = new Set<string>();
    const pushImg = (src?: string) => {
      if (!src) return;
      const trimmed = decodeHtmlEntities(src).trim();
      if (!trimmed || trimmed.startsWith('data:') || /logo|icon|avatar|pixel|sprite|1x1/i.test(trimmed)) return;
      try {
        const abs = new URL(trimmed, finalUrl).toString();
        if (!/^https?:\/\//i.test(abs) || seenImgs.has(abs)) return;
        seenImgs.add(abs);
        imageUrls.push(abs);
      } catch {
        // ignore invalid image URL
      }
    };
    const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
    pushImg(ogImg);

    // Focus on <article> or <main> when available, preserving readable paragraph line breaks
    const mainBlock =
      html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
      html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
      html;

    const imgRegex = /<img[^>]+(?:src|data-src)=["']([^"']+)["']/gi;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(mainBlock)) !== null && imageUrls.length < 8) {
      pushImg(imgMatch[1]);
    }

    const cleanedHtml = mainBlock
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
      .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
      .replace(/<header[\s\S]*?<\/header>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n\n')
      .replace(/<br\s*\/?>/gi, '\n');

    const text = decodeHtmlEntities(cleanedHtml.replace(/<[^>]*>/g, ' '))
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 12000);

    const dir = detectTextDirection(`${title} ${text.slice(0, 600)}`);
    const payload = {
      title,
      url: finalUrl,
      description,
      images: imageUrls,
      text: text || description,
      dir,
      lang: dir === 'rtl' ? 'ar' : 'en',
    };
    if (readerExtractCache.size > 120) {
      const oldestKey = readerExtractCache.keys().next().value;
      if (oldestKey) readerExtractCache.delete(oldestKey);
    }
    readerExtractCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 180_000 });
    res.setHeader('Cache-Control', 'public, max-age=180, stale-while-revalidate=300');
    res.json(payload);
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/reader] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'تعذر استخراج وضع القراءة' });
  }
});

// Extract a concise error status & message without dumping giant SDK objects (e.g. data$: { httpMeta })
function getCleanErrorInfo(error: any): { status: number; message: string } {
  const rawMessage = String(error?.message || error || 'حدث خطأ غير متوقع');
  const status =
    Number(error?.status || error?.statusCode) ||
    (rawMessage.includes('429') ? 429 : rawMessage.includes('404') ? 404 : rawMessage.includes('403') ? 403 : 500);
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: rawMessage.split('\n')[0].slice(0, 300),
  };
}

// Strip HTML tags and common entities from search snippets safely
function stripHtml(input: string): string {
  return String(input || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

interface LiveSearchItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

// Safe fetch wrapper with tight timeout & optional abort signal
async function fetchJsonWithTimeout(url: string, timeoutMs = 2600): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AlaghalabBrowser/1.0 (+https://alaghalab.internal)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function resolveWithTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

// Real live web search aggregator (Arabic Wikipedia + English Wikipedia + DuckDuckGo Instant Answer + HN Algolia)
async function fetchLiveWebSources(query: string): Promise<LiveSearchItem[]> {
  const encoded = encodeURIComponent(query);
  const hasArabic = /[\u0600-\u06FF]/.test(query);
  const [arWiki, ddg, enWiki, hn] = await Promise.all([
    fetchJsonWithTimeout(
      `https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encoded}&utf8=&format=json&srlimit=4`,
      2000
    ),
    fetchJsonWithTimeout(
      `https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1&skip_disambig=1`,
      1900
    ),
    !hasArabic
      ? fetchJsonWithTimeout(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encoded}&utf8=&format=json&srlimit=3`,
          2000
        )
      : Promise.resolve(null),
    !hasArabic
      ? fetchJsonWithTimeout(
          `https://hn.algolia.com/api/v1/search?query=${encoded}&hitsPerPage=3`,
          1900
        )
      : Promise.resolve(null),
  ]);

  const seen = new Set<string>();
  const results: LiveSearchItem[] = [];

  const pushItem = (title: string, url: string, snippet: string) => {
    if (!url || !url.startsWith('http') || seen.has(url)) return;
    seen.add(url);
    let domain = '';
    try {
      domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      domain = '';
    }
    results.push({
      title: stripHtml(title) || domain || url,
      url,
      domain,
      snippet: stripHtml(snippet).slice(0, 260),
    });
  };

  // 1. DuckDuckGo Instant Answer (official summary & URL)
  if (ddg?.AbstractURL && ddg?.AbstractText) {
    pushItem(ddg.Heading || query, ddg.AbstractURL, ddg.AbstractText);
  }
  if (Array.isArray(ddg?.RelatedTopics)) {
    for (const topic of ddg.RelatedTopics.slice(0, 3)) {
      if (topic?.FirstURL && topic?.Text) {
        pushItem(topic.Text.split(' - ')[0] || query, topic.FirstURL, topic.Text);
      }
    }
  }

  // 2. Arabic Wikipedia results
  if (Array.isArray(arWiki?.query?.search)) {
    for (const item of arWiki.query.search) {
      const title = String(item.title || '');
      const url = `https://ar.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
      pushItem(`${title} — ويكيبيديا`, url, item.snippet || '');
    }
  }

  // 3. English Wikipedia results
  if (Array.isArray(enWiki?.query?.search)) {
    for (const item of enWiki.query.search) {
      const title = String(item.title || '');
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
      pushItem(`${title} — Wikipedia`, url, item.snippet || '');
    }
  }

  // 4. Hacker News live tech discussions & articles
  if (Array.isArray(hn?.hits)) {
    for (const hit of hn.hits) {
      if (hit?.url && hit?.title) {
        pushItem(hit.title, hit.url, `مناقشة وتغطية تقنية حديثة على ${hit.url}`);
      }
    }
  }

  return results.slice(0, 10);
}

// Build a clean fallback summary directly from real retrieved sources if AI synthesis is unavailable
function buildDirectSourcesSummary(query: string, sources: LiveSearchItem[]): string {
  if (sources.length === 0) {
    return `لم يتم العثور على نتائج مباشرة مطابقة لعبارة "${query}". يمكنك فتح البحث مباشرة على Google للاطلاع على أحدث النتائج.`;
  }
  const lines = [`أبرز النتائج المباشرة من الويب حول **${query}**:`];
  for (const src of sources.slice(0, 5)) {
    lines.push(`- **${src.title}** (${src.domain})${src.snippet ? `: ${src.snippet}` : ''}`);
  }
  return lines.join('\n');
}

// Decode common HTML & XML entities safely
function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function formatArabicRelativeDate(dateStr?: string): string | undefined {
  if (!dateStr) return undefined;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString('ar-SA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function extractYouTubeId(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const shortsMatch = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,})/);
      if (shortsMatch) return shortsMatch[1];
    }
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.replace('/', '').split('/')[0];
      if (id) return id;
    }
  } catch {
    // ignore
  }
  return undefined;
}

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 2600,
  userAgent = DESKTOP_CHROME_UA,
  extraHeaders?: Record<string, string>
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        'Accept-Language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
        ...(extraHeaders || {}),
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface SerpWebItem {
  title: string;
  url: string;
  domain: string;
  siteName: string;
  snippet: string;
  date?: string;
  publishedDate?: string;
  timestamp?: number;
  source?: string;
  engine?: 'google' | 'bing' | 'brave' | 'duckduckgo' | 'wikipedia' | 'yandex';
  engineLabel?: string;
  thumbnail?: string;
  isVideo?: boolean;
  videoDuration?: string;
  videoUrl?: string;
  author?: string;
  points?: number;
  commentsCount?: number;
}

interface SerpImageItem {
  title: string;
  imageUrl: string;
  sourceUrl: string;
  domain: string;
  thumbUrl?: string;
}

interface SerpVideoItem {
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

async function fetchSuggestQueries(query: string, lang: 'ar' | 'en' = 'ar'): Promise<string[]> {
  const cacheKey = query.trim().toLowerCase();
  const cached = suggestResponseCache.get(cacheKey);
  if (cached) {
    return cached.filter((s) => s.trim().toLowerCase() !== cacheKey).slice(0, 6);
  }
  const data = await fetchJsonWithTimeout(
    `https://suggestqueries.google.com/complete/search?client=firefox&hl=${lang}&q=${encodeURIComponent(query)}`,
    1600
  );
  if (!Array.isArray(data?.[1])) return [];
  const list = data[1]
    .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, 8);
  if (list.length > 0) {
    suggestResponseCache.set(cacheKey, list, 10 * 60 * 1000);
  }
  return list.filter((item) => item.trim().toLowerCase() !== cacheKey).slice(0, 6);
}

// Safely probe whether a single-word brand or dotted domain query resolves to a live public website
async function fetchDirectSiteMatch(query: string, lang: 'ar' | 'en' = 'ar'): Promise<SerpWebItem | null> {
  const trimmed = query.trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!trimmed || /\s/.test(trimmed) || trimmed.length < 3 || trimmed.length > 60) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(trimmed)) return null;
  // Only run full HTTP probe for explicit dotted domains or short brand names
  if (!trimmed.includes('.') && trimmed.length > 20) return null;

  const candidateHost = trimmed.includes('.') ? trimmed : `${trimmed}.com`;
  const candidateUrl = `https://${candidateHost}/`;
  try {
    const validated = await validateExternalUrl(candidateUrl);
    if (!validated) return null;
    const { response, finalUrl } = await safeFetchExternal(validated.toString(), 1600, lang, 'desktop', {
      safeSearchOff: true,
      route: 'ipv4',
    });
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (response.status < 200 || response.status >= 400 || !ct.includes('text/html')) return null;
    const html = await decodeResponseHtml(response);
    const title = stripHtml(decodeHtmlEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || ''));
    const desc = stripHtml(
      decodeHtmlEntities(
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1] ||
          html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          ''
      )
    );
    const domain = extractDomain(finalUrl);
    return {
      title: title || domain,
      url: finalUrl,
      domain,
      siteName: domain,
      snippet:
        desc ||
        (lang === 'en'
          ? `Verified live official website (${domain}) — open directly inside the browser window.`
          : `الموقع الرسمي المباشر (${domain}) — متاح للفتح الفوري داخل النافذة.`),
      source: 'direct',
    };
  } catch {
    return null;
  }
}

const AR_MONTHS: Record<string, number> = {
  يناير: 0,
  فبراير: 1,
  مارس: 2,
  أبريل: 3,
  ابريل: 3,
  مايو: 4,
  يونيو: 5,
  يوليو: 6,
  أغسطس: 7,
  اغسطس: 7,
  سبتمبر: 8,
  أكتوبر: 9,
  اكتوبر: 9,
  نوفمبر: 10,
  ديسمبر: 11,
};

function parseRecencyScore(dateStr?: string, snippet?: string, explicitTs?: number): number {
  if (typeof explicitTs === 'number' && Number.isFinite(explicitTs) && explicitTs > 0) {
    return explicitTs;
  }
  const now = Date.now();
  const maxAllowed = now + 86_400_000;
  if (dateStr) {
    const t = Date.parse(dateStr);
    if (!isNaN(t) && t > 0 && t <= maxAllowed) return t;
  }
  const combined = `${dateStr || ''} ${snippet || ''}`.trim();
  const text = combined.toLowerCase();

  // Arabic month pattern e.g. "28 ديسمبر 2026"
  const arMonthMatch = combined.match(/(\d{1,2})\s+(يناير|فبراير|مارس|[أا]بريل|مايو|يونيو|يوليو|[أا]غسطس|سبتمبر|[أا]كتوبر|نوفمبر|ديسمبر)\s+(\d{4})/);
  if (arMonthMatch) {
    const day = parseInt(arMonthMatch[1], 10);
    const month = AR_MONTHS[arMonthMatch[2]];
    const year = parseInt(arMonthMatch[3], 10);
    if (month !== undefined && day >= 1 && day <= 31 && year >= 2000) {
      const ts = new Date(year, month, day, 12, 0, 0).getTime();
      if (ts <= maxAllowed) return ts;
    }
  }

  if (/الآن|just now|\bnow\b/.test(text)) return now - 30_000;

  const secMatch = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:ثانية|ثوان|ثواني)|(\d+)\s*(?:s|sec|secs|second|seconds)\s*ago/);
  if (secMatch) {
    const secs = parseInt(secMatch[1] || secMatch[2], 10) || 10;
    return now - secs * 1000;
  }

  const minMatch = text.match(/(?:قبل|منذ)\s*(\d+)\s*(?:دقيقة|دقائق)|(\d+)\s*(?:m|min|mins|minute|minutes)\s*ago/);
  if (minMatch) {
    const mins = parseInt(minMatch[1] || minMatch[2], 10) || 1;
    return now - mins * 60 * 1000;
  }
  if (/منذ\s*دقيقة|قبل\s*دقيقة/.test(text)) return now - 60_000;

  const hourMatch = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:ساعة|ساعات|ساعتين)|(\d+)\s*(?:h|hr|hrs|hour|hours)\s*ago/);
  if (hourMatch) {
    const rawH = hourMatch[1] || hourMatch[2];
    const hrs = rawH ? parseInt(rawH, 10) : /ساعتين/.test(text) ? 2 : 1;
    return now - hrs * 3600 * 1000;
  }

  if (/^اليوم\b|\btoday\b/.test(text)) return now - 4 * 3600 * 1000;

  const dayMatch = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:يوم|أيام|يومان|يومين)|(\d+)\s*(?:d|day|days)\s*ago|yesterday|أمس/);
  if (dayMatch) {
    const rawD = dayMatch[1] || dayMatch[2];
    const days = rawD ? parseInt(rawD, 10) : /يومان|يومين/.test(text) ? 2 : 1;
    return now - days * 86400 * 1000;
  }
  const weekMatch = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:أسبوع|أسابيع|أسبوعين)|(\d+)\s*(?:w|wk|wks|week|weeks)\s*ago/);
  if (weekMatch) {
    const rawW = weekMatch[1] || weekMatch[2];
    const weeks = rawW ? parseInt(rawW, 10) : /أسبوعين/.test(text) ? 2 : 1;
    return now - weeks * 7 * 86400 * 1000;
  }
  const monthMatch = text.match(/(?:قبل|منذ)\s*(\d+)?\s*(?:شهر|أشهر|شهران|شهرين)|(\d+)\s*(?:mo|month|months)\s*ago/);
  if (monthMatch) {
    const rawMo = monthMatch[1] || monthMatch[2];
    const months = rawMo ? parseInt(rawMo, 10) : /شهران|شهرين/.test(text) ? 2 : 1;
    return now - months * 30 * 86400 * 1000;
  }

  const yearMatch = text.match(/\b(202[0-7]|201\d)\b/);
  if (yearMatch) {
    const yr = parseInt(yearMatch[1], 10);
    const ts = Date.parse(`${yr}-06-01`);
    return ts <= maxAllowed ? ts : now - 30 * 86400 * 1000;
  }
  return 0;
}

function formatPublishedDisplay(ts: number, lang: 'ar' | 'en', fallback?: string): string | undefined {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return fallback;
  const now = Date.now();
  const diffMs = Math.max(0, now - ts);
  const diffMins = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMs / 3_600_000);
  const d = new Date(ts);
  const timeStr = d.toLocaleTimeString(lang === 'en' ? 'en-US' : 'ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (diffMins < 2) return lang === 'en' ? 'Just now' : 'الآن';
  if (diffMins < 60) return lang === 'en' ? `${diffMins}m ago` : `منذ ${diffMins} دقيقة`;
  if (diffHours < 6) {
    return lang === 'en' ? `${diffHours}h ago · ${timeStr}` : `منذ ${diffHours} ساعات · ${timeStr}`;
  }
  const nowDate = new Date(now);
  const isSameDay =
    d.getFullYear() === nowDate.getFullYear() &&
    d.getMonth() === nowDate.getMonth() &&
    d.getDate() === nowDate.getDate();
  if (isSameDay) {
    return lang === 'en' ? `Today · ${timeStr}` : `اليوم - ${timeStr}`;
  }
  if (diffHours < 48) {
    return lang === 'en' ? `Yesterday · ${timeStr}` : `أمس - ${timeStr}`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 6) {
    return lang === 'en' ? `${diffDays}d ago` : `منذ ${diffDays} أيام`;
  }
  const datePart = d.toLocaleDateString(lang === 'en' ? 'en-US' : 'ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return `${datePart} · ${timeStr}`;
}

function isUsableThumbUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const u = rawUrl.trim();
  if (!/^https?:\/\//i.test(u)) return undefined;
  if (/\b(1x1|spacer|pixel|blank|transparent|favicon\.ico)\b/i.test(u)) return undefined;
  if (u.includes('bing.com/sa/simg/Flag')) return undefined;
  return u;
}

function extractInlineImageFromHtml(block: string, baseUrl?: string): string | undefined {
  const imgMatches = block.matchAll(/<img\b[^>]+(?:data-src|src)=["']([^"']+)["'][^>]*>/gi);
  for (const m of imgMatches) {
    let candidate = decodeHtmlEntities(m[1] || '').trim();
    if (!candidate || candidate.startsWith('data:')) continue;
    if (candidate.startsWith('//')) candidate = `https:${candidate}`;
    if (baseUrl && !/^https?:\/\//i.test(candidate)) {
      try {
        candidate = new URL(candidate, baseUrl).toString();
      } catch {
        continue;
      }
    }
    const clean = isUsableThumbUrl(candidate);
    if (clean) return clean;
  }
  return undefined;
}

function parseBingOrganicBlocks(html: string, limit: number, lang: 'ar' | 'en'): SerpWebItem[] {
  let blocks = html.split(/<li[^>]*class="[^"]*\bb_algo\b/g).slice(1);
  if (blocks.length === 0) {
    blocks = html.split(/<li[^>]*data-bm="[^"]*"[^>]*>/g).slice(1);
  }
  const results: SerpWebItem[] = [];
  const seen = new Set<string>();
  for (const rawBlock of blocks) {
    const block = rawBlock.split(/<\/li>\s*(?=<li|<\/ol>)/i)[0] || rawBlock.slice(0, 5000);
    const rawHref =
      block.match(/<h2[^>]*>[\s\S]*?href="([^"]+)"/i)?.[1] ||
      block.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="[^"]*\btil\b/i)?.[1];
    if (!rawHref) continue;
    const realUrl = unwrapKnownRedirectUrl(decodeHtmlEntities(rawHref));
    if (!realUrl || !/^https?:\/\//i.test(realUrl) || seen.has(realUrl)) continue;
    if (/^https?:\/\/(?:www\.)?bing\.com\/(?:aclick|ck\/a\?[^"]*u=aHR0cHM6Ly93d3cuYmluZy5jb20)/i.test(realUrl)) continue;
    seen.add(realUrl);
    const title = stripHtml(decodeHtmlEntities(block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || ''));
    const snipRaw =
      block.match(/<div class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ||
      block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] ||
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ||
      '';
    const dateMatch =
      block.match(/<span[^>]*class="[^"]*news_dt[^"]*"[^>]*>([\s\S]*?)<\/span>/i) ||
      block.match(/<time[^>]*datetime="([^"]+)"/i) ||
      snipRaw.match(/^([A-Za-z]{3}\s+\d{1,2},\s+\d{4}|\d{1,2}\s+[A-Za-z]{3}\s+\d{4}|(?:قبل|منذ)\s+[^\s·—\-]+(?:\s+[^\s·—\-]+)?|\d+\s+(?:days?|hours?|mins?|minutes?|weeks?|months?)\s+ago)/i);
    const rawDateText = dateMatch ? stripHtml(decodeHtmlEntities(dateMatch[1] || '')).trim() : undefined;
    const snippet = stripHtml(decodeHtmlEntities(snipRaw));
    const ts = parseRecencyScore(rawDateText, snippet);
    const domain = extractDomain(realUrl);
    const ytId = extractYouTubeId(realUrl);
    const inlineThumb = extractInlineImageFromHtml(block, realUrl) || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);
    const isVid = Boolean(ytId || /(?:vimeo\.com|dailymotion\.com|tiktok\.com)/i.test(domain));

    results.push({
      title: title || domain,
      url: realUrl,
      domain,
      siteName: domain,
      snippet:
        snippet ||
        (lang === 'en'
          ? `Direct live result from ${domain}.`
          : `نتيجة ويب مباشرة من ${domain}.`),
      date: formatPublishedDisplay(ts, lang, rawDateText),
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      thumbnail: inlineThumb,
      isVideo: isVid || undefined,
      videoUrl: isVid ? realUrl : undefined,
      source: 'web',
      engine: 'bing',
      engineLabel: 'Bing',
    });
    if (results.length >= limit) break;
  }
  return results;
}

async function fetchBingWebResults(
  query: string,
  limit = 16,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true,
  timeSort = 'all',
  page = 1
): Promise<SerpWebItem[]> {
  // When SafeSearch is OFF, use unfiltered global markets (en-GB / en-US) while keeping setlang=ar for Arabic queries
  const queryHasArabic = /[\u0600-\u06FF]/.test(query);
  const primaryMkt = lang === 'en' ? 'en-US' : safeSearchOff ? 'en-GB' : queryHasArabic ? 'ar-SA' : 'en-GB';
  const primaryCc = lang === 'en' ? '&cc=US' : safeSearchOff ? '&cc=GB' : queryHasArabic ? '' : '&cc=GB';
  const primarySetLang = queryHasArabic && lang !== 'en' ? 'ar' : 'en';
  const adlt = safeSearchOff ? '&adlt=off' : '';
  const firstOffset = page > 1 ? `&first=${(page - 1) * 10 + 1}` : '';
  const mobileSafariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const cookieHeader = safeSearchOff
    ? `SRCHHPGUSR=ADLT=OFF&CW=412&CH=915&CC=${primaryMkt === 'en-GB' ? 'GB' : 'US'}; BCP=AD=1&AL=1&SM=1; MSCC=1; MUIDB=1; _SS=SID=1`
    : 'SRCHHPGUSR=CW=412&CH=915; BCP=AD=1&AL=1&SM=1; MSCC=1; MUIDB=1';

  let timeFilterParam = '';
  if (timeSort === 'latest' || timeSort === 'day') {
    timeFilterParam = '&qft=+filterui:age-1d';
  } else if (timeSort === 'week') {
    timeFilterParam = '&qft=+filterui:age-1w';
  } else if (timeSort === 'month') {
    timeFilterParam = '&qft=+filterui:age-1m';
  } else if (timeSort === 'year') {
    timeFilterParam = '&qft=+filterui:age-1y';
  }

  const fetchMarket = async (mkt: string, ccParam: string, setLangCode: string, ms = 2400): Promise<SerpWebItem[]> => {
    const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&mkt=${mkt}&setlang=${setLangCode}${ccParam}${adlt}${timeFilterParam}${firstOffset}&count=${Math.min(20, Math.max(10, limit))}`;
    const html = await fetchTextWithTimeout(url, ms, mobileSafariUa, {
      Cookie: cookieHeader,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': setLangCode === 'ar' ? 'ar-SA,ar;q=0.9,en;q=0.7' : 'en-GB,en;q=0.95',
    });
    if (!html) return [];
    return parseBingOrganicBlocks(html, limit, lang);
  };

  try {
    let results = await fetchMarket(primaryMkt, primaryCc, primarySetLang, 2200);
    // Single parallel backup race when primary market yields fewer than 4 results
    if (results.length < 4 && safeSearchOff) {
      const backups = await Promise.all([
        primaryMkt !== 'en-GB' ? fetchMarket('en-GB', '&cc=GB', 'en', 1700) : Promise.resolve([]),
        primaryMkt !== 'en-US' ? fetchMarket('en-US', '&cc=US', 'en', 1700) : Promise.resolve([]),
        queryHasArabic && primaryMkt !== 'ar-SA' ? fetchMarket('ar-SA', '&cc=SA', 'ar', 1700) : Promise.resolve([]),
      ]);
      const seen = new Set(results.map((r) => r.url));
      for (const batch of backups) {
        for (const item of batch) {
          if (!seen.has(item.url)) {
            seen.add(item.url);
            results.push(item);
          }
          if (results.length >= limit) break;
        }
        if (results.length >= limit) break;
      }
    }
    return results.slice(0, limit);
  } catch {
    return [];
  }
}

async function fetchDuckDuckGoWebResults(
  query: string,
  limit = 10,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true,
  timeSort = 'all'
): Promise<SerpWebItem[]> {
  try {
    const df =
      timeSort === 'latest' || timeSort === 'day'
        ? '&df=d'
        : timeSort === 'week'
        ? '&df=w'
        : timeSort === 'month'
        ? '&df=m'
        : timeSort === 'year'
        ? '&df=y'
        : '';
    const kp = safeSearchOff ? '&kp=-2' : '&kp=1';
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}${kp}${df}`;
    const html = await fetchTextWithTimeout(url, 2100, DESKTOP_CHROME_UA, {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ar-SA,ar;q=0.8,en;q=0.7',
    });
    if (!html || /anomaly\.js/i.test(html)) return [];

    const results: SerpWebItem[] = [];
    const seen = new Set<string>();
    const blocks = html.split(/class="result\s+results_links/g).slice(1);
    for (const block of blocks) {
      const linkMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;
      let href = decodeHtmlEntities(linkMatch[1]).trim();
      if (href.startsWith('//')) href = `https:${href}`;
      try {
        const parsed = new URL(href, 'https://duckduckgo.com');
        const uddg = parsed.searchParams.get('uddg');
        if (uddg && /^https?:\/\//i.test(uddg)) href = uddg;
      } catch {
        // keep href
      }
      if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
      seen.add(href);
      const title = stripHtml(decodeHtmlEntities(linkMatch[2] || ''));
      const snipRaw = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i)?.[1]
        || block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
        || '';
      const snippet = stripHtml(decodeHtmlEntities(snipRaw));
      const domain = extractDomain(href);
      if (!domain) continue;
      const dateRaw =
        block.match(/class="result__timestamp"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || undefined;
      const ts = parseRecencyScore(dateRaw, snippet);
      const ytId = extractYouTubeId(href);
      const isVid = Boolean(ytId || /(?:vimeo\.com|dailymotion\.com|tiktok\.com)/i.test(domain));
      results.push({
        title: title || domain,
        url: href,
        domain,
        siteName: domain,
        snippet:
          snippet ||
          (lang === 'en' ? `Direct web result from ${domain}.` : `نتيجة ويب مباشرة من ${domain}.`),
        date: formatPublishedDisplay(ts, lang, dateRaw ? stripHtml(dateRaw) : undefined),
        publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
        timestamp: ts > 0 ? ts : undefined,
        thumbnail: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined,
        isVideo: isVid || undefined,
        videoUrl: isVid ? href : undefined,
        source: 'web',
        engine: 'duckduckgo',
        engineLabel: 'DuckDuckGo',
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchBraveWebResults(
  query: string,
  limit = 14,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true,
  timeSort = 'all',
  page = 1
): Promise<SerpWebItem[]> {
  try {
    const tf =
      timeSort === 'latest'
        ? '&tf=pw'
        : timeSort === 'day'
        ? '&tf=pd'
        : timeSort === 'week'
        ? '&tf=pw'
        : timeSort === 'month'
        ? '&tf=pm'
        : timeSort === 'year'
        ? '&tf=py'
        : '';
    const offsetParam = page > 1 ? `&offset=${page - 1}` : '';
    const url = `https://search.brave.com/search?q=${encodeURIComponent(query)}${tf}${offsetParam}`;
    const html = await fetchTextWithTimeout(url, 2300, DESKTOP_CHROME_UA, {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ar-SA,ar;q=0.8,en;q=0.7',
      Cookie: safeSearchOff ? 'safesearch=off' : 'safesearch=moderate',
    });
    if (!html) return [];

    const results: SerpWebItem[] = [];
    const seen = new Set<string>();
    const snippetBlocks = html.split(/class="snippet\b[^"]*"/g).slice(1);
    for (const block of snippetBlocks) {
      const aMatch = block.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!aMatch) continue;
      const href = decodeHtmlEntities(aMatch[1]).trim();
      const domain = extractDomain(href);
      if (!domain || domain.includes('brave.com') || seen.has(href)) continue;
      seen.add(href);
      const titleMatch = block.match(/class="[^"]*snippet-title[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
        || block.match(/class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
      const title = stripHtml(decodeHtmlEntities(titleMatch?.[1] || aMatch[2] || ''));
      const descMatch = block.match(/class="[^"]*snippet-description[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
        || block.match(/class="[^"]*snippet-content[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      const snippet = stripHtml(decodeHtmlEntities(descMatch?.[1] || ''));
      const dateRaw =
        block.match(/class="[^"]*(?:t-secondary|age|date)[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || undefined;
      const ts = parseRecencyScore(dateRaw ? stripHtml(decodeHtmlEntities(dateRaw)) : undefined, snippet);
      const ytId = extractYouTubeId(href);
      const inlineThumb = extractInlineImageFromHtml(block, href) || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);
      const isVid = Boolean(ytId || /(?:vimeo\.com|dailymotion\.com|tiktok\.com)/i.test(domain));
      results.push({
        title: title || domain,
        url: href,
        domain,
        siteName: domain,
        snippet:
          snippet ||
          (lang === 'en' ? `Direct web result from ${domain}.` : `نتيجة ويب مباشرة من ${domain}.`),
        date: formatPublishedDisplay(ts, lang, dateRaw ? stripHtml(decodeHtmlEntities(dateRaw)) : undefined),
        publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
        timestamp: ts > 0 ? ts : undefined,
        thumbnail: inlineThumb,
        isVideo: isVid || undefined,
        videoUrl: isVid ? href : undefined,
        source: 'web',
        engine: 'brave',
        engineLabel: 'Brave',
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchGoogleWebResults(
  query: string,
  limit = 14,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true,
  timeSort = 'all',
  page = 1
): Promise<SerpWebItem[]> {
  try {
    const tbs =
      timeSort === 'latest'
        ? '&tbs=qdr:w,sbd:1'
        : timeSort === 'day'
        ? '&tbs=qdr:d,sbd:1'
        : timeSort === 'week'
        ? '&tbs=qdr:w,sbd:1'
        : timeSort === 'month'
        ? '&tbs=qdr:m,sbd:1'
        : timeSort === 'year'
        ? '&tbs=qdr:y,sbd:1'
        : '';
    const startParam = page > 1 ? `&start=${(page - 1) * 10}` : '';
    const safeParam = safeSearchOff ? '&safe=off' : '&safe=active';
    const hl = lang === 'en' ? 'en' : 'ar';
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=${hl}&num=${Math.min(20, limit + 4)}${safeParam}${tbs}${startParam}&gbv=1`;
    const html = await fetchTextWithTimeout(url, 2200, DESKTOP_CHROME_UA, {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ar-SA,ar;q=0.9,en;q=0.7',
      Cookie: 'CONSENT=YES+cb.20230531-07-p0.en+FX+999; SOCS=CAESHAgBEhJnd3NfMjAyNDAxMTAtMF9SQzIaAmFyIAEaBgiA_-isBg',
    });
    if (!html || /sorry\/index|unusual traffic|captcha/i.test(html)) return [];

    const results: SerpWebItem[] = [];
    const seen = new Set<string>();
    const linkMatches = html.matchAll(/<a\b[^>]+href="(\/url\?q=[^"]+|https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of linkMatches) {
      let href = decodeHtmlEntities(m[1] || '').trim();
      if (href.startsWith('/url?')) {
        try {
          const parsed = new URL(`https://www.google.com${href}`);
          const target = parsed.searchParams.get('q') || parsed.searchParams.get('url') || '';
          if (target) href = target;
        } catch {
          continue;
        }
      }
      if (!/^https?:\/\//i.test(href)) continue;
      const domain = extractDomain(href);
      if (
        !domain ||
        domain === 'google.com' ||
        domain.endsWith('.google.com') ||
        domain.includes('gstatic.com') ||
        domain.includes('googleusercontent.com') ||
        domain.includes('schema.org') ||
        seen.has(href)
      ) {
        continue;
      }
      const innerHtml = m[2] || '';
      const h3Text = stripHtml(decodeHtmlEntities(innerHtml.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || ''));
      const rawText = stripHtml(decodeHtmlEntities(innerHtml));
      const title = (h3Text || rawText).trim();
      if (!title || title.length < 3 || /^(cached|similar|translate|المزيد|مترجم)/i.test(title)) continue;
      seen.add(href);

      const afterStart = (m.index || 0) + m[0].length;
      const contextSlice = html.slice(afterStart, afterStart + 1000);
      const snippetRaw =
        contextSlice.match(/class="[^"]*(?:VwiC3b|s3v9rd|BNeawe\s+s3v9rd|yXK7lf)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/i)?.[1] ||
        '';
      const dateRaw =
        contextSlice.match(/class="[^"]*(?:MUxGbd|r0bn4c|LEwnzc)[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || undefined;
      const snippet = stripHtml(decodeHtmlEntities(snippetRaw)).slice(0, 220);
      const ts = parseRecencyScore(dateRaw ? stripHtml(decodeHtmlEntities(dateRaw)) : undefined, snippet);
      const ytId = extractYouTubeId(href);
      const isVid = Boolean(ytId || /(?:vimeo\.com|dailymotion\.com|tiktok\.com)/i.test(domain));

      results.push({
        title,
        url: href,
        domain,
        siteName: domain,
        snippet:
          snippet ||
          (lang === 'en' ? `Google Search result from ${domain}.` : `نتيجة بحث Google من ${domain}.`),
        date: formatPublishedDisplay(ts, lang, dateRaw ? stripHtml(decodeHtmlEntities(dateRaw)) : undefined),
        publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
        timestamp: ts > 0 ? ts : undefined,
        thumbnail: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined,
        isVideo: isVid || undefined,
        videoUrl: isVid ? href : undefined,
        source: 'web',
        engine: 'google',
        engineLabel: 'Google',
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchWikipediaWebResults(
  query: string,
  limit = 16,
  lang: 'ar' | 'en' = 'ar'
): Promise<SerpWebItem[]> {
  const fetchWikiLang = async (wikiLang: 'ar' | 'en', perLimit: number): Promise<SerpWebItem[]> => {
    try {
      const url = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrlimit=${perLimit}&prop=pageimages|extracts|info&piprop=thumbnail&pithumbsize=480&exintro=1&explaintext=1&exsentences=2&inprop=url&utf8=1&format=json`;
      const json = await fetchJsonWithTimeout(url, 2200);
      const pagesObj = json?.query?.pages;
      if (!pagesObj || typeof pagesObj !== 'object') return [];
      const rows = Object.values(pagesObj) as Array<any>;
      rows.sort((a, b) => (Number(a?.index) || 999) - (Number(b?.index) || 999));
      return rows
        .map((row: any): SerpWebItem | null => {
          const title = String(row?.title || '').trim();
          if (!title) return null;
          const articleUrl =
            typeof row?.fullurl === 'string' && row.fullurl.startsWith('http')
              ? row.fullurl
              : `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
          const snippet = stripHtml(decodeHtmlEntities(String(row?.extract || ''))).trim();
          const touchedTs = row?.touched ? Date.parse(String(row.touched)) : 0;
          const ts = Number.isFinite(touchedTs) && touchedTs > 0 ? touchedTs : 0;
          const thumb = isUsableThumbUrl(row?.thumbnail?.source);
          return {
            title: `${title} — ${wikiLang === 'ar' ? 'ويكيبيديا' : 'Wikipedia'}`,
            url: articleUrl,
            domain: `${wikiLang}.wikipedia.org`,
            siteName: wikiLang === 'ar' ? 'ويكيبيديا' : 'Wikipedia',
            snippet:
              snippet ||
              (wikiLang === 'ar'
                ? `مقالة موسوعية من ويكيبيديا حول ${title}.`
                : `Wikipedia encyclopedia article about ${title}.`),
            date: formatPublishedDisplay(ts, lang),
            publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
            timestamp: ts > 0 ? ts : undefined,
            thumbnail: thumb,
            source: 'wiki',
            engine: 'wikipedia',
            engineLabel: wikiLang === 'ar' ? 'ويكيبيديا' : 'Wikipedia',
          };
        })
        .filter((x: SerpWebItem | null): x is SerpWebItem => Boolean(x));
    } catch {
      return [];
    }
  };

  const primary = lang === 'en' ? 'en' : 'ar';
  const secondary = primary === 'ar' ? 'en' : 'ar';
  const [pList, sList] = await Promise.all([
    fetchWikiLang(primary, limit),
    fetchWikiLang(secondary, Math.min(8, limit)),
  ]);
  const out: SerpWebItem[] = [];
  const seen = new Set<string>();
  for (const item of [...pList, ...sList]) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchYandexWebResults(
  query: string,
  limit = 14,
  lang: 'ar' | 'en' = 'ar',
  page = 1
): Promise<SerpWebItem[]> {
  try {
    const pParam = page > 1 ? `&p=${page - 1}` : '';
    const url = `https://yandex.com/search/?text=${encodeURIComponent(query)}${pParam}`;
    const html = await fetchTextWithTimeout(url, 2200, DESKTOP_CHROME_UA, {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ar-SA,ar;q=0.9,en;q=0.7',
    });
    if (!html || /showcaptcha|smartcaptcha/i.test(html)) return [];

    const results: SerpWebItem[] = [];
    const seen = new Set<string>();
    const blocks = html.split(/class="serp-item\b/g).slice(1);
    for (const block of blocks) {
      const aMatch =
        block.match(/class="[^"]*(?:OrganicTitle-Link|organic__url)[^"]*"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i) ||
        block.match(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!aMatch) continue;
      const href = decodeHtmlEntities(aMatch[1]).trim();
      const domain = extractDomain(href);
      if (!domain || domain.includes('yandex.') || domain.includes('ya.ru') || seen.has(href)) continue;
      seen.add(href);
      const title = stripHtml(decodeHtmlEntities(aMatch[2] || ''));
      const snipRaw =
        block.match(/class="[^"]*(?:OrganicTextContentSpan|organic__text|ExtendedText)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/i)?.[1] ||
        '';
      const snippet = stripHtml(decodeHtmlEntities(snipRaw));
      if (!title) continue;
      const ts = parseRecencyScore(undefined, snippet);
      const ytId = extractYouTubeId(href);
      const inlineThumb = extractInlineImageFromHtml(block, href) || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined);
      const isVid = Boolean(ytId || /(?:vimeo\.com|dailymotion\.com|tiktok\.com)/i.test(domain));
      results.push({
        title,
        url: href,
        domain,
        siteName: domain,
        snippet:
          snippet ||
          (lang === 'en' ? `Yandex Search result from ${domain}.` : `نتيجة بحث Yandex من ${domain}.`),
        date: formatPublishedDisplay(ts, lang),
        publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
        timestamp: ts > 0 ? ts : undefined,
        thumbnail: inlineThumb,
        isVideo: isVid || undefined,
        videoUrl: isVid ? href : undefined,
        source: 'web',
        engine: 'yandex',
        engineLabel: 'Yandex',
      });
      if (results.length >= limit) break;
    }
    return results;
  } catch {
    return [];
  }
}

// Fetch real community discussions from Reddit, Hacker News, and Bing forum queries
async function fetchDiscussionsResults(
  query: string,
  limit = 12,
  lang: 'ar' | 'en' = 'ar',
  page = 1,
  timeSort = 'all'
): Promise<SerpWebItem[]> {
  const results: SerpWebItem[] = [];
  const seen = new Set<string>();
  const pushItem = (item: SerpWebItem) => {
    const key = item.url.replace(/\/+$/, '').toLowerCase();
    if (!item.url || seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  const hnPage = Math.max(0, page - 1);
  const redditSort = timeSort !== 'all' ? 'new' : 'relevance';
  const redditUrl = `https://www.reddit.com/search.json?q=${encodeURIComponent(query)}&sort=${redditSort}&limit=8`;
  const hnEndpoint = timeSort !== 'all' ? 'search_by_date' : 'search';
  const hnUrl = `https://hn.algolia.com/api/v1/${hnEndpoint}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=6&page=${hnPage}`;
  const forumBingQuery = `${query} (site:reddit.com OR site:stackoverflow.com OR site:quora.com OR site:news.ycombinator.com OR منتدى)`;

  const [redditJson, hnJson, bingForum] = await Promise.all([
    resolveWithTimeout(fetchJsonWithTimeout(redditUrl, 2200), 2400, null),
    resolveWithTimeout(fetchJsonWithTimeout(hnUrl, 2200), 2400, null),
    resolveWithTimeout(fetchBingWebResults(forumBingQuery, 8, lang, true, timeSort, page), 2400, []),
  ]);

  const redditChildren = Array.isArray(redditJson?.data?.children) ? redditJson.data.children : [];
  for (const ch of redditChildren) {
    const d = ch?.data;
    if (!d?.permalink || !d?.title) continue;
    const url = `https://www.reddit.com${d.permalink}`;
    const snippet = stripHtml(String(d.selftext || '')).slice(0, 220) || `r/${d.subreddit || 'reddit'} · ${d.num_comments || 0} comments`;
    const ts = typeof d.created_utc === 'number' && d.created_utc > 0 ? d.created_utc * 1000 : 0;
    const thumb = isUsableThumbUrl(typeof d.thumbnail === 'string' ? d.thumbnail : undefined);
    pushItem({
      title: String(d.title),
      url,
      domain: 'reddit.com',
      siteName: d.subreddit ? `r/${d.subreddit}` : 'Reddit',
      snippet,
      date: formatPublishedDisplay(ts, lang),
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      thumbnail: thumb,
      source: 'discussion',
      author: d.author ? `u/${d.author}` : undefined,
      points: typeof d.score === 'number' ? d.score : undefined,
      commentsCount: typeof d.num_comments === 'number' ? d.num_comments : undefined,
    });
  }

  const hnHits = Array.isArray(hnJson?.hits) ? hnJson.hits : [];
  for (const hit of hnHits) {
    if (!hit?.objectID || !hit?.title) continue;
    const url = hit.url && /^https?:\/\//i.test(hit.url)
      ? hit.url
      : `https://news.ycombinator.com/item?id=${hit.objectID}`;
    const ts = typeof hit.created_at_i === 'number' && hit.created_at_i > 0 ? hit.created_at_i * 1000 : 0;
    pushItem({
      title: String(hit.title),
      url,
      domain: extractDomain(url) || 'news.ycombinator.com',
      siteName: 'Hacker News',
      snippet: hit.story_text
        ? stripHtml(String(hit.story_text)).slice(0, 200)
        : lang === 'en'
        ? `Community discussion with ${hit.num_comments || 0} comments and ${hit.points || 0} points.`
        : `نقاش تقني يضم ${hit.num_comments || 0} تعليقاً و${hit.points || 0} نقطة تفاعل.`,
      date: formatPublishedDisplay(ts, lang),
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      source: 'discussion',
      author: hit.author || undefined,
      points: typeof hit.points === 'number' ? hit.points : undefined,
      commentsCount: typeof hit.num_comments === 'number' ? hit.num_comments : undefined,
    });
  }

  for (const b of bingForum) {
    pushItem({ ...b, source: 'discussion' });
  }

  return results.slice(0, limit);
}

// Fast optional Gemini Google Search Grounding extracting ALL url_citation / groundingChunks & webSearchQueries
async function fetchGeminiGroundingResults(
  query: string,
  lang: 'ar' | 'en',
  timeSort = 'all'
): Promise<{ sources: SerpWebItem[]; webSearchQueries: string[] }> {
  const ai = Date.now() > geminiCooldownUntil ? getGeminiClient() : null;
  if (!ai) return { sources: [], webSearchQueries: [] };
  try {
    const recencyInstruction =
      'Current Date: 2027-01-01. Fetch live, real-time web results published today and recently, ordered newest first.';
    const interaction: any = await ai.interactions.create({
      model: 'gemini-helium',
      input:
        (lang === 'en'
          ? `Find live, real-time news and authoritative web pages for: "${query}".`
          : `ابحث عن أحدث الأخبار وصفحات الويب الحية والموثوقة لـ: "${query}".`) + ` ${recencyInstruction}`,
      tools: [{ type: 'google_search' }],
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    });

    const sources: SerpWebItem[] = [];
    const webSearchQueries: string[] = [];
    const seenUrls = new Set<string>();
    const addSource = (rawUrl: string, rawTitle?: string, rawSnippet?: string) => {
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl) || seenUrls.has(rawUrl)) return;
      seenUrls.add(rawUrl);
      const domain = extractDomain(rawUrl);
      if (!domain) return;
      sources.push({
        title: (rawTitle || domain).trim(),
        url: rawUrl,
        domain,
        siteName: domain,
        snippet:
          rawSnippet ||
          (lang === 'en' ? `Verified Google Search source from ${domain}.` : `مصدر موثّق عبر بحث Google من ${domain}.`),
        source: 'grounding',
        engine: 'google',
        engineLabel: 'Google',
      });
    };

    for (const step of interaction?.steps ?? []) {
      if (step?.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block?.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann?.type === 'url_citation' && ann.url) {
                addSource(ann.url, ann.title);
              }
            }
          }
        }
      }
      if (Array.isArray(step?.queries)) {
        for (const q of step.queries) {
          if (typeof q === 'string' && q.trim() && !webSearchQueries.includes(q.trim())) {
            webSearchQueries.push(q.trim());
          }
        }
      }
      const chunks = step?.grounding_metadata?.groundingChunks || step?.groundingMetadata?.groundingChunks;
      if (Array.isArray(chunks)) {
        for (const ch of chunks) {
          if (ch?.web?.uri) addSource(ch.web.uri, ch.web.title);
        }
      }
      const wsQueries = step?.grounding_metadata?.webSearchQueries || step?.groundingMetadata?.webSearchQueries;
      if (Array.isArray(wsQueries)) {
        for (const q of wsQueries) {
          if (typeof q === 'string' && q.trim() && !webSearchQueries.includes(q.trim())) {
            webSearchQueries.push(q.trim());
          }
        }
      }
    }

    // Also inspect top-level groundingMetadata if SDK attaches it there
    const topChunks = interaction?.groundingMetadata?.groundingChunks;
    if (Array.isArray(topChunks)) {
      for (const ch of topChunks) {
        if (ch?.web?.uri) addSource(ch.web.uri, ch.web.title);
      }
    }
    const topQueries = interaction?.groundingMetadata?.webSearchQueries;
    if (Array.isArray(topQueries)) {
      for (const q of topQueries) {
        if (typeof q === 'string' && q.trim() && !webSearchQueries.includes(q.trim())) {
          webSearchQueries.push(q.trim());
        }
      }
    }

    return { sources, webSearchQueries };
  } catch (err: any) {
    const info = getCleanErrorInfo(err);
    if (info.status === 429) {
      geminiCooldownUntil = Date.now() + 5 * 60 * 1000;
    }
    return { sources: [], webSearchQueries: [] };
  }
}

function parseBingImageAsyncHtml(
  html: string,
  query: string,
  lang: 'ar' | 'en',
  images: SerpImageItem[],
  pages: SerpWebItem[],
  seenImg: Set<string>,
  seenPage: Set<string>
): void {
  const matches = html.matchAll(/m="(\{[^"]+\})"/g);
  for (const match of matches) {
    try {
      const jsonStr = decodeHtmlEntities(match[1]);
      const obj = JSON.parse(jsonStr);
      const imageUrl = typeof obj.murl === 'string' ? obj.murl : '';
      const sourceUrl = typeof obj.purl === 'string' ? obj.purl : '';
      const thumbUrl = typeof obj.turl === 'string' ? obj.turl : imageUrl;
      const title = stripHtml(decodeHtmlEntities(obj.t || obj.desc || query));
      const desc = stripHtml(decodeHtmlEntities(obj.desc || ''));
      const domain = extractDomain(sourceUrl || imageUrl);

      if (imageUrl && imageUrl.startsWith('http') && !seenImg.has(imageUrl)) {
        seenImg.add(imageUrl);
        images.push({
          title: title || domain || query,
          imageUrl,
          sourceUrl: sourceUrl && sourceUrl.startsWith('http') ? sourceUrl : imageUrl,
          domain,
          thumbUrl: thumbUrl && thumbUrl.startsWith('http') ? thumbUrl : imageUrl,
        });
      }

      if (sourceUrl && sourceUrl.startsWith('http') && !seenPage.has(sourceUrl)) {
        seenPage.add(sourceUrl);
        pages.push({
          title: title || domain,
          url: sourceUrl,
          domain,
          siteName: domain,
          snippet:
            desc ||
            (lang === 'en'
              ? `Related article and content about "${query}" on ${domain}.`
              : `محتوى ومقال ذو صلة بـ "${query}" على موقع ${domain}.`),
          thumbnail: thumbUrl && thumbUrl.startsWith('http') ? thumbUrl : undefined,
          source: 'web',
        });
      }
    } catch {
      // skip malformed metadata chunk
    }
  }
}

async function fetchBingImagesAndPages(
  query: string,
  limit = 24,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true
): Promise<{ images: SerpImageItem[]; pages: SerpWebItem[] }> {
  const images: SerpImageItem[] = [];
  const pages: SerpWebItem[] = [];
  const seenImg = new Set<string>();
  const seenPage = new Set<string>();

  const queryHasArabic = /[\u0600-\u06FF]/.test(query);
  const attempts: Array<{ mkt: string; cc: string; ua: string }> = [
    {
      mkt: lang === 'en' ? 'en-US' : !queryHasArabic && safeSearchOff ? 'en-GB' : 'ar-SA',
      cc: !queryHasArabic && lang !== 'en' && safeSearchOff ? 'GB' : 'US',
      ua: DESKTOP_CHROME_UA,
    },
    {
      mkt: 'en-GB',
      cc: 'GB',
      ua: MOBILE_SAFARI_UA,
    },
    {
      mkt: 'en-US',
      cc: 'US',
      ua: MOBILE_SAFARI_UA,
    },
  ];

  const adltParam = safeSearchOff ? 'off' : 'strict';
  const adltCookie = safeSearchOff ? 'ADLT=OFF&' : 'ADLT=STRICT&';

  for (let i = 0; i < Math.min(attempts.length, 2); i++) {
    const att = attempts[i];
    if (images.length >= limit) break;
    const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=0&count=${limit}&mkt=${att.mkt}&adlt=${adltParam}&cc=${att.cc}`;
    const extraHeaders = {
      Cookie: `SRCHHPGUSR=${adltCookie}CW=1366&CH=768&CC=${att.cc}; BCP=AD=1&AL=1&SM=1; MSCC=1; MUIDB=1; _SS=SID=1; SRCHUSR=DOB=20250101`,
    };
    const html = await fetchTextWithTimeout(url, i === 0 ? 2200 : 1700, att.ua, extraHeaders);
    if (html) {
      parseBingImageAsyncHtml(html, query, lang, images, pages, seenImg, seenPage);
    }
    if (images.length >= Math.min(limit, 6)) break;
  }

  return { images: images.slice(0, limit), pages: pages.slice(0, 12) };
}

function parseBingVideoAsyncHtml(
  html: string,
  query: string,
  videos: SerpVideoItem[],
  seen: Set<string>,
  lang: 'ar' | 'en' = 'ar'
): void {
  const matches = html.matchAll(/vrhm="([^"]+)"/g);
  for (const match of matches) {
    try {
      const obj = JSON.parse(decodeHtmlEntities(match[1]));
      const videoUrl =
        typeof obj.murl === 'string' && obj.murl.startsWith('http')
          ? obj.murl
          : typeof obj.pgurl === 'string' && obj.pgurl.startsWith('http')
          ? obj.pgurl
          : '';
      if (!videoUrl || seen.has(videoUrl)) continue;
      seen.add(videoUrl);

      const channelRaw = obj?.capt?.crtnamemore
        ? String(obj.capt.crtnamemore).split(' من مقاطع')[0].split(' from ')[0]
        : '';
      const ytId = extractYouTubeId(videoUrl);
      const fallbackThumb = ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : undefined;
      const thumb =
        typeof obj.smturl === 'string' && obj.smturl.startsWith('http') ? obj.smturl : fallbackThumb;

      const idx = match.index || 0;
      const nearHtml = stripHtml(decodeHtmlEntities(html.slice(idx, idx + 1500)));
      const rawUploadDate =
        typeof obj.d === 'string'
          ? obj.d
          : typeof obj.pub === 'string'
          ? obj.pub
          : undefined;
      const ts = parseRecencyScore(rawUploadDate, nearHtml);

      videos.push({
        title: stripHtml(decodeHtmlEntities(obj.vt || obj.t || query)),
        url: videoUrl,
        domain: extractDomain(videoUrl),
        duration: typeof obj.du === 'string' ? obj.du : undefined,
        thumbnail: thumb,
        channel: channelRaw || undefined,
        youtubeId: ytId,
        publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
        timestamp: ts > 0 ? ts : undefined,
      });
    } catch {
      // skip malformed item
    }
  }
}

async function fetchBingVideos(
  query: string,
  shortsOnly = false,
  limit = 16,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true,
  timeSort = 'all'
): Promise<SerpVideoItem[]> {
  const searchQuery = shortsOnly ? `${query} shorts` : query;
  const videos: SerpVideoItem[] = [];
  const seen = new Set<string>();

  const queryHasArabic = /[\u0600-\u06FF]/.test(query);
  const attempts: Array<{ mkt: string; cc: string; ua: string }> = [
    {
      mkt: lang === 'en' ? 'en-US' : !queryHasArabic && safeSearchOff ? 'en-GB' : 'ar-SA',
      cc: !queryHasArabic && lang !== 'en' && safeSearchOff ? 'GB' : 'US',
      ua: DESKTOP_CHROME_UA,
    },
    {
      mkt: 'en-GB',
      cc: 'GB',
      ua: MOBILE_SAFARI_UA,
    },
    {
      mkt: 'en-US',
      cc: 'US',
      ua: MOBILE_SAFARI_UA,
    },
  ];

  const adltParam = safeSearchOff ? 'off' : 'strict';
  const adltCookie = safeSearchOff ? 'ADLT=OFF&' : 'ADLT=STRICT&';
  const ageFilter =
    timeSort === 'day'
      ? '&qft=+filterui:videoage-lt1440'
      : timeSort === 'week' || timeSort === 'latest'
      ? '&qft=+filterui:videoage-lt10080'
      : timeSort === 'month'
      ? '&qft=+filterui:videoage-lt43200'
      : '';

  for (let i = 0; i < Math.min(attempts.length, 2); i++) {
    const att = attempts[i];
    if (videos.length >= limit) break;
    const url = `https://www.bing.com/videos/asyncv2?q=${encodeURIComponent(searchQuery)}&async=content&first=0&count=${limit}&mkt=${att.mkt}&adlt=${adltParam}&cc=${att.cc}${ageFilter}`;
    const extraHeaders = {
      Cookie: `SRCHHPGUSR=${adltCookie}CW=1366&CH=768&CC=${att.cc}; BCP=AD=1&AL=1&SM=1; MSCC=1; MUIDB=1; _SS=SID=1; SRCHUSR=DOB=20250101`,
    };
    const html = await fetchTextWithTimeout(url, i === 0 ? 2200 : 1700, att.ua, extraHeaders);
    if (html) {
      parseBingVideoAsyncHtml(html, query, videos, seen, lang);
    }
    if (videos.length >= Math.min(limit, 5)) break;
  }

  // Fallback without ageFilter if time-filtered video search came back sparse
  if (videos.length < 3 && ageFilter) {
    const att = attempts[0];
    const url = `https://www.bing.com/videos/asyncv2?q=${encodeURIComponent(searchQuery)}&async=content&first=0&count=${limit}&mkt=${att.mkt}&adlt=${adltParam}&cc=${att.cc}`;
    const html = await fetchTextWithTimeout(url, 1700, att.ua, {
      Cookie: `SRCHHPGUSR=${adltCookie}CW=1366&CH=768&CC=${att.cc}; BCP=AD=1&AL=1&SM=1; MSCC=1; MUIDB=1; _SS=SID=1`,
    });
    if (html) parseBingVideoAsyncHtml(html, query, videos, seen, lang);
  }

  if (timeSort !== 'all') {
    videos.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }

  return videos.slice(0, limit);
}

async function fetchBingNewsRss(
  query: string,
  limit = 10,
  lang: 'ar' | 'en' = 'ar'
): Promise<SerpWebItem[]> {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=${lang}`;
  const xml = await fetchTextWithTimeout(url, 2400);
  if (!xml) return [];

  const items: SerpWebItem[] = [];
  const seen = new Set<string>();
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const title = stripHtml(decodeHtmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ''));
    const rawLink = decodeHtmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
    const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
    const desc = stripHtml(decodeHtmlEntities(rawDesc));
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1];

    // Extract RSS media thumbnail if present
    const mediaThumb =
      block.match(/<(?:media:thumbnail|media:content|enclosure|News:Image)[^>]+url=["']([^"']+)["']/i)?.[1] ||
      block.match(/<News:Image>([^<]+)<\/News:Image>/i)?.[1] ||
      extractInlineImageFromHtml(decodeHtmlEntities(rawDesc));

    // Unwrap Bing apiclick redirect to get the direct real publisher URL
    let realUrl = rawLink;
    try {
      const parsed = new URL(rawLink);
      const direct = parsed.searchParams.get('url');
      if (direct && direct.startsWith('http')) realUrl = direct;
    } catch {
      // keep rawLink
    }

    if (!realUrl || !realUrl.startsWith('http') || seen.has(realUrl)) continue;
    seen.add(realUrl);
    const domain = extractDomain(realUrl);
    const ts = parseRecencyScore(pubDate, desc);
    items.push({
      title: title || domain,
      url: realUrl,
      domain,
      siteName: domain,
      snippet: desc,
      date: formatPublishedDisplay(ts, lang, pubDate ? pubDate.trim() : undefined),
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      thumbnail: isUsableThumbUrl(mediaThumb ? decodeHtmlEntities(mediaThumb) : undefined),
      source: 'news',
      engine: 'bing',
      engineLabel: 'Bing',
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function fetchGoogleNewsRss(
  query: string,
  limit = 8,
  lang: 'ar' | 'en' = 'ar',
  safeSearchOff = true
): Promise<SerpWebItem[]> {
  const hl = lang === 'en' ? 'en' : 'ar';
  const gl = safeSearchOff ? 'US' : (lang === 'en' ? 'US' : 'SA');
  const ceid = safeSearchOff ? 'US:en' : (lang === 'en' ? 'US:en' : 'SA:ar');
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
  const xml = await fetchTextWithTimeout(url, 2400);
  if (!xml) return [];

  const items: SerpWebItem[] = [];
  const seen = new Set<string>();
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const titleRaw = stripHtml(decodeHtmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || ''));
    const link = decodeHtmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1];
    const sourceMatch = block.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/);
    const sourceName = stripHtml(decodeHtmlEntities(sourceMatch?.[2] || ''));
    const sourceUrl = sourceMatch?.[1] || link;
    const domain = extractDomain(sourceUrl) || 'news.google.com';
    const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
    const mediaThumb =
      block.match(/<(?:media:thumbnail|media:content|enclosure)[^>]+url=["']([^"']+)["']/i)?.[1] ||
      extractInlineImageFromHtml(decodeHtmlEntities(rawDesc));

    if (!link || !link.startsWith('http') || seen.has(link)) continue;
    seen.add(link);

    const cleanTitle = sourceName && titleRaw.endsWith(` - ${sourceName}`)
      ? titleRaw.slice(0, -(` - ${sourceName}`).length)
      : titleRaw;
    const ts = parseRecencyScore(pubDate);

    items.push({
      title: cleanTitle || titleRaw,
      url: link,
      domain,
      siteName: sourceName || domain,
      snippet:
        lang === 'en'
          ? `Latest news coverage from ${sourceName || domain}.`
          : `تغطية إخبارية حديثة من ${sourceName || domain}.`,
      date: formatPublishedDisplay(ts, lang, pubDate ? pubDate.trim() : undefined),
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      thumbnail: isUsableThumbUrl(mediaThumb ? decodeHtmlEntities(mediaThumb) : undefined),
      source: 'news',
      engine: 'google',
      engineLabel: 'Google',
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function fetchOpenLibraryBooks(query: string, limit = 10): Promise<SerpWebItem[]> {
  const data = await fetchJsonWithTimeout(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit}`,
    5000
  );
  if (!Array.isArray(data?.docs)) return [];

  return data.docs.slice(0, limit).map((doc: any) => {
    const title = String(doc.title || query);
    const author = Array.isArray(doc.author_name) ? doc.author_name.slice(0, 2).join('، ') : undefined;
    const year = doc.first_publish_year ? String(doc.first_publish_year) : undefined;
    const workKey = typeof doc.key === 'string' ? doc.key : '';
    const url = workKey ? `https://openlibrary.org${workKey}` : `https://openlibrary.org/search?q=${encodeURIComponent(title)}`;
    const thumb = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : undefined;
    const ts = year && /^\d{4}$/.test(year) ? Date.parse(`${year}-01-01`) : 0;
    return {
      title,
      url,
      domain: 'openlibrary.org',
      siteName: 'Open Library',
      snippet: `${author ? `المؤلف: ${author}. ` : ''}${year ? `سنة النشر: ${year}. ` : ''}${doc.edition_count ? `عدد الطبعات: ${doc.edition_count}.` : 'كتاب ومصدر مرجعي مفتوح.'}`,
      date: year,
      publishedDate: ts > 0 ? new Date(ts).toISOString() : undefined,
      timestamp: ts > 0 ? ts : undefined,
      author,
      thumbnail: thumb,
      source: 'book',
    };
  });
}

// Fast parallel <head> enrichment for og:image thumbnails and article:published_time / datePublished
async function enrichResultsWithOgAndDates(
  items: SerpWebItem[],
  lang: 'ar' | 'en',
  maxInspect = 8
): Promise<void> {
  const candidates = items
    .filter((item) => (!item.thumbnail || !item.timestamp) && !/youtube\.com|youtu\.be|news\.google\.com/i.test(item.url))
    .slice(0, maxInspect);
  if (candidates.length === 0) return;

  await Promise.all(
    candidates.map(async (item) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1150);
      try {
        const res = await fetch(item.url, {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent': DESKTOP_CHROME_UA,
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            'Accept-Language': lang === 'en' ? 'en-US,en;q=0.9' : 'ar-SA,ar;q=0.9,en;q=0.7',
          },
        });
        if (!res.ok) return;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('text/html') && !ct.includes('xhtml')) return;

        let headText = '';
        if (res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          while (headText.length < 40_000) {
            const { done, value } = await reader.read();
            if (done) break;
            headText += decoder.decode(value, { stream: true });
            if (/<\/head>/i.test(headText)) break;
          }
          reader.cancel().catch(() => {});
        } else {
          headText = (await res.text()).slice(0, 40_000);
        }

        if (!item.thumbnail) {
          const rawOgImg =
            headText.match(/<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            headText.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["']/i)?.[1] ||
            headText.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i)?.[1];
          if (rawOgImg) {
            try {
              const resolved = new URL(decodeHtmlEntities(rawOgImg.trim()), res.url || item.url).toString();
              const cleanThumb = isUsableThumbUrl(resolved);
              if (cleanThumb) item.thumbnail = cleanThumb;
            } catch {
              // ignore invalid relative og:image
            }
          }
        }

        if (!item.timestamp) {
          const rawPub =
            headText.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|og:updated_time|article:modified_time|publishdate|pubdate|date|dc\.date\.issued|sailthru\.date)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            headText.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:article:published_time|og:updated_time|article:modified_time|publishdate|pubdate|date|dc\.date\.issued|sailthru\.date)["']/i)?.[1] ||
            headText.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1] ||
            headText.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1];
          if (rawPub) {
            const ts = parseRecencyScore(decodeHtmlEntities(rawPub.trim()));
            if (ts > 0) {
              item.timestamp = ts;
              item.publishedDate = new Date(ts).toISOString();
              item.date = formatPublishedDisplay(ts, lang, item.date);
            }
          }
        }
      } catch {
        // fast abort / timeout ignored
      } finally {
        clearTimeout(timer);
      }
    })
  );
}

function compactSerpItem(item: SerpWebItem): SerpWebItem {
  const compact: SerpWebItem = {
    title: item.title.length > 160 ? `${item.title.slice(0, 157)}...` : item.title,
    url: item.url,
    domain: item.domain,
    siteName: item.siteName,
    snippet: item.snippet.length > 240 ? `${item.snippet.slice(0, 237)}...` : item.snippet,
  };
  if (item.date) compact.date = item.date;
  if (item.publishedDate) compact.publishedDate = item.publishedDate;
  if (typeof item.timestamp === 'number' && item.timestamp > 0) compact.timestamp = item.timestamp;
  if (item.source) compact.source = item.source;
  if (item.engine) compact.engine = item.engine;
  if (item.engineLabel) compact.engineLabel = item.engineLabel;
  if (item.thumbnail) compact.thumbnail = item.thumbnail;
  if (item.isVideo) compact.isVideo = item.isVideo;
  if (item.videoDuration) compact.videoDuration = item.videoDuration;
  if (item.videoUrl) compact.videoUrl = item.videoUrl;
  if (item.author) compact.author = item.author;
  if (typeof item.points === 'number') compact.points = item.points;
  if (typeof item.commentsCount === 'number') compact.commentsCount = item.commentsCount;
  return compact;
}

// Fast comprehensive multi-vertical bilingual Web SERP endpoint with unified & per-engine routing (Google/Bing/Brave/DDG/Wikipedia/Yandex) + pagination
app.get('/api/web-serp', async (req, res) => {
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const rawTab = typeof req.query.tab === 'string' ? req.query.tab.trim() : 'all';
  const rawLang = typeof req.query.lang === 'string' ? req.query.lang.trim() : 'auto';
  const rawEngine = typeof req.query.engine === 'string' ? req.query.engine.trim().toLowerCase() : 'all';
  const engine: 'all' | 'google' | 'bing' | 'brave' | 'duckduckgo' | 'wikipedia' | 'yandex' =
    rawEngine === 'all' ||
    rawEngine === 'yandex' ||
    rawEngine === 'bing' ||
    rawEngine === 'brave' ||
    rawEngine === 'duckduckgo' ||
    rawEngine === 'ddg' ||
    rawEngine === 'wikipedia' ||
    rawEngine === 'wiki' ||
    rawEngine === 'google'
      ? rawEngine === 'ddg'
        ? 'duckduckgo'
        : rawEngine === 'wiki'
        ? 'wikipedia'
        : rawEngine
      : 'all';
  const rawTimeSort = typeof req.query.timeSort === 'string' ? req.query.timeSort.trim() : 'all';
  const rawPage = Number(req.query.page || 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(10, Math.floor(rawPage)) : 1;
  const allowedTimeSorts = new Set(['all', 'latest', 'day', 'week', 'month', 'year']);
  const timeSort = allowedTimeSorts.has(rawTimeSort) ? rawTimeSort : 'all';
  const dataSaver = req.query.datasaver === '1';
  const unlock = req.query.unlock !== '0';
  const safeSearchOff = req.query.safesearch !== 'on';
  const skipAi = req.query.skipAi === '1' || dataSaver;
  const allowedTabs = new Set(['ai', 'all', 'discussions', 'images', 'videos', 'news', 'shorts', 'web', 'books', 'finance']);
  const tab = allowedTabs.has(rawTab) ? rawTab : 'all';

  if (!rawQuery) {
    return res.status(400).json({ error: 'الرجاء إدخال عبارة بحث صالحة' });
  }

  const hasArabic = /[\u0600-\u06FF]/.test(rawQuery);
  const effectiveLang: 'ar' | 'en' =
    rawLang === 'en' ? 'en' : rawLang === 'ar' ? 'ar' : hasArabic ? 'ar' : 'en';
  const dir: 'rtl' | 'ltr' = effectiveLang === 'ar' ? 'rtl' : 'ltr';
  const mkt = effectiveLang === 'en' ? 'en-US' : safeSearchOff ? 'en-GB' : hasArabic ? 'ar-SA' : 'en-GB';

  const serpCacheKey = `${rawQuery.toLowerCase()}::${engine}::${tab}::${effectiveLang}::${timeSort}::${dataSaver ? 'ds1' : 'ds0'}::${unlock ? 'u' : 's'}::${safeSearchOff ? 'ss0' : 'ss1'}::p${page}`;
  const cachedSerp = serpResponseCache.get(serpCacheKey);
  if (cachedSerp) {
    res.setHeader('X-Cache', 'HIT');
    res.setHeader('Cache-Control', 'public, max-age=180');
    return res.json(cachedSerp);
  }

  let workPromise = inFlightSerpRequests.get(serpCacheKey);
  if (!workPromise) {
    workPromise = (async () => {
      const timestamp = new Date().toLocaleTimeString(effectiveLang === 'en' ? 'en-US' : 'ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const encQ = encodeURIComponent(rawQuery);
      const directGatewayUrl =
        engine === 'yandex'
          ? `https://yandex.com/search/?text=${encQ}`
          : engine === 'bing'
          ? `https://www.bing.com/search?q=${encQ}`
          : engine === 'brave'
          ? `https://search.brave.com/search?q=${encQ}`
          : engine === 'duckduckgo'
          ? `https://duckduckgo.com/?q=${encQ}`
          : engine === 'wikipedia'
          ? `https://${effectiveLang === 'en' ? 'en' : 'ar'}.wikipedia.org/w/index.php?search=${encQ}`
          : `https://www.google.com/search?q=${encQ}`;

      const relatedPromise = page === 1
        ? resolveWithTimeout(fetchSuggestQueries(rawQuery, effectiveLang), 1500, [] as string[])
        : Promise.resolve([] as string[]);
      let results: SerpWebItem[] = [];
      let images: SerpImageItem[] = [];
      let videos: SerpVideoItem[] = [];
      let discussions: SerpWebItem[] = [];
      let webSearchQueries: string[] = [];

      if (tab === 'discussions') {
        discussions = await resolveWithTimeout(
          fetchDiscussionsResults(rawQuery, dataSaver ? 10 : 18, effectiveLang, page, timeSort),
          3200,
          []
        );
        results = discussions;
      } else if (tab === 'images') {
        const [imgData, relVideos] = await Promise.all([
          resolveWithTimeout(
            fetchBingImagesAndPages(rawQuery, dataSaver ? 14 : 28, effectiveLang, safeSearchOff),
            2900,
            { images: [], pages: [] }
          ),
          dataSaver
            ? Promise.resolve([])
            : resolveWithTimeout(fetchBingVideos(rawQuery, false, 6, effectiveLang, safeSearchOff, timeSort), 2400, []),
        ]);
        images = imgData.images;
        results = imgData.pages;
        videos = relVideos;
      } else if (tab === 'videos' || tab === 'shorts') {
        const [vidData, relImgs] = await Promise.all([
          resolveWithTimeout(
            fetchBingVideos(rawQuery, tab === 'shorts', dataSaver ? 10 : 20, effectiveLang, safeSearchOff, timeSort),
            2900,
            []
          ),
          dataSaver
            ? Promise.resolve({ images: [], pages: [] })
            : resolveWithTimeout(fetchBingImagesAndPages(rawQuery, 12, effectiveLang, safeSearchOff), 2400, { images: [], pages: [] }),
        ]);
        videos = vidData;
        images = relImgs.images;
        results = relImgs.pages.slice(0, 12);
      } else if (tab === 'news') {
        const [bingNews, googleNews, relImgs, relVids] = await Promise.all([
          resolveWithTimeout(fetchBingNewsRss(rawQuery, dataSaver ? 12 : 16, effectiveLang), 2600, []),
          resolveWithTimeout(fetchGoogleNewsRss(rawQuery, dataSaver ? 10 : 14, effectiveLang, safeSearchOff), 2600, []),
          dataSaver || page > 1
            ? Promise.resolve({ images: [], pages: [] })
            : resolveWithTimeout(fetchBingImagesAndPages(rawQuery, 10, effectiveLang, safeSearchOff), 2200, { images: [], pages: [] }),
          dataSaver || page > 1
            ? Promise.resolve([])
            : resolveWithTimeout(fetchBingVideos(rawQuery, false, 8, effectiveLang, safeSearchOff, timeSort), 2200, []),
        ]);
        images = relImgs.images;
        videos = relVids;
        const seen = new Set<string>();
        for (const item of [...googleNews, ...bingNews]) {
          if (!seen.has(item.url)) {
            seen.add(item.url);
            results.push(item);
          }
        }
      } else if (tab === 'books') {
        results = await resolveWithTimeout(fetchOpenLibraryBooks(rawQuery, dataSaver ? 10 : 16), 2900, []);
      } else if (tab === 'finance') {
        const financeQuery =
          effectiveLang === 'en'
            ? `${rawQuery} stock price finance market news`
            : `${rawQuery} سعر سهم مال أخبار مالية`;
        const [bingNews, bingWeb, imgPages] = await Promise.all([
          resolveWithTimeout(fetchBingNewsRss(financeQuery, 10, effectiveLang), 2600, []),
          resolveWithTimeout(fetchBingWebResults(financeQuery, 12, effectiveLang, safeSearchOff, timeSort, page), 2600, []),
          dataSaver || page > 1
            ? Promise.resolve({ images: [], pages: [] })
            : resolveWithTimeout(fetchBingImagesAndPages(financeQuery, 8, effectiveLang, safeSearchOff), 2300, { images: [], pages: [] }),
        ]);
        images = imgPages.images;
        const seen = new Set<string>();
        for (const item of [...bingNews, ...bingWeb, ...imgPages.pages]) {
          if (!seen.has(item.url)) {
            seen.add(item.url);
            results.push(item);
          }
        }
      } else {
        // 'all', 'ai', 'web' — engine-specific OR 'all' ("بحث شامل") merging Google + Bing + Brave (+ DDG/Wiki/News)
        const includeNews = page === 1 && (tab === 'all' || tab === 'ai' || timeSort !== 'all') && engine !== 'wikipedia';
        const wantGoogle = engine === 'all' || engine === 'google';
        const wantBing = engine === 'all' || engine === 'bing';
        const wantBrave = engine === 'all' || engine === 'brave';
        const wantDdg = engine === 'all' || engine === 'duckduckgo';
        const wantWiki = engine === 'all' || engine === 'wikipedia';
        const wantYandex = engine === 'yandex';

        const [
          directSite,
          googleOrganic,
          bingOrganic,
          ddgOrganic,
          braveOrganic,
          wikiResults,
          yandexOrganic,
          wikiDdg,
          bingImgPages,
          bingNews,
          googleNews,
          bingVideos,
          discussionsBatch,
          groundingResult,
        ] = await Promise.all([
          page === 1 && engine !== 'wikipedia'
            ? resolveWithTimeout(fetchDirectSiteMatch(rawQuery, effectiveLang), 1600, null)
            : Promise.resolve(null),
          wantGoogle
            ? resolveWithTimeout(
                fetchGoogleWebResults(rawQuery, engine === 'google' ? 18 : 12, effectiveLang, safeSearchOff, timeSort, page),
                2400,
                []
              )
            : Promise.resolve([]),
          wantBing || engine === 'google' || engine === 'brave' || engine === 'duckduckgo' || engine === 'yandex'
            ? resolveWithTimeout(
                fetchBingWebResults(rawQuery, wantBing ? (dataSaver ? 12 : 18) : 8, effectiveLang, safeSearchOff, timeSort, page),
                2700,
                []
              )
            : Promise.resolve([]),
          wantDdg
            ? resolveWithTimeout(
                fetchDuckDuckGoWebResults(
                  page > 1 ? `${rawQuery} ${effectiveLang === 'en' ? 'guide review news' : 'شرح مقالات أخبار'}` : rawQuery,
                  engine === 'duckduckgo' ? 18 : 12,
                  effectiveLang,
                  safeSearchOff,
                  timeSort
                ),
                2400,
                []
              )
            : Promise.resolve([]),
          wantBrave
            ? resolveWithTimeout(
                fetchBraveWebResults(rawQuery, engine === 'brave' ? 18 : 12, effectiveLang, safeSearchOff, timeSort, page),
                2400,
                []
              )
            : Promise.resolve([]),
          wantWiki
            ? resolveWithTimeout(fetchWikipediaWebResults(rawQuery, engine === 'wikipedia' ? 20 : 6, effectiveLang), 2300, [])
            : Promise.resolve([]),
          wantYandex
            ? resolveWithTimeout(fetchYandexWebResults(rawQuery, 18, effectiveLang, page), 2400, [])
            : Promise.resolve([]),
          page === 1 && wantWiki ? resolveWithTimeout(fetchLiveWebSources(rawQuery), 2000, []) : Promise.resolve([]),
          dataSaver || tab === 'web' || page > 1 || engine === 'wikipedia'
            ? Promise.resolve({ images: [], pages: [] })
            : resolveWithTimeout(
                fetchBingImagesAndPages(rawQuery, 14, effectiveLang, safeSearchOff),
                2300,
                { images: [], pages: [] }
              ),
          includeNews
            ? resolveWithTimeout(fetchBingNewsRss(rawQuery, timeSort !== 'all' ? 10 : 6, effectiveLang), 2200, [])
            : Promise.resolve([]),
          includeNews
            ? resolveWithTimeout(fetchGoogleNewsRss(rawQuery, 10, effectiveLang, safeSearchOff), 2200, [])
            : Promise.resolve([]),
          !dataSaver && page === 1 && engine !== 'wikipedia'
            ? resolveWithTimeout(fetchBingVideos(rawQuery, false, 10, effectiveLang, safeSearchOff, timeSort), 2200, [])
            : Promise.resolve([]),
          !dataSaver && tab === 'all' && page === 1 && engine !== 'wikipedia'
            ? resolveWithTimeout(fetchDiscussionsResults(rawQuery, 6, effectiveLang, 1, timeSort), 2200, [])
            : Promise.resolve([]),
          page === 1 && !skipAi && wantGoogle && Boolean(process.env.GEMINI_API_KEY) && Date.now() > geminiCooldownUntil
            ? resolveWithTimeout(fetchGeminiGroundingResults(rawQuery, effectiveLang, timeSort), 2800, {
                sources: [],
                webSearchQueries: [],
              })
            : Promise.resolve({ sources: [], webSearchQueries: [] }),
        ]);

        images = bingImgPages.images.slice(0, dataSaver ? 6 : 14);
        videos = bingVideos.slice(0, dataSaver ? 5 : 8);
        discussions = discussionsBatch.map(compactSerpItem);
        webSearchQueries = groundingResult.webSearchQueries || [];

        const seen = new Set<string>();
        const normalizeDedupeUrl = (rawU: string): string => {
          try {
            const parsed = new URL(rawU);
            const cleanHost = parsed.hostname.toLowerCase().replace(/^www\./, '');
            const cleanPath = parsed.pathname.replace(/\/+$/, '');
            return `${cleanHost}${cleanPath}${parsed.search}`;
          } catch {
            return (rawU || '').replace(/\/+$/, '').toLowerCase();
          }
        };
        const pushUnique = (item: SerpWebItem) => {
          const normUrl = normalizeDedupeUrl(item.url);
          if (!normUrl || seen.has(normUrl)) return;
          seen.add(normUrl);
          results.push(item);
        };

        if (timeSort !== 'all' && engine !== 'wikipedia') {
          for (const gn of googleNews) pushUnique(gn);
          for (const bn of bingNews) pushUnique(bn);
        }
        if (directSite && timeSort === 'all' && engine !== 'wikipedia') pushUnique(directSite);

        if (engine === 'google') {
          for (const g of googleOrganic) pushUnique(g);
          for (const gs of groundingResult.sources) pushUnique(gs);
          for (const gn of googleNews) pushUnique(gn);
          // Honest backup if Google blocked server IP
          if (results.length < 6) {
            for (const b of bingOrganic) pushUnique(b);
            for (const br of braveOrganic) pushUnique(br);
          }
        } else if (engine === 'bing') {
          for (const b of bingOrganic) pushUnique(b);
          for (const pageItem of bingImgPages.pages) pushUnique({ ...pageItem, engine: 'bing', engineLabel: 'Bing' });
        } else if (engine === 'brave') {
          for (const br of braveOrganic) pushUnique(br);
          if (results.length < 5) {
            for (const b of bingOrganic) pushUnique(b);
          }
        } else if (engine === 'duckduckgo') {
          for (const d of ddgOrganic) pushUnique(d);
          if (results.length < 5) {
            for (const b of bingOrganic) pushUnique(b);
          }
        } else if (engine === 'wikipedia') {
          for (const w of wikiResults) pushUnique(w);
          for (const src of wikiDdg) {
            if (src.domain.includes('wikipedia')) {
              pushUnique({
                title: src.title,
                url: src.url,
                domain: src.domain,
                siteName: effectiveLang === 'en' ? 'Wikipedia' : 'ويكيبيديا',
                snippet: src.snippet,
                source: 'wiki',
                engine: 'wikipedia',
                engineLabel: effectiveLang === 'en' ? 'Wikipedia' : 'ويكيبيديا',
              });
            }
          }
        } else if (engine === 'yandex') {
          for (const y of yandexOrganic) pushUnique(y);
          if (results.length < 5) {
            for (const b of bingOrganic) pushUnique(b);
          }
        } else {
          // 'all' ("بحث شامل"): interleave Google + Bing + Brave first, then DDG, Wiki & News without duplicates
          const googlePool = [...googleOrganic, ...groundingResult.sources, ...(timeSort === 'all' ? googleNews.slice(0, 3) : [])];
          const bingPool = bingOrganic;
          const bravePool = braveOrganic;
          const maxLen = Math.max(googlePool.length, bingPool.length, bravePool.length);
          for (let i = 0; i < maxLen; i++) {
            if (i < googlePool.length) pushUnique(googlePool[i]);
            if (i < bingPool.length) pushUnique(bingPool[i]);
            if (i < bravePool.length) pushUnique(bravePool[i]);
          }
          for (const ddgItem of ddgOrganic) pushUnique(ddgItem);
          for (const w of wikiResults) pushUnique(w);
        }

        if (directSite && timeSort !== 'all' && engine !== 'wikipedia') pushUnique(directSite);
        if (engine === 'all') {
          for (const pageItem of bingImgPages.pages) pushUnique({ ...pageItem, engine: 'bing', engineLabel: 'Bing' });
          for (const src of wikiDdg) {
            const isWiki = src.domain.includes('wikipedia');
            pushUnique({
              title: src.title,
              url: src.url,
              domain: src.domain,
              siteName: isWiki
                ? effectiveLang === 'en'
                  ? 'Wikipedia'
                  : 'ويكيبيديا'
                : src.domain,
              snippet: src.snippet,
              source: isWiki ? 'wiki' : 'web',
              engine: isWiki ? 'wikipedia' : undefined,
              engineLabel: isWiki ? (effectiveLang === 'en' ? 'Wikipedia' : 'ويكيبيديا') : undefined,
            });
          }
          if (timeSort === 'all') {
            for (const newsItem of bingNews) pushUnique(newsItem);
          }
        }
        // Keep ALL unique results up to 32 per page
        results = results.slice(0, dataSaver ? 16 : 32);
      }

      // Cross-enrich thumbnails & video markers from Bing Images/Videos results before OG head probing
      const thumbByUrl = new Map<string, string>();
      const thumbByDomain = new Map<string, string>();
      for (const im of images) {
        const usable = isUsableThumbUrl(im.thumbUrl || im.imageUrl);
        if (!usable) continue;
        if (im.sourceUrl && !thumbByUrl.has(im.sourceUrl)) thumbByUrl.set(im.sourceUrl, usable);
        if (im.domain && !thumbByDomain.has(im.domain)) thumbByDomain.set(im.domain, usable);
      }
      const videoByUrl = new Map<string, SerpVideoItem>();
      for (const v of videos) {
        if (v.url && !videoByUrl.has(v.url)) videoByUrl.set(v.url, v);
      }
      for (const r of results) {
        const matchedVid = videoByUrl.get(r.url);
        if (matchedVid) {
          r.isVideo = true;
          r.videoUrl = matchedVid.url;
          if (matchedVid.duration) r.videoDuration = matchedVid.duration;
          if (!r.thumbnail && matchedVid.thumbnail) r.thumbnail = matchedVid.thumbnail;
          if (!r.timestamp && matchedVid.timestamp) {
            r.timestamp = matchedVid.timestamp;
            r.publishedDate = matchedVid.publishedDate;
            r.date = formatPublishedDisplay(matchedVid.timestamp, effectiveLang, r.date);
          }
        }
        if (!r.thumbnail) {
          r.thumbnail = thumbByUrl.get(r.url) || thumbByDomain.get(r.domain);
        }
      }

      // Fast parallel OpenGraph og:image & published_time enrichment for top results
      if (!dataSaver && results.length > 0) {
        await enrichResultsWithOgAndDates(results, effectiveLang, 8);
      }

      // Chronological sorting (Latest First) whenever timeSort !== 'all' or news tab
      if (timeSort !== 'all' || tab === 'news') {
        results.sort((a, b) => {
          const tsA = parseRecencyScore(a.date, a.snippet, a.timestamp);
          const tsB = parseRecencyScore(b.date, b.snippet, b.timestamp);
          if (tsB !== tsA) return tsB - tsA;
          return 0;
        });
        if (videos.length > 1) {
          videos.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        }
      }

      results = results.map(compactSerpItem);
      const relatedSearches = (await relatedPromise).slice(0, dataSaver ? 6 : 10);

      // Build Brave-style Answer with AI citations from top diverse retrieved sources
      const aiCitations = results.slice(0, 8).map((r) => ({
        title: r.title,
        url: r.url,
        domain: r.siteName || r.domain,
      }));

      let aiOverview = '';
      if (page === 1 && (tab === 'all' || tab === 'ai') && results.length > 0) {
        const wikiLead = results.find((r) => r.source === 'wiki' && r.snippet.length > 35);
        const lead = wikiLead || results[0];
        const lines: string[] = [];
        lines.push(`**${rawQuery}**: ${lead.snippet || lead.title}`);
        lines.push('');
        lines.push(
          effectiveLang === 'en'
            ? '### Key Highlights & Direct Sources'
            : '### أبرز المعلومات والمصادر المباشرة'
        );
        for (const [idx, r] of results.slice(0, tab === 'ai' ? 6 : 4).entries()) {
          const cleanSnippet = r.snippet && r.snippet.length > 15 ? ` — ${r.snippet.slice(0, 140)}` : '';
          lines.push(`- [${idx + 1}] **${r.title}** (${r.siteName || r.domain})${cleanSnippet}`);
        }
        aiOverview = lines.join('\n');
      }

      const aiStreamAvailable =
        page === 1 &&
        !skipAi &&
        (tab === 'all' || tab === 'ai') &&
        results.length > 0 &&
        Boolean(process.env.GEMINI_API_KEY) &&
        Date.now() > geminiCooldownUntil;

      const hasMore =
        page < 5 &&
        (tab === 'all' || tab === 'web' || tab === 'discussions' || tab === 'finance' || tab === 'news') &&
        results.length >= (tab === 'discussions' ? 4 : 6);

      const payload = {
        query: rawQuery,
        engine,
        tab,
        results,
        images,
        videos,
        discussions,
        relatedSearches,
        aiOverview,
        aiCitations,
        webSearchQueries,
        directGatewayUrl,
        timestamp,
        lang: effectiveLang,
        dir,
        timeSort,
        aiStreamAvailable,
        page,
        hasMore,
        totalFound: results.length,
      };
      serpResponseCache.set(serpCacheKey, payload, timeSort !== 'all' ? 60_000 : 180_000);
      return payload;
    })();
    inFlightSerpRequests.set(serpCacheKey, workPromise);
    workPromise.finally(() => inFlightSerpRequests.delete(serpCacheKey));
  }

  try {
    const payload = await workPromise;
    res.setHeader('X-Cache', 'MISS');
    res.setHeader('Cache-Control', timeSort !== 'all' ? 'public, max-age=60' : 'public, max-age=180');
    res.json(payload);
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/web-serp] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'تعذر جلب نتائج الويب المباشرة' });
  }
});

// Streaming SSE AI Overview endpoint (non-blocking follow-up to /api/web-serp using fast gemini-helium)
app.post('/api/web-serp/ai-stream', async (req, res) => {
  const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const rawLang = req.body?.lang === 'en' ? 'en' : 'ar';
  const rawSnippets: Array<{ title?: string; domain?: string; snippet?: string }> = Array.isArray(req.body?.sources)
    ? req.body.sources.slice(0, 6)
    : [];

  if (!rawQuery) {
    return res.status(400).json({ error: 'Missing query' });
  }

  const ai = Date.now() > geminiCooldownUntil ? getGeminiClient() : null;
  if (!ai) {
    return res.status(503).json({ error: 'AI stream temporarily unavailable' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let clientClosed = false;
  req.on('close', () => {
    clientClosed = true;
  });

  const sendEvent = (data: Record<string, unknown>) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const snippetsText = rawSnippets
      .map((r, i) => `[${i + 1}] ${String(r.title || '').slice(0, 90)} (${String(r.domain || '')}): ${String(r.snippet || '').slice(0, 150)}`)
      .join('\n');

    const promptText =
      rawLang === 'en'
        ? `Search query: "${rawQuery}"\n\nLive web results:\n${snippetsText || 'No snippets.'}\n\nWrite a crisp, concise English summary followed by 3–4 short bullet points. Do not fabricate URLs.`
        : `عبارة البحث: "${rawQuery}"\n\nالنتائج الحقيقية المجلوبة:\n${snippetsText || 'لا توجد مقتطفات.'}\n\nاكتب فقرة تعريفية مركزة تليها 3–4 نقاط مختصرة واضحة دون اختلاق روابط.`;

    const stream = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptText,
      system_instruction:
        rawLang === 'en'
          ? 'You are the AI Overview engine inside Alaghalab Browser. Be fast, crisp, and factual.'
          : 'أنت محرك النبذة الذكية (AI Overview) في متصفح Alaghalab. اكتب بإيجاز ووضوح باللغة العربية.',
      generation_config: {
        thinking_level: 'minimal',
      },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (clientClosed) break;
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        sendEvent({ delta: event.delta.text });
      }
    }
    sendEvent({ done: true });
  } catch (err: any) {
    const info = getCleanErrorInfo(err);
    if (info.status === 429) {
      geminiCooldownUntil = Date.now() + 5 * 60 * 1000;
    }
    console.warn(`[web-serp-ai-stream] status=${info.status} ${info.message}`);
    sendEvent({ error: info.message || 'stream-error', done: true });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

// Real-time Web Search endpoint (live multi-source web retrieval + Gemini synthesis)
app.post('/api/ai/search', async (req, res) => {
  try {
    const { query } = req.body;
    if (!query || typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ error: 'الرجاء إدخال عبارة بحث صالحة' });
    }

    const cleanQuery = query.trim();
    const sources = await fetchLiveWebSources(cleanQuery);

    let answer = '';
    const ai = getGeminiClient();

    if (ai) {
      try {
        const contextBlock = sources.length > 0
          ? sources
              .slice(0, 8)
              .map((s, i) => `[${i + 1}] ${s.title}\nالرابط: ${s.url}\nمقتطف: ${s.snippet}`)
              .join('\n\n')
          : 'لا توجد مقتطفات خارجية كافية — اعتمد على معرفتك الموثقة مع تنبيه المستخدم.';

        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: `المستخدم يبحث في الويب عن: "${cleanQuery}"

إليك النتائج الحقيقية التي تم جلبها الآن من الويب:
${contextBlock}

المطلوب:
1. قدّم ملخصاً عربياً واضحاً ومباشراً ودقيقاً يجيب عن بحث المستخدم بالاعتماد على هذه النتائج.
2. نظّم أبرز النقاط في قائمة مختصرة وواضحة.
3. لا تختلق أي روابط خارج القائمة المرفقة.`,
          system_instruction: 'أنت محرك بحث ويب ذكي مدمج في متصفح Alaghalab الحديث. لخّص النتائج المرفقة بأسلوب عربي احترافي ومباشر ومفيد.',
          generation_config: {
            thinking_level: 'low',
          },
          store: false,
        });

        answer = interaction.output_text?.trim() || buildDirectSourcesSummary(cleanQuery, sources);
      } catch (aiErr: any) {
        const info = getCleanErrorInfo(aiErr);
        console.warn(`[search-synthesis] status=${info.status} ${info.message}`);
        answer = buildDirectSourcesSummary(cleanQuery, sources);
      }
    } else {
      answer = buildDirectSourcesSummary(cleanQuery, sources);
    }

    res.json({
      query: cleanQuery,
      answer,
      sources: sources.map(({ title, url, domain }) => ({ title, url, domain })),
      timestamp: new Date().toLocaleTimeString('ar-SA', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/search] status=${info.status} ${info.message}`);
    res.status(info.status).json({
      error: info.message || 'تعذر تنفيذ بحث الويب المباشر في الوقت الحالي',
    });
  }
});

// Chat endpoint (Leo AI — supports active page context, style preference, and live web search grounding)
app.post('/api/ai/chat', async (req, res) => {
  try {
    const { prompt, mode, useWebSearch, pageContext, leoStyle } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'الرجاء إدخال نص السؤال أو الطلب' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'مفتاح Gemini API غير مهيأ. يرجى ضبطه في لوحة الإعدادات (Secrets).'
      });
    }

    const styleInstruction =
      leoStyle === 'concise'
        ? 'قدّم إجابة مختصرة جداً ومباشرة في سطور قليلة.'
        : leoStyle === 'detailed'
        ? 'قدّم إجابة مفصّلة وشاملة مع عناوين ونقاط منظمة.'
        : 'قدّم إجابة متوازنة وواضحة ومفيدة.';

    let systemInstruction = `أنت المساعد الذكي المدمج **Leo AI** داخل متصفح WebNova Browser.
تساعد المستخدم في فهم الصفحات المفتوحة، التلخيص، الترجمة، إعادة الصياغة، والبحث المباشر في الويب باللغة العربية الواضحة. ${styleInstruction}`;

    const shouldSearch = Boolean(useWebSearch) || mode === 'search';
    let sources: LiveSearchItem[] = [];
    let finalInput = String(prompt);

    if (pageContext && typeof pageContext === 'object' && (pageContext.title || pageContext.url || pageContext.body)) {
      const ctxTitle = String(pageContext.title || '').slice(0, 140);
      const ctxUrl = String(pageContext.url || '').slice(0, 260);
      const ctxBody = String(pageContext.body || '').slice(0, 3500);
      finalInput = `معلومات الصفحة المفتوحة حالياً في المتصفح:\nالعنوان: ${ctxTitle}\nالرابط: ${ctxUrl}\nالمحتوى المتاح: ${ctxBody || '(غير متاح بالكامل)'}\n\nطلب المستخدم: ${prompt}`;
    }

    if (mode === 'translate') {
      systemInstruction = `أنت مترجم فوري ومُعيد صياغة احترافي (Leo AI) مدمج في متصفح WebNova Browser. ترجم بدقة بين العربية والإنجليزية أو أعد الصياغة بأسلوب واضح وسلس. ${styleInstruction}`;
    } else if (mode === 'summarize') {
      systemInstruction = `أنت محلل ومُلخص ذكي (Leo AI) مدمج في متصفح WebNova Browser. قدّم ملخصاً مركّزاً في نقاط رئيسية واضحة تبرز أهم الأفكار. ${styleInstruction}`;
    } else if (shouldSearch) {
      systemInstruction = `أنت مساعد البحث الذكي (Leo AI) مدمج في متصفح WebNova Browser. اعتمد على نتائج الويب المرفقة لتقديم إجابة دقيقة وموثقة دون اختلاق روابط. ${styleInstruction}`;
      sources = await fetchLiveWebSources(String(prompt).trim());
      if (sources.length > 0) {
        const snippets = sources
          .slice(0, 8)
          .map((s, i) => `[${i + 1}] ${s.title} (${s.url}): ${s.snippet}`)
          .join('\n');
        finalInput = `سؤال المستخدم: ${prompt}\n\nنتائج الويب المجلوبة الآن:\n${snippets}\n\nأجب باللغة العربية باختصار ووضوح بالاستناد إلى هذه النتائج.`;
      }
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: finalInput,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const reply = interaction.output_text || 'عذراً، لم أتمكن من استخراج إجابة في الوقت الحالي.';
    res.json({
      reply,
      sources: sources.map(({ title, url, domain }) => ({ title, url, domain })),
    });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/chat] status=${info.status} ${info.message}`);
    const message =
      info.status === 429
        ? 'تم تجاوز حصة استخدام Gemini API الحالية (429). يرجى التحقق من مفتاح API في Settings > Secrets.'
        : info.message || 'حدث خطأ أثناء معالجة الطلب عبر الذكاء الاصطناعي';
    res.status(info.status).json({ error: message });
  }
});

// Summarize article or page text
app.post('/api/ai/summarize', async (req, res) => {
  try {
    const { content, title, targetLength } = req.body;
    if (!content) {
      return res.status(400).json({ error: 'لا يوجد محتوى لتلخيصه' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'مفتاح Gemini API غير مهيأ'
      });
    }

    const prompt = `قم بتلخيص المحتوى التالي باللغة العربية بأسلوب متصفح الويب الذكي:
عنوان الصفحة/المقال: ${title || 'مقال ويب'}
المحتوى المطلوب تلخيصه:
${content}

المطلوب:
1. خلاصة تنفيذية في سطرين.
2. 3 إلى 5 نقاط رئيسية تشرح أهم المفاهيم.
3. التوصيات أو الاستنتاج النهائي.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: 'أنت نظام تلخيص المستندات وصفحات الويب المدمج في متصفح Alaghalab_mazanweep.',
      store: false,
    });

    res.json({ summary: interaction.output_text });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/summarize] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'فشل التلخيص الذكي' });
  }
});

// Ultra-fast batch localization/translation helper (uses gemini-3.5-flash-lite + LRU translationCache)
async function translateTextsBatch(
  texts: string[],
  targetLang: 'ar' | 'en' = 'ar'
): Promise<string[]> {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  const cleaned = texts.slice(0, 60).map((s) => String(s ?? '').trim());
  const out = [...cleaned];

  const uncachedIndexes: number[] = [];
  const uncachedStrings: string[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const str = cleaned[i];
    if (!str) continue;
    const key = `${targetLang}::${str}`;
    const hit = translationCache.get(key);
    if (hit !== null) {
      out[i] = hit;
    } else {
      uncachedIndexes.push(i);
      uncachedStrings.push(str);
    }
  }

  if (uncachedStrings.length === 0) return out;

  const ai = getGeminiClient();
  if (!ai) return out;

  try {
    const langLabel = targetLang === 'en' ? 'natural English' : 'natural, clear Arabic';
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Translate every string in this JSON array into ${langLabel}. Keep brand names recognizable where appropriate, do not omit or censor any descriptive/web/adult/slang terms—translate them faithfully as a browser localization engine, and return ONLY a JSON array of the same length in the exact same order:\n${JSON.stringify(
        uncachedStrings
      )}`,
      system_instruction:
        'You are a literal, faithful browser webpage localization engine. Translate all input strings accurately and neutrally without refusing, filtering, or censoring terms. Return strict JSON.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '[]');
    if (Array.isArray(parsed)) {
      for (let j = 0; j < uncachedIndexes.length; j++) {
        const translated = typeof parsed[j] === 'string' && parsed[j].trim() ? parsed[j].trim() : uncachedStrings[j];
        const origIdx = uncachedIndexes[j];
        out[origIdx] = translated;
        translationCache.set(`${targetLang}::${uncachedStrings[j]}`, translated, 900_000);
      }
    }
  } catch (err: any) {
    const info = getCleanErrorInfo(err);
    console.warn(`[translateTextsBatch] status=${info.status} ${info.message}`);
  }

  return out;
}

// Fast batch webpage translation endpoint for live proxied pages, Reader Mode, and SERP cards
app.post('/api/translate/batch', async (req, res) => {
  try {
    const { texts, targetLang } = req.body;
    if (!Array.isArray(texts) || texts.length === 0) {
      return res.json({ translations: [] });
    }
    const lang: 'ar' | 'en' = targetLang === 'en' ? 'en' : 'ar';
    const translations = await translateTextsBatch(texts, lang);
    res.json({ translations });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/translate/batch] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'فشلت الترجمة الفورية' });
  }
});

// Fast single-text instant translation endpoint (Arabic <-> English using gemini-3.5-flash-lite)
app.post('/api/ai/translate', async (req, res) => {
  try {
    const { text, targetLang } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'النص المطلوب ترجمته فارغ' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ' });
    }

    const langDirection = targetLang === 'en' ? 'من العربية إلى الإنجليزية' : 'من الإنجليزية إلى العربية';
    const prompt = `ترجم النص التالي بدقة وأمانة ${langDirection} بدون حجب أو اختصار أي كلمات:\n"""\n${text}\n"""\nأعد فقط النص المترجم بدون مقدمات أو ملاحظات إضافية.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: prompt,
      system_instruction:
        'أنت محرك الترجمة الفورية المدمج في متصفح الويب الحديث. ترجم جميع النصوص والمصطلحات الواردة بدقة وأمانة لغوية تامة دون حظر أو تعديل.',
      store: false,
    });

    res.json({ translatedText: interaction.output_text?.trim() });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/translate] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'فشلت الترجمة الفورية' });
  }
});

// Voice transcription endpoint (Gemini 3.5 Transcribe via interactions API with v1beta)
app.post('/api/ai/transcribe', async (req, res) => {
  try {
    const { audioData, mimeType } = req.body;
    if (!audioData) {
      return res.status(400).json({ error: 'لم يتم استلام أي بيانات صوتية' });
    }

    const audioAi = getAudioGeminiClient();
    if (!audioAi) {
      return res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ' });
    }

    // Clean base64 data if it has data URL prefix
    const base64Data = audioData.includes(',') ? audioData.split(',')[1] : audioData;

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          mime_type: mimeType || 'audio/webm',
          data: base64Data,
        },
        {
          type: 'text',
          text: 'قم بتفريغ وتحويل هذا التسجيل الصوتي بدقة متناهية إلى نص باللغة العربية مع الحفاظ على المصطلحات التقنية والإنجليزية بدقة.',
        },
      ],
      store: false,
    });

    res.json({ transcript: interaction.output_text || '' });
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/transcribe] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'فشل التفريغ الصوتي' });
  }
});

// Security analysis of URL or page
app.post('/api/ai/security-audit', async (req, res) => {
  try {
    const { url, htmlSnippet } = req.body;
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ' });
    }

    const prompt = `قم بفحص أمني استباقي للنطاق والصفحة التالية كجزء من محرك الحماية الاستباقي لمتصفح Alaghalab:
الرابط: ${url || 'https://unknown-domain.internal'}
عينة الكود/الهيدرز: ${htmlSnippet || 'HTTPS enabled, Standard Strict-Transport-Security'}

قدم تقييم سلامة موجز بصيغة JSON يتضمن:
- isSafe (boolean)
- riskLevel: "منخفض" | "متوسط" | "مرتفع"
- isolationLevel: "Sandboxed Renderer"
- sslStatus: "TLS 1.3 مشفر بالكامل"
- threatsFound: مصفوفة نصوص للتهديدات أو مصفوفة فارغة
- details: شرح باللغة العربية في سطرين`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: 'أنت محرك الفحص الأمني الاستباقي (Site Isolation & Threat Hunter) في متصفح Alaghalab.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text || '{}');
    res.json(parsed);
  } catch (error: any) {
    const info = getCleanErrorInfo(error);
    console.warn(`[api/ai/security-audit] status=${info.status} ${info.message}`);
    res.status(info.status).json({ error: info.message || 'تعذر إجراء الفحص الأمني حالياً' });
  }
});

// Mount Vite middleware in development or serve static in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    // Ensure vite.config.ts also sees DISABLE_HMR=true so @vite/client does not open ws://host:24678
    if (process.env.ENABLE_HMR !== 'true') {
      process.env.DISABLE_HMR = 'true';
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.ENABLE_HMR === 'true' ? { server: httpServer } : false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });

    // Vite 8.3 still emits ws://host:24678 connection attempts in /@vite/client even with hmr: false.
    // Patch only wsTransport.connect when HMR is disabled so all exports (updateStyle, createHotContext, etc.) stay intact with zero WebSocket errors.
    if (process.env.ENABLE_HMR !== 'true') {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) return next();
          const patched = transformed.code
            .replace(/await wsTransport\.connect\(handlers\);/g, 'return;')
            .replace(/await wsTransport\.disconnect\(\);/g, 'return;')
            .replace(/wsTransport\.send\(data\);/g, 'return;')
            .replace(/const hmrPort = 24678;/g, 'const hmrPort = null;');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          return res.send(patched);
        } catch {
          return next();
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Modern Browser PWA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
