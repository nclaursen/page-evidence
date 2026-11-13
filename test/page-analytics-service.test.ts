import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({factory:vi.fn(),acquisition:vi.fn(),behaviour:vi.fn(),transitions:vi.fn(),gsc:vi.fn(),landingEvidence:vi.fn()}));
vi.mock('../src/analytics.js',()=>({analyticsProvider:mocks.factory,configuredOutcomeEvents:vi.fn()}));
vi.mock('../src/google.js',()=>({gsc:mocks.gsc,queryRows:vi.fn(),queryPageRows:vi.fn(),siteQueryRows:vi.fn(),pageSegments:vi.fn()}));
import {pageAcquisition,pageBehaviour,pageTransitions,clearPageAnalyticsCache,pageAnalyticsCacheStatus} from '../src/page-analytics-service.js';
import {clearQueryRowCache,refreshEvidence,sync} from '../src/service.js';
import {config} from '../src/core.js';
import {pageMetric,pageReport,featureEvidence} from '../src/page-analytics.js';
import {QUERY_TTL_MS} from '../src/freshness.js';
const url='https://example.test/guide',dateRange={start:'2026-10-01',end:'2026-10-31'},comparisonRange={start:'2026-08-01',end:'2026-08-31'};
let dir:string;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));vi.clearAllMocks();clearPageAnalyticsCache();
  dir=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'pe-page-service-')),'private');
  for(const [key,value]of Object.entries({PAGE_EVIDENCE_DATA_DIR:dir,PAGE_EVIDENCE_PROFILE:'synthetic',SITE_DOMAIN:'example.test',GSC_PROPERTY:'sc-domain:example.test',ANALYTICS_PROVIDER:'ga4',GA4_PROPERTY_ID:'123',MATOMO_URL:'https://analytics.example.test',UMBRACO_BASE_URL:'https://example.test',REPORTING_LAG_DAYS:'3'}))vi.stubEnv(key,value);
  const result=async(period:any)=>featureEvidence([pageReport('synthetic','synthetic','test scope',period,{count:pageMetric('Source count','count','Synthetic observation.')},[{dimensions:{label:'example'},metrics:{count:0}}],10)]);
  for(const method of [mocks.acquisition,mocks.behaviour,mocks.transitions])method.mockReset().mockImplementation(result);
  mocks.factory.mockReset().mockImplementation(()=>({name:process.env.ANALYTICS_PROVIDER,landingEvidence:mocks.landingEvidence,...(process.env.ANALYTICS_PROVIDER==='none'?{}:{pageBehaviour:mocks.behaviour,...(process.env.ANALYTICS_PROVIDER==='engage'?{}:{pageAcquisition:mocks.acquisition,pageTransitions:mocks.transitions})})}));
});
afterEach(()=>{clearPageAnalyticsCache();vi.useRealTimers();vi.unstubAllEnvs();fs.rmSync(path.dirname(dir),{recursive:true,force:true})});
it.each(['ga4','matomo','engage','none'])('preserves identity, custom dates and provider availability for %s',async provider=>{
  vi.stubEnv('ANALYTICS_PROVIDER',provider);
  const input={url,dateRange,comparisonRange};
  const result=await pageBehaviour(input);
  expect(result).toMatchObject({profile:'synthetic',analyticsProvider:provider,url,windowDays:31,periods:{current:dateRange,previous:comparisonRange}});
  if(provider==='none')expect(result.state).toBe('unsupported');
  else expect(mocks.behaviour.mock.calls.map(call=>call[0])).toEqual([dateRange,comparisonRange]);
  expect(mocks.gsc).not.toHaveBeenCalled();expect(fs.existsSync(dir)).toBe(false);
});
it('returns unsupported states without calling unverified Engage methods',async()=>{
  vi.stubEnv('ANALYTICS_PROVIDER','engage');
  expect((await pageAcquisition({url})).state).toBe('unsupported');
  expect((await pageTransitions({url})).state).toBe('unsupported');
  expect(mocks.acquisition).not.toHaveBeenCalled();expect(mocks.transitions).not.toHaveBeenCalled();
});
it('isolates successful periods from failures, removes failures from cache, and sanitizes errors',async()=>{
  mocks.behaviour.mockRejectedValueOnce(Error('private token and URL'));
  const result=await pageBehaviour({url});
  expect(result).toMatchObject({state:'partial',evidence:{current:{state:'failed'},previous:{state:'observed'}}});
  expect(JSON.stringify(result)).not.toContain('private token');
  await pageBehaviour({url});expect(mocks.behaviour).toHaveBeenCalledTimes(4);
  mocks.factory.mockImplementationOnce(()=>{throw Error('missing secret')});
  const missing=await pageTransitions({url});expect(missing.state).toBe('not_configured');expect(JSON.stringify(missing)).not.toContain('missing secret');
});
it('retries partially failed source reports while caching successful zero evidence',async()=>{
  mocks.acquisition.mockResolvedValueOnce({state:'partial',reports:[{state:'failed'}],limitations:[]});
  await pageAcquisition({url});await pageAcquisition({url});expect(mocks.acquisition).toHaveBeenCalledTimes(4);
  const hit=await pageAcquisition({url});expect(hit.freshness.cached).toBe(true);
  expect(hit.evidence.current.reports[0].rows[0].metrics.count).toBe(0);
});
it('isolates cache by feature, URL, date pair, limits, profile, settings and data directory',async()=>{
  await pageAcquisition({url,dateRange,comparisonRange});await pageAcquisition({url,dateRange,comparisonRange});
  expect(mocks.acquisition).toHaveBeenCalledTimes(2);
  await pageAcquisition({url,dateRange});await pageAcquisition({url: url+'/other',dateRange});await pageAcquisition({url,dateRange,limit:1});
  vi.stubEnv('PAGE_EVIDENCE_PROFILE','other');await pageAcquisition({url,dateRange});
  vi.stubEnv('GSC_PROPERTY','sc-domain:other.test');await pageAcquisition({url,dateRange});
  vi.stubEnv('PAGE_EVIDENCE_DATA_DIR',dir+'-other');await pageAcquisition({url,dateRange});
  expect(mocks.acquisition).toHaveBeenCalledTimes(14);
  await pageTransitions({url,dateRange});expect(mocks.transitions).toHaveBeenCalledTimes(2);
});
it('expires, explicitly refreshes, bounds and clears the cache',async()=>{
  await pageBehaviour({url});expect(pageAnalyticsCacheStatus(config()).entries).toBe(1);
  vi.setSystemTime(Date.now()+QUERY_TTL_MS);expect((await pageBehaviour({url})).freshness.cached).toBe(false);
  await pageBehaviour({url,refresh:true});expect(mocks.behaviour).toHaveBeenCalledTimes(6);
  for(let i=0;i<32;i++)await pageBehaviour({url:url+'/'+i});
  expect(pageAnalyticsCacheStatus(config()).entries).toBe(30);
  clearQueryRowCache();expect(pageAnalyticsCacheStatus(config()).entries).toBe(0);
});
it('site refresh clears the selected profile optional cache and baseline sync never calls optional reports',async()=>{
  vi.stubEnv('ANALYTICS_PROVIDER','none');
  mocks.gsc.mockResolvedValue({rows:[],truncated:false});mocks.landingEvidence.mockResolvedValue({provider:'none',metricLabels:{},rows:[],sourceSummaries:[],coverage:{complete:true,limitations:[]}});
  await sync(false);expect(mocks.acquisition).not.toHaveBeenCalled();expect(mocks.behaviour).not.toHaveBeenCalled();expect(mocks.transitions).not.toHaveBeenCalled();
  await pageTransitions({url});expect(pageAnalyticsCacheStatus(config()).entries).toBe(1);
  await refreshEvidence();expect(pageAnalyticsCacheStatus(config()).entries).toBe(0);
});
it.each([{url:'https://other.test/page'},{url:'javascript:alert(1)'},{url:'https://user:pass@example.test/page'},{url:'/guide'},{url,limit:0},{url,windowDays:31},{url,dateRange,windowDays:30}])('rejects unsafe or invalid input before accessing providers: %j',async input=>{
  await expect(pageBehaviour(input)).rejects.toThrow();expect(mocks.factory).not.toHaveBeenCalled();
});
