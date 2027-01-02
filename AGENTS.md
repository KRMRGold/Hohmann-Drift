# AGENTS.md

One doc for design, architecture, and workflow, so sessions stay consistent. Keep it lean — update it when a rule changes, don't grow it for its own sake. No corpo scaffolding, no docs folder.

## The game

- **Drift with teeth.** Drift into a turn and continue it into a spin, out the other side, still moving. Speed Racer movement, Redline energy, heavier Rocket League-ish handling.
- The car is a platforming character: jump, drift, spin, barrel roll, front/back flip. How moves are done is the game.
- Playground first (BeamNG-style bowl, lots to test movement on), puzzly trials later if the movement earns it. Garage with omni-treadmill + TV arena feed is the test rig and eventual car picker.
- Two cars: Muscle (main, long nose) and The Bean. Hovercars are a later idea.

## Inspiration / later ideas

Design inspo only — original archetypes with similar features, not the actual characters or IP. Keep this list lean; it's a mood board, not a spec.

- **Racer archetypes:** a calm green-haired immortal type (long straight hair, amber eyes, white/black-and-gold bodysuits, restraint-suit straps); a red-haired mech pilot (spiky magenta hair, headband, crimson pilot suit with armor plating — she drives a mech, so a mech-scale vehicle); a tall blonde motorsport racer (high ponytail, bang over one eye, star earrings, white racing suit, mint-teal jacket tied at the waist with a star graphic, baggy white pants, chunky boots, café-racer bike); a biker type on an actual bike; a spearman gag racer who just goes straight and dies; a Redline-type guy who is basically just a car himself; a Neco-Arc-type chibi cat mascot (tiny, smug, meme energy — gag racer in an oversized car).
- **Silly vehicles:** a house with wheels (carnival-phantasm energy), a carnival ride as a car, the mech, the bike. Joke vehicles still have to drift properly — that's the joke working.
- **Spaceship garage / race start:** the omni-treadmill garage sits in a ship floating above the planet. Race start idea: racers line up facing the closed ramp door, countdown lights run red→green as the door opens, on green everyone drives out of the ship and falls toward the planet and the track below.

## Design rules

