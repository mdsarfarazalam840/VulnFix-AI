import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Octokit } from 'octokit';
import { eq } from 'drizzle-orm';
import { users } from '../db/schema.js';
import { env } from '../config/env.js';
import { encrypt } from '../utils/crypto.js';
import { AuthError } from '../utils/errors.js';

/**
 * Auth controller: handles GitHub OAuth flow and JWT session management.
 */
export default async function authController(fastify: FastifyInstance) {
  // ── GET /api/auth/github ──────────────────────────────────
  // Redirect user to GitHub OAuth consent screen
  fastify.get('/github', async (_request: FastifyRequest, reply: FastifyReply) => {
    const params = new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      redirect_uri: env.GITHUB_CALLBACK_URL,
      scope: 'repo read:user user:email',
      state: crypto.randomUUID(),
    });

    const githubAuthUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;
    return reply.redirect(githubAuthUrl);
  });

  // ── GET /api/auth/github/callback ─────────────────────────
  // Exchange OAuth code for token, upsert user, return JWT
  fastify.get(
    '/github/callback',
    async (request: FastifyRequest<{ Querystring: { code: string; state?: string } }>, reply: FastifyReply) => {
      const { code } = request.query;

      if (!code) {
        throw new AuthError('Authorization code missing');
      }

      // Exchange code for access token
      const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: env.GITHUB_CALLBACK_URL,
        }),
      });

      const tokenData = (await tokenResponse.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      if (tokenData.error || !tokenData.access_token) {
        throw new AuthError(tokenData.error_description || 'Failed to obtain access token');
      }

      const accessToken = tokenData.access_token;

      // Fetch user profile from GitHub
      const octokit = new Octokit({ auth: accessToken });
      const { data: ghUser } = await octokit.rest.users.getAuthenticated();

      // Get primary email
      let email: string | null = ghUser.email;
      if (!email) {
        try {
          const { data: emails } = await octokit.rest.users.listEmailsForAuthenticatedUser();
          const primary = emails.find((e) => e.primary);
          email = primary?.email || null;
        } catch {
          // Email scope might not be available
        }
      }

      // Encrypt the access token before storing
      const encryptedToken = encrypt(accessToken);

      // Upsert user
      const existingUsers = await fastify.db
        .select()
        .from(users)
        .where(eq(users.githubId, ghUser.id))
        .limit(1);

      let userId: string;

      if (existingUsers.length > 0) {
        // Update existing user
        await fastify.db
          .update(users)
          .set({
            username: ghUser.login,
            displayName: ghUser.name || ghUser.login,
            email,
            avatarUrl: ghUser.avatar_url,
            accessToken: encryptedToken,
            updatedAt: new Date(),
          })
          .where(eq(users.githubId, ghUser.id));

        userId = existingUsers[0].id;
      } else {
        // Create new user
        const [newUser] = await fastify.db
          .insert(users)
          .values({
            githubId: ghUser.id,
            username: ghUser.login,
            displayName: ghUser.name || ghUser.login,
            email,
            avatarUrl: ghUser.avatar_url,
            accessToken: encryptedToken,
          })
          .returning({ id: users.id });

        userId = newUser.id;
      }

      // Generate JWT
      const jwt = fastify.jwt.sign({ userId });

      // Redirect to frontend auth callback with token
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3001';
      return reply.redirect(`${frontendUrl}/auth/callback?token=${jwt}`);
    }
  );

  // ── GET /api/auth/me ──────────────────────────────────────
  // Get current user profile (protected)
  fastify.get(
    '/me',
    { preHandler: [fastify.authenticate] },
    async (request: FastifyRequest) => {
      const [user] = await fastify.db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          email: users.email,
          avatarUrl: users.avatarUrl,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, request.userId))
        .limit(1);

      if (!user) {
        throw new AuthError('User not found');
      }

      return { user };
    }
  );
}
