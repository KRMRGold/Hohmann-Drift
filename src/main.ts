import * as THREE from "three";
import "./style.css";

// hohmanndrift v0.2.0 — movement prototype.
// The whole point: drift into a turn and keep going, into a spin, out the
// other side still moving. Velocity, facing, grip and rotation are separate
// dials on purpose — real tire physics fights that move, so we fake it.

type Tuning = {
  engine: number; topSpeed: number; grip: number; driftGrip: number;
  steer: number; driftTurn: number; spin: number; jump: number;
  airSpin: number; weight: number; camDist: number; camHeight: number; fovKick: number;
  nose: number; bodyLength: number; bodyWidth: number; bodyHeight: number;
  cabinPos: number; cabinSize: number; wheelSize: number;
};
const SHAPE = { nose: 0, bodyLength: 4.6, bodyWidth: 2.0, bodyHeight: 1, cabinPos: -0.35, cabinSize: 1, wheelSize: 1 };

const PRESETS: Record<string, Tuning> = {
  Heavy:   { engine: 26, topSpeed: 42, grip: 7,  driftGrip: 0.7, steer: 1.5, driftTurn: 2.4, spin: 2.1, jump: 9,  airSpin: 4.2, weight: 3.2, camDist: 11, camHeight: 4.2, fovKick: 10, ...SHAPE },
  Floaty:  { engine: 24, topSpeed: 40, grip: 4,  driftGrip: 0.5, steer: 1.7, driftTurn: 2.6, spin: 2.2, jump: 12, airSpin: 5.5, weight: 1.6, camDist: 12, camHeight: 5,   fovKick: 8, ...SHAPE },
  Redline: { engine: 34, topSpeed: 58, grip: 9,  driftGrip: 1.6, steer: 1.9, driftTurn: 3.0, spin: 2.6, jump: 10, airSpin: 6.5, weight: 4.5, camDist: 10, camHeight: 3.6, fovKick: 18, ...SHAPE },
};
const tune: Tuning = { ...PRESETS.Heavy };

const SHAPE_SLIDERS: [keyof Tuning, string, number, number, number][] = [
  ["nose", "Nose length", 0, 2.8, 0.05],
  ["bodyLength", "Body length", 3.4, 6.4, 0.05],
  ["bodyWidth", "Body width", 1.4, 2.8, 0.05],
  ["bodyHeight", "Body height", 0.6, 1.8, 0.05],
  ["cabinPos", "Cabin position", -1.6, 0.9, 0.05],
  ["cabinSize", "Cabin size", 0.6, 1.6, 0.05],
  ["wheelSize", "Wheel size", 0.6, 1.8, 0.05],
];
const SLIDERS: [keyof Tuning, string, number, number, number][] = [
  ["engine", "Engine", 8, 60, 1],
  ["topSpeed", "Top speed", 15, 90, 1],
  ["grip", "Grip", 1, 16, 0.1],
  ["driftGrip", "Grip while drifting", 0, 5, 0.1],
  ["steer", "Steering", 0.5, 3.5, 0.05],
  ["driftTurn", "Drift rotation", 0.5, 5, 0.05],
  ["spin", "Spin continuation", 0, 5, 0.05],
  ["jump", "Jump", 3, 20, 0.25],
  ["airSpin", "Air roll / flip speed", 1, 10, 0.1],
  ["weight", "Weight (higher = heavier)", 0.5, 8, 0.1],
  ["camDist", "Camera distance", 6, 20, 0.5],
  ["camHeight", "Camera height", 2, 9, 0.1],
  ["fovKick", "FOV kick at speed", 0, 30, 1],
];

// --- scene ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.getElementById("app")!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1e33);
scene.fog = new THREE.Fog(0x1a1e33, 90, 320);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 600);

