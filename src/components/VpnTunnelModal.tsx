import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Shield,
  ShieldCheck,
  ShieldOff,
  X,
  RefreshCw,
  Globe,
  Lock,
  Network,
  Zap,
  CheckCircle2,
  AlertCircle,
  Search,
  MapPin,
  ExternalLink,
  Activity,
  Loader2,
  Gauge,
  Wifi,
  WifiOff,
  EyeOff,
  Check,
  Server,
} from 'lucide-react';
import { apiUrl } from '../utils/apiBase';
import { getWebRtcGuardStatus } from '../utils/webrtcGuard';
import { ImeSafeInput } from './ImeSafeInput';

export type DohProviderId =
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

export const VALID_DOH_IDS = new Set<DohProviderId>([
  'auto',
  'system',
  'cloudflare',
  'cf_1001',
  'google',
  'google_8844',
  'quad9_un',
  'quad9_un_ip',
  'quad9_ecs',
  'opendns',
  'nextdns',
  'mozilla_cf',
  'cleanbrowsing',
  'he_us',
  'wikimedia_us',
  'controld_ca',
  'cira_ca',
  'ch_dig',
  'switch_ch',
  'applied_at',
  'uncensored_dk',
  'dismail_de',
  'fdn_fr',
  'fdn2_fr',
  'arn_fr',
  'bortzmeyer_fr',
  'cz_nic',
  'dns4eu_eu',
  'restena_lu',
  'hostux_lu',
  'aa_uk',
  'rethink_de',
  'yandex_ru',
  'libredns_gr',
  'adguard_un',
  'adguard_un_ip',
  'adguard',
  'dnsforge_de',
  'ffmuc_de',
  'dnssb',
  'iij_jp',
  'tiarap',
  'alidns',
  'twnic_tw',
  'hinet_tw',
]);

export type TunnelRouteId = 'auto' | 'ipv4' | 'ipv6' | 'firefox' | 'safari';
export type GlobalDohRegion = 'global' | 'na' | 'eu' | 'asia';
export type DohFilterMode = 'unfiltered' | 'adblock' | 'security' | 'privacy';

export interface VpnTunnelConfig {
  enabled: boolean;
  dohProvider: DohProviderId;
  route: TunnelRouteId;
  region?: string;
  proxyRouting?: boolean;
  preventWebRtcLeak?: boolean;
  sendPrivacyHeaders?: boolean;
}

export interface ActiveVpnSession {
  connected: boolean;
  startedAt: number | null;
  dohProvider: DohProviderId;
  dohNameAr: string;
  dohCountryAr: string;
  route: TunnelRouteId;
  region: string;
  tunneledRequests: number;
  tunneledBytes: number;
  lastHost: string | null;
  lastResolvedIp: string | null;
  lastHandshakeLatencyMs: number | null;
  proxyRouting?: boolean;
  sendPrivacyHeaders?: boolean;
  preventWebRtcLeak?: boolean;
}

interface DohProbeResult {
  id: DohProviderId;
  nameAr: string;
  nameEn: string;
  region?: GlobalDohRegion;
  countryAr?: string;
  countryEn?: string;
  countryCode?: string;
  filterMode?: DohFilterMode;
  protocol?: 'json' | 'wire';
  online: boolean;
  latencyMs: number | null;
}

interface ServerGeoInfo {
  ip: string | null;
  country: string | null;
  countryCode: string | null;
  city: string | null;
  region: string | null;
  org: string | null;
}

interface RouteOption {
  id: TunnelRouteId;
  labelAr: string;
  labelEn: string;
}

interface RegionProfileOption {
  id: string;
  labelAr: string;
  labelEn: string;
  acceptLang: string;
}

interface VpnStatusResponse {
  online: boolean;
  ips: { ipv4: string | null; ipv6: string | null };
  geo?: ServerGeoInfo | null;
  session?: ActiveVpnSession;
  fastestProviderId?: DohProviderId;
  fastestLatencyMs?: number | null;
  onlineCount?: number;
  totalCount?: number;
  dohProviders: DohProbeResult[];
  routes: RouteOption[];
  regionProfiles?: RegionProfileOption[];
  checkedAt: number;
}

interface ProbeTargetResult {
  ok: boolean;
  reachable: boolean;
  url: string;
  finalUrl: string;
  proxyUrl?: string;
  proxyGateway?: string;
  viaProxy?: boolean;
  privacyHeadersSent?: boolean;
  host: string;
  status: number | null;
  latencyMs: number | null;
  resolvedIp: string | null;
  dohProvider: string;
  dohNameAr: string;
  dohCountryAr: string;
  https?: boolean;
  error?: string;
}

interface DohLookupResult {
  ok: boolean;
  host: string;
  ip?: string;
  serverId?: string;
  serverNameAr?: string;
  countryAr?: string;
  latencyMs?: number;
  protocol?: string;
  error?: string;
}

