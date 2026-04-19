import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq, and, desc } from 'drizzle-orm';
import { scans, vulnerabilities, repositories } from '../db/schema.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import type { ScanJobData } from '../types/index.js';

/**
 * Scans controller: trigger scans and view results.
 */
export default async function scansController(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // ── POST /api/scans ───────────────────────────────────────
  // Enqueue a vulnerability scan for a repository
  fastify.post(
    '/',
    async (request: FastifyRequest<{ Body: { repoId: string } }>) => {
      const { repoId } = request.body;

      if (!repoId) {
        throw new ValidationError('repoId is required');
      }

      // Verify repository belongs to user
      const [repo] = await fastify.db
        .select()
        .from(repositories)
        .where(
          and(
            eq(repositories.id, repoId),
            eq(repositories.userId, request.userId)
          )
        )
        .limit(1);

      if (!repo) {
        throw new NotFoundError('Repository', repoId);
      }

      // Create scan record
      const [scan] = await fastify.db
        .insert(scans)
        .values({
          repoId,
          userId: request.userId,
          status: 'queued',
        })
        .returning();

      // Enqueue scan job
      const jobData: ScanJobData = {
        scanId: scan.id,
        repoId,
        userId: request.userId,
      };

      await fastify.scanQueue.add(`scan-${scan.id}`, jobData, {
        priority: 1,
      });

      fastify.log.info({ scanId: scan.id, repoId }, 'Scan job enqueued');

      return {
        scan: {
          id: scan.id,
          repoId: scan.repoId,
          status: scan.status,
          createdAt: scan.createdAt,
        },
        message: 'Scan queued successfully',
      };
    }
  );

  // ── GET /api/scans/:id ────────────────────────────────────
  // Get scan status and summary
  fastify.get(
    '/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>) => {
      const { id } = request.params;

      const [scan] = await fastify.db
        .select()
        .from(scans)
        .where(
          and(eq(scans.id, id), eq(scans.userId, request.userId))
        )
        .limit(1);

      if (!scan) {
        throw new NotFoundError('Scan', id);
      }

      return { scan };
    }
  );

  // ── GET /api/scans/:id/vulnerabilities ────────────────────
  // List vulnerabilities found in a scan
  fastify.get(
    '/:id/vulnerabilities',
    async (
      request: FastifyRequest<{
        Params: { id: string };
        Querystring: { severity?: string };
      }>
    ) => {
      const { id } = request.params;
      const { severity } = request.query;

      // Verify scan belongs to user
      const [scan] = await fastify.db
        .select()
        .from(scans)
        .where(
          and(eq(scans.id, id), eq(scans.userId, request.userId))
        )
        .limit(1);

      if (!scan) {
        throw new NotFoundError('Scan', id);
      }

      let query = fastify.db
        .select()
        .from(vulnerabilities)
        .where(eq(vulnerabilities.scanId, id))
        .orderBy(desc(vulnerabilities.createdAt));

      const vulns = await query;

      // Filter by severity in-memory if specified (simpler than dynamic SQL)
      const filtered = severity
        ? vulns.filter((v) => v.severity === severity)
        : vulns;

      return {
        scanId: id,
        total: filtered.length,
        vulnerabilities: filtered,
      };
    }
  );
}
