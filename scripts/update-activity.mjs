// In Actions, use GitHub's API. Local refreshes need only Node 20+.
import { writeFile } from 'node:fs/promises';

const profile = 'miccyyxxmhrga01';
const today = new Date().toISOString().slice(0, 10);
const dayMs = 86_400_000;
const firstDay = Date.parse(today) - 14 * dayMs;

async function apiCalendar(token) {
  const query = `query($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          weeks { contributionDays { date count: contributionCount } }
        }
      }
    }
  }`;
  const variables = {
    login: profile,
    from: new Date(firstDay).toISOString(),
    to: new Date(Date.parse(today) - 1000).toISOString(),
  };
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error('GitHub API could not return the calendar.');
  return data.user.contributionsCollection.contributionCalendar.weeks.flatMap(w => w.contributionDays);
}

async function publicCalendar() {
  const response = await fetch(`https://github.com/users/${profile}/contributions`, {
    headers: { 'Accept-Language': 'en' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub calendar returned HTTP ${response.status}`);
  const html = await response.text();
  // Match the tooltip attached to each calendar square by its ID.
  const cells = /data-date="(\d{4}-\d{2}-\d{2})"[^>]* id="(contribution-day-[\w-]+)"[^>]*><\/td>\s*<tool-tip[^>]* for="\2"[^>]*>(No|[\d,]+) contributions? on /g;
  return Array.from(html.matchAll(cells), ([, date, , label]) => ({
    date, count: label === 'No' ? 0 : Number(label.replaceAll(',', '')),
  }));
}

function completeSeries(days) {
  const counts = new Map(days.map(d => [d.date, d.count]));
  return Array.from({ length: 14 }, (_, i) => {
    const date = new Date(firstDay + i * dayMs).toISOString().slice(0, 10);
    const count = counts.get(date);
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`Missing or invalid contribution count for ${date}.`);
    }
    return { date, count };
  });
}

async function loadSeries() {
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_TOKEN) {
    try {
      return completeSeries(await apiCalendar(process.env.GITHUB_TOKEN));
    } catch {
      console.warn('The GitHub API calendar is unavailable. Trying the public profile.');
    }
  }
  return completeSeries(await publicCalendar());
}

// A failed refresh must leave the published graph intact.
const series = await loadSeries();

const shortDate = date => new Date(date).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', timeZone: 'UTC',
});
const total = series.reduce((sum, day) => sum + day.count, 0);
const start = series[0].date, end = series.at(-1).date;
const firstYear = start.slice(0, 4) === end.slice(0, 4) ? '' : ', ' + start.slice(0, 4);
const range = shortDate(start) + firstYear + ' – ' + shortDate(end) + ', ' + end.slice(0, 4);
const title = `${total} contribution${total === 1 ? '' : 's'}  ·  ${range}`;
const ceiling = Math.max(3, 3 * Math.ceil(Math.max(...series.map(d => d.count)) / 3));
const points = series.map(({ count, date }, i) => ({
  x: 49 + i * 60, y: 225 - Math.round(count / ceiling * 156), date, count,
}));

// Horizontal tangents at the points keep the curve between actual values.
let curve = `M${points[0].x} ${points[0].y}`;
for (const [i, point] of points.entries()) {
  if (!i) continue;
  const prev = points[i - 1];
  curve += ` C${prev.x + 25} ${prev.y} ${point.x - 25} ${point.y} ${point.x} ${point.y}`;
}

const grid = [0, 1, 2, 3].map(i => {
  const y = 225 - 52 * i;
  return `<path d="M49 ${y}H829" stroke="#30363d"/><text x="27" y="${y + 5}">${i * ceiling / 3}</text>`;
});
const markers = points.map(({ x, y, date }, i) => {
  const tick = (i % 2 === 0 && i < 12) || i === 13;
  return `<circle cx="${x}" cy="${y}" r="3.8" fill="#fff"/>` +
    (tick ? `<text x="${x}" y="257">${shortDate(date)}</text>` : '');
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="274" viewBox="0 0 880 274" role="img" aria-labelledby="title details">
  <title id="title">${title}</title>
  <desc id="details">${series.map(d => shortDate(d.date) + ' ' + d.count).join(', ')}</desc>
  <style>
    @media (max-width: 540px) {
      text { font-size: 26px }
      .heading { font-size: 30px }
    }
  </style>
  <defs>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#fff" stop-opacity=".24"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".04"/>
    </linearGradient>
  </defs>
  <rect width="880" height="274" fill="#0d1117"/>
  <g text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#b8c0c9">
    <text class="heading" x="440" y="35" font-size="19" fill="#f0f3f6" font-weight="bold">${title}</text>
    ${grid.join('\n    ')}
    <path d="${curve} V225 H49 Z" fill="url(#shade)"/>
    <path d="${curve}" fill="none" stroke="#f0f3f6" stroke-width="2.5"/>
    ${markers.join('\n    ')}
  </g>
</svg>
`;

await writeFile(new URL('../assets/activity.svg', import.meta.url), svg);
console.log(title);
