import test from 'node:test';
import assert from 'node:assert/strict';
import { COLOUR_MOODS, LOVE_PHRASES, MOOD_IDS, PHRASE_THEMES, THEME_IDS } from './lovePhrases';
import {
  analyzePhotoPixels,
  buildExportCameraState,
  buildExportFilename,
  buildVideoFilename,
  clampPan,
  computeCameraState,
  computeCoverRect,
  computeReelCameraState,
  computeTypingBeats,
  resolveExportDimensions,
  springStep,
  TIMELINE_DURATION,
  TYPE_KEY_TIMES,
  VIDEO_REVEAL_DURATION,
  VIDEO_TARGETS,
} from './loveMath';

test('LOVE_PHRASES has 60 unique non-empty languages starting with English', () => {
  assert.equal(LOVE_PHRASES.length, 60);
  assert.equal(LOVE_PHRASES[0].language, 'English');
  assert.equal(LOVE_PHRASES[0].text, 'I love you');
  const unique = new Set(LOVE_PHRASES.map((p) => p.language));
  assert.equal(unique.size, 60);
  for (const p of LOVE_PHRASES) {
    assert.ok(p.text.trim().length > 0);
  }
});

test('all 5 phrase themes and 4 colour moods are well-formed and unique', () => {
  assert.equal(COLOUR_MOODS.length, 4);
  assert.deepEqual(COLOUR_MOODS.map((m) => m.id), [...MOOD_IDS]);
  assert.deepEqual(COLOUR_MOODS.map((m) => m.shaderIndex), [0, 1, 2, 3]);

  assert.equal(PHRASE_THEMES.length, 5);
  assert.deepEqual(PHRASE_THEMES.map((t) => t.id), [...THEME_IDS]);
  for (const theme of PHRASE_THEMES) {
    assert.ok(theme.phrases.length >= 40, `Expected >=40 phrases for ${theme.id}`);
    assert.equal(theme.phrases[0].language, 'English');
    assert.equal(theme.phrases[0].text, theme.heroText);
    const unique = new Set(theme.phrases.map((p) => p.language));
    assert.equal(unique.size, theme.phrases.length, `Duplicate language in ${theme.id}`);
    for (const p of theme.phrases) {
      assert.ok(p.text.trim().length > 0);
    }

    const beats = computeTypingBeats(theme.heroText);
    assert.equal(beats.length, Array.from(theme.heroText).length);
    for (let i = 1; i < beats.length; i++) {
      assert.ok(beats[i] > beats[i - 1], `Beats must strictly increase for ${theme.id}`);
    }
  }
  assert.deepEqual(computeTypingBeats('I love you'), [...TYPE_KEY_TIMES]);
});

test('computeCoverRect and clampPan keep cropped photo covering frame', () => {
  const land = computeCoverRect(1600, 900, 320, 400, 1, 0, 0);
  assert.ok(land.width >= 320 && land.height >= 400);
  assert.ok(land.x <= 0 && land.y <= 0);

  const clamped = clampPan(500, -500, 1, 400, 500, 400, 500);
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 0);
});

test('springStep converges smoothly toward target without NaN', () => {
  let x = 0;
  let v = 0;
  for (let i = 0; i < 120; i++) {
    [x, v] = springStep(x, v, 2.8, 3.6, 0.016);
  }
  assert.ok(Math.abs(x - 2.8) < 0.05, `Expected near 2.8, got ${x}`);
  assert.ok(Number.isFinite(v));
});

