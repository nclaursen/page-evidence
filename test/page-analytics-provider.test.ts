import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {config} from '../src/core.js';
import {Ga4Provider,MatomoProvider,EngageProvider,NoneProvider} from '../src/analytics.js';
import {engagePageBehaviour} from '../src/analytics-page.js';
const mocks=vi.hoisted(()=>({runReport:vi.fn(),checkCompatibility:vi.fn()}));
vi.mock('googleapis',()=>({google:{analyticsdata:()=>({properties:mocks})}}));
vi.mock('../src/google.js',()=>({oauth:()=>({client:{synthetic:true}})}));
const period={start:'2026-10-01',end:'2026-10-31'},url='https://example.test/guide';
beforeEach(()=>{
  vi.clearAllMocks();
  for(const [key,value]of Object.entries({SITE_DOMAIN:'example.test',GSC_PROPERTY:'sc-domain:example.test',ANALYTICS_PROVIDER:'ga4',GA4_PROPERTY_ID:'123',MATOMO_URL:'https://analytics.example.test/',MATOMO_SITE_ID:'7',MATOMO_TOKEN_AUTH:'synthetic-secret',ANALYTICS_ROW_CAP:'100'}))vi.stubEnv(key,value);
  mocks.checkCompatibility.mockImplementation(async({requestBody}:any)=>({data:{dimensionCompatibilities:requestBody.dimensions.map((d:any)=>({dimensionMetadata:{apiName:d.name},compatibility:'COMPATIBLE'})),metricCompatibilities:requestBody.metrics.map((m:any)=>({metricMetadata:{apiName:m.name},compatibility:'COMPATIBLE'}))}}));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
function matomo(handler:(method:string,params:URLSearchParams)=>unknown){const requests:URLSearchParams[]=[];vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{const params=new URLSearchParams(String(init.body));requests.push(params);return new Response(JSON.stringify(handler(params.get('method')!,params)))}));return requests}

describe('selected-page Matomo evidence',()=>{
  it.each([
    {entries:12,state:'partial'},
    {entries:0,state:'not_observed'},
    {entries:null,state:'partial'},
  ])('checks empty segment reports against unsegmented entries ($entries)',async({entries,state})=>{
    const requests=matomo(method=>method==='Actions.getPageUrl'?[{entry_nb_visits:entries}]:[]);
    const result=await new MatomoProvider(config()).pageAcquisition(period,url,3);
    expect(result.state).toBe(state);
    expect(result.reports).toHaveLength(4);
    expect(result.reports.every(report=>report.rows.length===0)).toBe(true);
    expect(result.availabilityCheck).toMatchObject({source:'Actions.getPageUrl',period,rows:[{dimensions:{url},metrics:{entry_nb_visits:entries}}]});
    const check=requests.find(request=>request.get('method')==='Actions.getPageUrl')!;
    expect(check.get('segment')).toBeNull();expect(check.get('pageUrl')).toBe(url);
    expect(check.get('filter_limit')).toBe('2');expect(check.get('date')).toBe('2026-10-01,2026-10-31');
    expect(requests).toHaveLength(5);
    if(entries===0)expect(result.unavailable).toBeUndefined();
    else expect(result.unavailable?.acquisition).toContain('archive availability');
    if(entries===12)expect(result.unavailable?.acquisition).toContain('server cause has not been established');
  });
  it('keeps an unavailable entry check explicit and does not expose provider errors',async()=>{
    matomo(method=>method==='Actions.getPageUrl'?{result:'error',message:'private details'}:[]);
    const result=await new MatomoProvider(config()).pageAcquisition(period,url,3);
    expect(result).toMatchObject({state:'partial',availabilityCheck:{state:'failed',rows:[]}});
    expect(result.unavailable?.acquisition).toBeDefined();
    expect(JSON.stringify(result)).not.toContain('private details');
  });
  it('retrieves acquisition for an escaped entry-page cohort and preserves partial report failures',async()=>{
    const tricky='https://example.test/guide?x=a;b,c';
    const requests=matomo(method=>method==='Referrers.getWebsites'?{result:'error',message:'private details'}:[{label:'Example source',nb_visits:0,nb_actions:5,bounce_rate:'25%'}]);
    const result=await new MatomoProvider(config()).pageAcquisition(period,tricky,5);
    expect(result.state).toBe('partial');expect(result.reports).toHaveLength(4);
    expect(result.reports[0].rows[0].metrics).toEqual({nb_visits:0,nb_actions:5,bounce_rate:.25});
    expect(result.reports[2].state).toBe('failed');expect(JSON.stringify(result)).not.toContain('private details');
    expect(requests.map(request=>request.get('method'))).toEqual(['Referrers.getReferrerType','Referrers.getSearchEngines','Referrers.getWebsites','Referrers.getCampaigns']);
    expect(requests.every(request=>request.get('segment')===`entryPageUrl==${encodeURIComponent(tricky)}`&&request.get('date')==='2026-10-01,2026-10-31'&&request.get('showMetadata')==='0')).toBe(true);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toContain('synthetic-secret');
  });
  it('requests the exact page and keeps zero exits, missing time and source exit rate distinct',async()=>{
    const requests=matomo(()=>[{label:'/guide',nb_visits:4,nb_hits:5,exit_nb_visits:0,exit_rate:0,avg_time_on_page:null,entry_nb_visits:2}]);
    const result=await new MatomoProvider(config()).pageBehaviour(period,url,5);
    expect(requests[0].get('method')).toBe('Actions.getPageUrl');expect(requests[0].get('pageUrl')).toBe(url);
    expect(result).toMatchObject({state:'partial',reports:[{rows:[{metrics:{exit_nb_visits:0,exit_rate:0,avg_time_on_page:null}}]}]});
    expect(result.reports[0].metrics.avg_time_on_page.unit).toBe('seconds');
    matomo(()=>[]);expect((await new MatomoProvider(config()).pageBehaviour(period,url,5)).state).toBe('not_observed');
    matomo(()=>({unexpected:'shape'}));expect((await new MatomoProvider(config()).pageBehaviour(period,url,5)).state).toBe('failed');
  });
  it('preserves server-calculated transition totals independently of grouped rows',async()=>{
    const requests=matomo(()=>({pageMetrics:{pageviews:100,entries:10,exits:30,loops:5},previousPages:[{label:'/before',referrals:50},{label:'Others',referrals:40}],followingPages:[{label:'/next',referrals:7}],outlinks:[],downloads:[]}));
    const result=await new MatomoProvider(config()).pageTransitions(period,url,2);
    expect(requests[0].get('limitBeforeGrouping')).toBe('2');
    expect(requests[0].get('method')).toBe('Transitions.getTransitionsForPageUrl');
    expect(result.reports[0].rows[0].metrics.exits).toBe(30);
    expect(result.reports.find(report=>report.name==='previousPages')).toMatchObject({state:'partial',coverage:{truncated:true}});
    expect(result.reports.find(report=>report.name==='followingPages')?.rows[0].metrics.referrals).toBe(7);
  });
  it('bounds top rows and never sums averages across returned rows',async()=>{
    matomo(()=>Array.from({length:6},(_,i)=>({label:`source-${i}`,nb_visits:i,nb_actions:i,bounce_rate:.5})));
    const result=await new MatomoProvider(config()).pageAcquisition(period,url,5);
    expect(result.reports[0]).toMatchObject({state:'partial',coverage:{fetchedRows:6,returnedRows:5,truncated:true}});
  });
});

