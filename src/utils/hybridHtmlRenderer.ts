import { apiUrl } from './apiBase';

export interface FeedArticle {
  id: string;
  title: string;
  url: string;
  source: string;
  pubDate: string;
  summary: string;
}

export interface ParsedFeed {
  feedTitle: string;
  feedUrl: string;
  feedDescription: string;
  items: FeedArticle[];
}

export interface HybridHtmlResult {
  kind: 'html' | 'feed';
  html: string;
  feed?: ParsedFeed;
  finalUrl: string;
  title: string;
  source: 'server' | 'allorigins' | 'corsproxy' | 'codetabs';
}

const HYBRID_HTML_CACHE_MAX = 25;
const HYBRID_HTML_CACHE_TTL_MS = 5 * 60 * 1000;
const hybridHtmlCache = new Map<string, { data: HybridHtmlResult; expiresAt: number }>();

const HEAVY_TRACKER_SCRIPT_RE =
  /<script\b[^>]*\bsrc=["'][^"']*(googlesyndication|doubleclick|googletagmanager|google-analytics|adsbygoogle|connect\.facebook\.net|analytics\.tiktok|taboola|outbrain|criteo|popads|adnxs|mc\.yandex\.ru|hotjar|clarity\.ms|scorecardresearch|quantserve|amazon-adsystem|rubiconproject|pubmatic|openx|adservice\.google|mgid|revcontent|yandex\.ru\/ads|popcash|propellerads|exoclick|juicyads|trafficjunky|pagead2|adsterra|clickadu|hilltopads)[^"']*["'][^>]*>[\s\S]*?<\/script>/gi;

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeBasicEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function stripTags(input: string): string {
  return decodeBasicEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitle(rawHtml: string, fallback: string): string {
  const match = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match || !match[1]) return fallback;
  return stripTags(match[1]).slice(0, 120) || fallback;
}

function getHostnameSafe(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

export function isFeedUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    const search = parsed.search.toLowerCase();
    if (host === 'news.google.com' && (path === '/rss' || path.startsWith('/rss/'))) {
      return true;
    }
    if (/\.(rss|xml|atom)$/i.test(path)) return true;
    if (/\/(rss|feed|atom)(\/|$)/i.test(path)) return true;
    if (/[?&](format|output|alt)=(rss|atom|xml)\b/i.test(search)) return true;
  } catch {
    return false;
  }
  return false;
}

export function isXmlFeedContent(rawText: string, contentType = ''): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('rss+xml') || ct.includes('atom+xml') || ct.includes('application/xml') || ct.includes('text/xml')) {
    return /<(rss|feed|rdf:rdf|channel|entry)\b/i.test(rawText.slice(0, 2500));
  }
  const head = rawText.trimStart().slice(0, 1800);
  if (/^<\?xml\b/i.test(head) && /<(rss|feed|rdf:rdf|channel|entry)\b/i.test(head)) {
    return true;
  }
  return /^<(rss|feed|rdf:rdf)\b/i.test(head);
}

