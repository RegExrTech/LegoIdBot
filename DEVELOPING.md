# LegoIdBot developer guide

LegoIdBot (`legoidbot.py` and `brickset_archiver.py`) rebuilt as a
[Devvit Web](https://developers.reddit.com/docs) app. The local `sets.json` and
`seen_ids.txt` files are replaced by Global Redis, PRAW polling is replaced by
`onCommentCreate` and `onPostCreate` triggers, and the daily cron script is replaced by
a globally coordinated, chunked Devvit scheduler task.

## Layout

File | What it does | Legacy
---- | ------------ | ------
[`devvit.json`](devvit.json) | Permissions, triggers, scheduler tasks, mod menu items, forms, global & subreddit settings | `tokens.py`, cron
[`src/server/main.ts`](src/server/main.ts) | Express routes for every endpoint declared in `devvit.json` | `main()`
[`src/server/core/parser.ts`](src/server/core/parser.ts) | Text cleaning, set number extraction, filtering, and Brickset markdown formatting | `get_set_numbers_from_text`, `process_submission`
[`src/server/core/processor.ts`](src/server/core/processor.ts) | Ignore rules, Global Redis lookup, trigger deduplication, and replying | `process_submission`, `process_subreddit`
[`src/server/core/archiver.ts`](src/server/core/archiver.ts) | Once-daily Brickset sync with distributed lock and 18s chunked pagination | `brickset_archiver.py`
[`src/server/core/config.ts`](src/server/core/config.ts) | Parsing and validation for global and per-subreddit settings | hard-coded constants
[`src/server/core/locks.ts`](src/server/core/locks.ts) | Distributed Redis `SET NX` locks and `setOnce` reply deduplication | `seen_ids.txt`
[`src/server/db/setDb.ts`](src/server/db/setDb.ts), [`keys.ts`](src/server/db/keys.ts) | Shared Brickset inventory hash (`legoidbot:v1:sets`) and sync state in Global Redis | `sets.json`
[`src/server/devvit/`](src/server/devvit/) | Adapters to `@devvit/web/server` (Reddit API, `redis.global`, Brickset `fetch`) | PRAW, `requests`
[`src/server/__tests__/`](src/server/__tests__/) | In-memory fakes and unit tests (`node --test`) | —

Business logic in `core/` and `db/` never imports `@devvit/web`; it talks to Reddit,
Redis, and Brickset through interfaces in `core/services.ts` and `db/kv.ts`.

## How it works

### Replying to posts and comments

1. `onCommentCreate` and `onPostCreate` fire after Reddit's preliminary safety checks.
2. `processSubmission` checks subreddit toggles, spam/deleted status, ignored authors
   (`AutoModerator`, `legoidbot`, `legolinkbot`, the app's own account, plus custom
   ignored users), and ignored phrases (`part identification mega thread` by default).
3. `extractCandidateSets` extracts candidate `(number, variant)` pairs using the same
   URL/currency/part/point stripping and number filters as `legoidbot.py`. If no
   candidates exist, the handler exits with **zero Redis calls**.
4. Otherwise it performs a single `hMGet` against `legoidbot:v1:sets` in Global Redis,
   filters by `ownedBy >= minOwnedBy` (default 15), deduplicates in first-seen order,
   claims `legoidbot:v1:replied:<thingId>` with `SET NX` (7-day TTL) to protect against
   rare duplicate trigger deliveries, and calls `reddit.submitComment` as the app.

### Daily Brickset sync

1. Devvit runs scheduled cron jobs per installed subreddit. The `sync-brickset` cron
   runs hourly (`0 * * * *`), checks `legoidbot:v1:sync` in Global Redis, and exits in
   one Redis read whenever a completed sync is less than 23 hours old.
2. Once per day (or on first install / manual admin trigger), one installation acquires
   `legoidbot:v1:lock:sync` and pages through `https://brickset.com/api/v3.asmx/getSets`
   at `pageSize=500` for years `currentYear+1` down to `1940`.
3. Each page of up to 500 sets is written in one `hSet` call (~30 KB) into
   `legoidbot:v1:sets` keyed by `<number>-<variant>` -> `{ name, ownedBy }`.
4. Devvit endpoints time out after 30 seconds, while a full Brickset sweep (~45-50
   pages) takes roughly a minute. Each run processes pages for up to `WORK_BUDGET_MS`
   (18 seconds), saves its `pageNumber` after every page, and chains the next chunk via
   `scheduler.runJob({ name: 'sync-brickset-step', runAt: 1s })`.
5. If a transient HTTP error occurs mid-sync, the next hourly tick resumes at the failed
   page after a 1-hour cooldown. If Brickset reports a daily API limit error, the sync
   backs off for 23 hours.

## Setup, build, and deploy

Devvit requires Node 22. Copy the project from CitC to your local machine using `tar`
over `ssh`:

```shell
mkdir -p ~/Desktop/Projects/LegoIdBot
ssh devonwassonct.c.googlers.com \
  'tar -C /google/src/cloud/devonwasson/convert_python_legoidbot_devvit/google3/experimental/users/devonwasson/legoidbot -cf - .' \
  | tar -xmf - -C ~/Desktop/Projects/LegoIdBot
cd ~/Desktop/Projects/LegoIdBot
npm install
npx devvit login
npm run deploy              # type check, unit tests, bundle, devvit upload
```

### Configure the Brickset API key (required once)

The Brickset API key is stored as an encrypted Devvit global secret rather than
hardcoded in source:

```shell
npx devvit settings set bricksetApiKey
```

Paste your Brickset API v3 key when prompted. After uploading and installing on your
first subreddit:

1. Ensure Global Redis is enabled for your app slug (`legoidbot-dev` in `devvit.json`—Devvit
   app names only allow lowercase letters, digits, and hyphens, so `legoidbot-dev` is used
   instead of `LegoIdBot_dev`; for single-subreddit local testing without global Redis,
   temporarily set `USE_GLOBAL_REDIS = false` in `src/server/devvit/kv.ts`).
2. Open the subreddit mod menu and choose **LegoIdBot: Brickset database status**,
   check **Start a full Brickset sync now**, and submit.
3. Wait ~1 minute and reopen **LegoIdBot: Brickset database status** to confirm ~20,000+
   sets are loaded, then verify a set with **LegoIdBot: look up a LEGO set** (e.g.
   `75192`).
4. When ready for other subreddits to install, run `npm run launch` (publishes publicly;
   HTTP allowlisting for `brickset.com` and global Redis are reviewed during publishing).

### Global app settings

Set with `npx devvit settings set <name>`:

Setting | Default | What it does
------- | ------- | ------------
`bricksetApiKey` | *(secret, required)* | Brickset API v3 key for daily catalog refreshes
`adminUsernames` | `regexr` | Comma-separated Reddit usernames allowed to trigger manual Brickset syncs
