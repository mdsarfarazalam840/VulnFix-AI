import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { eq, and, desc } from 'drizzle-orm';
import { repositories, scans } from '../db/schema.js';
import { GitHubService } from '../services/github.service.js';
import { NotFoundError } from '../utils/errors.js';

/**
 * Repos controller: list and manage user repositories.
 */
export default async function reposController(fastify: FastifyInstance) {
  // All routes require authentication
  fastify.addHook('preHandler', fastify.authenticate);

  // ── GET /api/repos ────────────────────────────────────────
  // List user's synced repositories from the database
  fastify.get(
    '/',
    async (request: FastifyRequest) => {
      const userRepos = await fastify.db
        .select()
        .from(repositories)
        .where(eq(repositories.userId, request.userId))
        .orderBy(repositories.updatedAt);

      return userRepos.map((repo) => ({
        id: repo.id,
        githubId: repo.githubRepoId,
        name: repo.name,
        fullName: repo.fullName,
        isPrivate: repo.isPrivate === 1,
        defaultBranch: repo.defaultBranch,
        lastScannedAt: repo.lastScannedAt,
      }));
    }
  );

  // ── POST /api/repos/sync ──────────────────────────────────
  // Sync repos from GitHub into local database
  fastify.post('/sync', async (request: FastifyRequest) => {
    const github = new GitHubService(request.githubToken);
    const ghRepos = await github.listRepos(1, 100);

    let synced = 0;

    for (const repo of ghRepos) {
      const existing = await fastify.db
        .select()
        .from(repositories)
        .where(
          and(
            eq(repositories.userId, request.userId),
            eq(repositories.githubRepoId, repo.id)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        await fastify.db
          .update(repositories)
          .set({
            fullName: repo.full_name,
            name: repo.name,
            description: repo.description || null,
            language: repo.language || null,
            defaultBranch: repo.default_branch,
            isPrivate: repo.private ? 1 : 0,
            htmlUrl: repo.html_url,
            updatedAt: new Date(),
          })
          .where(eq(repositories.id, existing[0].id));
      } else {
        await fastify.db.insert(repositories).values({
          userId: request.userId,
          githubRepoId: repo.id,
          fullName: repo.full_name,
          name: repo.name,
          description: repo.description || null,
          language: repo.language || null,
          defaultBranch: repo.default_branch,
          isPrivate: repo.private ? 1 : 0,
          htmlUrl: repo.html_url,
        });
      }

      synced++;
    }

    return { synced, total: ghRepos.length };
  });

  // ── GET /api/repos/:id ────────────────────────────────────
  // Get single repo details with scan history
  fastify.get(
    '/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>) => {
      const { id } = request.params;

      const [repo] = await fastify.db
        .select()
        .from(repositories)
        .where(
          and(
            eq(repositories.id, id),
            eq(repositories.userId, request.userId)
          )
        )
        .limit(1);

      if (!repo) {
        throw new NotFoundError('Repository', id);
      }

      // Get recent scans
      const repoScans = await fastify.db
        .select()
        .from(scans)
        .where(eq(scans.repoId, id))
        .orderBy(desc(scans.createdAt))
        .limit(10);

      return { repo, scans: repoScans };
    }
  );
}
