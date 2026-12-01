// Loads real coastlines and paints the globe's data texture on a canvas:
//   R = land mask (soft-edged, thresholded in the shader for crisp coasts at any zoom)
//   G = city lights    B = wide-blurred land mask (drives shallow water and beaches)
import * as THREE from 'three';
import { decodeLandRings, createLandLookup } from './topo.js';
import { latLonToVec } from './geo.js';
import { CITIES } from './cities.js';

const LAND_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-50m.json';
const FETCH_TIMEOUT_MS = 8000;
const LOOKUP_WIDTH = 1024;
const MINI_RING_MIN_POINTS = 24;
const MINI_RING_STEP = 5;

/** Fetch and decode the coastline rings. Resolves to [] if the data cannot be loaded. */
export async function loadLandRings() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(LAND_URL, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return decodeLandRings(await response.json());
  } catch (error) {
    console.warn('Coastline data unavailable; rendering an ocean planet with island hubs.', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawLand(ctx, rings, width, height, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * width;
      const y = ((90 - lat) / 180) * height;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.fill('evenodd');
}

function drawCityLights(ctx, width, height) {
  const toXY = (lat, lon) => [((lon + 180) / 360) * width, ((90 - lat) / 180) * height];
  const dot = (x, y, radius, strength) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, `rgba(0,${Math.round(255 * strength)},0,1)`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  };
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const [lat, lon, weight] of CITIES) {
    const [x, y] = toXY(lat, lon);
    dot(x, y, 2.5 + weight * 2.2, 0.55 + weight * 0.15);
    for (let i = 0; i < weight * 7; i += 1) {
      const a = random() * Math.PI * 2;
      const r = (2 + random() * 9) * weight;
      dot(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.8, 1.2 + random() * 2, 0.3 + random() * 0.3);
    }
  }
}

/**
 * @param {number[][][]} rings coastline rings of [lon, lat]
 * @param {{ width: number }} options texture width (height is half)
 * @returns {{ texture: THREE.CanvasTexture, isLand: (lat:number, lon:number) => boolean, miniRings: Float32Array[] }}
 */
export function buildEarthData(rings, { width }) {
  const height = width / 2;
  const fine = makeCanvas(width * 2, height * 2);
  drawLand(fine.getContext('2d'), rings, fine.width, fine.height, '#f00');
  const coarse = makeCanvas(512, 256);
  drawLand(coarse.getContext('2d'), rings, coarse.width, coarse.height, '#00f');

  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'lighter';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(fine, 0, 0, width, height); // downsampling softens the coast into a gradient
  ctx.drawImage(coarse, 0, 0, width, height); // upsampling gives the wide falloff
  drawCityLights(ctx, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  const lookupCanvas = makeCanvas(LOOKUP_WIDTH, LOOKUP_WIDTH / 2);
  const lookupCtx = lookupCanvas.getContext('2d', { willReadFrequently: true });
  drawLand(lookupCtx, rings, lookupCanvas.width, lookupCanvas.height, '#f00');
  const isLand = createLandLookup(lookupCtx.getImageData(0, 0, lookupCanvas.width, lookupCanvas.height));

  // Thinned coastlines as unit vectors, for the HUD's mini-globe.
  const miniRings = rings
    .filter((ring) => ring.length >= MINI_RING_MIN_POINTS)
    .map((ring) => {
      const kept = ring.filter((_, i) => i % MINI_RING_STEP === 0);
      const out = new Float32Array(kept.length * 3);
      kept.forEach(([lon, lat], i) => out.set(latLonToVec(lat, lon), i * 3));
      return out;
    });

  return { texture, isLand, miniRings };
}
