/**
 * Self-contained URL-fragment codec for Giftiee Love Photo share links.
 * Packs mood, phrase theme, closing words, and a compact WebP/JPEG/PNG photo
 * directly inside `#g=<base64url>` so anyone with the link can view it with
 * zero database or server state.
 *
 * Binary layout (version 2 — current encoder):
 *   byte 0: flags
 *     bits 0..2 = version (2)
 *     bit  3    = isSample   (1 = built-in sample portrait, 0 = embedded image)
 *     bits 4..5 = mime code  (0 = webp, 1 = jpeg, 2 = png)
 *     bits 6..7 = mood code  (0 = colour, 1 = gold, 2 = rose, 3 = silver)
 *   byte 1: theme flags
 *     bits 0..2 = theme code (0 = love, 1 = thank, 2 = miss, 3 = birthday, 4 = bestfriend)
 *     bits 3..7 = reserved (0)
 *   bytes 2..3: uint16 BE length of UTF-8 closing words
 *   bytes 4..(4 + len - 1): UTF-8 closing words
 *   remaining bytes (when !isSample): raw image bytes (magic-byte verified on decode)
 *
 * Binary layout (version 1 — legacy decode-only backwards compatibility):
 *   byte 0: bits 0..2 = 1, bit 3 = colourMode, bit 4 = isSample, bits 5..6 = mime code
 *   bytes 1..2: uint16 BE length of UTF-8 closing words
 *   bytes 3..(3 + len - 1): UTF-8 closing words
 *   remaining bytes: raw image bytes
 */

import { MOOD_IDS, THEME_IDS, type MoodId, type ThemeId } from './lovePhrases';

export type SupportedImageMime = 'image/webp' | 'image/jpeg' | 'image/png';

export interface GiftUrlPayload {
  moodId: MoodId;
  themeId: ThemeId;
  isSample: boolean;
  closingWords: string;
  mime?: SupportedImageMime;
  imageBytes?: Uint8Array;
}

export interface DecodedGift {
  moodId: MoodId;
  themeId: ThemeId;
  colourMode: boolean;
  isSample: boolean;
  closingWords: string;
  imageDataUrl: string | null;
}

const FORMAT_VERSION_V1 = 1;
const FORMAT_VERSION_V2 = 2;

// Version 1 bit layout
const V1_FLAG_COLOUR = 0x08;
const V1_FLAG_SAMPLE = 0x10;
const V1_MIME_SHIFT = 5;
const V1_MIME_MASK = 0x03;

// Version 2 bit layout
const V2_FLAG_SAMPLE = 0x08;
const V2_MIME_SHIFT = 4;
const V2_MIME_MASK = 0x03;
const V2_MOOD_SHIFT = 6;
const V2_MOOD_MASK = 0x03;
const V2_THEME_MASK = 0x07;

const MAX_CLOSING_CHARS = 80;
const MAX_CLOSING_BYTES = 400;
const MAX_IMAGE_BYTES = 200 * 1024; // 200 KB decoded hard cap for safety
export const MAX_HASH_PAYLOAD_LENGTH = 300_000;
export const TARGET_URL_PAYLOAD_CHARS = 18_000;
const HASH_PREFIX = 'g=';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

const MIME_LIST: readonly SupportedImageMime[] = ['image/webp', 'image/jpeg', 'image/png'];

export function mimeFromBytes(bytes: Uint8Array): SupportedImageMime | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  if (!b64url || !BASE64URL_PATTERN.test(b64url)) {
    throw new Error('Invalid link encoding.');
  }
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return base64ToBytes(padded + '='.repeat(padLen));
}

function clampClosingWords(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'until it became you';
  return Array.from(trimmed).slice(0, MAX_CLOSING_CHARS).join('');
}

