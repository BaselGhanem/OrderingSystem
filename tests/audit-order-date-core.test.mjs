import assert from 'node:assert/strict';
import test from 'node:test';
import {FIELDS,instantOf,localTime,plan,previewPlan} from '../js/audit-order-date-core.mjs';

const dest='2026-12-01';
const ts=(date,time,nanoseconds=0)=>({seconds:instantOf(date,time),nanoseconds});
const cmp=(a,b)=>a[0]-b[0]||a[1]-b[1];
const tuple=t=>[t.seconds,t.nanoseconds];
function verify(source,result){
 const have=FIELDS.filter(k=>source[k]);
 for(const k of have){
  const placed=result.changes[k]??tuple(source[k]);
  assert.equal(localTime(placed[0]).slice(0,10),dest);
  for(const q of have){
   const compare=Math.sign(cmp(tuple(source[k]),tuple(source[q])));
   assert.equal(Math.sign(cmp(placed,result.changes[q]??tuple(source[q]))),compare);
  }
 }
 assert.deepEqual(plan(source,dest),result.changes);
}
test('compatible moves retain wall time and original fractions',()=>{
 const data={createdAt:ts('2026-11-26','10:02:04',125000),invoicedAt:ts('2026-11-27','18:00:00'),status:'invoiced'};
 const result=previewPlan(data,dest);
 assert.deepEqual(result.clockMoves,[]);
 assert.deepEqual(result.changes.createdAt,tuple(ts(dest,'10:02:04',125000)));
 assert.deepEqual(result.changes.invoicedAt,tuple(ts(dest,'18:00:00')));
 assert.ok(!Object.hasOwn(result.changes,'status'));
 verify(data,result);
});
test('descending or equal projected times preserve chronology without changing unrelated clocks',()=>{
 const a=ts('2026-11-27','08:00:00',222000);
 const data={createdAt:ts('2026-11-26','22:30:00'),financeApprovedAt:a,invoicedAt:a,lastPrintedAt:ts('2026-11-29','23:59:59')};
 const result=previewPlan(data,dest);
 verify(data,result);
 assert.deepEqual(result.changes.financeApprovedAt,result.changes.invoicedAt);
 assert.ok(result.clockMoves.some(x=>x.field==='createdAt'));
 assert.ok(!result.clockMoves.some(x=>x.field==='lastPrintedAt'));
 for(const [,nano] of Object.values(result.changes))assert.equal(nano%1000,0);
});
test('cross-day events with identical clock projection remain distinct',()=>{
 for(const [hours,nano] of [['00:00:00',0],['23:59:59',999999000]]){
  const data={createdAt:ts('2026-11-25',hours,nano),invoicedAt:ts('2026-11-26',hours,nano)};
  const result=previewPlan(data,dest);
  verify(data,result);
  assert.ok(result.clockMoves.length);
  assert.ok(result.changes.invoicedAt[0]-result.changes.createdAt[0]>=1);
 }
});
test('already on target day is a no-op and malformed dates still fail',()=>{
 assert.deepEqual(previewPlan({createdAt:ts(dest,'15:00:00')},dest),{changes:{},clockMoves:[]});
 assert.throws(()=>previewPlan({createdAt:{seconds:9,nanoseconds:null}},dest));
 assert.throws(()=>previewPlan({createdAt:ts(dest,'12:12:12')},'2026-12-32'));
});
test('arbitrary source orderings stay in the target day with their original ties',()=>{
 let seed=5;
 function rnd(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;}
 for(let i=0;i<35;i++){
  const data={};
  for(const k of FIELDS){
   const raw=ts('2026-11-'+String(1+rnd(29)).padStart(2,'0'),'00:00:00',rnd(1e6)*1000);
   raw.seconds+=rnd(86400);data[k]=raw;
  }
  data.exportedAt=data.financeExportedAt;
  verify(data,previewPlan(data,dest));
 }
});
