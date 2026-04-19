import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { env } from '../config/env.js';
import { AuthError } from '../utils/errors.js';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { decrypt } from '../utils/crypto.js';

/**
 * Auth plugin: registers JWT and provides an authentication hook.
 * Protected routes get `request.userId` and `request.githubToken`.
 */
export default fp(
  async (fastify: FastifyInstance) => {
    // Register JWT
    await fastify.register(fastifyJwt, {
      secret: env.JWT_SECRET,
      sign: { expiresIn: '7d' },
    });

    // Decorator for protected routes
    fastify.decorate(
      'authenticate',
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const payload = await request.jwtVerify() as { userId: string };
          request.userId = payload.userId;

          // Fetch the user's encrypted GitHub token
          const [user] = await db
            .select({ accessToken: users.accessToken })
            .from(users)
            .where(eq(users.id, payload.userId))
            .limit(1);

          if (!user) {
            throw new AuthError('User not found');
          }

          request.githubToken = decrypt(user.accessToken);
        } catch (err) {
          throw new AuthError('Invalid or expired token');
        }
      }
    );
  },
  {
    name: 'auth-plugin',
  }
);

// Augment Fastify types
declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}
