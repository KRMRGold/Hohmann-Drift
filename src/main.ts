import * as THREE from "three";
import "./style.css";

// hohmanndrift v0.16.0 — movement prototype + garage test mode (G):
// detached observer camera watching the treadmill, TV wall showing the
// same car driving the real arena (weird-VR rig).
// The whole point: drift into a turn and keep going, into a spin, out the
// other side still moving. Velocity, facing, grip and rotation are separate
// dials on purpose — real tire physics fights that move, so we fake it.

type Tuning = {
  engine: number; accel: number; topSpeed: number; grip: number; driftGrip: number;
  steer: number; driftTurn: number; spin: number;
  driftAngleControl: number; driftSustain: number; jump: number;
  airSpin: number; airTurn: number; airLevel: number; landingForgive: number; weight: number; camDist: number; camHeight: number; fovKick: number;
  camSpeedZoom: number; camMinDist: number; camSpinPull: number; camSmooth: number;
  camSpring: number; camDamping: number; camLookahead: number; camPitch: number;
  nose: number; bodyLength: number; bodyWidth: number; bodyHeight: number;
  cabinPos: number; cabinSize: number; wheelSize: number;
  arenaSize: number; transition: number; vert: number; rampHeight: number;
  waterSkip: number; smoke: number; windLines: number;
  sunAzimuth: number; sunElevation: number;
  roadWidth: number; roadBank: number; guardrails: number;
};
// Camera defaults stay near-fixed: speed/spin pullback is a slow drift of
// a unit or so, not a pump on every throttle or steering input.
const CAM = {
  camSpeedZoom: 1, camMinDist: 5.5, camSpinPull: 1, camSmooth: 1,
  // Spring chase: stiffness is the spring constant (omega = sqrt of it),
  // damping 1 = critically damped (fastest settle, no overshoot).
  camSpring: 45, camDamping: 1, camLookahead: 0, camPitch: 12,
};

// Alex's handback 2027-01-01 — still feeling it out, not locked. These are
// the starting defaults until Alex hits "Make default", which saves their
// own sliders + curves in localStorage; ↺ and Reset all return to that.
const DEFAULTS: Tuning = {
  engine: 73, accel: 1, topSpeed: 180, grip: 2.5, driftGrip: 0.2,
  steer: 2.05, driftTurn: 3.5, spin: 3.2,
  // Angle-control drift: once sideways A/D sets the angle, throttle
  // sustains it. Both 1 = the model as designed; angle control 0 = old.
  driftAngleControl: 1.25, driftSustain: 0.8, jump: 16,
  airSpin: 8.5, airTurn: 1, airLevel: 3, landingForgive: 2, weight: 4, camDist: 8.5, camHeight: 4.2, fovKick: 0,
  ...CAM,
  nose: 2.6, bodyLength: 4.95, bodyWidth: 3.55, bodyHeight: 2,
  cabinPos: 0.45, cabinSize: 1.3, wheelSize: 1.3,
  // Bowl arena: flat radius, lip height, steepness (wall run = height /
  // steepness), ramp lip height. Arena sliders rebuild the bowl live.
  // Alex maxed arena/wall/ramp again 2027-01-01 at 480/70/20, gentler
  // steepness 0.65, plus engine 73 / top speed 120 (maxed) / grip 2.5 /
  // drift grip 0.2 — defaults now, ranges + internal caps raised past.
  arenaSize: 680, transition: 78, vert: 22, rampHeight: 20,
  // Water skip threshold (units/s, ~108 km/h), tire smoke, wind lines.
  waterSkip: 60, smoke: 1.6, windLines: 1.4,
  // Movable sun, game-engine style: compass direction + height in the sky.
  sunAzimuth: 182, sunElevation: 25,
  // Spline road: width, auto-banking amount into turns, low guardrails.
  roadWidth: 51.5, roadBank: 0.6, guardrails: 1,
};
const tune: Tuning = { ...DEFAULTS };

// --- cars ------------------------------------------------------------------
// Two cars to pick from, in the garage panel and the Car shape section.
// A car is just a shape: picking one applies its shape sliders, and the
// sliders still tweak freely after. The pick is remembered, and so is
// each car's shape as you left it — switch away and back and your
// tweaks to that car are still there.
type ShapeKey = "nose" | "bodyLength" | "bodyWidth" | "bodyHeight"
  | "cabinPos" | "cabinSize" | "wheelSize";
type CarShape = Pick<Tuning, ShapeKey>;
const SHAPE_KEYS: ShapeKey[] = [
  "nose", "bodyLength", "bodyWidth", "bodyHeight", "cabinPos", "cabinSize", "wheelSize",
];
type CarId = "muscle" | "friend";
const CARS: Record<CarId, { label: string; shape: CarShape }> = {
  // Alex's muscle car: long nose, wide, cabin forward.
  muscle: {
    label: "Muscle",
    shape: {
      nose: 2.6, bodyLength: 4.95, bodyWidth: 3.55, bodyHeight: 2,
      cabinPos: 0.45, cabinSize: 1.3, wheelSize: 1.3,
    },
  },
  // The Bean — Alex's friend made this one: no nose, short, narrow, tall, cabin
  // all the way back, big wheels. Several sliders at their extremes.
  friend: {
    label: "The Bean",
    shape: {
      nose: 0, bodyLength: 3.4, bodyWidth: 1.4, bodyHeight: 2.4,
      cabinPos: -1.6, cabinSize: 1.3, wheelSize: 1.8,
    },
  },
};
const CAR_KEY = "hohmanndrift-car-v1";
let currentCar: CarId = "muscle";
let carPicked = false; // a stored pick overrides the saved default's shape
const carShapes: Partial<Record<CarId, CarShape>> = {};
try {
  const stored = JSON.parse(localStorage.getItem(CAR_KEY) ?? "null") as
    { car?: unknown; shapes?: Partial<Record<CarId, Partial<CarShape>>> } | null;
  if (stored && (stored.car === "muscle" || stored.car === "friend")) {
    currentCar = stored.car;
    carPicked = true;
    for (const id of Object.keys(CARS) as CarId[]) {
      const s = stored.shapes?.[id];
      if (s && SHAPE_KEYS.every((k) => typeof s[k] === "number" && Number.isFinite(s[k])))
        carShapes[id] = Object.fromEntries(SHAPE_KEYS.map((k) => [k, s[k]])) as CarShape;
    }
  }
} catch { /* fresh: muscle, default shape */ }
const currentShape = (): CarShape =>
  Object.fromEntries(SHAPE_KEYS.map((k) => [k, tune[k]])) as CarShape;
// Remember the pick + this car's shape as left. Called on pick and on
// every shape change, so tweaks survive switching and reloads.
function persistCar() {
  carShapes[currentCar] = currentShape();
  try {
    localStorage.setItem(CAR_KEY, JSON.stringify({ car: currentCar, shapes: carShapes }));
  } catch { /* session only */ }
}
function pickCar(id: CarId) {
  if (id === currentCar) return;
  persistCar(); // outgoing car's shape, as left
  currentCar = id;
  carPicked = true;
  Object.assign(tune, carShapes[id] ?? CARS[id].shape);
  persistCar();
  buildCar();
  refreshSliders();
  renderCarPickers();
}

// --- curves --------------------------------------------------------------
// Most driving settings get a curve: x is a normalized input (speed, drift
// angle, air time...), y multiplies the slider value. Flat at 1 = slider
// behaves exactly as before. Shape sliders don't get graphs.
type CurveKey = "engine" | "accel" | "grip" | "driftGrip" | "steer" | "driftTurn"
  | "spin" | "jump" | "airSpin" | "airLevel" | "weight" | "camDist" | "camHeight" | "fovKick" | "camPitch";
const CURVE_X: Record<CurveKey, string> = {
  engine: "speed", accel: "speed", grip: "speed", driftGrip: "drift angle",
  steer: "speed", driftTurn: "speed", spin: "drift angle",
  jump: "hold time (gravity ×)", airSpin: "air time", airLevel: "air time", weight: "speed",
  camDist: "speed", camHeight: "speed", fovKick: "speed", camPitch: "speed",
};
type Pt = [number, number];
const flatCurve = (): Pt[] => [[0, 1], [1, 1]];
const curves: Record<CurveKey, Pt[]> = Object.fromEntries(
  Object.keys(CURVE_X).map((k) => [k, flatCurve()]),
) as Record<CurveKey, Pt[]>;
// Alex's handback curve: air roll/flip eases off late in the air.
const DEFAULT_CURVES: Record<CurveKey, Pt[]> = Object.fromEntries(
  Object.keys(CURVE_X).map((k) => [k, flatCurve()]),
) as Record<CurveKey, Pt[]>;
DEFAULT_CURVES.airSpin = [[0, 1], [0.9011017320409879, 0.31], [1, 1]];
// Alex's jump curve: gravity eases off late in a held jump (hang time).
DEFAULT_CURVES.jump = [[0, 1], [0.849, 0.91], [0.936, 0.81], [1, 1]];
// --- your default --------------------------------------------------------
// "Make default" snapshots every slider + curve into localStorage. That
// snapshot is what ↺ per-slider and "Reset all to default" go back to, and
// it's where the game starts on reload. No snapshot yet = Alex's handback
// values above with flat curves.
type SavedDefault = { tuning: Tuning; curves: Record<CurveKey, Pt[]> };
// v2: Alex's 2027-01-01 handback supersedes the old saved default, so
// the game actually starts at the values above. Setups are untouched.
// v3: bigger spread-out arena + sun defaults supersede the old save.
// v4: closer/lower chase framing (car bigger on screen) supersedes it.
// v5: wider/taller body handback (3.4/2, cabin 1.3) supersedes it.
// v6: maxed arena/wall/ramp + wide road handback supersedes it.
// v7: driftGrip 1 / spin 3.2 / jump 16 / smoke 1.3 / wind 1.2 handback.
// v8: engine 73 / top speed 120 / slidey grip / maxed arena handback.
// v9: body width 3.55 / road width 35 handback supersedes it.
// v10: steer 2.05 / driftTurn 3.5 / sun 182/25 / road width 48 (maxed,
// range raised to 64) handback supersedes it.
// v11: Alex's jump curve (gravity eases late in a held jump) supersedes
// the flat jump curve in the old save. Setups untouched.
// v12: Alex maxed top speed at 180 in The Bean — default now, range
// raised past it to 260. Setups untouched.
// v13: drift angle 1.25 / sustain 0.8, arena 680 (maxed, range to 920),
// transition 78 / vert 22, water skip 60 (maxed, range to 95), smoke
// 1.6 / wind 1.4, road width 51.5 handback supersedes it.
const DEFAULT_KEY = "hohmanndrift-default-v13";
const cloneCurves = (src: Record<CurveKey, Pt[]>): Record<CurveKey, Pt[]> =>
  Object.fromEntries(
    (Object.keys(CURVE_X) as CurveKey[]).map((k) => [k, src[k].map((p) => [...p] as Pt)]),
  ) as Record<CurveKey, Pt[]>;
function loadDefault(): SavedDefault {
  const fallback: SavedDefault = {
    tuning: { ...DEFAULTS },
    curves: Object.fromEntries(
      (Object.keys(CURVE_X) as CurveKey[]).map((k) => [k, DEFAULT_CURVES[k].map((p) => [...p] as Pt)]),
    ) as Record<CurveKey, Pt[]>,
  };
  try {
    const raw = localStorage.getItem(DEFAULT_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedDefault>;
    // Only trust numbers/points that look right; anything else falls back
    // per-key so a stale or hand-edited save can't break the car.
    for (const k of Object.keys(DEFAULTS) as (keyof Tuning)[]) {
      const v = parsed.tuning?.[k];
      if (typeof v === "number" && Number.isFinite(v)) fallback.tuning[k] = v;
    }
    for (const k of Object.keys(CURVE_X) as CurveKey[]) {
      const pts = parsed.curves?.[k];
      if (Array.isArray(pts) && pts.length >= 2 &&
          pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
        fallback.curves[k] = pts.map((p) => [p[0], p[1]] as Pt);
    }
    return fallback;
  } catch {
    return fallback;
  }
}
let savedDefault: SavedDefault = loadDefault();
// Start where the saved default says.
Object.assign(tune, savedDefault.tuning);
// A remembered car pick wins over the saved default's shape (only the
// shape — every other slider still starts at the default).
if (carPicked) Object.assign(tune, carShapes[currentCar] ?? CARS[currentCar].shape);
for (const k of Object.keys(CURVE_X) as CurveKey[])
  curves[k] = savedDefault.curves[k].map((p) => [...p] as Pt);

// Named setups — like themes for how the car feels. Each is a full snapshot
// of sliders + curves, kept in localStorage next to the default.
type Setup = { name: string } & SavedDefault;
const SETUPS_KEY = "hohmanndrift-setups-v1";
function sanitizeSnapshot(raw: unknown): SavedDefault {
  const base = loadDefault();
  const parsed = (raw ?? {}) as Partial<SavedDefault>;
  for (const k of Object.keys(DEFAULTS) as (keyof Tuning)[]) {
    const v = parsed.tuning?.[k];
    if (typeof v === "number" && Number.isFinite(v)) base.tuning[k] = v;
  }
  for (const k of Object.keys(CURVE_X) as CurveKey[]) {
    const pts = parsed.curves?.[k];
    if (Array.isArray(pts) && pts.length >= 2 &&
        pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
      base.curves[k] = pts.map((p) => [p[0], p[1]] as Pt);
  }
  return base;
}
function loadSetups(): Setup[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETUPS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is { name: string } =>
        !!s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string")
      .map((s) => ({ name: s.name, ...sanitizeSnapshot(s) }));
  } catch {
    return [];
  }
}
let setups: Setup[] = loadSetups();
function persistSetups() {
  try { localStorage.setItem(SETUPS_KEY, JSON.stringify(setups)); } catch { /* session only */ }
}
function curveMul(key: CurveKey, x: number): number {
  const pts = curves[key];
  const cx = Math.min(1, Math.max(0, x));
  for (let i = 1; i < pts.length; i++) {
    if (cx <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return y0 + (y1 - y0) * (x1 === x0 ? 0 : (cx - x0) / (x1 - x0));
    }
  }
  return pts[pts.length - 1][1];
}

// [key, label, min, max, step, plain description shown under the slider]
type SliderDef = [keyof Tuning, string, number, number, number, string];
const SHAPE_SLIDERS: SliderDef[] = [
  ["nose", "Nose length", 0, 3.4, 0.05, "How far the hood stretches out front."],
  ["bodyLength", "Body length", 3.4, 6.4, 0.05, "Overall length of the car body."],
  ["bodyWidth", "Body width", 1.4, 4.8, 0.05, "How wide the car is."],
  ["bodyHeight", "Body height", 0.6, 2.4, 0.05, "How tall the body sits."],
  ["cabinPos", "Cabin position", -1.6, 0.9, 0.05, "Slides the cabin forward or back."],
  ["cabinSize", "Cabin size", 0.6, 1.6, 0.05, "How big the cabin is."],
  ["wheelSize", "Wheel size", 0.6, 1.8, 0.05, "How big the wheels are."],
];
const SLIDERS: SliderDef[] = [
  ["engine", "Engine", 8, 130, 1, "Raw push from the motor."],
  ["accel", "Acceleration (launch punch)", 0, 3, 0.05, "How hard it launches off the line."],
  ["topSpeed", "Top speed", 15, 260, 1, "Fastest the car will go."],
  ["grip", "Grip", 1, 16, 0.1, "How hard tires hold the road normally."],
  ["driftGrip", "Grip while drifting", 0, 5, 0.1, "Tire hold while Shift-drifting. Low = slidey."],
  ["steer", "Steering", 0.5, 3.5, 0.05, "How sharply it turns. In the air, A/D alone turns gently at this rate."],
  ["driftTurn", "Drift rotation", 0.5, 5, 0.05, "How fast the car rotates starting a drift — and Shift+A/D in the air. Once sideways, Drift angle control takes over."],
  ["spin", "Spin continuation", 0, 5, 0.05, "Extra rotation past sideways — keep steering into a big drift and it breaks through into the full spin."],
  ["driftAngleControl", "Drift angle control", 0, 2.5, 0.05, "While drifting, A/D controls the angle: steer into the slide to add angle, counter-steer to hold it and widen the line (keep countering to straighten). 0 = old model, steering just rotates."],
  ["driftSustain", "Drift sustain (throttle)", 0, 2.5, 0.05, "Holding W feeds the drift angle so it keeps sliding. Lift off and grip catches, straightening the car. 0 = throttle does neither."],
  ["jump", "Jump", 3, 20, 0.25, "How hard Space launches you up."],
  ["airSpin", "Air roll / flip speed", 1, 10, 0.1, "How fast Q/E roll and R/F flip you in the air. Turning flat is A/D, below."],
  ["airTurn", "Air turn spin (Shift+A/D)", 0, 3, 0.05, "Multiplier on Shift+A/D flat spin in the air. 1 = as fast as the ground drift-spin. A/D alone is gentle steering. 0 = no air spin."],
  ["airLevel", "Air leveling (wheels-down help)", 0, 6, 0.05, "Pulls the car wheels-down in the air. 0 = off."],
  ["landingForgive", "Landing forgiveness", 0, 4, 0.05, "How crooked a landing still counts as landed."],
  ["weight", "Weight (higher = heavier)", 0.5, 8, 0.1, "Heavier = slower to change direction."],
  ["smoke", "Tire smoke", 0, 3, 0.1, "Smoke off the rear tires while drifting. 0 = off."],
  ["windLines", "Wind lines at speed", 0, 3, 0.1, "Speed lines rushing past. 0 = off."],
];
const ARENA_SLIDERS: SliderDef[] = [
  ["arenaSize", "Arena size (flat radius)", 60, 920, 5, "Radius of the flat bowl floor."],
  ["transition", "Quarter-pipe transition (arc radius)", 25, 140, 1, "Radius of the curved wall arc. Bigger = mellower, longer climb. Total wall height = transition + vert."],
  ["vert", "Quarter-pipe vert (straight section)", 0, 45, 0.5, "Straight vertical section above the arc, under the coping. More vert = launches straighter up."],
  ["rampHeight", "Ramp height", 1, 30, 0.2, "How tall the ramps are."],
  ["waterSkip", "Water skip speed", 12, 95, 1, "Speed needed to skip across the pond. Slower = you sink."],
];
const CAMERA_SLIDERS: SliderDef[] = [
  ["camDist", "Camera distance (chase)", 4, 20, 0.5, "How far behind the car the chase camera sits. Lower = car bigger on screen."],
  ["camHeight", "Camera height (chase)", 1.5, 9, 0.1, "How high above the car the chase camera sits. Lower = more Forza, less top-down."],
  ["fovKick", "FOV kick at speed", 0, 30, 1, "View widens at speed for sensation. 0 = off."],
  ["camSpeedZoom", "Camera speed zoom (max pullback)", 0, 12, 0.5, "Extra distance the camera eases out at speed."],
  ["camMinDist", "Camera minimum distance", 3, 16, 0.5, "Closest the camera is allowed to get."],
  ["camSpinPull", "Camera spin pullback", 0, 10, 0.5, "Extra distance while spinning, so you see it."],
  ["camSmooth", "Camera smoothing (higher = lazier)", 0.2, 3, 0.1, "How slowly camera changes happen."],
  ["camSpring", "Camera spring stiffness", 2, 140, 1, "How tightly the camera chases behind you."],
  ["camDamping", "Camera spring damping (1 = critical)", 0.3, 1.8, 0.05, "Under 1 = bouncy overshoot, over 1 = sluggish."],
  ["camLookahead", "Camera lookahead (velocity)", 0, 0.6, 0.02, "Aims ahead of where you're moving. 0 = at the car."],
  ["camPitch", "Camera pitch (degrees down)", 0, 40, 0.5, "How far down the camera tilts."],
];
const ROAD_SLIDERS: SliderDef[] = [
  ["roadWidth", "Road width", 9, 80, 0.5, "How wide the spiral tower road is."],
  ["roadBank", "Road banking into turns", 0, 2, 0.05, "How much the road tilts into its turns, Speed Racer style. 0 = flat."],
  ["guardrails", "Guardrails (0 = off)", 0, 1, 1, "Low rails on the elevated road. Jump them if you want off."],
];
const SKY_SLIDERS: SliderDef[] = [
  ["sunAzimuth", "Sun direction (azimuth)", 0, 360, 1, "Compass direction the sun sits in. Shadows swing with it."],
  ["sunElevation", "Sun height (elevation)", 2, 85, 1, "Low = long shadows and warm dusk light. High = noon."],
];

// --- scene ---------------------------------------------------------------
// Graphics prefs live apart from tuning: they're about this machine, not
// the car's feel. Render scale is the big FPS lever (fill rate) — capped
// at 1.5 by default instead of 2, which is 44% fewer pixels on a retina /
// scaled display for a barely-visible softness. Slider in Graphics.
type CamView = "chase" | "hood" | "cockpit" | "bumper";
type Graphics = { renderScale: number; shadows: boolean; unit: "kmh" | "mph"; view: CamView; tv: boolean };
// v2: speed defaults to mph now. A v1 record migrates render scale /
// shadows / camera view, but not its unit — otherwise the old km/h
// default would stick forever. Toggles persist in v2 and are respected.
const GRAPHICS_KEY = "hohmanndrift-graphics-v2";
const graphics: Graphics = { renderScale: Math.min(devicePixelRatio, 1.5), shadows: true, unit: "mph", view: "chase", tv: true };
try {
  const rawV2 = localStorage.getItem(GRAPHICS_KEY);
  const saved = JSON.parse(rawV2 ?? localStorage.getItem("hohmanndrift-graphics-v1") ?? "{}") as Partial<Graphics>;
  if (typeof saved.renderScale === "number" && saved.renderScale >= 0.5 && saved.renderScale <= 2)
    graphics.renderScale = saved.renderScale;
  if (typeof saved.shadows === "boolean") graphics.shadows = saved.shadows;
  if (rawV2 && (saved.unit === "mph" || saved.unit === "kmh")) graphics.unit = saved.unit;
  if (saved.view === "chase" || saved.view === "hood" || saved.view === "cockpit" || saved.view === "bumper")
    graphics.view = saved.view;
  if (typeof saved.tv === "boolean") graphics.tv = saved.tv;
} catch { /* defaults */ }
const persistGraphics = () => {
  try { localStorage.setItem(GRAPHICS_KEY, JSON.stringify(graphics)); } catch { /* session only */ }
};
// mph / km/h: U key, clicking the speedometer, or the Graphics button.
// Persisted with the other machine prefs. The inspector button re-renders
// itself via renderUnit; this path just flips + persists + relabels HUD.
let renderUnitBtn: (() => void) | null = null;
function toggleUnit() {
  graphics.unit = graphics.unit === "mph" ? "kmh" : "mph";
  persistGraphics();
  const el = document.getElementById("speed");
  if (el) el.dataset.unit = graphics.unit === "mph" ? "mph" : "km/h";
  renderUnitBtn?.();
}
// Camera views: C cycles chase -> hood -> cockpit -> bumper, like Forza.
// Persisted with the machine prefs so the game reopens where you left it.
const CAM_VIEWS: CamView[] = ["chase", "hood", "cockpit", "bumper"];
function cycleView() {
  if (garage) { // C in the garage cycles the observer presets instead
    const order: GarageCamPreset[] = ["three-quarter", "side", "front", "back"];
    setGarageCam(order[(order.indexOf(garageCamPreset) + 1) % order.length]);
    return;
  }
  graphics.view = CAM_VIEWS[(CAM_VIEWS.indexOf(graphics.view) + 1) % CAM_VIEWS.length];
  persistGraphics();
}
// --- garage / omni-treadmill test mode -----------------------------------
// G toggles it. The car stays centered on a pad and the ground scrolls
// under it (omni-treadmill, like the garage idea from the design doc),
// so each feature can be tested in isolation with readouts instead of
// driving across the bowl to set it up again. Stations:
//   drift — constant speed held for you, target drift angle + hold timer.
//           This is the "just get the drift right" station: W/S sets the
//           held speed, Shift+steer, watch the angle, tweak sliders live.
//   jump  — jump / flip / roll with air time, peak, rotation + landing
//           readouts. Drive in place on the treadmill.
//   spin  — constant speed, count full handbrake spins.
//   water — constant speed over water: skip hops above the Water skip
//           speed slider, sink below it. W/S crosses the threshold.
// Physics is the real step() with a flat surface override and the car
// pinned to the pad center — same grip/steer/spin numbers as the bowl,
// nothing re-implemented. Entering saves where you were; G again puts
// you back there.
type GarageStation = "drift" | "jump" | "spin" | "water";
let garage = false;
let garageStation: GarageStation = "drift";
const GARAGE_CENTER = { x: 0, z: -12 }; // spawn: clear of pond/road/props
let garageSpeed = 40;        // held speed (units/s) on constant-speed stations
let garageTarget = 45;       // target drift angle, degrees
let garageHold = 0, garageBestHold = 0;
let garageSpinCum = 0;       // cumulative handbrake yaw, radians
let garageAirPeak = 0, garagePitchCum = 0, garageRollCum = 0;
let garageLastLanding = "—";
let garageSaved: {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number; overturned: boolean;
} | null = null;
// Detached observer camera (Alex, 2027-01-01): the garage cam is NOT
// attached to the car — it watches the car on the treadmill from a
// fixed orbit, dyno-cell style, so drift/flip angles read directly.
// Drag to orbit, wheel to zoom, presets 3/4 / side / front / back
// (panel buttons or C). And a TV wall behind the pad shows the same
// car driving the real arena: the treadmill is the controller, the
// screen is the weird-VR feed. The arena ("ghost") car is the SAME
// state as the treadmill car, not a re-simulation: each physics
// substep's exact displacement (the movement the treadmill pin
// throws away) is accumulated and applied to the ghost, and its
// velocity / yaw / pitch / roll are copied verbatim every frame.
// Only its ground height comes from the real bowl/road surface
// under it. (Alex 2027-01-01: the two cars didn't match — the ghost
// used to integrate end-of-frame velocity once per frame, the TV
// camera lagged yaw behind a slow lerp, and the feed rendered at
// half rate, so drift angle/speed/heading all read differently.)
type GarageCamPreset = "three-quarter" | "side" | "front" | "back";
let garageCamPreset: GarageCamPreset = "three-quarter";
let garageCamAz = 0.55, garageCamEl = 0.33, garageCamDist = 43;
const GARAGE_CAM_PRESETS: Record<GarageCamPreset, [number, number, number]> = {
  // [azimuth, elevation, distance] — azimuth 0 = south of pad (car nose
  // points at you), pi/2 = east side profile. TV wall is north (-z), so
  // 3/4 / side / front keep car + screen in frame. Back (pi) is behind
  // the car looking forward over the tail, still detached/fixed — the
  // TV is behind that camera, so this one is for reading drift/spin
  // from the driver's side of the pad (Alex, 2027-01-01).
  "three-quarter": [0.55, 0.33, 43],
  "side": [Math.PI / 2, 0.2, 42],
  "front": [0, 0.16, 40],
  "back": [Math.PI, 0.24, 36],
};
function setGarageCam(preset: GarageCamPreset) {
  garageCamPreset = preset;
  [garageCamAz, garageCamEl, garageCamDist] = GARAGE_CAM_PRESETS[preset];
  renderGaragePanel();
}
const ghostPos = new THREE.Vector3(0, 0, -12); // arena car on the TV
const ghostVel = new THREE.Vector3();           // verbatim copy of vel
let ghostYaw = 0, ghostPitch = 0, ghostRoll = 0; // verbatim yaw/pitch/roll
let ghostGroundY = 0; // real ground under the ghost (pos.y rides on top)
// Exact treadmill displacement per physics substep, drained into
// ghostPos once per frame in frame().
const ghostDelta = { x: 0, z: 0 };
let tvCamYaw = 0;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(graphics.renderScale);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// The shadow camera follows the car texel-snapped and the map
// re-renders every frame (see frame loop): consistent frame cost
// beats occasional shadow-snap spikes for pacing at high refresh.
// autoUpdate stays off so the TV feed render doesn't double it.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
document.getElementById("app")!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe4f5, 260, 1100);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2400);

