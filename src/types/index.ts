// ─────────────────────────────────────────────────────────────
// Shared TypeScript types and interfaces
// ─────────────────────────────────────────────────────────────

import type { InferSelectModel } from 'drizzle-orm';
import type {
  users,
  repositories,
  scans,
  vulnerabilities,
  fixes,
} from '../db/schema.js';

// ── Database model types ──────────────────────────────────────

export type User = InferSelectModel<typeof users>;
export type Repository = InferSelectModel<typeof repositories>;
export type Scan = InferSelectModel<typeof scans>;
export type Vulnerability = InferSelectModel<typeof vulnerabilities>;
export type Fix = InferSelectModel<typeof fixes>;

// ── Enum types ────────────────────────────────────────────────

export type ScanStatus = 'queued' | 'running' | 'completed' | 'failed';
export type FixStatus =
  | 'pending'
  | 'generating'
  | 'applying'
  | 'validating'
  | 'pr_created'
  | 'failed';

export type ScannerType = 'npm_audit' | 'semgrep';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

// ── Scanner interfaces ────────────────────────────────────────

export interface ScanResult {
  scanner: ScannerType;
  severity: Severity;
  title: string;
  description: string;
  filePath?: string;
  lineStart?: number;
  lineEnd?: number;
  cwe?: string;
  recommendation?: string;
  rawJson: Record<string, unknown>;
}

export interface IScanner {
  name: ScannerType;
  /** Check if this scanner can run on the given repo */
  detect(repoPath: string): Promise<boolean>;
  /** Execute the scan and return normalized results */
  scan(repoPath: string): Promise<ScanResult[]>;
}

// ── AI interfaces ─────────────────────────────────────────────

export interface PatchRequest {
  vulnerabilityTitle: string;
  severity: Severity;
  description: string;
  cwe?: string;
  filePath: string;
  fileContent: string;
  lineStart?: number;
  lineEnd?: number;
  recommendation?: string;
}

export interface PatchResult {
  diff: string;
  explanation: string;
  confidence: number;
  model: string;
  tokensUsed: number;
}

// ── Job payloads ──────────────────────────────────────────────

export interface ScanJobData {
  scanId: string;
  repoId: string;
  userId: string;
}

export interface FixJobData {
  fixId: string;
  vulnerabilityId: string;
  scanId: string;
  userId: string;
}

// ── Safety check results ──────────────────────────────────────

export interface SafetyCheckResult {
  step: 'build' | 'test' | 'lint';
  passed: boolean;
  output: string;
  durationMs: number;
}

export interface SafetyReport {
  allPassed: boolean;
  checks: SafetyCheckResult[];
}

// ── PR creation ───────────────────────────────────────────────

export interface PullRequestData {
  title: string;
  body: string;
  head: string;
  base: string;
  labels: string[];
}

export interface PullRequestResult {
  url: string;
  number: number;
  htmlUrl: string;
}

// ── Fastify augmentation ──────────────────────────────────────

declare module 'fastify' {
  interface FastifyInstance {
    db: import('../db/index.js').Database;
    scanQueue: import('bullmq').Queue;
    fixQueue: import('bullmq').Queue;
  }

  interface FastifyRequest {
    userId: string;
    githubToken: string;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { userId: string };
    user: { userId: string };
  }
}
