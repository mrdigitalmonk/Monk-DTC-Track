// Assemble dist/: exact index.html + background/logo images.
// Inline deployments ship 80KB parts (parts/manifest.json) reassembled here.
// Git deployments have no parts; exact live images are fetched from the
// Cloudflare copy (kept live) at build time.
import { mkdir, copyFile, writeFile, readFile, access } from 'node:fs/promises';
const BASE = 'https://monk-dtc-track.jmrritik.workers.dev';
const IMAGES = ['bg-uhd.webp','bg-1440.webp','bg-1080.webp','bg-720.webp','chain-bg.webp','monk.webp','support-qr.webp'];
await mkdir('dist', { recursive: true });
let manifest = null;
try { manifest = JSON.parse(await readFile('parts/manifest.json', 'utf8')); } catch (e) {}
if (manifest) {
  for (const [name, count] of Object.entries(manifest)) {
    if (name === 'static.json') continue; // API reads its parts at runtime
    const chunks = [];
    for (let i = 0; i < count; i++)
      chunks.push(await readFile('parts/' + name + '-' + String(i).padStart(2, '0') + '.bin'));
    const buf = Buffer.concat(chunks);
    await writeFile('dist/' + name, buf);
    console.log(name, buf.length, 'from', count, 'parts');
  }
} else {
  await copyFile('index.html', 'dist/index.html');
  for (const name of IMAGES) {
    const r = await fetch(BASE + '/' + name);
    if (!r.ok) throw new Error(name + ' fetch ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1000) throw new Error(name + ' too small ' + buf.length);
    await writeFile('dist/' + name, buf);
    console.log(name, buf.length);
  }
}
console.log('dist ready');
