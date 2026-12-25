import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { evaluate, inventoryReport, listControls, listRoutes } = require('../behavior/evaluate.cjs');

const passing = (suite, title) => ({
  testFilePath: `${process.cwd()}/${suite}`,
  testResults: [{ title, status: 'passed' }],
});

test('lists app screens without layouts or the native intent handler', () => {
  const routes = listRoutes();
  assert.equal(routes.includes('_layout'), false);
  assert.equal(routes.includes('+native-intent'), false);
  assert.equal(routes.includes('journal-entry'), true);
  assert.equal(routes.includes('(tabs)/accounts'), true);
});

test('lists interactive core controls from press, input and gesture surfaces', () => {
  const controls = listControls();
  assert.equal(controls.includes('AppButton'), true);
  assert.equal(controls.includes('AppToggle'), true);
  assert.equal(controls.includes('SwipeToRemove'), true);
  assert.equal(controls.includes('AppText'), false);
});

test('fails when a new route or control is missing from the registry and backlog', () => {
  const report = inventoryReport({
    criteria: [
      { area: 'Ledger', routes: ['journal-entry'], controls: ['AppButton'], tests: ['ok'] },
    ],
    routeBacklog: [],
    controlBacklog: [],
    routes: ['journal-entry', 'brand-new'],
    controls: ['AppButton', 'BrandNewButton'],
  });
  assert.deepEqual(report.errors, [
    'Unreviewed route: brand-new',
    'Unreviewed control: BrandNewButton',
  ]);
});

test('fails when a mapped item is still on the backlog or a registered name disappeared', () => {
  const report = inventoryReport({
    criteria: [
      { area: 'Ledger', routes: ['journal-entry'], controls: ['AppButton'], tests: ['ok'] },
    ],
    routeBacklog: ['journal-entry', 'gone-route'],
    controlBacklog: ['AppButton', 'GoneControl'],
    routes: ['journal-entry'],
    controls: ['AppButton'],
  });
  assert.deepEqual([...report.errors].sort(), [
    'Remove mapped control from backlog: AppButton',
    'Remove mapped route from backlog: journal-entry',
    'Removed control: GoneControl',
    'Removed route: gone-route',
  ]);
  assert.equal(new Set(report.errors).size, report.errors.length);
});

test('requires every registered criterion to pass exactly once', () => {
  const options = {
    criteria: [
      {
        area: 'Ledger',
        routes: ['fixture-route'],
        controls: [],
        evidence: 'logic',
        suite: 'src/ledger.test.ts',
        tests: ['keeps balances consistent'],
      },
    ],
    routeBacklog: [],
    controlBacklog: [],
    routes: ['fixture-route'],
    controls: [],
    steps: 32,
  };

  assert.equal(
    evaluate([passing('src/ledger.test.ts', 'keeps balances consistent')], options).errors.length,
    0,
  );
  assert.match(
    evaluate([], options).errors.join('\n'),
    /Ledger: keeps balances consistent \(missing\)/,
  );
  assert.match(
    evaluate(
      [
        {
          testFilePath: `${process.cwd()}/src/ledger.test.ts`,
          testResults: [
            { title: 'keeps balances consistent', status: 'passed' },
            { title: 'keeps balances consistent', status: 'passed' },
          ],
        },
      ],
      options,
    ).errors.join('\n'),
    /ambiguous/,
  );
  assert.match(
    evaluate([passing('src/ledger.test.ts', 'keeps balances consistent')], {
      ...options,
      steps: 8,
    }).errors.join('\n'),
    /at least 32 fuzz steps/,
  );
});

test('the checked-in inventory has no unreviewed routes or controls', () => {
  assert.deepEqual(inventoryReport().errors, []);
});

test('one unrelated assertion cannot certify every screen and control', () => {
  const suite = 'src/fake.test.ts';
  const criteria = [
    {
      suite,
      evidence: 'logic',
      tests: ['ok'],
      area: 'unrelated',
      routes: listRoutes(),
      controls: listControls(),
    },
  ];
  assert.match(
    evaluate([passing(suite, 'ok')], {
      criteria,
      routeBacklog: [],
      controlBacklog: [],
    }).errors.join(),
    /Split unrelated/,
  );
});

test('requires a mount and complete trace from the exact passing test', () => {
  const suite = 'src/fake.fuzz.test.tsx';
  const result = passing(suite, 'ok');
  result.testResults[0].fullName = 'group ok';
  const options = {
    criteria: [{ suite, evidence: 'screen', tests: ['ok'], area: 'setup', routes: ['onboarding'] }],
    routes: ['onboarding'],
    controls: [],
    routeBacklog: [],
    controlBacklog: [],
    steps: 32,
  };
  const mount = { suite, fullName: 'group ok', kind: 'mount', component: 'OnboardingScreen' };
  const trace = {
    suite,
    fullName: 'group ok',
    kind: 'fuzz',
    seed: Number(process.env.FUZZ_SEED ?? 4729),
    completed: 32,
  };
  const run = events => evaluate([result], { ...options, events });
  assert.deepEqual(run([mount, trace]).errors, []);
  assert.match(run([{ ...mount, fullName: 'other' }, trace]).errors.join(), /Missing screen/);
  assert.match(run([mount, { ...trace, completed: 31 }]).errors.join(), /short fuzz/);
  assert.deepEqual(run([]).mounted, []);
});

test('interaction review detects handler changes and repeated controls but ignores formatting', () => {
  const { inspect, snapshot, changes } = require('../behavior/interactions.cjs');
  const sites = text => ({ a: inspect('a.tsx', text) });
  const base = snapshot(sites('<Row onPress={open}/>'));
  assert.deepEqual(changes(sites('\n<Row onPress={open} />'), base), []);
  assert.deepEqual(changes(sites('<Row onPress={save}/>'), base), ['a']);
  assert.deepEqual(changes(sites('<><Row onPress={open}/><Row onPress={open}/></>'), base), ['a']);
  assert.deepEqual(changes({}, base), ['a']);
});
