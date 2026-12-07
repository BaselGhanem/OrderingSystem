const fs = require(`node:fs`);
const vm = require(`node:vm`);
const assert = require(`node:assert/strict`);
const source = fs.readFileSync(require(`node:path`).join(__dirname, `../js/app.status-source.js`), `utf8`);
const rep = source.slice(source.indexOf(`async function loadMyOrders()`), source.indexOf(`function getOrderProductNamesForFilter`));
const manager = source.slice(source.indexOf(`async function loadManagerOrders()`), source.indexOf(`function applyManagerFilters()`));
const callbacks = [];
let starts = 0, stops = 0;
const context = vm.createContext({
  currentRepId: `rep-a`, currentManagerName: `Manager`, repManagerMap: {Alice: `Manager`},
  unsubMyOrders: null, unsubManagerOrders: null, myOrdersSubscriptionKey: ``, managerOrdersSubscriptionKey: ``,
  currentMyOrdersData: [], managerOrdersData: [], db: {},
  getEl: () => ({}), document: {getElementById: () => ({})},
  setDefaultMyOrdersFilters() {}, updateMyOrdersProductOptions() {}, renderFinanceRejectedOrders() {},
  applyMyOrdersFilters() {}, applyManagerFilters() {}, showToast() {},
  collection: (_db, path) => path, where: (...args) => args, query: (...args) => args,
  onSnapshot: (_query, next, error) => { starts++; callbacks.push({next, error}); return () => {stops++;}; },
  getOrderLastActionDate: () => new Date(), isRepVisibleOrderStatus: () => true,
  getEffectiveOrderStatus: () => `pending`, isOrderDeleted: () => false
});
vm.runInContext(`${rep}\n${manager}`, context);
(async () => {
  await context.loadMyOrders(); await context.loadMyOrders();
  assert.equal(starts, 1, `same representative must reuse listener`);
  context.currentRepId = `rep-b`; await context.loadMyOrders();
  assert.equal(starts, 2); assert.equal(stops, 1);
  callbacks[0].error();
  await context.loadMyOrders(); assert.equal(starts, 2, `old error must not clear new subscription`);
  callbacks[1].error(); await context.loadMyOrders(); assert.equal(starts, 3, `failed listener must be retryable`);
  await context.loadManagerOrders(); await context.loadManagerOrders();
  assert.equal(starts, 4, `duplicate manager initialization must reuse listener`);
  context.repManagerMap.Bob = `Manager`; await context.loadManagerOrders();
  assert.equal(starts, 5, `team changes must replace listener`);
  callbacks[3].error(); await context.loadManagerOrders(); assert.equal(starts, 5);
  callbacks[4].error(); await context.loadManagerOrders(); assert.equal(starts, 6);
  context.unsubManagerOrders(); context.unsubManagerOrders = null;
  await context.loadManagerOrders(); assert.equal(starts, 7, `returning after unsubscribe must reconnect`);
  context.repManagerMap = {}; await context.loadManagerOrders(); assert.equal(starts, 7);
  console.log(`PASS: listener reuse, identity/team changes, stale errors, retry, unsubscribe, empty team`);
})().catch(error => {console.error(error); process.exitCode = 1;});
