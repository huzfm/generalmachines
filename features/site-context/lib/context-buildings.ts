import type { LngLat } from "@/types/geo";

/**
 * Surrounding buildings from OpenStreetMap via Overpass, with an honest label
 * for where each height came from:
 * - recorded:  an OSM `height` tag
 * - levels:    estimated from `building:levels` × 3 m
 * - default:   no data; drawn at a nominal 6 m so the footprint is visible
 */
export type HeightSource = "recorded" | "levels" | "default";

export const LEVEL_HEIGHT_M = 3;
export const DEFAULT_HEIGHT_M = 6;

export interface ContextBuildingProps {
  osmId: string;
  heightM: number;
  minHeightM: number;
  heightSource: HeightSource;
  name: string | null;
}

export interface ContextBuildings {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: ContextBuildingProps;
    geometry: { type: "Polygon"; coordinates: LngLat[][] };
  }[];
}

/**
 * Public Overpass instances, tried in turn. overpass.kumi.systems and overpass.private.coffee share one
 * pool of workers (some have been seen answering 200 with an HTML "no such file" database error), and
 * overpass-api.de often answers 502/406 when overloaded. The order adapts: the last instance that worked
 * goes first, one that failed goes last.
 */
export const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
] as const;
let endpointOrder: string[] = [...OVERPASS_ENDPOINTS];
const promote = (url: string) => (endpointOrder = [url, ...endpointOrder.filter((u) => u !== url)]);
const demote = (url: string) => (endpointOrder = [...endpointOrder.filter((u) => u !== url), url]);
/** For tests: restore the default order. */
export const resetEndpointOrder = () => (endpointOrder = [...OVERPASS_ENDPOINTS]);

const parseMetres = (v: string | undefined): number | null => {
  if (!v) return null;
  const n = Number.parseFloat(v.replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
};

export interface OverpassWay {
  type: "way";
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

export function parseBuildings(elements: OverpassWay[]): ContextBuildings {
  const features: ContextBuildings["features"] = [];
  for (const w of elements) {
    if (w.type !== "way" || !w.geometry || w.geometry.length < 4) continue;
    const t = w.tags ?? {};
    const recorded = parseMetres(t.height);
    const levels = parseMetres(t["building:levels"]);
    const minRecorded = parseMetres(t.min_height) ?? 0;
    const heightSource: HeightSource = recorded ? "recorded" : levels ? "levels" : "default";
    const heightM = recorded ?? (levels ? levels * LEVEL_HEIGHT_M : DEFAULT_HEIGHT_M);
    features.push({
      type: "Feature",
      properties: { osmId: `way/${w.id}`, heightM, minHeightM: Math.min(minRecorded, heightM), heightSource, name: t.name ?? null },
      geometry: { type: "Polygon", coordinates: [w.geometry.map((g) => [g.lon, g.lat] as LngLat)] },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Give up on one Overpass instance after this long and try the next (it can accept a request and never answer). */
export const ENDPOINT_TIMEOUT_MS = 12_000;

let lastHost = "";
/** Host of the Overpass instance that answered the last successful live request. */
export const lastOverpassHost = () => lastHost;

/**
 * Fetch buildings within `radiusM` of `center`. Tries the next Overpass instance when the first is busy,
 * slow, or answers with no buildings (an overloaded server can return an empty result with only a remark).
 */
export async function fetchContextBuildings(center: LngLat, radiusM: number, signal: AbortSignal): Promise<ContextBuildings> {
  const q = `[out:json][timeout:25];way["building"](around:${Math.round(radiusM)},${center[1].toFixed(6)},${center[0].toFixed(6)});out tags geom;`;
  let lastError: unknown = null;
  for (const url of [...endpointOrder]) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException("timeout", "TimeoutError")), ENDPOINT_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: q }),
        signal: AbortSignal.any([signal, timeout.signal]),
      });
      if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
        lastError = new Error(
          res.ok ? `${new URL(url).host} answered with an error page instead of data` : `${new URL(url).host} responded ${res.status}`,
        );
        demote(url);
        continue;
      }
      const json = (await res.json()) as { elements?: OverpassWay[]; remark?: string };
      const fc = parseBuildings(json.elements ?? []);
      if (!fc.features.length) {
        lastError = new Error(json.remark ? `${new URL(url).host}: ${json.remark.slice(0, 80)}` : `${new URL(url).host} returned no buildings`);
        demote(url);
        continue;
      }
      promote(url);
      lastHost = new URL(url).host;
      return fc;
    } catch (err) {
      if (signal.aborted) throw err;
      demote(url);
      lastError = timeout.signal.aborted ? new Error(`${new URL(url).host} did not answer in ${ENDPOINT_TIMEOUT_MS / 1000} s`) : err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Overpass unavailable");
}
