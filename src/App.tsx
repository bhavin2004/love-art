import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Eye, ImagePlus, RotateCcw, Share2 } from 'lucide-react';
import { CropModal } from './components/CropModal';
import { GiftPreviewModal } from './components/GiftPreviewModal';
import { LovePhotoStage, type LovePhotoExportApi } from './components/LovePhotoStage';
import { ShareModal } from './components/ShareModal';
import { TechStackModal } from './components/TechStackModal';
import {
  buildExportFilename,
  buildVideoFilename,
  type ExportAspect,
  type ExportMode,
  type VideoAspect,
} from './utils/loveMath';
import {
  COLOUR_MOODS,
  getThemeById,
  MOOD_IDS,
  PHRASE_THEMES,
  THEME_IDS,
  type MoodId,
  type ThemeId,
} from './utils/lovePhrases';
import { decodeGiftPayload, extractGiftTokenFromHash } from './utils/giftUrlCodec';

const SAMPLE_PORTRAIT_URL = '/src/assets/images/sample_couple_portrait_1798094892727.jpg';
const STORAGE_KEY_LINE = 'giftiee_love_photo_closing_line';
const STORAGE_KEY_LEGACY_COLOUR = 'giftiee_love_photo_colour_mode';
const STORAGE_KEY_MOOD = 'giftiee_love_photo_mood';
const STORAGE_KEY_THEME = 'giftiee_love_photo_theme';

const ALL_DEFAULT_CLOSINGS = new Set(PHRASE_THEMES.map((t) => t.defaultClosingLine));

function loadInitialMood(): MoodId {
  try {
    const savedMood = localStorage.getItem(STORAGE_KEY_MOOD);
    if (savedMood && (MOOD_IDS as readonly string[]).includes(savedMood)) {
      return savedMood as MoodId;
    }
    // Migrate legacy boolean colourMode setting cleanly
    const legacy = localStorage.getItem(STORAGE_KEY_LEGACY_COLOUR);
    if (legacy === 'false') return 'gold';
    return 'colour';
  } catch {
    return 'colour';
  }
}

function loadInitialTheme(): ThemeId {
  try {
    const savedTheme = localStorage.getItem(STORAGE_KEY_THEME);
    if (savedTheme && (THEME_IDS as readonly string[]).includes(savedTheme)) {
      return savedTheme as ThemeId;
    }
    return 'love';
  } catch {
    return 'love';
  }
}

function getInitialQueryParams(): {
  autostart: boolean;
  line: string | null;
  giftId: string | null;
  hashGiftToken: string | null;
} {
  if (typeof window === 'undefined') {
    return { autostart: false, line: null, giftId: null, hashGiftToken: null };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    autostart: params.get('autostart') === '1',
    line: params.get('line'),
    giftId: params.get('gift'),
    hashGiftToken: extractGiftTokenFromHash(window.location.hash),
  };
}

interface SharedGiftState {
  imageDataUrl: string;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
}

