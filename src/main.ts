import * as THREE from "three";
import "./style.css";

// hohmanndrift v0.8.0 — movement prototype.
// The whole point: drift into a turn and keep going, into a spin, out the
// other side still moving. Velocity, facing, grip and rotation are separate
// dials on purpose — real tire physics fights that move, so we fake it.

type Tuning = {
  engine: number; accel: number; topSpeed: number; grip: number; driftGrip: number;
  steer: number; driftTurn: number; spin: number; jump: number;
  airSpin: number; airLevel: number; landingForgive: number; weight: number; camDist: number; camHeight: number; fovKick: number;
  camSpeedZoom: number; camMinDist: number; camSpinPull: number; camSmooth: number;
  camSpring: number; camDamping: number; camLookahead: number; camPitch: number;
  nose: number; bodyLength: number; bodyWidth: number; bodyHeight: number;
  cabinPos: number; cabinSize: number; wheelSize: number;
  arenaSize: number; wallHeight: number; wallSteepness: number; rampHeight: number;
};
// Camera defaults stay near-fixed: speed/spin pullback is a slow drift of
// a unit or so, not a pump on every throttle or steering input.
const CAM = {
  camSpeedZoom: 1, camMinDist: 8, camSpinPull: 1, camSmooth: 1,
  // Spring chase: stiffness is the spring constant (omega = sqrt of it),
  // damping 1 = critically damped (fastest settle, no overshoot).
  camSpring: 45, camDamping: 1, camLookahead: 0, camPitch: 17,
};

// Alex's handback 2027-01-01 — still feeling it out, not locked. These are
// the starting defaults until Alex hits "Make default", which saves their
// own sliders + curves in localStorage; ↺ and Reset all return to that.
const DEFAULTS: Tuning = {
  engine: 60, accel: 1, topSpeed: 90, grip: 7, driftGrip: 0.5,
  steer: 2.15, driftTurn: 3.95, spin: 4.1, jump: 13.75,
  airSpin: 8.5, airLevel: 3, landingForgive: 2, weight: 4, camDist: 11.5, camHeight: 6.8, fovKick: 0,
  ...CAM,
  nose: 2.6, bodyLength: 4.95, bodyWidth: 2.8, bodyHeight: 1.8,
  cabinPos: 0.45, cabinSize: 1.35, wheelSize: 1.3,
  // Bowl arena: flat radius, lip height, steepness (wall run = height /
  // steepness), ramp lip height. Arena sliders rebuild the bowl live.
  // Alex maxed all four 2026-12-31, so these are the defaults and the
  // slider ranges now go past them.
  arenaSize: 180, wallHeight: 30, wallSteepness: 2.2, rampHeight: 8,
};
const tune: Tuning = { ...DEFAULTS };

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
// --- your default --------------------------------------------------------
// "Make default" snapshots every slider + curve into localStorage. That
// snapshot is what ↺ per-slider and "Reset all to default" go back to, and
// it's where the game starts on reload. No snapshot yet = Alex's handback
// values above with flat curves.
type SavedDefault = { tuning: Tuning; curves: Record<CurveKey, Pt[]> };
// v2: Alex's 2027-01-01 handback supersedes the old saved default, so
// the game actually starts at the values above. Setups are untouched.
const DEFAULT_KEY = "hohmanndrift-default-v2";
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
  ["bodyWidth", "Body width", 1.4, 3.4, 0.05, "How wide the car is."],
  ["bodyHeight", "Body height", 0.6, 2.4, 0.05, "How tall the body sits."],
  ["cabinPos", "Cabin position", -1.6, 0.9, 0.05, "Slides the cabin forward or back."],
  ["cabinSize", "Cabin size", 0.6, 1.6, 0.05, "How big the cabin is."],
  ["wheelSize", "Wheel size", 0.6, 1.8, 0.05, "How big the wheels are."],
];
const SLIDERS: SliderDef[] = [
  ["engine", "Engine", 8, 90, 1, "Raw push from the motor."],
  ["accel", "Acceleration (launch punch)", 0, 3, 0.05, "How hard it launches off the line."],
  ["topSpeed", "Top speed", 15, 120, 1, "Fastest the car will go."],
  ["grip", "Grip", 1, 16, 0.1, "How hard tires hold the road normally."],
  ["driftGrip", "Grip while drifting", 0, 5, 0.1, "Tire hold while Shift-drifting. Low = slidey."],
  ["steer", "Steering", 0.5, 3.5, 0.05, "How sharply it turns."],
  ["driftTurn", "Drift rotation", 0.5, 5, 0.05, "How fast the car rotates in a drift."],
  ["spin", "Spin continuation", 0, 5, 0.05, "Extra rotation past sideways — the full spin."],
  ["jump", "Jump", 3, 20, 0.25, "How hard Space launches you up."],
  ["airSpin", "Air roll / flip speed", 1, 10, 0.1, "How fast Q/E/R/F rotate you in the air."],
  ["airLevel", "Air leveling (wheels-down help)", 0, 6, 0.05, "Pulls the car wheels-down in the air. 0 = off."],
  ["landingForgive", "Landing forgiveness", 0, 4, 0.05, "How crooked a landing still counts as landed."],
  ["weight", "Weight (higher = heavier)", 0.5, 8, 0.1, "Heavier = slower to change direction."],
];
const ARENA_SLIDERS: SliderDef[] = [
  ["arenaSize", "Arena size (flat radius)", 60, 260, 5, "Radius of the flat bowl floor."],
  ["wallHeight", "Bowl wall height", 6, 45, 1, "How tall the sloped bowl wall is."],
  ["wallSteepness", "Bowl wall steepness", 0.5, 3.2, 0.05, "Higher = wall climbs faster, more vert."],
  ["rampHeight", "Ramp height", 1, 12, 0.2, "How tall the ramps are."],
];
const CAMERA_SLIDERS: SliderDef[] = [
  ["camDist", "Camera distance", 6, 20, 0.5, "How far behind the car the camera sits."],
  ["camHeight", "Camera height", 2, 9, 0.1, "How high above the car the camera sits."],
  ["fovKick", "FOV kick at speed", 0, 30, 1, "View widens at speed for sensation. 0 = off."],
  ["camSpeedZoom", "Camera speed zoom (max pullback)", 0, 12, 0.5, "Extra distance the camera eases out at speed."],
  ["camMinDist", "Camera minimum distance", 4, 16, 0.5, "Closest the camera is allowed to get."],
  ["camSpinPull", "Camera spin pullback", 0, 10, 0.5, "Extra distance while spinning, so you see it."],
  ["camSmooth", "Camera smoothing (higher = lazier)", 0.2, 3, 0.1, "How slowly camera changes happen."],
  ["camSpring", "Camera spring stiffness", 2, 140, 1, "How tightly the camera chases behind you."],
  ["camDamping", "Camera spring damping (1 = critical)", 0.3, 1.8, 0.05, "Under 1 = bouncy overshoot, over 1 = sluggish."],
  ["camLookahead", "Camera lookahead (velocity)", 0, 0.6, 0.02, "Aims ahead of where you're moving. 0 = at the car."],
  ["camPitch", "Camera pitch (degrees down)", 0, 40, 0.5, "How far down the camera tilts."],
];

