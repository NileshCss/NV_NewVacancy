'use strict';

// Always load backend/.env regardless of invocation directory
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const express      = require('express');
const cors         = require('cors');
const helmet       = require('helmet');
const morgan       = require('morgan');

const smartmatchRoutes = require('./routes/smartmatch.routes');
const adminRoutes      = require('./routes/admin.routes');
const whatsappRoutes   = require('./routes/whatsapp.routes');
const scraperRoutes    = require('./routes/scraper.routes');
const jobsRoutes       = require('./routes/jobs.routes');
const walkinsRoutes    = require('./routes/walkins.routes');
const searchRoutes     = require('./routes/search.routes');
const assistantRoutes  = require('./routes/assistant.routes');
const examCategoriesRoutes = require('./routes/exam/examCategories.routes');
const examsRoutes          = require('./routes/exam/exams.routes');
const subjectsRoutes       = require('./routes/exam/subjects.routes');
const chaptersRoutes       = require('./routes/exam/chapters.routes');
const topicsRoutes         = require('./routes/exam/topics.routes');
const questionsRoutes      = require('./routes/exam/questions.routes');
const mockTestsRoutes      = require('./routes/exam/mockTests.routes');
const subscriptionRoutes   = require('./routes/subscription.routes');
const sitemapRoutes    = require('./routes/sitemap');
const whatsappService  = require('./services/whatsappService');
const { startExpiryJob }          = require('./jobs/expiryJob');
const { startScrapeJob }          = require('./cron/scrapeScheduler');
const { startDailyDigestCron }    = require('./cron/dailyDigest');
const { startWeeklyDigestCron }   = require('./cron/weeklyDigest');
const logger           = require('./utils/logger');

const careerDb = require('./config/supabase');
const careerRouter = require('./routes/career.routes');
const careerBilling = require('./career/billing');
const careerWorker = require('./career/worker');
const careerServices = {
  stripe: careerBilling.settings(),
  boards: require('./career/partners').partners(),
  mail: careerWorker.mailer(),
  worker: process.env.CAREER_WORKER === 'true'
};
const app  = express();
const PORT = process.env.PORT || 5000;

// ── Security middleware ──────────────────────────────────────────────────────
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const ALLOWED_ORIGINS = [
  process.env.FRONTEND_URL || 'http://localhost:5173',
  'http://localhost:5173',
  'http://localhost:5174', // Vite fallback port when 5173 is occupied
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, Postman) and whitelisted origins
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  methods:     ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
}));

// ── Request logging ──────────────────────────────────────────────────────────
morgan.token('safe-path', req => req.path);
app.use(morgan('[:date[iso]] :method :safe-path :status :response-time ms'));

// ── Body parsers ─────────────────────────────────────────────────────────────
// Stripe must verify the original bytes before JSON parsing.
app.post('/api/career/billing/webhook', express.raw({ type:'application/json', limit:'1mb' }),
  careerBilling.webhook(careerDb,careerServices.stripe));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/smartmatch', smartmatchRoutes);
app.use('/api/admin',      adminRoutes);
app.use('/api/admin',      scraperRoutes);   // scrape-job, scrape-and-save, trigger-expiry-check
app.use('/api/whatsapp',   whatsappRoutes);
app.use('/api/jobs',       jobsRoutes);
app.use('/api/walkins',    walkinsRoutes);
app.use('/api/search',     searchRoutes);
app.use('/api/assistant',  assistantRoutes);
app.use('/api/exam/categories', examCategoriesRoutes);
app.use('/api/exam/exams', examsRoutes);
app.use('/api/exam/subjects', subjectsRoutes);
app.use('/api/exam/chapters', chaptersRoutes);
app.use('/api/exam/topics', topicsRoutes);
app.use('/api/exam/questions',   questionsRoutes);
app.use('/api/exam/mock-tests',  mockTestsRoutes);
app.use('/api/subscription',     subscriptionRoutes);
app.use('/api/career', careerRouter(careerDb, require('./middleware/rbac').attachUser, careerServices));
app.use('/',               sitemapRoutes);   // /sitemap.xml, /robots.txt

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status:   'ok',
    service:  'NewVacancy Backend',
    version:  '2.1.0',
    time:     new Date().toISOString(),
    whatsapp: whatsappService.getStatus(),
  });
});

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error:   `Route not found: ${req.method} ${req.path}`,
  });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error('[Server] Unhandled error', { error: err.message });
  res.status(500).json({
    success: false,
    error:   'Internal server error',
    code:    'SERVER_ERROR',
  });
});

// ── Start server ──────────────────────────────────────────────────────────────
async function startServer() {
  // WhatsApp init is non-blocking — HTTP server starts regardless
  if (process.env.WHATSAPP_ENABLED === 'true') {
    whatsappService.initialize().catch(err =>
      logger.error('[Server] WhatsApp init error (non-fatal)', { error: err.message })
    );
  }

  app.listen(PORT, () => {
    logger.info(`[Server] NewVacancy Backend running on port ${PORT}`);
    logger.info(`[Server] Environment: ${process.env.NODE_ENV || 'development'}`);
    logger.info(`[Server] WhatsApp:    ${process.env.WHATSAPP_ENABLED === 'true' ? 'enabled' : 'disabled'}`);
    console.log(`\n🚀  NewVacancy API  →  http://localhost:${PORT}`);
    console.log(`📱  WhatsApp: ${process.env.WHATSAPP_ENABLED === 'true' ? 'initialising…' : 'disabled'}\n`);

    // Start all cron jobs
    careerWorker.start(careerDb, careerServices, careerRouter.workspace);
    startExpiryJob();           // shared manual + scheduled deadline expiry
    startScrapeJob();           // hourly auto-scraper
    startDailyDigestCron();     // 8 AM IST daily digest
    startWeeklyDigestCron();    // Monday 9 AM IST weekly digest
  });
}

// ── Graceful shutdown ─────────────────────────────────────────────────────────
async function shutdown(signal) {
  logger.info(`[Server] ${signal} — shutting down gracefully…`);
  await whatsappService.destroy();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

startServer();

module.exports = app;
