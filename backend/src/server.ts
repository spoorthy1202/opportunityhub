import { app } from './app';
import { env } from './config/env';
import { pool } from './db/pool';

const server = app.listen(env.PORT, () => {
  console.log(`OpportunityHub API listening on http://localhost:${env.PORT}`);
});

let shuttingDown = false;

function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}; closing HTTP server and database pool...`);

  const forceExit = setTimeout(() => {
    console.error('[server] Forced exit after shutdown timeout');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  server.close(async () => {
    try {
      await pool.end();
      process.exit(0);
    } catch (err) {
      console.error('[server] Error closing database pool:', err instanceof Error ? err.message : 'unknown');
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
