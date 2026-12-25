import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  Film,
  Loader2,
  MessageCircle,
  RefreshCw,
  Share2,
  Square,
  X,
  ZoomIn,
} from 'lucide-react';
import { createShortGiftLink } from '../utils/giftShare';
import { formatExpiryDate, GIFT_TTL_DAYS } from '../utils/giftShareLogic';
import { getMoodById, getThemeById, type MoodId, type ThemeId } from '../utils/lovePhrases';
import {
  EXPORT_TARGETS,
  VIDEO_REVEAL_DURATION,
  VIDEO_TARGETS,
  type ExportAspect,
  type ExportMode,
  type VideoAspect,
} from '../utils/loveMath';
import { isVideoExportSupported } from '../utils/loveWebGL';

interface ShareModalProps {
  imageSrc: string;
  isSample: boolean;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
  exportingMode: ExportMode | null;
  recordingVideo: boolean;
  videoProgress: number;
  videoError: string | null;
  onDownloadPng: (aspect: ExportAspect, mode: ExportMode) => void;
  onRecordVideo: (aspect: VideoAspect, includeAudio: boolean) => void;
  onCancelVideo: () => void;
  onPreview: () => void;
  onMakeAnother: () => void;
  onClose: () => void;
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function ShareModal({
  imageSrc,
  isSample,
  closingWords,
  moodId,
  themeId,
  exportingMode,
  recordingVideo,
  videoProgress,
  videoError,
  onDownloadPng,
  onRecordVideo,
  onCancelVideo,
  onPreview,
  onMakeAnother,
  onClose,
}: ShareModalProps) {
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<Date | null>(null);
  const [creating, setCreating] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [exportAspect, setExportAspect] = useState<ExportAspect>('4:5');
  const [videoAspect, setVideoAspect] = useState<VideoAspect>('9:16');
  const [includeAudio, setIncludeAudio] = useState(true);
  const createdForKeyRef = useRef<string | null>(null);

  const mood = getMoodById(moodId);
  const theme = getThemeById(themeId);
  const effectiveClosing = closingWords.trim() || theme.defaultClosingLine;
  const videoSupported = isVideoExportSupported();

  const buildShortLink = useCallback(
    async (force = false) => {
      const requestKey = `${isSample}|${moodId}|${themeId}|${effectiveClosing}|${imageSrc.length}|${imageSrc.slice(0, 64)}`;
      if (!force && createdForKeyRef.current === requestKey) return;
      createdForKeyRef.current = requestKey;

      setCreating(true);
      setErrorMsg(null);
      try {
        const result = await createShortGiftLink({
          imageSrc,
          isSample,
          closingWords: effectiveClosing,
          moodId,
          themeId,
          baseUrl: window.location.origin + window.location.pathname,
        });
        setShareUrl(result.url);
        setExpiresAt(result.expiresAt);
      } catch (err) {
        createdForKeyRef.current = null;
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not create short link. Please try again.',
        );
      } finally {
        setCreating(false);
      }
    },
    [imageSrc, isSample, effectiveClosing, moodId, themeId],
  );

