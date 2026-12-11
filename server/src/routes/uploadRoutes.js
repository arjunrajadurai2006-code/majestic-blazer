import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { authenticate, authorize } from '../middleware/auth.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { saveMedia, getMediaByFilename } from '../models/mediaModel.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, '../../uploads');

const ALLOWED_EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const fileFilter = (req, file, cb) => {
  if (ALLOWED_EXT_BY_MIME[file.mimetype]) {
    cb(null, true);
  } else {
    cb(new AppError('Invalid image format. Only JPEG, PNG and WebP are allowed.', 400), false);
  }
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
  fileFilter,
});

const router = Router();

router.post(
  '/',
  authenticate,
  authorize('admin'),
  (req, res, next) => {
    upload.single('image')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError('Image exceeds 5MB size limit.', 400));
        }
        return next(err instanceof AppError ? err : new AppError(err.message || 'Image upload failed', 400));
      }
      return next();
    });
  },
  asyncHandler(async (req, res) => {
    if (!req.file || !req.file.buffer?.length) {
      throw new AppError('No image file uploaded', 400);
    }

    const rawExt = path.extname(req.file.originalname || '').toLowerCase();
    const ext = ['.jpg', '.jpeg', '.png', '.webp'].includes(rawExt)
      ? rawExt
      : (ALLOWED_EXT_BY_MIME[req.file.mimetype] || '.jpg');
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const filename = `blazer-${unique}${ext}`;

    await saveMedia({
      filename,
      mimetype: req.file.mimetype,
      size: req.file.size,
      data: req.file.buffer,
    });

    const publicUrl = `/api/upload/file/${filename}`;
    res.status(201).json({
      success: true,
      data: {
        url: publicUrl,
        filename,
        size: req.file.size,
        mimetype: req.file.mimetype,
      },
    });
  })
);

router.get(
  '/file/:filename',
  asyncHandler(async (req, res) => {
    const filename = path.basename(req.params.filename || '');
    if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
      throw new AppError('Invalid media filename', 400);
    }

    const media = await getMediaByFilename(filename);
    if (media) {
      res.setHeader('Content-Type', media.mimetype);
      res.setHeader('Content-Length', media.size);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.send(media.data);
    }

    // Backward-compatible fallback to local disk if present
    const diskPath = path.join(uploadsDir, filename);
    if (fs.existsSync(diskPath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.sendFile(diskPath);
    }

    throw new AppError('Image not found', 404);
  })
);

export default router;

