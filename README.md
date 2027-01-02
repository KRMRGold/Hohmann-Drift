# hohmanndrift

A car game about not stopping the drift. Drift into a turn and keep going — into a spin, out the other side, still moving. Heavy car, redline energy.

Right now it's a movement prototype: two cars to pick from — Muscle, and Friend car (a friend's shape: no nose, short, narrow, tall, cabin all the way back, big wheels; pick in the garage or the Car shape section, sliders still tweak after and each car remembers how you left it) — detailed now — glass, arches, lights, mirrors, interior; chase cam sits closer and lower so it fills the frame, Forza-style), a big white-tiled bowl arena under a sky with a movable sun (Sky section: direction + height sliders, low sun = sunset with long shadows) with quarter-pipe walls — circular-arc transition tangent to the floor, vert section, coping lip (Transition + Vert sliders in Arena) — ride up, launch off the coping, land back in; too slow and you roll back down fakie, working ramps, a pond you can skip across at speed (slow = you sink), cones and blocks you can actually hit and send flying, tire smoke and wind lines, and now roads: a spline-built spiral tower on the west side you drift up (entry ramp off the floor heading west), with elevated tight S-turns descending back down — banked into the turns, low guardrails you can jump, falling off just lands you in the bowl, and a panel of sliders, car shape included — nose length first. The sliders are the point — tweak how it feels, hit Copy JSON, paste it back (or Download JSON for a file). Every slider has a plain description under it and a ↺ reset, and most driving settings have a ∿ curve graph (acceleration vs speed, steering vs speed, jump hang time, camera vs speed...) where the curve multiplies the slider.

## Play it

https://krmrgold.github.io/Hohmann-Drift/ — Chrome, not Brave (it ran badly in Brave on my machine, fine in Chrome).

## Run it locally

```
npm install
npm run dev
```


## Controls

- WASD / arrows — drive
- Shift — handbrake / drift. Once sideways, A/D controls the drift angle: steer into the slide to add angle, counter-steer to hold it and widen the line, keep countering to flick into the opposite drift. Holding W feeds the angle so the drift sustains; lift off and grip catches and straightens the car. Keep steering into a big drift and it breaks through past sideways into the spin. Let go of Shift to catch grip facing the new way. (Drift angle control + Drift sustain sliders dial it; angle control 0 = the old just-rotates model.) In the air, Shift + A/D spins flat just as fast; A/D alone turns gently
- Space — jump
- Q / E — barrel roll left / right in the air
- R / F — front flip / backflip in the air
- R — flip back upright when overturned (landing on the roof doesn't auto-reset)
- T — reset
- C — camera view: chase / hood / cockpit (dash, wheel and nose in frame, rolls with the car) / bumper
- U — mph / km/h (or click the speedometer)
- G — garage: omni-treadmill test pad, car stays centered and the ground scrolls under it. Car picker up top (Muscle / Friend car). Stations (1-4 or buttons): Drift (constant speed held for you, target angle + hold timer — just get the drift right), Jump / flip (air time, peak, rotation, landing readouts), Spin (count full handbrake spins), Water skip (held speed vs the skip threshold). W/S sets the held speed, sliders stay live, G again puts you back where you were in the bowl. The garage camera is detached — it watches the car on the treadmill from a fixed orbit (drag to swing it around, wheel zooms, C or the panel buttons pick 3/4 / Side / Front / Back — Back sits behind the car looking forward, still fixed), and the big TV wall behind the pad shows the same car driving the real arena, like the treadmill is controlling it in some weird VR rig (TV feed toggle in the garage panel)
- Tab — hide the sliders. Panel sections (Setups, Car shape, Driving, Arena, Roads, Camera, Sky, Graphics) fold away with their ▾ arrows and remember how you left them

No presets — make your own. **Make default** saves the current sliders and curves as your default (↺ on a slider and Reset all come back to it, and the game starts there on reload). **Setups** are named saves of the whole feel, like themes: dial something in, name it, save it, load it back later. Both live in your browser's local storage and ride along in the copied/downloaded JSON.

FPS rough? The Graphics section has a render scale slider (lower = more FPS) and a shadows toggle. The Arena section has sliders for bowl size, wall height/steepness, ramp height, and water skip speed — the bowl rebuilds live, and taller ramps get a longer run so the lip stays driveable. The Roads section has road width, banking amount, and guardrails on/off; the road is a spline through control points in code, so new tracks are new point lists, not new systems. Airborne, the car gently levels itself wheels-down — strongest nose/tail-first, so landing on the front or back tips back onto the wheels instead of overturning. It turns off while you hold a flip/roll key and won't rescue a roof landing. The Air leveling and Landing forgiveness sliders dial it (0 = raw). Steep ground works like it does in other games: past about 45° the tires stop gripping and the wall becomes a slide — momentum still carries you up and off the lip, but you can't park on it, and landing on it slides you back down instead of sticking. Hit the pond fast and shallow and you skip across in hops; arrive slow or fall in steep and you sink and crawl (Water skip speed slider sets the threshold). Cones fly, big blocks shove and tip and scrub your speed; T puts everything home. The garage (G) is where features get tested one at a time on the omni-treadmill — drift first, since that's the game — watched from a detached orbit camera, with the arena feed on the TV wall behind the pad. Physics runs on a fixed 120 steps/sec clock, so first person and chase drive identically — frame rate doesn't change the car. Stuck overturned or clipped into geometry? R flips you upright (even if you're wedged on the spiral), T resets to spawn, and falling out of the world puts you back automatically. Later, if the movement earns it: hovercars, some puzzly trials.

Most of the code was generated by AI — I come up with the ideas, steer the design, test things, and keep pushing until they feel right.
