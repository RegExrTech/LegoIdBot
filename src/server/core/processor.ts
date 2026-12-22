/**
 * Processes incoming Reddit comments and posts, looks up mentioned LEGO sets
 * in Global Redis, and posts a reply with Brickset links and photos.
 */

import { keys, setField } from '../db/keys';
import { ALWAYS_IGNORED_USERS, REPLIED_TTL_SECONDS } from './constants';
import { setOnce } from './locks';
import { buildReplyText, extractCandidateSets, formatSetLink } from './parser';
import type { Services } from './services';
import type { ProcessResult, SubmissionInput } from './types';
import { errorMessage, normalizeUsername } from './util';

/** Builds the set of lowercase usernames the bot should never reply to. */
function buildIgnoredUsers(s: Services): Set<string> {
  const ignored = new Set<string>(ALWAYS_IGNORED_USERS);
  if (s.appUsername) {
    ignored.add(normalizeUsername(s.appUsername));
  }
  for (const user of s.subreddit.ignoredUsers) {
    const normalized = normalizeUsername(user);
    if (normalized) {
      ignored.add(normalized);
    }
  }
  return ignored;
}

/**
 * Inspects one post or comment and replies if it references at least one known
 * LEGO set meeting the subreddit's minimum `ownedBy` threshold.
 */
export async function processSubmission(s: Services, input: SubmissionInput): Promise<ProcessResult> {
  if (input.kind === 'comment' && !s.subreddit.replyToComments) {
    return { replied: false, reason: 'comments_disabled', matchedSets: [] };
  }
  if (input.kind === 'post' && !s.subreddit.replyToPosts) {
    return { replied: false, reason: 'posts_disabled', matchedSets: [] };
  }
  if (input.deleted || input.spam) {
    return { replied: false, reason: 'deleted_or_spam', matchedSets: [] };
  }

  const author = normalizeUsername(input.authorName);
  if (!author || author === '[deleted]' || buildIgnoredUsers(s).has(author)) {
    return { replied: false, reason: 'ignored_author', matchedSets: [] };
  }

  const lowerBody = input.body.toLowerCase();
  for (const phrase of s.subreddit.ignoredPhrases) {
    if (phrase && lowerBody.includes(phrase)) {
      return { replied: false, reason: 'ignored_phrase', matchedSets: [] };
    }
  }

  const candidates = extractCandidateSets(input.body);
  if (candidates.length === 0) {
    return { replied: false, reason: 'no_candidates', matchedSets: [] };
  }

  const entries = await s.db.getSets(candidates);
  const lines: string[] = [];
  const matchedSets: string[] = [];
  for (const candidate of candidates) {
    const field = setField(candidate.number, candidate.variant);
    const entry = entries.get(field);
    if (!entry) {
      continue;
    }
    if (entry.ownedBy !== undefined && entry.ownedBy < s.subreddit.minOwnedBy) {
      continue;
    }
    lines.push(formatSetLink(candidate.number, candidate.variant, entry.name));
    matchedSets.push(field);
  }

  if (lines.length === 0) {
    return { replied: false, reason: 'no_matches', matchedSets: [] };
  }

  const replyText = buildReplyText(lines);
  if (!replyText) {
    return { replied: false, reason: 'empty_reply', matchedSets: [] };
  }

  // Guard against rare duplicate Devvit trigger delivery before posting the reply.
  const claimed = await setOnce(s.kv, keys.replied(input.id), s.now(), REPLIED_TTL_SECONDS);
  if (!claimed) {
    return { replied: false, reason: 'already_replied', matchedSets };
  }

  try {
    await s.reddit.reply(input.id, replyText);
    s.log.info(`Replied to ${input.id} in r/${s.currentSub} with ${matchedSets.length} set(s): ${matchedSets.join(', ')}`);
    return { replied: true, reason: 'replied', matchedSets };
  } catch (error) {
    s.log.error(`Failed to reply to ${input.id} in r/${s.currentSub}: ${errorMessage(error)}`);
    return { replied: false, reason: 'reply_failed', matchedSets };
  }
}
