import { useEffect, useRef, useState } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { getLast24h, groupTracks, segmentMetrics } from "./windborne";
import { getWindAt } from "./meteo";

type MarkerInfo = {
  id: string; lat: number; lon: number; alt?: number;
  speedKts?: number; hdg?: number; wind?: { level:number; speed:number; dir:number; time:Date } | null;
};

export default function MapView(){
  const mapRef = useRef<L.Map|null>(null);
  const [markers, setMarkers] = useState<MarkerInfo[]>([]);

  useEffect(() => {
    if (mapRef.current) return;
    const map = L.map("map").setView([20,0], 2.5);
    mapRef.current = map;
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 8, attribution: "&copy; OpenStreetMap",
    }).addTo(map);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load(){
      const pts = await getLast24h();
      if (cancelled) return;
      const tracks = groupTracks(pts);

      const map = mapRef.current!;
      (map as any)._layers &&
        Object.values((map as any)._layers).forEach((ly: any)=>{
          if (ly instanceof L.Polyline || (ly instanceof L.Marker && ly.getPopup())) {
            try {
              if (!(ly instanceof L.TileLayer)) map.removeLayer(ly);
            } catch {}
          }
        });

      const latest: MarkerInfo[] = [];
      tracks.forEach(async (arr, id) => {
        const latlngs = arr.map(p => [p.lat, p.lon]) as [number,number][];
        if (latlngs.length >= 2) {
          L.polyline(latlngs, { weight: 2 }).addTo(map);
        }
        const last = arr[arr.length-1];
        const prev = arr[arr.length-2];
        let metrics: ReturnType<typeof segmentMetrics> | null = null;
        if (last && prev) metrics = segmentMetrics(prev, last);

        const wind = await getWindAt(last.lat, last.lon, last.alt, new Date(last.t));
        const info: MarkerInfo = {
          id, lat:last.lat, lon:last.lon, alt:last.alt,
          speedKts: metrics?.speedKts, hdg: metrics?.hdg, wind
        };

        // draw marker with popup
        const m = L.marker([last.lat, last.lon]).addTo(map);
        const windLine = wind
          ? `<div>Wind @ ${wind.level} hPa: ${wind.speed.toFixed(1)} kt @ ${Math.round(wind.dir)}°</div>`
          : "<div>Wind: n/a</div>";
        const obsLine = metrics
          ? `<div>Observed: ${metrics.speedKts!.toFixed(1)} kt @ ${Math.round(metrics.hdg!)}°</div>`
          : "<div>Observed: n/a</div>";
        const altLine = (last.alt!=null) ? `<div>Alt: ${Math.round(last.alt)} m</div>` : "";
        m.bindPopup(`<div class="badge">Balloon ${id}</div>${altLine}${obsLine}${windLine}`);

        latest.push(info);
        setMarkers([...latest]); 
      });
    }

    load();
    const id = setInterval(load, 5 * 60 * 1000); 
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  return <div id="map" />;
}

function errorColor(obs?: number, mod?: number){
  if (obs==null || mod==null) return "#3388ff";
  const diff = Math.abs(obs - mod);
  if (diff > 30) return "#e53e3e"; 
  if (diff > 15) return "#dd6b20"; 
  return "#38a169";             
}