  useEffect(() => {
    void buildShortLink();
  }, [buildShortLink]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !recordingVideo) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, recordingVideo]);

  // Lock background scroll while share dialog is open (prevents mobile sideways shift)
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevOverflowX = document.documentElement.style.overflowX;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflowX = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overflowX = prevOverflowX;
    };
  }, []);

  const handleCopy = async () => {
    if (!shareUrl) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(shareUrl);
      ok = true;
    } catch {
      ok = copyTextFallback(shareUrl);
    }
    setCopied(ok);
    if (ok) {
      setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleWhatsApp = () => {
    if (!shareUrl) return;
    const text = `I turned a photo into “${theme.heroText}” in ${theme.phrases.length} languages — ${effectiveClosing} ${shareUrl}`;
    window.location.assign(`https://wa.me/?text=${encodeURIComponent(text)}`);
  };

  const handleNativeShare = async () => {
    if (!shareUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `“${theme.heroText}” photo · Giftiee`,
          text: effectiveClosing,
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or unsupported
      }
    }
    void handleCopy();
  };

  const targetDims = EXPORT_TARGETS[exportAspect];
  const videoDims = VIDEO_TARGETS[videoAspect];
  const isExporting = exportingMode !== null;
  const pct = Math.round(Math.max(0, Math.min(1, videoProgress)) * 100);

  return (
    <div className="lv-over" role="dialog" aria-modal="true" aria-labelledby="share-title">
      <div className="lv-card lv-animate-in relative !p-5 text-center">
        <button
          type="button"
          onClick={onClose}
          disabled={recordingVideo}
          aria-label="Close share dialog"
          className="absolute right-3.5 top-3.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#fff6ea]/70 transition-colors hover:bg-white/10 hover:text-[#fff6ea] disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 id="share-title" className="font-display text-2xl font-semibold text-[#fff6ea]">
          {creating
            ? 'Creating short link…'
            : shareUrl
              ? 'Your short link is ready'
              : 'Share your photo'}
        </h2>
        <p className="mt-1 text-sm leading-snug text-[#fff6ea]/75 [text-wrap:balance]">
          {shareUrl
            ? `Saved in high quality in ${mood.label.toLowerCase()} — ready to share anywhere.`
            : `Short link for “${theme.heroText}” in ${mood.label.toLowerCase()}, active for ${GIFT_TTL_DAYS} days.`}
        </p>

        {creating && (
          <div className="mt-3.5 flex items-center justify-center gap-2 text-sm text-[#f3c07f]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Saving high-quality photo…</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 space-y-2" role="alert">
            <p className="text-sm text-[#f3c07f]">{errorMsg}</p>
            {!creating && (
              <button
                type="button"
                className="lv-link mx-auto text-xs"
                onClick={() => {
                  void buildShortLink(true);
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Try again
              </button>
            )}
          </div>
        )}

        {shareUrl && (
          <div className="mt-3 space-y-1.5">
            <button
              type="button"
              onClick={handleCopy}
              title="Click to copy short share link"
              data-testid="share-link-url"
              data-share-url={shareUrl}
              className="block w-full min-w-0 max-w-full cursor-pointer overflow-hidden rounded-xl bg-[#120b09]/80 px-3 py-2.5 text-left font-mono text-xs text-[#fff6ea]/90 transition-colors hover:bg-[#120b09]"
            >
              <span className="block w-full min-w-0 truncate">{shareUrl}</span>
            </button>

            {expiresAt && (
              <p
                className="flex items-center justify-center gap-1.5 text-xs text-[#fff6ea]/60"
                data-testid="share-expiry-label"
              >
                <Clock className="h-3.5 w-3.5 text-[#f3c07f]/80" aria-hidden="true" />
                Active for {GIFT_TTL_DAYS} days · expires {formatExpiryDate(expiresAt)}
              </p>
            )}
          </div>
        )}

        <div className="mt-3 grid gap-2">
          <button
            type="button"
            className="lv-btn w-full"
            disabled={!shareUrl}
            onClick={handleWhatsApp}
          >
            <MessageCircle className="h-4 w-4" />
            WhatsApp
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="lv-btn lv-btn-soft w-full px-3 text-sm"
              disabled={!shareUrl}
              onClick={handleCopy}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copied link' : 'Copy link'}
            </button>
            <button
              type="button"
              className="lv-btn lv-btn-soft w-full px-3 text-sm"
              disabled={!shareUrl}
              onClick={handleNativeShare}
            >
              <Share2 className="h-4 w-4" />
              Share
            </button>
          </div>
        </div>

        {/* Save reveal video (9:16 Reel or 4:5 Portrait) */}
        <div className="mt-3 border-t border-[#ffecd6]/10 pt-3 text-left">
          <div className="flex items-baseline justify-between gap-2">
            <span className="lv-label text-sm">Save reveal video</span>
            <span
              className="text-xs text-[#fff6ea]/60 tabular-nums"
              data-testid="video-dimensions-label"
            >
              {videoDims.label} · {Math.round(VIDEO_REVEAL_DURATION)}s
            </span>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1 rounded-full bg-[#ffecd6]/10 p-1">
            <button
              type="button"
              disabled={recordingVideo}
              onClick={() => setVideoAspect('9:16')}
              data-testid="video-aspect-9-16"
              className={`min-h-[36px] cursor-pointer rounded-full font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                videoAspect === '9:16'
                  ? 'bg-[#f3c07f] text-[#2c1810]'
                  : 'text-[#fff6ea]/80 hover:text-[#fff6ea]'
              }`}
            >
              9:16 Reel
            </button>
            <button
              type="button"
              disabled={recordingVideo}
              onClick={() => setVideoAspect('4:5')}
              data-testid="video-aspect-4-5"
              className={`min-h-[36px] cursor-pointer rounded-full font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                videoAspect === '4:5'
                  ? 'bg-[#f3c07f] text-[#2c1810]'
                  : 'text-[#fff6ea]/80 hover:text-[#fff6ea]'
              }`}
            >
              4:5 Portrait
            </button>
          </div>

          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[#fff6ea]/80 select-none">
            <input
              type="checkbox"
              checked={includeAudio}
              disabled={recordingVideo}
              onChange={(e) => setIncludeAudio(e.target.checked)}
              className="h-4 w-4 accent-[#f3c07f]"
            />
            <span>Include soft piano &amp; typing sound</span>
          </label>

          {!videoSupported ? (
            <p className="mt-2 text-xs text-[#fff6ea]/65">
              Video recording isn’t supported in this browser. Try Chrome or Safari to export a Reel.
            </p>
          ) : recordingVideo ? (
            <div className="mt-2.5 space-y-2" data-testid="video-recording-progress">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#ffecd6]/14">
                <div
                  className="h-full rounded-full bg-[#f3c07f] transition-[width] duration-150"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-[#f3c07f] tabular-nums">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Recording reveal… {pct}%
                </span>
                <button
                  type="button"
                  onClick={onCancelVideo}
                  data-testid="cancel-video-btn"
                  className="inline-flex cursor-pointer items-center gap-1 font-display text-xs font-medium text-[#fff6ea]/85 underline decoration-[#fff6ea]/40 underline-offset-4 hover:text-[#fff6ea]"
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="lv-btn lv-btn-soft mt-2.5 w-full text-sm"
              disabled={isExporting}
              data-testid="record-video-btn"
              onClick={() => onRecordVideo(videoAspect, includeAudio)}
            >
              <Film className="h-4 w-4" aria-hidden="true" />
              Record reveal video
            </button>
          )}

          {videoError && (
            <p className="mt-1.5 text-xs text-[#f3c07f]" role="alert">
              {videoError}
            </p>
          )}
        </div>

        {/* High-resolution 4K PNG download section */}
        <div className="mt-3 border-t border-[#ffecd6]/10 pt-3 text-left">
          <div className="flex items-baseline justify-between gap-2">
            <span className="lv-label text-sm">Save 4K PNG</span>
            <span
              className="text-xs text-[#fff6ea]/60 tabular-nums"
              data-testid="export-dimensions-label"
            >
              {targetDims.width} × {targetDims.height} px
            </span>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1 rounded-full bg-[#ffecd6]/10 p-1">
            <button
              type="button"
              onClick={() => setExportAspect('4:5')}
              className={`min-h-[36px] cursor-pointer rounded-full font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                exportAspect === '4:5'
                  ? 'bg-[#f3c07f] text-[#2c1810]'
                  : 'text-[#fff6ea]/80 hover:text-[#fff6ea]'
              }`}
            >
              4:5 Portrait
            </button>
            <button
              type="button"
              onClick={() => setExportAspect('16:9')}
              className={`min-h-[36px] cursor-pointer rounded-full font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-sm ${
                exportAspect === '16:9'
                  ? 'bg-[#f3c07f] text-[#2c1810]'
                  : 'text-[#fff6ea]/80 hover:text-[#fff6ea]'
              }`}
            >
              16:9 Wallpaper
            </button>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              className="lv-btn lv-btn-soft w-full px-3 text-xs sm:text-sm"
              disabled={isExporting || recordingVideo}
              onClick={() => onDownloadPng(exportAspect, 'full')}
            >
              {exportingMode === 'full' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {exportingMode === 'full' ? 'Saving…' : 'Full photo'}
            </button>

            <button
              type="button"
              className="lv-btn lv-btn-soft w-full px-3 text-xs sm:text-sm"
              disabled={isExporting || recordingVideo}
              onClick={() => onDownloadPng(exportAspect, 'zoomed')}
            >
              {exportingMode === 'zoomed' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
              )}
              {exportingMode === 'zoomed' ? 'Saving…' : 'Zoomed view'}
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-2 border-t border-[#ffecd6]/10 pt-3">
          <button
            type="button"
            className="lv-btn lv-btn-soft w-full text-sm"
            disabled={recordingVideo}
            onClick={() => {
              onClose();
              onPreview();
            }}
          >
            <Eye className="h-4 w-4" />
            See it as they will
          </button>

          <button
            type="button"
            className="lv-link mx-auto text-sm"
            disabled={recordingVideo}
            onClick={onMakeAnother}
          >
            Make another
          </button>
        </div>
      </div>
    </div>
  );
}
