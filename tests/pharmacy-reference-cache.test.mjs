import test from 'node:test';
import assert from 'node:assert/strict';
import {createPharmacyReferenceCache} from '../js/pharmacy-reference-core.mjs';

function fixture(){
    const store=new Map(), storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
    let time=1000, rev='a', reads=0, probes=0, failRevision=false, ids=['a','b'], cachedIds=[], generation=0;
    const snapshot=(ids,fromCache)=>({size:ids.length,docs:ids.map(id=>({id})),metadata:{fromCache,hasPendingWrites:false}});
    const create=()=>createPharmacyReferenceCache({
        storage,now:()=>time,token:()=>String(++generation),
        local:async()=>snapshot(cachedIds,true),
        server:async()=>{reads++;cachedIds=[...ids];return snapshot(ids,false);},
        readRevision:async()=>{probes++;if(failRevision)throw Error('unavailable');return rev;}
    });
    return {create,reads:()=>reads,probes:()=>probes,advance:ms=>time+=ms,change:()=>{rev='b';ids=['a','c'];},cache:values=>cachedIds=values,fail:()=>failRevision=true};
}
test('settings, forecast, login and targets share one verified full download across page instances',async()=>{
    const f=fixture(), a=f.create(), b=f.create(), c=f.create();
    assert.equal((await a.get()).size,2);
    const cached=await b.get();
    assert.equal(cached.metadata.fromCache,true);
    assert.equal(b.isVerified(cached),true);
    await c.get();
    assert.equal(f.reads(),1);
    assert.equal(f.probes(),1);
});
test('concurrent callers share the same request',async()=>{
    const f=fixture(), a=f.create();
    await Promise.all([a.get(),a.get(),a.get()]);
    assert.equal(f.reads(),1);
});
test('unchanged revision reuses directory for seven days, then refreshes',async()=>{
    const f=fixture(), a=f.create();await a.get();
    f.advance(6*86400000);await f.create().get();assert.equal(f.reads(),1);
    f.advance(86400000);await f.create().get();assert.equal(f.reads(),2);
});
test('remote mutation is detected after revision interval',async()=>{
    const f=fixture(), a=f.create();await a.get();
    f.change();f.advance(120000);
    assert.deepEqual((await f.create().get()).docs.map(row=>row.id),['a','c']);
    assert.equal(f.reads(),2);
});
test('local mutation invalidates immediately across page instances',async()=>{
    const f=fixture(), a=f.create();await a.get();f.change();a.invalidate();
    assert.deepEqual((await f.create().get()).docs.map(row=>row.id),['a','c']);
    assert.equal(f.reads(),2);
});
test('manual refresh always requests server and updates shared marker',async()=>{
    const f=fixture(), a=f.create();await a.get();await a.get({force:true});await f.create().get();
    assert.equal(f.reads(),2);
});
test('incomplete or same-size wrong local set is never accepted',async()=>{
    const f=fixture(), a=f.create();await a.get();f.cache(['a','z']);await f.create().get();
    assert.equal(f.reads(),2);f.cache(['a']);await f.create().get();assert.equal(f.reads(),3);
});
test('revision unavailable has a one day fallback rather than repeated collection downloads',async()=>{
    const f=fixture();f.fail();await f.create().get();f.advance(3600000);await f.create().get();
    assert.equal(f.reads(),1);f.advance(86400000);await f.create().get();assert.equal(f.reads(),2);
});
