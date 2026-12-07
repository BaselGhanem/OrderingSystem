import {parseBulkList,matchBulkList} from './audit-order-bulk-match.mjs?v=20261207-bulk';
import {parseDay,localTime,signature,previewPlan,plan} from './audit-order-date-core.mjs';
import {collection,query,where,orderBy,startAfter,limit,getDocsFromCache,getDocsFromServer,runTransaction,Timestamp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

const statusLabels={match:'مطابقة واحدة',review:'تحتاج مراجعة',ambiguous:'أكثر من احتمال',missing:'غير موجود في النتائج'};
const create=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;};
const action=(title,run)=>{const b=create('button',title,'audit-btn secondary');b.type='button';b.onclick=run;return b;};
const amt=n=>n===null?'—':new Intl.NumberFormat('en-JO',{maximumFractionDigits:3}).format(n)+' د.أ';
const day=s=>Number.isFinite(s?.seconds)?localTime(s.seconds).slice(0,10):'—';

export function mountOrderBulk({db,authorize,monthBounds,orderTotal,customerName,customerCode,source,target,getMonthCache,onSaved}){
    const $=id=>document.getElementById('date-bulk-'+id);
    if(!$('panel'))return;
    let state=null,busy=false,reviewIndex=null,preview=null;
    const setStat=text=>{$('status').textContent=text;};
    const setBusy=value=>{
        busy=value;$('panel').setAttribute('aria-busy',String(value));
        for(const key of ['scan','server','select','preview','save','input','file','filter'])$(key).disabled=value;
        if(!value)updateButtons();
    };
    async function doWork(fn){
        if(busy)return;
        setBusy(true);
        try{await fn();}catch(e){setStat(e?.message||'تعذر تنفيذ العملية.');}
        finally{setBusy(false);}
    }
    function updateButtons(){
        $('server').hidden=!state||state.complete;
        $('select').hidden=!state||!state.complete||!state.results.some(r=>r.status==='match');
        $('preview').disabled=busy||!state||!state.picks.size||!target.value;
        $('save').disabled=busy||!preview;
    }
    function invalidatePreview(){preview=null;$('summary').replaceChildren();$('summary').hidden=true;updateButtons();}
    function clear(){
        state=null;reviewIndex=null;invalidatePreview();
        if($('review').open)$('review').close();
        $('results').replaceChildren();$('filter').hidden=true;$('count').textContent='';
    }
    function inOriginalMonth(s,range){
        const v=s.data().createdAt;
        if(!Number.isFinite(v?.seconds)) return false;
        return (v.seconds>range[0].seconds||v.seconds===range[0].seconds&&(v.nanoseconds??0)>=range[0].nanoseconds)&&v.seconds<range[1].seconds;
    }
    function merge(cache,docs,replace=true){
        for(const s of docs) if(inOriginalMonth(s,cache.range)&&(replace||!cache.docs.has(s.id)))cache.docs.set(s.id,s);
    }
    function doQuery(st,server=false){
        const [start,end]=st.range;
        const filters=[where('createdAt','>=',start),where('createdAt','<',end),orderBy('createdAt','desc')];
        if(server&&st.last)filters.push(startAfter(st.last));
        if(server)filters.push(limit(125));
        return query(collection(db,'orders'),...filters);
    }
    function rematch(st){
        st.orders=new Map([...st.docs.values()].map(s=>{
            const data=s.data(), code=String(customerCode(data)).trim();
            return [s.id,{id:s.id,code,amount:orderTotal(data),data,ref:s.ref}];
        }));
        st.results=matchBulkList(st.entries,[...st.orders.values()]);
        st.picks.clear();invalidatePreview();render();
        const counts=Object.fromEntries(Object.keys(statusLabels).map(k=>[k,st.results.filter(r=>r.status===k).length]));
        const summary=counts.match+' مطابقة · '+(counts.review+counts.ambiguous)+' تحتاج مراجعة · '+counts.missing+' غير موجودة';
        setStat((st.complete?'تم فحص الشهر كاملًا. ':'مطابقة محلية من البيانات المتوفرة. الكاش ممكن ما يغطي الشهر كامل. ')+summary);
    }
    function render(){
        if(!state)return;
        const st=state, filter=$('filter').value;
        const tbl=create('table',undefined,'date-admin-table'),head=tbl.createTHead().insertRow(),body=tbl.createTBody();
        for(const col of ['كود الصيدلية','القيمة بالقائمة','نتيجة المطابقة','الاختيار','المراجعة']){const th=create('th',col);th.scope='col';head.append(th);}
        function val(row,t){const td=row.insertCell();if(typeof t==='string')td.textContent=t;else td.append(t);return td;}
        st.results.forEach((r,i)=>{
            if(filter!=='all'&&filter!==r.status) return;
            const tr=body.insertRow();
            val(tr,create('bdi',r.entry.code,'date-admin-code'));
            val(tr,amt(r.entry.amount));
            const status=!st.complete&&r.status==='match'?'مطابقة في الكاش فقط':statusLabels[r.status];
            val(tr,create('span',status,'date-bulk-badge is-'+r.status));
            const picked=st.picks.get(i);
            val(tr,picked?.size ? picked.size+' طلبية' : '—');
            const btn=action(r.sameCode.length?'عرض / اختيار':'بدون طلبية',()=>openReview(i));
            btn.disabled=!r.sameCode.length;
            val(tr,btn);
            if(picked?.size)tr.classList.add('is-selected');
        });
        if(!body.rows.length){const td=body.insertRow().insertCell();td.colSpan=5;td.textContent='ما في نتائج بهالتصفية.';}
        const wrap=create('div',undefined,'date-admin-table-wrap');wrap.append(tbl);$('results').replaceChildren(wrap);
        $('filter').hidden=false;
        const picked=[...st.picks.values()].reduce((n,s)=>n+s.size,0);
        $('count').textContent=picked?picked+' طلبية محددة للنقل':'ما اخترت طلبيات للنقل';
        updateButtons();
    }
    function openReview(i){
        if(busy||!state)return;
        const r=state.results[i];
        if(!r?.sameCode.length)return;
        reviewIndex=i;
        $('review-title').textContent='الصيدلية '+r.entry.code+' · '+amt(r.entry.amount);
        $('review-note').textContent=(r.searchLimited?'في احتمالات أكثر من اللي بنقدر نعالجها تلقائيًا. ':'')+'راجع الفواتير وحدد الطلبية أو المجموعة المقصودة.';
        const content=$('orders');content.replaceChildren();
        const choice=state.picks.get(i)??new Set();
        const checks=new Map();
        r.sameCode.forEach(o=>{
            const item=create('div',undefined,'date-bulk-invoice');
            const label=create('label'),check=create('input',undefined,'date-admin-check');check.type='checkbox';check.checked=choice.has(o.id);
            label.append(check,create('strong',customerName(o.data)+' · '+amt(o.amount)),create('span',day(o.data.createdAt)));
            item.append(label);checks.set(o.id,check);
            const lines=[o.data.items,o.data.orderItems,o.data.products].find(Array.isArray)??[];
            if(lines.length){
                const details=create('details'),summary=create('summary','عرض الأصناف'), list=create('ul');
                for(const raw of lines.filter(x=>x&&typeof x==='object')){
                    const name=raw.name??raw.itemName??raw.productName??raw.product??'صنف';
                    const quantity=raw.qty??raw.quantity??raw.qnt??'—';
                    list.append(create('li',String(name)+' · الكمية '+quantity));
                }
                details.append(summary,list);item.append(details);
            }
            content.append(item);
        });
        $('groups').replaceChildren();
        for(const [index,group] of r.groups.entries()){
            $('groups').append(action('اختيار المجموعة '+(index+1)+' · '+group.length+' فواتير',()=>{
                const ids=new Set(group.map(o=>o.id));
                for(const [id,check] of checks)check.checked=ids.has(id);
            }));
        }
        $('review-pick').onclick=()=>{
            if(state?.results[i]!==r||reviewIndex!==i)return;
            const intended=new Set([...checks].filter(([,check])=>check.checked).map(([id])=>id));
            const used=new Set([...state.picks].filter(([k])=>k!==i).flatMap(([,ids])=>[...ids]));
            if([...intended].some(id=>used.has(id))){$('review-note').textContent='إحدى الطلبيات مختارة ضمن صف ثاني. شيل الاختيار من الصف الثاني أولاً.';return;}
            if(intended.size){
                const amounts=[...intended].map(id=>state.orders.get(id)?.amount);
                const total=amounts.some(v=>v===null||!Number.isFinite(v)) ? null : amounts.reduce((a,b)=>a+b,0);
                if(total===null||Math.round(total*1000)!==Math.round(r.entry.amount*1000)){
                    if(!window.confirm('القيمة المحددة ('+amt(total)+') مش مطابقة تمامًا للمبلغ بالقائمة ('+amt(r.entry.amount)+'). تعتمد هالاختيار للمراجعة؟'))return;
                }
                state.picks.set(i,intended);
            }else state.picks.delete(i);
            $('review').close();invalidatePreview();render();
        };
        $('review').showModal();
        $('review-close').focus();
    }
    $('review-close').onclick=()=>$('review').close();
    $('file').onchange=()=>doWork(async()=>{
        const file=$('file').files?.[0];if(!file)return;
        if(file.size>256000)throw Error('اختر ملف نص أو CSV أصغر من 250 KB.');
        $('input').value=await file.text();
        clear();setStat('انفتح الملف على جهازك فقط. اضغط طابق من الكاش.');
        $('file').value='';
    });
    $('input').oninput=()=>{clear();setStat('اضغط طابق من الكاش بعد ما تجهز القائمة.');};
    source.addEventListener('change',()=>{clear();setStat('أعد المطابقة للشهر الجديد.');});
    target.addEventListener('change',invalidatePreview);
    $('filter').onchange=render;
    $('scan').onclick=()=>doWork(async()=>{
        const month=source.value.trim(),range=monthBounds(month),raw=$('input').value;
        const entries=parseBulkList(raw);
        const current=getMonthCache();
        const keep=state?.month===month?state:null;
        clear();
        const st={month,range,entries,docs:new Map(),verifiedDocs:new Map(),results:[],orders:new Map(),picks:new Map(),last:null,complete:false};
        state=st;
        if(keep){st.last=keep.last;st.complete=keep.complete;st.verifiedDocs=new Map(keep.verifiedDocs);merge(st,[...keep.docs.values()]);}
        if(current?.month===month){
            merge(st,current.docs,false);
            if(current.done||(!st.last&&current.last)){
                const verified={range,docs:st.verifiedDocs};
                merge(verified,current.docs);
                st.last=current.last??null;
                st.complete=!!current.done;
            }
        }
        const local=await getDocsFromCache(doQuery(st));
        if(state!==st||source.value!==month)return;
        merge(st,local.docs,false);
        if(st.complete)st.docs=new Map(st.verifiedDocs);
        rematch(st);
    });
    $('server').onclick=()=>doWork(async()=>{
        const st=state;if(!st||st.complete)return;
        if(!await window.DadDialog.confirm('هالخطوة بتقرأ دفعة من طلبيات الشهر من الخادم وبتعيد المطابقة والاختيارات. بدك تكمّل؟'))return;
        await authorize();
        for(let i=0;i<5&&!st.complete;i++){
            if(state!==st)return;
            const docs=await getDocsFromServer(doQuery(st,true));
            if(state!==st)return;
            merge(st,docs.docs);
            merge({range:st.range,docs:st.verifiedDocs},docs.docs);
            if(docs.size)st.last=docs.docs.at(-1);
            st.complete=docs.size<125;
        }
        if(st.complete)st.docs=new Map(st.verifiedDocs);
        rematch(st);
    });
    $('select').onclick=()=>{
        if(!state?.complete)return;
        const used=new Set([...state.picks.values()].flatMap(ids=>[...ids]));
        state.results.forEach((r,i)=>{
            if(r.status!=='match'||r.candidates.length!==1||state.picks.has(i)||used.has(r.candidates[0].id))return;
            state.picks.set(i,new Set([r.candidates[0].id]));used.add(r.candidates[0].id);
        });
        invalidatePreview();render();
    };
    $('preview').onclick=()=>doWork(async()=>{
        invalidatePreview();
        const st=state;if(!st?.picks.size)throw Error('اختار الطلبيات المقصودة أولاً.');
        const to=parseDay(target.value), orders=[], skipped=[];
        for(const [i,ids] of st.picks){
            for(const id of ids){
                const o=st.orders.get(id);
                try{const preview=previewPlan(o.data,to);if(!Object.keys(preview.changes).length){skipped.push(o.code+' · بتاريخ النقل نفسه');continue;}
                    orders.push({...o,clockMoves:preview.clockMoves});
                }catch(e){skipped.push(st.results[i].entry.code+' · '+e.message);}
            }
        }
        if(!orders.length)throw Error('ما في طلبيات قابلة للنقل. راجع التاريخ والاختيارات.');
        const summary=$('summary');
        summary.append(create('h3','نقل '+orders.length+' طلبية محددة إلى '+to));
        if(skipped.length)summary.append(create('p',skipped.length+' اختيار لن يتغير لتعارض في التواريخ أو لأنه على التاريخ المطلوب.'));
        const ul=create('ul');
        for(const o of orders){
            const line=create('li',o.code+' · '+customerName(o.data)+' · '+day(o.data.createdAt)+' · '+amt(o.amount));
            if(o.clockMoves.length){
                const changes=create('ul',undefined,'date-admin-clock-moves');
                for(const m of o.clockMoves)changes.append(create('li',m.label+': من '+m.from+' إلى '+m.to));
                line.append(changes);
            }
            ul.append(line);
        }
        for(const reason of skipped)ul.append(create('li',reason));
        summary.append(ul);summary.hidden=false;
        preview={state:st,to,orders};
    });
    $('save').onclick=()=>doWork(async()=>{
        const intended=preview;if(!intended)return;
        if(!await window.DadDialog.confirm('تأكيد نقل '+intended.orders.length+' طلبية إلى '+intended.to+'؟'))return;
        if(preview!==intended||state!==intended.state)throw Error('الاختيار تغيّر. أعد المعاينة.');
        const status={done:0};
        await authorize();
        invalidatePreview();
        try{
            for(let i=0;i<intended.orders.length;i+=20){
                const batch=intended.orders.slice(i,i+20);
                await runTransaction(db,async tx=>{
                    const current=await Promise.all(batch.map(o=>tx.get(o.ref)));
                    current.forEach((result,j)=>{
                        const order=batch[j], data=result.data();
                        if(!result.exists()||signature(data)!==signature(order.data)||String(customerCode(data)).trim()!==order.code||orderTotal(data)!==order.amount){
                            throw Error('تغيرت طلبية ضمن كود '+order.code+'. أعد المطابقة قبل المتابعة.');
                        }
                        const values=plan(data,intended.to);
                        tx.update(order.ref,Object.fromEntries(Object.entries(values).map(([k,[s,n]])=>[k,new Timestamp(s,n)])));
                    });
                });
                status.done+=batch.length;
                setStat('تم نقل '+status.done+' من '+intended.orders.length+' طلبية…');
            }
        }catch(e){
            clear();onSaved();throw Error('تم تأكيد نقل '+status.done+' طلبية. توقف عند الدفعة التالية: '+(e?.message||'خطأ غير معروف')+' لا تعاود الحفظ قبل المطابقة.');
        }
        clear();onSaved();setStat('تم نقل '+status.done+' طلبية فقط إلى '+intended.to+'.');
    });
    updateButtons();
}