// --- scene ---------------------------------------------------------------
// Graphics prefs live apart from tuning: they're about this machine, not
// the car's feel. Render scale is the big FPS lever (fill rate) — capped
// at 1.5 by default instead of 2, which is 44% fewer pixels on a retina /
// scaled display for a barely-visible softness. Slider in Graphics.
type Graphics = { renderScale: number; shadows: boolean };
const GRAPHICS_KEY = "hohmanndrift-graphics-v1";
const graphics: Graphics = { renderScale: Math.min(devicePixelRatio, 1.5), shadows: true };
try {
  const saved = JSON.parse(localStorage.getItem(GRAPHICS_KEY) ?? "{}") as Partial<Graphics>;
  if (typeof saved.renderScale === "number" && saved.renderScale >= 0.5 && saved.renderScale <= 2)
    graphics.renderScale = saved.renderScale;
  if (typeof saved.shadows === "boolean") graphics.shadows = saved.shadows;
} catch { /* defaults */ }
const persistGraphics = () => {
  try { localStorage.setItem(GRAPHICS_KEY, JSON.stringify(graphics)); } catch { /* session only */ }
};
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(graphics.renderScale);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
// The sun follows the car, which used to re-render the whole shadow map
// every frame. Now it snaps to a 4-unit grid and the map only re-renders
// when the snapped center moves (or the arena/car rebuilds).
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
document.getElementById("app")!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1e33);
scene.fog = new THREE.Fog(0x1a1e33, 140, 520);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 600);

scene.add(new THREE.HemisphereLight(0xbdd0ff, 0x2a2135, 1.1));
const sun = new THREE.DirectionalLight(0xffd9b0, 2.2);
sun.position.set(40, 60, -30);
sun.castShadow = graphics.shadows;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = sun.shadow.camera.bottom = -60;
sun.shadow.camera.right = sun.shadow.camera.top = 60;
scene.add(sun, sun.target);

// --- bowl arena ----------------------------------------------------------
// Heightfield ground, no physics engine: one height function drives the
// mesh, the car's slope pitch/roll, gravity along the slope, and launches.
// Flat floor out to arenaSize, then a quarter-pipe wall (ellipse arc, so
// the lip goes near-vertical like a skate bowl), a rim you can land on,
// and an outer slope back down so escaping isn't a soft-lock. Ride the
// wall fast enough and your velocity rotates up the slope until it points
// at the sky — you launch, hang, and land back in the bowl.
const wallRun = () => tune.wallHeight / tune.wallSteepness;
function bowlHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const R = tune.arenaSize, H = tune.wallHeight, W = wallRun();
  if (r <= R) return 0;
  if (r <= R + W) {
    const t = (r - R) / W;
    return H * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
  }
  if (r <= R + W + 5) return H; // rim
  const t = Math.min(1, (r - R - W - 5) / 24);
  return H * (1 - t * t * (3 - 2 * t)); // outer slope down
}

