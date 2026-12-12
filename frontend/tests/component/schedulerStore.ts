import { buildSchedule, parseCatalogFile } from '../../src/lib/scheduler/catalog';
import { SchedulerStore } from '../../src/lib/scheduler/store.svelte';
import type { CourseCatalogFile, CourseCatalogRecord } from '../../src/lib/scheduler/types';

const course = (
  title: string,
  credits: number,
  extra: Partial<CourseCatalogRecord> = {},
): CourseCatalogRecord => ({
  title,
  credits,
  requisites_text: '',
  requires: null,
  not_open_with_credit_for: [],
  last_taught: null,
  ...extra,
});

// Made up, like the unit tests' catalog, so regenerating course_data.json can't break these.
const catalogFile: CourseCatalogFile = {
  version: 2,
  generated: '2026-12-11',
  source: 'test',
  offered_window: { from: 'fall22', to: 'spring26', Fall: 4, Spring: 4 },
  courses: {
    'MATH 221': course('Calculus I', 5),
    'MATH 222': course('Calculus II', 4, {
      requisites_text: 'MATH 221',
      requires: { all: ['MATH 221'] },
    }),
    'MATH 340': course('Linear Algebra', 3, { not_open_with_credit_for: ['MATH 341'] }),
    'MATH 341': course('Linear Algebra Proofs', 3),
    'ECON 101': course('Microeconomics', 4, { times_offered: { Fall: 4, Spring: 0 } }),
  },
};

/** A loaded store; `semesters` is a schedule file's mapping of term key to course names. */
export function schedulerStore(semesters: Record<string, string[]>): SchedulerStore {
  const { catalog, offeredWindow } = parseCatalogFile(catalogFile);
  const store = new SchedulerStore();
  store.offeredWindow = offeredWindow;
  store.load(catalog, buildSchedule(catalog, { semesters }), false);
  return store;
}
