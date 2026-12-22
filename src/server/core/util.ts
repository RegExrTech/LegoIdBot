/**
 * Small pure helpers used across the codebase.
 */

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : String(error);
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return maxLength <= 3 ? text.slice(0, maxLength) : `${text.slice(0, maxLength - 3)}...`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Normalizes a Reddit username by stripping any leading `/u/` or `u/` and lowercasing. */
export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw
    .trim()
    .replace(/^\/?u\//i, '')
    .trim()
    .toLowerCase();
}

/** Ensures a comment ID has the `t1_` fullname prefix. */
export function commentFullname(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) {
    return '';
  }
  return trimmed.startsWith('t1_') ? trimmed : `t1_${trimmed}`;
}

/** Ensures a post ID has the `t3_` fullname prefix. */
export function postFullname(id: string): string {
  const trimmed = id.trim();
  if (!trimmed) {
    return '';
  }
  return trimmed.startsWith('t3_') ? trimmed : `t3_${trimmed}`;
}

/** Formats an elapsed duration in plain English (e.g., "14m ago", "2h ago"). */
export function formatElapsed(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) {
    return `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) {
    return `${diffHr}h ago`;
  }
  return `${Math.floor(diffHr / 24)}d ago`;
}
