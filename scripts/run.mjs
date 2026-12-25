// Runs a profile from profiles.json, measures the steady part of each run and
// exits with 1 when a target is missed.
//
//   node scripts/run.mjs load [http://localhost:3000]
import { check, measure } from './metrics.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [profileName = 'load', target = 'http://localhost:3000'] = process.argv.slice(2);
const profile = JSON.parse(fs.readFileSync('profiles.json', 'utf8'))[profileName];
if (!profile) fail(`Unknown profile "${profileName}". See profiles.json.`);

// Load is only for a server you run yourself, so nothing else is accepted.
const url = new URL(target);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
  fail(`Refusing to put load on ${url.hostname}. Start the shop on this machine.`);
}
if (!process.env.JMETER_HOME) fail('Set JMETER_HOME to the JMeter 5.6.3 folder.');

const version = await fetch(new URL('/rest/admin/application-version', url))
  .then((response) => response.json())
  .then(
    (body) => body.version,
    () => undefined,
  );
if (!version) fail(`No Juice Shop at ${url.origin}.`);

if (version !== '20.5.0') fail('This workload requires Juice Shop 20.5.0.');

const outDir = path.join('results', profileName);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const summaries = profile.runs.map(execute);
const checks = profile.targets ? check(summaries[0], profile.targets) : [];
const report = markdown();
fs.writeFileSync(path.join(outDir, 'summary.md'), report);
fs.writeFileSync(
  path.join(outDir, 'summary.json'),
  JSON.stringify({ profile: profileName, juiceShop: version, summaries, checks }, null, 2),
);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
console.log(`\n${report}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);

function execute({ users, rampUp, duration }) {
  const name = `${users}-users`;
  const jtl = path.join(outDir, `${name}.jtl`);
  const run = spawnSync(
    'java',
    [
      '-Xms512m',
      '-Xmx1g',
      '-jar',
      path.join(process.env.JMETER_HOME, 'bin', 'ApacheJMeter.jar'),
      '-n',
      ...['-t', 'tests/shopper-journey.jmx'],
      ...['-l', jtl],
      ...['-j', path.join(outDir, `${name}.log`)],
      ...['-e', '-o', path.join(outDir, `${name}-dashboard`)],
      `-Jprotocol=${url.protocol.replace(':', '')}`,
      `-Jhost=${url.hostname}`,
      `-Jport=${url.port || (url.protocol === "https:" ? 443 : 80)}`,
      `-Jusers=${users}`,
      `-JrampUp=${rampUp}`,
      `-Jduration=${duration}`,
      '-Jjmeter.save.saveservice.output_format=csv',
    ],
    { stdio: 'inherit' },
  );
  if (run.status !== 0) fail(`JMeter ended with ${run.status ?? run.error?.message}.`);

  const samples = readCsv(jtl).map((row) => ({
    start: Number(row.timeStamp),
    elapsed: Number(row.elapsed),
    label: row.label,
    ok: row.success === 'true',
    reason: `${row.responseCode} ${row.responseMessage}`.replace(/\s+/g, ' ').slice(0, 120),
  }));
  if (samples.length === 0) fail('JMeter recorded no samples.');

  // The first users are alone on the server, so the ramp-up would flatter the numbers.
  const first = Math.min(...samples.map((s) => s.start));
  const from = first + rampUp * 1000;
  const to = first + duration * 1000;
  const steady = samples.filter((s) => s.start >= from && s.start < to);
  const labels = [...new Set(steady.map((s) => s.label))];
  return {
    users,
    steadySeconds: duration - rampUp,
    ...measure(steady, duration - rampUp),
    steps: labels.map((label) => ({
      label,
      ...measure(
        steady.filter((s) => s.label === label),
        duration - rampUp,
      ),
    })),
    errors: tally(steady.filter((s) => !s.ok).map((s) => `${s.label}: ${s.reason}`)),
  };
}

function markdown() {
  const table = (head, rows) =>
    [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
  const parts = [`## ${profileName}: Juice Shop ${version}`, `${profile.purpose}.`];
  if (checks.length) {
    parts.push(
      table(
        ['Target', 'Limit', 'Measured', 'Result'],
        checks.map((c) => [c.name, c.target, c.value, c.ok ? 'pass' : '**FAIL**']),
      ),
    );
  }
  const numbers = (m) => [
    m.requests,
    round(m.requestsPerSecond, 3),
    `${round(m.errorPercent, 3)}%`,
    m.p50Ms,
    m.p95Ms,
    m.p99Ms,
    m.maxMs,
  ];
  const columns = ['Requests', 'Per second', 'Failed', 'P50 ms', 'P95 ms', 'P99 ms', 'Max ms'];
  parts.push(
    table(
      ['Users', ...columns],
      summaries.map((s) => [s.users, ...numbers(s)]),
    ),
  );
  if (summaries.length === 1) {
    parts.push(
      table(
        ['Step', ...columns],
        summaries[0].steps.map((s) => [s.label, ...numbers(s)]),
      ),
    );
  }
  for (const s of summaries) {
    const errors = Object.entries(s.errors);
    if (errors.length) {
      parts.push(
        `Errors with ${s.users} users:\n\n${errors.map(([k, n]) => `- ${n} × ${k}`).join('\n')}`,
      );
    }
  }
  parts.push(`Measured after the ramp-up, for ${summaries[0].steadySeconds} s per run.`);
  return `${parts.join('\n\n')}\n`;
}

function readCsv(file) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  const text = fs.readFileSync(file, 'utf8');
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[(i += 1)];
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',' || char === '\n') {
      rows.at(-1).push(cell.replace(/\r$/, ''));
      cell = '';
      if (char === '\n') rows.push([]);
    } else cell += char;
  }
  const [head, ...body] = rows.filter((row) => row.length > 1);
  return body.map((row) => Object.fromEntries(head.map((name, i) => [name, row[i]])));
}

function tally(items) {
  const counts = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

function round(value, digits) {
  return Number(value.toFixed(digits));
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
