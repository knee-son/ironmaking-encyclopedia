// Builds the landing page and every entry folder that has an index.html into
// dist/, each as one self-contained HTML file (three.js still comes from the CDN).
// NNNNN-slug/ is written to dist/slug/, so the number stays out of the URL.
import { build } from 'vite';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { entryFolders, hasPage, OLD_URLS, slugOf } from './entries.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const entries = [...entryFolders('.')].filter(([, dir]) => hasPage('.', dir));

rmSync('dist', { recursive: true, force: true });
for (const input of ['index.html', ...entries.map(([, dir]) => `${dir}/index.html`)]) {
  console.log(`building ${input}`);
  await build({ logLevel: 'warn', build: { rollupOptions: { input } } });
}
for (const [slug, dir] of entries) renameSync(`dist/${dir}`, `dist/${slug}`);

// Old numbered addresses: forward to the new one, keeping the #step.
for (const dir of OLD_URLS) {
  const to = `../${slugOf(dir)}/`;
  mkdirSync(`dist/${dir}`);
  writeFileSync(`dist/${dir}/index.html`, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Page moved</title>
<link rel="canonical" href="${to}">
<script>location.replace("${to}" + location.search + location.hash);</script>
<noscript><meta http-equiv="refresh" content="0; url=${to}"></noscript>
</head>
<body><p>This page has moved to <a href="${to}">its new address</a>.</p></body>
</html>
`);
}

for (const p of ['index.html', ...entries.map(([slug]) => `${slug}/index.html`)]) {
  const f = `dist/${p}`;
  console.log(`${f.padEnd(42)} ${existsSync(f) ? `${(statSync(f).size / 1024).toFixed(0)} KB` : 'MISSING'}`);
}
