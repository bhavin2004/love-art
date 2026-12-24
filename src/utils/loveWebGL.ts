/**
 * WebGL 2 instanced-quad typographic mosaic engine.
 * Renders thousands of whole phrases across 5 multilingual themes packed into
 * per-theme dual mipmapped font atlases (sharp alpha + glowing halo), driven by
 * GLSL 300 es shaders with 4 curated colour moods and offscreen 4K PNG / Reel video export.
 */

import { getMoodById, getThemeById, type MoodId, type ThemeId } from './lovePhrases';
import { createRevealAudioTrack } from './loveAudio';
import {
  createParticleSystem,
  DEFAULT_MAX_PARTICLES,
  packParticleBuffer,
  PARTICLE_FLOATS,
  stepParticleSystem,
} from './loveParticles';
import {
  buildExportCameraState,
  clamp,
  computeReelCameraState,
  computeTypingBeats,
  lerp,
  resolveExportDimensions,
  smoothstep,
  VIDEO_REVEAL_DURATION,
  VIDEO_TARGETS,
  type AnalyzedPhoto,
  type CameraState,
  type ExportAspect,
  type ExportMode,
  type SpotCoord,
  type StartView,
  type VideoAspect,
} from './loveMath';

const SERIF_FONT = 'Georgia, "Noto Serif", "Times New Roman", serif';

export interface AtlasWord {
  lang: string;
  text: string;
  /** Normalized UV rect [u0, v0, u1, v1] inside font atlas */
  u: [number, number, number, number];
  /** Pixel width of padded glyph slot in sharp atlas */
  w: number;
}

interface FontAtlas {
  sharp: Uint8Array;
  glow: Uint8Array;
  w: number;
  h: number;
  gw: number;
  gh: number;
  heroText: string;
  heroLen: number;
  /** Normalized X positions inside the hero word box for each character edge (0..heroLen) */
  edges: number[];
  words: AtlasWord[];
}

interface PlacedWord {
  x: number;
  end: number;
  word: number;
}

interface PlacedLayout {
  n: number;
  inside: number;
  data: Float32Array;
  rows: PlacedWord[][];
  top: number;
  pitch: number;
  start: StartView;
}

const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 place; // centre (xy), size (zw)
layout(location=2) in vec4 uvs;   // u0, v0, u1, v1
layout(location=3) in vec4 rnd;   // 3 random seeds; rnd.w > 0 marks the hero phrase

uniform vec2 uCam;
uniform float uZoom;
uniform vec2 uView; // half world viewport at zoom 1
uniform float uReveal, uPhoto, uTime, uSpot, uSpotR, uSway, uSpotScale;
uniform vec2 uSpotAt;

out vec2 vUv;
out vec2 vHome;
out vec2 vIn;
out float vNear;
out float vShow;
out float vTurn;
flat out vec3 vRnd;
flat out float vFirst;

