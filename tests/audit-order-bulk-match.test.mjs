import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBulkList,matchBulkList} from '../js/audit-order-bulk-match.mjs';

test('markdown, tab-separated and CSV rows retain codes and parse exact fils',()=>{
    assert.deepEqual(parseBulkList('| code | value |\n| --- | ---: |\n| 0001 | 12,004 |\n| ٠٠٢ | -١٬٢٣٤٫٥٦٧ |'),[{code:'0001',amount:12004},{code:'002',amount:-1234.567}]);
    assert.deepEqual(parseBulkList('Customer Code\tOrder Value\r\nA-1\t0\r\nA-2\t123.450'),[{code:'A-1',amount:0},{code:'A-2',amount:123.45}]);
    assert.deepEqual(parseBulkList('"code","value"\n"0001","2,669.001"\n0002,1,234'),[{code:'0001',amount:2669.001},{code:'0002',amount:1234}]);
});
test('malformed, extra, duplicate, blank lists and excessive amount/row counts fail closed',()=>{
    for(const text of ['','','code,value','| code | value |\n| --- | --- |','-,-'])assert.throws(()=>parseBulkList(text));
    for(const text of ['code,value\n0001,1.0001','code,value\n0001,12,34','code,value\n0001,4.00,0','code,value\n0001,1e3','code,value\n0001,9007199254741.001','code,value\n0001,20\n0001,20.000'])assert.throws(()=>parseBulkList(text),/السطر [23]/);
    const max=Array.from({length:1000},(_,i)=>`${i+1},1`).join('\n');
    assert.equal(parseBulkList(max).length,1000);
    assert.throws(()=>parseBulkList(max+'\n1001,1'),/1001/);
});
test('exact, multiple exact, rounded, non-integer approximate and absent results',()=>{
    const entries=parseBulkList('0001,1.234\n0002,2\n0003,3\n0004,4.12\n0005,5\n0006,0');
    const orders=[
        {id:'a',code:'0001',amount:1.23400000000002},
        {id:'b',code:'0002',amount:2},
        {id:'c',code:'0002',amount:2},
        {id:'d',code:'0003',amount:3.1},
        {id:'f',code:'0003',amount:2.501},
        {id:'e',code:'0004',amount:4.121},
        {id:'g',code:'0006',amount:null},
    ];
    const result=matchBulkList(entries,orders);
    assert.deepEqual(result.map(o=>o.status),['match','ambiguous','review','missing','missing','missing']);
    assert.deepEqual(result.map(o=>o.candidates.map(c=>c.id)),[['a'],['b','c'],['d','f'],[],[],[]]);
    assert.deepEqual(result[5].sameCode.map(x=>x.id),['g']);
    assert.equal(result[0].candidates[0],orders[0]); assert.equal(result[0].entry,entries[0]);
});
test('a single order cannot be matched to two rows, even when exact in one and rounded in the other',()=>{
    const entries=parseBulkList('0001,3.125\n0001,3');
    const order={id:'same',code:'0001',amount:3.125};
    const result=matchBulkList(entries,[order,order]);
    assert.deepEqual(result.map(o=>o.status),['ambiguous','ambiguous']);
    assert.deepEqual(result.map(o=>o.candidates.length),[1,1]);
});

test('finds combinations exactly in fils; never adds zero/negative invoices or rounded groups',()=>{
    const list=[
        {id:'a',code:'0001',amount:0.1},{id:'b',code:'0001',amount:0.2},
        {id:'c',code:'0001',amount:0},{id:'d',code:'0001',amount:-0.01},
        {id:'e',code:'0002',amount:0.1},{id:'f',code:'0002',amount:0.199}
    ];
    const [exact,near]=matchBulkList(parseBulkList('0001,0.3\n0002,0.3'),list);
    assert.equal(exact.status,'review');
    assert.deepEqual(exact.groups.map(g=>g.map(x=>x.id).sort()),[['a','b']]);
    assert.deepEqual(exact.sameCode.map(x=>x.id),['a','b','c','d']);
    assert.equal(near.status,'missing');assert.deepEqual(near.groups,[]);
    assert.deepEqual(near.sameCode.map(x=>x.id),['e','f']);
});
test('exact single plus exact combo, or multiple distinct combos, is ambiguous',()=>{
    const make=(code,amounts)=>amounts.map((amount,i)=>({code,amount,id:code+i}));
    const list=[...make('A',[50,30,20]),...make('B',[40,10,25,25])];
    const [a,b]=matchBulkList(parseBulkList('A,50\nB,50'),list);
    assert.equal(a.status,'ambiguous');assert.equal(a.candidates.length,1);assert.equal(a.groups.length,1);
    assert.equal(b.status,'ambiguous');assert.equal(b.groups.length,2);
});
test('overlapping groups and single matches do not get assigned to multiple file rows',()=>{
    const list=[{id:'a',code:'A',amount:5},{id:'b',code:'A',amount:6}];
    assert.deepEqual(matchBulkList(parseBulkList('A,5\nA,11'),list).map(x=>x.status),['ambiguous','ambiguous']);
});
test('bounded output announces limitations and never guarantees a match after cutoff',()=>{
    const many=Array.from({length:25},(_,i)=>({id:'small'+i,code:'A',amount:1}));
    const [m]=matchBulkList(parseBulkList('A,2'),many);
    assert.ok(m.searchLimited);assert.equal(m.groups.length,8);assert.equal(m.sameCode.length,25);
    const [x]=matchBulkList(parseBulkList('A,100'),[...many,{id:'exact',code:'A',amount:100}]);
    assert.ok(x.searchLimited);assert.equal(x.status,'review');assert.equal(x.candidates[0].id,'exact');
});