// --- sky + movable sun ---------------------------------------------------
// Game-engine sky: a gradient dome shader with the sun disc + glow drawn
// in, driven by azimuth/elevation sliders like Unity/Godot/Unreal. The
// directional light, its color, hemisphere fill and fog all follow the
// same two numbers, so dragging Sun height down to ~5 is a sunset with
// long warm shadows, 85 is flat noon. One cheap shader, no texture.
const skyUniforms = {
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  zenith: { value: new THREE.Color(0x3a7bd5) },
  horizon: { value: new THREE.Color(0xcfe4f5) },
  sunColor: { value: new THREE.Color(0xfff2d8) },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1100, 24, 12),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 sunDir, zenith, horizon, sunColor;
      void main() {
        float h = clamp(vDir.y, -0.08, 1.0);
        vec3 col = mix(horizon, zenith, pow(max(h, 0.0), 0.55));
        float d = dot(normalize(vDir), sunDir);
        col += sunColor * pow(max(d, 0.0), 350.0) * 1.6;  // disc
        col += sunColor * pow(max(d, 0.0), 18.0) * 0.28;  // glow
        gl_FragColor = vec4(col, 1.0);
      }`,
  }),
);
sky.frustumCulled = false;
scene.add(sky);
const hemi = new THREE.HemisphereLight(0xbdd8ff, 0xe8e4da, 1.05);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 2.4);
sun.castShadow = graphics.shadows;
sun.shadow.mapSize.set(2048, 2048); // white tiles show every shadow texel
sun.shadow.camera.left = sun.shadow.camera.bottom = -50;
sun.shadow.camera.right = sun.shadow.camera.top = 50;
sun.shadow.camera.far = 420;
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.6; // kills stripe acne on the white tiles/ramps
scene.add(sun, sun.target);
// Unit vector pointing from the ground toward the sun.
const sunDirection = (out = new THREE.Vector3()) => {
  const az = THREE.MathUtils.degToRad(tune.sunAzimuth);
  const el = THREE.MathUtils.degToRad(tune.sunElevation);
  return out.set(
    Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
};
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function updateSky() {
  const dir = sunDirection();
  skyUniforms.sunDir.value.copy(dir);
  // Warm + dim near the horizon, white-blue at noon. t: 0 dusk -> 1 noon.
  const t = THREE.MathUtils.clamp((tune.sunElevation - 2) / 38, 0, 1);
  skyUniforms.zenith.value.copy(_c1.set(0x2e4a7a)).lerp(_c2.set(0x3a7bd5), t);
  skyUniforms.horizon.value.copy(_c1.set(0xeaa26e)).lerp(_c2.set(0xcfe4f5), t);
  skyUniforms.sunColor.value.copy(_c1.set(0xff9a3c)).lerp(_c2.set(0xfff2d8), t);
  sun.color.copy(skyUniforms.sunColor.value);
  sun.intensity = 1.4 + 1.2 * t;
  hemi.intensity = 0.75 + 0.4 * t;
  (scene.fog as THREE.Fog).color.copy(skyUniforms.horizon.value);
  renderer.shadowMap.needsUpdate = true;
}

// --- bowl arena ----------------------------------------------------------
// Heightfield ground, no physics engine: one height function drives the
// mesh, the car's slope pitch/roll, gravity along the slope, and launches.
// Flat floor out to arenaSize, then a quarter-pipe wall (ellipse arc, so
// the lip goes near-vertical like a skate bowl), a rim you can land on,
// and an outer slope back down so escaping isn't a soft-lock. Ride the
// wall fast enough and your velocity rotates up the slope until it points
// at the sky — you launch, hang, and land back in the bowl.
// Quarter-pipe profile, skate style: a circular-arc transition tangent
// to the floor (radius = Transition slider), a straight vert section
// above it (Vert slider), a coping bump at the lip, a flat rim deck,
// then the outer slope back down so escaping isn't a soft-lock.
// Total wall height = transition + vert. Momentum is preserved through
// the arc: velocity is projected onto the surface tangent each step, so
// it rotates from horizontal to vertical as you climb — launch off the
// coping, land back in the transition. Too slow and gravity wins on
// the arc: you roll back down fakie, like a skater who didn't make it.
const vertRun = () => Math.max(1.5, tune.vert * 0.12); // heightfield vert: steep, not multi-valued
const wallTop = () => tune.transition + tune.vert;
const wallRun = () => tune.transition + vertRun() + 8; // arc + vert + coping/rim
function bowlHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const R = tune.arenaSize, Rt = tune.transition, Hv = tune.vert;
  if (r <= R) return 0;
  if (r <= R + Rt) {
    // Circular arc: center at (R, Rt) in (r, h) — tangent to the floor
    // at r=R, tangent vertical at r=R+Rt, height Rt there.
    const t = (r - R) / Rt;
    return Rt * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
  }
  const vx = R + Rt, dx = vertRun();
  if (r <= vx + dx) return Rt + Hv * ((r - vx) / dx); // vert section
  const copingR = vx + dx;
  if (r <= copingR + 1.6) {
    // Coping: small rounded bump at the lip you launch off / land on.
    const t = (r - copingR) / 1.6;
    return wallTop() + 0.7 * Math.sin(t * Math.PI);
  }
  if (r <= copingR + 7) return wallTop(); // rim deck
  const t = Math.min(1, (r - copingR - 7) / 26);
  return wallTop() * (1 - t * t * (3 - 2 * t)); // outer slope down
}

// Ramps: drive up the curved face, leave the lip with whatever velocity
// the slope gave you. Same heightfield as the bowl — max() of the two.
// Ramp length scales with ramp height: a taller ramp gets a longer run
// so the lip angle stays driveable (~35°) instead of turning into a
// wall you embed in. This is the level-design half of slope limits —
// shape the geometry so the steep part is somewhere you launch from,
// not somewhere you park.
type RampDef = { x: number; z: number; dx: number; dz: number; length: number; width: number; scale: number };
// Spread far apart (2027-01-01: everything was too close for the speeds
// involved) and scaled by arena size, so shrinking the bowl pulls the
// ramps in with it instead of leaving them up the wall.
const RAMPS: RampDef[] = [
  { x: 36, z: -6, dx: 0, dz: 1, length: 17, width: 13, scale: 1 },
  { x: -78, z: 68, dx: -1, dz: 0, length: 20, width: 15, scale: 1.4 },
  { x: 88, z: -96, dx: 0, dz: -1, length: 18, width: 13, scale: 1.2 },
];
const arenaScale = () => THREE.MathUtils.clamp(tune.arenaSize / 240, 0.45, 3.9);
const rampLength = (r: RampDef) =>
  r.length * arenaScale() * THREE.MathUtils.clamp(tune.rampHeight / 3.2, 1, 3.4);
function rampHeightAt(x: number, z: number, ignoreGarage = false): number {
  if (garage && !ignoreGarage) return 0; // treadmill pad is flat
  let h = 0;
  const as = arenaScale();
  for (const r of RAMPS) {
    const px = x - r.x * as, pz = z - r.z * as;
    const len = rampLength(r);
    const u = px * r.dx + pz * r.dz;          // along the ramp, 0..length
    const v = -px * r.dz + pz * r.dx;         // across it
    if (u > 0 && u < len && Math.abs(v) < (r.width * as) / 2)
      h = Math.max(h, tune.rampHeight * r.scale * Math.pow(u / len, 1.35));
  }
  return h;
}
function baseGroundHeight(x: number, z: number, ignoreGarage = false): number {
  return Math.max(bowlHeight(x, z), rampHeightAt(x, z, ignoreGarage));
}

// --- spline road: spiral tower + elevated tight turns --------------------
// Lean road system, the way racing games do it: the road is a curve
// through control points (Catmull-Rom spline), and everything else is
// generated from samples along it — ribbon mesh with banking, guardrails,
// support pillars, and collision. No editor yet; points live in code.
// First track: entry ramp off the bowl floor (west side, heading west),
// a 2.5-turn spiral tower you drift up, then elevated tight S-turns
// descending back to the floor. Falling/jumping off just lands in the
// bowl — the road is a surface layered over the heightfield, not a
// separate world.
//
// Collision is a surface query, not a heightfield: the spiral loops over
// itself, so one (x,z) has several road heights. surfaceAt(x,z,refY)
// picks the highest road level at or just below refY (the car's height)
// — driving under the tower stays on the floor, falling onto a loop
// lands on that loop, and the descent crossing over the entry is just
// another level. Banking is automatic from curvature (tilt into the
// turn, outer edge raised), scaled by the Road banking slider.
type RoadSample = {
  x: number; y: number; z: number; s: number;
  tx: number; ty: number; tz: number;      // tangent
  sx: number; sy: number; sz: number;      // banked side (right of travel)
  nx: number; ny: number; nz: number;      // banked surface normal
  bank: number;
};
let roadSamples: RoadSample[] = [];
let roadLength = 0, roadTopY = 0;
const ROAD_CELL = 24;
let roadGrid = new Map<string, number[]>();
const roadHalf = () => tune.roadWidth / 2;

function roadControlPoints(): THREE.Vector3[] {
  const as = arenaScale();
  const pts: THREE.Vector3[] = [];
  const add = (x: number, y: number, z: number) =>
    pts.push(new THREE.Vector3(x * as, y * as, z * as));
  // Entry: straight off the floor heading west, climbing gently into the
  // tangent point at the south side of the tower.
  add(38, 0, -51); add(0, 0, -51); add(-38, 0.4, -51); add(-71, 1.6, -51);
  // Spiral tower: center (-105,-85), radius 34, 2.5 turns, +24 height
  // per turn (~11% grade — drift up it, don't crawl). Starts at the
  // south point heading west, exits at the north point heading east.
  const cx = -105, cz = -85, r = 34, turns = 2.5, risePerTurn = 24;
  const steps = Math.round(turns * 24); // control point every 15 degrees
  for (let i = 0; i <= steps; i++) {
    const phi = -(i / steps) * turns * Math.PI * 2;
    add(cx + r * Math.sin(phi), 3 + (i / steps) * turns * risePerTurn,
      cz + r * Math.cos(phi));
  }
  // Elevated tight turns down: east along the north, a hairpin, back
  // west, over the entry straight (overpass), then S-curves to the floor.
  add(-68, 61, -118); add(-30, 56, -116); add(0, 51, -123);
  add(18, 46, -141); add(11, 41, -161); add(-11, 36, -170);
  add(-37, 32, -163); add(-52, 28, -145); add(-49, 23, -119);
  add(-31, 18, -101); add(-2, 13.5, -103); add(22, 9, -115);
  add(43, 5, -131); add(60, 1.6, -148); add(82, 0, -156); add(112, 0, -158);
  return pts;
}

function buildRoadSamples() {
  const curve = new THREE.CatmullRomCurve3(roadControlPoints(), false, "centripetal");
  // Arc-length mapping defaults to 200 divisions — over a ~3000-unit
  // road that made getPointAt spacing lurch sample to sample, which
  // read as spline jitter in the mesh and the collision height.
  // Fine divisions + 1-unit samples keep spacing even.
  curve.arcLengthDivisions = 6000;
  roadLength = curve.getLength();
  const count = Math.max(64, Math.ceil(roadLength / 1));
  const raw: { p: THREE.Vector3; t: THREE.Vector3; bank: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    raw.push({ p: curve.getPointAt(u), t: curve.getTangentAt(u).normalize(), bank: 0 });
  }
  // Auto-bank from curvature: signed turn rate along the right side.
  // tan(bank) ~ v^2/(gR) in real games; here a tuned constant + clamp,
  // smoothed over ~18 units so banking eases in/out of turns instead of
  // snapping, and faded flat at both ends where the road meets the floor.
  const ds = roadLength / count;
  // Curvature over a ±7-unit baseline: tangent wiggle between control
  // points otherwise feeds straight into banking as roll jitter.
  const kb = Math.max(1, Math.round(7 / ds));
  for (let i = 0; i <= count; i++) {
    const a = raw[Math.max(0, i - kb)].t, b = raw[Math.min(count, i + kb)].t;
    const t = raw[i].t;
    // Right side of travel (screen right when facing the tangent).
    let sx = -t.z, sz = t.x; // right of travel = tangent x up
    const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
    const kappa = ((b.x - a.x) * sx + (b.z - a.z) * sz) / (2 * kb * ds);
    raw[i].bank = THREE.MathUtils.clamp(Math.atan(kappa * 26), -0.45, 0.45)
      * tune.roadBank;
  }
  // Triangular-weighted smoothing over ~±14 units, 3 passes: banking
  // eases over a car-length-plus instead of stepping sample to sample.
  const bw = Math.max(2, Math.round(14 / ds));
  for (let pass = 0; pass < 3; pass++) {
    const prev = raw.map((r) => r.bank);
    for (let i = 0; i <= count; i++) {
      let sum = 0, n = 0;
      for (let j = -bw; j <= bw; j++) {
        const k = i + j;
        if (k >= 0 && k <= count) { const w = bw + 1 - Math.abs(j); sum += prev[k] * w; n += w; }
      }
      raw[i].bank = sum / n;
    }
  }
  roadSamples = raw.map((r, i) => {
    const s = (i / count) * roadLength;
    const endFade = THREE.MathUtils.clamp(
      Math.min(s, roadLength - s) / 45, 0, 1);
    const bank = r.bank * endFade;
    const t = r.t;
    // Unbanked frame: side = right of travel, normal = side x tangent.
    let sx = -t.z, sz = t.x; // right of travel = tangent x up
    const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
    // n0 = cross(side, tangent) with side=(sx,0,sz)
    let nx = -sz * t.y, ny = sz * t.x - sx * t.z, nz = sx * t.y;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    // Rotate side/normal around the tangent by the bank angle: normal
    // leans into the turn, outer edge rises, inner edge drops.
    const cb = Math.cos(bank), sb = Math.sin(bank);
    return {
      x: r.p.x, y: r.p.y, z: r.p.z, s,
      tx: t.x, ty: t.y, tz: t.z,
      sx: sx * cb - nx * sb, sy: -ny * sb, sz: sz * cb - nz * sb,
      nx: sx * sb + nx * cb, ny: ny * cb, nz: sz * sb + nz * cb,
      bank,
    };
  });
  roadTopY = Math.max(...roadSamples.map((r) => r.y));
  // Spatial hash of segments so a surface query only tests nearby road.
  roadGrid = new Map();
  const pad = roadHalf() + 3;
  for (let i = 0; i < roadSamples.length - 1; i++) {
    const a = roadSamples[i], b = roadSamples[i + 1];
    const x0 = Math.floor((Math.min(a.x, b.x) - pad) / ROAD_CELL);
    const x1 = Math.floor((Math.max(a.x, b.x) + pad) / ROAD_CELL);
    const z0 = Math.floor((Math.min(a.z, b.z) - pad) / ROAD_CELL);
    const z1 = Math.floor((Math.max(a.z, b.z) + pad) / ROAD_CELL);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const key = `${gx},${gz}`;
      const cell = roadGrid.get(key);
      if (cell) cell.push(i); else roadGrid.set(key, [i]);
    }
  }
}

type RoadHit = {
  h: number; lat: number; s: number; centerY: number;
  nx: number; ny: number; nz: number;
  sideX: number; sideZ: number; tanX: number; tanZ: number;
};
const _roadHit: RoadHit = {
  h: 0, lat: 0, s: 0, centerY: 0, nx: 0, ny: 1, nz: 0,
  sideX: 1, sideZ: 0, tanX: 0, tanZ: 1,
};
// Nearest road level at or just below refY, within maxLat of the center
// line. Returns the shared hit object (read it immediately) or null.
function roadQuery(x: number, z: number, refY: number, maxLat: number): RoadHit | null {
  if (!roadSamples.length) return null;
  const cell = roadGrid.get(
    `${Math.floor(x / ROAD_CELL)},${Math.floor(z / ROAD_CELL)}`);
  if (!cell) return null;
  let best: RoadHit | null = null;
  for (const i of cell) {
    const a = roadSamples[i], b = roadSamples[i + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz || 1;
    const t = THREE.MathUtils.clamp(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0, 1);
    const cx = a.x + abx * t, cz = a.z + abz * t;
    const dx = x - cx, dz = z - cz;
    const dist = Math.hypot(dx, dz);
    if (dist > maxLat) continue;
    // Signed lateral offset, positive toward the right of travel.
    let sideX = a.sx + (b.sx - a.sx) * t, sideZ = a.sz + (b.sz - a.sz) * t;
    const sl = Math.hypot(sideX, sideZ) || 1; sideX /= sl; sideZ /= sl;
    const lat = dx * sideX + dz * sideZ;
    if (Math.abs(lat) > maxLat) continue;
    const centerY = a.y + (b.y - a.y) * t;
    const bank = a.bank + (b.bank - a.bank) * t;
    // Banked surface height at this lateral offset (outer edge raised).
    const h = centerY - lat * Math.tan(bank);
    // The level rule: only road at or just below the reference height
    // counts, and the highest such level wins. 1.2 of step-up tolerance
    // covers climbing the grade/banking between substeps without ever
    // snapping up onto a loop overhead.
    if (h > refY + 1.2) continue;
    if (best && h <= best.h) continue;
    best = _roadHit;
    best.h = h; best.lat = lat; best.centerY = centerY;
    best.s = a.s + (b.s - a.s) * t;
    best.nx = a.nx + (b.nx - a.nx) * t;
    best.ny = a.ny + (b.ny - a.ny) * t;
    best.nz = a.nz + (b.nz - a.nz) * t;
    const nl = Math.hypot(best.nx, best.ny, best.nz) || 1;
    best.nx /= nl; best.ny /= nl; best.nz /= nl;
    best.sideX = sideX; best.sideZ = sideZ;
    best.tanX = a.tx + (b.tx - a.tx) * t;
    best.tanZ = a.tz + (b.tz - a.tz) * t;
  }
  return best;
}

type Surface = {
  h: number; nx: number; ny: number; nz: number;
  road: boolean; lat: number; s: number;
};
const _surf: Surface = { h: 0, nx: 0, ny: 1, nz: 0, road: false, lat: 0, s: 0 };
// The surface under (x,z) for something at height refY: road level if
// one is there, else the bowl/ramp heightfield. Shared result object —
// read immediately, like groundNormal's.
function surfaceAt(x: number, z: number, refY: number, ignoreGarage = false): Surface {
  if (garage && !ignoreGarage) { // flat pad, no bowl/road/ramps under the treadmill
    _surf.h = 0; _surf.nx = 0; _surf.ny = 1; _surf.nz = 0;
    _surf.road = false; _surf.lat = 0; _surf.s = 0;
    return _surf;
  }
  const base = baseGroundHeight(x, z, ignoreGarage);
  const hit = roadQuery(x, z, refY, roadHalf());
  if (hit && hit.h >= base - 0.1) {
    _surf.h = hit.h; _surf.nx = hit.nx; _surf.ny = hit.ny; _surf.nz = hit.nz;
    _surf.road = true; _surf.lat = hit.lat; _surf.s = hit.s;
    return _surf;
  }
  const e = 0.4;
  let gx = (baseGroundHeight(x + e, z, ignoreGarage) - baseGroundHeight(x - e, z, ignoreGarage)) / (2 * e);
  let gz = (baseGroundHeight(x, z + e, ignoreGarage) - baseGroundHeight(x, z - e, ignoreGarage)) / (2 * e);
  const g = Math.hypot(gx, gz), maxG = Math.tan(THREE.MathUtils.degToRad(80));
  if (g > maxG) { gx *= maxG / g; gz *= maxG / g; }
  const nl = Math.hypot(gx, 1, gz);
  _surf.h = base; _surf.nx = -gx / nl; _surf.ny = 1 / nl; _surf.nz = -gz / nl;
  _surf.road = false; _surf.lat = 0; _surf.s = 0;
  return _surf;
}
// refY defaults to -Infinity = heightfield only (no road), so callers
// that don't know a height can't accidentally snap onto the tower.
function groundHeight(x: number, z: number, refY = -Infinity, ignoreGarage = false): number {
  return surfaceAt(x, z, refY, ignoreGarage).h;
}
// Surface normal. On the road it's the banked road normal (finite
// differences would explode at the road edge); on the heightfield it's
// the height gradient, clamped so the near-vertical lip reads as ~80
// degrees, not a wall you stick to.
const _n = new THREE.Vector3();
function groundNormal(x: number, z: number, refY = -Infinity): THREE.Vector3 {
  const surf = surfaceAt(x, z, refY);
  return _n.set(surf.nx, surf.ny, surf.nz);
}

// --- slope limits --------------------------------------------------------
// How every game stops steep ground from eating the car (character
// controllers call it max slope angle; racing games do the same with
// tire grip): past a driveable angle, the surface stops being ground
// you control and becomes a slide. Engine/grip authority fades out
// between DRIVE and SLIDE, gravity along the slope takes over, and
// momentum still carries you up and over — riding the bowl wall at
// speed works, parking on it doesn't. Without this, grip kills the
// downhill slide, the engine fights gravity to a standstill, and a
// landing judged "overturned" against an 80° wall never moves again.
const SLOPE_DRIVE = THREE.MathUtils.degToRad(45); // full authority below
const SLOPE_SLIDE = THREE.MathUtils.degToRad(62); // pure slide above
const slopeAngle = (n: THREE.Vector3) =>
  Math.acos(THREE.MathUtils.clamp(n.y, -1, 1));
function slopeAuthority(angle: number): number {
  const t = THREE.MathUtils.clamp(
    (SLOPE_SLIDE - angle) / (SLOPE_SLIDE - SLOPE_DRIVE), 0, 1);
  return t * t * (3 - 2 * t); // smoothstep, no authority cliff
}
// Gravity along the surface + velocity projected onto the tangent plane.
// The projection is what rotates velocity skyward riding up the wall
// and turns a wall landing into a slide instead of an embed.
function applySlopeGravity(n: THREE.Vector3, dt: number) {
  vel.x += 22 * n.x * n.y * dt;
  vel.y += (-22 + 22 * n.y * n.y) * dt;
  vel.z += 22 * n.z * n.y * dt;
  vel.addScaledVector(n, -vel.dot(n));
}

// Big tiled white play area, Metal Gear Rising rest-area style: one
// procedural canvas tile (white, pale grout) repeated over the whole
// ground via world-space UVs, so tiles stay the same size up the bowl
// wall and out across the apron. The grid is the speed cue now.
const TILE = 8; // world units per tile
function tileTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4f4f2"; g.fillRect(0, 0, 128, 128);
  g.fillStyle = "#ececea"; g.fillRect(64, 0, 64, 64); g.fillRect(0, 64, 64, 64);
  g.strokeStyle = "#b9bcc2"; g.lineWidth = 3;
  g.strokeRect(0, 0, 128, 128);
  g.beginPath(); g.moveTo(64, 0); g.lineTo(64, 128); g.moveTo(0, 64); g.lineTo(128, 64); g.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const tiles = tileTexture();
// Distant apron so the bowl doesn't float in void — same tiles, bigger.
const apronTex = tiles.clone();
apronTex.repeat.set(2400 / TILE, 2400 / TILE);
apronTex.needsUpdate = true;
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(2400, 2400),
  new THREE.MeshLambertMaterial({ map: apronTex, color: 0xdfe3ea }),
);
apron.rotation.x = -Math.PI / 2;
apron.position.y = -0.08;
// apron doesn't receive shadows: huge screen area, fogged out anyway
scene.add(apron);

// --- pond ----------------------------------------------------------------
// The water-skip test case from Alex's notebook: a pond in the bowl
// floor, front-right of spawn. Hit it fast and shallow and you skip
// across in hops; arrive slow (or fall in steep) and you sink and
// crawl. Position/radius scale with arena size so shrinking the bowl
// doesn't leave the pond up the wall. Surface sits just above the
// floor; the floor under it is painted deep blue so sinking reads.
const WATER_Y = 0.14;
const pond = { x: -47, z: 61, r: 27 };
let waterMat: THREE.MeshLambertMaterial | null = null;
const inPond = (x: number, z: number) =>
  !garage && Math.hypot(x - pond.x, z - pond.z) < pond.r;

// Road ribbon mesh + skirts + low guardrails + support pillars, all
// generated from the same samples collision uses, so what you see is
// exactly what you drive on. Asphalt texture is procedural: red edge
// bands, white lines, center dashes (v repeats along the road).
const roadPillars: { x: number; z: number; r: number; top: number }[] = [];
let roadTex: THREE.CanvasTexture | null = null;
function roadTexture(): THREE.CanvasTexture {
  if (roadTex) return roadTex;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#2e3138"; g.fillRect(0, 0, 256, 256);
  g.fillStyle = "#353a42"; g.fillRect(32, 0, 192, 256);
  g.fillStyle = "#e63b2e"; g.fillRect(0, 0, 16, 256); g.fillRect(240, 0, 16, 256);
  g.fillStyle = "#f2f0ea"; g.fillRect(20, 0, 6, 256); g.fillRect(230, 0, 6, 256);
  g.fillStyle = "#ffd23c"; g.fillRect(124, 0, 8, 118); // center dash
  roadTex = new THREE.CanvasTexture(c);
  roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  roadTex.colorSpace = THREE.SRGBColorSpace;
  return roadTex;
}
function buildRoadMesh(group: THREE.Group) {
  buildRoadSamples();
  roadPillars.length = 0;
  const half = roadHalf();
  const samples = roadSamples;
  // Deck ribbon.
  const dp: number[] = [], duv: number[] = [], di: number[] = [], dn: number[] = [];
  for (const sm of samples) {
    dp.push(sm.x - sm.sx * half, sm.y - sm.sy * half, sm.z - sm.sz * half,
            sm.x + sm.sx * half, sm.y + sm.sy * half, sm.z + sm.sz * half);
    // Sample banked normal at both edges: computeVertexNormals faceted
    // the deck segment to segment, which shimmered as you drove it.
    dn.push(sm.nx, sm.ny, sm.nz, sm.nx, sm.ny, sm.nz);
    duv.push(0, sm.s / 14, 1, sm.s / 14);
  }
  for (let i = 0; i < samples.length - 1; i++) {
    const a = i * 2;
    di.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute("position", new THREE.Float32BufferAttribute(dp, 3));
  deckGeo.setAttribute("uv", new THREE.Float32BufferAttribute(duv, 2));
  deckGeo.setAttribute("normal", new THREE.Float32BufferAttribute(dn, 3));
  deckGeo.setIndex(di);
  const deck = new THREE.Mesh(deckGeo,
    new THREE.MeshLambertMaterial({ map: roadTexture(), side: THREE.DoubleSide }));
  deck.castShadow = deck.receiveShadow = true;
  group.add(deck);
  // Edge skirts (deck thickness) + low guardrail ribbons where elevated.
  const skirtP: number[] = [], skirtI: number[] = [];
  const railP: number[] = [], railI: number[] = [];
  const quad = (arr: number[], idx: number[],
    p1: number[], p2: number[], p3: number[], p4: number[]) => {
    const base = arr.length / 3;
    arr.push(...p1, ...p2, ...p3, ...p4);
    idx.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
  };
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1];
    for (const sideSign of [-1, 1]) {
      const ea = [a.x + sideSign * a.sx * half, a.y + sideSign * a.sy * half,
        a.z + sideSign * a.sz * half];
      const eb = [b.x + sideSign * b.sx * half, b.y + sideSign * b.sy * half,
        b.z + sideSign * b.sz * half];
      quad(skirtP, skirtI, ea, eb,
        [ea[0], ea[1] - 1.4, ea[2]], [eb[0], eb[1] - 1.4, eb[2]]);
      // Rails only where the road is up in the air — entry/exit stay
      // open so you can merge on/off the floor, and jumping a rail is
      // always an option (no rail collision while airborne).
      if (tune.guardrails > 0 && a.y > 5 && b.y > 5) {
        quad(railP, railI,
          [ea[0], ea[1] + 0.12, ea[2]], [eb[0], eb[1] + 0.12, eb[2]],
          [ea[0], ea[1] + 0.85, ea[2]], [eb[0], eb[1] + 0.85, eb[2]]);
      }
    }
  }
  const skirtGeo = new THREE.BufferGeometry();
  skirtGeo.setAttribute("position", new THREE.Float32BufferAttribute(skirtP, 3));
  skirtGeo.setIndex(skirtI);
  skirtGeo.computeVertexNormals();
  const skirt = new THREE.Mesh(skirtGeo,
    new THREE.MeshLambertMaterial({ color: 0x22252c, side: THREE.DoubleSide }));
  skirt.castShadow = true;
  group.add(skirt);
  if (railP.length) {
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute("position", new THREE.Float32BufferAttribute(railP, 3));
    railGeo.setIndex(railI);
    railGeo.computeVertexNormals();
    const rail = new THREE.Mesh(railGeo, new THREE.MeshLambertMaterial({
      color: 0xe63b2e, side: THREE.DoubleSide, emissive: 0x400a06 }));
    rail.castShadow = true;
    group.add(rail);
  }
  // Support pillars under the elevated road + the tower's central
  // column. They have simple circle collision (below) so driving under
  // the tower doesn't ghost through concrete.
  const concrete = new THREE.MeshLambertMaterial({ color: 0xb8bcc4 });
  for (let i = 16; i < samples.length - 8; i += 32) {
    const sm = samples[i];
    if (sm.y < 9) continue;
    // No pillar where another road level runs underneath — a pillar for
    // an upper spiral loop would stand in the middle of the loop below.
    // Those levels hang off the central column spokes instead.
    const below = roadQuery(sm.x, sm.z, sm.y - 3, roadHalf());
    if (below && below.h > baseGroundHeight(sm.x, sm.z) + 0.3) continue;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(3, sm.y, 3), concrete);
    pillar.position.set(sm.x, sm.y / 2 - 0.7, sm.z);
    pillar.castShadow = pillar.receiveShadow = true;
    group.add(pillar);
    roadPillars.push({ x: sm.x, z: sm.z, r: 2.1, top: sm.y - 1 });
  }
  // Spokes from the tower column out to the spiral deck, quarter-turn
  // spacing, tucked under the deck so they clear the loop below.
  const as0 = arenaScale();
  for (let i = 0; i < samples.length; i += 54) {
    const sm = samples[i];
    const dx = sm.x + 105 * as0, dz = sm.z + 85 * as0;
    const distC = Math.hypot(dx, dz);
    if (sm.y < 8 || distC < 24 * as0 || distC > 44 * as0) continue;
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(distC, 1.4, 2.2), concrete);
    spoke.position.set(-105 * as0 + dx / 2, sm.y - 1.4, -85 * as0 + dz / 2);
    spoke.rotation.y = -Math.atan2(dz, dx);
    spoke.castShadow = true;
    group.add(spoke);
  }
  const as = arenaScale();
  const towerH = roadTopY + 5;
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(6.5 * as, 7.5 * as, towerH, 20), concrete);
  column.position.set(-105 * as, towerH / 2, -85 * as);
  column.castShadow = column.receiveShadow = true;
  group.add(column);
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(9 * as, 9 * as, 1.6, 20),
    new THREE.MeshLambertMaterial({ color: 0xe63b2e }));
  cap.position.set(-105 * as, towerH + 0.8, -85 * as);
  cap.castShadow = true;
  group.add(cap);
  roadPillars.push({ x: -105 * as, z: -85 * as, r: 7.2 * as, top: towerH });
}

let arenaGroup: THREE.Group | null = null;
function buildArena() {
  if (arenaGroup) {
    scene.remove(arenaGroup);
    arenaGroup.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
  arenaGroup = new THREE.Group();
  const R = tune.arenaSize, W = wallRun(), extent = R + W + 34;
  const fog = scene.fog as THREE.Fog;
  fog.near = extent * 0.55; fog.far = extent * 2.6;
  camera.far = extent * 5; camera.updateProjectionMatrix();
  // Bowl mesh: polar grid so vertices follow the wall profile cleanly.
  // Vertex-color bands every 10 units + a red lip band read as speed cues.
  const spokes = 128;
  const radii: number[] = [0];
  for (let r = 40; r < R; r += 40) radii.push(r);
  radii.push(R);
  for (let i = 1; i <= 28; i++) // arc, dense near vert where it bends most
    radii.push(R + tune.transition * Math.sin((i / 28) * Math.PI / 2));
  const copingR = R + tune.transition + vertRun();
  radii.push(copingR, copingR + 0.8, copingR + 1.6, copingR + 7);
  for (let r = copingR + 13; r < extent; r += 8) radii.push(r);
  radii.push(extent);
  const rings = radii.length - 1;
  const posArr: number[] = [], colArr: number[] = [], uvArr: number[] = [], idx: number[] = [];
  // Vertex colors multiply the white tile texture: floor stays white,
  // wall tints pale blue-grey so the slope reads, lip keeps its red band.
  const cFloor = new THREE.Color(0xffffff), cBand = new THREE.Color(0xf2f4f8),
    cWall = new THREE.Color(0xc9d4e6), cLip = new THREE.Color(0xe63b2e);
  for (let i = 0; i <= rings; i++) {
    const r = radii[i];
    for (let j = 0; j <= spokes; j++) {
      const a = (j / spokes) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      posArr.push(x, bowlHeight(x, z), z);
      uvArr.push(x / TILE, z / TILE); // world-space: tiles same size everywhere
      const c = r > copingR - 0.4 && r < copingR + 1.7 ? cLip
        : r > R ? cWall
        : Math.floor(r / 40) % 2 ? cBand : cFloor;
      colArr.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < spokes; j++) {
    const a = i * (spokes + 1) + j, b = a + spokes + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const bowlGeo = new THREE.BufferGeometry();
  bowlGeo.setAttribute("position", new THREE.Float32BufferAttribute(posArr, 3));
  bowlGeo.setAttribute("color", new THREE.Float32BufferAttribute(colArr, 3));
  bowlGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvArr, 2));
  bowlGeo.setIndex(idx);
  bowlGeo.computeVertexNormals();
  const bowl = new THREE.Mesh(bowlGeo,
    new THREE.MeshLambertMaterial({ vertexColors: true, map: tiles }));
  bowl.receiveShadow = true;
  arenaGroup.add(bowl);

  // (Old surface rings removed: the tile grid is the speed cue now.)

  // Ramp meshes from the same profile the heightfield uses.
  const rampMat = new THREE.MeshLambertMaterial({ color: 0x9a7fe0, side: THREE.DoubleSide });
  const as = arenaScale();
  for (const r of RAMPS) {
    const len = rampLength(r);
    const rx = r.x * as, rz = r.z * as, rw = r.width * as;
    const segs = 14, rp: number[] = [], ri: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = (i / segs) * len;
      const h = tune.rampHeight * r.scale * Math.pow(u / len, 1.35);
      for (const v of [-rw / 2, rw / 2])
        rp.push(rx + r.dx * u - r.dz * v, h, rz + r.dz * u + r.dx * v);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      ri.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
    // Back face at the lip + side skirts so it reads solid from behind.
    const lipH = tune.rampHeight * r.scale;
    const base = rp.length / 3;
    const corner = (u: number, v: number, y: number) =>
      [rx + r.dx * u - r.dz * v, y, rz + r.dz * u + r.dx * v] as const;
    rp.push(...corner(len, -rw / 2, lipH), ...corner(len, rw / 2, lipH),
            ...corner(len, -rw / 2, 0), ...corner(len, rw / 2, 0));
    ri.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3));
    geo.setIndex(ri);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, rampMat);
    mesh.castShadow = mesh.receiveShadow = true;
    arenaGroup.add(mesh);
  }
  // Spline road: spiral tower + elevated tight turns (west/north side).
  buildRoadMesh(arenaGroup);
  // Pond: deep disc under a translucent surface + a pale rim ring.
  pond.r = THREE.MathUtils.clamp(R * 0.15, 16, 145);
  pond.x = R * 0.36; pond.z = R * 0.38; // east side: south approach is clear of ramps
  const deep = new THREE.Mesh(new THREE.CircleGeometry(pond.r, 48),
    new THREE.MeshLambertMaterial({ color: 0x123a6e }));
  deep.rotation.x = -Math.PI / 2;
  deep.position.set(pond.x, 0.05, pond.z);
  deep.receiveShadow = true;
  arenaGroup.add(deep);
  waterMat = new THREE.MeshLambertMaterial({
    color: 0x2a7fe0, transparent: true, opacity: 0.8, emissive: 0x0a2a55,
  });
  const water = new THREE.Mesh(new THREE.CircleGeometry(pond.r, 48), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(pond.x, WATER_Y, pond.z);
  arenaGroup.add(water);
  const rim = new THREE.Mesh(new THREE.RingGeometry(pond.r - 0.5, pond.r + 0.4, 48),
    new THREE.MeshLambertMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  rim.rotation.x = -Math.PI / 2;
  rim.position.set(pond.x, WATER_Y + 0.03, pond.z);
  arenaGroup.add(rim);
  scene.add(arenaGroup);
  renderer.shadowMap.needsUpdate = true;
}
buildArena();

// --- props: cones + blocks with simple rigid-ish physics -----------------
// No physics engine: each prop is a sphere-ish body with velocity and
// tumble. The car is two circles (front/rear). Hit a cone and it flies;
// hit a big block and it shoves/tips while the car scrubs speed. Props
// bounce on the heightfield, knock each other, float/sink in the pond,
// and T reset puts them home. ~20 bodies, pairwise checks are nothing.
type Prop = {
  mesh: THREE.Mesh; vel: THREE.Vector3; angVel: THREE.Vector3;
  radius: number; rest: number; mass: number; kind: "cone" | "block";
  home: THREE.Vector3; cool: number; wasInPond: boolean;
  // Physics pose vs previous-tick pose, for render interpolation.
  // mesh.position is the physics state inside updateProps, so the
  // interpolated pose is written to the mesh only after stepping and
  // restored from physPos/physQuat before the next tick.
  physPos: THREE.Vector3; physQuat: THREE.Quaternion;
  prevPos: THREE.Vector3; prevQuat: THREE.Quaternion;
};
const props: Prop[] = [];
{
  const coneMat = new THREE.MeshLambertMaterial({ color: 0xff6a2a });
  const coneGeo = new THREE.ConeGeometry(0.45, 1.1, 12);
  for (let i = 0; i < 14; i++) {
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set((i % 2 ? 11 : -11), 0.55, 45 + i * 13);
    cone.castShadow = true;
    scene.add(cone);
    props.push({ mesh: cone, vel: new THREE.Vector3(), angVel: new THREE.Vector3(),
      radius: 0.55, rest: 0.4, mass: 1, kind: "cone",
      home: cone.position.clone(), cool: 0, wasInPond: false,
      physPos: cone.position.clone(), physQuat: new THREE.Quaternion(),
      prevPos: cone.position.clone(), prevQuat: new THREE.Quaternion() });
  }
  const blockMat = new THREE.MeshLambertMaterial({ color: 0x8b95ad });
  for (const [x, z, sz] of [[-55, 80, 7], [58, 140, 9], [-70, -62, 8], [52, -88, 6], [-125, -125, 11], [150, 14, 8], [-150, 40, 8], [20, 185, 10]] as const) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(sz, sz, sz), blockMat);
    b.position.set(x, sz / 2, z);
    b.castShadow = b.receiveShadow = true;
    scene.add(b);
    props.push({ mesh: b, vel: new THREE.Vector3(), angVel: new THREE.Vector3(),
      radius: sz * 0.55, rest: sz * 0.46, mass: (sz / 3) ** 2, kind: "block",
      home: b.position.clone(), cool: 0, wasInPond: false,
      physPos: b.position.clone(), physQuat: new THREE.Quaternion(),
      prevPos: b.position.clone(), prevQuat: new THREE.Quaternion() });
  }
}
function resetProps() {
  for (const pr of props) {
    pr.mesh.position.copy(pr.home);
    pr.mesh.quaternion.identity();
    pr.physPos.copy(pr.home); pr.prevPos.copy(pr.home);
    pr.physQuat.identity(); pr.prevQuat.identity();
    pr.vel.set(0, 0, 0); pr.angVel.set(0, 0, 0); pr.cool = 0;
  }
  renderer.shadowMap.needsUpdate = true;
}

// --- garage visuals + panel ------------------------------------------------
// A circular treadmill pad at spawn: the tile texture scrolls opposite
// the car's velocity (frame()), so speed/drift read without the car
// leaving center. Ring + pillars + overhead light ring make it a place,
// target guide lines show the drift angle you're aiming for, and a
// water disc swaps in for the water station. Arena + props hide while
// the garage is open; sky/sun stay.
const tvTarget = new THREE.WebGLRenderTarget(512, 288);
tvTarget.texture.colorSpace = THREE.SRGBColorSpace;
const tvCamera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 2400);
let tvScreen: THREE.Mesh;
const tvOffMat = new THREE.MeshBasicMaterial({ color: 0x05070c });
const tvOnMat = new THREE.MeshBasicMaterial({ map: tvTarget.texture, toneMapped: false });
const garageGroup = new THREE.Group();
garageGroup.visible = false;
scene.add(garageGroup);
const garagePadTex = tiles.clone();
garagePadTex.wrapS = garagePadTex.wrapT = THREE.RepeatWrapping;
garagePadTex.repeat.set(52 / TILE, 52 / TILE);
garagePadTex.needsUpdate = true;
let garageWater: THREE.Mesh;
let garageGuideL: THREE.Group, garageGuideR: THREE.Group;
let garageGuideMat: THREE.MeshBasicMaterial;
{
  const cx = GARAGE_CENTER.x, cz = GARAGE_CENTER.z;
  const pad = new THREE.Mesh(new THREE.CircleGeometry(26, 64),
    new THREE.MeshLambertMaterial({ map: garagePadTex, color: 0xdfe6f2 }));
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(cx, 0.02, cz);
  pad.receiveShadow = true;
  garageGroup.add(pad);
  const ringMat = new THREE.MeshLambertMaterial({ color: 0x23232e });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(26, 0.55, 10, 72), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(cx, 0.25, cz);
  ring.castShadow = ring.receiveShadow = true;
  garageGroup.add(ring);
  const inner = new THREE.Mesh(new THREE.TorusGeometry(13, 0.14, 8, 64),
    new THREE.MeshBasicMaterial({ color: 0xe63b2e }));
  inner.rotation.x = Math.PI / 2;
  inner.position.set(cx, 0.06, cz);
  garageGroup.add(inner);
  // Edge markers so rotation of the car against the pad reads clearly.
  const markerMat = new THREE.MeshLambertMaterial({ color: 0xffd23c });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 3.2), markerMat);
    m.position.set(cx + Math.sin(a) * 24.4, 0.25, cz + Math.cos(a) * 24.4);
    m.rotation.y = a;
    m.castShadow = true;
    garageGroup.add(m);
  }
  // Pillars + overhead light ring: a test cell, not a void.
  const pillarMat = new THREE.MeshLambertMaterial({ color: 0x39415e });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    if (Math.cos(a) < -0.7) continue; // north side stays open for the TV wall
    const pil = new THREE.Mesh(new THREE.BoxGeometry(2.2, 9, 2.2), pillarMat);
    pil.position.set(cx + Math.sin(a) * 38, 4.5, cz + Math.cos(a) * 38);
    pil.rotation.y = a;
    pil.castShadow = pil.receiveShadow = true;
    garageGroup.add(pil);
  }
  const lightRing = new THREE.Mesh(new THREE.TorusGeometry(27, 0.22, 8, 72),
    new THREE.MeshBasicMaterial({ color: 0xfff2c0 }));
  lightRing.rotation.x = Math.PI / 2;
  lightRing.position.set(cx, 25, cz);
  garageGroup.add(lightRing);
  // Water station surface.
  garageWater = new THREE.Mesh(new THREE.CircleGeometry(25, 64),
    new THREE.MeshLambertMaterial({ color: 0x2a7fe0, transparent: true, opacity: 0.82, emissive: 0x0a2a55 }));
  garageWater.rotation.x = -Math.PI / 2;
  garageWater.position.set(cx, WATER_Y, cz);
  garageWater.visible = false;
  garageGroup.add(garageWater);
  // Drift target guides: two lines from the car at +/- target angle from
  // the velocity direction (rotated every frame in frame()). Nose on a
  // line = holding the target. Amber normally, green in the zone.
  garageGuideMat = new THREE.MeshBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.9 });
  const makeGuide = () => {
    const g = new THREE.Group();
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.08, 21), garageGuideMat);
    line.position.set(0, 0.09, 12.5);
    g.add(line);
    g.position.set(cx, 0, cz);
    garageGroup.add(g);
    return g;
  };
  garageGuideL = makeGuide();
  garageGuideR = makeGuide();
  // TV wall north of the pad: a big screen showing the arena feed
  // (render-to-texture, see renderTvFeed). 512x288 every other frame —
  // a TV on a wall doesn't need full res or 60fps, and FPS is sacred.
  const wall = new THREE.Mesh(new THREE.BoxGeometry(56, 32, 1.2),
    new THREE.MeshLambertMaterial({ color: 0x1a1e2e }));
  wall.position.set(cx, 13, cz - 44);
  wall.castShadow = wall.receiveShadow = true;
  garageGroup.add(wall);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(48, 27.6, 0.8),
    new THREE.MeshLambertMaterial({ color: 0x0c0c12 }));
  frame.position.set(cx, 13.4, cz - 43.2);
  garageGroup.add(frame);
  tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(46, 25.875),
    tvOnMat);
  tvScreen.position.set(cx, 13.4, cz - 42.75);
  garageGroup.add(tvScreen);
  // Little "ARENA FEED" sign under the screen, canvas texture.
  const signC = document.createElement("canvas");
  signC.width = 512; signC.height = 48;
  const sg2 = signC.getContext("2d")!;
  sg2.fillStyle = "#0c0c12"; sg2.fillRect(0, 0, 512, 48);
  sg2.fillStyle = "#ffd2c4"; sg2.font = "700 30px system-ui";
  sg2.textAlign = "center"; sg2.textBaseline = "middle";
  sg2.fillText("A R E N A   F E E D", 256, 26);
  const signTex = new THREE.CanvasTexture(signC);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 1.5),
    new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false }));
  sign.position.set(cx, 28.1, cz - 43.3);
  garageGroup.add(sign);
}

// Car picker row, shared by the garage panel and the inspector's Car
// shape section. Plain labels, active car highlighted.
const carPickerBtns: [CarId, HTMLButtonElement][] = [];
function makeCarPicker(): HTMLElement {
  const row = document.createElement("div");
  row.className = "garage-btns";
  const lab = document.createElement("span");
  lab.textContent = "Car:";
  row.appendChild(lab);
  for (const id of Object.keys(CARS) as CarId[]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = CARS[id].label;
    b.title = `Drive the ${CARS[id].label} — applies its shape, sliders still tweak after`;
    b.onclick = () => pickCar(id);
    carPickerBtns.push([id, b]);
    row.appendChild(b);
  }
  return row;
}
function renderCarPickers() {
  for (const [id, b] of carPickerBtns)
    b.classList.toggle("active", id === currentCar);
}

// Garage panel: station buttons + live readout, top-left under the HUD.
// Plain labels, active station highlighted, nothing hidden behind menus.
const garagePanel = document.createElement("div");
garagePanel.id = "garage";
garagePanel.className = "hidden";
const garageReadout = document.createElement("div");
garageReadout.className = "garage-readout";
const garageStationBtns = new Map<GarageStation, HTMLButtonElement>();
const garageCamBtns = new Map<GarageCamPreset, HTMLButtonElement>();
let garageTvBtn: HTMLButtonElement;
{
  const title = document.createElement("div");
  title.className = "garage-title";
  title.textContent = "Garage — omni-treadmill test pad";
  const btnRow = document.createElement("div");
  btnRow.className = "garage-btns";
  const stations: [GarageStation, string][] = [
    ["drift", "1 Drift"], ["jump", "2 Jump / flip"],
    ["spin", "3 Spin"], ["water", "4 Water skip"],
  ];
  for (const [id, label] of stations) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = () => setGarageStation(id);
    garageStationBtns.set(id, b);
    btnRow.appendChild(b);
  }
  const targetRow = document.createElement("div");
  targetRow.className = "garage-btns";
  const targetLab = document.createElement("span");
  targetLab.textContent = "Target angle:";
  targetRow.appendChild(targetLab);
  for (const deg of [30, 45, 60, 90]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = `${deg}°`;
    b.dataset.deg = String(deg);
    b.onclick = () => { garageTarget = deg; garageHold = 0; renderGaragePanel(); };
    targetRow.appendChild(b);
  }
  targetRow.id = "garage-targets";
  const camRow = document.createElement("div");
  camRow.className = "garage-btns";
  const camLab = document.createElement("span");
  camLab.textContent = "Camera:";
  camRow.appendChild(camLab);
  const cams: [GarageCamPreset, string][] = [
    ["three-quarter", "3/4"], ["side", "Side"], ["front", "Front"], ["back", "Back"],
  ];
  for (const [id, label] of cams) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = () => setGarageCam(id);
    garageCamBtns.set(id, b);
    camRow.appendChild(b);
  }
  garageTvBtn = document.createElement("button");
  garageTvBtn.type = "button";
  garageTvBtn.onclick = () => {
    graphics.tv = !graphics.tv;
    persistGraphics();
    renderGaragePanel();
  };
  camRow.appendChild(garageTvBtn);
  const hint = document.createElement("div");
  hint.className = "garage-hint";
  hint.textContent = "Drag to orbit the camera · wheel zooms · C cycles views · W/S held speed · 1-4 stations · G back to the bowl · sliders still live";
  garagePanel.append(title, makeCarPicker(), btnRow, targetRow, camRow, garageReadout, hint);
  document.body.appendChild(garagePanel);
}
function renderGaragePanel() {
  garagePanel.classList.toggle("hidden", !garage);
  renderCarPickers();
  for (const [id, b] of garageStationBtns)
    b.classList.toggle("active", id === garageStation);
  const targets = document.getElementById("garage-targets");
  if (targets) {
    targets.style.display = garageStation === "drift" ? "" : "none";
    targets.querySelectorAll("button").forEach((b) =>
      b.classList.toggle("active", Number(b.dataset.deg) === garageTarget));
  }
  for (const [id, b] of garageCamBtns)
    b.classList.toggle("active", id === garageCamPreset);
  garageTvBtn.textContent = graphics.tv ? "TV feed on" : "TV feed off";
  garageTvBtn.classList.toggle("active", graphics.tv);
  if (tvScreen) tvScreen.material = graphics.tv ? tvOnMat : tvOffMat;
  garageWater.visible = garage && garageStation === "water";
  const guides = garage && garageStation === "drift";
  garageGuideL.visible = garageGuideR.visible = guides;
}
function setGarageStation(id: GarageStation) {
  garageStation = id;
  garageHold = 0; garageSpinCum = 0;
  garageAirPeak = 0; garagePitchCum = 0; garageRollCum = 0;
  // Start each station already set up: constant-speed stations rolling
  // at their held speed, jump station parked ready to launch.
  pos.set(GARAGE_CENTER.x, 0, GARAGE_CENTER.z);
  yaw = 0; yawVel = 0; pitch = roll = 0; pitchVel = rollVel = 0;
  overturned = false; slideLatch = false; sinkAmt = 0; skipping = false;
  grounded = true; airTime = 0;
  if (id === "drift") garageSpeed = 40;
  if (id === "spin") garageSpeed = 45;
  if (id === "water") garageSpeed = tune.waterSkip + 8;
  vel.set(0, 0, id === "jump" ? 0 : garageSpeed);
  // Arena car on the TV starts where you entered the garage (or spawn),
  // facing the treadmill car's way. Station reset (T) restarts it too.
  // Its state is the treadmill car's state verbatim from here on.
  if (garageSaved) ghostPos.set(garageSaved.x, garageSaved.y, garageSaved.z);
  else ghostPos.set(GARAGE_CENTER.x, 0, GARAGE_CENTER.z);
  ghostGroundY = groundHeight(ghostPos.x, ghostPos.z, ghostPos.y, true);
  ghostPos.y = ghostGroundY + pos.y;
  ghostVel.copy(vel);
  ghostYaw = yaw; ghostPitch = pitch; ghostRoll = roll;
  ghostDelta.x = 0; ghostDelta.z = 0;
  tvCamYaw = ghostYaw;
  camDistState = -1; // reframe chase cam on the pad
  renderGaragePanel();
  renderer.shadowMap.needsUpdate = true;
}
function toggleGarage() {
  if (!garage) {
    garageSaved = {
      x: pos.x, y: pos.y, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z,
      yaw, pitch, roll, overturned,
    };
    garage = true;
    if (arenaGroup) arenaGroup.visible = false;
    for (const pr of props) pr.mesh.visible = false;
    garageGroup.visible = true;
    renderer.domElement.style.cursor = "grab";
    setGarageStation(garageStation);
  } else {
    garage = false;
    if (arenaGroup) arenaGroup.visible = true;
    for (const pr of props) pr.mesh.visible = true;
    garageGroup.visible = false;
    renderer.domElement.style.cursor = "";
    if (garageSaved) {
      pos.set(garageSaved.x, garageSaved.y, garageSaved.z);
      vel.set(garageSaved.vx, garageSaved.vy, garageSaved.vz);
      yaw = garageSaved.yaw; pitch = garageSaved.pitch; roll = garageSaved.roll;
      overturned = garageSaved.overturned;
      yawVel = pitchVel = rollVel = 0;
      grounded = pos.y <= groundHeight(pos.x, pos.z, pos.y) + 0.05;
      garageSaved = null;
    }
    sinkAmt = 0; skipping = false;
    camDistState = -1;
    renderGaragePanel();
    renderer.shadowMap.needsUpdate = true;
  }
}

// Garage observer orbit: drag on the canvas swings the fixed camera
// around the pad, wheel zooms. Only in the garage — the bowl keeps its
// chase/in-car cams and mouse-free driving.
{
  let dragging = false, lastX = 0, lastY = 0;
  const el = renderer.domElement;
  el.addEventListener("pointerdown", (e) => {
    if (!garage || e.button !== 0) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    el.setPointerCapture(e.pointerId);
    el.style.cursor = "grabbing";
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging || !garage) return;
    garageCamAz -= (e.clientX - lastX) * 0.005;
    garageCamEl = THREE.MathUtils.clamp(
      garageCamEl + (e.clientY - lastY) * 0.004, 0.03, 1.25);
    lastX = e.clientX; lastY = e.clientY;
  });
  const endDrag = () => { dragging = false; if (garage) el.style.cursor = "grab"; };
  el.addEventListener("pointerup", endDrag);
  el.addEventListener("pointercancel", endDrag);
  el.addEventListener("wheel", (e) => {
    if (!garage) return;
    e.preventDefault();
    garageCamDist = THREE.MathUtils.clamp(
      garageCamDist + Math.sign(e.deltaY) * 3, 18, 75);
  }, { passive: false });
}

// TV feed: render the real arena from a chase cam behind the ghost car
// into the wall screen's texture. Same scene, visibility swapped for
// the pass (arena+props in, garage+particles out), car mesh moved to
// the ghost, then everything restored for the main render. Every
// frame at 512x288 — half rate made the feed judder a frame behind
// the treadmill car. Sun/shadow stay where the main view put them, so
// the feed may lack shadows far from the pad; fine for a TV.
let tvCamY = 7; // exposed for headless sync checks
function renderTvFeed() {
  // Camera locked exactly behind the ghost's nose, no yaw lag: a
  // lagging chase cam made the field car read at a different drift
  // angle than the treadmill car even when the state was identical.
  tvCamYaw = ghostYaw;
  // Vertically the camera anchors to the ghost's GROUND, not the car:
  // it follows the ground fully (spiral climb, ramps) but only part of
  // the jump height. Riding ghostPos.y 1:1 meant the camera rose with
  // the jump and the car never moved in frame — state was synced, but
  // on the TV it read as "doesn't jump" (Alex, 2027-01-01). Partial
  // follow keeps the timing exact while the car visibly leaves the
  // ground and lands back in frame.
  const airH = Math.max(0, ghostPos.y - ghostGroundY);
  tvCamY = ghostGroundY + 7 + airH * 0.3;
  tvCamera.position.set(
    ghostPos.x - Math.sin(tvCamYaw) * 17,
    tvCamY,
    ghostPos.z - Math.cos(tvCamYaw) * 17);
  // Never under the bowl/road behind the ghost (spiral climb).
  tvCamera.position.y = Math.max(tvCamera.position.y,
    groundHeight(tvCamera.position.x, tvCamera.position.z, ghostGroundY, true) + 1.1);
  tvCamY = tvCamera.position.y;
  tvCamera.up.set(0, 1, 0);
  tvCamera.lookAt(ghostPos.x, ghostGroundY + 1.6 + airH * 0.6, ghostPos.z);
  const arenaWas = arenaGroup?.visible ?? false;
  if (arenaGroup) arenaGroup.visible = true;
  for (const pr of props) pr.mesh.visible = true;
  garageGroup.visible = false;
  pPoints.visible = false;
  windLinesObj.visible = false;
  car.position.copy(ghostPos);
  car.rotation.y = ghostYaw;
  body.rotation.set(ghostPitch, 0, ghostRoll);
  sky.position.copy(tvCamera.position);
  renderer.setRenderTarget(tvTarget);
  renderer.render(scene, tvCamera);
  renderer.setRenderTarget(null);
  if (arenaGroup) arenaGroup.visible = arenaWas;
  for (const pr of props) pr.mesh.visible = false;
  garageGroup.visible = true;
  pPoints.visible = true;
  car.position.copy(renderPos);
  car.rotation.y = renderYaw;
  body.rotation.set(renderPitch, 0, renderRoll);
  sky.position.copy(camera.position);
}

const _pv = new THREE.Vector3(), _pq = new THREE.Quaternion(), _pe = new THREE.Euler();
function updateProps(dt: number) {
  let anyMoving = false;
  // Car as two circles along its length, so the long nose counts.
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const carR = tune.bodyWidth * 0.62 + 0.4;
  const carSpeed = Math.hypot(vel.x, vel.z);
  for (const pr of props) {
    const m = pr.mesh.position;
    pr.cool = Math.max(0, pr.cool - dt);
    if (pr.cool === 0 && carSpeed > 1) {
      for (const off of [tune.bodyLength * 0.28 + tune.nose * 0.4, -tune.bodyLength * 0.28]) {
        const cx = pos.x + fx * off, cz = pos.z + fz * off;
        const dx = m.x - cx, dz = m.z - cz;
        const d = Math.hypot(dx, dz), minD = carR + pr.radius;
        const yOverlap = m.y - pr.radius < pos.y + 2.0 && m.y + pr.radius > pos.y + 0.05;
        if (d < minD && yOverlap) {
          const nx = d > 0.01 ? dx / d : fx, nz = d > 0.01 ? dz / d : fz;
          const kick = (5 + carSpeed * 0.55) / Math.pow(pr.mass, 1.5);
          const carry = pr.kind === "cone" ? 0.8 : 0.8 / pr.mass;
          pr.vel.x += vel.x * carry + nx * kick;
          pr.vel.z += vel.z * carry + nz * kick;
          pr.vel.y += (pr.kind === "cone" ? 3.5 + carSpeed * 0.14 : 0.8 + carSpeed * 0.03) / Math.sqrt(pr.mass);
          // Tumble around the axis across the hit, plus a yaw twist.
          pr.angVel.x += (nz * (4 + carSpeed * 0.25)) / pr.mass;
          pr.angVel.z += (-nx * (4 + carSpeed * 0.25)) / pr.mass;
          pr.angVel.y += ((dx * fz - dz * fx) * 1.5) / pr.mass;
          m.x = cx + nx * minD; m.z = cz + nz * minD; // depenetrate
          // The car pays a little for big blocks, almost nothing for cones.
          const scrub = Math.min(0.16, 0.012 * pr.mass);
          vel.x *= 1 - scrub; vel.z *= 1 - scrub;
          pr.cool = 0.18;
          break;
        }
      }
    }
    if (pr.vel.lengthSq() < 0.002 && pr.angVel.lengthSq() < 0.01) continue;
    anyMoving = true;
    const pondHere = inPond(m.x, m.z);
    if (pondHere && !pr.wasInPond && pr.vel.y < -2) splash(m.x, m.z, 0.7);
    pr.wasInPond = pondHere;
    pr.vel.y -= 22 * dt;
    m.addScaledVector(pr.vel, dt);
    const gh = groundHeight(m.x, m.z, m.y);
    const floor = pondHere && pr.kind === "cone"
      ? Math.max(gh + pr.rest, WATER_Y + 0.18) // cones float
      : gh + pr.rest;
    if (m.y < floor) {
      m.y = floor;
      if (pr.vel.y < -2.5) pr.vel.y *= -0.38; else pr.vel.y = 0;
      const fr = Math.exp(-(pondHere ? 2.2 : pr.kind === "block" ? 3.2 : 1.6) * dt);
      pr.vel.x *= fr; pr.vel.z *= fr;
      pr.angVel.multiplyScalar(Math.exp(-2.4 * dt));
    } else {
      pr.vel.x *= Math.exp(-0.12 * dt); pr.vel.z *= Math.exp(-0.12 * dt);
      pr.angVel.multiplyScalar(Math.exp(-0.25 * dt));
    }
    _pe.set(pr.angVel.x * dt, pr.angVel.y * dt, pr.angVel.z * dt);
    _pq.setFromEuler(_pe);
    pr.mesh.quaternion.premultiply(_pq).normalize();
  }
  // Prop vs prop: push apart, trade a bit of velocity. 20 bodies.
  for (let i = 0; i < props.length; i++) for (let j = i + 1; j < props.length; j++) {
    const a = props[i], b = props[j];
    const pa = a.mesh.position, pb = b.mesh.position;
    const dx = pb.x - pa.x, dz = pb.z - pa.z;
    const d = Math.hypot(dx, dz), minD = a.radius + b.radius;
    if (d < minD && d > 0.01 && Math.abs(pa.y - pb.y) < a.radius + b.radius) {
      const nx = dx / d, nz = dz / d, push = (minD - d) / 2;
      pa.x -= nx * push; pa.z -= nz * push;
      pb.x += nx * push; pb.z += nz * push;
      const rel = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
      if (rel < 0) {
        const imp = -rel * 0.6;
        a.vel.x -= nx * imp / Math.sqrt(a.mass); a.vel.z -= nz * imp / Math.sqrt(a.mass);
        b.vel.x += nx * imp / Math.sqrt(b.mass); b.vel.z += nz * imp / Math.sqrt(b.mass);
        a.angVel.y += imp * 0.3; b.angVel.y -= imp * 0.3;
        anyMoving = true;
      }
    }
  }
  if (anyMoving) renderer.shadowMap.needsUpdate = true;
}

// --- particles: tire smoke + water splash, one cheap pool ----------------
// One Points cloud with a tiny shader for per-particle size/alpha.
// Smoke puffs off the rear tires in a drift; splash bursts on water
// skips/sinks and props landing in the pond. Pool is fixed — spawning
// overwrites the oldest, zero allocation in the loop.
const P_MAX = 700;
const pPos = new Float32Array(P_MAX * 3), pCol = new Float32Array(P_MAX * 3);
const pSize = new Float32Array(P_MAX), pAlpha = new Float32Array(P_MAX);
const pVel = new Float32Array(P_MAX * 3), pLife = new Float32Array(P_MAX);
const pMaxLife = new Float32Array(P_MAX), pGrow = new Float32Array(P_MAX);
const pGrav = new Float32Array(P_MAX), pBaseAlpha = new Float32Array(P_MAX);
let pNext = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute("pcolor", new THREE.BufferAttribute(pCol, 3));
pGeo.setAttribute("psize", new THREE.BufferAttribute(pSize, 1));
pGeo.setAttribute("palpha", new THREE.BufferAttribute(pAlpha, 1));
const pMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: `
    attribute vec3 pcolor; attribute float psize; attribute float palpha;
    varying vec3 vC; varying float vA;
    void main() {
      vC = pcolor; vA = palpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = psize * (240.0 / max(1.0, -mv.z));
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = vA * smoothstep(0.5, 0.12, d);
      if (a < 0.003) discard;
      gl_FragColor = vec4(vC, a);
    }`,
});
const pPoints = new THREE.Points(pGeo, pMat);
pPoints.frustumCulled = false;
scene.add(pPoints);
function spawnP(x: number, y: number, z: number, vx: number, vy: number, vz: number,
  life: number, size: number, grow: number, grav: number, alpha: number,
  r: number, g: number, b: number) {
  const i = pNext; pNext = (pNext + 1) % P_MAX;
  pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3);
  pCol.set([r, g, b], i * 3);
  pLife[i] = pMaxLife[i] = life; pSize[i] = size; pGrow[i] = grow;
  pGrav[i] = grav; pBaseAlpha[i] = alpha; pAlpha[i] = alpha;
}
function splash(x: number, z: number, strength: number) {
  const n = Math.round(22 * strength);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = (2 + Math.random() * 6) * strength;
    spawnP(x, WATER_Y + 0.2, z,
      Math.cos(a) * sp + vel.x * 0.25, 3 + Math.random() * 6 * strength,
      Math.sin(a) * sp + vel.z * 0.25,
      0.45 + Math.random() * 0.4, 1.6 + Math.random() * 2, 2.5, 20, 0.75,
      0.65, 0.85, 1.0);
  }
}
function updateParticles(dt: number) {
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) { pAlpha[i] = 0; continue; }
    pLife[i] -= dt;
    pVel[i * 3 + 1] -= pGrav[i] * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    pSize[i] += pGrow[i] * dt;
    pAlpha[i] = pBaseAlpha[i] * Math.max(0, pLife[i] / pMaxLife[i]);
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.pcolor.needsUpdate = true;
  pGeo.attributes.psize.needsUpdate = true;
  pGeo.attributes.palpha.needsUpdate = true;
}

// --- wind lines ------------------------------------------------------------
// Speed lines rushing past the camera at high speed. FOV kick is Alex's
// slider and they set it 0, so sensation comes from these instead.
// Lines spawn in a shell around the car and stream backward along the
// velocity; opacity fades in with speed fraction.
const W_MAX = 70;
const wPos = new Float32Array(W_MAX * 6);
const wState = new Float32Array(W_MAX * 4); // x,y,z,life
const wGeo = new THREE.BufferGeometry();
wGeo.setAttribute("position", new THREE.BufferAttribute(wPos, 3));
const wMat = new THREE.LineBasicMaterial({ color: 0xcfe4ff, transparent: true, opacity: 0 });
const windLinesObj = new THREE.LineSegments(wGeo, wMat);
windLinesObj.frustumCulled = false;
scene.add(windLinesObj);
function updateWind(dt: number, speedFrac: number) {
  const amt = tune.windLines * THREE.MathUtils.clamp((speedFrac - 0.4) / 0.6, 0, 1);
  wMat.opacity = 0.4 * Math.min(1, amt);
  windLinesObj.visible = amt > 0.02;
  if (!windLinesObj.visible) return;
  const sp = Math.hypot(renderVel.x, renderVel.z) || 1;
  const dx = renderVel.x / sp, dz = renderVel.z / sp;
  const len = 1.2 + sp * 0.055;
  for (let i = 0; i < W_MAX; i++) {
    wState[i * 4 + 3] -= dt;
    if (wState[i * 4 + 3] <= 0) {
      // Respawn ahead/side of the car, in a shell the camera can see.
      const a = Math.random() * Math.PI * 2, rr = 5 + Math.random() * 13;
      wState[i * 4] = renderPos.x + Math.cos(a) * rr + dx * 8;
      wState[i * 4 + 1] = renderPos.y + 0.4 + Math.random() * 5.5;
      wState[i * 4 + 2] = renderPos.z + Math.sin(a) * rr + dz * 8;
      wState[i * 4 + 3] = 0.25 + Math.random() * 0.5;
    }
    wState[i * 4] -= renderVel.x * dt * 0.92;
    wState[i * 4 + 2] -= renderVel.z * dt * 0.92;
    const x = wState[i * 4], y = wState[i * 4 + 1], z = wState[i * 4 + 2];
    wPos.set([x, y, z, x - dx * len, y, z - dz * len], i * 6);
  }
  wGeo.attributes.position.needsUpdate = true;
}

// --- car -----------------------------------------------------------------
function box(w: number, h: number, d: number, color: number, x = 0, y = 0, z = 0, emissive = 0) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25, emissive, emissiveIntensity: emissive ? 1.6 : 0 }),
  );
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
const car = new THREE.Group();
const body = new THREE.Group(); // pitch/roll live here, yaw on `car`
car.add(body);
const wheels: { pivot: THREE.Group; spin: THREE.Group }[] = [];
let wheelRadius = 0.42;

let steeringWheel: THREE.Group | null = null;
// Roof/headliner/windshield hide in cockpit view (like shipped games do —
// otherwise the roof header eats the top of the frame at this FOV).
let cockpitHide: THREE.Object3D[] = [];
// Dimensions the in-car cameras need, refreshed on every rebuild.
const carDims = { front: 5, topY: 1.3, cabinTop: 2.4 };

// Rebuilt live from the shape sliders. Nose = extra length out front, so
// dragging it stretches the hood (and front wheels) ahead of the cabin.
// Layered procedural muscle car, Forza-ish read at chase distance: paint
// with clearcoat, glasshouse, arches over detailed wheels, lights,
// mirrors, spoiler, exhausts — and a real interior (dash, wheel, seats)
// because the cockpit camera sits in it. Everything scales off the shape
// sliders, so nose/body/cabin/wheel tweaks keep working.
function buildCar() {
  for (const child of [...body.children]) {
    body.remove(child);
    child.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }
  wheels.length = 0;
  steeringWheel = null;
  cockpitHide = [];
  // (frustumCulled disabled at the end of buildCar: in first person the
  // camera sits inside the car's bounding spheres, and a culled part
  // reads as the car disappearing.)
  const half = tune.bodyLength / 2, front = half + tune.nose, W = tune.bodyWidth, H = tune.bodyHeight;
  const total = tune.bodyLength + tune.nose, cs = tune.cabinSize;
  const topY = 0.28 + 0.55 * H;
  carDims.front = front; carDims.topY = topY; carDims.cabinTop = topY + 0.9 * cs;

  const paint = new THREE.MeshPhysicalMaterial({ color: 0xb01e24, roughness: 0.32, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.25 });
  const paintDark = new THREE.MeshPhysicalMaterial({ color: 0x7e1218, roughness: 0.38, metalness: 0.15, clearcoat: 0.6 });
  const black = new THREE.MeshStandardMaterial({ color: 0x14141c, roughness: 0.6, metalness: 0.3 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x23232e, roughness: 0.45, metalness: 0.5 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dce2, roughness: 0.18, metalness: 0.95 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x101c26, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.55 });
  const glassSide = new THREE.MeshPhysicalMaterial({ color: 0x101c26, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.72 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.85 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a1418, roughness: 0.9 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.4, metalness: 0.1 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffedb5, emissiveIntensity: 1.8, roughness: 0.2 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.5, roughness: 0.25 });

  const bx = (w: number, h: number, d: number, mat: THREE.Material,
    x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; body.add(m); return m;
  };
  const cyl = (r: number, len: number, mat: THREE.Material,
    x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; body.add(m); return m;
  };

  // Main shell: lower body, rocker skirts, rear haunches, front fascia.
  bx(W, 0.55 * H, total, paint, 0, 0.3 + 0.275 * H, tune.nose / 2);
  bx(W + 0.08, 0.2, total * 0.86, black, 0, 0.36, tune.nose / 2); // side skirts / rocker
  bx(W * 1.02, 0.42 * H, 1.7, paint, 0, topY - 0.12 * H, -half + 0.8); // rear haunches
  bx(W * 0.98, 0.5 * H, 0.4, paint, 0, 0.34 + 0.25 * H, front - 0.18); // front fascia
  bx(W * 0.6, 0.3 * H, 0.1, black, 0, 0.42 + 0.22 * H, front + 0.04); // grille
  bx(W * 0.62, 0.05, 0.06, chrome, 0, 0.42 + 0.4 * H, front + 0.06); // grille bar
  bx(W * 1.02, 0.16, 0.5, black, 0, 0.3, front - 0.05); // front bumper / splitter
  bx(W * 0.96, 0.3 * H, 0.35, paintDark, 0, 0.36 + 0.15 * H, -half + 0.1); // rear valance
  bx(W * 0.8, 0.14, 0.3, black, 0, 0.3, -half - 0.02); // diffuser
  for (const fx of [-0.45, -0.15, 0.15, 0.45]) bx(0.05, 0.2, 0.34, trim, fx * W, 0.3, -half - 0.02);

  // Hood slopes down to the nose; scoop with a dark mouth rides it.
  const hoodLen = 1.6 + tune.nose;
  bx(W * 0.92, 0.16, hoodLen, paint, 0, topY + 0.14 * H, front - hoodLen / 2 + 0.15, 0.055);
  bx(0.72, 0.24, 1.0, paintDark, 0, topY + 0.3 * H, front - 0.95, 0.055);
  bx(0.56, 0.15, 0.08, black, 0, topY + 0.3 * H, front - 0.44, 0.055); // scoop mouth
  // Twin racing stripes: hood, roof, trunk.
  for (const sx of [-0.17, 0.17]) {
    bx(0.26, 0.04, hoodLen, stripe, sx, topY + 0.24 * H, front - hoodLen / 2 + 0.15, 0.055);
    cockpitHide.push(bx(0.26, 0.04, 1.2 * cs, stripe, sx, topY + 0.9 * cs, tune.cabinPos - 0.18 * cs));
    bx(0.26, 0.04, 1.5, stripe, sx, topY + 0.1 * H, -half + 0.75);
  }
  bx(W * 0.94, 0.14, 1.6, paint, 0, topY + 0.04 * H, -half + 0.8); // trunk deck

  // Glasshouse: windshield, roof, rear glass, side glass, pillars.
  const cabinY = topY + 0.45 * cs;
  const shield = bx(W * 0.76, 0.85 * cs, 0.06, glass, 0, cabinY, tune.cabinPos + 0.72 * cs, -0.52);
  shield.castShadow = false;
  cockpitHide.push(shield);
  cockpitHide.push(bx(W * 0.8, 0.13, 1.2 * cs, paint, 0, topY + 0.84 * cs, tune.cabinPos - 0.18 * cs)); // roof
  cockpitHide.push(bx(W * 0.78, 0.04, 1.18 * cs, interior, 0, topY + 0.76 * cs, tune.cabinPos - 0.18 * cs)); // headliner
  const rearGlass = bx(W * 0.74, 0.8 * cs, 0.06, glass, 0, cabinY, tune.cabinPos - 0.88 * cs, 0.58);
  rearGlass.castShadow = false;
  for (const side of [-1, 1]) {
    const sg = bx(0.06, 0.52 * cs, 1.45 * cs, glassSide, side * W * 0.395, cabinY + 0.05 * cs, tune.cabinPos - 0.05);
    sg.castShadow = false;
    bx(0.09, 0.9 * cs, 0.09, paint, side * W * 0.39, cabinY, tune.cabinPos + 0.62 * cs, -0.52); // A pillar
    bx(0.09, 0.62 * cs, 0.09, black, side * W * 0.4, cabinY, tune.cabinPos - 0.15 * cs); // B pillar
    bx(0.1, 0.85 * cs, 0.1, paint, side * W * 0.39, cabinY, tune.cabinPos - 0.78 * cs, 0.58); // C pillar
    // Mirrors on stalks.
    bx(0.3, 0.06, 0.06, black, side * (W * 0.42 + 0.12), topY + 0.42 * cs, tune.cabinPos + 0.66 * cs);
    bx(0.1, 0.24, 0.34, paint, side * (W * 0.42 + 0.3), topY + 0.48 * cs, tune.cabinPos + 0.66 * cs);
    bx(0.04, 0.18, 0.28, chrome, side * (W * 0.42 + 0.36), topY + 0.48 * cs, tune.cabinPos + 0.66 * cs);
    // Door shut lines + handle.
    bx(0.03, 0.42 * H, 0.04, black, side * (W / 2 + 0.01), 0.55 + 0.2 * H, tune.cabinPos + 0.85 * cs);
    bx(0.03, 0.42 * H, 0.04, black, side * (W / 2 + 0.01), 0.55 + 0.2 * H, tune.cabinPos - 0.95 * cs);
    bx(0.04, 0.06, 0.34, chrome, side * (W / 2 + 0.02), topY - 0.08, tune.cabinPos - 0.7 * cs);
  }
  bx(0.08, 0.22, 0.4, paintDark, 0, topY + 0.98 * cs, tune.cabinPos - 0.62 * cs, 0.3); // shark fin

  // Interior: dash, screen, wheel, console, seats — the cockpit view.
  bx(W * 0.78, 0.3 * cs, 0.5, interior, 0, topY + 0.3 * cs, tune.cabinPos + 0.68 * cs); // dash
  bx(W * 0.78, 0.08, 0.55, black, 0, topY + 0.47 * cs, tune.cabinPos + 0.66 * cs); // dash top pad
  bx(0.42, 0.26, 0.05, new THREE.MeshStandardMaterial({ color: 0x0a1620, emissive: 0x1c5a7a, emissiveIntensity: 1.2 }),
    0.28, topY + 0.46 * cs, tune.cabinPos + 0.52 * cs, -0.25); // center screen
  for (const vx of [-0.55, 0.62]) bx(0.34, 0.1, 0.05, black, vx, topY + 0.34 * cs, tune.cabinPos + 0.44 * cs);
  bx(0.4, 0.3, 1.1 * cs, interior, 0, topY + 0.02, tune.cabinPos - 0.1 * cs); // console
  cyl(0.035, 0.3, chrome, 0, topY + 0.3, tune.cabinPos + 0.18 * cs, 0.3); // shifter
  for (const side of [-1, 1]) {
    const sx = side * W * 0.23;
    bx(0.62, 0.16, 0.62, seatMat, sx, topY - 0.08, tune.cabinPos - 0.25 * cs); // seat base
    bx(0.62, 0.85 * cs, 0.16, seatMat, sx, topY + 0.32 * cs, tune.cabinPos - 0.58 * cs, 0.22); // backrest
    bx(0.4, 0.24, 0.14, seatMat, sx, topY + 0.78 * cs, tune.cabinPos - 0.68 * cs, 0.22); // headrest
  }
  // Steering wheel: tilt group -> spin group (steer input rotates spin).
  const wheelTilt = new THREE.Group();
  wheelTilt.position.set(-W * 0.23, topY + 0.42 * cs, tune.cabinPos + 0.42 * cs);
  wheelTilt.rotation.x = -0.38;
  const wheelSpinG = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.25 * cs, 0.04, 10, 28), interior);
  rim.castShadow = true;
  wheelSpinG.add(rim);
  for (const a of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.46 * cs, 0.06, 0.05), trim);
    spoke.rotation.z = a; wheelSpinG.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 16), black);
  hub.rotation.x = Math.PI / 2; wheelSpinG.add(hub);
  wheelTilt.add(wheelSpinG);
  body.add(wheelTilt);
  steeringWheel = wheelSpinG;
  cyl(0.05, 0.45, black, -W * 0.23, topY + 0.36 * cs, tune.cabinPos + 0.58 * cs, Math.PI / 2 - 0.38); // column

  // Spoiler: wing, endplates, uprights.
  bx(W + 0.15, 0.09, 0.5, black, 0, topY + 0.52, -half + 0.02, 0.1);
  for (const side of [-1, 1]) {
    bx(0.06, 0.34, 0.55, black, side * (W / 2 + 0.05), topY + 0.42, -half + 0.02);
    bx(0.12, 0.45, 0.28, trim, side * W * 0.36, topY + 0.24, -half + 0.08, 0.15);
  }

  // Lights: housings with round lamps up front, segmented bar at back.
  for (const side of [-1, 1]) {
    bx(0.62, 0.3, 0.1, black, side * W * 0.33, 0.55 + 0.28 * H, front + 0.03);
    cyl(0.13, 0.08, headMat, side * W * 0.33 - 0.15, 0.55 + 0.28 * H, front + 0.08, Math.PI / 2);
    cyl(0.1, 0.08, headMat, side * W * 0.33 + 0.16, 0.55 + 0.28 * H, front + 0.08, Math.PI / 2);
    bx(0.6, 0.05, 0.05, headMat, side * W * 0.33, 0.72 + 0.28 * H, front + 0.07); // DRL strip
    for (let i = 0; i < 3; i++)
      bx(0.3, 0.16, 0.07, tailMat, side * (W * 0.18 + i * 0.36), 0.6 + 0.24 * H, -half - 0.03);
    cyl(0.09, 0.35, chrome, side * W * 0.34, 0.34, -half - 0.12, Math.PI / 2); // exhaust
    cyl(0.065, 0.36, black, side * W * 0.34, 0.34, -half - 0.13, Math.PI / 2);
  }
  bx(0.7, 0.36, 0.04, stripe, 0, 0.55, -half - 0.04); // plate

  // Wheels with arches, rims, spokes, brake discs.
  wheelRadius = 0.42 * tune.wheelSize;
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 0.95 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bec8, roughness: 0.25, metalness: 0.9 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.35, metalness: 0.85 });
  const wheelZ = [front - 0.85, -half + 0.85];
  for (const [x, z] of [[-W / 2 + 0.02, wheelZ[0]], [W / 2 - 0.02, wheelZ[0]],
                        [-W / 2 + 0.02, wheelZ[1]], [W / 2 - 0.02, wheelZ[1]]] as const) {
    // Fender flare + dark arch lip over each wheel.
    bx(0.24, 0.3 * H, wheelRadius * 2.5, paint, x + Math.sign(x) * 0.04, wheelRadius + 0.32 * H, z);
    const arch = new THREE.Mesh(
      new THREE.TorusGeometry(wheelRadius * 1.16, 0.09, 8, 22, Math.PI), black);
    arch.position.set(x + Math.sign(x) * 0.16, wheelRadius, z);
    arch.rotation.y = Math.PI / 2;
    arch.castShadow = true;
    body.add(arch);

    const pivot = new THREE.Group();
    pivot.position.set(x, wheelRadius, z);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.42, 26), tireMat);
    tire.rotation.z = Math.PI / 2; tire.castShadow = true;
    spin.add(tire);
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelRadius * 0.55, wheelRadius * 0.55, 0.44, 20), discMat);
    disc.rotation.z = Math.PI / 2;
    spin.add(disc);
    const rimRing = new THREE.Mesh(
      new THREE.TorusGeometry(wheelRadius * 0.66, 0.07, 8, 24), rimMat);
    rimRing.rotation.y = Math.PI / 2;
    rimRing.position.x = Math.sign(x) * 0.2;
    spin.add(rimRing);
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, wheelRadius * 1.3, 0.13), rimMat);
      spoke.position.x = Math.sign(x) * 0.2;
      spoke.rotation.x = (i / 5) * Math.PI;
      spin.add(spoke);
    }
    const hubCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.46, 14), trim);
    hubCap.rotation.z = Math.PI / 2;
    spin.add(hubCap);
    pivot.add(spin);
    body.add(pivot);
    wheels.push({ pivot, spin });
  }
  body.traverse((o) => { o.frustumCulled = false; });
  renderer.shadowMap.needsUpdate = true;
}
buildCar();
scene.add(car);
renderer.shadowMap.needsUpdate = true;

// --- state ---------------------------------------------------------------
const pos = new THREE.Vector3(0, 0, -12);
const vel = new THREE.Vector3();
let yaw = 0, yawVel = 0, pitch = 0, roll = 0, pitchVel = 0, rollVel = 0;
let grounded = true, airTime = 0;
// Landed on the roof/side: stays that way until R flips it back. No auto-reset.
let overturned = false;
// Slide latch: once a slope is steep enough to slide on, engine/grip
// stay off until the ground is nearly flat again. Without the latch,
// sliding down into the driveable band lets the engine climb straight
// back up to the slide band — a perpetual yo-yo on the bowl wall with
// the throttle held. Character controllers do the same state latch.
let slideLatch = false;
// Water: sinkAmt eases 0..1 while crawling in the pond too slow to
// plane; skipping is true during a skip hop for the HUD.
let sinkAmt = 0, skipping = false;
// On the spline road right now (grounded on a road level), for the HUD,
// guardrail collision, and headless tests.
let onRoad = false, roadS = 0, roadLat = 0;
const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.code === "Tab") { e.preventDefault(); inspector.classList.toggle("hidden"); }
  if (e.code === "Space") e.preventDefault();
  // R on the ground while overturned = flip upright in place. In the air R
  // is still the front flip (held, in step()). Keydown, not held, so holding
  // R through a bad landing doesn't instantly undo the overturn.
  // R flips upright when overturned on the ground — or clipped into a
  // road/geometry so grounded never quite registers (friend stuck
  // overturned on the spiral). Near the surface + slow counts.
  if (e.code === "KeyR" && overturned
      && (grounded || pos.y - groundHeight(pos.x, pos.z, pos.y) < 2.5)) flipUpright();
  if (e.code === "KeyT" && !e.repeat
      && !(e.target instanceof HTMLInputElement && e.target.type === "text")) reset();
  if (e.code === "KeyU") toggleUnit();
  if (e.code === "KeyC" && !e.repeat &&
      !(e.target instanceof HTMLInputElement && e.target.type === "text")) cycleView();
  const typing = e.target instanceof HTMLInputElement && e.target.type === "text";
  if (e.code === "KeyG" && !e.repeat && !typing) toggleGarage();
  if ((e.code === "F9" || e.code === "Backquote") && !e.repeat && !typing) {
    e.preventDefault(); toggleDebug();
  }
  if (garage && !typing) {
    const stations: Record<string, GarageStation> = {
      Digit1: "drift", Digit2: "jump", Digit3: "spin", Digit4: "water",
    };
    if (stations[e.code]) setGarageStation(stations[e.code]);
  }
  keys.add(e.code);
});
addEventListener("keyup", (e) => keys.delete(e.code));
const down = (...codes: string[]) => codes.some((c) => keys.has(c));

function reset() {
  if (garage) { setGarageStation(garageStation); return; }
  pos.set(0, 0, -12); vel.set(0, 0, 0);
  yaw = yawVel = pitch = roll = pitchVel = rollVel = 0;
  overturned = false;
  slideLatch = false;
  sinkAmt = 0; skipping = false;
  onRoad = false; roadS = 0; roadLat = 0;
  resetProps();
}

// Flip back onto the wheels where you are: same spot, same heading, keep
// whatever speed you still have, small hop so it reads as a flip not a snap.
// Pitch/roll that align the body to the slope under the car, in car frame.
// Reused result object: called several times per physics substep, and
// every caller reads it immediately, so no per-call allocation.
const _slope = { pitch: 0, roll: 0 };
function slopePitchRoll(x: number, z: number): { pitch: number; roll: number } {
  const n = groundNormal(x, z, pos.y);
  const gx = -n.x / n.y, gz = -n.z / n.y; // height gradient
  const slopeFwd = gx * Math.sin(yaw) + gz * Math.cos(yaw);
  const slopeSide = gx * Math.cos(yaw) - gz * Math.sin(yaw);
  _slope.pitch = -Math.atan(slopeFwd);
  _slope.roll = Math.atan(slopeSide);
  return _slope;
}

function flipUpright() {
  const s = slopePitchRoll(pos.x, pos.z);
  const n = groundNormal(pos.x, pos.z, pos.y);
  const steep = slopeAngle(n) > SLOPE_DRIVE;
  // On a steep wall, "upright" is world-up, not wall-aligned, and the
  // hop goes out along the normal (away from the wall) so you clear it
  // and slide/land below instead of re-sticking where you were.
  pitch = steep ? 0 : s.pitch; roll = steep ? 0 : s.roll;
  pitchVel = rollVel = 0;
  overturned = false;
  vel.addScaledVector(n, steep ? 6 : 3);
  vel.y = Math.max(vel.y, 3);
  grounded = false;
  airTime = 0;
}

// Coalesced rebuilds for slider drags (see input.oninput).
const rebuildQueued = { car: false, arena: false };
function queueRebuild(which: "car" | "arena") {
  if (rebuildQueued[which]) return;
  rebuildQueued[which] = true;
  requestAnimationFrame(() => {
    rebuildQueued[which] = false;
    if (which === "car") buildCar(); else buildArena();
  });
}

// --- inspector -----------------------------------------------------------
const inspector = document.getElementById("inspector")!;
const speedEl = document.getElementById("speed")!;
let lastSpeed = -1;
const outputs = new Map<keyof Tuning, HTMLOutputElement>();
const inputs = new Map<keyof Tuning, HTMLInputElement>();
function refreshSliders() {
  for (const [key] of [...SHAPE_SLIDERS, ...SLIDERS, ...ARENA_SLIDERS, ...ROAD_SLIDERS, ...CAMERA_SLIDERS, ...SKY_SLIDERS]) {
    inputs.get(key)!.value = String(tune[key]);
    outputs.get(key)!.textContent = tune[key].toFixed(2).replace(/\.?0+$/, "");
  }
}
{
  const h = document.createElement("h2");
  h.textContent = "Tuning — tweak, export, hand it back";
  inspector.appendChild(h);
  // One shared curve editor, moved under whichever row is open.
  const curvePanel = document.createElement("div");
  curvePanel.className = "curve-panel hidden";
  const curveTitle = document.createElement("div");
  curveTitle.className = "curve-title";
  const curveCanvas = document.createElement("canvas");
  curveCanvas.width = 232; curveCanvas.height = 112;
  curvePanel.append(curveTitle, curveCanvas);
  let openCurve: CurveKey | null = null;
  const CW = 232, CH = 112, PAD = 10, YMAX = 2;
  const toPx = (p: Pt): Pt => [PAD + p[0] * (CW - 2 * PAD), CH - PAD - (p[1] / YMAX) * (CH - 2 * PAD)];
  const fromPx = (x: number, y: number): Pt => [
    Math.min(1, Math.max(0, (x - PAD) / (CW - 2 * PAD))),
    Math.min(YMAX, Math.max(0, ((CH - PAD - y) / (CH - 2 * PAD)) * YMAX)),
  ];
  function drawCurve() {
    if (!openCurve) return;
    const ctx = curveCanvas.getContext("2d")!;
    ctx.clearRect(0, 0, CW, CH);
    ctx.strokeStyle = "#333a5e"; ctx.lineWidth = 1;
    for (const gy of [0, 0.5, 1, 1.5, 2]) {
      const [, py] = toPx([0, gy]);
      ctx.beginPath(); ctx.moveTo(PAD, py); ctx.lineTo(CW - PAD, py); ctx.stroke();
    }
    ctx.fillStyle = "#8a90b8"; ctx.font = "9px system-ui";
    ctx.fillText("2×", 0, toPx([0, 2])[1] + 3);
    ctx.fillText("1×", 0, toPx([0, 1])[1] + 3);
    ctx.fillText("0", 2, toPx([0, 0])[1] + 3);
    const pts = curves[openCurve];
    ctx.strokeStyle = "#e63b2e"; ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach((p, i) => { const [px, py] = toPx(p); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
    ctx.fillStyle = "#f2f0ea";
    for (const p of pts) { const [px, py] = toPx(p); ctx.beginPath(); ctx.arc(px, py, 4, 0, 7); ctx.fill(); }
  }
  let dragIdx = -1;
  const canvasPos = (e: PointerEvent): Pt => {
    const r = curveCanvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (CW / r.width), (e.clientY - r.top) * (CH / r.height)];
  };
  curveCanvas.addEventListener("pointerdown", (e) => {
    if (!openCurve) return;
    const [mx, my] = canvasPos(e);
    const pts = curves[openCurve];
    dragIdx = pts.findIndex((p) => { const [px, py] = toPx(p); return Math.hypot(px - mx, py - my) < 12; });
    if (e.button === 2) { // right-click a middle point deletes it
      if (dragIdx > 0 && dragIdx < pts.length - 1) pts.splice(dragIdx, 1);
      dragIdx = -1; drawCurve(); return;
    }
    if (dragIdx < 0) { // click empty space adds a point there
      const np = fromPx(mx, my);
      dragIdx = pts.findIndex((p) => p[0] > np[0]);
      pts.splice(dragIdx, 0, np);
    }
    curveCanvas.setPointerCapture(e.pointerId);
    drawCurve();
  });
  curveCanvas.addEventListener("pointermove", (e) => {
    if (!openCurve || dragIdx < 0) return;
    const pts = curves[openCurve];
    const [nx, ny] = fromPx(...canvasPos(e));
    const lo = dragIdx === 0 ? 0 : pts[dragIdx - 1][0] + 0.02;
    const hi = dragIdx === pts.length - 1 ? 1 : pts[dragIdx + 1][0] - 0.02;
    pts[dragIdx] = [dragIdx === 0 || dragIdx === pts.length - 1 ? pts[dragIdx][0] : Math.min(hi, Math.max(lo, nx)),
      Math.round(ny * 100) / 100];
    drawCurve();
  });
  curveCanvas.addEventListener("pointerup", () => (dragIdx = -1));
  curveCanvas.addEventListener("contextmenu", (e) => e.preventDefault());
  curveCanvas.addEventListener("dblclick", () => {
    if (openCurve) {
      curves[openCurve] = savedDefault.curves[openCurve].map((p) => [...p] as Pt);
      drawCurve();
    }
  });

  // Collapsible inspector sections; open/closed remembered per section.
  const SECTION_KEY = "hohmanndrift-sections-v1";
  let sectionState: Record<string, boolean> = {};
  try { sectionState = JSON.parse(localStorage.getItem(SECTION_KEY) ?? "{}"); } catch { /* fresh */ }
  const makeSection = (id: string, title: string, defaultOpen: boolean) => {
    const head = document.createElement("button");
    head.className = "section-head";
    head.type = "button";
    const body = document.createElement("div");
    body.className = "section-body";
    let open = sectionState[id] ?? defaultOpen;
    const render = () => {
      head.textContent = `${open ? "\u25be" : "\u25b8"} ${title}`;
      head.setAttribute("aria-expanded", String(open));
      body.classList.toggle("hidden", !open);
    };
    head.onclick = () => {
      open = !open;
      sectionState[id] = open;
      try { localStorage.setItem(SECTION_KEY, JSON.stringify(sectionState)); } catch { /* private mode */ }
      render();
    };
    render();
    inspector.append(head, body);
    return body;
  };

  const makeDefault = document.createElement("button");
  makeDefault.textContent = "Make default";
  makeDefault.title = "Save the current sliders + curves as your default — ↺ and Reset all come back here, even after reload";
  makeDefault.onclick = () => {
    savedDefault = { tuning: { ...tune }, curves: cloneCurves(curves) };
    try { localStorage.setItem(DEFAULT_KEY, JSON.stringify(savedDefault)); } catch { /* private mode: still holds for this session */ }
    makeDefault.textContent = "Default saved ✓";
    setTimeout(() => (makeDefault.textContent = "Make default"), 2000);
  };
  const resetAll = document.createElement("button");
  resetAll.textContent = "Reset all to default";
  resetAll.onclick = () => {
    Object.assign(tune, savedDefault.tuning);
    for (const k of Object.keys(CURVE_X) as CurveKey[])
      curves[k] = savedDefault.curves[k].map((p) => [...p] as Pt);
    buildCar(); buildArena(); updateSky(); refreshSliders(); drawCurve(); persistCar();
  };
  inspector.append(makeDefault, resetAll);

  // Setups: name the current feel, save it, load it back later.
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.placeholder = "Name this setup…";
  nameInput.className = "setup-name";
  const saveSetup = document.createElement("button");
  saveSetup.textContent = "Save setup";
  const setupList = document.createElement("div");
  const applySnapshot = (snap: SavedDefault) => {
    Object.assign(tune, snap.tuning);
    for (const k of Object.keys(CURVE_X) as CurveKey[])
      curves[k] = snap.curves[k].map((p) => [...p] as Pt);
    buildCar(); buildArena(); updateSky(); refreshSliders(); drawCurve(); persistCar();
  };
  const renderSetups = () => {
    setupList.replaceChildren();
    if (!setups.length) {
      const empty = document.createElement("p");
      empty.className = "note";
      empty.textContent = "No setups yet — dial something in, name it, save it.";
      setupList.appendChild(empty);
      return;
    }
    setups.forEach((setup, i) => {
      const row = document.createElement("div");
      row.className = "setup-row";
      const load = document.createElement("button");
      load.className = "setup-load";
      load.textContent = setup.name;
      load.title = `Load "${setup.name}"`;
      load.onclick = () => applySnapshot(setup);
      const rename = document.createElement("button");
      rename.className = "mini"; rename.textContent = "✎"; rename.title = "Rename";
      rename.onclick = () => {
        const next = prompt("Rename setup", setup.name)?.trim();
        if (next) { setup.name = next; persistSetups(); renderSetups(); }
      };
      const del = document.createElement("button");
      del.className = "mini"; del.textContent = "×"; del.title = "Delete";
      del.onclick = () => { setups.splice(i, 1); persistSetups(); renderSetups(); };
      row.append(load, rename, del);
      setupList.appendChild(row);
    });
  };
  saveSetup.onclick = () => {
    const name = nameInput.value.trim() || `Setup ${setups.length + 1}`;
    const snap: Setup = { name, tuning: { ...tune }, curves: cloneCurves(curves) };
    const existing = setups.findIndex((s) => s.name === name);
    if (existing >= 0) setups[existing] = snap; else setups.push(snap);
    persistSetups(); renderSetups();
    nameInput.value = "";
    saveSetup.textContent = existing >= 0 ? "Updated ✓" : "Saved ✓";
    setTimeout(() => (saveSetup.textContent = "Save setup"), 2000);
  };
  nameInput.addEventListener("keydown", (e) => {
    e.stopPropagation(); // typing a name shouldn't drive the car
    if (e.key === "Enter") saveSetup.click();
  });
  nameInput.addEventListener("keyup", (e) => e.stopPropagation());
  makeSection("setups", "Setups", true).append(nameInput, saveSetup, setupList);
  renderSetups();
  const addSliders = (list: SliderDef[], heading: string, id: string, defaultOpen: boolean) => {
    const body = makeSection(id, heading, defaultOpen);
    for (const [key, label, min, max, step, desc] of list) {
    const row = document.createElement("div");
    row.className = "row";
    const lab = document.createElement("label");
    lab.textContent = label;
    const out = document.createElement("output");
    lab.appendChild(out);
    const input = document.createElement("input");
    input.type = "range"; input.min = String(min); input.max = String(max); input.step = String(step);
    input.oninput = () => {
      tune[key] = Number(input.value);
      // Rebuilding geometry on every input tick hitches while dragging;
      // coalesce to at most one rebuild per frame.
      if (list === SHAPE_SLIDERS) { queueRebuild("car"); persistCar(); }
      if (list === ARENA_SLIDERS || list === ROAD_SLIDERS) queueRebuild("arena");
      if (list === SKY_SLIDERS) updateSky();
      refreshSliders();
    };
    const resetBtn = document.createElement("button");
    resetBtn.className = "mini"; resetBtn.textContent = "↺";
    resetBtn.title = `Reset ${label} to your default`;
    resetBtn.onclick = () => {
      tune[key] = savedDefault.tuning[key];
      if (key in CURVE_X)
        curves[key as CurveKey] = savedDefault.curves[key as CurveKey].map((p) => [...p] as Pt);
      if (list === SHAPE_SLIDERS) { buildCar(); persistCar(); }
      if (list === ARENA_SLIDERS || list === ROAD_SLIDERS) buildArena();
      if (list === SKY_SLIDERS) updateSky();
      refreshSliders(); drawCurve();
    };
    row.append(lab, input, resetBtn);
    if (key in CURVE_X) {
      const curveBtn = document.createElement("button");
      curveBtn.className = "mini"; curveBtn.textContent = "∿";
      curveBtn.title = `${label} curve vs ${CURVE_X[key as CurveKey]}`;
      curveBtn.onclick = () => {
        if (openCurve === key) { openCurve = null; curvePanel.classList.add("hidden"); return; }
        openCurve = key as CurveKey;
        curveTitle.textContent = `${label} × vs ${CURVE_X[openCurve]} — drag points, click adds, right-click deletes, double-click resets`;
        descEl.after(curvePanel);
        curvePanel.classList.remove("hidden");
        drawCurve();
      };
      row.appendChild(curveBtn);
    }
    const descEl = document.createElement("p");
    descEl.className = "slider-desc";
    descEl.textContent = desc;
    body.append(row, descEl);
    outputs.set(key, out); inputs.set(key, input);
    }
    return body;
  };
  {
    const shapeBody = addSliders(SHAPE_SLIDERS, "Car shape \u2014 nose first", "shape", true);
    const carDesc = document.createElement("p");
    carDesc.className = "slider-desc";
    carDesc.textContent = "Pick a car — it applies that car's shape below. Sliders still tweak after, and each car remembers how you left it.";
    shapeBody.prepend(makeCarPicker(), carDesc);
  }
  addSliders(SLIDERS, "Driving", "driving", true);
  addSliders(ARENA_SLIDERS, "Arena — bowl + ramps", "arena", false);
  addSliders(ROAD_SLIDERS, "Roads — spiral tower", "roads", false);
  addSliders(CAMERA_SLIDERS, "Camera", "camera", false);
  addSliders(SKY_SLIDERS, "Sky — sun", "sky", false);
  {
    const body = makeSection("graphics", "Graphics — FPS", false);
    const row = document.createElement("div");
    row.className = "row";
    const lab = document.createElement("label");
    lab.textContent = "Render scale (lower = more FPS)";
    const out = document.createElement("output");
    out.textContent = graphics.renderScale.toFixed(2).replace(/\.?0+$/, "");
    lab.appendChild(out);
    const input = document.createElement("input");
    input.type = "range"; input.min = "0.5"; input.max = "2"; input.step = "0.05";
    input.value = String(graphics.renderScale);
    const applyScale = () => {
      graphics.renderScale = Number(input.value);
      out.textContent = graphics.renderScale.toFixed(2).replace(/\.?0+$/, "");
      renderer.setPixelRatio(graphics.renderScale);
      renderer.setSize(innerWidth, innerHeight);
      persistGraphics();
    };
    input.oninput = applyScale;
    const resetBtn = document.createElement("button");
    resetBtn.className = "mini"; resetBtn.textContent = "↺";
    resetBtn.title = "Reset render scale to the default cap";
    resetBtn.onclick = () => {
      graphics.renderScale = Math.min(devicePixelRatio, 1.5);
      input.value = String(graphics.renderScale);
      applyScale();
    };
    row.append(lab, input, resetBtn);
    const gfxDesc = document.createElement("p");
    gfxDesc.className = "slider-desc";
    gfxDesc.textContent = "Resolution the game renders at. Lower = more FPS, softer picture.";
    const shadowRow = document.createElement("label");
    shadowRow.className = "check-row";
    const shadowBox = document.createElement("input");
    shadowBox.type = "checkbox"; shadowBox.checked = graphics.shadows;
    shadowBox.onchange = () => {
      graphics.shadows = shadowBox.checked;
      sun.castShadow = graphics.shadows;
      renderer.shadowMap.needsUpdate = true;
      persistGraphics();
    };
    shadowRow.append(shadowBox, document.createTextNode(" Shadows"));
    const unitBtn = document.createElement("button");
    const renderUnit = () => {
      unitBtn.textContent = `Speed: ${graphics.unit === "mph" ? "mph" : "km/h"} (click to switch)`;
      speedEl.dataset.unit = graphics.unit === "mph" ? "mph" : "km/h";
      lastSpeed = -1; // force HUD redraw in the new unit
    };
    unitBtn.onclick = () => {
      graphics.unit = graphics.unit === "mph" ? "kmh" : "mph";
      persistGraphics(); renderUnit();
    };
    renderUnit();
    renderUnitBtn = renderUnit;
    speedEl.style.pointerEvents = "auto";
    speedEl.style.cursor = "pointer";
    speedEl.title = "Click (or press U) for mph / km/h";
    speedEl.onclick = () => toggleUnit();
    body.append(row, gfxDesc, shadowRow, unitBtn);
  }
  const settingsJson = () => JSON.stringify(
    { car: currentCar, ...tune, curves, default: savedDefault, setups }, null, 2);
  const copyBtn = document.createElement("button");
  copyBtn.textContent = "Copy JSON";
  copyBtn.title = "Copy settings JSON to the clipboard — no download";
  copyBtn.onclick = async () => {
    const json = settingsJson();
    let ok = false;
    try { await navigator.clipboard.writeText(json); ok = true; }
    catch {
      // Clipboard API can be blocked (permissions/focus); fall back to
      // the old textarea + execCommand path before giving up.
      const ta = document.createElement("textarea");
      ta.value = json;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
    }
    copyBtn.textContent = ok ? "Copied — paste it back" : "Copy failed — use Download";
    setTimeout(() => (copyBtn.textContent = "Copy JSON"), 2500);
  };
  const dlBtn = document.createElement("button");
  dlBtn.textContent = "Download JSON";
  dlBtn.title = "Download settings as a .json file";
  dlBtn.onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([settingsJson()], { type: "application/json" }));
    a.download = "hohmanndrift-tuning.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  inspector.append(copyBtn, dlBtn);
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Tab hides this. Make default saves the current sliders + curves as the thing ↺ and Reset all come back to. Setups are named saves of the whole feel. ∿ opens a curve — y multiplies the slider, flat 1× = no change. The move to test: get speed, Shift + steer into a drift, then counter-steer to hold the angle with W feeding it — lift to straighten, or keep steering in past sideways for the full spin.";
  inspector.append(note);
  refreshSliders();
  renderCarPickers();
}

// --- physics -------------------------------------------------------------
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3();
const _groundN = new THREE.Vector3();
let driftAngle = 0;
// Velocity heading + its smoothed rate: angle-control drift holds the
// gap between where the car travels and where the nose points, so it
// needs to know how fast the travel direction itself is rotating.
let prevVelHeading: number | null = null;
let velHeadingRate = 0;

function step(dt: number) {
  const speedNow = Math.hypot(vel.x, vel.y, vel.z);
  const n = Math.min(16, Math.max(1, Math.ceil((speedNow * dt) / 0.25)));
  for (let i = 0; i < n; i++) stepInner(dt / n);
}
function stepInner(dt: number) {
  let jumped = false;
  const throttle = down("KeyW", "ArrowUp") ? 1 : down("KeyS", "ArrowDown") ? -1 : 0;
  // D steers toward screen-right; with nose +z that is negative yaw.
  const steerIn = (down("KeyA", "ArrowLeft") ? 1 : 0) - (down("KeyD", "ArrowRight") ? 1 : 0);
  const handbrake = down("ShiftLeft", "ShiftRight");
  fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
  right.set(-fwd.z, 0, fwd.x);
  const fSpeed = vel.dot(fwd), rSpeed = vel.dot(right);
  const speed = Math.hypot(vel.x, vel.z);
  driftAngle = speed > 3 ? Math.acos(THREE.MathUtils.clamp(fSpeed / speed, -1, 1)) : 0;
  // Signed drift: travel heading minus nose heading. Negative = nose
  // left of travel (an A drift), positive = nose right (a D drift).
  const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const velHeading = speed > 3 ? Math.atan2(vel.x, vel.z) : yaw;
  const signedDrift = speed > 3 ? wrapPi(velHeading - yaw) : 0;
  if (speed > 3 && prevVelHeading !== null && dt > 0) {
    const rawRate = THREE.MathUtils.clamp(wrapPi(velHeading - prevVelHeading) / dt, -8, 8);
    velHeadingRate += (rawRate - velHeadingRate) * (1 - Math.exp(-18 * dt));
  } else if (speed <= 3) {
    velHeadingRate *= Math.exp(-6 * dt);
  }
  prevVelHeading = speed > 3 ? velHeading : null;

  const speedFrac = THREE.MathUtils.clamp(speed / tune.topSpeed, 0, 1);
  const driftFrac = THREE.MathUtils.clamp(driftAngle / (Math.PI / 2), 0, 1);
  // Slope under the car decides how much of a driving surface this is.
  // Copied out of groundNormal's shared result: slopePitchRoll below
  // calls it again and would overwrite the normal mid-step.
  const groundN = grounded ? _groundN.copy(groundNormal(pos.x, pos.z, pos.y)) : null;
  if (groundN) {
    const angle = slopeAngle(groundN);
    if (angle > THREE.MathUtils.degToRad(58)) slideLatch = true;
    else if (angle < THREE.MathUtils.degToRad(40)) slideLatch = false;
  }
  const authority = groundN && !slideLatch
    ? slopeAuthority(slopeAngle(groundN)) : groundN ? 0 : 1;
  // Pond: too slow to plane = you sink and crawl (engine weak, drag
  // strong, body settles into the water). Fast enough = planing hops,
  // handled where the car meets the surface below.
  const pondHere = inPond(pos.x, pos.z);
  const inWater = pondHere || (garage && garageStation === "water");
  const sinkTarget = inWater && grounded && speed < tune.waterSkip ? 1 : 0;
  sinkAmt += (sinkTarget - sinkAmt) * Math.min(1, 3 * dt);
  if (inWater && grounded && speed < tune.waterSkip) {
    vel.x *= Math.exp(-0.85 * dt); vel.z *= Math.exp(-0.85 * dt);
  }
  if (grounded && overturned) {
    // On the roof/side: no engine, no steering, no jump — scrub to a
    // stop and wait for R. But slope gravity still applies, so an
    // overturned car on the bowl wall slides back down to the floor
    // instead of sticking to the wall forever. Friction fades with
    // authority: flat = scrub hard, steep = slide.
    const scrub = 0.35 + 1.85 * authority;
    vel.x *= Math.exp(-scrub * dt); vel.z *= Math.exp(-scrub * dt);
    yawVel *= Math.exp(-scrub * dt);
    yaw = Math.atan2(Math.sin(yaw + yawVel * dt), Math.cos(yaw + yawVel * dt));
    if (groundN) applySlopeGravity(groundN, dt);
    // Balanced-vertical soft-lock: nose-up (or tail/side-up) at 0 mph
    // used to balance forever — overturned, grounded, no torque ever
    // tipped it over. Gravity tips a vertical car toward the nearest
    // flat side; exactly vertical falls back toward its wheels.
    // Roof-down stays roof-down (that's R's job, no auto-righting).
    const tip = (angle: number, velNow: number): [number, number] => {
      const a = Math.atan2(Math.sin(angle), Math.cos(angle));
      if (Math.abs(Math.abs(a) - Math.PI / 2) > 1.35) return [angle, velNow];
      const target = Math.abs(a) <= Math.PI / 2 + 0.02 ? 0 : Math.sign(a) * Math.PI;
      const err = Math.atan2(Math.sin(target - a), Math.cos(target - a));
      // Nudge off exact balance so it always commits to a side.
      const accel = err * 14 + (Math.abs(err) > 1.4 ? -Math.sign(a) * 3 : 0);
      velNow = (velNow + accel * dt) * Math.exp(-1.2 * dt);
      return [a + velNow * dt, velNow];
    };
    [pitch, pitchVel] = tip(pitch, pitchVel);
    [roll, rollVel] = tip(roll, rollVel);
    // Tipped back onto its wheels = not overturned anymore.
    const flat = (a: number) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.35;
    if (flat(pitch) && flat(roll) && Math.hypot(vel.x, vel.z) < 3) overturned = false;
  } else if (grounded) {
    // Engine / brake / reverse. Acceleration multiplies engine force —
    // slider sets overall punch, its curve shapes where in the speed range
    // the punch lives (front-load it for launch, taper it near top speed).
    // Authority scales all of it: on a near-vertical wall the tires have
    // nothing to push against, so throttle does ~nothing and gravity
    // wins. Momentum is untouched — that's what carries you up the wall.
    const engineNow = tune.engine * curveMul("engine", speedFrac) * authority
      * (inWater && speed < tune.waterSkip ? 0.4 : 1);
    if (throttle > 0 && fSpeed < tune.topSpeed)
      vel.addScaledVector(fwd, engineNow * tune.accel * curveMul("accel", speedFrac) * dt);
    if (throttle < 0) vel.addScaledVector(fwd, (fSpeed > 1 ? -engineNow * 1.4 : -engineNow * 0.55) * dt);
    if (handbrake) vel.multiplyScalar(Math.exp(-0.22 * authority * dt));
    vel.x *= Math.exp(-0.12 * dt); vel.z *= Math.exp(-0.12 * dt); // drag

    // Angle-control drift (Alex, 2027-01-01): once sideways, A/D should
    // control the drift ANGLE, not just rotate the car — steer into the
    // slide to add angle, counter-steer to hold it and widen the line,
    // keep countering (especially off throttle) to straighten. Holding
    // W feeds the angle so the drift sustains; lifting lets grip catch.
    // The garage's held speed counts as throttle (S = lift), so the
    // drift station tests the same model as the bowl.
    // Active only forward, moving, on a real driving surface; reversing,
    // steep walls and Drift angle control = 0 keep the old rotation model.
    const angleControl = handbrake && tune.driftAngleControl > 0
      && speed > 9 && fSpeed > -0.35 * speed && authority > 0.35;
    // Near zero angle there's no slide to read a sign from yet, so the
    // steer input itself picks the drift direction (initiation, and
    // flicking through zero into the opposite drift).
    const driftSign = driftAngle > 0.02
      ? (Math.sign(signedDrift) || 1) : (-steerIn || 1);
    // +1 = steering into the slide, -1 = counter-steering, 0 = neutral.
    const steerInto = angleControl ? steerIn * -driftSign : 0;
    const throttleOn = throttle > 0
      || (garage && garageStation !== "jump" && throttle >= 0);

    // Grip: kill sideways velocity. Low while drifting = the car slides
    // along its old line while the nose rotates. That gap is the game.
    // Grip also fades on steep slopes — full grip traversing the bowl
    // wall would cancel the downhill slide and pin the car to the wall.
    let gripNow = (handbrake
      ? tune.driftGrip * curveMul("driftGrip", driftFrac)
      : tune.grip * curveMul("grip", speedFrac)) * authority;
    if (angleControl && driftAngle > 0.14) {
      if (!throttleOn && tune.driftSustain > 0)
        // Lift: grip catches — sideways velocity dies, car straightens.
        gripNow = Math.max(gripNow,
          tune.grip * 0.55 * tune.driftSustain * authority);
      else if (steerInto < 0)
        gripNow *= 1.6; // counter-steer: front bites, line widens
    }
    vel.addScaledVector(right, -rSpeed * (1 - Math.exp(-gripNow * dt)));

    // Steering: heavier car = yaw chases the target slower. Some steering
    // survives on a slide so you can point the nose downhill.
    const speedFactor = THREE.MathUtils.clamp(speed / 9, 0, 1) * (fSpeed < -0.5 ? -1 : 1);
    let targetYawVel = steerIn * tune.steer * curveMul("steer", speedFrac) * speedFactor;
    if (handbrake) targetYawVel = steerIn * tune.driftTurn * curveMul("driftTurn", speedFrac) * Math.max(speedFactor, 0.25);
    // Spin continuation: already sideways and still holding it? Keep rotating
    // past the drift instead of settling. Release Shift to catch grip.
    if (handbrake && steerIn !== 0 && driftAngle > 0.45)
      targetYawVel += steerIn * tune.spin * curveMul("spin", driftFrac);
    let yawChase = tune.weight * curveMul("weight", speedFrac);
    if (angleControl) {
      // Desired rate of change of the drift angle's size, rad/s.
      // Soft cap: adding angle fades out approaching ~83°, so there's
      // a window to catch it — but keep steering in past the cap and
      // it breaks through into the spin, which is still the game.
      const capFade = THREE.MathUtils.clamp((1.45 - driftAngle) / 0.5, 0, 1);
      let angleRate: number;
      if (steerInto > 0) {
        // Into the slide: add angle, snappier while it's still small
        // (initiation / flicking into the opposite drift).
        const initiate = 1 + THREE.MathUtils.clamp(0.5 - driftAngle, 0, 0.5) * 2;
        angleRate = driftAngle > 1.35
          ? 0.6 + tune.spin * 0.35 * curveMul("spin", driftFrac) // break into spin
          : 0.55 * tune.driftAngleControl * initiate * capFade;
      } else if (steerInto < 0) {
        // Counter-steer: angle eases down slowly — that IS holding it
        // (the line widens instead of the car spinning or dying).
        // Keep countering and it walks through zero into the other
        // drift; counter + lift straightens properly.
        angleRate = -0.6 * tune.driftAngleControl;
      } else if (driftAngle > 0.14 && throttleOn) {
        angleRate = 0.06 * tune.driftSustain * capFade; // throttle feeds it
      } else {
        angleRate = 0; // neutral: hold whatever angle you have
      }
      if (!throttleOn && steerInto <= 0 && driftAngle > 0.06)
        // Lift: straighten, harder the more sideways you are.
        angleRate -= (0.7 + driftAngle) * tune.driftSustain;
      // Yaw target that produces that angle rate: the nose must rotate
      // with the travel direction (velHeadingRate) plus/minus the rate
      // the gap itself should grow or shrink.
      targetYawVel = velHeadingRate - driftSign * angleRate;
      // Direct chase: angle control through the heavy weight lag would
      // oscillate around the target angle instead of holding it.
      yawChase = Math.max(yawChase, 8 * tune.driftAngleControl);
    }
    targetYawVel *= 0.35 + 0.65 * authority;
    yawVel += (targetYawVel - yawVel) * (1 - Math.exp(-yawChase * dt));
    yaw = Math.atan2(Math.sin(yaw + yawVel * dt), Math.cos(yaw + yawVel * dt));

    // Garage constant-speed stations: speed magnitude is held for you
    // (direction still comes from grip/steering above), so drift angle
    // is the only variable. W/S raises/lowers the held speed instead of
    // throttling — that's how the water station crosses the skip line.
    if (garage && garageStation !== "jump") {
      garageSpeed = THREE.MathUtils.clamp(garageSpeed + throttle * 22 * dt, 5, tune.topSpeed);
      const spNow = Math.hypot(vel.x, vel.z);
      if (spNow > 0.1) {
        // Set magnitude directly: a blended chase sags below target
        // because grip keeps eating sideways speed at big drift angles.
        vel.x *= garageSpeed / spNow; vel.z *= garageSpeed / spNow;
      } else {
        vel.x = Math.sin(yaw) * garageSpeed;
        vel.z = Math.cos(yaw) * garageSpeed;
      }
    }

    // Slope physics: gravity pulls along the surface (slows you up the
    // bowl wall, speeds you back down), and velocity is constrained to
    // the surface tangent — so riding up the wall rotates your velocity
    // skyward. At the lip that velocity is your launch. Same on ramps.
    const n = groundN!;
    applySlopeGravity(n, dt);
    // Steep-climb scrub: velocity projection onto the tangent preserves
    // full speed up a near-vertical wall, and slope gravity (22) is
    // weak next to current top speed (120) — a wall charge rocketed
    // straight up to ~2x wall height, hung, and fell back into the
    // same spot, forever. Bleed speed while climbing past the drive
    // angle, proportional to how steep and how much of the velocity is
    // uphill. Traversing/carving keeps its speed; climbing pays.
    if (authority < 1 && vel.y > 0) {
      const spd = Math.hypot(vel.x, vel.y, vel.z) || 1;
      const scrub = Math.exp(-1.5 * (1 - authority) * (vel.y / spd) * dt);
      vel.multiplyScalar(scrub);
    }

    // Planing: grounded in the pond at skip speed = the surface throws
    // you into a hop. Each landing back on the water bounces again
    // (below) until speed bleeds under the threshold and you sink.
    if (inWater && speed >= tune.waterSkip && !overturned) {
      vel.y = 4 + speed * 0.06;
      grounded = false; airTime = 0; skipping = true;
      splash(pos.x, pos.z, 0.8);
    } else if (down("Space")) {
      vel.addScaledVector(n, tune.jump);
      grounded = false; airTime = 0; jumped = true;
    }
    // Body aligns to the slope, plus a little lean into drift.
    const sp = slopePitchRoll(pos.x, pos.z);
    const wrapA = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    roll += wrapA(sp.roll + (handbrake ? -steerIn * 0.06 : steerIn * 0.04) - roll) * Math.min(1, 14 * dt);
    pitch += wrapA(sp.pitch - pitch) * Math.min(1, 14 * dt);
    pitch = wrapA(pitch); roll = wrapA(roll);
  } else {
    airTime += dt;
    const airSpinNow = tune.airSpin * curveMul("airSpin", airTime / 1.5) * 3.2;
    // Q rolls left, E rolls right (Alex: they were backwards).
    if (down("KeyQ")) rollVel -= airSpinNow * dt;
    if (down("KeyE")) rollVel += airSpinNow * dt;
    if (down("KeyR")) pitchVel -= airSpinNow * dt;
    if (down("KeyF")) pitchVel += airSpinNow * dt;
    // Landing forgiveness, part 1: wheels-down magnetism in the air.
    // A spring torque toward the nearest upright (pitch/roll error
    // wrapped to ±π, so a completed flip settles instead of unwinding),
    // strongest on pitch — landing on the nose or tail should tip back
    // onto the wheels, that's the ask. Guards so it never fights intent:
    // holding a flip/roll key turns it off entirely, fast rotation
    // (mid-flip) fades it out, and past ~126° off upright (roof-down)
    // there's no torque at all — it won't magically un-flip you.
    // Near the ground and falling it ramps up and angular damping
    // rises with it, so the last moment settles instead of bouncing
    // into a roof landing. Air leveling slider = overall strength
    // (0 = old raw physics), its curve shapes it over air time;
    // Landing forgiveness scales the near-ground ramp + landing window.
    const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const clearance = pos.y - groundHeight(pos.x, pos.z, pos.y);
    const nearGround = vel.y < 0
      ? THREE.MathUtils.clamp(1 - clearance / (10 + 3 * tune.landingForgive), 0, 1) : 0;
    const flipping = down("KeyQ", "KeyE", "KeyR", "KeyF");
    const levelNow = flipping ? 0
      : tune.airLevel * curveMul("airLevel", airTime / 1.5)
        * (1 + nearGround * 1.6 * tune.landingForgive);
    // PD spring, not just a pull: the derivative term brakes rotation
    // as you approach upright, so releasing a flip at nose-down doesn't
    // carry momentum through level into a roof landing. Releasing the
    // key is the intent signal — while held, none of this applies.
    const dampRate = flipping ? 0.7
      : 0.7 + Math.min(tune.airLevel, 3) * 0.9
        + nearGround * 2.2 * tune.landingForgive * Math.min(tune.airLevel, 3) / 1.5;
    rollVel *= Math.exp(-dampRate * dt); pitchVel *= Math.exp(-dampRate * dt);
    if (levelNow > 0) {
      const lvl = Math.min(levelNow, 3.5);
      const torque = (err: number, velNow: number, kp: number, kd: number) => {
        // Roof-down: no rescue — but forgiveness widens how far past
        // sideways still gets pulled back (126° at 0, ~155° at max).
        if (Math.abs(err) > Math.min(2.7, 2.2 + 0.15 * tune.landingForgive)) return 0;
        const spinFade = THREE.MathUtils.clamp(1 - Math.abs(velNow) / 9, 0.25, 1);
        return (err * kp * spinFade - velNow * kd) * lvl;
      };
      pitchVel += torque(wrapPi(-pitch), pitchVel, 22, 6) * dt;
      rollVel += torque(wrapPi(-roll), rollVel, 11, 4) * dt;
    }
    // Cap flip/roll speed (~2 flips/sec at default) so a held key can't
    // build rotation no landing could ever catch.
    const maxSpin = tune.airSpin * 1.8;
    pitchVel = THREE.MathUtils.clamp(pitchVel, -maxSpin, maxSpin);
    rollVel = THREE.MathUtils.clamp(rollVel, -maxSpin, maxSpin);
    roll += rollVel * dt; pitch += pitchVel * dt;
    // Wrap every step: flipping a bunch must not accumulate unbounded
    // angles. Big pitch/roll values lose float precision, grounded
    // alignment then unwinds them the long way (car spinning in place
    // for seconds), and in first person the car could vanish from
    // frame. Wrapped, a completed flip is just upright again.
    pitch = wrapPi(pitch); roll = wrapPi(roll);
    // Air turn: A/D alone is gentle steering, but Shift+A/D spins flat
    // as fast as the ground drift-spin (drift rotation + spin
    // continuation, same curves) — Alex: the air spin should match
    // holding Shift on the ground. No steer input = yawVel just carries
    // and slowly bleeds off, so releasing Shift mid-spin keeps rotating
    // instead of snapping straight. Air turn spin slider scales the
    // Shift rate; 0 turns it off.
    if (steerIn !== 0) {
      const targetYawVel = handbrake
        ? steerIn * tune.airTurn * (tune.driftTurn * curveMul("driftTurn", speedFrac)
            + tune.spin * curveMul("spin", driftFrac))
        : steerIn * tune.steer * curveMul("steer", speedFrac);
      // Chase the target fast enough to feel direct, slow enough that
      // the spin builds like it does on the ground (weight dial).
      yawVel += (targetYawVel - yawVel)
        * (1 - Math.exp(-Math.max(tune.weight, 2.5) * 1.6 * dt));
    } else {
      yawVel *= Math.exp(-0.35 * dt);
    }
    yaw = Math.atan2(Math.sin(yaw + yawVel * dt), Math.cos(yaw + yawVel * dt)); // spin carries into the air, wrapped
    // Jump curve = gravity multiplier over hold time while Space is held and
    // rising. Dip it mid-curve for hang time. Letting go early = heavier
    // gravity = short hop. Falling is always plain gravity.
    const gravity = vel.y > 0
      ? 22 * (down("Space") ? curveMul("jump", airTime / 0.7) : 1.6)
      : 22;
    vel.y -= gravity * dt;
  }

  const wasGrounded = grounded || jumped;
  const prevX = pos.x, prevZ = pos.z, prevY = pos.y;
  const prevRamp = rampHeightAt(pos.x, pos.z);
  pos.addScaledVector(vel, dt);
  // Omni-treadmill: velocity is real, position isn't — the car stays
  // centered and the pad texture scrolls under it (frame()). The
  // displacement the pin throws away is exactly what the TV ghost
  // travels, accumulated per substep so its path matches the
  // treadmill car's would-be path, not an end-of-frame approximation.
  if (garage) {
    ghostDelta.x += pos.x - GARAGE_CENTER.x;
    ghostDelta.z += pos.z - GARAGE_CENTER.z;
    pos.x = GARAGE_CENTER.x; pos.z = GARAGE_CENTER.z;
  }
  // Guardrails: low rails on the elevated road. Grounded only — jump
  // them to leave. Soft wall: clamp the lateral offset, kill the
  // outward velocity, keep the along-road speed so you slide along the
  // rail instead of bouncing off it. Open where the road meets the
  // floor (centerY < 5) so entry/exit merge freely.
  if (wasGrounded && !jumped && !overturned && onRoad && tune.guardrails > 0) {
    const hit = roadQuery(pos.x, pos.z, prevY, roadHalf() + 2.5);
    if (hit && hit.centerY > 5) {
      const limit = roadHalf() - 1.8; // car half-width inside the rail
      if (Math.abs(hit.lat) > limit) {
        const sign = Math.sign(hit.lat);
        pos.x -= hit.sideX * (hit.lat - sign * limit);
        pos.z -= hit.sideZ * (hit.lat - sign * limit);
        const vSide = vel.x * hit.sideX + vel.z * hit.sideZ;
        if (Math.sign(vSide) === sign) {
          vel.x -= hit.sideX * vSide * 1.08; // kill + slight bounce back
          vel.z -= hit.sideZ * vSide * 1.08;
        }
      }
    }
  }
  // Road pillars / tower column: simple circle push-out while under the
  // deck, so the concrete is solid from the bowl floor too.
  for (const pillar of garage ? [] : roadPillars) {
    if (pos.y > pillar.top - 1.5) continue;
    const dx = pos.x - pillar.x, dz = pos.z - pillar.z;
    const d = Math.hypot(dx, dz), minD = pillar.r + 1.6;
    if (d < minD && d > 0.01) {
      const nx = dx / d, nz = dz / d;
      pos.x = pillar.x + nx * minD;
      pos.z = pillar.z + nz * minD;
      const vIn = vel.x * nx + vel.z * nz;
      if (vIn < 0) { vel.x -= nx * vIn * 1.15; vel.z -= nz * vIn * 1.15; }
    }
  }
  let gh = groundHeight(pos.x, pos.z, pos.y);
  // Swept landing: roadQuery only counts decks at/just below the car's
  // current height, so falling fast onto the spiral could tunnel
  // through a deck between steps and drop to the floor (or clip into
  // the road). If a surface sat between last step's height and this
  // step's, that surface is the landing, however fast the fall.
  if (!wasGrounded && vel.y < 2 && prevY > pos.y) {
    const swept = surfaceAt(pos.x, pos.z, prevY).h;
    if (swept > gh && swept <= prevY + 1.2) gh = swept;
  }
  // Meeting the pond surface from the air: fast + shallow = skip bounce
  // (keep most speed, hop again); slow or steep = crash in and sink.
  // Bounce leaves pos.y above the floor with vel.y > 0, so the landing
  // logic below correctly keeps the car airborne.
  if (!wasGrounded && inPond(pos.x, pos.z) && pos.y <= WATER_Y + 0.05 && vel.y <= 0.5) {
    const horiz = Math.hypot(vel.x, vel.z);
    if (horiz >= tune.waterSkip && vel.y > -horiz * 0.6) {
      pos.y = WATER_Y + 0.05;
      vel.y = Math.max(4, -vel.y * 0.5 + horiz * 0.06);
      vel.x *= 0.97; vel.z *= 0.97;
      skipping = true;
      splash(pos.x, pos.z, 1);
    } else if (vel.y < -3 || horiz < tune.waterSkip) {
      splash(pos.x, pos.z, 1.6);
      vel.x *= 0.55; vel.z *= 0.55; vel.y = 0;
      pos.y = gh; grounded = true; airTime = 0; skipping = false;
      sinkAmt = Math.max(sinkAmt, 0.7);
    }
  }
  if (!inPond(pos.x, pos.z) && !(garage && garageStation === "water")) skipping = false;
  // Ramp backs/sides are cliffs, not slopes: don't teleport up them.
  if (wasGrounded && !jumped && rampHeightAt(pos.x, pos.z) - prevRamp > 1.2) {
    pos.x = prevX; pos.z = prevZ;
    vel.x *= 0.3; vel.z *= 0.3;
    gh = groundHeight(pos.x, pos.z, pos.y);
  }
  // Depenetration / step limit: if the ground rose far more this substep
  // than your own vertical velocity explains, you drove into a cliff
  // face (ramp side, wall at a bad angle), not up a slope. Standard
  // character-controller move: push back out along the downhill
  // direction and kill the into-surface velocity, keeping the
  // along-surface part — you slide along the face instead of embedding
  // in it or teleporting up it. Riding a real slope never triggers
  // this: tangent velocity means the rise matches vel.y.
  if (wasGrounded && !jumped && gh - pos.y > 0.6 + Math.max(0, vel.y) * dt
      // ...but not while climbing a steep wall: there the ground rising
      // fast IS the wall, and pushing back downhill made the lip sticky
      // and bouncy. Ramp backs (horizontal velocity into a cliff) still
      // trigger it — vel.y is ~0 there.
      && !(vel.y > 3 && slopeAngle(groundNormal(pos.x, pos.z, pos.y)) > SLOPE_SLIDE)) {
    const n = groundNormal(pos.x, pos.z, pos.y);
    const gradMag = Math.hypot(n.x, n.z) / Math.max(n.y, 0.05);
    const push = Math.min(2, (gh - pos.y - 0.6) / Math.max(gradMag, 1));
    const gl = Math.hypot(n.x, n.z) || 1;
    pos.x += (n.x / gl) * push; // normal's horizontal part points downhill
    pos.z += (n.z / gl) * push;
    if (vel.dot(n) < 0) vel.addScaledVector(n, -vel.dot(n));
    gh = groundHeight(pos.x, pos.z, pos.y);
    if (gh > pos.y + 0.6) { pos.x = prevX; pos.z = prevZ; pos.y = Math.max(prevY, groundHeight(pos.x, pos.z, pos.y)); gh = groundHeight(pos.x, pos.z, pos.y); }
  }
  if (wasGrounded && !jumped) {
    if (gh < pos.y - 0.4) {
      // Ground fell away — ramp lip or crest. Keep the tangent velocity
      // the slope gave you; that's the airtime. Bowl-wall crest gets the
      // same vert-lip treatment as below: this path bypassed it, so a
      // full-speed wall charge launched straight up at full vy, hung
      // over the lip, and fell back into the same spot. Damp the
      // vertical, kill outward radial, arc back into the bowl.
      grounded = false; airTime = 0;
      const rNow = Math.hypot(pos.x, pos.z);
      if (rNow > tune.arenaSize && vel.y > 5
          && slopeAngle(groundNormal(prevX, prevZ, prevY)) > 1.0) {
        const rx = pos.x / (rNow || 1), rz = pos.z / (rNow || 1);
        const vr = vel.x * rx + vel.z * rz;
        const inward = Math.max(8, vel.y * 0.3);
        vel.x -= vr * rx + inward * rx;
        vel.z -= vr * rz + inward * rz;
        vel.y *= 0.52;
      }
    } else {
      pos.y = gh - 0.55 * sinkAmt; // settled into the pond when sunk
      grounded = true;
      // Bowl lip: slope near-vertical and still moving up fast = launch
      // before the rim flattens your velocity. Slow = you stay on the
      // wall and gravity slides you back down.
      const n = groundNormal(pos.x, pos.z, pos.y);
      if (Math.acos(THREE.MathUtils.clamp(n.y, -1, 1)) > 1.25 && vel.y > 5) {
        // Vert lip, faked like a skate bowl: the lip throws you up, not
        // out. Outward velocity dies, you get a nudge back into the bowl,
        // and vertical keeps a bit over half — full speed into the wall
        // would otherwise sail clean over the rim and land in the void.
        const r = Math.hypot(pos.x, pos.z) || 1;
        const rx = pos.x / r, rz = pos.z / r;
        const vr = vel.x * rx + vel.z * rz;
        const inward = Math.max(8, vel.y * 0.3);
        vel.x -= vr * rx + inward * rx;
        vel.z -= vr * rz + inward * rz;
        vel.y *= 0.62;
        grounded = false; airTime = 0;
      }
    }
  } else if (pos.y <= gh && vel.y < 2) {
    // Landing (not while rising through a slope after a jump/launch).
    // Deep penetration (fell fast onto a steep face): push out downhill
    // before snapping, so the car ends up on the surface, not in it.
    if (gh - pos.y > 1.5) {
      const n0 = groundNormal(pos.x, pos.z, pos.y);
      const gl = Math.hypot(n0.x, n0.z);
      if (gl > 0.01) {
        const push = Math.min(3, (gh - pos.y) * 0.6);
        pos.x += (n0.x / gl) * push;
        pos.z += (n0.z / gl) * push;
        gh = groundHeight(pos.x, pos.z, pos.y);
      }
    }
    if (airTime > 0.15) {
      // Near the slope's own pitch/roll counts as landed on the wheels —
      // landing back on the bowl wall aligned with it is a landing, not
      // a crash. Way off = overturned, stays that way until R.
      // Exception, the steep-wall bug: past the slide angle the slope's
      // pitch is 60-80°, so a perfectly upright car reads as "way off"
      // and got marked overturned, then stuck to the wall. On a slide
      // slope, judge against world up instead: upright-ish = you land
      // and slide down; roof-down = overturned (and still slides).
      const sp = slopePitchRoll(pos.x, pos.z);
      // norm wraps to ±π correctly for BOTH signs (JS % keeps the sign,
      // so a bare ((a+π) % 2π) - π reads a completed -360° roll as
      // ~344° off upright — every negative rotation landed "flipped").
      const norm = (a: number) => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const off = (a: number) => Math.abs(norm(a));
      const steep = slopeAngle(groundNormal(pos.x, pos.z, pos.y)) > SLOPE_DRIVE;
      // Landing forgiveness, part 2: the wheels-down window widens
      // with the slider (default 1: pitch ~80° off still counts, so a
      // nose/tail landing tips onto the wheels instead of overturning;
      // 0 = the old ~52° window). Pitch gets more slack than roll.
      const forgive = tune.landingForgive;
      const fWin = 1 - Math.exp(-forgive / 1.5); // diminishing: max forgive ~100° pitch, never roof
      const landed = steep
        ? off(pitch) < 1.1 + 0.55 * fWin && off(roll) < 1.1 + 0.4 * fWin
        : off(pitch - sp.pitch) < 0.9 + 0.85 * fWin
          && off(roll - sp.roll) < 0.9 + 0.6 * fWin;
      if (landed) {
        // Don't snap pitch/roll to an 80° wall in one frame; grounded
        // slope alignment eases the body over as it slides. On flat-ish
        // ground keep a slice of the landing angle so a nose-first
        // touchdown visibly tips down onto the wheels instead of
        // teleporting level — grounded alignment (14/s) eats the rest.
        if (!steep) {
          pitch = sp.pitch + norm(pitch - sp.pitch) * 0.35;
          roll = sp.roll + norm(roll - sp.roll) * 0.35;
        }
        overturned = false;
      } else {
        vel.x *= 0.45; vel.z *= 0.45;
        pitch = norm(pitch); roll = norm(roll);
        overturned = true;
      }
      pitchVel = rollVel = 0;
    }
    pos.y = gh;
    // Kill the into-ground part of velocity, keep the along-slope part —
    // landing on the wall turns into sliding/riding down it.
    const n = groundNormal(pos.x, pos.z, pos.y);
    if (vel.dot(n) < 0) vel.addScaledVector(n, -vel.dot(n));
    grounded = true;
  } else {
    grounded = false;
  }
  // Refresh drift angle from the final velocity/yaw: it was computed
  // at substep start for the curves, but HUD/guides/TV ghost read it
  // after the step — a stale angle made the field car read ~2° off
  // the treadmill car while drifting. Next substep recomputes it
  // before use, so physics is unchanged.
  {
    const spEnd = Math.hypot(vel.x, vel.z);
    const fEnd = vel.x * Math.sin(yaw) + vel.z * Math.cos(yaw);
    driftAngle = spEnd > 3
      ? Math.acos(THREE.MathUtils.clamp(fEnd / spEnd, -1, 1)) : 0;
  }
  const surfNow = surfaceAt(pos.x, pos.z, pos.y);
  onRoad = grounded && surfNow.road;
  if (surfNow.road) { roadS = surfNow.s; roadLat = surfNow.lat; }
  // Any residual offset later substep logic pushed into pos (landing
  // depenetration etc.) also belongs to the ghost; re-pin for the
  // next substep so the treadmill car never leaves the pad center.
  if (garage) {
    ghostDelta.x += pos.x - GARAGE_CENTER.x;
    ghostDelta.z += pos.z - GARAGE_CENTER.z;
    pos.x = GARAGE_CENTER.x; pos.z = GARAGE_CENTER.z;
  }
  if (down("KeyT")) reset();
  // Out-of-world recovery: NaN state, fell through everything, or
  // launched clean out of the bowl = back to spawn instead of falling
  // forever / stuck in geometry with no way back. T also always works.
  if (!garage && (!Number.isFinite(pos.x + pos.y + pos.z + vel.x + vel.y + vel.z + pitch + roll + yaw)
      || pos.y < -60
      || Math.hypot(pos.x, pos.z) > tune.arenaSize + wallRun() + 400)) {
    reset();
  }
}

// --- loop ----------------------------------------------------------------
const stats = document.getElementById("stats")!;
let fpsFrames = 0, fpsTime = 0, fps = 0;
let lastStats = "", smokeAcc = 0, lastHudMs = 0;
// Frame-pacing debug overlay (F9 / `): frame ms avg/p95/max, ticks per
// frame, interpolation alpha, camera distance, draw calls. Jitter at
// high refresh is a pacing problem, and pacing you can't see is pacing
// you guess at — this makes Alex's 165 Hz reportable in one glance.
let debugOn = false, debugAcc = 0, ticksLastFrame = 0, shadowUpdates = 0;
let lastFrameMs = 0;
const frameMsRing = new Float32Array(240);
let frameMsIdx = 0, frameMsCount = 0;
const debugEl = document.createElement("div");
debugEl.id = "debug";
debugEl.className = "hidden";
document.body.appendChild(debugEl);
function toggleDebug() {
  debugOn = !debugOn;
  debugEl.classList.toggle("hidden", !debugOn);
}
function frameMsStats() {
  const n = Math.min(frameMsCount, frameMsRing.length);
  if (!n) return { avg: 0, p95: 0, max: 0 };
  const arr = Array.from(frameMsRing.slice(0, n)).sort((a, b) => a - b);
  return {
    avg: arr.reduce((s, v) => s + v, 0) / n,
    p95: arr[Math.min(n - 1, Math.floor(n * 0.95))],
    max: arr[n - 1],
  };
}
const camTarget = new THREE.Vector3();
// Spring chase camera state. An anchor point sits behind the car at the
// desired distance/height; the camera is a spring chasing that anchor
// (the Unreal/Unity/Godot chase cam), so it lags in turns and you see the
// car rotate inside the frame. Two guards keep the old push/pull pumping
// from coming back: the desired distance itself only drifts slowly
// (speed/spin inputs are low-passed, distance state eases at ~0.45/s),
// and after the spring integrates, horizontal distance is held inside a
// generous band around that slow desired value — the spring shapes the
// path, the band owns the distance.
let camYaw = 0, camDistState = -1, camHeightState = 0;
let camSpeedFrac = 0, camSpinAmt = 0;
const camPos = new THREE.Vector3();
const camVel = new THREE.Vector3();
const camAnchor = new THREE.Vector3();
const camLookOffset = new THREE.Vector3();
const camLookPoint = new THREE.Vector3();
// Previous-tick camera state + interpolated render camera, same deal
// as the car pose: the spring integrates in the physics tick (fixed
// dt, physics anchor), rendering draws prev->current by alpha. The
// spring used to integrate per rendered frame with jittery frame dt
// chasing an interpolated anchor — two clocks beating against each
// other (120 Hz tick vs 165 Hz display = 15 Hz beat), which read as
// back-forward jitter even though the car pose itself was even.
const prevCamPos = new THREE.Vector3(), prevCamLookOffset = new THREE.Vector3();
let prevCamYaw = 0, prevCamSpeedFrac = 0, prevCamFov = 62, camFov = 62;
const renderCamPos = new THREE.Vector3(), renderCamLookOffset = new THREE.Vector3();
let renderCamSpeedFrac = 0, renderCamFov = 62;
const _sunDir = new THREE.Vector3(), _sunF = new THREE.Vector3();
const _sunR = new THREE.Vector3(), _sunU = new THREE.Vector3();
const _off = new THREE.Vector3(), _look = new THREE.Vector3();
const _qYaw = new THREE.Quaternion(), _qBody = new THREE.Quaternion();
const _upAxis = new THREE.Vector3(0, 1, 0);
// Tiny hooks so headless tests can read camera distance/lag/framing.
(window as unknown as { __camDist: () => number }).__camDist = () =>
  Math.hypot(camera.position.x - renderPos.x, camera.position.z - renderPos.z);
