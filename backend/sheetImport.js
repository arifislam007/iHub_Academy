// Read an uploaded spreadsheet (.xlsx or .csv) into rows of text, and turn those rows into
// quiz questions or a day's guided lab / practice. No third-party parser: .xlsx is a zip of
// XML files, read here with node:zlib, with size limits so a crafted file cannot exhaust memory.
import { inflateRawSync } from 'node:zlib';
import { HttpError } from './authUtil.js';

const MAX_XML = 20 * 1024 * 1024; // per unzipped part
const MAX_ROWS = 2000;
const MAX_COLS = 30;

// ---------- CSV ----------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  // Excel in some locales saves with ';' — pick the separator the header line uses most
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : (firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length > MAX_ROWS) break;
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le'); // Excel "Unicode text"
  const text = buf.toString('utf8').replace(/^﻿/, '');
  if (text.includes('�')) {
    throw new HttpError(400, 'This CSV is not saved as UTF-8, so Bangla text would be lost. In Excel choose File → Save As → “CSV UTF-8”, or upload the .xlsx file instead.');
  }
  return text;
}

// ---------- XLSX ----------

/** Files inside a zip: name -> () => Buffer */
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new HttpError(400, 'This file is not a valid .xlsx workbook.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    files.set(name, () => {
      if (size > MAX_XML) throw new HttpError(400, 'The workbook is too large. Keep one sheet with plain text.');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_XML });
      throw new HttpError(400, 'This workbook uses an unsupported compression. Save it again in Excel and retry.');
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unescapeXml = (s) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const map = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code < 0x110000 ? String.fromCodePoint(code) : '';
  });

/** All <t> text inside a fragment (handles rich-text runs), skipping phonetic hints. */
const textOf = (xml) => unescapeXml((xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));

const colIndex = (ref) => {
  const letters = ref.match(/^[A-Z]+/)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function readXlsx(buf) {
  const files = unzip(buf);
  const read = (name) => files.get(name)?.().toString('utf8');
  // First sheet in workbook order
  const wb = read('xl/workbook.xml') || '';
  const rels = read('xl/_rels/workbook.xml.rels') || '';
  const firstRid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  let target = firstRid && rels.match(new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`))?.[1];
  if (!target && firstRid) target = rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`))?.[1];
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : 'xl/worksheets/sheet1.xml';
  const sheet = read(sheetPath) || read('xl/worksheets/sheet1.xml');
  if (!sheet) throw new HttpError(400, 'No sheet was found in this workbook.');
  const shared = (read('xl/sharedStrings.xml')?.match(/<si\b[\s\S]*?<\/si>/g) || []).map(textOf);

  const rows = [];
  for (const rowXml of sheet.match(/<row\b[\s\S]*?<\/row>|<row\b[^>]*\/>/g) || []) {
    const rowNo = Number(rowXml.match(/\br="(\d+)"/)?.[1]) || rows.length + 1;
    if (rowNo > MAX_ROWS + 1) break;
    const row = [];
    for (const c of rowXml.match(/<c\b[^>]*\/>|<c\b[\s\S]*?<\/c>/g) || []) {
      const ref = c.match(/\br="([A-Z]+)\d+"/)?.[1];
      const idx = ref ? colIndex(ref) : row.length;
      if (idx >= MAX_COLS) continue;
      const type = c.match(/\bt="([^"]+)"/)?.[1];
      const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val = '';
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = textOf(c);
      else if (type === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) val = unescapeXml(v);
      row[idx] = val;
    }
    rows[rowNo - 1] = Array.from(row, (x) => x ?? '');
  }
  return Array.from(rows, (r) => r ?? []);
}

/** Rows of trimmed text from an uploaded file. Empty rows are kept (line numbers stay right). */
export function readSheet(buf, fileName) {
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'The file is empty.');
  let rows;
  if (ext === 'xlsx' || (buf[0] === 0x50 && buf[1] === 0x4b)) rows = readXlsx(buf);
  else if (ext === 'csv' || ext === 'txt') rows = parseCsv(decodeText(buf));
  else if (ext === 'xls') throw new HttpError(400, 'Old .xls files are not supported. In Excel use File → Save As → “Excel Workbook (.xlsx)”.');
  else throw new HttpError(400, 'Upload an Excel file (.xlsx) or a CSV file.');
  if (rows.length > MAX_ROWS + 1) throw new HttpError(400, `Too many rows (at most ${MAX_ROWS}).`);
  return rows.map((r) => r.slice(0, MAX_COLS).map((c) => String(c ?? '').replace(/\r/g, '').trim()));
}

