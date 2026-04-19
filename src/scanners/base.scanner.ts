import type { IScanner, ScanResult } from '../types/index.js';

/**
 * Abstract base for all vulnerability scanners.
 * Provides common utilities and enforces the scanner interface.
 */
export abstract class BaseScanner implements IScanner {
  abstract name: IScanner['name'];
  abstract detect(repoPath: string): Promise<boolean>;
  abstract scan(repoPath: string): Promise<ScanResult[]>;

  /**
   * Normalize severity strings from various scanners to our standard enum.
   */
  protected normalizeSeverity(raw: string): ScanResult['severity'] {
    const lower = raw.toLowerCase().trim();

    if (['critical', 'urgent'].includes(lower)) return 'critical';
    if (['high', 'error', 'danger'].includes(lower)) return 'high';
    if (['medium', 'moderate', 'warning'].includes(lower)) return 'medium';
    if (['low', 'minor'].includes(lower)) return 'low';
    return 'info';
  }

  /**
   * Truncate long strings to a max length.
   */
  protected truncate(str: string, maxLen: number = 2000): string {
    if (str.length <= maxLen) return str;
    return str.slice(0, maxLen) + '... (truncated)';
  }
}
