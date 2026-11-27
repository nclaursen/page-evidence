import {google} from 'googleapis';
import {oauth} from './google.js';
import {pageKey,type Config,type Period,type AnalyticsEvidence} from './core.js';
import {analyticsNumber as number,analyticsRate as rate,featureEvidence,UnsupportedPageReport,isolatedPageReport,pageMetric,pageReport,type PageMetric,type PageEvidenceRow,type PageFeature,type PageFeatureEvidence} from './page-analytics.js';

type MatomoRead=(method:string,period:Period,extra?:Record<string,string>)=>Promise<unknown>;
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid analytics object.');return value as Record<string,unknown>}
function records(value:unknown){if(!Array.isArray(value))throw Error('Invalid analytics report.');return value.map(record)}
const matomoVisitMetrics={nb_visits:pageMetric('Matomo visits','count','Visits within the selected landing-page cohort.'),nb_actions:pageMetric('Matomo actions','count','Tracked actions in these visits, not pageviews of the selected page.'),bounce_rate:pageMetric('Matomo bounce rate','ratio','Source-reported fraction of visits that bounced.')};
const matomoPageMetrics={nb_visits:pageMetric('Matomo visits to page','count','Visits containing this page.'),nb_hits:pageMetric('Matomo pageviews','count','Views of the selected page.'),avg_time_on_page:pageMetric('Matomo average time on page','seconds','Source-reported average; collection and final-page timing affect interpretation.'),sum_time_spent:pageMetric('Matomo total time on page','seconds','Source-reported total time.'),entry_nb_visits:pageMetric('Matomo entries','count','Visits beginning on this page.'),exit_nb_visits:pageMetric('Matomo exits','count','Visits ending on this page.'),exit_rate:pageMetric('Matomo exit rate','ratio','Source-reported exit rate; retain Matomo denominator semantics rather than recomputing from bounded rows.')};
function matomoRow(row:Record<string,unknown>,metrics:Record<string,PageMetric>,dimensions:Record<string,string|null>):PageEvidenceRow{return{dimensions,metrics:Object.fromEntries(Object.entries(metrics).map(([key,definition])=>[key,definition.unit==='ratio'?rate(row[key],key):number(row[key],key)]))}}
export async function matomoPageEvidence(read:MatomoRead,feature:PageFeature,period:Period,url:string,limit:number):Promise<PageFeatureEvidence>{
  if(feature==='acquisition'){
    const scope='Visits whose entry page exactly matches the requested URL; not all visits containing the page.';
    const methods=['Referrers.getReferrerType','Referrers.getSearchEngines','Referrers.getWebsites','Referrers.getCampaigns'];
    const reports=await Promise.all(methods.map(method=>isolatedPageReport(method,method,scope,period,async()=>{
      const rows=records(await read(method,period,{segment:`entryPageUrl==${encodeURIComponent(url)}`,filter_limit:String(limit+1)}));
      return pageReport(method,method,scope,period,matomoVisitMetrics,rows.map(row=>matomoRow(row,matomoVisitMetrics,{label:typeof row.label==='string'?row.label:null})),limit,rows.length>limit,['Reports overlap; do not sum referrer types, search engines, websites and campaigns together.','Rows below source archiving limits may be grouped or unavailable; referral subtables/paths are not fetched.']);
    })));
    const result=featureEvidence(reports,['Matomo site reporting timezone applies; it may differ from GSC. Exact entry URL matching does not merge tracking or host aliases.']);
    if(reports.every(report=>report.state==='not_observed')){
      // Empty segmented archives can coexist with observed entries. Check the
      // unsegmented exact-page report without forcing archiving or widening scope.
      const availabilityCheck=await isolatedPageReport('entryPageAvailability','Actions.getPageUrl','Unsegmented entries for the exact selected page; not acquisition-source evidence.',period,async()=>{
        const rows=records(await read('Actions.getPageUrl',period,{pageUrl:url,filter_limit:'2'}));
        if(rows.length>1)throw Error('Ambiguous selected-page report.');
        const metrics={entry_nb_visits:matomoPageMetrics.entry_nb_visits};
        return pageReport('entryPageAvailability','Actions.getPageUrl','Unsegmented entries for the exact selected page; not acquisition-source evidence.',period,metrics,rows.map(row=>matomoRow(row,metrics,{url})),1);
      });
      const entries=availabilityCheck.rows[0]?.metrics.entry_nb_visits;
      const verifiedZero=availabilityCheck.state==='observed'&&entries===0;
      const reason=typeof entries==='number'&&entries>0
        ?'Matomo reports entries for this page, but every segmented acquisition report is empty. Acquisition evidence is unavailable; verify segment archive availability and server archiving settings. Empty reports do not mean zero acquisition. The server cause has not been established. For the AI channel’s aggregate entry-page archive, use get_ai_referrals.'
        :'Empty segmented acquisition reports could not be confirmed against an explicit zero entry count. Verify page matching, segment archive availability and server archiving settings; no zero acquisition is inferred.';
      return{...result,availabilityCheck,...(!verifiedZero?{state:'partial' as const,unavailable:{acquisition:reason},limitations:[...result.limitations,reason]}:{})};
    }
    return result;
  }
  if(feature==='behaviour'){
    const method='Actions.getPageUrl',scope='All tracked views/visits of the exact selected page, irrespective of entry page.';
    const report=await isolatedPageReport(method,method,scope,period,async()=>{
      const rows=records(await read(method,period,{pageUrl:url,filter_limit:'2'}));
      if(rows.length>1)throw Error('Ambiguous selected-page report.');
      return pageReport(method,method,scope,period,matomoPageMetrics,rows.map(row=>matomoRow(row,matomoPageMetrics,{url})),1,false,['Time on page is not equivalent to GA4 foreground engagement. A high exit rate alone does not establish a problem.']);
    });
    return featureEvidence([report]);
  }
  const source='Transitions.getTransitionsForPageUrl',scope='Actions immediately around the selected page in the retained Matomo transition data.';
  // The source performs raw-log analysis and grouping. Never run this during discovery.
  const body=record(await read(source,period,{pageUrl:url,limitBeforeGrouping:String(limit),filter_limit:String(limit+1)}));
  const metrics=record(body.pageMetrics);
  const totals={pageviews:pageMetric('Matomo transition pageviews','count','Pageviews in the transition report.'),entries:pageMetric('Matomo transition entries','count','Entries reported by Transitions.'),exits:pageMetric('Matomo transition exits','count','Exits calculated by Matomo from its full transition data, not our displayed rows.'),loops:pageMetric('Matomo page reloads','count','Reloads reported separately by Matomo.')};
  const limitations=['Transitions depend on retained raw data and server period limits; empty or failed evidence does not establish no activity.','Source groups lower-ranked actions into Others; groups and totals need not equal displayed rows.'];
  const reports=[pageReport('pageMetrics',source,scope,period,totals,[matomoRow(metrics,totals,{url})],1,false,limitations)];
  const definitions={referrals:pageMetric('Matomo transition referrals','count','Source-reported transitions to/from this action, not unique visitors.')};
  for(const name of ['previousPages','followingPages','outlinks','downloads']){
    if(body[name]===undefined){reports.push({...pageReport(name,source,scope,period,definitions,[],limit),state:'unsupported',reason:'The source did not return this transition group.'});continue}
    const rows=records(body[name]);
    const grouped=rows.some(row=>row.label==='Others');
    reports.push(pageReport(name,source,scope,period,definitions,rows.map(row=>matomoRow(row,definitions,{label:typeof row.label==='string'?row.label:null})),limit,rows.length>limit||grouped,limitations));
  }
  return featureEvidence(reports,limitations);
}

