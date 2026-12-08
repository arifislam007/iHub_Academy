// Bulk-generate one PDF per student from a JSON or CSV file.
//
//   npm install puppeteer
//   node scripts/generate-pdfs.mjs scripts/students.example.json
//   node scripts/generate-pdfs.mjs students.csv          (CSV header: name,serial,from,to,batch,date)
//
// PDFs are written to ./output/<serial>-<name>.pdf

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const template = pathToFileURL(path.join(root, 'certificate.html')).href;
const outDir = path.join(root, 'output');

function parseCsv(text) {
  const rows = text.trim().split(/\r?\n/).map((line) => {
    const cells = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur); return cells.map((s) => s.trim());
  });
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const safe = (s) => String(s || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().replace(/\s+/g, '-') || 'student';

const input = process.argv[2];
if (!input) { console.error('Usage: node scripts/generate-pdfs.mjs <students.json|students.csv>'); process.exit(1); }

const raw = await fs.readFile(input, 'utf8');
const students = input.toLowerCase().endsWith('.csv') ? parseCsv(raw) : JSON.parse(raw);
await fs.mkdir(outDir, { recursive: true });

const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setViewport({ width: 1123, height: 794 });

for (const s of students) {
  const url = `${template}?${new URLSearchParams(s).toString()}`;
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const file = path.join(outDir, `${safe(s.serial)}-${safe(s.name)}.pdf`);
  await page.pdf({ path: file, width: '297mm', height: '210mm', printBackground: true, pageRanges: '1' });
  console.log('✓', file);
}

await browser.close();
