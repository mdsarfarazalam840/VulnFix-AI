import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

import { env } from '../config/env.js';

/**
 * BullMQ plugin: creates scan and fix queues, decorates fastify instance.
 */
export default fp(
  async (fastify: FastifyInstance) => {
    const connection = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null, // Required by BullMQ
      enableReadyCheck: false,
    });

    connection.on('error', (err: Error) => {
      fastify.log.error({ err }, 'Redis connection error');
    });

    connection.on('connect', () => {
      fastify.log.info('Redis connected');
    });

    const scanQueue = new Queue('scan-queue', {
      connection,
      defaultJobOptions: {
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 500 },
        attempts: 2,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
      },
    });

    const fixQueue = new Queue('fix-queue', {
      connection,
      defaultJobOptions: {
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 500 },
        attempts: 2,
        backoff: {
          type: 'exponential',
          delay: 10000,
        },
      },
    });

    fastify.decorate('scanQueue', scanQueue);
    fastify.decorate('fixQueue', fixQueue);

    // Graceful shutdown
    fastify.addHook('onClose', async () => {
      fastify.log.info('Closing BullMQ queues and Redis...');
      await scanQueue.close();
      await fixQueue.close();
      await connection.quit();
    });
  },
  {
    name: 'queue-plugin',
  }
);