test('analyzePhotoPixels normalizes luminance and returns 3 ordered focal spots', () => {
  const w = 80;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inEye = Math.hypot(x - 32, y - 34) < 6 || Math.hypot(x - 48, y - 34) < 6;
      const inSmile = Math.hypot(x - 40, y - 58) < 9;
      const val = inEye ? 245 : inSmile ? 210 : 28;
      rgba[idx] = val;
      rgba[idx + 1] = Math.round(val * 0.9);
      rgba[idx + 2] = Math.round(val * 0.78);
      rgba[idx + 3] = 255;
    }
  }

  const analyzed = analyzePhotoPixels(rgba, w, h);
  assert.equal(analyzed.width, w);
  assert.equal(analyzed.height, h);
  assert.equal(analyzed.spots.length, 3);
  assert.ok(analyzed.spots[0][1] >= analyzed.spots[1][1]);
  assert.ok(analyzed.spots[1][1] >= analyzed.spots[2][1]);
  // Center bright spot should have higher alpha than corner
  const cornerAlpha = analyzed.pixels[3];
  const centerAlpha = analyzed.pixels[(34 * w + 32) * 4 + 3];
  assert.ok(centerAlpha > cornerAlpha);
});

test('computeCameraState follows exact Giftiee timeline stages', () => {
  const start = { zoom: 18, y: 0.002 };
  const spots: [number, number][] = [[-0.1, 0.12], [0.1, 0.05], [0, -0.1]];

  // 0.5s: hero zoom, nothing typed yet, blinking caret active
  const s0 = computeCameraState(0.5, spots, start);
  assert.ok(s0.zoom > 15);
  assert.equal(s0.typed, 0);
  assert.equal(s0.reveal, 0);
  assert.equal(s0.photo, 0);

  // 2.0s: mid typing "I love you"
  const sType = computeCameraState(2.0, spots, start);
  assert.ok(sType.typed > 2 && sType.typed < 8);

  // 7.2s: line 1 visible, words revealing
  const sLine1 = computeCameraState(7.2, spots, start);
  assert.ok(sLine1.line1 > 0.4);
  assert.ok(sLine1.reveal > 0.3);

  // 15.2s: photo completely revealed, line 2 visible
  const sLine2 = computeCameraState(15.2, spots, start);
  assert.equal(sLine2.photo, 1);
  assert.ok(sLine2.line2 > 0.4);
  assert.ok(sLine2.zoom < 1.05);

  // 23.0s: automatic spotlight tour zoomed in around ~2.7x
  const sTour = computeCameraState(23.0, spots, start);
  assert.ok(sTour.zoom > 2.2);
  assert.ok(sTour.spot > 0.8);

  // 32.0s: settled full portrait
  const sEnd = computeCameraState(TIMELINE_DURATION, spots, start);
  assert.ok(Math.abs(sEnd.zoom - 1) < 0.02);
  assert.equal(sEnd.photo, 1);
  assert.ok(sEnd.line2 > 0.8);
});

test('resolveExportDimensions returns exact 4K targets and safely clamps to GPU max', () => {
  const portrait = resolveExportDimensions('4:5', 4096);
  assert.equal(portrait.width, 2400);
  assert.equal(portrait.height, 3000);
  assert.equal(portrait.label, '2400 × 3000 px');

  const wide = resolveExportDimensions('16:9', 4096);
  assert.equal(wide.width, 3840);
  assert.equal(wide.height, 2160);
  assert.equal(wide.label, '3840 × 2160 px');

  // Older mobile GPU with 2048px cap preserves exact aspect ratios with even dims
  const clampedPortrait = resolveExportDimensions('4:5', 2048);
  assert.ok(clampedPortrait.height <= 2048);
  assert.equal(clampedPortrait.width % 2, 0);
  assert.equal(clampedPortrait.height % 2, 0);
  assert.ok(Math.abs(clampedPortrait.width / clampedPortrait.height - 0.8) < 0.01);

  const clampedWide = resolveExportDimensions('16:9', 2048);
  assert.equal(clampedWide.width, 2048);
  assert.equal(clampedWide.height, 1152);
});

