import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isChristmasSeason, SEASON_SCRIPT } from '../src/lib/season.ts';

const cases: [string, boolean][] = [
    ['2026-11-30T23:59:59+03:00', false],
    ['2026-12-01T00:00:00+03:00', true],
    ['2026-12-25T12:00:00+03:00', true],
    ['2027-01-02T23:59:59+03:00', true],
    ['2027-01-03T00:00:00+03:00', false],
];

test('the Christmas theme switches on and off on Kenyan dates', () => {
    for (const [at, expected] of cases) assert.equal(isChristmasSeason(Date.parse(at)), expected, at);
});

test('the inline layout script agrees with isChristmasSeason', () => {
    for (const [at, expected] of cases) {
        const dataset: Record<string, string> = {};
        vm.runInNewContext(SEASON_SCRIPT, {
            Date: { now: () => Date.parse(at) },
            document: { documentElement: { dataset } },
        });
        assert.equal(dataset.season === 'christmas', expected, at);
    }
});