function formatFeedDate(rawDate: string): string {
  const clean = rawDate.trim();
  if (!clean) return '';
  const ts = Date.parse(clean);
  if (!Number.isFinite(ts)) return clean.slice(0, 32);
  try {
    return new Intl.DateTimeFormat('ar', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function isSafeHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test((raw || '').trim());
}

/**
 * Safely parses RSS 2.0 / Atom / RDF XML into structured article cards.
 * Never renders raw XML or injects untrusted HTML into the host document.
 */
export function parseRssOrAtomFeed(rawXml: string, feedUrl: string): ParsedFeed | null {
  if (!rawXml || rawXml.trim().length < 20) return null;
  const fallbackHost = getHostnameSafe(feedUrl);
  const items: FeedArticle[] = [];
  const seen = new Set<string>();
  let feedTitle = '';
  let feedDescription = '';

  // Try native DOMParser first for accurate XML/CDATA handling
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawXml, 'application/xml');
      const hasError = doc.querySelector('parsererror');
      if (!hasError) {
        const channelTitle =
          doc.querySelector('channel > title')?.textContent ||
          doc.querySelector('feed > title')?.textContent ||
          '';
        const channelDesc =
          doc.querySelector('channel > description')?.textContent ||
          doc.querySelector('feed > subtitle')?.textContent ||
          '';
        feedTitle = stripTags(channelTitle).slice(0, 120);
        feedDescription = stripTags(channelDesc).slice(0, 220);

        const nodes = Array.from(doc.querySelectorAll('item, entry'));
        for (let i = 0; i < nodes.length && items.length < 80; i++) {
          const el = nodes[i];
          const titleRaw = stripTags(el.querySelector('title')?.textContent || '');
          let link = (el.querySelector('link')?.textContent || '').trim();
          if (!link) {
            const linkEl = el.querySelector('link[href]');
            link = (linkEl?.getAttribute('href') || '').trim();
          }
          if (!isSafeHttpUrl(link) || seen.has(link)) continue;
          seen.add(link);

          const sourceEl = el.querySelector('source');
          const sourceText = stripTags(sourceEl?.textContent || '') || getHostnameSafe(sourceEl?.getAttribute('url') || link);
          const pubRaw =
            el.querySelector('pubDate')?.textContent ||
            el.querySelector('published')?.textContent ||
            el.querySelector('updated')?.textContent ||
            el.getElementsByTagName('dc:date')[0]?.textContent ||
            '';
          const descRaw =
            el.querySelector('description')?.textContent ||
            el.querySelector('summary')?.textContent ||
            el.querySelector('content')?.textContent ||
            '';
          const cleanSummary = stripTags(descRaw).slice(0, 240);
          const cleanTitle =
            sourceText && titleRaw.endsWith(` - ${sourceText}`)
              ? titleRaw.slice(0, -(` - ${sourceText}`).length).trim()
              : titleRaw;

          items.push({
            id: `${i}-${link.slice(0, 48)}`,
            title: cleanTitle || titleRaw || link,
            url: link,
            source: sourceText || fallbackHost,
            pubDate: formatFeedDate(pubRaw),
            summary: cleanSummary && cleanSummary !== cleanTitle ? cleanSummary : '',
          });
        }
      }
    } catch {
      // Fall through to regex parser
    }
  }

  // Lightweight regex fallback if XML had minor syntax quirks
  if (items.length === 0) {
    if (!feedTitle) {
      feedTitle = stripTags(rawXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 120);
    }
    const blockRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let match: RegExpExecArray | null;
    let idx = 0;
    while ((match = blockRe.exec(rawXml)) !== null && items.length < 80) {
      const block = match[2];
      const titleRaw = stripTags(block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
      const linkText = decodeBasicEntities(block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
      const linkHref = decodeBasicEntities(block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || '').trim();
      const link = isSafeHttpUrl(linkText) ? linkText : isSafeHttpUrl(linkHref) ? linkHref : '';
      if (!link || seen.has(link)) continue;
      seen.add(link);

      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const sourceText = stripTags(sourceMatch?.[1] || '') || getHostnameSafe(link);
      const pubRaw = decodeBasicEntities(
        block.match(/<(?:pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/i)?.[1] || ''
      );
      const summaryRaw = block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i)?.[1] || '';
      const cleanSummary = stripTags(summaryRaw).slice(0, 240);
      const cleanTitle =
        sourceText && titleRaw.endsWith(` - ${sourceText}`)
          ? titleRaw.slice(0, -(` - ${sourceText}`).length).trim()
          : titleRaw;

      items.push({
        id: `rx-${idx++}-${link.slice(0, 48)}`,
        title: cleanTitle || titleRaw || link,
        url: link,
        source: sourceText || fallbackHost,
        pubDate: formatFeedDate(pubRaw),
        summary: cleanSummary && cleanSummary !== cleanTitle ? cleanSummary : '',
      });
    }
  }

  if (items.length === 0) return null;
  return {
    feedTitle: feedTitle || fallbackHost,
    feedUrl,
    feedDescription,
    items,
  };
}

function resolveAbsUrl(rawRef: string, docBase: string): string {
  const trimmed = decodeBasicEntities((rawRef || '').trim());
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(data:|blob:|javascript:|mailto:|tel:|sms:|about:)/i.test(trimmed)
  ) {
    return rawRef;
  }
  try {
    const abs = new URL(trimmed, docBase).href;
    return /^https?:\/\//i.test(abs) ? abs : rawRef;
  } catch {
    return rawRef;
  }
}

