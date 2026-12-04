"use client";

import { useEffect, useState } from "react";
import type { Station } from "@/features/site-context/lib/stations";
import { buildZoneIndex, type ZoneCollection, type ZoneIndex } from "./zone-index";

export interface SiteData {
  zones: ZoneCollection;
  zoneIndex: ZoneIndex;
  stations: Station[];
}

type State = { status: "loading" } | { status: "ready"; data: SiteData } | { status: "error"; error: string };

// Module-level cache: the 0.8 MB zoning file is fetched and indexed once per page load.
let pending: Promise<SiteData> | null = null;

async function load(): Promise<SiteData> {
  const [zRes, sRes] = await Promise.all([fetch("/data/bkk-zoning-2556.geojson"), fetch("/data/bkk-rail-stations.geojson")]);
  if (!zRes.ok) throw new Error(`Zoning data failed to load (${zRes.status})`);
  if (!sRes.ok) throw new Error(`Station data failed to load (${sRes.status})`);
  const zones = (await zRes.json()) as ZoneCollection;
  const stationFc = (await sRes.json()) as {
    features: { properties: { name: string | null; network: string | null }; geometry: { coordinates: [number, number] } }[];
  };
  return {
    zones,
    zoneIndex: buildZoneIndex(zones),
    stations: stationFc.features.map((f) => ({
      name: f.properties.name,
      network: f.properties.network,
      position: f.geometry.coordinates,
    })),
  };
}

export function useSiteData(): State {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    pending ??= load();
    pending.then(
      (data) => alive && setState({ status: "ready", data }),
      (err: Error) => {
        pending = null; // allow a retry on next mount
        if (alive) setState({ status: "error", error: err.message });
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
