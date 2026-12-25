import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { db, formatFriendlyFirestoreError, handleFirestoreError, OperationType } from '../firebase';
import {
  buildShortShareUrl,
  generateGiftId,
  GIFT_IMAGE_DATA_URL_PATTERN,
  GIFT_TTL_MS,
  HIGH_QUALITY_SHARE_PRESETS,
  isGiftExpired,
  isValidGiftId,
  MAX_GIFT_IMAGE_DATA_URL_CHARS,
  validateOutgoingGiftPayload,
} from './giftShareLogic';
import { MOOD_IDS, THEME_IDS, type MoodId, type ThemeId } from './lovePhrases';

const GIFTS_COLLECTION = 'gifts';

export interface CreatedShortGift {
  id: string;
  url: string;
  expiresAt: Date;
}

export interface LoadedShortGift {
  id: string;
  isSample: boolean;
  imageDataUrl: string | null;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
  expiresAt: Date;
}

function drawCoverToCanvas(img: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not prepare photo canvas.');
  }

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

/**
 * Compress a photo at crisp high resolution (up to 1080×1350 WebP, JPEG fallback)
 * while staying safely under Firestore's 1 MiB document size cap (<= 700 KB data URL).
 */
export async function compressPhotoForGift(imageSrc: string): Promise<string> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not read your photo.'));
    img.src = imageSrc;
  });

  for (const [w, h, q] of HIGH_QUALITY_SHARE_PRESETS) {
    const canvas = drawCoverToCanvas(img, w, h);
    let candidate = '';

    const webpUrl = canvas.toDataURL('image/webp', q);
    if (webpUrl.startsWith('data:image/webp;base64,')) {
      candidate = webpUrl;
    }

    const jpegUrl = canvas.toDataURL('image/jpeg', q);
    if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
      if (!candidate || jpegUrl.length < candidate.length) {
        candidate = jpegUrl;
      }
    }

    if (
      candidate &&
      candidate.length <= MAX_GIFT_IMAGE_DATA_URL_CHARS &&
      GIFT_IMAGE_DATA_URL_PATTERN.test(candidate)
    ) {
      return candidate;
    }
  }

  throw new Error('This photo is too detailed to save in a share link. Please try a slightly simpler image.');
}

export async function createShortGiftLink(options: {
  imageSrc: string;
  isSample: boolean;
  closingWords: string;
  moodId: MoodId;
  themeId: ThemeId;
  baseUrl: string;
}): Promise<CreatedShortGift> {
  const imageDataUrl = options.isSample ? '' : await compressPhotoForGift(options.imageSrc);
  const validated = validateOutgoingGiftPayload({
    isSample: options.isSample,
    imageDataUrl,
    closingWords: options.closingWords,
    moodId: options.moodId,
    themeId: options.themeId,
  });

  const giftId = generateGiftId(9);
  const expiresAtDate = new Date(Date.now() + GIFT_TTL_MS);
  const docPath = `${GIFTS_COLLECTION}/${giftId}`;

  try {
    await setDoc(doc(db, GIFTS_COLLECTION, giftId), {
      isSample: validated.isSample,
      imageDataUrl: validated.imageDataUrl,
      closingWords: validated.closingWords,
      moodId: validated.moodId,
      themeId: validated.themeId,
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromDate(expiresAtDate),
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    } catch (wrapped) {
      throw new Error(
        formatFriendlyFirestoreError(
          wrapped,
          'Could not create your short link. Please try again.',
        ),
      );
    }
  }

  return {
    id: giftId,
    url: buildShortShareUrl(options.baseUrl, giftId),
    expiresAt: expiresAtDate,
  };
}

export async function loadShortGiftById(giftId: string): Promise<LoadedShortGift> {
  if (!isValidGiftId(giftId)) {
    throw new Error('This gift link is invalid.');
  }

  const docPath = `${GIFTS_COLLECTION}/${giftId}`;
  let snap;
  try {
    snap = await getDoc(doc(db, GIFTS_COLLECTION, giftId));
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, docPath);
    } catch (wrapped) {
      throw new Error(
        formatFriendlyFirestoreError(
          wrapped,
          'This gift link has expired or is no longer available.',
        ),
      );
    }
  }

  if (!snap.exists()) {
    throw new Error('This gift link has expired or is no longer available.');
  }

  const data = snap.data();
  const expiresTs = data?.expiresAt;
  const expiresAtDate = expiresTs instanceof Timestamp ? expiresTs.toDate() : new Date(0);

  if (isGiftExpired(expiresAtDate.getTime())) {
    throw new Error('This gift link has expired after 30 days.');
  }

  const isSample = data?.isSample === true;
  const rawImage = typeof data?.imageDataUrl === 'string' ? data.imageDataUrl : '';
  if (!isSample && (!rawImage || !GIFT_IMAGE_DATA_URL_PATTERN.test(rawImage))) {
    throw new Error('This gift link is missing valid photo data.');
  }

  const moodId: MoodId = MOOD_IDS.includes(data?.moodId) ? data.moodId : 'colour';
  const themeId: ThemeId = THEME_IDS.includes(data?.themeId) ? data.themeId : 'love';
  const closingWords =
    typeof data?.closingWords === 'string' && data.closingWords.trim().length > 0
      ? data.closingWords.trim()
      : 'until it became you';

  return {
    id: giftId,
    isSample,
    imageDataUrl: isSample ? null : rawImage,
    closingWords,
    moodId,
    themeId,
    expiresAt: expiresAtDate,
  };
}
