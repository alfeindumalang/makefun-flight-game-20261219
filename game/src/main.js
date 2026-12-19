// Dusk Ring Runner — a sunset prop-plane flight game.
// Chase view over a seeded valley: rolling hills, a winding river, a lit
// town and the home runway. Fly through the glowing rings in order before
// the fuel runs out; clear three levels to win. Keyboard + mouse, no
// network, deterministic from ?seed=.

import { clamp, lerp, smoothstep, angleDelta } from "./rng.js";
import { makeWorld, makeCourse, treeAt, RUNWAY } from "./world.js";
import { FlightAudio } from "./audio.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("status");
const params = new URLSearchParams(location.search);
const SEED = Math.abs(parseInt(params.get("seed") || "20261219", 10)) || 20261219;
const SHOT = params.get("shot"); // start | play | ring | end — deterministic screenshot poses
const world = makeWorld(SEED);
const audio = new FlightAudio();

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 1.6);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener("resize", resize);
resize();

const SANS = '"Dusk Sans", "DejaVu Sans", sans-serif';
const MONO = '"Dusk Mono", "DejaVu Sans Mono", monospace';

const game = {
  state: "menu", // menu | playing | paused | won | lost
  level: 1,
  score: 0,
  best: Number(localStorage.getItem("dusk-ring-best") || 0),
  rings: [],
  ringIndex: 0,
  ringsHit: 0,
  fuel: 100,
  time: 0,
  levelTime: 0,
  message: "",
  messageUntil: 0,
  banner: "",
  bannerUntil: 0,
  loseReason: "",
  shake: 0,
  warnBeepAt: 0,
};

const plane = {
  x: 0, y: 118, z: 60,
  yaw: 0, pitch: 0.03, roll: 0,
  speed: 46, throttle: 0.72,
  vy: 0, onGround: false, engineOut: false, stalled: false,
};

const input = { left: false, right: false, up: false, down: false, thrUp: false, thrDown: false, boost: false, mouseX: null, mouseY: null, mouseDown: false };
const particles = [];
let renderTime = 0;

function say(text) { statusEl.textContent = text; }
function message(text, seconds = 2.4) { game.message = text; game.messageUntil = renderTime + seconds; }
function banner(text, seconds = 2.6) { game.banner = text; game.bannerUntil = renderTime + seconds; }

function setupLevel(level, keepScore) {
  game.level = level;
  game.rings = makeCourse(SEED, level, world.height);
  // Ring direction (for miss detection) points from the previous ring.
  let prev = { x: 0, y: 90, z: 0 };
  for (const ring of game.rings) {
    const dx = ring.x - prev.x, dy = ring.y - prev.y, dz = ring.z - prev.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    ring.dir = { x: dx / len, y: dy / len, z: dz / len };
    prev = ring;
  }
  game.ringIndex = 0;
  game.ringsHit = 0;
  game.fuel = 100;
  game.levelTime = 0;
  if (!keepScore) game.score = 0;
  plane.x = 0; plane.y = 64; plane.z = -30;
  plane.yaw = 0; plane.pitch = 0.06; plane.roll = 0;
  plane.speed = 44; plane.throttle = 0.78;
  plane.onGround = false; plane.engineOut = false; plane.stalled = false;
}

function startGame() {
  audio.ensure();
  setupLevel(1, false);
  game.state = "playing";
  game.time = 0;
  banner("LEVEL 1 — FOLLOW THE GOLD RING", 2.8);
  say("Level 1. Fly through the gold ring ahead of the runway.");
}

function endGame(won, reason) {
  game.state = won ? "won" : "lost";
  game.loseReason = reason || "";
  if (game.score > game.best) {
    game.best = game.score;
    try { localStorage.setItem("dusk-ring-best", String(game.best)); } catch { /* private mode */ }
  }
  audio.setEngine(0, 0, false);
  if (won) { audio.level(); say(`You win. Final score ${game.score}.`); }
  else { audio.crash(); game.shake = 1; say(`Flight over: ${reason}. Score ${game.score}.`); }
}

function completeLevel() {
  const timeBonus = Math.max(0, Math.round(2400 - game.levelTime * 18));
  const fuelBonus = Math.round(game.fuel) * 6;
  game.score += 1000 + timeBonus + fuelBonus;
  if (game.level >= 3) {
    endGame(true);
    return;
  }
  const next = game.level + 1;
  setupLevel(next, true);
  banner(`LEVEL ${next} — ${next === 2 ? "CROSSWINDS PICK UP" : "TIGHTER RINGS, DUSK DEEPENS"}`, 3);
  audio.level();
  say(`Level ${next}. ${game.rings.length} rings.`);
}

// ---- input ---------------------------------------------------------------
const KEYMAP = {
  ArrowLeft: "left", KeyA: "left",
  ArrowRight: "right", KeyD: "right",
  ArrowUp: "up", ArrowDown: "down",
  KeyW: "thrUp", KeyS: "thrDown",
  ShiftLeft: "boost", ShiftRight: "boost",
};
window.addEventListener("keydown", (e) => {
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
  const k = KEYMAP[e.code];
  if (k) input[k] = true;
  if (e.code === "KeyM") message(audio.toggleMute() ? "Sound off" : "Sound on", 1.2);
  if (e.code === "Enter" || e.code === "Space") {
    if (game.state === "menu" || game.state === "lost") startGame();
    else if (game.state === "won") { setupLevel(4, true); game.state = "playing"; banner("LEVEL 4 — ENDLESS DUSK", 2.6); }
  }
  if (e.code === "KeyP" || e.code === "Escape") {
    if (game.state === "playing") { game.state = "paused"; say("Paused."); }
    else if (game.state === "paused") { game.state = "playing"; say("Resumed."); }
  }
  if (e.code === "KeyR" && (game.state === "playing" || game.state === "paused")) startGame();
});
window.addEventListener("keyup", (e) => {
  const k = KEYMAP[e.code];
  if (k) input[k] = false;
});
canvas.addEventListener("pointermove", (e) => { input.mouseX = e.clientX; input.mouseY = e.clientY; });
canvas.addEventListener("pointerdown", (e) => {
  audio.ensure();
  input.mouseDown = true;
  input.mouseX = e.clientX; input.mouseY = e.clientY;
  if (game.state === "menu" || game.state === "lost") startGame();
  else if (game.state === "won") { setupLevel(4, true); game.state = "playing"; }
  else if (game.state === "paused") game.state = "playing";
});
window.addEventListener("pointerup", () => { input.mouseDown = false; });

// ---- flight model ---------------------------------------------------------
function forward() {
  const cp = Math.cos(plane.pitch);
  return { x: Math.sin(plane.yaw) * cp, y: Math.sin(plane.pitch), z: Math.cos(plane.yaw) * cp };
}

function burst(x, y, z, color, n, spread = 14) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, b = Math.random() - 0.5;
    particles.push({
      x, y, z,
      vx: Math.cos(a) * spread * Math.random(), vy: b * spread, vz: Math.sin(a) * spread * Math.random(),
      life: 0.9 + Math.random() * 0.7, age: 0, color, size: 2 + Math.random() * 3,
    });
  }
}

