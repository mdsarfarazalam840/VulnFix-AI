import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { applyPatch } from 'diff';
import { logger } from '../utils/logger.js';
import { PatchError } from '../utils/errors.js';

/**
 * Safely apply a unified diff patch to a file in a sandbox.
 * Supports three strategies:
 *   1. Standard `diff` library applyPatch
 *   2. Manual line-based patch (add/remove lines)
 *   3. JSON dependency version update (for package.json files)
 */
export class PatchApplier {
  private backups: Map<string, string> = new Map();

  /**
   * Apply a unified diff to a file in the repository.
   * Creates a backup for rollback capability.
   */
  async applyDiff(
    repoPath: string,
    filePath: string,
    diffContent: string
  ): Promise<boolean> {
    const absolutePath = join(repoPath, filePath);
    const backupPath = `${absolutePath}.bak`;

    try {
      if (!existsSync(absolutePath)) {
        throw new PatchError(`File not found: ${filePath}`);
      }

      const originalContent = await readFile(absolutePath, 'utf-8');

      // Create backup
      await copyFile(absolutePath, backupPath);
      this.backups.set(absolutePath, backupPath);

      // ── Strategy 1: standard diff library ──────────────────────
      const fixedDiff = this.fixHunkHeaders(diffContent);
      let patched: string | boolean = false;

      // Try with fixed headers first
      try {
        patched = applyPatch(originalContent, fixedDiff);
      } catch (e) {
        logger.debug({ error: e }, 'applyPatch threw with fixedDiff');
      }

      // Try with raw diff
      if (patched === false) {
        try {
          patched = applyPatch(originalContent, diffContent);
        } catch (e) {
          logger.debug({ error: e }, 'applyPatch threw with raw diff');
        }
      }

      // Try with fuzzFactor
      if (patched === false) {
        try {
          patched = applyPatch(originalContent, fixedDiff, { fuzzFactor: 3 });
        } catch (e) {
          logger.debug({ error: e }, 'applyPatch threw with fuzzFactor');
        }
      }

      if (typeof patched === 'string' && patched.trim().length > 0) {
        await writeFile(absolutePath, patched, 'utf-8');
        logger.info({ filePath, strategy: 'diff-library' }, 'Patch applied successfully');
        return true;
      }

      // ── Strategy 2: manual line-based patch ────────────────────
      logger.warn({ filePath }, 'Standard diff apply failed, trying manual patch');
      const manualResult = this.manualPatch(originalContent, fixedDiff)
        || this.manualPatch(originalContent, diffContent);

      if (manualResult && manualResult.trim().length > 0) {
        await writeFile(absolutePath, manualResult, 'utf-8');
        logger.info({ filePath, strategy: 'manual-patch' }, 'Patch applied successfully');
        return true;
      }

      // ── Strategy 3: JSON dependency update (package.json) ──────
      if (filePath.endsWith('package.json')) {
        logger.warn({ filePath }, 'Manual patch failed, trying JSON dependency update');
        const jsonResult = this.jsonDependencyPatch(originalContent, diffContent);

        if (jsonResult && jsonResult.trim().length > 0) {
          await writeFile(absolutePath, jsonResult, 'utf-8');
          logger.info({ filePath, strategy: 'json-dependency' }, 'Patch applied successfully');
          return true;
        }
      }

      // All strategies failed — log the diff for debugging
      logger.error(
        { filePath, diffPreview: diffContent.slice(0, 500) },
        'All patch strategies failed'
      );
      throw new PatchError(`Failed to apply patch to ${filePath}`);
    } catch (error) {
      await this.rollbackFile(absolutePath);

      if (error instanceof PatchError) throw error;
      throw new PatchError(
        `Failed to apply patch to ${filePath}: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  // ─── STRATEGY 2: manual line-based patch ───────────────────────

  /**
   * Manual line-based patch application.
   * Parses hunk headers to find the right position, then applies
   * add (+) / remove (-) / context ( ) lines.
   */
  private manualPatch(original: string, diff: string): string | null {
    try {
      const originalLines = original.split('\n');
      const diffLines = diff.split('\n');
      const result = [...originalLines];

      let offset = 0; // tracks how many lines we've inserted/removed
      let inHunk = false;
      let hunkOrigStart = 0; // 0-indexed position in original
      let cursor = 0;        // current position within the hunk (original-side)
      let applied = false;

      for (const dl of diffLines) {
        // Skip file headers
        if (dl.startsWith('---') || dl.startsWith('+++') || dl.startsWith('diff ')) {
          continue;
        }

        // Parse hunk header @@ -OLD,COUNT +NEW,COUNT @@
        const hunkMatch = dl.match(/^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/);
        if (hunkMatch) {
          hunkOrigStart = parseInt(hunkMatch[1], 10) - 1; // convert to 0-index
          cursor = 0;
          inHunk = true;
          continue;
        }

        if (!inHunk) continue;

        const pos = hunkOrigStart + cursor + offset;

        if (dl.startsWith('-')) {
          // Remove line — verify it matches (fuzzy: trim whitespace)
          const expected = dl.slice(1);
          if (
            pos < result.length &&
            (result[pos] === expected || result[pos].trim() === expected.trim())
          ) {
            result.splice(pos, 1);
            offset--;
            applied = true;
          } else {
            // Try to find the line nearby (within ±3 lines)
            let found = false;
            for (let scan = Math.max(0, pos - 3); scan <= Math.min(result.length - 1, pos + 3); scan++) {
              if (result[scan].trim() === expected.trim()) {
                result.splice(scan, 1);
                offset--;
                applied = true;
                found = true;
                break;
              }
            }
            if (!found) {
              logger.debug({ expected: expected.trim(), pos }, 'Could not find line to remove');
              // Continue instead of aborting — partial patch is better than none
              cursor++;
            }
          }
        } else if (dl.startsWith('+')) {
          // Add line
          const newLine = dl.slice(1);
          result.splice(pos, 0, newLine);
          offset++;
          cursor++;
          applied = true;
        } else if (dl.startsWith(' ') || dl === '') {
          // Context line — just advance
          cursor++;
        } else if (dl.startsWith('\\')) {
          // "\ No newline at end of file" — skip
        }
      }

      return applied ? result.join('\n') : null;
    } catch (e) {
      logger.debug({ error: e }, 'manualPatch threw');
      return null;
    }
  }

  // ─── STRATEGY 3: JSON dependency version update ────────────────

  /**
   * For package.json files, parse the diff to extract version changes
   * and apply them directly to the JSON structure.
   */
  private jsonDependencyPatch(original: string, diff: string): string | null {
    try {
      const pkg = JSON.parse(original);
      const diffLines = diff.split('\n');
      let modified = false;

      for (const line of diffLines) {
        // Look for lines like: +"esbuild": "^0.25.0",  or  +    "esbuild": ">=0.25.0"
        if (line.startsWith('+') && !line.startsWith('+++')) {
          const depMatch = line.match(/^\+\s*"([^"]+)"\s*:\s*"([^"]+)"/);
          if (depMatch) {
            const [, depName, newVersion] = depMatch;

            // Try to find & update in all dependency groups
            for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
              if (pkg[group] && typeof pkg[group][depName] === 'string') {
                logger.info(
                  { dep: depName, from: pkg[group][depName], to: newVersion, group },
                  'Updating dependency version via JSON strategy'
                );
                pkg[group][depName] = newVersion;
                modified = true;
              }
            }

            // If the dep doesn't exist yet, check for a corresponding remove line
            // and add it to the appropriate group
            if (!modified) {
              // Check the remove lines to see which group it was in
              for (const removeLine of diffLines) {
                if (removeLine.startsWith('-') && !removeLine.startsWith('---')) {
                  const removeMatch = removeLine.match(/^-\s*"([^"]+)"\s*:\s*"([^"]+)"/);
                  if (removeMatch && removeMatch[1] === depName) {
                    // Same dep, different version — find its group
                    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
                      if (pkg[group] && typeof pkg[group][depName] === 'string') {
                        pkg[group][depName] = newVersion;
                        modified = true;
                        break;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      if (modified) {
        // Preserve original indentation
        const indentMatch = original.match(/^(\s+)"/m);
        const indent = indentMatch ? indentMatch[1].length : 2;
        return JSON.stringify(pkg, null, indent) + '\n';
      }

      return null;
    } catch (e) {
      logger.debug({ error: e }, 'jsonDependencyPatch threw');
      return null;
    }
  }

  // ─── Hunk header fixer ─────────────────────────────────────────

  /**
   * Fixes invalid hunk headers output by AI models (wrong line counts).
   * Recounts the actual add/remove/context lines per hunk.
   */
  private fixHunkHeaders(diff: string): string {
    const lines = diff.split(/\r?\n/);
    const result: string[] = [];

    let currentHunkHeaderIndex = -1;
    let removeCount = 0;
    let addCount = 0;
    let oldStart = '1';
    let newStart = '1';
    let headerSuffix = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
      if (match) {
        // Flush previous hunk
        if (currentHunkHeaderIndex !== -1) {
          result[currentHunkHeaderIndex] = `@@ -${oldStart},${removeCount} +${newStart},${addCount} @@${headerSuffix}`;
        }

        oldStart = match[1];
        newStart = match[2];
        headerSuffix = match[3] || '';
        currentHunkHeaderIndex = result.length;
        removeCount = 0;
        addCount = 0;
        result.push(line); // placeholder — will be overwritten
      } else {
        result.push(line);
        if (currentHunkHeaderIndex !== -1) {
          if (line.startsWith('-') && !line.startsWith('---')) {
            removeCount++;
          } else if (line.startsWith('+') && !line.startsWith('+++')) {
            addCount++;
          } else if (line.startsWith(' ') || (line === '' && i < lines.length - 1)) {
            removeCount++;
            addCount++;
          } else if (line.startsWith('\\')) {
            // "\ No newline at end of file" — ignore
          } else if (line.startsWith('---') || line.startsWith('+++')) {
            // File header inside hunk region — flush hunk counts
            if (currentHunkHeaderIndex !== -1) {
              result[currentHunkHeaderIndex] = `@@ -${oldStart},${removeCount} +${newStart},${addCount} @@${headerSuffix}`;
              currentHunkHeaderIndex = -1;
            }
          }
        }
      }
    }

    // Flush final hunk
    if (currentHunkHeaderIndex !== -1) {
      result[currentHunkHeaderIndex] = `@@ -${oldStart},${removeCount} +${newStart},${addCount} @@${headerSuffix}`;
    }

    return result.join('\n');
  }

  // ─── Rollback helpers ──────────────────────────────────────────

  async rollbackFile(absolutePath: string): Promise<void> {
    const backupPath = this.backups.get(absolutePath);
    if (backupPath && existsSync(backupPath)) {
      await copyFile(backupPath, absolutePath);
      logger.info({ file: absolutePath }, 'File rolled back from backup');
    }
  }

  async rollbackAll(): Promise<void> {
    for (const [filePath, backupPath] of this.backups) {
      try {
        if (existsSync(backupPath)) {
          await copyFile(backupPath, filePath);
        }
      } catch (error) {
        logger.error({ error, filePath }, 'Failed to rollback file');
      }
    }
    logger.info({ fileCount: this.backups.size }, 'All files rolled back');
    this.backups.clear();
  }

  async cleanupBackups(): Promise<void> {
    for (const [, backupPath] of this.backups) {
      try {
        const { rm } = await import('node:fs/promises');
        await rm(backupPath, { force: true });
      } catch {
        // Best effort
      }
    }
    this.backups.clear();
  }
}