// Ramps: drive up the curved face, leave the lip with whatever velocity
// the slope gave you. Same heightfield as the bowl — max() of the two.
// Ramp length scales with ramp height: a taller ramp gets a longer run
// so the lip angle stays driveable (~35°) instead of turning into a
// wall you embed in. This is the level-design half of slope limits —
// shape the geometry so the steep part is somewhere you launch from,
// not somewhere you park.
type RampDef = { x: number; z: number; dx: number; dz: number; length: number; width: number; scale: number };
const RAMPS: RampDef[] = [
  { x: 18, z: -2, dx: 0, dz: 1, length: 11, width: 8, scale: 1 },
  { x: -38, z: 34, dx: -1, dz: 0, length: 13, width: 9, scale: 1.4 },
  { x: 44, z: -48, dx: 0, dz: -1, length: 12, width: 8, scale: 1.2 },
];
const rampLength = (r: RampDef) =>
  r.length * THREE.MathUtils.clamp(tune.rampHeight / 3.2, 1, 1.9);
function rampHeightAt(x: number, z: number): number {
  let h = 0;
  for (const r of RAMPS) {
    const px = x - r.x, pz = z - r.z;
    const len = rampLength(r);
    const u = px * r.dx + pz * r.dz;          // along the ramp, 0..length
    const v = -px * r.dz + pz * r.dx;         // across it
    if (u > 0 && u < len && Math.abs(v) < r.width / 2)
      h = Math.max(h, tune.rampHeight * r.scale * Math.pow(u / len, 1.35));
  }
  return h;
}
function groundHeight(x: number, z: number): number {
  return Math.max(bowlHeight(x, z), rampHeightAt(x, z));
}
// Surface normal from the height gradient. Gradient is clamped so the
// near-vertical lip reads as ~80 degrees, not a wall you stick to.
const _n = new THREE.Vector3();
function groundNormal(x: number, z: number): THREE.Vector3 {
  const e = 0.4;
  let gx = (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e);
  let gz = (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
  const g = Math.hypot(gx, gz), maxG = Math.tan(THREE.MathUtils.degToRad(80));
  if (g > maxG) { gx *= maxG / g; gz *= maxG / g; }
  return _n.set(-gx, 1, -gz).normalize();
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

// Distant apron so the bowl doesn't float in void.
const apron = new THREE.Mesh(
  new THREE.PlaneGeometry(1400, 1400),
  new THREE.MeshLambertMaterial({ color: 0x1d2242 }),
);
apron.rotation.x = -Math.PI / 2;
apron.position.y = -0.08;
// apron doesn't receive shadows: huge screen area, fogged out anyway
scene.add(apron);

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
  // Bowl mesh: polar grid so vertices follow the wall profile cleanly.
  // Vertex-color bands every 10 units + a red lip band read as speed cues.
  const rings = 72, spokes = 96;
  const posArr: number[] = [], colArr: number[] = [], idx: number[] = [];
  const cFloor = new THREE.Color(0x2e3460), cBand = new THREE.Color(0x39406e),
    cWall = new THREE.Color(0x5a3d7a), cLip = new THREE.Color(0xe63b2e);
  for (let i = 0; i <= rings; i++) {
    // Denser rings on the wall where the profile bends.
    const t = i / rings;
    const r = extent * Math.pow(t, 1.35);
    for (let j = 0; j <= spokes; j++) {
      const a = (j / spokes) * Math.PI * 2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      posArr.push(x, bowlHeight(x, z), z);
      const c = r > R + W - 1.2 && r < R + W + 1.2 ? cLip
        : r > R ? cWall
        : Math.floor(r / 10) % 2 ? cBand : cFloor;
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
  bowlGeo.setIndex(idx);
  bowlGeo.computeVertexNormals();
  const bowl = new THREE.Mesh(bowlGeo,
    new THREE.MeshLambertMaterial({ vertexColors: true }));
  bowl.receiveShadow = true;
  arenaGroup.add(bowl);

  // Surface rings every 20 units (and up the wall) — speed cues that
  // follow the heightfield, replacing the old flat grid.
  const ringPts: number[] = [];
  for (let rr = 20; rr < R + W; rr += 20) {
    for (let j = 0; j < 96; j++) {
      const a0 = (j / 96) * Math.PI * 2, a1 = ((j + 1) / 96) * Math.PI * 2;
      ringPts.push(Math.cos(a0) * rr, bowlHeight(Math.cos(a0) * rr, Math.sin(a0) * rr) + 0.04, Math.sin(a0) * rr,
                   Math.cos(a1) * rr, bowlHeight(Math.cos(a1) * rr, Math.sin(a1) * rr) + 0.04, Math.sin(a1) * rr);
    }
  }
  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute("position", new THREE.Float32BufferAttribute(ringPts, 3));
  const ringsLine = new THREE.LineSegments(ringGeo,
    new THREE.LineBasicMaterial({ color: 0x7a86c8, transparent: true, opacity: 0.5 }));
  arenaGroup.add(ringsLine);

  // Ramp meshes from the same profile the heightfield uses.
  const rampMat = new THREE.MeshLambertMaterial({ color: 0x8a2be2, side: THREE.DoubleSide });
  for (const r of RAMPS) {
    const len = rampLength(r);
    const segs = 14, rp: number[] = [], ri: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = (i / segs) * len;
      const h = tune.rampHeight * r.scale * Math.pow(u / len, 1.35);
      for (const v of [-r.width / 2, r.width / 2])
        rp.push(r.x + r.dx * u - r.dz * v, h, r.z + r.dz * u + r.dx * v);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      ri.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
    // Back face at the lip + side skirts so it reads solid from behind.
    const lipH = tune.rampHeight * r.scale;
    const base = rp.length / 3;
    const corner = (u: number, v: number, y: number) =>
      [r.x + r.dx * u - r.dz * v, y, r.z + r.dz * u + r.dx * v] as const;
    rp.push(...corner(len, -r.width / 2, lipH), ...corner(len, r.width / 2, lipH),
            ...corner(len, -r.width / 2, 0), ...corner(len, r.width / 2, 0));
    ri.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3));
    geo.setIndex(ri);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, rampMat);
    mesh.castShadow = mesh.receiveShadow = true;
    arenaGroup.add(mesh);
  }
  scene.add(arenaGroup);
  renderer.shadowMap.needsUpdate = true;
}
buildArena();

