# MASTER PROMPT — Replace the Archery Upload Game with a Football (Soccer) File-Upload Game

You are replacing the interactive game inside the File Upload tab's dropzone. The archery game (`src/components/dashboard/archer-game.ts` and everything that supports it) is removed and replaced by a **football pitch** game. Read `index.html` (working, tested prototype: copy its mechanics, poses, layout, copy and states) and `test_football.py` (behavior spec). `check_no_archery.sh` is the zero-traces gate. Everything else in the upload tab stays exactly as it is.

## 0. STRICT RULES
1. **Do not affect anything that currently works.** Untouched: Phase 5 conversion pipeline, split editor, preview modal, metadata step, Git push modal, Post Management, Settings tab, theming system, every other page, `/api/*` endpoints, storage keys. Dev-only boundary stays (`command === 'dev'`); production `dist/` must contain none of it.
2. **Zero traces of archery**, in the rendered screen AND in the code base: no files, folders, identifiers, CSS classes, ids, comments, test names, docs, copy, aria text, events, window hooks, types, assets or config entries mentioning archers, archery, bows, arrows-as-projectiles, quivers, slingshots, boards-to-hit, "HIT TO UPLOAD". Only the football game exists. Run `check_no_archery.sh` from the repo root: it must print `CLEAN`. (Keyboard key names like `ArrowLeft` are not archery.)
3. Preserve colours, fonts, tokens and branding. `design/DESIGN*.md` diff empty. No hex literals, only the existing `read.*` / `chrome.*` / `--read-*` tokens; every pitch colour is derived by mixing those tokens (see §6). Keep the TUI vs Standard split. Free, offline, no new dependency, Canvas 2D only.
4. Report honestly what you verified by running and what you could not.

## 1. Step 0 — Audit and rename plan (before coding)
List every archery-related file, symbol, id, class, event, test, doc and string (use `rg -i "archer|archery|arrow|bow|quiver|slingshot"`). Present the rename/delete table, then execute it:
- `archer-game.ts` -> `football-game.ts` (rewrite; do not keep archery logic "just in case").
- `tests/archer-game.test.ts` -> `tests/football-game.test.ts` (rewrite for the new mechanics).
- DOM: `#file-dropzone` stays; canvas `#stage` -> `#pitch`; `#archer-live-announcer` -> `#football-live-announcer`; `#file-dropzone-description` updated.
- Global/test hook `window.__archer` -> `window.__football` (only exposed in dev/test builds).
- Event `archer:link-hit` (if the bulk-import prompt was implemented) -> `football:import-goal`.
- Delete `docs/archer-scenery/` and any other archery prompts/docs from the repo; update `docs/FILE_UPLOAD_TAB_REPORT.md` section 3.3 and the architecture summary (the dropzone is now the football pitch; keyboard table replaced by §3 below).
- `.pomegranate`, `public/`, CSS and Tailwind safelists: remove archery leftovers.
Pre-existing user-visible behaviours that disappear on purpose: pointer drag-to-aim shooting and the 28px invisible drag zone around the box (the zone is now exactly the box). Everything else about the dropzone remains: click-to-focus, Enter and Ctrl+O open the picker, native file drag-and-drop, the "Open file" toolbar button.

## 2. The game (match the prototype)
Side-view pitch drawn on one Canvas inside `#file-dropzone` (same height/clamp as today, same dashed border, same `overflow:hidden`). Everything, player, ball, particles, net movement, stays strictly inside the box.
- **Environment**: stands with a low-contrast crowd band and floodlight pylons, an advertising-board strip, a mown-stripe turf band with pitch markings (halfway line, centre circle, penalty areas and spots), corner flags, and two goals with netting and a sign: **left goal = IMPORT, right goal = UPLOAD**.
- **Player**: stick-figure line art in the same stroke language, wearing a shirt (accent colour) and shorts, boots. Starts **in the middle of the pitch** (centre circle) facing right with the ball just in front of his feet.
- **Ball**: rolls with friction, bounces with restitution, spins, casts a shadow, never leaves the box (ceiling and end walls bounce; goal netting absorbs).
- **Goals**: ball crossing the goal line below the crossbar = **goal**. Crossbar and roof netting deflect. After a goal the ball respawns at the centre after 1.5 s, net ripples, confetti and crowd cheer (static under reduced motion).
  - **Right goal -> opens the native file picker immediately** (the same synchronous-click + 600 ms blur-fallback + "Choose file / click anywhere" recovery rules as today; a goal while the fallback is armed re-attempts with the fresh key press).
  - **Left goal -> dispatches `football:import-goal`**; the bulk-import UI listens (pulse and focus the link field; if it already holds a URL, submit). If bulk import is not implemented yet, the left goal still scores, shows "bulk import is not available yet" and does nothing else; never leave it dead silently.

