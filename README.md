# LegoIdBot

LegoIdBot automatically detects LEGO set numbers mentioned in posts and comments and
replies with direct links and photos from [Brickset](https://brickset.com).

This is u/LegoIdBot (run by u/RegExr), rebuilt on Reddit's Developer Platform. One app
serves every installed subreddit from a single shared Brickset inventory stored in
global Redis and refreshed automatically once per day.

## What the bot does

When a user posts or comments with a LEGO set number (for example `75192` or `10300-1`),
LegoIdBot replies with the set's Brickset page and image:

```markdown
[75192-1: Millennium Falcon](https://brickset.com/sets/75192-1) [[Photo]](https://images.brickset.com/sets/images/75192-1.jpg)
```

To avoid false positives, LegoIdBot:

* Ignores numbers inside URLs, currency amounts (`$100`, `€200`, `£50`, `₹5000`),
  piece/part counts (`7541 pieces`, `part number 3001`), and Insider points.
* Skips numbers below `100` (such as `3-4 days`).
* Skips numbers below `3000` (such as years like `2024`) and multiples of `1000` up to
  `19000` unless a variant suffix is given (for example `1000-1`).
* Skips sets owned by fewer than 15 Brickset users by default (configurable per
  subreddit).
* Ignores `AutoModerator`, `legoidbot`, `legolinkbot`, its own account, and posts or
  comments containing `"part identification mega thread"`.

## Subreddit settings

Moderators can configure the app per subreddit on its settings page on the Developer
Platform (`developers.reddit.com/r/<subreddit>/apps/legoidbot-dev`):

Setting | Default | What it does
------- | ------- | ------------
Reply to comments | on | Reply when new comments mention recognized LEGO set numbers
Reply to posts | on | Reply when new posts mention recognized LEGO set numbers in the title or body
Minimum Brickset owners | `15` | Skip sets owned by fewer than this many Brickset users
Additional ignored usernames | empty | Comma-separated usernames to skip in addition to built-in bots
Ignored phrases | `part identification mega thread` | One case-insensitive phrase per line; matching posts and comments are skipped

## Moderator menu items

* **LegoIdBot: Brickset database status**: shows how many sets are stored in global
  Redis and when the last daily Brickset sync completed. Bot admins can also trigger a
  manual full sync from this menu.
* **LegoIdBot: look up a LEGO set**: check whether a set number (such as `75192` or
  `10300-1`) is in the database and whether it passes your subreddit's minimum owner
  threshold.

## Fetch Domains

The following domain is requested for this app:

* `brickset.com` - Used once daily to fetch the public LEGO set catalog (`number`,
  `numberVariant`, `name`, and `collections.ownedBy`) from Brickset's public v3 API
  (`https://brickset.com/api/v3.asmx/getSets`) into shared Redis storage. No Reddit user,
  post, comment, or subreddit data is ever sent to Brickset.

## How LegoIdBot uses Global Redis

* **Global Redis:** stores one shared copy of the public Brickset set catalog
  (`number-variant`, set name, and owner count) so every installed subreddit reads from
  the same database and Brickset is queried at most once per day across all installations.

## Privacy and terms

See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## Support

Message u/RegExr for support. Developer documentation is in
[DEVELOPING.md](DEVELOPING.md).
