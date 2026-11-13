import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({brandSearchPerformance:vi.fn(),pageContext:vi.fn()}));
vi.mock('../src/service.js',async original=>({...await original<typeof import('../src/service.js')>(),...mocks}));
const argv=process.argv;
beforeEach(()=>{
  vi.resetModules();vi.clearAllMocks();mocks.brandSearchPerformance.mockResolvedValue({});mocks.pageContext.mockResolvedValue({});
  vi.spyOn(console,'log').mockImplementation(()=>{});vi.spyOn(console,'error').mockImplementation(()=>{});
  vi.spyOn(process,'exit').mockImplementation(()=>{throw Error('CLI exit')});
});
afterEach(()=>{process.argv=argv;vi.restoreAllMocks()});
it('forwards custom periods through object-based CLI commands',async()=>{
  process.argv=['node','cli','brand-search','--start=2026-10-01','--end=2026-10-31','--compare-start=2026-09-01','--compare-end=2026-09-30'];
  await import('../src/cli.js');
  expect(mocks.brandSearchPerformance).toHaveBeenCalledWith({brandTerms:undefined,dateRange:{start:'2026-10-01',end:'2026-10-31'},comparisonRange:{start:'2026-09-01',end:'2026-09-30'},limit:5,refresh:false});
});
it('forwards a custom selection through positional page commands',async()=>{
  process.argv=['node','cli','page','https://example.test/page','--start=2026-10-01','--end=2026-10-31'];
  await import('../src/cli.js');
  expect(mocks.pageContext).toHaveBeenCalledWith('https://example.test/page',undefined,5,{dateRange:{start:'2026-10-01',end:'2026-10-31'}});
});
it.each([
  ['--start=2026-10-01'],
  ['--start=2026-10-01','--end=2026-10-31','--days=30'],
  ['--compare-start=2026-09-01','--compare-end=2026-09-30'],
  ['--start=2026-02-30','--end=2026-03-01'],
])('rejects invalid CLI selection %j before calling the service',async(...flags)=>{
  process.argv=['node','cli','brand-search',...flags];
  await expect(import('../src/cli.js')).rejects.toThrow('CLI exit');
  expect(mocks.brandSearchPerformance).not.toHaveBeenCalled();
});
