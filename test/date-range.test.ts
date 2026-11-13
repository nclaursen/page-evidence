import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {periods} from '../src/core.js';
import {resolveDates,selectDates} from '../src/date-range.js';
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-13T12:00:00Z'))});
afterEach(()=>vi.useRealTimers());
it.each([7,30,60,90])('preserves the %s-day preset',days=>expect(resolveDates(3,days)).toEqual({range:periods(3,days),windowDays:days}));
it('uses inclusive dates and an equal-length preceding comparison across leap day',()=>{
  expect(resolveDates(3,{dateRange:{start:'2024-03-01',end:'2024-03-03'}})).toMatchObject({range:{current:{start:'2024-03-01',end:'2024-03-03'},previous:{start:'2024-02-27',end:'2024-02-29'}},windowDays:3,dateSelection:{comparisonDays:3}});
});
it('supports single days, explicit comparisons, and warns about unequal overlapping totals',()=>{
  expect(resolveDates(3,{dateRange:{start:'2026-10-01',end:'2026-10-01'}}).range.previous).toEqual({start:'2026-09-30',end:'2026-09-30'});
  const selection=resolveDates(3,{dateRange:{start:'2026-10-01',end:'2026-10-31'},comparisonRange:{start:'2026-09-01',end:'2026-10-02'}});
  expect(selection.dateSelection?.warnings.join(' ')).toMatch(/unequal durations.*overlap/);
  expect(selection.windowDays).toBe(31);
});
it('warns at the exact reporting-lag boundary',()=>{
  const safe=resolveDates(3,{dateRange:{start:'2026-11-09',end:'2026-11-09'}});
  expect(safe.dateSelection?.warnings.join(' ')).not.toContain('reporting-lag');
  expect(resolveDates(3,{dateRange:{start:'2026-11-10',end:'2026-11-13'}}).dateSelection?.warnings.join(' ')).toContain('reporting-lag');
});
it.each([
  {start:'2026-02-29',end:'2026-03-01'},
  {start:'2026-01-01',end:'2026-02-30'},
  {start:'2026-1-01',end:'2026-01-02'},
  {start:'2026-10-10',end:'2026-10-01'},
  {start:'2026-11-13',end:'2026-11-14'},
])('rejects invalid, reversed or future periods: %j',dateRange=>expect(()=>resolveDates(3,{dateRange})).toThrow());
it('rejects ambiguous inputs and invalid comparison dates',()=>{
  const dateRange={start:'2026-10-01',end:'2026-10-31'};
  expect(()=>selectDates({windowDays:30,dateRange})).toThrow('not both');
  expect(()=>selectDates({comparisonRange:dateRange})).toThrow('requires dateRange');
  expect(()=>resolveDates(3,{dateRange,comparisonRange:{start:'2026-02-30',end:'2026-03-01'}})).toThrow('comparisonRange');
  expect(()=>resolveDates(3,31)).toThrow('windowDays');
});
