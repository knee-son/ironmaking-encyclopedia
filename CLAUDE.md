# CLAUDE.md

Guidance for Claude Code in this folder. Git repo (branch `main`, GitHub repo `ironmaking-encyclopedia`); there is no build, no tests and no package.json.

## What this is

An illustrated encyclopedia of **iron and steelmaking history**. Each entry is one folder holding a single self-contained `index.html` that renders an interactive three.js reconstruction of a furnace or process.

### Folder naming: year + 10000
Folders sort oldest-first everywhere (ls, git, Windows Explorer) because the name starts with `year + 10000`:
- AD year: add 10000 (1709 → `11709-blast-furnace-coke`)
- BC year: subtract it from 10000 (300 BC → `09700-crucible-steel-india`)

Other schemes failed: a leading `-` or `BC`/`AD` prefix sorts BC years backwards and breaks under case-insensitive sorting.

| Folder | Date | State |
|---|---|---|
| `08800-bloomery` | ~1200 BCE | built (~2000 lines, Day/Dusk/Night, opens on Day) |
| `09500-blast-furnace-china` | ~500 BCE (modelled on Han, Guxingzhen Furnace No. 1, ~100 CE) | built (~2500 lines, Day/Dusk/Night, opens on Dusk) |
| `09700-crucible-steel-india` … `11952-basic-oxygen-furnace` | | empty placeholders |

### Landing page (`/index.html`)
A timeline of every topic, grouped by era. The `TOPICS` array at the top of its script is the only list to edit: add one line per new folder (`dir`, fallback `title`/`blurb`, optional `date` label). Each entry's status is detected at runtime by fetching `<dir>/index.html`. A 404 shows "In preparation". A page that exists is linked, and its own `<h1>` and `header.title p` subtitle replace the fallbacks. Over `file://`, `fetch` is blocked, so it checks with a hidden `<link rel=stylesheet media="not all">` instead, which fires load/error depending on whether the file exists (checked in Chromium/Edge). It can't read the page's title that way, so the fallbacks show. Entries it can't check show as "Status unknown" with a note. The 404s in the console are these checks and are expected.

When adding a topic, keep to this scope (iron and steel), use the naming rule, and don't invent pages for empty folders unless asked.

## Running / previewing

`.claude/launch.json` defines `encyclopedia`: `http-server . -p 8765 -a 127.0.0.1 -c-1`. Use `preview_start {name: "encyclopedia"}`, then open `http://127.0.0.1:8765/<folder>/`. "Open the browser" means this server, not a blank tab. Pages also open by double-click, but they need internet for the CDN.

### GitHub Pages
`.github/workflows/pages.yml` deploys on push to `main`. It copies only `index.html` and the `NNNNN-*/` folders that contain an `index.html` into `_site` (no CLAUDE.md, `.claude/`, README). The site lives under `/ironmaking-encyclopedia/`, so keep every link relative: no leading `/`. Repo Settings → Pages → Source must be "GitHub Actions".

## Page conventions (copy from `08800-bloomery/index.html`)

New entries should copy the bloomery page's structure and UI rather than start fresh. The China page did this.
- **One file**, inline `<script type="module">` (local module files fail over `file://`). three.js **0.187.0** via importmap from `cdn.jsdelivr.net/npm/three@0.187.0/` (addons → `examples/jsm/`). Fonts: Cormorant Garamond + Inter (Google Fonts).
- `<title>`, a `<meta name="claude:search" content="...">` description, h1 title + one-line subtitle.
- UI: `#panel` text panel (bottom sheet on mobile ≤760px), `#tools`: an icon-only time-of-day toggle (sun / sunset / moon), a **Cross-section** toggle with an ⓘ note explaining what it shows, and a view-options dropdown (Labels, Pause, Sound with key hints). The reader-facing word is "cross-section", never "cutaway". With the cross-section on, outside labels stay; only labels on a clipped solid on the sliced-away half hide (`onClipped`), `#nav` step arrows + dots + step name, `#hint`, `#loading`, CSS2D `.lbl` part labels and `.zone` labels. Keys: arrows, C, L, Space. Steps are addressable by URL hash.
- Code sections in order: helpers → renderer/composer (UnrealBloom + OutputPass, ACES, MSAA 4) → shared uniforms `SU` + `cutPlane` + `patchMat` → canvas textures → sky/fog/lights → terrain → furnace → bellows → workshop → particles/flames → PARTS/ZONES/CHEM/STAGES content → labels → state `S` → stage/camera/TOD functions → `tick()`.
- **Sound**: an `AUD` block (just before the `window` debug handle) synthesises everything with Web Audio, with no sound files. HRTF panners sit at each source and the listener follows the camera. `build()` creates the sources and `frame(dt, rdt)` drives them from the sim state; `AUD.update(dt, rdt, S.paused)` is called in `tick()` before rendering. Sound starts on the first click or key press (autoplay rules). There is a `Sound` toggle (key M), and the setting is saved in `localStorage` (`ironworks-sound`). Pause silences the work but keeps the ambience. Use `Math.random`, never the page's seeded `rand`, so the visuals don't change. Check levels from `javascript_tool` with an `AnalyserNode` on `window.<page>.AUD.out` (RMS ≈ 0.04–0.09, no clipping); the click that starts audio has to be a real `computer` click.
- Expose a debug handle on `window` (`window.bloomery`, `window.blastFurnace`) for checks from `javascript_tool`.
- State the reconstruction choices to the user at the end (which site/period it's modelled on, what's conjectural, no people modelled).