scene.add(new THREE.HemisphereLight(0xbdd0ff, 0x2a2135, 1.1));
const sun = new THREE.DirectionalLight(0xffd9b0, 2.2);
sun.position.set(40, 60, -30);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = sun.shadow.camera.bottom = -60;
sun.shadow.camera.right = sun.shadow.camera.top = 60;
scene.add(sun, sun.target);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({ color: 0x232742, roughness: 1 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(600, 120, 0xe63b2e, 0x3a4066);
(grid.material as THREE.Material).transparent = true;
(grid.material as THREE.Material).opacity = 0.35;
grid.position.y = 0.02;
scene.add(grid);

// Playground bits: cones to slalom, blocks to aim at, one ramp.
const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a2a, roughness: 0.7 });
for (let i = 0; i < 14; i++) {
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 12), coneMat);
  cone.position.set((i % 2 ? 6 : -6), 0.55, 25 + i * 9);
  cone.castShadow = true;
  scene.add(cone);
}
const blockMat = new THREE.MeshStandardMaterial({ color: 0x39406e, roughness: 0.9 });
for (const [x, z, s] of [[-28, 40, 6], [30, 70, 8], [-35, -30, 7], [26, -45, 5], [0, 150, 10]] as const) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), blockMat);
  b.position.set(x, s / 2, z);
  b.castShadow = b.receiveShadow = true;
  scene.add(b);
}
// Ramp: rises toward +z, lip at z=8. Height function shared with physics.
const RAMP = { x: 18, z0: -2, z1: 8, width: 7, height: 3.2 };
const rampGeo = new THREE.BufferGeometry();
{
  const w = RAMP.width / 2, h = RAMP.height, z0 = RAMP.z0, z1 = RAMP.z1;
  const v = new Float32Array([
    -w,0,z0,  w,0,z0,  w,h,z1,   -w,0,z0,  w,h,z1,  -w,h,z1, // slope
    -w,0,z1,  -w,h,z1,  w,h,z1,  -w,0,z1,  w,h,z1,  w,0,z1,  // back
    -w,0,z0,  -w,h,z1,  -w,0,z1,                              // left
     w,0,z0,   w,0,z1,   w,h,z1,                              // right
  ]);
  rampGeo.setAttribute("position", new THREE.BufferAttribute(v, 3));
  rampGeo.computeVertexNormals();
}
const ramp = new THREE.Mesh(rampGeo, new THREE.MeshStandardMaterial({ color: 0x8a2be2, roughness: 0.8, side: THREE.DoubleSide }));
ramp.position.x = RAMP.x;
ramp.castShadow = ramp.receiveShadow = true;
scene.add(ramp);

function groundHeight(x: number, z: number): number {
  if (Math.abs(x - RAMP.x) < RAMP.width / 2 && z > RAMP.z0 && z < RAMP.z1)
    return ((z - RAMP.z0) / (RAMP.z1 - RAMP.z0)) * RAMP.height;
  return 0;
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
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0c0c10, roughness: 0.9 });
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

// --- state ---------------------------------------------------------------
const pos = new THREE.Vector3(0, 0, -12);
const vel = new THREE.Vector3();
let yaw = 0, yawVel = 0, pitch = 0, roll = 0, pitchVel = 0, rollVel = 0;
let grounded = true, airTime = 0;
const keys = new Set<string>();
addEventListener("keydown", (e) => {
  if (e.code === "Tab") { e.preventDefault(); inspector.classList.toggle("hidden"); }
  if (e.code === "Space") e.preventDefault();
  keys.add(e.code);
});
addEventListener("keyup", (e) => keys.delete(e.code));
const down = (...codes: string[]) => codes.some((c) => keys.has(c));

function reset() {
  pos.set(0, 0, -12); vel.set(0, 0, 0);
  yaw = yawVel = pitch = roll = pitchVel = rollVel = 0;
}

