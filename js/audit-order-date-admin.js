import {db} from './firebase.js';
import {mountOrderBulk} from './audit-order-bulk-ui.js?v=20261207-bulk';
import {adminReady,authorizeOrderDates as authorize,endAdminSession as logout} from './order-admin-session.js?v=20261207-admin';
import {getDocsFromServer,runTransaction,collection,query,where,orderBy,startAfter,limit,Timestamp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import {parseDay,instantOf,localTime,signature,previewPlan,plan} from './audit-order-date-core.mjs';

const PAGE_SIZE=125, PAGES_PER_SEARCH=5;
const normalizeName=value=>String(value ?? '').normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g,'')
    .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim().toLowerCase();
function monthBounds(month){
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))throw Error('اختار الشهر والسنة أولاً.');
    const start=month+'-01', [year,mon]=month.split('-').map(Number);
    const end=new Date(Date.UTC(year,mon,1)).toISOString().slice(0,10);
    const endSeconds=end==='2100-01-01'?Date.parse('2099-12-31T21:00:00Z')/1000:instantOf(end,'00:00:00');
    return [new Timestamp(instantOf(start,'00:00:00'),0),new Timestamp(endSeconds,0)];
}
const root = document.getElementById('date-admin-panel');
const numberFormat = new Intl.NumberFormat('en-JO',{maximumFractionDigits:3});
const moneyFormat = new Intl.NumberFormat('en-JO',{minimumFractionDigits:2,maximumFractionDigits:3});
const textValue = (...values) => values.find(v=>(typeof v==='string'||typeof v==='number')&&String(v).trim()!=='');
const customerName = o=>textValue(o.pharmacyName,o.customerName,o.clientName,o.pharmacy) ?? 'اسم العميل غير متوفر';
const customerCode = o=>textValue(o.pharmacyCode,o.pharmacy_code,o.customerCode,o.customer_code,o.clientCode) ?? '—';
const items = o=>[o.items,o.orderItems,o.products].find(Array.isArray)?.filter(i=>i&&typeof i==='object') ?? [];
const number = v=>{
    if (typeof v!=='string'&&typeof v!=='number') return null;
    const normalized=String(v).trim().replace(/[٠-٩]/g,n=>'٠١٢٣٤٥٦٧٨٩'.indexOf(n)).replace(/[۰-۹]/g,n=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(n)).replace(/[٬,]/g,'').replace('٫','.');
    if (!normalized) return null;
    const value=Number(normalized);
    return Number.isFinite(value)?value:null;
};
const firstNumber=(...values)=>{
    for (const value of values) { const parsed=number(value); if (parsed!==null) return parsed; }
    return null;
};
const itemQty = i=>firstNumber(i.qty,i.quantity,i.qnt);
const itemBonus = i=>firstNumber(i.bonus,i.free);
const itemPrice = i=>firstNumber(i.price,i.unitPrice,i.publicPrice,i.finalPrice);
const itemTotal = i=>firstNumber(i.total,i.totalValue,i.lineTotal,i.value) ?? (itemQty(i)!==null&&itemPrice(i)!==null ? itemQty(i)*itemPrice(i) : null);
const orderTotal = o=>{
    const direct=firstNumber(o.grandTotal,o.total,o.totalValue,o.netTotal,o.orderTotal,o.value);
    if (direct!==null) return direct;
    const lines=items(o).map(itemTotal);
    return lines.length&&lines.every(v=>v!==null)?lines.reduce((a,b)=>a+b,0):null;
};
const money = n=>n===null?'—':moneyFormat.format(n)+' د.أ';
const count = n=>n===null?'—':numberFormat.format(n);
const node=(tag,str,cl)=>{
    const el=document.createElement(tag);
    if (str!==undefined) el.textContent=str;
    if (cl) el.className=cl;
    return el;
};
const bidi=(value,cl)=>{
    const el=node('bdi',value,cl);el.dir='ltr';return el;
};
function table(headers) {
    const wrap=node('div',undefined,'date-admin-table-wrap');
    const tab=node('table',undefined,'date-admin-table');
    const head=tab.createTHead().insertRow();
    headers.forEach(([title,cl])=>{const th=node('th',title,cl);th.scope='col';head.append(th);});
    const body=tab.createTBody();wrap.append(tab);return {wrap,body};
}
function cell(row,value,cl) {
    const td=row.insertCell();
    if (cl) td.className=cl;
    if (value instanceof Node) td.append(value); else td.textContent=value;
    return td;
}

