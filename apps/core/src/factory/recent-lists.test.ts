import { expect, it } from 'vitest';
import { RecentLists } from './recent-lists.js';

it('shares one look at a folder, and looks again when it is asked to or some time has passed', async () => {
  let now = 0;
  let looks = 0;
  const lists = new RecentLists(
    async () => {
      looks += 1;
      now += 100;
      return [];
    },
    () => now,
  );
  await Promise.all([lists.of('/w', true), lists.of('/w', true)]);
  await lists.of('/w', true);
  expect(looks).toBe(1);
  await lists.of('/w', false);
  expect(looks).toBe(2);
  // It took 100 ms, so for 2 seconds it is not asked for again.
  now += 1_999;
  await lists.of('/w', true);
  expect(looks).toBe(2);
  now += 1;
  await lists.of('/w', true);
  expect(looks).toBe(3);
  lists.clear();
  await lists.of('/w', true);
  expect(looks).toBe(4);
});
