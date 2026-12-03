// Desktop side of "phone as steering wheel": shows the pairing panel (QR code), waits for the phone on a
// WebRTC data channel (signalled through the public PeerJS broker) and exposes its validated input.

import {
  PEERJS_URL, QR_URL, TOKEN_LENGTH, STALE_AFTER_MS, MAX_MESSAGES_PER_SECOND,
  makeToken, peerIdFromToken, shortCode, remoteUrl, parseInput, createRateLimiter, createFlyLatch,
} from './remote-protocol.js';

const MANUAL_THRESHOLD = 0.15;
const QR_QUIET_MODULES = 4;
const QR_MODULE_PX = 6;
const BROKER_RECONNECT_MS = 3000;
const NEUTRAL = Object.freeze({ steer: 0, climb: 0, accel: 0, boost: false, fly: 0, wheel: 0, lean: 0 });
const TEXT = Object.freeze({
  loading: 'Contacting the pairing service…',
  waiting: 'Waiting for your phone…',
  connected: 'Phone connected. It has the wheel now.',
  lost: 'Phone disconnected. The keyboard has the wheel.',
  library: 'Could not load the pairing library. Check your connection and retry.',
  broker: 'The pairing service could not be reached. Check your connection and retry.',
  webrtc: 'This browser could not open a direct connection. Retry, or try another network.',
  qr: 'QR code unavailable: open the link below on your phone instead.',
});
const BROKER_ERRORS = new Set(['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected']);

/** Draw the QR code for `url` on a canvas. The code is made in the page, so the link goes nowhere else. */
async function drawQr(canvas, url) {
  const { default: qrcode } = await import(QR_URL);
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + QR_QUIET_MODULES * 2) * QR_MODULE_PX;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#050608';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + QR_QUIET_MODULES) * QR_MODULE_PX, (row + QR_QUIET_MODULES) * QR_MODULE_PX, QR_MODULE_PX, QR_MODULE_PX);
      }
    }
  }
}

/**
 * @param {{ qr: HTMLCanvasElement, code: HTMLElement, link: HTMLAnchorElement, status: HTMLElement,
 *   retry: HTMLElement, cancel: HTMLElement, wheel: HTMLElement, angle: HTMLElement }} els
 * @param {{ toast: (message:string) => void, paint: (hud:HTMLElement, label:HTMLElement, output:object) => void,
 *   onFly: () => void }} hooks
 */
export function createRemoteHost(els, { toast, paint, onFly }) {
  const flyLatch = createFlyLatch();
  let token = null;
  let peer = null;
  let conn = null;
  let limiter = createRateLimiter(MAX_MESSAGES_PER_SECOND);
  let latest = NEUTRAL;
  let lastAt = -Infinity;
  let onConnected = null;
  let session = 0;       // bumps whenever the peer is replaced, so late callbacks from an old one are ignored
  let reconnectTimer = 0;

  const panelOpen = () => document.body.classList.contains('show-pair');
  const closePanel = () => document.body.classList.remove('show-pair');
  const setStatus = (message, failed = false) => {
    els.status.textContent = message;
    els.status.classList.toggle('is-error', failed);
    els.retry.hidden = !failed;
  };

  const dropLink = (announce) => {
    conn = null;
    latest = NEUTRAL;
    lastAt = -Infinity;
    document.body.classList.remove('is-remote');
    if (announce) toast(TEXT.lost);
  };

  const stopPeer = () => {
    session += 1;
    clearTimeout(reconnectTimer);
    const old = peer;
    peer = null;
    if (conn) dropLink(false);
    old?.destroy();
  };

  const onData = (raw) => {
    if (!limiter.allow(performance.now())) return;
    const input = parseInput(raw);
    if (!input) return;
    latest = input;
    lastAt = performance.now();
    if (flyLatch.changed(input.fly)) onFly();
    paint(els.wheel, els.angle, input);
  };

  const accept = (incoming, id) => {
    incoming.on('open', () => {
      if (id !== session) return;
      if (conn) { incoming.close(); return; } // one wheel per car
      conn = incoming;
      limiter = createRateLimiter(MAX_MESSAGES_PER_SECOND);
      flyLatch.reset();
      document.body.classList.add('is-remote');
      closePanel();
      toast(TEXT.connected);
      onConnected?.();
    });
    incoming.on('data', (raw) => { if (incoming === conn) onData(raw); });
    const gone = () => { if (incoming === conn) dropLink(true); };
    incoming.on('close', gone);
    incoming.on('error', gone);
  };

  const startPeer = async () => {
    stopPeer();
    const id = session;
    setStatus(TEXT.loading);
    let Peer;
    try {
      ({ Peer } = await import(PEERJS_URL));
    } catch {
      if (id === session) setStatus(TEXT.library, true);
      return;
    }
    if (id !== session) return; // cancelled or restarted while the library loaded
    const mine = new Peer(peerIdFromToken(token));
    peer = mine;
    mine.on('open', () => { if (id === session) setStatus(TEXT.waiting); });
    mine.on('connection', (incoming) => { if (id === session) accept(incoming, id); });
    mine.on('disconnected', () => {
      // The broker socket dropped. A paired phone keeps working; reconnect so a new one can still join.
      if (id !== session || mine.destroyed) return;
      reconnectTimer = setTimeout(() => { if (id === session && !mine.destroyed && mine.disconnected) mine.reconnect(); }, BROKER_RECONNECT_MS);
    });
    mine.on('error', (error) => {
      if (id !== session) return;
      if (error?.type === 'unavailable-id') { token = null; prepare(); return; } // id clash: start over with a new code
      if (conn) return; // already driving; signalling trouble does not matter until the next pairing
      setStatus(BROKER_ERRORS.has(error?.type) ? TEXT.broker : TEXT.webrtc, true);
    });
  };

  /** Make a fresh pairing code if needed, show it, and listen for the phone. */
  function prepare() {
    if (!token) token = makeToken(window.crypto.getRandomValues(new Uint8Array(TOKEN_LENGTH)));
    const url = remoteUrl(window.location.href, token);
    els.code.textContent = shortCode(token);
    els.link.href = url;
    els.link.textContent = url;
    els.qr.hidden = false;
    drawQr(els.qr, url).catch(() => {
      els.qr.hidden = true;
      if (panelOpen() && !els.status.classList.contains('is-error')) setStatus(TEXT.qr);
    });
    startPeer();
  }

  const cancel = () => {
    closePanel();
    if (conn) return;
    stopPeer(); // nobody joined: stop listening, and use a new code next time
    token = null;
  };

  els.retry.addEventListener('click', prepare);
  els.cancel.addEventListener('click', cancel);
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && panelOpen()) cancel(); });

  return {
    /** True while a phone is connected. */
    get active() { return conn !== null; },
    /** The phone's latest input, or neutral when there is no phone or it has gone quiet. */
    get input() { return conn && performance.now() - lastAt < STALE_AFTER_MS ? latest : NEUTRAL; },
    isManual() {
      const { steer, accel, boost } = this.input;
      return Math.abs(steer) > MANUAL_THRESHOLD || accel !== 0 || boost;
    },
    /** Show the pairing panel. `connected` runs each time a phone joins. */
    open(connected) {
      onConnected = connected;
      document.body.classList.add('show-pair');
      if (!peer || peer.destroyed) prepare();
    },
  };
}
