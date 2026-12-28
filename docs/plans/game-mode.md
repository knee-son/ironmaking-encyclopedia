# Design: game mode

Status: **approved 2026-12-26, on hold**. Nothing is built.

**Start when:** all 11 eras have a finished preview, meaning every `NNNNN-slug/` folder has an `index.html` and the landing page reads "11 of 11 entries built". As of 2026-12-28 it is 4 of 11 (bloomery, China, India, Europe).

**When that is true:** tell the owner the condition is met, compare this design with `shared/` as it is by then, write the implementation plan for phase 1 (see [Build order](#build-order)), then build it.

Points marked ◇ were settled while writing this up. The owner hasn't confirmed them one by one, so they are the first to change if they object.

## Why

The site explains ironmaking. The game lets people learn it by doing it: run the furnace by hand, forge what that period really made, and move on to the next era. Amounts and tool bonuses can be invented to be fun. Items and methods can't.

## Rules set by the owner

- Every era has **Preview** and **Play**. Preview is today's slideshow and is always free. Play has to be unlocked, and only the bloomery is unlocked at the start.
- Play is first person. The player does the process by hand as a few tasks.
- Fuel is infinite. External power (water, steam, electricity) is infinite.
- Crafting an era's items unlocks the next era: 1 item, then 2, then 3, and so on.
- Items, and the way each is made, must be historically accurate.
- Forged items make tasks more efficient. These bonuses may be invented.
- The main menu is a tech tree with a floating iron count and one crafting minigame. The iron count also shows in the level.
- Entering a level gives the lore and a guide.
- Neglected tasks wear equipment until it breaks. It stays out of action until the player holds to repair it while a ring fills.
- In Play the day cycle runs by itself. Esc opens settings (labels, sound) and pauses the game. There is no pause button.
- Maps may be redesigned to be playable, starting small and getting bigger. They must still look good in Preview.
- Phones can play, and are forced to landscape.
- Use LOD.
- Progress is saved in `localStorage`.

## Not included

No accounts, cloud saves, multiplayer, combat, jumping, or iron earned while away. No people are modelled, as on the rest of the site, so tools and carried items appear without hands.

It has failed, even if it works, if: an item or method is made up, an invented bonus is presented as history, Preview gets worse or gets locked, a mistake takes away banked iron, or unlocking an era becomes a grind.

## Approaches considered

1. **One page per era with two modes (chosen).** `/<slug>/` opens Preview and `/<slug>/?play` opens Play, on the same scene. It fits the one-file-per-page build, and there is one map to maintain.
2. **A separate play page per era.** Cleaner code, but every map would exist twice and drift apart.
3. **One app holding every era.** No page loads between levels, but it breaks the single-file build and existing links, and loads far more than the player needs.

## Main menu

The landing page's timeline becomes the tree. It keeps `TOPICS` as the only list, the runtime check for finished pages, and the page's own title and subtitle.

```
 IRON 14                                                    [settings]

 (1) Bloomery ──┬── (2) China
  Preview Play  │     Preview Play · 1 of 2 items
                ├── (3) India
                │     Preview · locked: craft 2 items from China
                └── (4) Europe ── (5) Coke ── ...

                      [ Crafting bench ]
```

- Each era shows Preview, Play, and either its progress ("1 of 2 items") or what unlocks it.
- ◇ Unlocking follows date order. The lines show which process grew out of which, so the picture is a real tree. Whether Europe's furnace owed anything to China's is debated, so don't draw that link as fact.
- An era whose level isn't ready yet shows "Play in preparation" and the unlock skips it. When its level arrives, anyone already past that point has it unlocked.

### Crafting bench

One minigame with three steps: **heat** the piece (judged by its colour), **shape** it before it cools, **finish** it. Only the shaping step changes with the method:

| Shaping | Player does | Used for |
|---|---|---|
| Hammer | Timed blows while the piece is hot enough | Bloomery, India, Europe, Sheffield |
| Cast | A steady pour to the fill line, without spilling | China, coke furnace |
| Roll | Feed each pass through the rolls before it cools | Puddling, Bessemer and later |

- ◇ Iron is counted per era, and an item uses its own era's iron. A Han ploughshare is cast iron, which a bloomery can't make. The count on screen is the total, with the breakdown at the bench.
- ◇ Each era offers 2 to 4 different items. Any mix counts toward the unlock, repeats included.
- ◇ A spoiled piece goes back to the fire. It costs time, not iron.
- Each item shows its bonus before it is made, such as "Knife: Repair +15%". See [Tool bonuses](#tool-bonuses).
- ◇ The bench loads only when opened, so the menu stays quick.

## Tool bonuses

Every finished item makes one of six jobs more efficient. So the choice at the bench matters for more than the unlock, and earlier eras still help in later ones. The owner asked for the bonuses; the jobs, pairings and numbers are all ◇.

| Job | Covers | What a bonus does |
|---|---|---|
| Prepare | Roasting, breaking and sorting ore or scrap | Each action gets more ready |
| Load | Carrying and charging | Each trip carries more |
| Blast | Bellows, then the wheel, blowing engine, gas or power | Each action gives more air or power |
| Tap | Opening the furnace, running off slag and metal, drawing the bloom | Each action clears more |
| Shape | Hammering and pouring in the level, and shaping at the bench | Each action does more in the level; the piece stays workable longer at the bench |
| Repair | Mending anything that broke | The ring fills faster |

- **Amounts:** the first of an item adds 15% to its job, and each repeat adds 5%. A job stops at +100%. The game needs 66 items in all, so spreading them evenly brings most jobs close to that limit by the end.
- **Effect:** a job at +50% needs 1 ÷ 1.5 of the work, and at +100% half of it. A 4-second repair becomes 2 seconds.
- Bonuses are permanent, apply at once and work in every era, including ones already finished. Nothing has to be equipped, carried or replaced.
- They save effort but never do a task for the player. They don't change the iron from a run, how fast things wear, or how long the furnace itself takes.
- The bench lists the six totals. In a level, the prompt shows the one in use: "Pump the bellows · +15%". The bench calls them "game bonuses", so nobody takes them for history.
- An item's real use is told separately in its description, checked against sources like the rest.

| Era | Items and the job each improves |
|---|---|
| Bloomery | Knife: Repair. Sickle: Load. Spearhead: Tap. Nails: Blast |
| China | Ploughshare: Prepare. Hoe: Load. Pot: Repair |
| India | Steel cake: Shape. Blade: Prepare |
| Europe | Osmund: Shape. Nails: Blast. Horseshoe: Load |
| Coke furnace | Cooking pot: Repair. Engine cylinder: Blast. Cast rail: Load |
| Sheffield | Clock spring: Tap. Razor: Repair. File: Shape |
| Puddling | Bar: Tap. Chain: Shape. Rail: Load |
| Bessemer | Rail: Load. Ship plate: Repair |
| Open hearth | Beam: Tap. Bridge plate: Blast |
| Electric arc | Tool steel: Shape. Bearing: Blast. Stainless knife: Prepare |
| Basic oxygen | Coil: Blast. Car panel: Prepare |

Items of the same name from different eras, such as nails, count as different items. If an item is replaced when its level is built, its replacement takes over the job.

## Playing a level

**Arriving.** A short lore card with a Start button, taken from the page's existing step text, then the guide: one objective at a time, with a marker over the next station. The guide stops after the first finished run and can be replayed from settings.

**Moving.** Walk at eye height, about 1.65 m, over the page's own ground heights, with simple collision shapes for the furnace, walls and props.

| | Keyboard and mouse | Phone |
|---|---|---|
| Move | WASD or arrows | Left thumb stick |
| Look | Mouse | Drag on the right side |
| Act | E or click | Action button |
| Repair | Hold E or click | Hold the action button |
| Settings and pause | Esc | Menu button (phones have no Esc key) |

**Acting.** Look at a station within reach and a short prompt names the action. The player carries one thing at a time.

**On screen.** Iron count, current objective, the prompt, the repair ring, and warnings for stations in trouble. Nothing else.

**Finishing.** Completing the run banks the iron at once. ◇ A run that is left half done isn't saved, so runs should take about 5 minutes.

### Neglect and repair

- Each station has a condition that falls slowly in use and quickly when its task is overdue.
- It warns first, by look and by sound, then breaks and stops working.
- Holding the action fills a ring in about 4 seconds, or less with Repair bonuses. ◇ Letting go early makes it drain slowly instead of resetting.
- A breakdown costs time and can spoil the current run. It never takes banked iron.
- Every breakdown must be one that really happened to that kind of furnace.

### Day, night and settings

- ◇ A full day lasts about 6 minutes, with night the shortest part. Industrial interiors show it through windows and roof vents.
- Preview keeps its Day/Dusk/Night buttons and its Pause.
- Settings in Play: Labels, Sound, Replay guide, Back to menu. Reset progress is on the main menu and asks first.
- ◇ The game also pauses when its tab is hidden.

## Phones: forced landscape

This covers Play and the crafting bench. ◇ Preview and the menu keep working in either direction, as Preview does today.

- **Where the browser allows it** (Android): go fullscreen, then call `screen.orientation.lock('landscape')`. The lock normally needs fullscreen, and fullscreen needs a tap on that same page, so do both on the lore card's Start button, not on the menu's Play link. Sound and mouse capture need that tap too.
- **iPhone:** Safari has no orientation lock ([caniuse](https://caniuse.com/mdn-api_screenorientation_lock), [WebKit bug 257695](https://bugs.webkit.org/show_bug.cgi?id=257695)). ◇ When the phone is upright, draw the whole game turned 90°, so it is landscape however the phone is held, even with rotation lock on. Remove the turn once the browser itself is in landscape.
- The turn applies to the canvas and everything on top of it, and touch positions have to be mapped to match.
- Leave room for the notch and the home bar on every side.
- Test on a real iPhone and a real Android phone. An emulated viewport shows neither problem.

## The bloomery level (first)

A clearing about 12 m across. The preview was rebuilt for this on 2026-12-26: the stations are spread out with at least 1 m between them, and the ground height and the station positions are on `window.bloomery` (`groundH`, `SITES`).

| Task | Player does | If neglected |
|---|---|---|
| Prepare ore | Roast it at the hearth, break it on the stone | The furnace runs out of ore |
| Load | Carry charcoal and ore to the mouth in turn | The shaft cools and its wall cracks: patch it with clay |
| Blow | Pump the bellows in rhythm | The fire fades, and worn skins split: mend them |
| Tap slag | Pierce the clay plug when the slag is high | Slag rises and clogs the tuyère: clear it |
| Draw the bloom | Break the arch open, pull the bloom out with tongs | |
| Hammer | Strike it on the anvil stone while it glows | It goes cold and has to be reheated |

The bellows are a task because a bloomery had no outside power. From China on, water drives them, and the job becomes looking after the wheel, the sluice and the blast.

Much of this already moves in the page: the bag bellows, slag tapping, the bloom being drawn out and carried, the hammer swing, sparks and sounds. Play should drive those from the player's actions. The old plan, [interactive-mode.md](interactive-mode.md), has notes on hit-testing and shaping the bloom.

## Later levels

Candidates only. Items marked ✓ are named on a finished page of this site. **Check everything else against sources when its level is built**, and replace anything that can't be supported.

| # | Era | Fuel | Items | Breakdown to use |
|---|---|---|---|---|
| 1 | Bloomery | Charcoal | Knife, sickle, spearhead, nails | See above |
| 2 | China | Charcoal | Ploughshare ✓, hoe ✓, pot ✓ | Iron freezes in the furnace, as at Guxingzhen ✓ |
| 3 | India | Charcoal | Steel cake, blade | Crucible cracks |
| 4 | Europe | Charcoal | Osmund ✓, nails, horseshoe | Iron freezes; the bellows or wheel fail |
| 5 | Coke furnace | Coke | Cooking pot, engine cylinder, cast rail | The charge hangs in the shaft |
| 6 | Sheffield | Coke | Clock spring, razor, file | Crucible bursts |
| 7 | Puddling | Coal | Bar, chain, rail | The furnace lining burns through |
| 8 | Bessemer | None in the blow | Rail, ship plate | The converter's bottom wears out |
| 9 | Open hearth | Gas | Beam, bridge plate | Gas flow isn't reversed and the roof overheats |
| 10 | Electric arc | Electricity | Tool steel, bearing, stainless knife | An electrode snaps |
| 11 | Basic oxygen | None in the blow | Coil, car panel | The lance tip burns; the lining wears |

- Era *n* needs *n* of its items to unlock the next. ◇ Era 11 unlocks nothing, so its 11 items complete the tree.
- ◇ Iron per run grows with each era, so that later unlocks take longer but never feel like a grind. Aim for about 5 to 10 minutes for the first unlock and no more than about 25 for any later one. These limits must hold for a player with no useful bonuses; bonuses only make it quicker. Keep all amounts, bonuses included, in one file so they are easy to tune.
- Maps grow from the clearing, to a yard, to full industrial halls. Eras from 1709 on stay in interiors, as `CLAUDE.md` says.

## Saving

- One `localStorage` entry, `ironworks-save`, next to the existing `ironworks-sound`. The prefix matters because every GitHub Pages project of one account shares the same storage.
- Holds a version number, iron per era (by slug), how many of each item was made in each era, unlocked eras, and which guides are done.
- Work out tool bonuses from the item counts when the game loads, rather than saving them, so retuning reaches existing saves.
- Store unlocked eras outright, so changing the amounts later never locks someone out.
- If storage is blocked, the game still runs and says that progress won't be kept.
- Progress belongs to one browser on one device, and clearing site data erases it. Say so next to Reset progress.
- Opening a locked era's `?play` address shows what unlocks it and a link to Preview.
- Built files opened by double-click aren't supported for Play, because browsers don't reliably share storage between them.

## Speed

Measured on the owner's laptop (RTX 5050) on 2026-12-26: bloomery page before its rebuild, eye-level view, 758 × 935 window. The rebuilt page takes about the same time per frame.

| | Per frame |
|---|---|
| As it is | 13 ms (about 77 fps), about 200 draw calls, 890,000 triangles |
| Without grass | 11 ms |
| Shadows not redrawn | 8.9 ms |
| Nothing in the scene | 7.6 ms |

So LOD alone isn't enough. In order of value:

1. Redraw shadows a few times a second instead of every frame.
2. Thin out grass with distance, and drop it beyond that.
3. Use simpler trees and props further away, and flat cards for the farthest trees.
4. Skip what is inside the furnace unless the cross-section is open.
5. Set quality from the measured frame time: resolution, antialiasing, glow and shadow size. Phones start at the lowest setting.

Target 60 fps on that laptop at full screen, and 30 fps or better on a mid-range phone.

## For the previews built before this starts

Eight previews come first. Laying them out with walking in mind avoids rebuilding them later:

- model at real size in metres, with the floor or ground height available as a function;
- leave walkable gaps of at least 1 m between stations, and put nothing essential out of reach;
- keep moving parts (wheel, crane, ladle, converter) driven by state variables, not fixed timelines;
- finish the sides facing away from the Preview cameras well enough to be seen from the floor.

Don't build any game code early.

## For the builder

- **Shared code** goes in `shared/`: player movement and touch controls, tasks and wear, tool bonuses, the on-screen display, settings, saving, and quality levels. `loop.js`, `ui.js`, `camera.js` and `tod.js` assume the slideshow (orbit camera, side panel, view offset), so Play needs its own way in, and Preview must behave exactly as before.
- **Esc and the mouse:** the browser releases a captured mouse on Esc and may not pass the key press on. Open settings when the capture ends, and expect a short delay before the mouse can be captured again.
- **Day cycle:** `createTOD` eases between two named presets. A running cycle needs the sun to set and the moon to rise separately, or the light swings across the ground.
- **Sound:** keep using `Math.random` for it, never the page's seeded `rand`.

## Build order

1. **One full loop:** the menu tree, saving, the crafting bench, tool bonuses and the bloomery level, on computers and phones. Stop there so the owner can play it and judge whether it is fun.
2. **China, then Europe,** which already have moving parts to build on.
3. **The other eras in date order,** one at a time.

## Checks for phase 1

- A new player can go from the first visit to unlocking China without outside help.
- Ignoring each bloomery task leads to its warning, its breakdown and a working repair.
- Each bloomery item visibly speeds up its job by the amount shown, on the next run and after a reload. Repeats add less, and no job passes +100%.
- Progress survives a reload. Reset clears it. Blocked storage doesn't break the game.
- Esc pauses everything, including wear and the day cycle.
- Held upright, a real iPhone and a real Android phone both show the game in landscape, with touches landing where they should.
- Speed targets are met.
- Every Preview looks and works as before, including labels, the cross-section and the layout on phones.
- `npm run build` still gives one file per page, and the built copy plays the same.
