/**
 * Global and per-subreddit setting names, parsing, and validation.
 *
 * Every key in `GLOBAL_SETTING` and `SUBREDDIT_SETTING` corresponds one-to-one
 * with `settings.global` and `settings.subreddit` in `devvit.json`.
 */

import { DEFAULT_ADMIN_USERNAMES, DEFAULT_IGNORED_PHRASES, DEFAULT_MIN_OWNED_BY } from './constants';
import type { GlobalConfig, SubredditConfig } from './types';
import { normalizeUsername } from './util';

export type SettingsValues = Record<string, unknown>;

export const GLOBAL_SETTING = {
  bricksetApiKey: 'bricksetApiKey',
  adminUsernames: 'adminUsernames',
} as const;

export const SUBREDDIT_SETTING = {
  replyToComments: 'replyToComments',
  replyToPosts: 'replyToPosts',
  minOwnedBy: 'minOwnedBy',
  ignoredUsers: 'ignoredUsers',
  ignoredPhrases: 'ignoredPhrases',
} as const;

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') {
      return true;
    }
    if (lower === 'false') {
      return false;
    }
  }
  return fallback;
}

function asNonNegativeInt(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < 0) {
    return fallback;
  }
  return Math.floor(num);
}

/** Parses a comma- or newline-separated list of Reddit usernames into unique lowercase names. */
export function parseUsernameList(raw: unknown): string[] {
  const text = asString(raw);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const name = normalizeUsername(part);
    if (name && !seen.has(name)) {
      seen.add(name);
      result.push(name);
    }
  }
  return result;
}

/** Parses a newline-separated list of case-insensitive phrases. */
export function parsePhraseList(raw: unknown): string[] {
  const text = asString(raw);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const phrase = line.trim().toLowerCase();
    if (phrase && !seen.has(phrase)) {
      seen.add(phrase);
      result.push(phrase);
    }
  }
  return result;
}

export function parseGlobalConfig(values: SettingsValues): GlobalConfig {
  const apiKey = asString(values[GLOBAL_SETTING.bricksetApiKey]).trim();
  const parsedAdmins = parseUsernameList(values[GLOBAL_SETTING.adminUsernames]);
  return {
    bricksetApiKey: apiKey,
    adminUsernames: parsedAdmins.length > 0 ? parsedAdmins : [...DEFAULT_ADMIN_USERNAMES],
  };
}

export function parseSubredditConfig(values: SettingsValues): SubredditConfig {
  const hasPhrasesSetting = typeof values[SUBREDDIT_SETTING.ignoredPhrases] === 'string';
  return {
    replyToComments: asBoolean(values[SUBREDDIT_SETTING.replyToComments], true),
    replyToPosts: asBoolean(values[SUBREDDIT_SETTING.replyToPosts], true),
    minOwnedBy: asNonNegativeInt(values[SUBREDDIT_SETTING.minOwnedBy], DEFAULT_MIN_OWNED_BY),
    ignoredUsers: parseUsernameList(values[SUBREDDIT_SETTING.ignoredUsers]),
    ignoredPhrases: hasPhrasesSetting
      ? parsePhraseList(values[SUBREDDIT_SETTING.ignoredPhrases])
      : [...DEFAULT_IGNORED_PHRASES],
  };
}

/** Validator for non-negative integer subreddit settings (`minOwnedBy`). */
export function validateNonNegativeNumber(value: unknown): { success: boolean; error?: string } {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
    return { success: false, error: 'Enter a whole number 0 or greater.' };
  }
  return { success: true };
}
