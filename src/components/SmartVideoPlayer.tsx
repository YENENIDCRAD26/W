import React, { useEffect, useRef } from 'react';
import { apiUrl } from '../utils/apiBase';

let hlsVendorPromise: Promise<any> | null = null;

export function loadHlsVendor(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if ((window as any).Hls) return Promise.resolve((window as any).Hls);
  if (!hlsVendorPromise) {
    hlsVendorPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = apiUrl('/api/vendor/hls.js');
      s.async = true;
      s.onload = () => resolve((window as any).Hls || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
  }
  return hlsVendorPromise;
}

export interface SmartVideoPlayerProps {
  rawUrl: string;
  poster?: string;
  active?: boolean;
  muted?: boolean;
  autoPlay?: boolean;
  loop?: boolean;
  preload?: 'none' | 'metadata' | 'auto';
  className?: string;
  videoRef?: (el: HTMLVideoElement | null) => void;
}

export const SmartVideoPlayer: React.FC<SmartVideoPlayerProps> = ({
  rawUrl,
  poster,
  active = true,
  muted = true,
  autoPlay = false,
  loop = true,
  preload = 'metadata',
  className = '',
  videoRef,
}) => {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<any>(null);
  const isM3u8 = /\.m3u8(\?|$|#)/i.test(rawUrl);
  const proxiedUrl = apiUrl(`/api/media?url=${encodeURIComponent(rawUrl)}&inline=1&unlock=1`);
  const posterSrc = poster ? apiUrl(`/api/media?url=${encodeURIComponent(poster)}&inline=1&unlock=1`) : undefined;

  useEffect(() => {
    const v = internalRef.current;
    if (!v) return;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // ignore
      }
      hlsRef.current = null;
    }

    if (isM3u8) {
      if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = proxiedUrl;
        return;
      }
      let cancelled = false;
      loadHlsVendor().then((HlsCtor) => {
        if (cancelled || !internalRef.current) return;
        if (HlsCtor && HlsCtor.isSupported()) {
          const hls = new HlsCtor({ enableWorker: false, lowLatencyMode: false });
          hlsRef.current = hls;
          hls.loadSource(proxiedUrl);
          hls.attachMedia(internalRef.current);
          hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
            if (active && autoPlay && internalRef.current) {
              internalRef.current.muted = muted;
              internalRef.current.play().catch(() => {});
            }
          });
        } else {
          internalRef.current.src = proxiedUrl;
        }
      });
      return () => {
        cancelled = true;
        if (hlsRef.current) {
          try {
            hlsRef.current.destroy();
          } catch {
            // ignore
          }
          hlsRef.current = null;
        }
      };
    } else {
      v.src = proxiedUrl;
    }
  }, [rawUrl, proxiedUrl, isM3u8]);

  useEffect(() => {
    const v = internalRef.current;
    if (!v) return;
    v.muted = muted;
    if (active && autoPlay) {
      v.play().catch(() => {});
    } else {
      try {
        v.pause();
      } catch {
        // ignore
      }
    }
  }, [active, autoPlay, muted]);

  return (
    <video
      ref={(el) => {
        internalRef.current = el;
        videoRef?.(el);
      }}
      poster={posterSrc}
      controls
      muted={muted}
      autoPlay={autoPlay}
      loop={loop}
      playsInline
      preload={preload}
      onError={(e) => {
        const el = e.currentTarget;
        if (!isM3u8 && el.dataset.retried !== '1') {
          el.dataset.retried = '1';
          el.src = rawUrl;
          el.load();
        }
      }}
      className={className}
    />
  );
};
