import { describe, expect, it } from 'vitest';
import {
  downsampleRecords,
  exportToGeoJson,
  exportToGpx,
  exportToTcx,
  filterRowColumns,
} from './exporters';
import type { ConvertedFitFile } from './fitConverter';

const mockFile: ConvertedFitFile = {
  id: 'm1',
  fileName: 'ride.fit',
  fileSizeBytes: 1000,
  status: 'ok',
  decodeWarnings: [],
  recordCount: 3,
  lapCount: 1,
  sessionCount: 1,
  eventCount: 0,
  summary: {
    sport: 'cycling',
    startTime: '2026-10-13T02:09:56.000Z',
    distanceKm: 1.5,
    timerSeconds: 120,
    avgSpeedKmh: 28,
    avgHeartRate: 150,
    avgCadence: 80,
    avgPower: null,
    totalAscentM: 20,
  },
  records: [
    { timestamp: '2026-10-13T02:09:56.000Z', latitude_deg: 8.1, longitude_deg: 77.4, altitude_m: 60, heart_rate_bpm: 120, cadence_rpm: 75, distance_m: 0 },
    { timestamp: '2026-10-13T02:09:58.000Z', latitude_deg: 8.11, longitude_deg: 77.41, altitude_m: 62, heart_rate_bpm: 130, cadence_rpm: 80, distance_m: 15 },
    { timestamp: '2026-10-13T02:10:02.000Z', latitude_deg: 8.12, longitude_deg: 77.42, altitude_m: 65, heart_rate_bpm: 140, cadence_rpm: 85, distance_m: 40 },
  ],
  laps: [],
  sessions: [],
  events: [],
};

describe('exporters utilities', () => {
  it('downsamples records by interval while keeping first and last rows', () => {
    const res = downsampleRecords(mockFile.records, 5);
    expect(res.length).toBe(2);
    expect(res[0].timestamp).toBe('2026-10-13T02:09:56.000Z');
    expect(res[1].timestamp).toBe('2026-10-13T02:10:02.000Z');
  });

  it('filters columns in exact selected order', () => {
    const res = filterRowColumns(mockFile.records, ['timestamp', 'heart_rate_bpm']);
    expect(Object.keys(res[0])).toEqual(['timestamp', 'heart_rate_bpm']);
  });

  it('generates valid GPX, TCX, and GeoJSON outputs', () => {
    const gpx = exportToGpx(mockFile, mockFile.records);
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('<trkpt lat="8.1" lon="77.4">');
    expect(gpx).toContain('<gpxtpx:hr>120</gpxtpx:hr>');

    const tcx = exportToTcx(mockFile, mockFile.records);
    expect(tcx).toContain('<Activity Sport="Biking">');
    expect(tcx).toContain('<LatitudeDegrees>8.1</LatitudeDegrees>');

    const geo = JSON.parse(exportToGeoJson(mockFile, mockFile.records));
    expect(geo.type).toBe('FeatureCollection');
    expect(geo.features[0].geometry.type).toBe('LineString');
    expect(geo.features[0].geometry.coordinates.length).toBe(3);
  });
});