function update(dt) {
  if (game.state !== "playing") return;
  game.time += dt;
  game.levelTime += dt;

  // Steering: keys win; otherwise the mouse position banks and pitches.
  let rollTarget = 0, pitchRate = 0;
  if (input.left) rollTarget = -0.95;
  if (input.right) rollTarget = 0.95;
  if (input.up) pitchRate = 0.62;
  if (input.down) pitchRate = -0.72;
  if (!input.left && !input.right && input.mouseX !== null) {
    rollTarget = clamp((input.mouseX / W - 0.5) * 2.4, -1.05, 1.05);
    if (Math.abs(rollTarget) < 0.08) rollTarget = 0;
  }
  if (!input.up && !input.down && input.mouseY !== null) {
    pitchRate = clamp((0.5 - input.mouseY / H) * 1.5, -0.7, 0.62);
    if (Math.abs(pitchRate) < 0.05) pitchRate = 0;
  }
  plane.roll = lerp(plane.roll, rollTarget, 1 - Math.exp(-dt * 3.4));
  plane.pitch = clamp(plane.pitch + pitchRate * dt, -0.58, 0.52);
  if (!input.up && !input.down && input.mouseY === null) {
    plane.pitch = lerp(plane.pitch, 0.02, 1 - Math.exp(-dt * 0.35));
  }
  const turnAuthority = clamp(plane.speed / 46, 0.45, 1.25);
  plane.yaw += Math.sin(plane.roll) * 0.62 * turnAuthority * dt;

  // Throttle and speed. Climbing bleeds speed; diving gains it.
  if (input.thrUp) plane.throttle = clamp(plane.throttle + dt * 0.55, 0, 1);
  if (input.thrDown) plane.throttle = clamp(plane.throttle - dt * 0.55, 0, 1);
  const boosting = (input.boost || input.mouseDown) && !plane.engineOut;
  const effThrottle = plane.engineOut ? 0 : boosting ? 1 : plane.throttle;
  const targetSpeed = 20 + effThrottle * 62 - Math.sin(plane.pitch) * 26;
  plane.speed = lerp(plane.speed, Math.max(14, targetSpeed), 1 - Math.exp(-dt * 0.55));

  // Stall: too slow with the nose up and the wing lets go.
  plane.stalled = plane.speed < 27 && plane.pitch > 0.12 && !plane.onGround;
  if (plane.stalled) plane.pitch = Math.max(-0.3, plane.pitch - dt * 0.85);

  const f = forward();
  // Crosswind gusts from level 2 on.
  const wind = game.level >= 2 ? Math.sin(game.time * 0.55) * (game.level - 1) * 3.4 : 0;
  const prevY = plane.y;
  plane.x += (f.x * plane.speed + wind) * dt;
  plane.y += f.y * plane.speed * dt - (plane.stalled ? 9 * dt : 0);
  plane.z += f.z * plane.speed * dt;
  plane.vy = dt > 0 ? (plane.y - prevY) / dt : 0;
  plane.y = Math.min(plane.y, 620);

  // Fuel: boost drinks it, rings refund a splash.
  if (!plane.engineOut) {
    game.fuel -= dt * (0.42 + effThrottle * 0.72);
    if (game.fuel <= 0) {
      game.fuel = 0;
      plane.engineOut = true;
      message("ENGINE OUT — GLIDE TO A RING OR THE RUNWAY!", 3.4);
      audio.miss();
    }
  }

  // Exhaust + wingtip trails.
  if (Math.random() < 0.75) {
    particles.push({
      x: plane.x - f.x * 6, y: plane.y - 0.6, z: plane.z - f.z * 6,
      vx: -f.x * 8, vy: -1.5, vz: -f.z * 8,
      life: 0.55, age: 0, color: boosting ? "255,150,60" : "210,200,220", size: boosting ? 3.4 : 2.2,
    });
  }

  checkRings();
  checkCollisions(dt);
  audio.setEngine(effThrottle, plane.speed, game.state === "playing");

  const ground = world.height(plane.x, plane.z);
  const lowTerrain = plane.y - ground < 26 && plane.vy < -2 && !plane.onGround;
  if ((lowTerrain || plane.stalled) && renderTime > game.warnBeepAt) {
    audio.warn();
    game.warnBeepAt = renderTime + 0.55;
  }
}

function checkRings() {
  const ring = game.rings[game.ringIndex];
  if (!ring) return;
  const dx = plane.x - ring.x, dy = plane.y - ring.y, dz = plane.z - ring.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < ring.r * 0.95) {
    ring.state = "hit";
    game.ringsHit++;
    const centreBonus = Math.round((1 - dist / ring.r) * 400);
    const gained = 500 + centreBonus;
    game.score += gained;
    game.fuel = Math.min(100, game.fuel + 5);
    burst(ring.x, ring.y, ring.z, "255,205,80", 46, 20);
    audio.ring();
    message(centreBonus > 300 ? `DEAD CENTRE! +${gained}` : `RING ${ring.id} CLEAR  +${gained}`, 1.9);
    game.ringIndex++;
    if (game.ringIndex >= game.rings.length) completeLevel();
    return;
  }
  // Flew past the ring plane well outside the hoop: it counts as missed.
  const along = dx * ring.dir.x + dy * ring.dir.y + dz * ring.dir.z;
  if (along > 42) {
    ring.state = "missed";
    burst(ring.x, ring.y, ring.z, "255,90,80", 18, 10);
    audio.miss();
    message(`RING ${ring.id} MISSED — NEXT RING LIT`, 2.1);
    game.ringIndex++;
    if (game.ringIndex >= game.rings.length) {
      if (game.ringsHit >= Math.ceil(game.rings.length * 0.6)) completeLevel();
      else endGame(false, `only ${game.ringsHit} of ${game.rings.length} rings cleared`);
    }
  }
}

function checkCollisions(dt) {
  const ground = world.height(plane.x, plane.z);
  const overRunway = Math.abs(plane.x - RUNWAY.x) < RUNWAY.halfWidth + 4
    && plane.z > RUNWAY.z0 - 10 && plane.z < RUNWAY.z1 + 10;
  if (plane.y <= ground + 2.4) {
    const gentle = Math.abs(plane.pitch) < 0.14 && plane.vy > -7 && Math.abs(plane.roll) < 0.35;
    if (overRunway && gentle && plane.speed < 62) {
      // Touchdown: roll, refuel slowly, take off again by pitching up.
      plane.y = ground + 2.4;
      plane.onGround = true;
      plane.pitch = lerp(plane.pitch, 0, 1 - Math.exp(-dt * 6));
      plane.roll = lerp(plane.roll, 0, 1 - Math.exp(-dt * 6));
      game.fuel = Math.min(100, game.fuel + dt * 9);
      if (plane.engineOut && game.fuel > 4) { plane.engineOut = false; message("REFUELLED — THROTTLE UP AND CLIMB!", 2.6); }
      if (plane.pitch > 0.1 && plane.speed > 34) plane.onGround = false;
      return;
    }
    burst(plane.x, plane.y + 2, plane.z, "255,120,50", 70, 22);
    endGame(false, overRunway ? "hard landing on the runway" : "you clipped the terrain");
    return;
  }
  if (plane.y > ground + 6) plane.onGround = false;

  for (const b of world.buildings) {
    if (Math.abs(plane.x - b.x) < b.w / 2 + 2 && Math.abs(plane.z - b.z) < b.d / 2 + 2
      && plane.y < b.ground + b.h + 1.5) {
      burst(plane.x, plane.y + 2, plane.z, "255,120,50", 70, 22);
      endGame(false, "you flew into a town building");
      return;
    }
  }
  if (plane.engineOut && plane.speed < 17) {
    endGame(false, "out of fuel, the glide ran out");
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.age += dt;
    if (p.age >= p.life) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy -= 3.5 * dt;
  }
}

// ---- camera + projection --------------------------------------------------
function camera() {
  const f = forward();
  const cam = {
    x: plane.x - f.x * 17, y: plane.y - f.y * 17 + 5.2, z: plane.z - f.z * 17,
  };
  // Look slightly above the nose so the horizon and next ring sit in frame.
  const lookPitch = plane.pitch * 0.72 + 0.045;
  const cp = Math.cos(lookPitch);
  const fwd = { x: Math.sin(plane.yaw) * cp, y: Math.sin(lookPitch), z: Math.cos(plane.yaw) * cp };
  const right = { x: Math.cos(plane.yaw), y: 0, z: -Math.sin(plane.yaw) };
  const up = {
    x: fwd.y * right.z - fwd.z * right.y,
    y: fwd.z * right.x - fwd.x * right.z,
    z: fwd.x * right.y - fwd.y * right.x,
  };
  return { cam, fwd, right, up, focal: H * 1.05 };
}

let CAM = null;
function project(x, y, z) {
  const dx = x - CAM.cam.x, dy = y - CAM.cam.y, dz = z - CAM.cam.z;
  const cz = dx * CAM.fwd.x + dy * CAM.fwd.y + dz * CAM.fwd.z;
  if (cz < 1.5) return null;
  const cx = dx * CAM.right.x + dy * CAM.right.y + dz * CAM.right.z;
  const cy = dx * CAM.up.x + dy * CAM.up.y + dz * CAM.up.z;
  let sx = (cx / cz) * CAM.focal;
  let sy = -(cy / cz) * CAM.focal;
  // Bank the whole world a little opposite the roll for feel.
  const bank = -plane.roll * 0.42;
  const cosB = Math.cos(bank), sinB = Math.sin(bank);
  const rx = sx * cosB - sy * sinB;
  const ry = sx * sinB + sy * cosB;
  return { x: W / 2 + rx, y: H / 2 + ry, depth: cz, scale: CAM.focal / cz };
}

