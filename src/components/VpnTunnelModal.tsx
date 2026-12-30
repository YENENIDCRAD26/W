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
} from 'lucide-react';
import { apiUrl } from '../utils/apiBase';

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

const FILTER_LABELS: Record<DohFilterMode, { label: string; cls: string }> = {
  unfiltered: { label: 'بدون حجب', cls: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/50' },
  privacy: { label: 'خصوصية', cls: 'bg-sky-950/70 text-sky-300 border-sky-700/50' },
  adblock: { label: 'حظر إعلانات', cls: 'bg-purple-950/70 text-purple-300 border-purple-700/50' },
  security: { label: 'حماية تصيد', cls: 'bg-amber-950/70 text-amber-300 border-amber-700/50' },
};

function getLatencyColor(latencyMs: number | null, online: boolean): string {
  if (!online) return 'text-rose-400';
  if (latencyMs == null) return 'text-sky-300';
  if (latencyMs < 150) return 'text-emerald-300';
  if (latencyMs < 350) return 'text-amber-300';
  return 'text-sky-300';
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
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeResult, setProbeResult] = useState<ProbeTargetResult | null>(null);

  const checkTunnelStatus = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl(forceRefresh ? '/api/vpn/status?refresh=1' : '/api/vpn/status'));
      if (!res.ok) throw new Error('تعذر فحص حالة النفق حالياً');
      const data = (await res.json()) as VpnStatusResponse;
      setStatus(data);
      if (data.session) setLiveSession(data.session);
    } catch (err: any) {
      setError(err?.message || 'تعذر الاتصال بخادم النفق');
    } finally {
      setLoading(false);
    }
  }, []);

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
    }
  }, [isOpen, checkTunnelStatus]);

  const handleProbeTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = probeInput.trim();
    if (!cleaned) return;
    setProbeLoading(true);
    setProbeResult(null);
    try {
      const qs = new URLSearchParams({
        url: cleaned,
        doh: config.enabled ? config.dohProvider : 'system',
        route: config.route,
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
      ? `${status.onlineCount}/${status.totalCount} خادم عالمي متصل`
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="w-full max-w-2xl bg-[#0f172a] border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden text-slate-100 max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-[#0b1120]">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
                config.enabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {config.enabled ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                شبكة النفق المشفر العالمية (VPN داخل المتصفح)
              </h2>
              <p className="text-[11px] sm:text-[11.5px] text-slate-400 truncate">
                توجيه مشفر عبر سيرفرات DoH عالمية وتبديل متعدد المسارات لتجاوز القيود فعلياً
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Primary Power Toggle Card */}
          <div className="p-4 rounded-2xl bg-[#090d16] border border-slate-800 space-y-2.5">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      connecting ? 'bg-amber-400 animate-pulse' : config.enabled ? 'bg-emerald-400' : 'bg-slate-500'
                    }`}
                  />
                  <span className="text-sm font-bold text-white">
                    {connecting
                      ? 'جاري إجراء مصافحة DoH وتفعيل النفق...'
                      : config.enabled
                      ? 'خادم VPN متصل ويعمل فعلياً الآن'
                      : 'النفق متوقف مؤقتاً'}
                  </span>
                  {onlineSummary && (
                    <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-700/50 text-emerald-300">
                      {onlineSummary}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400">
                  {config.enabled
                    ? `الخادم النشط: ${liveSession?.dohNameAr || activeDoh?.nameAr || config.dohProvider}${
                        (liveSession?.lastHandshakeLatencyMs ?? activeDoh?.latencyMs) != null
                          ? ` · مصافحة ${liveSession?.lastHandshakeLatencyMs ?? activeDoh?.latencyMs} مللي ثانية`
                          : ''
                      }`
                    : 'اضغط للتفعيل ومزامنة التوجيه المشفر عبر خادم النفق الحقيقي'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {status?.fastestProviderId && config.dohProvider !== 'auto' && (
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => void applyVpnConfigAndHandshake({ ...config, enabled: true, dohProvider: 'auto' })}
                    className="px-3 py-2 rounded-xl text-[11px] font-bold bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 flex items-center gap-1 transition disabled:opacity-50"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    <span>الأسرع</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void applyVpnConfigAndHandshake({ ...config, enabled: !config.enabled })}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 disabled:opacity-60 ${
                    config.enabled
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-sky-600 hover:bg-sky-500 text-white'
                  }`}
                >
                  {connecting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{config.enabled ? 'إيقاف' : 'تفعيل الآن'}</span>
                </button>
              </div>
            </div>

            {config.enabled && liveSession && (liveSession.tunneledRequests > 0 || liveSession.lastResolvedIp) && (
              <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
                <span>
                  الطلبات الممررة عبر النفق: <strong className="text-emerald-300 font-mono">{liveSession.tunneledRequests}</strong>
                </span>
                <span>
                  البيانات المنقولة:{' '}
                  <strong className="text-sky-300 font-mono" dir="ltr">
                    {liveSession.tunneledBytes >= 1024 * 1024
                      ? `${(liveSession.tunneledBytes / (1024 * 1024)).toFixed(2)} MB`
                      : `${Math.max(1, Math.round(liveSession.tunneledBytes / 1024))} KB`}
                  </strong>
                </span>
                {liveSession.lastResolvedIp && (
                  <span className="truncate">
                    آخر توجيه DoH:{' '}
                    <strong className="text-emerald-300 font-mono" dir="ltr">
                      {liveSession.lastHost ? `${liveSession.lastHost} → ` : ''}
                      {liveSession.lastResolvedIp}
                    </strong>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Real Server Egress IPs & Detected GeoIP Location */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-sky-400" />
                بوابة الخروج الفعلية والموقع الجغرافي الحقيقي
              </span>
              <button
                type="button"
                onClick={() => void checkTunnelStatus(true)}
                disabled={loading}
                className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>فحص جميع السيرفرات</span>
              </button>
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-800/60 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-0.5">
                <span className="text-[10.5px] text-slate-400">IPv4 الفعلي</span>
                <p className="text-xs font-mono text-emerald-300 truncate" dir="ltr">
                  {loading && !status ? '...' : status?.ips.ipv4 || 'غير متاح'}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-0.5">
                <span className="text-[10.5px] text-slate-400">IPv6 الفعلي</span>
                <p className="text-xs font-mono text-sky-300 truncate" dir="ltr">
                  {loading && !status ? '...' : status?.ips.ipv6 || 'غير متاح'}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-0.5">
                <span className="text-[10.5px] text-slate-400">الموقع الفعلي للبوابة</span>
                <p className="text-xs font-semibold text-slate-100 truncate">
                  {loading && !status
                    ? '...'
                    : status?.geo?.country
                    ? `${status.geo.country}${status.geo.city ? ` · ${status.geo.city}` : ''}`
                    : 'غير محدد'}
                </p>
              </div>
            </div>
          </div>

          {/* Live Site Unblock & Connectivity Tester */}
          <form onSubmit={handleProbeTarget} className="p-3.5 rounded-2xl bg-[#090d16] border border-slate-800 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span>فحص فتح موقع فعلي عبر النفق الآن</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={probeInput}
                onChange={(e) => setProbeInput(e.target.value)}
                dir="ltr"
                placeholder="example.com أو wikipedia.org أو ahmia.fi"
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={probeLoading || !probeInput.trim()}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
              >
                {probeLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>فحص</span>
              </button>
            </div>
            {probeResult && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  probeResult.reachable
                    ? 'bg-emerald-950/35 border-emerald-700/50 text-emerald-100'
                    : 'bg-rose-950/35 border-rose-700/50 text-rose-100'
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold">
                      {probeResult.reachable ? 'متاح للفتح عبر النفق' : 'تعذر الوصول المباشر'}
                    </span>
                    {probeResult.status != null && (
                      <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-black/30">
                        HTTP {probeResult.status}
                      </span>
                    )}
                    {probeResult.latencyMs != null && (
                      <span className="font-mono text-[10.5px] text-emerald-300" dir="ltr">
                        {probeResult.latencyMs} ms
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300 truncate">
                    {probeResult.error
                      ? probeResult.error
                      : `DNS: ${probeResult.dohNameAr} (${probeResult.dohCountryAr})${
                          probeResult.resolvedIp ? ` · ${probeResult.resolvedIp}` : ''
                        }`}
                  </p>
                </div>
                {onOpenUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUrl(probeResult.finalUrl || probeResult.url);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 shrink-0 transition"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>فتح عبر النفق</span>
                  </button>
                )}
              </div>
            )}
          </form>

          {/* World Servers Directory (Global DoH Encrypted DNS Network) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-emerald-400" />
                سيرفرات التشفير العالمية (DNS over HTTPS)
              </span>
              <span className="text-[10.5px] text-slate-400">
                مرتّبة حسب أسرع استجابة فعلية
              </span>
            </div>

            {/* Region Filter Tabs + Search */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                {REGION_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRegionFilter(tab.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap border transition ${
                      regionFilter === tab.id
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setUnfilteredOnly((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border transition ${
                    unfilteredOnly
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : 'bg-slate-900 border-slate-800 text-emerald-300 hover:bg-slate-800'
                  }`}
                >
                  بدون حجب فقط
                </button>
              </div>
              <div className="relative sm:w-44 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث بدولة أو خادم..."
                  className="w-full pr-8 pl-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11.5px] text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            {/* Servers List */}
            <div className="space-y-1.5 max-h-64 overflow-y-auto pl-0.5">
              {filteredServers.map((prov) => {
                const selected = config.dohProvider === prov.id;
                const badge = prov.filterMode ? FILTER_LABELS[prov.filterMode] : null;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => void applyVpnConfigAndHandshake({ ...config, enabled: true, dohProvider: prov.id })}
                    className={`w-full px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-right transition ${
                      selected
                        ? 'bg-sky-600/15 border-sky-500/70 text-white'
                        : 'bg-slate-900/75 border-slate-800 text-slate-300 hover:bg-slate-800/80'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2
                        className={`w-4 h-4 shrink-0 ${selected ? 'text-sky-400' : 'text-slate-600'}`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold truncate">{prov.nameAr}</span>
                          {prov.countryCode && (
                            <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/80">
                              {prov.countryCode}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className="text-[10.5px] text-slate-400 truncate">
                            {prov.countryAr || 'عالمي'}
                          </span>
                          {badge && prov.id !== 'auto' && prov.id !== 'system' && (
                            <span className={`text-[9.5px] font-semibold px-1.5 py-0.5 rounded border ${badge.cls}`}>
                              {badge.label}
                            </span>
                          )}
                          {prov.id !== 'auto' && prov.id !== 'system' && (
                            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-800/80 text-sky-300 border border-slate-700/70">
                              {prov.protocol === 'wire' ? 'HTTP/2' : 'JSON'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono shrink-0" dir="ltr">
                      <Zap className={`w-3 h-3 ${prov.online ? 'text-emerald-400' : 'text-rose-400'}`} />
                      <span className={getLatencyColor(prov.latencyMs, prov.online)}>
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
                <p className="text-center text-xs text-slate-400 py-5">لا توجد سيرفرات مطابقة للبحث</p>
              )}
            </div>
          </div>

          {/* Route / Multi-Profile Egress Failover */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Network className="w-3.5 h-3.5 text-purple-400" />
                مسار الاتصال وتبديل البروتوكول
              </span>
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  status?.routes || [
                    { id: 'auto' as TunnelRouteId, labelAr: 'تلقائي (تبديل متعدد IPv4/IPv6)', labelEn: 'Auto' },
                    { id: 'ipv4' as TunnelRouteId, labelAr: 'IPv4 مباشر', labelEn: 'IPv4' },
                    { id: 'ipv6' as TunnelRouteId, labelAr: 'IPv6 مباشر', labelEn: 'IPv6' },
                    { id: 'firefox' as TunnelRouteId, labelAr: 'ملف متصفح Firefox', labelEn: 'Firefox' },
                    { id: 'safari' as TunnelRouteId, labelAr: 'ملف متصفح Safari', labelEn: 'Safari' },
                  ]
                ).map((rt) => {
                  const selected = config.route === rt.id;
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => void applyVpnConfigAndHandshake({ ...config, route: rt.id })}
                      className={`px-3 py-1.5 rounded-xl border text-[11.5px] font-semibold text-right transition ${
                        selected
                          ? 'bg-purple-600/20 border-purple-500/60 text-purple-100'
                          : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {rt.labelAr}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-sky-400" />
                ملف لغة ومنطقة التصفح
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  status?.regionProfiles || [
                    { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto', acceptLang: 'auto' },
                    { id: 'ar', labelAr: 'العربية (عام)', labelEn: 'Arabic', acceptLang: 'ar-SA,ar;q=0.95,en;q=0.6' },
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
                      onClick={() => void applyVpnConfigAndHandshake({ ...config, enabled: true, region: reg.id })}
                      className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold text-right truncate transition ${
                        selected
                          ? 'bg-sky-600/20 border-sky-500/60 text-sky-100'
                          : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {reg.labelAr}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Honest Scope Explanation */}
          <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-[11px] text-slate-400 leading-relaxed flex items-start gap-2">
            <Shield className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              يستخدم النفق المدمج شبكة سيرفرات DNS-over-HTTPS عالمية حقيقية مع تبديل تلقائي بين المسارات (IPv4/IPv6 وملفات المتصفح) لتصفح المواقع داخل التطبيق دون حجب، مع عرض عنوان وموقع بوابة الخروج الفعلي للخادم. تغيير عنوان IP الفعلي إلى دولة محددة خارج نطاق هذا الخادم أو حماية تطبيقات الجهاز الأخرى يتطلب تطبيق VPN على مستوى نظام التشغيل.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0 bg-[#0b1120]">
          <span className="text-[11px] text-slate-400 truncate">
            {status?.geo?.org ? `الشبكة المضيفة: ${status.geo.org}` : 'بوابة Alaghalab المشفرة'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition shrink-0"
          >
            تم
          </button>
        </div>
      </div>
    </div>
  );
};
