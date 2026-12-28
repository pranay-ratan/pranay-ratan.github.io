// Physically based surface textures, generated at start-up rather than downloaded. Each surface begins as a
// tiling height field; its normal map comes from the slopes and its roughness from the same relief.
import * as THREE from 'three';

const SIZE = 512;

/** Tiling value noise: `cells` lattice cells across the tile. Returns a sampler over [0, 1). */
function tilingNoise(cells, seed) {
  const lattice = new Float32Array(cells * cells);
  let s = seed;
  for (let i = 0; i < lattice.length; i += 1) { s = (s * 16807) % 2147483647; lattice[i] = s / 2147483647; }
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const at = (i, j) => lattice[(j % cells) * cells + (i % cells)];
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const low = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return top + (low - top) * sy;
  };
}

function heightField(sample) {
  const field = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) field[y * SIZE + x] = sample(x / SIZE, y / SIZE);
  return field;
}

function dataTexture(write, { color = false } = {}) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const i = y * SIZE + x;
      const [r, g, b] = write(x, y, i);
      data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, SIZE, SIZE);
  Object.assign(texture, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true, anisotropy: 8, colorSpace: color ? THREE.SRGBColorSpace : THREE.NoColorSpace, needsUpdate: true,
  });
  return texture;
}

/** Normal in rgb from the slopes of a height field. */
function normalMap(field, strength) {
  const at = (x, y) => field[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  return dataTexture((x, y) => {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
    const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
    const k = 127.5 / Math.hypot(dx, dy, 1);
    return [127.5 + dx * k, 127.5 + dy * k, 127.5 + k];
  });
}

const grey = (value) => { const v = Math.max(0, Math.min(255, value)); return [v, v, v]; };

/** Coarse aggregate bound in tar, with a few filled cracks. */
export function createAsphalt() {
  const stones = tilingNoise(170, 11);
  const grit = tilingNoise(256, 23);
  const wear = tilingNoise(7, 5);
  const bend = tilingNoise(5, 41);
  const crack = (u, v) => Math.max(0, 1 - Math.abs(((u + bend(u, v) * 0.35 + 0.1) % 1) - 0.5) * 170) * (wear(v, u) > 0.52 ? 1 : 0);
  const height = heightField((u, v) => stones(u, v) ** 2 * 0.7 + grit(u, v) * 0.3 - crack(u, v) * 0.5);
  return {
    height,
    normal: normalMap(height, 2.4),
    roughness: dataTexture((x, y, i) => grey(178 + height[i] * 70)),
    /** Shade of the asphalt at tile position (u, v), about 1 on average. */
    shade: (u, v) => 0.72 + 0.4 * wear(u, v) + 0.35 * (height[Math.floor(v * SIZE) * SIZE + Math.floor(u * SIZE)] - 0.35),
  };
}

/** Cast panels with joints and rain streaks. Red and green hold the normal's slope, blue the roughness. */
export function createConcrete() {
  const cloud = tilingNoise(9, 77);
  const pores = tilingNoise(128, 31);
  const streak = tilingNoise(60, 13);
  const joint = (t) => Math.max(0, 1 - Math.min(t % 0.5, 0.5 - (t % 0.5)) * 130);
  const height = heightField((u, v) => cloud(u, v) * 0.4 + pores(u, v) * 0.35 - Math.max(joint(u), joint(v)) * 0.8);
  const normal = normalMap(height, 2);
  const { data } = normal.image;
  return dataTexture((x, y, i) => [data[i * 4], data[i * 4 + 1], 120 + 60 * streak(x / SIZE, 0) + 50 * cloud(x / SIZE, y / SIZE)]);
}

/** Road paint over asphalt: `map` is the lit colour, `glow` what shines at night. */
export function createRoadPaint(asphalt) {
  const width = 512;
  const height = 1024;
  const draw = (base, edge, dash) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, width, height);
    g.fillStyle = edge;
    g.fillRect(26, 0, 11, height);
    g.fillRect(width - 37, 0, 11, height);
    g.fillStyle = dash;
    g.fillRect(width / 2 - 6, 0, 12, height * 0.44);
    const image = g.getImageData(0, 0, width, height);
    const { data } = image;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const shade = asphalt.shade(x / width, y / height);
        const painted = data[i] + data[i + 1] + data[i + 2] > 0;
        const worn = painted ? Math.min(1, Math.max(0.25, shade * 1.05)) : 0; // paint wears off the high stones
        for (let c = 0; c < 3; c += 1) data[i + c] = base[c] * shade * (1 - worn) + data[i + c] * worn;
      }
    }
    g.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  return { map: draw([42, 44, 50], '#c9ced6', '#e0b24a'), glow: draw([0, 0, 0], '#5ab4ff', '#ffb648') };
}