test('buildExportCameraState and video targets are exact', () => {
  const spots: [number, number][] = [[-0.08, 0.14], [0.1, 0.05], [0, -0.1]];

  const full = buildExportCameraState('full', null, spots);
  assert.equal(full.zoom, 1);
  assert.equal(full.photo, 1);
  assert.equal(full.reveal, 1);
  assert.equal(full.spot, 0);
  assert.equal(full.line1, 0);
  assert.equal(full.line2, 0);

  // When not currently zoomed in, defaults to focal spot close-up at 2.7x
  const zoomedIdle = buildExportCameraState('zoomed', full, spots);
  assert.equal(zoomedIdle.zoom, 2.7);
  assert.equal(zoomedIdle.spotX, spots[0][0]);
  assert.equal(zoomedIdle.spotY, spots[0][1]);
  assert.equal(zoomedIdle.spot, 1);

  // When actively zoomed in, preserves user's exact framing
  const liveZoom = { ...full, zoom: 2.8, x: 0.1, y: -0.05, spotX: 0.15, spotY: -0.08, spot: 0.9 };
  const zoomedLive = buildExportCameraState('zoomed', liveZoom, spots);
  assert.equal(zoomedLive.zoom, 2.8);
  assert.equal(zoomedLive.spotX, 0.15);
  assert.equal(zoomedLive.spotY, -0.08);
  assert.equal(buildExportFilename('4:5', 'full'), 'love-photo-portrait-4k.png');
  assert.equal(buildExportFilename('16:9', 'zoomed'), 'love-photo-zoomed-wallpaper-4k.png');

  assert.equal(VIDEO_TARGETS['9:16'].width, 1080);
  assert.equal(VIDEO_TARGETS['9:16'].height, 1920);
  assert.equal(VIDEO_TARGETS['4:5'].width, 1080);
  assert.equal(VIDEO_TARGETS['4:5'].height, 1350);
  assert.equal(VIDEO_REVEAL_DURATION, 22);
  assert.equal(buildVideoFilename('9:16', 'mp4'), 'love-photo-reel.mp4');
  assert.equal(buildVideoFilename('4:5', 'webm'), 'love-photo-portrait.webm');
});

test('computeReelCameraState opens on hero text, reveals portrait, and zooms back to the hero text', () => {
  const start = { zoom: 16, y: 0.002 };
  const spots: [number, number][] = [[-0.08, 0.14], [0.1, 0.05], [0, -0.1]];
  const beats = computeTypingBeats('Happy birthday');

  // Opening frame: zoomed straight onto hero phrase with blinking caret
  const open = computeReelCameraState(0.5, spots, start, beats);
  assert.ok(open.zoom > 15);
  assert.equal(open.y, start.y);
  assert.equal(open.typed, 0);
  assert.equal(open.photo, 0);
  assert.equal(open.reveal, 0);

  // Full revealed portrait hold with closing line visible
  const full = computeReelCameraState(15.0, spots, start, beats);
  assert.ok(Math.abs(full.zoom - 1) < 0.01);
  assert.equal(full.photo, 1);
  assert.equal(full.reveal, 1);
  assert.ok(full.line2 > 0.9);

  // Continuity across 16.6s return transition
  const before = computeReelCameraState(16.59, spots, start, beats);
  const after = computeReelCameraState(16.61, spots, start, beats);
  assert.ok(Math.abs(before.zoom - after.zoom) < 0.02);
  assert.ok(Math.abs(before.photo - after.photo) < 0.02);
  assert.ok(Math.abs(before.y - after.y) < 0.001);

  // Ending hold: smoothly zoomed right back onto full glowing hero text
  const end = computeReelCameraState(21.6, spots, start, beats);
  assert.ok(Math.abs(end.zoom - start.zoom) < 0.01);
  assert.equal(end.y, start.y);
  assert.equal(end.photo, 0);
  assert.equal(end.reveal, 0);
  assert.equal(end.typed, 999);
  assert.equal(end.line1, 0);
  assert.equal(end.line2, 0);
});
