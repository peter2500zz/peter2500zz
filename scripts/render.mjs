// Rank formula and thresholds adapted from wakatimeReadmeStats (see NOTICE).
function rank({ commits, prs, issues, reviews, repos, stars, followers }) {
  const exp = x => 1 - 2 ** -x;
  const log = x => x / (1 + x);
  const score = 100 / 14 * (2 * exp(commits / 1000) + 3 * exp(prs / 50) + exp(issues / 25)
    + exp(reviews / 2) + 2 * log(repos / 5) + 4 * log(stars / 50) + log(followers / 10));
  const names = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Mythic'];
  const thresholds = [0, 10, 25, 45, 70, 90, 99];
  const tier = thresholds.findLastIndex(n => score >= n);
  return { score, tier, name: names[tier], next: names[tier + 1], target: thresholds[tier + 1] ?? 100 };
}

const ink = '#cdd6f4', muted = '#bac2de', pink = '#f38ba8', bar = '#ee6185', track = '#35354b';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (x, y, label, size = 15, anchor = 'start', color = ink, weight = 400) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${color}" font-size="${size}" font-weight="${weight}">${escape(label)}</text>`;
const rect = (x, y, width, height, fill, r = 2) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}" fill="${fill}"/>`;
function duration(seconds) {
  if (seconds > 0 && seconds < 60) return '<1m';
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

function ranking(profile) {
  const { score, tier, name, next, target } = rank(profile);
  const stars = Array.from({ length: 6 }, (_, i) => {
    const a = i * Math.PI / 3;
    const x = Math.round(139 + 55 * Math.sin(a)), y = Math.round(149 - 55 * Math.cos(a));
    return `<path transform="translate(${x} ${y})" d="M0 -12 3 -4 12 -4 5 2 7 11 0 6 -7 11 -5 2 -12 -4 -3 -4Z" fill="${i < tier ? pink : track}" stroke="${pink}"/>`;
  });
  return `<g id="rank">
    ${text(348, 70, 'Yearly Ranking', 21, 'middle', ink, 700)}
    ${stars.join('')}${text(139, 156, name, 18, 'middle', ink, 700)}
    ${text(259, 126, `Percentile ${(100 - score).toFixed(1)}%`, 19, 'start', ink, 600)}
    ${rect(259, 145, 343, 10, track, 5)}${rect(259, 145, (343 * score / target).toFixed(2), 10, bar, 5)}
    ${text(259, 184, next ? `${score.toFixed(1)} / ${target} pts to ${next}` : 'Highest tier', 16, 'start', muted)}
  </g>`;
}

function weekly(week, languages) {
  const total = week.reduce((sum, d) => sum + d.total, 0);
  const max = Math.max(1, ...week.map(d => d.total));
  const bars = week.map(({ date, total }, i) => {
    const x = 72 + 92 * i, height = Math.round(total / max * 95);
    const label = new Date(date).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    return `<g><title>${date}: ${escape(duration(total))}</title>
      ${text(x, 384 - height, duration(total), 13, 'middle')}
      ${rect(x - 12, 394 - height, 24, height, bar, 4)}
      ${text(x, 415, label, 14, 'middle', muted)}</g>`;
  });
  const rows = languages.slice(0, 6);
  if (languages.length > 6) rows[5] = ['Remaining', languages.slice(5).reduce((s, [, v]) => s + v, 0)];
  const top = Math.max(1, ...rows.map(([, seconds]) => seconds));
  const breakdown = rows.map(([name, seconds], i) => {
    const y = 454 + 26 * i;
    const label = [...name].length > 15 ? [...name].slice(0, 14).join('') + '…' : name;
    return `<g><title>${escape(name)}: ${escape(duration(seconds))}</title>
      ${text(35, y, label)}${rect(210, y - 10, 332, 9, track, 4)}
      ${rect(210, y - 10, (332 * seconds / top).toFixed(2), 9, bar, 4)}
      ${text(656, y, duration(seconds), 14, 'end')}</g>`;
  });
  return `<g id="weekly">
    ${text(35, 252, 'This week’s coding time', 20, 'start', ink, 700)}
    ${text(656, 252, duration(total), 18, 'end', ink, 600)}
    ${bars.join('')}${breakdown.join('') || text(348, 454, 'No coding activity this week', 15, 'middle')}
  </g>`;
}

function heatmap(today, yearly, calendar, top) {
  const colors = [track, '#693f58', '#9d506b', '#ce6788', '#f998b6'];
  const cells = [], labels = [];
  const start = Date.parse(today) - 364 * 86400000;
  const offset = (new Date(start).getUTCDay() + 6) % 7;
  for (let i = 0; i < 365; i++) {
    const date = new Date(start + i * 86400000);
    const key = date.toISOString().slice(0, 10);
    const seconds = yearly.get(key) ?? 0, contributions = calendar.get(key) ?? 0;
    // Scale the two sources independently: one hour of coding or five contributions per level.
    const level = Math.min(4, Math.ceil(Math.max(seconds / 3600, contributions / 5)));
    const x = 48 + Math.floor((offset + i) / 7) * 12, y = 64 + (offset + i) % 7 * 12;
    if (date.getUTCDate() === 1 && x < 663) {
      labels.push(text(x, 55, date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), 12, 'start', muted));
    }
    cells.push(`<g><title>${key}: ${escape(duration(seconds))}, ${contributions} contributions</title>${rect(x, y, 10, 10, colors[level])}</g>`);
  }
  return `<g id="heatmap" transform="translate(0 ${top})">
    ${text(35, 25, 'Activity · Last 365 days', 20, 'start', ink, 700)}
    ${text(656, 25, 'WakaTime + GitHub', 14, 'end', muted)}
    ${['Mon', 'Wed', 'Fri'].map((day, n) => text(40, 73 + 24 * n, day, 11, 'end', muted)).join('')}
    ${labels.join('')}${cells.join('\n')}
    ${text(48, 172, '1 level = 1h coding or 5 contributions, up to 4 levels', 12, 'start', muted)}
    ${text(545, 172, 'Less', 12, 'end', muted)}${colors.map((c, i) => rect(553 + 13 * i, 162, 10, 10, c)).join('')}
    ${text(622, 172, 'More', 12, 'start', muted)}
  </g>`;
}

export function render({ week, languages, yearly, profile, today }) {
  const top = 460 + Math.max(1, Math.min(6, languages.length)) * 26;
  const height = top + 199;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="696" height="${height}" viewBox="0 0 696 ${height}" font-family="Calibri,Arial,sans-serif" role="img" aria-labelledby="title">
    <title id="title">GitHub ranking, coding time ${week[0].date} to ${week[6].date}, and activity through ${today}</title>
    <rect x="1" y="1" width="694" height="${height - 2}" fill="#1e1e2e" stroke="${ink}" stroke-width="2" rx="11"/>
    <path d="M23 23l6 14 6-10 6 10 6-14" stroke="${pink}" stroke-width="3" stroke-linejoin="round" fill="none"/>
    ${text(58, 37, 'Stats', 22, 'start', ink, 700)}${text(666, 36, today, 14, 'end', muted)}
    ${ranking(profile)}${weekly(week, languages)}${heatmap(today, yearly, profile.calendar, top)}
  </svg>`;
}