(window as unknown as { __camYawErr: () => number }).__camYawErr = () =>
  Math.atan2(Math.sin(yaw - camYaw), Math.cos(yaw - camYaw));
(window as unknown as { __carScreen: () => [number, number] }).__carScreen = () => {
  const v = new THREE.Vector3(renderPos.x, renderPos.y + 0.7, renderPos.z).project(camera);
  return [v.x, v.y];
};
(window as unknown as { __state: () => unknown }).__state = () => ({
  x: pos.x, y: pos.y, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z,
  yaw, yawVel, pitch, roll, grounded, overturned,
  r: Math.hypot(pos.x, pos.z), gh: groundHeight(pos.x, pos.z, pos.y),
  sinkAmt, skipping, inPond: inPond(pos.x, pos.z),
  pond: { ...pond },
  onRoad, roadS, roadLat, roadLength, roadTopY,
  garage, garageStation, garageSpeed, garageTarget,
  garageCamPreset, garageCamAz, garageCamEl, garageCamDist, tv: graphics.tv,
  ghost: { x: ghostPos.x, y: ghostPos.y, z: ghostPos.z,
    vx: ghostVel.x, vy: ghostVel.y, vz: ghostVel.z,
    yaw: ghostYaw, pitch: ghostPitch, roll: ghostRoll, tvCamYaw, tvCamY,
    groundY: ghostGroundY, airH: Math.max(0, ghostPos.y - ghostGroundY),
    speed: Math.hypot(ghostVel.x, ghostVel.z),
    driftDeg: (() => { const s = Math.hypot(ghostVel.x, ghostVel.z);
      return s > 3 ? THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(
        (ghostVel.x * Math.sin(ghostYaw) + ghostVel.z * Math.cos(ghostYaw)) / s, -1, 1))) : 0; })() },
  garageHold, garageBestHold, garageSpinCum,
  driftDeg: THREE.MathUtils.radToDeg(driftAngle),
  signedDriftDeg: (() => { const s = Math.hypot(vel.x, vel.z);
    return s > 3 ? THREE.MathUtils.radToDeg(Math.atan2(
      Math.sin(Math.atan2(vel.x, vel.z) - yaw),
      Math.cos(Math.atan2(vel.x, vel.z) - yaw))) : 0; })(),
});
(window as unknown as { __teleport: (x: number, z: number, y: number) => void }).__teleport =
  (x, z, y) => { pos.set(x, groundHeight(x, z), z); vel.set(0, 0, 0); yaw = y; yawVel = 0; pitch = roll = 0; overturned = false; slideLatch = false; grounded = true; };
