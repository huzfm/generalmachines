#!/usr/bin/env node
// Builds public/data/osm-buildings/: a snapshot of every OpenStreetMap building
// (ODbL 1.0, © OpenStreetMap contributors) in and around the supported zone, ย.9,
// so the 3D surroundings do not depend on the public Overpass servers, which are
// often overloaded or down.
//
// The area is cut into tiles of TILE_DEG degrees. A tile is kept if it lies within
// BUFFER_DEG of any ย.9 area (more than the 350 m context radius), so a plot
// anywhere in ย.9 has all its surroundings in the snapshot.
//
// Each tile keeps the mapped footprint (vertices rounded to 1e-6°, about 0.1 m)
// and the raw OSM tags the app reads (height, building:levels, min_height, name),
// so the app parses snapshot and live data with the same code.
//
// Usage: node scripts/data/fetch-context-buildings.mjs [--force] [--reverse] [--only=10058_1373,10059_1373]
// Resumable: tiles already written are skipped unless --force is given. --only fetches just the listed tiles.

import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

const TILE_DEG = 0.01;
const BUFFER_DEG = 0.005; // ~550 m, more than the 350 m context radius
const Q = 1e6; // coordinate quantum: 1e-6°
const OUT = new URL("../../public/data/osm-buildings/", import.meta.url);
const ZONING = new URL("../../public/data/bkk-zoning-2556.geojson", import.meta.url);
const ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];
const force = process.argv.includes("--force");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",") ?? null;

const zoning = JSON.parse(await readFile(ZONING, "utf8"));
const y9 = zoning.features.filter((f) => f.properties.zone === "ย.9");

// Tiles near any ย.9 area: a tile is kept if any vertex of a ย.9 polygon lies within BUFFER_DEG of it,
// or the tile lies inside the polygon's bounding box and the polygon covers the tile centre.
const keyOf = (tx, ty) => `${tx}_${ty}`;
const tiles = new Set();
const inRing = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
for (const f of y9) {
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) {
    const outer = poly[0];
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of outer) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    // Densify the boundary so long edges also mark the tiles they pass near.
    for (let i = 0; i < outer.length - 1; i++) {
      const [x0, y0] = outer[i];
      const [x1, y1] = outer[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (TILE_DEG / 4)));
      for (let k = 0; k <= steps; k++) {
        const x = x0 + ((x1 - x0) * k) / steps;
        const y = y0 + ((y1 - y0) * k) / steps;
        for (let tx = Math.floor((x - BUFFER_DEG) / TILE_DEG); tx <= Math.floor((x + BUFFER_DEG) / TILE_DEG); tx++)
          for (let ty = Math.floor((y - BUFFER_DEG) / TILE_DEG); ty <= Math.floor((y + BUFFER_DEG) / TILE_DEG); ty++) tiles.add(keyOf(tx, ty));
      }
    }
    for (let tx = Math.floor(w / TILE_DEG); tx <= Math.floor(e / TILE_DEG); tx++)
      for (let ty = Math.floor(s / TILE_DEG); ty <= Math.floor(n / TILE_DEG); ty++)
        if (inRing((tx + 0.5) * TILE_DEG, (ty + 0.5) * TILE_DEG, outer)) tiles.add(keyOf(tx, ty));
  }
}
const keys = [...tiles].sort().filter((k) => !only || only.includes(k));
// --reverse walks the tiles from the end, so a second run can work alongside the first (Overpass allows two slots).
if (process.argv.includes("--reverse")) keys.reverse();
console.log(`${y9.length} ย.9 areas → ${keys.length} tiles of ${TILE_DEG}°`);

let preferred = 0;
async function overpass(query) {
  for (let attempt = 0; attempt < 9; attempt++) {
    const url = ENDPOINTS[(preferred + attempt) % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "bkk-feasibility-data/0.1", Accept: "application/json" },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(180_000),
      });
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && type.includes("json")) {
        const json = await res.json();
        if (!json.remark) {
          preferred = ENDPOINTS.indexOf(url);
          return json;
        }
        console.warn(`  ${new URL(url).host}: ${json.remark.slice(0, 100)}`);
      } else console.warn(`  ${new URL(url).host} → ${res.status} ${type}`);
    } catch (err) {
      console.warn(`  ${new URL(url).host} → ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  throw new Error("Overpass unavailable");
}

const encode = (geometry, x0, y0) => {
  const out = [];
  let px = 0;
  let py = 0;
  for (const { lon, lat } of geometry) {
    const x = Math.round((lon - x0) * Q);
    const y = Math.round((lat - y0) * Q);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
};

await mkdir(OUT, { recursive: true });
let osmBase = null;
for (const [i, key] of keys.entries()) {
  const file = new URL(`${key}.json`, OUT);
  if (!force && existsSync(file)) continue;
  const [tx, ty] = key.split("_").map(Number);
  const [w, s] = [tx * TILE_DEG, ty * TILE_DEG];
  const bbox = [s, w, s + TILE_DEG, w + TILE_DEG].map((v) => v.toFixed(4)).join(",");
  const json = await overpass(`[out:json][timeout:120];way["building"](${bbox});out tags geom;`);
  osmBase = json.osm3s?.timestamp_osm_base ?? osmBase;
  const b = [];
  for (const el of json.elements) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 4) continue;
    const t = el.tags ?? {};
    b.push([el.id, t.height ?? null, t["building:levels"] ?? null, t.min_height ?? null, t.name ?? null, encode(el.geometry, w, s)]);
  }
  await writeFile(file, JSON.stringify({ v: 1, origin: [w, s], osmBase: json.osm3s?.timestamp_osm_base ?? null, b }));
  console.log(`[${i + 1}/${keys.length}] ${key}: ${b.length} buildings`);
  await new Promise((r) => setTimeout(r, 1500)); // be gentle with the public servers
}

// The index lists every tile present, so the app knows where the snapshot is complete.
const present = (await readdir(OUT)).filter((f) => /^-?\d+_-?\d+\.json$/.test(f)).map((f) => f.replace(".json", ""));
const missing = keys.filter((k) => !present.includes(k));
let count = 0;
const bases = new Set();
for (const k of present) {
  const t = JSON.parse(await readFile(new URL(`${k}.json`, OUT), "utf8"));
  count += t.b.length;
  if (t.osmBase) bases.add(t.osmBase);
}
await writeFile(
  new URL("index.json", OUT),
  JSON.stringify(
    {
      v: 1,
      source: "OpenStreetMap via the Overpass API (way[building])",
      licence: "ODbL 1.0 — © OpenStreetMap contributors",
      coverage: "Every tile within ~550 m of a ย.9 area of the 2013 Bangkok Comprehensive Plan",
      tileDeg: TILE_DEG,
      coordQuantumDeg: 1 / Q,
      osmBase: [...bases].sort().at(-1) ?? osmBase,
      retrievedAt: new Date().toISOString(),
      buildings: count,
      tiles: present.sort(),
    },
    null,
    1,
  ),
);
console.log(`index: ${present.length} tiles, ${count} buildings${missing.length ? `, ${missing.length} still missing (re-run)` : ""}`);
