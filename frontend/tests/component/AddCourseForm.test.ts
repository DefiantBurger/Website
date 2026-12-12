import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import AddCourseForm from '../../src/lib/scheduler/components/AddCourseForm.svelte';
import { removeSemester } from '../../src/lib/scheduler/schedule';
import { schedulerStore } from './schedulerStore';

async function renderForm(semesters: Record<string, string[]>) {
  const store = schedulerStore(semesters);
  const screen = await render(AddCourseForm, { store });
  return {
    store,
    query: screen.getByLabelText('Course to add'),
    semester: screen.getByLabelText('Semester to add the course to'),
    add: screen.getByRole('button', { name: 'Add' }),
  };
}

describe('AddCourseForm', () => {
  test('adds the course to the chosen term and selects it', async () => {
    const { store, query, semester, add } = await renderForm({ fall40: [], spring41: [] });

    await query.fill('math 221');
    await semester.selectOptions('spring41');
    await add.click();

    expect(store.schedule.columnCourseIds.spring41).toEqual(['MATH 221__1']);
    expect(store.selectedCourseId).toBe('MATH 221__1');
    expect(store.notice).toEqual({ kind: 'success', text: 'Added MATH 221 to Spring 2041.' });
    // Normalized to the catalog's code, so adding again is one click.
    await expect.element(query).toHaveValue('MATH 221');
  });

  test('defaults to the first term rather than precollege', async () => {
    const { store, query, semester, add } = await renderForm({ fall40: [], spring41: [] });

    await expect.element(semester).toHaveValue('fall40');
    await query.fill('ECON 101');
    await add.click();

    expect(store.schedule.columnCourseIds.fall40).toEqual(['ECON 101__1']);
  });

  test('falls back to precollege when there are no terms', async () => {
    const { store, query, semester, add } = await renderForm({});

    await expect.element(semester).toHaveValue('precollege');
    await query.fill('ECON 101');
    await add.click();

    expect(store.schedule.columnCourseIds.precollege).toEqual(['ECON 101__1']);
  });

  test('falls back to the first term when the picked one is removed', async () => {
    const { store, query, semester, add } = await renderForm({ fall40: [], spring41: [] });

    await semester.selectOptions('spring41');
    store.apply((schedule) => removeSemester(schedule, 'spring41'));
    await expect.element(semester).toHaveValue('fall40');

    await query.fill('ECON 101');
    await add.click();

    expect(store.schedule.columnCourseIds.fall40).toEqual(['ECON 101__1']);
  });

  test('accepts a unique search hit by title', async () => {
    const { store, query, add } = await renderForm({ fall40: [] });

    await query.fill('microecon');
    await add.click();

    expect(store.schedule.columnCourseIds.fall40).toEqual(['ECON 101__1']);
  });

  test('refuses text that matches no single course', async () => {
    const { store, query, add } = await renderForm({ fall40: [] });

    // Matches all four MATH courses.
    await query.fill('MATH');
    await add.click();

    expect(store.notice).toEqual({
      kind: 'error',
      text: 'Pick a course from the search results before adding.',
    });
    expect(store.canUndo).toBe(false);
    expect(store.selectedCourseId).toBeNull();
  });
});
