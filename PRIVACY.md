# LegoIdBot privacy policy

*Last updated: December 22, 2026*

LegoIdBot is an app on Reddit's Developer Platform that replies to posts and comments
mentioning LEGO set numbers with links and photos from Brickset. It is run by u/RegExr
("we").

## What LegoIdBot stores

* **Public LEGO set catalog:** set numbers, variants, set names, and Brickset owner
  counts fetched daily from Brickset's public v3 API.
* **Sync metadata:** timestamps, page progress, and error messages for the daily
  Brickset catalog sync.
* **Reply deduplication markers:** temporary post and comment IDs (`t1_...`, `t3_...`)
  that expire automatically after 7 days so the bot does not reply twice to the same
  post or comment.

LegoIdBot does not store post or comment text, Reddit usernames, email addresses, IP
addresses, or any other personal user data.

## Who receives data

* **Reddit**, because the app runs on, and stores its Redis data with, Reddit's
  Developer Platform.
* **Brickset (`brickset.com`)**, which is queried once daily for public LEGO set catalog
  data only. No Reddit user, post, comment, or subreddit data is ever sent to Brickset.

## Contact

Questions about this policy can be sent to u/RegExr via Reddit private message.
