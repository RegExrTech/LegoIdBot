/**
 * LEGO set number extraction, filtering, and Brickset reply formatting.
 *
 * Preserves the parsing heuristics from `legoidbot.py`:
 *   1. Strip URLs, currency amounts, piece/part counts, and insider points so
 *      their numbers aren't misread as LEGO set numbers.
 *   2. Replace non-alphanumeric/non-hyphen punctuation with spaces, collapse
 *      repeated spaces/hyphens, and keep numeric/hyphen tokens that don't start
 *      with `-` or contain letters.
 *   3. Skip numbers < 100 (e.g., "3-4 days"), and when no `-<variant>` suffix
 *      is given, skip numbers < 3000 (e.g., years like 2024) and multiples of
 *      1000 up to 19,000.
 */

import { MAX_REPLY_LENGTH } from './constants';
import type { SetCandidate } from './types';

/**
 * Patterns removed before tokenization (ported directly from `legoidbot.py`).
 * Expected to run on lowercased text.
 */
const STRIP_PATTERNS: readonly RegExp[] = [
  // URLs (http/https and bare www.)
  /https?:\/\/.*?(?: |$|\r|\n)/g,
  /www\..*?\..*?(?:$| |\r|\n)/g,
  // Currencies ($100, £50, €200, ₹5000)
  /[£$€₹]+[0-9]+/g,
  // Piece/part/pc numbers and counts, plus LEGO Insider points
  /(?:piece|part|pc) (?:number)* *#*[0-9]+/g,
  /[0-9]+ (?:piece|part|pc|point|insider point)/g,
];

/**
 * Extracts raw numeric / hyphenated candidate tokens from lowercased text.
 * Mirrors `get_set_numbers_from_text` in `legoidbot.py`.
 */
export function getSetNumbersFromText(text: string): string[] {
  let working = text;
  for (const pattern of STRIP_PATTERNS) {
    working = working.replace(pattern, ' ');
  }

  // Keep only letters, digits, hyphens, and spaces; turn all other characters into spaces.
  const cleaned = working
    .replace(/[^\p{L}\p{N}\- ]/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/-{2,}/g, '-');

  return cleaned
    .split(' ')
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !/\p{L}/u.test(word) && !word.startsWith('-') && /\p{N}/u.test(word));
}

/**
 * Returns true for numbers skipped when no `-<variant>` suffix is supplied:
 * 0..2999 (years, small numbers) and multiples of 1000 from 1,000 through 19,000.
 */
function isAmbiguousBareNumber(num: number): boolean {
  if (num < 3000) {
    return true;
  }
  return num <= 19000 && num % 1000 === 0;
}

/**
 * Extracts filtered, deduplicated LEGO set candidates from post/comment text
 * while preserving the order in which each set first appears.
 */
export function extractCandidateSets(text: string): SetCandidate[] {
  const tokens = getSetNumbersFromText(text.toLowerCase().trim());
  const candidates: SetCandidate[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    const parts = token.split('-');
    const rawNum = parts[0] ?? '';
    // Guard against non-ASCII numeric characters (e.g. "²") or absurdly long integers.
    if (!/^\d+$/.test(rawNum)) {
      continue;
    }
    const num = Number.parseInt(rawNum, 10);
    if (!Number.isSafeInteger(num) || num < 100) {
      continue;
    }

    const rawVariant = parts.length > 1 ? (parts[1] ?? '') : '';
    const hasVariant = rawVariant.length > 0;
    if (!hasVariant && isAmbiguousBareNumber(num)) {
      continue;
    }

    let variant = 1;
    if (hasVariant) {
      if (!/^\d+$/.test(rawVariant)) {
        continue;
      }
      variant = Number.parseInt(rawVariant, 10);
      if (!Number.isSafeInteger(variant)) {
        continue;
      }
    }

    const key = `${num}-${variant}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    candidates.push({ raw: token, number: num, variant });
  }

  return candidates;
}

/** Formats one Brickset link + photo line (exact Markdown format from `legoidbot.py`). */
export function formatSetLink(number: number | string, variant: number, name: string): string {
  const fullNumber = `${number}-${variant}`;
  return `[${fullNumber}: ${name}](https://brickset.com/sets/${fullNumber}) [[Photo]](https://images.brickset.com/sets/images/${fullNumber}.jpg)`;
}

/**
 * Joins formatted set lines into a Reddit reply, deduplicating in first-seen order
 * and keeping the final comment safely within Reddit's character limit.
 */
export function buildReplyText(lines: readonly string[], maxLength = MAX_REPLY_LENGTH): string {
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (!seen.has(line)) {
      seen.add(line);
      deduped.push(line);
    }
  }

  let output = '';
  for (const line of deduped) {
    const next = output ? `${output}\n\n${line}` : line;
    if (next.length > maxLength) {
      break;
    }
    output = next;
  }
  return output;
}

/**
 * Parses a set query typed into the moderator lookup form (e.g., "75192" or "10300-2").
 * Supports alphanumeric Brickset IDs as well as numeric ones.
 */
export function parseManualSetQuery(input: string): { number: string; variant: number } | undefined {
  const trimmed = input.trim();
  if (!trimmed) {
    return undefined;
  }
  const match = /^([A-Za-z0-9]+)(?:-(\d+))?$/.exec(trimmed);
  if (!match || !match[1]) {
    return undefined;
  }
  const number = match[1];
  const variant = match[2] ? Number.parseInt(match[2], 10) : 1;
  if (!Number.isSafeInteger(variant) || variant < 1) {
    return undefined;
  }
  return { number, variant };
}
