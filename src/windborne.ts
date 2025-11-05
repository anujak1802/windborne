import { z } from "zod";

// Flexible point schema – accept multiple field names & types
const PointSchema = z.object({
  id: z.string().or(z.number()).transform(String),
  t: z.union([
    z.number(),                  // unix ms or s
    z.string().datetime().transform(v => new Date(v).getTime())
  ]),
  lat: z.number().or(z.string().transform(Number)),
  lon: z.number().or(z.string().transform(Number)),
  alt: z.number().or(z.string().transform(Number)).optional()
});

// A file might be { points: [...] } or just [...]
const FileSchema = z.union([
  z.array(z.any()),
  z.object({ points: z.array(z.any()) })
]);

function coerceTimestamp(t: number): number {
  // If it looks like seconds, convert to ms
  return t < 2_000_000_000 ? t * 1000 : t;
}

export type FlightPoint = {
  id: string; t: number; lat: number; lon: number; alt?: number;
};

async function safeFetch(url: string, timeoutMs = 8000): Promise<any | null> {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) return null;
    // Some feeds may have trailing commas or weird whitespace; try normal parse first.
    const text = await res.text();
    try { return JSON.parse(text); }
    catch {
      // very mild cleanup: strip control chars
      const cleaned = text.replace(/[\u0000-\u001F]+/g, "");
      return JSON.parse(cleaned);
    }
  } catch { return null; }
  finally { clearTimeout(id); }
}

export async function getLast24h(): Promise<FlightPoint[]> {
  const now = new Date();
  // build 24 urls
  const urls = Array.from({ length: 24 }, (_, i) =>
    `/treasure/${String(i).padStart(2, "0")}.json`
  );

  const jsons = await Promise.all(urls.map(u => safeFetch(u)));

  const points: FlightPoint[] = [];

  for (const j of jsons) {
    if (!j) continue;
    const parsed = FileSchema.safeParse(j);
    if (!parsed.success) continue;
    const arr = Array.isArray(parsed.data) ? parsed.data : parsed.data.points;

    for (const raw of arr) {
      const def = PointSchema.safeParse(raw);
      if (!def.success) continue;

      const p = def.data;
      const t = coerceTimestamp(p.t);
      // basic sanity checks
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
      if (p.lat < -90 || p.lat > 90 || p.lon < -180 || p.lon > 180) continue;

      points.push({
        id: p.id, t, lat: p.lat, lon: p.lon, alt: Number.isFinite(p.alt!) ? p.alt : undefined
      });
    }
  }

  // de-dupe identical (id,t) pairs keeping the latest occurrence
  const seen = new Map<string, FlightPoint>();
  for (const p of points) {
    seen.set(`${p.id}|${p.t}`, p);
  }
  return [...seen.values()].sort((a,b) => a.t - b.t);
}

// Group into tracks by balloon id
export function groupTracks(points: FlightPoint[]) {
  const map = new Map<string, FlightPoint[]>();
  for (const p of points) {
    if (!map.has(p.id)) map.set(p.id, []);
    map.get(p.id)!.push(p);
  }
  for (const [id, arr] of map) {
    arr.sort((a,b) => a.t - b.t);
    // If duplicates slipped through, compress near-identical sequential points
    map.set(id, compress(arr));
  }
  return map;
}

// Remove jitter/duplicates within a tiny time+distance threshold
function compress(track: FlightPoint[]): FlightPoint[] {
  if (track.length < 2) return track;
  const out: FlightPoint[] = [track[0]];
  for (let i=1;i<track.length;i++){
    const prev = out[out.length-1];
    const cur = track[i];
    const dt = Math.abs(cur.t - prev.t);
    if (dt < 30_000 && haversine(prev.lat, prev.lon, cur.lat, cur.lon) < 0.01) continue; // <30s & <10m
    out.push(cur);
  }
  return out;
}

// km using haversine
export function haversine(lat1:number, lon1:number, lat2:number, lon2:number){
  const R=6371, toRad=(d:number)=>d*Math.PI/180;
  const dLat=toRad(lat2-lat1), dLon=toRad(lon2-lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}

export function bearing(lat1:number, lon1:number, lat2:number, lon2:number){
  const toRad=(d:number)=>d*Math.PI/180, toDeg=(r:number)=>r*180/Math.PI;
  const dLon=toRad(lon2-lon1);
  const y=Math.sin(dLon)*Math.cos(toRad(lat2));
  const x=Math.cos(toRad(lat1))*Math.sin(toRad(lat2))-
          Math.sin(toRad(lat1))*Math.cos(toRad(lat2))*Math.cos(dLon);
  return (toDeg(Math.atan2(y,x))+360)%360;
}

export function segmentMetrics(a: FlightPoint, b: FlightPoint){
  const dtSec = (b.t - a.t) / 1000;
  if (dtSec <= 0) return null;
  const distKm = haversine(a.lat,a.lon,b.lat,b.lon);
  const speedKts = (distKm * 0.539957) / (dtSec / 3600); // knots
  const hdg = bearing(a.lat,a.lon,b.lat,b.lon);
  const climb = (Number.isFinite(b.alt!) && Number.isFinite(a.alt!))
    ? (b.alt! - a.alt!) / dtSec // m/s
    : undefined;
  return { dtSec, distKm, speedKts, hdg, climb };
}
