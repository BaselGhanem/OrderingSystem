import {db as legacyDB} from './firebase.js';
import {createGoogleDateAdministration} from './order-date-google-auth.js?v=20261207';
import {getDocsFromServer,runTransaction,collection,query,where,orderBy,limit,Timestamp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import {parseDay,instantOf,signature,plan} from './audit-order-date-core.mjs';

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
    const {db,authorize,login,logout}=createGoogleDateAdministration(legacyDB.app.options);
    const dialog=$('date-admin-details'), source=$('date-admin-source'), target=$('date-admin-target');
    let rows=[], shown=null, busy=false, opened=null, returnFocus=null;
    const selected=new Set();
    const msg=t=>{$('date-admin-message').textContent=t;};
    function updateActions(){
        $('date-admin-selection').textContent=selected.size?'تم اختيار '+selected.size+' طلبية':'ما اخترت أي طلبية';
        $('date-admin-preview').disabled=busy||!selected.size||!target.value;
        $('date-admin-save').disabled=busy||!shown;
        $('date-admin-find').disabled=busy;
        $('date-admin-logout').disabled=busy;
    }
    function clearPreview(){shown=null;$('date-admin-summary').hidden=true;$('date-admin-summary').replaceChildren();updateActions();}
    function clearRows(){if(dialog.open)dialog.close();rows=[];selected.clear();$('date-admin-results').replaceChildren();clearPreview();}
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
    $('date-admin-auth').addEventListener('submit', e=>{
        e.preventDefault();exclusive(async()=>{
            msg('جاري التحقق من حساب Google…');await login();
            $('date-admin-auth').hidden=true;$('date-admin-controls').hidden=false;msg('');
            source.focus();
        });
    });
    $('date-admin-logout').onclick=()=>exclusive(async()=>{
        await logout();clearRows();$('date-admin-auth').hidden=false;$('date-admin-controls').hidden=true;msg('تم الخروج.');
    });
    $('date-admin-find').onclick=()=>exclusive(async()=>{
        clearRows();
        const day=parseDay(source.value);
        msg('جاري البحث عن الطلبيات…');
        await authorize();
        const next=new Date(Date.parse(day+'T00:00Z')+86400000).toISOString().slice(0,10);
        const res=await getDocsFromServer(query(collection(db,'orders'),
            where('createdAt','>=',new Timestamp(instantOf(day,'00:00:00'),0)),
            where('createdAt','<',new Timestamp(instantOf(next,'00:00:00'),0)),orderBy('createdAt','asc'),limit(201)));
        if(source.value!==day) return;
        if(res.size>200) throw Error('اليوم يحتوي أكثر من 200 طلبية؛ لم يتم تحميل جزء منها لتفادي اختيار ناقص.');
        if(!res.size){msg('ما في طلبيات بهذا التاريخ.');return;}
        const {wrap,body}=table([['اختيار','date-admin-pick'],['كود العميل'],['اسم العميل'],['قيمة الطلبية'],['تفاصيل','date-admin-eye-cell']]);
        rows=res.docs.map(s=>{
            const data=s.data(), ref=s.ref;
            const tr=body.insertRow(), check=node('input',undefined,'date-admin-check');check.type='checkbox';
            check.setAttribute('aria-label','اختيار طلبية '+customerName(data));
            const entry={data,ref,tr,check};
            check.onchange=()=>setSelected(entry,check.checked);
            cell(tr,check,'date-admin-pick');
            cell(tr,bidi(customerCode(data),'date-admin-code'));
            cell(tr,customerName(data),'date-admin-name');
            cell(tr,money(orderTotal(data)),'date-admin-money');
            const eye=node('button',undefined,'date-admin-eye');eye.type='button';
            eye.setAttribute('aria-label','عرض أصناف طلبية '+customerName(data));eye.title='عرض الأصناف';
            const icon=node('i',undefined,'ph ph-eye');icon.setAttribute('aria-hidden','true');eye.append(icon);
            eye.onclick=()=>showDetails(entry,eye);cell(tr,eye,'date-admin-eye-cell');
            return entry;
        });
        $('date-admin-results').replaceChildren(wrap);
        msg(res.size+' طلبية · اضغط العين لتراجع الأصناف قبل الاختيار.');
    });
    source.onchange=()=>{clearRows();msg('اضغط بحث لعرض طلبيات التاريخ الحالي.');};
    target.onchange=clearPreview;
    $('date-admin-preview').onclick=()=>exclusive(async()=>{
        clearPreview();
        const to=parseDay(target.value);
        if(!selected.size) throw Error('اختار الطلبيات اللي بدك تنقلها.');
        if(to===source.value) throw Error('اختار تاريخ نقل مختلف عن التاريخ الحالي.');
        const affected=[...selected].map(o=>({...o,next:plan(o.data,to)})).filter(o=>Object.keys(o.next).length);
        if(!affected.length) throw Error('ما في تواريخ تحتاج تعديل.');
        const summary=$('date-admin-summary'), list=node('ul');
        affected.forEach(o=>{
            const line=node('li',customerName(o.data)+' · ');line.append(bidi(customerCode(o.data)));list.append(line);
        });
        summary.replaceChildren(node('h3','نقل '+affected.length+' طلبية محددة إلى '+to),list);
        summary.hidden=false;
        shown={target:to,affected};
        msg('الطلبيات غير المحددة بتضل زي ما هي. سجل التدقيق ورقم الفاتورة لا يتغيران.');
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
        clearRows();
        msg('تم حفظ التواريخ لـ '+pending.affected.length+' طلبية. اضغط بحث لتحديث النتائج.');
    });
    updateActions();
}
