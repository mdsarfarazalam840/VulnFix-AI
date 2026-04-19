import type { FastifyInstance } from 'fastify';
import { eq, desc } from 'drizzle-orm';
import { scans, fixes, vulnerabilities, repositories } from '../db/schema.js';

/**
 * Activity controller: global activity feed (recent scans + fixes).
 */
export default async function activityController(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // ── GET /api/activity ──────────────────────────────────────
  // Returns recent scans and fixes for the logged-in user
  fastify.get('/', async (request) => {
    // 1. Recent scans with repo info
    const recentScans = await fastify.db
      .select({
        id: scans.id,
        status: scans.status,
        vulnCount: scans.vulnCount,
        startedAt: scans.startedAt,
        completedAt: scans.completedAt,
        createdAt: scans.createdAt,
        error: scans.error,
        repoId: scans.repoId,
        repoName: repositories.name,
        repoFullName: repositories.fullName,
      })
      .from(scans)
      .leftJoin(repositories, eq(scans.repoId, repositories.id))
      .where(eq(scans.userId, request.userId))
      .orderBy(desc(scans.createdAt))
      .limit(20);

    // 2. Recent fixes with vulnerability info
    const recentFixes = await fastify.db
      .select({
        id: fixes.id,
        status: fixes.status,
        patchDiff: fixes.patchDiff,
        explanation: fixes.explanation,
        aiModel: fixes.aiModel,
        tokensUsed: fixes.tokensUsed,
        prUrl: fixes.prUrl,
        prNumber: fixes.prNumber,
        branchName: fixes.branchName,
        error: fixes.error,
        startedAt: fixes.startedAt,
        completedAt: fixes.completedAt,
        createdAt: fixes.createdAt,
        vulnTitle: vulnerabilities.title,
        vulnSeverity: vulnerabilities.severity,
        vulnFilePath: vulnerabilities.filePath,
      })
      .from(fixes)
      .leftJoin(vulnerabilities, eq(fixes.vulnerabilityId, vulnerabilities.id))
      .where(eq(fixes.userId, request.userId))
      .orderBy(desc(fixes.createdAt))
      .limit(20);

    return {
      scans: recentScans,
      fixes: recentFixes,
    };
  });
}
