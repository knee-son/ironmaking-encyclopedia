import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { fileURLToPath } from 'node:url';
import { entryFolders, slugOf } from './scripts/entries.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

// three.js is not bundled: the built pages load it from jsDelivr through an
// import map, as the hand-written pages did. In dev, Vite serves the same
// version from node_modules. Keep this version in step with package.json.
const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.187.0/';

function threeFromCdn() {
  return {
    name: 'three-from-cdn',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{
        tag: 'script', attrs: { type: 'importmap' }, injectTo: 'head-prepend',
        children: JSON.stringify({ imports: { three: `${THREE_CDN}build/three.module.js`, 'three/addons/': `${THREE_CDN}examples/jsm/` } }),
      }],
    },
  };
}

// Dev server only: serve NNNNN-slug/ at /slug/, the address the built site uses,
// and send the numbered address there. (scripts/build.mjs does this for dist/.)
function shortUrls() {
  return {
    name: 'short-urls',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [, first, rest, query] = /^\/([^/?]+)([^?]*)(.*)$/.exec(req.url) ?? [];
        if (!first) return next();
        const folders = entryFolders(ROOT);    // read each time, so new folders just work
        const redirect = (to) => { res.writeHead(302, { Location: to }); res.end(); };
        const dir = folders.get(first);
        if (dir) {
          if (!rest) return redirect(`/${first}/${query}`);
          req.url = `/${dir}${rest}${query}`;
        } else if (/^(\/(index\.html)?)?$/.test(rest) && folders.get(slugOf(first)) === first) {
          return redirect(`/${slugOf(first)}/${query}`);
        }
        next();
      });
    },
    // Vite reloads a page only if the edited HTML's path is in the address bar,
    // which is no longer true for entries.
    handleHotUpdate({ file, server }) {
      if (/\/\d{5}-[^/]+\/index\.html$/.test(file)) server.ws.send({ type: 'full-reload' });
    },
  };
}

// One input per build: scripts/build.mjs runs this config once per page,
// because the single-file plugin inlines everything into one HTML file and
// can't share chunks between pages.
export default defineConfig({
  base: './',
  appType: 'mpa',          // a missing <slug>/index.html is a 404, which the landing page relies on
  server: { host: '127.0.0.1', port: 8765, strictPort: true },
  plugins: [threeFromCdn(), shortUrls(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    rollupOptions: { external: [/^three($|\/)/] },
  },
});
