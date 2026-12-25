import { MOOD_IDS, THEME_IDS, type MoodId, type ThemeId } from './lovePhrases';

// Synchronized verbatim with firebase-blueprint.json and firestore.rules
export const GIFT_ID_PATTERN = /^[a-zA-Z0-9_\-]{8,24}$/;
export const GIFT_IMAGE_DATA_URL_PATTERN = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
export const MAX_GIFT_IMAGE_DATA_URL_CHARS = 700_000;
export const MIN_GIFT_IMAGE_DATA_URL_CHARS = 24;
export const MAX_CLOSING_CHARS = 80;
export const GIFT_TTL_DAYS = 30;
export const GIFT_TTL_MS = GIFT_TTL_DAYS * 24 * 60 * 60 * 1000;

/**
 * High-quality 4:5 portrait compression presets ordered sharpest -> smallest.
 * Stops at the sharpest preset whose encoded data URL fits safely under 700 KB
 * (leaving generous headroom below Firestore's 1 MiB document size cap).
 */
export const HIGH_QUALITY_SHARE_PRESETS: ReadonlyArray<readonly [number, number, number]> = [
  [1080, 1350, 0.84],
  [1080, 1350, 0.76],
  [960, 1200, 0.78],
  [960, 1200, 0.68],
  [840, 1050, 0.74],
  [720, 900, 0.7],
  [640, 800, 0.64],
];

export function isValidGiftId(id: string): boolean {
  return typeof id === 'string' && GIFT_ID_PATTERN.test(id);
}

export function clampClosingWords(text: string, fallback = 'until it became you'): string {
  const trimmed = text.trim();
  const source = trimmed.length > 0 ? trimmed : fallback;
  return Array.from(source).slice(0, MAX_CLOSING_CHARS).join('');
}

export function generateGiftId(byteLength = 9): string {
  const safeBytes = Math.max(6, Math.min(18, Math.floor(byteLength)));
  const bytes = new Uint8Array(safeBytes);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Secure random generator is unavailable.');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildShortShareUrl(baseUrl: string, giftId: string): string {
  if (!isValidGiftId(giftId)) {
    throw new Error('Invalid gift link identifier.');
  }
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set('gift', giftId);
  return url.toString();
}

export function isGiftExpired(expiresAtMs: number, nowMs: number = Date.now()): boolean {
  return !Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs;
}

export function formatExpiryDate(expiresAt: Date): string {
  return expiresAt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface OutgoingGiftPayload {
  isSample: boolean;
  imageDataUrl: string;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
}

export function validateOutgoingGiftPayload(payload: OutgoingGiftPayload): OutgoingGiftPayload {
  const safeClosing = clampClosingWords(payload.closingWords);
  if (safeClosing.length < 1 || safeClosing.length > MAX_CLOSING_CHARS) {
    throw new Error('Closing words must be between 1 and 80 characters.');
  }

  if (!MOOD_IDS.includes(payload.moodId)) {
    throw new Error('Invalid colour mood selected.');
  }

  if (!THEME_IDS.includes(payload.themeId)) {
    throw new Error('Invalid phrase theme selected.');
  }

  if (payload.isSample) {
    return {
      isSample: true,
      imageDataUrl: '',
      closingWords: safeClosing,
      moodId: payload.moodId,
      themeId: payload.themeId,
    };
  }

  const img = payload.imageDataUrl.trim();
  if (
    img.length < MIN_GIFT_IMAGE_DATA_URL_CHARS ||
    img.length > MAX_GIFT_IMAGE_DATA_URL_CHARS ||
    !GIFT_IMAGE_DATA_URL_PATTERN.test(img)
  ) {
    throw new Error('Photo could not be prepared within the cloud size limit.');
  }

  return {
    isSample: false,
    imageDataUrl: img,
    closingWords: safeClosing,
    moodId: payload.moodId,
    themeId: payload.themeId,
  };
}
