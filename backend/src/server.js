'use strict';

// Always load backend/.env regardless of invocation directory
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const path         = require('path');
const fs           = require('fs');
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
const { createNvieRouter } = require('./routes/nvie.routes');
const sitemapRoutes    = require('./routes/sitemap');
const whatsappService  = require('./services/whatsappService');
const { startExpiryJob }          = require('./jobs/expiryJob');
const { startScrapeJob }          = require('./cron/scrapeScheduler');
const { startDailyDigestCron }    = require('./cron/dailyDigest');
const { startWeeklyDigestCron }   = require('./cron/weeklyDigest');
const logger           = require('./utils/logger');
const auth = require('./middleware/rbac');
const automationEnabled = process.env.AUTOMATION_ENABLED === 'true';
const automation = require('./automation/routes').automation({
  db: auth.supabaseAdmin, auth, enabled: automationEnabled,
  internal: process.env.AUTOMATION_SCHEDULER === 'internal'
});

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
app.use(helmet({
  contentSecurityPolicy: false, // allow React SPA inline styles, Google Fonts, and Supabase calls
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

const ALLOWED_ORIGINS = [
  process.env.FRONTEND_URL,
  'https://www.newvacancy.live',
  'https://newvacancy.live',
  `http://localhost:${PORT}`,
  'http://localhost:5173',
  'http://localhost:5174', // Vite fallback port when 5173 is occupied
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    // Allow same-origin/server-to-server requests (no origin) and whitelisted origins
    if (!origin || ALLOWED_ORIGINS.includes(origin) || /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) {
      return callback(null, true);
    }
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
}));

// ── Request logging ──────────────────────────────────────────────────────────
morgan.token('safe-path', req => req.path);
app.use(morgan('[:date[iso]] :method :safe-path :status :response-time ms'));

// ── Body parsers ─────────────────────────────────────────────────────────────
// Stripe must verify the original bytes before JSON parsing.
app.post('/api/career/billing/webhook', express.raw({ type:'application/json', limit:'1mb' }),
  careerBilling.webhook(careerDb,careerServices.stripe));
app.use('/api/cv', express.json({ limit: '40kb' }), (err, req, res, next) => {
  res.status(err.status === 413 ? 413 : 400).json({ error:'INVALID_CV_REQUEST' });
});
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api', automation.router);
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
app.use('/api/nvie',             createNvieRouter());
app.use('/api/career', careerRouter(careerDb, require('./middleware/rbac').attachUser, careerServices));
app.use('/',               sitemapRoutes);   // /sitemap.xml, /robots.txt

// ── Health check (sanitized — no internal WhatsApp details on public endpoint) ─
app.get('/health', (req, res) => {
  res.json({
    status:   'ok',
    service:  'NewVacancy Backend',
    version:  '2.1.0',
    time:     new Date().toISOString(),
  });
});

// ── Unified Single-Server Frontend Static Serving (frontend/dist) ─────────────
const localApp = process.env.LOCAL_APP === 'true';
const FRONTEND_DIST = path.join(__dirname, '../../frontend', localApp ? 'node_modules/.local-dist' : 'dist');
const FRONTEND_INDEX = path.join(FRONTEND_DIST, 'index.html');

const { renderUs2027Html } = require('./career/htmlMeta');

if (fs.existsSync(FRONTEND_INDEX)) {
  const us2027Html = renderUs2027Html(fs.readFileSync(FRONTEND_INDEX, 'utf8'));
  app.get(['/us-2027', '/us-2027/'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(us2027Html);
  });
  if (localApp && fs.existsSync(path.join(FRONTEND_DIST, 'local-demo.html'))) {
    app.get('/us-2027-offline', (_req, res) => res.sendFile('local-demo.html', { root: FRONTEND_DIST }));
  }
  app.use('/assets', express.static(path.join(FRONTEND_DIST, 'assets'), {
    maxAge: '1y',
    immutable: true,
  }));
  app.use(express.static(FRONTEND_DIST, { index: false }));

  // Express 5-safe SPA fallback for all non-API GET routes
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/api') {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile('index.html', { root: FRONTEND_DIST });
  });
}

// ── 404 handler (API routes or when frontend/dist is not built) ──────────────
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

let httpServer = null;
const cronTasks = [];

// ── Start server ──────────────────────────────────────────────────────────────
async function startServer() {
  // WhatsApp init is non-blocking — HTTP server starts regardless
  if (process.env.WHATSAPP_ENABLED === 'true') {
    whatsappService.initialize().catch(err =>
      logger.error('[Server] WhatsApp init error (non-fatal)', { error: err.message })
    );
  }

  httpServer = app.listen(PORT, localApp ? 'localhost' : undefined, () => {
    logger.info(`[Server] NewVacancy Backend running on port ${PORT}`);
    logger.info(`[Server] Environment: ${process.env.NODE_ENV || 'development'}`);
    logger.info(`[Server] WhatsApp:    ${process.env.WHATSAPP_ENABLED === 'true' ? 'enabled' : 'disabled'}`);
    console.log(`\n🚀  NewVacancy API  →  http://localhost:${PORT}`);
    console.log(`📱  WhatsApp: ${process.env.WHATSAPP_ENABLED === 'true' ? 'initialising…' : 'disabled'}\n`);

    // Local previews can explicitly run the automation worker without starting digests.
    if (localApp && (!automationEnabled || process.env.LOCAL_AUTOMATION_WORKER !== 'true')) return;
    if (automationEnabled) {
      const workerTasks = automation.start();
      cronTasks.push(...workerTasks);
      for (const task of workerTasks) {
        logger.info(`[Automation] ${task.name} scheduled, next run ${task.getNextRun()?.toISOString()}`);
      }
    }
    if (localApp) return;
    careerWorker.start(careerDb, careerServices, careerRouter.workspace);
    // Legacy expiry and scraper jobs stay off while the reviewed automation queue owns publication.
    const tasks = [
      ...(!automationEnabled ? [startExpiryJob(), startScrapeJob()] : []),
      startDailyDigestCron(),     // 8:00 AM IST daily digest
      startWeeklyDigestCron(),    // Monday 9:00 AM IST weekly digest
    ].filter(Boolean);
    cronTasks.push(...tasks);
  });
}

// ── Graceful shutdown ─────────────────────────────────────────────────────────
async function shutdown(signal) {
  logger.info(`[Server] ${signal} — shutting down gracefully…`);
  cronTasks.forEach(t => { try { t.stop?.(); } catch {} });
  if (httpServer) {
    await new Promise(resolve => httpServer.close(resolve));
  }
  await whatsappService.destroy();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error('[Server] Unhandled promise rejection', { error: reason?.message || String(reason) });
});

startServer();

module.exports = app;
