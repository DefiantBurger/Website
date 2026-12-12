import { afterEach, describe, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import CopyButton from '../../src/lib/fileshare/components/CopyButton.svelte';

describe('CopyButton', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('copies its text and confirms, then goes back to its label', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const screen = await render(CopyButton, { text: 'apple banana cherry', label: 'Copy key' });
    const button = screen.getByRole('button');

    await expect.element(button).toHaveTextContent('Copy key');
    await button.click();

    expect(writeText).toHaveBeenCalledWith('apple banana cherry');
    await expect.element(button).toHaveTextContent('Copied');
    await expect.element(button, { timeout: 3000 }).toHaveTextContent('Copy key');
  });

  test('says so when the clipboard refuses', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied'));
    const screen = await render(CopyButton, { text: 'x' });

    await screen.getByRole('button').click();

    await expect.element(screen.getByRole('button')).toHaveTextContent('Copy failed');
  });
});
