// Keyboard + touch input, merged into one CarInput snapshot per frame.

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

const matches = (action, code) => KEYMAP[action].includes(code);

/**
 * @param {{ joystick: HTMLElement, knob: HTMLElement, fly: HTMLElement, up: HTMLElement, down: HTMLElement, boost: HTMLElement }} touchEls
 * @param {{ onAction: (code:string) => void, isPaused: () => boolean }} handlers: one-shot keys (M, Escape, R, Enter),
 *   and whether an overlay (resume/menu) is open, in which case driving keys are ignored so the overlay can scroll.
 */
export function createControls(touchEls, handlers) {
  const held = new Set();
  const touch = { x: 0, y: 0, up: false, down: false, boost: false };
  let flyQueued = false;
  let enabled = false;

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

  const holdButton = (el, key) => {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); touch[key] = true; });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, () => { touch[key] = false; }));
  };
  holdButton(touchEls.up, 'up');
  holdButton(touchEls.down, 'down');
  holdButton(touchEls.boost, 'boost');
  touchEls.fly.addEventListener('click', () => { flyQueued = true; });

  const any = (action) => [...held].some((c) => matches(action, c));
  const axis = (pos, neg) => (any(pos) ? 1 : 0) - (any(neg) ? 1 : 0);

  return {
    setEnabled(v) { enabled = v; if (!v) held.clear(); },
    /** Has the user touched any driving control this frame? Used to cancel autopilot. */
    isManual() {
      return any('forward') || any('back') || any('left') || any('right') || Math.hypot(touch.x, touch.y) > 0.15;
    },
    /** @returns {import('./physics.js').CarInput} */
    read() {
      const flyToggle = flyQueued;
      flyQueued = false;
      if (!enabled || handlers.isPaused()) return { throttle: 0, steer: 0, boost: false, up: false, down: false, flyToggle: false };
      return {
        throttle: Math.max(-1, Math.min(1, axis('forward', 'back') - touch.y)),
        steer: Math.max(-1, Math.min(1, axis('left', 'right') - touch.x)),
        boost: any('boost') || touch.boost,
        up: any('up') || touch.up,
        down: any('down') || touch.down,
        flyToggle,
      };
    },
  };
}
