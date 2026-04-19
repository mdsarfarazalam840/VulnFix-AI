import { Worker, Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { scans, vulnerabilities, repositories, users } from '../db/schema.js';
import { cloneService } from '../services/clone.service.js';
import { scanService } from '../services/scan.service.js';
import { decrypt } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';
import type { ScanJobData, FixJobData } from '../types/index.js';

/**
 * Scan worker: processes scan jobs from the queue.
 * Pipeline: clone → scan → normalize → save → enqueue fixes
 */
export function createScanWorker(connection: Redis): Worker {
  const worker = new Worker<ScanJobData>(
    'scan-queue',
    async (job: Job<ScanJobData>) => {
      const { scanId, repoId, userId } = job.data;
      logger.info({ scanId, repoId, jobId: job.id }, 'Processing scan job');

      let sandboxPath: string | undefined;

      try {
        // 1. Update scan status → running
        await db
          .update(scans)
          .set({ status: 'running', startedAt: new Date() })
          .where(eq(scans.id, scanId));

        // 2. Fetch repo and user details
        const [repo] = await db
          .select()
          .from(repositories)
          .where(eq(repositories.id, repoId))
          .limit(1);

        if (!repo) throw new Error(`Repository ${repoId} not found`);

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);

        if (!user) throw new Error(`User ${userId} not found`);

        const accessToken = decrypt(user.accessToken);

        // 3. Clone repository into sandbox
        const cloneUrl = `https://github.com/${repo.fullName}.git`;
        sandboxPath = await cloneService.cloneRepo(cloneUrl, accessToken);

        await db
          .update(scans)
          .set({ sandboxPath })
          .where(eq(scans.id, scanId));

        // 4. Run all applicable scanners
        const results = await scanService.runAllScanners(sandboxPath);

        // 5. Save vulnerabilities to database
        if (results.length > 0) {
          await db.insert(vulnerabilities).values(
            results.map((r) => ({
              scanId,
              scanner: r.scanner,
              severity: r.severity,
              title: r.title,
              description: r.description,
              filePath: r.filePath || null,
              lineStart: r.lineStart || null,
              lineEnd: r.lineEnd || null,
              cwe: r.cwe || null,
              recommendation: r.recommendation || null,
              rawJson: r.rawJson,
            }))
          );
        }

        // 6. Update scan status → completed
        await db
          .update(scans)
          .set({
            status: 'completed',
            completedAt: new Date(),
            vulnCount: results.length,
          })
          .where(eq(scans.id, scanId));

        // 7. Update repository last scanned timestamp
        await db
          .update(repositories)
          .set({ lastScannedAt: new Date() })
          .where(eq(repositories.id, repoId));

        logger.info(
          { scanId, vulnerabilities: results.length },
          'Scan completed successfully'
        );

        return { vulnerabilities: results.length };
      } catch (error) {
        logger.error({ error, scanId }, 'Scan job failed');

        await db
          .update(scans)
          .set({
            status: 'failed',
            completedAt: new Date(),
            error: error instanceof Error ? error.message : 'Unknown error',
          })
          .where(eq(scans.id, scanId));

        throw error;
      } finally {
        // Cleanup sandbox (keep it if fixes are pending)
        // We'll clean up later after fixes are done
        if (sandboxPath) {
          // Don't cleanup yet — fix worker may need the sandbox
          logger.debug({ sandboxPath }, 'Sandbox preserved for potential fixes');
        }
      }
    },
    {
      connection,
      concurrency: 3,
      limiter: {
        max: 5,
        duration: 60_000, // Max 5 scans per minute
      },
    }
  );

  worker.on('completed', (job) => {
    logger.info({ jobId: job?.id }, 'Scan job completed');
  });

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, error: err.message }, 'Scan job failed');
  });

  worker.on('error', (err) => {
    logger.error({ error: err }, 'Scan worker error');
  });

  return worker;
}
