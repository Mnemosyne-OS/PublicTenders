/**
 * The little geometry the tenders map needs (doc 254 §4): frames, a plain
 * equirectangular projection scaled by the cosine of the frame's middle
 * latitude (the same one ProspectionCRM draws France with, doc 198 §18.4),
 * and the hit test that turns a click into a country or a département.
 *
 * Outlines are rings of integers, longitude then latitude, in thousandths of
 * a degree.
 */

const rad = (deg: number) => (deg * Math.PI) / 180;

export interface Bounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** The frame around some rings. Null when there are none. */
export function boundsOfRings(rings: readonly number[][]): Bounds | null {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const lon = ring[i] / 1000;
      const lat = ring[i + 1] / 1000;
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  }
  return Number.isFinite(west) ? { west, east, south, north } : null;
}

/** A frame fitted in a canvas: how a point becomes a pixel. */
export interface View {
  width: number;
  height: number;
  /** Pixels per degree of latitude. */
  scale: number;
  /** Longitude degrees are narrower than latitude ones by this factor. */
  lonFactor: number;
  centerLon: number;
  centerLat: number;
  originX: number;
  originY: number;
}

/** Fits `bounds` in a `width` × `height` canvas with `margin` pixels kept free on each side. */
export function fitView(bounds: Bounds, width: number, height: number, margin = 20): View {
  const freeW = Math.max(1, width - 2 * margin);
  const freeH = Math.max(1, height - 2 * margin);
  const centerLat = (bounds.south + bounds.north) / 2;
  const centerLon = (bounds.west + bounds.east) / 2;
  // Over the whole world the middle latitude is the equator: no squeeze. Over Europe, about 0.64.
  const lonFactor = Math.max(0.1, Math.cos(rad(centerLat)));
  const spanX = Math.max(1e-6, (bounds.east - bounds.west) * lonFactor);
  const spanY = Math.max(1e-6, bounds.north - bounds.south);
  const scale = Math.max(1e-6, Math.min(freeW / spanX, freeH / spanY));
  return { width, height, scale, lonFactor, centerLon, centerLat, originX: margin + freeW / 2, originY: margin + freeH / 2 };
}

/** A point of the ground → a pixel of the canvas (y grows downwards). */
export function project(view: View, lon: number, lat: number): { x: number; y: number } {
  return {
    x: view.originX + (lon - view.centerLon) * view.lonFactor * view.scale,
    y: view.originY - (lat - view.centerLat) * view.scale,
  };
}

/** A pixel of the canvas → the point of the ground under it. */
export function unproject(view: View, x: number, y: number): { lon: number; lat: number } {
  return {
    lon: view.centerLon + (x - view.originX) / (view.lonFactor * view.scale),
    lat: view.centerLat - (y - view.originY) / view.scale,
  };
}

/** Even-odd test of a point (degrees) against one ring (thousandths). */
export function inRing(ring: readonly number[], lon: number, lat: number): boolean {
  const x = lon * 1000;
  const y = lat * 1000;
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i];
    const yi = ring[2 * i + 1];
    const xj = ring[2 * j];
    const yj = ring[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is the point inside any of these rings? */
export function inAnyRing(rings: readonly number[][], lon: number, lat: number): boolean {
  return rings.some((ring) => inRing(ring, lon, lat));
}