(window as unknown as { __props: () => unknown }).__props = () =>
  props.map((pr) => ({ kind: pr.kind, x: pr.mesh.position.x, y: pr.mesh.position.y,
    z: pr.mesh.position.z, vx: pr.vel.x, vy: pr.vel.y, vz: pr.vel.z,
    moved: Math.hypot(pr.mesh.position.x - pr.home.x, pr.mesh.position.z - pr.home.z) }));
(window as unknown as { __launch: (vx: number, vz: number, vy?: number) => void }).__launch =
  (vx, vz, vy = 0) => { vel.set(vx, vy, vz); if (vy > 0) { grounded = false; airTime = 0; } };
(window as unknown as { __road: () => unknown }).__road = () => ({
  length: roadLength, topY: roadTopY, samples: roadSamples.length,
  points: roadSamples.map((r) => [r.x, r.y, r.z, r.s]),
});
// Place the car on the road at arc length s, facing along it, at speed.
(window as unknown as { __teleportRoad: (s: number, speed?: number) => void }).__teleportRoad =
  (s, speed = 0) => {
    const sm = roadSamples.reduce((best, r) =>
      Math.abs(r.s - s) < Math.abs(best.s - s) ? r : best, roadSamples[0]);
    pos.set(sm.x, sm.y + 0.05, sm.z);
    yaw = Math.atan2(sm.tx, sm.tz);
    vel.set(sm.tx * speed, sm.ty * speed, sm.tz * speed);
    yawVel = pitchVel = rollVel = 0;
    pitch = roll = 0;
    overturned = false; slideLatch = false; grounded = true;
    onRoad = true; roadS = sm.s; roadLat = 0;
  };
