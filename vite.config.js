import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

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

// One input per build: scripts/build.mjs runs this config once per page,
// because the single-file plugin inlines everything into one HTML file and
// can't share chunks between pages.
export default defineConfig({
  base: './',
  appType: 'mpa',          // a missing <folder>/index.html is a 404, which the landing page relies on
  server: { host: '127.0.0.1', port: 8765, strictPort: true },
  plugins: [threeFromCdn(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    rollupOptions: { external: [/^three($|\/)/] },
  },
});
