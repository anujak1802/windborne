// Convert geometric altitude (m) to approximate pressure level (hPa)
// Barometric formula (simplified ISA up to ~11km)
function altToHpa(altM: number | undefined) {
  if (!altM || !Number.isFinite(altM)) return null;
  const p = 1013.25 * Math.pow(1 - 2.25577e-5 * altM, 5.25588);
  // nearest standard pressure level Open-Meteo supports:
  const levels = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200];
  let best = levels[0], bestDiff = Infinity;
  for (const L of levels) {
    const d = Math.abs(L - p);
    if (d < bestDiff) { bestDiff = d; best = L; }
  }
  return best;
}

// Fetch wind at a point/time for nearest pressure level
export async function getWindAt(lat:number, lon:number, altM?: number, when?: Date){
  const level = altToHpa(altM) ?? 700;
  // request next few hours to be safe; Open-Meteo returns hourly series
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
              `&hourly=wind_speed_${level}hPa,wind_direction_${level}hPa` +
              `&forecast_days=2&models=gfs_seamless`; // good global model
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  const j = await res.json();
  const hours = j?.hourly;
  if (!hours) return null;

  // choose closest hour to 'when' (fallback to current)
  const target = when ?? new Date();
  const times: number[] = (hours.time || []).map((iso:string)=>new Date(iso).getTime());
  if (!times.length) return null;

  let idx = 0, bestDiff = Infinity, tms = target.getTime();
  for (let i=0;i<times.length;i++){
    const d = Math.abs(times[i]-tms);
    if (d < bestDiff) { bestDiff = d; idx = i; }
  }
  const speed = hours[`wind_speed_${level}hPa`]?.[idx];
  const dir = hours[`wind_direction_${level}hPa`]?.[idx];
  if (!Number.isFinite(speed) || !Number.isFinite(dir)) return null;
  return { level, speed, dir, time: new Date(times[idx]) };
}
