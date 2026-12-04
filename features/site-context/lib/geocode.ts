import type { LngLat } from "@/types/geo";

/** Bangkok bounding box, used to keep search results local. */
export const BANGKOK_BBOX = { west: 100.32, south: 13.49, east: 100.94, north: 13.96 };

export interface GeocodeResult {
  label: string;
  center: LngLat;
}

/**
 * Parse "lat, lng" or "lng, lat" typed by the user. Bangkok latitudes (~13.7)
 * and longitudes (~100.5) cannot be confused, so either order is accepted.
 */
export function parseCoordinates(text: string): LngLat | null {
  const m = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const [lat, lng] = Math.abs(a) <= 90 && Math.abs(b) > 90 ? [a, b] : Math.abs(b) <= 90 && Math.abs(a) > 90 ? [b, a] : [a, b];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return [lng, lat];
}

/**
 * Place search via OpenStreetMap Nominatim, restricted to Bangkok. Called only
 * on submit (no autocomplete), per the Nominatim usage policy.
 */
export async function searchPlace(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const { west, south, east, north } = BANGKOK_BBOX;
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: "5",
    countrycodes: "th",
    viewbox: `${west},${north},${east},${south}`,
    bounded: "1",
    "accept-language": "en,th",
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { signal });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const json = (await res.json()) as { display_name: string; lat: string; lon: string }[];
  return json.map((r) => ({ label: r.display_name, center: [Number(r.lon), Number(r.lat)] }));
}