interface VpnTunnelModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: VpnTunnelConfig;
  onChangeConfig: (next: VpnTunnelConfig) => void;
  onOpenUrl?: (url: string) => void;
}

const REGION_TABS: Array<{ id: 'all' | GlobalDohRegion; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'global', label: 'عالمي' },
  { id: 'na', label: 'أمريكا الشمالية' },
  { id: 'eu', label: 'أوروبا' },
  { id: 'asia', label: 'آسيا والمحيط' },
];

const FILTER_LABELS: Record<
  DohFilterMode,
  { label: string; idleCls: string; selectedCls: string }
> = {
  unfiltered: {
    label: 'بدون حجب',
    idleCls: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    selectedCls: 'bg-white/20 text-white border-white/35',
  },
  privacy: {
    label: 'خصوصية',
    idleCls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    selectedCls: 'bg-white/20 text-white border-white/35',
  },
  adblock: {
    label: 'حظر إعلانات',
    idleCls: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]',
    selectedCls: 'bg-white/20 text-white border-white/35',
  },
  security: {
    label: 'حماية تصيد',
    idleCls: 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]',
    selectedCls: 'bg-white/20 text-white border-white/35',
  },
};

function getPingBadgeClasses(
  latencyMs: number | null,
  online: boolean,
  selected: boolean
): { text: string; wrap: string; dot: string } {
  if (selected) {
    return {
      text: 'text-white',
      wrap: 'bg-white/20 border-white/35 text-white',
      dot: online ? 'text-[#A7F3D0]' : 'text-[#FECACA]',
    };
  }
  if (!online) {
    return {
      text: 'text-[#B91C1C]',
      wrap: 'bg-[#FEF2F2] border-[#FECACA]',
      dot: 'text-[#DC2626]',
    };
  }
  if (latencyMs != null && latencyMs < 100) {
    return {
      text: 'text-[#047857]',
      wrap: 'bg-[#ECFDF5] border-[#A7F3D0]',
      dot: 'text-[#059669]',
    };
  }
  if (latencyMs != null && latencyMs < 300) {
    return {
      text: 'text-[#C2410C]',
      wrap: 'bg-[#FFF7ED] border-[#FED7AA]',
      dot: 'text-[#EA580C]',
    };
  }
  if (latencyMs != null) {
    return {
      text: 'text-[#B91C1C]',
      wrap: 'bg-[#FEF2F2] border-[#FECACA]',
      dot: 'text-[#DC2626]',
    };
  }
  return {
    text: 'text-[#047857]',
    wrap: 'bg-[#ECFDF5] border-[#A7F3D0]',
    dot: 'text-[#059669]',
  };
}