// ---------- header matching ----------

const norm = (s) => String(s).toLowerCase().replace(/[\s_\-().:/]+/g, '');

/** Find the header row (first one matching `required`) and map known columns to indexes. */
function findHeader(rows, aliases, required) {
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const cells = rows[i].map(norm);
    const map = {};
    for (const [key, names] of Object.entries(aliases)) {
      let idx = cells.findIndex((c) => names.some((n) => c === n));
      if (idx < 0 && key === 'extra') idx = cells.findIndex((c) => /expect|fix|result|প্রত্যাশিত|সমাধান/.test(c));
      if (idx >= 0) map[key] = idx;
    }
    if (required.every((k) => map[k] !== undefined)) return { headerRow: i, map };
  }
  return null;
}

// ---------- quiz questions ----------

const LETTERS = 'ABCDEF';
const Q_ALIASES = {
  day: ['day', 'dayno', 'দিন'],
  question: ['question', 'questions', 'prompt', 'প্রশ্ন'],
  correct: ['correct', 'correctanswer', 'answer', 'ans', 'সঠিকউত্তর', 'সঠিক', 'উত্তর'],
  difficulty: ['difficulty', 'level', 'কঠিনতা', 'মান'],
  ...Object.fromEntries([...LETTERS].map((L, i) => [`opt${i}`, [`option${L.toLowerCase()}`, `option${i + 1}`, `opt${L.toLowerCase()}`, L.toLowerCase(), `অপশন${L.toLowerCase()}`, `বিকল্প${i + 1}`]])),
};
const DIFF = { easy: 'easy', e: 'easy', সহজ: 'easy', medium: 'medium', m: 'medium', মাঝারি: 'medium', hard: 'hard', h: 'hard', কঠিন: 'hard' };
const bnDigits = (s) => String(s).replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));

/**
 * Questions from sheet rows. Columns: Day (optional) | Question | Option A … F | Correct (A–F, 1–6 or the answer text) | Difficulty.
 * Returns good questions and a list of { row, error } for the rest.
 */
export function parseQuestionRows(rows, { defaultDay }) {
  const head = findHeader(rows, Q_ALIASES, ['question', 'opt0', 'opt1', 'correct']);
  if (!head) {
    throw new HttpError(400, 'Could not find the header row. The first row must have the columns: Question, Option A, Option B, … , Correct (download the template to see the layout).');
  }
  const { headerRow, map } = head;
  const questions = [];
  const errors = [];
  for (let i = headerRow + 1; i < rows.length; i += 1) {
    const r = rows[i];
    const line = i + 1;
    const get = (k) => (map[k] === undefined ? '' : (r[map[k]] ?? '').replace(/\s+/g, ' ').trim());
    const prompt = (map.question === undefined ? '' : r[map.question] ?? '').trim();
    const opts = [...LETTERS].map((_, j) => get(`opt${j}`));
    if (!prompt && opts.every((o) => !o)) continue; // blank line
    const fail = (error) => errors.push({ row: line, error, text: prompt.slice(0, 80) });
    if (!prompt) { fail('Question is empty.'); continue; }
    if (prompt.length > 1000) { fail('Question is longer than 1000 characters.'); continue; }
    // Options must be filled from A onwards with no gaps
    const last = opts.reduce((acc, o, j) => (o ? j : acc), -1);
    const options = opts.slice(0, last + 1);
    if (options.length < 2) { fail('Give at least two options (Option A and Option B).'); continue; }
    if (options.some((o) => !o)) { fail('An option in the middle is empty — fill options from A onwards without gaps.'); continue; }
    if (options.some((o) => o.length > 300)) { fail('An option is longer than 300 characters.'); continue; }
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) { fail('Two options are the same.'); continue; }
    const c = bnDigits(get('correct'));
    let correct = -1;
    // A letter is a position; otherwise an exact answer text wins over a number (so "4" can mean the option "4")
    const byText = options.findIndex((o) => o.toLowerCase() === c.toLowerCase() || bnDigits(o).toLowerCase() === c.toLowerCase());
    if (/^(option\s*)?[A-Fa-f]$/i.test(c)) correct = LETTERS.indexOf(c.slice(-1).toUpperCase());
    else if (byText >= 0) correct = byText;
    else if (/^[1-6]$/.test(c)) correct = Number(c) - 1;
    if (!c) { fail('Correct answer is empty (write A, B, C …).'); continue; }
    if (correct < 0 || correct >= options.length) { fail(`Correct answer “${c}” does not match an option.`); continue; }
    const d = norm(get('difficulty'));
    const difficulty = d ? DIFF[d] : 'easy';
    if (!difficulty) { fail(`Difficulty “${get('difficulty')}” — use easy, medium or hard.`); continue; }
    let day = defaultDay;
    if (map.day !== undefined && get('day')) {
      day = Number(bnDigits(get('day')).replace(/^day/i, '').trim());
      if (!Number.isInteger(day) || day < 1) { fail(`Day “${get('day')}” is not a day number.`); continue; }
    }
    questions.push({ row: line, day, prompt: prompt.replace(/[ \t]+/g, ' '), options, correct, difficulty });
  }
  if (questions.length > 1000) throw new HttpError(400, 'At most 1000 questions per upload.');
  return { questions, errors, hasDayColumn: map.day !== undefined };
}