export function encodeGiftPayload(payload: GiftUrlPayload): string {
  const safeClosing = clampClosingWords(payload.closingWords);
  const textEncoder = new TextEncoder();
  let closingBytes = textEncoder.encode(safeClosing);
  if (closingBytes.length > MAX_CLOSING_BYTES) {
    closingBytes = closingBytes.subarray(0, MAX_CLOSING_BYTES);
  }

  let mimeCode = 0;
  let imgBytes: Uint8Array = new Uint8Array(0);
  if (!payload.isSample) {
    if (!payload.imageBytes || payload.imageBytes.length === 0) {
      throw new Error('Missing photo bytes.');
    }
    const detected = mimeFromBytes(payload.imageBytes);
    if (!detected) {
      throw new Error('Unsupported photo format.');
    }
    if (payload.imageBytes.length > MAX_IMAGE_BYTES) {
      throw new Error('Photo is too large to fit inside a link.');
    }
    mimeCode = MIME_LIST.indexOf(detected);
    if (mimeCode < 0) {
      throw new Error('Unsupported photo format.');
    }
    imgBytes = payload.imageBytes;
  }

  const moodCode = Math.max(0, MOOD_IDS.indexOf(payload.moodId));
  const themeCode = Math.max(0, THEME_IDS.indexOf(payload.themeId));

  const header0 =
    FORMAT_VERSION_V2 |
    (payload.isSample ? V2_FLAG_SAMPLE : 0) |
    ((mimeCode & V2_MIME_MASK) << V2_MIME_SHIFT) |
    ((moodCode & V2_MOOD_MASK) << V2_MOOD_SHIFT);
  const header1 = themeCode & V2_THEME_MASK;

  const packet = new Uint8Array(4 + closingBytes.length + imgBytes.length);
  packet[0] = header0;
  packet[1] = header1;
  packet[2] = (closingBytes.length >> 8) & 0xff;
  packet[3] = closingBytes.length & 0xff;
  packet.set(closingBytes, 4);
  if (imgBytes.length > 0) {
    packet.set(imgBytes, 4 + closingBytes.length);
  }
  return bytesToBase64Url(packet);
}

export function decodeGiftPayload(encoded: string): DecodedGift {
  const clean = encoded.trim();
  if (!clean || clean.length > MAX_HASH_PAYLOAD_LENGTH) {
    throw new Error('This share link is invalid or too large.');
  }

  const packet = base64UrlToBytes(clean);
  if (packet.length < 3) {
    throw new Error('This share link is incomplete.');
  }

  const header0 = packet[0];
  const version = header0 & 0x07;

  let moodId: MoodId;
  let themeId: ThemeId;
  let isSample: boolean;
  let mimeCode: number;
  let offset: number;
  let closingLen: number;

  if (version === FORMAT_VERSION_V1) {
    const legacyColour = (header0 & V1_FLAG_COLOUR) !== 0;
    moodId = legacyColour ? 'colour' : 'gold';
    themeId = 'love';
    isSample = (header0 & V1_FLAG_SAMPLE) !== 0;
    mimeCode = (header0 >> V1_MIME_SHIFT) & V1_MIME_MASK;
    closingLen = (packet[1] << 8) | packet[2];
    offset = 3;
  } else if (version === FORMAT_VERSION_V2) {
    if (packet.length < 4) {
      throw new Error('This share link is incomplete.');
    }
    const header1 = packet[1];
    isSample = (header0 & V2_FLAG_SAMPLE) !== 0;
    mimeCode = (header0 >> V2_MIME_SHIFT) & V2_MIME_MASK;
    const moodCode = (header0 >> V2_MOOD_SHIFT) & V2_MOOD_MASK;
    const themeCode = header1 & V2_THEME_MASK;

    moodId = MOOD_IDS[moodCode] ?? 'colour';
    if (themeCode >= THEME_IDS.length) {
      throw new Error('This share link uses an unknown phrase theme.');
    }
    themeId = THEME_IDS[themeCode];
    closingLen = (packet[2] << 8) | packet[3];
    offset = 4;
  } else {
    throw new Error('This share link uses an unsupported version.');
  }

  if (closingLen > MAX_CLOSING_BYTES || offset + closingLen > packet.length) {
    throw new Error('This share link is corrupted.');
  }

  const closingRaw = new TextDecoder('utf-8', { fatal: false }).decode(
    packet.subarray(offset, offset + closingLen),
  );
  const closingWords = clampClosingWords(closingRaw);
  const colourMode = moodId === 'colour';

  if (isSample) {
    return { moodId, themeId, colourMode, isSample: true, closingWords, imageDataUrl: null };
  }

  const imgBytes = packet.subarray(offset + closingLen);
  if (imgBytes.length === 0 || imgBytes.length > MAX_IMAGE_BYTES) {
    throw new Error('This share link is missing photo data.');
  }

  const declaredMime = MIME_LIST[mimeCode];
  const detectedMime = mimeFromBytes(imgBytes);
  if (!declaredMime || !detectedMime || declaredMime !== detectedMime) {
    throw new Error('The photo inside this link is invalid or corrupted.');
  }

  const imageDataUrl = `data:${detectedMime};base64,${bytesToBase64(imgBytes)}`;
  return { moodId, themeId, colourMode, isSample: false, closingWords, imageDataUrl };
}