export const VpnTunnelModal: React.FC<VpnTunnelModalProps> = ({
  isOpen,
  onClose,
  config,
  onChangeConfig,
  onOpenUrl,
}) => {
  const [status, setStatus] = useState<VpnStatusResponse | null>(null);
  const [liveSession, setLiveSession] = useState<ActiveVpnSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [regionFilter, setRegionFilter] = useState<'all' | GlobalDohRegion>('all');
  const [unfilteredOnly, setUnfilteredOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [probeInput, setProbeInput] = useState('');
  const [hasProbeText, setHasProbeText] = useState(false);
  const probeInputRef = React.useRef<HTMLInputElement>(null);
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeTargetResult | null>(null);
  const [dohLookupResult, setDohLookupResult] = useState<DohLookupResult | null>(null);
  const [dohLookupLoading, setDohLookupLoading] = useState(false);

  // Real client public IP (via api.ipify.org) and live network online state
  const [clientPublicIp, setClientPublicIp] = useState<string | null>(null);
  const [clientIpLoading, setClientIpLoading] = useState(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const proxyRoutingEnabled = config.proxyRouting !== false;
  const preventWebRtcLeakEnabled = config.preventWebRtcLeak !== false;
  const sendPrivacyHeadersEnabled = config.sendPrivacyHeaders !== false;

  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const fetchClientPublicIp = useCallback(async () => {
    setClientIpLoading(true);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch('https://api.ipify.org?format=json', {
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const data = (await res.json()) as { ip?: string };
        if (data?.ip) {
          setClientPublicIp(data.ip);
          return;
        }
      }
      const res64 = await fetch('https://api64.ipify.org?format=json');
      if (res64.ok) {
        const data64 = (await res64.json()) as { ip?: string };
        if (data64?.ip) setClientPublicIp(data64.ip);
      }
    } catch {
      // leave null transparently if blocked
    } finally {
      setClientIpLoading(false);
    }
  }, []);

  const checkTunnelStatus = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          apiUrl(forceRefresh ? '/api/vpn/status?refresh=1' : '/api/vpn/status')
        );
        if (!res.ok) throw new Error('تعذر فحص حالة النفق حالياً');
        const data = (await res.json()) as VpnStatusResponse;
        setStatus(data);
        if (data.session) setLiveSession(data.session);
      } catch (err: any) {
        setError(err?.message || 'تعذر الاتصال بخادم النفق');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const applyVpnConfigAndHandshake = useCallback(
    async (next: VpnTunnelConfig) => {
      onChangeConfig(next);
      setConnecting(true);
      setError(null);
      try {
        const endpoint = next.enabled ? '/api/vpn/connect' : '/api/vpn/disconnect';
        const res = await fetch(apiUrl(endpoint), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            doh: next.dohProvider,
            route: next.route,
            region: next.region || 'auto',
            proxyRouting: next.proxyRouting !== false,
            sendPrivacyHeaders: next.sendPrivacyHeaders !== false,
            preventWebRtcLeak: next.preventWebRtcLeak !== false,
          }),
        });
        if (!res.ok) throw new Error('تعذر تحديث اتصال خادم النفق');
        const data = await res.json();
        if (data?.session) setLiveSession(data.session as ActiveVpnSession);
        if (data?.ips || data?.geo) {
          setStatus((prev) =>
            prev
              ? {
                  ...prev,
                  ips: data.ips || prev.ips,
                  geo: data.geo !== undefined ? data.geo : prev.geo,
                  session: data.session || prev.session,
                }
              : prev
          );
        }
      } catch (err: any) {
        setError(err?.message || 'حدث خطأ أثناء مصافحة خادم VPN');
      } finally {
        setConnecting(false);
      }
    },
    [onChangeConfig]
  );

  useEffect(() => {
    if (isOpen) {
      void checkTunnelStatus(false);
      void fetchClientPublicIp();
    }
  }, [isOpen, checkTunnelStatus, fetchClientPublicIp]);

  const handleProbeTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = (probeInputRef.current?.value ?? probeInput).trim();
    if (!cleaned) return;
    setProbeLoading(true);
    setProbeResult(null);
    try {
      const qs = new URLSearchParams({
        url: cleaned,
        doh: config.enabled ? config.dohProvider : 'system',
        route: config.route,
        proxyRouting: proxyRoutingEnabled ? '1' : '0',
      });
      const res = await fetch(apiUrl(`/api/vpn/probe-target?${qs.toString()}`));
      const data = (await res.json()) as ProbeTargetResult;
      setProbeResult(data);
    } catch {
      setProbeResult({
        ok: false,
        reachable: false,
        url: cleaned,
        finalUrl: cleaned,
        host: cleaned,
        status: null,
        latencyMs: null,
        resolvedIp: null,
        dohProvider: config.dohProvider,
        dohNameAr: config.dohProvider,
        dohCountryAr: 'عالمي',
        error: 'تعذر إجراء فحص الاتصال بالموقع حالياً',
      });
    } finally {
      setProbeLoading(false);
    }
  };

  const handleDohOnlyLookup = async () => {
    const cleaned = (probeInputRef.current?.value ?? probeInput).trim() || 'example.com';
    setDohLookupLoading(true);
    setDohLookupResult(null);
    try {
      const qs = new URLSearchParams({
        host: cleaned,
        doh: config.enabled ? config.dohProvider : 'cloudflare',
      });
      const res = await fetch(apiUrl(`/api/vpn/doh-resolve?${qs.toString()}`));
      const data = (await res.json()) as DohLookupResult;
      setDohLookupResult(data);
    } catch {
      setDohLookupResult({
        ok: false,
        host: cleaned,
        error: 'تعذر الاتصال بخدمة DoH JSON API',
      });
    } finally {
      setDohLookupLoading(false);
    }
  };

  const filteredServers = useMemo(() => {
    const list = status?.dohProviders || [];
    const q = searchQuery.trim().toLowerCase();
    return list
      .filter((srv) => {
        if (unfilteredOnly && srv.id !== 'auto' && srv.filterMode !== 'unfiltered') return false;
        if (regionFilter !== 'all' && srv.id !== 'auto' && srv.region !== regionFilter) return false;
        if (!q) return true;
        return (
          srv.nameAr.toLowerCase().includes(q) ||
          srv.nameEn.toLowerCase().includes(q) ||
          (srv.countryAr || '').toLowerCase().includes(q) ||
          (srv.countryEn || '').toLowerCase().includes(q) ||
          (srv.countryCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.id === 'auto') return -1;
        if (b.id === 'auto') return 1;
        if (a.id === 'system') return 1;
        if (b.id === 'system') return -1;
        if (a.online !== b.online) return a.online ? -1 : 1;
        return (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999);
      });
  }, [status?.dohProviders, regionFilter, unfilteredOnly, searchQuery]);

  if (!isOpen) return null;

  const activeDoh = status?.dohProviders.find((p) => p.id === config.dohProvider);
  const effectiveRegion = config.region || 'auto';
  const onlineSummary =
    status?.onlineCount != null && status?.totalCount != null
      ? `${status.onlineCount}/${status.totalCount} خادم متصل`
      : null;
  const activeLatency = liveSession?.lastHandshakeLatencyMs ?? activeDoh?.latencyMs ?? null;
  const webRtcStatus = getWebRtcGuardStatus();

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="vpn-hc-surface w-full max-w-2xl bg-[#F8FAFC] border border-[#CBD5E1] rounded-2xl shadow-2xl overflow-hidden text-[#0F172A] max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — Pure White High Contrast */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
                config.enabled
                  ? 'bg-[#ECFDF5] border-[#6EE7B7] text-[#059669]'
                  : 'bg-[#F1F5F9] border-[#CBD5E1] text-[#475569]'
              }`}
            >
              {config.enabled ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-[#0F172A] truncate">
                شبكة النفق المشفر (VPN داخل المتصفح)
              </h2>
              <p className="text-[11px] sm:text-xs text-[#475569] truncate">
                توجيه حقيقي عبر DNS-over-HTTPS، بروكسي ويب اختياري، وحماية WebRTC
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0F172A] transition shrink-0 border border-[#E2E8F0]"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-5 overflow-y-auto space-y-4">
          {/* Primary Power Card */}
          <div className="p-4 rounded-2xl bg-white border border-[#E2E8F0] shadow-xs space-y-3">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      connecting
                        ? 'bg-[#EA580C] animate-pulse'
                        : config.enabled
                        ? 'bg-[#059669]'
                        : 'bg-[#94A3B8]'
                    }`}
                  />
                  <span className="text-sm font-extrabold text-[#0F172A]">
                    {connecting
                      ? 'جاري إجراء مصافحة DoH وتحديث التوجيه...'
                      : config.enabled
                      ? 'النفق المشفر نشط الآن'
                      : 'النفق متوقف مؤقتاً'}
                  </span>
                  {onlineSummary && (
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857]">
                      {onlineSummary}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#475569]">
                  {config.enabled
                    ? `الخادم النشط: ${liveSession?.dohNameAr || activeDoh?.nameAr || config.dohProvider}${
                        activeLatency != null ? ` · زمن استجابة DoH: ${activeLatency} ms` : ''
                      }`
                    : 'اضغط للتفعيل وتوجيه DNS عبر خادم مشفر حقيقي'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {status?.fastestProviderId && config.dohProvider !== 'auto' && (
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() =>
                      void applyVpnConfigAndHandshake({ ...config, enabled: true, dohProvider: 'auto' })
                    }
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#93C5FD] text-[#1D4ED8] flex items-center gap-1.5 transition disabled:opacity-50"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    <span>الأسرع</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() =>
                    void applyVpnConfigAndHandshake({ ...config, enabled: !config.enabled })
                  }
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-60 border ${
                    config.enabled
                      ? 'bg-[#059669] hover:bg-[#047857] border-[#047857] text-white'
                      : 'bg-[#0284C7] hover:bg-[#0369A1] border-[#0369A1] text-white'
                  }`}
                >
                  {connecting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{config.enabled ? 'إيقاف النفق' : 'تفعيل النفق'}</span>
                </button>
              </div>
            </div>

            {config.enabled &&
              liveSession &&
              (liveSession.tunneledRequests > 0 || liveSession.lastResolvedIp) && (
                <div className="pt-2.5 border-t border-[#E2E8F0] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-[#334155]">
                  <span>
                    الطلبات الممررة:{' '}
                    <strong className="text-[#047857] font-mono">
                      {liveSession.tunneledRequests}
                    </strong>
                  </span>
                  <span>
                    البيانات المنقولة:{' '}
                    <strong className="text-[#0284C7] font-mono" dir="ltr">
                      {liveSession.tunneledBytes >= 1024 * 1024
                        ? `${(liveSession.tunneledBytes / (1024 * 1024)).toFixed(2)} MB`
                        : `${Math.max(1, Math.round(liveSession.tunneledBytes / 1024))} KB`}
                    </strong>
                  </span>
                  {liveSession.lastResolvedIp && (
                    <span className="truncate">
                      آخر عنوان DoH:{' '}
                      <strong className="text-[#0F172A] font-mono" dir="ltr">
                        {liveSession.lastHost ? `${liveSession.lastHost} → ` : ''}
                        {liveSession.lastResolvedIp}
                      </strong>
                    </span>
                  )}
                </div>
              )}
          </div>

          {/* Accurate Real Connection & IP Status */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#0284C7]" />
                حالة الاتصال الحقيقية وعناوين الشبكة
              </span>
              <button
                type="button"
                onClick={() => {
                  void checkTunnelStatus(true);
                  void fetchClientPublicIp();
                }}
                disabled={loading || clientIpLoading}
                className="text-[11.5px] font-bold text-[#0284C7] hover:text-[#0369A1] flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading || clientIpLoading ? 'animate-spin' : ''}`} />
                <span>إعادة الفحص</span>
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-[#DC2626]" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-xl bg-white border border-[#E2E8F0] space-y-0.5">
                <span className="text-[10.5px] font-semibold text-[#475569] flex items-center gap-1">
                  {browserOnline ? (
                    <Wifi className="w-3 h-3 text-[#059669]" />
                  ) : (
                    <WifiOff className="w-3 h-3 text-[#DC2626]" />
                  )}
                  حالة الشبكة
                </span>
                <p
                  className={`text-xs font-extrabold ${
                    browserOnline ? 'text-[#047857]' : 'text-[#B91C1C]'
                  }`}
                >
                  {browserOnline ? 'متصل بالإنترنت' : 'غير متصل'}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E2E8F0] space-y-0.5">
                <span className="text-[10.5px] font-semibold text-[#475569]">
                  IP العام (ipify.org)
                </span>
                <p className="text-xs font-mono font-bold text-[#0F172A] truncate" dir="ltr">
                  {clientIpLoading && !clientPublicIp ? '...' : clientPublicIp || 'غير متاح'}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E2E8F0] space-y-0.5">
                <span className="text-[10.5px] font-semibold text-[#475569]">بوابة الخادم IPv4</span>
                <p className="text-xs font-mono font-bold text-[#047857] truncate" dir="ltr">
                  {loading && !status ? '...' : status?.ips.ipv4 || 'غير متاح'}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E2E8F0] space-y-0.5">
                <span className="text-[10.5px] font-semibold text-[#475569]">موقع البوابة</span>
                <p className="text-xs font-bold text-[#0F172A] truncate">
                  {loading && !status
                    ? '...'
                    : status?.geo?.country
                    ? `${status.geo.country}${status.geo.city ? ` · ${status.geo.city}` : ''}`
                    : 'غير محدد'}
                </p>
              </div>
            </div>
          </div>

          {/* Privacy & Leak Protection Toggles */}
          <div className="p-3.5 rounded-2xl bg-white border border-[#E2E8F0] space-y-2.5">
            <div className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
              <EyeOff className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>حماية الخصوصية ومنع التسريب وتوجيه البروكسي</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  void applyVpnConfigAndHandshake({
                    ...config,
                    preventWebRtcLeak: !preventWebRtcLeakEnabled,
                  })
                }
                className={`p-2.5 rounded-xl border text-right transition flex flex-col gap-1 ${
                  preventWebRtcLeakEnabled
                    ? 'bg-[#059669] border-[#047857] text-white'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] font-bold">منع تسريب WebRTC</span>
                  {preventWebRtcLeakEnabled && <Check className="w-4 h-4 shrink-0 text-white" />}
                </div>
                <span
                  className={`text-[10px] leading-snug ${
                    preventWebRtcLeakEnabled ? 'text-white/90' : 'text-[#475569]'
                  }`}
                >
                  {webRtcStatus.active
                    ? 'مفعّل فعلياً — يحجب كشف IP المحلي'
                    : 'إيقاف فلترة مرشحي host في WebRTC'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void applyVpnConfigAndHandshake({
                    ...config,
                    sendPrivacyHeaders: !sendPrivacyHeadersEnabled,
                  })
                }
                className={`p-2.5 rounded-xl border text-right transition flex flex-col gap-1 ${
                  sendPrivacyHeadersEnabled
                    ? 'bg-[#059669] border-[#047857] text-white'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] font-bold">DNT &amp; Sec-GPC</span>
                  {sendPrivacyHeadersEnabled && <Check className="w-4 h-4 shrink-0 text-white" />}
                </div>
                <span
                  className={`text-[10px] leading-snug ${
                    sendPrivacyHeadersEnabled ? 'text-white/90' : 'text-[#475569]'
                  }`}
                >
                  إرسال ترويسات الخصوصية وتدوير User-Agent
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void applyVpnConfigAndHandshake({
                    ...config,
                    proxyRouting: !proxyRoutingEnabled,
                  })
                }
                className={`p-2.5 rounded-xl border text-right transition flex flex-col gap-1 ${
                  proxyRoutingEnabled
                    ? 'bg-[#0284C7] border-[#0369A1] text-white'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] font-bold">بروكسي ويب مجاني</span>
                  {proxyRoutingEnabled && <Check className="w-4 h-4 shrink-0 text-white" />}
                </div>
                <span
                  className={`text-[10px] leading-snug ${
                    proxyRoutingEnabled ? 'text-white/90' : 'text-[#475569]'
                  }`}
                >
                  تمرير احتياطي عبر AllOrigins / Jina عند الحجب
                </span>
              </button>
            </div>
          </div>

          {/* Live DoH Lookup & Site Unblock Tester */}
          <form
            onSubmit={handleProbeTarget}
            className="p-3.5 rounded-2xl bg-white border border-[#E2E8F0] space-y-2.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0F172A]">
              <Activity className="w-3.5 h-3.5 text-[#059669]" />
              <span>فحص موقع فعلي وحل DNS المشفر (DoH JSON API)</span>
            </div>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <ImeSafeInput
                inputRef={probeInputRef}
                type="text"
                value={probeInput}
                onValueChange={(nextVal) => setProbeInput(nextVal)}
                onPresenceChange={(hasText) => setHasProbeText(hasText)}
                dir="auto"
                lang="ar"
                autoComplete="off"
                autoCorrect="off"
                placeholder="example.com أو wikipedia.org"
                className="flex-1 min-w-[160px] px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs font-medium text-[#0F172A] caret-[#0284C7] placeholder-[#64748B] outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20"
              />
              <button
                type="button"
                disabled={dohLookupLoading}
                onClick={() => void handleDohOnlyLookup()}
                className="px-3 py-2 rounded-xl bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] text-[#0F172A] text-xs font-bold flex items-center gap-1.5 shrink-0 transition disabled:opacity-50"
              >
                {dohLookupLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0284C7]" />
                ) : (
                  <Server className="w-3.5 h-3.5 text-[#0284C7]" />
                )}
                <span>فحص DoH</span>
              </button>
              <button
                type="submit"
                disabled={probeLoading || (!probeInput.trim() && !hasProbeText)}
                className="px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] border border-[#0369A1] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
              >
                {probeLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>فحص الموقع</span>
              </button>
            </div>

            {dohLookupResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  dohLookupResult.ok
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#0F172A]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold">
                      {dohLookupResult.ok ? 'تم حل النطاق مشفراً عبر DoH' : 'فشل حل DoH'}
                    </span>
                    {dohLookupResult.latencyMs != null && (
                      <span
                        dir="ltr"
                        className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded border ${
                          dohLookupResult.latencyMs < 100
                            ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                            : dohLookupResult.latencyMs < 300
                            ? 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]'
                            : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                        }`}
                      >
                        {dohLookupResult.latencyMs} ms
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#334155] font-mono break-all" dir="ltr">
                    {dohLookupResult.ok
                      ? `${dohLookupResult.host} → ${dohLookupResult.ip} (${dohLookupResult.serverNameAr || dohLookupResult.serverId})`
                      : dohLookupResult.error}
                  </p>
                </div>
              </div>
            )}

            {probeResult && (
              <div
                className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  probeResult.reachable
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F172A]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold">
                      {probeResult.reachable
                        ? probeResult.viaProxy
                          ? `متاح عبر البروكسي المجاني (${probeResult.proxyGateway})`
                          : 'متاح للفتح المباشر عبر النفق'
                        : 'تعذر الوصول للموقع'}
                    </span>
                    {probeResult.status != null && (
                      <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#0F172A]">
                        HTTP {probeResult.status}
                      </span>
                    )}
                    {probeResult.latencyMs != null && (
                      <span
                        dir="ltr"
                        className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded bg-white border border-[#A7F3D0] text-[#047857]"
                      >
                        {probeResult.latencyMs} ms
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#334155] truncate">
                    {probeResult.error
                      ? probeResult.error
                      : `DNS: ${probeResult.dohNameAr} (${probeResult.dohCountryAr})${
                          probeResult.resolvedIp ? ` · ${probeResult.resolvedIp}` : ''
                        }${probeResult.privacyHeadersSent ? ' · DNT/GPC ✓' : ''}`}
                  </p>
                </div>
                {onOpenUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUrl(probeResult.proxyUrl || probeResult.finalUrl || probeResult.url);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-[11.5px] font-bold flex items-center gap-1 shrink-0 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{probeResult.viaProxy ? 'فتح عبر البروكسي' : 'فتح عبر النفق'}</span>
                  </button>
                )}
              </div>
            )}
          </form>

          {/* World Servers Directory (High-Contrast White Cards) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#059669]" />
                قائمة سيرفرات التشفير (DNS over HTTPS)
              </span>
              <span className="text-[11px] font-semibold text-[#475569]">
                مرتّبة حسب أسرع استجابة حقيقية (Ping)
              </span>
            </div>

            {/* Region Filter Tabs + Search */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {REGION_TABS.map((tab) => {
                  const active = regionFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRegionFilter(tab.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border transition ${
                        active
                          ? 'bg-[#0284C7] border-[#0369A1] text-white'
                          : 'bg-white border-[#CBD5E1] text-[#0F172A] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setUnfilteredOnly((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border transition ${
                    unfilteredOnly
                      ? 'bg-[#059669] border-[#047857] text-white'
                      : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857] hover:bg-[#D1FAE5]'
                  }`}
                >
                  بدون حجب فقط
                </button>
              </div>
              <div className="relative sm:w-44 shrink-0">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <ImeSafeInput
                  type="text"
                  value={searchQuery}
                  onValueChange={(nextVal) => setSearchQuery(nextVal)}
                  dir="auto"
                  lang="ar"
                  autoComplete="off"
                  autoCorrect="off"
                  placeholder="ابحث بدولة أو خادم..."
                  className="bidi-safe w-full pr-8 pl-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] text-[11.5px] font-medium text-[#0F172A] caret-[#0284C7] placeholder-[#64748B] outline-none focus:border-[#0284C7]"
                />
              </div>
            </div>

            {/* Servers List */}
            <div className="space-y-1.5 max-h-64 overflow-y-auto pl-0.5">
              {filteredServers.map((prov) => {
                const selected = config.dohProvider === prov.id;
                const badge = prov.filterMode ? FILTER_LABELS[prov.filterMode] : null;
                const pingStyle = getPingBadgeClasses(prov.latencyMs, prov.online, selected);
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() =>
                      void applyVpnConfigAndHandshake({
                        ...config,
                        enabled: true,
                        dohProvider: prov.id,
                      })
                    }
                    className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-right transition ${
                      selected
                        ? 'bg-[#0284C7] border-[#0369A1] text-white shadow-sm'
                        : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:bg-[#F8FAFC] hover:border-[#94A3B8]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2
                        className={`w-4.5 h-4.5 shrink-0 ${
                          selected ? 'text-white' : 'text-[#CBD5E1]'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-xs font-extrabold truncate ${
                              selected ? 'text-white' : 'text-[#0F172A]'
                            }`}
                          >
                            {prov.nameAr}
                          </span>
                          {prov.countryCode && (
                            <span
                              className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                                selected
                                  ? 'bg-white/20 text-white border-white/35'
                                  : 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]'
                              }`}
                            >
                              {prov.countryCode}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span
                            className={`text-[11px] font-medium truncate ${
                              selected ? 'text-white/90' : 'text-[#475569]'
                            }`}
                          >
                            {prov.countryAr || 'عالمي'}
                          </span>
                          {badge && prov.id !== 'auto' && prov.id !== 'system' && (
                            <span
                              className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border ${
                                selected ? badge.selectedCls : badge.idleCls
                              }`}
                            >
                              {badge.label}
                            </span>
                          )}
                          {prov.id !== 'auto' && prov.id !== 'system' && (
                            <span
                              className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                                selected
                                  ? 'bg-white/20 text-white border-white/35'
                                  : 'bg-[#F8FAFC] text-[#0369A1] border-[#BAE6FD]'
                              }`}
                            >
                              {prov.protocol === 'wire' ? 'HTTP/2' : 'JSON'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`flex items-center gap-1 text-[11px] font-mono font-bold px-2 py-1 rounded-lg border shrink-0 ${pingStyle.wrap}`}
                      dir="ltr"
                    >
                      <Zap className={`w-3 h-3 ${pingStyle.dot}`} />
                      <span className={pingStyle.text}>
                        {prov.latencyMs != null
                          ? `${prov.latencyMs} ms`
                          : prov.online
                          ? 'Active'
                          : 'Offline'}
                      </span>
                    </div>
                  </button>
                );
              })}
              {filteredServers.length === 0 && (
                <p className="text-center text-xs font-semibold text-[#475569] py-5 bg-white rounded-xl border border-[#E2E8F0]">
                  لا توجد سيرفرات مطابقة للبحث
                </p>
              )}
            </div>
          </div>

          {/* Route / Protocol & Region Profile Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <Network className="w-3.5 h-3.5 text-[#059669]" />
                مسار الاتصال وتدوير User-Agent
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  status?.routes || [
                    {
                      id: 'auto' as TunnelRouteId,
                      labelAr: 'تلقائي (تبديل متعدد IPv4/IPv6)',
                      labelEn: 'Auto',
                    },
                    { id: 'ipv4' as TunnelRouteId, labelAr: 'IPv4 مباشر', labelEn: 'IPv4' },
                    { id: 'ipv6' as TunnelRouteId, labelAr: 'IPv6 مباشر', labelEn: 'IPv6' },
                    {
                      id: 'firefox' as TunnelRouteId,
                      labelAr: 'ملف متصفح Firefox',
                      labelEn: 'Firefox',
                    },
                    {
                      id: 'safari' as TunnelRouteId,
                      labelAr: 'ملف متصفح Safari',
                      labelEn: 'Safari',
                    },
                  ]
                ).map((rt) => {
                  const selected = config.route === rt.id;
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => void applyVpnConfigAndHandshake({ ...config, route: rt.id })}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold text-right flex items-center justify-between gap-2 transition ${
                        selected
                          ? 'bg-[#059669] border-[#047857] text-white shadow-xs'
                          : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:bg-[#F1F5F9] hover:border-[#94A3B8]'
                      }`}
                    >
                      <span className="truncate">{rt.labelAr}</span>
                      {selected && <Check className="w-4 h-4 shrink-0 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#0284C7]" />
                ملف لغة ومنطقة التصفح
              </span>
              <div className="grid grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pl-0.5">
                {(
                  status?.regionProfiles || [
                    { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto', acceptLang: 'auto' },
                    {
                      id: 'ar',
                      labelAr: 'العربية (عام)',
                      labelEn: 'Arabic',
                      acceptLang: 'ar-SA,ar;q=0.95,en;q=0.6',
                    },
                    { id: 'de', labelAr: 'ألمانيا (DE)', labelEn: 'Germany (DE)', acceptLang: 'de-DE' },
                    { id: 'nl', labelAr: 'هولندا (NL)', labelEn: 'Netherlands (NL)', acceptLang: 'nl-NL' },
                    { id: 'ch', labelAr: 'سويسرا (CH)', labelEn: 'Switzerland (CH)', acceptLang: 'de-CH' },
                    { id: 'gb', labelAr: 'بريطانيا (UK)', labelEn: 'UK (EN)', acceptLang: 'en-GB' },
                    { id: 'fr', labelAr: 'فرنسا (FR)', labelEn: 'France (FR)', acceptLang: 'fr-FR' },
                    { id: 'es', labelAr: 'إسبانيا (ES)', labelEn: 'Spain (ES)', acceptLang: 'es-ES' },
                    { id: 'it', labelAr: 'إيطاليا (IT)', labelEn: 'Italy (IT)', acceptLang: 'it-IT' },
                    { id: 'se', labelAr: 'السويد (SE)', labelEn: 'Sweden (SE)', acceptLang: 'sv-SE' },
                    { id: 'fi', labelAr: 'فنلندا (FI)', labelEn: 'Finland (FI)', acceptLang: 'fi-FI' },
                    { id: 'pl', labelAr: 'بولندا (PL)', labelEn: 'Poland (PL)', acceptLang: 'pl-PL' },
                    { id: 'cz', labelAr: 'التشيك (CZ)', labelEn: 'Czechia (CZ)', acceptLang: 'cs-CZ' },
                    { id: 'tr', labelAr: 'تركيا (TR)', labelEn: 'Turkey (TR)', acceptLang: 'tr-TR' },
                    { id: 'us', labelAr: 'أمريكا (US)', labelEn: 'US (EN)', acceptLang: 'en-US' },
                    { id: 'ca', labelAr: 'كندا (CA)', labelEn: 'Canada (CA)', acceptLang: 'en-CA' },
                    { id: 'br', labelAr: 'البرازيل (BR)', labelEn: 'Brazil (BR)', acceptLang: 'pt-BR' },
                    { id: 'mx', labelAr: 'المكسيك (MX)', labelEn: 'Mexico (MX)', acceptLang: 'es-MX' },
                    { id: 'jp', labelAr: 'اليابان (JP)', labelEn: 'Japan (JP)', acceptLang: 'ja-JP' },
                    { id: 'kr', labelAr: 'كوريا (KR)', labelEn: 'South Korea (KR)', acceptLang: 'ko-KR' },
                    { id: 'sg', labelAr: 'سنغافورة (SG)', labelEn: 'Singapore (SG)', acceptLang: 'en-SG' },
                    { id: 'in', labelAr: 'الهند (IN)', labelEn: 'India (IN)', acceptLang: 'en-IN' },
                    { id: 'au', labelAr: 'أستراليا (AU)', labelEn: 'Australia (AU)', acceptLang: 'en-AU' },
                  ]
                ).map((reg) => {
                  const selected = effectiveRegion === reg.id;
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() =>
                        void applyVpnConfigAndHandshake({ ...config, enabled: true, region: reg.id })
                      }
                      className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold text-right flex items-center justify-between gap-1 truncate transition ${
                        selected
                          ? 'bg-[#0284C7] border-[#0369A1] text-white'
                          : 'bg-white border-[#E2E8F0] text-[#0F172A] hover:bg-[#F1F5F9] hover:border-[#94A3B8]'
                      }`}
                    >
                      <span className="truncate">{reg.labelAr}</span>
                      {selected && <Check className="w-3.5 h-3.5 shrink-0 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Transparent Technical Note */}
          <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-[11.5px] text-[#1E3A8A] leading-relaxed flex items-start gap-2">
            <Shield className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
            <span>
              تعتمد هذه الميزة على قدرات المتصفح الفعلية والمجانية: تشفير وحل أسماء النطاقات عبر <strong>DNS-over-HTTPS</strong> (مثل Cloudflare وGoogle وQuad9)، وتمرير اختياري عبر بوابات <strong>Web Proxy</strong> مفتوحة عند حجب الاتصال المباشر، وتقليل التتبع عبر <strong>DNT/Sec-GPC</strong> وتدوير <strong>User-Agent</strong> ومنع تسريب <strong>WebRTC</strong>. أما تغيير عنوان IP العام للنظام بالكامل فيتطلب تطبيق VPN على مستوى نظام التشغيل.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0 bg-white">
          <span className="text-[11px] font-semibold text-[#475569] truncate">
            {status?.geo?.org ? `الشبكة المضيفة للبوابة: ${status.geo.org}` : 'بوابة WebNova المشفرة'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold transition shrink-0"
          >
            تم
          </button>
        </div>
      </div>
    </div>
  );
};
