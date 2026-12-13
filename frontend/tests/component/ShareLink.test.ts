import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import ShareLink from '../../src/lib/fileshare/components/ShareLink.svelte';

describe('ShareLink', () => {
  test('shows the QR code only when asked', async () => {
    const screen = await render(ShareLink, {
      link: 'https://josephcicalese.com/utilities/fileshare#key=apple+banana',
    });
    const toggle = screen.getByRole('button', { name: 'Show QR code' });
    const qr = screen.getByRole('img', { name: 'QR code for the download link' });

    await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect.element(qr).not.toBeInTheDocument();

    await toggle.click();
    await expect.element(qr).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: 'Hide QR code' }))
      .toHaveAttribute('aria-expanded', 'true');

    await screen.getByRole('button', { name: 'Hide QR code' }).click();
    await expect.element(qr).not.toBeInTheDocument();
  });
});
