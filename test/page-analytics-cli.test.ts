import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({pageAcquisition:vi.fn(),pageBehaviour:vi.fn(),pageTransitions:vi.fn()}));
vi.mock('../src/service.js',async original=>({...await original<typeof import('../src/service.js')>(),...mocks}));
const argv=process.argv;
beforeEach(()=>{vi.resetModules();vi.clearAllMocks();for(const method of Object.values(mocks))method.mockResolvedValue({state:'unsupported'});vi.spyOn(console,'log').mockImplementation(()=>{})});
afterEach(()=>{process.argv=argv;vi.restoreAllMocks()});
it.each([['page-acquisition','pageAcquisition'],['page-behaviour','pageBehaviour'],['page-transitions','pageTransitions']] as const)('forwards custom ranges and bounded controls for %s',async(command,method)=>{
  process.argv=['node','cli',command,'https://example.test/guide','--start=2026-10-01','--end=2026-10-31','--compare-start=2026-08-01','--compare-end=2026-08-31','--limit=3','--refresh'];
  await import('../src/cli.js');
  expect(mocks[method]).toHaveBeenCalledWith({url:'https://example.test/guide',dateRange:{start:'2026-10-01',end:'2026-10-31'},comparisonRange:{start:'2026-08-01',end:'2026-08-31'},limit:3,refresh:true});
});
it('preserves default presets and the shared external-text boundary',async()=>{
  process.argv=['node','cli','page-behaviour','https://example.test/guide'];await import('../src/cli.js');
  expect(mocks.pageBehaviour).toHaveBeenCalledWith({url:'https://example.test/guide',windowDays:30,limit:10,refresh:false});
  const result=JSON.parse(vi.mocked(console.log).mock.calls[0][0]);expect(result.untrustedText.scope).toContain('URLs');
});
