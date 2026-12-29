'use strict';

const express = require('express');
const router = express.Router();
const questionsController = require('../../controllers/exam/questions.controller');
const { requireAdmin } = require('../../middleware/rbac');

const { supabaseRegular, supabaseAdmin, getEffectiveRole } = require('../../middleware/rbac');
const softAuth = async (req, res, next) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '').trim();
  if (!token) return next();
  try {
    const { data: { user } } = await supabaseRegular.auth.getUser(token);
    if (user) {
      const { data: profile } = await supabaseAdmin.from('profiles').select('id, email, role, is_blocked').eq('id', user.id).single();
      if (profile?.is_blocked) {
        return res.status(403).json({ success: false, error: 'Account suspended', code: 'ACCOUNT_BLOCKED' });
      }
      req.user = { id: user.id, email: user.email, role: getEffectiveRole(profile, user.email) };
    }
  } catch (err) {}
  next();
};

const path = require('path');
const multer = require('multer');
const ALLOWED_IMPORT_EXTS = new Set(['.csv', '.xlsx', '.xls', '.pdf']);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB cap
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_IMPORT_EXTS.has(ext)) return cb(null, true);
    cb(new Error(`Unsupported import file type: ${ext}. Allowed: .csv, .xlsx, .xls, .pdf`));
  },
});

// Public/Admin list & view
router.get('/', softAuth, questionsController.listQuestions);

// Topic-based helpers (must be before /:id to avoid param conflicts)
router.get('/topic-counts', softAuth, questionsController.getTopicQuestionCounts);
router.patch('/bulk-move', requireAdmin, questionsController.bulkMoveQuestions);

router.get('/:id', softAuth, questionsController.getQuestion);

// Admin-only management
router.post('/', requireAdmin, questionsController.createQuestion);
router.patch('/:id', requireAdmin, questionsController.updateQuestion);
router.patch('/:id/status', requireAdmin, questionsController.updateQuestionStatus);
router.patch('/:id/move', requireAdmin, questionsController.moveQuestion);
router.post('/:id/duplicate', requireAdmin, questionsController.duplicateQuestion);
router.delete('/:id', requireAdmin, questionsController.deleteQuestion);
router.post('/bulk-import', requireAdmin, questionsController.bulkImportCsv);
router.post('/extract-ai', requireAdmin, questionsController.extractQuestionsAI);
router.post('/import-file', requireAdmin, upload.single('file'), questionsController.importFile);

module.exports = router;
