import { Redis } from 'ioredis';
import { createScanWorker } from './scan.worker.js';
import { createFixWorker } from './fix.worker.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Worker entry point: starts all BullMQ workers.
 * Run separately from the API server via `npm run worker`.
 */
async function main() {
  logger.info('Starting BullMQ workers...');

  const connection = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  connection.on('error', (err: Error) => {
    logger.error({ err }, 'Redis connection error');
  });

  connection.on('connect', () => {
    logger.info('Workers connected to Redis');
  });

  // Start workers
  const scanWorker = createScanWorker(connection);
  const fixWorker = createFixWorker(connection);

  logger.info('All workers started successfully');
  logger.info('Scan worker: concurrency=3, rate=5/min');
  logger.info('Fix worker: concurrency=2, rate=10/min');

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down workers...`);

    try {
      await scanWorker.close();
      await fixWorker.close();
      await connection.quit();
      logger.info('Workers shut down gracefully');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during worker shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'Unhandled rejection in worker');
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start workers');
  process.exit(1);
});
