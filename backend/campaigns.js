// Campaign landing pages and coupon codes (admins only).
//
// One designed template: the admin fills in text, a banner image, prices and FAQ, and turns
// sections on/off or reorders them. The course (name, days, current batch, fee) comes from the
// Courses page. A campaign can show an offer price (optionally until a date); coupons take a %
// or taka amount off. Buying uses the normal shop flow (shop.js), which re-computes the price.
//
// The free computer course can have a campaign too ("free-computer"): its page keeps the
// free-course registration (admission + optional certificate fee, seats). Until that campaign
// is published, /#free-computer shows the original page.
import crypto from 'node:crypto';
import path from 'node:path';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { UPLOAD_ROOT } from './lms.js';
import { FC_CONFIG } from './freeCourse.js';
import { courseCurrentBatch } from './batches.js';
import { isShurjoPayConfigured } from './shurjopay.js';
import { priceQuote, publicQuote, campaignOpen, couponUses, cleanCouponCode } from './shop.js';
import { readSheet, toCsv } from './sheetImport.js';

export const CAMPAIGN_CONTENT_PATH = /^\/api\/lms\/admin\/campaigns(\/\d+)?$/;
const MAX_CSV = 2 * 1024 * 1024;
export const FREE_CAMPAIGN_SLUG = 'free-computer';

const SECTION_IDS = ['hero', 'facts', 'curriculum', 'highlights', 'info', 'audience', 'pricing', 'faq', 'contact'];
const MAX_BANNER = 3 * 1024 * 1024;

// ---------- content cleaning ----------

