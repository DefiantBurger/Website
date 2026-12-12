import { describe, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import FilePicker from '../../src/lib/fileshare/components/FilePicker.svelte';

const file = (name: string, bytes: number) => new File(['x'.repeat(bytes)], name);

describe('FilePicker', () => {
  test('passes picked files up', async () => {
    const onchange = vi.fn();
    const screen = await render(FilePicker, { id: 'files', files: [], onchange });

    await screen.getByLabelText(/Files/).upload([file('a.txt', 3), file('b.txt', 5)]);

    expect(onchange).toHaveBeenCalledOnce();
    expect(onchange.mock.calls[0][0].map((picked: File) => picked.name)).toEqual([
      'a.txt',
      'b.txt',
    ]);
  });

  test('lists the selection with a total, and clears it', async () => {
    const onchange = vi.fn();
    // iOS names every photo image.jpg, so duplicate names must both show.
    const files = [file('image.jpg', 1024), file('image.jpg', 1024)];
    const screen = await render(FilePicker, { id: 'files', files, onchange });

    await expect.element(screen.getByText(/^2 files, /)).toBeVisible();
    await expect.element(screen.getByRole('listitem')).toHaveLength(2);

    await screen.getByRole('button', { name: 'Clear' }).click();
    expect(onchange).toHaveBeenCalledWith([]);
  });

  test('says "file" for one file and shows nothing for none', async () => {
    const screen = await render(FilePicker, {
      id: 'files',
      files: [file('a.txt', 3)],
      onchange: () => {},
    });
    await expect.element(screen.getByText(/^1 file, /)).toBeVisible();

    await screen.rerender({ files: [] });
    await expect.element(screen.getByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
  });

  test('mirrors pasted or cleared selections into the input', async () => {
    const screen = await render(FilePicker, {
      id: 'files',
      files: [file('a.txt', 3), file('b.txt', 5)],
      onchange: () => {},
    });
    const input = screen.getByLabelText(/Files/).element() as HTMLInputElement;

    // Otherwise a form submit or a later "pick more" would see a stale selection.
    await expect.poll(() => input.files?.length).toBe(2);

    await screen.rerender({ files: [file('c.txt', 1)] });
    await expect
      .poll(() => [...(input.files ?? [])].map((picked) => picked.name))
      .toEqual(['c.txt']);

    await screen.rerender({ files: [] });
    await expect.poll(() => input.files?.length).toBe(0);
  });
});