// ---------- guided lab / practice ----------

const C_ALIASES = {
  type: ['type', 'section', 'kind', 'ধরন'],
  title: ['title', 'heading', 'name', 'keys', 'শিরোনাম'],
  text: ['text', 'details', 'content', 'do', 'বিবরণ', 'লেখা'],
  extra: ['expect', 'expected', 'result', 'fix', 'expectedresult', 'extra', 'প্রত্যাশিতফল', 'ফল'],
};

/** Section names accepted in the Type column (English or Bangla). */
const TYPES = {
  intro: 'intro', introduction: 'intro', ভূমিকা: 'intro',
  goal: 'goal', goals: 'goal', লক্ষ্য: 'goal',
  lab: 'lab', ল্যাব: 'lab',
  step: 'step', labstep: 'step', ধাপ: 'step',
  problem: 'problem', সমস্যা: 'problem',
  shortcut: 'shortcut', শর্টকাট: 'shortcut',
  instructions: 'instructions', instruction: 'instructions', নির্দেশনা: 'instructions',
  task: 'task', practicetask: 'task', কাজ: 'task', অনুশীলন: 'task',
  taskstep: 'taskstep', tasknote: 'tasknote', note: 'tasknote', নোট: 'tasknote',
  done: 'done', donewhen: 'done',
  selfcheck: 'selfcheck', নিজেযাচাই: 'selfcheck',
  homework: 'homework', বাড়িরকাজ: 'homework',
  prep: 'prep', preparation: 'prep', প্রস্তুতি: 'prep',
  tip: 'tip', tips: 'tip', পরামর্শ: 'tip',
  checklist: 'checklist', চেকলিস্ট: 'checklist',
};

/**
 * A day's content from sheet rows: Type | Title | Text | Expected result / Fix.
 * Steps and problems belong to the lab above them; task lines to the task above them.
 * Returns the same shape the editor saves (cleaned again by cleanContent before saving).
 */
