import fs from 'node:fs';
import path from 'node:path';
// Never serialize steps, headers, values, raw errors or attachments.
export default class SafeReporter {
  results = [];
  onTestEnd(test, result) {
    const row = { title: test.title, status: result.status, durationMs: result.duration,
      location: { file: path.basename(test.location.file), line: test.location.line },
      errorLocation: result.error?.location ? { file: path.basename(result.error.location.file || ''), line: result.error.location.line } : undefined,
      safeCode: /^Error: (HTTP_\d+_EXPECTED_\d+|[A-Z_]{4,80})$/.exec(result.error?.message || '')?.[1],
      annotations: test.annotations.filter(a => ['blocked', 'scope'].includes(a.type)) };
    this.results.push(row);
    console.log(`${row.status.toUpperCase()} ${row.title} (${row.durationMs}ms)`);
    if (row.errorLocation) console.log(`  assertion: ${row.errorLocation.file}:${row.errorLocation.line}`);
    if (row.safeCode) console.log(`  code: ${row.safeCode}`);
  }
  onError() { console.log('RUNNER_ERROR: diagnostic content withheld to protect credentials'); }
  onEnd(result) {
    // Playwright also calls onEnd for --list; preserve the last executed report.
    if (!this.results.length) {
      console.log('NO_EXECUTED_TESTS: existing report preserved');
      return;
    }
    const output = path.resolve(process.env.ACCEPTANCE_REPORT || '.cache/final-e2e-results.json');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify({ status: result.status, time: new Date().toISOString(), tests: this.results }, null, 2));
    console.log(`SAFE_REPORT ${output}`);
  }
}
