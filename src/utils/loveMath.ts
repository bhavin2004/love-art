/**
 * Pure math, timeline, spring physics, crop geometry, and photo exposure analysis
 * powering the WebGL 2 Love Photo experience.
 */

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PanOffset {
  x: number;
  y: number;
}

export interface StartView {
  zoom: number;
  y: number;
}

export type SpotCoord = [number, number];

export interface AnalyzedPhoto {
  width: number;
  height: number;
  /** RGBA Uint8ClampedArray where alpha holds auto-exposed, vignetted luminance 0..255 */
  pixels: Uint8ClampedArray;
  /** Top 3 focal interest spots in world coordinates, ordered top to bottom */
  spots: SpotCoord[];
}

export interface CameraState {
  zoom: number;
  x: number;
  y: number;
  photo: number;
  reveal: number;
  spotX: number;
  spotY: number;
  spot: number;
  typed: number;
  caret: number;
  line1: number;
  line2: number;
}

export const TIMELINE_DURATION = 32;
export const POETIC_LINE_1 = 'I love you, in every language I could find';
export const DEFAULT_CLOSING_LINE = 'until it became you';

/** Beat timestamps for typing each character of "I love you" (10 chars) */
export const TYPE_KEY_TIMES: readonly number[] = [
  0.9, 1.2, 1.5, 1.74, 1.96, 2.2, 2.42, 3.05, 3.3, 3.54,
];

/** Compute smooth keystroke beat timestamps fitting any hero phrase within 0.9s -> 3.6s */
export function computeTypingBeats(heroText: string): number[] {
  const len = Math.max(1, Array.from(heroText).length);
  if (heroText === 'I love you') {
    return [...TYPE_KEY_TIMES];
  }
  const start = 0.85;
  const end = 3.55;
  const span = Math.max(0.4, end - start);
  return Array.from({ length: len }, (_, i) =>
    Number((start + (len === 1 ? 0 : (i / (len - 1)) * span)).toFixed(3)),
  );
}

export const clamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, v));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export const smootherstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (6 * t - 15) + 10);
};

/**
 * Critically damped spring step matching tactile zoom/pan/spotlight motion.
 */
export function springStep(
  position: number,
  velocity: number,
  target: number,
  omega: number,
  dt: number,
): [number, number] {
  const exp = Math.exp(-omega * dt);
  const delta = position - target;
  const temp = (velocity + omega * delta) * dt;
  return [target + (delta + temp) * exp, (velocity - omega * temp) * exp];
}

/**
 * Compute how an image of size (srcW, srcH) covers a frame of size (dstW, dstH)
 * at a given zoom (>= 1) and pan offset (offsetX, offsetY in pixels relative to center).
 */
export function computeCoverRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  zoom = 1,
  offsetX = 0,
  offsetY = 0,
): CropRect {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const safeDstW = Math.max(1, dstW);
  const safeDstH = Math.max(1, dstH);
  const safeZoom = clamp(zoom, 1, 5);

  const srcAspect = safeSrcW / safeSrcH;
  const dstAspect = safeDstW / safeDstH;

  const baseW = srcAspect > dstAspect ? safeDstH * srcAspect : safeDstW;
  const baseH = srcAspect > dstAspect ? safeDstH : safeDstW / srcAspect;

  const width = baseW * safeZoom;
  const height = baseH * safeZoom;
  const clamped = clampPan(offsetX, offsetY, safeZoom, safeSrcW, safeSrcH, safeDstW, safeDstH);

  return {
    x: (safeDstW - width) / 2 + clamped.x,
    y: (safeDstH - height) / 2 + clamped.y,
    width,
    height,
  };
}

/**
 * Clamp drag offset so the zoomed image never exposes empty margins inside the crop frame.
 */
export function clampPan(
  offsetX: number,
  offsetY: number,
  zoom: number,
  srcW: number,
  srcH: number,
  frameW: number,
  frameH: number,
): PanOffset {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const safeFrameW = Math.max(1, frameW);
  const safeFrameH = Math.max(1, frameH);
  const safeZoom = clamp(zoom, 1, 5);

  const srcAspect = safeSrcW / safeSrcH;
  const dstAspect = safeFrameW / safeFrameH;

  const baseW = srcAspect > dstAspect ? safeFrameH * srcAspect : safeFrameW;
  const baseH = srcAspect > dstAspect ? safeFrameH : safeFrameW / srcAspect;

  const maxX = Math.max(0, (baseW * safeZoom - safeFrameW) / 2);
  const maxY = Math.max(0, (baseH * safeZoom - safeFrameH) / 2);

  return {
    x: clamp(offsetX, -maxX, maxX) || 0,
    y: clamp(offsetY, -maxY, maxY) || 0,
  };
}

