const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const get = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('browser wrapper preserves live Orders Staff helpers and renders a snapshot', async () => {
    const source = get('js/workflow.status-source.js');
    const wrapper = get('js/workflow.js');
    let assembled;
    let script;
    class MockURL extends URL {
        static createObjectURL(blob) { script = blob; return 'mock:workflow'; }
        static revokeObjectURL() {}
    }
    const target = () => ({addEventListener() {}, readyState: 'loading'});
    const runnable = wrapper.replaceAll('import.meta.url', JSON.stringify('https://example.invalid/OrderingSystem/js/workflow.js'))
        .replace('await import(moduleUrl);', 'await capture(moduleUrl);');
    await vm.runInNewContext('(async () => {\n' + runnable + '\n})()', {
        URL: MockURL, Blob, document: target(), window: target(),
        fetch: async () => ({ok: true, text: async () => source}),
        capture: async () => { assembled = await script.text(); }
    });
    assert.ok(assembled);
    assert.match(assembled, /function syncStaffOrderRows\(/);
    assert.match(assembled, /function refreshDepartedStaffOrder\(/);
    const region = (from, to) => assembled.slice(assembled.indexOf(from), assembled.indexOf(to));
    const state = { orders: [], staffDepartures: new Map() };
    let next, renders = 0;
    const context = vm.createContext({
        state, db: {}, WORKFLOW_PAGE:'orders-staff', PAGE_CACHE_KEY:'test', console,
        collection: (_, name) => name, query() {}, where() {}, or() {},
        readCache: () => null, sortOrders: orders => orders, writeCache() {},
        showDataModeNotice() {}, setLoadingRow() {},
        onSnapshot: (_, callback) => { next = callback; return () => {}; }
    });
    vm.runInContext(region('function currentPageOrderSource(', 'function showToast(') +
        region('async function refreshAllOrdersForStaffPaginated(', 'async function ensureOrdersStaffAllLoaded('), context);
    context.subscribeOrders(() => { renders++; });
    next([{ id: 'sample', data: () => ({ status: 'orders_staff_pending' }) }]);
    assert.equal(renders, 1);
    assert.equal(state.orders[0].id, 'sample');
});
