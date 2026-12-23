import { redirectSystemPath } from '../../../app/+native-intent';

it.each(['?code=abc', '?sb_flow_id=id&code=abc', '#error=access_denied'])(
  'leaves OAuth callback %s to the active auth session',
  suffix => {
    expect(
      redirectSystemPath({ path: 'fullfrillsbalance://cloud-account' + suffix, initial: false }),
    ).toBeNull();
  },
);

it.each([
  'fullfrillsbalance://cloud-account',
  'fullfrillsbalance://cloud-account?signOutReview=1',
  'fullfrillsbalance://reset-password?code=abc',
])('preserves navigation to %s', path => {
  expect(redirectSystemPath({ path, initial: false })).toBe(path);
});
