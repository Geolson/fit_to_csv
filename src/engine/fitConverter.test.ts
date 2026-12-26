import { describe, expect, it } from 'vitest';
import { rowsToCsv, semicirclesToDegrees, decodeFitBuffer } from './fitConverter';

describe('fitConverter utilities', () => {
  it('converts Garmin semicircles to decimal degrees accurately', () => {
    expect(semicirclesToDegrees(97667834)).toBeCloseTo(8.1864233, 6);
    expect(semicirclesToDegrees(923635321)).toBeCloseTo(77.4182183, 6);
    expect(semicirclesToDegrees(2147483647)).toBeNull(); // invalid sentinel
  });

  it('escapes commas, quotes, and newlines in RFC-4180 CSV', () => {
    const csv = rowsToCsv([
      { a: 'hello, world', b: 'say "hi"', c: 42 },
      { a: 'plain', b: 'line1\nline2', c: null, d: 'extra' },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('a,b,c,d');
    expect(lines[1]).toBe('"hello, world","say ""hi""",42,');
  });

  it('returns clear error object for non-FIT buffers', () => {
    const bad = new TextEncoder().encode('NOT A FIT FILE');
    const res = decodeFitBuffer(bad, 'bad.fit', {
      convertSemicirclesToDeg: true,
      includeDerivedUnits: true,
      includeAllRawFields: true,
      timestampFormat: 'iso',
    });
    expect(res.status).toBe('error');
    expect(res.errorMessage).toContain('Not a valid FIT');
  });
});