describe('selected-page GA4 evidence',()=>{
  it('validates acquisition compatibility and uses landing-page session dimensions',async()=>{
    mocks.runReport.mockResolvedValue({data:{rows:[{dimensionValues:[{value:'/guide'},{value:'google / organic'},{value:'campaign'},{value:'Organic Search'}],metricValues:[{value:'10'},{value:'5'},{value:'.5'}]}],rowCount:1}});
    const result=await new Ga4Provider(config()).pageAcquisition(period,url,5);
    expect(mocks.checkCompatibility).toHaveBeenCalledTimes(1);
    const request=mocks.runReport.mock.calls[0][0].requestBody;
    expect(request.dimensionFilter.filter).toMatchObject({fieldName:'landingPagePlusQueryString',stringFilter:{value:'/guide',caseSensitive:true}});
    expect(request.dimensions.map((d:any)=>d.name)).toEqual(['landingPagePlusQueryString','sessionSourceMedium','sessionCampaignName','sessionDefaultChannelGroup']);
    expect(result.reports[0].rows[0].metrics).toEqual({sessions:10,engagedSessions:5,engagementRate:.5});
  });
  it('uses a separate page scope for engagement and never relabels it as elapsed time',async()=>{
    mocks.runReport.mockResolvedValue({data:{rows:[{dimensionValues:[{value:url}],metricValues:[{value:'4'},{value:'2'},{value:'0'}]}],rowCount:1,metadata:{timeZone:'Europe/Copenhagen'}}});
    const result=await new Ga4Provider(config()).pageBehaviour(period,url,5);
    expect(result.reports[0].rows[0].metrics.userEngagementDuration).toBe(0);
    expect(result.reports[0].timezone).toEqual({basis:'GA4 property reporting timezone',value:'Europe/Copenhagen'});
    expect(result.reports[0].metrics.userEngagementDuration).toMatchObject({unit:'seconds',meaning:expect.stringContaining('foreground')});
    expect(result.unavailable).toHaveProperty('exits');expect(result.unavailable).toHaveProperty('exitRate');
    expect(mocks.runReport.mock.calls[0][0].requestBody.dimensions).toEqual([{name:'pageLocation'}]);
  });
  it('returns incoming page-view referrer observations without invented next pages or exits',async()=>{
    mocks.runReport.mockResolvedValue({data:{rows:[{dimensionValues:[{value:url},{value:'https://example.test/before'}],metricValues:[{value:'6'}]}],rowCount:1}});
    const result=await new Ga4Provider(config()).pageTransitions(period,url,5);
    expect(result.reports[0]).toMatchObject({name:'incomingPageReferrers',rows:[{dimensions:{pageReferrer:'https://example.test/before'},metrics:{screenPageViews:6}}]});
    expect(mocks.runReport.mock.calls[0][0].requestBody.dimensionFilter.andGroup.expressions[1].filter).toMatchObject({fieldName:'eventName',stringFilter:{value:'page_view'}});
    expect(result.unavailable?.followingPages).toBeTruthy();expect(result.unavailable?.exitRate).toBeTruthy();
  });
  it('does not issue incompatible reports and preserves thresholding, row limits and missing metrics',async()=>{
    mocks.checkCompatibility.mockResolvedValueOnce({data:{dimensionCompatibilities:[],metricCompatibilities:[]}});
    expect((await new Ga4Provider(config()).pageBehaviour(period,url,5)).state).toBe('failed');expect(mocks.runReport).not.toHaveBeenCalled();
    mocks.runReport.mockResolvedValue({data:{rows:[{dimensionValues:[{value:url}],metricValues:[{value:'5'},{},{}]}],rowCount:50,metadata:{subjectToThresholding:true}}});
    const result=await new Ga4Provider(config()).pageBehaviour(period,url,5);
    expect(result).toMatchObject({state:'partial',reports:[{coverage:{truncated:true},rows:[{metrics:{activeUsers:null,userEngagementDuration:null}}]}]});
  });
});
it('retains Engage metrics and native units, without enabling unverified capabilities',()=>{
  const c=config();
  const evidence={provider:'engage' as const,rows:[{url,acquisition:null,metrics:{pageviews:3,pageSessions:2,avgTimeOnPage:0,avgEngagedTimeOnPage:null}}],metricLabels:{},sourceSummaries:[],coverage:{complete:true,limitations:[]}};
  const result=engagePageBehaviour(c,evidence,period,url);
  expect(result.reports[0].rows[0].metrics).toMatchObject({avgTimeOnPage:0,avgEngagedTimeOnPage:null});
  expect(result.reports[0].metrics.avgTimeOnPage.unit).toBe('provider_native');
  const engage=new EngageProvider(c);expect('pageAcquisition' in engage).toBe(false);expect('pageTransitions' in engage).toBe(false);
  expect('pageBehaviour' in new NoneProvider()).toBe(false);
});

