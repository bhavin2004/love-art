import { useEffect, useState } from 'react';
import { RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import { getThemeById, type MoodId, type ThemeId } from '../utils/lovePhrases';
import { LovePhotoStage } from './LovePhotoStage';

interface GiftPreviewModalProps {
  imageSrc: string;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  showWatermark: boolean;
  /** When true, acts as the standalone recipient page for a shared #g= link */
  isSharedRecipient?: boolean;
  onClose: () => void;
}

export function GiftPreviewModal({
  imageSrc,
  closingWords,
  moodId,
  themeId,
  audioEnabled,
  onToggleAudio,
  showWatermark,
  isSharedRecipient = false,
  onClose,
}: GiftPreviewModalProps) {
  const [replayToken, setReplayToken] = useState(0);
  const theme = getThemeById(themeId);
  const effectiveClosing = closingWords || theme.defaultClosingLine;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSharedRecipient) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, isSharedRecipient]);

  return (
    <div
      className="lv-gift"
      role="dialog"
      aria-modal="true"
      aria-label={isSharedRecipient ? `${theme.heroText} gift` : 'Full screen gift preview'}
    >
      <LovePhotoStage
        imageSrc={imageSrc}
        altDescription={`Full screen ${theme.heroText} gift ending with "${effectiveClosing}".`}
        endingText={effectiveClosing}
        moodId={moodId}
        themeId={themeId}
        audioEnabled={audioEnabled}
        showAudioButton={false}
        loop
        replayToken={replayToken}
      />

      <div className="fixed right-4 top-4 z-30 flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleAudio}
          data-testid="preview-audio-toggle-btn"
          aria-pressed={audioEnabled}
          aria-label={audioEnabled ? 'Mute sound' : 'Turn on soft piano and typing sound'}
          title={audioEnabled ? 'Mute sound' : 'Turn on sound'}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[#261813]/88 text-[#fff6ea] transition-colors hover:bg-[#36221b] hover:text-[#f3c07f]"
        >
          {audioEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 opacity-80" />}
        </button>
        <button
          type="button"
          onClick={() => setReplayToken((t) => t + 1)}
          aria-label="Play again"
          className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-[#261813]/88 px-4 font-display text-sm font-medium text-[#fff6ea] transition-colors hover:bg-[#36221b]"
        >
          <RotateCcw className="h-4 w-4" />
          Replay
        </button>
        {!isSharedRecipient && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[#261813]/88 text-[#fff6ea] transition-colors hover:bg-[#36221b]"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="lv-foot">
        <p className="font-serif-poetic text-center text-base italic text-[#fff6ea]/92 sm:text-lg">
          {effectiveClosing}
        </p>
        {isSharedRecipient && (
          <button
            type="button"
            onClick={onClose}
            className="lv-link text-sm text-[#fff6ea]/85"
          >
            Make your own
          </button>
        )}
        {(showWatermark || isSharedRecipient) && (
          <span className="lv-mark" data-testid="creator-watermark">
            Made by Bhavin Karangia
          </span>
        )}
      </div>
    </div>
  );
}
