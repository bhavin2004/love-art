import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countActiveParticles,
  createParticleSystem,
  packParticleBuffer,
  PARTICLE_FLOATS,
  resetParticleSystem,
  spawnParticle,
  stepParticleSystem,
} from './loveParticles';

test('particle system emits glowing hearts and sparkles during reveal and click-and-hold', () => {
  const sys = createParticleSystem(64, 123);
  assert.equal(countActiveParticles(sys), 0);

  // Reveal emission populates ambient drifting hearts & sparkles
  for (let i = 0; i < 20; i++) {
    stepParticleSystem(sys, 0.05, {
      halfW: 0.72,
      halfH: 0.5,
      holding: false,
      pointerX: 0,
      pointerY: 0,
      revealActive: true,
    });
  }
  const afterReveal = countActiveParticles(sys);
  assert.ok(afterReveal >= 6, `Expected ambient reveal particles, got ${afterReveal}`);

  // Holding emits right around pointer coordinates (~11.5/sec airy ring)
  resetParticleSystem(sys);
  for (let i = 0; i < 20; i++) {
    stepParticleSystem(sys, 0.05, {
      halfW: 0.72,
      halfH: 0.5,
      holding: true,
      pointerX: 0.25,
      pointerY: -0.1,
      revealActive: false,
    });
  }
  const active = sys.particles.filter((p) => p.active);
  assert.ok(active.length >= 9, `Expected hold particles, got ${active.length}`);
  assert.ok(active.some((p) => p.kind === 0), 'Expected glowing hearts');
  assert.ok(active.some((p) => p.kind === 1), 'Expected twinkling sparkles');
  for (const p of active) {
    assert.ok(Math.abs(p.x - 0.25) < 0.35, `Expected particle near pointer X, got ${p.x}`);
    assert.ok(Math.abs(p.y - -0.1) < 0.35, `Expected particle near pointer Y, got ${p.y}`);
  }
});

test('particle pool caps cleanly at maxCount and expires particles smoothly', () => {
  const sys = createParticleSystem(5, 99);
  for (let i = 0; i < 12; i++) {
    spawnParticle(sys, {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0.1,
      life: 0.5,
      size: 0.02,
      kind: i % 2 === 0 ? 0 : 1,
    });
  }
  assert.equal(countActiveParticles(sys), 5);

  const buf = new Float32Array(5 * PARTICLE_FLOATS);
  stepParticleSystem(sys, 0.08, {
    halfW: 0.8,
    halfH: 0.5,
    holding: false,
    pointerX: 0,
    pointerY: 0,
    revealActive: false,
  });
  const packed = packParticleBuffer(sys, buf);
  assert.equal(packed, 5);
  for (let i = 0; i < packed; i++) {
    const base = i * PARTICLE_FLOATS;
    assert.ok(Number.isFinite(buf[base]));
    assert.ok(buf[base + 5] >= 0 && buf[base + 5] <= 1);
  }

  // Advance past particle life -> all expire cleanly
  for (let i = 0; i < 20; i++) {
    stepParticleSystem(sys, 0.05, {
      halfW: 0.8,
      halfH: 0.5,
      holding: false,
      pointerX: 0,
      pointerY: 0,
      revealActive: false,
    });
  }
  assert.equal(countActiveParticles(sys), 0);
});

test('reduced motion disables particle spawning while reset clears pool', () => {
  const sys = createParticleSystem(32, 7);
  stepParticleSystem(sys, 0.05, {
    halfW: 0.8,
    halfH: 0.5,
    holding: true,
    pointerX: 0,
    pointerY: 0,
    revealActive: true,
    returnActive: true,
    enabled: false,
  });
  assert.equal(countActiveParticles(sys), 0);

  spawnParticle(sys, { x: 0, y: 0, vx: 0, vy: 0.1, life: 1, size: 0.02, kind: 0 });
  assert.equal(countActiveParticles(sys), 1);
  resetParticleSystem(sys);
  assert.equal(countActiveParticles(sys), 0);
});
