import type { Severity } from '../types/index.js';

/**
 * System prompt for the AI security expert.
 */
export const SYSTEM_PROMPT = `You are an expert software security engineer specializing in vulnerability remediation.
Your task is to analyze vulnerable code and generate precise, minimal patches that fix the security issue
without breaking existing functionality.

RULES:
1. Generate ONLY the unified diff format patch. No explanations outside the JSON response.
2. Make the MINIMUM changes necessary to fix the vulnerability.
3. Preserve coding style, indentation, and conventions of the original code.
4. Do NOT introduce new dependencies unless absolutely necessary.
5. Consider edge cases and ensure the fix doesn't introduce regressions.
6. If the vulnerability is in a dependency (package.json), update the version constraint.
7. Always validate and sanitize inputs when fixing injection vulnerabilities.
8. Use parameterized queries when fixing SQL injection.
9. Use proper encoding when fixing XSS vulnerabilities.

CRITICAL DIFF FORMAT RULES:
- The "diff" field MUST be a valid unified diff.
- Use --- a/FILEPATH and +++ b/FILEPATH headers with the EXACT file path provided.
- Context lines (lines starting with a space) MUST be copied EXACTLY from the file content provided, including all whitespace, quotes, commas, and trailing characters.
- For package.json dependency updates: change ONLY the single line with the vulnerable package version. Include 2-3 unchanged context lines before and after for anchoring.
- The @@ hunk header line counts MUST be accurate.
- Example for a package.json fix:
  --- a/package.json
  +++ b/package.json
  @@ -5,3 +5,3 @@
       "vulnerable-pkg": "^1.0.0",
  -    "target-pkg": "^2.0.0",
  +    "target-pkg": "^2.1.0",
       "other-pkg": "^3.0.0"

RESPONSE FORMAT:
Return a JSON object with:
{
  "diff": "unified diff string with proper --- +++ @@ headers",
  "explanation": "brief explanation of what the fix does and why",
  "confidence": 0.0-1.0 (your confidence the fix is correct and safe)
}`;

/**
 * Generate the user prompt for a specific vulnerability.
 */
export function buildUserPrompt(params: {
  vulnerabilityTitle: string;
  severity: Severity;
  description: string;
  cwe?: string;
  filePath: string;
  fileContent: string;
  lineStart?: number;
  lineEnd?: number;
  recommendation?: string;
}): string {
  const sections: string[] = [];

  sections.push(`## Vulnerability Details`);
  sections.push(`- **Title**: ${params.vulnerabilityTitle}`);
  sections.push(`- **Severity**: ${params.severity.toUpperCase()}`);
  if (params.cwe) {
    sections.push(`- **CWE**: ${params.cwe}`);
  }
  sections.push(`- **Description**: ${params.description}`);

  if (params.recommendation) {
    sections.push(`\n## Recommended Fix`);
    sections.push(params.recommendation);
  }

  sections.push(`\n## Affected File: \`${params.filePath}\``);

  if (params.lineStart && params.lineEnd) {
    sections.push(`- **Lines**: ${params.lineStart}-${params.lineEnd}`);
  }

  // Add file content with line numbers
  sections.push(`\n## File Content`);
  sections.push('```');

  const lines = params.fileContent.split('\n');
  const contextStart = Math.max(0, (params.lineStart || 1) - 10);
  const contextEnd = Math.min(lines.length, (params.lineEnd || lines.length) + 10);

  // If file is small enough, include it all; otherwise show context window
  if (lines.length <= 200) {
    lines.forEach((line, i) => {
      const lineNum = i + 1;
      const marker =
        params.lineStart && params.lineEnd &&
        lineNum >= params.lineStart && lineNum <= params.lineEnd
          ? '>>>'
          : '   ';
      sections.push(`${marker} ${String(lineNum).padStart(4)} | ${line}`);
    });
  } else {
    for (let i = contextStart; i < contextEnd; i++) {
      const lineNum = i + 1;
      const marker =
        params.lineStart && params.lineEnd &&
        lineNum >= params.lineStart && lineNum <= params.lineEnd
          ? '>>>'
          : '   ';
      sections.push(`${marker} ${String(lineNum).padStart(4)} | ${lines[i]}`);
    }
  }

  sections.push('```');

  sections.push(`\n## Instructions`);
  sections.push(
    `Generate a unified diff patch that fixes the "${params.vulnerabilityTitle}" vulnerability in \`${params.filePath}\`. ` +
    `The patch should be minimal and precise. Return your response as a JSON object with "diff", "explanation", and "confidence" fields.`
  );

  return sections.join('\n');
}
