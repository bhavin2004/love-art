import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { clamp, clampPan, computeCoverRect } from '../utils/loveMath';

interface CropModalProps {
  imageUrl: string;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => void;
}

export function CropModal({ imageUrl, onCancel, onConfirm }: CropModalProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 1000 });
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 300, h: 375 });
  const [zoom, setZoom] = useState(1.15);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [processing, setProcessing] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
  });

  useEffect(() => {
    const measure = () => {
      const el = frameRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setFrameSize({ w: rect.width, h: rect.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (frameRef.current) ro.observe(frameRef.current);
    return () => ro.disconnect();
  }, []);

  // Re-clamp pan whenever zoom or frame changes
  useEffect(() => {
    setPan((prev) =>
      clampPan(prev.x, prev.y, zoom, naturalSize.w, naturalSize.h, frameSize.w, frameSize.h),
    );
  }, [zoom, naturalSize, frameSize]);

  const cover = computeCoverRect(
    naturalSize.w,
    naturalSize.h,
    frameSize.w,
    frameSize.h,
    zoom,
    pan.x,
    pan.y,
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan(
      clampPan(
        dragRef.current.origPanX + dx,
        dragRef.current.origPanY + dy,
        zoom,
        naturalSize.w,
        naturalSize.h,
        frameSize.w,
        frameSize.h,
      ),
    );
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleConfirm = useCallback(() => {
    const img = imgRef.current;
    if (!img || !img.complete || processing) return;
    setProcessing(true);

    try {
      const outW = 800;
      const outH = 1000;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const scaleX = outW / frameSize.w;
      const scaleY = outH / frameSize.h;
      ctx.drawImage(
        img,
        cover.x * scaleX,
        cover.y * scaleY,
        cover.width * scaleX,
        cover.height * scaleY,
      );

      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      onConfirm(dataUrl);
    } finally {
      setProcessing(false);
    }
  }, [cover, frameSize.h, frameSize.w, onConfirm, processing]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="lv-over" role="dialog" aria-modal="true" aria-labelledby="crop-title">
      <div className="lv-card lv-animate-in text-center">
        <h2 id="crop-title" className="font-display text-2xl font-semibold text-[#fff6ea]">
          Fill the frame with their face
        </h2>
        <p className="mt-1.5 text-sm text-[#fff6ea]/75">
          Zoom in, then drag the photo to center them nicely.
        </p>

        <div
          ref={frameRef}
          className="lv-crop"
          data-testid="crop-frame"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <img
            ref={imgRef}
            src={imageUrl}
            alt="Crop preview"
            onLoad={(e) => {
              const target = e.currentTarget;
              setNaturalSize({
                w: target.naturalWidth || 800,
                h: target.naturalHeight || 1000,
              });
            }}
            style={{
              left: `${cover.x}px`,
              top: `${cover.y}px`,
              width: `${cover.width}px`,
              height: `${cover.height}px`,
            }}
          />

          {/* Subtle golden guide ring */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-4 rounded-[999px] border border-[#f3c07f]/30"
          />
        </div>

        <div className="mt-5 flex items-center gap-3 px-1">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => clamp(Number((z - 0.2).toFixed(2)), 1, 3.5))}
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#fff6ea]/85 transition-colors hover:bg-white/10"
          >
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="range"
            aria-label="Zoom level"
            min={1}
            max={3.5}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            className="lv-slider"
          />
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => clamp(Number((z + 0.2).toFixed(2)), 1, 3.5))}
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#fff6ea]/85 transition-colors hover:bg-white/10"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            className="lv-btn sm:flex-1"
            onClick={handleConfirm}
            disabled={processing}
          >
            {processing ? 'Preparing…' : 'Use this photo'}
          </button>
          <button
            type="button"
            className="lv-btn lv-btn-soft sm:flex-none"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