const one = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const para = (v, max) => String(v ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const strs = (v, max, len) => arr(v, max).map((x) => one(x, len)).filter(Boolean);

export function cleanContent(c = {}) {
  const seen = new Set();
  const sections = arr(c.sections, 20)
    .map((s) => ({ id: String(s?.id ?? ''), on: s?.on !== false }))
    .filter((s) => SECTION_IDS.includes(s.id) && !seen.has(s.id) && seen.add(s.id));
  for (const id of SECTION_IDS) if (!seen.has(id)) sections.push({ id, on: false });
  const info = c.info ?? {};
  return {
    badge: one(c.badge, 60),
    headline: one(c.headline, 150),
    subheadline: one(c.subheadline, 300),
    intro: para(c.intro, 1500),
    ctaText: one(c.ctaText, 40),
    phone: one(c.phone, 20).replace(/[^\d+]/g, ''),
    address: one(c.address, 250),
    curriculumTitle: one(c.curriculumTitle, 150),
    curriculumMode: c.curriculumMode === 'custom' ? 'custom' : 'course',
    curriculum: strs(c.curriculum, 40, 150),
    highlightsTitle: one(c.highlightsTitle, 150),
    highlights: arr(c.highlights, 12).map((h) => ({ title: one(h?.title, 100), text: para(h?.text, 400) })).filter((h) => h.title),
    info: {
      eyebrow: one(info.eyebrow, 60),
      title: one(info.title, 150),
      text: para(info.text, 1500),
      bullets: strs(info.bullets, 12, 200),
      cards: strs(info.cards, 12, 100),
    },
    audienceTitle: one(c.audienceTitle, 150),
    audience: strs(c.audience, 12, 200),
    pricingTitle: one(c.pricingTitle, 150),
    pricingNote: para(c.pricingNote, 800),
    faq: arr(c.faq, 25).map((f) => ({ q: one(f?.q, 250), a: para(f?.a, 1500) })).filter((f) => f.q && f.a),
    footerText: one(c.footerText, 200),
    sections,
  };
}

/** A fresh campaign's content, filled in from its course. */
function contentFromCourse(course, free = false) {
  if (free) return FREE_COURSE_CONTENT;
  return cleanContent({
    badge: 'ভর্তি চলছে!',
    headline: course.title_bn,
    subheadline: course.description || course.title,
    ctaText: 'এখনই ভর্তি হন',
    phone: '01835350647',
    address: '৭৫৬, আয়শা টাওয়ার, ৪র্থ তলা, শেওড়াপাড়া, মিরপুর, মেট্রো পিলার ৩০৩, ঢাকা।',
    curriculumTitle: 'কোর্সে যা যা শেখানো হবে',
    highlightsTitle: 'কোর্সের সুবিধা',
    highlights: [
      { title: 'হাতে-কলমে শেখা', text: 'প্রতিটি ক্লাসে গাইডেড ল্যাব ও অনুশীলন।' },
      { title: 'লার্নিং পোর্টাল', text: 'স্লাইড, ভিডিও ও কুইজ — বাসা থেকেও দেখা যাবে।' },
      { title: 'অনলাইন সার্টিফিকেট', text: 'কোর্স শেষে যাচাইযোগ্য সার্টিফিকেট (কোর্স ফি-র মধ্যে অন্তর্ভুক্ত)।' },
    ],
    pricingTitle: 'কোর্স ফি',
    faq: [{ q: 'ক্লাস কোথায় হবে?', a: 'সম্ভাবনা ইনোভেশন হাব, শেওড়াপাড়া, মিরপুর, ঢাকা।' }],
    footerText: 'আয়োজনে: সম্ভাবনা ইনোভেশন হাব',
    sections: ['hero', 'facts', 'curriculum', 'highlights', 'pricing', 'faq', 'contact'].map((id) => ({ id, on: true })),
  });
}

// The free computer course page as it is today, as campaign content
const FREE_COURSE_CONTENT = cleanContent({
  badge: 'ভর্তি চলছে!',
  headline: 'ফ্রি কম্পিউটার প্রশিক্ষণ',
  subheadline: 'প্রশিক্ষণ সম্পূর্ণ ফ্রি — শুধু ভর্তি ফি ২০০ টাকা',
  intro: 'মাত্র ৭ দিনের বেসিক কম্পিউটার প্রশিক্ষণে শিখুন প্রয়োজনীয় কম্পিউটার দক্ষতা এবং নিজেকে প্রস্তুত করুন ভবিষ্যৎ কর্মসংস্থানের জন্য।',
  ctaText: 'এখনই ভর্তি হন',
  phone: '01835350647',
  address: '৭৫৬, আয়শা টাওয়ার, ৪র্থ তলা, শেওড়াপাড়া, মিরপুর, মেট্রো পিলার ৩০৩, ঢাকা।',
  curriculumTitle: '৭ দিনের প্রশিক্ষণে যা যা শেখানো হবে',
  curriculumMode: 'custom',
  curriculum: ['Basic Computer Literacy', 'Computer Hardware', 'Operating System & Software', 'English Typing', 'বাংলা টাইপিং (Avro & Bijoy)', 'Microsoft Word', 'E-mail, Web Browsing & Digital Safety'],
  info: {
    eyebrow: 'NSDA · ASSET Project',
    title: 'সরকারি খরচে স্কিল শিখুন, তাও একদম ফ্রি!',
    text: 'ভাবুন তো, কোনো কোর্স ফি ছাড়াই নতুন স্কিল শিখছেন, আর কোর্স শেষে সরকার আপনাকে দিচ্ছে ১০,৫০০ ৳ ভাতা! বেসিক কোর্স শেষে নির্বাচিতরা NSDA-এর অধীনে ASSET Project-এর এই কোর্সগুলোতে সুযোগ পাবেন।',
    bullets: ['কোর্স ফি ০ ৳, একদম ফ্রি', 'ঘরে বসেই ফ্রিল্যান্সিং শুরু করার সুযোগ', 'নতুন স্কিল দিয়ে ইনকামের পথ খুলে যাবে', 'কোর্স শেষে সরকারি ভাতা'],
    cards: ['Graphic Design for Freelancing', 'Digital Marketing for Freelancing', 'IT Support and Service', 'Web Development and Design'],
  },
  pricingTitle: 'রেজিস্ট্রেশন করুন',
  pricingNote: '৭ দিন শেষে নির্বাচিত শিক্ষার্থীরা পাবেন সরকারি প্রকল্পের আওতায় ৩ মাসের ফ্রি প্রশিক্ষণের সুযোগ এবং ১০,৫০০ টাকা ভাতা। আসন সীমিত, আগে আসলে আগে সুযোগ!',
  footerText: 'আয়োজনে: সম্ভাবনা ইনোভেশন হাব | Technology for All, Skills for the Future.',
  sections: ['hero', 'facts', 'curriculum', 'pricing', 'info', 'contact'].map((id) => ({ id, on: true })),
});

/** Create the (draft) free-course campaign once, from the current page. Never overwrites. */
export async function seedFreeCampaign(pool) {
  await pool.query(
    `INSERT INTO lms_campaigns (slug, course_id, title, status, content)
          SELECT $1, id, 'Free Computer Course', 'draft', $2 FROM lms_courses WHERE source = 'builtin' ORDER BY id LIMIT 1
     ON CONFLICT (slug) DO NOTHING`,
    [FREE_CAMPAIGN_SLUG, JSON.stringify(FREE_COURSE_CONTENT)]
  );
}

// ---------- CSV: Field | Value | Extra ----------
//
// One line per value. Lines with the same list field (curriculum item, highlight, faq…) add
// one item each. Importing into an existing campaign changes only the fields in the file;
// a list in the file replaces that whole list.

const CSV_FIELDS = {
  // campaign settings
  title: 'Campaign name (staff only)',
  link: 'Link name, e.g. winter-offer (new campaigns only)',
  course: 'Course link name, e.g. graphic-design (new campaigns; you can also pick it on upload)',
  offer_price: 'Offer price in taka (empty = regular fee)',
  offer_ends: 'Offer ends — YYYY-MM-DD HH:MM, Bangladesh time',
  starts: 'Campaign starts — YYYY-MM-DD HH:MM (optional)',
  ends: 'Campaign ends — YYYY-MM-DD HH:MM (optional)',
  sections: 'Sections to show, in order, separated by commas: hero, facts, curriculum, highlights, info, audience, pricing, faq, contact',
  // top banner
  badge: 'Small label above the headline',
  headline: 'Headline',
  subheadline: 'Sub-headline',
  intro: 'Intro paragraph',
  button_text: 'Button text',
  // lists and blocks
  curriculum_title: 'Title of "what you will learn"',
  curriculum_item: 'One item of your own list (repeat the line for more). Leave out to use the course days',
  highlights_title: 'Title of the highlights',
  highlight: 'Value = title, Extra = text (repeat for more)',
  info_label: 'Dark block: small label',
  info_title: 'Dark block: title',
  info_text: 'Dark block: text',
  info_bullet: 'Dark block: tick-list line (repeat)',
  info_card: 'Dark block: card (repeat)',
  audience_title: 'Title of "who it is for"',
  audience_item: 'One line of "who it is for" (repeat)',
  pricing_title: 'Title of the price section',
  pricing_note: 'Note under the price',
  faq: 'Value = question, Extra = answer (repeat)',
  phone: 'Contact phone',
  address: 'Address',
  footer_text: 'Footer text',
};

const FIELD_ALIASES = {
  name: 'title', campaign: 'title', campaign_name: 'title', slug: 'link', link_name: 'link',
  offer: 'offer_price', offer_price_tk: 'offer_price', offer_end: 'offer_ends', offer_ends_at: 'offer_ends',
  start: 'starts', starts_at: 'starts', end: 'ends', ends_at: 'ends', cta: 'button_text', cta_text: 'button_text',
  curriculum: 'curriculum_item', learn: 'curriculum_item', highlights: 'highlight', info_eyebrow: 'info_label',
  bullet: 'info_bullet', card: 'info_card', audience: 'audience_item', question: 'faq', footer: 'footer_text',
};

const fieldKey = (raw) => {
  const k = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z_]/g, '');
  return CSV_FIELDS[k] ? k : FIELD_ALIASES[k] ?? null;
};

