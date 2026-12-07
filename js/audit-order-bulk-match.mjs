// The import is read-only. Match values in integer fils, not binary fractions.
const MAX_ROWS = 1000;
const asciiDigits = value => String(value).normalize('NFKC')
    .replace(/[\u0660-\u0669]/g, x => String(x.charCodeAt(0)-0x660))
    .replace(/[\u06f0-\u06f9]/g, x => String(x.charCodeAt(0)-0x6f0));
const codeKey = value => asciiDigits(value ?? '').trim();
const asFils = amount => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    const n=Math.round(amount*1000);
    return Number.isSafeInteger(n) ? n : null;
};
const lineError = (line, message) => Error('السطر '+line+': '+message);

function splitRow(line, lineNo) {
    if (line.startsWith('|') && line.endsWith('|')) {
        return line.slice(1,-1).split('|').map(v=>v.trim());
    }
    if (line.includes('\t')) return line.split('\t').map(v=>v.trim());
    // CSV supports quoted fields, and accommodates an unquoted thousands
    // separator in the second field after splitting off the customer code.
    const csv = line.match(/^\s*(?:"([^"]*)"|([^,"]+))\s*,\s*(?:"([^"]*)"|([^"]*))\s*$/);
    if (!csv) throw lineError(lineNo,'اكتب كود العميل وقيمة الطلبية في عمودين.');
    return [(csv[1]??csv[2]).trim(),(csv[3]??csv[4]).trim()];
}
function isHeader(cells) {
    const labels = cells.map(v=>v.toLowerCase().replace(/[ _-]+/g,' ').trim());
    return /^(?:code|customer code|pharmacy code|كود العميل|كود الصيدلية|الكود)$/.test(labels[0])
        && /^(?:value|amount|order value|order amount|قيمة الطلبية|القيمة|المبلغ)$/.test(labels[1]);
}
function parseFils(value, lineNo) {
    const plain = asciiDigits(value).trim().replace(/\u066c/g,',').replace(/\u066b/g,'.').replace(/\u2212/g,'-');
    const match = plain.match(/^([+-]?)((?:\d+|\d{1,3}(?:,\d{3})+))(?:\.(\d{1,3}))?$/);
    if (!match) throw lineError(lineNo,'قيمة الطلبية غير صالحة (حتى 3 منازل عشرية).');
    const whole=Number(match[2].replace(/,/g,''));
    const fils=(whole*1000+Number((match[3]??'').padEnd(3,'0')))*(match[1]==='-'?-1:1);
    if (!Number.isSafeInteger(fils)) throw lineError(lineNo,'قيمة الطلبية أكبر من الحد المدعوم.');
    return fils;
}
export function parseBulkList(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw Error('الصق قائمة كود العميل وقيمة الطلبية.');
    if (raw.length>500000) throw Error('القائمة كبيرة؛ حد القائمة 1000 طلبية.');
    const entries=[], seen=new Map();
    let allowHeader=true, allowDivider=false;
    const lines=raw.replace(/^\uFEFF/,'').split(/\r\n|\n|\r/);
    for (let i=0;i<lines.length;i++){
        const line=lines[i].trim();
        if (!line) continue;
        const lineNo=i+1, cells=splitRow(line,lineNo);
        if(cells.length!==2)throw lineError(lineNo,'القائمة لازم تكون عمودين: كود العميل والقيمة.');
        if(allowHeader&&isHeader(cells)){
            allowHeader=false;allowDivider=line.startsWith('|');continue;
        }
        if(allowDivider&&cells.every(v=>/^:?-{3,}:?$/.test(v))){
            allowDivider=false;continue;
        }
        allowHeader=false;allowDivider=false;
        const code=codeKey(cells[0]);
        if(!/^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,63}$/u.test(code))throw lineError(lineNo,'كود العميل غير صالح.');
        const fils=parseFils(cells[1],lineNo);
        const key=JSON.stringify([code,fils]);
        if(seen.has(key))throw lineError(lineNo,'نفس الكود والقيمة مكررين في السطر '+seen.get(key)+'.');
        if(entries.length>=MAX_ROWS)throw lineError(lineNo,'حد القائمة 1000 طلبية.');
        seen.set(key,lineNo);
        entries.push({code,amount:fils/1000});
    }
    if(!entries.length)throw Error('القائمة ما فيها طلبيات.');
    return entries;
}
const GROUP_MAX_INVOICES=20, GROUP_MAX_RESULTS=8, GROUP_MAX_STATES=50000;
function exactGroups(list, target) {
    if(target===null||target<=0)return {groups:[],searchLimited:false};
    // Positive invoices only. Credits/zero invoices and orders >= target
    // cannot enter an exact-sum group under this conservative policy.
    const candidates=list.filter(x=>x.fils>0&&x.fils<target)
        .sort((a,b)=>b.fils-a.fils||(String(a.order.id)<String(b.order.id)?-1:String(a.order.id)>String(b.order.id)?1:0));
    const search=candidates.slice(0,GROUP_MAX_INVOICES);
    let searchLimited=candidates.length>search.length, cut=false, states=0;
    const groups=[], path=[], suffix=new Array(search.length+1).fill(0);
    for(let i=search.length-1;i>=0;i--){
        const rest=suffix[i+1];
        // Only a ceiling at the target matters; avoid overflow in the sum.
        suffix[i]=search[i].fils>=target-rest?target:rest+search[i].fils;
    }
    function visit(i, remaining) {
        if(cut)return;
        if(++states>GROUP_MAX_STATES){searchLimited=true;cut=true;return;}
        if(remaining===0){
            if(path.length<2)return;
            if(groups.length>=GROUP_MAX_RESULTS){searchLimited=true;cut=true;return;}
            groups.push(path.map(x=>x.order));return;
        }
        if(i===search.length||remaining>suffix[i])return;
        const next=search[i];
        if(next.fils<=remaining){
            path.push(next);visit(i+1,remaining-next.fils);path.pop();
        }
        visit(i+1,remaining);
    }
    if(search.length>=2)visit(0,target);
    return {groups,searchLimited};
}
export function matchBulkList(entries, orders) {
    const byCode=new Map();
    for(const order of orders){
        if(order?.id==null || String(order.id)==='')continue;
        const code=codeKey(order.code), fils=asFils(order.amount);
        if(!code)continue;
        let list=byCode.get(code); if(!list)byCode.set(code,list=[]);
        list.push({order,fils});
    }
    const candidateRows=new Map();
    const results=entries.map((entry,index)=>{
        const fils=asFils(entry.amount);
        const distinct=new Map();
        for(const row of byCode.get(codeKey(entry.code))??[]){
            if(!distinct.has(String(row.order.id)))distinct.set(String(row.order.id),row);
        }
        const list=[...distinct.values()],sameCode=list.map(row=>row.order);
        const {groups,searchLimited}=exactGroups(list,fils);
        const exact=fils===null?[]:list.filter(o=>o.fils===fils);
        const rounded=exact.length||fils===null||fils%1000!==0?[]
            :list.filter(o=>o.fils!==null&&Math.round(o.fils/1000)===fils/1000);
        const unique=new Map((exact.length?exact:rounded).map(x=>[String(x.order.id),x.order]));
        const candidates=[...unique.values()];
        const status=exact.length
            ? candidates.length>1||groups.length?'ambiguous':searchLimited?'review':'match'
            : groups.length>1?'ambiguous':candidates.length||groups.length||searchLimited?'review':'missing';
        const potentiallyUsed=new Set(unique.keys());
        for(const group of groups)for(const order of group)potentiallyUsed.add(String(order.id));
        // Unseen combinations might use any eligible positive invoice.
        if(searchLimited)for(const row of list)if(row.fils>0&&row.fils<fils)potentiallyUsed.add(String(row.order.id));
        for(const id of potentiallyUsed){
            let indices=candidateRows.get(id);if(!indices)candidateRows.set(id,indices=[]);
            indices.push(index);
        }
        return {entry,status,candidates,groups,sameCode,searchLimited};
    });
    // When two import rows point at one order, neither is safe to preselect.
    for(const indices of candidateRows.values()){
        if(indices.length>1)for(const i of indices)results[i].status='ambiguous';
    }
    return results;
}
