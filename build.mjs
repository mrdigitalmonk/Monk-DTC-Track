// Assemble dist/: exact index.html + background/logo images.
// Images are binary and not in the Git repo; fetch the exact live files
// from the Cloudflare copy (kept live) at build time.
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
const BASE = 'https://monk-dtc-track.jmrritik.workers.dev';
const IMAGES = ['bg-uhd.webp','bg-1440.webp','bg-1080.webp','bg-720.webp','chain-bg.webp','monk.webp'];
await mkdir('dist', { recursive: true });
await copyFile('index.html', 'dist/index.html');
for (const name of IMAGES) {
  const r = await fetch(BASE + '/' + name);
  if (!r.ok) throw new Error(name + ' fetch ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) throw new Error(name + ' too small ' + buf.length);
  await writeFile('dist/' + name, buf);
  console.log(name, buf.length);
}
console.log('dist ready');
