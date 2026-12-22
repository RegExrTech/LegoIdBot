import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildReplyText,
  extractCandidateSets,
  formatSetLink,
  getSetNumbersFromText,
  parseManualSetQuery,
} from '../core/parser';

test('getSetNumbersFromText strips URLs, currencies, parts, pieces, and insider points', () => {
  const input = [
    'Check https://brickset.com/sets/75192-1 and http://example.com/10300',
    'and www.lego.com/en-us/product/42115',
    'Costs $75192 or €10300 or £42115 or ₹5000',
    'Uses piece 3001, part number 3002, part #3003, pc #3004',
    'Has 7541 pieces, 4000 parts, 3500 pcs, 5000 points, 6500 insider points',
    'Actual set: 21325 and 10497-1!',
  ]
    .join('\n')
    .toLowerCase();

  assert.deepEqual(getSetNumbersFromText(input), ['21325', '10497-1']);
});

test('getSetNumbersFromText handles punctuation, repeated hyphens, leading hyphens, and alphanumerics', () => {
  const tokens = getSetNumbersFromText('set75192 75192a -10300 (42115), 75313--2, 10294/10305.'.toLowerCase());
  assert.deepEqual(tokens, ['42115', '75313-2', '10294', '10305']);
});

test('extractCandidateSets enforces legacy number filtering rules', () => {
  // < 100 always skipped, even with a variant suffix ("3-4 days")
  assert.deepEqual(extractCandidateSets('3-4 days, 99-1, 42'), []);

  // 0..2999 and multiples of 1000 up to 19,000 skipped without a variant
  assert.deepEqual(
    extractCandidateSets('100 1999 2024 2999 3000 4000 10000 19000 1000- 5000-'),
    [],
  );

  // Explicit variant suffix rescues numbers in 100..2999 and multiples of 1000
  assert.deepEqual(
    extractCandidateSets('100-1 1000-1 2024-2 5000-1 19000-1'),
    [
      { raw: '100-1', number: 100, variant: 1 },
      { raw: '1000-1', number: 1000, variant: 1 },
      { raw: '2024-2', number: 2024, variant: 2 },
      { raw: '5000-1', number: 5000, variant: 1 },
      { raw: '19000-1', number: 19000, variant: 1 },
    ],
  );

  // 20000 is above 19,000 so not excluded by range(1, 20) * 1000
  assert.deepEqual(extractCandidateSets('20000 3001 75192'), [
    { raw: '20000', number: 20000, variant: 1 },
    { raw: '3001', number: 3001, variant: 1 },
    { raw: '75192', number: 75192, variant: 1 },
  ]);
});

test('extractCandidateSets deduplicates in first-seen order and treats bare number as variant 1', () => {
  const candidates = extractCandidateSets('Love 75192, also 10300-1, and 75192-1 again, plus 75192-2');
  assert.deepEqual(candidates, [
    { raw: '75192', number: 75192, variant: 1 },
    { raw: '10300-1', number: 10300, variant: 1 },
    { raw: '75192-2', number: 75192, variant: 2 },
  ]);
});

test('extractCandidateSets safely ignores non-ASCII numeric tokens and huge integers', () => {
  assert.deepEqual(extractCandidateSets('75192² ½ 999999999999999999999999 75192-² 10300'), [
    { raw: '10300', number: 10300, variant: 1 },
  ]);
});

test('extractCandidateSets handles markdown links without matching URL set IDs', () => {
  const text = 'See [this set](https://brickset.com/sets/75192-1/millennium-falcon) vs 10300';
  assert.deepEqual(extractCandidateSets(text), [{ raw: '10300', number: 10300, variant: 1 }]);
});

test('formatSetLink and buildReplyText produce exact legacy markdown and cap reply length', () => {
  const line1 = formatSetLink(75192, 1, 'Millennium Falcon');
  assert.equal(
    line1,
    '[75192-1: Millennium Falcon](https://brickset.com/sets/75192-1) [[Photo]](https://images.brickset.com/sets/images/75192-1.jpg)',
  );

  const line2 = formatSetLink(10300, 1, 'Back to the Future Time Machine');
  assert.equal(buildReplyText([line1, line2, line1]), `${line1}\n\n${line2}`);

  // Caps below maxLength cleanly at line boundaries
  assert.equal(buildReplyText([line1, line2], line1.length + 10), line1);
});

test('parseManualSetQuery parses numeric and alphanumeric set queries', () => {
  assert.deepEqual(parseManualSetQuery('75192'), { number: '75192', variant: 1 });
  assert.deepEqual(parseManualSetQuery(' 10300-2 '), { number: '10300', variant: 2 });
  assert.deepEqual(parseManualSetQuery('COMCON034-1'), { number: 'COMCON034', variant: 1 });
  assert.equal(parseManualSetQuery(''), undefined);
  assert.equal(parseManualSetQuery('75192-0'), undefined);
  assert.equal(parseManualSetQuery('bad input!'), undefined);
});
