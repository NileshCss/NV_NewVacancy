'use strict';
const multer = require('multer');
const path   = require('path');

const MAX_MB = parseInt(process.env.MAX_FILE_SIZE_MB || '5', 10);

const ALLOWED_TYPES = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/msword': '.doc',
  'text/plain': '.txt',
};

const ALLOWED_EXTS = ['.pdf', '.docx', '.doc', '.txt'];

/**
 * File filter — validates type and extension
 */
function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname).toLowerCase();
  const typeOk = Boolean(ALLOWED_TYPES[file.mimetype]);
  const extOk  = ALLOWED_EXTS.includes(ext);

  if (typeOk && extOk) {
    cb(null, true);
  } else {
    cb(new Error(
      `Invalid file type: ${ext || file.mimetype}. ` +
      'Allowed: .pdf, .docx, .doc, .txt'
    ));
  }
}

/**
 * Magic-byte verification for uploaded resume buffers.
 */
function hasValidMagicBytes(buffer, ext) {
  if (!buffer || buffer.length < 4) return false;
  if (ext === '.pdf') {
    return buffer.slice(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === '.docx') {
    // ZIP archive header: PK\x03\x04
    return buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  }
  if (ext === '.doc') {
    // OLE2 Compound Document header: D0 CF 11 E0
    return buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  }
  if (ext === '.txt') {
    // Reject binary files containing NUL bytes
    return !buffer.slice(0, Math.min(buffer.length, 1024)).includes(0x00);
  }
  return false;
}

/**
 * Multer config — memory storage (no disk writes)
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_MB * 1024 * 1024,
    files:    1,
  },
  fileFilter,
});

/**
 * Single resume file upload middleware
 */
const uploadResume = upload.single('resume');

/**
 * Wrapper that handles multer errors gracefully
 */
function handleUpload(req, res, next) {
  uploadResume(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          error:   `File too large. Maximum size is ${MAX_MB}MB.`,
          code:    'FILE_TOO_LARGE',
        });
      }
      return res.status(400).json({
        success: false,
        error:   err.message,
        code:    'UPLOAD_ERROR',
      });
    }
    if (err) {
      return res.status(400).json({
        success: false,
        error:   err.message,
        code:    'FILE_INVALID',
      });
    }
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error:   'No file uploaded. Please attach a resume file.',
        code:    'NO_FILE',
      });
    }
    const ext = path.extname(req.file.originalname || '').toLowerCase();
    if (!hasValidMagicBytes(req.file.buffer, ext)) {
      return res.status(400).json({
        success: false,
        error:   'Uploaded file content does not match its file extension.',
        code:    'FILE_SIGNATURE_INVALID',
      });
    }
    next();
  });
}

module.exports = { handleUpload };
