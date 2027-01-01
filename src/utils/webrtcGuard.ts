// Client-side WebRTC IP Leak Protection utility
// Restricts non-relay host ICE candidates to reduce local/LAN IP exposure.

const LOCAL_IP_REGEX =
  /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|127(?:\.\d{1,3}){3}|[a-f0-9-]+\.local)\b/i;

type PeerCtor = typeof RTCPeerConnection;

let originalRtcCtor: PeerCtor | null = null;
let originalWebkitRtcCtor: PeerCtor | null = null;
let guardActive = false;

function sanitizeSdp(sdp: string): string {
  if (!sdp) return sdp;
  return sdp
    .split('\r\n')
    .filter((line) => {
      if (!line.startsWith('a=candidate:')) return true;
      if (line.includes(' typ host') || LOCAL_IP_REGEX.test(line)) return false;
      return true;
    })
    .join('\r\n');
}

function createGuardedPeerConnection(BaseCtor: PeerCtor): PeerCtor {
  const Guarded = function (
    this: RTCPeerConnection,
    configuration?: RTCConfiguration
  ) {
    const safeConfig: RTCConfiguration = {
      ...(configuration || {}),
    };
    if (safeConfig.iceServers && safeConfig.iceServers.length > 0) {
      safeConfig.iceTransportPolicy = 'relay';
    } else {
      safeConfig.iceServers = [];
      safeConfig.iceTransportPolicy = 'relay';
    }

    const pc = new BaseCtor(safeConfig);

    const origAddEventListener = pc.addEventListener.bind(pc);
    pc.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions
    ) => {
      if (type === 'icecandidate' && typeof listener === 'function') {
        const wrapped = (ev: Event) => {
          const iceEv = ev as RTCPeerConnectionIceEvent;
          const cand = iceEv.candidate?.candidate || '';
          if (cand && (cand.includes(' typ host') || LOCAL_IP_REGEX.test(cand))) {
            return;
          }
          listener.call(pc, ev);
        };
        return origAddEventListener(type, wrapped, options);
      }
      if (!listener) return;
      return origAddEventListener(type, listener, options);
    }) as typeof pc.addEventListener;

    const origCreateOffer = pc.createOffer.bind(pc);
    pc.createOffer = (async (options?: RTCOfferOptions) => {
      const offer = await origCreateOffer(options);
      if (offer?.sdp) {
        return { ...offer, sdp: sanitizeSdp(offer.sdp) };
      }
      return offer;
    }) as typeof pc.createOffer;

    return pc;
  } as unknown as PeerCtor;

  Guarded.prototype = BaseCtor.prototype;
  Object.setPrototypeOf(Guarded, BaseCtor);
  return Guarded;
}

export function applyWebRtcLeakProtection(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    RTCPeerConnection?: PeerCtor;
    webkitRTCPeerConnection?: PeerCtor;
  };

  if (enabled) {
    if (guardActive) return;
    if (typeof win.RTCPeerConnection === 'function' && !originalRtcCtor) {
      originalRtcCtor = win.RTCPeerConnection;
      win.RTCPeerConnection = createGuardedPeerConnection(originalRtcCtor);
    }
    if (typeof win.webkitRTCPeerConnection === 'function' && !originalWebkitRtcCtor) {
      originalWebkitRtcCtor = win.webkitRTCPeerConnection;
      win.webkitRTCPeerConnection = createGuardedPeerConnection(originalWebkitRtcCtor);
    }
    guardActive = true;
  } else {
    if (originalRtcCtor) {
      win.RTCPeerConnection = originalRtcCtor;
      originalRtcCtor = null;
    }
    if (originalWebkitRtcCtor) {
      win.webkitRTCPeerConnection = originalWebkitRtcCtor;
      originalWebkitRtcCtor = null;
    }
    guardActive = false;
  }
}

export function getWebRtcGuardStatus(): { supported: boolean; active: boolean } {
  if (typeof window === 'undefined') {
    return { supported: false, active: false };
  }
  const supported =
    typeof window.RTCPeerConnection === 'function' ||
    typeof (window as unknown as { webkitRTCPeerConnection?: unknown }).webkitRTCPeerConnection ===
      'function';
  return { supported, active: guardActive };
}