export function parseContentRows(rows) {
  const head = findHeader(rows, C_ALIASES, ['type', 'text']);
  if (!head) throw new HttpError(400, 'Could not find the header row. The first row must have the columns: Type, Title, Text, Expected / Fix (download the template to see the layout).');
  const { headerRow, map } = head;
  const guide = { intro: [], goals: [], labs: [], shortcuts: [], trainer: { prep: [], tips: [], checklist: [] } };
  const practice = { instructions: [], tasks: [], selfCheck: [], homework: [] };
  const errors = [];
  for (let i = headerRow + 1; i < rows.length; i += 1) {
    const r = rows[i];
    const get = (k) => (map[k] === undefined ? '' : (r[map[k]] ?? '').trim());
    const rawType = get('type');
    const title = get('title');
    const text = get('text');
    const extra = get('extra');
    if (!rawType && !title && !text && !extra) continue;
    const type = TYPES[norm(rawType)];
    const fail = (error) => errors.push({ row: i + 1, error, text: (text || title).slice(0, 80) });
    if (!type) { fail(`Unknown type “${rawType || '(empty)'}”. Use one of: intro, goal, lab, step, problem, shortcut, instructions, task, task step, task note, done, self check, homework, prep, tip, checklist.`); continue; }
    const lab = guide.labs[guide.labs.length - 1];
    const task = practice.tasks[practice.tasks.length - 1];
    switch (type) {
      case 'intro': if (text) guide.intro.push(text); else fail('Text is empty.'); break;
      case 'goal': if (text || title) guide.goals.push(text || title); else fail('Text is empty.'); break;
      case 'lab':
        if (!title && !text) { fail('Give the lab a title.'); break; }
        guide.labs.push({ title: title || text, goal: title ? text : '', steps: [], problems: [] });
        break;
      case 'step':
        if (!lab) { fail('A step must come after a “lab” row.'); break; }
        if (!text) { fail('Step text is empty.'); break; }
        lab.steps.push({ do: text, expect: extra });
        break;
      case 'problem':
        if (!lab) { fail('A problem must come after a “lab” row.'); break; }
        if (!text || !extra) { fail('A problem needs the problem in Text and the fix in the Expected / Fix column.'); break; }
        lab.problems.push({ problem: text, fix: extra });
        break;
      case 'shortcut':
        if (!(title || extra) || !text) { fail('A shortcut needs the keys in Title and what it does in Text.'); break; }
        guide.shortcuts.push({ keys: title || extra, action: text });
        break;
      case 'instructions': if (text) practice.instructions.push(text); else fail('Text is empty.'); break;
      case 'task':
        if (!title && !text) { fail('Give the task a title.'); break; }
        practice.tasks.push({ title: title || text, items: [], done: title ? extra || '' : '' });
        if (title && text) practice.tasks[practice.tasks.length - 1].items.push({ type: 'step', text });
        break;
      case 'taskstep':
      case 'tasknote':
        if (!task) { fail('A task line must come after a “task” row.'); break; }
        if (!text) { fail('Text is empty.'); break; }
        task.items.push({ type: type === 'tasknote' ? 'note' : 'step', text });
        break;
      case 'done':
        if (!task) { fail('“done” must come after a “task” row.'); break; }
        task.done = text || title;
        break;
      case 'selfcheck': if (text || title) practice.selfCheck.push(text || title); else fail('Text is empty.'); break;
      case 'homework': if (text) practice.homework.push(text); else fail('Text is empty.'); break;
      case 'prep': if (text) guide.trainer.prep.push(text); else fail('Text is empty.'); break;
      case 'tip': if (text) guide.trainer.tips.push(text); else fail('Text is empty.'); break;
      case 'checklist': if (text) guide.trainer.checklist.push(text); else fail('Text is empty.'); break;
      default: break;
    }
  }
  return {
    content: {
      guide: { ...guide, intro: guide.intro.join('\n\n') },
      practice: { ...practice, instructions: practice.instructions.join('\n\n'), homework: practice.homework.join('\n\n') },
    },
    errors,
  };
}

// ---------- downloads (CSV with a BOM so Excel shows Bangla correctly) ----------

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never let Excel run a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

export const QUESTION_HEADER = ['Day', 'Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F', 'Correct', 'Difficulty'];

export function questionsToRows(list) {
  return [QUESTION_HEADER, ...list.map((q) => [q.day, q.prompt, ...[0, 1, 2, 3, 4, 5].map((i) => q.options[i] ?? ''), LETTERS[q.correct], q.difficulty])];
}

export const QUESTION_TEMPLATE = [
  QUESTION_HEADER,
  [1, 'কম্পিউটারের মস্তিষ্ক বলা হয় কোনটিকে?', 'মনিটর', 'সিপিইউ', 'কিবোর্ড', 'মাউস', '', '', 'B', 'easy'],
  [1, 'Which key deletes the character to the left of the cursor?', 'Delete', 'Backspace', 'Shift', '', '', '', 'B', 'medium'],
  [1, '১ কিলোবাইট = কত বাইট?', '১০০০', '১০২৪', '৫১২', '২০৪৮', '', '', 'B', 'hard'],
];

