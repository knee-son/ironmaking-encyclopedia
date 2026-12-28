# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Git repo (branch `main`, GitHub repo `ironmaking-encyclopedia`). Built with Vite; there are no tests and no linter.

## What this is

An illustrated encyclopedia of **iron and steelmaking history**. Each entry is a folder whose page renders an interactive three.js reconstruction of a furnace or process. The source is modular: pages import shared code from `shared/`. Vite builds each page into **one self-contained HTML file** in `dist/`.

### Folder naming: year + 10000
Folders sort oldest-first everywhere (ls, git, Windows Explorer) because the name starts with `year + 10000`:
- AD year: add 10000 (1709 → `11709-blast-furnace-coke`)
- BC year: subtract it from 10000 (300 BC → `09700-crucible-steel-india`)

Other schemes failed: a leading `-` or `BC`/`AD` prefix sorts BC years backwards and breaks under case-insensitive sorting.

| Folder | Date | State |
|---|---|---|
| `08800-bloomery` | ~1200 BCE | built (Day/Dusk/Night, opens on Day) |
| `09500-blast-furnace-china` | ~500 BCE (modelled on Han, Guxingzhen Furnace No. 1, ~100 CE) | built (Day/Dusk/Night, opens on Dusk) |
| `09700-crucible-steel-india` | ~300 BCE (modelled on Buchanan's 1800 record of Karnataka; no furnace of 300 BCE survives) | built (Day/Dusk/Night, opens on Day) |
| `11150-blast-furnace-europe` | ~1150 CE (modelled on Lapphyttan, Sweden, ~1150–1350) | built (Day/Dusk/Night, opens on Dusk) |
| `11709-blast-furnace-coke` … `11952-basic-oxygen-furnace` | | empty placeholders |

The number is only for the repo. **URLs use the slug alone** (`08800-bloomery` → `/bloomery/`), so slugs must be unique. `scripts/entries.mjs` maps slug → folder for both the dev server (the `short-urls` plugin in `vite.config.js`) and the build. Its `OLD_URLS` lists the three pages published under numbered URLs, which the build turns into redirects; don't add new entries to it.

### Landing page (`/index.html`)
A timeline of every topic, grouped by era, with a plain inline (non-module) script. The `TOPICS` array at the top of that script is the only list to edit: add one line per new folder (`dir`, fallback `title`/`blurb`, optional `date` label). Each entry's status is detected at runtime by fetching `<slug>/index.html`. A 404 shows "In preparation", which is why `vite.config.js` sets `appType: 'mpa'`: an SPA fallback would answer every folder with 200. A page that exists is linked, and its own `<h1>` and `header.title p` subtitle replace the fallbacks, so those two must stay static in each page's HTML. Its links and checks use the slug, so the source `index.html` finds no entries over `file://`; the built one does. There, `fetch` is blocked, so it checks with a hidden `<link rel=stylesheet media="not all">` instead, which can't read titles. The 404s in the console are these checks and are expected.

When adding a topic, keep to this scope (iron and steel), use the naming rule, and don't invent pages for empty folders unless asked.

## Planned: game mode (on hold)
[docs/plans/game-mode.md](docs/plans/game-mode.md) is an approved design for a first-person, unlockable **Play** mode beside each era's preview. **It starts once all 11 eras have a finished preview, not before.**
- Building a preview: read its section "For the previews built before this starts", so the scene can later be walked through. Don't build any game code early.
- Finishing the last preview: tell the user the condition is met and that game mode is next.

## Commands

```sh
npm install          # once
npm run dev          # Vite dev server, http://127.0.0.1:8765/<slug>/
npm run build        # dist/: landing page + dist/<slug>/ for every NNNNN-slug/ with an index.html
```

- `scripts/build.mjs` runs Vite **once per page**, because `vite-plugin-singlefile` inlines everything and can't share chunks across multiple inputs. A new entry folder with an `index.html` is picked up automatically.
- **three.js is not bundled.** `rollupOptions.external` keeps `three` and `three/addons/*` as imports, and a build-only plugin in `vite.config.js` prepends an import map pointing at `cdn.jsdelivr.net/npm/three@0.187.0/`. In dev, Vite serves the same version from `node_modules`. When upgrading three, change the version in both `package.json` and `THREE_CDN`.
- Built pages work over `file://` but need internet (three.js CDN, Google Fonts). Source pages don't run over `file://`; use the dev server.
- `node --check <file>.js` is the quick syntax check.

### Previewing
`.claude/launch.json` defines `encyclopedia` (`npm run dev`, port 8765) and `encyclopedia-dist` (`http-server dist`, port 8766, for checking the built output after `npm run build`). "Open the browser" means one of these servers, not a blank tab.

### GitHub Pages
`.github/workflows/pages.yml` runs `npm ci && npm run build` on push to `main` and deploys `dist/`. The site lives under `/ironmaking-encyclopedia/`, so keep every link relative (`base: './'`, no leading `/`). Repo Settings → Pages → Source must be "GitHub Actions".

## Architecture

```
shared/           reusable machinery, imported by every page
NNNNN-slug/
  index.html      head, meta, title header, #loading; links ../shared/page.css; loads ./main.js
  main.js         the page: its scene, content (PARTS/ZONES/CHEM/STAGES) and sound sources
```

`shared/` modules, in the order a page uses them:

| Module | Gives |
|---|---|
| `core.js` | `$`, `setLoad`, `makeRandom(seed)` → `{rand, rr, n2, n3, fbm2, fbm3}` (the page's seeded generator and simplex noise), `mulberry32`, `clamp/lerp/sstep/V3/C/TAU/easeIO/reduceMotion`, `piecewise`, `glslPW`, `heatRampJS` |
| `glsl.js` | `GLSL_COMMON`: `bHash`, `bHash2`, `bNoise`, `bFbm`, `heatRamp`, `bVor`, injected into every patched shader |
| `ui.js` | `mountChrome({tod, cutInfo, navLabel})` builds `#labels`, `#panel`, `#tools`, `#nav`, `#hint`. Call it **first**, since `createStage` needs `#labels`. `createStoryUI({stages, parts, chem, S, flyTo, jump, canvas, onStage, …})` drives the panel, steps, toggles, keys and URL hash, and has `start()` |
| `stage.js` | `createStage({...})`: renderer (ACES, PCF shadows, local clipping), scene, camera with narrow-screen FOV fit, OrbitControls, CSS2D label renderer, composer (MSAA 4, UnrealBloom, OutputPass) |
| `cutaway.js` | `createCutaway({FY, glsl, noCut, from, to, dur})` → `SU` shared uniforms, `cutPlane`, `patchMat(mat, opts)`, `sweep(S, rdt)` |
| `textures.js` | canvas-texture tools (`tileFbm`, `canvasTex`, `putField`, `wrapDraw`, `polyline`) and makers (`makeClayDetail`, `makeGroundDetail`, `makePuffTex`, `makeLeatherTex`, `woodTex`, `makeWickerTex`, `makeThatchTex`, `makeRoofTileTex`). Maker defaults are the bloomery's values |
| `geometry.js` | building solids: `Batch` (merges pieces into one mesh), `logGeo`, `plankGeo`, `blockGeo`, `ringLathe`, `latheSolid`, `hollowTube`. Each piece stores its own axis and size (`aCtr`, `aAx`, `aUp`) so a cut through it can be tested |
| `surfaces.js` | material snippets for `patchMat`: triplanar stone/clay/wood, `PIECE` (the `inside` test for batches of pieces), `WOOD` (end grain and lengthwise grain on cut faces), `PACKED(cell)` (a heap's body, drawn as packed pieces), `CHARGE` (GLSL for a furnace charge's cut face: rounded, glowing lumps) |
| `charge.js` | `createCharge({...})`: a blast furnace's charge as real lumps behind the cut plane, sinking in the vertex shader. The page draws the charge's body behind them with `patchMat`'s `recess`, and supplies the materials and their look as GLSL |
| `particles.js` | `Particles` (one pool per kind: smoke, sparks, drips, dust…), `sparkColor`, `createFlames` (camera-facing flame cards; call `face()` each frame) |
| `flow.js` | `ribbon` (a channel along a curve), `lavaMat` (iron and slag with a moving front), `waterMat` |
| `landscape.js` | outdoor only: `makeGround`, `makeGrass`, trees (`spruceGeo`, `birchGeo`, `poplarGeo`, `elmGeo`, `willowGeo`, `palmyraGeo`, and `shrubGeo`), `plant` (scatters instances), `makeRidge` (distant hills) |
| `sky.js` | outdoor only: `createSky` (dome, sun disc, stars), `SKY_GLSL` (`skyCol(dir)`, e.g. for water reflections), `createDaylight` (hemi + fill + shadowed sun), `makeFillFollower` |
| `tod.js` | `createTOD(presets, initial, apply)` blends named presets (strings → Color, arrays → normalised Vector3); `applyOutdoor(d, env)` does sky/fog/lights/exposure/bloom/cap light. Page-specific keys (fire, smoke) go in the presets and are read from `tod.cur` |
| `camera.js` | `createFlights` (`flyTo`, `jump`, `update`), `createViewOffset` (keeps the subject clear of the panel) |
| `labels.js` | `createLabels({parts, occluders, far, …})` with `addZone(z, from, at)` and `update(cutAmt)` |
| `audio.js` | `createAudio({camera, sources})`: the Web Audio engine; it owns the Sound toggle and the M key |
| `loop.js` | `startLoop({..., update(dt, rdt, simT, cz)})`: the per-frame order (flights → controls → TOD → fill → view offset → cut sweep → page update → labels → `uProjView` → audio → render) |
| `page.css` | the shared look; page-specific CSS goes in a `<style>` in the page's HTML |

A page's `main.js` reads top to bottom: imports → `mountChrome` → `makeRandom(seed)` → furnace numbers → `createStage` / `createFlights` → `createCutaway` → textures → sky, fog and lights → terrain → furnace → bellows → workshop → particles → content → `createLabels` → state `S` + `createStoryUI` → page animation functions → `createTOD` → `createAudio` → `window.<page>` debug handle → `ui.start()` → `startLoop`. Keep this order: page objects referenced in `createTOD`'s `apply` and in `onStage` must exist by the time those run. `onPick: (k) => ui.showPart(k)` can name `ui` before it is defined because it only runs on a click.

### Page conventions
New entries copy a built page's `index.html` + `main.js` and replace the scene, content and sound. Reuse `shared/` rather than copying code into the page. **New shared modules are encouraged: build one when a page first needs it, and make it reusable.** If a new era needs something `shared/` lacks and later eras could use it (an interior shell, a crane, brick or steel textures, an interior TOD/lighting helper), put it in `shared/` with options for what will vary (size, colour, period details), and add it to the module table above. Don't build a module that no page uses yet. Shared changes affect every page, so re-check all built pages after changing `shared/`.
- `index.html`: `<title>`, a `<meta name="claude:search" content="...">` description, fonts (Cormorant Garamond + Inter), `<link rel="stylesheet" href="../shared/page.css">`, `#loading`, `header.title` with h1 + one-line subtitle, `<script type="module" src="./main.js">`.
- UI (from `mountChrome`): an icon-only time-of-day toggle (pass `tod: null` for none), a **Cross-section** toggle with an ⓘ note (`cutInfo` is the page's `<p>` explaining what it shows), and a view-options dropdown (Labels, Pause, Sound). The reader-facing word is "cross-section", never "cutaway". Keys: arrows, C, L, Space, M.
- Parts: `{ name, at, cam, text, flip?, cut?, keepCut? }`. `cut` shows only with the cross-section on. With the cross-section on, outside labels stay, and only labels on a clipped solid on the sliced-away half hide, unless `keepCut`. Stages: `{ id, kicker, title, body, facts?, chem?, note?, cam, state }`; `onStage(i, st, s)` applies `state` to the scene.
- **Sound**: the page's `sources(au)` gets the context, the `world`/`work` buses and the building blocks (`place`, `hum`, `burst`, `tone`, `crackle`, `chirp`, `blub`, `chance`, …), and returns `{ build, frame(dt, rdt) }`. No sound files. Pause silences `work` and keeps `world` (ambience). Use `au.ran`/`Math.random`, never the page's seeded `rand`, so the visuals don't change. The setting is saved in `localStorage` (`ironworks-sound`). Check levels from `javascript_tool` with an `AnalyserNode` on `window.<page>.AUD.out` (RMS ≈ 0.04–0.09, no clipping); the click that starts audio has to be a real `computer` click.
- Expose a debug handle on `window` (`window.bloomery`, `window.blastFurnace`, `window.crucibleIndia`, `window.europeFurnace`) for checks from `javascript_tool`.
- State the reconstruction choices to the user at the end (which site/period it's modelled on, what's conjectural, no people modelled).

### Scene setting
- **Industrial-era topics are set in industrial interiors** (user's decision, 2026-12-16). This means every folder from `11709-blast-furnace-coke` onward: coke blast furnace, crucible steel (England), puddling, Bessemer, open hearth, electric arc, basic oxygen. Show the casting house, furnace hall, melt shop or converter shop as it was in that period: roof structure, walls, cranes, ladles and rails where the period had them. Don't show open terrain and sky. `sky.js` is for outdoor pages only: an interior uses its own lighting and fog → floor → building shell → furnace → plant. It can still use `tod.js` with its own `apply`.
- **Pre-industrial topics** (`08800` to `11150`) stay outdoors or in open-sided workshops, on terrain, as the bloomery and China pages are.
- An interior can still have time-of-day buttons (daylight through windows or roof vents vs. the furnace glow) but doesn't need them; decide per page.
- In every scene: no people are modelled, and the page names the site and period it's based on.

### Cross-section technique
A global clipping plane `cutPlane = Plane((0,0,-1), cz)` removes z > cz. `sweep()` eases it from `from` to `to`; `noCut` is a z beyond the whole scene. `patchMat` makes closed solids DoubleSide, and back faces are shaded as a flat section "cap" at `capP`, where the view ray crosses the plane (only where it actually crosses: `capHit`). Holes (tap arch, tuyères) are cut with a shader `discard` against analytic volumes, using the page GLSL passed as `glsl` (e.g. the China page's `GLSL_FURN`). `capDepth: true` writes `gl_FragDepth` at `capP` via `SU.uProjView`, which `startLoop` refreshes every frame. `planes: [...]` clips by an intersection of planes instead (China's blast pipes). `inside: '<GLSL condition on capP>'` draws a cap only where the plane really passes through the solid. Use it with `capDepth` for many small solids in one mesh (stones, logs) or hollow ones.

## three.js r187 gotchas
- `PCFSoftShadowMap` is gone; use `PCFShadowMap`. `THREE.Clock` is deprecated; use `THREE.Timer`.
- When patching materials via `onBeforeCompile`, give each differently patched material its own `key` (it becomes `customProgramCacheKey`). Otherwise they share one program.
- Shader chunk names are unchanged (`color_fragment`, `emissivemap_fragment`, `normal_fragment_maps`, `clipping_planes_fragment`, `opaque_fragment`, `project_vertex`, `begin_vertex`).

## Blockers hit before, and how they were solved
- **Cap faces drawn over everything when the cross-section was off.** The China furnace looked like a flat tan shape with a dark blob, and an earlier session misread this as "too dark". Fix: shade back faces as caps only where the plane actually slices the solid. If a page looks wrong with the cross-section off, suspect the cap logic before the lighting.
- **Caps of stones and logs painted over the whole view.** With `capDepth`, pieces the plane misses still wrote cap depth onto it. Fix: pass `inside` (`...PIECE` or `...WOOD` from `surfaces.js`). If a solid shows streaks or looks inside out instead, its lathe profile is wound the wrong way: outer surfaces run top → out → down.
- **Speckles where two cut solids meet** (China: the wall and the charge). A back face writes its cap wherever the ray crosses the plane, even at a point inside the other solid, so two caps fight at the same depth. Fix: `discard` when `capHit` and `capP` is outside the solid's own volume (`inWall`, `inShaft`, `inPlatform` in the China page). It also exposed a charge wound inside out, whose section had never been visible.
- **Running out of context/usage mid-build.** Pages are large (the China `main.js` is ~2000 lines). Build in chunks, and verify each stage early rather than at the end. When resuming, check every step, the cross-section, labels and mobile, not just the first view.
- **`javascript_tool` timed out (45 s) on frame-rate checks.** `requestAnimationFrame` doesn't run while the browser pane is hidden. Show the pane first (`mcp__ccd_view__show_pane` "preview"), keep scripts short, and add a `setTimeout` fallback to any rAF promise.
- **`THREE` isn't global inside the page**, so `new b.scene.constructor` tricks failed. For raycasts from `javascript_tool` on a built page, `await import('https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js')` (the same instance the import map loads) and use the `window.<page>` handle. In dev, three comes from Vite's `node_modules` copy instead.
- **Stray bright shapes** (a light too close to the platform edge) showed up as artefacts. Check light positions and intensity before changing materials.
- **Publishing as an artifact:** the bloomery was published privately (https://claude.ai/artifact/Vr388ZELvuGU2mfsd3kxUr), before the Vite split. Publish the built file from `dist/`, not the source page. The built-in browser isn't signed in to claude.ai, so the published copy couldn't be checked there. Its CSP allows jsdelivr and Google Fonts. Only publish when asked.
- **Bash cwd resets** to this folder between calls, and `python -I` ignores `PYTHONIOENCODING`. Use absolute paths, and call `sys.stdout.reconfigure(encoding="utf-8")` in scripts that print non-ASCII.
