import { by, element, expect, waitFor } from 'detox';
import { launchWithUpdateGate, waitForDashboard } from '../../actions/launch';

jest.setTimeout(180000);

async function cancelAutomaticUpdate() {
  await waitFor(element(by.text('Mock Play update')))
    .toBeVisible()
    .withTimeout(120000);
  await element(by.text('Cancel')).tap();
}

describe('Mandatory update gate', () => {
  it('renders the blocking update screen with a backup option', async () => {
    await launchWithUpdateGate('required');
    await cancelAutomaticUpdate();

    await waitFor(element(by.id('update-required-title')))
      .toBeVisible()
      .withTimeout(120000);
    await expect(element(by.id('update-export-backup'))).toBeVisible();
    await expect(element(by.id('update-now'))).toBeVisible();
    await expect(element(by.id('update-view-changelog'))).toBeVisible();
    await element(by.id('update-view-changelog')).tap();
    await expect(element(by.text("What's new"))).toBeVisible();
    await expect(element(by.id('update-changelog-item-0'))).toBeVisible();
    await element(by.id('update-close-changelog')).tap();
    await element(by.id('update-export-backup')).tap();
    await expect(element(by.text('Backup scope'))).toBeVisible();
    await expect(element(by.text('All spaces'))).toBeVisible();
    await element(by.text('Choose spaces')).tap();
    await expect(element(by.text('Export backup'))).toBeVisible();
  });
});

describe('Available update notice', () => {
  it('keeps the update in Hub after cancelling the automatic prompt', async () => {
    await launchWithUpdateGate('available');
    await cancelAutomaticUpdate();
    await waitForDashboard();

    await element(by.label('View Notifications')).tap();
    await waitFor(element(by.text('A newer version of Full Frills Balance is available.')))
      .toBeVisible()
      .withTimeout(30000);
    await expect(element(by.text('Update now'))).toBeVisible();
  });
});