const ga4Sessions={sessions:pageMetric('GA4 sessions','count','Sessions attributed to the selected landing page and session acquisition dimensions.'),engagedSessions:pageMetric('GA4 engaged sessions','count','Engaged sessions in this landing-page cohort.'),engagementRate:pageMetric('GA4 engagement rate','ratio','Engaged sessions divided by sessions, as reported by GA4.')};
const ga4Behaviour={screenPageViews:pageMetric('GA4 views','count','page_view and screen_view counts scoped to the requested page.'),activeUsers:pageMetric('GA4 active users','count','Distinct active users for the selected page; not additive across rows.'),userEngagementDuration:pageMetric('GA4 user engagement','seconds','Total foreground engagement associated with the selected page; not elapsed time on page.')};
export async function ga4PageEvidence(c:Config,feature:PageFeature,period:Period,url:string,limit:number):Promise<PageFeatureEvidence>{
  const api=google.analyticsdata({version:'v1beta',auth:oauth(c).client}),property=`properties/${c.ga4PropertyId}`;
  const parsed=new URL(url),path=parsed.pathname+parsed.search;
  const acquisition=feature==='acquisition',navigation=feature==='transitions';
  const dimensions=acquisition?['landingPagePlusQueryString','sessionSourceMedium','sessionCampaignName','sessionDefaultChannelGroup']:navigation?['pageLocation','pageReferrer']:['pageLocation'];
  const definitions=acquisition?ga4Sessions:navigation?{screenPageViews:ga4Behaviour.screenPageViews}:ga4Behaviour;
  const dimensionFilter=acquisition?{filter:{fieldName:'landingPagePlusQueryString',stringFilter:{matchType:'EXACT',value:path,caseSensitive:true}}}:{andGroup:{expressions:[{filter:{fieldName:'pageLocation',stringFilter:{matchType:'EXACT',value:url,caseSensitive:true}}},...(navigation?[{filter:{fieldName:'eventName',stringFilter:{matchType:'EXACT',value:'page_view',caseSensitive:true}}}]:[])]}};
  const scope=acquisition?'Sessions attributed to this landing-page path; hostnames are not distinguished by landingPagePlusQueryString.':navigation?'page_view observations pairing the selected current page and its recorded page_referrer; not reconstructed sessions.':'Page-scoped views, active users and foreground engagement, not a landing-page session cohort.';
  const name=acquisition?'landingPageAcquisition':navigation?'incomingPageReferrers':'pageEngagement';
  const report=await isolatedPageReport(name,'GA4 Data API runReport',scope,period,async()=>{
    const request={dimensions:dimensions.map(name=>({name})),metrics:Object.keys(definitions).map(name=>({name})),dimensionFilter};
    const compatibility=await api.properties.checkCompatibility({property,requestBody:request});
    // Google returns compatibility for candidate fields, including ones not requested.
    // Only requested fields may decide whether this report can run.
    for(const dimension of dimensions){
      const status=compatibility.data.dimensionCompatibilities?.find(item=>item.dimensionMetadata?.apiName===dimension)?.compatibility;
      if(status==='INCOMPATIBLE')throw new UnsupportedPageReport();
      if(status!=='COMPATIBLE')throw Error('Missing requested dimension compatibility.');
    }
    for(const metric of Object.keys(definitions)){
      const status=compatibility.data.metricCompatibilities?.find(item=>item.metricMetadata?.apiName===metric)?.compatibility;
      if(status==='INCOMPATIBLE')throw new UnsupportedPageReport();
      if(status!=='COMPATIBLE')throw Error('Missing requested metric compatibility.');
    }
    const cap=Math.min(c.analyticsCap,limit+1);
    const response=await api.properties.runReport({property,requestBody:{...request,dateRanges:[{startDate:period.start,endDate:period.end}],limit:String(cap),orderBys:[{metric:{metricName:Object.keys(definitions)[0]},desc:true}]}});
    const data=response.data;
    const rows=(data.rows??[]).map(row=>({dimensions:Object.fromEntries(dimensions.map((name,index)=>[name,row.dimensionValues?.[index]?.value??null])),metrics:Object.fromEntries(Object.keys(definitions).map((name,index)=>[name,number(row.metricValues?.[index]?.value,name)]))}));
    const warnings=['GA4 property reporting timezone applies; exact URL/path filters do not merge tracking, scheme or host aliases.'];
    if(data.metadata?.subjectToThresholding)warnings.push('GA4 reports that this request is subject to thresholding.');
    if(data.metadata?.dataLossFromOtherRow)warnings.push('GA4 reports data loss from an Other row.');
    if(data.metadata?.samplingMetadatas?.length)warnings.push('GA4 returned sampling metadata; this report may be sampled.');
    const truncated=(data.rowCount??rows.length)>Math.min(cap,limit)||(data.rowCount===undefined&&rows.length>=cap)||warnings.length>1;
    return{...pageReport(name,'GA4 Data API runReport',scope,period,definitions,rows,limit,truncated,warnings),timezone:{basis:'GA4 property reporting timezone',value:data.metadata?.timeZone??null}};
  });
  const limitations=navigation?['Incoming referrers only; outgoing pages, reloads and complete session paths are unsupported. Referrer values may be missing, suppressed or affected by tracking/navigation behaviour.']:['GA4 sessions, users and engagement retain their own meanings; rates and distinct users are not summed.'];
  return featureEvidence([report],limitations,acquisition?undefined:{exits:'No standard exits metric in the current GA4 Core Reporting API.',exitRate:'No standard exit-rate metric; never infer exits from bounded page/referrer rows.',...(navigation?{followingPages:'No complete next-page transition report in this connection.'}:{avgTimeOnPage:'Foreground engagement duration is provided instead of an elapsed-time average.'})});
}