### Scene setting
- **Industrial-era topics are set in industrial interiors** (user's decision, 2026-12-16). This means every folder from `11709-blast-furnace-coke` onward: coke blast furnace, crucible steel (England), puddling, Bessemer, open hearth, electric arc, basic oxygen. Show the casting house, furnace hall, melt shop or converter shop as it was in that period: roof structure, walls, cranes, ladles and rails where the period had them. Don't show open terrain and sky. In the code section order, "sky/fog/lights → terrain → … → workshop" becomes interior lighting and fog → floor → building shell → furnace → plant.
- **Pre-industrial topics** (`08800` to `11150`) stay outdoors or in open-sided workshops, on terrain, as the bloomery and China pages are.
- An interior can still have time-of-day buttons (daylight through windows or roof vents vs. the furnace glow) but doesn't need them; decide per page.
- In every scene: no people are modelled, and the page names the site and period it's based on.

### Cutaway technique
A global clipping plane `cutPlane = Plane((0,0,-1), cz)` removes z > cz. Closed solids render DoubleSide, and back faces are shaded as a flat section "cap" at `capP` (where the view ray meets the plane). Holes (tap arch, tuyères) are cut with a shader `discard` against analytic volumes. The China page adds `capDepth` (writes `gl_FragDepth` at `capP` using `SU.uProjView`), which must be refreshed every frame after `camera.updateMatrixWorld()`.

## three.js r187 gotchas
- `PCFSoftShadowMap` is gone; use `PCFShadowMap`. `THREE.Clock` is deprecated; use `THREE.Timer`.
- When patching materials via `onBeforeCompile`, override `customProgramCacheKey`. Otherwise differently patched materials share one program.
- Shader chunk names are unchanged (`color_fragment`, `emissivemap_fragment`, `normal_fragment_maps`, `clipping_planes_fragment`, `opaque_fragment`, `project_vertex`, `begin_vertex`).

## Blockers hit before, and how they were solved
- **Cap faces drawn over everything when the cutaway was off.** The China furnace looked like a flat tan shape with a dark blob, and an earlier session misread this as "too dark". Fix: shade back faces as caps only where the plane actually slices the solid. If a page looks wrong with the cutaway off, suspect the cap logic before the lighting.
- **Running out of context/usage mid-build.** The pages are 140–180 KB. The China session wrote parts to the scratchpad (`p1.html`, …), assembled them, hit the usage limit, and only verified step 1. Build in chunks, and verify each stage early rather than at the end. When resuming, check every step, the cutaway, labels and mobile, not just the first view.
- **`javascript_tool` timed out (45 s) on frame-rate checks.** `requestAnimationFrame` doesn't run while the browser pane is hidden. Show the pane first (`mcp__ccd_view__show_pane` "preview"), keep scripts short, and add a `setTimeout` fallback to any rAF promise.
- **`THREE` isn't global inside the page**, so `new b.scene.constructor` tricks failed. For raycasts from `javascript_tool`, `await import('https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js')` and use the `window.<page>` handle.
- **Stray bright shapes** (a light too close to the platform edge) showed up as artefacts. Check light positions and intensity before changing materials.
- **Publishing as an artifact:** the bloomery was published privately (https://claude.ai/artifact/Vr388ZELvuGU2mfsd3kxUr). The built-in browser isn't signed in to claude.ai, so the published copy couldn't be checked there. Its CSP allows jsdelivr and Google Fonts. Only publish when asked.
- **Bash cwd resets** to this folder between calls, and `python -I` ignores `PYTHONIOENCODING`. Use absolute paths, and call `sys.stdout.reconfigure(encoding="utf-8")` in scripts that print non-ASCII.
