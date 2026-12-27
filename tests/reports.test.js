import { it, expect } from 'vitest';
import { periods, recordViewing, report } from '../src/services/report.js';

it('credits episode dates separately from completed seasons, movies and legacy titles', () => {
  const counts = new Map();
  const add = (date, field, value = 1) => {
    const row = counts.get(date) || {};
    row[field] = (row[field] || 0) + value;
    counts.set(date, row);
  };
  const done = { status:'WATCHED', watchedOn:'2026-02-01' };
  recordViewing({ ...done, type:'SERIES', season:2, rating:5, runtime:30,
    episodeLog:[{ date:'2026-01-31', count:3 }, { date:done.watchedOn, count:1 }] }, add);
  recordViewing({ ...done, type:'SERIES' }, add);
  recordViewing({ ...done, type:'MOVIE', rating:4, runtime:80, tmdb:{ genres:['Drama'] } }, add);
  const day = (date) => report({ from:date, to:date }, counts, [], new Map());
  expect(day('2026-01-31').totals).toMatchObject({ episodes:3, watchMinutes:90, watched:0 });
  expect(day(done.watchedOn)).toMatchObject({ topGenre:'Drama', totals:{
    episodes:1, watchMinutes:110, seasons:1, watched:3, movies:1, averageRating:4.5,
  } });
});

it('aligns incomplete periods and whole calendar months including leap days', () => {
  const span = (date, unit = 'month') => periods({ date, today:'2026-03-12', unit });
  expect(span('2026-03-01').previous.to).toBe('2026-02-12');
  expect(span('2024-03-31').previous.to).toBe('2024-02-29');
  expect(span('2026-03-12','week').current.from).toBe('2026-03-09');
  expect(span('2026-03-12','year').previous.to).toBe('2025-03-12');
});

it('skips empty sleep dates and caps weekly credits separately', () => {
  const from = '2026-03-09', to = '2026-03-15';
  const rows = new Map([[from,{ sleep:420 }],[to,{ sleep:480 }]]);
  const { totals } = report({ from, to }, rows, [
    { _id:'a', startDate:from, frequencyType:'WEEKLY', targetPerWeek:1 },
    { _id:'b', startDate:from, frequencyType:'SPECIFIC_DAYS', daysOfWeek:[1] },
  ], new Map([['a',new Set([from,to])]]));
  expect(totals.averageSleep).toBe(450);
  expect(totals.consistency).toBe(50);
});
