import { npmAuditScanner } from '../scanners/npm-audit.scanner.js';
import { semgrepScanner } from '../scanners/semgrep.scanner.js';
import { logger } from '../utils/logger.js';
import type { IScanner, ScanResult } from '../types/index.js';

/**
 * Scan orchestration service: detects applicable scanners, runs them,
 * merges results, and deduplicates findings.
 */
export class ScanService {
  private scanners: IScanner[] = [npmAuditScanner, semgrepScanner];

  /**
   * Run all applicable scanners on a repository.
   * @param repoPath - Absolute path to the cloned repository
   * @returns Merged and deduplicated scan results
   */
  async runAllScanners(repoPath: string): Promise<ScanResult[]> {
    const allResults: ScanResult[] = [];

    // Detect which scanners can run
    const applicable: IScanner[] = [];
    for (const scanner of this.scanners) {
      const canRun = await scanner.detect(repoPath);
      if (canRun) {
        applicable.push(scanner);
        logger.info({ scanner: scanner.name }, 'Scanner is applicable');
      } else {
        logger.info({ scanner: scanner.name }, 'Scanner is not applicable, skipping');
      }
    }

    if (applicable.length === 0) {
      logger.warn({ repoPath }, 'No applicable scanners found');
      return [];
    }

    // Run all applicable scanners in parallel
    const scanPromises = applicable.map(async (scanner) => {
      try {
        const results = await scanner.scan(repoPath);
        logger.info(
          { scanner: scanner.name, findings: results.length },
          'Scanner completed'
        );
        return results;
      } catch (error) {
        logger.error({ error, scanner: scanner.name }, 'Scanner failed');
        return [];
      }
    });

    const results = await Promise.allSettled(scanPromises);

    for (const result of results) {
      if (result.status === 'fulfilled') {
        allResults.push(...result.value);
      }
    }

    // Deduplicate
    const deduplicated = this.deduplicate(allResults);

    logger.info(
      {
        totalRaw: allResults.length,
        deduplicated: deduplicated.length,
        scanners: applicable.map((s) => s.name),
      },
      'Scan orchestration complete'
    );

    return deduplicated;
  }

  /**
   * Remove duplicate findings based on title + filePath + lineStart.
   */
  private deduplicate(results: ScanResult[]): ScanResult[] {
    const seen = new Set<string>();
    const unique: ScanResult[] = [];

    for (const result of results) {
      const key = `${result.title}:${result.filePath || ''}:${result.lineStart || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(result);
      }
    }

    return unique;
  }
}

export const scanService = new ScanService();
