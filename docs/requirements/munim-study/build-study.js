// Builds docs/requirements/Munim-Study.html from study.body.html + the screenshots in img/.
// Usage: node docs/requirements/munim-study/build-study.js
// In the body, a line {{SHOTS a-b}} becomes a thumbnail strip of img/<a..b>-*.jpg|png.
const fs = require('fs');
const path = require('path');

const here = __dirname;
const imgDir = path.join(here, 'img');
const files = fs.readdirSync(imgDir).filter(f => /^\d+-.*\.(jpg|png)$/.test(f));
const byNo = new Map(files.map(f => [parseInt(f, 10), f]));

function label(file) {
  return file.replace(/^\d+-/, '').replace(/\.(jpg|png)$/, '').replace(/-/g, ' ');
}

function strip(a, b) {
  const items = [];
  for (let n = a; n <= b; n++) {
    const f = byNo.get(n);
    if (!f) continue;
    const src = `munim-study/img/${f}`;
    items.push(`<a class="shot" href="${src}" target="_blank"><img src="${src}" alt="${label(f)}" loading="lazy"><span>${n}. ${label(f)}</span></a>`);
  }
  return `<div class="shots">${items.join('')}</div>`;
}

let body = fs.readFileSync(path.join(here, 'study.body.html'), 'utf8');
body = body.replace(/\{\{SHOTS (\d+)-(\d+)\}\}/g, (_, a, b) => strip(+a, +b));

const css = fs.readFileSync(path.join(here, 'study.css'), 'utf8');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Munim study: input for Encryptz Accounting Phase 1</title>
<style>
${css}
</style>
</head>
<body>
${body}
</body>
</html>
`;
const out = path.join(here, '..', 'Munim-Study.html');
fs.writeFileSync(out, html);
console.log('Wrote', out, 'shots available:', files.length);
