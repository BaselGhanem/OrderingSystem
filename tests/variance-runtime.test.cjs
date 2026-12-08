const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync(require('node:path').join(__dirname, '../variance.html'), 'utf8');
const code = html.slice(html.indexOf('<script type="module">'), html.indexOf('</script>', html.indexOf('<script type="module">'))).split('\n')
    .filter(line => !line.startsWith('<script') && !line.startsWith('import ') && line.trim() !== 'init();').join('\n');

function varianceFixture(stored) {
    const storage = new Map();
    const els = new Map();
    const listenerById = new Map();
    const el = id => {
        if (!els.has(id)) els.set(id, { value: '', style: {}, append() {}, addEventListener: (event, fn) => listenerById.set(id+':'+event, fn) });
        return els.get(id);
    };
    let denyWrites = false;
    const source = { id:'fixture', createdAt:'2026-12-01T14:00:00Z', updatedAt:'not a timestamp', repId:'rep', grandTotal:12.5, auditTrail:[null, { action:'edit', before:1 }] };
    const context = vm.createContext({
        Date, console, db:{}, collection(){}, query(){},where(){},
        getDocs: async () => ({docs:[{id:source.id, data:()=>source}]}),
        document: {getElementById:el,createElement:()=>({})},
        localStorage:{
            getItem: key => storage.get(key) ?? stored,
            setItem: (key,value) => { if(denyWrites) throw new Error('Storage unavailable'); storage.set(key,value); }
        }
    });
    vm.runInContext(code,context);
    el('rep').value='rep';el('from').value='2026-12-01';el('to').value='2026-12-31';
    return {el, click: id=>listenerById.get(id+':click')(), context, deny:()=>{denyWrites=true}};
}

test('Variance shows legacy orders with invalid updatedAt and ignores corrupt stored snapshots',async()=>{
    const fixture=varianceFixture('{"corrupt":true}');
    await fixture.click('load');
    assert.equal(fixture.el('current').textContent,'12.50');
    assert.match(fixture.el('state').textContent,/تم جلب 1 طلبية/);
    fixture.click('save');
    const snap=fixture.context.readSnapshots()[0];
    assert.equal(snap.orders[0].updated,'2026-12-01T14:00:00.000Z');
    assert.equal(snap.orders[0].value,12.5);
});
test('Variance keeps current data visible when local snapshot storage is unavailable',async()=>{
    const fixture=varianceFixture('[]');
    await fixture.click('load');
    fixture.deny();
    assert.doesNotThrow(()=>fixture.click('save'));
    assert.match(fixture.el('state').textContent,/تعذر حفظ/);
    assert.equal(fixture.el('current').textContent,'12.50');
});
