// Phone-as-steering-wheel protocol: pairing tokens and the messages the phone sends to the desktop.
// Pure functions only (no DOM, no network), shared by the desktop host and the phone controller.

/** Pinned third-party libraries, loaded on demand from jsDelivr. */
export const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm';
export const QR_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm';

export const TOKEN_LENGTH = 20;          // 5 bits a character: 100 bits, far too many to guess
export const SEND_INTERVAL_MS = 33;      // the phone sends about 30 times a second
export const STALE_AFTER_MS = 600;       // with no message for this long, the desktop treats the wheel as let go
export const MAX_MESSAGES_PER_SECOND = 90;

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 characters; no l, o, 0 or 1 to misread
const TOKEN_PATTERN = new RegExp(`^[${ALPHABET}]{${TOKEN_LENGTH}}$`);
const PEER_PREFIX = 'roadster-wheel-';
const SHORT_CODE_LENGTH = 6;
const MAX_WHEEL_DEG = 60;
const MAX_LEAN_DEG = 90;
const MAX_MESSAGE_CHARS = 256;
const INPUT_TYPE = 'i';

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v) => Math.round(v * 1000) / 1000;
const tidy = (v, limit) => (isNumber(v) ? round(clamp(v, -limit, limit)) : 0);

/**
 * @param {Uint8Array} randomBytes at least TOKEN_LENGTH bytes from crypto.getRandomValues
 * @returns {string} the secret both devices share; it only ever travels inside the QR link
 */
export function makeToken(randomBytes) {
  if (!(randomBytes instanceof Uint8Array) || randomBytes.length < TOKEN_LENGTH) {
    throw new TypeError(`makeToken needs ${TOKEN_LENGTH} random bytes`);
  }
  return Array.from(randomBytes.slice(0, TOKEN_LENGTH), (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

/** @param {unknown} token */
export const isValidToken = (token) => typeof token === 'string' && TOKEN_PATTERN.test(token);

/** The id the desktop registers with the signalling broker. @returns {string|null} */
export const peerIdFromToken = (token) => (isValidToken(token) ? `${PEER_PREFIX}${token}` : null);

/** A short code shown on both screens so the driver can see they belong together. Display only. */
export function shortCode(token) {
  if (!isValidToken(token)) return '';
  const code = token.slice(0, SHORT_CODE_LENGTH).toUpperCase();
  return `${code.slice(0, SHORT_CODE_LENGTH / 2)}-${code.slice(SHORT_CODE_LENGTH / 2)}`;
}

/** The controller page's address. The token rides in the hash, which browsers never send to a server. */
export function remoteUrl(pageUrl, token) {
  const url = new URL('remote.html', pageUrl);
  url.hash = `k=${token}`;
  return url.href;
}

/** @param {unknown} hash `location.hash` of the controller page @returns {string|null} */
export function tokenFromHash(hash) {
  if (typeof hash !== 'string') return null;
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('k');
  return isValidToken(token) ? token : null;
}

/**
 * @typedef {{steer:number, climb:number, accel:number, boost:boolean, fly:number, wheel:number, lean:number}} RemoteInput
 *   steer, climb and accel in [-1, 1]; fly counts presses of the FLY button; wheel and lean are the
 *   phone's measured angles in degrees, only used to draw the mirrored wheel.
 */

/**
 * The message the phone sends. Short keys keep it small; every number is clamped before it leaves.
 * @param {Partial<RemoteInput>} input
 */
export function encodeInput(input) {
  return {
    t: INPUT_TYPE,
    s: tidy(input.steer, 1),
    c: tidy(input.climb, 1),
    a: tidy(input.accel, 1),
    b: input.boost ? 1 : 0,
    f: Number.isSafeInteger(input.fly) && input.fly > 0 ? input.fly : 0,
    w: tidy(input.wheel, MAX_WHEEL_DEG),
    l: tidy(input.lean, MAX_LEAN_DEG),
  };
}

function decode(raw) {
  if (typeof raw !== 'string') return raw;
  if (raw.length > MAX_MESSAGE_CHARS) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null; // not JSON: not ours
  }
}

/**
 * Validate a message that arrived over the network. Anything unexpected gives null. The result holds
 * only numbers and booleans built here, so nothing the sender wrote is passed on as-is.
 * @param {unknown} raw
 * @returns {RemoteInput|null}
 */
export function parseInput(raw) {
  const msg = decode(raw);
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg) || msg.t !== INPUT_TYPE) return null;
  const { s, c, a, b, f, w = 0, l = 0 } = msg;
  if (![s, c, a, w, l].every(isNumber)) return null;
  if (b !== 0 && b !== 1 && b !== true && b !== false) return null;
  if (!Number.isSafeInteger(f) || f < 0) return null;
  return {
    steer: clamp(s, -1, 1),
    climb: clamp(c, -1, 1),
    accel: clamp(a, -1, 1),
    boost: Boolean(b),
    fly: f,
    wheel: clamp(w, -MAX_WHEEL_DEG, MAX_WHEEL_DEG),
    lean: clamp(l, -MAX_LEAN_DEG, MAX_LEAN_DEG),
  };
}

/**
 * Token bucket: lets `perSecond` messages a second through (with one second of burst) and drops the rest.
 * @param {number} perSecond
 * @returns {{allow: (nowMs:number) => boolean}}
 */
export function createRateLimiter(perSecond) {
  let tokens = perSecond;
  let last = null;
  return {
    allow(nowMs) {
      if (!isNumber(nowMs)) return false;
      if (last !== null) tokens = Math.min(perSecond, tokens + (Math.max(0, nowMs - last) / 1000) * perSecond);
      last = nowMs;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

/** Turns the phone's running count of FLY presses into one toggle each time it moves on. */
export function createFlyLatch() {
  let seen = null;
  return {
    changed(count) {
      const fired = seen !== null && count !== seen;
      seen = count;
      return fired;
    },
    reset() { seen = null; },
  };
}
