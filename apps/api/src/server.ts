// API process entry point.
import { createApp } from './app.js';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { startSubscriber } from './realtime/bus.js';
import { pool } from './db/index.js';
import { redis } from './lib/redis.js';

startSubscriber();
const server = createApp().listen(config.PORT, () => logger.info(`Hearth API listening on :${config.PORT} (${config.NODE_ENV})`));

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