- **Tools first.** Inspector sliders for everything feel-related; the driver tweaks and hands back JSON. Handed-back values become defaults (they're "feeling things out," not locked). If a slider gets maxed, raise the range past it and check internal caps aren't clipping the value.
- Every slider gets a plain one-line description under it, a ↺ reset, and a ∿ curve where a curve makes sense (slider = base value, curve = multiplier by condition; flat 1× = slider alone).
- No preset buttons. **Make default** + named **Setups** are the player's own saves. Copy JSON and Download JSON are separate buttons.
- Nothing important hidden: controls labeled, active states highlighted, segmented choices side by side instead of dropdowns. Collapsible inspector sections are fine (it's a dense panel).
- Overturned does not auto-reset; R flips upright. Balanced-vertical tips back onto its wheels instead of soft-locking.
- Camera: spring chase, closer/lower Forza framing, pitch is a slider + curve and must not tilt down when moving, must follow turns, no push/pull pumping on speed or turns. C cycles chase / hood / cockpit / bumper. Garage camera is detached and fixed-orbit — it watches the treadmill, it is not attached to the car.
- Test in Chrome, not Brave (web car stuff ran terribly in Brave in testing). Default speed unit is mph.

## Architecture

- One file: `src/main.ts` (+ `src/style.css`, `index.html`). TypeScript + Vite + Three.js. No physics engine — custom arcade controller where velocity, facing, grip, and rotation are separate dials. Keep it one file until splitting actually hurts.
- **Fixed 240 Hz physics timestep + render interpolation.** Physics must be identical in first and third person and independent of frame rate. Never step physics per rendered frame with variable dt, and never draw the raw physics pose: rAF jitter makes tick count per frame alternate, which reads as dragging/shaking. Mesh, camera and effects read the interpolated render pose (prev tick → current tick by accumulator remainder); physics state stays exact. Tick must be at/above display refresh. **Confirmed cause of the 2027-01-02 car jitter (verified fixed in play): 165 Hz display vs 120 Hz tick — interpolation alpha sawtoothed, beating at |165−120| = 15 Hz, car surging back-forward while driving; it only appeared once interpolation was added, because before that car+camera shared one (wrong) clock.** Fix that worked: 240 Hz tick + camera spring stepped in the tick and interpolated with the same alpha + frame dt from the rAF timestamp. Don't lower the tick below refresh or move camera smoothing back to frame domain. The camera spring also steps in the tick and interpolates — frame-domain camera vs tick-domain car is the same beat. Frame dt comes from the rAF timestamp, not performance.now() in the callback. Shadow map re-renders every frame with a texel-snapped follow (consistent frame cost; snap-spike frames drop at high refresh). HUD DOM writes throttled to ~15 Hz. F9 debug overlay shows frame ms avg/p95/max, ticks/frame, alpha, draw calls.
- **Slope limit:** past ~45–62° ground stops being drivable and becomes a slide — engine/grip fade, momentum untouched. Steep landings slide down instead of sticking or counting as overturned. Depenetration pushes out of cliff faces (ramp backs) instead of embedding or teleporting up.
- **Quarter-pipe bowl wall:** circular-arc transition tangent to the floor + vert section + coping lip. Momentum rotates up the arc; fast launches and lands back in, slow rolls back down fakie. Not a steep hill.
- **Angle-control drift:** once sideways, A/D controls drift angle (steer in adds angle with a soft cap, counter holds/widens, keep countering flicks to the opposite drift, past the cap breaks into the spin). W sustains, lifting straightens. Shift+A/D in the air spins flat at ground rate; A/D alone is gentle.
- Air leveling + landing forgiveness: gentle wheels-down magnetism, pitch strongest, off while flip/roll keys are held, no rescue roof-down. Completed rotations land upright — angle wrap must handle negative rotations (bare JS `%` keeps the sign and broke this once).
- Roads are splines: control points in code → banked ribbon mesh + collision from samples. New tracks are new point lists, not new systems. Collision is a surface query layered over the bowl heightfield (highest road level at/just below the car), so driving under the spiral stays on the floor and falling onto a loop lands on that loop. Spline smoothness: `curve.arcLengthDivisions` must be fine (6000, not the THREE default 200 — coarse arc-length mapping made sample spacing lurch, which read as road jitter), samples every 1 unit, banking curvature over a ±7-unit baseline smoothed ±14 units, deck normals from the banked sample normal (computeVertexNormals facets segment to segment and shimmers).
- **Garage ghost = same state, not a re-simulation.** The TV arena car copies the treadmill car's velocity/yaw/pitch/roll verbatim and advances by the exact per-substep displacement. Any lag (integration, camera yaw smoothing, half-rate feed) reads as "doesn't match." TV camera anchors to ghost ground and follows only part of jump height, or the jump is invisible in frame.
- Persistence is localStorage: saved default, Setups, car pick + per-car shape, graphics, section fold state. When defaults change, bump the default storage key version so the game actually starts at the new defaults (Setups untouched). New sliders must flow into Make default / Setups / Export, and old saves pick them up at their defaults.
- Cheap FPS wins only (render scale, shadow budget, no per-frame allocation). No big optimization pass yet.

## Workflow

- **Fast lane for tuning and fixes; MetaModules for big systems.** Slider tweaks, handback defaults, and bug fixes go straight through the tweak → ship → playtest loop — no ceremony. For a big new system (trials, hovercars, track editor, multiplayer if ever), use the MetaModules adapter and write a milestone spec first, with acceptance criteria as garage-station-style tests. Workflow: https://github.com/KRMRGold/MetaModules/blob/main/workflows/Development-State-Machine-Workflow.md
- Direct commits to `main`, no PRs. Every push to main auto-deploys GitHub Pages: https://krmrgold.github.io/Hohmann-Drift/
- Bump the version in `package.json` every push. Update README controls/features in the same push when they change — docs drift is a recurring miss.
- Verify before calling it done: `npm run build` clean, then drive it headless (real key events) and screenshot the actual game. Test at handed-back settings, especially maxed ones — bugs hide there, not at defaults. Say plainly what still needs hands-on playtesting.
- Direction/sign bugs are a class here (Q/E roll, cockpit wheel, landing wrap): verify left is left and a completed rotation counts as upright, visually, not just in numbers.
- No license chosen yet — don't add one without the owner picking.
