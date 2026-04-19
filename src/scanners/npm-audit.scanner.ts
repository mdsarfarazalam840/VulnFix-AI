import { execFile } from 'node:child_process';
import { access, constants, readdir } from 'node:fs/promises';
import { join, dirname, relative } from 'node:path';
import { promisify } from 'node:util';
import { BaseScanner } from './base.scanner.js';
import { logger } from '../utils/logger.js';
import type { ScanResult, ScannerType } from '../types/index.js';

const execFileAsync = promisify(execFile);

interface NpmAuditAdvisory {
  name: string;
  severity: string;
  title: string;
  overview?: string;
  recommendation?: string;
  url?: string;
  cwe?: string[];
  findings?: Array<{ version: string; paths: string[] }>;
  via?: Array<{ title?: string; url?: string; severity?: string; cwe?: string[] } | string>;
}

interface NpmAuditOutput {
  advisories?: Record<string, NpmAuditAdvisory>;
  vulnerabilities?: Record<string, {
    name: string;
    severity: string;
    via: Array<{ title?: string; url?: string; severity?: string; cwe?: string[] } | string>;
    effects: string[];
    range: string;
    fixAvailable: boolean | { name: string; version: string };
  }>;
}

/**
 * npm audit scanner: runs `npm audit --json` and normalizes results.
 */
export class NpmAuditScanner extends BaseScanner {
  name: ScannerType = 'npm_audit';

  private async findPackageJsons(dir: string): Promise<string[]> {
    const results: string[] = [];
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...await this.findPackageJsons(fullPath));
        } else if (entry.name === 'package.json') {
          results.push(fullPath);
        }
      }
    } catch {
      // ignore read errors
    }
    return results;
  }

  async detect(repoPath: string): Promise<boolean> {
    const pkgs = await this.findPackageJsons(repoPath);
    return pkgs.length > 0;
  }

  async scan(repoPath: string): Promise<ScanResult[]> {
    logger.info({ repoPath }, 'Running npm audit...');
    const packageFiles = await this.findPackageJsons(repoPath);
    const allResults: ScanResult[] = [];

    for (const pkgFile of packageFiles) {
      const targetDir = dirname(pkgFile);
      const relDir = relative(repoPath, targetDir);

      try {
        await execFileAsync('npm', ['install', '--package-lock-only', '--ignore-scripts'], {
          cwd: targetDir,
          timeout: 120_000,
        });
      } catch {
        logger.warn({ targetDir }, 'npm install failed, attempting audit anyway');
      }

      let output: string;
      try {
        const result = await execFileAsync('npm', ['audit', '--json'], {
          cwd: targetDir,
          timeout: 120_000,
          maxBuffer: 10 * 1024 * 1024,
        });
        output = result.stdout;
      } catch (error: any) {
        if (error.stdout) {
          output = error.stdout;
        } else {
          logger.error({ error, targetDir }, 'npm audit failed completely');
          continue;
        }
      }

      const fileResults = this.parseOutput(output, relDir);
      allResults.push(...fileResults);
    }

    logger.info({ count: allResults.length }, 'npm audit scan complete');
    return allResults;
  }

  private parseOutput(jsonStr: string, relDir: string = ''): ScanResult[] {
    const results: ScanResult[] = [];
    const displayFilePath = relDir ? join(relDir, 'package.json').replace(/\\/g, '/') : 'package.json';

    try {
      const data: NpmAuditOutput = JSON.parse(jsonStr);

      // npm v7+ format with "vulnerabilities" key
      if (data.vulnerabilities) {
        for (const [pkgName, vuln] of Object.entries(data.vulnerabilities)) {
          const viaDetails = vuln.via.filter(
            (v): v is { title?: string; url?: string; severity?: string; cwe?: string[] } =>
              typeof v !== 'string'
          );

          for (const detail of viaDetails) {
            results.push({
              scanner: 'npm_audit',
              severity: this.normalizeSeverity(detail.severity || vuln.severity),
              title: detail.title || `Vulnerability in ${pkgName}`,
              description: this.truncate(
                `Package ${pkgName} (range: ${vuln.range}) has a ${vuln.severity} severity vulnerability. ` +
                `Fix available: ${typeof vuln.fixAvailable === 'boolean' ? vuln.fixAvailable : `upgrade to ${vuln.fixAvailable?.name}@${vuln.fixAvailable?.version}`}`
              ),
              filePath: displayFilePath,
              cwe: detail.cwe?.[0] ? `CWE-${detail.cwe[0]}` : undefined,
              recommendation:
                typeof vuln.fixAvailable === 'object'
                  ? `Upgrade ${vuln.fixAvailable.name} to ${vuln.fixAvailable.version}`
                  : vuln.fixAvailable
                    ? 'Run npm audit fix'
                    : 'Manual review required',
              rawJson: { packageName: pkgName, ...vuln } as Record<string, unknown>,
            });
          }

          // If no detailed via entries, create a generic result
          if (viaDetails.length === 0) {
            results.push({
              scanner: 'npm_audit',
              severity: this.normalizeSeverity(vuln.severity),
              title: `Vulnerability in ${pkgName}`,
              description: this.truncate(
                `Package ${pkgName} (range: ${vuln.range}) has a ${vuln.severity} severity vulnerability.`
              ),
              filePath: displayFilePath,
              recommendation: 'Run npm audit fix',
              rawJson: { packageName: pkgName, ...vuln } as Record<string, unknown>,
            });
          }
        }
      }

      // npm v6 format with "advisories" key
      if (data.advisories) {
        for (const advisory of Object.values(data.advisories)) {
          results.push({
            scanner: 'npm_audit',
            severity: this.normalizeSeverity(advisory.severity),
            title: advisory.title || `Vulnerability in ${advisory.name}`,
            description: this.truncate(advisory.overview || 'No description available'),
            filePath: displayFilePath,
            cwe: advisory.cwe?.[0],
            recommendation: advisory.recommendation || undefined,
            rawJson: advisory as unknown as Record<string, unknown>,
          });
        }
      }
    } catch (error) {
      logger.error({ error }, 'Failed to parse npm audit output');
    }

    return results;
  }
}

export const npmAuditScanner = new NpmAuditScanner();
