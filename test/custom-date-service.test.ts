import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({gsc:vi.fn(),queryRows:vi.fn(),queryPageRows:vi.fn(),siteQueryRows:vi.fn(),pageSegments:vi.fn(),landingEvidence:vi.fn(),configuredOutcomeEvents:vi.fn()}));
vi.mock('../src/google.js',()=>mocks);
vi.mock('../src/analytics.js',async original=>({...await original<typeof import('../src/analytics.js')>(),analyticsProvider:()=>({landingEvidence:mocks.landingEvidence}),configuredOutcomeEvents:mocks.configuredOutcomeEvents}));
import {renderSearchOpportunities} from '../src/search-opportunities.js';
import {brandSearchPerformance,cacheStatus,changeDigest,clearQueryRowCache,findQuestionOpportunities,findQueryPageDrift,findSearchOpportunities,measurementReadiness,pageContext,pageHistory,pageSegmentContext,queryEntryExit,sync} from '../src/service.js';
const url='https://example.test/page';
const row={url,query:'example phrase',clicks:10,impressions:200,ctr:0.05,position:5};
const dateRange={start:'2026-10-01',end:'2026-10-31'};
const comparisonRange={start:'2026-08-01',end:'2026-08-31'};
const selection={dateRange,comparisonRange};
let dir:string;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'pe-custom-dates-'));
  for(const [key,value]of Object.entries({PAGE_EVIDENCE_DATA_DIR:dir,PAGE_EVIDENCE_PROFILE:'synthetic',SITE_DOMAIN:'example.test',GSC_PROPERTY:'sc-domain:example.test',ANALYTICS_PROVIDER:'none',REPORTING_LAG_DAYS:'3',MATOMO_URL:'https://analytics.example.test',UMBRACO_BASE_URL:'https://example.test'}))vi.stubEnv(key,value);
  vi.clearAllMocks();clearQueryRowCache();
  for(const mock of [mocks.gsc,mocks.queryRows,mocks.queryPageRows,mocks.siteQueryRows])mock.mockReset().mockResolvedValue({rows:[row],truncated:false});
  mocks.pageSegments.mockReset().mockResolvedValue([]);
  mocks.landingEvidence.mockReset().mockImplementation(async period=>({provider:process.env.ANALYTICS_PROVIDER,period,rows:[],sourceSummaries:[],metricLabels:{},coverage:{complete:true,limitations:[]}}));
  mocks.configuredOutcomeEvents.mockResolvedValue({available:false,events:[]});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();clearQueryRowCache();fs.rmSync(dir,{recursive:true,force:true})});
it.each(['ga4','matomo','engage','none'])('forwards both periods and isolates snapshots for %s',async provider=>{
  vi.stubEnv('ANALYTICS_PROVIDER',provider);
  const first=await sync(false,selection);
  expect(first.range).toEqual({current:dateRange,previous:comparisonRange});
  expect(mocks.gsc.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange]);
  expect(mocks.landingEvidence.mock.calls.map(call=>call[0])).toEqual([dateRange,comparisonRange]);
  expect((await sync(false,selection)).cached).toBe(true);
  const other=await sync(false,{dateRange});
  expect(other.id).not.toBe(first.id);
  expect(other.range.previous).toEqual({start:'2026-08-31',end:'2026-09-30'});
  expect(cacheStatus(selection)).toMatchObject({snapshotId:first.id,snapshot:{present:true},windowDays:31});
  expect(pageHistory(url,selection).observations).toHaveLength(1);
  expect(pageHistory(url,30).observations).toHaveLength(0);
});
it('uses snapshot dates for page queries, segments and entry/exit even when opened by ID',async()=>{
  const snapshot=await sync(false,selection);
  expect(await pageContext(url,snapshot.id)).toMatchObject({windowDays:31,dateSelection:{mode:'custom'},periods:snapshot.range});
  expect(mocks.queryRows.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange]);
  await pageSegmentContext(url,'device',10,selection);
  expect(mocks.pageSegments.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange]);
  expect(await queryEntryExit(url,selection)).toMatchObject({windowDays:31,periods:snapshot.range});
});
it('isolates digest checkpoints by both custom periods and keeps presets separate',async()=>{
  expect((await changeDigest(selection)).status).toBe('baseline_needed');
  expect((await changeDigest(selection)).status).toBe('compared');
  expect((await changeDigest({dateRange})).status).toBe('baseline_needed');
  expect((await changeDigest(30)).status).toBe('baseline_needed');
});
it('uses custom dates for independent GSC tools and measurement readiness',async()=>{
  expect(await findQuestionOpportunities(selection)).toMatchObject({windowDays:31,periods:{current:dateRange,previous:comparisonRange}});
  await findQueryPageDrift(selection);
  await brandSearchPerformance({...selection,brandTerms:['example']});
  expect(mocks.siteQueryRows.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange]);
  expect(mocks.queryPageRows.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange,dateRange,comparisonRange]);
  expect(await measurementReadiness(selection)).toMatchObject({periods:{current:dateRange,previous:comparisonRange},dateSelection:{mode:'custom'}});
});
it('keeps incomplete date evidence out of ready comparisons and rejects invalid requests before fetching',async()=>{
  const unequal=await sync(false,{dateRange,comparisonRange:{start:'2026-09-01',end:'2026-09-30'}});
  expect(unequal.coverage.readiness.state).toBe('incomplete_coverage');
  const recent=await sync(false,{dateRange:{start:'2026-11-12',end:'2026-11-13'}});
  expect(recent.coverage.readiness.state).toBe('too_fresh');
  vi.clearAllMocks();
  await expect(sync(false,{dateRange:{start:'2026-02-30',end:'2026-03-01'}})).rejects.toThrow();
  await expect(brandSearchPerformance({...selection,windowDays:30,brandTerms:['example']})).rejects.toThrow('not both');
  expect(mocks.gsc).not.toHaveBeenCalled();expect(mocks.siteQueryRows).not.toHaveBeenCalled();
});

it('uses the same custom periods during opportunity enrichment and includes warnings in text output',async()=>{
  const result=await findSearchOpportunities({...selection,pageBudget:1});
  expect(result).toMatchObject({windowDays:31,periods:{current:dateRange,previous:comparisonRange},dateSelection:{mode:'custom'}});
  expect(mocks.queryRows.mock.calls.map(call=>call[1])).toEqual([dateRange,comparisonRange]);
  expect(renderSearchOpportunities(result)).toContain('Date warning: Historical availability');
  expect(renderSearchOpportunities(result)).toContain('2026-10-01–2026-10-31 versus 2026-08-01–2026-08-31');
});