it('distinguishes an explicitly incompatible GA4 query from a provider failure',async()=>{
  mocks.checkCompatibility.mockResolvedValue({data:{dimensionCompatibilities:[{dimensionMetadata:{apiName:'pageLocation'},compatibility:'INCOMPATIBLE'}]}});
  const result=await new Ga4Provider(config()).pageBehaviour(period,url,5);
  expect(result.state).toBe('unsupported');expect(result.reports[0].state).toBe('unsupported');expect(mocks.runReport).not.toHaveBeenCalled();
});

it.each(['acquisition','behaviour','transitions'] as const)('ignores incompatible unrequested GA4 fields for %s',async feature=>{
  mocks.checkCompatibility.mockImplementation(async({requestBody}:any)=>({data:{
    dimensionCompatibilities:[...requestBody.dimensions.map((d:any)=>({dimensionMetadata:{apiName:d.name},compatibility:'COMPATIBLE'})),{dimensionMetadata:{apiName:'itemId'},compatibility:'INCOMPATIBLE'}],
    metricCompatibilities:[...requestBody.metrics.map((m:any)=>({metricMetadata:{apiName:m.name},compatibility:'COMPATIBLE'})),{metricMetadata:{apiName:'itemRevenue'},compatibility:'INCOMPATIBLE'}],
  }}));
  mocks.runReport.mockResolvedValue({data:{rows:[],rowCount:0}});
  const provider=new Ga4Provider(config());
  const operation=feature==='acquisition'?provider.pageAcquisition:feature==='behaviour'?provider.pageBehaviour:provider.pageTransitions;
  const result=await operation(period,url,5);
  expect(result.state).toBe('not_observed');expect(mocks.runReport).toHaveBeenCalledTimes(1);
});

it('still rejects an incompatible requested GA4 metric among unrelated compatible fields',async()=>{
  mocks.checkCompatibility.mockResolvedValue({data:{
    dimensionCompatibilities:[{dimensionMetadata:{apiName:'pageLocation'},compatibility:'COMPATIBLE'}],
    metricCompatibilities:[{metricMetadata:{apiName:'screenPageViews'},compatibility:'COMPATIBLE'},{metricMetadata:{apiName:'activeUsers'},compatibility:'COMPATIBLE'},{metricMetadata:{apiName:'userEngagementDuration'},compatibility:'INCOMPATIBLE'},{metricMetadata:{apiName:'eventCount'},compatibility:'COMPATIBLE'}],
  }});
  expect((await new Ga4Provider(config()).pageBehaviour(period,url,5)).state).toBe('unsupported');
  expect(mocks.runReport).not.toHaveBeenCalled();
});
