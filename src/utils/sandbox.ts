import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync } from 'node:fs';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Manages temporary sandbox directories for cloned repositories.
 * Each scan/fix gets an isolated directory that is cleaned up after use.
 */
export class Sandbox {
  private readonly baseDir: string;

  constructor() {
    this.baseDir = env.TEMP_DIR;
    if (!existsSync(this.baseDir)) {
      mkdirSync(this.baseDir, { recursive: true });
    }
  }

  /**
   * Create a new isolated sandbox directory.
   * @param prefix - Optional prefix for the directory name
   * @returns Absolute path to the new sandbox directory
   */
  async create(prefix: string = 'scan-'): Promise<string> {
    const sandboxPath = await mkdtemp(join(this.baseDir, prefix));
    logger.debug({ sandboxPath }, 'Sandbox created');
    return sandboxPath;
  }

  /**
   * Remove a sandbox directory and all its contents.
   * @param sandboxPath - Path to the sandbox to remove
   */
  async cleanup(sandboxPath: string): Promise<void> {
    try {
      await rm(sandboxPath, { recursive: true, force: true });
      logger.debug({ sandboxPath }, 'Sandbox cleaned up');
    } catch (error) {
      logger.warn({ sandboxPath, error }, 'Failed to cleanup sandbox');
    }
  }

  /**
   * Get the size of a sandbox directory in MB.
   * @param sandboxPath - Path to the sandbox
   * @returns Size in megabytes
   */
  async getSize(sandboxPath: string): Promise<number> {
    try {
      const stats = await stat(sandboxPath);
      return stats.size / (1024 * 1024);
    } catch {
      return 0;
    }
  }

  /**
   * Check if a sandbox exceeds the maximum allowed size.
   * @param sandboxPath - Path to the sandbox
   * @returns True if the sandbox is too large
   */
  async exceedsLimit(sandboxPath: string): Promise<boolean> {
    const sizeMb = await this.getSize(sandboxPath);
    return sizeMb > env.MAX_CLONE_SIZE_MB;
  }
}

export const sandbox = new Sandbox();
