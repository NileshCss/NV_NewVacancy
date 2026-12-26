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
  const typeOk = ALLOWED_TYPES[file.mimetype] === ext;
  const extOk  = ALLOWED_EXTS.includes(ext);

  if (typeOk && extOk) {
    cb(null, true);
  } else {
    cb(new Error(
      `Invalid file type: ${ext}. ` +
      'Allowed: .pdf, .docx, .doc, .txt'
    ));
  }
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
    const buffer = req.file.buffer;
    const ext = path.extname(req.file.originalname).toLowerCase();
    const signatureOk = Buffer.isBuffer(buffer) && buffer.length > 0 && (
      (ext === '.pdf' && buffer.subarray(0, 5).toString() === '%PDF-') ||
      (ext === '.docx' && buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) ||
      (ext === '.doc' && buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) ||
      (ext === '.txt' && !buffer.includes(0))
    );
    if (!signatureOk) return res.status(400).json({ success: false, error: 'File content does not match its declared type', code: 'FILE_INVALID' });
    next();
  });
}

module.exports = { handleUpload };
