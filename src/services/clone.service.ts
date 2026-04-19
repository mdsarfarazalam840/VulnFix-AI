import { simpleGit, SimpleGit } from 'simple-git';
import { sandbox } from '../utils/sandbox.js';
import { logger } from '../utils/logger.js';
import { ScanError } from '../utils/errors.js';

/**
 * Clone service: clones repositories into isolated sandbox directories.
 */
export class CloneService {
  /**
   * Clone a repository into a new sandbox directory.
   * @param cloneUrl - HTTPS clone URL (with token if private)
   * @param accessToken - GitHub access token for authentication
   * @returns Path to the cloned repository
   */
  async cloneRepo(cloneUrl: string, accessToken: string): Promise<string> {
    const sandboxPath = await sandbox.create('repo-');

    // Inject token into URL for authentication
    const authenticatedUrl = cloneUrl.replace(
      'https://',
      `https://x-access-token:${accessToken}@`
    );

    const git: SimpleGit = simpleGit();

    try {
      logger.info({ sandboxPath }, 'Cloning repository...');

      await git.clone(authenticatedUrl, sandboxPath, [
        '--depth', '1',          // Shallow clone for speed
        '--single-branch',       // Only the default branch
      ]);

      // Verify clone succeeded
      const repoGit = simpleGit(sandboxPath);
      const log = await repoGit.log({ maxCount: 1 });

      logger.info(
        { sandboxPath, latestCommit: log.latest?.hash },
        'Repository cloned successfully'
      );

      // Check size constraints
      if (await sandbox.exceedsLimit(sandboxPath)) {
        await sandbox.cleanup(sandboxPath);
        throw new ScanError('Repository exceeds maximum allowed size');
      }

      return sandboxPath;
    } catch (error) {
      // Cleanup on failure
      await sandbox.cleanup(sandboxPath);

      if (error instanceof ScanError) throw error;

      logger.error({ error }, 'Failed to clone repository');
      throw new ScanError('Failed to clone repository');
    }
  }

  /**
   * Create a new branch in a cloned repository.
   */
  async createBranch(repoPath: string, branchName: string): Promise<void> {
    const git = simpleGit(repoPath);
    await git.checkoutLocalBranch(branchName);
    logger.debug({ repoPath, branchName }, 'Branch created locally');
  }

  /**
   * Stage, commit, and push changes.
   */
  async commitAndPush(
    repoPath: string,
    message: string,
    branchName: string
  ): Promise<void> {
    const git = simpleGit(repoPath);

    // Set git identity (required inside Docker containers with no global config)
    await git.addConfig('user.email', 'vulnfix-ai@automated.bot');
    await git.addConfig('user.name', 'VulnFix AI');

    await git.add('.');
    await git.commit(message);
    await git.push('origin', branchName);

    logger.info({ repoPath, branchName }, 'Changes committed and pushed');
  }

  /**
   * Cleanup the sandbox directory.
   */
  async cleanup(sandboxPath: string): Promise<void> {
    await sandbox.cleanup(sandboxPath);
  }
}

export const cloneService = new CloneService();
