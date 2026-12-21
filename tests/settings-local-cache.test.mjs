import test from 'node:test';
import assert from 'node:assert/strict';
import {createSettingsLocalCache} from '../js/settings-local-cache-core.mjs';

function fixture() {
    let clock=10000, versions={}, available=true, published=0;
    const counters={revision:0,read:0,cache:0};
    const changeEvents=[];
    const cache=new Map(), db=new Map();
    const memory=new Map();
    const storage={getItem:key=>memory.get(key),setItem:(key,val)=>memory.set(key,val),removeItem:key=>memory.delete(key)};
    const create=(scope='admin01')=>createSettingsLocalCache({
        storage, scope, now:()=>clock, versionMs:1000, maxAgeMs:8000,
        readVersions:async()=>{counters.revision++;if(!available)throw Error('offline');return {...versions};},
        publishVersions:async revisions=>{if(!available)throw Error('offline');Object.assign(versions,revisions);published++;},
        onChange:groups=>changeEvents.push(groups),
        newVersion:()=>String(published+1)
    });
    const request=(key, options={})=>({
        key,force:options.force,group:options.group??key,
        local:async()=>{counters.cache++;return cache.get(key)??[];},
        server:async()=>{counters.read++;if(!available)throw Error('offline');const data=db.get(key)??[];cache.set(key,data);return data;},
        size:rows=>rows.length
    });
    return {create,request,db,cache,counters,changeEvents,version:(key,val)=>{versions[key]=val;},advance:n=>{clock+=n;},offline:()=>{available=false;}};
}

test('three settings consumers share only one pharmacy query and one small revision request',async()=>{
    const f=fixture(), cache=f.create();
    f.db.set('pharmacies',['A','B','C']);
    const all=await Promise.all(Array.from({length:3},()=>cache.read(f.request('pharmacies'))));
    assert.deepEqual(all,[['A','B','C'],['A','B','C'],['A','B','C']]);
    assert.deepEqual(f.counters,{revision:1,read:1,cache:0});
    await cache.read(f.request('pharmacies'));
    assert.equal(f.counters.read,1);
});
test('returning device gets matching complete snapshot locally; another account starts clean',async()=>{
    const f=fixture();
    f.db.set('products',['product']);
    await f.create().read(f.request('products'));
    await f.create().read(f.request('products'));
    assert.deepEqual(f.counters,{revision:2,read:1,cache:1});
    await f.create('admin02').read(f.request('products'));
    assert.equal(f.counters.read,2);
});
test('new revision reloads only changed dataset and notifies subscribers',async()=>{
    const f=fixture(), cache=f.create();
    f.db.set('pharmacies',['A']);f.db.set('products',['tablet']);
    await Promise.all(['pharmacies','products'].map(key=>cache.read(f.request(key))));
    f.db.set('pharmacies',['B']); f.version('pharmacies','update'); f.advance(1100);
    await cache.check();
    assert.deepEqual(f.changeEvents,[['pharmacies']]);
    assert.deepEqual(await cache.read(f.request('pharmacies')),['B']);
    assert.deepEqual(await cache.read(f.request('products')),['tablet']);
    assert.equal(f.counters.read,3);
});
test('manual refresh hits the server and incomplete cached data never passes',async()=>{
    const f=fixture();
    f.db.set('pharmacies',['A','B']);
    await f.create().read(f.request('pharmacies'));
    f.cache.set('pharmacies',['A']);
    assert.equal((await f.create().read(f.request('pharmacies'))).length,2);
    await f.create().read(f.request('pharmacies',{force:true}));
    assert.equal(f.counters.read,3);
});
test('safe fallback while offline, refusing partial cache or forced refresh',async()=>{
    const f=fixture();
    f.db.set('reps',['A','B']);
    await f.create().read(f.request('reps'));
    f.offline();
    assert.deepEqual(await f.create().read(f.request('reps')),['A','B']);
    await assert.rejects(f.create().read(f.request('reps',{force:true})),/offline/);
    f.cache.set('reps',['A']);
    await assert.rejects(f.create().read(f.request('reps')),/offline/);
});
test('local writes invalidate the same dataset; known empty is a valid snapshot',async()=>{
    const f=fixture(), a=f.create(), b=f.create();
    assert.deepEqual(await a.read(f.request('pharmacies')),[]);
    assert.deepEqual(await b.read(f.request('pharmacies')),[]);
    assert.equal(f.counters.read,1);
    f.db.set('pharmacies',['A']);
    a.invalidate(['pharmacies']);
    await a.announce(['pharmacies']);
    assert.deepEqual(await a.read(f.request('pharmacies')),['A']);
    f.advance(1100);
    assert.deepEqual(await b.read(f.request('pharmacies')),['A']);
    assert.equal(f.counters.read,2); // the other tab reuses the refreshed device copy
});
test('older untracked writes age out of the local snapshot',async()=>{
    const f=fixture(), cache=f.create();
    await cache.read(f.request('pharmacies'));
    f.db.set('pharmacies',['outside workflow']);
    f.advance(8100);
    assert.deepEqual(await cache.read(f.request('pharmacies')),['outside workflow']);
});
test('an older in-flight publication cannot clear a newer local invalidation',async()=>{
    let resolvePublish;let server=0;
    const cache=createSettingsLocalCache({scope:'a',storage:{getItem:()=>null},readVersions:async()=>({}),publishVersions:()=>new Promise(r=>{resolvePublish=r;}),newVersion:()=> 'x'});
    const req={key:'products',local:async()=>[],server:async()=>{server++;return ['row'];},size:r=>r.length};
    await cache.read(req);
    cache.invalidate(['products']);const first=cache.announce(['products']);
    cache.invalidate(['products']);resolvePublish();
    await first;
    await cache.read(req);await cache.read(req);
    assert.equal(server,2); // fresh post-invalidation result is reused, never the pre-write result
});

test('revision endpoint failure does not repeat complete collection downloads',async()=>{
    let clock=10000, reads=0;const storage=new Map();let value=[];
    const create=()=>createSettingsLocalCache({scope:'same-admin',now:()=>clock,
        storage:{getItem:key=>storage.get(key),setItem:(key,v)=>storage.set(key,v),removeItem:key=>storage.delete(key)},
        readVersions:async()=>{throw Error('permission-denied');},publishVersions:async()=>{},fallbackAgeMs:1000});
    const request={key:'pharmacies',local:async()=>value,server:async()=>{reads++;value=['one','two'];return value;},size:rows=>rows.length};
    const first=create();
    await Promise.all([first.read(request),first.read(request),first.read(request)]);
    await first.read(request);
    await create().read(request);
    assert.equal(reads,1);
    first.invalidate(['pharmacies']);
    await first.read(request);
    await first.read(request);
    assert.equal(reads,2);
    clock+=1100;
    await first.read(request);
    assert.equal(reads,3);
});
