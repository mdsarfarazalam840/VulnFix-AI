import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db } from '../db/index.js';
import { vulnerabilities, fixes } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { generatePatch } from '../ai/patch-generator.js';
import { PatchApplier } from '../ai/patch-applier.js';
import { safetyService } from './safety.service.js';
import { prService } from './pr.service.js';
import { logger } from '../utils/logger.js';
import { PatchError } from '../utils/errors.js';
import type { PatchRequest } from '../types/index.js';

/**
 * Fix service: orchestrates the full AI fix lifecycle.
 * Generate patch → Apply → Validate → Create PR
 */
export class FixService {
  /**
   * Execute the full fix workflow for a single vulnerability.
   */
  async executeFix(params: {
    fixId: string;
    vulnerabilityId: string;
    sandboxPath: string;
    accessToken: string;
    owner: string;
    repo: string;
    defaultBranch: string;
  }): Promise<void> {
    const { fixId, vulnerabilityId, sandboxPath } = params;

    // 1. Load vulnerability details
    const [vuln] = await db
      .select()
      .from(vulnerabilities)
      .where(eq(vulnerabilities.id, vulnerabilityId))
      .limit(1);

    if (!vuln) {
      throw new PatchError(`Vulnerability ${vulnerabilityId} not found`);
    }

    // 2. Update status → generating
    await this.updateFixStatus(fixId, 'generating');

    // 3. Read the vulnerable file content
    let fileContent = '';
    if (vuln.filePath) {
      try {
        const filePath = join(sandboxPath, vuln.filePath);
        fileContent = await readFile(filePath, 'utf-8');
      } catch {
        logger.warn({ filePath: vuln.filePath }, 'Could not read vulnerable file');
      }
    }

    // 4. Generate AI patch
    const patchRequest: PatchRequest = {
      vulnerabilityTitle: vuln.title,
      severity: vuln.severity,
      description: vuln.description,
      cwe: vuln.cwe || undefined,
      filePath: vuln.filePath || 'package.json',
      fileContent,
      lineStart: vuln.lineStart || undefined,
      lineEnd: vuln.lineEnd || undefined,
      recommendation: vuln.recommendation || undefined,
    };

    const patchResult = await generatePatch(patchRequest);

    // Save the generated patch
    await db
      .update(fixes)
      .set({
        patchDiff: patchResult.diff,
        explanation: patchResult.explanation,
        aiModel: patchResult.model,
        tokensUsed: patchResult.tokensUsed,
      })
      .where(eq(fixes.id, fixId));

    // 5. Update status → applying
    await this.updateFixStatus(fixId, 'applying');

    // 6. Apply the patch
    const applier = new PatchApplier();
    const targetFile = vuln.filePath || 'package.json';

    try {
      await applier.applyDiff(sandboxPath, targetFile, patchResult.diff);
    } catch (error) {
      await applier.rollbackAll();
      throw error;
    }

    // 7. Update status → validating
    await this.updateFixStatus(fixId, 'validating');

    // 8. Run safety checks
    const safetyReport = await safetyService.runChecks(sandboxPath);

    await db
      .update(fixes)
      .set({
        safetyReport: safetyReport as any,
      })
      .where(eq(fixes.id, fixId));

    if (!safetyReport.allPassed) {
      // Rollback the patch
      await applier.rollbackAll();

      const failedChecks = safetyReport.checks
        .filter((c) => !c.passed)
        .map((c) => c.step)
        .join(', ');

      throw new PatchError(`Safety checks failed: ${failedChecks}`);
    }

    // 9. Clean up backups (patch is validated)
    await applier.cleanupBackups();

    // 10. Create PR
    const branchName = prService.generateBranchName(vuln.id, vuln.title);
    const commitMessage = prService.generateCommitMessage({
      title: vuln.title,
      severity: vuln.severity,
      scanner: vuln.scanner,
      cwe: vuln.cwe || undefined,
      aiModel: patchResult.model,
    });

    const prBody = prService.generatePRBody({
      title: vuln.title,
      severity: vuln.severity,
      description: vuln.description,
      scanner: vuln.scanner,
      cwe: vuln.cwe || undefined,
      filePath: vuln.filePath || undefined,
      diff: patchResult.diff,
      explanation: patchResult.explanation,
      confidence: patchResult.confidence,
      safetyReport,
    });

    const prResult = await prService.createFixPR({
      accessToken: params.accessToken,
      owner: params.owner,
      repo: params.repo,
      defaultBranch: params.defaultBranch,
      branchName,
      repoPath: sandboxPath,
      commitMessage,
      prTitle: vuln.title,
      prBody,
      severity: vuln.severity,
    });

    // 11. Update fix record with PR details
    await db
      .update(fixes)
      .set({
        status: 'pr_created',
        prUrl: prResult.htmlUrl,
        prNumber: prResult.number,
        branchName,
        completedAt: new Date(),
      })
      .where(eq(fixes.id, fixId));

    logger.info(
      { fixId, prUrl: prResult.htmlUrl },
      'Fix completed successfully with PR created'
    );
  }

  /**
   * Update fix status in the database.
   */
  private async updateFixStatus(
    fixId: string,
    status: 'generating' | 'applying' | 'validating' | 'pr_created' | 'failed'
  ): Promise<void> {
    const updates: any = { status };
    if (status === 'generating') {
      updates.startedAt = new Date();
    }
    await db.update(fixes).set(updates).where(eq(fixes.id, fixId));
  }
}

export const fixService = new FixService();
