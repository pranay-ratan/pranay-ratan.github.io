// remote.html: the phone half of "phone as steering wheel". Reads the phone's tilt and pedals and sends
// them to the desktop about 30 times a second over a WebRTC data channel. No 3D scene is loaded here.

import { createTiltTracker } from './tilt.js';
import { holdButton, screenAngle, paintWheel } from './controls.js';
import { PEERJS_URL, SEND_INTERVAL_MS, tokenFromHash, peerIdFromToken, shortCode, encodeInput } from './remote-protocol.js';

const CONNECT_TIMEOUT_MS = 12000;
const SENSOR_TIMEOUT_MS = 1500;
const HAPTIC_MS = 12;
const TEXT = Object.freeze({
  noCode: 'This page needs a pairing code. Scan the QR code shown on the desktop to open it.',
  connecting: 'Connecting…',
  connected: 'Connected',
  offline: 'Not connected',
  library: 'Could not load the connection library. Check your signal and try again.',
  noDesktop: 'The desktop is not waiting for this code any more. Open the pairing panel there and scan again.',
  network: 'Could not reach the pairing service. Check your signal and try again.',
  timeout: 'The desktop did not answer. Keep its pairing panel open and try again; some networks block direct links.',
  lost: 'The connection to the desktop was lost.',
  motionDenied: 'Motion access was not allowed, so only the pedals work. Allow it in your browser settings and reload.',
  noSensor: 'No motion sensor detected, so only the pedals work.',
});

const $ = (id) => document.getElementById(id);

