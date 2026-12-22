/**
 * Platform-independent service interfaces used by the business logic in `core/`.
 *
 * Production implementations live in `src/server/devvit/`; unit tests provide
 * in-memory fakes in `src/server/__tests__/fakes.ts`.
 */

import type { KV } from '../db/kv';
import type { SetDb } from '../db/setDb';
import type { BricksetPage, GlobalConfig, SubredditConfig } from './types';

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(`[legoidbot] ${message}`),
  warn: (message) => console.warn(`[legoidbot] ${message}`),
  error: (message) => console.error(`[legoidbot] ${message}`),
};

export interface CommentData {
  id: string;
  authorName: string;
  body: string;
  removed: boolean;
  spam: boolean;
}

export interface PostData {
  id: string;
  authorName: string;
  title: string;
  body: string;
  removed: boolean;
  spam: boolean;
}

export interface RedditPort {
  getAppUsername(): Promise<string>;
  getCurrentUsername(): Promise<string | undefined>;
  getModerators(subredditName: string): Promise<string[]>;
  getComment(id: string): Promise<CommentData | undefined>;
  getPost(id: string): Promise<PostData | undefined>;
  reply(parentId: string, text: string): Promise<void>;
}

export interface BricksetPort {
  getSetsPage(input: {
    apiKey: string;
    pageNumber: number;
    pageSize: number;
    years: string;
  }): Promise<BricksetPage>;
}

export interface Services {
  reddit: RedditPort;
  brickset: BricksetPort;
  kv: KV;
  db: SetDb;
  global: GlobalConfig;
  subreddit: SubredditConfig;
  currentSub: string;
  appUsername: string;
  now: () => number;
  log: Logger;
}
