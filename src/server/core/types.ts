/**
 * Core domain types shared across the parser, processor, archiver, and storage layers.
 */

/** Data stored per "<number>-<variant>" field in the Global Redis sets hash. */
export interface SetEntry {
  name: string;
  ownedBy?: number;
}

/** Normalized set record returned by the Brickset API v3 `getSets` endpoint. */
export interface BricksetSet {
  number: string;
  variant: number;
  name: string;
  ownedBy: number;
}

/** One page of results returned by the Brickset API v3 `getSets` endpoint. */
export interface BricksetPage {
  sets: BricksetSet[];
  /** Total matching sets reported by Brickset (`matches`), when present. */
  matches?: number;
}

/** A candidate LEGO set reference extracted from post or comment text. */
export interface SetCandidate {
  /** Original cleaned token (e.g., "75192" or "10300-1"). */
  raw: string;
  /** Numeric set ID (e.g., 75192). */
  number: number;
  /** Variant number (defaults to 1 when omitted). */
  variant: number;
}

export type SyncStatus = 'idle' | 'running' | 'error';

/** Persisted state in Global Redis coordinating the once-daily Brickset archive. */
export interface SyncState {
  status: SyncStatus;
  /** Next 1-based Brickset pageNumber to fetch while running or resuming. */
  pageNumber: number;
  /** Comma-separated year list locked at the start of the sync run. */
  years: string;
  startedAtMs: number;
  updatedAtMs: number;
  lastCompletedAtMs?: number;
  setsProcessed: number;
  pagesProcessed: number;
  totalMatches?: number;
  lastError?: string;
  lastErrorAtMs?: number;
  triggeredBy?: string;
}

/** Result returned by one chunked execution step of the Brickset archiver. */
export interface SyncStepResult {
  action: 'started' | 'continued' | 'completed' | 'skipped' | 'error';
  reason?: string;
  pagesFetched: number;
  setsUpserted: number;
  /** True when more Brickset pages remain and another step should be scheduled immediately. */
  needsContinuation: boolean;
  state?: SyncState;
}

/** Minimal data needed to inspect and reply to a Reddit post or comment. */
export interface SubmissionInput {
  /** Reddit fullname (`t1_...` for a comment, `t3_...` for a post). */
  id: string;
  kind: 'comment' | 'post';
  authorName: string;
  /** Comment body, or `title + " " + selftext` for a post. */
  body: string;
  deleted?: boolean;
  spam?: boolean;
}

/** Outcome of running LegoIdBot on a single comment or post. */
export interface ProcessResult {
  replied: boolean;
  reason: string;
  matchedSets: string[];
}

/** App-wide settings from `settings.global` in devvit.json. */
export interface GlobalConfig {
  bricksetApiKey: string;
  adminUsernames: string[];
}

/** Per-subreddit settings from `settings.subreddit` in devvit.json. */
export interface SubredditConfig {
  replyToComments: boolean;
  replyToPosts: boolean;
  minOwnedBy: number;
  ignoredUsers: string[];
  ignoredPhrases: string[];
}
