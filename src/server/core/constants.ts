/**
 * Shared constants for LegoIdBot.
 */

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** Brickset API v3 maximum page size (matches `brickset_archiver.py`). */
export const BRICKSET_PAGE_SIZE = 500;

/** Earliest LEGO release year queried from Brickset (matches `brickset_archiver.py`). */
export const BRICKSET_START_YEAR = 1940;

/** Safety cap on pages per sync run (100 * 500 = 50,000 sets). */
export const BRICKSET_MAX_PAGES = 100;

/**
 * Minimum time between completed full syncs across all installed subreddits.
 * Set to 23 hours so an hourly cron runs cleanly once a day without drifting later each day.
 */
export const SYNC_INTERVAL_MS = 23 * HOUR_MS;

/** If a running sync stops updating for this long, assume the previous step died and resume. */
export const STALE_SYNC_MS = 2 * MINUTE_MS;

/** Window within which a transient error resumes from its saved page rather than starting over. */
export const RESUME_WINDOW_MS = 12 * HOUR_MS;

/** Backoff after a transient network/HTTP error before the hourly cron retries. */
export const ERROR_COOLDOWN_MS = 1 * HOUR_MS;

/** Backoff after a Brickset daily API quota error so we don't keep failing every hour. */
export const RATE_LIMIT_COOLDOWN_MS = 23 * HOUR_MS;

/**
 * Work budget per scheduler invocation. Devvit server endpoints time out at 30 seconds;
 * stopping around 18 seconds leaves plenty of headroom for the in-flight page and Redis write.
 */
export const WORK_BUDGET_MS = 18 * SECOND_MS;

/** TTL for the Global Redis distributed sync lock. */
export const SYNC_LOCK_TTL_MS = 60 * SECOND_MS;

/** How long a replied post/comment ID stays marked in Redis to guard against duplicate trigger delivery. */
export const REPLIED_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Safe ceiling below Reddit's 10,000-character comment limit. */
export const MAX_REPLY_LENGTH = 9500;

/** Default minimum Brickset `ownedBy` count required to link a set (matches `legoidbot.py`). */
export const DEFAULT_MIN_OWNED_BY = 15;

/** Accounts the bot never replies to (matches `legoidbot.py`; the app's own username is also ignored). */
export const ALWAYS_IGNORED_USERS = ['automoderator', 'legoidbot', 'legolinkbot'] as const;

/** Default phrases whose presence causes a post or comment to be skipped (matches `legoidbot.py`). */
export const DEFAULT_IGNORED_PHRASES = ['part identification mega thread'] as const;

/** Default bot admins allowed to run manual Brickset syncs from the mod menu. */
export const DEFAULT_ADMIN_USERNAMES = ['regexr'] as const;
