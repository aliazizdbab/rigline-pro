import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { afterEach, describe, expect, it } from 'vitest';
import { extractDdrChunk, inspectDdrFiles } from '../parsers';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigline-ddr-parse-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('DDR Multi-Format Parsers & 80-File Chunking', () => {
  it('inspects 80 mixed files with natural sorting and 10-file chunking', () => {
    const dir = makeTempDir();
    for (let i = 1; i <= 80; i++) {
      const name = `DDR_${i}.csv`;
      fs.writeFileSync(
        path.join(dir, name),
        `Date,Operation,From,To,MW,TonMiles\n2026-01-${String((i % 28) + 1).padStart(2, '0')},Round Trip,0,${5000 + i * 50},10.5,${150 + i}\n`,
        'utf8',
      );
    }

    const inspection = inspectDdrFiles(dir, 10);
    expect(inspection.totalFiles).toBe(80);
    expect(inspection.recommendedChunkSize).toBe(10);
    expect(inspection.totalChunks).toBe(8);
    expect(inspection.files[0].fileName).toBe('DDR_1.csv');
    expect(inspection.files[1].fileName).toBe('DDR_2.csv');
    expect(inspection.files[9].fileName).toBe('DDR_10.csv');
    expect(inspection.files[79].fileName).toBe('DDR_80.csv');
  });

  it('extracts Excel workbooks and chunks offsets accurately', async () => {
    const dir = makeTempDir();
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Date', 'Operation', 'DepthFrom', 'DepthTo', 'MW', 'SlipFt', 'CutFt'],
      ['2026-03-01', 'Round Trip', 0, 10500, 10.8, 0, 0],
      ['2026-03-02', 'Slip & Cut', 10500, 10500, 10.8, 60, 42],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'DailySummary');
    XLSX.writeFile(wb, path.join(dir, 'DDR_001.xlsx'));

    fs.writeFileSync(path.join(dir, 'DDR_002.csv'), 'Date,Op\n2026-03-03,Drilling\n', 'utf8');

    const chunk = await extractDdrChunk({
      pathsOrFolders: dir,
      offset: 0,
      limit: 1,
      maxCharsPerFile: 10000,
    });

    expect(chunk.totalFiles).toBe(2);
    expect(chunk.hasMore).toBe(true);
    expect(chunk.nextOffset).toBe(1);
    expect(chunk.extracted[0].fileName).toBe('DDR_001.xlsx');
    expect(chunk.extracted[0].content).toContain('Round Trip');
    expect(chunk.extracted[0].content).toContain('10500');
  });

  it('extracts minimal valid PDF text without external worker failure', async () => {
    const dir = makeTempDir();
    // Minimal synthetic single-page PDF containing selectable text
    const textStream = 'BT /F1 12 Tf 72 720 Td (RIG 42 DDR DAY 15 ROUND TRIP 0-11200 FT 312.5 TM) Tj ET';
    const pdfObjects = [
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
      `4 0 obj << /Length ${Buffer.byteLength(textStream, 'latin1')} >> stream\n${textStream}\nendstream endobj\n`,
      '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (const obj of pdfObjects) {
      offsets.push(Buffer.byteLength(pdf, 'latin1'));
      pdf += obj;
    }
    const xrefPos = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${pdfObjects.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) {
      pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer << /Size ${pdfObjects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

    const pdfPath = path.join(dir, 'DDR_PDF_01.pdf');
    fs.writeFileSync(pdfPath, pdf, 'latin1');

    const res = await extractDdrChunk({ pathsOrFolders: pdfPath, offset: 0, limit: 10 });
    expect(res.extracted).toHaveLength(1);
    expect(res.extracted[0].pageCount).toBe(1);
    expect(res.extracted[0].isScannedPdf).toBe(false);
    expect(res.extracted[0].content).toContain('ROUND TRIP 0-11200 FT');
  }, 30_000);
});
