#!/usr/bin/env node
// Builds public/data/bkk-zoning-2556.geojson: land-use zones of the Bangkok
// Comprehensive Plan B.E. 2556 (2013).
//
// 1. Tries the official BMA ArcGIS service (layer 1 "ผังเมืองรวม 2556").
//    The server is ArcGIS 10.0: no GeoJSON output and no offset paging, so we
//    page by object id and ask it to reproject to EPSG:4326.
// 2. If that host is unreachable (it resets connections from many networks),
//    falls back to a mirror extracted from the same service on 2026-10-10,
//    pinned to an exact commit so the bytes cannot change under us.
//
// The output records which path was used in `metadata.retrieval`.
//
// Usage: node scripts/data/fetch-zoning.mjs

import { writeFile } from "node:fs/promises";

const OFFICIAL = "http://3d-cpd.bangkok.go.th/ArcGIS/rest/services/DOL/LupDolWms/MapServer/1";
const MIRROR_COMMIT = "5bcb4bc36846cdcc9cfb662ac0f954aa841e449a";
const MIRROR = `https://raw.githubusercontent.com/Kanesuan/KNS.MAP/${MIRROR_COMMIT}/public/data/bkk-zoning-current.geojson`;
const OUT = new URL("../../public/data/bkk-zoning-2556.geojson", import.meta.url);

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const normaliseZone = (s) =>
  String(s ?? "")
    .replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)))
    .replace(/\s+/g, "")
    .trim();

const round = (n) => Math.round(n * 1e6) / 1e6; // ~0.1 m
const roundCoords = (c) => (typeof c[0] === "number" ? [round(c[0]), round(c[1])] : c.map(roundCoords));

async function getJson(url, params, timeoutMs = 30_000) {
  const qs = new URLSearchParams({ f: "json", ...params });
  const res = await fetch(`${url}?${qs}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function fromOfficial() {
  const info = await getJson(OFFICIAL, {}, 15_000);
  const zoneField = info.fields.find((f) => /LU|ZONE|TYPE|CODE/i.test(f.name))?.name;
  if (!zoneField) throw new Error(`no zone field in ${info.fields.map((f) => f.name)}`);
  const { objectIds } = await getJson(`${OFFICIAL}/query`, { where: "1=1", returnIdsOnly: "true" });
  const features = [];
  for (let i = 0; i < objectIds.length; i += 100) {
    const page = await getJson(`${OFFICIAL}/query`, {
      objectIds: objectIds.slice(i, i + 100).join(","),
      outFields: zoneField,
      outSR: "4326",
      returnGeometry: "true",
    });
    for (const f of page.features) {
      // Esri rings: outer rings clockwise, holes counter-clockwise. Keep as one
      // MultiPolygon-of-rings; consumers treat it with the even-odd rule.
      features.push({
        type: "Feature",
        properties: { zone: normaliseZone(f.attributes[zoneField]) },
        geometry: { type: "Polygon", coordinates: roundCoords(f.geometry.rings) },
      });
    }
  }
  return { features, retrieval: { method: "official", url: OFFICIAL } };
}

async function fromMirror() {
  const res = await fetch(MIRROR, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${res.status} ${MIRROR}`);
  const fc = await res.json();
  const features = fc.features.map((f) => ({
    type: "Feature",
    properties: { zone: normaliseZone(f.properties.zone) },
    geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) },
  }));
  return {
    features,
    retrieval: {
      method: "mirror",
      url: MIRROR,
      note: "Extracted from the official BMA service DOL/LupDolWms layer 1 by a third party on 2026-10-10; the official host was unreachable from this network.",
    },
  };
}

let result;
try {
  result = await fromOfficial();
} catch (err) {
  console.warn(`official service unavailable (${err.message}); using pinned mirror`);
  result = await fromMirror();
}

const counts = {};
for (const f of result.features) counts[f.properties.zone] = (counts[f.properties.zone] ?? 0) + 1;

const out = {
  type: "FeatureCollection",
  metadata: {
    dataset: "Bangkok Comprehensive Plan B.E. 2556 — land use zoning map (แผนผังกำหนดการใช้ประโยชน์ที่ดิน)",
    publisher: "Bangkok Metropolitan Administration, City Planning and Urban Development Department",
    legalBasis: "Ministerial Regulation enforcing the Bangkok Comprehensive Plan B.E. 2556, Royal Gazette vol. 130 part 41 Kor, 16 May 2013",
    retrievedAt: new Date().toISOString(),
    retrieval: result.retrieval,
    zoneCounts: counts,
    excludes: "Areas the service does not publish (e.g. military areas, palace grounds; plan clause 3).",
  },
  features: result.features,
};
await writeFile(OUT, JSON.stringify(out));
console.log(`wrote ${result.features.length} zones via ${result.retrieval.method}`, counts);