export function extractGiftTokenFromHash(hash: string): string | null {
  if (!hash) return null;
  const stripped = hash.startsWith('#') ? hash.slice(1) : hash;
  if (stripped.startsWith(HASH_PREFIX)) {
    const token = stripped.slice(HASH_PREFIX.length);
    return token.length > 0 ? token : null;
  }
  const params = new URLSearchParams(stripped);
  const val = params.get('g');
  return val && val.length > 0 ? val : null;
}

export function buildGiftShareUrl(baseUrl: string, token: string): string {
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = `${HASH_PREFIX}${token}`;
  return url.toString();
}

/**
 * Browser helper: compress any image source into compact WebP (with JPEG fallback)
 * bytes so the complete photo + animation settings fit directly inside the share URL.
 */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return new Uint8Array(0);
  return base64ToBytes(dataUrl.slice(commaIdx + 1));
}

function drawCoverToCanvas(img: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  const natW = Math.max(1, img.naturalWidth);
  const natH = Math.max(1, img.naturalHeight);
  const srcAspect = natW / natH;
  const dstAspect = width / height;
  let dw = width;
  let dh = height;
  let dx = 0;
  let dy = 0;
  if (srcAspect > dstAspect) {
    dh = height;
    dw = height * srcAspect;
    dx = (width - dw) / 2;
  } else {
    dw = width;
    dh = width / srcAspect;
    dy = (height - dh) / 2;
  }
  ctx.fillStyle = '#120b09';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, dx, dy, dw, dh);
  return canvas;
}

export async function encodeImageGiftUrl(options: {
  imageSrc: string;
  isSample: boolean;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
  baseUrl: string;
}): Promise<{ url: string; charCount: number }> {
  if (options.isSample) {
    const token = encodeGiftPayload({
      moodId: options.moodId,
      themeId: options.themeId,
      isSample: true,
      closingWords: options.closingWords,
    });
    const url = buildGiftShareUrl(options.baseUrl, token);
    return { url, charCount: url.length };
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not read photo.'));
    img.src = options.imageSrc;
  });

  // Step down resolution & quality until the full self-contained URL stays compact
  const presets: ReadonlyArray<[number, number, number]> = [
    [360, 450, 0.72],
    [320, 400, 0.64],
    [280, 350, 0.56],
    [240, 300, 0.5],
    [200, 250, 0.44],
    [168, 210, 0.38],
  ];

  let smallestToken = '';
  for (const [w, h, q] of presets) {
    const canvas = drawCoverToCanvas(img, w, h);
    let bestBytes: Uint8Array | null = null;
    let bestMime: SupportedImageMime = 'image/jpeg';

    const webpUrl = canvas.toDataURL('image/webp', q);
    if (webpUrl.startsWith('data:image/webp;base64,')) {
      bestBytes = dataUrlToBytes(webpUrl);
      bestMime = 'image/webp';
    }
    const jpegUrl = canvas.toDataURL('image/jpeg', q);
    if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
      const jpegBytes = dataUrlToBytes(jpegUrl);
      if (!bestBytes || jpegBytes.length < bestBytes.length) {
        bestBytes = jpegBytes;
        bestMime = 'image/jpeg';
      }
    }

    if (!bestBytes || bestBytes.length === 0 || bestBytes.length > MAX_IMAGE_BYTES) {
      continue;
    }

    const token = encodeGiftPayload({
      moodId: options.moodId,
      themeId: options.themeId,
      isSample: false,
      closingWords: options.closingWords,
      mime: bestMime,
      imageBytes: bestBytes,
    });

    if (!smallestToken || token.length < smallestToken.length) {
      smallestToken = token;
    }

    if (token.length <= TARGET_URL_PAYLOAD_CHARS) {
      const url = buildGiftShareUrl(options.baseUrl, token);
      return { url, charCount: url.length };
    }
  }

  if (!smallestToken) {
    throw new Error('This photo is too detailed to fit inside a single link.');
  }

  const url = buildGiftShareUrl(options.baseUrl, smallestToken);
  return { url, charCount: url.length };
}
