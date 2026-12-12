import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import StatusMessage from '../../src/lib/components/StatusMessage.svelte';

describe('StatusMessage', () => {
  test('mounts empty, then fills in so screen readers announce it', async () => {
    const screen = await render(StatusMessage, { kind: 'success', message: 'Saved.' });
    const region = screen.getByRole('status');

    // Checked straight after mounting, well inside the 100 ms delay.
    expect(region.element().textContent).toBe('');
    await expect.element(region).toHaveTextContent('Saved.');
    await expect.element(region).toHaveAttribute('aria-live', 'polite');
  });

  test('interrupts as an alert for errors', async () => {
    const screen = await render(StatusMessage, { kind: 'error', message: 'Upload failed.' });
    const alert = screen.getByRole('alert');

    await expect.element(alert).toHaveTextContent('Upload failed.');
    await expect.element(alert).toHaveAttribute('aria-live', 'assertive');
  });
});
