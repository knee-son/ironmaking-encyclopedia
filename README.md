# Iron & Steel: An Illustrated History

An illustrated encyclopedia of iron and steelmaking, from the Iron Age bloomery to the basic oxygen furnace. Each entry is an interactive 3D reconstruction of a furnace or process, built with [three.js](https://threejs.org/), that you can orbit, cut away and step through.

**Live site:** https://knee-son.github.io/ironmaking-encyclopedia/

## Entries

| Date | Entry | Status |
|---|---|---|
| c. 1200 BCE | [Bloomery](08800-bloomery/) | Built |
| c. 500 BCE | [Chinese Blast Furnace](09500-blast-furnace-china/) (modelled on the Han furnace at Guxingzhen) | Built |
| c. 300 BCE | [Crucible Steel in India](09700-crucible-steel-india/) (modelled on Francis Buchanan's record of 1800) | Built |
| c. 1150 | [Blast Furnace in Europe](11150-blast-furnace-europe/) (modelled on Lapphyttan, Sweden) | Built |
| 1709 | Coke Blast Furnace | In preparation |
| 1740 | Crucible Steel in Sheffield | In preparation |
| 1784 | Puddling Furnace | In preparation |
| 1856 | Bessemer Converter | In preparation |
| 1865 | Open-Hearth Furnace | In preparation |
| 1900 | Electric Arc Furnace | In preparation |
| 1952 | Basic Oxygen Furnace | In preparation |

The landing page ([`index.html`](index.html)) shows them as a timeline grouped by era. It checks each folder at load time, so a new entry appears as soon as its `index.html` exists.

## Using a reconstruction

- **Drag** to orbit, **scroll** to zoom.
- **← / →** (or the arrows and dots at the bottom) step through the process. Each step has its own URL hash, so you can link to it.
- **C** toggles the cross-section, **L** the part labels, **Space** pauses the animation.
- **M** toggles the sound. All pages have Day / Dusk / Night lighting.

A recent desktop browser with WebGL 2 works best. On phones the text panel becomes a bottom sheet.

## Running locally

The pages are built with [Vite](https://vite.dev/). You need Node.js.

```sh
npm install
npm run dev      # http://127.0.0.1:8765/
npm run build    # writes dist/
```

`npm run build` turns the landing page and each entry into **one self-contained HTML file** in `dist/`. three.js and the fonts still load from CDNs, so the built pages need an internet connection. They also open by double-click, but over `file://` the landing page can't read each entry's title, so it shows the fallback titles.

## Project layout

Each entry is a folder named **year + 10000** followed by a slug, so folders sort oldest-first everywhere:

- AD years add 10000: 1709 → `11709-blast-furnace-coke`
- BC years are subtracted from 10000: 300 BCE → `09700-crucible-steel-india`

The number is only for sorting and isn't part of the URL: `08800-bloomery` is served at `/bloomery/`.

```
index.html                      landing page / timeline (edit its TOPICS array to add an entry)
08800-bloomery/index.html       an entry: page shell (title, header, loading screen)
08800-bloomery/main.js          its scene, step-by-step content and sound
shared/                         code every entry reuses: renderer, cross-section, labels,
                                step UI, time of day, camera flights, audio engine, main loop, CSS
scripts/build.mjs               builds each page to a single HTML file in dist/
scripts/entries.mjs             maps URL slugs to entry folders, and lists old URLs to redirect
.github/workflows/pages.yml     builds and deploys the site to GitHub Pages
```

To add an entry: create the folder, add one line to `TOPICS` in `index.html`, and copy an existing entry's `index.html` and `main.js` as a starting point, replacing the scene, content and sound and reusing `shared/`.

## Deploying to GitHub Pages

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) publishes the site on every push to `main`. It runs `npm run build` and uploads only `dist/`.

One-time setup: in the GitHub repo go to **Settings → Pages** and set **Source** to **GitHub Actions**. All links in the site are relative, so it works under the `/ironmaking-encyclopedia/` subpath.

## Notes on accuracy

The reconstructions are based on archaeological and historical sources, but many details (dimensions, bellows arrangements, the look of workshops) are conjectural. Each page says which site and period it is modelled on. No people are modelled.
