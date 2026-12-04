#!/usr/bin/env node
// Builds public/data/bkk-rail-stations.geojson from OpenStreetMap (ODbL 1.0,
// © OpenStreetMap contributors) via the Overpass API. Used only for the
// "within 500 m of a mass-transit station" conditions in the zoning plan.
//
// Usage: node scripts/data/fetch-stations.mjs [saved-overpass-response.json]

import { readFile, writeFile } from "node:fs/promises";

const OUT = new URL("../../public/data/bkk-rail-stations.geojson", import.meta.url);
const QUERY = `[out:json][timeout:90];
(node["railway"="station"](13.49,100.32,13.96,100.94);
 way["railway"="station"](13.49,100.32,13.96,100.94););
out tags center;`;

const ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

async function query() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "bkk-feasibility-data/0.1" },
        body: new URLSearchParams({ data: QUERY }),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok && res.headers.get("content-type")?.includes("json")) return res.json();
      console.warn(`${url} → ${res.status} ${res.headers.get("content-type")}, retrying`);
    } catch (err) {
      console.warn(`${url} → ${err.message}, retrying`);
    }
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
  throw new Error("Overpass unavailable");
}

// A saved Overpass JSON response can be passed when the public servers are at capacity.
const json = process.argv[2] ? JSON.parse(await readFile(process.argv[2], "utf8")) : await query();

const features = json.elements.map((e) => {
  const t = e.tags ?? {};
  const lon = e.lon ?? e.center.lon;
  const lat = e.lat ?? e.center.lat;
  return {
    type: "Feature",
    properties: {
      osmId: `${e.type}/${e.id}`,
      name: t["name:en"] ?? t.name ?? null,
      nameTh: t.name ?? null,
      network: t.network ?? null,
      station: t.station ?? null,
    },
    geometry: { type: "Point", coordinates: [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6] },
  };
});

await writeFile(
  OUT,
  JSON.stringify({
    type: "FeatureCollection",
    metadata: {
      source: "OpenStreetMap via Overpass API",
      licence: "ODbL 1.0 — © OpenStreetMap contributors",
      osmBase: json.osm3s?.timestamp_osm_base,
      retrievedAt: new Date().toISOString(),
    },
    features,
  }),
);
console.log(`wrote ${features.length} stations`);