function mix(c1, c2, t) {
  return [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))];
}
function rgb(c, a = 1) { return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }
const FOG = [238, 146, 104];

function drawSky() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#23204f");
  grad.addColorStop(0.34, "#5d3a78");
  grad.addColorStop(0.58, "#b6547a");
  grad.addColorStop(0.76, "#f07f52");
  grad.addColorStop(1, "#f7a55c");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Early stars up top.
  ctx.fillStyle = "rgba(255,244,220,0.8)";
  for (let i = 0; i < 90; i++) {
    const sx = ((i * 173.3 + SEED % 97) % W + W) % W;
    const sy = ((i * 97.7) % (H * 0.34));
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(renderTime * 1.4 + i));
    ctx.globalAlpha = tw * (1 - sy / (H * 0.4));
    ctx.fillRect(sx, sy, 1.8, 1.8);
  }
  ctx.globalAlpha = 1;

  // The sun sits low in the west; heading west turns you into the glare.
  const sunYaw = -Math.PI / 2 + 0.35;
  const rel = angleDelta(plane.yaw, sunYaw);
  const sunX = W / 2 + Math.tan(clamp(rel, -1.2, 1.2)) * CAM.focal;
  const sunY = H * 0.56 + plane.pitch * H * 0.55;
  if (Math.abs(rel) < 1.35) {
    const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, H * 0.55);
    glow.addColorStop(0, "rgba(255,226,160,0.95)");
    glow.addColorStop(0.12, "rgba(255,180,100,0.55)");
    glow.addColorStop(1, "rgba(255,140,80,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.beginPath();
    ctx.arc(sunX, sunY, H * 0.052, 0, Math.PI * 2);
    ctx.fillStyle = "#ffe9b8";
    ctx.fill();
  }

  // Two silhouette ridge layers that parallax with heading.
  for (const [base, amp, color, par] of [
    [0.60, 46, "rgba(74,44,92,0.75)", 60],
    [0.66, 62, "rgba(52,34,72,0.9)", 130],
  ]) {
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 14) {
      const t = (x + plane.yaw * par * 8) * 0.004;
      const y = H * base - Math.abs(Math.sin(t * 2.1 + par)) * amp - Math.sin(t * 5.3) * amp * 0.3
        + plane.pitch * H * 0.4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function drawClouds() {
  const sorted = [...world.clouds].sort((a, b) =>
    Math.hypot(b.x - plane.x, b.z - plane.z) - Math.hypot(a.x - plane.x, a.z - plane.z));
  for (const c of sorted) {
    const driftX = c.x + ((renderTime * 3.2) % 400);
    const p = project(driftX, c.y, c.z);
    if (!p || p.depth > 4200) continue;
    const r = c.r * p.scale;
    if (r < 6) continue;
    for (let i = 0; i < c.puffs; i++) {
      const off = (i - c.puffs / 2) * r * 0.52;
      const pr = r * (0.55 + 0.3 * Math.sin(c.seed + i * 2.4));
      const g = ctx.createRadialGradient(p.x + off, p.y - pr * 0.25, 1, p.x + off, p.y, pr);
      g.addColorStop(0, "rgba(255,205,190,0.34)");
      g.addColorStop(0.7, "rgba(232,150,165,0.18)");
      g.addColorStop(1, "rgba(220,130,160,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(p.x + off, p.y, pr * 1.35, pr * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function terrainColor(x, z, h, slope) {
  const riverDist = Math.abs(x - world.riverX(z));
  if (riverDist < 40 && h < 16) {
    const glint = 0.5 + 0.5 * Math.sin(z * 0.11 + renderTime * 2.2);
    const water = mix([38, 96, 140], [140, 205, 230], glint * 0.5);
    const bank = mix([86, 116, 70], water, smoothstep(40, 17, riverDist));
    return bank;
  }
  let c;
  if (h < 16) c = [64, 112, 62];
  else if (h < 46) c = mix([74, 122, 64], [128, 140, 74], (h - 16) / 30);
  else if (h < 105) c = mix([128, 140, 74], [146, 112, 84], (h - 46) / 59);
  else if (h < 190) c = mix([146, 112, 84], [120, 96, 104], (h - 105) / 85);
  else c = mix([120, 96, 104], [216, 192, 205], clamp((h - 190) / 130, 0, 1));
  // Warm dusk light from the west, shade on east-facing slopes.
  const shade = clamp(1 - slope * 0.012, 0.68, 1.18);
  return [clamp(c[0] * shade * 1.06, 0, 255), clamp(c[1] * shade * 0.94, 0, 255), clamp(c[2] * shade * 0.9, 0, 255)];
}

function drawTerrain() {
  const fwdX = Math.sin(plane.yaw), fwdZ = Math.cos(plane.yaw);
  const rightX = Math.cos(plane.yaw), rightZ = -Math.sin(plane.yaw);
  const rows = [];
  const ROWS = 54, COLS = 41;
  for (let i = 0; i < ROWS; i++) {
    const dist = 6 + Math.pow(i / (ROWS - 1), 2.15) * 1750;
    const row = [];
    for (let j = 0; j < COLS; j++) {
      const lat = ((j / (COLS - 1)) * 2 - 1) * (dist * 1.05 + 42);
      const x = plane.x + fwdX * dist + rightX * lat;
      const z = plane.z + fwdZ * dist + rightZ * lat;
      const h = world.height(x, z);
      row.push({ x, z, h, p: project(x, h, z), dist });
    }
    rows.push(row);
  }
  for (let i = ROWS - 2; i >= 0; i--) {
    for (let j = 0; j < COLS - 1; j++) {
      const a = rows[i][j], b = rows[i][j + 1], c = rows[i + 1][j + 1], d = rows[i + 1][j];
      if (!a.p || !b.p || !c.p || !d.p) continue;
      const h = (a.h + b.h + c.h + d.h) / 4;
      const slope = (b.h - a.h) + (c.h - d.h);
      let col = terrainColor((a.x + c.x) / 2, (a.z + c.z) / 2, h, slope);
      const fogT = smoothstep(240, 1650, a.dist);
      col = mix(col, FOG, fogT * 0.82);
      // Overdraw each quad a hair past its edges to hide antialias seams.
      const gx = (a.p.x + b.p.x + c.p.x + d.p.x) / 4;
      const gy = (a.p.y + b.p.y + c.p.y + d.p.y) / 4;
      const grow = (p) => ({ x: gx + (p.x - gx) * 1.03, y: gy + (p.y - gy) * 1.03 });
      const [ga, gb, gc, gd] = [grow(a.p), grow(b.p), grow(c.p), grow(d.p)];
      ctx.beginPath();
      ctx.moveTo(ga.x, ga.y);
      ctx.lineTo(gb.x, gb.y);
      ctx.lineTo(gc.x, gc.y);
      ctx.lineTo(gd.x, gd.y);
      ctx.closePath();
      ctx.fillStyle = rgb(col);
      ctx.fill();
    }
  }
}

function drawRunway() {
  const hw = RUNWAY.halfWidth;
  const corners = [
    [RUNWAY.x - hw, RUNWAY.z0], [RUNWAY.x + hw, RUNWAY.z0],
    [RUNWAY.x + hw, RUNWAY.z1], [RUNWAY.x - hw, RUNWAY.z1],
  ].map(([x, z]) => project(x, world.height(x, z) + 0.35, z));
  if (corners.some((p) => !p)) {
    // Partly behind the camera: still try the far threshold lights below.
  } else {
    ctx.beginPath();
    corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = "#33363f";
    ctx.fill();
    ctx.strokeStyle = "rgba(240,240,235,0.85)";
    ctx.lineWidth = 2;
    ctx.stroke();
    // Centreline dashes.
    ctx.fillStyle = "rgba(245,245,240,0.92)";
    for (let z = RUNWAY.z0 + 26; z < RUNWAY.z1 - 16; z += 34) {
      const p1 = project(RUNWAY.x - 0.8, 6.5, z), p2 = project(RUNWAY.x + 0.8, 6.5, z);
      const p3 = project(RUNWAY.x + 0.8, 6.5, z + 15), p4 = project(RUNWAY.x - 0.8, 6.5, z + 15);
      if (!p1 || !p2 || !p3 || !p4) continue;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y);
      ctx.closePath(); ctx.fill();
    }
    // Threshold piano keys.
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const x = RUNWAY.x + i * 3.6;
      const p1 = project(x - 1.1, 6.5, RUNWAY.z0 + 5), p2 = project(x + 1.1, 6.5, RUNWAY.z0 + 5);
      const p3 = project(x + 1.1, 6.5, RUNWAY.z0 + 24), p4 = project(x - 1.1, 6.5, RUNWAY.z0 + 24);
      if (!p1 || !p2 || !p3 || !p4) continue;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y);
      ctx.closePath(); ctx.fill();
    }
  }
  // Edge lights, glowing amber into the dusk.
  for (let z = RUNWAY.z0; z <= RUNWAY.z1; z += 36) {
    for (const side of [-1, 1]) {
      const p = project(RUNWAY.x + side * (hw + 2.5), 7.4, z);
      if (!p || p.depth > 1500) continue;
      const r = clamp(90 * p.scale * 0.06, 1.4, 5);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
      g.addColorStop(0, "rgba(255,214,120,0.95)");
      g.addColorStop(1, "rgba(255,180,80,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 3.2, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawBuildings() {
  const visible = world.buildings
    .map((b) => ({ b, dist: Math.hypot(b.x - plane.x, b.z - plane.z) }))
    .filter((v) => v.dist < 1500)
    .sort((a, b) => b.dist - a.dist);
  for (const { b, dist } of visible) {
    const hw = b.w / 2, hd = b.d / 2, top = b.ground + b.h;
    const base = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    const topP = base.map(([ox, oz]) => project(b.x + ox, top, b.z + oz));
    const botP = base.map(([ox, oz]) => project(b.x + ox, b.ground - 1, b.z + oz));
    if (topP.some((p) => !p) || botP.some((p) => !p)) continue;
    const fogT = smoothstep(300, 1450, dist) * 0.8;
    const wallBase = b.hue < 0.5 ? [96, 78, 92] : b.hue < 0.8 ? [110, 88, 78] : [82, 84, 104];
    // Side faces, west faces catch the last light.
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const lit = i === 3 || i === 0 ? 1.14 : 0.74;
      const col = mix(wallBase.map((v) => clamp(v * lit, 0, 255)), FOG, fogT);
      ctx.beginPath();
      ctx.moveTo(botP[i].x, botP[i].y);
      ctx.lineTo(botP[j].x, botP[j].y);
      ctx.lineTo(topP[j].x, topP[j].y);
      ctx.lineTo(topP[i].x, topP[i].y);
      ctx.closePath();
      ctx.fillStyle = rgb(col);
      ctx.fill();
    }
    // Roof.
    ctx.beginPath();
    topP.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = rgb(mix([64, 52, 66], FOG, fogT));
    ctx.fill();
    // Lit windows on the two camera-facing walls.
    if (dist < 850) {
      ctx.fillStyle = "rgba(255,205,110,0.95)";
      const rowsN = Math.max(2, Math.floor(b.h / 11));
      for (let face = 0; face < 4; face++) {
        const j = (face + 1) % 4;
        for (let r = 0; r < rowsN; r++) {
          for (let cIdx = 0; cIdx < b.windows; cIdx++) {
            const seedBit = Math.sin(b.x * 12.9 + b.z * 7.7 + face * 31 + r * 17 + cIdx * 13);
            if (seedBit < 0.15) continue;
            const t = (cIdx + 0.5) / b.windows;
            const v = (r + 0.55) / rowsN;
            const bx = lerp(botP[face].x, botP[j].x, t), by = lerp(botP[face].y, botP[j].y, t);
            const tx = lerp(topP[face].x, topP[j].x, t), ty = lerp(topP[face].y, topP[j].y, t);
            const wx = lerp(bx, tx, v), wy = lerp(by, ty, v);
            const s = clamp(3.4 * topP[0].scale * 0.055, 1, 4.2);
            ctx.fillRect(wx - s / 2, wy - s / 2, s, s * 1.25);
          }
        }
      }
    }
  }
}

function drawTrees() {
  const cell = 46;
  const cx = Math.floor(plane.x / cell), cz = Math.floor(plane.z / cell);
  const found = [];
  const R = 15;
  for (let i = -R; i <= R; i++) {
    for (let j = -R; j <= R; j++) {
      const t = treeAt(cx + i, cz + j, SEED);
      if (!t) continue;
      const dist = Math.hypot(t.x - plane.x, t.z - plane.z);
      if (dist > 720 || dist < 24) continue;
      // Keep the airfield and river clear.
      if (Math.abs(t.x) < 95 && t.z > RUNWAY.z0 - 90 && t.z < RUNWAY.z1 + 90) continue;
      if (Math.abs(t.x - world.riverX(t.z)) < 26) continue;
      found.push({ ...t, dist });
    }
  }
  found.sort((a, b) => b.dist - a.dist);
  for (const t of found.slice(0, 300)) {
    const ground = world.height(t.x, t.z);
    const base = project(t.x, ground, t.z);
    const tip = project(t.x, ground + 13 * t.s, t.z);
    if (!base || !tip) continue;
    const wdt = clamp(7.5 * t.s * base.scale * 0.09, 1.2, 26);
    const fogT = smoothstep(200, 700, t.dist) * 0.75;
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(base.x - wdt, base.y);
    ctx.lineTo(base.x + wdt, base.y);
    ctx.closePath();
    ctx.fillStyle = rgb(mix([30, 66, 44], FOG, fogT));
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y + (base.y - tip.y) * 0.34);
    ctx.lineTo(base.x - wdt * 0.72, base.y - (base.y - tip.y) * 0.24);
    ctx.lineTo(base.x + wdt * 0.72, base.y - (base.y - tip.y) * 0.24);
    ctx.closePath();
    ctx.fillStyle = rgb(mix([40, 84, 52], FOG, fogT));
    ctx.fill();
  }
}

function drawRings() {
  const order = game.rings
    .map((ring, i) => ({ ring, i, dist: Math.hypot(ring.x - plane.x, ring.y - plane.y, ring.z - plane.z) }))
    .filter((v) => v.dist < 2600)
    .sort((a, b) => b.dist - a.dist);
  for (const { ring, i, dist } of order) {
    const isNext = i === game.ringIndex && game.state !== "menu";
    // Ring plane faces along the course direction.
    const d = ring.dir || { x: 0, y: 0, z: 1 };
    let u = { x: d.z, y: 0, z: -d.x };
    const ul = Math.hypot(u.x, u.y, u.z) || 1;
    u = { x: u.x / ul, y: 0, z: u.z / ul };
    const v = { x: d.y * u.z - d.z * u.y, y: d.z * u.x - d.x * u.z, z: d.x * u.y - d.y * u.x };
    const pts = [];
    let ok = true;
    for (let k = 0; k <= 44; k++) {
      const a = (k / 44) * Math.PI * 2;
      const px = ring.x + (u.x * Math.cos(a) + v.x * Math.sin(a)) * ring.r;
      const py = ring.y + (u.y * Math.cos(a) + v.y * Math.sin(a)) * ring.r;
      const pz = ring.z + (u.z * Math.cos(a) + v.z * Math.sin(a)) * ring.r;
      const p = project(px, py, pz);
      if (!p) { ok = false; break; }
      pts.push(p);
    }
    const centre = project(ring.x, ring.y, ring.z);
    if (!ok || !centre) continue;

    // Light pillar to the ground so rings read from far away.
    const groundP = project(ring.x, world.height(ring.x, ring.z), ring.z);
    if (groundP && ring.state === "pending") {
      ctx.beginPath();
      ctx.moveTo(centre.x, centre.y);
      ctx.lineTo(groundP.x, groundP.y);
      ctx.strokeStyle = isNext ? "rgba(255,205,80,0.4)" : "rgba(110,225,255,0.22)";
      ctx.lineWidth = isNext ? 3 : 2;
      ctx.setLineDash([7, 9]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const pulse = isNext ? 1 + Math.sin(renderTime * 5) * 0.16 : 1;
    let stroke, fill;
    if (ring.state === "hit") { stroke = "rgba(90,255,160,0.55)"; fill = "rgba(90,255,160,0.07)"; }
    else if (ring.state === "missed") { stroke = "rgba(255,95,85,0.6)"; fill = "rgba(255,95,85,0.06)"; }
    else if (isNext) { stroke = "rgba(255,205,80,0.98)"; fill = "rgba(255,205,80,0.13)"; }
    else { stroke = "rgba(110,225,255,0.85)"; fill = "rgba(110,225,255,0.08)"; }

    ctx.beginPath();
    pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.save();
    ctx.shadowColor = stroke;
    ctx.shadowBlur = isNext ? 26 : 13;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = clamp(ring.r * centre.scale * 0.055, 2.2, 11) * pulse;
    ctx.stroke();
    ctx.restore();
    // Inner white-hot core line.
    ctx.beginPath();
    pts.forEach((p, k) => (k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = Math.max(1, clamp(ring.r * centre.scale * 0.02, 1, 3.4));
    ctx.stroke();

    // Chevron studs around the hoop, marching to show direction.
    for (let k = 0; k < 8; k++) {
      const idx = Math.floor(((k / 8 + renderTime * 0.05) % 1) * 44) % pts.length;
      const p = pts[idx];
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(4.6 * centre.scale * 0.09, 1.6, 6), 0, Math.PI * 2);
      ctx.fillStyle = isNext ? "#fff3cf" : "#dff6ff";
      ctx.fill();
    }

    if (ring.state === "missed") {
      const s = ring.r * centre.scale * 0.5;
      ctx.strokeStyle = "rgba(255,95,85,0.85)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(centre.x - s, centre.y - s); ctx.lineTo(centre.x + s, centre.y + s);
      ctx.moveTo(centre.x + s, centre.y - s); ctx.lineTo(centre.x - s, centre.y + s);
      ctx.stroke();
    }

    // Number + distance label on the active ring.
    if (isNext) {
      const labelY = centre.y - ring.r * centre.scale - 16;
      ctx.font = `700 ${clamp(H * 0.026, 15, 24)}px ${SANS}`;
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(20,14,8,0.55)";
      const text = `RING ${ring.id} · ${Math.round(dist)} m`;
      const tw = ctx.measureText(text).width;
      roundRect(centre.x - tw / 2 - 12, labelY - 24, tw + 24, 34, 9);
      ctx.fill();
      ctx.fillStyle = "#ffd76a";
      ctx.fillText(text, centre.x, labelY);
    }
  }
}

function drawParticles() {
  for (const p of particles) {
    const pr = project(p.x, p.y, p.z);
    if (!pr) continue;
    const alpha = 1 - p.age / p.life;
    ctx.beginPath();
    ctx.arc(pr.x, pr.y, clamp(p.size * pr.scale * 0.09, 0.8, 7), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${p.color},${alpha * 0.85})`;
    ctx.fill();
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// The hero prop plane, chase view: cream-and-crimson tourer with a spinning
// prop disc, glass canopy, nav lights and a landing-light beam at dusk.
function drawPlane() {
  const s = Math.min(W, H) / 720;
  const cx = W / 2 - plane.roll * 26 * s;
  const cy = H * 0.60 + plane.pitch * 90 * s + Math.sin(renderTime * 2.1) * 2.2 * s;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.roll * 0.88);
  ctx.scale(s, s);

  // Landing light beam.
  const beam = ctx.createLinearGradient(0, 6, 0, 190);
  beam.addColorStop(0, "rgba(255,240,190,0.30)");
  beam.addColorStop(1, "rgba(255,240,190,0)");
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(-7, 8); ctx.lineTo(7, 8); ctx.lineTo(88, 196); ctx.lineTo(-88, 196);
  ctx.closePath(); ctx.fill();

  // Main wing (behind fuselage), slight dihedral, crimson tips.
  const wingGrad = ctx.createLinearGradient(-196, 0, 196, 0);
  wingGrad.addColorStop(0, "#8e2434");
  wingGrad.addColorStop(0.18, "#e8ddc8");
  wingGrad.addColorStop(0.5, "#f4ead2");
  wingGrad.addColorStop(0.82, "#e8ddc8");
  wingGrad.addColorStop(1, "#8e2434");
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-198, -16);
  ctx.quadraticCurveTo(-120, -34, -26, -26);
  ctx.lineTo(26, -26);
  ctx.quadraticCurveTo(120, -34, 198, -16);
  ctx.quadraticCurveTo(202, 2, 188, 8);
  ctx.quadraticCurveTo(90, 22, 24, 18);
  ctx.lineTo(-24, 18);
  ctx.quadraticCurveTo(-90, 22, -188, 8);
  ctx.quadraticCurveTo(-202, 2, -198, -16);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(70,30,40,0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Aileron hinge lines.
  ctx.strokeStyle = "rgba(90,60,60,0.5)";
  ctx.lineWidth = 1.6;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 96, -22);
    ctx.quadraticCurveTo(side * 150, -20, side * 190, -6);
    ctx.stroke();
  }

  // Tailplane + fin (drawn over wing roots, under fuselage rear).
  ctx.fillStyle = "#e8ddc8";
  ctx.beginPath();
  ctx.moveTo(-74, 66);
  ctx.quadraticCurveTo(0, 52, 74, 66);
  ctx.quadraticCurveTo(76, 80, 60, 82);
  ctx.quadraticCurveTo(0, 72, -60, 82);
  ctx.quadraticCurveTo(-76, 80, -74, 66);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(70,30,40,0.4)";
  ctx.stroke();

  // Fuselage: tapered teardrop, cream over crimson cheatline.
  const fuseGrad = ctx.createLinearGradient(-30, 0, 30, 0);
  fuseGrad.addColorStop(0, "#c9b896");
  fuseGrad.addColorStop(0.32, "#f7efdb");
  fuseGrad.addColorStop(0.55, "#fff8e6");
  fuseGrad.addColorStop(1, "#bfae8c");
  ctx.fillStyle = fuseGrad;
  ctx.beginPath();
  ctx.moveTo(0, -96);
  ctx.quadraticCurveTo(27, -78, 29, -30);
  ctx.quadraticCurveTo(28, 26, 15, 66);
  ctx.quadraticCurveTo(8, 86, 0, 88);
  ctx.quadraticCurveTo(-8, 86, -15, 66);
  ctx.quadraticCurveTo(-28, 26, -29, -30);
  ctx.quadraticCurveTo(-27, -78, 0, -96);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(70,30,40,0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Crimson cheatline sweeping to the tail.
  ctx.fillStyle = "#a5273c";
  ctx.beginPath();
  ctx.moveTo(-28, -18);
  ctx.quadraticCurveTo(0, -6, 28, -18);
  ctx.quadraticCurveTo(24, 34, 12, 68);
  ctx.quadraticCurveTo(0, 58, -12, 68);
  ctx.quadraticCurveTo(-24, 34, -28, -18);
  ctx.closePath(); ctx.fill();
  // Gold pinstripe.
  ctx.strokeStyle = "#e0a83c";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-27, -24);
  ctx.quadraticCurveTo(0, -12, 27, -24);
  ctx.stroke();

  // Vertical fin with sunburst.
  ctx.fillStyle = "#a5273c";
  ctx.beginPath();
  ctx.moveTo(0, 34);
  ctx.quadraticCurveTo(4, 66, 3, 92);
  ctx.lineTo(-3, 92);
  ctx.quadraticCurveTo(-4, 66, 0, 34);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#ffd76a";
  ctx.beginPath(); ctx.arc(0, 74, 5.5, 0, Math.PI * 2); ctx.fill();

  // Canopy glass with dusk reflection.
  const glass = ctx.createLinearGradient(-16, -72, 16, -18);
  glass.addColorStop(0, "#bfe8ff");
  glass.addColorStop(0.45, "#4a7fa8");
  glass.addColorStop(0.75, "#f0a56a");
  glass.addColorStop(1, "#33506e");
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -74);
  ctx.quadraticCurveTo(17, -64, 16, -38);
  ctx.quadraticCurveTo(15, -16, 0, -12);
  ctx.quadraticCurveTo(-15, -16, -16, -38);
  ctx.quadraticCurveTo(-17, -64, 0, -74);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(30,40,60,0.65)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-8, -66);
  ctx.quadraticCurveTo(-12, -44, -9, -24);
  ctx.stroke();
  // Pilot silhouette.
  ctx.fillStyle = "rgba(24,22,38,0.85)";
  ctx.beginPath(); ctx.arc(0, -42, 7.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, -26, 10, 8, 0, 0, Math.PI * 2); ctx.fill();

  // Propeller disc + blades + spinner (nose is away from us, disc peeks out).
  const propR = 56;
  ctx.save();
  ctx.translate(0, -92);
  ctx.scale(1, 0.34);
  const disc = ctx.createRadialGradient(0, 0, 4, 0, 0, propR);
  disc.addColorStop(0, "rgba(240,230,210,0.05)");
  disc.addColorStop(0.8, "rgba(240,230,210,0.16)");
  disc.addColorStop(1, "rgba(255,240,210,0.34)");
  ctx.fillStyle = disc;
  ctx.beginPath(); ctx.arc(0, 0, propR, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(renderTime * (14 + plane.throttle * 30));
  ctx.fillStyle = "rgba(46,34,40,0.8)";
  for (let i = 0; i < 3; i++) {
    ctx.rotate((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.ellipse(0, -propR * 0.58, 5.5, propR * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,214,106,0.9)";
    ctx.beginPath();
    ctx.ellipse(0, -propR * 0.94, 5.5, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(46,34,40,0.8)";
  }
  ctx.restore();
  ctx.fillStyle = "#a5273c";
  ctx.beginPath(); ctx.ellipse(0, -94, 8, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffd76a";
  ctx.beginPath(); ctx.arc(0, -97, 3.4, 0, Math.PI * 2); ctx.fill();

  // Exhaust stubs + boost flame.
  const boosting = (input.boost || input.mouseDown) && game.state === "playing" && !plane.engineOut;
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#4c4048";
    ctx.fillRect(side * 24 - 3, -34, 6, 14);
    if (boosting) {
      const flame = 26 + Math.random() * 22;
      const fg = ctx.createLinearGradient(0, -20, 0, -20 + flame);
      fg.addColorStop(0, "rgba(255,220,140,0.95)");
      fg.addColorStop(0.5, "rgba(255,140,60,0.75)");
      fg.addColorStop(1, "rgba(255,80,40,0)");
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(side * 24 - 5, -20);
      ctx.lineTo(side * 24 + 5, -20);
      ctx.lineTo(side * 24, -20 + flame);
      ctx.closePath(); ctx.fill();
    }
  }

  // Nav lights: red port, green starboard, white tail strobe.
  const blink = Math.sin(renderTime * 4.4) > 0.55;
  const lights = [[-196, -6, "#ff4a4a"], [196, -6, "#3aff7a"], [0, 90, "#ffffff"]];
  for (const [lx, ly, color] of lights) {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = blink ? 18 : 7;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(lx, ly, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// ---- HUD: lit glass instruments -------------------------------------------
function panel(x, y, w, h, alpha = 0.52) {
  roundRect(x, y, w, h, 12);
  ctx.fillStyle = `rgba(9,15,32,${alpha})`;
  ctx.fill();
  ctx.strokeStyle = "rgba(127,231,255,0.4)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function headingDeg() {
  return ((plane.yaw * 180) / Math.PI % 360 + 360) % 360;
}

function drawCompass() {
  const w = Math.min(460, W * 0.44), x = W / 2 - w / 2, y = 14;
  panel(x, y, w, 52);
  const hd = headingDeg();
  ctx.save();
  roundRect(x + 4, y + 4, w - 8, 44, 9);
  ctx.clip();
  ctx.font = `700 15px ${MONO}`;
  ctx.textAlign = "center";
  const names = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
  for (let d = -75; d <= 75; d += 5) {
    const deg = ((Math.round((hd + d) / 5) * 5) % 360 + 360) % 360;
    const px = W / 2 + (deg === ((Math.round(hd / 5) * 5) % 360 + 360) % 360 ? 0 : 0)
      + (((deg - hd + 540) % 360) - 180) * (w / 150);
    if (px < x + 8 || px > x + w - 8) continue;
    const major = deg % 45 === 0;
    ctx.strokeStyle = major ? "#ffd76a" : "rgba(180,230,255,0.65)";
    ctx.lineWidth = major ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(px, y + 34);
    ctx.lineTo(px, y + (major ? 22 : 28));
    ctx.stroke();
    if (major) {
      ctx.fillStyle = deg === 0 ? "#ff8a7a" : "#cfeeff";
      ctx.fillText(names[deg], px, y + 19);
    } else if (deg % 30 === 0) {
      ctx.fillStyle = "rgba(180,230,255,0.8)";
      ctx.font = `700 11px ${MONO}`;
      ctx.fillText(String(deg / 10).padStart(2, "0"), px, y + 19);
      ctx.font = `700 15px ${MONO}`;
    }
  }
  ctx.restore();
  // Heading bug + readout.
  ctx.fillStyle = "#ffd76a";
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, y + 50); ctx.lineTo(W / 2 + 8, y + 50); ctx.lineTo(W / 2, y + 40);
  ctx.closePath(); ctx.fill();
  ctx.font = `700 17px ${MONO}`;
  ctx.textAlign = "center";
  ctx.fillStyle = "#0a1226";
  roundRect(W / 2 - 34, y + 52, 68, 26, 7);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,215,106,0.7)";
  ctx.stroke();
  ctx.fillStyle = "#ffd76a";
  ctx.fillText(`${String(Math.round(hd)).padStart(3, "0")}°`, W / 2, y + 71);
}

function drawTape(side, value, unit, label, step, fmt) {
  const w = 104, h = Math.min(300, H * 0.44);
  const x = side === "left" ? 16 : W - 16 - w;
  const y = H / 2 - h / 2;
  panel(x, y, w, h);
  ctx.save();
  roundRect(x + 4, y + 26, w - 8, h - 52, 8);
  ctx.clip();
  ctx.font = `700 14px ${MONO}`;
  const pxPerUnit = (h - 60) / (step * 6);
  const start = Math.floor((value - step * 3.4) / step) * step;
  for (let v = start; v < value + step * 3.6; v += step) {
    if (v < 0) continue;
    const py = y + h / 2 - (v - value) * pxPerUnit;
    const major = Math.round(v / step) % 2 === 0;
    ctx.strokeStyle = "rgba(180,230,255,0.75)";
    ctx.lineWidth = major ? 2 : 1.1;
    ctx.beginPath();
    if (side === "left") { ctx.moveTo(x + w - 12, py); ctx.lineTo(x + w - (major ? 30 : 21), py); }
    else { ctx.moveTo(x + 12, py); ctx.lineTo(x + (major ? 30 : 21), py); }
    ctx.stroke();
    if (major) {
      ctx.fillStyle = "#cfeeff";
      ctx.textAlign = side === "left" ? "right" : "left";
      ctx.fillText(fmt(v), side === "left" ? x + w - 36 : x + 36, py + 5);
    }
  }
  ctx.restore();
  ctx.font = `700 12px ${SANS}`;
  ctx.textAlign = "center";
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText(label, x + w / 2, y + 19);
  // Current value box.
  const bw = 78;
  ctx.fillStyle = "#0a1226";
  roundRect(x + w / 2 - bw / 2, y + h / 2 - 17, bw, 34, 8);
  ctx.fill();
  ctx.strokeStyle = "rgba(127,231,255,0.85)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.font = `700 19px ${MONO}`;
  ctx.fillStyle = "#aef1ff";
  ctx.fillText(fmt(Math.round(value)), x + w / 2, y + h / 2 + 7);
  ctx.font = `700 11px ${SANS}`;
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText(unit, x + w / 2, y + h - 10);
}

function drawMinimap() {
  const size = Math.min(176, W * 0.2);
  const x = W - size - 16, y = H - size - 16;
  panel(x, y, size, size, 0.58);
  ctx.save();
  roundRect(x + 3, y + 3, size - 6, size - 6, 10);
  ctx.clip();
  ctx.fillStyle = "rgba(16,34,44,0.9)";
  ctx.fillRect(x, y, size, size);
  const scale = size / 3600;
  const toMap = (wx, wz) => ({
    x: x + size / 2 + (wx - plane.x) * scale,
    y: y + size * 0.72 - (wz - plane.z) * scale,
  });
  // River.
  ctx.beginPath();
  for (let z = plane.z - 700; z < plane.z + 2900; z += 120) {
    const p = toMap(world.riverX(z), z);
    if (z === plane.z - 700) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  }
  ctx.strokeStyle = "rgba(90,180,230,0.85)";
  ctx.lineWidth = 3;
  ctx.stroke();
  // Runway.
  const r1 = toMap(RUNWAY.x, RUNWAY.z0), r2 = toMap(RUNWAY.x, RUNWAY.z1);
  ctx.strokeStyle = "#e8e4da";
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(r1.x, r1.y); ctx.lineTo(r2.x, r2.y); ctx.stroke();
  // Rings.
  game.rings.forEach((ring, i) => {
    const p = toMap(ring.x, ring.z);
    ctx.beginPath();
    ctx.arc(p.x, p.y, i === game.ringIndex ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = ring.state === "hit" ? "#5affa0"
      : ring.state === "missed" ? "#ff6a5e"
      : i === game.ringIndex ? "#ffd76a" : "#6ee1ff";
    ctx.fill();
    if (i === game.ringIndex) {
      ctx.strokeStyle = "rgba(255,215,106,0.7)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9 + Math.sin(renderTime * 5) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  // Plane arrow.
  const pp = toMap(plane.x, plane.z);
  ctx.save();
  ctx.translate(pp.x, pp.y);
  ctx.rotate(plane.yaw);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.font = `700 12px ${SANS}`;
  ctx.textAlign = "left";
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText("N ↑", x + 10, y + 19);
}

function drawHUD() {
  if (game.state === "menu") return;
  drawCompass();
  drawTape("left", plane.speed * 1.944, "KNOTS", "AIRSPEED", 10, (v) => String(v));
  drawTape("right", plane.y * 3.281, "FEET", "ALTITUDE", 100, (v) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v));
  drawMinimap();

  // Score / level, top-left.
  panel(16, 14, 196, 76);
  ctx.textAlign = "left";
  ctx.font = `700 12px ${SANS}`;
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText(`LEVEL ${game.level} · RING ${Math.min(game.ringIndex + 1, game.rings.length)}/${game.rings.length}`, 30, 38);
  ctx.font = `700 27px ${MONO}`;
  ctx.fillStyle = "#ffd76a";
  ctx.fillText(String(game.score).padStart(6, "0"), 30, 70);

  // Fuel + time, top-right.
  const fx = W - 212;
  panel(fx, 14, 196, 76);
  ctx.font = `700 12px ${SANS}`;
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText("FUEL", fx + 14, 38);
  ctx.textAlign = "right";
  ctx.fillText(`${Math.floor(game.levelTime / 60)}:${String(Math.floor(game.levelTime % 60)).padStart(2, "0")}`, fx + 182, 38);
  ctx.textAlign = "left";
  roundRect(fx + 14, 48, 168, 16, 8);
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fill();
  const fuelCol = game.fuel > 35 ? "#5affa0" : game.fuel > 16 ? "#ffb347" : "#ff5a4e";
  roundRect(fx + 14, 48, 168 * clamp(game.fuel / 100, 0, 1), 16, 8);
  ctx.fillStyle = fuelCol;
  ctx.fill();
  if (game.fuel <= 16 && Math.sin(renderTime * 7) > 0) {
    ctx.font = `700 13px ${SANS}`;
    ctx.fillStyle = "#ff8a7a";
    ctx.fillText("LOW FUEL", fx + 14, 84);
  }

  // Throttle, bottom-left.
  const tx = 16, ty = H - 92;
  panel(tx, ty, 216, 76);
  ctx.font = `700 12px ${SANS}`;
  ctx.fillStyle = "#8fd8f2";
  ctx.fillText(plane.engineOut ? "ENGINE OUT" : "THROTTLE  W / S", tx + 14, ty + 24);
  roundRect(tx + 14, ty + 36, 188, 15, 7);
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fill();
  const thr = plane.engineOut ? 0 : (input.boost || input.mouseDown) ? 1 : plane.throttle;
  roundRect(tx + 14, ty + 36, 188 * thr, 15, 7);
  ctx.fillStyle = thr > 0.92 ? "#ff9a3c" : "#6ee1ff";
  ctx.fill();
  ctx.font = `700 12px ${MONO}`;
  ctx.fillStyle = "#cfeeff";
  ctx.fillText(`VS ${plane.vy >= 0 ? "+" : ""}${Math.round(plane.vy * 196.85)} ft/min`, tx + 14, ty + 68);

  // Artificial horizon, bottom-centre.
  const hx = W / 2, hy = H - 64, hr = 46;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(hx, hy);
  ctx.rotate(-plane.roll * 0.9);
  const pitchPx = plane.pitch * 95;
  ctx.fillStyle = "#3a6ea8";
  ctx.fillRect(-hr, -hr + pitchPx, hr * 2, hr - pitchPx);
  ctx.fillStyle = "#8a5c3a";
  ctx.fillRect(-hr, pitchPx, hr * 2, hr);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-hr, pitchPx); ctx.lineTo(hr, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(127,231,255,0.65)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = "#ffd76a";
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(hx - 30, hy); ctx.lineTo(hx - 10, hy); ctx.lineTo(hx, hy + 7);
  ctx.lineTo(hx + 10, hy); ctx.lineTo(hx + 30, hy);
  ctx.stroke();

  // Flight-path marker + next-ring guide arrow.
  ctx.strokeStyle = "rgba(174,241,255,0.9)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, H * 0.46, 11, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 24, H * 0.46); ctx.lineTo(W / 2 - 11, H * 0.46);
  ctx.moveTo(W / 2 + 11, H * 0.46); ctx.lineTo(W / 2 + 24, H * 0.46);
  ctx.moveTo(W / 2, H * 0.46 - 11); ctx.lineTo(W / 2, H * 0.46 - 20);
  ctx.stroke();
  const ring = game.rings[game.ringIndex];
  if (ring && game.state === "playing") {
    const p = project(ring.x, ring.y, ring.z);
    const bearing = Math.atan2(ring.x - plane.x, ring.z - plane.z);
    const rel = angleDelta(plane.yaw, bearing);
    if (!p || Math.abs(rel) > 0.62) {
      const ax = W / 2 + clamp(Math.sin(rel), -1, 1) * W * 0.34;
      const ay = H * 0.34;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(clamp(rel, -1.4, 1.4));
      ctx.fillStyle = "#ffd76a";
      ctx.shadowColor = "#ffd76a";
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, -20); ctx.lineTo(14, 12); ctx.lineTo(0, 4); ctx.lineTo(-14, 12);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  // Warnings.
  const ground = world.height(plane.x, plane.z);
  let warning = "";
  if (plane.stalled) warning = "STALL — NOSE DOWN, ADD POWER";
  else if (plane.y - ground < 26 && plane.vy < -2 && !plane.onGround) warning = "PULL UP — TERRAIN";
  else if (plane.onGround) warning = "ON THE RUNWAY — REFUELLING, PITCH UP TO TAKE OFF";
  if (warning && (plane.onGround || Math.sin(renderTime * 8) > -0.25)) {
    ctx.font = `700 ${clamp(H * 0.03, 17, 25)}px ${SANS}`;
    ctx.textAlign = "center";
    const tw = ctx.measureText(warning).width;
    roundRect(W / 2 - tw / 2 - 18, H * 0.2 - 30, tw + 36, 44, 11);
    ctx.fillStyle = plane.onGround ? "rgba(12,40,28,0.72)" : "rgba(70,14,10,0.78)";
    ctx.fill();
    ctx.strokeStyle = plane.onGround ? "#5affa0" : "#ff7a6a";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = plane.onGround ? "#b8ffd4" : "#ffd2c8";
    ctx.fillText(warning, W / 2, H * 0.2);
  }

  if (renderTime < game.messageUntil) {
    ctx.font = `700 ${clamp(H * 0.032, 18, 27)}px ${SANS}`;
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(10,14,30,0.55)";
    const tw = ctx.measureText(game.message).width;
    roundRect(W / 2 - tw / 2 - 18, H * 0.27 - 32, tw + 36, 46, 11);
    ctx.fill();
    ctx.fillStyle = "#ffe9a8";
    ctx.fillText(game.message, W / 2, H * 0.27);
  }
  if (renderTime < game.bannerUntil) {
    const a = clamp((game.bannerUntil - renderTime) / 0.5, 0, 1);
    ctx.globalAlpha = a;
    ctx.font = `700 ${clamp(H * 0.045, 24, 40)}px ${SANS}`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(255,150,60,0.9)";
    ctx.shadowBlur = 24;
    ctx.fillText(game.banner, W / 2, H * 0.16);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
}

// ---- title / end panels -----------------------------------------------------
function drawPanelCard(title, subtitle, lines, footer, accent = "#ffd76a") {
  const w = Math.min(680, W * 0.92);
  const h = 104 + lines.length * 29 + 62;
  const x = W / 2 - w / 2, y = H / 2 - h / 2 - H * 0.13;
  roundRect(x, y, w, h, 22);
  ctx.fillStyle = "rgba(12,14,38,0.72)";
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.textAlign = "center";
  let titleSize = clamp(H * 0.066, 34, 58);
  ctx.font = `700 ${titleSize}px ${SANS}`;
  while (ctx.measureText(title).width > w - 44 && titleSize > 22) {
    titleSize -= 2;
    ctx.font = `700 ${titleSize}px ${SANS}`;
  }
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(255,150,60,0.85)";
  ctx.shadowBlur = 26;
  ctx.fillText(title, W / 2, y + 64);
  ctx.shadowBlur = 0;
  ctx.font = `700 ${clamp(H * 0.026, 15, 21)}px ${SANS}`;
  ctx.fillStyle = accent;
  ctx.fillText(subtitle, W / 2, y + 96);
  ctx.font = `700 ${clamp(H * 0.023, 14, 18.5)}px ${SANS}`;
  ctx.fillStyle = "#d9ecff";
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y + 132 + i * 29));
  const pulse = 0.72 + Math.sin(renderTime * 4) * 0.28;
  ctx.globalAlpha = pulse;
  ctx.font = `700 ${clamp(H * 0.03, 17, 25)}px ${SANS}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(footer, W / 2, y + h - 30);
  ctx.globalAlpha = 1;
}

function drawOverlays() {
  if (game.state === "menu") {
    drawPanelCard(
      "DUSK RING RUNNER",
      "A sunset flight through the valley rings",
      [
        "Fly through the GOLD rings in order — dead centre scores most.",
        "Clear 60% of each course, mind the hills, town and fuel gauge.",
        "← → / A D or mouse: bank      ↑ ↓: climb / dive",
        "W / S: throttle      SHIFT or hold mouse: boost",
        "P: pause    R: restart    M: sound    Land on the runway to refuel",
        game.best > 0 ? `Best score so far: ${game.best}` : "Three levels stand between you and the last light.",
      ],
      "CLICK OR PRESS ENTER TO TAKE OFF",
    );
  } else if (game.state === "won") {
    drawPanelCard(
      "GOLDEN HOUR CHAMPION",
      "All three courses cleared before dark",
      [
        `Final score: ${game.score}`,
        `Best score: ${Math.max(game.best, game.score)}`,
        "The valley lights are coming on below you.",
        "One more lap in the endless dusk?",
      ],
      "CLICK OR PRESS ENTER FOR LEVEL 4",
      "#5affa0",
    );
  } else if (game.state === "lost") {
    drawPanelCard(
      "FLIGHT OVER",
      game.loseReason ? game.loseReason[0].toUpperCase() + game.loseReason.slice(1) : "The dusk wins this round",
      [
        `Score: ${game.score}      Level reached: ${game.level}`,
        `Rings cleared this course: ${game.ringsHit} of ${game.rings.length}`,
        `Best score: ${Math.max(game.best, game.score)}`,
        "Tip: ease off the boost uphill — fuel is altitude money.",
      ],
      "CLICK OR PRESS ENTER TO FLY AGAIN",
      "#ff8a7a",
    );
  } else if (game.state === "paused") {
    drawPanelCard("PAUSED", "The prop ticks over, waiting",
      ["← → bank · ↑ ↓ pitch · W/S throttle · SHIFT boost"],
      "PRESS P OR CLICK TO RESUME", "#6ee1ff");
  }
}

// ---- scene composition ------------------------------------------------------
function render() {
  CAM = camera();
  ctx.save();
  if (game.shake > 0.01) {
    ctx.translate((Math.random() - 0.5) * game.shake * 22, (Math.random() - 0.5) * game.shake * 16);
    game.shake *= 0.9;
  }
  drawSky();
  drawClouds();
  drawTerrain();
  drawRunway();
  drawTrees();
  drawBuildings();
  drawRings();
  drawParticles();
  drawPlane();
  ctx.restore();
  // Soft vignette.
  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vig.addColorStop(0, "rgba(10,6,24,0)");
  vig.addColorStop(1, "rgba(10,6,24,0.38)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  drawHUD();
  drawOverlays();
}

// Menu attract mode: gentle autopilot circling above the airfield.
function attract(dt) {
  const t = renderTime * 0.11;
  plane.x = Math.sin(t) * 330;
  plane.z = 420 + Math.cos(t) * 330;
  plane.y = 168 + Math.sin(renderTime * 0.4) * 16;
  plane.yaw = Math.atan2(Math.cos(t) * 330, -Math.sin(t) * 330);
  plane.roll = 0.42;
  plane.pitch = 0.02;
  plane.speed = 48;
  plane.throttle = 0.7;
  void dt;
}

// Deterministic screenshot poses (?shot=start|play|ring|end&seed=1): real
// renders of the game itself, frozen at composed moments.
function applyShot(shot) {
  setupLevel(1, false);
  if (shot === "start") {
    game.state = "menu";
    plane.x = -34; plane.y = 104; plane.z = -60;
    plane.yaw = 0.1; plane.pitch = 0.05; plane.roll = -0.16;
    plane.speed = 52; plane.throttle = 0.8;
  } else if (shot === "play") {
    game.state = "playing";
    game.rings[0].state = "hit"; game.rings[1].state = "hit";
    game.ringIndex = 2; game.ringsHit = 2;
    game.score = 1840; game.fuel = 82; game.levelTime = 47;
    const ring = game.rings[2];
    plane.x = ring.x - ring.dir.x * 305 - 68;
    plane.y = ring.y - ring.dir.y * 305 + 16;
    plane.z = ring.z - ring.dir.z * 305;
    plane.yaw = Math.atan2(ring.x - plane.x, ring.z - plane.z) + 0.17;
    plane.pitch = 0.05; plane.roll = 0.3;
    plane.speed = 58; plane.throttle = 0.82;
    message("RING 2 CLEAR  +920", 99);
  } else if (shot === "ring") {
    game.state = "playing";
    game.level = 2;
    game.rings = makeCourse(SEED, 2, world.height);
    let prev = { x: 0, y: 90, z: 0 };
    for (const ring of game.rings) {
      const dx = ring.x - prev.x, dy = ring.y - prev.y, dz = ring.z - prev.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      ring.dir = { x: dx / len, y: dy / len, z: dz / len };
      prev = ring;
    }
    game.rings[0].state = "hit"; game.rings[1].state = "hit"; game.rings[2].state = "hit";
    game.ringIndex = 3; game.ringsHit = 3;
    game.score = 3960; game.fuel = 64; game.levelTime = 83;
    const ring = game.rings[3];
    plane.x = ring.x - ring.dir.x * 215 + 14;
    plane.y = ring.y - ring.dir.y * 215 - 6;
    plane.z = ring.z - ring.dir.z * 215;
    plane.yaw = Math.atan2(ring.x - plane.x, ring.z - plane.z);
    plane.pitch = 0.02; plane.roll = -0.22;
    plane.speed = 63; plane.throttle = 0.88;
  } else if (shot === "end") {
    game.state = "won";
    game.level = 3;
    game.score = 12480; game.best = 12480;
    game.rings.forEach((r) => { r.state = "hit"; });
    game.ringsHit = game.rings.length;
    game.ringIndex = game.rings.length;
    game.fuel = 38; game.levelTime = 214;
    plane.x = 120; plane.y = 210; plane.z = 1500;
    plane.yaw = -0.5; plane.pitch = 0.04; plane.roll = 0.34;
    plane.speed = 54; plane.throttle = 0.74;
  }
}

setupLevel(1, false);
if (SHOT) applyShot(SHOT);
say("Dusk Ring Runner. Press Enter or click to take off.");

// Small read-only hook so automated play-tests can verify win/lose paths.
window.__dusk = {
  snapshot: () => ({
    state: game.state, level: game.level, score: game.score,
    ringIndex: game.ringIndex, rings: game.rings.length, ringsHit: game.ringsHit,
    fuel: Math.round(game.fuel), speed: Math.round(plane.speed),
    x: Math.round(plane.x), y: Math.round(plane.y), z: Math.round(plane.z),
    yaw: plane.yaw, pitch: plane.pitch,
    nextRing: game.rings[game.ringIndex]
      ? { x: game.rings[game.ringIndex].x, y: game.rings[game.ringIndex].y, z: game.rings[game.ringIndex].z }
      : null,
  }),
  start: () => startGame(),
};

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  renderTime += dt;
  if (SHOT) {
    // Frozen pose; only pulses, prop and particles animate.
    updateParticles(dt);
  } else if (game.state === "menu") {
    attract(dt);
    updateParticles(dt);
  } else {
    update(dt);
    updateParticles(dt);
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
