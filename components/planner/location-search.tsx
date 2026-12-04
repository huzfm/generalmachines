"use client";

import { Loader2, MapPin, Search } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseCoordinates, searchPlace, type GeocodeResult } from "@/features/site-context/lib/geocode";
import { usePlannerStore } from "@/store/planner-store";

export function LocationSearch() {
  const send = usePlannerStore((s) => s.send);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<GeocodeResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResults(null);
    const text = q.trim();
    if (!text) return;
    const coords = parseCoordinates(text);
    if (coords) {
      send({ kind: "fly-to", center: coords, zoom: 17.5 });
      return;
    }
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    try {
      const r = await searchPlace(text, abort.current.signal);
      if (!r.length) setError("No place found in Bangkok.");
      else if (r.length === 1) send({ kind: "fly-to", center: r[0].center, zoom: 17 });
      else setResults(r);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setError("Search is unavailable right now. Enter coordinates instead (lat, lng).");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <form onSubmit={onSubmit} className="flex gap-1.5">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a place or enter 13.7808, 100.5405" aria-label="Search location" className="h-8 text-xs" />
        <Button type="submit" size="icon" variant="outline" aria-label="Search" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Search />}
        </Button>
      </form>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {results && (
        <ul className="max-h-40 overflow-y-auto rounded-md border text-xs">
          {results.map((r, i) => (
            <li key={i}>
              <button
                type="button"
                className="flex w-full items-start gap-1.5 px-2 py-1.5 text-left hover:bg-muted"
                onClick={() => {
                  send({ kind: "fly-to", center: r.center, zoom: 17 });
                  setResults(null);
                }}
              >
                <MapPin className="mt-0.5 size-3 shrink-0" />
                <span className="line-clamp-2">{r.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[10px] text-muted-foreground">Search by OpenStreetMap Nominatim.</p>
    </div>
  );
}
