import type { ConvertedFitFile } from './fitConverter';

/**
 * Downsamples record rows to at least `intervalSec` apart (always keeping first and last row).
 */
export function downsampleRecords(
  rows: Record<string, unknown>[],
  intervalSec: number,
): Record<string, unknown>[] {
  if (!intervalSec || intervalSec <= 1 || rows.length <= 2) return rows;

  const out: Record<string, unknown>[] = [];
  let lastTsMs = -Infinity;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const tsRaw = row.timestamp;
    const ms = typeof tsRaw === 'string' || typeof tsRaw === 'number' ? Date.parse(String(tsRaw)) : NaN;
    const isFirst = i === 0;
    const isLast = i === rows.length - 1;

    if (isFirst || isLast || Number.isNaN(ms) || ms - lastTsMs >= intervalSec * 1000) {
      out.push(row);
      if (!Number.isNaN(ms)) lastTsMs = ms;
    }
  }
  return out;
}

/**
 * Projects rows down to only the selected columns (preserving order).
 */
export function filterRowColumns(
  rows: Record<string, unknown>[],
  selectedColumns: string[] | null,
): Record<string, unknown>[] {
  if (!selectedColumns || selectedColumns.length === 0) return rows;
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const col of selectedColumns) {
      if (col in row) out[col] = row[col];
    }
    return out;
  });
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportToGpx(file: ConvertedFitFile, records: Record<string, unknown>[]): string {
  const trkpts = records
    .filter((r) => typeof r.latitude_deg === 'number' && typeof r.longitude_deg === 'number')
    .map((r) => {
      const ele = typeof r.altitude_m === 'number' ? `<ele>${r.altitude_m}</ele>` : '';
      const time = r.timestamp ? `<time>${escapeXml(String(r.timestamp))}</time>` : '';
      const hr = typeof r.heart_rate_bpm === 'number' ? `<gpxtpx:hr>${r.heart_rate_bpm}</gpxtpx:hr>` : '';
      const cad = typeof r.cadence_rpm === 'number' ? `<gpxtpx:cad>${r.cadence_rpm}</gpxtpx:cad>` : '';
      const ext =
        hr || cad
          ? `<extensions><gpxtpx:TrackPointExtension>${hr}${cad}</gpxtpx:TrackPointExtension></extensions>`
          : '';
      return `      <trkpt lat="${r.latitude_deg}" lon="${r.longitude_deg}">${ele}${time}${ext}</trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="FIT-to-CSV Studio"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk>
    <name>${escapeXml(file.fileName.replace(/\.fit$/i, ''))}</name>
    <type>${escapeXml(file.summary.sport || 'cycling')}</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

export function exportToTcx(file: ConvertedFitFile, records: Record<string, unknown>[]): string {
  const sport =
    file.summary.sport === 'running'
      ? 'Running'
      : file.summary.sport === 'cycling'
        ? 'Biking'
        : 'Other';
  const startId = file.summary.startTime !== '-' ? file.summary.startTime : new Date().toISOString();

  const pts = records
    .map((r) => {
      const time = r.timestamp ? `<Time>${escapeXml(String(r.timestamp))}</Time>` : '';
      const pos =
        typeof r.latitude_deg === 'number' && typeof r.longitude_deg === 'number'
          ? `<Position><LatitudeDegrees>${r.latitude_deg}</LatitudeDegrees><LongitudeDegrees>${r.longitude_deg}</LongitudeDegrees></Position>`
          : '';
      const alt = typeof r.altitude_m === 'number' ? `<AltitudeMeters>${r.altitude_m}</AltitudeMeters>` : '';
      const dist = typeof r.distance_m === 'number' ? `<DistanceMeters>${r.distance_m}</DistanceMeters>` : '';
      const hr =
        typeof r.heart_rate_bpm === 'number'
          ? `<HeartRateBpm><Value>${Math.round(r.heart_rate_bpm)}</Value></HeartRateBpm>`
          : '';
      const cad =
        typeof r.cadence_rpm === 'number' ? `<Cadence>${Math.round(r.cadence_rpm)}</Cadence>` : '';
      return `          <Trackpoint>${time}${pos}${alt}${dist}${hr}${cad}</Trackpoint>`;
    })
    .join('\n');

  const totalSec = file.summary.timerSeconds ?? 0;
  const totalDistM = (file.summary.distanceKm ?? 0) * 1000;

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="${sport}">
      <Id>${escapeXml(startId)}</Id>
      <Lap StartTime="${escapeXml(startId)}">
        <TotalTimeSeconds>${totalSec}</TotalTimeSeconds>
        <DistanceMeters>${totalDistM}</DistanceMeters>
        <Intensity>Active</Intensity>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${pts}
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;
}

export function exportToGeoJson(file: ConvertedFitFile, records: Record<string, unknown>[]): string {
  const coords = records
    .filter((r) => typeof r.latitude_deg === 'number' && typeof r.longitude_deg === 'number')
    .map((r) =>
      typeof r.altitude_m === 'number'
        ? [r.longitude_deg as number, r.latitude_deg as number, r.altitude_m]
        : [r.longitude_deg as number, r.latitude_deg as number],
    );

  const geo = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          fileName: file.fileName,
          sport: file.summary.sport,
          startTime: file.summary.startTime,
          distanceKm: file.summary.distanceKm,
          timerSeconds: file.summary.timerSeconds,
          avgSpeedKmh: file.summary.avgSpeedKmh,
          avgHeartRate: file.summary.avgHeartRate,
          avgCadence: file.summary.avgCadence,
          totalAscentM: file.summary.totalAscentM,
        },
        geometry: {
          type: 'LineString',
          coordinates: coords,
        },
      },
    ],
  };
  return JSON.stringify(geo, null, 2);
}
