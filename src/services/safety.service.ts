import { execFile } from 'node:child_process';
import { access, readFile, constants } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { logger } from '../utils/logger.js';
import type { SafetyCheckResult, SafetyReport } from '../types/index.js';

const execFileAsync = promisify(execFile);

/**
 * Safety validation service: runs build, test, and lint checks
 * on patched code to ensure the fix doesn't break anything.
 */
export class SafetyService {
  private readonly buildTimeout = 120_000;  // 2 minutes
  private readonly testTimeout = 300_000;   // 5 minutes
  private readonly lintTimeout = 60_000;    // 1 minute

  /**
   * Run all applicable safety checks on a patched repository.
   */
  async runChecks(repoPath: string): Promise<SafetyReport> {
    const checks: SafetyCheckResult[] = [];

    // Read package.json to determine available scripts
    const scripts = await this.getAvailableScripts(repoPath);

    // 1. Build check
    if (scripts.has('build')) {
      const buildResult = await this.runScript(repoPath, 'build', this.buildTimeout);
      checks.push(buildResult);
      if (!buildResult.passed) {
        return { allPassed: false, checks };
      }
    }

    // 2. Test check
    if (scripts.has('test')) {
      const testResult = await this.runScript(repoPath, 'test', this.testTimeout);
      checks.push(testResult);
      if (!testResult.passed) {
        return { allPassed: false, checks };
      }
    }

    // 3. Lint check
    if (scripts.has('lint')) {
      const lintResult = await this.runScript(repoPath, 'lint', this.lintTimeout);
      checks.push(lintResult);
    }

    const allPassed = checks.every((c) => c.passed);

    logger.info(
      {
        allPassed,
        checks: checks.map((c) => ({ step: c.step, passed: c.passed, durationMs: c.durationMs })),
      },
      'Safety checks completed'
    );

    return { allPassed, checks };
  }

  /**
   * Get the set of available npm scripts from package.json.
   */
  private async getAvailableScripts(repoPath: string): Promise<Set<string>> {
    try {
      const pkgPath = join(repoPath, 'package.json');
      await access(pkgPath, constants.R_OK);
      const content = await readFile(pkgPath, 'utf-8');
      const pkg = JSON.parse(content) as { scripts?: Record<string, string> };
      return new Set(Object.keys(pkg.scripts || {}));
    } catch {
      return new Set();
    }
  }

  /**
   * Run a single npm script and capture the result.
   */
  private async runScript(
    repoPath: string,
    script: string,
    timeout: number
  ): Promise<SafetyCheckResult> {
    const stepName = script as SafetyCheckResult['step'];
    const start = Date.now();

    try {
      // First install deps if not already done
      try {
        await execFileAsync('npm', ['install', '--ignore-scripts'], {
          cwd: repoPath,
          timeout: 120_000,
        });
      } catch {
        // Dependencies might already be installed
      }

      const { stdout, stderr } = await execFileAsync(
        'npm',
        ['run', script, '--', '--no-color'],
        {
          cwd: repoPath,
          timeout,
          maxBuffer: 5 * 1024 * 1024, // 5MB
          env: {
            ...process.env,
            CI: 'true',          // Many test runners behave differently in CI
            NODE_ENV: 'test',
          },
        }
      );

      return {
        step: stepName,
        passed: true,
        output: this.truncateOutput(stdout + '\n' + stderr),
        durationMs: Date.now() - start,
      };
    } catch (error: any) {
      return {
        step: stepName,
        passed: false,
        output: this.truncateOutput(
          (error.stdout || '') + '\n' + (error.stderr || '') + '\n' + (error.message || '')
        ),
        durationMs: Date.now() - start,
      };
    }
  }

  /**
   * Truncate output to avoid storing massive logs.
   */
  private truncateOutput(output: string, maxLen: number = 5000): string {
    if (output.length <= maxLen) return output;
    return output.slice(0, maxLen) + '\n... (truncated)';
  }
}

export const safetyService = new SafetyService();
