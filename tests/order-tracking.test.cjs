const {test} = require(`node:test`);
const assert = require(`node:assert/strict`);
const fs = require(`node:fs`);
const vm = require(`node:vm`);
const { currentReportingRepresentative } = require(`../js/representative-labels.mjs`);
const source = fs.readFileSync(`${__dirname}/../js/app.status-source.js`, `utf8`);
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
function setup() {
    const body = {innerHTML: ``};
    const controls = {supervisorOrderTrackingBody: body, managerFilterFrom:{value:`2026-11-01`}, managerFilterTo:{value:`2026-11-30`},supervisorExtraFilter:{value:``}};
    const c = vm.createContext({Date,currentReportingRepresentative: name => currentReportingRepresentative(name, Date.parse("2026-12-21T09:00:00+03:00")), getEl: id => controls[id],document:{getElementById:id=>controls[id]},getEffectiveOrderStatus:o=>o.status,getWorkflowStatusLabel:s=>s,getOrderType:o=>o.orderType,normalizeSupervisorFilterText:v=>String(v||``).trim(),escapePrintHtml:v=>String(v).replaceAll(`&`,`&amp;`).replaceAll(`<`,`&lt;`).replaceAll(`"`,`&quot;`),getReservedOrderBadge:()=>``,renderManagerOrders:()=>{},renderManagerFinanceRejectedOrders:()=>{},updateAdvancedManagerDashboard:()=>{},sortSupervisorOrders:o=>o,isOrderDeleted:o=>o.status===`deleted_by_supervisor`,synchronizeSupervisorCascadingFilters:()=>({rep:``,pharmacy:``,status:``,orderType:``})});
    vm.runInContext(extract(`function extraItemCount`, `function bindExtraNoteMarker`)+extract(`function parseAppNumber`, `function getPharmacyCodeFromOrder`)+extract(`function supervisorOrderMatchesSelections`, `function countSupervisorFilterValues`)+extract(`function applyManagerFilters`, `function renderManagerOrders`),c);
    return {c,body,controls};
}
const order = (fields={}) => ({pharmacyName:`عميل`,repName:`مندوب`,createdAt:`2026-11-04T08:00:00Z`,updatedAt:`2026-11-05T09:00:00Z`,status:`finance_pending`,orderType:`regular`,grandTotal:`1,234.50`,...fields});
test(`tracking keeps creation and last movement distinct, sorts newest first and escapes client names`,()=>{
 const {c,body}=setup();c.renderSupervisorOrderTracking([order({pharmacyName:`<img src=x>`}),order({pharmacyName:`الاحدث`,changedAt:`2026-11-08T10:00:00Z`})]);
 assert.ok(body.innerHTML.indexOf(`الاحدث`)<body.innerHTML.indexOf(`&lt;img`));assert.ok(!body.innerHTML.includes(`<img`));assert.match(body.innerHTML,/1,234.50/);assert.match(body.innerHTML,/04\/11\/2026/);assert.match(body.innerHTML,/05\/11\/2026/);assert.equal((body.innerHTML.match(/data-label=/g)||[]).length,10);
});
test(`tracking uses every existing manager filter and excludes deleted orders`,()=>{
 const {c,body,controls}=setup();c.managerOrdersData=[order(),order({createdAt:`2026-10-31`}),order({status:`deleted_by_supervisor`}),order({pharmacyName:`Extra عميل`,items:[{note:`extra`}],repName:`مندوب اخر`,status:`market_manager_pending`,orderType:`reserved`})];
 c.applyManagerFilters();assert.equal((body.innerHTML.match(/<tr /g)||[]).length,2);
 for(const [key,value] of [[`rep`,`مندوب اخر`],[`pharmacy`,`Extra`],[`status`,`market_manager_pending`],[`orderType`,`reserved`]]){c.synchronizeSupervisorCascadingFilters=()=>({rep:``,pharmacy:``,status:``,orderType:``,[key]:value});c.applyManagerFilters();assert.equal((body.innerHTML.match(/<tr /g)||[]).length,1);assert.match(body.innerHTML,/Extra عميل/);}
 c.synchronizeSupervisorCascadingFilters=()=>({});controls.supervisorExtraFilter.value=`extra`;c.applyManagerFilters();assert.equal((body.innerHTML.match(/<tr /g)||[]).length,1);
 controls.supervisorExtraFilter.value=`regular`;c.applyManagerFilters();assert.equal((body.innerHTML.match(/<tr /g)||[]).length,1);assert.ok(!body.innerHTML.includes(`Extra عميل`));
 controls.managerFilterFrom.value=`2026-12-01`;c.applyManagerFilters();assert.match(body.innerHTML,/colspan="5"/);assert.match(body.innerHTML,/لا توجد طلبيات/);
});
test(`tracking navigation shares live controls and restores them when returning to orders`,()=>{
 const {c,controls}=setup();
 function element(){return {style:{},classList:{add(){},remove(){},contains(){return false;}},addEventListener(name,fn){this[name]=fn;},prepend(child){child.parent=this;}};}
 for(const id of [`supervisorOrderTrackingSection`,`managerSharedOrderFilters`,`supervisorTrackingFilters`,`managerControls`,`managerOrderTrackingBtn`,`advancedManagerDashboard`,`managerDateFilters`]) controls[id]=element();
 const myTeamBtn=element(),financeRejectedBtn=element(),allOrdersBtn=element(),teamSection=element(),rejectedSection=element(),allSection=element();
 Object.assign(c,{myTeamBtn,financeRejectedBtn,allOrdersBtn,teamSection,rejectedSection,allSection,unsubAllOrders:null,unsubManagerOrders:()=>{},loadManagerOrders:()=>{},loadAllCompanyOrders:()=>{},applyManagerFilters:()=>{}});
 c.document.querySelectorAll=()=>[];
 vm.runInContext(extract(`        const managerTabs =`, `        showManagerSection('team');`),c);
 controls.managerOrderTrackingBtn.click();assert.equal(controls.supervisorOrderTrackingSection.style.display,`block`);assert.equal(teamSection.style.display,`none`);assert.equal(controls.managerSharedOrderFilters.parent,controls.supervisorTrackingFilters);
 myTeamBtn.onclick();assert.equal(controls.supervisorOrderTrackingSection.style.display,`none`);assert.equal(teamSection.style.display,`block`);assert.equal(controls.managerSharedOrderFilters.parent,controls.managerControls);
});

test('supervisor report filters the historical sale under the current display name', () => {
    const { c, body } = setup();
    c.managerOrdersData = [order({repName: 'مراد عمر', pharmacyName: 'صيدلية اختبار'})];
    c.synchronizeSupervisorCascadingFilters = () => ({rep: 'محمد ابو لحية'});
    c.applyManagerFilters();
    assert.match(body.innerHTML, /صيدلية اختبار/);
    assert.equal(c.managerOrdersData[0].repName, 'مراد عمر');
});
