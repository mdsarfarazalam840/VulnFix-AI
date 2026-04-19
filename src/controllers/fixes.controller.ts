import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq, and, inArray } from 'drizzle-orm';
import { fixes, vulnerabilities, scans } from '../db/schema.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import type { FixJobData } from '../types/index.js';

/**
 * Fixes controller: trigger AI fixes and view results.
 */
export default async function fixesController(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate);

  // ── POST /api/fixes ───────────────────────────────────────
  // Trigger an AI fix for a single vulnerability
  fastify.post(
    '/',
    async (request: FastifyRequest<{ Body: { vulnerabilityId: string } }>) => {
      const { vulnerabilityId } = request.body;

      if (!vulnerabilityId) {
        throw new ValidationError('vulnerabilityId is required');
      }

      // Verify vulnerability exists and belongs to user's scan
      const [vuln] = await fastify.db
        .select()
        .from(vulnerabilities)
        .where(eq(vulnerabilities.id, vulnerabilityId))
        .limit(1);

      if (!vuln) {
        throw new NotFoundError('Vulnerability', vulnerabilityId);
      }

      // Verify scan belongs to user
      const [scan] = await fastify.db
        .select()
        .from(scans)
        .where(
          and(eq(scans.id, vuln.scanId), eq(scans.userId, request.userId))
        )
        .limit(1);

      if (!scan) {
        throw new NotFoundError('Scan', vuln.scanId);
      }

      // Create fix record
      const [fix] = await fastify.db
        .insert(fixes)
        .values({
          vulnerabilityId,
          scanId: vuln.scanId,
          userId: request.userId,
          status: 'pending',
        })
        .returning();

      // Enqueue fix job
      const jobData: FixJobData = {
        fixId: fix.id,
        vulnerabilityId,
        scanId: vuln.scanId,
        userId: request.userId,
      };

      await fastify.fixQueue.add(`fix-${fix.id}`, jobData, {
        priority: vuln.severity === 'critical' ? 1 : 2,
      });

      fastify.log.info({ fixId: fix.id, vulnerabilityId }, 'Fix job enqueued');

      return {
        fix: {
          id: fix.id,
          vulnerabilityId: fix.vulnerabilityId,
          status: fix.status,
          createdAt: fix.createdAt,
        },
        message: 'Fix job queued successfully',
      };
    }
  );

  // ── POST /api/fixes/batch ─────────────────────────────────
  // Trigger fixes for all critical/high vulns in a scan
  fastify.post(
    '/batch',
    async (request: FastifyRequest<{ Body: { scanId: string } }>) => {
      const { scanId } = request.body;

      if (!scanId) {
        throw new ValidationError('scanId is required');
      }

      // Verify scan belongs to user
      const [scan] = await fastify.db
        .select()
        .from(scans)
        .where(
          and(eq(scans.id, scanId), eq(scans.userId, request.userId))
        )
        .limit(1);

      if (!scan) {
        throw new NotFoundError('Scan', scanId);
      }

      // Get critical/high vulnerabilities
      const vulns = await fastify.db
        .select()
        .from(vulnerabilities)
        .where(
          and(
            eq(vulnerabilities.scanId, scanId),
            inArray(vulnerabilities.severity, ['critical', 'high'])
          )
        );

      const fixRecords = [];

      for (const vuln of vulns) {
        const [fix] = await fastify.db
          .insert(fixes)
          .values({
            vulnerabilityId: vuln.id,
            scanId,
            userId: request.userId,
            status: 'pending',
          })
          .returning();

        const jobData: FixJobData = {
          fixId: fix.id,
          vulnerabilityId: vuln.id,
          scanId,
          userId: request.userId,
        };

        await fastify.fixQueue.add(`fix-${fix.id}`, jobData, {
          priority: vuln.severity === 'critical' ? 1 : 2,
        });

        fixRecords.push(fix);
      }

      fastify.log.info(
        { scanId, fixCount: fixRecords.length },
        'Batch fix jobs enqueued'
      );

      return {
        fixes: fixRecords.map((f) => ({
          id: f.id,
          vulnerabilityId: f.vulnerabilityId,
          status: f.status,
        })),
        total: fixRecords.length,
        message: `${fixRecords.length} fix jobs queued`,
      };
    }
  );

  // ── GET /api/fixes/:id ────────────────────────────────────
  // Get fix status, patch diff, and PR URL
  fastify.get(
    '/:id',
    async (request: FastifyRequest<{ Params: { id: string } }>) => {
      const { id } = request.params;

      const [result] = await fastify.db
        .select({
          fix: fixes,
          vulnerability: vulnerabilities,
        })
        .from(fixes)
        .leftJoin(vulnerabilities, eq(fixes.vulnerabilityId, vulnerabilities.id))
        .where(
          and(eq(fixes.id, id), eq(fixes.userId, request.userId))
        )
        .limit(1);

      if (!result) {
        throw new NotFoundError('Fix', id);
      }

      return { 
        fix: {
          ...result.fix,
          vulnerability: result.vulnerability
        }
      };
    }
  );
}
