import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * This is a clinical report people read at a kitchen table and print for an
 * appointment, so contrast, names and heading order are not decoration. The
 * unit tests cannot see any of it.
 */

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function expectNoViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const summary = results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.help} — ${violation.nodes
        .map((node) => node.target.join(' '))
        .join(', ')}`,
  );
  expect(summary, `axe violations: ${label}`).toEqual([]);
}

test('the landing page has no WCAG A/AA violations', async ({ page }) => {
  await page.goto('/SokeriReport/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoViolations(page, 'landing');
});

test('the sample report has no WCAG A/AA violations', async ({ page }) => {
  await page.goto('/SokeriReport/');
  await page.getByRole('button', { name: /sample data/i }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoViolations(page, 'report');
});
