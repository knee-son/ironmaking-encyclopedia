# Plan: interactive mode (point, click, act on the scene)

Status: **superseded** on 2026-12-26 by [game-mode.md](game-mode.md). Never started. Kept for its notes on hit-testing and shaping the bloom; its open questions no longer apply.

## Goal

Let the reader act on the reconstruction directly, not only read it. The first example: tap the bloom in the bloomery and it gets hammered (a hammer strike, a spark/shower, the bloom deforms and the sound plays). Other examples to consider later: tap a tuyère to see the blast, tap the charge to add ore or charcoal, tap the furnace to tap the slag.

## Where things stand today

- Interaction is limited to labels (`shared/labels.js`, `onPick` calls `ui.showPart(k)`) and stage steps / keys (`shared/ui.js`).
- Nothing raycasts into the 3D meshes. `labels.js` has a `THREE.Raycaster` only for occlusion checks.
- `stage.js` owns the renderer and the OrbitControls. A click on the canvas currently only drives the camera.
- Sound is already event-driven: `shared/audio.js` takes `sources(au)` with `place`, `burst`, `tone`, `crackle`, etc., so a hammer blow can reuse that machinery.

## Proposed design

1. **Pick layer** (`shared/pick.js`, new). A `createPicker({ camera, canvas, targets, onHit })` that:
   - on `pointerdown`/`pointerup` with a small movement threshold (so an orbit drag does not count as a tap), raycasts against a list of tagged targets;
   - returns `{ key, point, normal, object }` for the hit;
   - works with the cross-section: ignore hits on geometry clipped by `cutPlane` (raycast with the same plane, or skip hits where `point.z > cz`).
   - Touch: treat a tap as a click (the threshold handles it); no hover on touch.
2. **Interactive targets per page.** Each page's `main.js` registers named targets, e.g. `{ key: 'bloom', mesh: bloomMesh, hint: 'Tap to hammer', action: hammerBloom }`. Keep this list next to `PARTS`.
3. **Actions** (`shared/actions.js`, new, or inside each page). An action gets the hit point and runs a short timed effect with a state machine: `idle → busy → idle`, with a cooldown so it cannot be spammed. Examples:
   - hammer: squash/ripple the bloom's vertices toward the hit point over ~0.3 s (a vertex displacement, not a re-meshed model), spawn a spark burst at `point`, play a `strike` sound through `au.place` on the `work` bus;
   - the bloom's shape changes gradually with each blow (keep a `workCount` per bloom), so repeated hammering visibly shapes it.
4. **Discoverability.** Hovering (mouse) shows the cursor as a pointer and a small "Tap to hammer" tag at the hit point. A one-time hint appears in `#hint`. Targets must also be listed in the panel text ("Tap the bloom").
5. **Persistence.** Action state (how many blows, the bloom's shape) is per session. Nothing is saved to `localStorage`, to keep the page's visuals reproducible on reload, as with the existing seeded `rand`.

## Constraints (from CLAUDE.md)

- Shared code goes in `shared/`. Changes there affect every built page, so re-check the bloomery, China page and any other built page after editing `shared/`.
- Use `au.ran` / `Math.random` for sound choice, never the seeded `rand`, so the visuals do not change.
- Keep the page order in `main.js`: the picker must be created after the meshes it targets exist, and before `ui.start()`.
- Audio starts only after a real click, which the tap satisfies.
- three.js r187: use `THREE.Timer`, not `THREE.Clock`. Give each differently patched material its own `key`.
- Interior pages (industrial era) use the same pick layer; the actions there are the same kind (crane, ladle, tap hole, etc.).

## Steps (suggested order)

1. `shared/pick.js` with tap detection and the cross-section filter. Verify on the bloomery: a tap on the bloom logs the hit, a drag orbits and logs nothing.
2. Register the bloom as a target, add a visible hover hint.
3. Hammer action on the bloom: vertex deformation, spark burst, strike sound. Check the sound level (RMS about 0.04–0.09, no clipping) with an `AnalyserNode` on `window.bloomery.AUD.out`.
4. Check cooldown, repeated taps, touch input, and the cross-section on/off (a tap on a clipped-away part must not hit).
5. Decide whether the China page gets a target (its bellows or tuyère) before generalising further.
6. Only after 1–5 work: a second action type, and the interior pages.

## Open questions for the user

- Should the hammer's effect be permanent for the session (the bloom keeps its new shape), or reset when the page reloads or the stage changes?
- Should interaction be on by default, or behind a toggle in the view-options menu (e.g. "Interact")? A toggle would keep the reconstruction's normal view unchanged for readers who only scroll the steps.
- Is a visible "sparks" effect and a hammer sound enough for the first action, or should it also show a count of blows?

## Verification when implemented

- `node --check` on the changed files.
- `npm run dev`, then in the built-in browser: tap the bloom, confirm the hit and the deformation, drag to orbit without triggering, toggle cross-section and confirm clipped parts are ignored.
- Sound check with the analyser as above.
- `npm run build` and load `dist/08800-bloomery/index.html` via `encyclopedia-dist` to confirm it still works in the single-file build.
