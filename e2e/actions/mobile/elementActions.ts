import { element, by, waitFor } from 'detox';
import { DEFAULT_TIMEOUT_MS } from '../../constants/timeouts';

export async function tapById(testId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
  const target = element(by.id(testId));
  try {
    await waitFor(target).toBeVisible().withTimeout(Math.min(timeoutMs, 8000));
  } catch {
    await scrollToId(testId, timeoutMs);
  }
  await target.tap();
}

export async function waitForEnabledById(
  testId: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  const target = element(by.id(testId));
  await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const attributes = await target.getAttributes();
    const enabled =
      'elements' in attributes
        ? attributes.elements.some(item => item.enabled)
        : attributes.enabled;
    if (enabled) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Detox element ${testId} did not become enabled within ${timeoutMs}ms`);
}

export async function typeById(
  testId: string,
  text: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  const target = element(by.id(testId));
  await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  await target.tap();
  await target.clearText();
  await target.typeText(text);
}

export async function replaceById(
  testId: string,
  text: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  const target = element(by.id(testId));
  await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  await target.tap();
  await target.replaceText(text);
}

export async function tapByLabel(
  label: string | RegExp,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  // Android often exposes both the pressable row and nested TextView with the same
  // label; prefer the first match so Detox does not fail on ambiguity.
  const target = element(by.label(label)).atIndex(0);
  try {
    await waitFor(target).toBeVisible().withTimeout(Math.min(timeoutMs, 8000));
  } catch {
    await scrollUntilVisible(target);
    await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  }
  await target.tap();
}

// `whileElement` takes a matcher, not an indexed element, so each entry must
// resolve to a single scroll view. Stacked routes keep other scroll views
// mounted, which makes the generic type match ambiguous; named scrollers go first.
const SCROLL_VIEW_MATCHERS = [
  by.id('settings-scroll'),
  by.id('page-scroll'),
  by.id('navigation-drawer-scroll'),
  by.type('scrollview'),
];

async function scrollUntilVisible(
  target: Parameters<typeof waitFor>[0],
  direction: 'up' | 'down' = 'down',
): Promise<void> {
  for (const scrollMatcher of SCROLL_VIEW_MATCHERS) {
    try {
      await waitFor(target).toBeVisible().whileElement(scrollMatcher).scroll(250, direction);
      return;
    } catch {
      // This container is absent, ambiguous, or hit its edge before revealing the target.
    }
  }
}

export async function tapByText(
  text: string | RegExp,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  const target = element(by.text(text));
  try {
    await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  } catch {
    await scrollUntilVisible(target);
    await waitFor(target).toBeVisible().withTimeout(timeoutMs);
  }
  await target.tap();
}

/** Visible text that Android may render as more than one TextView. */
export async function waitForVisibleText(
  text: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  await waitFor(element(by.text(text)).atIndex(0))
    .toBeVisible()
    .withTimeout(timeoutMs);
}

export async function scrollToId(testId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
  const target = element(by.id(testId));
  await scrollUntilVisible(target, 'down');
  await waitFor(target).toBeVisible().withTimeout(timeoutMs);
}