/** "2027-01-31 23:59" (Bangladesh time) or any ISO date -> ISO string; '' -> null. */
function bdDate(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const bd = (y, mo, d, h = '23', mi = '59') =>
    new Date(`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+06:00`);
  let d;
  let m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/))) d = bd(m[1], m[2], m[3], m[4], m[5]);
  else if ((m = t.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/))) {
    // Excel re-saves dates as 1/31/2027 (US) or 31/01/2027: a first part over 12 must be the day
    const [a, b] = [Number(m[1]), Number(m[2])];
    d = a > 12 ? bd(m[3], b, a, m[4], m[5]) : bd(m[3], a, b, m[4], m[5]);
  } else if (/^\d{5}(\.\d+)?$/.test(t)) {
    // .xlsx date cell (days since 1899-12-30), read as Bangladesh wall-clock time
    const ms = Math.round((Number(t) - 25569) * 86400000);
    d = new Date(ms - 6 * 3600e3);
  } else d = new Date(t);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * Rows -> { settings, content patch, errors }. `content` holds only what the file mentions.
 */
export function parseCampaignRows(rows) {
  let start = rows.findIndex((r) => /field/i.test(r[0] ?? '') && /value/i.test(r[1] ?? ''));
  start = start === -1 ? 0 : start + 1;
  const settings = {};
  const content = {};
  const info = {};
  const lists = {};
  const errors = [];
  const add = (key, item) => (lists[key] ||= []).push(item);
  for (let i = start; i < rows.length; i += 1) {
    const [rawField, rawValue = '', rawExtra = ''] = rows[i];
    const value = String(rawValue).trim();
    const extra = String(rawExtra).trim();
    if (!String(rawField ?? '').trim() && !value && !extra) continue;
    if (String(rawField ?? '').trim().startsWith('#')) continue; // comment line
    const key = fieldKey(rawField);
    const fail = (error) => errors.push({ row: i + 1, error, text: `${rawField}`.slice(0, 40) });
    if (!key) { fail(`Unknown field “${rawField}”. See the sample file for the field names.`); continue; }
    switch (key) {
      case 'title': settings.title = value; break;
      case 'link': settings.slug = value.toLowerCase(); break;
      case 'course': settings.course = value; break;
      case 'offer_price': {
        if (!value) { settings.offerPrice = null; break; }
        const n = Number(value.replace(/[৳,\s]/g, '').replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d)));
        if (!Number.isFinite(n) || n < 0 || n > 100000) fail('Offer price must be a number of taka.');
        else settings.offerPrice = n;
        break;
      }
      case 'offer_ends':
      case 'starts':
      case 'ends': {
        const d = bdDate(value);
        if (d === undefined) fail('Date must look like 2027-01-31 23:59.');
        else settings[{ offer_ends: 'offerEndsAt', starts: 'startsAt', ends: 'endsAt' }[key]] = d;
        break;
      }
      case 'sections': {
        const ids = value.split(/[,;|]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
        const bad = ids.filter((x) => !SECTION_IDS.includes(x));
        if (bad.length) fail(`Unknown section(s): ${bad.join(', ')}.`);
        const on = ids.filter((x) => SECTION_IDS.includes(x));
        content.sections = [...on.map((id) => ({ id, on: true })), ...SECTION_IDS.filter((id) => !on.includes(id)).map((id) => ({ id, on: false }))];
        break;
      }
      case 'button_text': content.ctaText = value; break;
      case 'curriculum_item': if (value) add('curriculum', value); break;
      case 'highlight': if (value) add('highlights', { title: value, text: extra }); else fail('A highlight needs a title in Value.'); break;
      case 'info_label': info.eyebrow = value; break;
      case 'info_title': info.title = value; break;
      case 'info_text': info.text = value; break;
      case 'info_bullet': if (value) add('bullets', value); break;
      case 'info_card': if (value) add('cards', value); break;
      case 'audience_item': if (value) add('audience', value); break;
      case 'faq': if (value && extra) add('faq', { q: value, a: extra }); else fail('A FAQ line needs the question in Value and the answer in Extra.'); break;
      default: {
        const map = { curriculum_title: 'curriculumTitle', highlights_title: 'highlightsTitle', audience_title: 'audienceTitle', pricing_title: 'pricingTitle', pricing_note: 'pricingNote', footer_text: 'footerText' };
        // Excel turns 01835350647 into 1835350647: put the leading 0 back
        content[map[key] ?? key] = key === 'phone' && /^1[3-9]\d{8}$/.test(value.replace(/\D/g, '')) ? `0${value.replace(/\D/g, '')}` : value;
      }
    }
  }
  if (lists.curriculum) { content.curriculum = lists.curriculum; content.curriculumMode = 'custom'; }
  if (lists.highlights) content.highlights = lists.highlights;
  if (lists.audience) content.audience = lists.audience;
  if (lists.faq) content.faq = lists.faq;
  if (lists.bullets) info.bullets = lists.bullets;
  if (lists.cards) info.cards = lists.cards;
  if (Object.keys(info).length) content.info = info;
  return { settings, content, errors };
}