export default function App() {
  const initialQuery = useRef(getInitialQueryParams());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportApiRef = useRef<LovePhotoExportApi | null>(null);
  const videoAbortRef = useRef<AbortController | null>(null);

  const [photoSrc, setPhotoSrc] = useState<string>(SAMPLE_PORTRAIT_URL);
  const [isCustomPhoto, setIsCustomPhoto] = useState(false);
  const [pendingCropUrl, setPendingCropUrl] = useState<string | null>(null);
  const [moodId, setMoodId] = useState<MoodId>(loadInitialMood);
  const [themeId, setThemeId] = useState<ThemeId>(loadInitialTheme);
  const [audioEnabled, setAudioEnabled] = useState(true);

  const activeTheme = getThemeById(themeId);

  const [closingWords, setClosingWords] = useState<string>(() => {
    if (initialQuery.current.line) return initialQuery.current.line;
    try {
      return localStorage.getItem(STORAGE_KEY_LINE) || getThemeById(loadInitialTheme()).defaultClosingLine;
    } catch {
      return getThemeById('love').defaultClosingLine;
    }
  });

  const [replayToken, setReplayToken] = useState(0);
  const [instantSettle, setInstantSettle] = useState(initialQuery.current.autostart);
  const [stats, setStats] = useState<{ words: number; languages: number }>({
    words: 0,
    languages: activeTheme.phrases.length,
  });

  const [showPreview, setShowPreview] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showTechStack, setShowTechStack] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [exportingMode, setExportingMode] = useState<ExportMode | null>(null);
  const [recordingVideo, setRecordingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);

  // Recipient view state when opened via a self-contained #g=... URL or legacy ?gift=<id>
  const [sharedGift, setSharedGift] = useState<SharedGiftState | null>(() => {
    const token = initialQuery.current.hashGiftToken;
    if (!token) return null;
    try {
      const decoded = decodeGiftPayload(token);
      return {
        imageDataUrl:
          decoded.isSample || !decoded.imageDataUrl ? SAMPLE_PORTRAIT_URL : decoded.imageDataUrl,
        closingWords: decoded.closingWords,
        moodId: decoded.moodId,
        themeId: decoded.themeId,
      };
    } catch {
      return null;
    }
  });
  const [loadingGift, setLoadingGift] = useState(
    Boolean(!initialQuery.current.hashGiftToken && initialQuery.current.giftId),
  );
  const [giftError, setGiftError] = useState<string | null>(() => {
    const token = initialQuery.current.hashGiftToken;
    if (!token) return null;
    try {
      decodeGiftPayload(token);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'This share link is invalid.';
    }
  });

  // React to #g=... hash changes so pasting another shared link in the same tab opens immediately
  useEffect(() => {
    const onHashChange = () => {
      const token = extractGiftTokenFromHash(window.location.hash);
      if (!token) return;
      try {
        const decoded = decodeGiftPayload(token);
        setGiftError(null);
        setLoadingGift(false);
        setSharedGift({
          imageDataUrl:
            decoded.isSample || !decoded.imageDataUrl ? SAMPLE_PORTRAIT_URL : decoded.imageDataUrl,
          closingWords: decoded.closingWords,
          moodId: decoded.moodId,
          themeId: decoded.themeId,
        });
      } catch (err) {
        setSharedGift(null);
        setLoadingGift(false);
        setGiftError(err instanceof Error ? err.message : 'This share link is invalid.');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Legacy fallback for older ?gift=<id> server-stored links
  useEffect(() => {
    if (initialQuery.current.hashGiftToken) return;
    const id = initialQuery.current.giftId;
    if (!id) return;
    let cancelled = false;
    setLoadingGift(true);
    setGiftError(null);

    fetch(`/api/gifts/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || typeof data.imageDataUrl !== 'string') {
          throw new Error(data.error || 'This gift link was not found.');
        }
        if (cancelled) return;
        setSharedGift({
          imageDataUrl: data.imageDataUrl,
          closingWords:
            typeof data.closingWords === 'string'
              ? data.closingWords
              : getThemeById('love').defaultClosingLine,
          moodId: data.colourMode === false ? 'gold' : 'colour',
          themeId: 'love',
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setGiftError(err instanceof Error ? err.message : 'Could not open this gift link.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingGift(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LINE, closingWords);
    } catch {
      // Ignore storage errors
    }
  }, [closingWords]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_MOOD, moodId);
    } catch {
      // Ignore storage errors
    }
  }, [moodId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_THEME, themeId);
    } catch {
      // Ignore storage errors
    }
  }, [themeId]);

  useEffect(() => {
    return () => {
      videoAbortRef.current?.abort();
      if (pendingCropUrl && pendingCropUrl.startsWith('blob:')) {
        URL.revokeObjectURL(pendingCropUrl);
      }
    };
  }, [pendingCropUrl]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const handleSelectTheme = useCallback(
    (nextThemeId: ThemeId) => {
      if (nextThemeId === themeId) return;
      const nextTheme = getThemeById(nextThemeId);
      setThemeId(nextThemeId);
      setClosingWords((prev) => {
        const trimmed = prev.trim();
        if (!trimmed || ALL_DEFAULT_CLOSINGS.has(trimmed)) {
          return nextTheme.defaultClosingLine;
        }
        return prev;
      });
      setInstantSettle(false);
      setReplayToken((t) => t + 1);
    },
    [themeId],
  );

  const handleToggleAudio = useCallback(() => {
    setAudioEnabled((prev) => !prev);
  }, []);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Please pick a JPG, PNG, or WebP photo.');
      return;
    }
    setPendingCropUrl(URL.createObjectURL(file));
  };

  const handleCropCancel = useCallback(() => {
    if (pendingCropUrl && pendingCropUrl.startsWith('blob:')) {
      URL.revokeObjectURL(pendingCropUrl);
    }
    setPendingCropUrl(null);
  }, [pendingCropUrl]);

  const handleCropConfirm = useCallback(
    (croppedDataUrl: string) => {
      if (pendingCropUrl && pendingCropUrl.startsWith('blob:')) {
        URL.revokeObjectURL(pendingCropUrl);
      }
      setPendingCropUrl(null);
      setInstantSettle(false);
      setPhotoSrc(croppedDataUrl);
      setIsCustomPhoto(true);
      setReplayToken((t) => t + 1);
      setUploadError(null);
    },
    [pendingCropUrl],
  );

  const handleReplay = useCallback(() => {
    setInstantSettle(false);
    setReplayToken((t) => t + 1);
  }, []);

  const handleUseSample = useCallback(() => {
    setInstantSettle(false);
    setPhotoSrc(SAMPLE_PORTRAIT_URL);
    setIsCustomPhoto(false);
    setReplayToken((t) => t + 1);
    setUploadError(null);
  }, []);

  const handleDownloadPng = useCallback(
    async (aspect: ExportAspect, mode: ExportMode) => {
      const api = exportApiRef.current;
      if (!api) {
        showToast('Still preparing image, please try again.');
        return;
      }
      setExportingMode(mode);
      try {
        const result = await api.exportImage({ aspect, mode });
        if (!result) {
          showToast('Could not export image. Please try again.');
          return;
        }
        const filename = buildExportFilename(aspect, mode);
        const objectUrl = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
        showToast(`Saved ${result.label} (${filename})`);
      } catch {
        showToast('Could not render 4K image. Please try again.');
      } finally {
        setExportingMode(null);
      }
    },
    [showToast],
  );

  const handleRecordVideo = useCallback(
    async (aspect: VideoAspect, includeAudio: boolean) => {
      const api = exportApiRef.current;
      if (!api) {
        setVideoError('Still preparing photo, please try again.');
        return;
      }

      videoAbortRef.current?.abort();
      const controller = new AbortController();
      videoAbortRef.current = controller;

      setVideoError(null);
      setVideoProgress(0);
      setRecordingVideo(true);

      try {
        const result = await api.exportVideo({
          aspect,
          includeAudio,
          signal: controller.signal,
          onProgress: (fraction) => setVideoProgress(fraction),
        });
        if (!result) return;
        const filename = buildVideoFilename(aspect, result.ext);
        const objectUrl = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 2500);
        showToast(`Saved ${result.label} video (${filename})`);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          showToast('Recording cancelled.');
        } else {
          setVideoError(err instanceof Error ? err.message : 'Could not record reveal video.');
        }
      } finally {
        if (videoAbortRef.current === controller) {
          videoAbortRef.current = null;
        }
        setRecordingVideo(false);
        setVideoProgress(0);
      }
    },
    [showToast],
  );

  const handleCancelVideo = useCallback(() => {
    videoAbortRef.current?.abort();
  }, []);

  const handleExportReady = useCallback((api: LovePhotoExportApi | null) => {
    exportApiRef.current = api;
  }, []);

  const handleStats = useCallback((next: { words: number; languages: number }) => {
    setStats(next);
  }, []);

  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  const effectiveClosing = closingWords.trim() || activeTheme.defaultClosingLine;

  return (
    <div className="lv-page">
      {/* Clean single-row top bar matching giftiee.in/love-photo */}
      <header className="lv-top">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            handleReplay();
          }}
          className="font-display shrink-0 whitespace-nowrap text-xl font-semibold tracking-tight text-[#fff6ea]"
        >
          Giftiee
        </a>

        <nav className="flex items-center gap-5 sm:gap-7" aria-label="Primary navigation">
          <button
            type="button"
            onClick={() => setShowTechStack(true)}
            className="font-display shrink-0 cursor-pointer whitespace-nowrap text-sm font-medium text-[#fff6ea]/85 underline decoration-[#fff6ea]/35 decoration-2 underline-offset-4 transition-colors hover:text-[#f3c07f] hover:decoration-[#f3c07f] sm:text-base"
          >
            Tech stack
          </button>
          <button
            type="button"
            onClick={() => setShowPreview(true)}
            className="font-display shrink-0 cursor-pointer whitespace-nowrap text-sm font-medium text-[#fff6ea] underline decoration-[#fff6ea]/40 decoration-2 underline-offset-4 transition-colors hover:text-[#f3c07f] hover:decoration-[#f3c07f] sm:text-base"
          >
            Full preview
          </button>
        </nav>
      </header>

      <main id="top">
        <div className="lv">
          {/* WebGL 2 instanced-quad interactive stage */}
          {!sharedGift && !loadingGift && !giftError ? (
            <LovePhotoStage
              imageSrc={photoSrc}
              altDescription={
                isCustomPhoto
                  ? `Your uploaded photo made of whole “${activeTheme.heroText}” words in ${stats.languages} languages.`
                  : `A sample portrait made of the words “${activeTheme.heroText}” in ${stats.languages} languages.`
              }
              endingText={effectiveClosing}
              moodId={moodId}
              themeId={themeId}
              audioEnabled={audioEnabled}
              onToggleAudio={handleToggleAudio}
              loop={!isCustomPhoto && !instantSettle}
              replayToken={replayToken}
              instantSettle={instantSettle}
              onExportReady={handleExportReady}
              onStats={handleStats}
            />
          ) : (
            <div className="lv-stage" aria-hidden="true" />
          )}

          {/* Side panel matching Giftiee aesthetic with compact Mood & Theme controls */}
          <section className="lv-panel" aria-live="polite">
            {!isCustomPhoto ? (
              <>
                <div>
                  <h1 className="font-display text-[1.75rem] font-semibold leading-tight text-[#fff6ea] sm:text-4xl [text-wrap:balance]">
                    Turn their photo into “{activeTheme.heroText}”
                  </h1>
                  <p className="mt-2 text-[0.95rem] leading-relaxed text-[#fff6ea]/78">
                    Thousands of words in {activeTheme.phrases.length} languages, until they become the person you cherish. Try it free, then share a link or save a 4K photo &amp; reel.
                  </p>
                </div>

                <div>
                  <label className="lv-btn !min-h-[3.15rem] w-full !text-lg sm:w-auto focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-[3px] focus-within:outline-[#fff6ea]">
                    <ImagePlus className="h-5 w-5 shrink-0" aria-hidden="true" />
                    Choose a photo
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleFileChange}
                      className="sr-only"
                    />
                  </label>

                  {uploadError && (
                    <p className="mt-2 text-sm text-[#f3c07f]" role="alert">
                      {uploadError}
                    </p>
                  )}
                </div>

                {/* Phrase theme selector */}
                <div>
                  <span className="lv-label text-xs uppercase tracking-wider text-[#fff6ea]/70">
                    Phrase theme
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Phrase theme">
                    {PHRASE_THEMES.map((t) => {
                      const active = t.id === themeId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSelectTheme(t.id)}
                          data-testid={`theme-btn-${t.id}`}
                          aria-pressed={active}
                          className={`min-h-[36px] cursor-pointer rounded-full px-3.5 font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-[0.82rem] ${
                            active
                              ? 'bg-[#f3c07f] text-[#2c1810]'
                              : 'bg-[#ffecd6]/10 text-[#fff6ea]/85 hover:bg-[#ffecd6]/18 hover:text-[#fff6ea]'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Colour mood selector */}
                <div>
                  <span className="lv-label text-xs uppercase tracking-wider text-[#fff6ea]/70">
                    Colour mood
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5" role="group" aria-label="Colour mood">
                    {COLOUR_MOODS.map((m) => {
                      const active = m.id === moodId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMoodId(m.id)}
                          data-testid={`mood-btn-${m.id}`}
                          aria-pressed={active}
                          className={`flex min-h-[38px] cursor-pointer items-center gap-2 rounded-full px-3 font-display text-xs font-medium whitespace-nowrap transition-colors sm:text-[0.82rem] ${
                            active
                              ? 'bg-[#f3c07f] text-[#2c1810]'
                              : 'bg-[#ffecd6]/10 text-[#fff6ea]/85 hover:bg-[#ffecd6]/18 hover:text-[#fff6ea]'
                          }`}
                        >
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-black/20"
                            style={{ background: m.swatch }}
                            aria-hidden="true"
                          />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#ffecd6]/10 pt-3.5 text-sm">
                  <button type="button" className="lv-link" onClick={handleReplay}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Play again
                  </button>
                  <button
                    type="button"
                    className="lv-link"
                    data-testid="open-share-btn"
                    onClick={() => setShowShare(true)}
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Save or share
                  </button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <h1 className="font-display text-[1.65rem] font-semibold leading-tight text-[#fff6ea] sm:text-3xl [text-wrap:balance]">
                    Their photo, made of “{activeTheme.heroText}”
                  </h1>
                  <p className="mt-1.5 text-xs text-[#fff6ea]/68 tabular-nums">
                    {stats.words.toLocaleString()} phrases
                    <span aria-hidden="true"> · </span>
                    {stats.languages} languages
                    <span aria-hidden="true"> · </span>
                    Private on device
                  </p>
                </div>

                {/* Phrase theme selector */}
                <div>
                  <span className="lv-label text-xs uppercase tracking-wider text-[#fff6ea]/70">
                    Phrase theme
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Phrase theme">
                    {PHRASE_THEMES.map((t) => {
                      const active = t.id === themeId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSelectTheme(t.id)}
                          data-testid={`theme-btn-${t.id}`}
                          aria-pressed={active}
                          className={`min-h-[34px] cursor-pointer rounded-full px-3 font-display text-xs font-medium whitespace-nowrap transition-colors ${
                            active
                              ? 'bg-[#f3c07f] text-[#2c1810]'
                              : 'bg-[#ffecd6]/10 text-[#fff6ea]/85 hover:bg-[#ffecd6]/18 hover:text-[#fff6ea]'
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Colour mood selector */}
                <div>
                  <span className="lv-label text-xs uppercase tracking-wider text-[#fff6ea]/70">
                    Colour mood
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5" role="group" aria-label="Colour mood">
                    {COLOUR_MOODS.map((m) => {
                      const active = m.id === moodId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setMoodId(m.id)}
                          data-testid={`mood-btn-${m.id}`}
                          aria-pressed={active}
                          className={`flex min-h-[36px] cursor-pointer items-center gap-2 rounded-full px-3 font-display text-xs font-medium whitespace-nowrap transition-colors ${
                            active
                              ? 'bg-[#f3c07f] text-[#2c1810]'
                              : 'bg-[#ffecd6]/10 text-[#fff6ea]/85 hover:bg-[#ffecd6]/18 hover:text-[#fff6ea]'
                          }`}
                        >
                          <span
                            className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/20"
                            style={{ background: m.swatch }}
                            aria-hidden="true"
                          />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="closing-words" className="lv-label text-sm">
                    Words at the end
                  </label>
                  <input
                    id="closing-words"
                    type="text"
                    maxLength={80}
                    value={closingWords}
                    onChange={(e) => setClosingWords(e.target.value)}
                    placeholder={activeTheme.defaultClosingLine}
                    className="lv-input"
                  />
                </div>

                <div className="grid gap-2">
                  <button
                    type="button"
                    className="lv-btn !min-h-[3rem] w-full"
                    data-testid="open-share-btn"
                    onClick={() => setShowShare(true)}
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    Save &amp; share link
                  </button>
                  <button
                    type="button"
                    className="lv-btn lv-btn-soft w-full"
                    onClick={() => setShowPreview(true)}
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    See it as they will
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="sr-only"
                  aria-label="Choose another photo"
                />

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#ffecd6]/10 pt-3 text-sm">
                  <button type="button" className="lv-link" onClick={triggerFilePicker}>
                    Change photo
                  </button>
                  <button type="button" className="lv-link" onClick={handleReplay}>
                    Play again
                  </button>
                  <button type="button" className="lv-link" onClick={handleUseSample}>
                    Use sample
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </main>

      {pendingCropUrl && (
        <CropModal
          imageUrl={pendingCropUrl}
          onCancel={handleCropCancel}
          onConfirm={handleCropConfirm}
        />
      )}

      {showPreview && (
        <GiftPreviewModal
          imageSrc={photoSrc}
          closingWords={effectiveClosing}
          moodId={moodId}
          themeId={themeId}
          audioEnabled={audioEnabled}
          onToggleAudio={handleToggleAudio}
          showWatermark={true}
          onClose={() => setShowPreview(false)}
        />
      )}

      {showShare && (
        <ShareModal
          imageSrc={photoSrc}
          isSample={!isCustomPhoto}
          closingWords={effectiveClosing}
          moodId={moodId}
          themeId={themeId}
          exportingMode={exportingMode}
          recordingVideo={recordingVideo}
          videoProgress={videoProgress}
          videoError={videoError}
          onDownloadPng={(aspect, mode) => {
            void handleDownloadPng(aspect, mode);
          }}
          onRecordVideo={(aspect, includeAudio) => {
            void handleRecordVideo(aspect, includeAudio);
          }}
          onCancelVideo={handleCancelVideo}
          onPreview={() => setShowPreview(true)}
          onMakeAnother={() => {
            setShowShare(false);
            triggerFilePicker();
          }}
          onClose={() => {
            if (!recordingVideo) {
              setVideoError(null);
              setShowShare(false);
            }
          }}
        />
      )}

      {showTechStack && <TechStackModal onClose={() => setShowTechStack(false)} />}

      {loadingGift && (
        <div className="lv-gift grid place-items-center bg-[#120b09] p-6 text-center">
          <p className="font-serif-poetic text-xl italic text-[#fff6ea]/90">
            Opening your gift…
          </p>
        </div>
      )}

      {!loadingGift && giftError && (
        <div className="lv-gift grid place-items-center bg-[#120b09] p-6 text-center">
          <div className="max-w-sm space-y-4">
            <h2 className="font-display text-2xl font-semibold text-[#fff6ea]">
              Gift link unavailable
            </h2>
            <p className="text-sm text-[#fff6ea]/75">{giftError}</p>
            <button
              type="button"
              className="lv-btn"
              onClick={() => {
                setGiftError(null);
                const url = new URL(window.location.href);
                url.searchParams.delete('gift');
                url.hash = '';
                window.history.replaceState({}, '', url.toString());
              }}
            >
              Make your own
            </button>
          </div>
        </div>
      )}

      {sharedGift && (
        <GiftPreviewModal
          imageSrc={sharedGift.imageDataUrl}
          closingWords={sharedGift.closingWords}
          moodId={sharedGift.moodId}
          themeId={sharedGift.themeId}
          audioEnabled={audioEnabled}
          onToggleAudio={handleToggleAudio}
          showWatermark={false}
          isSharedRecipient
          onClose={() => {
            setSharedGift(null);
            const url = new URL(window.location.href);
            url.searchParams.delete('gift');
            url.hash = '';
            window.history.replaceState({}, '', url.toString());
          }}
        />
      )}

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-[#261813]/95 px-5 py-2.5 font-display text-sm font-medium text-[#fff6ea] shadow-[0_0_0_1px_rgba(255,214,168,0.5),0_12px_32px_rgba(0,0,0,0.85)]"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