export function engagePageBehaviour(c:Config,evidence:AnalyticsEvidence,period:Period,url:string):PageFeatureEvidence{
  const key=pageKey(url,c),selected=evidence.rows.filter(row=>pageKey(row.url,c)===key);
  const definitions={pageviews:pageMetric('Engage pageviews','count','Source-reported pageviews.'),pageSessions:pageMetric('Engage page sessions','count','Source-reported page sessions; not GA4 sessions.'),avgTimeOnPage:pageMetric('Engage average time on page','provider_native','Source aggregate value; aggregate API time unit is not verified.'),avgEngagedTimeOnPage:pageMetric('Engage average engaged time on page','provider_native','Source aggregate value with Engage client-script prerequisites; aggregate API unit is not verified.')};
  const rows=selected.map(row=>({dimensions:{url:row.url},metrics:Object.fromEntries(Object.keys(definitions).map(key=>[key,row.metrics[key]??null]))}));
  const report=pageReport('pageBehaviour','Engage analytics/query','Page metrics matched using configured Page Evidence URL normalization.',period,definitions,rows,1,!evidence.coverage.complete||rows.length>1,[...evidence.coverage.limitations,'UTC request boundaries are used; installation reporting timezone and aggregate time units need verification.']);
  // The baseline adapter already handles normalized duplicates without summing averages.
  report.timezone={basis:'UTC request boundaries; installation reporting timezone unverified',value:null};
  return featureEvidence([report],['Uses the existing aggregate adapter; no visitor profiles or new endpoint permissions.'],{exits:'Engage aggregate exit fields have not been verified for supported versions.',exitRate:'Engage aggregate exit-rate field and denominator have not been verified.'});
}
