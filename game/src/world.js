// The valley: seeded rolling hills, a winding river, a small lit town, pine
// forest and the home runway. Everything is a pure function of (x, z, seed),
// so the terrain the renderer draws is exactly the terrain you can crash into.

import { mulberry32, hash2, clamp, lerp, smoothstep } from "./rng.js";

export const RUNWAY = { x: 0, z0: -60, z1: 300, halfWidth: 16, heading: 0 };

export function makeWorld(seed) {
  const rng = mulberry32(seed * 7919 + 13);
  // A handful of seeded hill bumps layered over broad sine swells.
  const bumps = [];
  for (let i = 0; i < 26; i++) {
    bumps.push({
      x: (rng() - 0.5) * 5200,
      z: rng() * 6200 - 600,
      r: 320 + rng() * 640,
      h: 26 + rng() * 88,
    });
  }
  const riverPhase = rng() * Math.PI * 2;
  const riverAmp = 210 + rng() * 90;

  const riverX = (z) => Math.sin(z * 0.00135 + riverPhase) * riverAmp + Math.sin(z * 0.0041 + riverPhase * 2) * 46;

  function rawHeight(x, z) {
    let h = 14
      + Math.sin(x * 0.0016 + seed) * Math.cos(z * 0.0013) * 26
      + Math.sin((x + z) * 0.00062 + seed * 2.1) * 34
      + Math.sin(x * 0.006 + z * 0.004) * 3.2;
    // Hills stay gentle inside the flight corridor, dramatic outside it.
    const corridor = 0.42 + 0.58 * smoothstep(620, 1250, Math.abs(x));
    for (const b of bumps) {
      const dx = x - b.x, dz = z - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < b.r * b.r) {
        const t = 1 - Math.sqrt(d2) / b.r;
        h += b.h * corridor * t * t * (3 - 2 * t);
      }
    }
    // Valley walls rise far from the flight corridor so the horizon reads.
    h += smoothstep(1500, 3400, Math.abs(x)) * 190;
    h += smoothstep(4600, 6800, z) * 160;
    return h;
  }

  function height(x, z) {
    let h = rawHeight(x, z);
    // Carve the river channel.
    const rd = Math.abs(x - riverX(z));
    if (rd < 90) h = lerp(2.5, h, smoothstep(16, 90, rd));
    // Flatten the airfield pad around the runway.
    const padX = smoothstep(150, 46, Math.abs(x - RUNWAY.x));
    const padZ = smoothstep(RUNWAY.z0 - 170, RUNWAY.z0 + 40, z) * smoothstep(RUNWAY.z1 + 230, RUNWAY.z1 + 30, z);
    h = lerp(h, 6, padX * padZ);
    return h;
  }

  // Town: two seeded clusters of lit buildings east of the river.
  const buildings = [];
  const townRng = mulberry32(seed * 104729 + 7);
  const clusters = [
    { x: 430, z: 1150, n: 34 },
    { x: -520, z: 2350, n: 26 },
    { x: 360, z: 3450, n: 22 },
  ];
  for (const c of clusters) {
    for (let i = 0; i < c.n; i++) {
      const gx = c.x + (townRng() - 0.5) * 420;
      const gz = c.z + (townRng() - 0.5) * 520;
      const w = 16 + townRng() * 26;
      const d = 16 + townRng() * 26;
      const tall = townRng() < 0.18;
      buildings.push({
        x: gx, z: gz, w, d,
        h: tall ? 44 + townRng() * 46 : 12 + townRng() * 26,
        hue: townRng(),
        windows: 2 + Math.floor(townRng() * 5),
        ground: height(gx, gz),
      });
    }
  }

  // Clouds: seeded billboards drifting slowly east.
  const clouds = [];
  const cloudRng = mulberry32(seed * 31337 + 3);
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: (cloudRng() - 0.5) * 5600,
      y: 240 + cloudRng() * 260,
      z: cloudRng() * 6400 - 500,
      r: 90 + cloudRng() * 190,
      puffs: 3 + Math.floor(cloudRng() * 4),
      seed: cloudRng() * 100,
    });
  }

  return { seed, height, riverX, buildings, clouds };
}

// Pine trees live on a hashed grid: present or not is a pure function of the
// cell, so the forest is endless and identical for a given seed.
export function treeAt(cellX, cellZ, seed) {
  const r = hash2(cellX, cellZ, seed ^ 0x51ab);
  if (r > 0.42) return null;
  const jx = hash2(cellX, cellZ, seed ^ 0x77c1);
  const jz = hash2(cellX, cellZ, seed ^ 0x9e37);
  return { x: cellX * 46 + jx * 34, z: cellZ * 46 + jz * 34, s: 0.75 + r * 1.5 };
}

// The ring course for a level: rings climb and swing wider as levels rise.
// Ring 1 always sits straight off the runway so takeoff has a clear target.
export function makeCourse(seed, level, groundHeight = () => 0) {
  const rng = mulberry32(seed * 6151 + level * 1013);
  const count = 6 + level * 2;
  const rings = [];
  let x = 0, z = 560, y = 128;
  for (let i = 0; i < count; i++) {
    // Every ring hangs at least 58 m over its own terrain.
    y = Math.max(y, groundHeight(x, z) + 58);
    rings.push({ x, y, z, r: Math.max(24, 40 - level * 3 - i * 0.4), state: "pending", id: i + 1 });
    const swing = (rng() - 0.5) * (340 + level * 130);
    x = clamp(x + swing, -720, 720);
    z += 390 + rng() * 150;
    y = clamp(y + (rng() - 0.42) * 120, 108, 330);
  }
  return rings;
}
