import React, { useMemo } from 'react';

interface RideChartsProps {
  records: Record<string, unknown>[];
}

function buildSparklinePoints(
  values: number[],
  w: number,
  h: number,
  pad = 8,
): { path: string; min: number; max: number; avg: number } | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-6, max - min);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;

  // Subsample to ~240 points for crisp, fast SVG rendering
  const step = Math.max(1, Math.floor(values.length / 240));
  const pts: string[] = [];
  for (let i = 0; i < values.length; i += step) {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((values[i] - min) / span) * (h - pad * 2);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return {
    path: `M ${pts.join(' L ')}`,
    min: Number(min.toFixed(1)),
    max: Number(max.toFixed(1)),
    avg: Number(avg.toFixed(1)),
  };
}

const MetricChart: React.FC<{
  title: string;
  unit: string;
  color: string;
  values: number[];
}> = ({ title, unit, color, values }) => {
  const data = useMemo(() => buildSparklinePoints(values, 480, 110), [values]);
  if (!data) return null;
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0d1420] p-3 space-y-1.5">
      <div className="flex items-center justify-between text-xs tabular-nums">
        <span className="font-semibold text-slate-200">{title}</span>
        <span className="text-[11px] text-slate-400">
          Min <strong className="text-slate-200">{data.min}</strong> • Avg{' '}
          <strong style={{ color }}>{data.avg}</strong> • Max{' '}
          <strong className="text-slate-200">{data.max}</strong> {unit}
        </span>
      </div>
      <svg viewBox="0 0 480 110" className="w-full h-28 bg-slate-950/70 rounded-lg border border-slate-800/80">
        <path d={data.path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      </svg>
    </div>
  );
};

export const RideCharts: React.FC<RideChartsProps> = ({ records }) => {
  const gpsPoints = useMemo(() => {
    const raw = records.filter(
      (r) => typeof r.latitude_deg === 'number' && typeof r.longitude_deg === 'number',
    ) as { latitude_deg: number; longitude_deg: number }[];
    if (raw.length < 2) return null;

    const lats = raw.map((p) => p.latitude_deg);
    const lons = raw.map((p) => p.longitude_deg);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
    const lonScale = Math.cos(midLatRad);

    const w = 520;
    const h = 220;
    const pad = 20;
    const dx = Math.max(1e-6, (maxLon - minLon) * lonScale);
    const dy = Math.max(1e-6, maxLat - minLat);
    const scale = Math.min((w - pad * 2) / dx, (h - pad * 2) / dy);
    const offsetX = (w - dx * scale) / 2;
    const offsetY = (h - dy * scale) / 2;

    const project = (lat: number, lon: number) => ({
      x: offsetX + (lon - minLon) * lonScale * scale,
      y: h - offsetY - (lat - minLat) * scale,
    });

    const step = Math.max(1, Math.floor(raw.length / 400));
    const coords: string[] = [];
    for (let i = 0; i < raw.length; i += step) {
      const p = project(raw[i].latitude_deg, raw[i].longitude_deg);
      coords.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    }
    const start = project(raw[0].latitude_deg, raw[0].longitude_deg);
    const end = project(raw[raw.length - 1].latitude_deg, raw[raw.length - 1].longitude_deg);

    return {
      path: `M ${coords.join(' L ')}`,
      start,
      end,
      pointsCount: raw.length,
    };
  }, [records]);

  const numericSeries = (key: string) =>
    records
      .map((r) => r[key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const alt = numericSeries('altitude_m');
  const hr = numericSeries('heart_rate_bpm');
  const spd = numericSeries('speed_kmh');
  const cad = numericSeries('cadence_rpm');

  return (
    <div className="p-3.5 space-y-3 overflow-y-auto flex-1">
      {gpsPoints ? (
        <div className="rounded-xl border border-slate-800 bg-[#0d1420] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">
              Offline GPS Route Preview (No External Map Tiles)
            </span>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {gpsPoints.pointsCount.toLocaleString()} GPS points
            </span>
          </div>
          <svg viewBox="0 0 520 220" className="w-full h-56 bg-slate-950/80 rounded-lg border border-slate-800">
            <path d={gpsPoints.path} fill="none" stroke="#22d3ee" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={gpsPoints.start.x} cy={gpsPoints.start.y} r="5" fill="#10b981" stroke="#f8fafc" strokeWidth="1.5" />
            <circle cx={gpsPoints.end.x} cy={gpsPoints.end.y} r="5" fill="#ef4444" stroke="#f8fafc" strokeWidth="1.5" />
          </svg>
          <div className="flex items-center gap-4 text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400" />Start</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-400" />Finish</span>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-[#0d1420] p-4 text-xs text-slate-400 text-center">
          No GPS coordinates in this ride file (indoor trainer activity).
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <MetricChart title="Elevation Profile" unit="m" color="#38bdf8" values={alt} />
        <MetricChart title="Heart Rate" unit="bpm" color="#fb7185" values={hr} />
        <MetricChart title="Speed" unit="km/h" color="#34d399" values={spd} />
        <MetricChart title="Cadence" unit="rpm" color="#fbbf24" values={cad} />
      </div>
    </div>
  );
};