const fmtBd = (iso) => (iso ? new Date(new Date(iso).getTime() + 6 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');

/** A campaign as CSV rows (also used for the sample file). */
export function campaignToRows(c, courseSlug) {
  const k = cleanContent(c.content);
  const rows = [['Field', 'Value', 'Extra']];
  const push = (f, v = '', x = '') => rows.push([f, v ?? '', x ?? '']);
  push('# Lines starting with # are notes and are ignored. Repeat list lines (curriculum_item, highlight, faq…) for more items.');
  push('title', c.title);
  push('link', c.slug);
  push('course', courseSlug ?? '');
  push('offer_price', c.offer_price ?? c.offerPrice ?? '');
  push('offer_ends', fmtBd(c.offer_ends_at ?? c.offerEndsAt));
  push('starts', fmtBd(c.starts_at ?? c.startsAt));
  push('ends', fmtBd(c.ends_at ?? c.endsAt));
  push('sections', k.sections.filter((x) => x.on).map((x) => x.id).join(', '));
  push('badge', k.badge);
  push('headline', k.headline);
  push('subheadline', k.subheadline);
  push('intro', k.intro);
  push('button_text', k.ctaText);
  push('curriculum_title', k.curriculumTitle);
  if (k.curriculumMode === 'custom') k.curriculum.forEach((x) => push('curriculum_item', x));
  push('highlights_title', k.highlightsTitle);
  k.highlights.forEach((h) => push('highlight', h.title, h.text));
  push('info_label', k.info.eyebrow);
  push('info_title', k.info.title);
  push('info_text', k.info.text);
  k.info.bullets.forEach((x) => push('info_bullet', x));
  k.info.cards.forEach((x) => push('info_card', x));
  push('audience_title', k.audienceTitle);
  k.audience.forEach((x) => push('audience_item', x));
  push('pricing_title', k.pricingTitle);
  push('pricing_note', k.pricingNote);
  k.faq.forEach((f) => push('faq', f.q, f.a));
  push('phone', k.phone);
  push('address', k.address);
  push('footer_text', k.footerText);
  return rows;
}

// ---------- routes ----------

export function registerCampaignRoutes(app, { pool, requireAdmin }) {
  const limit = (windowMs, n) => rateLimit({ windowMs, limit: n, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const admin = [limit(15 * 60 * 1000, 400), requireAdmin];
  const publicRead = limit(60 * 1000, 120);
  const base = '/api/lms/admin';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'That link name or code is already used.' });
      console.error(`Campaigns ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
    }
  };

  const money = (v) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);
  const bannerUrl = (c) => (c.banner_file ? `/api/campaigns/${encodeURIComponent(c.slug)}/banner?v=${c.banner_file.split('.')[0].slice(0, 8)}` : null);

  const publicCampaignRow = (c) => ({
    id: c.id,
    slug: c.slug,
    title: c.title,
    courseId: c.course_id,
    status: c.status,
    content: cleanContent(c.content),
    offerPrice: money(c.offer_price),
    offerEndsAt: c.offer_ends_at,
    startsAt: c.starts_at,
    endsAt: c.ends_at,
    bannerUrl: bannerUrl(c),
    views: c.views,
    createdBy: c.created_by,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    ...(c.course_title !== undefined ? { courseTitle: c.course_title, courseBuiltin: c.course_source === 'builtin', coursePrice: money(c.course_price) } : {}),
    ...(c.paid !== undefined ? { paid: c.paid, revenue: Number(c.revenue), pending: c.pending } : {}),
  });

  /** Everything the landing page needs: campaign, course, batch, price. */
  async function pagePayload(c) {
    const { rows } = await pool.query(
      `SELECT c.*, (SELECT json_agg(json_build_object('day', m.day_no, 'titleBn', m.title_bn, 'titleEn', m.title_en) ORDER BY m.day_no)
                      FROM lms_modules m WHERE m.course_id = c.id) AS days
         FROM lms_courses c WHERE c.id = $1`,
      [c.course_id]
    );
    const course = rows[0];
    const free = course.source === 'builtin';
    const batch = await courseCurrentBatch(pool, course.id);
    const out = {
      campaign: { ...publicCampaignRow(c), closed: !campaignOpen(c) },
      course: {
        mode: free ? 'free' : 'paid',
        slug: course.slug,
        title: course.title,
        titleBn: course.title_bn,
        description: course.description || '',
        days: course.days || [],
        batch: batch && { code: batch.code, batchNo: batch.batchNo, startDate: batch.startDate, endDate: batch.endDate, classTime: batch.classTime, orientationTime: batch.orientationTime, seats: batch.seats, admissionOpen: batch.admissionOpen },
        onlinePayment: isShurjoPayConfigured(),
        ...(free ? { fees: { admission: FC_CONFIG.admissionFee, certificate: FC_CONFIG.certificateFee } } : {}),
      },
    };
    delete out.campaign.views;
    delete out.campaign.createdBy;
    if (!free) {
      out.course.canBuy = course.status === 'published' && Boolean(batch?.admissionOpen);
      out.quote = publicQuote(await priceQuote(pool, course, { campaign: c }));
    }
    return out;
  }

  // ----- public -----

  // Every campaign running now, for the public Offers page (newest first)
  app.get('/api/campaigns', publicRead, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT cp.*, c.slug AS course_slug FROM lms_campaigns cp JOIN lms_courses c ON c.id = cp.course_id
        WHERE cp.status = 'live' AND (cp.starts_at IS NULL OR cp.starts_at <= NOW()) AND (cp.ends_at IS NULL OR cp.ends_at > NOW())
          AND (c.status = 'published' OR c.source = 'builtin')
        ORDER BY cp.updated_at DESC LIMIT 60`
    );
    const offers = [];
    for (const c of rows) {
      const p = await pagePayload(c);
      const k = p.campaign.content;
      offers.push({
        slug: c.slug,
        title: c.title,
        badge: k.badge,
        headline: k.headline || p.course.titleBn,
        subheadline: k.subheadline,
        bannerUrl: p.campaign.bannerUrl,
        endsAt: c.ends_at,
        course: {
          mode: p.course.mode,
          slug: c.course_slug,
          title: p.course.title,
          titleBn: p.course.titleBn,
          days: p.course.mode === 'free' ? 7 : p.course.days.length,
          batch: p.course.batch ? { code: p.course.batch.code, startDate: p.course.batch.startDate } : null,
          canBuy: p.course.mode === 'free' ? Boolean(p.course.batch?.admissionOpen) : Boolean(p.course.canBuy),
          onlinePayment: p.course.onlinePayment,
          fees: p.course.fees ?? null,
        },
        quote: p.quote ?? null,
      });
    }
    res.json({ offers });
  }));

  app.get('/api/campaigns/:slug', publicRead, wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM lms_campaigns WHERE slug = $1', [String(req.params.slug).slice(0, 60)]);
    const c = rows[0];
    if (!c || c.status === 'draft') throw new HttpError(404, 'অফারটি পাওয়া যায়নি।');
    pool.query('UPDATE lms_campaigns SET views = views + 1 WHERE id = $1', [c.id]).catch(() => {});
    res.json(await pagePayload(c));
  }));

  app.get('/api/campaigns/:slug/banner', publicRead, wrap(async (req, res) => {
    const { rows } = await pool.query(`SELECT banner_file FROM lms_campaigns WHERE slug = $1 AND banner_file IS NOT NULL`, [String(req.params.slug).slice(0, 60)]);
    if (!rows[0]) throw new HttpError(404, 'Not found');
    const ext = path.extname(rows[0].banner_file).slice(1);
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.type(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
    res.sendFile(path.join(UPLOAD_ROOT, 'campaigns', rows[0].banner_file), { cacheControl: false }, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }));

  // ----- admin: campaigns -----

  async function loadCampaign(id) {
    const { rows } = await pool.query('SELECT * FROM lms_campaigns WHERE id = $1', [Number(id)]);
    if (!rows[0]) throw new HttpError(404, 'Campaign not found');
    return rows[0];
  }

  async function listCampaigns() {
    const { rows } = await pool.query(
      `SELECT cp.*, c.title AS course_title, c.source AS course_source, c.price AS course_price,
              COUNT(o.id) FILTER (WHERE o.status = 'paid')::int AS paid,
              COALESCE(SUM(o.amount) FILTER (WHERE o.status = 'paid'), 0) AS revenue,
              COUNT(o.id) FILTER (WHERE o.status = 'initiated')::int AS pending
         FROM lms_campaigns cp JOIN lms_courses c ON c.id = cp.course_id
         LEFT JOIN lms_orders o ON o.campaign_id = cp.id
        GROUP BY cp.id, c.id ORDER BY (cp.status = 'live') DESC, cp.updated_at DESC`
    );
    return rows.map(publicCampaignRow);
  }

  const slugOk = (s) => /^[a-z0-9][a-z0-9-]{1,59}$/.test(s);
  const when = (v, label) => {
    if (v === null || v === '' || v === undefined) return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new HttpError(400, `${label}: invalid date.`);
    return d.toISOString();
  };

  app.get(`${base}/campaigns`, ...admin, wrap(async (req, res) => {
    res.json({ campaigns: await listCampaigns() });
  }));

  app.get(`${base}/campaigns/:id`, ...admin, wrap(async (req, res) => {
    res.json({ campaign: publicCampaignRow(await loadCampaign(req.params.id)) });
  }));

  // The page as visitors will see it, also for drafts
  app.get(`${base}/campaigns/:id/preview`, ...admin, wrap(async (req, res) => {
    res.json(await pagePayload(await loadCampaign(req.params.id)));
  }));

  app.post(`${base}/campaigns`, ...admin, express.json({ limit: '256kb' }), wrap(async (req, res) => {
    const b = req.body ?? {};
    const { rows: cr } = await pool.query('SELECT * FROM lms_courses WHERE id = $1', [Number(b.courseId)]);
    const course = cr[0];
    if (!course) throw new HttpError(400, 'Choose a course.');
    const free = course.source === 'builtin';
    const slug = one(b.slug, 60).toLowerCase() || one(course.slug, 50);
    if (!slugOk(slug)) throw new HttpError(400, 'Link name: small English letters, numbers and - (e.g. winter-offer).');
    const title = one(b.title, 150) || course.title;
    const { rows } = await pool.query(
      `INSERT INTO lms_campaigns (slug, course_id, title, status, content, created_by) VALUES ($1, $2, $3, 'draft', $4, $5) RETURNING *`,
      [slug, course.id, title, JSON.stringify(contentFromCourse(course, free)), req.staff?.name ?? null]
    );
    res.status(201).json({ campaign: publicCampaignRow(rows[0]) });
  }));

  app.patch(`${base}/campaigns/:id`, ...admin, express.json({ limit: '256kb' }), wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    const b = req.body ?? {};
    const set = {};
    if (b.slug !== undefined) {
      const slug = one(b.slug, 60).toLowerCase();
      if (!slugOk(slug)) throw new HttpError(400, 'Link name: small English letters, numbers and - (e.g. winter-offer).');
      if (c.slug === FREE_CAMPAIGN_SLUG && slug !== c.slug) throw new HttpError(400, 'The free course campaign keeps the link “free-computer”.');
      set.slug = slug;
    }
    if (b.title !== undefined) set.title = one(b.title, 150) || c.title;
    if (b.courseId !== undefined && Number(b.courseId) !== c.course_id) {
      const { rows } = await pool.query('SELECT source FROM lms_courses WHERE id = $1', [Number(b.courseId)]);
      if (!rows[0]) throw new HttpError(400, 'Choose a course.');
      const used = (await pool.query('SELECT 1 FROM lms_orders WHERE campaign_id = $1 LIMIT 1', [c.id])).rowCount;
      if (used) throw new HttpError(409, 'This campaign already has payments, so its course cannot change. Make a new campaign instead.');
      if (c.slug === FREE_CAMPAIGN_SLUG) throw new HttpError(400, 'The free course campaign stays on the free course.');
      set.course_id = Number(b.courseId);
    }
    if (b.status !== undefined) {
      if (!['draft', 'live', 'ended'].includes(b.status)) throw new HttpError(400, 'Status must be draft, live or ended.');
      set.status = b.status;
    }
    if (b.content !== undefined) set.content = JSON.stringify(cleanContent(b.content));
    if (b.offerPrice !== undefined) {
      if (b.offerPrice === null || b.offerPrice === '') set.offer_price = null;
      else {
        const p = Number(b.offerPrice);
        if (!Number.isFinite(p) || p < 0 || p > 100000) throw new HttpError(400, 'Offer price must be between ৳0 and ৳100,000.');
        set.offer_price = Math.round(p * 100) / 100;
      }
    }
    if (b.offerEndsAt !== undefined) set.offer_ends_at = when(b.offerEndsAt, 'Offer ends');
    if (b.startsAt !== undefined) set.starts_at = when(b.startsAt, 'Starts');
    if (b.endsAt !== undefined) set.ends_at = when(b.endsAt, 'Ends');
    const starts = set.starts_at !== undefined ? set.starts_at : c.starts_at;
    const ends = set.ends_at !== undefined ? set.ends_at : c.ends_at;
    if (starts && ends && new Date(ends) <= new Date(starts)) throw new HttpError(400, 'The campaign must end after it starts.');
    const cols = Object.keys(set);
    if (cols.length) {
      await pool.query(
        `UPDATE lms_campaigns SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
        [c.id, ...cols.map((k) => set[k])]
      );
    }
    res.json({ campaign: publicCampaignRow(await loadCampaign(c.id)) });
  }));

  // Copy a campaign into a new draft: same text, sections, banner and offer. Optionally a new
  // name, link name and course. Dates are not copied (a copy is usually for a new period).
  app.post(`${base}/campaigns/:id/duplicate`, ...admin, wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    const b = req.body ?? {};
    let slug = one(b.slug, 60).toLowerCase();
    if (slug) {
      if (!slugOk(slug)) throw new HttpError(400, 'Link name: small English letters, numbers and - (e.g. winter-offer).');
      if ((await pool.query('SELECT 1 FROM lms_campaigns WHERE slug = $1', [slug])).rowCount) throw new HttpError(409, `The link name “${slug}” is already used.`);
    } else {
      slug = `${c.slug.slice(0, 52)}-copy`;
      for (let i = 2; (await pool.query('SELECT 1 FROM lms_campaigns WHERE slug = $1', [slug])).rowCount; i += 1) slug = `${c.slug.slice(0, 50)}-copy${i}`;
    }
    let courseId = c.course_id;
    if (b.courseId !== undefined && b.courseId !== null && b.courseId !== '') {
      const { rows } = await pool.query('SELECT id FROM lms_courses WHERE id = $1', [Number(b.courseId)]);
      if (!rows[0]) throw new HttpError(400, 'Choose a course.');
      courseId = rows[0].id;
    }
    const title = one(b.title, 150) || `${c.title} (copy)`.slice(0, 150);
    // The banner gets its own file, so deleting one campaign never removes the other's image
    let banner = null;
    if (c.banner_file && b.copyBanner !== false) {
      banner = `${crypto.randomUUID()}${path.extname(c.banner_file)}`;
      try {
        await copyFile(path.join(UPLOAD_ROOT, 'campaigns', c.banner_file), path.join(UPLOAD_ROOT, 'campaigns', banner));
      } catch {
        banner = null; // original image missing on disk: copy without it
      }
    }
    const keepOffer = b.copyOffer !== false;
    const { rows } = await pool.query(
      `INSERT INTO lms_campaigns (slug, course_id, title, status, content, offer_price, offer_ends_at, banner_file, created_by)
            VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7, $8) RETURNING *`,
      [slug, courseId, title, JSON.stringify(c.content), keepOffer ? c.offer_price : null, keepOffer && c.offer_ends_at && new Date(c.offer_ends_at) > new Date() ? c.offer_ends_at : null, banner, req.staff?.name ?? null]
    );
    res.status(201).json({ campaign: publicCampaignRow(rows[0]) });
  }));

  // Delete only a campaign nobody paid through (otherwise set it to "ended")
  app.delete(`${base}/campaigns/:id`, ...admin, wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    if (c.slug === FREE_CAMPAIGN_SLUG) throw new HttpError(400, 'The free course campaign cannot be deleted. Set it to draft to show the original page.');
    const used = (await pool.query('SELECT 1 FROM lms_orders WHERE campaign_id = $1 LIMIT 1', [c.id])).rowCount;
    if (used) throw new HttpError(409, 'This campaign has orders, so it is kept for your records. Set it to “ended” instead.');
    await pool.query('UPDATE lms_coupons SET campaign_ids = array_remove(campaign_ids, $1)', [c.id]);
    await pool.query('DELETE FROM lms_campaigns WHERE id = $1', [c.id]);
    if (c.banner_file) await rm(path.join(UPLOAD_ROOT, 'campaigns', c.banner_file), { force: true });
    res.json({ success: true });
  }));

  // Banner image (JPG / PNG / WebP, up to 3 MB), checked by its first bytes
  app.post(`${base}/campaigns/:id/banner`, ...admin, express.raw({ type: () => true, limit: MAX_BANNER }), wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) throw new HttpError(400, 'Choose an image file.');
    let ext = null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
    else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
    else if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
    if (!ext) throw new HttpError(400, 'Use a JPG, PNG or WebP image.');
    const name = `${crypto.randomUUID()}.${ext}`;
    await mkdir(path.join(UPLOAD_ROOT, 'campaigns'), { recursive: true });
    await writeFile(path.join(UPLOAD_ROOT, 'campaigns', name), buf);
    await pool.query('UPDATE lms_campaigns SET banner_file = $2, updated_at = NOW() WHERE id = $1', [c.id, name]);
    if (c.banner_file) await rm(path.join(UPLOAD_ROOT, 'campaigns', c.banner_file), { force: true });
    res.status(201).json({ campaign: publicCampaignRow(await loadCampaign(c.id)) });
  }));

  app.delete(`${base}/campaigns/:id/banner`, ...admin, wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    await pool.query('UPDATE lms_campaigns SET banner_file = NULL, updated_at = NOW() WHERE id = $1', [c.id]);
    if (c.banner_file) await rm(path.join(UPLOAD_ROOT, 'campaigns', c.banner_file), { force: true });
    res.json({ campaign: publicCampaignRow(await loadCampaign(c.id)) });
  }));

  // ----- admin: campaign CSV (template, export, import) -----

  const csvBase = `${base}/campaign-csv`;
  const sendCsv = (res, name, rows) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`);
    res.send(toCsv(rows));
  };
  const fileNameOf = (req) => {
    try {
      return path.basename(decodeURIComponent(String(req.get('x-file-name') || ''))).slice(0, 200);
    } catch {
      return '';
    }
  };

  // Field list with what each one means
  app.get(`${csvBase}/fields`, ...admin, wrap(async (req, res) => {
    res.json({ fields: Object.entries(CSV_FIELDS).map(([field, help]) => ({ field, help })) });
  }));

  app.get(`${csvBase}/:id`, ...admin, wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    const course = (await pool.query('SELECT slug FROM lms_courses WHERE id = $1', [c.course_id])).rows[0];
    sendCsv(res, `campaign-${c.slug}.csv`, campaignToRows(c, course?.slug));
  }));

  /** Shared by both imports: read the file, list what will change. */
  async function readImport(req) {
    const parsed = parseCampaignRows(readSheet(req.body, fileNameOf(req)));
    const k = parsed.content;
    const summary = {
      errors: parsed.errors,
      settings: parsed.settings,
      fields: Object.keys(k).filter((x) => x !== 'info').concat(k.info ? Object.keys(k.info).map((x) => `info.${x}`) : []),
      counts: {
        curriculum: k.curriculum?.length ?? null,
        highlights: k.highlights?.length ?? null,
        faq: k.faq?.length ?? null,
        audience: k.audience?.length ?? null,
      },
      headline: k.headline ?? null,
    };
    return { parsed, summary };
  }

  async function applySettings(client, id, settings) {
    const set = {};
    if (settings.title) set.title = one(settings.title, 150);
    if (settings.offerPrice !== undefined) set.offer_price = settings.offerPrice;
    if (settings.offerEndsAt !== undefined) set.offer_ends_at = settings.offerEndsAt;
    if (settings.startsAt !== undefined) set.starts_at = settings.startsAt;
    if (settings.endsAt !== undefined) set.ends_at = settings.endsAt;
    const cols = Object.keys(set);
    if (cols.length) {
      await client.query(`UPDATE lms_campaigns SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`, [id, ...cols.map((k) => set[k])]);
    }
  }

  // New campaign from a file. Course: picked on upload (?course=<id>) or the file's "course" line.
  app.post(`${csvBase}/import`, ...admin, express.raw({ type: () => true, limit: MAX_CSV }), wrap(async (req, res) => {
    const { parsed, summary } = await readImport(req);
    const st = parsed.settings;
    const byId = Number(req.query.course);
    const { rows: cr } = await pool.query(
      Number.isInteger(byId) && byId > 0 ? 'SELECT * FROM lms_courses WHERE id = $1' : 'SELECT * FROM lms_courses WHERE slug = $1',
      [Number.isInteger(byId) && byId > 0 ? byId : String(st.course ?? '').trim().toLowerCase()]
    );
    const course = cr[0];
    const slug = String(req.query.slug || st.slug || '').trim().toLowerCase();
    const problems = [];
    if (!course) problems.push(st.course ? `No course with the link name “${st.course}”.` : 'Choose the course.');
    if (!slugOk(slug)) problems.push('Give a link name (small English letters, numbers and -), in the file (“link”) or on upload.');
    else if ((await pool.query('SELECT 1 FROM lms_campaigns WHERE slug = $1', [slug])).rowCount) problems.push(`The link name “${slug}” is already used.`);
    const out = { ...summary, problems, course: course ? { id: course.id, title: course.title } : null, slug };
    if (req.query.preview === '1') return res.json({ preview: true, ...out });
    if (problems.length) throw new HttpError(400, problems.join(' '));
    const content = cleanContent({ ...contentFromCourse(course, course.source === 'builtin'), ...parsed.content, info: { ...contentFromCourse(course, course.source === 'builtin').info, ...(parsed.content.info ?? {}) } });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO lms_campaigns (slug, course_id, title, status, content, created_by) VALUES ($1, $2, $3, 'draft', $4, $5) RETURNING id`,
        [slug, course.id, one(st.title, 150) || course.title, JSON.stringify(content), req.staff?.name ?? null]
      );
      await applySettings(client, rows[0].id, st);
      await client.query('COMMIT');
      res.status(201).json({ ...out, campaign: publicCampaignRow(await loadCampaign(rows[0].id)) });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }));

  // Fill an existing campaign: only the fields in the file change
  app.post(`${csvBase}/:id/import`, ...admin, express.raw({ type: () => true, limit: MAX_CSV }), wrap(async (req, res) => {
    const c = await loadCampaign(req.params.id);
    const { parsed, summary } = await readImport(req);
    const notes = [];
    if (parsed.settings.slug && parsed.settings.slug !== c.slug) notes.push('The link name in the file is ignored (change it in the editor).');
    if (parsed.settings.course) notes.push('The course in the file is ignored (change it in the editor).');
    const out = { ...summary, problems: [], notes };
    if (req.query.preview === '1') return res.json({ preview: true, ...out });
    const current = cleanContent(c.content);
    const content = cleanContent({ ...current, ...parsed.content, info: { ...current.info, ...(parsed.content.info ?? {}) } });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE lms_campaigns SET content = $2, updated_at = NOW() WHERE id = $1', [c.id, JSON.stringify(content)]);
      await applySettings(client, c.id, parsed.settings);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ...out, campaign: publicCampaignRow(await loadCampaign(c.id)) });
  }));

  // ----- admin: coupons -----

  const publicCoupon = (k, uses) => ({
    id: k.id,
    code: k.code,
    kind: k.kind,
    value: money(k.value),
    courseIds: k.course_ids ?? [],
    campaignIds: k.campaign_ids ?? [],
    startsAt: k.starts_at,
    expiresAt: k.expires_at,
    maxUses: k.max_uses,
    active: k.active,
    note: k.note || '',
    createdBy: k.created_by,
    createdAt: k.created_at,
    ...(uses ?? {}),
  });

  async function readCoupon(b, current = {}) {
    const out = {};
    if (b.code !== undefined || !current.code) {
      const code = cleanCouponCode(b.code);
      if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new HttpError(400, 'Code: 3–30 English letters, numbers, - or _ (e.g. WINTER20).');
      out.code = code;
    }
    const kind = b.kind ?? current.kind;
    if (!['percent', 'amount'].includes(kind)) throw new HttpError(400, 'Discount type must be % or taka.');
    out.kind = kind;
    const value = b.value !== undefined ? Number(b.value) : Number(current.value);
    if (!Number.isFinite(value) || value <= 0 || (kind === 'percent' && value > 100) || value > 100000) {
      throw new HttpError(400, kind === 'percent' ? 'Percent must be between 1 and 100.' : 'Amount must be more than ৳0.');
    }
    out.value = Math.round(value * 100) / 100;
    const ids = (v) => [...new Set(arr(v, 200).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (b.courseIds !== undefined) out.course_ids = ids(b.courseIds).length ? ids(b.courseIds) : null;
    if (b.campaignIds !== undefined) out.campaign_ids = ids(b.campaignIds).length ? ids(b.campaignIds) : null;
    if (b.startsAt !== undefined) out.starts_at = when(b.startsAt, 'Starts');
    if (b.expiresAt !== undefined) out.expires_at = when(b.expiresAt, 'Expires');
    if (b.maxUses !== undefined) {
      if (b.maxUses === null || b.maxUses === '') out.max_uses = null;
      else {
        const n = Number(b.maxUses);
        if (!Number.isInteger(n) || n < 1 || n > 1000000) throw new HttpError(400, 'Max uses must be a whole number (or empty for no limit).');
        out.max_uses = n;
      }
    }
    if (b.active !== undefined) out.active = b.active === true;
    if (b.note !== undefined) out.note = one(b.note, 200) || null;
    const starts = out.starts_at !== undefined ? out.starts_at : current.starts_at;
    const ends = out.expires_at !== undefined ? out.expires_at : current.expires_at;
    if (starts && ends && new Date(ends) <= new Date(starts)) throw new HttpError(400, 'The coupon must expire after it starts.');
    return out;
  }

  async function couponStats(id) {
    const { rows } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_uses,
              COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float AS revenue,
              COALESCE(SUM(discount) FILTER (WHERE status = 'paid'), 0)::float AS discount_given
         FROM lms_orders WHERE coupon_id = $1`,
      [id]
    );
    return { uses: await couponUses(pool, id), paidUses: rows[0].paid_uses, revenue: rows[0].revenue, discountGiven: rows[0].discount_given };
  }

  app.get(`${base}/coupons`, ...admin, wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM lms_coupons ORDER BY active DESC, created_at DESC');
    const out = [];
    for (const k of rows) out.push(publicCoupon(k, await couponStats(k.id)));
    res.json({ coupons: out });
  }));

  app.post(`${base}/coupons`, ...admin, wrap(async (req, res) => {
    const f = await readCoupon(req.body ?? {});
    if (f.active === undefined) f.active = true;
    const cols = Object.keys(f);
    const { rows } = await pool.query(
      `INSERT INTO lms_coupons (${cols.join(', ')}, created_by) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}, $${cols.length + 1}) RETURNING *`,
      [...cols.map((k) => f[k]), req.staff?.name ?? null]
    );
    res.status(201).json({ coupon: publicCoupon(rows[0], await couponStats(rows[0].id)) });
  }));

  app.patch(`${base}/coupons/:id`, ...admin, wrap(async (req, res) => {
    const { rows: cur } = await pool.query('SELECT * FROM lms_coupons WHERE id = $1', [Number(req.params.id)]);
    if (!cur[0]) throw new HttpError(404, 'Coupon not found');
    const f = await readCoupon(req.body ?? {}, cur[0]);
    if (f.code && f.code !== cur[0].code && (await pool.query('SELECT 1 FROM lms_orders WHERE coupon_id = $1 LIMIT 1', [cur[0].id])).rowCount) {
      throw new HttpError(409, 'This code was already used, so it cannot be renamed. Make a new coupon instead.');
    }
    const cols = Object.keys(f);
    const { rows } = await pool.query(
      `UPDATE lms_coupons SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [cur[0].id, ...cols.map((k) => f[k])]
    );
    res.json({ coupon: publicCoupon(rows[0], await couponStats(rows[0].id)) });
  }));

  // A used coupon is switched off instead of deleted, so order history keeps its code
  app.delete(`${base}/coupons/:id`, ...admin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const used = (await pool.query('SELECT 1 FROM lms_orders WHERE coupon_id = $1 LIMIT 1', [id])).rowCount;
    if (used) {
      await pool.query('UPDATE lms_coupons SET active = FALSE WHERE id = $1', [id]);
      return res.json({ deactivated: true });
    }
    const { rowCount } = await pool.query('DELETE FROM lms_coupons WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Coupon not found');
    res.json({ success: true });
  }));
}