// Playground bits: cones to slalom, blocks to aim at. (No physics on
// these yet — drive through them; that's a later pass.)
const coneMat = new THREE.MeshLambertMaterial({ color: 0xff6a2a });
for (let i = 0; i < 14; i++) {
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 12), coneMat);
  cone.position.set((i % 2 ? 6 : -6), 0.55, 25 + i * 6);
  cone.castShadow = true;
  scene.add(cone);
}
const blockMat = new THREE.MeshLambertMaterial({ color: 0x39406e });
for (const [x, z, s] of [[-28, 40, 6], [30, 70, 8], [-35, -30, 7], [26, -45, 5], [-60, -60, 9], [65, 30, 7]] as const) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), blockMat);
  b.position.set(x, s / 2, z);
  b.castShadow = b.receiveShadow = true;
  scene.add(b);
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

// Rebuilt live from the shape sliders. Nose = extra length out front, so
// dragging it stretches the hood (and front wheels) ahead of the cabin.
function buildCar() {
  for (const child of [...body.children]) {
    body.remove(child);
    child.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }
  wheels.length = 0;
  const half = tune.bodyLength / 2, front = half + tune.nose, W = tune.bodyWidth, H = tune.bodyHeight;
  const topY = 0.28 + 0.55 * H;
  body.add(box(W, 0.55 * H, tune.bodyLength + tune.nose, 0xb01e24, 0, 0.28 + 0.275 * H, tune.nose / 2));
  body.add(box(W * 0.95, 0.4 * H, 1.5 + tune.nose, 0x8f161c, 0, topY + 0.08 * H, front - (1.5 + tune.nose) / 2)); // hood
  body.add(box(0.7, 0.22, 0.9, 0x14141c, 0, topY + 0.36 * H, front - 0.8)); // scoop rides the nose
  body.add(box(W * 0.85, 0.55 * tune.cabinSize, 1.9 * tune.cabinSize, 0x14141c, 0, topY + 0.24 * tune.cabinSize, tune.cabinPos));
  body.add(box(0.5, 0.06, tune.bodyLength + tune.nose + 0.02, 0xf2f0ea, 0, topY + 0.02, tune.nose / 2)); // stripe
  body.add(box(W + 0.05, 0.1, 0.45, 0x14141c, 0, topY + 0.34, -half + 0.05)); // spoiler
  body.add(box(0.12, 0.4, 0.3, 0x14141c, -W * 0.4, topY + 0.1, -half + 0.05));
  body.add(box(0.12, 0.4, 0.3, 0x14141c, W * 0.4, topY + 0.1, -half + 0.05));
  body.add(box(0.42, 0.18, 0.06, 0xfff2c0, -W * 0.325, 0.62, front + 0.01, 0xffedb5)); // headlights
  body.add(box(0.42, 0.18, 0.06, 0xfff2c0, W * 0.325, 0.62, front + 0.01, 0xffedb5));
  body.add(box(W * 0.85, 0.16, 0.06, 0xff2222, 0, 0.66, -half - 0.01, 0xff2222)); // taillight
  wheelRadius = 0.42 * tune.wheelSize;
  const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.36, 18);
  const wheelMat = new THREE.MeshLambertMaterial({ color: 0x0c0c10 });
  for (const [x, z] of [[-W / 2 + 0.05, front - 0.75], [W / 2 - 0.05, front - 0.75], [-W / 2 + 0.05, -half + 0.75], [W / 2 - 0.05, -half + 0.75]] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(x, wheelRadius, z);
    const spin = new THREE.Group();
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.rotation.z = Math.PI / 2;
    w.castShadow = true;
    spin.add(w);
    pivot.add(spin);
    body.add(pivot);
    wheels.push({ pivot, spin });
  }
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
const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.code === "Tab") { e.preventDefault(); inspector.classList.toggle("hidden"); }
  if (e.code === "Space") e.preventDefault();
  // R on the ground while overturned = flip upright in place. In the air R
  // is still the front flip (held, in step()). Keydown, not held, so holding
  // R through a bad landing doesn't instantly undo the overturn.
  if (e.code === "KeyR" && grounded && overturned) flipUpright();
  keys.add(e.code);
});
addEventListener("keyup", (e) => keys.delete(e.code));
const down = (...codes: string[]) => codes.some((c) => keys.has(c));

