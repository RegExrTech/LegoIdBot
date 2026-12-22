/**
 * LegoIdBot on Devvit: server entry point.
 *
 * Every endpoint declared in devvit.json is registered here:
 *
 *   triggers   POST /internal/triggers/on-comment-create   reply to new comments mentioning LEGO sets
 *              POST /internal/triggers/on-post-create      reply to new posts mentioning LEGO sets
 *              POST /internal/triggers/on-app-install      start initial Brickset sync if DB is empty
 *              POST /internal/triggers/on-app-upgrade      start initial Brickset sync if DB is empty
 *   scheduler  POST /internal/scheduler/sync-brickset      hourly check; runs once daily globally
 *              POST /internal/scheduler/sync-brickset-step chained continuation or manual sync step
 *   settings   POST /internal/settings/validate-non-negative-number
 *   menu/form  POST /internal/menu/sync-status, /internal/form/sync-status
 *              POST /internal/menu/lookup-set,  /internal/form/lookup-set
 *
 * All business logic lives in `./core` and `./db` so it can be unit-tested
 * without the Devvit runtime.
 */

import express from 'express';
import type { Request, Response } from 'express';
import { createServer, getServerPort, scheduler } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';

import { describeSyncStatus, runSyncStep } from './core/archiver';
import { validateNonNegativeNumber } from './core/config';
import { formatSetLink, parseManualSetQuery } from './core/parser';
import { processSubmission } from './core/processor';
import { consoleLogger } from './core/services';
import type { Services } from './core/services';
import type { SubmissionInput } from './core/types';
import { commentFullname, postFullname, truncate } from './core/util';
import { describeError } from './devvit/kv';
import { buildServices } from './devvit/services';

const app = express();
app.use(express.json({ limit: '2mb' }));

type Json = Record<string, unknown>;

