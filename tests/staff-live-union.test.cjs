const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../js/workflow.status-source.js'), 'utf8');
const fn = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const functions = [
    fn('function currentPageOrderSource(', 'function showToast('),
    fn('function subscribeOrders(', 'async function ensureOrdersStaffAllLoaded(')
].join('\n');

function harness(page = 'orders-staff') {
    const listeners = [], renders = [];
    const state = { orders: [] };
    const context = vm.createContext({
        WORKFLOW_PAGE: page, PAGE_CACHE_KEY: 'test', state, db: {},
        where: (field, op, value) => row => op === 'in' ? value.includes(row[field]) : row[field] === value,
        or: (...filters) => row => filters.some(filter => filter(row)),
        query: (_, filter) => filter,
        collection: (_, name) => name,
        onSnapshot: (filter, next, error) => {
            const listener = { filter, next, error, stopped: false };
            listeners.push(listener);
            return () => { listener.stopped = true; };
        },
        sortOrders: orders => [...orders].sort((a, b) => a.id.localeCompare(b.id)),
        readCache: () => [{ id: 'cached' }], writeCache() {}, showDataModeNotice() {}, setLoadingRow() {},
        console: { warn() {} }
    });
    vm.runInContext(functions, context);
    const render = () => renders.push(Array.from(state.orders, row => row.id));
    const send = rows => {
        listeners.filter(listener => !listener.stopped).forEach(({ filter, next }) => {
            const matches = rows.filter(filter);
            next(matches.map(row => ({ id: row.id, data: () => row })));
        });
    };
    return { context, state, listeners, renders, render, send };
}
const h = harness();
const statuses = [undefined, '', 'orders_staff_pending', 'orders_staff_hidden', 'orders_staff_exported', 'finance_approved', 'returned_to_finance', 'deleted_by_orders_staff'];
const rows = [];
for (const status of statuses) for (const orderStaffStatus of statuses) for (const financeStatus of statuses) {
    rows.push({ id: String(rows.length), status, orderStaffStatus, financeStatus });
}
const previous = h.context.currentPageOrderSource(true);
const union = h.context.currentPageOrderSource();
assert.deepEqual(rows.filter(union), rows.filter(row => previous.some(filter => filter(row))));
assert.ok(previous.reduce((sum, filter) => sum + rows.filter(filter).length, 0) > rows.filter(union).length);
h.context.subscribeOrders(h.render);
assert.equal(h.listeners.length, 1);
assert.deepEqual(h.renders.at(-1), ['cached']);
h.send([{ id: 'legacy', financeStatus: 'finance_approved' }, { id: 'new', status: 'orders_staff_pending', orderStaffStatus: 'orders_staff_pending' }]);
assert.deepEqual(h.renders.at(-1), ['legacy','new']);
h.send([{ id: 'legacy', status: 'returned_to_finance' }, { id: 'new', status: 'orders_staff_hidden' }]);
assert.deepEqual(h.renders.at(-1), ['new']);
const count = h.renders.length;
h.listeners[0].error({ code: 'failed-precondition' });
assert.equal(h.listeners.length, 4);
assert.ok(h.listeners[0].stopped);
assert.equal(h.renders.length, count, 'fallback keeps the visible result while awaiting legacy snapshots');
h.send([{ id: 'new', status: 'orders_staff_hidden', orderStaffStatus: 'orders_staff_hidden' }]);
assert.deepEqual(h.renders.at(-1), ['new']);
h.listeners[1].error({ code: 'failed-precondition' });
assert.equal(h.listeners.length, 4, 'fallback must not loop');
h.state.unsub();
assert.ok(h.listeners.every(listener => listener.stopped));
for (const role of ['market-manager', 'finance-controller']) {
    const r = harness(role);
    r.context.subscribeOrders(r.render);
    assert.equal(r.listeners.length, 1);
    r.listeners[0].error({ code: 'failed-precondition' });
    assert.equal(r.listeners.length, 1, 'non-staff roles retain their existing flow');
}
console.log('PASS: 512 status combinations, cached first paint, live transitions, fallback, and unaffected roles');
