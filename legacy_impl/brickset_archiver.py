from datetime import datetime
import json
import requests

API_KEY = ""

years = ','.join(
    [str(x) for x in list(range(1940, datetime.now().year + 1))[::-1]]
)

with open('sets.json', 'r') as infile:
  all_sets = json.load(infile)

sets = True
pageNumber = 0
while sets:
  pageNumber += 1
  params = json.dumps(
      {'pageSize': 500, 'pageNumber': pageNumber, 'year': years}
  )
  r = requests.get(
      'https://brickset.com/api/v3.asmx/getSets?apiKey=' + API_KEY + '&userHash=&params='
      + params
  )
  sets = r.json()['sets']
  for s in sets:
    if s['number'] not in all_sets:
      print('Found new set number ' + str(s['number']))
      all_sets[s['number']] = []
    if not any(
        _s['variant'] == s['numberVariant'] for _s in all_sets[s['number']]
    ):
      print(
          'Found new set variant '
          + str(s['number'])
          + '-'
          + str(s['numberVariant'])
      )
      all_sets[s['number']].append(
          {'name': s['name'], 'variant': s['numberVariant'], 'ownedBy': 0}
      )
    # Update the name field, as this can change
    for s_variant in all_sets[s['number']]:
      if (
          s_variant['variant'] == s['numberVariant']
          and s_variant['name'] != s['name']
      ):
        print(
            'Updated name from '
            + s_variant['name']
            + ' to '
            + s['name']
            + ' for set '
            + str(s['number'])
            + '-'
            + str(s['numberVariant'])
        )
        s_variant['name'] = s['name']
    # Update the ownedBy field.
    if (
        'collections' in s
        and s['collections']
        and 'ownedBy' in s['collections']
    ):
      ownedby = s['collections']['ownedBy']
    else:
      ownedby = 0

    for s_variant in all_sets[s['number']]:
      if s_variant['variant'] == s['numberVariant']:
        s_variant['ownedBy'] = ownedby

with open('sets.json', 'w') as outfile:
  outfile.write(json.dumps(all_sets, sort_keys=True, indent=4))

