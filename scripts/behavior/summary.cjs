function summary(report) {
  const passed = report.checks.filter(check => check.status === 'passed');
  const actions = report.traces.reduce((n, t) => n + t.completed, 0);
  const lines = [
    '# Behavior verification',
    '',
    '**' +
      (report.errors.length ? 'Failed' : 'Passed') +
      '** · ' +
      passed.length +
      '/' +
      report.checks.length +
      ' registered assertions · seed ' +
      report.seed,
    '',
    '| Evidence | Observed |',
    '| --- | ---: |',
    ...['logic', 'integration', 'component', 'screen'].map(
      kind =>
        '| Passing ' +
        kind +
        ' assertions | ' +
        passed.filter(check => check.evidence === kind).length +
        ' |',
    ),
    '| Routes associated with criteria | ' +
      (report.routeCount - report.unmapped.length) +
      '/' +
      report.routeCount +
      ' |',
    '| Routes with a required screen mount | ' +
      report.mounted.length +
      '/' +
      report.routeCount +
      ' |',
    '| Core controls mounted | ' + report.mountedControls.length + '/' + report.controlCount + ' |',
    '| Completed fuzz steps | ' + actions + ' |',
    '| State-machine invariant runs | ' +
      report.traces.reduce((n, t) => n + t.invariantRuns, 0) +
      ' |',
    '',
    'Browser and device journeys run separately. A mounted screen may use mocked dependencies.',
    '',
    '## Routes without direct screen evidence',
    '',
    ...(report.withoutMount.length
      ? report.withoutMount.map(route => '- `' + route + '`')
      : ['None']),
    '',
    '## Enforcement errors',
    '',
    ...(report.errors.length ? report.errors.map(error => '- ' + error) : ['None']),
  ];
  return lines.join('\n') + '\n';
}
module.exports = { summary };
