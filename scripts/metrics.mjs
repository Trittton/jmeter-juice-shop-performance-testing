// Keep full precision until after the pass/fail decision.
export function measure(samples, seconds) {
  if (!samples.length || !(seconds > 0)) throw new Error('No steady-state samples to measure.');
  const elapsed = samples.map((s) => s.elapsed).sort((a, b) => a - b);
  // Nearest-rank percentile: always a response time that was really measured.
  const percentile = (p) => elapsed[Math.ceil((p / 100) * elapsed.length) - 1] ?? 0;
  const failed = samples.filter((s) => !s.ok).length;
  return {
    requests: samples.length,
    requestsPerSecond: samples.length / seconds,
    errorPercent: (100 * failed) / samples.length,
    p50Ms: percentile(50),
    p95Ms: percentile(95),
    p99Ms: percentile(99),
    maxMs: elapsed.at(-1) ?? 0,
  };
}

export function check(summary, targets) {
  return [
    ['P95 response time', summary.p95Ms, 'ms', '≤', targets.p95Ms],
    ['Failed requests', summary.errorPercent, '%', '≤', targets.errorPercent],
    ['Requests per second', summary.requestsPerSecond, '', '≥', targets.requestsPerSecond],
  ].map(([name, value, unit, sign, limit]) => ({
    name,
    value: `${Number(value.toFixed(5))}${unit && ' '}${unit}`,
    target: `${sign} ${limit}${unit && ' '}${unit}`,
    ok: sign === '≤' ? value <= limit : value >= limit,
  }));
}