function getTagAttr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function setTagAttr(tag: string, name: string, value: string): string {
  const escaped = escapeAttr(value);
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (re.test(tag)) {
    return tag.replace(re, `${name}="${escaped}"`);
  }
  return tag.replace(/\s*(\/?)>$/, ` ${name}="${escaped}"$1>`);
}

function removeTagAttr(tag: string, name: string): string {
  const re = new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'gi');
  return tag.replace(re, '');
}

function rewriteSrcsetValue(rawSrcset: string, docBase: string): string {
  if (!rawSrcset) return rawSrcset;
  return rawSrcset
    .split(',')
    .map((entry) => {
      const trimmed = entry.trim();
      if (!trimmed) return '';
      const spaceIdx = trimmed.search(/\s/);
      if (spaceIdx === -1) return resolveAbsUrl(trimmed, docBase);
      const urlPart = trimmed.slice(0, spaceIdx);
      const descriptor = trimmed.slice(spaceIdx).trim();
      return `${resolveAbsUrl(urlPart, docBase)} ${descriptor}`;
    })
    .filter(Boolean)
    .join(', ');
}

function rewriteCssUrls(cssText: string, docBase: string): string {
  if (!cssText) return cssText;
  let out = cssText.replace(
    /(@import\s+)(["'])([^"']+)\2/gi,
    (_m, prefix: string, quote: string, ref: string) =>
      `${prefix}${quote}${resolveAbsUrl(ref, docBase)}${quote}`
  );
  out = out.replace(
    /url\(\s*(?:&quot;|["']?)([^"')]+?)(?:&quot;|["']?)\s*\)/gi,
    (_m, ref: string) => {
      const abs = resolveAbsUrl(ref, docBase);
      return `url("${abs.replace(/"/g, '\\"')}")`;
    }
  );
  return out;
}

/**
 * Prepares external HTML for styled, responsive rendering inside a sandboxed <iframe srcDoc>:
 * - Preserves 100% of original stylesheets (<link rel="stylesheet">, <style>, class, style attributes).
 * - Injects <meta name="viewport" content="width=device-width, initial-scale=1.0"> and
 *   <base href="{origin}/" target="_self"> at the very start of <head> BEFORE any <link>/<script>/<img>.
 * - Rewrites all relative URLs (href, src, srcset, poster, action, CSS url()/@import) to full absolute URLs.
 * - Retries failed stylesheets via /api/asset and notifies parent if CSS/JS layout fails in srcDoc.
 */
export function buildHybridSrcDoc(rawHtml: string, baseUrl: string, unfiltered = true): string {
  let docBase = baseUrl;
  let originSlash = baseUrl;
  try {
    const parsed = new URL(baseUrl);
    docBase = parsed.href;
    originSlash = `${parsed.origin}/`;
  } catch {
    docBase = baseUrl;
    originSlash = baseUrl;
  }

  let cleaned = rawHtml
    .replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?X-Frame-Options["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+name=["']?viewport["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/target=(["'])?_(top|parent|blank)\1?/gi, 'target="_self"')
    .replace(HEAVY_TRACKER_SCRIPT_RE, '');

  // 1) Preserve & activate stylesheets + rewrite relative href/data-href on all <link> tags
  cleaned = cleaned.replace(/<link\b[^>]*>/gi, (tag) => {
    const relVal = getTagAttr(tag, 'rel').toLowerCase();
    const asVal = getTagAttr(tag, 'as').toLowerCase();
    const mediaVal = getTagAttr(tag, 'media').toLowerCase();
    const onloadVal = getTagAttr(tag, 'onload').toLowerCase();
    const isStylesheet = /\bstylesheet\b/.test(relVal);
    const isPreloadStyle = /\bpreload\b/.test(relVal) && asVal === 'style';
    const isAsyncPrintStyle = isStylesheet && mediaVal === 'print' && onloadVal.includes('media');

    let updated = removeTagAttr(tag, 'integrity');
    updated = removeTagAttr(updated, 'crossorigin');

    if (isPreloadStyle) {
      updated = setTagAttr(updated, 'rel', 'stylesheet');
      updated = removeTagAttr(updated, 'as');
      updated = removeTagAttr(updated, 'onload');
    }
    if (isAsyncPrintStyle) {
      updated = setTagAttr(updated, 'media', 'all');
      updated = removeTagAttr(updated, 'onload');
    }

    const rawHref = getTagAttr(updated, 'href') || getTagAttr(updated, 'data-href');
    if (rawHref) {
      const absHref = resolveAbsUrl(rawHref, docBase);
      updated = setTagAttr(updated, 'href', absHref);
      if (isStylesheet || isPreloadStyle || isAsyncPrintStyle) {
        updated = setTagAttr(updated, 'data-webnova-css', '1');
      }
    }
    return updated;
  });

  // 2) Rewrite relative <script src> and strip integrity/crossorigin
  cleaned = cleaned.replace(/<script\b[^>]*>/gi, (tag) => {
    let updated = removeTagAttr(tag, 'integrity');
    updated = removeTagAttr(updated, 'crossorigin');
    const rawSrc = getTagAttr(updated, 'src');
    if (rawSrc) {
      updated = setTagAttr(updated, 'src', resolveAbsUrl(rawSrc, docBase));
    }
    return updated;
  });

  // 3) Rewrite <img> src, srcset, and lazy data-* attributes to full absolute URLs
  cleaned = cleaned.replace(/<img\b[^>]*>/gi, (tag) => {
    let updated = removeTagAttr(tag, 'integrity');
    updated = removeTagAttr(updated, 'crossorigin');
    const curSrc = getTagAttr(updated, 'src');
    const lazySrc =
      getTagAttr(updated, 'data-src') ||
      getTagAttr(updated, 'data-original') ||
      getTagAttr(updated, 'data-lazy-src') ||
      getTagAttr(updated, 'data-thumb') ||
      getTagAttr(updated, 'data-echo') ||
      '';
    const isPlaceholder =
      !curSrc ||
      /^data:image\//i.test(curSrc) ||
      /(blank|spacer|pixel|transparent)\.(gif|png)/i.test(curSrc);
    const chosenSrc = isPlaceholder && lazySrc ? lazySrc : curSrc;
    if (chosenSrc) {
      updated = setTagAttr(updated, 'src', resolveAbsUrl(chosenSrc, docBase));
    }
    const rawSrcset = getTagAttr(updated, 'srcset') || getTagAttr(updated, 'data-srcset');
    if (rawSrcset) {
      updated = setTagAttr(updated, 'srcset', rewriteSrcsetValue(rawSrcset, docBase));
    }
    if (!/\bloading\s*=/i.test(updated)) updated = setTagAttr(updated, 'loading', 'lazy');
    if (!/\bdecoding\s*=/i.test(updated)) updated = setTagAttr(updated, 'decoding', 'async');
    return updated;
  });

  // 4) Rewrite <source>, <video>, <audio>, <track> attributes to absolute URLs
  cleaned = cleaned.replace(/<(source|video|audio|track)\b[^>]*>/gi, (tag, tagName: string) => {
    let updated = removeTagAttr(tag, 'integrity');
    updated = removeTagAttr(updated, 'crossorigin');
    const rawSrc = getTagAttr(updated, 'src');
    if (rawSrc) updated = setTagAttr(updated, 'src', resolveAbsUrl(rawSrc, docBase));
    const rawSrcset = getTagAttr(updated, 'srcset');
    if (rawSrcset) updated = setTagAttr(updated, 'srcset', rewriteSrcsetValue(rawSrcset, docBase));
    if (tagName.toLowerCase() === 'video') {
      const rawPoster = getTagAttr(updated, 'poster') || getTagAttr(updated, 'data-poster');
      if (rawPoster) updated = setTagAttr(updated, 'poster', resolveAbsUrl(rawPoster, docBase));
      if (!/\bpreload\s*=/i.test(updated)) updated = setTagAttr(updated, 'preload', 'none');
      updated = removeTagAttr(updated, 'autoplay');
    }
    return updated;
  });

  // 5) Rewrite nested <iframe> relative src & enforce lazy loading
  cleaned = cleaned.replace(/<iframe\b[^>]*>/gi, (tag) => {
    let updated = tag;
    const rawSrc = getTagAttr(updated, 'src');
    if (rawSrc) updated = setTagAttr(updated, 'src', resolveAbsUrl(rawSrc, docBase));
    if (!/\bloading\s*=/i.test(updated)) updated = setTagAttr(updated, 'loading', 'lazy');
    return updated;
  });

  // 6) Rewrite relative <a href> and <form action> to absolute URLs
  cleaned = cleaned.replace(/<a\b[^>]*>/gi, (tag) => {
    const rawHref = getTagAttr(tag, 'href');
    if (!rawHref) return tag;
    const abs = resolveAbsUrl(rawHref, docBase);
    return abs !== rawHref ? setTagAttr(tag, 'href', abs) : tag;
  });
  cleaned = cleaned.replace(/<form\b[^>]*>/gi, (tag) => {
    const rawAction = getTagAttr(tag, 'action');
    if (!rawAction) return tag;
    const abs = resolveAbsUrl(rawAction, docBase);
    return abs !== rawAction ? setTagAttr(tag, 'action', abs) : tag;
  });

  // 7) Rewrite relative url(...) & @import inside <style> blocks and inline style="..." attributes
  cleaned = cleaned.replace(
    /<style\b([^>]*)>([\s\S]*?)<\/style>/gi,
    (_m, attrs: string, cssBody: string) => `<style${attrs}>${rewriteCssUrls(cssBody, docBase)}</style>`
  );
  cleaned = cleaned.replace(
    /\bstyle=(["'])([^"']*url\([^)]+\)[^"']*)\1/gi,
    (full, quote: string, styleVal: string) => {
      const next = rewriteCssUrls(styleVal, docBase);
      return next === styleVal ? full : `style=${quote}${next}${quote}`;
    }
  );

  const safeBaseJson = JSON.stringify(docBase).replace(/</g, '\\u003c');
  const safeOriginJson = JSON.stringify(originSlash).replace(/</g, '\\u003c');
  const assetProxyEndpoint =
    typeof window !== 'undefined'
      ? new URL(apiUrl('/api/asset'), window.location.origin).href
      : '/api/asset';
  const safeAssetEndpointJson = JSON.stringify(assetProxyEndpoint).replace(/</g, '\\u003c');

  // Zero-specificity responsive defaults (:where) so original site styles always win
  const injectedStyleBody = unfiltered
    ? `:where(html, body) { max-width: 100vw !important; overflow-x: hidden !important; }
  :where(body) { font-family: system-ui, -apple-system, 'Cairo', 'Segoe UI', Tahoma, sans-serif; line-height: 1.6; margin: 0; }
  :where(img, video) { max-width: 100% !important; height: auto; }
  :where(iframe) { max-width: 100% !important; }
  /* Unfiltered Mode: 100% visual clarity & full original DOM with zero automatic blur or dimming */
  img, video, picture, iframe, figure, main, article,
  [style*="blur" i], [class*="blur" i], [class*="blurred" i],
  [class*="censor" i], [class*="dim" i], [class*="nsfw" i], [class*="sensitive" i], [data-blur] {
    filter: none !important;
    -webkit-filter: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    opacity: 1 !important;
  }`
    : `:where(html, body) { max-width: 100vw !important; overflow-x: hidden !important; }
  :where(body) { font-family: system-ui, -apple-system, 'Cairo', 'Segoe UI', Tahoma, sans-serif; line-height: 1.6; margin: 0; }
  :where(img, video) { max-width: 100% !important; height: auto; }
  :where(iframe) { max-width: 100% !important; }
  .ad, .ads, .adsbygoogle, [id*="cookie" i][class*="banner" i], [class*="consent-banner" i], [id*="onetrust" i] { display: none !important; }`;

  // Inject <base href="{origin}/" target="_self"> and viewport FIRST in <head> before any <link>, <script>, or <img>
  const injectedHeadTags = `<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<base href="${escapeAttr(originSlash)}" target="_self" />
<style data-webnova-hybrid="1">
  ${injectedStyleBody}
</style>`;

  const injectedBridgeScript = `<script data-webnova-hybrid-bridge="1">
(function() {
  var BASE_URL = ${safeBaseJson};
  var ORIGIN_SLASH = ${safeOriginJson};
  var ASSET_PROXY = ${safeAssetEndpointJson};
  try {
    window.open = function(u) {
      if (u && typeof u === 'string') {
        try {
          var abs = new URL(u, BASE_URL).href;
          if (/^https?:\\/\\//i.test(abs)) {
            window.parent.postMessage({ type: 'webnova-hybrid-nav', url: abs, title: '' }, '*');
          }
        } catch (e) {}
      }
      return null;
    };
    window.alert = function() {};
    window.confirm = function() { return false; };
    window.prompt = function() { return null; };
  } catch (err) {}

  function resolveLink(raw) {
    try { return new URL(raw, BASE_URL).href; } catch (e) { return ''; }
  }
  document.addEventListener('click', function(e) {
    try {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var raw = (a.getAttribute('href') || '').trim();
      if (!raw || raw.charAt(0) === '#' || /^(javascript|mailto|tel|data|blob):/i.test(raw)) return;
      var abs = resolveLink(raw);
      if (!/^https?:\\/\\//i.test(abs)) return;
      e.preventDefault();
      e.stopPropagation();
      var title = (a.textContent || a.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 90);
      window.parent.postMessage({ type: 'webnova-hybrid-nav', url: abs, title: title }, '*');
    } catch (err) {}
  }, true);

  document.addEventListener('submit', function(e) {
    try {
      var form = e.target;
      if (!form || !form.getAttribute) return;
      var method = (form.getAttribute('method') || 'get').toLowerCase();
      if (method !== 'get') return;
      var action = form.getAttribute('action') || BASE_URL;
      var targetUrl = new URL(action, BASE_URL);
      var fd = new FormData(form);
      fd.forEach(function(val, key) {
        if (typeof val === 'string') targetUrl.searchParams.set(key, val);
      });
      if (/^https?:\\/\\//i.test(targetUrl.href)) {
        e.preventDefault();
        window.parent.postMessage({ type: 'webnova-hybrid-nav', url: targetUrl.href, title: '' }, '*');
      }
    } catch (err) {}
  }, true);

  var lastY = window.scrollY || 0;
  var lastDir = '';
  window.addEventListener('scroll', function() {
    try {
      var y = window.scrollY || document.documentElement.scrollTop || 0;
      var d = y - lastY;
      if (y < 24 && lastDir !== 'up') {
        lastDir = 'up'; lastY = y;
        window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'up' }, '*');
      } else if (d > 20 && y > 64 && lastDir !== 'down') {
        lastDir = 'down'; lastY = y;
        window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'down' }, '*');
      } else if (d < -14 && lastDir !== 'up') {
        lastDir = 'up'; lastY = y;
        window.parent.postMessage({ type: 'webnova-scroll-dir', dir: 'up' }, '*');
      } else if (Math.abs(d) > 22) {
        lastY = y;
      }
    } catch (err) {}
  }, { passive: true });

  // Automatic CSS recovery & JS SPA layout health detector
  function recoverFailedCss() {
    try {
      if (!ASSET_PROXY) return;
      var links = document.querySelectorAll('link[rel~="stylesheet"][href]');
      for (var i = 0; i < links.length; i++) {
        var ln = links[i];
        if (ln.getAttribute('data-webnova-retried')) continue;
        var hasSheet = false;
        try { hasSheet = Boolean(ln.sheet); } catch (e) { hasSheet = true; }
        if (!hasSheet && ln.href && ln.href.indexOf('/api/asset') === -1 && /^https?:\\/\\//i.test(ln.href)) {
          ln.setAttribute('data-webnova-retried', '1');
          ln.href = ASSET_PROXY + '?url=' + encodeURIComponent(ln.href) + '&ref=' + encodeURIComponent(ORIGIN_SLASH);
        }
      }
    } catch (err) {}
  }

  function checkLayoutHealth() {
    try {
      var links = document.querySelectorAll('link[rel~="stylesheet"][href]');
      var inlineStyles = document.querySelectorAll('style:not([data-webnova-hybrid])');
      var activeExternal = 0;
      for (var i = 0; i < links.length; i++) {
        try {
          if (links[i].sheet) activeExternal++;
        } catch (e) {
          activeExternal++;
        }
      }
      var bodyTextLen = (document.body && document.body.innerText ? document.body.innerText.trim().length : 0);
      var hasScripts = document.querySelectorAll('script[src]').length > 0;
      var looksUnstyled = links.length > 0 && activeExternal === 0 && inlineStyles.length === 0;
      var looksEmptySpa = bodyTextLen < 80 && hasScripts;
      if (looksUnstyled || looksEmptySpa) {
        window.parent.postMessage({
          type: 'webnova-hybrid-layout-broken',
          url: BASE_URL,
          reason: looksEmptySpa ? 'spa' : 'css'
        }, '*');
      }
    } catch (err) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      setTimeout(recoverFailedCss, 600);
      setTimeout(checkLayoutHealth, 2400);
    });
  } else {
    setTimeout(recoverFailedCss, 600);
    setTimeout(checkLayoutHealth, 2400);
  }
})();
</script>`;

  if (/<head\b[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head\b[^>]*>/i, (m) => `${m}\n${injectedHeadTags}`);
  } else {
    cleaned = `<!doctype html><html><head>${injectedHeadTags}</head><body>${cleaned}</body></html>`;
  }

  if (/<\/body>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<\/body>/i, `${injectedBridgeScript}\n</body>`);
  } else {
    cleaned += `\n${injectedBridgeScript}`;
  }

  return cleaned;
}