## 3. Controls (only while the pitch has focus; Alt/Ctrl/Meta combos are never swallowed; arrows and Space `preventDefault` only then)
| Input | Action |
|---|---|
| Left / Right | Run (turns him to face that way immediately) |
| Up | Jump (tap = hop, hold = full jump; apex clamped so the crown stays inside the box) |
| Down | Slide tackle along the grass (~1.9 body heights, ease-out), then stands up; a ball in front of the slide is knocked forward |
| Space **tap** (< 0.18 s) | **Ground pass**: ball hit flat along the grass in the direction he faces (no loft) |
| Space **hold** | Wind-up pose with a power bar over his head. Release kicks a **lofted** ball: launch angle 14° -> 57° and speed 0.92W -> 1.22W (W = box width) scaled by hold time 0.18 s -> 1.05 s. Auto-release at 1.3 s (keeps goals inside the browser's click-activation window for the picker) |
| **Shift + Up** | **Aerial skill**: rainbow flick if the ball is at his feet (ball flicked up over his head); **bicycle (overhead) kick** if the ball is in the air in front of him (he leaps, rotates onto his back, strikes the ball forward and fast, lands and gets up); otherwise a **trick flip** |
| **Shift + Right** | **Step-over and burst**: he turns right, two alternating step-overs around the ball with a body feint, then accelerates away to the right with the ball under control (about 100 px of travel at S=1 beyond the feint, ball carried 22S ahead and released rolling) |
| **Shift + Left** | **Roulette (Marseille turn)**: he turns left and pirouettes a full 360° over the ball, dragging it round his body with the sole (the figure narrows to edge-on mid-spin via x-scale cos(yaw), arms out), drifting about 40S to the left, and finishes facing left with the ball rolling on |
| **Shift + Down** | **Cruyff turn**: a fake kick, then the foot drags the ball behind the standing leg while he turns 180°; he finishes facing the opposite direction with the ball in front of him and jogs off. It is not a slide (plain Down is the slide) |
| Enter | Open the file picker directly (unchanged) |
Skills with a direction key set his facing at once. The three ground skills (Shift + Right/Left/Down) carry the ball if it is within 44S of him at the start (scripted position, goal detection suspended, ball clamped short of the goal lines so a carried ball can never be pushed into a net), and release it with momentum at the end; with no ball near they still play as feints. Skills need him grounded and not sliding or charging, and lock input until they end; a still-held arrow resumes running afterwards. Shift is no longer a sprint modifier (do not implement sprint). Kicks only connect when the ball is within reach of his feet/body; otherwise it is a whiff (status text says so). Walking into the ball dribbles it ahead; a ball rolling into a standing player is trapped at his feet. Input is ignored while a skill or slide is playing. Space and the jump key also work in the air where the prototype allows it.
- Blur, tab hide and window blur release all keys and cancel any charge. Esc is not used.

## 4. Physics and animation spec (constants from the prototype; scale distances by S = clamp(H/145, .8, 1.4))
Fixed 1/120 s steps. Ball gravity GB = 2.7W; ground roll deceleration 0.55W/s; bounce restitution .52 (rest below 70S px/s); air drag 12%/s. Run 104S px/s, walk 70S, accel 1200S, decel 1500S. Jump airtime .62 s, apex .78 body heights (capped), landing crouch 140 ms. Slide 0.6 s. Kick swing 0.22 s with strike at 42% of the swing. Skills: rainbow .7 s (strike .34), bicycle 1.1 s (strike .44), flip .9 s, step-over .85 s, roulette .9 s (yaw 360° over t .12-.74), Cruyff .8 s (fake to .3, drag/turn .3-.65, jog-off after). Ground-skill velocity: step-over 40->105S px/s, roulette 80S sin(pi t), Cruyff 0 until .55 then 46S in the new direction. Poses are pure functions of (state, u in 0..1) built from a hip-centred rig (thigh/knee and shoulder/elbow angles, whole-body rotation about the hip, hip height); far limbs drawn at 72% opacity. Apex of any ball launch is capped so the ball stays inside the box. See `poseKick/poseSlide/poseRainbow/poseBicycle/poseFlip/poseStepover/poseRoulette/poseCruyff` in the prototype; port them, then **look at your own pose screenshots** (the prototype exposes `__football.freeze(true)` and `__football.pose(kind, u)` for exactly this) and fix anything that looks stiff or broken.

## 5. Touch and small screens
Keyboard is not available on phones, so on `(pointer: coarse)` show a compact on-screen pad under the pitch (Left, Right, Slide, Jump, Kick; Kick supports hold-to-loft) driving the same input functions. A Skill button is optional. The toolbar "Open file" button and the link field remain the primary mobile path. Hit targets >= 48px. No horizontal scroll at 320/390/768/1280.

## 6. Theming
All colours derive from tokens with a 1x1-canvas parser (as in the prototype): turf stripes = mix(panel, line, .22/.36), markings = mix(line, ink, .55), stands = mix(panel, line, .10), crowd = mix(line, ink, .25) at low alpha, ad boards = mix(panel, fill, .30), nets = mix(ink, line, .45), shirt = `fill`, ball = `ink`/`deep`. Re-derive on the existing theme-change event. The pitch will look theme-tinted, not literal green, because the brand rule forbids new colours; if the product already has a green/success token you may use it for the turf, otherwise do not add one. Verify all 7 themes (dark and light variants if they exist).

## 7. Accessibility
Zone keeps `role="button"`, `tabindex=0`, visible focus ring, `aria-keyshortcuts`, an `aria-label` describing the controls (see prototype), polite live announcer (`#football-live-announcer`) for goals, skills and queued files. Everything remains operable without the game (Enter, Ctrl+O, the toolbar button, the link field). `prefers-reduced-motion`: no confetti, no net ripple, no crowd movement, no ball-fade, no idle bob; mechanics unchanged.

## 8. Performance and cleanup
60 fps at 1280 and on a mid phone; no per-frame allocations in hot paths beyond the prototype's; one rAF loop; DPR capped at 2. On unmount: cancel rAF, disconnect ResizeObserver, remove all listeners, clear key state.

## 9. Tests and Definition of Done
- Rewrite `tests/football-game.test.ts` (unit/logic: ball physics, goal detection, kick loft vs hold time monotonic, apex caps, bounds) and port `test_football.py` to Playwright against the real dashboard: no console errors; no archery traces in DOM/source/globals; starts centred; walk bounds; jump and slide stay inside the box; tap = ground pass in facing direction; hold loft monotonic; right goal opens the file chooser; left goal fires `football:import-goal` and focuses the link field; all six skills (Shift+Up aerial: rainbow, bicycle, flip; Shift+Right step-over; Shift+Left roulette incl. the edge-on narrowing and the carried ball; Shift+Down Cruyff incl. facing flip, and that it does not slide); ground skills also play without a ball; ball never leaves the box; arrows/Space do not scroll the page while focused; touch pad kicks; reduced motion; no horizontal overflow at 390; screenshots of all themes at 1280 and 390.
- Existing gates still green: `bun run test` (whole suite), `bun run test tests/file-upload-restructure.test.ts tests/conversion.test.ts`, `bun run astro check`, production build with no dashboard code.
- `./check_no_archery.sh` prints CLEAN (also against `dist/`).
- Diff review: changes limited to the dropzone/game files, their tests and docs; nothing else.
- Report: audit table, files deleted/renamed/added, test output, pose screenshots, anything unverified.
