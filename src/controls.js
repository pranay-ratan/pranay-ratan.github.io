// Keyboard, touch, phone-tilt and paired-phone input, merged into one CarInput snapshot per frame.

import { createTiltTracker, normalizeScreenAngle, wheelView } from './tilt.js';
import { createRemoteHost } from './remote-host.js';

const KEYMAP = Object.freeze({
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  boost: ['ShiftLeft', 'ShiftRight'],
  up: ['Space'],
  down: ['KeyC', 'ControlLeft'],
});
const JOYSTICK_RADIUS = 52;
const MANUAL_THRESHOLD = 0.15;
const TILT_SIGNAL_TIMEOUT_MS = 1500; // no sensor reading by then means there is no usable gyroscope
const TILT_HINT_MS = 6500;
const TILT_HINT_SEEN_KEY = 'tilt-hint-seen';
const TOAST_MS = 5000;
const TILT_MESSAGES = Object.freeze({
  denied: 'Motion access was not allowed. Using touch controls.',
  silent: 'No motion sensor detected. Using touch controls.',
});

const matches = (action, code) => KEYMAP[action].includes(code);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The page's rotation on the device, from `screen.orientation` or the older `window.orientation`. */
export const screenAngle = () => normalizeScreenAngle(window.screen?.orientation?.angle ?? window.orientation);

/** Tilt steering on this device needs a touch screen and an orientation sensor API. */
export function tiltSupported() {
  const touchDevice = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
  return touchDevice && typeof window.DeviceOrientationEvent === 'function';
}

/** Press-and-hold button: sets `state[key]` while a finger is on it. */
export function holdButton(el, state, key, onPress) {
  const set = (down) => { state[key] = down; el.classList.toggle('is-held', down); };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); set(true); onPress?.(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, () => set(false)));
}

/** Turn an on-screen yoke and its horizon to the measured angles, and update its text label. */
export function paintWheel(hud, label, output) {
  const view = wheelView(output);
  hud.style.setProperty('--wheel', view.wheel);
  hud.style.setProperty('--lean', view.lean);
  label.textContent = view.label;
}

/** @returns {(message:string) => void} shows a short notice that clears itself */
function createToast(el) {
  let timer = 0;
  return (message) => {
    el.textContent = message;
    el.classList.add('is-on');
    clearTimeout(timer);
    timer = setTimeout(() => el.classList.remove('is-on'), TOAST_MS);
  };
}

function hintAlreadySeen() {
  try {
    const seen = window.localStorage.getItem(TILT_HINT_SEEN_KEY) === '1';
    window.localStorage.setItem(TILT_HINT_SEEN_KEY, '1');
    return seen;
  } catch {
    return false; // storage blocked (private mode): just show the hint again
  }
}

/**
 * This phone as the steering wheel. The maths lives in tilt.js; this owns the sensor listener, the pedals,
 * the on-screen yoke and the fall-back to touch controls when the sensor is refused or silent.
 * @param {{ hud: HTMLElement, gas: HTMLElement, brake: HTMLElement, recenter: HTMLElement, exit: HTMLElement,
 *   angle: HTMLElement, hint: HTMLElement }} els
 * @param {(message:string) => void} toast
 */
function createTilt(els, toast) {
  const pedals = { gas: false, brake: false };
  const tracker = createTiltTracker();
  let active = false;
  let watchdog = 0;
  let hintTimer = 0;

  const hideHint = () => { clearTimeout(hintTimer); els.hint.classList.remove('is-on'); };
  const paint = () => paintWheel(els.hud, els.angle, tracker.output);
  const recenter = () => { tracker.recenter(screenAngle()); paint(); };

  const onOrientation = (e) => {
    // Some browsers send one all-null event when there is no sensor; update() ignores those.
    if (!tracker.update({ beta: e.beta, gamma: e.gamma }, screenAngle(), e.timeStamp)) return;
    clearTimeout(watchdog);
    paint();
  };

  const stop = (message) => {
    if (!active) return;
    active = false;
    clearTimeout(watchdog);
    window.removeEventListener('deviceorientation', onOrientation);
    document.body.classList.remove('is-tilt');
    pedals.gas = false;
    pedals.brake = false;
    hideHint();
    if (message) toast(message);
  };

  holdButton(els.gas, pedals, 'gas', hideHint);
  holdButton(els.brake, pedals, 'brake', hideHint);
  els.recenter.addEventListener('click', recenter);
  els.exit.addEventListener('click', () => stop());

  return {
    get active() { return active; },
    get steer() { return active ? tracker.output.steer : 0; },
    get climb() { return active ? tracker.output.climb : 0; },
    get throttle() { return (pedals.gas ? 1 : 0) - (pedals.brake ? 1 : 0); },
    isManual() { return active && (pedals.gas || pedals.brake || Math.abs(tracker.output.steer) > MANUAL_THRESHOLD); },
    /**
     * Must be called directly from a click handler: iOS only shows its motion permission prompt for a
     * user gesture. Falls back to touch controls if permission is refused or no readings arrive.
     */
    start() {
      if (active || !tiltSupported()) return;
      let permission;
      try {
        const ask = window.DeviceOrientationEvent.requestPermission;
        permission = typeof ask === 'function' ? ask.call(window.DeviceOrientationEvent) : Promise.resolve('granted');
      } catch (error) {
        permission = Promise.reject(error);
      }
      active = true;
      tracker.reset(screenAngle());
      paint();
      document.body.classList.add('is-tilt');
      window.addEventListener('deviceorientation', onOrientation);
      const armWatchdog = () => {
        if (active && !tracker.hasSignal) watchdog = setTimeout(() => stop(TILT_MESSAGES.silent), TILT_SIGNAL_TIMEOUT_MS);
      };
      permission.then(
        (state) => (state === 'granted' ? armWatchdog() : stop(TILT_MESSAGES.denied)),
        () => stop(TILT_MESSAGES.denied),
      );
    },
    /** Driving has begun: take the pose the phone is held in now as neutral and show the first-run hint. */
    onDriveStart() {
      if (!active) return;
      recenter();
      if (hintAlreadySeen()) return;
      els.hint.classList.add('is-on');
      hintTimer = setTimeout(hideHint, TILT_HINT_MS);
    },
  };
}