function asObject(value: unknown): Json {
  return value && typeof value === 'object' ? (value as Json) : {};
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Registers a POST handler that always responds with JSON and logs unexpected errors. */
function post(path: string, handler: (req: Request) => Promise<Json | void>, fallback: Json): void {
  app.post(path, async (req: Request, res: Response) => {
    try {
      res.json((await handler(req)) ?? fallback);
    } catch (error) {
      consoleLogger.error(`${path} failed: ${describeError(error)}`);
      res.json(fallback);
    }
  });
}

const OK: Json = { status: 'ok' };
const SETTING_OK: Json = { success: true };

// -------------------------------------------------------------------- scheduler

async function scheduleSyncStep(data?: { force?: boolean; initial?: boolean; triggeredBy?: string }): Promise<void> {
  try {
    await scheduler.runJob({
      name: 'sync-brickset-step',
      runAt: new Date(Date.now() + 1000),
      ...(data ? { data } : {}),
    });
  } catch (error) {
    consoleLogger.warn(`Could not schedule sync-brickset-step: ${describeError(error)}`);
  }
}

post(
  '/internal/scheduler/sync-brickset',
  async () => {
    const s = await buildServices();
    const result = await runSyncStep(s);
    if (result.needsContinuation) {
      await scheduleSyncStep();
    }
    return { status: 'ok', action: result.action, reason: result.reason, pagesFetched: result.pagesFetched };
  },
  OK,
);

post(
  '/internal/scheduler/sync-brickset-step',
  async (req) => {
    const s = await buildServices();
    const data = asObject(asObject(req.body).data);
    const force = asBoolean(data.force, false);
    const initial = asBoolean(data.initial, false);
    const triggeredBy = asText(data.triggeredBy).trim() || undefined;

    const result = force
      ? await runSyncStep(s, { force: true, triggeredBy })
      : initial
        ? await runSyncStep(s, { force: false, triggeredBy: triggeredBy ?? 'install' })
        : await runSyncStep(s, { continuation: true });

    if (result.needsContinuation) {
      await scheduleSyncStep();
    }
    return { status: 'ok', action: result.action, reason: result.reason, pagesFetched: result.pagesFetched };
  },
  OK,
);

// --------------------------------------------------------------------- triggers

interface ParsedTriggerComment {
  id: string;
  authorName: string;
  body: string;
  deleted: boolean;
  spam: boolean;
  subredditName: string;
}

function parseCommentCreate(body: unknown): ParsedTriggerComment | undefined {
  const root = asObject(body);
  const event = asObject(root.event ?? root);
  const comment = asObject(event.comment);
  const id = commentFullname(asText(comment.id));
  if (!id) {
    return undefined;
  }
  const authorFromUser = asText(asObject(event.author).name);
  const commentAuthor = asText(comment.author);
  // CommentV2.author can occasionally hold a t2_ user ID rather than a username.
  const authorName = authorFromUser || (commentAuthor && !commentAuthor.startsWith('t2_') ? commentAuthor : '');
  return {
    id,
    authorName,
    body: asText(comment.body),
    deleted: asBoolean(comment.deleted, false),
    spam: asBoolean(comment.spam, false),
    subredditName: asText(asObject(event.subreddit).name),
  };
}

interface ParsedTriggerPost {
  id: string;
  authorName: string;
  title: string;
  selftext: string;
  deleted: boolean;
  spam: boolean;
  subredditName: string;
}

function parsePostCreate(body: unknown): ParsedTriggerPost | undefined {
  const root = asObject(body);
  const event = asObject(root.event ?? root);
  const postObj = asObject(event.post);
  const id = postFullname(asText(postObj.id));
  if (!id) {
    return undefined;
  }
  return {
    id,
    authorName: asText(asObject(event.author).name),
    title: asText(postObj.title),
    selftext: asText(postObj.selftext),
    deleted: asBoolean(postObj.deleted, false),
    spam: asBoolean(postObj.spam, false),
    subredditName: asText(asObject(event.subreddit).name),
  };
}

post(
  '/internal/triggers/on-comment-create',
  async (req) => {
    const event = parseCommentCreate(req.body);
    if (!event) {
      return OK;
    }
    const s = await buildServices(event.subredditName || undefined);
    let input: SubmissionInput = {
      id: event.id,
      kind: 'comment',
      authorName: event.authorName,
      body: event.body,
      deleted: event.deleted,
      spam: event.spam,
    };
    if (!input.authorName) {
      const comment = await s.reddit.getComment(event.id);
      if (!comment) {
        return OK;
      }
      input = {
        id: comment.id,
        kind: 'comment',
        authorName: comment.authorName,
        body: comment.body,
        deleted: comment.removed,
        spam: comment.spam,
      };
    }
    const result = await processSubmission(s, input);
    return { status: 'ok', ...result };
  },
  OK,
);

post(
  '/internal/triggers/on-post-create',
  async (req) => {
    const event = parsePostCreate(req.body);
    if (!event) {
      return OK;
    }
    const s = await buildServices(event.subredditName || undefined);
    let input: SubmissionInput = {
      id: event.id,
      kind: 'post',
      authorName: event.authorName,
      body: `${event.title} ${event.selftext}`,
      deleted: event.deleted,
      spam: event.spam,
    };
    if (!input.authorName || (!event.title && !event.selftext)) {
      const postObj = await s.reddit.getPost(event.id);
      if (!postObj) {
        return OK;
      }
      input = {
        id: postObj.id,
        kind: 'post',
        authorName: postObj.authorName,
        body: `${postObj.title} ${postObj.body}`,
        deleted: postObj.removed,
        spam: postObj.spam,
      };
    }
    const result = await processSubmission(s, input);
    return { status: 'ok', ...result };
  },
  OK,
);

async function triggerInitialSyncIfEmpty(reason: string): Promise<Json> {
  const s = await buildServices();
  if (!s.global.bricksetApiKey) {
    s.log.info(`${reason}: bricksetApiKey is not set yet; skipping initial sync.`);
    return { status: 'ok', skipped: 'missing_api_key' };
  }
  const existing = await s.db.getSyncState();
  if (!existing) {
    await scheduleSyncStep({ initial: true, triggeredBy: `${reason} (${s.currentSub})` });
    return { status: 'ok', scheduledInitialSync: true };
  }
  return OK;
}

post('/internal/triggers/on-app-install', async () => triggerInitialSyncIfEmpty('on-app-install'), OK);
post('/internal/triggers/on-app-upgrade', async () => triggerInitialSyncIfEmpty('on-app-upgrade'), OK);

// --------------------------------------------------------- settings validation

post(
  '/internal/settings/validate-non-negative-number',
  async (req) => validateNonNegativeNumber(asObject(req.body).value),
  SETTING_OK,
);

// ------------------------------------------------------------- moderator tools

function toast(text: string): UiResponse {
  return { showToast: truncate(text, 300) };
}

function ui(path: string, handler: (req: Request) => Promise<UiResponse>): void {
  app.post(path, async (req: Request, res: Response) => {
    consoleLogger.info(`${path} requested`);
    try {
      res.json(await handler(req));
    } catch (error) {
      const reason = describeError(error);
      consoleLogger.error(`${path} failed: ${reason}`);
      res.json(toast(`Something went wrong: ${reason}`));
    }
  });
}

function formValues(body: unknown): Json {
  const root = asObject(body);
  return root.values && typeof root.values === 'object' ? asObject(root.values) : root;
}

type ModCheck = { username: string; isAdmin: boolean } | { denied: UiResponse };

async function checkModerator(s: Services): Promise<ModCheck> {
  const username = await s.reddit.getCurrentUsername();
  if (!username) {
    return { denied: toast('Unable to verify your Reddit account.') };
  }
  const isAdmin = s.global.adminUsernames.includes(username);
  if (isAdmin) {
    return { username, isAdmin: true };
  }
  const mods = await s.reddit.getModerators(s.currentSub);
  if (mods.includes(username)) {
    return { username, isAdmin: false };
  }
  return { denied: toast(`Only moderators of r/${s.currentSub} can use this tool.`) };
}

// --- LegoIdBot: Brickset database status & manual sync ---

ui('/internal/menu/sync-status', async () => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const [state, totalSets] = await Promise.all([s.db.getSyncState(), s.db.countSets()]);
  const report = describeSyncStatus(state, totalSets, Boolean(s.global.bricksetApiKey), s.now());

  return {
    showForm: {
      name: 'syncStatusForm',
      form: {
        title: 'LegoIdBot: Brickset database status',
        description:
          'All installed subreddits share one Brickset inventory in global Redis, refreshed automatically once per day.',
        acceptLabel: check.isAdmin ? 'Submit' : 'Close',
        fields: [
          {
            type: 'paragraph',
            name: 'report',
            label: 'Status',
            defaultValue: report,
            lineHeight: 8,
          },
          ...(check.isAdmin
            ? [
                {
                  type: 'boolean' as const,
                  name: 'syncNow',
                  label: 'Start a full Brickset sync now (bot admins only)',
                  helpText:
                    'Fetches all Brickset sets from 1940 onward in background steps (~1 minute total). Uses ~45-50 of the daily Brickset API quota.',
                  defaultValue: false,
                },
              ]
            : []),
        ],
      },
    },
  };
});

