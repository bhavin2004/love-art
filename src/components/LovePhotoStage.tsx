import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { LoveAudioEngine } from '../utils/loveAudio';
import { getMoodById, getThemeById, type MoodId, type ThemeId } from '../utils/lovePhrases';
import {
  analyzePhotoPixels,
  clamp,
  computeCameraState,
  springStep,
  TIMELINE_DURATION,
  type CameraState,
  type ExportAspect,
  type ExportMode,
  type VideoAspect,
} from '../utils/loveMath';
import {
  LovePhotoWebGLRenderer,
  renderLovePhotoExport,
  renderLovePhotoVideo,
  type HighResExportResult,
  type VideoExportResult,
} from '../utils/loveWebGL';
import {
  createParticleSystem,
  DEFAULT_MAX_PARTICLES,
  packParticleBuffer,
  PARTICLE_FLOATS,
  resetParticleSystem,
  stepParticleSystem,
} from '../utils/loveParticles';

export interface LovePhotoExportApi {
  exportImage: (req: {
    aspect: ExportAspect;
    mode: ExportMode;
  }) => Promise<HighResExportResult | null>;
  exportVideo: (req: {
    aspect: VideoAspect;
    includeAudio: boolean;
    onProgress?: (fraction: number) => void;
    signal?: AbortSignal;
  }) => Promise<VideoExportResult | null>;
}

export interface LovePhotoStageProps {
  /** Image source URL (sample portrait or cropped user data URL) */
  imageSrc: string;
  /** Accessible description for screen readers */
  altDescription: string;
  /** Closing poetic line ("until it became you" or custom user text) */
  endingText: string;
  /** Active visual colour mood */
  moodId?: MoodId;
  /** Active multilingual phrase theme */
  themeId?: ThemeId;
  /** Whether synthesized piano pad & typing clicks are unmuted */
  audioEnabled?: boolean;
  /** Optional handler to toggle mute/unmute */
  onToggleAudio?: () => void;
  /** Hide the stage corner audio button when parent renders its own bar */
  showAudioButton?: boolean;
  /** Continuously loop the cinematic intro -> tour -> pull back */
  loop?: boolean;
  /** Increment to replay from t = 0 */
  replayToken?: number;
  /** Skip straight to t = 32s interactive portrait (e.g., ?autostart=1) */
  instantSettle?: boolean;
  /** Callback invoked when photo finishes transforming and becomes interactive */
  onWhole?: (ready: boolean) => void;
  /** Callback providing word & language counts */
  onStats?: (stats: { words: number; languages: number }) => void;
  /** Optional exporter callbacks for crisp 4K PNG & 16.5s reveal video downloads */
  onExportReady?: (api: LovePhotoExportApi | null) => void;
}

/** Draw any image source cover-cropped into a clean 4:5 buffer and run auto-exposure analysis */
function prepareAnalyzedPhoto(img: HTMLImageElement) {
  const targetW = 480;
  const targetH = 600;
  const off = document.createElement('canvas');
  off.width = targetW;
  off.height = targetH;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const natW = Math.max(1, img.naturalWidth);
  const natH = Math.max(1, img.naturalHeight);
  const srcAspect = natW / natH;
  const dstAspect = targetW / targetH;
  let dw = targetW;
  let dh = targetH;
  let dx = 0;
  let dy = 0;

  if (srcAspect > dstAspect) {
    dh = targetH;
    dw = targetH * srcAspect;
    dx = (targetW - dw) / 2;
  } else {
    dw = targetW;
    dh = targetW / srcAspect;
    dy = (targetH - dh) / 2;
  }

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, dx, dy, dw, dh);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  return analyzePhotoPixels(imgData.data, targetW, targetH);
}

