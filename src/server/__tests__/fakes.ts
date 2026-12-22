/**
 * In-memory fakes for Global Redis (`KV`), Reddit (`RedditPort`), and Brickset (`BricksetPort`).
 */

import { parseGlobalConfig, parseSubredditConfig } from '../core/config';
import type { CommentData, Logger, PostData, RedditPort, Services, BricksetPort } from '../core/services';
import type { BricksetPage, BricksetSet, GlobalConfig, SubredditConfig } from '../core/types';
import type { KV, KVSetOptions } from '../db/kv';
import { SetDb } from '../db/setDb';

interface StoredString {
  value: string;
  expiresAtMs?: number;
}

/** In-memory implementation of `KV` with expiration, NX semantics, and call counters. */
export class FakeKV implements KV {
  private readonly strings = new Map<string, StoredString>();
  private readonly hashes = new Map<string, Map<string, string>>();
  public reads = 0;
  public writes = 0;

  constructor(private readonly now: () => number) {}

  private pruneIfExpired(key: string): void {
    const item = this.strings.get(key);
    if (item && item.expiresAtMs !== undefined && item.expiresAtMs <= this.now()) {
      this.strings.delete(key);
    }
  }

  async get(key: string): Promise<string | undefined> {
    this.reads++;
    this.pruneIfExpired(key);
    return this.strings.get(key)?.value;
  }

  async set(key: string, value: string, options?: KVSetOptions): Promise<string | undefined> {
    this.writes++;
    this.pruneIfExpired(key);
    if (options?.nx && this.strings.has(key)) {
      return undefined;
    }
    this.strings.set(key, {
      value,
      expiresAtMs: options?.expiration ? options.expiration.getTime() : undefined,
    });
    return 'OK';
  }

  async del(...keysToDelete: string[]): Promise<number> {
    this.writes++;
    let removed = 0;
    for (const key of keysToDelete) {
      if (this.strings.delete(key) || this.hashes.delete(key)) {
        removed++;
      }
    }
    return removed;
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    this.reads++;
    return this.hashes.get(key)?.get(field);
  }

  async hMGet(key: string, fields: string[]): Promise<Array<string | null | undefined>> {
    this.reads++;
    const hash = this.hashes.get(key);
    return fields.map((field) => hash?.get(field) ?? null);
  }

  async hSet(key: string, fieldValues: Record<string, string>): Promise<number> {
    this.writes++;
    let hash = this.hashes.get(key);
    if (!hash) {
      hash = new Map<string, string>();
      this.hashes.set(key, hash);
    }
    let added = 0;
    for (const [field, value] of Object.entries(fieldValues)) {
      if (!hash.has(field)) {
        added++;
      }
      hash.set(field, value);
    }
    return added;
  }

  async hLen(key: string): Promise<number> {
    this.reads++;
    return this.hashes.get(key)?.size ?? 0;
  }
}

export class FakeRedditPort implements RedditPort {
  public appUsername = 'legoidbot-dev';
  public currentUsername: string | undefined = 'regexr';
  public moderators = new Map<string, string[]>();
  public comments = new Map<string, CommentData>();
  public posts = new Map<string, PostData>();
  public replies: Array<{ parentId: string; text: string }> = [];
  public replyError: Error | undefined;

  async getAppUsername(): Promise<string> {
    return this.appUsername;
  }

  async getCurrentUsername(): Promise<string | undefined> {
    return this.currentUsername;
  }

  async getModerators(subredditName: string): Promise<string[]> {
    return this.moderators.get(subredditName.toLowerCase()) ?? [];
  }

  async getComment(id: string): Promise<CommentData | undefined> {
    return this.comments.get(id);
  }

  async getPost(id: string): Promise<PostData | undefined> {
    return this.posts.get(id);
  }

  async reply(parentId: string, text: string): Promise<void> {
    if (this.replyError) {
      throw this.replyError;
    }
    this.replies.push({ parentId, text });
  }
}

export class FakeBricksetPort implements BricksetPort {
  public calls: Array<{ apiKey: string; pageNumber: number; pageSize: number; years: string }> = [];
  public handler: (input: {
    apiKey: string;
    pageNumber: number;
    pageSize: number;
    years: string;
  }) => Promise<BricksetPage>;

  constructor(pages: BricksetSet[][] = [], totalMatches?: number) {
    this.handler = async ({ pageNumber }) => ({
      sets: pages[pageNumber - 1] ?? [],
      matches: totalMatches,
    });
  }

  async getSetsPage(input: {
    apiKey: string;
    pageNumber: number;
    pageSize: number;
    years: string;
  }): Promise<BricksetPage> {
    this.calls.push(input);
    return this.handler(input);
  }
}

export function createTestLogger(): Logger & { entries: Array<{ level: string; message: string }> } {
  const entries: Array<{ level: string; message: string }> = [];
  return {
    entries,
    info: (message) => entries.push({ level: 'info', message }),
    warn: (message) => entries.push({ level: 'warn', message }),
    error: (message) => entries.push({ level: 'error', message }),
  };
}

export interface TestHarness {
  services: Services;
  kv: FakeKV;
  reddit: FakeRedditPort;
  brickset: FakeBricksetPort;
  log: ReturnType<typeof createTestLogger>;
  getNow: () => number;
  setNow: (ms: number) => void;
  advance: (ms: number) => void;
}

export function createTestHarness(options?: {
  nowMs?: number;
  global?: Partial<GlobalConfig>;
  subreddit?: Partial<SubredditConfig>;
  currentSub?: string;
  appUsername?: string;
  pages?: BricksetSet[][];
  totalMatches?: number;
}): TestHarness {
  let currentNow = options?.nowMs ?? Date.parse('2026-12-22T04:00:00Z');
  const now = () => currentNow;
  const kv = new FakeKV(now);
  const reddit = new FakeRedditPort();
  const brickset = new FakeBricksetPort(options?.pages, options?.totalMatches);
  const log = createTestLogger();

  const global: GlobalConfig = {
    ...parseGlobalConfig({ bricksetApiKey: 'test-api-key', adminUsernames: 'regexr' }),
    ...options?.global,
  };
  const subreddit: SubredditConfig = {
    ...parseSubredditConfig({}),
    ...options?.subreddit,
  };

  const services: Services = {
    reddit,
    brickset,
    kv,
    db: new SetDb(kv),
    global,
    subreddit,
    currentSub: options?.currentSub ?? 'lego',
    appUsername: options?.appUsername ?? 'legoidbot-dev',
    now,
    log,
  };

  return {
    services,
    kv,
    reddit,
    brickset,
    log,
    getNow: now,
    setNow: (ms) => {
      currentNow = ms;
    },
    advance: (ms) => {
      currentNow += ms;
    },
  };
}