function finalizeFetchedPayload(
  rawText: string,
  finalUrl: string,
  source: HybridHtmlResult['source'],
  titleHint?: string,
  contentType = '',
  unfiltered = true
): HybridHtmlResult {
  if (isFeedUrl(finalUrl) || isXmlFeedContent(rawText, contentType)) {
    const parsedFeed = parseRssOrAtomFeed(rawText, finalUrl);
    if (parsedFeed && parsedFeed.items.length > 0) {
      return {
        kind: 'feed',
        html: '',
        feed: parsedFeed,
        finalUrl,
        title: parsedFeed.feedTitle || titleHint || getHostnameSafe(finalUrl),
        source,
      };
    }
  }
  return {
    kind: 'html',
    html: buildHybridSrcDoc(rawText, finalUrl, unfiltered),
    finalUrl,
    title: titleHint || extractTitle(rawText, getHostnameSafe(finalUrl)),
    source,
  };
}

/**
 * Parallel Proxy Race (Promise.any + AbortController):
 * Races multiple proxy gateways simultaneously and resolves with the fastest valid
 * HTML or RSS/XML payload while immediately cancelling slower in-flight requests.
 */
export async function fetchHybridPageHtml(
  rawUrl: string,
  signal?: AbortSignal,
  unfiltered = true
): Promise<HybridHtmlResult> {
  const trimmed = rawUrl.trim();
  const cacheKey = `${trimmed}::${unfiltered ? 'u1' : 'u0'}`;
  const cached = hybridHtmlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const remember = (result: HybridHtmlResult): HybridHtmlResult => {
    if (hybridHtmlCache.size >= HYBRID_HTML_CACHE_MAX) {
      const oldest = hybridHtmlCache.keys().next().value;
      if (oldest) hybridHtmlCache.delete(oldest);
    }
    hybridHtmlCache.set(cacheKey, {
      data: result,
      expiresAt: Date.now() + HYBRID_HTML_CACHE_TTL_MS,
    });
    return result;
  };

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const raceController = new AbortController();
  const overallTimer = window.setTimeout(() => raceController.abort(), 4000);
  const onOuterAbort = () => raceController.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  const candidates: Array<Promise<HybridHtmlResult>> = [
    // 1) Local SSRF-safe proxy (supports both HTML & RSS/XML)
    (async (): Promise<HybridHtmlResult> => {
      const res = await fetch(apiUrl(`/api/hybrid-html?url=${encodeURIComponent(trimmed)}`), {
        signal: raceController.signal,
      });
      if (!res.ok) throw new Error(`server HTTP ${res.status}`);
      const json = (await res.json()) as {
        html?: string;
        finalUrl?: string;
        title?: string;
        contentType?: string;
      };
      if (!json?.html || json.html.length < 40) throw new Error('server empty');
      return finalizeFetchedPayload(
        json.html,
        json.finalUrl || trimmed,
        'server',
        json.title,
        json.contentType || '',
        unfiltered
      );
    })(),

    // 2) api.allorigins.win/get
    (async (): Promise<HybridHtmlResult> => {
      const res = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(trimmed)}`, {
        signal: raceController.signal,
      });
      if (!res.ok) throw new Error(`allorigins HTTP ${res.status}`);
      const json = (await res.json()) as { contents?: string; status?: { url?: string; content_type?: string } };
      if (!json?.contents || json.contents.length < 40) throw new Error('allorigins empty');
      return finalizeFetchedPayload(
        json.contents,
        json.status?.url || trimmed,
        'allorigins',
        undefined,
        json.status?.content_type || '',
        unfiltered
      );
    })(),

    // 3) corsproxy.io
    (async (): Promise<HybridHtmlResult> => {
      const res = await fetch(`https://corsproxy.io/?${encodeURIComponent(trimmed)}`, {
        signal: raceController.signal,
      });
      if (!res.ok) throw new Error(`corsproxy HTTP ${res.status}`);
      const text = await res.text();
      if (!text || text.length < 40) throw new Error('corsproxy empty');
      return finalizeFetchedPayload(
        text,
        trimmed,
        'corsproxy',
        undefined,
        res.headers.get('content-type') || '',
        unfiltered
      );
    })(),

    // 4) api.codetabs.com
    (async (): Promise<HybridHtmlResult> => {
      const res = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(trimmed)}`, {
        signal: raceController.signal,
      });
      if (!res.ok) throw new Error(`codetabs HTTP ${res.status}`);
      const text = await res.text();
      if (!text || text.length < 40) throw new Error('codetabs empty');
      return finalizeFetchedPayload(
        text,
        trimmed,
        'codetabs',
        undefined,
        res.headers.get('content-type') || '',
        unfiltered
      );
    })(),
  ];

  try {
    const winner = await Promise.any(candidates);
    raceController.abort();
    return remember(winner);
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    throw err instanceof Error ? err : new Error('All proxy gateways failed');
  } finally {
    raceController.abort();
    window.clearTimeout(overallTimer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

export function getCachedHybridHtml(rawUrl: string, unfiltered = true): HybridHtmlResult | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  const cacheKey = `${trimmed}::${unfiltered ? 'u1' : 'u0'}`;
  const cached = hybridHtmlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  return null;
}

export async function prefetchHybridPageHtml(
  rawUrl: string,
  signal?: AbortSignal,
  unfiltered = true
): Promise<void> {
  const trimmed = (rawUrl || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  if (/youtube\.com|youtu\.be/i.test(trimmed)) return;
  if (getCachedHybridHtml(trimmed, unfiltered)) return;
  try {
    await fetchHybridPageHtml(trimmed, signal, unfiltered);
  } catch {
    // Silent background prefetch
  }
}