/**
 * @param {{ joystick: HTMLElement, knob: HTMLElement, fly: HTMLElement, up: HTMLElement, down: HTMLElement, boost: HTMLElement,
 *   tilt: Parameters<typeof createTilt>[0], remote: Parameters<typeof createRemoteHost>[0], toast: HTMLElement }} touchEls
 * @param {{ onAction: (code:string) => void, isPaused: () => boolean }} handlers: one-shot keys (M, Escape, R, Enter),
 *   and whether an overlay (resume/menu) is open, in which case driving keys are ignored so the overlay can scroll.
 */
export function createControls(touchEls, handlers) {
  const held = new Set();
  const touch = { x: 0, y: 0, up: false, down: false, boost: false };
  let flyQueued = false;
  let enabled = false;
  const toast = createToast(touchEls.toast);
  const tilt = createTilt(touchEls.tilt, toast);
  const remote = createRemoteHost(touchEls.remote, { toast, paint: paintWheel, onFly: () => { if (enabled) flyQueued = true; } });

  const isTyping = (e) => e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]');

  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    if (handlers.isPaused()) { held.clear(); if (!e.repeat) handlers.onAction(e.code); return; }
    if (enabled && Object.values(KEYMAP).flat().includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    if (e.code === 'KeyF' && enabled) flyQueued = true;
    handlers.onAction(e.code);
  });
  window.addEventListener('keyup', (e) => held.delete(e.code));
  window.addEventListener('blur', () => held.clear());

  // Virtual joystick
  const { joystick, knob } = touchEls;
  let pointerId = null;
  const setKnob = (dx, dy) => {
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    touch.x = dx / JOYSTICK_RADIUS;
    touch.y = dy / JOYSTICK_RADIUS;
  };
  const moveTo = (e) => {
    const r = joystick.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > JOYSTICK_RADIUS) { dx *= JOYSTICK_RADIUS / len; dy *= JOYSTICK_RADIUS / len; }
    setKnob(dx, dy);
  };
  joystick.addEventListener('pointerdown', (e) => { pointerId = e.pointerId; joystick.setPointerCapture(pointerId); moveTo(e); });
  joystick.addEventListener('pointermove', (e) => { if (e.pointerId === pointerId) moveTo(e); });
  const release = (e) => { if (e.pointerId === pointerId) { pointerId = null; setKnob(0, 0); } };
  joystick.addEventListener('pointerup', release);
  joystick.addEventListener('pointercancel', release);

  holdButton(touchEls.up, touch, 'up');
  holdButton(touchEls.down, touch, 'down');
  holdButton(touchEls.boost, touch, 'boost');
  touchEls.fly.addEventListener('click', () => { flyQueued = true; });

  const any = (action) => [...held].some((c) => matches(action, c));
  const axis = (pos, neg) => (any(pos) ? 1 : 0) - (any(neg) ? 1 : 0);

  return {
    setEnabled(v) {
      const starting = v && !enabled;
      enabled = v;
      if (!v) held.clear();
      if (starting) tilt.onDriveStart();
    },
    /** Switch on tilt steering. Call it straight from the click handler (see createTilt). */
    startTilt() { tilt.start(); },
    /** Open the pairing panel for a phone to become the steering wheel; `onConnected` runs when it joins. */
    pairPhone(onConnected) { remote.open(onConnected); },
    /** Has the user touched any driving control this frame? Used to cancel autopilot. */
    isManual() {
      return any('forward') || any('back') || any('left') || any('right') || Math.hypot(touch.x, touch.y) > MANUAL_THRESHOLD || tilt.isManual() || remote.isManual();
    },
    /** @returns {import('./physics.js').CarInput} */
    read() {
      const flyToggle = flyQueued;
      flyQueued = false;
      if (!enabled || handlers.isPaused()) return { throttle: 0, steer: 0, boost: false, up: false, down: false, flyToggle: false };
      const up = any('up') || touch.up;
      const down = any('down') || touch.down;
      const local = axis('forward', 'back') - touch.y + tilt.throttle;
      const far = remote.input; // neutral unless a paired phone is connected and sending
      const climb = tilt.active ? tilt.climb : far.climb;
      return {
        throttle: clamp(local + far.accel, -1, 1),
        steer: clamp(axis('left', 'right') - touch.x + tilt.steer + far.steer, -1, 1),
        boost: any('boost') || touch.boost || far.boost,
        up,
        down,
        flyToggle,
        // Tilt and the paired phone fly with an analog climb command; the climb keys win while held.
        ...((tilt.active || remote.active) && !up && !down ? { climb } : {}),
        // The phone's pedals are an analog accel command, unless the keyboard is also on the throttle.
        ...(far.accel !== 0 && local === 0 ? { accel: far.accel } : {}),
      };
    },
  };
}