function reset() {
  pos.set(0, 0, -12); vel.set(0, 0, 0);
  yaw = yawVel = pitch = roll = pitchVel = rollVel = 0;
  overturned = false;
  slideLatch = false;
}

// Flip back onto the wheels where you are: same spot, same heading, keep
// whatever speed you still have, small hop so it reads as a flip not a snap.
// Pitch/roll that align the body to the slope under the car, in car frame.
// Reused result object: called several times per physics substep, and
// every caller reads it immediately, so no per-call allocation.
const _slope = { pitch: 0, roll: 0 };
function slopePitchRoll(x: number, z: number): { pitch: number; roll: number } {
  const n = groundNormal(x, z);
  const gx = -n.x / n.y, gz = -n.z / n.y; // height gradient
  const slopeFwd = gx * Math.sin(yaw) + gz * Math.cos(yaw);
  const slopeSide = gx * Math.cos(yaw) - gz * Math.sin(yaw);
  _slope.pitch = -Math.atan(slopeFwd);
  _slope.roll = Math.atan(slopeSide);
  return _slope;
}

function flipUpright() {
  const s = slopePitchRoll(pos.x, pos.z);
  const n = groundNormal(pos.x, pos.z);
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
const outputs = new Map<keyof Tuning, HTMLOutputElement>();
const inputs = new Map<keyof Tuning, HTMLInputElement>();
function refreshSliders() {
  for (const [key] of [...SHAPE_SLIDERS, ...SLIDERS, ...ARENA_SLIDERS, ...CAMERA_SLIDERS]) {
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
    buildCar(); buildArena(); refreshSliders(); drawCurve();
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
    buildCar(); buildArena(); refreshSliders(); drawCurve();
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
      if (list === SHAPE_SLIDERS) queueRebuild("car");
      if (list === ARENA_SLIDERS) queueRebuild("arena");
      refreshSliders();
    };
    const resetBtn = document.createElement("button");
    resetBtn.className = "mini"; resetBtn.textContent = "↺";
    resetBtn.title = `Reset ${label} to your default`;
    resetBtn.onclick = () => {
      tune[key] = savedDefault.tuning[key];
      if (key in CURVE_X)
        curves[key as CurveKey] = savedDefault.curves[key as CurveKey].map((p) => [...p] as Pt);
      if (list === SHAPE_SLIDERS) buildCar();
      if (list === ARENA_SLIDERS) buildArena();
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
  };
  addSliders(SHAPE_SLIDERS, "Car shape \u2014 nose first", "shape", true);
  addSliders(SLIDERS, "Driving", "driving", true);
  addSliders(ARENA_SLIDERS, "Arena — bowl + ramps", "arena", false);
  addSliders(CAMERA_SLIDERS, "Camera", "camera", false);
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
    body.append(row, gfxDesc, shadowRow);
  }
  const settingsJson = () => JSON.stringify(
    { ...tune, curves, default: savedDefault, setups }, null, 2);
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
  note.textContent = "Tab hides this. Make default saves the current sliders + curves as the thing ↺ and Reset all come back to. Setups are named saves of the whole feel. ∿ opens a curve — y multiplies the slider, flat 1× = no change. The move to test: get speed, hold Shift + steer, and don't let go — the drift should keep rotating into a full spin and catch facing the new way.";
  inspector.append(note);
  refreshSliders();
}

