/**
 * Pure, decoupled particle simulation for floating glowing hearts and 4-point sparkles
 * rendered inside the WebGL 2 Love Photo canvas.
 * Coordinates live in aspect-corrected viewport space:
 *   x in [-halfW, halfW], y in [-halfH, halfH]
 * so particle sizes stay visually consistent across every camera zoom level.
 */

export const DEFAULT_MAX_PARTICLES = 180;
export const PARTICLE_FLOATS = 8; // [x, y, size, rot, kind, alpha, seed, pad]

export type ParticleKind = 0 | 1; // 0 = glowing heart, 1 = 4-point sparkle

export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  rot: number;
  vrot: number;
  kind: ParticleKind;
  seed: number;
}

export interface ParticleSystem {
  maxCount: number;
  particles: Particle[];
  revealAccum: number;
  holdAccum: number;
  returnAccum: number;
  seed: number;
}

export interface ParticleStepInput {
  halfW: number;
  halfH: number;
  /** True while user clicks/touches and holds the photo */
  holding: boolean;
  /** Pointer coordinate in viewport space [-halfW..halfW, -halfH..halfH] */
  pointerX: number;
  pointerY: number;
  /** True during the cinematic zoom-out reveal animation */
  revealActive: boolean;
  /** True during the Reel's gentle zoom-back-in return animation */
  returnActive?: boolean;
  /** Disable spawning when prefers-reduced-motion is active */
  enabled?: boolean;
}

