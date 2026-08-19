import type { GeoPolygon, Zone } from './types';

/**
 * Zone matching, deliberately dependency-free so it can run anywhere and be
 * unit-tested without a database or a geocoder.
 *
 * Match order, most to least specific:
 *   1. polygon containment (if the zone has one and we have coordinates)
 *   2. postal code allowlist
 *   3. city name allowlist
 * A global radius check is the last-resort fallback, handled by the caller.
 */

export function normalizeCity(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizePostal(value: string): string {
  return value.trim().slice(0, 5);
}

/** Ray casting. Points exactly on an edge count as inside. */
export function pointInPolygon(lat: number, lng: number, polygon: GeoPolygon): boolean {
  const rings = polygon.coordinates;
  if (!rings || rings.length === 0) return false;

  const inRing = (ring: [number, number][]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      // On-edge test (collinear and within the segment's bounding box).
      const cross = (xj - xi) * (lat - yi) - (yj - yi) * (lng - xi);
      if (
        Math.abs(cross) < 1e-12 &&
        lng >= Math.min(xi, xj) - 1e-12 && lng <= Math.max(xi, xj) + 1e-12 &&
        lat >= Math.min(yi, yj) - 1e-12 && lat <= Math.max(yi, yj) + 1e-12
      ) {
        return true;
      }
      const intersects = yi > lat !== yj > lat &&
        lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
      if (intersects) inside = !inside;
    }
    return inside;
  };

  // Outer ring must contain the point; any subsequent ring is a hole.
  if (!inRing(rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (inRing(rings[i])) return false;
  }
  return true;
}

const EARTH_RADIUS_MILES = 3958.8;

export function haversineMiles(
  lat1: number, lng1: number, lat2: number, lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface ZoneMatchInput {
  city: string;
  postal_code: string;
  lat?: number | null;
  lng?: number | null;
}

export type ZoneMatchReason = 'polygon' | 'postal' | 'city' | 'radius' | null;

export interface ZoneMatch {
  zone: Zone | null;
  reason: ZoneMatchReason;
  distanceMiles: number | null;
  /** Set when the address matched a zone the operator has switched off. */
  disabledZoneName: string | null;
}

export function matchZone(
  input: ZoneMatchInput,
  zones: Zone[],
  fallback: { originLat: number; originLng: number; maxRadiusMiles: number },
): ZoneMatch {
  const city = normalizeCity(input.city ?? '');
  const postal = normalizePostal(input.postal_code ?? '');
  const hasCoords = typeof input.lat === 'number' && typeof input.lng === 'number';

  const distanceMiles = hasCoords
    ? haversineMiles(fallback.originLat, fallback.originLng, input.lat!, input.lng!)
    : null;

  /** Does this zone explicitly claim the address, enabled or not? */
  const claims = (zone: Zone): ZoneMatchReason => {
    if (hasCoords && zone.polygon && pointInPolygon(input.lat!, input.lng!, zone.polygon)) {
      return 'polygon';
    }
    if (postal && zone.postal_codes.some((p) => normalizePostal(p) === postal)) return 'postal';
    if (city && zone.city_names.some((c) => normalizeCity(c) === city)) return 'city';
    return null;
  };

  // Most specific match wins, so a polygon beats a ZIP and a ZIP beats a city.
  const priority: Exclude<ZoneMatchReason, null | 'radius'>[] = ['polygon', 'postal', 'city'];
  let best: { zone: Zone; reason: ZoneMatchReason } | null = null;
  let bestRank = priority.length;

  for (const zone of zones) {
    const reason = claims(zone);
    if (!reason) continue;
    const rank = priority.indexOf(reason as Exclude<ZoneMatchReason, null | 'radius'>);
    // Prefer an enabled zone over a disabled one at the same specificity, so a
    // ZIP shared by two towns is still served while only one is switched off.
    if (rank < bestRank || (rank === bestRank && !best!.zone.enabled && zone.enabled)) {
      best = { zone, reason };
      bestRank = rank;
    }
  }

  if (best) {
    if (best.zone.enabled) {
      return { zone: best.zone, reason: best.reason, distanceMiles, disabledZoneName: null };
    }
    // The address belongs to a town the operator has switched off. That is a
    // deliberate decision, so the radius fallback must not quietly undo it.
    return { zone: null, reason: null, distanceMiles, disabledZoneName: best.zone.name };
  }

  // Radius fallback: inside the service radius but not in a named zone. The
  // order records "radius" so the operator can see it and add a zone later.
  if (distanceMiles !== null && distanceMiles <= fallback.maxRadiusMiles) {
    return { zone: null, reason: 'radius', distanceMiles, disabledZoneName: null };
  }

  return { zone: null, reason: null, distanceMiles, disabledZoneName: null };
}
