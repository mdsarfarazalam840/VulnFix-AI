import { Octokit } from 'octokit';
import { logger } from '../utils/logger.js';
import { GitHubError } from '../utils/errors.js';
import type { PullRequestData, PullRequestResult } from '../types/index.js';

/**
 * GitHub API service: wraps Octokit for repo, branch, and PR operations.
 */
export class GitHubService {
  private octokit: Octokit;

  constructor(accessToken: string) {
    this.octokit = new Octokit({ auth: accessToken });
  }

  /**
   * List authenticated user's repositories.
   */
  async listRepos(page: number = 1, perPage: number = 30) {
    try {
      const { data } = await this.octokit.rest.repos.listForAuthenticatedUser({
        sort: 'updated',
        direction: 'desc',
        per_page: perPage,
        page,
      });
      return data;
    } catch (error) {
      logger.error({ error }, 'Failed to list repos');
      throw new GitHubError('Failed to fetch repositories from GitHub');
    }
  }

  /**
   * Get a single repository's details.
   */
  async getRepo(owner: string, repo: string) {
    try {
      const { data } = await this.octokit.rest.repos.get({ owner, repo });
      return data;
    } catch (error) {
      logger.error({ error, owner, repo }, 'Failed to get repo');
      throw new GitHubError(`Failed to fetch repository ${owner}/${repo}`);
    }
  }

  /**
   * Get the clone URL with authentication token embedded.
   */
  getAuthenticatedCloneUrl(cloneUrl: string): string {
    const token = (this.octokit as any).auth;
    // The Octokit auth is stored internally; we need the raw token
    // We reconstruct from the clone URL
    return cloneUrl.replace('https://', `https://x-access-token:${token}@`);
  }

  /**
   * Create a new branch from the default branch.
   */
  async createBranch(owner: string, repo: string, branchName: string, baseBranch: string) {
    try {
      // Get the SHA of the base branch
      const { data: ref } = await this.octokit.rest.git.getRef({
        owner,
        repo,
        ref: `heads/${baseBranch}`,
      });

      // Create the new branch
      await this.octokit.rest.git.createRef({
        owner,
        repo,
        ref: `refs/heads/${branchName}`,
        sha: ref.object.sha,
      });

      logger.info({ owner, repo, branchName }, 'Branch created');
      return ref.object.sha;
    } catch (error) {
      logger.error({ error, owner, repo, branchName }, 'Failed to create branch');
      throw new GitHubError(`Failed to create branch ${branchName}`);
    }
  }

  /**
   * Create or update a file on a specific branch.
   */
  async commitFile(
    owner: string,
    repo: string,
    branch: string,
    filePath: string,
    content: string,
    message: string,
    existingSha?: string
  ) {
    try {
      const params: any = {
        owner,
        repo,
        path: filePath,
        message,
        content: Buffer.from(content).toString('base64'),
        branch,
      };

      if (existingSha) {
        params.sha = existingSha;
      }

      const { data } = await this.octokit.rest.repos.createOrUpdateFileContents(params);
      return data;
    } catch (error) {
      logger.error({ error, owner, repo, filePath }, 'Failed to commit file');
      throw new GitHubError(`Failed to commit file ${filePath}`);
    }
  }

  /**
   * Get the SHA of a file on a specific branch (needed for updates).
   */
  async getFileSha(owner: string, repo: string, branch: string, filePath: string): Promise<string | null> {
    try {
      const { data } = await this.octokit.rest.repos.getContent({
        owner,
        repo,
        path: filePath,
        ref: branch,
      });

      if (!Array.isArray(data) && data.type === 'file') {
        return data.sha;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Create a pull request.
   */
  async createPR(
    owner: string,
    repo: string,
    pr: PullRequestData
  ): Promise<PullRequestResult> {
    try {
      const { data } = await this.octokit.rest.pulls.create({
        owner,
        repo,
        title: pr.title,
        body: pr.body,
        head: pr.head,
        base: pr.base,
      });

      // Add labels
      if (pr.labels.length > 0) {
        try {
          await this.octokit.rest.issues.addLabels({
            owner,
            repo,
            issue_number: data.number,
            labels: pr.labels,
          });
        } catch {
          // Labels might not exist, that's ok
          logger.warn({ labels: pr.labels }, 'Failed to add some labels to PR');
        }
      }

      logger.info(
        { owner, repo, prNumber: data.number },
        'Pull request created'
      );

      return {
        url: data.url,
        number: data.number,
        htmlUrl: data.html_url,
      };
    } catch (error) {
      logger.error({ error, owner, repo }, 'Failed to create PR');
      throw new GitHubError('Failed to create pull request');
    }
  }
}
