import { describe, it, expect } from 'vitest';
import { createTextReportPayload, extractLocallyWithRules } from '../index';

describe('localReportParser — Zero-AI Offline Rule & Table Extractor', () => {
  it('extracts operations and slip/cuts from NWD-style Drilling Line Record spreadsheet rows', () => {
    const days = extractLocallyWithRules(
      {
        fileName: 'nwd-record.csv',
        ext: '.csv',
        sizeBytes: 512,
        textContent: '',
        images: [],
        sheetRows: [
          {
            sheetName: 'Record',
            rows: [
              ['Date', 'Trip No', 'Depth', 'Tripping', 'Drilling', 'Work Pipe', 'Tot this trip', 'Line slipped', 'Line cut off', 'Operation'],
              ['2026-01-15', 1, 9500, 70, 0, 0, 70, 0, 0, 'Bit trip'],
              ['2026-01-16', 2, 9650, 0, 14.5, 0, 14.5, 30, 100, 'Drilled + Slip & Cut'],
            ],
          },
        ],
      },
      'nwd',
    );

    expect(days).toHaveLength(2);
    expect(days[0].operations?.[0].operationType).toBe('round_trip');
    expect(days[0].operations?.[0].reportedTonMiles).toBe(70);
    expect(days[1].operations?.[0].operationType).toBe('drilling');
    expect(days[1].slipCuts?.[0].action).toBe('slip_and_cut');
    expect(days[1].slipCuts?.[0].slippedLength).toBe(30);
    expect(days[1].slipCuts?.[0].cutLength).toBe(100);
  });

  it('extracts drilling range and slip/cut from pasted DDR text', () => {
    const payload = createTextReportPayload(
      'Date: 2026-02-10\nMW: 11.2 ppg\nDay tour: Drilled from 8897 to 9015 ft, ream x2, 13.9 TM\nNight tour: Slip & Cut 30 ft / 100 ft',
    );
    const days = extractLocallyWithRules(payload, 'nwd');

    expect(days).toHaveLength(1);
    expect(days[0].date).toBe('2026-02-10');
    expect(days[0].operations?.[0].depthFrom).toBe(8897);
    expect(days[0].operations?.[0].depthTo).toBe(9015);
    expect(days[0].operations?.[0].reamingCount).toBe(2);
    expect(days[0].slipCuts?.[0].action).toBe('slip_and_cut');
  });
});
