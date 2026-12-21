import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../js/app.status-source.js',import.meta.url),'utf8');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a+1);assert.ok(a>=0&&b>a);return source.slice(a,b);}
const code=section('function currentAllOrdersRange()', 'function renderAllOrdersPagination()').split('async function loadAllOrdersRangeData')[0]+section('async function loadManagerOrders()', 'function applyManagerFilters()');
test('supervisor listens only to selected date range and resubscribes once per changed range',async()=>{
    const fields={managerFilterFrom:{value:'2026-12-01'},managerFilterTo:{value:'2026-12-21'},managerOrdersBody:{innerHTML:''}};
    const ctx={
        document:{getElementById:id=>fields[id]},currentManagerName:'manager',repManagerMap:{team:'manager',other:'other'},
        unsubManagerOrders:null,managerOrdersSubscriptionKey:'',managerOrdersData:[],
        setDefaultMonthFilter:()=>{},db:{},collection:(_,x)=>x,where:(...x)=>x,
        query:(collection,...constraints)=>({collection,constraints}),calls:[],stops:0,
        isOrderDeleted:()=>false,getOrderLastActionDate:()=>null,applyManagerFilters:()=>{},showToast:()=>{}
    };
    ctx.onSnapshot=(q,callback)=>{ctx.calls.push(q);callback({forEach:fn=>[{id:'team',data:()=>({createdAt:new Date(),repName:'team'})},{id:'other',data:()=>({createdAt:new Date(),repName:'other'})}].forEach(fn)});return ()=>ctx.stops++;};
    vm.createContext(ctx);vm.runInContext(code,ctx);
    await ctx.loadManagerOrders();
    assert.equal(ctx.calls.length,1);
    assert.equal(ctx.calls[0].constraints.length,2);
    assert.equal(ctx.calls[0].constraints[0][0],'createdAt');
    assert.equal(ctx.calls[0].constraints[0][1],'>=');
    assert.equal(ctx.calls[0].constraints[1][1],'<');
    assert.equal(ctx.managerOrdersData.length,1);
    await ctx.loadManagerOrders();assert.equal(ctx.calls.length,1);
    fields.managerFilterFrom.value='2026-11-01';fields.managerFilterTo.value='2026-11-30';
    await ctx.loadManagerOrders();assert.equal(ctx.calls.length,2);assert.equal(ctx.stops,1);
});
