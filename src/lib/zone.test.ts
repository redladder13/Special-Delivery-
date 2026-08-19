import { describe, expect, it } from 'vitest';
import { haversineMiles, matchZone, pointInPolygon } from './zone';
import type { Zone } from './types';

const zone = (over: Partial<Zone>): Zone => ({
  id: over.name ?? 'z', name: 'Z', enabled: true, city_names: [], postal_codes: [],
  polygon: null, delivery_fee_cents: null, min_subtotal_cents: null,
  free_delivery_over_cents: null, eta_minutes: null, sort_order: 0, ...over,
});

const fallback = { originLat: 42.3265, originLng: -122.8756, maxRadiusMiles: 18 };

describe('pointInPolygon', () => {
  const square = {
    type: 'Polygon' as const,
    coordinates: [[[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as [number, number][]],
  };
  it('accepts an interior point', () => expect(pointInPolygon(0, 0, square)).toBe(true));
  it('rejects an exterior point', () => expect(pointInPolygon(5, 5, square)).toBe(false));
  it('accepts a point on the boundary', () => expect(pointInPolygon(-1, 0, square)).toBe(true));
});

describe('haversineMiles', () => {
  it('measures Medford to Ashland at roughly 12 miles', () => {
    const d = haversineMiles(42.3265, -122.8756, 42.1946, -122.7095);
    expect(d).toBeGreaterThan(10);
    expect(d).toBeLessThan(14);
  });
});

describe('matchZone', () => {
  const zones = [
    zone({ name: 'Medford', city_names: ['Medford'], postal_codes: ['97501', '97504'] }),
    zone({ name: 'Ashland', city_names: ['Ashland'], postal_codes: ['97520'] }),
  ];

  it('matches on postal code before city', () => {
    const m = matchZone({ city: 'Nowhere', postal_code: '97520' }, zones, fallback);
    expect(m.zone?.name).toBe('Ashland');
    expect(m.reason).toBe('postal');
  });

  it('matches on city name case- and space-insensitively', () => {
    const m = matchZone({ city: '  medford ', postal_code: '' }, zones, fallback);
    expect(m.reason).toBe('city');
  });

  it('prefers a polygon match over the allowlists', () => {
    const poly = zone({
      name: 'Poly',
      polygon: { type: 'Polygon', coordinates: [[[-123, 42], [-122, 42], [-122, 43], [-123, 43], [-123, 42]]] },
    });
    const m = matchZone({ city: 'Ashland', postal_code: '97520', lat: 42.5, lng: -122.5 }, [poly, ...zones], fallback);
    expect(m.reason).toBe('polygon');
  });

  it('ignores a disabled zone so the operator can switch a town off', () => {
    const off = [zone({ name: 'Medford', city_names: ['Medford'], enabled: false })];
    expect(matchZone({ city: 'Medford', postal_code: '' }, off, fallback).zone).toBeNull();
  });

  it('does not let the radius fallback resurrect a switched-off town', () => {
    // Medford is inside the service radius, so without this the operator's
    // toggle would have no effect on the town the kitchen sits in.
    const off = [zone({ name: 'Medford', city_names: ['Medford'], postal_codes: ['97501'], enabled: false })];
    const m = matchZone(
      { city: 'Medford', postal_code: '97501', lat: 42.3265, lng: -122.8756 }, off, fallback,
    );
    expect(m.reason).toBeNull();
    expect(m.disabledZoneName).toBe('Medford');
  });

  it('still serves a ZIP shared with an enabled zone', () => {
    const mixed = [
      zone({ name: 'Off', postal_codes: ['97530'], enabled: false }),
      zone({ name: 'On', postal_codes: ['97530'], enabled: true }),
    ];
    expect(matchZone({ city: '', postal_code: '97530' }, mixed, fallback).zone?.name).toBe('On');
  });

  it('prefers a polygon match over a disabled city listing', () => {
    const zones2 = [
      zone({ name: 'OffCity', city_names: ['Medford'], enabled: false }),
      zone({
        name: 'OnPoly', enabled: true,
        polygon: { type: 'Polygon', coordinates: [[[-123, 42], [-122, 42], [-122, 43], [-123, 43], [-123, 42]]] },
      }),
    ];
    const m = matchZone({ city: 'Medford', postal_code: '', lat: 42.5, lng: -122.5 }, zones2, fallback);
    expect(m.zone?.name).toBe('OnPoly');
  });

  it('falls back to the service radius when nothing is listed', () => {
    const m = matchZone({ city: 'Unlisted', postal_code: '', lat: 42.33, lng: -122.88 }, zones, fallback);
    expect(m.reason).toBe('radius');
  });

  it('reports no match well outside the radius', () => {
    const m = matchZone({ city: 'Portland', postal_code: '97201', lat: 45.5, lng: -122.6 }, zones, fallback);
    expect(m.reason).toBeNull();
    expect(m.zone).toBeNull();
  });
});
