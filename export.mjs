// Exports every top-level diagram on a Figma page to site/<node-id>.png
// e.g. node 939:3561 -> site/939-3561.png
import { mkdir, writeFile } from 'node:fs/promises';

const TOKEN = process.env.FIGMA_TOKEN;
const FILE = process.env.FIGMA_FILE_KEY;
const PAGE = process.env.FIGMA_PAGE_ID || '0:1';
const SCALE = process.env.SCALE || '2';
if (!TOKEN || !FILE) throw new Error('FIGMA_TOKEN and FIGMA_FILE_KEY must be set');

const api = async (path) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://api.figma.com/v1/${path}`, { headers: { 'X-Figma-Token': TOKEN } });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 5) {
      const wait = Number(res.headers.get('retry-after') || 30);
      console.log(`Rate limited, waiting ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`);
  }
};

// 1. List the diagrams (top-level frames on the page)
const page = (await api(`files/${FILE}/nodes?ids=${encodeURIComponent(PAGE)}&depth=1`)).nodes[PAGE].document;
const diagrams = page.children
  .filter((n) => n.type === 'FRAME' && n.visible !== false)
  .map((n) => ({ id: n.id, name: n.name, slug: n.id.replace(':', '-') }));
console.log(`Found ${diagrams.length} diagrams`);

await mkdir('site', { recursive: true });

// 2. Render in batches and download
const failed = [];
for (let i = 0; i < diagrams.length; i += 20) {
  const batch = diagrams.slice(i, i + 20);
  const ids = batch.map((d) => d.id).join(',');
  const { images } = await api(`images/${FILE}?ids=${encodeURIComponent(ids)}&format=png&scale=${SCALE}`);
  await Promise.all(batch.map(async (d) => {
    const url = images[d.id];
    if (!url) { failed.push(d); return; }
    const png = Buffer.from(await (await fetch(url)).arrayBuffer());
    await writeFile(`site/${d.slug}.png`, png);
    console.log(`  ${d.slug}.png  ${d.name}`);
  }));
}

// 3. Index page listing every image URL
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rows = diagrams
  .filter((d) => !failed.includes(d))
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((d) => `<li><a href="${d.slug}.png">${esc(d.name)}</a> <code>${d.slug}.png</code></li>`)
  .join('\n');
await writeFile('site/index.html', `<!doctype html><meta charset="utf-8"><title>Diagrams</title>
<style>body{font:15px system-ui;background:#1b1b1d;color:#ddd;max-width:720px;margin:40px auto}a{color:#7aa7ff}code{color:#999;margin-left:8px}li{margin:6px 0}</style>
<h1>Diagrams</h1><p>Updated ${new Date().toISOString()}</p><ul>\n${rows}\n</ul>`);
await writeFile('site/.nojekyll', '');

if (failed.length) console.warn(`Failed to render: ${failed.map((d) => d.name).join(', ')}`);