ui('/internal/form/sync-status', async (req) => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const values = formValues(req.body);
  if (!asBoolean(values.syncNow, false)) {
    return {};
  }
  if (!check.isAdmin) {
    return toast('Only bot admins can trigger a manual Brickset sync.');
  }
  if (!s.global.bricksetApiKey) {
    return toast('Cannot sync: set global setting bricksetApiKey first via "npx devvit settings set bricksetApiKey".');
  }
  await scheduleSyncStep({ force: true, triggeredBy: `u/${check.username}` });
  return toast('Brickset sync scheduled. It will run in background steps over the next ~1 minute.');
});

// --- LegoIdBot: look up a LEGO set ---

ui('/internal/menu/lookup-set', async () => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  return {
    showForm: {
      name: 'lookupSetForm',
      form: {
        title: 'LegoIdBot: look up a LEGO set',
        description: `Look up a set in global Redis and check whether it passes r/${s.currentSub}'s minimum ownedBy threshold (${s.subreddit.minOwnedBy}).`,
        acceptLabel: 'Look up',
        fields: [
          {
            type: 'string',
            name: 'setNumber',
            label: 'Set number',
            helpText: 'Example: 75192 or 10300-1 (defaults to variant -1 when omitted).',
            required: true,
          },
        ],
      },
    },
  };
});

ui('/internal/form/lookup-set', async (req) => {
  const s = await buildServices();
  const check = await checkModerator(s);
  if ('denied' in check) {
    return check.denied;
  }
  const raw = asText(formValues(req.body).setNumber);
  const parsed = parseManualSetQuery(raw);
  if (!parsed) {
    return toast('Enter a valid set number, such as 75192 or 10300-1.');
  }
  const entry = await s.db.getSet(parsed.number, parsed.variant);
  const label = `${parsed.number}-${parsed.variant}`;
  if (!entry) {
    return toast(`Set ${label} was not found in global Redis.`);
  }
  const ownedText = entry.ownedBy !== undefined ? `ownedBy: ${entry.ownedBy}` : 'ownedBy: unknown';
  const eligible =
    entry.ownedBy === undefined || entry.ownedBy >= s.subreddit.minOwnedBy
      ? 'will link'
      : `skipped (below minOwnedBy ${s.subreddit.minOwnedBy})`;
  return toast(`${label}: ${entry.name} (${ownedText} — ${eligible}). Link: ${formatSetLink(parsed.number, parsed.variant, entry.name)}`);
});

// ----------------------------------------------------------------------- server

app.use((req: Request, res: Response) => {
  consoleLogger.error(`No route for ${req.method} ${req.path}. Is the installed build older than its devvit.json?`);
  res.status(404).json({ status: 'not found' });
});

const server = createServer(app);
server.on('error', (error: Error) => consoleLogger.error(`server error: ${error.stack ?? error.message}`));
server.listen(getServerPort());