// --- inspector -----------------------------------------------------------
const inspector = document.getElementById("inspector")!;
const outputs = new Map<keyof Tuning, HTMLOutputElement>();
const inputs = new Map<keyof Tuning, HTMLInputElement>();
function refreshSliders() {
  for (const [key] of [...SHAPE_SLIDERS, ...SLIDERS]) {
    inputs.get(key)!.value = String(tune[key]);
    outputs.get(key)!.textContent = tune[key].toFixed(2).replace(/\.?0+$/, "");
  }
}
{
  const h = document.createElement("h2");
  h.textContent = "Tuning — tweak, export, hand it back";
  inspector.appendChild(h);
  for (const name of Object.keys(PRESETS)) {
    const b = document.createElement("button");
    b.textContent = name;
    b.onclick = () => { Object.assign(tune, PRESETS[name]); buildCar(); refreshSliders(); };
    inspector.appendChild(b);
  }
  const addSliders = (list: typeof SLIDERS, heading: string) => {
    const hh = document.createElement("h3");
    hh.textContent = heading;
    inspector.appendChild(hh);
    for (const [key, label, min, max, step] of list) {
    const row = document.createElement("div");
    row.className = "row";
    const lab = document.createElement("label");
    lab.textContent = label;
    const out = document.createElement("output");
    lab.appendChild(out);
    const input = document.createElement("input");
    input.type = "range"; input.min = String(min); input.max = String(max); input.step = String(step);
    input.oninput = () => { tune[key] = Number(input.value); if (list === SHAPE_SLIDERS) buildCar(); refreshSliders(); };
    row.append(lab, input);
    inspector.appendChild(row);
    outputs.set(key, out); inputs.set(key, input);
    }
  };
  addSliders(SHAPE_SLIDERS, "Car shape \u2014 nose first");
  addSliders(SLIDERS, "Driving");
  const exp = document.createElement("button");
  exp.textContent = "Export settings JSON";
  exp.onclick = async () => {
    const json = JSON.stringify(tune, null, 2);
    try { await navigator.clipboard.writeText(json); exp.textContent = "Copied — paste it back"; }
    catch { exp.textContent = "Copy failed, downloading"; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = "hohmanndrift-tuning.json";
    a.click();
    setTimeout(() => (exp.textContent = "Export settings JSON"), 2500);
  };
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Tab hides this. The move to test: get speed, hold Shift + steer, and don't let go — the drift should keep rotating into a full spin and catch facing the new way.";
  inspector.append(exp, note);
  refreshSliders();
}

// --- physics -------------------------------------------------------------
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3();
let driftAngle = 0;

function step(dt: number) {
  const throttle = down("KeyW", "ArrowUp") ? 1 : down("KeyS", "ArrowDown") ? -1 : 0;
  // D steers toward screen-right; with nose +z that is negative yaw.
  const steerIn = (down("KeyA", "ArrowLeft") ? 1 : 0) - (down("KeyD", "ArrowRight") ? 1 : 0);
  const handbrake = down("ShiftLeft", "ShiftRight");
  fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
  right.set(-fwd.z, 0, fwd.x);
  const fSpeed = vel.dot(fwd), rSpeed = vel.dot(right);
  const speed = Math.hypot(vel.x, vel.z);
  driftAngle = speed > 3 ? Math.acos(THREE.MathUtils.clamp(fSpeed / speed, -1, 1)) : 0;

  if (grounded) {
    // Engine / brake / reverse.
    if (throttle > 0 && fSpeed < tune.topSpeed) vel.addScaledVector(fwd, tune.engine * dt);
    if (throttle < 0) vel.addScaledVector(fwd, (fSpeed > 1 ? -tune.engine * 1.4 : -tune.engine * 0.55) * dt);
    if (handbrake) vel.multiplyScalar(Math.exp(-0.22 * dt));
    vel.x *= Math.exp(-0.12 * dt); vel.z *= Math.exp(-0.12 * dt); // drag

    // Grip: kill sideways velocity. Low while drifting = the car slides
    // along its old line while the nose rotates. That gap is the game.
    const gripNow = handbrake ? tune.driftGrip : tune.grip;
    vel.addScaledVector(right, -rSpeed * (1 - Math.exp(-gripNow * dt)));

    // Steering: heavier car = yaw chases the target slower.
    const speedFactor = THREE.MathUtils.clamp(speed / 9, 0, 1) * (fSpeed < -0.5 ? -1 : 1);
    let targetYawVel = steerIn * tune.steer * speedFactor;
    if (handbrake) targetYawVel = steerIn * tune.driftTurn * Math.max(speedFactor, 0.25);
    // Spin continuation: already sideways and still holding it? Keep rotating
    // past the drift instead of settling. Release Shift to catch grip.
    if (handbrake && steerIn !== 0 && driftAngle > 0.45)
      targetYawVel += steerIn * tune.spin;
    yawVel += (targetYawVel - yawVel) * (1 - Math.exp(-tune.weight * dt));
    yaw += yawVel * dt;

    if (down("Space")) { vel.y = tune.jump; grounded = false; airTime = 0; }
    // Body lean into drift, settle pitch/roll.
    roll += ((handbrake ? -steerIn * 0.06 : steerIn * 0.04) - roll) * Math.min(1, 8 * dt);
    pitch += (0 - pitch) * Math.min(1, 8 * dt);
  } else {
    airTime += dt;
    if (down("KeyQ")) rollVel += tune.airSpin * 3.2 * dt;
    if (down("KeyE")) rollVel -= tune.airSpin * 3.2 * dt;
    if (down("KeyR")) pitchVel -= tune.airSpin * 3.2 * dt;
    if (down("KeyF")) pitchVel += tune.airSpin * 3.2 * dt;
    rollVel *= Math.exp(-0.7 * dt); pitchVel *= Math.exp(-0.7 * dt);
    roll += rollVel * dt; pitch += pitchVel * dt;
    yaw += yawVel * dt; // spin carries into the air
    vel.y -= 22 * dt;
  }

  const prevGround = groundHeight(pos.x, pos.z);
  pos.addScaledVector(vel, dt);
  const gh = groundHeight(pos.x, pos.z);
  if (pos.y <= gh) {
    if (!grounded && airTime > 0.15) {
      // Landing forgiveness: near a full roll/flip snaps upright, way off
      // scrubs speed instead of punishing with a crash state.
      const off = (a: number) => Math.abs(((a + Math.PI) % (Math.PI * 2)) - Math.PI);
      if (off(pitch) < 0.9 && off(roll) < 0.9) { pitch = roll = 0; }
      else { vel.x *= 0.45; vel.z *= 0.45; pitch = roll = 0; }
      pitchVel = rollVel = 0;
    }
    // Leaving the ramp lip at speed launches the car.
    if (grounded && prevGround > 1 && gh === 0 && vel.y <= 0) {
      vel.y = speed * (RAMP.height / (RAMP.z1 - RAMP.z0)) * 0.85;
      grounded = false; airTime = 0;
    } else {
      pos.y = gh;
      if (vel.y < 0) vel.y = 0;
      grounded = true;
    }
  } else if (pos.y > gh + 0.05) {
    grounded = false;
  }
  if (down("KeyT")) reset();
}

// --- loop ----------------------------------------------------------------
const stats = document.getElementById("stats")!;
const speedEl = document.getElementById("speed")!;
const clock = new THREE.Clock();
let fpsFrames = 0, fpsTime = 0, fps = 0;
const camTarget = new THREE.Vector3();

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

  // Chase cam: stays behind the velocity-ish heading, lags the spin so you
  // can see the car rotate inside the frame.
  const speed = Math.hypot(vel.x, vel.z);
  tmp.set(pos.x - Math.sin(yaw) * tune.camDist, pos.y + tune.camHeight, pos.z - Math.cos(yaw) * tune.camDist);
  camera.position.lerp(tmp, 1 - Math.exp(-3.2 * dt));
  camTarget.lerp(tmp.set(pos.x, pos.y + 1.2, pos.z), 1 - Math.exp(-9 * dt));
  camera.lookAt(camTarget);
  const targetFov = 62 + tune.fovKick * THREE.MathUtils.clamp(speed / tune.topSpeed, 0, 1);
  if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov += (targetFov - camera.fov) * Math.min(1, 4 * dt); camera.updateProjectionMatrix(); }
  sun.position.set(pos.x + 40, 60, pos.z - 30);
  sun.target.position.copy(pos);

  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 0.5) { fps = Math.round(fpsFrames / fpsTime); fpsFrames = 0; fpsTime = 0; }
  stats.textContent = `${fps} fps · drift ${Math.round(THREE.MathUtils.radToDeg(driftAngle))}°${grounded ? "" : " · air"}`;
  speedEl.textContent = String(Math.round(speed * 3.6));
  renderer.render(scene, camera);
}
camera.position.set(0, 5, -24);
frame();

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