(window as unknown as { __debugState: () => unknown }).__debugState = () => ({
  fps, frameMs: frameMsStats(), ticksLastFrame, alpha: renderAlpha,
  physDt: PHYS_DT, camDist: Math.hypot(camera.position.x - renderPos.x,
    camera.position.z - renderPos.z),
  calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
  shadowUpdates, debugOn,
});
(window as unknown as { __setDebug: (on: boolean) => void }).__setDebug =
  (on) => { if (on !== debugOn) toggleDebug(); };
(window as unknown as { __view: () => string }).__view = () => graphics.view;
(window as unknown as { __physSteps: () => number }).__physSteps = () => physSteps;
// Render-interpolation hooks: interpolated pose + alpha, so headless
// tests can prove frame-to-frame motion is even, not 1-step/3-step jumps.
(window as unknown as { __renderState: () => unknown }).__renderState = () => ({
  x: renderPos.x, y: renderPos.y, z: renderPos.z,
  vx: renderVel.x, vy: renderVel.y, vz: renderVel.z,
  yaw: renderYaw, pitch: renderPitch, roll: renderRoll, alpha: renderAlpha,
  camX: camera.position.x, camY: camera.position.y, camZ: camera.position.z,
});
(window as unknown as { __setOrientation: (p: number, r: number, o: boolean) => void })
  .__setOrientation = (p, r, o) => { pitch = p; roll = r; pitchVel = rollVel = 0; overturned = o; grounded = true; vel.set(0, 0, 0); };
