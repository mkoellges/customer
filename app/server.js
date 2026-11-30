import express from 'express';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { q } from './db.js';
import authRouter, { gatedRouter as authGatedRouter } from './routes/auth.js';
import { sessionGate, pageGuard, requireAdmin } from './middleware.js';
import abteilungRouter from './routes/abteilung.js';
import jobRouter from './routes/job.js';
import personalRouter from './routes/personal.js';
import statsRouter from './routes/stats.js';
import urlaubsanspruchRouter from './routes/urlaubsanspruch.js';
import urlaubRouter from './routes/urlaub.js';

const here = dirname(fileURLToPath(import.meta.url));

// Read once at load, not per request. The file cannot change under a running
// container.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

export function createApp() {
  const app = express();
  app.use(express.json());

  // Liveness and readiness. 503 rather than 500: the app itself is fine, its
  // dependency is not, and Kubernetes should take it out of rotation.
  app.get('/healthz', async (_req, res) => {
    try {
      await q('select 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'no database' });
    }
  });

  // Stage and pod name. This display is the original purpose of the example-app
  // and every page keeps showing it. The build details ride along, so the About
  // dialog needs no second request.
  //
  // No database call in here on purpose: the welcome page loads about.js and
  // nothing else, and it must not depend on the database being up.
  app.get('/api/meta', (_req, res) => {
    res.json({
      stage: process.env.STAGE ?? 'UNKNOWN',
      hostname: hostname(),
      version: pkg.version,
      // Set as build arguments in the Dockerfile. A plain docker build leaves
      // them unset, and then the dialog says so rather than showing a blank.
      commit: process.env.GIT_COMMIT || 'unbekannt',
      buildDate: process.env.BUILD_DATE || 'unbekannt',
      node: process.version,
    });
  });

  // Open: the login page shows the stage and the pod so you can see which
  // environment you are signing in to, and neither may need a session.
  app.use('/api', authRouter);

  // Everything from here down needs one.
  app.use('/api', sessionGate);

  // /me lives in routes/auth.js too, in a second router: it needs req.benutzer,
  // set above by sessionGate, so it cannot share a mount with /login and
  // /logout, which must stay outside that gate.
  app.use('/api', authGatedRouter);

  app.use('/api/abteilung', requireAdmin, abteilungRouter);
  app.use('/api/job', requireAdmin, jobRouter);
  app.use('/api/personal', requireAdmin, personalRouter);
  app.use('/api/stats', statsRouter);
  app.use('/api/urlaubsanspruch', urlaubsanspruchRouter);
  app.use('/api/urlaub', urlaubRouter);

  // Before static, so a page cannot be served to somebody who may not have it.
  app.use(pageGuard);
  app.use(express.static(join(here, 'public')));
  return app;
}

// Only listen when started directly, so the tests can pick their own port.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  createApp().listen(port, () => console.log(`example-app listening on ${port}`));
}
