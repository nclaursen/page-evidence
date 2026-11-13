import * as z from 'zod/v4';
import {periods,validWindowDays,type Period} from './core.js';

export type DateSelection={dateRange:Period;comparisonRange?:Period};
export type PeriodSelection=number|DateSelection;
export type DateInput={windowDays?:number;dateRange?:Period;comparisonRange?:Period};
const dayMs=86400000;
export const periodLength=(period:Period)=>Math.round((Date.parse(`${period.end}T00:00:00Z`)-Date.parse(`${period.start}T00:00:00Z`))/dayMs)+1;
const iso=(date:number)=>new Date(date).toISOString().slice(0,10);
function validatePeriod(value:Period,label:string,today:string){
  if(!value||typeof value!=='object')throw Error(`${label} requires start and end dates.`);
  for(const date of [value.start,value.end]){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(`${date}T00:00:00Z`))||iso(Date.parse(`${date}T00:00:00Z`))!==date)throw Error(`${label} requires valid YYYY-MM-DD dates.`);
  }
  if(value.start>value.end)throw Error(`${label} start must be on or before end.`);
  if(value.end>today)throw Error(`${label} cannot include future dates.`);
}
export function selectDates(input:DateInput,defaultDays=30):PeriodSelection{
  if(input.dateRange!==undefined){
    if(input.windowDays!==undefined)throw Error('Use dateRange or windowDays, not both.');
    return{dateRange:input.dateRange,...(input.comparisonRange!==undefined?{comparisonRange:input.comparisonRange}:{})};
  }
  if(input.comparisonRange!==undefined)throw Error('comparisonRange requires dateRange.');
  return input.windowDays??defaultDays;
}
export function resolveDates(lag:number,selection:PeriodSelection=30){
  if(typeof selection==='number'){
    if(!validWindowDays(selection))throw Error('windowDays must be one of 7, 30, 60, or 90.');
    return{range:periods(lag,selection),windowDays:selection};
  }
  const today=new Date().toISOString().slice(0,10);
  validatePeriod(selection?.dateRange,'dateRange',today);
  const current={...selection.dateRange},windowDays=periodLength(current),start=Date.parse(`${current.start}T00:00:00Z`);
  const previous=selection.comparisonRange?{...selection.comparisonRange}:{start:iso(start-windowDays*dayMs),end:iso(start-dayMs)};
  validatePeriod(previous,'comparisonRange',today);
  const comparisonDays=periodLength(previous),warnings:string[]=[];
  const safeEnd=periods(lag,7).current.end;
  if(current.end>safeEnd||previous.end>safeEnd)warnings.push(`Selected dates include the reporting-lag window; evidence after ${safeEnd} may be incomplete.`);
  if(windowDays!==comparisonDays)warnings.push('Periods have unequal durations; totals and deltas are not normalized by day.');
  if(current.start<=previous.end&&previous.start<=current.end)warnings.push('Selected periods overlap; their observations are not independent.');
  warnings.push('Historical availability and retention vary by provider; missing rows do not establish zero traffic.');
  return{range:{current,previous},windowDays,dateSelection:{mode:'custom' as const,comparisonDays,warnings}};
}
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Use YYYY-MM-DD.');
const period=z.object({start:date,end:date}).strict();
export const dateRangeFields={dateRange:period.optional().describe('Inclusive custom dates. Replaces windowDays; default comparison is the preceding equal-length period.'),comparisonRange:period.optional().describe('Optional inclusive comparison dates; requires dateRange. Unequal totals are not normalized.')};
