import json
import sys
import praw

sys.path.insert(0, ".")
import tokens
import re

SETS_FNAME = "sets.json"
IDS_FNAME = "seen_ids.txt"


def get_database(fname):
  with open(fname, "r") as json_data:
    try:
      return json.load(json_data)
    except Exception as e:
      print("Failed to load JSON data from " + fname + " with error " + str(e))
      return None


def dump(db, fname):
  with open(fname, "w") as outfile:
    outfile.write(json.dumps(db))


def get_set_numbers_from_text(text):
  # remove URLs
  patterns = [
      "(https{0,1}:\/\/.*?(?: |$|\n){1})",
      "(www\.(?:.*?)\..*?(?:$| |\n))",
  ]
  # remove currencies
  patterns += ["([£\$€₹]+[0-9]+)"]
  # remove piece/part/pc numbers and insider points
  patterns += [
      "((?:piece|part|pc) (?:number)* *#*[0-9]+)",
      "([0-9]+ (?:piece|part|pc|point|insider point))",
  ]
  for pattern_text in patterns:
    pattern = re.compile(pattern_text)
    found = re.findall(pattern, text)
    for f in found:
      text = text.replace(f, " ")
  cleaned_text = ""
  for char in text:
    if char.isalpha() or char.isnumeric() or char in ["-", " "]:
      cleaned_text += char
    else:
      cleaned_text += " "
  while "  " in cleaned_text:
    cleaned_text = cleaned_text.replace("  ", " ")
  while "--" in cleaned_text:
    cleaned_text = cleaned_text.replace("--", "-")
  words = cleaned_text.split(" ")
  words = [word.strip() for word in words if not any(x.isalpha() for x in word)]
  words = [word for word in words if not word.startswith("-")]
  return [word for word in words if word and any(x.isnumeric() for x in word)]


def process_submission(submission, body, db):
  if submission.author.name.lower() in [
      "automoderator",
      "legoidbot",
      "legolinkbot",
  ]:
    return
  if "part identification mega thread" in body.lower():
    return
  body = body.lower().strip()
  set_numbers = get_set_numbers_from_text(body)
  lines = []
  for set_num in set_numbers:
    num = int(set_num.split("-")[0])
    # Always skip a set tag if the number is less than 100, even if the - is present.
    # That's because people say things like "3-4 days"
    if num < 100:
      continue
    # Skip anything between 0 and 3000, and any multiple of 1000 up to 19,000, if the - is not present or there is nothing following the -.
    if ("-" not in set_num or not set_num.split("-")[1]) and (
        num in list(range(0, 3000)) + [i * 1000 for i in range(1, 20)]
    ):
      continue
    if "-" in set_num and set_num.split("-")[1]:
      variant_id = int(set_num.split("-")[1])
    else:
      variant_id = 1
    if str(num) not in db:
      continue
    items = db[str(num)]
    for item in items:
      if item["variant"] != variant_id:
        continue
      if "ownedBy" in item and item["ownedBy"] < 15:
        continue
      lines.append(
          f"[{num}-{item['variant']}:"
          f" {item['name']}](https://brickset.com/sets/{num}-{item['variant']})"
          f" [[Photo]](https://images.brickset.com/sets/images/{num}-{item['variant']}.jpg)"
      )
  if not lines:
    return
  # Do this instead of using a set so the ordering is stable, even though this is n^2.
  deduped_lines = []
  for line in lines:
    if line not in deduped_lines:
      deduped_lines.append(line)
  reply_text = "\n\n".join(deduped_lines)
  try:
    submission.reply(reply_text)
  except Exception as e:
    print(
        "Failed to reply to submission with text:\n\n"
        + reply_text
        + "\n\nAnd with error "
        + str(e)
    )


def process_subreddit(subreddit, prev_seen_ids, db, new_ids):
  # Pass new_ids as an arg and update it so, even if we fail here, new IDs will still get updated, and then written out afterwards

  # Handle comments
  comments = subreddit.comments(limit=20)
  for comment in comments:
    # 		try:
    # 			comment.refresh()
    # 		except:
    # 			continue
    new_ids.append(comment.id)
    if comment.id in prev_seen_ids:
      continue
    process_submission(comment, comment.body, db)

  # Handle posts
  posts = subreddit.new(limit=10)
  for post in posts:
    new_ids.append(post.id)
    if post.id in prev_seen_ids:
      continue
    process_submission(post, post.title + " " + post.selftext, db)
  return


def main():
  db = get_database(SETS_FNAME)
  if not db:
    return

  with open(IDS_FNAME, "r") as infile:
    prev_seen_ids = infile.read().splitlines()

  reddit = praw.Reddit(
      client_id=tokens.client_id,
      client_secret=tokens.client_secret,
      user_agent="Lego Bot for r/LEGO" + " v1.0 (by u/RegExr)",
      refresh_token=tokens.refresh_token,
  )

  new_ids = []
  try:
    for subreddit_name in [
        "lego",
        "legomarket",
        "legotechnic",
        "legowintervillage",
        "bioniclelego",
        "legodeal",
        "legostarwars",
        "afol",
        "legocastles",
        "legostarwarsde",
    ]:
      subreddit = reddit.subreddit(subreddit_name)
      process_subreddit(subreddit, prev_seen_ids, db, new_ids)
  except Exception as e:
    print("Failed to run ID bot with error " + str(e))
    # Add the old IDs to the new IDs if we failed to run so we write out the superset of everything and don't drop anything off
    # That way, when we start passing again, we won't spam the people who were on the list of seen IDs because they didn't prematurely drop off
  # 		new_ids += [x for x in prev_seen_ids if x not in new_ids]

  with open(IDS_FNAME, "a") as outfile:
    outfile.write("\n" + "\n".join([str(x) for x in new_ids]))


if __name__ == "__main__":
  main()

