import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createOrderingReferenceStore} from '../js/order-reference-cache.mjs';

const source=readFileSync(new URL('../js/app.status-source.js',import.meta.url),'utf8');
const day=86_400_000;
function storage(){const items=new Map();return {getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k),items};}
const readReps=()=>[{id:'1',name:'Alpha'},{id:'2',name:'Beta'},{id:'3',name:'Inactive'}];
const fixtures={reps:readReps(),pharmacies:[{id:'P1',rep_id:'1'},{id:'P2',rep_name:' beta '}],products:[{id:'med1',price:3.25,name:'Product'}]};
function page(disk,reads,at,fromCache=false){
    let calls=new Map();
    const c={createOrderingReferenceStore:(io)=>createOrderingReferenceStore(io,()=>at),window:{localStorage:disk},db:{},
       collection:(_db,name)=>name,showToast:(...m)=>{c.toast=m;},
       getDocs:async name=>{reads.push(name);calls.set(name,(calls.get(name)||0)+1);
          return {metadata:{fromCache,hasPendingWrites:false},forEach:fn=>fixtures[name].forEach(({id,...data})=>fn({id,data:()=>data}))};}};
    vm.createContext(c);
    const shape=source.slice(source.indexOf('function collectActiveRepKeysFromSnapshot('),source.indexOf('function populateLoginRepresentativeSelect('));
    const impl=source.slice(source.indexOf('const orderReference ='),source.indexOf('async function loadLoginInitialData()'));
    vm.runInContext(shape+impl,c);
    return c;
}
test('cold login then supervisor and representative share active directory and products',async()=>{
    const state=storage(), reads=[], n=Date.parse('2026-12-07T08:00:00Z');
    const login=page(state,reads,n),directory=await login.getActiveOrderingDirectory();
    assert.deepEqual(JSON.parse(JSON.stringify(directory.value)),[{id:'1',name:'Alpha'},{id:'2',name:'Beta'}]);
    assert.equal(directory.source,'server');
    const supervisor=page(state,reads,n+1000);
    const [second,catalog]=await Promise.all([supervisor.getActiveOrderingDirectory(),supervisor.getOrderingProducts()]);
    assert.equal(second.source,'verified-local');assert.equal(catalog.source,'server');
    const rep=page(state,reads,n+2000);
    assert.equal((await rep.getOrderingProducts()).source,'verified-local');
    assert.deepEqual(reads,['reps','pharmacies','products']);
});
test('returning devices can reuse still-valid legacy caches without extending their life',async()=>{
    const state=storage(), n=Date.parse('2026-12-07T08:00:00Z'), reads=[];
    state.setItem('dad_login_reps_cache_v1',JSON.stringify({reps:[{id:'1',name:'Alpha',unneeded:'x'}]}));
    state.setItem('dad_login_reps_cache_time_v1',String(n));
    const before=page(state,reads,n+day-1);
    assert.equal((await before.getActiveOrderingDirectory()).source,'existing-local');
    assert.deepEqual(reads,[]);assert.equal(state.getItem('dad_app_cache_reference_directory_v1'),null);
    const after=page(state,reads,n+day);
    assert.equal((await after.getActiveOrderingDirectory()).source,'server');
    assert.deepEqual(reads,['reps','pharmacies']);
});
test('offline snapshots do not create or refresh verified reference caches',async()=>{
    const state=storage(), reads=[], t=Date.parse('2026-12-07T08:00:00Z');
    const offline=page(state,reads,t,true);
    const local=await offline.getActiveOrderingDirectory();
    assert.equal(local.source,'unverified-local');
    offline.discloseUnverifiedOrderingReference(local);
    assert.match(offline.toast[0],/نسخة محلية/);
    assert.equal(state.getItem('dad_app_cache_reference_directory_v1'),null);
    const online=page(state,reads,t+1000);
    assert.equal((await online.getActiveOrderingDirectory()).source,'server');
    assert.deepEqual(reads,['reps','pharmacies','reps','pharmacies']);
});
test('verified empty results are reusable; invalidation forces an actual refresh',async()=>{
    const state=storage();let n=Date.parse('2026-12-07T08:00:00Z'), calls=0;
    const load=createOrderingReferenceStore(state,()=>n);
    const read=async()=>{calls++;return {value:[],verified:true};};
    assert.equal((await load('directory',read)).source,'server');
    assert.equal((await load('directory',read)).source,'verified-local');
    assert.equal(calls,1);
    state.setItem('dad_cache_invalidated_at',new Date(n+1).toISOString());
    n+=2;
    assert.equal((await load('directory',read)).source,'server');
    assert.equal(calls,2);
});
test('concurrent loads share one read; failure and storage denial do not lock out pages',async()=>{
    const io={getItem(){throw Error('disabled')},setItem(){throw Error('disabled')}};
    const load=createOrderingReferenceStore(io,()=>Date.now()),fail=async()=>{throw Error('test error');};
    await assert.rejects(load('directory',fail));
    let hits=0,release;
    const read=()=>{hits++;return new Promise(r=>{release=r;});};
    const first=load('directory',read),second=load('directory',read);
    await Promise.resolve();release({value:[{id:'1',name:'Alpha'}],verified:true});
    assert.deepEqual((await first).value,(await second).value);
    assert.equal(hits,1);
});
