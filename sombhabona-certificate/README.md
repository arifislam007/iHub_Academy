# Sombhabona Certificate Template

Dynamic certificate for the **7 Days Basic Computer Course** at Sombhabona Learning and Innovation Hub.
Plain HTML, CSS and JavaScript: no build step, works with any website stack.

## Files

| File | What it does |
|---|---|
| `certificate.html` | The certificate itself (A4 landscape). Fills in student details from the URL. |
| `certificate.css` | All styling, including print settings (`@page A4 landscape`). |
| `certificate.js` | Reads the data and fills every `data-field="..."` slot. |
| `generator.html` | Admin page: type a student's details, preview, then download as PDF. |
| `assets/logo.png`, `assets/signature.png` | Logo and signature (transparent PNG). |
| `scripts/generate-pdfs.mjs` | Optional: make PDFs for a whole batch at once (Node + Puppeteer). |

## Fields

| Key | Example | Default if empty |
|---|---|---|
| `name` | Rahim Uddin | blank line |
| `serial` | SLIH-2026-001 | dotted blank |
| `from` / `to` | 17 Dec 2026 / 23 Dec 2026 | dotted blank |
| `batch` | 01 | dotted blank |
| `date` | 24 Dec 2026 | blank (write by hand) |
| `regNo` | STP-DHA-004129 | STP-DHA-004129 |
| `course` | 7 DAYS BASIC COMPUTER COURSE | same |

## 1. Use it from a link

```
certificate.html?name=Rahim%20Uddin&serial=SLIH-2026-001&from=17%20Dec%202026&to=23%20Dec%202026&batch=01&date=24%20Dec%202026
```

Add `&print=1` to open the print dialog straight away (choose **Save as PDF**).

## 2. Use it from your own JavaScript

```js
// e.g. after fetching a student from your database / API
SombhabonaCertificate.fill({
  name: student.fullName,
  serial: student.certificateNo,
  from: '17 Dec 2026',
  to: '23 Dec 2026',
  batch: student.batch,
  date: '24 Dec 2026'
});
SombhabonaCertificate.print(); // optional: waits for fonts and images, then prints
```

Values are inserted with `textContent`, so names typed by students can't inject HTML.
Long names shrink automatically to stay on the line.

## 3. Use it from a server (PHP, Laravel, Node, Django…)

Link to `certificate.html` with the query string built from your database record, e.g. in PHP:

```php
$q = http_build_query([
  'name' => $s['name'], 'serial' => $s['serial'],
  'from' => '17 Dec 2026', 'to' => '23 Dec 2026',
  'batch' => $s['batch'], 'date' => date('d M Y'),
]);
echo '<a href="/certificate/certificate.html?' . $q . '&print=1">Download certificate</a>';
```

## 4. Make a whole batch of PDFs

```bash
npm install puppeteer
node scripts/generate-pdfs.mjs scripts/students.example.json
# or a CSV with header: name,serial,from,to,batch,date
node scripts/generate-pdfs.mjs students.csv
```

PDFs land in `output/`.

## Printing tips

In the browser print dialog: **Paper A4 · Landscape · Margins None · Background graphics ON**.

## Before going live

- Protect `generator.html` behind your admin login. Anyone who can open it can print a certificate.
- Issue serial numbers from your database, and keep a record of who got which number. A public
  "verify certificate" page that looks up the serial is a good next step.
- Replace `assets/signature.png` if the signatory changes.
