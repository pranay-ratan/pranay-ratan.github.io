// Minimal TopoJSON decoder for the world-atlas "land" object, plus a land/water lookup.
// Pure functions, no dependencies, so they are unit-testable.

/** Decode one delta-encoded, quantised arc into absolute [lon, lat] points. */
function decodeArc(arc, transform) {
  if (!transform) return arc.map(([x, y]) => [x, y]);
  let x = 0;
  let y = 0;
  return arc.map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * transform.scale[0] + transform.translate[0], y * transform.scale[1] + transform.translate[1]];
  });
}

/** Stitch a ring's arcs together. Negative indices mean "arc ~i, reversed". */
function stitchRing(arcIndices, arcs) {
  return arcIndices.flatMap((index, i) => {
    const points = index >= 0 ? arcs[index] : [...arcs[~index]].reverse();
    return i === 0 ? points : points.slice(1); // neighbouring arcs share their joint
  });
}

function collectPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'GeometryCollection') return geometry.geometries.flatMap(collectPolygons);
  if (geometry.type === 'MultiPolygon') return geometry.arcs;
  if (geometry.type === 'Polygon') return [geometry.arcs];
  return [];
}

/**
 * @param {{arcs:number[][][], transform?:{scale:number[], translate:number[]}, objects:Record<string, any>}} topology
 * @returns {number[][][]} rings, each a closed list of [lon, lat] points
 */
export function decodeLandRings(topology) {
  const land = topology?.objects?.land;
  if (!land) throw new Error('TopoJSON has no "land" object');
  const arcs = topology.arcs.map((arc) => decodeArc(arc, topology.transform));
  return collectPolygons(land).flatMap((polygon) => polygon.map((ring) => stitchRing(ring, arcs)));
}

/**
 * Build an isLand(lat, lon) lookup from an equirectangular RGBA mask (red channel = land).
 * @param {{data:Uint8ClampedArray, width:number, height:number}} image
 * @returns {(lat:number, lon:number) => boolean}
 */
export function createLandLookup(image) {
  const { data, width, height } = image;
  return (lat, lon) => {
    const x = Math.min(width - 1, Math.max(0, Math.floor(((lon + 180) / 360) * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(((90 - lat) / 180) * height)));
    return data[(y * width + x) * 4] > 127;
  };
}