if (root) start();
function start(){
    const $=id=>document.getElementById(id);
    const dialog=$('date-admin-details'), source=$('date-admin-source'), target=$('date-admin-target'), pharmacy=$('date-admin-pharmacy'), more=$('date-admin-more');
    let rows=[], shown=null, busy=false, opened=null, returnFocus=null, monthCache=null, currentSearch=null;
    const selected=new Set();
    const msg=t=>{$('date-admin-message').textContent=t;};
    function updateActions(){
        $('date-admin-selection').textContent=selected.size?'تم اختيار '+selected.size+' طلبية':'ما اخترت أي طلبية';
        $('date-admin-preview').disabled=busy||!selected.size||!target.value;
        $('date-admin-save').disabled=busy||!shown;
        $('date-admin-find').disabled=busy;more.disabled=busy;
        $('date-admin-logout').disabled=busy;
    }
    function clearPreview(){shown=null;$('date-admin-summary').hidden=true;$('date-admin-summary').replaceChildren();updateActions();}
    function clearRows(){if(dialog.open)dialog.close();rows=[];selected.clear();currentSearch=null;more.hidden=true;$('date-admin-results').replaceChildren();clearPreview();}
    async function exclusive(fn){
        if(busy)return;
        busy=true;root.setAttribute('aria-busy','true');updateActions();
        try{await fn();}
        catch(e){msg(e?.code?'تعذر التنفيذ. تأكد من صلاحية الدخول أو حصة Firestore. إذا كنت تحفظ، أعد البحث للتحقق قبل إعادة المحاولة.':(e?.message||'تعذر التنفيذ.'));}
        finally{busy=false;root.removeAttribute('aria-busy');updateActions();}
    }
    function setSelected(entry,checked){
        if(checked&&!selected.has(entry)&&selected.size>=20){
            entry.check.checked=false;
            msg('الحد الأقصى 20 طلبية في كل عملية نقل.');
            return;
        }
        if(checked) selected.add(entry); else selected.delete(entry);
        entry.check.checked=checked;
        entry.tr.classList.toggle('is-selected',checked);
        clearPreview();
    }
    function showDetails(entry,button){
        opened=entry;returnFocus=button;
        $('date-admin-details-title').textContent=customerName(entry.data);
        const meta=$('date-admin-detail-meta');
        const code=node('span','كود العميل: ');code.append(bidi(customerCode(entry.data),'date-admin-code'));
        const value=node('span','قيمة الطلبية: ');value.append(node('strong',money(orderTotal(entry.data))));
        meta.replaceChildren(code,value);
        const contents=$('date-admin-detail-body'), lines=items(entry.data);
        if(!lines.length){contents.replaceChildren(node('p','ما في أصناف مسجلة لهالطلبية.','date-admin-empty'));}
        else{
            const {wrap,body}=table([['الصنف'],['الكمية'],['البونص'],['سعر الوحدة'],['القيمة']]);
            lines.forEach(item=>{
                const row=body.insertRow();
                const label=node('div',textValue(item.name,item.itemName,item.productName,item.product) ?? 'صنف بدون اسم','date-admin-name');
                const code=textValue(item.code,item.itemCode,item.productCode,item.product_code,item.sapCode);
                if(code!==undefined){label.append(node('br'),bidi(code,'date-admin-code'));}
                cell(row,label);cell(row,count(itemQty(item)));cell(row,count(itemBonus(item)));
                cell(row,money(itemPrice(item)),'date-admin-money');cell(row,money(itemTotal(item)),'date-admin-money');
            });
            contents.replaceChildren(wrap);
        }
        $('date-admin-detail-select').textContent=selected.has(entry)?'إلغاء اختيار الطلبية':'اختيار الطلبية للنقل';
        dialog.showModal();
        $('date-admin-detail-close').focus();
    }
    $('date-admin-detail-close').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{opened=null;if(returnFocus?.isConnected)returnFocus.focus();returnFocus=null;});
    $('date-admin-detail-select').onclick=()=>{
        if(!opened||busy)return;
        setSelected(opened,!selected.has(opened));dialog.close();
    };
    adminReady.then(({canEditDates})=>{
        $('date-admin-controls').hidden=!canEditDates;
        if(!canEditDates)msg('صلاحية تعديل التواريخ غير مفعّلة حالياً.');
    });
    $('date-admin-logout').onclick=()=>exclusive(logout);
    function appendMatches(search) {
        for(const snap of search.cache.docs){
            if(search.rendered.has(snap.id)) continue;
            const data=snap.data(),ref=snap.ref;
            const name=normalizeName(customerName(data)),code=normalizeName(customerCode(data));
            if(!search.terms.every(term=>name.includes(term)||code.includes(term)))continue;
            search.rendered.add(snap.id);
            if(!search.table){
                search.table=table([['اختيار','date-admin-pick'],['كود العميل'],['اسم العميل'],['قيمة الطلبية'],['تفاصيل','date-admin-eye-cell']]);
                $('date-admin-results').replaceChildren(search.table.wrap);
            }
            const tr=search.table.body.insertRow(),check=node('input',undefined,'date-admin-check');check.type='checkbox';
            check.setAttribute('aria-label','اختيار طلبية '+customerName(data));
            const entry={data,ref,tr,check};
            check.onchange=()=>setSelected(entry,check.checked);
            cell(tr,check,'date-admin-pick');cell(tr,bidi(customerCode(data),'date-admin-code'));
            const label=node('div',customerName(data),'date-admin-name');
            if(Number.isFinite(data.createdAt?.seconds)){
                const day=node('div',undefined,'date-admin-order-day');day.append(bidi(localTime(data.createdAt.seconds).slice(0,10)));label.append(day);
            }
            cell(tr,label);cell(tr,money(orderTotal(data)),'date-admin-money');
            const eye=node('button',undefined,'date-admin-eye');eye.type='button';
            eye.setAttribute('aria-label','عرض أصناف طلبية '+customerName(data));eye.title='عرض الأصناف';
            const icon=node('i',undefined,'ph ph-eye');icon.setAttribute('aria-hidden','true');eye.append(icon);
            eye.onclick=()=>showDetails(entry,eye);cell(tr,eye,'date-admin-eye-cell');
            rows.push(entry);
        }
    }
    async function scan(search){
        const cache=search.cache, before=rows.length;
        appendMatches(search);
        if(!cache.done&&rows.length-before<20){
            msg('جاري البحث داخل الشهر…');
            await authorize();
            for(let i=0;i<PAGES_PER_SEARCH&&!cache.done&&rows.length-before<20;i++){
                if(currentSearch!==search)return;
                const constraints=[where('createdAt','>=',cache.range[0]),where('createdAt','<',cache.range[1]),orderBy('createdAt','desc')];
                if(cache.last)constraints.push(startAfter(cache.last));
                const res=await getDocsFromServer(query(collection(db,'orders'),...constraints,limit(PAGE_SIZE)));
                if(currentSearch!==search)return;
                cache.docs.push(...res.docs);
                if(res.size)cache.last=res.docs.at(-1);
                cache.done=res.size<PAGE_SIZE;
                appendMatches(search);
                more.hidden=cache.done;
            }
        }
        if(currentSearch!==search)return;
        more.hidden=cache.done;
        msg(rows.length
            ? rows.length+' طلبية مطابقة.'+(cache.done?'':' اضغط تابع البحث إذا بدك تفحص بقية الشهر.')
            : cache.done?'ما لقينا طلبيات مطابقة في هذا الشهر.':'لسه ما في مطابقة بالجزء المفحوص. تابع البحث في الشهر.');
    }
    $('date-admin-find').onclick=()=>exclusive(async()=>{
        clearRows();
        const month=source.value.trim(),name=normalizeName(pharmacy.value);
        const range=monthBounds(month);
        if(name&&name.replace(/ /g,'').length<2)throw Error('اكتب حرفين على الأقل من اسم الصيدلية.');
        const cache=monthCache?.month===month?monthCache:{month,range,docs:[],last:null,done:false};
        monthCache=cache;
        currentSearch={cache,terms:name ? name.split(' ') : [],rendered:new Set(),table:null};
        await scan(currentSearch);
    });
    more.onclick=()=>exclusive(async()=>{if(currentSearch)await scan(currentSearch);});
    source.onchange=()=>{clearRows();monthCache=null;msg('اكتب اسم الصيدلية واضغط بحث.');};
    pharmacy.oninput=()=>{if(currentSearch){clearRows();msg('اضغط بحث لتطبيق الاسم الجديد.');}};
    pharmacy.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('date-admin-find').click();}});
    target.onchange=clearPreview;
    $('date-admin-preview').onclick=()=>exclusive(async()=>{
        clearPreview();
        const to=parseDay(target.value);
        if(!selected.size) throw Error('اختار الطلبيات اللي بدك تنقلها.');
        const affected=[...selected].map(o=>({...o,preview:previewPlan(o.data,to)})).filter(o=>Object.keys(o.preview.changes).length);
        if(!affected.length) throw Error('ما في تواريخ تحتاج تعديل.');
        const summary=$('date-admin-summary'), list=node('ul');
        affected.forEach(o=>{
            const line=node('li',customerName(o.data)+' · ');line.append(bidi(customerCode(o.data)));
            if(o.preview.clockMoves.length){
                const adjusted=node('ul',undefined,'date-admin-clock-moves');
                for(const move of o.preview.clockMoves){
                    const info=node('li',move.label+': من ');
                    info.append(bidi(move.from),document.createTextNode(' إلى '),bidi(move.to));adjusted.append(info);
                }
                line.append(adjusted);
            }
            list.append(line);
        });
        summary.replaceChildren(node('h3','نقل '+affected.length+' طلبية محددة إلى '+to),list);
        summary.hidden=false;
        shown={target:to,affected};
        msg('أي ساعة احتجنا نعدّلها مبينة بالمعاينة. الطلبيات غير المحددة وسجل التدقيق ورقم الفاتورة ما بيتغيّروا.');
    });
    $('date-admin-save').onclick=()=>exclusive(async()=>{
        if(!shown)return;
        const pending=shown;
        if(!await window.DadDialog.confirm('تأكيد نقل تواريخ '+pending.affected.length+' طلبية إلى '+pending.target+'؟'))return;
        if(shown!==pending) throw Error('الاختيار تغيّر. اعمل المعاينة مرة ثانية.');
        clearPreview();await authorize();
        await runTransaction(db,async tx=>{
            const latest=await Promise.all(pending.affected.map(o=>tx.get(o.ref)));
            latest.forEach((s,i)=>{
                const prior=pending.affected[i];
                if(!s.exists()||signature(s.data())!==signature(prior.data)) throw Error('تغيرت إحدى الطلبيات بعد المعاينة. أعد البحث.');
                const values=plan(s.data(),pending.target);
                tx.update(s.ref,Object.fromEntries(Object.entries(values).map(([k,[sec,nano]])=>[k,new Timestamp(sec,nano)])));
            });
        });
        clearRows();monthCache=null;
        msg('تم حفظ التواريخ لـ '+pending.affected.length+' طلبية. اضغط بحث لتحديث النتائج.');
    });
    mountOrderBulk({db,authorize,monthBounds,orderTotal,customerName,customerCode,source,target,
        getMonthCache:()=>monthCache,onSaved:()=>{clearRows();monthCache=null;}});
    updateActions();
}
