// Builds the landing page and every entry folder that has an index.html into
// dist/, each as one self-contained HTML file (three.js still comes from the CDN).
import { build } from 'vite';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const pages = ['index.html', ...readdirSync('.')
  .filter((d) => /^\d{5}-/.test(d) && statSync(d).isDirectory() && existsSync(`${d}/index.html`))
  .map((d) => `${d}/index.html`)];

rmSync('dist', { recursive: true, force: true });
for (const input of pages) {
  console.log(`building ${input}`);
  await build({ logLevel: 'warn', build: { rollupOptions: { input } } });
}
for (const p of pages) {
  const f = `dist/${p}`;
  console.log(`${f.padEnd(42)} ${existsSync(f) ? `${(statSync(f).size / 1024).toFixed(0)} KB` : 'MISSING'}`);
}