function startController() {
  const token = tokenFromHash(window.location.hash);
  const hostId = peerIdFromToken(token);
  const els = {
    status: $('rc-status'), code: $('rc-code'), wheel: $('rc-wheel'), angle: $('rc-angle'), note: $('rc-note'),
    start: $('rc-start'), message: $('rc-message'), connect: $('rc-connect'),
  };
  const tracker = createTiltTracker();
  const pads = { gas: false, brake: false, boost: false };
  let flyCount = 0;
  let peer = null;
  let conn = null;
  let attempt = 0;        // bumps on every connect or teardown, so callbacks from an old attempt are ignored
  let connectTimer = 0;
  let sendTimer = 0;
  let sensorWatchdog = 0;
  let motionAsked = false;
  let wakeLock = null;

  const setStatus = (text, tone = '') => {
    els.status.textContent = text;
    els.status.classList.toggle('is-live', tone === 'live');
    els.status.classList.toggle('is-warn', tone === 'warn');
  };
  const showStart = (message, canConnect = true) => {
    els.message.textContent = message;
    els.connect.textContent = 'Try again';
    els.connect.hidden = !canConnect;
    els.start.hidden = false;
  };
  const buzz = () => { if (typeof navigator.vibrate === 'function') navigator.vibrate(HAPTIC_MS); };
  const paint = () => paintWheel(els.wheel, els.angle, tracker.output);

  if (!hostId) {
    showStart(TEXT.noCode, false);
    return;
  }
  els.code.textContent = shortCode(token);

  // ----- Motion -----
  const onOrientation = (e) => {
    if (!tracker.update({ beta: e.beta, gamma: e.gamma }, screenAngle(), e.timeStamp)) return;
    clearTimeout(sensorWatchdog);
    paint();
  };
  /** Called from the Connect tap: iOS only shows its motion permission prompt for a user gesture. */
  const enableMotion = () => {
    if (motionAsked) return;
    motionAsked = true;
    if (typeof window.DeviceOrientationEvent !== 'function') { els.note.textContent = TEXT.noSensor; return; }
    let permission;
    try {
      const ask = window.DeviceOrientationEvent.requestPermission;
      permission = typeof ask === 'function' ? ask.call(window.DeviceOrientationEvent) : Promise.resolve('granted');
    } catch (error) {
      permission = Promise.reject(error);
    }
    const denied = () => { els.note.textContent = TEXT.motionDenied; };
    permission.then((state) => {
      if (state !== 'granted') { denied(); return; }
      tracker.reset(screenAngle());
      window.addEventListener('deviceorientation', onOrientation);
      sensorWatchdog = setTimeout(() => { if (!tracker.hasSignal) els.note.textContent = TEXT.noSensor; }, SENSOR_TIMEOUT_MS);
    }, denied);
  };

  // ----- Screen: stay awake, and sideways where the browser allows locking it -----
  const keepAwake = () => {
    if (!navigator.wakeLock || wakeLock) return;
    navigator.wakeLock.request('screen').then(
      (lock) => { wakeLock = lock; lock.addEventListener('release', () => { wakeLock = null; }); },
      () => { /* refused (low battery, no permission): the controller still works, the screen may just dim */ },
    );
  };
  const goLandscape = () => {
    const root = document.documentElement;
    if (typeof root.requestFullscreen !== 'function' || typeof window.screen?.orientation?.lock !== 'function') return;
    root.requestFullscreen()
      .then(() => window.screen.orientation.lock('landscape'))
      .catch(() => { /* not allowed here (iOS, desktop): the layout and the tilt maths handle portrait too */ });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && motionAsked) keepAwake();
    if (document.visibilityState !== 'visible') { pads.gas = false; pads.brake = false; pads.boost = false; }
  });

  // ----- Link to the desktop -----
  const send = () => {
    if (!conn?.open) return;
    const { steer, climb, wheel, lean } = tracker.output;
    conn.send(encodeInput({
      steer, climb, wheel, lean, accel: (pads.gas ? 1 : 0) - (pads.brake ? 1 : 0), boost: pads.boost, fly: flyCount,
    }));
  };
  const teardown = () => {
    attempt += 1;
    clearTimeout(connectTimer);
    clearInterval(sendTimer);
    const old = peer;
    peer = null;
    conn = null;
    old?.destroy();
  };
  const fail = (message) => {
    teardown();
    setStatus(TEXT.offline, 'warn');
    showStart(message);
  };
  const connect = async () => {
    teardown();
    const id = attempt;
    els.start.hidden = true;
    setStatus(TEXT.connecting);
    connectTimer = setTimeout(() => { if (id === attempt) fail(TEXT.timeout); }, CONNECT_TIMEOUT_MS);
    let Peer;
    try {
      ({ Peer } = await import(PEERJS_URL));
    } catch {
      if (id === attempt) fail(TEXT.library);
      return;
    }
    if (id !== attempt) return;
    const mine = new Peer();
    peer = mine;
    mine.on('error', (error) => { if (id === attempt) fail(error?.type === 'peer-unavailable' ? TEXT.noDesktop : TEXT.network); });
    mine.on('open', () => {
      if (id !== attempt) return;
      const link = mine.connect(hostId, { serialization: 'json', reliable: true });
      link.on('open', () => {
        if (id !== attempt) return;
        clearTimeout(connectTimer);
        conn = link;
        setStatus(TEXT.connected, 'live');
        tracker.recenter(screenAngle());
        paint();
        sendTimer = setInterval(send, SEND_INTERVAL_MS);
      });
      const lost = () => { if (id === attempt) fail(TEXT.lost); };
      link.on('close', lost);
      link.on('error', lost);
    });
  };

  // ----- Controls -----
  holdButton($('rc-gas'), pads, 'gas');
  holdButton($('rc-brake'), pads, 'brake');
  holdButton($('rc-boost'), pads, 'boost');
  $('rc-fly').addEventListener('click', () => { flyCount += 1; buzz(); });
  $('rc-recenter').addEventListener('click', () => { tracker.recenter(screenAngle()); paint(); buzz(); });
  els.connect.addEventListener('click', () => {
    enableMotion();
    keepAwake();
    goLandscape();
    connect();
  });
  document.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on a pedal is not a menu request
  window.addEventListener('pagehide', teardown);
}

startController();
