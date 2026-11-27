import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {analyticsProvider} from './analytics.js';
import {AI_LIMIT_MAX,aiWeeks,safeAiText,type AiState} from './ai-referrals.js';
import {config,type Period} from './core.js';
import {resolveDates,selectDates,type DateInput} from './date-range.js';

const annotationLimit=20;
function externalEvents(dataDir:string,{current,previous}:Record<'current'|'previous',Period>,weekly:Period[]){
  const file=path.join(dataDir,'site-signal.sqlite');
  if(!fs.existsSync(file))return{state:'unsupported',rows:[],reason:'No local action database is available.'};
  const ranges=weekly.length?[current,previous,{start:weekly[0].start,end:weekly[weekly.length-1].end}]:[current,previous];
  try{
    const db=new Database(file,{readonly:true,fileMustExist:true});
    try{
      const where=ranges.map(()=>'(implementation_date BETWEEN ? AND ?)').join(' OR ');
      const rows=db.prepare(`SELECT implementation_date AS date,description FROM actions
        WHERE action_type='external_event' AND (${where}) ORDER BY implementation_date,id LIMIT ?`)
        .all(...ranges.flatMap(period=>[period.start,period.end]),annotationLimit+1) as {date:string;description:string}[];
      const events=rows.slice(0,annotationLimit).map(row=>({
        date:row.date,description:safeAiText(row.description,400),
        overlapping:[current,previous,...weekly].filter(period=>row.date>=period.start&&row.date<=period.end)
          .map(period=>period===current?'current':period===previous?'previous':period.start),
      }));
      return{state:rows.length>annotationLimit||events.some(row=>row.description===null)?'partial':'observed',rows:events,truncated:rows.length>annotationLimit};
    }finally{db.close()}
  }catch{return{state:'failed',rows:[],reason:'The local external-event annotations could not be read.'}}
}
export async function aiReferrals(input:DateInput&{weeklyRange?:Period;limit?:number}={}){
  const c=config();
  const dates=resolveDates(c.lag,selectDates(input));
  const limit=input.limit??10;
  if(!Number.isInteger(limit)||limit<1||limit>AI_LIMIT_MAX)throw Error(`limit must be a whole number from 1 to ${AI_LIMIT_MAX}.`);
  const weeklyRange=input.weeklyRange??dates.range.current;
  const weeklyDates=resolveDates(c.lag,{dateRange:weeklyRange});
  const weeks=aiWeeks(weeklyRange);
  const metadata={profile:c.profile,site:{domain:c.domain},provider:c.analyticsProvider,periods:dates.range,
    weeklyRange,limit,reportingLagDays:c.lag,checkedAt:new Date().toISOString(),
    warnings:[...new Set([...(dates.dateSelection?.warnings??[]),...(input.weeklyRange?(weeklyDates.dateSelection?.warnings??[]).filter(warning=>warning.includes('reporting-lag')):[]),...(c.lag<3?['Fewer than three complete days of reporting lag are configured.']:[])])],
    limitations:['AI referrals are a minimum observable count because some apps pass no referrer. Missing metrics and empty archives are unavailable evidence, not zero.',
      'Bounce rate is a fraction. Matomo conversions are goal conversions and can exceed converting visits.',
      'Landing rows describe the combined AI cohort. Display URLs omit query strings and fragments for privacy and may represent separate archive variants.',
      'Annotations are recorded observations. No estimates or attribution changes are applied to history.']};
  let provider;
  try{provider=analyticsProvider(c).aiReferrals}catch{return{...metadata,state:'failed' as const,reason:'The analytics provider configuration is incomplete.'}}
  if(!provider)return{...metadata,state:'unsupported' as const,reason:'This provider does not expose this AI referral report in Page Evidence.'};
  const periodEvidence=async(period:Period)=>{
    const [assistantBreakdown,landingPages,outsideChannel]=await Promise.all([
      provider.split(period,limit),provider.landings(period,limit),provider.outside(period,limit).catch(()=>({
        state:'failed' as const,reason:'Outside-channel evidence could not be collected. Check MATOMO_AI_SOURCE_ALIASES configuration.',reports:[],
      })),
    ]);
    return{period,assistantBreakdown,landingPages,outsideChannel};
  };
  const [current,previous,weeklyRows,timezone]=await Promise.all([
    periodEvidence(dates.range.current),periodEvidence(dates.range.previous),
    provider.weekly(weeks.periods,limit),provider.timezone(dates.range.current),
  ]);
  const annotations=externalEvents(c.dataDir,dates.range,weeks.periods);
  const states:AiState[]=[current.assistantBreakdown.state,previous.assistantBreakdown.state,...weeklyRows.map(row=>row.state)];
  const anyObserved=states.some(state=>state==='observed'||state==='partial')||[current,previous].some(item=>item.assistantBreakdown.channelVisits!==null||item.landingPages.rows.length>0||item.outsideChannel.reports.some(report=>report.rows.length>0));
  const allObserved=states.every(state=>state==='observed')&&[current,previous].every(item=>item.landingPages.state==='observed'&&item.outsideChannel.state!=='failed'&&item.outsideChannel.reports.every(report=>report.state!=='failed'))&&timezone.state==='observed'&&annotations.state==='observed';
  const state=allObserved?'observed':anyObserved?'partial':states.includes('failed')?'failed':'unsupported';
  return{...metadata,state,timezone,current,previous,weekly:{rows:weeklyRows,omittedWeeks:weeks.omittedWeeks,excludedEdgeDays:weeks.excludedEdgeDays,
    ...(weeklyRows.length?{}:{reason:'The requested range contains no complete Monday–Sunday week.'})},annotations};
}