/**
 * Analyze raw RGBA pixels:
 * 1. Histogram-stretch 1.5% -> 98.5% luminance
 * 2. Compute adaptive gamma targeting ~0.40 median feel
 * 3. Apply gentle S-curve, oval portrait vignette, and soft edge feather into alpha channel
 * 4. Detect top 3 high-detail focal spots (eyes/smiles) for the automatic spotlight tour
 */
export function analyzePhotoPixels(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
): AnalyzedPhoto {
  const pixels = new Uint8ClampedArray(srcRgba);
  const total = width * height;
  const hist = new Uint32Array(256);
  const lumArr = new Float32Array(total);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const l = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    lumArr[i] = l;
    hist[clamp(Math.floor(l), 0, 255)]++;
  }

  let lo = 0;
  let hi = 255;
  for (let sum = 0; lo < 254 && (sum += hist[lo]) < 0.015 * total; ) lo++;
  for (let sum = 0; hi > 1 && (sum += hist[hi]) < 0.015 * total; ) hi--;
  if (hi - lo < 50) {
    lo = Math.max(0, lo - 25);
    hi = Math.min(255, lo + 100);
  }

  let mean = 0;
  for (let i = 0; i < 256; i++) {
    mean += hist[i] * clamp((i - lo) / (hi - lo), 0, 1);
  }
  mean = clamp(mean / Math.max(1, total), 0.04, 0.96);
  const gamma = clamp(Math.log(0.4) / Math.log(mean), 0.6, 2.1);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const xNorm = (i % width) / width - 0.5;
    const yIdx = Math.floor(i / width);
    const yNorm = yIdx / height - 0.47;

    let v = Math.pow(clamp((lumArr[i] - lo) / (hi - lo), 0, 1), gamma);
    v = lerp(v, v * v * (3 - 2 * v), 0.25);

    const radial = Math.hypot(1.12 * xNorm, yNorm);
    const edgeDist = Math.min(
      0.5 - Math.abs(xNorm),
      0.5 - Math.abs(yIdx / height - 0.5),
    );
    v *= (1 - 0.55 * smoothstep(0.4, 0.74, radial)) * smoothstep(0, 0.075, edgeDist);
    pixels[p + 3] = Math.round(clamp(v * 255, 0, 255));
  }

  // Detect 3 separated high-variance facial detail spots
  const candidates: { x: number; y: number; score: number }[] = [];
  const step = Math.max(1, Math.round(width / 40));

  for (let y = 4 * step; y < height - 4 * step; y += step) {
    for (let x = 4 * step; x < width - 4 * step; x += step) {
      let sum = 0;
      let sumSq = 0;
      for (let k = 0; k < 25; k++) {
        const ox = ((k % 5) - 2) * step;
        const oy = (Math.floor(k / 5) - 2) * step;
        const v = pixels[((y + oy) * width + (x + ox)) * 4 + 3] / 255;
        sum += v;
        sumSq += v * v;
      }
      const m = sum / 25;
      const variance = Math.max(0, sumSq / 25 - m * m);
      const dx = x / width - 0.5;
      const dy = y / height - 0.42;
      const score = Math.sqrt(variance) * (0.35 + m) * Math.exp(-(dx * dx * 7 + dy * dy * 9));
      candidates.push({
        x: 0.8 * dx,
        y: 0.5 - y / height,
        score,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const spots: SpotCoord[] = [];
  for (const c of candidates) {
    if (spots.length >= 3) break;
    if (spots.every(([sx, sy]) => Math.hypot(sx - c.x, sy - c.y) > 0.2)) {
      spots.push([c.x, c.y]);
    }
  }
  while (spots.length < 3) {
    spots.push([(spots.length - 1) * 0.16, 0.05]);
  }
  spots.sort((a, b) => b[1] - a[1]);

  return { width, height, pixels, spots };
}

/**
 * Exact Giftiee 32-second cinematic camera & reveal state at time `t` (seconds).
 *  0.0s - 4.1s:  Giant hero "I love you" types letter-by-letter with blinking caret
 *  4.1s - 15.0s: Exponential zoom-out revealing thousands of glowing multilingual phrases
 *  6.6s - 11.6s: Top line 1 ("I love you, in every language I could find")
 *  9.6s - 15.2s: Words transform organically into the photo's colors & luminance
 * 14.6s - 19.2s: Closing line 2 ("until it became you")
 * 18.0s - 31.0s: Auto-spotlight tour zooms 2.7x across 3 facial focal points
 * 30.0s - 32.0s: Pulls back to full portrait with closing line & hint ready
 */
export function computeCameraState(
  t: number,
  spots: readonly SpotCoord[],
  start: StartView,
  typingBeats: readonly number[] = TYPE_KEY_TIMES,
): CameraState {
  const zoomOut = smootherstep(4.1, 15, t);
  let typed = 0;
  for (let i = 0; i < typingBeats.length; i++) {
    typed += smoothstep(typingBeats[i], typingBeats[i] + 0.16, t);
  }

  // Automatic 3-spot spotlight tour from 18s to 31s
  const tour = smootherstep(18, 21.4, t) * (1 - smootherstep(27.6, 31, t));
  const seg = clamp((t - 19.6) / 4.1, 0, 2);
  const segIdx = Math.min(1, Math.floor(seg));
  const segT = smootherstep(0, 1, seg - segIdx);

  const s0 = spots[segIdx] ?? [0, 0];
  const s1 = spots[segIdx + 1] ?? [0, 0];
  const spotX = lerp(s0[0], s1[0], segT) + 0.01 * Math.sin(0.9 * t);
  const spotY = lerp(s0[1], s1[1], segT) + 0.008 * Math.cos(0.75 * t);

  const tourZoom = Math.exp(Math.log(2.7) * tour);
  const panFactor = (1 - 1 / tourZoom) * 1.1;

  const baseZoom = Math.exp(Math.log(start.zoom * (1 + 0.03 * Math.max(0, 1 - t / 4))) * (1 - zoomOut));
  const caret =
    t < 4.6
      ? (t < 0.8 || t > 3.7 ? (Math.sin(7.4 * t) > -0.2 ? 1 : 0) : 1) *
        (1 - smoothstep(4.2, 4.6, t))
      : 0;

  return {
    zoom: baseZoom * tourZoom,
    x: spotX * panFactor,
    y: lerp(start.y, 0, zoomOut) + spotY * panFactor,
    photo: smoothstep(9.6, 15.2, t),
    reveal: smoothstep(4.3, 9.5, t),
    spotX,
    spotY,
    spot: smoothstep(0.15, 0.9, tour),
    typed,
    caret,
    line1: smoothstep(6.6, 7.8, t) * (1 - smoothstep(10.4, 11.6, t)),
    line2: Math.max(
      smoothstep(14.6, 15.8, t) * (1 - smoothstep(18, 19.2, t)),
      smoothstep(30, 31.4, t),
    ),
  };
}

export type ExportAspect = '4:5' | '16:9';
export type ExportMode = 'full' | 'zoomed';

export interface ExportDimensions {
  width: number;
  height: number;
  label: string;
}

export const EXPORT_TARGETS: Record<ExportAspect, { width: number; height: number }> = {
  '4:5': { width: 2400, height: 3000 },
  '16:9': { width: 3840, height: 2160 },
};

/**
 * Clamp target 4K export dimensions safely to the device GPU maximum while preserving
 * exact aspect ratio and even pixel dimensions.
 */
export function resolveExportDimensions(
  aspect: ExportAspect,
  maxGpuDim = 4096,
): ExportDimensions {
  const target = EXPORT_TARGETS[aspect];
  const safeMax = Math.max(512, Math.floor(Number.isFinite(maxGpuDim) ? maxGpuDim : 4096));
  const longest = Math.max(target.width, target.height);
  const scale = Math.min(1, safeMax / longest);
  const roundEven = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
  const width = roundEven(target.width);
  const height = roundEven(target.height);
  return {
    width,
    height,
    label: `${width} × ${height} px`,
  };
}

/**
 * Build a crisp, settled export CameraState for either the complete mosaic ("full")
 * or a close-up spotlight view ("zoomed") matching the user's current position or primary focal spot.
 */
export function buildExportCameraState(
  mode: ExportMode,
  liveCam: CameraState | null,
  spots: readonly SpotCoord[],
): CameraState {
  if (mode === 'full') {
    return {
      zoom: 1,
      x: 0,
      y: 0,
      photo: 1,
      reveal: 1,
      spotX: 0,
      spotY: 0,
      spot: 0,
      typed: 999,
      caret: 0,
      line1: 0,
      line2: 0,
    };
  }

  // If the user is actively zoomed in (or mid-tour), preserve their exact framing & spotlight.
  if (liveCam && liveCam.zoom > 1.25 && liveCam.photo > 0.5) {
    return {
      ...liveCam,
      photo: 1,
      reveal: 1,
      spot: Math.max(0.75, liveCam.spot),
      typed: 999,
      caret: 0,
      line1: 0,
      line2: 0,
    };
  }

  // Otherwise frame the primary detected facial focal spot cleanly at 2.7x zoom.
  const focal = spots[0] ?? [0, 0.08];
  const zoom = 2.7;
  const panScale = 1 - 1 / zoom;
  return {
    zoom,
    x: focal[0] * panScale,
    y: focal[1] * panScale,
    photo: 1,
    reveal: 1,
    spotX: focal[0],
    spotY: focal[1],
    spot: 1,
    typed: 999,
    caret: 0,
    line1: 0,
    line2: 0,
  };
}

export function buildExportFilename(aspect: ExportAspect, mode: ExportMode): string {
  const frameName = aspect === '4:5' ? 'portrait' : 'wallpaper';
  return mode === 'zoomed'
    ? `love-photo-zoomed-${frameName}-4k.png`
    : `love-photo-${frameName}-4k.png`;
}

export type VideoAspect = '9:16' | '4:5';

export const VIDEO_TARGETS: Record<VideoAspect, { width: number; height: number; label: string }> = {
  '9:16': { width: 1080, height: 1920, label: '1080 × 1920 px' },
  '4:5': { width: 1080, height: 1350, label: '1080 × 1350 px' },
};

export const VIDEO_REVEAL_DURATION = 22;

/**
 * Full-circle Reel / Portrait video timeline (22s):
 *  0.0s - 4.1s:  Hero phrase ("I love you" / selected theme) types letter-by-letter
 *  4.1s - 13.5s: Smooth zoom-out revealing thousands of glowing languages + poetic line 1
 *  8.8s - 13.8s: Words transform organically into the mood-lit photo mosaic
 * 13.2s - 16.6s: Hold full revealed portrait with closing line visible
 * 16.6s - 21.0s: Smooth zoom back IN to the exact center hero phrase as photo dissolves back to glowing text
 * 21.0s - 22.0s: Clean hold on the exact selected hero phrase for a seamless loop
 */
export function computeReelCameraState(
  t: number,
  spots: readonly SpotCoord[],
  start: StartView,
  typingBeats: readonly number[] = TYPE_KEY_TIMES,
): CameraState {
  const safeT = clamp(t, 0, VIDEO_REVEAL_DURATION);
  const focal = spots[0] ?? [0, 0];

  const line1 = smoothstep(6.2, 7.3, safeT) * (1 - smoothstep(9.8, 10.9, safeT));
  const line2 = smoothstep(13.2, 14.2, safeT) * (1 - smoothstep(16.1, 16.9, safeT));

  if (safeT <= 16.6) {
    const zoomOut = smootherstep(4.1, 13.5, safeT);
    let typed = 0;
    for (let i = 0; i < typingBeats.length; i++) {
      typed += smoothstep(typingBeats[i], typingBeats[i] + 0.16, safeT);
    }
    const baseZoom = Math.exp(
      Math.log(Math.max(1, start.zoom) * (1 + 0.03 * Math.max(0, 1 - safeT / 4))) * (1 - zoomOut),
    );
    const caret =
      safeT < 4.6
        ? (safeT < 0.8 || safeT > 3.7 ? (Math.sin(7.4 * safeT) > -0.2 ? 1 : 0) : 1) *
          (1 - smoothstep(4.2, 4.6, safeT))
        : 0;

    return {
      zoom: baseZoom,
      x: 0,
      y: lerp(start.y, 0, zoomOut),
      photo: smoothstep(8.8, 13.8, safeT),
      reveal: smoothstep(4.3, 9.0, safeT),
      spotX: focal[0],
      spotY: focal[1],
      spot: 0,
      typed,
      caret,
      line1,
      line2,
    };
  }

  // Return phase: smoothly zoom back in to the exact opening hero word so it shines clearly again
  const zoomBack = smootherstep(16.6, 21.0, safeT);
  return {
    zoom: Math.exp(Math.log(Math.max(1, start.zoom)) * zoomBack),
    x: 0,
    y: lerp(0, start.y, zoomBack),
    photo: 1 - smoothstep(16.8, 20.6, safeT),
    reveal: 1 - smoothstep(17.4, 21.0, safeT),
    spotX: focal[0],
    spotY: focal[1],
    spot: 0,
    typed: 999,
    caret: 0,
    line1: 0,
    line2,
  };
}

export function buildVideoFilename(aspect: VideoAspect, ext: 'mp4' | 'webm'): string {
  return aspect === '9:16' ? `love-photo-reel.${ext}` : `love-photo-portrait.${ext}`;
}



