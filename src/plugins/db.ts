import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { db } from '../db/index.js';

/**
 * Fastify plugin that decorates the instance with the Drizzle database client.
 */
export default fp(
  async (fastify: FastifyInstance) => {
    fastify.decorate('db', db);

    fastify.addHook('onClose', async () => {
      fastify.log.info('Database connection closing...');
      // Neon HTTP driver is stateless, no explicit close needed
    });
  },
  {
    name: 'db-plugin',
  }
);
