import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar, buildStatistics, buildTrend, durationKey, filterStatisticsFlights, parseDay, rangeBounds, recordTime } from '../src/features/pireps/statistics.ts';
import { paginateHistory } from '../src/features/pireps/paginateHistory.ts';

const base = { id:'1', status:'ACCEPTED', aircraftTypeCode:'A320', departureAirportCode:'ZBAA', arrivalAirportCode:'ZSPD', flightDistanceNm:500, flightLengthSeconds:3600, blockLengthSeconds:4500, landingRateFpm:-150, aiScoreStatus:'complete', aiScore:85, sourceCreatedAt:'2026-09-05T00:00:00Z', createdAt:null };
const flight = (patch={}) => ({...base,...patch});
const filters = {range:'career',from:'2026-01-01',to:'2026-09-05',aircraft:'all',acceptedOnly:true};
const now = Date.parse('2026-09-05T18:00:00Z');

test('UTC dates support PostgreSQL offsets, legacy values and invalid-source fallback', () => {
  for (const date of ['2026-09-05 00:00:00+00','2026-09-05T08:00:00+0800','2026-09-05T08:00:00+08:00','2026-09-05T00:00:00','2026-09-05']) {
    assert.equal(recordTime(flight({sourceCreatedAt:date})), Date.parse('2026-09-05T00:00:00Z'));
  }
  assert.equal(recordTime(flight({sourceCreatedAt:'invalid',createdAt:base.sourceCreatedAt})), Date.parse(base.sourceCreatedAt));
  assert.equal(recordTime(flight({sourceCreatedAt:null})), null);
});
test('accepted-only and aircraft filters share a single case-normalized population', () => {
  const rows = [flight(),flight({id:'2',status:'PENDING'}),flight({id:'3',status:null}),flight({id:'4',aircraftTypeCode:' a320 ',status:' accepted '}),flight({id:'5',aircraftTypeCode:'B738'})];
  assert.deepEqual(filterStatisticsFlights(rows,{...filters,aircraft:'A320'},now).map(row=>row.id),['1','4']);
  assert.equal(filterStatisticsFlights(rows,{...filters,acceptedOnly:false},now).length,5);
});
test('90-day window includes both endpoint days and excludes day 91', () => {
  const range = {...filters,range:'90days'};
  const {start,end} = rangeBounds(range,now);
  assert.equal(end-start,90*86400000);
  const rows = [-1,0,end-start-1,end-start].map((delta,index)=>flight({id:String(index),sourceCreatedAt:new Date(start+delta).toISOString()}));
  assert.deepEqual(filterStatisticsFlights(rows,range,now).map(row=>row.id),['1','2']);
});
test('custom ranges reject invalid dates and include the entire last day', () => {
  assert.equal(parseDay('2026-02-30'),null);
  assert.equal(rangeBounds({...filters,range:'custom',from:'2026-09-06'},now),null);
  assert.equal(filterStatisticsFlights([flight({sourceCreatedAt:'2026-09-05T23:59:59Z'})],{...filters,range:'custom',from:'2026-09-05'},now).length,1);
});
test('undated history contributes to lifetime totals but not calendar or bounded periods', () => {
  const rows = [flight({sourceCreatedAt:null})];
  const statistics = buildStatistics(filterStatisticsFlights(rows,filters,now));
  assert.equal(statistics.flightTime.total,3600);
  assert.equal(statistics.days.length,0);
  assert.equal(statistics.first,null);
  assert.equal(statistics.undatedCount,1);
  assert.equal(filterStatisticsFlights(rows,{...filters,range:'year'},now).length,0);
});
test('missing and invalid durations are not replaced by block time or zero', () => {
  const rows = [flight({flightLengthSeconds:null,flightDistanceNm:null}),flight({id:'2',flightLengthSeconds:-1,flightDistanceNm:NaN})];
  const statistics = buildStatistics(rows);
  assert.deepEqual(statistics.flightTime,{total:null,count:0});
  assert.equal(statistics.blockTime.total,9000);
  assert.deepEqual(statistics.distance,{total:null,count:0});
  const trend = buildTrend(rows,filters,now);
  assert.equal(trend.points[0].hours,null);
  assert.equal(trend.points[0].distance,null);
});
test('duration thresholds are exclusive at 2 hours and inclusive at 6 hours', () => {
  assert.equal(durationKey(flight({flightLengthSeconds:7199})),'short');
  assert.equal(durationKey(flight({flightLengthSeconds:7200})),'medium');
  assert.equal(durationKey(flight({flightLengthSeconds:21600})),'long');
  assert.equal(durationKey(flight({flightLengthSeconds:null})),'unknown');
});
test('calendar handles leap days and UTC date boundaries without duplicated flights', () => {
  const rows = [flight({sourceCreatedAt:'2024-03-01T00:30:00+08:00'}),flight({id:'2',sourceCreatedAt:'2024-02-29T23:00:00Z'})];
  const calendar = buildCalendar(2024,rows);
  assert.equal(calendar.filter(day=>day.inYear).length,366);
  assert.equal(calendar.find(day=>day.key==='2024-02-29').group.flights.length,2);
  assert.equal(calendar.find(day=>day.key==='2024-03-01').group,null);
});
test('scores exclude pending, failed and out-of-range values; rolling average uses actual samples', () => {
  const rows = [flight({aiScore:80}),flight({id:'2',aiScore:100}),flight({id:'3',aiScore:99,aiScoreStatus:'pending'}),flight({id:'4',aiScore:101}),flight({id:'5',aiScore:-1}),flight({id:'6',aiScore:NaN})];
  const statistics = buildStatistics(rows);
  assert.equal(statistics.scoreCount,2);
  assert.equal(statistics.scoreAverage,90);
  assert.equal(statistics.scorePoints[0].average,80);
  assert.equal(statistics.scorePoints[1].average,90);
});
test('airports are deduplicated and reciprocal routes stay distinct', () => {
  const statistics = buildStatistics([flight(),flight({id:'2',departureAirportCode:' zspd ',arrivalAirportCode:'zbaa'})]);
  assert.equal(statistics.airports.size,2);
  assert.equal(statistics.routes.length,2);
});
test('median landing rate is not a signed mean and longest records preserve their flight ids', () => {
  const statistics = buildStatistics([flight({landingRateFpm:100}),flight({id:'2',landingRateFpm:-300,flightDistanceNm:900}),flight({id:'3',landingRateFpm:null,flightLengthSeconds:7200})]);
  assert.equal(statistics.medianLanding,200);
  assert.equal(statistics.longest.id,'2');
  assert.equal(statistics.endurance.id,'3');
});
test('monthly trend includes zero-flight months and long careers switch to annual totals', () => {
  const monthly = buildTrend([flight({sourceCreatedAt:'2026-01-03T00:00:00Z'}),flight({id:'2',sourceCreatedAt:'2026-03-03T00:00:00Z'})],filters,now);
  assert.equal(monthly.points.length,3);
  assert.equal(monthly.points[1].count,0);
  assert.equal(monthly.points.reduce((sum,point)=>sum+point.hours,0),2);
  const annual = buildTrend([flight({sourceCreatedAt:'2016-01-01T00:00:00Z'}),flight()],filters,now);
  assert.equal(annual.yearly,true);
  assert.equal(annual.points.length,11);
  assert.equal(annual.points.reduce((sum,point)=>sum+point.count,0),2);
});
test('full pagination reads beyond 600 and honors an API-imposed smaller page cap', async () => {
  const rows = Array.from({length:864},(_,id)=>({id}));
  let requests = 0;
  const result = await paginateHistory(async (_limit,offset)=>{requests++;return {data:rows.slice(offset,offset+40),total:'864'};});
  assert.equal(result.length,864);
  assert.equal(requests,22);
});
test('legacy pagination with no total continues to an empty page and deduplicates overlap', async () => {
  const result = await paginateHistory(async (_limit,offset)=> offset===0?{data:[{id:1},{id:2}]}:offset===2?{data:[{id:2},{id:3}]}:{data:[]});
  assert.deepEqual(result.map(row=>row.id),[1,2,3]);
});
test('repeated pages and prematurely empty pages fail rather than silently truncating history', async () => {
  await assert.rejects(paginateHistory(async ()=>({data:[{id:1}],total:100})),/repeated/);
  await assert.rejects(paginateHistory(async ()=>({data:[],total:100})),/before/);
});
test('superseded requests stop before publishing a stale page', async () => {
  let current = true;
  let published = false;
  await assert.rejects(paginateHistory(async ()=>{current=false;return {data:[{id:1}],total:1};},()=>current,()=>{published=true;}),/superseded/);
  assert.equal(published,false);
});
test('overlapping pages cannot silently satisfy a larger unique record total', async () => {
  await assert.rejects(paginateHistory(async (_limit,offset)=>({data:offset===0?[{id:1},{id:2}]:[{id:2},{id:3}],total:4})),/changed during/);
});
