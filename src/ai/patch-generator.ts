import OpenAI from 'openai';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { PatchError } from '../utils/errors.js';
import { SYSTEM_PROMPT, buildUserPrompt } from './prompt.js';
import type { PatchRequest, PatchResult } from '../types/index.js';

function getAIConfig() {
  if (env.OPENROUTER_API_KEY) {
    return { apiKey: env.OPENROUTER_API_KEY, baseURL: 'https://openrouter.ai/api/v1' };
  }
  if (env.AGENTROUTER_API_KEY) {
    return { 
      apiKey: env.AGENTROUTER_API_KEY, 
      baseURL: 'https://agentrouter.org/v1',
      defaultHeaders: {
        'Originator': 'codex_cli_rs',
        'User-Agent': 'codex_cli_rs/0.101.0 (Mac OS 26.0.1; arm64) Apple_Terminal/464',
        'Version': '0.101.0'
      }
    };
  }
  return { apiKey: env.OPENAI_API_KEY };
}

const openai = new OpenAI(getAIConfig());

const MAX_RETRIES = 3;
const MODEL = 'gpt-4o';

/**
 * Generates a code patch using OpenAI to fix a vulnerability.
 */
export async function generatePatch(request: PatchRequest): Promise<PatchResult> {
  const userPrompt = buildUserPrompt({
    vulnerabilityTitle: request.vulnerabilityTitle,
    severity: request.severity,
    description: request.description,
    cwe: request.cwe,
    filePath: request.filePath,
    fileContent: request.fileContent,
    lineStart: request.lineStart,
    lineEnd: request.lineEnd,
    recommendation: request.recommendation,
  });

  const activeModel = env.AGENTROUTER_API_KEY ? 'deepseek-v3.2' : 
                      env.OPENROUTER_API_KEY ? 'openai/gpt-4o' : 
                      MODEL;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      logger.info(
        { attempt, vulnerability: request.vulnerabilityTitle },
        'Generating AI patch...'
      );

      const completion = await openai.chat.completions.create({
        model: activeModel,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
      });

      const content = completion.choices[0]?.message?.content;
      if (!content) {
        throw new PatchError('Empty response from AI model');
      }

      const parsed = JSON.parse(content) as {
        diff?: string;
        explanation?: string;
        confidence?: number;
      };

      if (!parsed.diff) {
        throw new PatchError('AI response missing diff field');
      }

      // Validate diff format (should contain at least one hunk header)
      if (!parsed.diff.includes('@@') && !parsed.diff.includes('---')) {
        if (attempt < MAX_RETRIES) {
          logger.warn(
            { attempt },
            'AI returned invalid diff format, retrying...'
          );
          continue;
        }
        throw new PatchError('AI generated invalid diff format after all retries');
      }

      const tokensUsed =
        (completion.usage?.prompt_tokens || 0) +
        (completion.usage?.completion_tokens || 0);

      logger.info(
        {
          vulnerability: request.vulnerabilityTitle,
          confidence: parsed.confidence,
          tokensUsed,
        },
        'AI patch generated successfully'
      );

      return {
        diff: parsed.diff,
        explanation: parsed.explanation || 'No explanation provided',
        confidence: parsed.confidence || 0.5,
        model: activeModel,
        tokensUsed,
      };
    } catch (error) {
      if (error instanceof PatchError) {
        if (attempt === MAX_RETRIES) throw error;
        continue;
      }

      logger.error({ error, attempt }, 'AI patch generation failed');

      if (attempt === MAX_RETRIES) {
        throw new PatchError(
          `Failed to generate patch after ${MAX_RETRIES} attempts: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    }
  }

  throw new PatchError('Failed to generate patch');
}