export function LovePhotoStage({
  imageSrc,
  altDescription,
  endingText,
  moodId = 'colour',
  themeId = 'love',
  audioEnabled = false,
  onToggleAudio,
  showAudioButton = true,
  loop = false,
  replayToken = 0,
  instantSettle = false,
  onWhole,
  onStats,
  onExportReady,
}: LovePhotoStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const line1Ref = useRef<HTMLParagraphElement>(null);
  const line2Ref = useRef<HTMLParagraphElement>(null);
  const tagRef = useRef<HTMLParagraphElement>(null);
  const rendererRef = useRef<LovePhotoWebGLRenderer | null>(null);
  const audioRef = useRef<LoveAudioEngine | null>(null);
  const pendingPhotoRef = useRef<ReturnType<typeof prepareAnalyzedPhoto>>(null);
  const lastCamRef = useRef<CameraState | null>(null);
  const resetSeqRef = useRef(0);
  const prevTypedIntRef = useRef(0);
  const particlesRef = useRef(createParticleSystem(DEFAULT_MAX_PARTICLES, 42));
  const particleBufRef = useRef(new Float32Array(DEFAULT_MAX_PARTICLES * PARTICLE_FLOATS));
  const reducedMotionRef = useRef(false);

  const theme = getThemeById(themeId);

  const propsRef = useRef({ moodId, themeId, endingText, loop, onWhole, onStats, instantSettle });
  propsRef.current = { moodId, themeId, endingText, loop, onWhole, onStats, instantSettle };

  const simRef = useRef({
    t: instantSettle ? TIMELINE_DURATION : 0,
    free: false,
    idle: 0,
    holding: false,
    worldX: 0,
    worldY: 0,
    viewX: 0,
    viewY: 0,
    px: 0,
    py: 0,
    hasPhoto: false,
  });

  const [webglFailed, setWebglFailed] = useState(false);
  const [resizeKey, setResizeKey] = useState(0);
  const [wholeReady, setWholeReady] = useState(instantSettle);
  const [explored, setExplored] = useState(false);
  const [holdingUi, setHoldingUi] = useState(false);
  const [phaseAttr, setPhaseAttr] = useState(instantSettle ? 'settled' : 'typing');

  // Lifecycle for pure Web Audio API soft piano pad + typing clicks
  useEffect(() => {
    const engine = new LoveAudioEngine();
    audioRef.current = engine;
    return () => {
      engine.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setEnabled(audioEnabled);
  }, [audioEnabled]);

  const resetTimeline = useCallback((skipToEnd = false) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reducedMotionRef.current = reduced;
    const shouldSkip = skipToEnd || (reduced && propsRef.current.instantSettle);
    Object.assign(simRef.current, {
      t: shouldSkip ? TIMELINE_DURATION : 0,
      free: false,
      idle: 0,
      holding: false,
    });
    prevTypedIntRef.current = 0;
    resetParticleSystem(particlesRef.current);
    resetSeqRef.current += 1;
    setHoldingUi(false);
    setWholeReady(shouldSkip);
    setExplored(false);
    setPhaseAttr(shouldSkip ? 'settled' : 'typing');
    if (line1Ref.current) line1Ref.current.style.opacity = '0';
    if (line2Ref.current) line2Ref.current.style.opacity = shouldSkip ? '1' : '0';
    if (tagRef.current) tagRef.current.style.opacity = '0';
  }, []);

  // Replay whenever replayToken increments (always plays full animation from t = 0)
  useEffect(() => {
    if (replayToken === 0) return;
    resetTimeline(false);
  }, [replayToken, resetTimeline]);

  // Load & analyze image whenever imageSrc changes
  useEffect(() => {
    let cancelled = false;
    const skip = propsRef.current.instantSettle;
    if (!skip) {
      simRef.current.hasPhoto = false;
      resetTimeline(false);
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      const analyzed = prepareAnalyzedPhoto(img);
      if (!analyzed) return;
      pendingPhotoRef.current = analyzed;
      simRef.current.hasPhoto = true;
      rendererRef.current?.setPhoto(analyzed);
      resetTimeline(propsRef.current.instantSettle);
    };
    img.src = imageSrc;
    return () => {
      cancelled = true;
    };
  }, [imageSrc, resetTimeline]);

  // Mount WebGL 2 renderer & run spring animation loop (re-initializes cleanly when themeId changes)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    stage.prepend(canvas);

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const sizeCanvas = () => {
      canvas.width = Math.max(2, Math.round(stage.clientWidth * dpr));
      canvas.height = Math.max(2, Math.round(stage.clientHeight * dpr));
    };
    sizeCanvas();

    let engine: LovePhotoWebGLRenderer;
    try {
      engine = rendererRef.current = new LovePhotoWebGLRenderer(canvas, themeId);
      setWebglFailed(false);
    } catch {
      canvas.remove();
      setWebglFailed(true);
      return;
    }

    if (pendingPhotoRef.current) {
      engine.setPhoto(pendingPhotoRef.current);
      simRef.current.hasPhoto = true;
    }

    propsRef.current.onStats?.({
      words: engine.count,
      languages: engine.getLanguageCount(),
    });

    const initialAspect = stage.clientWidth / Math.max(1, stage.clientHeight);
    const ro = new ResizeObserver(() => {
      sizeCanvas();
      const nextAspect = stage.clientWidth / Math.max(1, stage.clientHeight);
      if (nextAspect / initialAspect > 1.25 || nextAspect / initialAspect < 0.8) {
        setResizeKey((k) => k + 1);
      }
    });
    ro.observe(stage);

    onExportReady?.({
      exportImage: async ({ aspect, mode }) => {
        const analyzed = pendingPhotoRef.current;
        if (analyzed) {
          try {
            return await renderLovePhotoExport({
              analyzed,
              aspect,
              mode,
              moodId: propsRef.current.moodId,
              themeId: propsRef.current.themeId,
              liveCam: lastCamRef.current,
            });
          } catch {
            // Fall through to live-canvas Blob fallback if temporary context creation fails
          }
        }
        const blob = await new Promise<Blob | null>((resolve) => {
          try {
            canvas.toBlob((b) => resolve(b), 'image/png');
          } catch {
            resolve(null);
          }
        });
        if (!blob) return null;
        return {
          blob,
          width: canvas.width,
          height: canvas.height,
          label: `${canvas.width} × ${canvas.height} px`,
        };
      },
      exportVideo: async ({ aspect, includeAudio, onProgress, signal }) => {
        const analyzed = pendingPhotoRef.current;
        if (!analyzed) {
          throw new Error('Photo is still loading. Please try again.');
        }
        return renderLovePhotoVideo({
          analyzed,
          aspect,
          moodId: propsRef.current.moodId,
          themeId: propsRef.current.themeId,
          closingWords: propsRef.current.endingText,
          includeAudio,
          onProgress,
          signal,
        });
      },
    });

    let rafId = 0;
    let lastNow = performance.now();
    let slowFrames = 0;
    let prevWhole = false;
    let prevState: CameraState | null = null;
    let vel = { zoom: 0, spot: 0, line2: 0, x: 0, y: 0 };
    let smoothTarget = { x: 0, y: 0 };
    let lastPhase = '';
    let seenResetSeq = resetSeqRef.current;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      if (seenResetSeq !== resetSeqRef.current) {
        seenResetSeq = resetSeqRef.current;
        prevState = null;
        prevTypedIntRef.current = 0;
        vel = { zoom: 0, spot: 0, line2: 0, x: 0, y: 0 };
        smoothTarget = { x: 0, y: 0 };
        prevWhole = false;
        lastPhase = '';
        lastNow = now;
      }

      const rawDt = (now - lastNow) / 1000;
      lastNow = now;
      const dt = Math.min(rawDt, 0.05);

      slowFrames = rawDt > 0.034 && rawDt < 0.5 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
      if (slowFrames > 20 && dpr > 1) {
        dpr = Math.max(1, dpr - 0.34);
        slowFrames = 0;
        sizeCanvas();
      }

      const sim = simRef.current;
      sim.t += dt;
      if (!sim.hasPhoto && sim.t > 4.0) {
        sim.t = 4.0;
      }

      let t = sim.t;
      if (sim.holding && t > 10 && !sim.free) {
        sim.free = true;
        const base =
          prevState ?? computeCameraState(t, engine.spots, engine.start, engine.typingBeats);
        const factor = 1 - 1 / Math.max(0.01, base.zoom);
        smoothTarget =
          base.zoom > 1.05
            ? { x: base.x / factor, y: base.y / factor }
            : { x: sim.worldX, y: sim.worldY };
        vel = { ...vel, x: 0, y: 0, spot: 0, line2: 0 };
      }

      let cam: CameraState;
      if (sim.free && prevState) {
        if (!sim.holding) sim.idle += dt;
        const zoomingIn = sim.holding || sim.idle < 0.8;

        const [logZoom, vZoom] = springStep(
          Math.log(Math.max(0.01, prevState.zoom)),
          vel.zoom,
          zoomingIn ? Math.log(2.8) : 0,
          2.9,
          dt,
        );
        const [sx, vx] = springStep(smoothTarget.x, vel.x, sim.worldX, 6.5, dt);
        const [sy, vy] = springStep(smoothTarget.y, vel.y, sim.worldY, 6.5, dt);
        const [spotVal, vSpot] = springStep(prevState.spot, vel.spot, zoomingIn ? 1 : 0, 3.6, dt);
        const [l2Val, vL2] = springStep(prevState.line2, vel.line2, zoomingIn ? 0 : 1, 3.0, dt);

        vel = { zoom: vZoom, x: vx, y: vy, spot: vSpot, line2: vL2 };
        smoothTarget = { x: sx, y: sy };

        const zoom = Math.exp(logZoom);
        const panScale = 1 - 1 / zoom;
        cam = {
          ...prevState,
          zoom,
          x: sx * panScale,
          y: sy * panScale,
          spotX: sx,
          spotY: sy,
          spot: clamp(spotVal, 0, 1),
          line2: clamp(l2Val, 0, 1),
          photo: 1,
          reveal: 1,
          typed: 999,
          caret: 0,
          line1: 0,
        };

        if (propsRef.current.loop && sim.idle > 6) {
          sim.t = TIMELINE_DURATION;
          sim.free = false;
        }
      } else if (propsRef.current.loop && t > 34) {
        const backT = 15 - (t - 34) * 1.5;
        if (backT < 0.5) {
          sim.t = 0;
          t = 0;
          prevTypedIntRef.current = 0;
        } else {
          t = backT;
        }
        cam = {
          ...computeCameraState(t, engine.spots, engine.start, engine.typingBeats),
          line1: 0,
          line2: 0,
        };
      } else {
        cam = computeCameraState(
          Math.min(t, TIMELINE_DURATION),
          engine.spots,
          engine.start,
          engine.typingBeats,
        );
      }

      if (prevState && dt > 0) {
        vel.zoom =
          (Math.log(Math.max(0.01, cam.zoom)) - Math.log(Math.max(0.01, prevState.zoom))) / dt;
      }
      prevState = cam;
      lastCamRef.current = cam;

      const moodShaderIndex = getMoodById(propsRef.current.moodId).shaderIndex;
      const nowSec = now / 1000;
      engine.draw(cam, nowSec, moodShaderIndex);

      const [viewHalfW, viewHalfH] = engine.view();
      stepParticleSystem(particlesRef.current, dt, {
        halfW: viewHalfW,
        halfH: viewHalfH,
        holding: sim.holding,
        pointerX: sim.viewX,
        pointerY: sim.viewY,
        revealActive: !sim.free && t >= 4.2 && t <= 14.8,
        enabled: !reducedMotionRef.current,
      });
      const activeParticles = packParticleBuffer(particlesRef.current, particleBufRef.current);
      if (activeParticles > 0) {
        engine.drawParticles(particleBufRef.current, activeParticles, nowSec, moodShaderIndex);
      }

      const nextPhase = sim.free
        ? 'holding'
        : t < 4.1
          ? 'typing'
          : t < 15
            ? 'revealing'
            : t < 31
              ? 'tour'
              : 'settled';
      if (nextPhase !== lastPhase) {
        lastPhase = nextPhase;
        setPhaseAttr(nextPhase);
      }

      // Sync gentle typing clicks strictly to integer character crossings during typing phase
      if (nextPhase === 'typing') {
        const typedInt = Math.floor(cam.typed);
        if (typedInt > prevTypedIntRef.current) {
          prevTypedIntRef.current = typedInt;
          audioRef.current?.playTypingClick();
        }
      }

      const isWhole = sim.free || (t > 15 && sim.t <= 34) || (!propsRef.current.loop && sim.t > 15);
      if (isWhole !== prevWhole) {
        prevWhole = isWhole;
        setWholeReady(isWhole);
        propsRef.current.onWhole?.(isWhole);
      }

      if (line1Ref.current) {
        line1Ref.current.style.opacity = cam.line1.toFixed(3);
      }
      if (line2Ref.current) {
        line2Ref.current.style.opacity = cam.line2.toFixed(3);
      }

      const tag = tagRef.current;
      if (tag) {
        const hit =
          sim.free && sim.holding && cam.spot > 0.55 ? engine.wordAt(cam.spotX, cam.spotY) : null;
        tag.style.opacity = hit ? '1' : '0';
        if (hit) {
          tag.textContent = stage.clientWidth < 460 ? hit.lang : `${hit.lang} · ${hit.text}`;
          const padX = Math.min(120, Math.max(70, tag.offsetWidth / 2 + 10));
          const x = clamp(sim.px, padX, Math.max(padX, stage.clientWidth - padX));
          const y = Math.max(10, sim.py - 84);
          tag.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translateX(-50%)`;
        }
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      onExportReady?.(null);
      engine.dispose();
      canvas.remove();
      rendererRef.current = null;
    };
  }, [resizeKey, themeId, onExportReady]);

  const updatePointer = useCallback((clientX: number, clientY: number) => {
    const engine = rendererRef.current;
    const stage = stageRef.current;
    if (!engine || !stage) return;
    const rect = stage.getBoundingClientRect();
    const [halfW, halfH] = engine.view();
    const sim = simRef.current;
    sim.px = clientX - rect.left;
    sim.py = clientY - rect.top;
    const normX = clamp((sim.px / Math.max(1, rect.width)) * 2 - 1, -1, 1);
    const normY = clamp(1 - (sim.py / Math.max(1, rect.height)) * 2, -1, 1);
    sim.viewX = normX * halfW;
    sim.viewY = normY * halfH;
    sim.worldX = clamp(sim.viewX, -0.4, 0.4);
    sim.worldY = clamp(sim.viewY, -0.5, 0.5);
    sim.idle = 0;
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    updatePointer(e.clientX, e.clientY);
    simRef.current.holding = true;
    setHoldingUi(true);
    if (wholeReady) setExplored(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!simRef.current.holding) return;
    updatePointer(e.clientX, e.clientY);
  };

  const handlePointerEnd = () => {
    simRef.current.holding = false;
    setHoldingUi(false);
  };

  return (
    <div
      ref={stageRef}
      className="lv-stage"
      data-testid="love-photo-stage"
      data-phase={phaseAttr}
      data-mood={moodId}
      data-theme={themeId}
      data-holding={holdingUi ? 'true' : 'false'}
      role="application"
      tabIndex={0}
      aria-label="Interactive WebGL Love Photo. Touch and hold or drag to zoom into individual phrases and see the language."
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="sr-only">{altDescription}</p>

      {webglFailed && (
        <p className="absolute inset-0 grid place-items-center bg-[#120b09] p-8 text-center font-display text-base text-[#fff6ea]">
          This browser can’t draw WebGL 2. Please open this page in Chrome or Safari.
        </p>
      )}

      <p ref={line1Ref} className="lv-line" data-testid="poetic-line-1" style={{ opacity: 0 }}>
        {theme.poeticLine1}
      </p>
      <p ref={line2Ref} className="lv-line" style={{ opacity: 0 }}>
        {endingText}
      </p>

      <p
        ref={tagRef}
        className="lv-tag"
        data-testid="language-tag"
        style={{ opacity: 0 }}
        aria-hidden="true"
      />

      <p
        className="lv-hint"
        data-on={wholeReady && !explored ? 'true' : 'false'}
        aria-hidden={!wholeReady || explored}
      >
        Touch and hold the photo
      </p>

      {showAudioButton && onToggleAudio && (
        <button
          type="button"
          data-testid="audio-toggle-btn"
          aria-pressed={audioEnabled}
          aria-label={audioEnabled ? 'Mute sound' : 'Turn on soft piano and typing sound'}
          title={audioEnabled ? 'Mute sound' : 'Play soft piano & typing sound'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleAudio();
          }}
          className="absolute bottom-3 right-3 z-20 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[#261813]/88 text-[#fff6ea] shadow-[0_0_0_1px_rgba(255,236,214,0.22),0_10px_24px_-8px_rgba(0,0,0,0.75)] transition-colors hover:bg-[#36221b] hover:text-[#f3c07f]"
        >
          {audioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 opacity-80" />}
        </button>
      )}
    </div>
  );
}
