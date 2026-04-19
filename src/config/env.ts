import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  // Server
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Database
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection string'),

  // Redis
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // GitHub OAuth
  GITHUB_CLIENT_ID: z.string().min(1, 'GITHUB_CLIENT_ID is required'),
  GITHUB_CLIENT_SECRET: z.string().min(1, 'GITHUB_CLIENT_SECRET is required'),
  GITHUB_CALLBACK_URL: z.string().url('GITHUB_CALLBACK_URL must be a valid URL'),

  // AI Providers (Requires at least one)
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  AGENTROUTER_API_KEY: z.string().min(1).optional(),

  // JWT
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),

  // Encryption
  ENCRYPTION_KEY: z.string().min(32, 'ENCRYPTION_KEY must be at least 32 characters'),

  // App settings
  TEMP_DIR: z.string().default('./tmp/sandboxes'),
  MAX_CLONE_SIZE_MB: z.coerce.number().default(500),
  SCAN_TIMEOUT_MS: z.coerce.number().default(300_000),
  FIX_TIMEOUT_MS: z.coerce.number().default(600_000),
});

export type Env = z.infer<typeof envSchema>;

const finalEnvSchema = envSchema.refine(
  (data) => data.OPENAI_API_KEY || data.OPENROUTER_API_KEY || data.AGENTROUTER_API_KEY,
  {
    message: "Requires at least one of OPENAI_API_KEY, OPENROUTER_API_KEY, or AGENTROUTER_API_KEY",
    path: ["OPENAI_API_KEY"],
  }
);

function loadEnv(): Env {
  const parsed = finalEnvSchema.safeParse(process.env);

  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    console.error(`\n[FATAL] Environment validation failed:\n${formatted}\n`);
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();
