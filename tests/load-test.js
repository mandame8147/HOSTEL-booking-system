const fs = require('node:fs');
const path = require('node:path');
const autocannon = require('autocannon');

const url = process.env.LOAD_TEST_URL || 'http://127.0.0.1:3000/api/rooms?limit=100';
const connections = Number(process.env.LOAD_TEST_CONNECTIONS || 500);
const duration = Number(process.env.LOAD_TEST_DURATION || 10);
const outputPath = path.join(__dirname, '..', 'docs', 'load-test-results.json');

autocannon({ url, connections, duration, pipelining: 1 }, (error, result) => {
  if (error) {
    console.error(`Load test failed: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const report = {
    target: url,
    concurrency: connections,
    durationSeconds: duration,
    generatedAt: new Date().toISOString(),
    requestsPerSecond: result.requests.average,
    throughputBytesPerSecond: result.throughput.average,
    latencyMs: result.latency,
    p95LatencyUpperBoundMs: result.latency.p97_5,
    p95UnderTwoSeconds: result.latency.p97_5 < 2000,
    requests: result.requests,
    non2xx: result.non2xx,
    errors: result.errors,
    timeouts: result.timeouts
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Requests/sec: ${result.requests.average}`);
  console.log(`Latency p97.5 (conservative p95 upper bound): ${result.latency.p97_5} ms`);
  console.log(`Errors/timeouts/non-2xx: ${result.errors}/${result.timeouts}/${result.non2xx}`);
  console.log(`Results saved to ${outputPath}`);
  if (result.errors || result.timeouts || result.non2xx || !report.p95UnderTwoSeconds) process.exitCode = 1;
});
