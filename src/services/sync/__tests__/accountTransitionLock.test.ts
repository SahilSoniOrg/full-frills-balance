import {
  beginAccountTransition,
  completeAccountTransition,
  getAccountTransitionSnapshot,
  subscribeAccountTransition,
} from '../accountTransitionLock';

test('overlapping transition completion keeps the account gate pending until every transition ends', () => {
  const states: boolean[] = [];
  const unsubscribe = subscribeAccountTransition(() =>
    states.push(getAccountTransitionSnapshot().pending),
  );
  const first = beginAccountTransition();
  const second = beginAccountTransition();
  completeAccountTransition(first);
  expect(getAccountTransitionSnapshot().pending).toBe(true);
  completeAccountTransition(second);
  expect(states).toEqual([true, true, true, false]);
  unsubscribe();
});
