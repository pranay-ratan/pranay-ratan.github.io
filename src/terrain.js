// The shape of Vancouver's north shore mountains, as a pure function of the hub's chart coordinates, so the
// mesh, the trees on its slopes and the city's plots all read the same ground.

/** The ground the range covers, in the hub's chart. */
export const RANGE = Object.freeze({ minE: -150, maxE: 236, minN: 112, maxN: 268 });
export const CELL = 2.3; // grid the range is sampled on, for the mesh and the ground alike
const PEAK = 74;
const FOOTHILL = 5;
const KEEP_CLEAR = Object.freeze([15, 44]); // the slopes start this far from a road or stop, and are full height by the second figure

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

function noise(x, y) {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const low = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * u;
  const high = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * u;
  return low + (high - low) * v;
}

/** Layered noise folded into sharp crests, 0..1; each finer layer is strongest along the crests above it. */
function ridges(x, y) {
  let sum = 0;
  let total = 0;
  let weight = 1;
  for (let octave = 0; octave < 5; octave += 1) {
    const f = 2.07 ** octave;
    const crest = (1 - Math.abs(noise(x * f + octave * 17.3, y * f - octave * 9.1) * 2 - 1)) ** 2;
    const share = 0.52 ** octave;
    sum += crest * share * weight;
    total += share;
    weight = Math.min(1, 0.35 + crest);
  }
  return sum / total;
}

/**
 * Height of the range above the ground at chart (e, n).
 * @param {number} clearance distance from there to the nearest road or stop
 */
export function mountainHeight(e, n, clearance) {
  const edge = Math.min(smoothstep(RANGE.minE, RANGE.minE + 55, e), 1 - smoothstep(RANGE.maxE - 55, RANGE.maxE, e));
  const rise = smoothstep(RANGE.minN, 178, n) * (1 - smoothstep(205, RANGE.maxN, n));
  const envelope = edge * rise * smoothstep(...KEEP_CLEAR, clearance);
  if (envelope <= 0) return 0;
  return envelope * (FOOTHILL + PEAK * ridges(e * 0.0165 + 3.1, n * 0.0165 + 7.7) ** 1.25);
}

/**
 * The range sampled once on a grid, so that asking for the ground under the car costs next to nothing.
 * @param {(e:number, n:number) => number} clearance distance to the nearest road or stop
 * @returns {(e:number, n:number) => number} height above the ground at chart (e, n); 0 outside the range
 */
export function createGround(clearance) {
  const cols = Math.round((RANGE.maxE - RANGE.minE) / CELL) + 1;
  const rows = Math.round((RANGE.maxN - RANGE.minN) / CELL) + 1;
  const grid = Float32Array.from({ length: cols * rows }, (_, k) => {
    const [e, n] = [RANGE.minE + (k % cols) * CELL, RANGE.minN + Math.floor(k / cols) * CELL];
    return mountainHeight(e, n, clearance(e, n));
  });
  return (e, n) => {
    const [x, y] = [(e - RANGE.minE) / CELL, (n - RANGE.minN) / CELL];
    if (!(x >= 0 && y >= 0 && x <= cols - 1 && y <= rows - 1)) return 0;
    const [i, j] = [Math.min(cols - 2, Math.floor(x)), Math.min(rows - 2, Math.floor(y))];
    const [u, v] = [x - i, y - j];
    const at = j * cols + i;
    const south = grid[at] * (1 - u) + grid[at + 1] * u;
    const north = grid[at + cols] * (1 - u) + grid[at + cols + 1] * u;
    return south * (1 - v) + north * v;
  };
}
