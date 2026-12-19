import path from 'path';
import express from 'express';
import * as dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { ensureDatabaseSeeded } from './src/db/seed.ts';
import publicRoutes from './src/routes/public.ts';
import authRoutes from './src/routes/auth.ts';
import institutionRoutes from './src/routes/institutions.ts';
import documentRoutes from './src/routes/documents.ts';
import bankReconciliationRoutes from './src/routes/bankReconciliations.ts';
import cashManagementRoutes from './src/routes/cashManagement.ts';
import budgetsAndVotesRoutes from './src/routes/budgetsAndVotes.ts';
import monthlyAccountRoutes from './src/routes/monthlyAccounts.ts';
import portalAdminRoutes from './src/routes/portalAdmin.ts';
import assistantRoutes from './src/routes/assistant.ts';
import revenueAndAdvanceBRoutes from './src/routes/revenueAndAdvanceB.ts';
import fr66TransferRoutes from './src/routes/fr66Transfers.ts';
import monthEndRoutes from './src/routes/monthEnd.ts';

dotenv.config();

const app = express();
const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

// Trust reverse proxy in Cloud Run / AI Studio
app.set('trust proxy', 1);

// Baseline Security Headers (iframe-compatible: intentionally omits X-Frame-Options)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// JSON body parsing with safe size limits
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: true, limit: '4mb' }));

// Simple sliding-window API rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req, res, next) => {
  const key = `${req.ip || 'unknown'}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > 240) {
    res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
    return;
  }
  next();
});

// Lazy idempotent DB seed on first API traffic (no startup pool.connect probes)
app.use('/api', async (_req, res, next) => {
  try {
    await ensureDatabaseSeeded();
    next();
  } catch (error) {
    console.error('Database initialization error:', error);
    res.status(503).json({ error: 'Database service temporarily unavailable.' });
  }
});

// API Routes
app.use('/api/public', publicRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/institutions', institutionRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/bank-reconciliations', bankReconciliationRoutes);
app.use('/api/cash-requirements', cashManagementRoutes);
app.use('/api', budgetsAndVotesRoutes);
app.use('/api/monthly-accounts', monthlyAccountRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api', revenueAndAdvanceBRoutes);
app.use('/api', fr66TransferRoutes);
app.use('/api/month-end', monthEndRoutes);
app.use('/api', portalAdminRoutes);

app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Global error handler for multer / JSON / unexpected errors
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error('Unhandled server error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(400).json({ error: message });
  },
);

async function startServer(): Promise<void> {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`UPFMS server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
