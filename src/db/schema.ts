import {
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  pgEnum,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

// ── Enums ─────────────────────────────────────────────────────

export const scanStatusEnum = pgEnum('scan_status', [
  'queued',
  'running',
  'completed',
  'failed',
]);

export const fixStatusEnum = pgEnum('fix_status', [
  'pending',
  'generating',
  'applying',
  'validating',
  'pr_created',
  'failed',
]);

export const scannerTypeEnum = pgEnum('scanner_type', [
  'npm_audit',
  'semgrep',
]);

export const severityEnum = pgEnum('severity', [
  'critical',
  'high',
  'medium',
  'low',
  'info',
]);

// ── Users ─────────────────────────────────────────────────────

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    githubId: integer('github_id').notNull().unique(),
    username: text('username').notNull(),
    displayName: text('display_name'),
    email: text('email'),
    avatarUrl: text('avatar_url'),
    accessToken: text('access_token').notNull(), // encrypted
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_users_github_id').on(table.githubId),
  ]
);

// ── Repositories ──────────────────────────────────────────────

export const repositories = pgTable(
  'repositories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    githubRepoId: integer('github_repo_id').notNull(),
    fullName: text('full_name').notNull(), // e.g. "owner/repo"
    name: text('name').notNull(),
    description: text('description'),
    language: text('language'),
    defaultBranch: text('default_branch').notNull().default('main'),
    isPrivate: integer('is_private').notNull().default(0), // 0 = public, 1 = private
    htmlUrl: text('html_url').notNull(),
    lastScannedAt: timestamp('last_scanned_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_repos_user_id').on(table.userId),
    index('idx_repos_github_id').on(table.githubRepoId),
  ]
);

// ── Scans ─────────────────────────────────────────────────────

export const scans = pgTable(
  'scans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repositories.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: scanStatusEnum('status').notNull().default('queued'),
    sandboxPath: text('sandbox_path'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    error: text('error'),
    vulnCount: integer('vuln_count').default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_scans_repo_id').on(table.repoId),
    index('idx_scans_user_id').on(table.userId),
    index('idx_scans_status').on(table.status),
  ]
);

// ── Vulnerabilities ───────────────────────────────────────────

export const vulnerabilities = pgTable(
  'vulnerabilities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scanId: uuid('scan_id')
      .notNull()
      .references(() => scans.id, { onDelete: 'cascade' }),
    scanner: scannerTypeEnum('scanner').notNull(),
    severity: severityEnum('severity').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    filePath: text('file_path'),
    lineStart: integer('line_start'),
    lineEnd: integer('line_end'),
    cwe: text('cwe'),
    recommendation: text('recommendation'),
    rawJson: jsonb('raw_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_vulns_scan_id').on(table.scanId),
    index('idx_vulns_severity').on(table.severity),
  ]
);

// ── Fixes ─────────────────────────────────────────────────────

export const fixes = pgTable(
  'fixes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    vulnerabilityId: uuid('vulnerability_id')
      .notNull()
      .references(() => vulnerabilities.id, { onDelete: 'cascade' }),
    scanId: uuid('scan_id')
      .notNull()
      .references(() => scans.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: fixStatusEnum('status').notNull().default('pending'),
    patchDiff: text('patch_diff'),
    explanation: text('explanation'),
    aiModel: text('ai_model'),
    tokensUsed: integer('tokens_used'),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    branchName: text('branch_name'),
    safetyReport: jsonb('safety_report'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_fixes_vuln_id').on(table.vulnerabilityId),
    index('idx_fixes_scan_id').on(table.scanId),
    index('idx_fixes_status').on(table.status),
  ]
);
