import { NextRequest } from 'next/server';
import { z } from 'zod';
import { geocodeAddress } from '@/lib/geocode';
import { getSettings } from '@/lib/settings';
import { getZones } from '@/lib/menu';
import { matchZone } from '@/lib/zone';
import { fail, fromZodError, ok } from '@/lib/http';

export const dynamic = 'force-dynamic';

const schema = z.object({
  query: z.string().trim().min(3).max(300),
});

/**
 * Zone check. This runs before anything else in the order flow, so it has to
 * answer even when the geocoder is down: on a provider failure we fall back to
 * the city/ZIP allowlist and say so in `degraded`.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('Expected a JSON body.', 'bad_json');
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return fromZodError(parsed.error as z.ZodError);

  const settings = await getSettings();
  const geo = await geocodeAddress(parsed.data.query, settings.geocoding_provider);

  if (!geo.ok) {
    return ok({
      found: false,
      degraded: false,
      deliverable: false,
      message: 'We could not find that address. Check the street number and ZIP code.',
    });
  }

  // With no coordinates we still parse a city and ZIP out of the raw text so
  // the allowlist has something to match on.
  const parsedText = parseAddressText(parsed.data.query);
  const city = geo.city ?? parsedText.city;
  const postalCode = geo.postalCode ?? parsedText.postalCode;

  const zones = await getZones();
  const match = matchZone(
    { city: city ?? '', postal_code: postalCode ?? '', lat: geo.lat, lng: geo.lng },
    zones,
    {
      originLat: settings.origin_lat,
      originLng: settings.origin_lng,
      maxRadiusMiles: settings.max_radius_miles,
    },
  );

  return ok({
    found: true,
    degraded: geo.degraded,
    deliverable: match.reason !== null,
    reason: match.reason,
    zoneName: match.zone?.name ?? (match.reason === 'radius' ? 'Outer service radius' : null),
    etaMinutes: match.zone?.eta_minutes ?? settings.default_eta_minutes,
    distanceMiles: match.distanceMiles,
    formatted: geo.formatted,
    city,
    state: geo.state ?? 'OR',
    postalCode,
    lat: geo.lat,
    lng: geo.lng,
    line1: geo.formatted ? geo.formatted.split(',')[0] : parsed.data.query,
  });
}

/** Best-effort city/ZIP extraction for the no-geocoder path. */
function parseAddressText(value: string): { city: string | null; postalCode: string | null } {
  const zip = value.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1] ?? null;
  const parts = value.split(',').map((p) => p.trim()).filter(Boolean);
  let city: string | null = null;
  if (parts.length >= 2) {
    // "123 Main St, Medford, OR 97501" -> "Medford"
    city = parts[1].replace(/\b[A-Z]{2}\b\s*\d{5}.*$/, '').trim() || null;
  }
  return { city, postalCode: zip };
}
