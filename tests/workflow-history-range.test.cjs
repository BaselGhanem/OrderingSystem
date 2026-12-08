const fs=require(`node:fs`),vm=require(`node:vm`),assert=require(`node:assert/strict`);
const wrapper=fs.readFileSync(require(`node:path`).join(__dirname, `../js/workflow.js`),`utf8`);
const literal=wrapper.match(/const canonicalAllOrdersLoader = (`[\s\S]*?`);\n/)[1];
const loader=vm.runInNewContext(literal);
let queries=[];const fields={filterDateFrom:{value:`2026-12-01`},filterDateTo:{value:`2026-12-31`}};
const state={loadToken:0,orders:[],staffDepartures:new Map(),onOrdersChange(){}};
const context=vm.createContext({state,$:id=>fields[id],Date,console,db:{},collection:(_,p)=>p,where:(...args)=>args,query:(...args)=>args,getDocs:async q=>{queries.push(q);return {forEach:fn=>fn({id:`a`,data:()=>({createdAt:new Date()})})}},syncStaffOrderRows(){state.orders=[...state.staffHistoryById.values()]},writeCache(){},ALL_ORDERS_CACHE_KEY:`cache`,showDataModeNotice(){},showToast(){}});
vm.runInContext(loader,context);
(async()=>{await context.refreshAllOrdersForStaffPaginated();assert.equal(queries[0].length,3);assert.equal(queries[0][1][0],`createdAt`);assert.equal(queries[0][1][2].getDate(),1);assert.equal(queries[0][2][2].getMonth(),0);assert.equal(queries[0][2][2].getFullYear(),2027);assert.equal(state.orders.length,1);fields.filterDateFrom.value=``;fields.filterDateTo.value=``;await context.refreshAllOrdersForStaffPaginated();assert.equal(queries[1].length,1);console.log(`PASS: runtime loader compiles, inclusive start, exclusive next-day end, unrestricted range`);})().catch(e=>{console.error(e);process.exitCode=1});
