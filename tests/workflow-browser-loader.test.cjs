const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const get = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

async function transform(entry, source) {
    const wrapper = get('js/' + entry + '.js');
    let assembled;
    let script;
    class MockURL extends URL {
        static createObjectURL(blob) { script = blob; return 'mock:workflow'; }
        static revokeObjectURL() {}
    }
    const target = () => ({addEventListener() {}, readyState: 'loading'});
    const runnable = wrapper.replaceAll('import.meta.url', JSON.stringify('https://example.invalid/OrderingSystem/js/' + entry + '.js'))
        .replace('await import(moduleUrl);', 'await capture(moduleUrl);');
    await vm.runInNewContext('(async () => {\n' + runnable + '\n})()', {
        URL: MockURL, Blob, document: target(), window: target(),
        fetch: async () => ({ok: true, text: async () => source}),
        capture: async () => { assembled = await script.text(); }
    });
    assert.ok(assembled);
    return assembled;
}

test('browser wrapper preserves live Orders Staff helpers and renders a snapshot', async () => {
    const assembled = await transform('workflow', get('js/workflow.status-source.js'));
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

const patchedFunctions = {
    workflow: ['getRawPrimaryStatus', 'getPrimaryStatus', 'isOrderDeleted', 'getWorkflowFollowUp',
        'canOrdersStaffTouchOrder', 'getOrdersStaffFilterDate', 'setDefaultDateFilters',
        'refreshAllOrdersForStaffPaginated', 'applyOrdersStaffFilters', 'initOrdersStaff'],
    app: ['getEffectiveOrderStatus', 'canCurrentSupervisorDeleteOrder']
};

for (const [entry, names] of Object.entries(patchedFunctions)) {
    test(entry + ' preserves adjacent helpers for every runtime replacement', async () => {
        let source = get('js/' + entry + '.status-source.js');
        const probes = names.map((name, index) => {
            const range = new RegExp('^(?:async )?function ' + name + '\\([^\\n]*\\{[\\s\\S]*?^\\}(?=$)', 'm');
            assert.ok(range.test(source), name + ' must be present in the raw source');
            const probe = 'loaderNeighbour' + index;
            source = source.replace(range, matched => matched + '\n\nfunction ' + probe + '() { return 1; }');
            return probe;
        });
        source += "\nimport { loaderProbe } from './loader-example.js?v=regression';";
        const assembled = await transform(entry, source);
        for (const probe of probes) assert.ok(assembled.includes('function ' + probe + '()'), probe + ' was removed');
        assert.match(assembled, /from "https:\/\/example\.invalid\/OrderingSystem\/js\/loader-example\.js\?v=regression"/);
        assert.doesNotMatch(assembled, /\bfrom\s+['"]\.\.?\//);
    });
}

test('all seven workflow entry points use their current tested loader', () => {
    for (const [entry, pages] of Object.entries({
        workflow: ['orders_staff', 'finance_controller', 'market_manager'],
        app: ['login', 'order', 'supervisor', 'monthly-export']
    })) {
        const version = get('js/' + entry + '.js').match(/\.status-source\.js\?v=([^\x60]+)/)[1];
        for (const page of pages) assert.ok(get(page + '.html').includes('js/' + entry + '.js?v=' + version), page);
    }
});
