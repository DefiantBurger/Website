import { describe, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

import CourseCard from '../../src/lib/scheduler/components/CourseCard.svelte';
import type { SchedulerStore } from '../../src/lib/scheduler/store.svelte';
import { schedulerStore } from './schedulerStore';

// Terms far enough ahead that the offering warnings never count them as past.
const store = () =>
  schedulerStore({
    fall40: ['MATH 222', 'MATH 340', 'MATH 341', 'ECON 101'],
    spring41: ['ECON 101'],
  });

function renderCard(
  store: SchedulerStore,
  courseId: string,
  handlers: {
    ondragovercard?: (after: boolean) => void;
    ondropcard?: (after: boolean) => void;
  } = {},
) {
  return render(CourseCard, {
    store,
    courseId,
    track: () => {},
    ondragovercard: handlers.ondragovercard ?? (() => {}),
    ondropcard: handlers.ondropcard ?? (() => {}),
  });
}

// Over the card's upper or lower half, which decides whether a drop goes before or after it.
function dragEvent(card: HTMLElement, type: 'dragover' | 'drop', half: 'upper' | 'lower') {
  const rect = card.getBoundingClientRect();
  const clientY = rect.top + rect.height * (half === 'upper' ? 0.25 : 0.75);
  const event = new DragEvent(type, { bubbles: true, cancelable: true, clientY });
  card.dispatchEvent(event);
  return event;
}

describe('CourseCard', () => {
  test('selects on click and reports it as pressed', async () => {
    const s = store();
    const screen = await renderCard(s, 'MATH 222__1');
    const card = screen.getByRole('button');

    await expect.element(card).toMatchTextContent(/MATH 222\s+4cr/);
    await expect.element(card).toHaveAttribute('aria-pressed', 'false');

    await card.click();

    expect(s.selectedCourseId).toBe('MATH 222__1');
    await expect.element(card).toHaveAttribute('aria-pressed', 'true');
  });

  test('spells out its warnings for screen readers', async () => {
    const s = store();
    // Scoped to each card's container: the screen queries search the whole page.
    const card = async (id: string) => (await renderCard(s, id)).locator.getByRole('button');
    const prereqs = await card('MATH 222__1');
    const overlap = await card('MATH 340__1');
    const repeat = await card('ECON 101__2');
    const fallRepeat = await card('ECON 101__1');

    await expect.element(prereqs).toHaveAccessibleName(/prerequisites 0% met/);
    await expect.element(overlap).toHaveAccessibleName(/no credit with both this and MATH 341/);
    await expect.element(repeat).toHaveAccessibleName(/repeated, 2 of 2/);
    await expect.element(repeat).toHaveAccessibleName(/not offered in any of the last 4 Springs/);
    // The fall one is offered every fall.
    await expect.element(fallRepeat).toHaveAccessibleName(/repeated, 1 of 2/);
    await expect.element(fallRepeat).not.toHaveAccessibleName(/offered/);
  });

  test('scrolls into view on request, and takes focus only after a keyboard move', async () => {
    const s = store();
    const card = (await renderCard(s, 'MATH 340__1')).getByRole('button');
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');

    s.reveal('MATH 340__1');
    await expect.poll(() => s.revealRequest).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ block: 'center' });
    await expect.element(card).not.toHaveFocus();

    s.reveal('MATH 340__1', true);
    await expect.poll(() => s.revealRequest).toBeNull();
    expect(scrollIntoView.mock.calls[1][0]).toMatchObject({ block: 'nearest' });
    await expect.element(card).toHaveFocus();

    scrollIntoView.mockRestore();
  });

  test('ignores reveal requests for other cards', async () => {
    const s = store();
    await renderCard(s, 'MATH 340__1');

    s.reveal('MATH 341__1');
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Left for the matching card to handle.
    expect(s.revealRequest).toEqual({ courseId: 'MATH 341__1', fromKeyboard: false });
  });

  test('tells the board which half of the card a drag is over', async () => {
    const s = store();
    const ondragovercard = vi.fn();
    const ondropcard = vi.fn();
    const card = (await renderCard(s, 'MATH 340__1', { ondragovercard, ondropcard }))
      .getByRole('button')
      .element() as HTMLElement;

    // preventDefault is what makes the card a drop target at all.
    expect(dragEvent(card, 'dragover', 'upper').defaultPrevented).toBe(true);
    dragEvent(card, 'dragover', 'lower');
    expect(ondragovercard.mock.calls).toEqual([[false], [true]]);

    dragEvent(card, 'drop', 'lower');
    expect(ondropcard).toHaveBeenCalledWith(true);
  });

  test('draws the drop line on the side the board asks for', async () => {
    const s = store();
    const card = (await renderCard(s, 'MATH 340__1')).getByRole('button');

    s.dropLine = { courseId: 'MATH 340__1', after: false };
    await expect.element(card).toHaveClass('drop-before');
    await expect.element(card).not.toHaveClass('drop-after');

    s.dropLine = { courseId: 'MATH 340__1', after: true };
    await expect.element(card).toHaveClass('drop-after');
    await expect.element(card).not.toHaveClass('drop-before');

    s.dropLine = { courseId: 'MATH 341__1', after: true };
    await expect.element(card).not.toHaveClass('drop-after');
  });

  test('starts a drag as the selected card and clears it on drag end', async () => {
    const s = store();
    const card = (await renderCard(s, 'MATH 340__1')).getByRole('button').element();

    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true }));
    expect(s.draggedCourseId).toBe('MATH 340__1');
    expect(s.selectedCourseId).toBe('MATH 340__1');

    card.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    expect(s.draggedCourseId).toBeNull();
  });
});
