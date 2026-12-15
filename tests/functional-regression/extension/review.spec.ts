import { expect, test } from '../fixtures';
import type { ExtensionPanel } from '../pages/panel';
import type { TestApp } from '../support/testApp';

/** Records "add a mug to the cart" on the test shop and stops, leaving one drafted test case in Review. */
async function recordCartJourney(ext: ExtensionPanel, testApp: TestApp): Promise<void> {
  const app = await ext.openApp(testApp.url('/products'));
  await ext.record.addEnvironment('Test shop');
  await ext.record.startOn(app);
  await app.getByRole('button', { name: 'Add to cart' }).first().click();
  await expect(app.getByText('Cart: 1')).toBeVisible();
  await ext.record.expectStep(/Add to cart/);
  await ext.record.stopRecording();
  await expect(ext.review.cards).toHaveCount(1);
}

test.describe('Extension: review test cases on this computer', () => {
  test('@positive the draft is edited, submitted, and authorized by a different person', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await recordCartJourney(ext, testApp);

    await ext.review.setSummary('Add a mug to the cart');
    await ext.review.editStep(1, { expected: 'The cart count shows 1' });
    await ext.review.addStep();
    await expect(ext.review.steps).toHaveCount(2);
    await ext.review.editStep(2, { action: 'Open the cart', expected: 'The cart lists the mug' });
    await ext.review.expectStatus('Draft');

    await ext.review.submit('Asha (author)');
    await ext.review.expectStatus('In review');
    await expect(ext.review.summary).toBeDisabled();

    await ext.review.authorizeLocally('Kiran (reviewer)');
    // Authorized cases leave Review for the Test repository.
    await expect(ext.review.allAuthorized).toBeVisible();
    await expect(ext.review.cards).toHaveCount(0);
    await expect(ext.review.authorizedNote).toContainText('1 authorized test case is in the Test repository');

    await ext.shell.open('repository');
    await expect(ext.repository.count).toHaveText('1');
    await expect(ext.repository.waiting).toHaveCount(0);
  });

  test('@negative the author cannot authorize their own case', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await recordCartJourney(ext, testApp);
    await ext.review.submit('Asha');
    await ext.review.authorizeLocally('Asha');
    await expect(ext.panel.getByText(/different person|another person|cannot authorize/i).first()).toBeVisible();
    await ext.review.expectStatus('In review');
  });

  test('@negative a case cannot be submitted without the author check, or rejected without a comment', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await recordCartJourney(ext, testApp);
    await ext.panel.getByTestId('tc-author').fill('Asha');
    await ext.review.submitButton.click();
    await ext.review.expectStatus('Draft');

    await ext.review.submit('Asha');
    await ext.review.rejectLocally('Kiran', '');
    await expect(ext.panel.getByText('Say what needs fixing when rejecting.')).toBeVisible();
    await ext.review.expectStatus('In review');
    await ext.review.rejectLocally('Kiran', 'Expected result is vague.');
    await ext.review.expectStatus('Rejected');
    await expect(ext.panel.getByTestId('tc-decision')).toContainText('Rejected by Kiran');
  });

  test('@negative a summary left empty blocks submitting', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await recordCartJourney(ext, testApp);
    await ext.review.setSummary('');
    await ext.panel.getByTestId('tc-author-checked').check();
    await ext.panel.getByTestId('tc-author').fill('Asha');
    await ext.review.submitButton.click();
    await ext.review.expectStatus('Draft');
  });

  test('@positive a submitted case is withdrawn for editing, and a draft is deleted', async ({ extension, testApp }) => {
    const ext = await extension();
    await ext.asGuest();
    await recordCartJourney(ext, testApp);
    await ext.review.submit('Asha');
    await ext.review.withdraw();
    await ext.review.expectStatus('Draft');
    await expect(ext.review.summary).toBeEnabled();
    await ext.review.deleteCase();
    await expect(ext.review.empty).toBeVisible();
  });
});