(window as unknown as {
  __garage: (station?: GarageStation, speed?: number, target?: number) => void;
}).__garage = (station, speed, target) => {
  if (!garage) toggleGarage();
  if (station) setGarageStation(station);
  if (speed !== undefined) {
    garageSpeed = speed;
    const sp = Math.hypot(vel.x, vel.z);
    if (sp > 0.1) { vel.x *= speed / sp; vel.z *= speed / sp; }
    else vel.set(Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed);
  }
  if (target !== undefined) { garageTarget = target; renderGaragePanel(); }
};
(window as unknown as {
  __garageCam: (preset?: GarageCamPreset, tv?: boolean) => void;
}).__garageCam = (preset, tv) => {
  if (preset) setGarageCam(preset);
  if (tv !== undefined) { graphics.tv = tv; persistGraphics(); renderGaragePanel(); }
};
(window as unknown as { __garageOff: () => void }).__garageOff =
  () => { if (garage) toggleGarage(); };
(window as unknown as { __camPitch: () => number }).__camPitch = () => {
  const d = camera.getWorldDirection(new THREE.Vector3());
  return THREE.MathUtils.radToDeg(Math.asin(-d.y)); // degrees looking down
};

// Fixed-timestep physics: 240 steps/sec of simulated time, however
// fast frames render. Physics used to run once per rendered frame with
// that frame's dt, so anything that changed frame rate — first person
// vs chase view, TV feed, a busy scene — slightly changed how the car
// drove. Now the same inputs over the same simulated time give the
// same result in every view; rendering just samples the state. Debt
// beyond 0.1s is dropped (slow-motion under heavy lag, not a spiral).
// 240, not 120: Alex's display is 165 Hz, and a tick slower than the
// refresh means some frames draw a pose interpolated toward a tick
// that hasn't happened yet in display time — the alpha sawtooth beats
// against the refresh (165 vs 120 = 15 Hz) and reads as back-forward
// jitter. Tick at/above refresh keeps every frame advancing into
// fresh simulation. Cost is roughly neutral: step() substeps by
// distance travelled, so halving dt roughly halves substeps per tick.
const PHYS_DT = 1 / 240;
let physAcc = 0, physSteps = 0;
// Render interpolation (the dragging/shaking fix): physics ticks at a
// fixed 240 Hz, but displays don't — a 60 Hz frame is ~4 ticks, a
// 165 Hz frame ~1.45, and rAF jitter makes the tick count per frame
// alternate. Drawing the raw physics pose made the car advance in
// uneven jumps even though the simulation itself was smooth. So keep
// the previous tick's pose and draw the blend prev->current by the
// accumulator remainder. Costs up to one tick (4.2 ms) of visual
// latency, buys even motion at any refresh rate. Physics state
// (pos/vel/yaw...) is untouched; only the mesh, camera and effects
// read the render pose. The camera spring lives in the tick too and
// interpolates the same way — frame-domain camera vs tick-domain car
// was the remaining beat at 165 Hz.
const prevPos = pos.clone(), prevVel = vel.clone();
let prevYawS = yaw, prevPitchS = pitch, prevRollS = roll;
const renderPos = pos.clone(), renderVel = vel.clone();
let renderYaw = yaw, renderPitch = pitch, renderRoll = roll;
let renderAlpha = 0;
const _wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
function snapshotPrevTick() {
  prevPos.copy(pos); prevVel.copy(vel);
  prevYawS = yaw; prevPitchS = pitch; prevRollS = roll;
  prevCamPos.copy(camPos); prevCamLookOffset.copy(camLookOffset);
  prevCamYaw = camYaw; prevCamSpeedFrac = camSpeedFrac; prevCamFov = camFov;
  for (const pr of props) {
    pr.prevPos.copy(pr.physPos);
    pr.prevQuat.copy(pr.physQuat);
  }
}
function computeRenderPose() {
  renderAlpha = THREE.MathUtils.clamp(physAcc / PHYS_DT, 0, 1);
  // Teleport/reset/out-of-world recovery inside a tick: don't smear
  // the car across the arena interpolating from where it was.
  if (prevPos.distanceToSquared(pos) > 16
      || Math.abs(_wrapPi(yaw - prevYawS)) > 0.75
      || Math.abs(_wrapPi(pitch - prevPitchS)) > 0.75
      || Math.abs(_wrapPi(roll - prevRollS)) > 0.75) {
    snapshotPrevTick();
    // Camera may not have snapped yet (reset from a key event lands
    // between ticks) — don't smear it across the arena either.
    prevCamPos.copy(camPos); prevCamLookOffset.copy(camLookOffset);
    prevCamYaw = camYaw; prevCamSpeedFrac = camSpeedFrac; prevCamFov = camFov;
    renderAlpha = 1;
  }
  renderPos.lerpVectors(prevPos, pos, renderAlpha);
  renderVel.lerpVectors(prevVel, vel, renderAlpha);
  renderYaw = prevYawS + _wrapPi(yaw - prevYawS) * renderAlpha;
  renderPitch = prevPitchS + _wrapPi(pitch - prevPitchS) * renderAlpha;
  renderRoll = prevRollS + _wrapPi(roll - prevRollS) * renderAlpha;
  renderCamPos.lerpVectors(prevCamPos, camPos, renderAlpha);
  renderCamLookOffset.lerpVectors(prevCamLookOffset, camLookOffset, renderAlpha);
  renderCamSpeedFrac = prevCamSpeedFrac
    + (camSpeedFrac - prevCamSpeedFrac) * renderAlpha;
  renderCamFov = prevCamFov + (camFov - prevCamFov) * renderAlpha;
  for (const pr of props) {
    if (pr.prevPos.distanceToSquared(pr.physPos) > 16) {
      pr.prevPos.copy(pr.physPos); pr.prevQuat.copy(pr.physQuat);
    }
    pr.mesh.position.lerpVectors(pr.prevPos, pr.physPos, renderAlpha);
    pr.mesh.quaternion.slerpQuaternions(pr.prevQuat, pr.physQuat, renderAlpha);
  }
}
// Chase-camera spring, stepped in the physics tick with fixed dt and
// the physics pose as anchor, then interpolated for rendering like
// the car. It used to integrate per rendered frame: at 165 Hz the
// frame-domain spring chasing a tick-interpolated anchor beat at
// |165-120| = 15 Hz — back-forward jitter that wasn't there before
// interpolation, because before, camera and car shared one clock.
function stepCamera(dt: number) {
  const speed = Math.hypot(vel.x, vel.z);
  const smooth = Math.max(tune.camSmooth, 0.05);
  const damp = (rate: number) => 1 - Math.exp(-(rate / smooth) * dt);
  camSpeedFrac += (THREE.MathUtils.clamp(speed / tune.topSpeed, 0, 1) - camSpeedFrac) * damp(0.6);
  camSpinAmt += (THREE.MathUtils.clamp(Math.abs(yawVel) / 3, 0, 1) - camSpinAmt) * damp(0.6);
  const desiredDist = Math.max(tune.camMinDist,
    tune.camDist * curveMul("camDist", camSpeedFrac)
    + tune.camSpeedZoom * camSpeedFrac
    + tune.camSpinPull * camSpinAmt);
  const desiredHeight = tune.camHeight * curveMul("camHeight", camSpeedFrac);
  const viewFov = garage ? 55 : graphics.view === "cockpit" ? 70
    : graphics.view === "bumper" ? 68 : graphics.view === "hood" ? 66 : 62;
  const targetFov = viewFov
    + (garage ? 0 : tune.fovKick * curveMul("fovKick", camSpeedFrac) * camSpeedFrac);
  if (camDistState < 0) { // first tick / garage reframe: start at desired
    camYaw = yaw; camDistState = desiredDist; camHeightState = desiredHeight;
    camPos.set(pos.x - Math.sin(camYaw) * camDistState, pos.y + camHeightState,
      pos.z - Math.cos(camYaw) * camDistState);
    camVel.set(0, 0, 0);
    camLookOffset.set(0, 0, 0);
    camFov = targetFov;
    prevCamPos.copy(camPos); prevCamLookOffset.copy(camLookOffset);
    prevCamYaw = camYaw; prevCamSpeedFrac = camSpeedFrac; prevCamFov = camFov;
  }
  // Anchor heading follows the car with lag, so in a spin the anchor
  // (and camera) stay put while the car rotates inside the frame.
  // Garage too: behind the CAR, not behind the velocity.
  const yawErr = Math.atan2(Math.sin(yaw - camYaw), Math.cos(yaw - camYaw));
  camYaw += yawErr * damp(garage ? 9 : 3.6);
  camDistState += (desiredDist - camDistState) * damp(0.45);
  camHeightState += (desiredHeight - camHeightState) * damp(0.9);
  camAnchor.set(
    pos.x - Math.sin(camYaw) * camDistState,
    pos.y + camHeightState,
    pos.z - Math.cos(camYaw) * camDistState,
  );
  // Teleport (T reset): snap instead of springing across the lot.
  if (camPos.distanceTo(camAnchor) > camDistState * 3) {
    camPos.copy(camAnchor); camVel.set(0, 0, 0); camYaw = yaw;
    prevCamPos.copy(camPos); prevCamYaw = camYaw;
  }
  // Critically-damped spring by default, damping against velocity
  // relative to the anchor (which moves with the car) — damping
  // against world velocity leaves a steady-state trail that grows
  // with speed, i.e. the camera pulling back on every acceleration.
  // Garage anchor doesn't translate, so its velocity is zero there.
  const k = tune.camSpring / smooth;
  const c = 2 * Math.sqrt(k) * tune.camDamping;
  const anchorVx = garage ? 0 : vel.x;
  const anchorVy = garage ? 0 : vel.y;
  const anchorVz = garage ? 0 : vel.z;
  const sub = Math.max(1, Math.ceil(dt * 480)), sdt = dt / sub;
  for (let i = 0; i < sub; i++) {
    camVel.x += (k * (camAnchor.x - camPos.x) - c * (camVel.x - anchorVx)) * sdt;
    camVel.y += (k * (camAnchor.y - camPos.y) - c * (camVel.y - anchorVy)) * sdt;
    camVel.z += (k * (camAnchor.z - camPos.z) - c * (camVel.z - anchorVz)) * sdt;
    camPos.addScaledVector(camVel, sdt);
  }
  // Distance band: radial clamp around the slow desired distance, so
  // throttle/brake/steering can't pump the camera in and out. Kill
  // the radial spring velocity the clamp overrules, or the spring
  // buzzes against the band edge.
  const dx = camPos.x - pos.x, dz = camPos.z - pos.z;
  const horiz = Math.hypot(dx, dz);
  const banded = THREE.MathUtils.clamp(horiz, Math.max(2, camDistState - 1.25), camDistState + 1.25);
  if (horiz > 0.001 && banded !== horiz) {
    camPos.x = pos.x + (dx / horiz) * banded;
    camPos.z = pos.z + (dz / horiz) * banded;
    const nx = dx / horiz, nz = dz / horiz;
    const radial = (camVel.x - anchorVx) * nx + (camVel.z - anchorVz) * nz;
    if ((banded < horiz && radial > 0) || (banded > horiz && radial < 0)) {
      camVel.x -= radial * nx;
      camVel.z -= radial * nz;
    }
  }
  const camFloorY = groundHeight(camPos.x, camPos.z, pos.y) + 1.1;
  if (camPos.y < camFloorY) { // never under the bowl
    camPos.y = camFloorY;
    if (camVel.y < anchorVy) camVel.y = anchorVy;
  }
  // Velocity lookahead offset, smoothed as an OFFSET only (lerping a
  // world aim point trails it behind the car in turns). None on the
  // treadmill: the car isn't going anywhere.
  tmp.copy(vel).multiplyScalar(garage ? 0 : tune.camLookahead);
  tmp.y = 0;
  if (tmp.length() > 3.5) tmp.setLength(3.5);
  camLookOffset.lerp(tmp, damp(6));
  camFov += (targetFov - camFov) * damp(garage ? 3 : 1.2);
}
function frame(nowMs: number = performance.now()) {
  requestAnimationFrame(frame);
  // Frame dt from the rAF timestamp (the vsync/presentation time),
  // not performance.now() inside the callback: callback execution
  // jitter added straight into alpha, and at 165 Hz 1 ms of callback
  // jitter is 16% of a frame — visible as uneven advance even with a
  // perfect display cadence.
  const frameDt = lastFrameMs > 0 ? Math.max(0, (nowMs - lastFrameMs) / 1000) : 1 / 60;
  lastFrameMs = nowMs;
  frameMsRing[frameMsIdx] = frameDt * 1000;
  frameMsIdx = (frameMsIdx + 1) % frameMsRing.length;
  frameMsCount++;
  const hudDue = nowMs - lastHudMs >= 66; // DOM text at ~15 Hz, not per frame
  if (hudDue) lastHudMs = nowMs;
  const dt = Math.min(frameDt, 1 / 30); // visual smoothing / readouts
  const prevYaw = yaw, prevPitch = pitch, prevRoll = roll;
  const wasGroundedFrame = grounded, prevAirTime = airTime;
  physAcc = Math.min(physAcc + frameDt, 0.1);
  // Props: mesh holds last frame's interpolated pose; restore the
  // physics pose before stepping (updateProps treats mesh as state).
  for (const pr of props) {
    pr.mesh.position.copy(pr.physPos);
    pr.mesh.quaternion.copy(pr.physQuat);
  }
  ticksLastFrame = 0;
  while (physAcc >= PHYS_DT) {
    snapshotPrevTick();
    step(PHYS_DT);
    if (!garage) updateProps(PHYS_DT);
    for (const pr of props) {
      pr.physPos.copy(pr.mesh.position);
      pr.physQuat.copy(pr.mesh.quaternion);
    }
    stepCamera(PHYS_DT);
    physAcc -= PHYS_DT;
    physSteps++;
    ticksLastFrame++;
  }
  computeRenderPose();
  if (garage) {
    // Treadmill ground scrolls opposite velocity; car never leaves center.
    garagePadTex.offset.x += (renderVel.x * dt) / TILE;
    garagePadTex.offset.y -= (renderVel.z * dt) / TILE;
    // Arena car on the TV: the treadmill car's exact state,
    // translating through the bowl. Position advances by the exact
    // per-substep displacement the treadmill pin discarded (not
    // end-of-frame vel*dt, which led the true path whenever velocity
    // was rotating mid-frame — i.e. exactly while drifting/spinning).
    // Velocity/yaw/pitch/roll are copied verbatim. Height is real
    // ground (bowl/ramps/road, ignoring the garage flat override)
    // plus however high the treadmill car is jumping; the road-level
    // reference is the ground itself, so jumping under the tower
    // doesn't snap the ghost onto a loop above it. Driving it out of
    // the bowl entirely restarts it at the entry point.
    ghostPos.x += ghostDelta.x;
    ghostPos.z += ghostDelta.z;
    ghostDelta.x = 0; ghostDelta.z = 0;
    ghostVel.copy(vel);
    ghostYaw = yaw; ghostPitch = pitch; ghostRoll = roll;
    if (Math.hypot(ghostPos.x, ghostPos.z) > tune.arenaSize + wallRun() + 60) {
      if (garageSaved) ghostPos.set(garageSaved.x, garageSaved.y, garageSaved.z);
      else ghostPos.set(GARAGE_CENTER.x, 0, GARAGE_CENTER.z);
      ghostGroundY = groundHeight(ghostPos.x, ghostPos.z, ghostPos.y, true);
    }
    ghostGroundY = groundHeight(ghostPos.x, ghostPos.z, ghostGroundY, true);
    ghostPos.y = ghostGroundY + pos.y;
    const dYaw = Math.atan2(Math.sin(yaw - prevYaw), Math.cos(yaw - prevYaw));
    if (garageStation === "spin" && down("ShiftLeft", "ShiftRight"))
      garageSpinCum += Math.abs(dYaw);
    if (wasGroundedFrame && !grounded) {
      garageAirPeak = pos.y; garagePitchCum = 0; garageRollCum = 0;
    }
    if (!grounded) {
      garageAirPeak = Math.max(garageAirPeak, pos.y);
      garagePitchCum += Math.abs(Math.atan2(Math.sin(pitch - prevPitch), Math.cos(pitch - prevPitch)));
      garageRollCum += Math.abs(Math.atan2(Math.sin(roll - prevRoll), Math.cos(roll - prevRoll)));
    }
    if (!wasGroundedFrame && grounded && prevAirTime > 0.15)
      garageLastLanding = overturned ? "overturned — R to flip" : "landed on wheels";
    const driftDeg = THREE.MathUtils.radToDeg(driftAngle);
    const inZone = garageStation === "drift" && grounded && !overturned
      && down("ShiftLeft", "ShiftRight")
      && Math.abs(driftDeg - garageTarget) <= 7;
    garageHold = inZone ? garageHold + dt : 0;
    garageBestHold = Math.max(garageBestHold, garageHold);
    if (garageStation === "drift") {
      const velHeading = Math.atan2(vel.x, vel.z);
      const tRad = THREE.MathUtils.degToRad(garageTarget);
      garageGuideL.rotation.y = velHeading + tRad;
      garageGuideR.rotation.y = velHeading - tRad;
      garageGuideMat.color.setHex(inZone ? 0x37e08b : 0xffb02e);
    }
    const spd = Math.hypot(vel.x, vel.z);
    const conv = graphics.unit === "mph" ? 2.23694 : 3.6;
    const unit = graphics.unit === "mph" ? "mph" : "km/h";
    const held = `${Math.round(garageSpeed * conv)} ${unit}`;
    const readout = garageStation === "drift"
      ? `drift ${Math.round(driftDeg)}° · target ${garageTarget}° (±7°)${inZone ? " · IN ZONE" : ""}\n` +
        `hold ${garageHold.toFixed(1)}s · best ${garageBestHold.toFixed(1)}s\n` +
        `held speed ${held} (W/S) · hold Shift + steer, nose on a guide line`
      : garageStation === "jump"
      ? `${grounded ? "grounded" : `air ${airTime.toFixed(2)}s`} · peak ${garageAirPeak.toFixed(1)}\n` +
        `rotation pitch ${(garagePitchCum / (Math.PI * 2)).toFixed(2)} flips · roll ${(garageRollCum / (Math.PI * 2)).toFixed(2)}\n` +
        `last landing: ${garageLastLanding}\nSpace jump · Q/E roll · R/F flip · Shift+A/D air spin`
      : garageStation === "spin"
      ? `spins ${(garageSpinCum / (Math.PI * 2)).toFixed(2)} · drift ${Math.round(driftDeg)}°\n` +
        `held speed ${held} (W/S) · hold Shift + steer and don't let go`
      : `speed ${Math.round(spd * conv)} ${unit} · skip needs ${Math.round(tune.waterSkip * conv)} ${unit}\n` +
        `${skipping ? "skipping!" : spd < tune.waterSkip ? "sinking — W to speed up past the line" : "planing…"}\n` +
        `held speed ${held} (W/S crosses the threshold)`;
    if (hudDue && readout !== garageReadout.textContent) garageReadout.textContent = readout;
  }
  // Tire smoke off the rear wheels while drifting (rate by drift angle).
  if (grounded && !overturned && tune.smoke > 0) {
    const spNow = Math.hypot(vel.x, vel.z);
    if (spNow > 10 && driftAngle > 0.3) {
      smokeAcc += dt * 110 * tune.smoke * Math.min(1, driftAngle / 1.2);
      const fx2 = Math.sin(renderYaw), fz2 = Math.cos(renderYaw);
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        spawnP(
          renderPos.x - fx2 * tune.bodyLength * 0.32 + fz2 * side * tune.bodyWidth * 0.42,
          renderPos.y + 0.35,
          renderPos.z - fz2 * tune.bodyLength * 0.32 - fx2 * side * tune.bodyWidth * 0.42,
          -vel.x * 0.12 + (Math.random() - 0.5) * 2, 1.2 + Math.random() * 1.6,
          -vel.z * 0.12 + (Math.random() - 0.5) * 2,
          0.7 + Math.random() * 0.7, 2.2 + Math.random() * 2, 5, -1.5, 0.32,
          0.78, 0.78, 0.82);
      }
    }
  }
  updateParticles(dt);
  updateWind(dt, Math.min(1, Math.hypot(renderVel.x, renderVel.z) / tune.topSpeed));
  if (waterMat) waterMat.opacity = 0.76 + 0.07 * Math.sin(performance.now() / 480);

  car.position.copy(renderPos);
  car.rotation.y = renderYaw;
  body.rotation.set(renderPitch, 0, renderRoll);
  const wheelSpin = renderVel.dot(fwd.set(Math.sin(renderYaw), 0, Math.cos(renderYaw))) * dt / wheelRadius;
  const steerInput = (down("KeyA", "ArrowLeft") ? 1 : 0) - (down("KeyD", "ArrowRight") ? 1 : 0);
  wheels.forEach((w, i) => {
    w.spin.rotation.x += wheelSpin;
    if (i < 2) w.pivot.rotation.y +=
      (steerInput * 0.42 - w.pivot.rotation.y) * Math.min(1, dt * 14);
  });
  // Negative: A (steerInput +1) must turn the wheel left on screen.
  if (steeringWheel) steeringWheel.rotation.z +=
    (-steerInput * 1.9 - steeringWheel.rotation.z) * Math.min(1, dt * 10);

  // Chase camera: spring state stepped in the tick (stepCamera),
  // drawn interpolated prev->current by the same alpha as the car, so
  // camera and car share one clock at any refresh rate.
  const speed = Math.hypot(renderVel.x, renderVel.z);
  camera.position.copy(renderCamPos);
  // Aim at the car itself (+ smoothed lookahead offset from the tick).
  // Pitch lock: final look point keeps the aim x/z (car centered) but
  // its height derives from the Camera pitch slider angle, so pitch
  // never tilts just because the car started moving.
  camTarget.set(renderPos.x + renderCamLookOffset.x, renderPos.y,
    renderPos.z + renderCamLookOffset.z);
  const pitchAngle = THREE.MathUtils.degToRad(
    tune.camPitch * curveMul("camPitch", renderCamSpeedFrac));
  camLookPoint.copy(camTarget);
  const lookHoriz = Math.hypot(camLookPoint.x - camera.position.x,
    camLookPoint.z - camera.position.z);
  camLookPoint.y = camera.position.y - Math.tan(pitchAngle) * lookHoriz;
  camera.up.set(0, 1, 0);
  camera.lookAt(camLookPoint);
  if (Math.abs(camera.fov - renderCamFov) > 0.01) {
    camera.fov = renderCamFov;
    camera.updateProjectionMatrix();
  }
  // In-car views (hood / cockpit / bumper): bolted to the car, so they
  // pitch and roll with it — barrel roll from the driver's seat included.
  // The chase spring above keeps running underneath, so switching back
  // to chase is seamless. Offsets are car-local (nose +z) and scale off
  // the shape sliders via carDims, so a longer nose moves the bumper cam.
  for (const o of cockpitHide) o.visible = graphics.view !== "cockpit";
  if (graphics.view !== "chase") {
    const cs2 = tune.cabinSize, W2 = tune.bodyWidth;
    const halfL = tune.bodyLength / 2;
    if (graphics.view === "cockpit") {
      // Clamped inside the body: at extreme shapes (The Bean: cabin
      // all the way back, narrow, tall) the raw offset sat behind the
      // car / inside the roof, so geometry filled the view.
      _off.set(
        THREE.MathUtils.clamp(-W2 * 0.23, -W2 / 2 + 0.28, W2 / 2 - 0.28),
        Math.min(carDims.topY + 0.72 * cs2, carDims.cabinTop - 0.18 * cs2),
        THREE.MathUtils.clamp(tune.cabinPos - 0.42 * cs2, -halfL + 0.55, carDims.front - 1.2));
      _look.set(_off.x, carDims.topY + 0.5 * cs2, carDims.front + 10);
    } else if (graphics.view === "hood") {
      // Over the hood itself, ahead of the windshield at any shape —
      // cabin-relative placement clipped into the glass on the
      // The Bean (cabin -1.6) and blocked the view.
      const hoodZ = Math.max(tune.cabinPos + 0.8 * cs2, carDims.front - (1.6 + tune.nose) * 0.45);
      _off.set(0, carDims.topY + 0.55 + 0.35 * tune.bodyHeight, hoodZ);
      _look.set(0, carDims.topY - 0.25, carDims.front + 8);
    } else {
      _off.set(0, 0.72, carDims.front + 0.3);
      _look.set(0, 0.5, carDims.front + 12);
    }
    // Camera rides the exact quaternion the car mesh is drawn with
    // (car yaw * body pitch/roll), not a recomputed Euler — after a
    // bunch of flips the two could disagree and the car left the
    // first-person frame entirely.
    const carQuat = _qYaw.copy(car.quaternion).multiply(body.quaternion);
    camera.position.copy(renderPos).add(_off.applyQuaternion(carQuat));
    camera.up.set(0, 1, 0).applyQuaternion(carQuat);
    camera.lookAt(tmp.copy(renderPos).add(_look.applyQuaternion(carQuat)));
  }
  // Shadow camera follows the car, texel-snapped in light space, and
  // the map re-renders every frame. It used to snap to a 4-unit world
  // grid and re-render only on snap: at driving speed that's a heavier
  // frame every 4 units (a pacing spike ~10x/sec, right at the edge
  // of a 165 Hz budget = dropped frames = judder) plus shadow edges
  // crawling sub-texel at each snap. Every-frame update makes frame
  // cost consistent; texel snapping (target moves in whole shadow
  // texels along the light's right/up axes) keeps shadow edges stable
  // in the world while the camera follows.
  if (graphics.shadows) {
    sunDirection(_sunDir);
    _sunF.copy(_sunDir).negate();
    _sunR.crossVectors(_sunF, _upAxis).normalize();
    _sunU.crossVectors(_sunR, _sunF);
    const texel = (sun.shadow.camera.right - sun.shadow.camera.left)
      / sun.shadow.mapSize.x;
    const pr = renderPos.dot(_sunR), pu = renderPos.dot(_sunU);
    sun.target.position.copy(renderPos)
      .addScaledVector(_sunR, Math.round(pr / texel) * texel - pr)
      .addScaledVector(_sunU, Math.round(pu / texel) * texel - pu);
    sun.position.copy(sun.target.position).addScaledVector(_sunDir, 180);
    renderer.shadowMap.needsUpdate = true;
    shadowUpdates++;
  }
  sky.position.copy(camera.position); // dome centered on the viewer
  if (garage) {
    // Detached observer: fixed orbit around the pad, watching the car
    // on the treadmill (and the TV wall behind it). The chase spring
    // above keeps running underneath so exiting is seamless; in-car
    // views don't apply in here.
    for (const o of cockpitHide) o.visible = true;
    const ce = Math.cos(garageCamEl);
    camera.position.set(
      GARAGE_CENTER.x + Math.sin(garageCamAz) * ce * garageCamDist,
      1.6 + Math.sin(garageCamEl) * garageCamDist,
      GARAGE_CENTER.z + Math.cos(garageCamAz) * ce * garageCamDist);
    camera.up.set(0, 1, 0);
    camera.lookAt(GARAGE_CENTER.x, 2.4, GARAGE_CENTER.z);
    // FOV 55 comes from the tick camera state (garage target), already
    // applied above via renderCamFov.
    sky.position.copy(camera.position);
    if (graphics.tv) renderTvFeed(); // every frame: feed matches the pad
  }

  fpsFrames++; fpsTime += frameDt; // real frame time: capped dt reported ~30fps even at 700ms frames
  if (fpsTime >= 0.5) { fps = Math.round(fpsFrames / fpsTime); fpsFrames = 0; fpsTime = 0; }
  // HUD DOM at ~15 Hz and only when the text changes: at 165 Hz,
  // per-frame textContent writes (speed/drift integers change most
  // frames while driving) force style/layout/paint work in the same
  // budget the frame needs to present on time.
  if (hudDue) {
    const sliding = grounded && !overturned && (slideLatch ||
      slopeAuthority(slopeAngle(groundNormal(renderPos.x, renderPos.z, renderPos.y))) < 0.5);
    const waterText = skipping && inPond(renderPos.x, renderPos.z) ? " · skipping!"
      : sinkAmt > 0.4 ? " · sunk — too slow to skip, crawl out or T" : "";
    const statsText = `${fps} fps · ${garage ? `garage ${garageCamPreset} cam (drag/C)` : `${graphics.view} cam (C)`}${garage ? ` · GARAGE ${garageStation} (G exit)` : ""} · drift ${Math.round(THREE.MathUtils.radToDeg(driftAngle))}°${grounded ? "" : " · air"}${onRoad ? " · road" : ""}${waterText}${sliding ? " · sliding — too steep to drive" : ""}${overturned ? " · overturned — R to flip" : ""}`;
    if (statsText !== lastStats) { lastStats = statsText; stats.textContent = statsText; }
    const speedShown = Math.round(speed * (graphics.unit === "mph" ? 2.23694 : 3.6));
    if (speedShown !== lastSpeed) { lastSpeed = speedShown; speedEl.textContent = String(speedShown); }
  }
  renderer.render(scene, camera);
  if (debugOn) {
    debugAcc += frameDt;
    if (debugAcc >= 0.25) {
      debugAcc = 0;
      const fm = frameMsStats();
      debugEl.textContent =
        `${fps} fps · frame ${fm.avg.toFixed(2)}ms avg · p95 ${fm.p95.toFixed(2)} · max ${fm.max.toFixed(2)}\n` +
        `tick ${Math.round(1 / PHYS_DT)} Hz · ${ticksLastFrame} ticks/frame · alpha ${renderAlpha.toFixed(2)}\n` +
        `cam dist ${Math.hypot(camera.position.x - renderPos.x, camera.position.z - renderPos.z).toFixed(2)} · ` +
        `calls ${renderer.info.render.calls} · tris ${renderer.info.render.triangles}\n` +
        `shadow updates ${shadowUpdates} · F9 debug off`;
    }
  }
}
camera.position.set(0, 5, -24);
updateSky();
frame();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