function nextRand(sys: ParticleSystem): number {
  sys.seed = (sys.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(sys.seed ^ (sys.seed >>> 15), 1 | sys.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
}

function makeDeadParticle(): Particle {
  return {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    life: 1,
    size: 0.015,
    rot: 0,
    vrot: 0,
    kind: 0,
    seed: 0,
  };
}

export function createParticleSystem(
  maxCount = DEFAULT_MAX_PARTICLES,
  initialSeed = 42,
): ParticleSystem {
  return {
    maxCount,
    particles: Array.from({ length: maxCount }, () => makeDeadParticle()),
    revealAccum: 0,
    holdAccum: 0,
    returnAccum: 0,
    seed: initialSeed,
  };
}

export function resetParticleSystem(sys: ParticleSystem): void {
  for (let i = 0; i < sys.particles.length; i++) {
    sys.particles[i].active = false;
    sys.particles[i].age = 0;
  }
  sys.revealAccum = 0;
  sys.holdAccum = 0;
  sys.returnAccum = 0;
}

export function spawnParticle(
  sys: ParticleSystem,
  opts: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    size: number;
    kind: ParticleKind;
    rot?: number;
    vrot?: number;
    seed?: number;
  },
): void {
  let slot: Particle | null = null;
  let oldest: Particle = sys.particles[0];

  for (let i = 0; i < sys.particles.length; i++) {
    const p = sys.particles[i];
    if (!p.active) {
      slot = p;
      break;
    }
    if (p.age / Math.max(0.01, p.life) > oldest.age / Math.max(0.01, oldest.life)) {
      oldest = p;
    }
  }

  const target = slot ?? oldest;
  target.active = true;
  target.x = opts.x;
  target.y = opts.y;
  target.vx = opts.vx;
  target.vy = opts.vy;
  target.age = 0;
  target.life = Math.max(0.2, opts.life);
  target.size = Math.max(0.004, opts.size);
  target.kind = opts.kind;
  target.rot = opts.rot ?? 0;
  target.vrot = opts.vrot ?? 0;
  target.seed = opts.seed ?? nextRand(sys);
}

export function countActiveParticles(sys: ParticleSystem): number {
  let count = 0;
  for (let i = 0; i < sys.particles.length; i++) {
    if (sys.particles[i].active) count++;
  }
  return count;
}

export function stepParticleSystem(
  sys: ParticleSystem,
  rawDt: number,
  input: ParticleStepInput,
): void {
  const dt = Math.min(Math.max(0, rawDt), 0.08);
  const enabled = input.enabled !== false;

  // Update living particles
  for (let i = 0; i < sys.particles.length; i++) {
    const p = sys.particles[i];
    if (!p.active) continue;
    p.age += dt;
    if (p.age >= p.life) {
      p.active = false;
      continue;
    }

    // Gentle upward float + organic horizontal sway
    const sway = Math.sin(p.age * (1.8 + p.seed * 1.4) + p.seed * 6.283) * 0.024;
    p.x += (p.vx + sway) * dt;
    p.y += p.vy * dt;
    p.vx *= Math.exp(-1.1 * dt);
    p.vy += (p.kind === 0 ? 0.032 : 0.012) * dt;
    p.rot += p.vrot * dt;
  }

  if (!enabled || dt <= 0) return;

  const safeHalfW = Math.max(0.2, input.halfW);
  const safeHalfH = Math.max(0.2, input.halfH);

  // 1. Graceful airy ring of glowing hearts & sparkles blossoming around the cursor while holding
  if (input.holding) {
    sys.holdAccum += dt * 11.5;
    while (sys.holdAccum >= 1) {
      sys.holdAccum -= 1;
      const isHeart = nextRand(sys) < 0.54;
      const angle = nextRand(sys) * Math.PI * 2;
      const dist = 0.055 + nextRand(sys) * 0.11;
      const speed = isHeart ? 0.045 + nextRand(sys) * 0.065 : 0.055 + nextRand(sys) * 0.095;
      spawnParticle(sys, {
        x: input.pointerX + Math.cos(angle) * dist,
        y: input.pointerY + Math.sin(angle) * dist,
        vx: Math.cos(angle) * speed * 0.78,
        vy: Math.sin(angle) * speed * 0.42 + (isHeart ? 0.115 : 0.045),
        life: isHeart ? 1.5 + nextRand(sys) * 1.15 : 0.95 + nextRand(sys) * 0.75,
        size: isHeart ? 0.017 + nextRand(sys) * 0.014 : 0.013 + nextRand(sys) * 0.016,
        kind: isHeart ? 0 : 1,
        rot: isHeart ? (nextRand(sys) - 0.5) * 0.42 : nextRand(sys) * Math.PI,
        vrot: isHeart ? (nextRand(sys) - 0.5) * 0.45 : (nextRand(sys) - 0.5) * 1.6,
      });
    }
  } else {
    sys.holdAccum = 0;
  }

  // 2. Ambient glowing hearts & stardust drifting during the zoom-out reveal animation
  if (input.revealActive) {
    sys.revealAccum += dt * 9.0;
    while (sys.revealAccum >= 1) {
      sys.revealAccum -= 1;
      const isHeart = nextRand(sys) < 0.45;
      const rx = (nextRand(sys) * 2 - 1) * safeHalfW * 0.88;
      const ry = (nextRand(sys) * 2 - 1) * safeHalfH * 0.82 - 0.08;
      spawnParticle(sys, {
        x: rx,
        y: ry,
        vx: (nextRand(sys) - 0.5) * 0.032,
        vy: isHeart ? 0.068 + nextRand(sys) * 0.072 : 0.024 + nextRand(sys) * 0.052,
        life: isHeart ? 2.4 + nextRand(sys) * 1.6 : 1.5 + nextRand(sys) * 1.3,
        size: isHeart ? 0.016 + nextRand(sys) * 0.015 : 0.012 + nextRand(sys) * 0.018,
        kind: isHeart ? 0 : 1,
        rot: isHeart ? (nextRand(sys) - 0.5) * 0.35 : nextRand(sys) * Math.PI,
        vrot: isHeart ? (nextRand(sys) - 0.5) * 0.32 : (nextRand(sys) - 0.5) * 1.1,
      });
    }
  } else {
    sys.revealAccum = 0;
  }

  // 3. Soft shimmering stardust & hearts during the Reel's return zoom back to the hero text
  if (input.returnActive) {
    sys.returnAccum += dt * 7.5;
    while (sys.returnAccum >= 1) {
      sys.returnAccum -= 1;
      const isHeart = nextRand(sys) < 0.42;
      const rx = (nextRand(sys) * 2 - 1) * safeHalfW * 0.72;
      const ry = (nextRand(sys) * 2 - 1) * safeHalfH * 0.72;
      spawnParticle(sys, {
        x: rx,
        y: ry,
        vx: -rx * 0.06 + (nextRand(sys) - 0.5) * 0.02,
        vy: isHeart ? 0.04 + nextRand(sys) * 0.05 : 0.015 + nextRand(sys) * 0.035,
        life: isHeart ? 2.0 + nextRand(sys) * 1.1 : 1.2 + nextRand(sys) * 0.9,
        size: isHeart ? 0.02 + nextRand(sys) * 0.018 : 0.014 + nextRand(sys) * 0.018,
        kind: isHeart ? 0 : 1,
        rot: isHeart ? (nextRand(sys) - 0.5) * 0.35 : nextRand(sys) * Math.PI,
        vrot: isHeart ? (nextRand(sys) - 0.5) * 0.35 : (nextRand(sys) - 0.5) * 1.4,
      });
    }
  } else {
    sys.returnAccum = 0;
  }
}

export function packParticleBuffer(sys: ParticleSystem, out: Float32Array): number {
  let activeCount = 0;
  const maxSlots = Math.floor(out.length / PARTICLE_FLOATS);

  for (let i = 0; i < sys.particles.length && activeCount < maxSlots; i++) {
    const p = sys.particles[i];
    if (!p.active) continue;

    const u = Math.min(1, Math.max(0, p.age / Math.max(0.01, p.life)));
    // Soft fade in over first 16%, gentle long fade out over final 52%
    const fadeIn = Math.min(1, u / 0.16);
    const fadeOut = u < 0.48 ? 1 : Math.pow(1 - (u - 0.48) / 0.52, 1.65);
    const alpha = Math.max(0, Math.min(1, fadeIn * fadeOut));
    // Gentle pop-in scale during birth
    const popScale = p.size * (0.65 + 0.5 * Math.sin(Math.min(1, u / 0.28) * Math.PI * 0.5));

    const base = activeCount * PARTICLE_FLOATS;
    out[base] = p.x;
    out[base + 1] = p.y;
    out[base + 2] = popScale;
    out[base + 3] = p.rot;
    out[base + 4] = p.kind;
    out[base + 5] = alpha;
    out[base + 6] = p.seed;
    out[base + 7] = 0;
    activeCount++;
  }

  return activeCount;
}
