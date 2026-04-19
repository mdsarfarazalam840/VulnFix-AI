import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BaseScanner } from './base.scanner.js';
import { logger } from '../utils/logger.js';
import type { ScanResult, ScannerType } from '../types/index.js';

const execFileAsync = promisify(execFile);

interface SemgrepFinding {
  check_id: string;
  path: string;
  start: { line: number; col: number };
  end: { line: number; col: number };
  extra: {
    message: string;
    severity: string;
    metadata?: {
      cwe?: string[];
      confidence?: string;
      impact?: string;
      category?: string;
      technology?: string[];
      references?: string[];
    };
    fix?: string;
    lines?: string;
  };
}

interface SemgrepOutput {
  results: SemgrepFinding[];
  errors: Array<{ message: string }>;
}

/**
 * Semgrep scanner: runs `semgrep scan --json` and normalizes results.
 */
export class SemgrepScanner extends BaseScanner {
  name: ScannerType = 'semgrep';

  async detect(_repoPath: string): Promise<boolean> {
    // Check if semgrep is installed
    try {
      await execFileAsync('semgrep', ['--version'], { timeout: 10_000 });
      return true;
    } catch {
      logger.warn('Semgrep not installed, skipping scanner');
      return false;
    }
  }

  async scan(repoPath: string): Promise<ScanResult[]> {
    logger.info({ repoPath }, 'Running semgrep scan...');

    let output: string;
    try {
      const result = await execFileAsync(
        'semgrep',
        [
          'scan',
          '--json',
          '--config', 'auto',
          '--severity', 'WARNING',  // WARNING and ERROR only
          '--no-git-ignore',
          '--timeout', '60',
          repoPath,
        ],
        {
          timeout: 300_000,         // 5 minute timeout
          maxBuffer: 20 * 1024 * 1024, // 20MB buffer
        }
      );
      output = result.stdout;
    } catch (error: any) {
      // Semgrep may return non-zero with findings
      if (error.stdout) {
        output = error.stdout;
      } else {
        logger.error({ error }, 'Semgrep scan failed');
        return [];
      }
    }

    return this.parseOutput(output, repoPath);
  }

  private parseOutput(jsonStr: string, repoPath: string): ScanResult[] {
    const results: ScanResult[] = [];

    try {
      const data: SemgrepOutput = JSON.parse(jsonStr);

      if (data.errors?.length > 0) {
        logger.warn(
          { errors: data.errors.map((e) => e.message) },
          'Semgrep reported errors'
        );
      }

      for (const finding of data.results) {
        // Make file path relative to the repo root
        const filePath = finding.path.startsWith(repoPath)
          ? finding.path.slice(repoPath.length + 1)
          : finding.path;

        const cweEntries = finding.extra.metadata?.cwe;
        const cwe = cweEntries?.[0] || undefined;

        results.push({
          scanner: 'semgrep',
          severity: this.normalizeSeverity(finding.extra.severity),
          title: finding.check_id.split('.').pop() || finding.check_id,
          description: this.truncate(finding.extra.message),
          filePath,
          lineStart: finding.start.line,
          lineEnd: finding.end.line,
          cwe,
          recommendation: finding.extra.fix || undefined,
          rawJson: finding as unknown as Record<string, unknown>,
        });
      }
    } catch (error) {
      logger.error({ error }, 'Failed to parse semgrep output');
    }

    logger.info({ count: results.length }, 'Semgrep scan complete');
    return results;
  }
}

export const semgrepScanner = new SemgrepScanner();
