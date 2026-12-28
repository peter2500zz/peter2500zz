import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { render } from './render.mjs';

const waka = 'https://wakatime.com/api/v1/users/current/';
const query = `query Profile($login: String!, $after: String) {
  user(login: $login) {
    followers { totalCount }
    repositoriesContributedTo(contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, PULL_REQUEST_REVIEW], first: 1) { totalCount }
    repositories(ownerAffiliations: [OWNER], privacy: PUBLIC, isFork: false, first: 100, after: $after) {
      nodes { stargazerCount }
      pageInfo { hasNextPage endCursor }
    }
    contributionsCollection {
      totalCommitContributions restrictedContributionsCount totalPullRequestContributions
      totalIssueContributions totalPullRequestReviewContributions
      contributionCalendar { weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

// Never include authorization headers, upstream error payloads or query strings in logs.
async function request(fetcher, name, url, token, body) {
  const response = await fetcher(url, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
      ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}. Check token permissions or rate limits.`);
  const result = await response.json().catch(() => null);
  if (!result?.data || result.error || result.errors?.length) throw new Error(`${name}: missing data or API error`);
  return result.data;
}

function count(value) {
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid activity value');
  return value;
}

function dateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw new Error('Invalid activity date');
  return value;
}

async function github(fetcher, login, token) {
  let after = null, stars = 0, user;
  do {
    const page = await request(fetcher, 'GitHub GraphQL', 'https://api.github.com/graphql', token,
      { query, variables: { login, after } });
    user ??= page.user;
    const { nodes, pageInfo } = page.user.repositories;
    for (const repo of nodes) stars += count(repo.stargazerCount);
    if (!pageInfo.hasNextPage) break;
    if (!pageInfo.endCursor || after === pageInfo.endCursor) throw new Error('Invalid GitHub pagination');
    after = pageInfo.endCursor;
  } while (after);
  const cc = user.contributionsCollection;
  const calendar = new Map();
  for (const week of cc.contributionCalendar.weeks) {
    for (const day of week.contributionDays) calendar.set(dateKey(day.date), count(day.contributionCount));
  }
  if (!calendar.size) throw new Error('GitHub: empty contribution calendar');
  return { calendar, stars, repos: count(user.repositoriesContributedTo.totalCount),
    followers: count(user.followers.totalCount), prs: count(cc.totalPullRequestContributions),
    commits: count(cc.totalCommitContributions) + count(cc.restrictedContributionsCount),
    reviews: count(cc.totalPullRequestReviewContributions), issues: count(cc.totalIssueContributions) };
}

function summarize(days) {
  if (!Array.isArray(days) || days.length !== 7) throw new Error('WakaTime: incomplete 7-day summary');
  const totals = new Map();
  const week = days.map(day => {
    if (!Array.isArray(day.languages)) throw new Error('WakaTime: missing languages (read_summaries)');
    let total = 0;
    for (const { name, total_seconds } of day.languages) {
      if (typeof name !== 'string' || !name.trim()) throw new Error('Invalid language name');
      total += count(total_seconds);
      totals.set(name, (totals.get(name) ?? 0) + total_seconds);
    }
    return { date: dateKey(day.range.date), total };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (week.some(({ date }, i) => Date.parse(date) - Date.parse(week[0].date) !== i * 86400000)) {
    throw new Error('WakaTime: non-consecutive summary dates');
  }
  return { week, languages: [...totals].filter(([, seconds]) => seconds > 0).sort((a, b) => b[1] - a[1]) };
}

async function insights(fetcher, token, wait) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await wait(5000 * attempt);
    const data = await request(fetcher, 'WakaTime insights', waka + 'insights/days/last_year', token);
    // A free account may trigger a background refresh on the first request.
    if (data.is_up_to_date === false || data.is_up_to_date === 'false') continue;
    if (!Array.isArray(data.days) || !data.days.length) throw new Error('WakaTime: empty yearly insights');
    return new Map(data.days.map(day => [dateKey(day.date), count(day.total)]));
  }
  throw new Error('WakaTime is refreshing yearly insights. Retry later.');
}

export async function generate({ env = process.env, fetcher = fetch, wait = delay,
  output = resolve('wakatime/stats.svg'), now = new Date() } = {}) {
  const token = env.WAKATIME_OAUTH_TOKEN?.trim();
  if (!token) throw new Error('Set WAKATIME_OAUTH_TOKEN in Actions secrets (read_summaries)');
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY_OWNER) throw new Error('Missing GitHub token or repository owner');
  const [summary, yearly, profile] = await Promise.all([
    request(fetcher, 'WakaTime summaries', waka + 'summaries?range=last_7_days', token).then(summarize),
    insights(fetcher, token, wait), github(fetcher, env.GITHUB_REPOSITORY_OWNER, env.GITHUB_TOKEN),
  ]);
  const today = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  const svg = render({ ...summary, yearly, profile, today });
  if (!svg.endsWith('</svg>') || /(?:NaN|Infinity|undefined|Heatmap Error|Card Error)/.test(svg)) {
    throw new Error('Refusing to publish an invalid SVG');
  }
  await writeFile(output + '.tmp', svg, 'utf8');
  await rename(output + '.tmp', output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generate().catch(err => { console.error(err.message); process.exitCode = 1; });
}
