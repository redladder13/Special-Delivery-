import 'server-only';

/**
 * Address geocoding with an explicit degraded mode.
 *
 * Geocoding is a hard dependency we do not control, so a provider outage must
 * not stop the shop taking orders. When the provider is unset, misconfigured,
 * slow or erroring, we return `{ ok: true, degraded: true }` with no
 * coordinates and let zone matching fall back to the city/ZIP allowlist.
 * Callers can tell the two apart and record which path an order took.
 */

export interface GeocodeResult {
  ok: boolean;
  degraded: boolean;
  lat: number | null;
  lng: number | null;
  formatted: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  error?: string;
}

const TIMEOUT_MS = 4_000;

function degraded(reason: string): GeocodeResult {
  return {
    ok: true, degraded: true, lat: null, lng: null,
    formatted: null, city: null, state: null, postalCode: null, error: reason,
  };
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeAddress(
  query: string,
  provider: 'google' | 'mapbox' | 'none',
): Promise<GeocodeResult> {
  if (!query.trim()) return degraded('empty query');

  try {
    if (provider === 'google') return await geocodeGoogle(query);
    if (provider === 'mapbox') return await geocodeMapbox(query);
    return degraded('no geocoding provider configured');
  } catch (err) {
    // Timeouts, DNS failures, provider 5xx — all handled the same way.
    console.error('[geocode] provider failed, falling back to allowlist:', err);
    return degraded('geocoding provider unavailable');
  }
}

async function geocodeGoogle(query: string): Promise<GeocodeResult> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return degraded('GOOGLE_MAPS_API_KEY not set');

  const url =
    'https://maps.googleapis.com/maps/api/geocode/json' +
    `?address=${encodeURIComponent(query)}&components=country:US|administrative_area:OR&key=${key}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) return degraded(`google http ${res.status}`);

  const data = (await res.json()) as {
    status: string;
    results?: {
      formatted_address: string;
      geometry: { location: { lat: number; lng: number } };
      address_components: { long_name: string; short_name: string; types: string[] }[];
    }[];
  };

  if (data.status === 'ZERO_RESULTS') {
    return { ...degraded('address not found'), ok: false, degraded: false };
  }
  const hit = data.results?.[0];
  if (data.status !== 'OK' || !hit) return degraded(`google status ${data.status}`);

  const part = (type: string) =>
    hit.address_components.find((c) => c.types.includes(type));

  return {
    ok: true, degraded: false,
    lat: hit.geometry.location.lat,
    lng: hit.geometry.location.lng,
    formatted: hit.formatted_address,
    city: part('locality')?.long_name ?? part('sublocality')?.long_name ?? null,
    state: part('administrative_area_level_1')?.short_name ?? null,
    postalCode: part('postal_code')?.long_name ?? null,
  };
}

async function geocodeMapbox(query: string): Promise<GeocodeResult> {
  const token = process.env.MAPBOX_ACCESS_TOKEN;
  if (!token) return degraded('MAPBOX_ACCESS_TOKEN not set');

  const url =
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?country=us&limit=1&access_token=${token}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) return degraded(`mapbox http ${res.status}`);

  const data = (await res.json()) as {
    features?: {
      place_name: string;
      center: [number, number];
      context?: { id: string; text: string; short_code?: string }[];
    }[];
  };

  const hit = data.features?.[0];
  if (!hit) return { ...degraded('address not found'), ok: false, degraded: false };

  const ctx = (prefix: string) => hit.context?.find((c) => c.id.startsWith(prefix));

  return {
    ok: true, degraded: false,
    lat: hit.center[1],
    lng: hit.center[0],
    formatted: hit.place_name,
    city: ctx('place')?.text ?? null,
    state: ctx('region')?.short_code?.replace('US-', '') ?? null,
    postalCode: ctx('postcode')?.text ?? null,
  };
}
