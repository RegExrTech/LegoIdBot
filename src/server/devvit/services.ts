/**
 * Builds the per-request Services bundle from the Devvit runtime context.
 */

import { context, reddit, settings } from '@devvit/web/server';

import { parseGlobalConfig, parseSubredditConfig } from '../core/config';
import type { SettingsValues } from '../core/config';
import { consoleLogger } from '../core/services';
import type { RedditPort, Services } from '../core/services';
import { errorMessage } from '../core/util';
import { SetDb } from '../db/setDb';
import { createBricksetPort } from './brickset';
import { createKV } from './kv';
import { DevvitRedditPort } from './redditAdapter';

let appUsernameMemo: string | undefined;

async function resolveAppUsername(port: RedditPort): Promise<string> {
  if (!appUsernameMemo) {
    try {
      appUsernameMemo = (await port.getAppUsername()).toLowerCase();
    } catch (error) {
      consoleLogger.warn(`getAppUser failed, falling back to appSlug: ${errorMessage(error)}`);
      return context.appSlug.toLowerCase();
    }
  }
  return appUsernameMemo;
}

async function resolveSubredditName(hint?: string): Promise<string> {
  if (context.subredditName) {
    return context.subredditName.toLowerCase();
  }
  if (hint) {
    return hint.toLowerCase();
  }
  try {
    const subreddit = await reddit.getCurrentSubreddit();
    return subreddit.name.toLowerCase();
  } catch (error) {
    consoleLogger.warn(`Unable to resolve subreddit name: ${errorMessage(error)}`);
    return '';
  }
}

async function readAllSettings(): Promise<SettingsValues> {
  try {
    return (await settings.getAll()) ?? {};
  } catch (error) {
    consoleLogger.error(`Unable to read settings, using defaults: ${errorMessage(error)}`);
    return {};
  }
}

const brickset = createBricksetPort();

export async function buildServices(subredditHint?: string): Promise<Services> {
  const kv = createKV();
  const port = new DevvitRedditPort();
  const [rawSettings, currentSub, appUsername] = await Promise.all([
    readAllSettings(),
    resolveSubredditName(subredditHint),
    resolveAppUsername(port),
  ]);
  return {
    reddit: port,
    brickset,
    kv,
    db: new SetDb(kv),
    global: parseGlobalConfig(rawSettings),
    subreddit: parseSubredditConfig(rawSettings),
    currentSub,
    appUsername,
    now: () => Date.now(),
    log: consoleLogger,
  };
}
