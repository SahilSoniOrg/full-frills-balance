const fs = require('node:fs');
const { summary } = require('./summary.cjs');
const { evaluate } = require('./evaluate.cjs');

module.exports = class BehaviorReporter {
  constructor() {
    this.directory = fs.mkdtempSync(
      require('node:path').join(require('node:os').tmpdir(), 'behavior-'),
    );
    process.env.BEHAVIOR_RUN_DIR = this.directory;
  }
  onRunComplete(_, results) {
    const events = fs.readdirSync(this.directory).flatMap(file =>
      fs
        .readFileSync(require('node:path').join(this.directory, file), 'utf8')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line)),
    );
    fs.rmSync(this.directory, { recursive: true });
    delete process.env.BEHAVIOR_RUN_DIR;
    const report = evaluate(results.testResults, { events });
    if (results.numFailedTestSuites) {
      report.errors.push(`${results.numFailedTestSuites} Jest suites failed in this run`);
    }
    fs.mkdirSync('coverage', { recursive: true });
    const output = process.env.BEHAVIOR_OUTPUT ?? 'coverage/behavior.json';
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    const markdown = summary(report);
    fs.writeFileSync(output.replace(/\.json$/, '') + '.md', markdown);
    if (process.env.GITHUB_STEP_SUMMARY && !process.env.BEHAVIOR_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
    }
    console.log(
      'Mounted screen evidence:',
      report.mounted.length,
      '/',
      report.routeCount,
      'routes. Fuzz traces:',
      report.traces.length,
    );
    console.log(
      `Behavior criteria: ${report.checks.filter(check => check.status === 'passed').length}/${report.checks.length} passed. Routes without mapped criteria: ${report.unmapped.length}/${report.routeCount}. Controls without mapped criteria: ${report.unmappedControls.length}/${report.controlCount}. See ${output}`,
    );
    if (report.errors.length) {
      this.error = new Error(report.errors.join('\n'));
      console.error(this.error.message);
    }
  }
  getLastError() {
    return this.error;
  }
};