export const CONTENT_HEADER = ['Type', 'Title', 'Text', 'Expected result / Fix'];

export function contentToRows(content) {
  const g = content?.guide;
  const p = content?.practice;
  const rows = [CONTENT_HEADER];
  if (g?.intro) rows.push(['intro', '', g.intro, '']);
  for (const x of g?.goals || []) rows.push(['goal', '', x, '']);
  for (const l of g?.labs || []) {
    rows.push(['lab', l.title, l.goal || '', '']);
    for (const s of l.steps || []) rows.push(['step', '', s.do, s.expect || '']);
    for (const pr of l.problems || []) rows.push(['problem', '', pr.problem, pr.fix]);
  }
  for (const s of g?.shortcuts || []) rows.push(['shortcut', s.keys, s.action, '']);
  if (p?.instructions) rows.push(['instructions', '', p.instructions, '']);
  for (const t of p?.tasks || []) {
    rows.push(['task', t.title, '', '']);
    for (const it of t.items || []) rows.push([it.type === 'note' ? 'task note' : 'task step', '', it.text, '']);
    if (t.done) rows.push(['done', '', t.done, '']);
  }
  for (const x of p?.selfCheck || []) rows.push(['self check', '', x, '']);
  if (p?.homework) rows.push(['homework', '', p.homework, '']);
  for (const x of g?.trainer?.prep || []) rows.push(['prep', '', x, '']);
  for (const x of g?.trainer?.tips || []) rows.push(['tip', '', x, '']);
  for (const x of g?.trainer?.checklist || []) rows.push(['checklist', '', x, '']);
  return rows;
}

export const CONTENT_TEMPLATE = [
  CONTENT_HEADER,
  ['intro', '', 'আজ আমরা ফাইল ও ফোল্ডার তৈরি করা শিখব।', ''],
  ['goal', '', 'নতুন ফোল্ডার তৈরি করতে পারা', ''],
  ['goal', '', 'ফাইলের নাম পরিবর্তন করতে পারা', ''],
  ['lab', 'ল্যাব ১: নতুন ফোল্ডার', 'ডেস্কটপে নিজের নামে একটি ফোল্ডার বানানো', ''],
  ['step', '', 'ডেস্কটপের ফাঁকা জায়গায় রাইট-ক্লিক করুন', 'একটি মেনু খুলবে'],
  ['step', '', 'New → Folder বেছে নিন', 'New folder নামে একটি ফোল্ডার আসবে'],
  ['step', '', 'নিজের নাম লিখে Enter চাপুন', 'ফোল্ডারের নাম বদলে যাবে'],
  ['problem', '', 'নাম লেখা যাচ্ছে না', 'ফোল্ডার সিলেক্ট করে F2 চাপুন'],
  ['shortcut', 'Ctrl + Shift + N', 'নতুন ফোল্ডার', ''],
  ['instructions', '', 'নিচের কাজগুলো নিজে নিজে করুন।', ''],
  ['task', 'কাজ ১: তিনটি ফোল্ডার', '', ''],
  ['task step', '', 'Documents-এ “Class”, “Home”, “Photos” নামে তিনটি ফোল্ডার বানান', ''],
  ['task note', '', 'নামের বানান ঠিক রাখুন', ''],
  ['done', '', 'তিনটি ফোল্ডার দেখা যাচ্ছে', ''],
  ['self check', '', 'আমি নতুন ফোল্ডার বানাতে পারি', ''],
  ['homework', '', 'বাসায় ফোনে একটি নতুন ফোল্ডার বানিয়ে দেখুন।', ''],
  ['prep', '', 'সব কম্পিউটারে ডেস্কটপ খালি আছে কিনা দেখুন', ''],
  ['tip', '', 'রাইট-ক্লিক না পারলে টাচপ্যাডের ডান পাশ দেখান', ''],
  ['checklist', '', 'সবাই ফোল্ডার বানাতে পেরেছে', ''],
];
