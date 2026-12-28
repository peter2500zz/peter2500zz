import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { generate } from './generate.mjs';

const env = { WAKATIME_OAUTH_TOKEN: 'test-waka', GITHUB_TOKEN: 'test-github', GITHUB_REPOSITORY_OWNER: 'demo' };
function fixture() {
  const days = Array.from({ length: 7 }, (_, i) => ({
    range: { date: `2026-12-${21 + i}` }, languages: [{ name: 'A&B <demo>', total_seconds: 600 * i }],
  }));
  const year = { days: [{ date: '2026-12-26', total: 3600 }] };
  const user = {
    repositories: { nodes: [{ stargazerCount: 8 }], pageInfo: { hasNextPage: false } },
    followers: { totalCount: 11 }, repositoriesContributedTo: { totalCount: 8 },
    contributionsCollection: {
      totalCommitContributions: 210, restrictedContributionsCount: 0, totalIssueContributions: 6,
      totalPullRequestContributions: 13, totalPullRequestReviewContributions: 3,
      contributionCalendar: { weeks: [{ contributionDays: [{ date: '2026-12-25', contributionCount: 8 }] }] },
    },
  };
  return { days, year, user };
}

async function setup(t) {
  const dir = await mkdtemp(resolve('.profile-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = resolve(dir, 'stats.svg');
  await writeFile(output, 'previous good card');
  const data = fixture();
  const fetcher = async (url, options) => {
    const gh = url === 'https://api.github.com/graphql';
    assert.ok(gh || url.startsWith('https://wakatime.com/api/v1/users/current/'));
    assert.equal(options.headers.Authorization, `Bearer ${gh ? 'test-github' : 'test-waka'}`);
    assert.equal(options.redirect, 'error');
    assert.doesNotMatch(url, /test-waka|test-github/);
    if (gh) {
      assert.equal(JSON.parse(options.body).variables.login, 'demo');
      return Response.json({ data: { user: data.user }, errors: data.errors });
    }
    if (data.denied) return Response.json({ error: 'private upstream message' }, { status: 401 });
    return Response.json({ data: url.endsWith('last_7_days') ? data.days : data.year });
  };
  return { data, read: () => readFile(output, 'utf8'), run: options => generate({
    output, env, fetcher, now: new Date('2026-12-27T19:00:00Z'), wait: async () => {}, ...options,
  }) };
}

test('render all sections, escape names, use Shanghai time and keep credentials out', async t => {
  const { run, read } = await setup(t);
  await run();
  const svg = await read();
  assert.match(svg, /id="rank"[\s\S]+id="weekly"[\s\S]+id="heatmap"/);
  assert.match(svg, /A&amp;B &lt;demo&gt;/);
  assert.match(svg, /2026-12-28/);
  assert.match(svg, /3h 30m/);
  assert.equal(svg.match(/ contributions<\/title>/g).length, 365);
  assert.doesNotMatch(svg, /test-waka|test-github|NaN|undefined/);
});

test('retry stale insights and allow an idle week', async t => {
  const { run, read, data } = await setup(t);
  data.year.is_up_to_date = false;
  data.days.forEach(day => { day.languages = []; });
  await run({ wait: async () => { data.year.is_up_to_date = true; } });
  assert.match(await read(), /No coding activity/);
});

for (const [reason, alter, pattern] of [
  ['unauthorized', d => { d.denied = true; }, /HTTP 401/],
  ['missing week', d => { d.days = []; }, /incomplete/],
  ['bad duration', d => { d.days[2].languages[0].total_seconds = -5; }, /Invalid activity/],
  ['GitHub partial result', d => { d.errors = [{}]; }, /GraphQL/],
  ['stale year', d => { d.year.is_up_to_date = false; }, /refreshing/],
  ['missing heatmap', d => { d.year.days = []; }, /empty yearly/],
]) {
  test(`${reason} leaves the old file untouched`, async t => {
    const { run, read, data } = await setup(t);
    alter(data);
    await assert.rejects(run(), pattern);
    assert.equal(await read(), 'previous good card');
  });
}

test('missing secrets stop before any network request', async t => {
  const { run, read } = await setup(t);
  await assert.rejects(run({ env: {}, fetcher: () => assert.fail('unexpected request') }), /WAKATIME_OAUTH_TOKEN/);
  assert.equal(await read(), 'previous good card');
});
