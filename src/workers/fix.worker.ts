import { Worker, Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { fixes, vulnerabilities, scans, repositories, users } from '../db/schema.js';
import { fixService } from '../services/fix.service.js';
import { cloneService } from '../services/clone.service.js';
import { decrypt } from '../utils/crypto.js';
import { logger } from '../utils/logger.js';
import type { FixJobData } from '../types/index.js';

/**
 * Fix worker: processes AI fix jobs from the queue.
 * Pipeline: load context → generate patch → apply → validate → PR
 */
export function createFixWorker(connection: Redis): Worker {
  const worker = new Worker<FixJobData>(
    'fix-queue',
    async (job: Job<FixJobData>) => {
      const { fixId, vulnerabilityId, scanId, userId } = job.data;
      logger.info({ fixId, vulnerabilityId, jobId: job.id }, 'Processing fix job');

      try {
        // 1. Load context
        const [scan] = await db
          .select()
          .from(scans)
          .where(eq(scans.id, scanId))
          .limit(1);

        if (!scan) throw new Error(`Scan ${scanId} not found`);

        const [repo] = await db
          .select()
          .from(repositories)
          .where(eq(repositories.id, scan.repoId))
          .limit(1);

        if (!repo) throw new Error(`Repository not found for scan ${scanId}`);

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);

        if (!user) throw new Error(`User ${userId} not found`);

        const accessToken = decrypt(user.accessToken);

        // 2. Determine sandbox path
        //    Reuse scan's sandbox if it still exists, otherwise re-clone
        let sandboxPath = scan.sandboxPath;
        if (!sandboxPath) {
          const cloneUrl = `https://github.com/${repo.fullName}.git`;
          sandboxPath = await cloneService.cloneRepo(cloneUrl, accessToken);
        }

        // 3. Parse owner/repo from full name
        const [owner, repoName] = repo.fullName.split('/');

        // 4. Execute the fix workflow
        await fixService.executeFix({
          fixId,
          vulnerabilityId,
          sandboxPath,
          accessToken,
          owner,
          repo: repoName,
          defaultBranch: repo.defaultBranch,
        });

        logger.info({ fixId }, 'Fix job completed successfully');
        return { fixId, status: 'pr_created' };
      } catch (error) {
        logger.error({ error, fixId }, 'Fix job failed');

        await db
          .update(fixes)
          .set({
            status: 'failed',
            completedAt: new Date(),
            error: error instanceof Error ? error.message : 'Unknown error',
          })
          .where(eq(fixes.id, fixId));

        throw error;
      }
    },
    {
      connection,
      concurrency: 2,  // Limit concurrent AI calls
      limiter: {
        max: 10,
        duration: 60_000, // Max 10 fix jobs per minute
      },
    }
  );

  worker.on('completed', (job) => {
    logger.info({ jobId: job?.id }, 'Fix job completed');
  });

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, error: err.message }, 'Fix job failed');
  });

  worker.on('error', (err) => {
    logger.error({ error: err }, 'Fix worker error');
  });

  return worker;
}
