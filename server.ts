import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const GIFTS_DIR = path.resolve(ROOT_DIR, '.gifts-data');
const GIFT_ID_PATTERN = /^[A-Za-z0-9_-]{8,24}$/;
const DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_STORED_GIFTS = 200;

interface StoredGift {
  id: string;
  imageDataUrl: string;
  closingWords: string;
  colourMode: boolean;
  createdAt: string;
}

const memoryCache = new Map<string, StoredGift>();

async function ensureGiftsDir(): Promise<void> {
  await fs.mkdir(GIFTS_DIR, { recursive: true });
}

function resolveGiftPath(id: string): string | null {
  if (!GIFT_ID_PATTERN.test(id)) return null;
  const resolved = path.resolve(GIFTS_DIR, `${id}.json`);
  if (!resolved.startsWith(GIFTS_DIR + path.sep)) return null;
  return resolved;
}

async function pruneOldGifts(): Promise<void> {
  try {
    const entries = await fs.readdir(GIFTS_DIR);
    if (entries.length <= MAX_STORED_GIFTS) return;
    const stats = await Promise.all(
      entries
        .filter((f) => f.endsWith('.json'))
        .map(async (file) => {
          const full = path.join(GIFTS_DIR, file);
          const s = await fs.stat(full);
          return { full, file, mtimeMs: s.mtimeMs };
        }),
    );
    stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of stats.slice(MAX_STORED_GIFTS)) {
      await fs.unlink(item.full).catch(() => {});
      memoryCache.delete(item.file.replace(/\.json$/, ''));
    }
  } catch {
    // Non-fatal cleanup error
  }
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  await ensureGiftsDir();

  // Save a created Love Photo gift and return a short shareable ID
  app.post('/api/gifts', async (req, res) => {
    try {
      const { imageDataUrl, closingWords, colourMode } = req.body ?? {};

      if (typeof imageDataUrl !== 'string') {
        res.status(400).json({ error: 'Missing photo data.' });
        return;
      }

      const match = DATA_URL_PATTERN.exec(imageDataUrl.trim());
      if (!match) {
        res.status(400).json({ error: 'Photo must be a valid JPG, PNG, or WebP image.' });
        return;
      }

      const estimatedBytes = Math.ceil((match[2].length * 3) / 4);
      if (estimatedBytes > MAX_IMAGE_BYTES) {
        res.status(413).json({ error: 'Photo is too large to share. Please pick a smaller image.' });
        return;
      }

      if (typeof colourMode !== 'boolean') {
        res.status(400).json({ error: 'Invalid tone setting.' });
        return;
      }

      const safeClosingWords =
        typeof closingWords === 'string' && closingWords.trim().length > 0
          ? closingWords.trim().slice(0, 80)
          : 'until it became you';

      const id = crypto.randomBytes(9).toString('base64url');
      const filePath = resolveGiftPath(id);
      if (!filePath) {
        res.status(500).json({ error: 'Could not generate share link.' });
        return;
      }

      const gift: StoredGift = {
        id,
        imageDataUrl: imageDataUrl.trim(),
        closingWords: safeClosingWords,
        colourMode,
        createdAt: new Date().toISOString(),
      };

      await ensureGiftsDir();
      await fs.writeFile(filePath, JSON.stringify(gift), 'utf8');
      memoryCache.set(id, gift);
      void pruneOldGifts();

      res.status(201).json({
        id: gift.id,
        closingWords: gift.closingWords,
        colourMode: gift.colourMode,
        createdAt: gift.createdAt,
      });
    } catch {
      res.status(500).json({ error: 'Could not save your share link. Please try again.' });
    }
  });

  // Load a shared Love Photo gift by ID (exact photo, closing words, tone)
  app.get('/api/gifts/:id', async (req, res) => {
    const id = String(req.params.id ?? '');
    const filePath = resolveGiftPath(id);
    if (!filePath) {
      res.status(400).json({ error: 'Invalid gift link.' });
      return;
    }

    const cached = memoryCache.get(id);
    if (cached) {
      res.json(cached);
      return;
    }

    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredGift;
      if (!parsed || typeof parsed.imageDataUrl !== 'string') {
        res.status(404).json({ error: 'Gift not found.' });
        return;
      }
      memoryCache.set(id, parsed);
      res.json(parsed);
    } catch {
      res.status(404).json({ error: 'This gift link was not found or has expired.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Giftiee Love Photo server running on http://localhost:${PORT}`);
  });
}

void createApp();