void main() {
  vec2 d = (place.xy - uSpotAt) / vec2(uSpotR * 1.25, uSpotR);
  float near = uSpot * exp(-dot(d, d) * 1.4);
  vec2 at = place.xy + corner * place.zw * (1.0 + near * uSpotScale);

  if (rnd.w <= 0.0) {
    // Gentle silk-cloth sway
    at += uSway * (
      vec2(
        sin(uTime * 0.75 + place.y * 11.0 + place.x * 3.0) * 0.0036,
        sin(uTime * 0.95 + place.x * 8.0 - place.y * 5.0) * 0.0028
      ) +
      place.w * 0.08 * vec2(
        1.2 * sin(uTime * (0.7 + rnd.x * 0.6) + rnd.x * 6.28),
        cos(uTime * (0.8 + rnd.y * 0.6) + rnd.y * 6.28)
      )
    );
  }

  // Words gently float when illuminated under the finger / spotlight
  at += near * place.w * 0.5 * vec2(
    sin(uTime * 0.9 + rnd.x * 6.28),
    cos(uTime * 1.1 + rnd.y * 6.28)
  );

  gl_Position = vec4((at - uCam) * uZoom / uView, 0.0, 1.0);
  vUv = mix(uvs.xy, uvs.zw, vec2(corner.x + 0.5, 0.5 - corner.y));
  vHome = place.xy + corner * place.zw;
  vIn = vec2(corner.x + 0.5, corner.y);
  vNear = near;
  vRnd = rnd.xyz;
  vFirst = rnd.w;

  // Radial emergence from center, then organic transformation into the photo
  float far = min(1.0, length(place.xy * vec2(1.0, 1.4)) * 9.0);
  vShow = rnd.w > 0.0 ? 1.0 : smoothstep(0.0, 1.0, uReveal * 2.4 - far * 0.55 - rnd.z * 0.85);
  vTurn = smoothstep(0.0, 1.0, uPhoto * 2.0 - rnd.z * 0.55 - min(0.45, length(place.xy) * 0.7));

  if (vShow <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vHome;
in vec2 vIn;
in float vNear;
in float vShow;
in float vTurn;
flat in vec3 vRnd;
flat in float vFirst;

uniform sampler2D uSharp, uGlow, uPhotoTex;
uniform float uTime, uMood, uGain, uSoft, uEdge, uCaret, uHaloScale;

out vec4 o;

void main() {
  float ink = texture(uSharp, vUv, uSoft).r;
  // Softly fade halo inside each word quad so no rectangular box ever shows
  float halo = texture(uGlow, vUv).r
    * smoothstep(0.5, 0.3, abs(vIn.y))
    * smoothstep(0.0, 0.07, vIn.x)
    * smoothstep(1.0, 0.93, vIn.x);

  vec4 ph = texture(uPhotoTex, vec2(vHome.x / 0.80 + 0.5, 0.5 - vHome.y));
  float l = ph.a;

  // Phase A: mood-harmonized neon words emerging from darkness
  vec3 neon = mix(vec3(1.0, 0.80, 0.54), vec3(1.0, 0.66, 0.58), smoothstep(0.35, 0.75, vRnd.y))
    * (0.78 + 0.42 * vRnd.x);
  vec3 shine = vec3(1.0, 0.60, 0.34) * (0.75 + 0.5 * vRnd.x);
  vec3 heroNeon = vec3(1.0, 0.90, 0.74);
  vec3 heroShine = vec3(1.0, 0.62, 0.34) * 1.35;

  if (uMood >= 1.5 && uMood < 2.5) {
    // Rose ember intro tint
    neon = mix(vec3(1.0, 0.76, 0.80), vec3(0.95, 0.58, 0.68), smoothstep(0.35, 0.75, vRnd.y))
      * (0.80 + 0.40 * vRnd.x);
    shine = vec3(0.95, 0.42, 0.56) * (0.78 + 0.45 * vRnd.x);
    heroNeon = vec3(1.0, 0.86, 0.88);
    heroShine = vec3(0.94, 0.44, 0.58) * 1.3;
  } else if (uMood >= 2.5) {
    // Midnight silver intro tint
    neon = mix(vec3(0.88, 0.93, 1.0), vec3(0.72, 0.80, 0.94), smoothstep(0.35, 0.75, vRnd.y))
      * (0.80 + 0.40 * vRnd.x);
    shine = vec3(0.58, 0.70, 0.88) * (0.78 + 0.45 * vRnd.x);
    heroNeon = vec3(0.94, 0.97, 1.0);
    heroShine = vec3(0.62, 0.74, 0.92) * 1.25;
  }

  float caret = 0.0;
  if (vFirst > 0.0) {
    neon = heroNeon;
    shine = heroShine;
    float upto = 1.0 - step(uEdge, vIn.x);
    float lit = 1.0 - smoothstep(uEdge - 0.015, uEdge + 0.05, vIn.x);
    ink *= upto;
    halo *= lit;
    float cx = abs(vIn.x - uEdge - 0.012);
    caret = uCaret * step(cx, 0.0042) * step(abs(vIn.y + 0.05), 0.30);
    halo += uCaret * 0.5 * exp(-cx * cx * 2600.0) * smoothstep(0.5, 0.2, abs(vIn.y + 0.05));
  }

  float beat = 0.92 + 0.08 * sin(uTime * 1.2 + vRnd.z * 6.28);
  vec3 a = (neon * (ink * 0.95 + caret) + shine * halo * 0.5) * beat;

  // Phase B: photo rendered purely in glowing words across 4 curated moods
  float bold = ink * (0.62 + 1.15 * l) + halo * l * l * 0.22 * uHaloScale;
  vec3 fullCol = ph.rgb * (0.25 + l * 1.15) / max(0.35, max(ph.r, max(ph.g, ph.b)));
  vec3 goldCol = vec3(1.0, 0.90, 0.79) * l;
  vec3 roseCol = mix(vec3(0.45, 0.14, 0.22), vec3(1.0, 0.84, 0.83), l) * (0.28 + l * 0.95);
  vec3 silverCol = vec3(0.84, 0.89, 0.96) * l;

  vec3 moodTone = fullCol;
  vec3 inkBase = vec3(0.075, 0.050, 0.037);
  if (uMood > 0.5 && uMood < 1.5) {
    moodTone = goldCol;
  } else if (uMood >= 1.5 && uMood < 2.5) {
    moodTone = roseCol;
    inkBase = vec3(0.078, 0.042, 0.048);
  } else if (uMood >= 2.5) {
    moodTone = silverCol;
    inkBase = vec3(0.045, 0.050, 0.062);
  }
  vec3 b = (moodTone * bold + inkBase * ink) * uGain;

  // Phase C: under finger/cursor spotlight — vibrant glowing photo hues
  float top = max(ph.r, max(ph.g, ph.b));
  vec3 warm = mix(vec3(dot(ph.rgb, vec3(0.333))), ph.rgb, 1.55) / max(0.3, top);
  vec3 c = clamp(warm, 0.0, 1.4) * (ink * (0.30 + 0.75 * l) + halo * (0.05 + 0.26 * l) * uHaloScale);

  vec3 col = mix(mix(a, b, vTurn), c, smoothstep(0.0, 0.85, vNear) * vTurn);
  o = vec4(col * vShow, 1.0);
}
`;

const PARTICLE_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 pPos;  // xy = viewport position, z = size, w = rotation
layout(location=2) in vec4 pMeta; // x = kind (0 heart, 1 sparkle), y = alpha, z = seed

uniform vec2 uView;

out vec2 vLocal;
flat out float vKind;
flat out float vAlpha;
flat out float vSeed;

void main() {
  float c = cos(pPos.w);
  float s = sin(pPos.w);
  vec2 scaled = corner * (pPos.z * 2.5);
  vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
  vec2 pos = pPos.xy + rotated;
  gl_Position = vec4(pos / uView, 0.0, 1.0);
  vLocal = corner * 2.0; // -1..1
  vKind = pMeta.x;
  vAlpha = pMeta.y;
  vSeed = pMeta.z;
}
`;

const PARTICLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vLocal;
flat in float vKind;
flat in float vAlpha;
flat in float vSeed;

uniform float uTime;
uniform float uMood;

out vec4 o;

// Exact smooth heart SDF (Inigo Quilez)
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  p.y += 0.35;
  if (p.y + p.x > 1.0) {
    vec2 q = p - vec2(0.25, 0.75);
    return sqrt(dot(q, q)) - 0.35355339;
  }
  vec2 a = p - vec2(0.0, 1.0);
  vec2 b = p - 0.5 * max(p.x + p.y, 0.0);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}

void main() {
  vec2 p = vLocal * 1.2;
  float edgeFade = smoothstep(1.18, 0.72, max(abs(p.x), abs(p.y)));

  // Mood-harmonized jewel-like heart & sparkle palette
  vec3 heartCol = mix(vec3(1.0, 0.36, 0.48), vec3(1.0, 0.72, 0.34), vSeed);
  vec3 heartRim = vec3(1.0, 0.88, 0.76);
  vec3 sparkleCol = mix(vec3(1.0, 0.94, 0.80), vec3(1.0, 0.76, 0.44), vSeed * 0.5);
  if (uMood > 0.5 && uMood < 1.5) {
    heartCol = mix(vec3(0.98, 0.66, 0.28), vec3(1.0, 0.82, 0.52), vSeed);
    heartRim = vec3(1.0, 0.96, 0.84);
    sparkleCol = vec3(1.0, 0.96, 0.84);
  } else if (uMood >= 1.5 && uMood < 2.5) {
    heartCol = mix(vec3(0.96, 0.28, 0.48), vec3(1.0, 0.58, 0.68), vSeed);
    heartRim = vec3(1.0, 0.86, 0.90);
    sparkleCol = vec3(1.0, 0.88, 0.92);
  } else if (uMood >= 2.5) {
    heartCol = mix(vec3(0.54, 0.70, 0.96), vec3(0.80, 0.89, 1.0), vSeed);
    heartRim = vec3(0.96, 0.98, 1.0);
    sparkleCol = vec3(0.94, 0.97, 1.0);
  }

  vec3 col;
  float alpha;
  if (vKind < 0.5) {
    float d = sdHeart(p * 1.12);
    float body = smoothstep(0.03, -0.04, d);
    float rim = exp(-abs(d) * 20.0);
    float aura = exp(-max(0.0, d) * 6.5) * 0.26;
    float twinkle = 0.88 + 0.12 * sin(uTime * (3.2 + vSeed * 2.5) + vSeed * 19.0);
    col = mix(heartCol, heartRim, rim * 0.65);
    alpha = clamp((body * 0.78 + rim * 0.48 + aura) * twinkle, 0.0, 0.92) * edgeFade * vAlpha;
  } else {
    vec2 ap = abs(p);
    float r = length(p);
    float rayX = exp(-ap.y * 18.0) * exp(-ap.x * 2.6);
    float rayY = exp(-ap.x * 18.0) * exp(-ap.y * 2.6);
    float core = exp(-r * r * 16.0);
    float aura = exp(-r * 4.2) * 0.22;
    float twinkle = 0.68 + 0.32 * sin(uTime * (6.2 + vSeed * 5.0) + vSeed * 25.0);
    col = mix(sparkleCol, vec3(1.0), core * 0.6);
    alpha = clamp((core * 0.96 + (rayX + rayY) * 0.72 + aura) * twinkle, 0.0, 0.96) * edgeFade * vAlpha;
  }

  o = vec4(col, alpha);
}
`;

const cachedAtlases = new Map<ThemeId, FontAtlas>();

function extractAlphaChannel(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Uint8Array(canvas.width * canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const out = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = data[4 * i + 3];
  }
  return out;
}

function canRenderGlyph(ctx: CanvasRenderingContext2D, text: string): boolean {
  const sample = [...text].find((ch) => ch.trim() && ch.charCodeAt(0) > 591);
  if (!sample) return true;

  const measureAlpha = (ch: string) => {
    ctx.clearRect(0, 0, 60, 60);
    ctx.fillText(ch, 8, 42);
    return ctx.getImageData(0, 0, 60, 60).data;
  };

  const glyphData = measureAlpha(sample);
  const tofuData = measureAlpha('\uFFFD');
  let totalAlpha = 0;
  let diff = 0;
  for (let i = 3; i < glyphData.length; i += 4) {
    totalAlpha += glyphData[i];
    diff += Math.abs(glyphData[i] - tofuData[i]);
  }
  return totalAlpha > 0 && diff > 0.12 * totalAlpha;
}

function getFontAtlas(themeId: ThemeId): FontAtlas {
  const existing = cachedAtlases.get(themeId);
  if (existing) return existing;

  const theme = getThemeById(themeId);

  // Test which non-Latin scripts this device's fonts can render cleanly (no tofu boxes)
  const testCanvas = document.createElement('canvas');
  testCanvas.width = 60;
  testCanvas.height = 60;
  const testCtx = testCanvas.getContext('2d', { willReadFrequently: true });
  let supported = theme.phrases;
  if (testCtx) {
    testCtx.font = `700 32px ${SERIF_FONT}`;
    supported = theme.phrases.filter((p, i) => i === 0 || canRenderGlyph(testCtx, p.text));
    if (supported.length === 0) supported = [theme.phrases[0]];
  }

  // Sharp text atlas: 2048 x 4096
  const sharpCanvas = document.createElement('canvas');
  sharpCanvas.width = 2048;
  sharpCanvas.height = 4096;
  const sctx = sharpCanvas.getContext('2d', { willReadFrequently: true })!;
  sctx.font = `700 74px ${SERIF_FONT}`;
  sctx.textBaseline = 'alphabetic';
  sctx.fillStyle = '#fff';

  // Soft bloom glow atlas: 512 x 1024 (1/4 resolution with dual shadow blur passes)
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 512;
  glowCanvas.height = 1024;
  const gctx = glowCanvas.getContext('2d', { willReadFrequently: true })!;
  gctx.font = `700 18.5px ${SERIF_FONT}`;
  gctx.shadowColor = '#fff';
  gctx.shadowOffsetX = 4000;

  const words: AtlasWord[] = [];
  let cursorX = 0;
  let cursorY = 0;

  for (const phrase of supported) {
    const rawW = sctx.measureText(phrase.text).width;
    const fitScale = Math.min(1, 944 / Math.max(1, rawW));
    const slotW = Math.ceil(rawW * fitScale + 80);

    if (cursorX + slotW > 2048) {
      cursorX = 0;
      cursorY += 128;
    }
    if (cursorY + 128 > 4096) break;

    const baselineY = cursorY + 83.2;

    sctx.save();
    sctx.translate(cursorX + 40, baselineY);
    sctx.scale(fitScale, fitScale);
    sctx.fillText(phrase.text, 0, 0);
    sctx.restore();

    for (const blur of [5, 14]) {
      gctx.save();
      gctx.shadowBlur = blur;
      gctx.translate((cursorX + 40) / 4 - 4000, baselineY / 4);
      gctx.scale(fitScale, fitScale);
      gctx.fillText(phrase.text, 0, 0);
      gctx.restore();
    }

    words.push({
      lang: phrase.language,
      text: phrase.text,
      u: [cursorX / 2048, cursorY / 4096, (cursorX + slotW) / 2048, (cursorY + 128) / 4096],
      w: slotW,
    });
    cursorX += slotW;
  }

  // Per-character normalized horizontal cutoff edges for typing the theme's hero phrase
  const heroChars = Array.from(theme.heroText);
  const heroRawW = sctx.measureText(theme.heroText).width;
  const heroFitScale = Math.min(1, 944 / Math.max(1, heroRawW));
  const heroFullW = 80 + heroRawW * heroFitScale;
  const edges = Array.from({ length: heroChars.length + 1 }, (_, i) => {
    const partialW = sctx.measureText(heroChars.slice(0, i).join('')).width * heroFitScale;
    return (40 + partialW) / Math.max(1, heroFullW);
  });

  const built: FontAtlas = {
    sharp: extractAlphaChannel(sharpCanvas),
    glow: extractAlphaChannel(glowCanvas),
    w: 2048,
    h: 4096,
    gw: glowCanvas.width,
    gh: glowCanvas.height,
    heroText: theme.heroText,
    heroLen: heroChars.length,
    edges,
    words,
  };
  cachedAtlases.set(themeId, built);
  return built;
}

function buildPlacedLayout(
  atlas: FontAtlas,
  halfW: number,
  halfH: number,
  viewportHalfW: number,
): PlacedLayout {
  let seed = 7;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };

  const pitch = 0.004;
  const pxScale = pitch / 72.52;
  const quadH = pxScale * 128;
  const wordGap = pxScale * 23.68;

  const data: number[] = [];
  const rows: PlacedWord[][] = [];
  let insideCount = 0;
  let deck: number[] = [];

  const drawNextWord = (): number => {
    if (deck.length === 0) {
      deck = atlas.words.map((_, i) => i);
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
    }
    return deck.pop()!;
  };

  const extraRows = Math.ceil(Math.max(0, halfH - 0.5) / pitch);
  const totalRows = 250 + 2 * extraRows;
  const topY = 0.5 + pitch * extraRows;
  const centerRow = extraRows + 125;

  const heroWordW = (atlas.words[0].w - 80) * pxScale;
  const heroFlag = atlas.edges[Math.min(7, atlas.edges.length - 1)] || 1;

  for (let r = 0; r < totalRows; r++) {
    const cy = topY - (r + 0.5) * pitch;
    const rowItems: PlacedWord[] = [];

    const place = (wordIdx: number, leftX: number, isHero = false): number => {
      const w = atlas.words[wordIdx];
      const textW = (w.w - 80) * pxScale;
      const cx = leftX + textW / 2;
      data.push(
        cx,
        cy,
        w.w * pxScale,
        quadH,
        w.u[0],
        w.u[1],
        w.u[2],
        w.u[3],
        rand(),
        rand(),
        rand(),
        isHero ? heroFlag : 0,
      );
      rowItems.push({ x: leftX, end: leftX + textW, word: wordIdx });
      if (Math.abs(cx) < 0.4 && Math.abs(cy) < 0.5) insideCount++;
      return textW;
    };

    const startRight = r === centerRow ? heroWordW / 2 + wordGap : 0.04 * rand();
    const startLeft = r === centerRow ? -heroWordW / 2 - wordGap : startRight - wordGap;

    if (r === centerRow) {
      place(0, -heroWordW / 2, true);
    }
    for (let x = startRight; x < halfW; ) {
      x += place(drawNextWord(), x) + wordGap;
    }
    for (let x = startLeft; x > -halfW; ) {
      const idx = drawNextWord();
      const textW = (atlas.words[idx].w - 80) * pxScale;
      x -= textW;
      place(idx, x);
      x -= wordGap;
    }

    rows.push(rowItems.sort((a, b) => a.x - b.x));
  }

  // Fit hero phrase cleanly even on narrow 9:16 mobile / Reel frames
  const fitWorldWidth = Math.min(0.62, Math.max(0.45, viewportHalfW * 1.48));

  return {
    n: data.length / 12,
    inside: insideCount,
    data: new Float32Array(data),
    rows,
    top: topY,
    pitch,
    start: {
      zoom: fitWorldWidth / Math.max(0.01, heroWordW),
      y: topY - (centerRow + 0.5) * pitch,
    },
  };
}

export class LovePhotoWebGLRenderer {
  public readonly canvas: HTMLCanvasElement;
  public readonly count: number;
  public readonly start: StartView;
  public readonly themeId: ThemeId;
  public readonly heroLen: number;
  public readonly typingBeats: number[];
  public spots: SpotCoord[] = [
    [-0.1, 0.12],
    [0.1, 0.05],
    [0, -0.1],
  ];

  private gl: WebGL2RenderingContext;
  private mosaicProgram: WebGLProgram;
  private mosaicVao: WebGLVertexArrayObject;
  private particleProgram: WebGLProgram;
  private particleVao: WebGLVertexArrayObject;
  private particleBuf: WebGLBuffer;
  private particleUniforms: {
    uView: WebGLUniformLocation | null;
    uTime: WebGLUniformLocation | null;
    uMood: WebGLUniformLocation | null;
  };
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private photoTex: WebGLTexture;
  private placed: PlacedLayout;
  private edges: number[];
  private sway: number;
  private atlas: FontAtlas;

  constructor(canvas: HTMLCanvasElement, themeId: ThemeId = 'love') {
    this.canvas = canvas;
    this.themeId = themeId;
    this.sway = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    if (!gl) {
      throw new Error('WebGL 2 is not available');
    }
    this.gl = gl;

    const atlas = getFontAtlas(themeId);
    this.atlas = atlas;
    this.edges = atlas.edges;
    this.heroLen = atlas.heroLen;
    this.typingBeats = computeTypingBeats(atlas.heroText);

    const [halfW, halfH] = this.view();
    this.placed = buildPlacedLayout(
      atlas,
      clamp(1.06 * halfW, 0.4, 1.5),
      clamp(1.06 * halfH, 0.5, 1.2),
      halfW,
    );
    this.count = this.placed.inside;
    this.start = this.placed.start;

    const compileShader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) || 'Shader compile failed');
      }
      return s;
    };

    const program = gl.createProgram()!;
    this.mosaicProgram = program;
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'Program link failed');
    }
    gl.useProgram(program);

    const names = [
      'uCam', 'uZoom', 'uView', 'uReveal', 'uTime', 'uSoft', 'uEdge', 'uCaret',
      'uSpot', 'uSpotR', 'uSpotAt', 'uSpotScale', 'uSharp', 'uGlow', 'uPhotoTex',
      'uPhoto', 'uMood', 'uGain', 'uSway', 'uHaloScale',
    ];
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }

    // Shared quad vertices
    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
      gl.STATIC_DRAW,
    );

    // Mosaic VAO
    this.mosaicVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.mosaicVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Instanced word attributes (place, uvs, rnd)
    const instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.placed.data, gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, 16 * i);
      gl.vertexAttribDivisor(i + 1, 1);
    }

    // Particle program & VAO for floating glowing hearts and sparkles
    const particleProgram = gl.createProgram()!;
    this.particleProgram = particleProgram;
    gl.attachShader(particleProgram, compileShader(gl.VERTEX_SHADER, PARTICLE_VERTEX_SHADER));
    gl.attachShader(particleProgram, compileShader(gl.FRAGMENT_SHADER, PARTICLE_FRAGMENT_SHADER));
    gl.linkProgram(particleProgram);
    if (!gl.getProgramParameter(particleProgram, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(particleProgram) || 'Particle program link failed');
    }
    this.particleUniforms = {
      uView: gl.getUniformLocation(particleProgram, 'uView'),
      uTime: gl.getUniformLocation(particleProgram, 'uTime'),
      uMood: gl.getUniformLocation(particleProgram, 'uMood'),
    };

    this.particleVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.particleBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      DEFAULT_MAX_PARTICLES * PARTICLE_FLOATS * 4,
      gl.DYNAMIC_DRAW,
    );
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, PARTICLE_FLOATS * 4, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, PARTICLE_FLOATS * 4, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(this.mosaicVao);
    gl.useProgram(program);

    // Upload mipmapped dual font atlases
    const uploadMaskTex = (unit: number, w: number, h: number, bytes: Uint8Array) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };

    uploadMaskTex(0, atlas.w, atlas.h, atlas.sharp);
    uploadMaskTex(1, atlas.gw, atlas.gh, atlas.glow);

    // Placeholder 1x1 warm photo texture until image loads
    gl.activeTexture(gl.TEXTURE2);
    this.photoTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.photoTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([120, 60, 48, 60]),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.uniform1i(this.uniforms.uSharp, 0);
    gl.uniform1i(this.uniforms.uGlow, 1);
    gl.uniform1i(this.uniforms.uPhotoTex, 2);
    gl.uniform1f(this.uniforms.uSway, this.sway);
    gl.uniform1f(this.uniforms.uHaloScale, 1.0);
    gl.uniform1f(this.uniforms.uSpotScale, 0.75);

    // Warm deep espresso clear color matching #120b09 with additive light blending
    // so transparent glyph regions never draw a dark rectangular box.
    gl.clearColor(0.0706, 0.0431, 0.0353, 1.0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  public setPhoto(analyzed: AnalyzedPhoto): void {
    const gl = this.gl;
    this.spots = analyzed.spots;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.photoTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      analyzed.width,
      analyzed.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      analyzed.pixels,
    );
  }

  /** Returns half-world [halfW, halfH] shown by the viewport at zoom 1 */
  public view(): [number, number] {
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    if (aspect < 0.8) {
      return [0.4, 0.4 / Math.max(0.2, aspect)];
    }
    return [0.5 * aspect, 0.5];
  }

  public draw(
    state: CameraState,
    timeSec: number,
    moodIndex: number,
    options?: { crispExport?: boolean },
  ): void {
    const gl = this.gl;
    const u = this.uniforms;
    const [halfW, halfH] = this.view();
    const crisp = Boolean(options?.crispExport);

    gl.useProgram(this.mosaicProgram);
    gl.bindVertexArray(this.mosaicVao);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Subtle gentle breathing zoom once settled (disabled during crisp still export)
    const breathe = crisp ? 0 : this.sway * smoothstep(1, 1.3, 1 / Math.max(0.001, state.zoom));
    gl.uniform2f(u.uCam, state.x, state.y);
    gl.uniform1f(u.uZoom, state.zoom * (1 + 0.012 * breathe * (1 + Math.sin(0.42 * timeSec))));
    gl.uniform2f(u.uView, halfW, halfH);
    gl.uniform1f(u.uReveal, state.reveal);

    const maxIdx = Math.max(1, this.heroLen);
    const typed = clamp(state.typed, 0, maxIdx);
    const charIdx = Math.min(maxIdx - 1, Math.floor(typed));
    const edgeX =
      crisp || typed >= maxIdx
        ? 2
        : lerp(this.edges[charIdx], this.edges[charIdx + 1], typed - charIdx);
    gl.uniform1f(u.uEdge, edgeX);
    gl.uniform1f(u.uCaret, crisp ? 0 : state.caret);
    // Use crisp level-0 atlas sharpness without colliding enlarged words on still 4K exports
    gl.uniform1f(u.uSoft, crisp ? -0.15 : lerp(0.35, 0, smoothstep(1, 2.2, state.zoom)));
    gl.uniform1f(u.uHaloScale, crisp ? 0.35 : 1.0);
    gl.uniform1f(u.uSpotScale, crisp ? 0.0 : 0.75);
    gl.uniform1f(u.uTime, timeSec);
    gl.uniform1f(u.uSpot, state.spot);
    gl.uniform1f(u.uSpotR, 0.085);
    gl.uniform2f(u.uSpotAt, state.spotX, state.spotY);
    gl.uniform1f(u.uPhoto, state.photo);
    gl.uniform1f(u.uMood, moodIndex);
    gl.uniform1f(
      u.uGain,
      crisp
        ? lerp(1.32, 1.02, smoothstep(1, 2.3, state.zoom))
        : lerp(1.6, 1, smoothstep(1, 2.3, state.zoom)),
    );

    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.placed.n);
  }

  public drawParticles(
    packed: Float32Array,
    count: number,
    timeSec: number,
    moodIndex: number,
  ): void {
    const safeCount = Math.min(DEFAULT_MAX_PARTICLES, Math.max(0, count));
    if (safeCount === 0) return;

    const gl = this.gl;
    const [halfW, halfH] = this.view();
    gl.useProgram(this.particleProgram);
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, packed.subarray(0, safeCount * PARTICLE_FLOATS));

    gl.uniform2f(this.particleUniforms.uView, halfW, halfH);
    gl.uniform1f(this.particleUniforms.uTime, timeSec);
    gl.uniform1f(this.particleUniforms.uMood, moodIndex);
    // Use alpha blending for crisp, vividly tinted hearts & sparkles that never wash out bright words
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, safeCount);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  public getMaxGpuDimension(): number {
    const gl = this.gl;
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096);
    const vpDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
    const maxVp = vpDims ? Math.min(vpDims[0] || 4096, vpDims[1] || 4096) : 4096;
    return Math.max(1024, Math.min(maxRb, maxVp));
  }

  public wordAt(worldX: number, worldY: number): AtlasWord | null {
    const rowIdx = Math.floor((this.placed.top - worldY) / this.placed.pitch);
    const row = this.placed.rows[rowIdx];
    if (!row || row.length === 0) return null;

    let closest = row[0];
    let minDist = Math.abs((closest.x + closest.end) / 2 - worldX);
    for (let i = 1; i < row.length; i++) {
      const candidate = row[i];
      const dist = Math.abs((candidate.x + candidate.end) / 2 - worldX);
      if (dist < minDist) {
        minDist = dist;
        closest = candidate;
      }
    }
    return this.atlas.words[closest.word] ?? null;
  }

  public getLanguageCount(): number {
    return this.atlas.words.length;
  }

  public dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export interface HighResExportResult {
  blob: Blob;
  width: number;
  height: number;
  label: string;
}

/**
 * Render a razor-sharp 4K offscreen PNG (2400×3000 4:5 portrait or 3840×2160 16:9 wallpaper)
 * with zero mipmap blur and restrained glow so every word remains crisp when zoomed in.
 */
export async function renderLovePhotoExport(options: {
  analyzed: AnalyzedPhoto;
  aspect: ExportAspect;
  mode: ExportMode;
  moodId: MoodId;
  themeId: ThemeId;
  liveCam: CameraState | null;
  maxGpuDim?: number;
}): Promise<HighResExportResult> {
  const dims = resolveExportDimensions(options.aspect, options.maxGpuDim ?? 4096);
  const offscreen = document.createElement('canvas');
  offscreen.width = dims.width;
  offscreen.height = dims.height;

  const exporter = new LovePhotoWebGLRenderer(offscreen, options.themeId);
  try {
    const gpuMax = exporter.getMaxGpuDimension();
    const safeDims = resolveExportDimensions(options.aspect, gpuMax);
    if (safeDims.width !== offscreen.width || safeDims.height !== offscreen.height) {
      offscreen.width = safeDims.width;
      offscreen.height = safeDims.height;
    }

    exporter.setPhoto(options.analyzed);
    const cam = buildExportCameraState(options.mode, options.liveCam, options.analyzed.spots);
    exporter.draw(cam, 0, getMoodById(options.moodId).shaderIndex, { crispExport: true });

    // Composite subtle creator watermark cleanly in the bottom-right corner
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = offscreen.width;
    exportCanvas.height = offscreen.height;
    const ectx = exportCanvas.getContext('2d');
    let targetCanvas: HTMLCanvasElement = offscreen;
    if (ectx) {
      ectx.drawImage(offscreen, 0, 0);
      const fontSize = Math.max(24, Math.round(Math.min(offscreen.width, offscreen.height) * 0.018));
      const padX = Math.round(offscreen.width * 0.032);
      const padY = Math.round(offscreen.height * 0.026);
      const markColour =
        options.moodId === 'silver'
          ? 'rgba(230, 238, 248, 0.72)'
          : options.moodId === 'rose'
            ? 'rgba(255, 228, 230, 0.72)'
            : 'rgba(250, 215, 166, 0.72)';
      ectx.save();
      ectx.font = `italic 400 ${fontSize}px ${SERIF_FONT}`;
      ectx.textAlign = 'right';
      ectx.textBaseline = 'bottom';
      ectx.fillStyle = markColour;
      ectx.shadowColor = 'rgba(18, 11, 9, 0.88)';
      ectx.shadowBlur = Math.round(fontSize * 0.6);
      ectx.fillText(CREATOR_WATERMARK, offscreen.width - padX, offscreen.height - padY);
      ectx.restore();
      targetCanvas = exportCanvas;
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      targetCanvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) {
      throw new Error('Could not encode PNG image.');
    }

    return {
      blob,
      width: offscreen.width,
      height: offscreen.height,
      label: safeDims.label,
    };
  } finally {
    exporter.dispose();
  }
}

export interface VideoExportResult {
  blob: Blob;
  ext: 'mp4' | 'webm';
  mimeType: string;
  width: number;
  height: number;
  label: string;
}

const VIDEO_MIME_CANDIDATES: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function isVideoExportSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof MediaRecorder === 'undefined') return false;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return false;
  return true;
}

function pickSupportedVideoMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return 'video/webm';
  for (const candidate of VIDEO_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return null;
}

const CREATOR_WATERMARK = 'Made by Bhavin Karangia';

function drawCaptionText(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  y: number,
  alpha: number,
  fontSize: number,
  colour: string,
): void {
  if (alpha <= 0.01 || !text.trim()) return;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.font = `italic 400 ${fontSize}px ${SERIF_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = colour;
  ctx.shadowColor = 'rgba(18, 11, 9, 0.92)';
  ctx.shadowBlur = 24;
  ctx.fillText(text, width / 2, y, width - 96);
  ctx.restore();
}

/**
 * Record the full 16.5-second reveal animation (typing -> zoom out -> languages converging ->
 * photo revealed -> closing line) to an MP4 (preferred) or WebM reel/portrait video with
 * optional synthesized soft piano & typing soundtrack.
 */
export async function renderLovePhotoVideo(options: {
  analyzed: AnalyzedPhoto;
  aspect: VideoAspect;
  moodId: MoodId;
  themeId: ThemeId;
  closingWords: string;
  includeAudio: boolean;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<VideoExportResult> {
  if (!isVideoExportSupported()) {
    throw new Error('Video recording is not supported in this browser.');
  }

  const mimeType = pickSupportedVideoMime();
  if (!mimeType) {
    throw new Error('No supported video codec was found in this browser.');
  }

  const target = VIDEO_TARGETS[options.aspect];
  const theme = getThemeById(options.themeId);
  const mood = getMoodById(options.moodId);
  const durationSec = VIDEO_REVEAL_DURATION;

  const glCanvas = document.createElement('canvas');
  glCanvas.width = target.width;
  glCanvas.height = target.height;

  const compCanvas = document.createElement('canvas');
  compCanvas.width = target.width;
  compCanvas.height = target.height;
  const ctx = compCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for video composition.');
  }

  const renderer = new LovePhotoWebGLRenderer(glCanvas, options.themeId);
  renderer.setPhoto(options.analyzed);

  const captionColour =
    options.moodId === 'silver' ? '#e6eef8' : options.moodId === 'rose' ? '#ffe4e6' : '#fad7a6';
  const closingText = options.closingWords.trim() || theme.defaultClosingLine;
  const videoParticles = createParticleSystem(120, 77);
  const videoParticleBuf = new Float32Array(120 * PARTICLE_FLOATS);
  let lastParticleT = 0;

  const drawFrameAt = (t: number) => {
    const cam = computeReelCameraState(t, options.analyzed.spots, renderer.start, renderer.typingBeats);
    renderer.draw(cam, t, mood.shaderIndex, { crispExport: false });

    const [halfW, halfH] = renderer.view();
    const dt = Math.max(0, Math.min(0.08, t - lastParticleT));
    lastParticleT = t;
    stepParticleSystem(videoParticles, dt, {
      halfW,
      halfH,
      holding: false,
      pointerX: 0,
      pointerY: 0,
      revealActive: t >= 4.2 && t <= 13.8,
      returnActive: t >= 16.8 && t <= 21.2,
    });
    const pCount = packParticleBuffer(videoParticles, videoParticleBuf);
    renderer.drawParticles(videoParticleBuf, pCount, t, mood.shaderIndex);

    ctx.drawImage(glCanvas, 0, 0, target.width, target.height);

    // Subtle top/bottom gradients for poetic serif captions
    const line1Alpha = cam.line1;
    const line2Alpha = cam.line2;

    if (line1Alpha > 0.01) {
      const topGrad = ctx.createLinearGradient(0, 0, 0, target.height * 0.22);
      topGrad.addColorStop(0, `rgba(18, 11, 9, ${(0.72 * line1Alpha).toFixed(3)})`);
      topGrad.addColorStop(1, 'rgba(18, 11, 9, 0)');
      ctx.fillStyle = topGrad;
      ctx.fillRect(0, 0, target.width, target.height * 0.22);

      drawCaptionText(
        ctx,
        theme.poeticLine1,
        target.width,
        options.aspect === '9:16' ? 220 : 120,
        line1Alpha,
        options.aspect === '9:16' ? 40 : 34,
        captionColour,
      );
    }

    if (line2Alpha > 0.01) {
      const botGrad = ctx.createLinearGradient(0, target.height * 0.78, 0, target.height);
      botGrad.addColorStop(0, 'rgba(18, 11, 9, 0)');
      botGrad.addColorStop(1, `rgba(18, 11, 9, ${(0.78 * line2Alpha).toFixed(3)})`);
      ctx.fillStyle = botGrad;
      ctx.fillRect(0, target.height * 0.78, target.width, target.height * 0.22);

      drawCaptionText(
        ctx,
        closingText,
        target.width,
        options.aspect === '9:16' ? target.height - 230 : target.height - 130,
        line2Alpha,
        options.aspect === '9:16' ? 50 : 42,
        captionColour,
      );
    }

    // Subtle creator watermark along the bottom safe area on every Reel/Portrait frame
    drawCaptionText(
      ctx,
      CREATOR_WATERMARK,
      target.width,
      options.aspect === '9:16' ? target.height - 96 : target.height - 54,
      0.66,
      options.aspect === '9:16' ? 28 : 24,
      captionColour,
    );
  };

  // Paint frame 0 before starting MediaRecorder so the first frame is crisp dark espresso + caret
  drawFrameAt(0);

  const canvasStream = compCanvas.captureStream(30);
  const audioHandle = options.includeAudio
    ? createRevealAudioTrack(durationSec, renderer.typingBeats)
    : null;
  if (audioHandle?.track) {
    canvasStream.addTrack(audioHandle.track);
  }

  const chunks: BlobPart[] = [];
  const ext: 'mp4' | 'webm' = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
  const recorderOptions: MediaRecorderOptions = {
    mimeType,
    videoBitsPerSecond: 6_500_000,
  };
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(canvasStream, recorderOptions);
  } catch {
    recorder = new MediaRecorder(canvasStream, { mimeType });
  }

  let rafId = 0;
  let stopped = false;

  const cleanup = () => {
    stopped = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    canvasStream.getTracks().forEach((tr) => {
      try {
        tr.stop();
      } catch {
        // Ignore stop errors
      }
    });
    audioHandle?.dispose();
    renderer.dispose();
  };

  return new Promise<VideoExportResult>((resolve, reject) => {
    const handleAbort = () => {
      if (stopped) return;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors
        }
      }
      cleanup();
      reject(new DOMException('Recording cancelled', 'AbortError'));
    };

    if (options.signal?.aborted) {
      handleAbort();
      return;
    }
    options.signal?.addEventListener('abort', handleAbort, { once: true });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      options.signal?.removeEventListener('abort', handleAbort);
      cleanup();
      reject(new Error('Video recording failed.'));
    };

    recorder.onstop = () => {
      options.signal?.removeEventListener('abort', handleAbort);
      if (options.signal?.aborted) return;
      const finalType = recorder.mimeType || mimeType;
      const blob = new Blob(chunks, { type: finalType });
      cleanup();
      options.onProgress?.(1);
      resolve({
        blob,
        ext: finalType.startsWith('video/mp4') ? 'mp4' : ext,
        mimeType: finalType,
        width: target.width,
        height: target.height,
        label: target.label,
      });
    };

    recorder.start(250);
    const startMs = performance.now();

    const tick = (now: number) => {
      if (stopped || options.signal?.aborted) return;
      const elapsedSec = Math.min(durationSec, (now - startMs) / 1000);
      drawFrameAt(elapsedSec);
      options.onProgress?.(elapsedSec / durationSec);

      if (elapsedSec >= durationSec) {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
