import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGiftShareUrl,
  bytesToBase64Url,
  decodeGiftPayload,
  encodeGiftPayload,
  extractGiftTokenFromHash,
  mimeFromBytes,
} from './giftUrlCodec';
import { MOOD_IDS, THEME_IDS } from './lovePhrases';

const FAKE_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03,
]);

const FAKE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
]);

test('sample gift v2 round-trips all 4 colour moods and all 5 phrase themes', () => {
  for (const moodId of MOOD_IDS) {
    for (const themeId of THEME_IDS) {
      const token = encodeGiftPayload({
        moodId,
        themeId,
        isSample: true,
        closingWords: 'Always yours',
      });
      assert.ok(token.length < 44, `Expected compact v2 token, got ${token.length}`);

      const url = buildGiftShareUrl('https://example.com/?old=1', token);
      assert.equal(url, `https://example.com/#g=${token}`);
      assert.equal(extractGiftTokenFromHash(new URL(url).hash), token);

      const decoded = decodeGiftPayload(token);
      assert.equal(decoded.isSample, true);
      assert.equal(decoded.moodId, moodId);
      assert.equal(decoded.themeId, themeId);
      assert.equal(decoded.colourMode, moodId === 'colour');
      assert.equal(decoded.closingWords, 'Always yours');
      assert.equal(decoded.imageDataUrl, null);
    }
  }
});

test('embedded JPEG and WebP v2 payloads round-trip cleanly with Unicode closing line', () => {
  const closing = 'तुम ही मेरी दुनिया हो ✨';
  const jpegToken = encodeGiftPayload({
    moodId: 'rose',
    themeId: 'birthday',
    isSample: false,
    closingWords: closing,
    mime: 'image/jpeg',
    imageBytes: FAKE_JPEG,
  });
  const decodedJpeg = decodeGiftPayload(jpegToken);
  assert.equal(decodedJpeg.isSample, false);
  assert.equal(decodedJpeg.moodId, 'rose');
  assert.equal(decodedJpeg.themeId, 'birthday');
  assert.equal(decodedJpeg.colourMode, false);
  assert.equal(decodedJpeg.closingWords, closing);
  assert.ok(decodedJpeg.imageDataUrl?.startsWith('data:image/jpeg;base64,'));

  const webpToken = encodeGiftPayload({
    moodId: 'silver',
    themeId: 'bestfriend',
    isSample: false,
    closingWords: 'Forever grateful',
    mime: 'image/webp',
    imageBytes: FAKE_WEBP,
  });
  const decodedWebp = decodeGiftPayload(webpToken);
  assert.equal(decodedWebp.moodId, 'silver');
  assert.equal(decodedWebp.themeId, 'bestfriend');
  assert.equal(decodedWebp.colourMode, false);
  assert.ok(decodedWebp.imageDataUrl?.startsWith('data:image/webp;base64,'));
});

test('legacy version 1 links decode accurately as colour/gold with love theme', () => {
  const textBytes = new TextEncoder().encode('Classic link');

  // v1 colour sample: version=1 | FLAG_COLOUR(0x08) | FLAG_SAMPLE(0x10) = 0x19
  const v1Colour = new Uint8Array(3 + textBytes.length);
  v1Colour[0] = 0x01 | 0x08 | 0x10;
  v1Colour[1] = 0;
  v1Colour[2] = textBytes.length;
  v1Colour.set(textBytes, 3);
  const decodedColour = decodeGiftPayload(bytesToBase64Url(v1Colour));
  assert.equal(decodedColour.moodId, 'colour');
  assert.equal(decodedColour.colourMode, true);
  assert.equal(decodedColour.themeId, 'love');
  assert.equal(decodedColour.isSample, true);
  assert.equal(decodedColour.closingWords, 'Classic link');

  // v1 warm gold jpeg: version=1 | mime=1 (jpeg << 5 = 0x20) = 0x21
  const v1Gold = new Uint8Array(3 + textBytes.length + FAKE_JPEG.length);
  v1Gold[0] = 0x01 | (1 << 5);
  v1Gold[1] = 0;
  v1Gold[2] = textBytes.length;
  v1Gold.set(textBytes, 3);
  v1Gold.set(FAKE_JPEG, 3 + textBytes.length);
  const decodedGold = decodeGiftPayload(bytesToBase64Url(v1Gold));
  assert.equal(decodedGold.moodId, 'gold');
  assert.equal(decodedGold.colourMode, false);
  assert.equal(decodedGold.themeId, 'love');
  assert.equal(decodedGold.isSample, false);
  assert.ok(decodedGold.imageDataUrl?.startsWith('data:image/jpeg;base64,'));
});

test('rejects invalid formats, unknown theme codes, SVG masquerading, and corrupted hashes', () => {
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(mimeFromBytes(svgBytes), null);
  assert.throws(() =>
    encodeGiftPayload({
      moodId: 'colour',
      themeId: 'love',
      isSample: false,
      closingWords: 'test',
      imageBytes: svgBytes,
    }),
  );

  // v2 packet with out-of-range theme code (7)
  const badThemePacket = new Uint8Array([0x02 | 0x08, 0x07, 0x00, 0x00]);
  assert.throws(() => decodeGiftPayload(bytesToBase64Url(badThemePacket)));

  assert.throws(() => decodeGiftPayload(''));
  assert.throws(() => decodeGiftPayload('not!valid!base64'));
  assert.throws(() => decodeGiftPayload('AAAA'));
  assert.equal(extractGiftTokenFromHash(''), null);
  assert.equal(extractGiftTokenFromHash('#other=1'), null);
});