// --- physics -------------------------------------------------------------
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3();
const _groundN = new THREE.Vector3();
let driftAngle = 0;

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

  const speedFrac = THREE.MathUtils.clamp(speed / tune.topSpeed, 0, 1);
  const driftFrac = THREE.MathUtils.clamp(driftAngle / (Math.PI / 2), 0, 1);
  // Slope under the car decides how much of a driving surface this is.
  // Copied out of groundNormal's shared result: slopePitchRoll below
  // calls it again and would overwrite the normal mid-step.
  const groundN = grounded ? _groundN.copy(groundNormal(pos.x, pos.z)) : null;
  if (groundN) {
    const angle = slopeAngle(groundN);
    if (angle > THREE.MathUtils.degToRad(58)) slideLatch = true;
    else if (angle < THREE.MathUtils.degToRad(40)) slideLatch = false;
  }
  const authority = groundN && !slideLatch
    ? slopeAuthority(slopeAngle(groundN)) : groundN ? 0 : 1;
  if (grounded && overturned) {
    // On the roof/side: no engine, no steering, no jump — scrub to a
    // stop and wait for R. But slope gravity still applies, so an
    // overturned car on the bowl wall slides back down to the floor
    // instead of sticking to the wall forever. Friction fades with
    // authority: flat = scrub hard, steep = slide.
    const scrub = 0.35 + 1.85 * authority;
    vel.x *= Math.exp(-scrub * dt); vel.z *= Math.exp(-scrub * dt);
    yawVel *= Math.exp(-scrub * dt);
    yaw += yawVel * dt;
    if (groundN) applySlopeGravity(groundN, dt);
  } else if (grounded) {
    // Engine / brake / reverse. Acceleration multiplies engine force —
    // slider sets overall punch, its curve shapes where in the speed range
    // the punch lives (front-load it for launch, taper it near top speed).
    // Authority scales all of it: on a near-vertical wall the tires have
    // nothing to push against, so throttle does ~nothing and gravity
    // wins. Momentum is untouched — that's what carries you up the wall.
    const engineNow = tune.engine * curveMul("engine", speedFrac) * authority;
    if (throttle > 0 && fSpeed < tune.topSpeed)
      vel.addScaledVector(fwd, engineNow * tune.accel * curveMul("accel", speedFrac) * dt);
    if (throttle < 0) vel.addScaledVector(fwd, (fSpeed > 1 ? -engineNow * 1.4 : -engineNow * 0.55) * dt);
    if (handbrake) vel.multiplyScalar(Math.exp(-0.22 * authority * dt));
    vel.x *= Math.exp(-0.12 * dt); vel.z *= Math.exp(-0.12 * dt); // drag

    // Grip: kill sideways velocity. Low while drifting = the car slides
    // along its old line while the nose rotates. That gap is the game.
    // Grip also fades on steep slopes — full grip traversing the bowl
    // wall would cancel the downhill slide and pin the car to the wall.
    const gripNow = (handbrake
      ? tune.driftGrip * curveMul("driftGrip", driftFrac)
      : tune.grip * curveMul("grip", speedFrac)) * authority;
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
    targetYawVel *= 0.35 + 0.65 * authority;
    yawVel += (targetYawVel - yawVel) * (1 - Math.exp(-tune.weight * curveMul("weight", speedFrac) * dt));
    yaw += yawVel * dt;

    // Slope physics: gravity pulls along the surface (slows you up the
    // bowl wall, speeds you back down), and velocity is constrained to
    // the surface tangent — so riding up the wall rotates your velocity
    // skyward. At the lip that velocity is your launch. Same on ramps.
    const n = groundN!;
    applySlopeGravity(n, dt);

    if (down("Space")) {
      vel.addScaledVector(n, tune.jump);
      grounded = false; airTime = 0; jumped = true;
    }
    // Body aligns to the slope, plus a little lean into drift.
    const sp = slopePitchRoll(pos.x, pos.z);
    roll += (sp.roll + (handbrake ? -steerIn * 0.06 : steerIn * 0.04) - roll) * Math.min(1, 14 * dt);
    pitch += (sp.pitch - pitch) * Math.min(1, 14 * dt);
  } else {
    airTime += dt;
    const airSpinNow = tune.airSpin * curveMul("airSpin", airTime / 1.5) * 3.2;
    if (down("KeyQ")) rollVel += airSpinNow * dt;
    if (down("KeyE")) rollVel -= airSpinNow * dt;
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
    const clearance = pos.y - groundHeight(pos.x, pos.z);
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
    yaw += yawVel * dt; // spin carries into the air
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
  let gh = groundHeight(pos.x, pos.z);
  // Ramp backs/sides are cliffs, not slopes: don't teleport up them.
  if (wasGrounded && !jumped && rampHeightAt(pos.x, pos.z) - prevRamp > 1.2) {
    pos.x = prevX; pos.z = prevZ;
    vel.x *= 0.3; vel.z *= 0.3;
    gh = groundHeight(pos.x, pos.z);
  }
  // Depenetration / step limit: if the ground rose far more this substep
  // than your own vertical velocity explains, you drove into a cliff
  // face (ramp side, wall at a bad angle), not up a slope. Standard
  // character-controller move: push back out along the downhill
  // direction and kill the into-surface velocity, keeping the
  // along-surface part — you slide along the face instead of embedding
  // in it or teleporting up it. Riding a real slope never triggers
  // this: tangent velocity means the rise matches vel.y.
  if (wasGrounded && !jumped && gh - pos.y > 0.6 + Math.max(0, vel.y) * dt) {
    const n = groundNormal(pos.x, pos.z);
    const gradMag = Math.hypot(n.x, n.z) / Math.max(n.y, 0.05);
    const push = Math.min(2, (gh - pos.y - 0.6) / Math.max(gradMag, 1));
    const gl = Math.hypot(n.x, n.z) || 1;
    pos.x += (n.x / gl) * push; // normal's horizontal part points downhill
    pos.z += (n.z / gl) * push;
    if (vel.dot(n) < 0) vel.addScaledVector(n, -vel.dot(n));
    gh = groundHeight(pos.x, pos.z);
    if (gh > pos.y + 0.6) { pos.x = prevX; pos.z = prevZ; pos.y = Math.max(prevY, groundHeight(pos.x, pos.z)); gh = groundHeight(pos.x, pos.z); }
  }
  if (wasGrounded && !jumped) {
    if (gh < pos.y - 0.4) {
      // Ground fell away — ramp lip or crest. Keep the tangent velocity
      // the slope gave you; that's the airtime.
      grounded = false; airTime = 0;
    } else {
      pos.y = gh;
      grounded = true;
      // Bowl lip: slope near-vertical and still moving up fast = launch
      // before the rim flattens your velocity. Slow = you stay on the
      // wall and gravity slides you back down.
      const n = groundNormal(pos.x, pos.z);
      if (Math.acos(THREE.MathUtils.clamp(n.y, -1, 1)) > 1.25 && vel.y > 5) {
        // Vert lip, faked like a skate bowl: the lip throws you up, not
        // out. Outward velocity dies, you get a nudge back into the bowl,
        // and vertical keeps a bit over half — full speed into the wall
        // would otherwise sail clean over the rim and land in the void.
        const r = Math.hypot(pos.x, pos.z) || 1;
        const rx = pos.x / r, rz = pos.z / r;
        const vr = vel.x * rx + vel.z * rz;
        vel.x -= vr * rx + 2 * rx;
        vel.z -= vr * rz + 2 * rz;
        vel.y *= 0.62;
        grounded = false; airTime = 0;
      }
    }
  } else if (pos.y <= gh && vel.y < 2) {
    // Landing (not while rising through a slope after a jump/launch).
    // Deep penetration (fell fast onto a steep face): push out downhill
    // before snapping, so the car ends up on the surface, not in it.
    if (gh - pos.y > 1.5) {
      const n0 = groundNormal(pos.x, pos.z);
      const gl = Math.hypot(n0.x, n0.z);
      if (gl > 0.01) {
        const push = Math.min(3, (gh - pos.y) * 0.6);
        pos.x += (n0.x / gl) * push;
        pos.z += (n0.z / gl) * push;
        gh = groundHeight(pos.x, pos.z);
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
      const off = (a: number) => Math.abs(((a + Math.PI) % (Math.PI * 2)) - Math.PI);
      const norm = (a: number) => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      const steep = slopeAngle(groundNormal(pos.x, pos.z)) > SLOPE_DRIVE;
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
    const n = groundNormal(pos.x, pos.z);
    if (vel.dot(n) < 0) vel.addScaledVector(n, -vel.dot(n));
    grounded = true;
  } else {
    grounded = false;
  }
  if (down("KeyT")) reset();
}

// --- loop ----------------------------------------------------------------
const stats = document.getElementById("stats")!;
const speedEl = document.getElementById("speed")!;
const clock = new THREE.Clock();
let fpsFrames = 0, fpsTime = 0, fps = 0;
let lastSunCx = NaN, lastSunCz = NaN;
let lastStats = "", lastSpeed = -1;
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
// Tiny hooks so headless tests can read camera distance/lag/framing.
(window as unknown as { __camDist: () => number }).__camDist = () =>
  Math.hypot(camera.position.x - pos.x, camera.position.z - pos.z);
(window as unknown as { __camYawErr: () => number }).__camYawErr = () =>
  Math.atan2(Math.sin(yaw - camYaw), Math.cos(yaw - camYaw));
(window as unknown as { __carScreen: () => [number, number] }).__carScreen = () => {
  const v = new THREE.Vector3(pos.x, pos.y + 0.7, pos.z).project(camera);
  return [v.x, v.y];
};
(window as unknown as { __state: () => unknown }).__state = () => ({
  x: pos.x, y: pos.y, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z,
  yaw, pitch, roll, grounded, overturned,
  r: Math.hypot(pos.x, pos.z), gh: groundHeight(pos.x, pos.z),
});
(window as unknown as { __teleport: (x: number, z: number, y: number) => void }).__teleport =
  (x, z, y) => { pos.set(x, groundHeight(x, z), z); vel.set(0, 0, 0); yaw = y; yawVel = 0; pitch = roll = 0; overturned = false; slideLatch = false; grounded = true; };
(window as unknown as { __camPitch: () => number }).__camPitch = () => {
  const d = camera.getWorldDirection(new THREE.Vector3());
  return THREE.MathUtils.radToDeg(Math.asin(-d.y)); // degrees looking down
};

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 1 / 30);
  step(dt);

  car.position.copy(pos);
  car.rotation.y = yaw;
  body.rotation.set(pitch, 0, roll);
  const wheelSpin = vel.dot(fwd.set(Math.sin(yaw), 0, Math.cos(yaw))) * dt / wheelRadius;
  wheels.forEach((w, i) => {
    w.spin.rotation.x += wheelSpin;
    if (i < 2) w.pivot.rotation.y = ((down("KeyA", "ArrowLeft") ? 1 : 0) - (down("KeyD", "ArrowRight") ? 1 : 0)) * 0.42;
  });

  // Spring chase cam: anchor behind the car, camera springs after it.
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
  if (camDistState < 0) { // first frame: start exactly at desired
    camYaw = yaw; camDistState = desiredDist; camHeightState = desiredHeight;
    camPos.set(pos.x - Math.sin(camYaw) * camDistState, pos.y + camHeightState,
      pos.z - Math.cos(camYaw) * camDistState);
    camVel.set(0, 0, 0);
    camLookOffset.set(0, 0, 0);
  }
  // Anchor heading follows the car with lag, so in a spin the anchor (and
  // camera) stay put while the car rotates inside the frame.
  const yawErr = Math.atan2(Math.sin(yaw - camYaw), Math.cos(yaw - camYaw));
  camYaw += yawErr * damp(3.6);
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
  }
  // Critically-damped spring by default: accel = k*(anchor-pos) - c*vel
  // with c = 2*sqrt(k)*damping. Damping is against velocity relative to
  // the anchor (which moves with the car) — damping against world velocity
  // leaves a steady-state trail that grows with speed, i.e. the camera
  // pulling back on every acceleration. Relative damping: no trail at
  // constant speed, lag only when the anchor actually swings in a turn.
  // Smoothing slider softens the spring too. Substep so a stiff spring
  // stays stable at low frame rates.
  const k = tune.camSpring / smooth;
  const c = 2 * Math.sqrt(k) * tune.camDamping;
  const sub = 4, sdt = dt / sub;
  for (let i = 0; i < sub; i++) {
    camVel.x += (k * (camAnchor.x - camPos.x) - c * (camVel.x - vel.x)) * sdt;
    camVel.y += (k * (camAnchor.y - camPos.y) - c * (camVel.y - vel.y)) * sdt;
    camVel.z += (k * (camAnchor.z - camPos.z) - c * (camVel.z - vel.z)) * sdt;
    camPos.addScaledVector(camVel, sdt);
  }
  // Distance band: radial clamp around the slow desired distance. Generous
  // (±1.25) so the spring still shapes turns, tight enough that throttle,
  // brake and steering can't pump the camera in and out.
  const dx = camPos.x - pos.x, dz = camPos.z - pos.z;
  const horiz = Math.hypot(dx, dz);
  const banded = THREE.MathUtils.clamp(horiz, Math.max(2, camDistState - 1.25), camDistState + 1.25);
  if (horiz > 0.001 && banded !== horiz) {
    camPos.x = pos.x + (dx / horiz) * banded;
    camPos.z = pos.z + (dz / horiz) * banded;
  }
  camPos.y = Math.max(camPos.y, groundHeight(camPos.x, camPos.z) + 1.1); // never under the bowl
  camera.position.copy(camPos);
  // Aim at the car itself, not the ground ahead of it. Velocity
  // lookahead only nudges the
  // aim a little along where the car is going — capped tight at 3.5 so
  // at speed the car stays near frame center instead of dropping low
  // while the camera stares at empty ground in front of it. Horizon
  // stays level — up is always world up, however the car rolls/flips.
  tmp.copy(vel).multiplyScalar(tune.camLookahead);
  tmp.y = 0;
  if (tmp.length() > 3.5) tmp.setLength(3.5);
  // Smooth only the lookahead OFFSET, never the world-space aim point:
  // lerping the aim point itself trails it velocity/rate behind the car
  // (~15 units at speed), so in a turn the camera stared at where the
  // car had been and the car drove out of frame. Offset smoothing is
  // the same relative-damping trick the spring uses — no trail.
  camLookOffset.lerp(tmp, damp(6));
  camTarget.set(pos.x + camLookOffset.x, pos.y, pos.z + camLookOffset.z);
  // Pitch lock: the camera must not tilt down (or up) just because the
  // car started moving. Spring lag, lookahead and the distance band all
  // move the aim point around, and aiming straight at it turned that
  // into pitch change on every accel. So the final look point keeps the
  // aim's x/z (car stays centered) but its height is derived from one
  // fixed pitch angle — the Camera pitch slider (degrees down, default
  // 17), shaped by its curve vs speed (flat 1x = constant). Pitch is
  // identical stopped, cruising, braking and spinning unless Alex
  // bends that curve on purpose.
  const pitchAngle = THREE.MathUtils.degToRad(
    tune.camPitch * curveMul("camPitch", camSpeedFrac));
  camLookPoint.copy(camTarget);
  const lookHoriz = Math.hypot(camLookPoint.x - camera.position.x,
    camLookPoint.z - camera.position.z);
  camLookPoint.y = camera.position.y - Math.tan(pitchAngle) * lookHoriz;
  camera.up.set(0, 1, 0);
  camera.lookAt(camLookPoint);
  const targetFov = 62 + tune.fovKick * curveMul("fovKick", camSpeedFrac) * camSpeedFrac;
  if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov += (targetFov - camera.fov) * damp(1.2); camera.updateProjectionMatrix(); }
  // Sun snaps to a 4-unit grid around the car; shadow map re-renders only
  // when the snapped center actually moves (see shadowMap.autoUpdate).
  const sunCx = Math.round(pos.x / 4) * 4, sunCz = Math.round(pos.z / 4) * 4;
  if (sunCx !== lastSunCx || sunCz !== lastSunCz) {
    lastSunCx = sunCx; lastSunCz = sunCz;
    sun.position.set(sunCx + 40, 60, sunCz - 30);
    sun.target.position.set(sunCx, 0, sunCz);
    renderer.shadowMap.needsUpdate = true;
  }

  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 0.5) { fps = Math.round(fpsFrames / fpsTime); fpsFrames = 0; fpsTime = 0; }
  // DOM writes only when the text actually changes — writing textContent
  // every frame forces style/layout work for nothing.
  const sliding = grounded && !overturned && (slideLatch ||
    slopeAuthority(slopeAngle(groundNormal(pos.x, pos.z))) < 0.5);
  const statsText = `${fps} fps · drift ${Math.round(THREE.MathUtils.radToDeg(driftAngle))}°${grounded ? "" : " · air"}${sliding ? " · sliding — too steep to drive" : ""}${overturned ? " · overturned — R to flip" : ""}`;
  if (statsText !== lastStats) { lastStats = statsText; stats.textContent = statsText; }
  const speedKmh = Math.round(speed * 3.6);
  if (speedKmh !== lastSpeed) { lastSpeed = speedKmh; speedEl.textContent = String(speedKmh); }
  renderer.render(scene, camera);
}
camera.position.set(0, 5, -24);
frame();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
