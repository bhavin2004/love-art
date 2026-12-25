import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildShortShareUrl,
  clampClosingWords,
  generateGiftId,
  GIFT_TTL_DAYS,
  HIGH_QUALITY_SHARE_PRESETS,
  isGiftExpired,
  isValidGiftId,
  MAX_CLOSING_CHARS,
  MAX_GIFT_IMAGE_DATA_URL_CHARS,
  validateOutgoingGiftPayload,
} from './giftShareLogic';

test('generateGiftId produces short URL-safe random IDs matching Firestore rule regex', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const id = generateGiftId();
    assert.equal(id.length, 12);
    assert.equal(isValidGiftId(id), true);
    ids.add(id);
  }
  assert.equal(ids.size, 20);
});

test('isValidGiftId rejects empty, oversized, and poisoned IDs', () => {
  assert.equal(isValidGiftId(''), false);
  assert.equal(isValidGiftId('short'), false);
  assert.equal(isValidGiftId('a'.repeat(25)), false);
  assert.equal(isValidGiftId('../badid123'), false);
  assert.equal(isValidGiftId('bad id with!'), false);
  assert.equal(isValidGiftId('k8P2mX9qR4vT'), true);
});

test('buildShortShareUrl strips old search/hash and builds a compact ?gift=<id> URL', () => {
  const url = buildShortShareUrl('https://example.com/love/?foo=bar#g=HUGE_OLD_TOKEN', 'k8P2mX9qR4vT');
  assert.equal(url, 'https://example.com/love/?gift=k8P2mX9qR4vT');
  assert.ok(url.length < 60);
});

test('30-day expiry helper identifies active vs expired gifts accurately', () => {
  assert.equal(GIFT_TTL_DAYS, 30);
  const now = 1_700_000_000_000;
  assert.equal(isGiftExpired(now + 10_000, now), false);
  assert.equal(isGiftExpired(now, now), true);
  assert.equal(isGiftExpired(now - 10_000, now), true);
});

test('validateOutgoingGiftPayload accepts valid sample and custom photo payloads without sign-in', () => {
  const sample = validateOutgoingGiftPayload({
    isSample: true,
    imageDataUrl: 'ignored-for-sample',
    closingWords: '  always yours  ',
    moodId: 'rose',
    themeId: 'bestfriend',
  });
  assert.equal(sample.imageDataUrl, '');
  assert.equal(sample.closingWords, 'always yours');

  const custom = validateOutgoingGiftPayload({
    isSample: false,
    imageDataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    closingWords: 'x'.repeat(120),
    moodId: 'gold',
    themeId: 'birthday',
  });
  assert.equal(custom.closingWords.length, MAX_CLOSING_CHARS);
});

test('validateOutgoingGiftPayload rejects SVG injection and oversized images', () => {
  assert.throws(() =>
    validateOutgoingGiftPayload({
      isSample: false,
      imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      closingWords: 'hello',
      moodId: 'colour',
      themeId: 'love',
    }),
  );

  assert.throws(() =>
    validateOutgoingGiftPayload({
      isSample: false,
      imageDataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_GIFT_IMAGE_DATA_URL_CHARS),
      closingWords: 'hello',
      moodId: 'colour',
      themeId: 'love',
    }),
  );
});

test('clampClosingWords preserves fallback and trims cleanly', () => {
  assert.equal(clampClosingWords('   '), 'until it became you');
  assert.equal(clampClosingWords('  hi there  '), 'hi there');
});

test('high-quality presets start at 1080x1350 and step down smoothly', () => {
  assert.equal(HIGH_QUALITY_SHARE_PRESETS[0][0], 1080);
  assert.equal(HIGH_QUALITY_SHARE_PRESETS[0][1], 1350);
  assert.ok(HIGH_QUALITY_SHARE_PRESETS.length >= 4);
});
