import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

import dbPlugin from './plugins/db.js';
import authPlugin from './plugins/auth.js';
import queuePlugin from './plugins/queue.js';

import authController from './controllers/auth.controller.js';
import reposController from './controllers/repos.controller.js';
import scansController from './controllers/scans.controller.js';
import fixesController from './controllers/fixes.controller.js';
import activityController from './controllers/activity.controller.js';

import { env } from './config/env.js';
import { AppError } from './utils/errors.js';

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : 'debug',
      transport:
        env.NODE_ENV !== 'production'
          ? {
              target: 'pino-pretty',
              options: { colorize: true, translateTime: 'HH:MM:ss Z' },
            }
          : undefined,
    },
    requestIdHeader: 'x-request-id',
    genReqId: () => crypto.randomUUID(),
  });

  // ── Security & middleware ──────────────────────────────────

  await app.register(cors, {
    origin: env.NODE_ENV === 'production' ? false : true,
    credentials: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy: false, // API-only, no CSP needed
  });

  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
  });

  // ── API documentation ─────────────────────────────────────

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'VulnFix AI API',
        description: 'AI-powered GitHub vulnerability auto-fix tool',
        version: '1.0.0',
      },
      servers: [
        {
          url: `http://${env.HOST}:${env.PORT}`,
          description: 'Development server',
        },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });

  // ── Plugins ───────────────────────────────────────────────

  await app.register(dbPlugin);
  await app.register(authPlugin);
  await app.register(queuePlugin);

  // ── Routes ────────────────────────────────────────────────

  await app.register(authController, { prefix: '/api/auth' });
  await app.register(reposController, { prefix: '/api/repos' });
  await app.register(scansController, { prefix: '/api/scans' });
  await app.register(fixesController, { prefix: '/api/fixes' });
  await app.register(activityController, { prefix: '/api/activity' });

  // ── Health check ──────────────────────────────────────────

  app.get('/health', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  }));

  // ── Global error handler ──────────────────────────────────

  app.setErrorHandler((error: Error & { validation?: unknown; statusCode?: number }, request, reply) => {
    request.log.error({ err: error }, 'Request error');

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: error.code,
        message: error.message,
        statusCode: error.statusCode,
      });
    }

    // Fastify validation errors
    if (error.validation) {
      return reply.status(400).send({
        error: 'VALIDATION_ERROR',
        message: error.message,
        statusCode: 400,
      });
    }

    // Unknown errors
    const statusCode = error.statusCode ?? 500;
    return reply.status(statusCode).send({
      error: 'INTERNAL_ERROR',
      message:
        env.NODE_ENV === 'production'
          ? 'An internal error occurred'
          : error.message,
      statusCode,
    });
  });

  // ── 404 handler ───────────────────────────────────────────

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      error: 'NOT_FOUND',
      message: `Route ${request.method} ${request.url} not found`,
      statusCode: 404,
    });
  });

  return app;
}
