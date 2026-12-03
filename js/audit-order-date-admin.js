import {db as legacyDB} from './firebase.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {getAuth,setPersistence,inMemoryPersistence,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {getFirestore,getDocFromServer,getDocsFromServer,runTransaction,doc,collection,query,where,orderBy,limit,Timestamp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import {FIELDS,localTime,parseDay,instantOf,signature,plan} from './audit-order-date-core.mjs';

const root = document.getElementById('date-admin-panel');
if (root) start();
function start(){
    const $=id=>document.getElementById(id);
    const app=initializeApp(legacyDB.app.options,'audit-order-date-admin');
    const auth=getAuth(app), db=getFirestore(app);
    let rows=[], shown=null, busy=false;
    const msg=t=>{$('date-admin-message').textContent=t;};
    function clearPreview(){ shown=null; $('date-admin-save').disabled=true; }
    async function exclusive(fn){
        if(busy)return;busy=true;
        root.setAttribute('aria-busy','true');
        try{await fn();}catch(e){msg(e?.code ? 'تعذر التنفيذ. تأكد من صلاحية الدخول أو حصة Firestore. إذا كنت تحفظ، أعد البحث للتحقق قبل إعادة المحاولة.' : (e?.message || 'تعذر التنفيذ.'));}finally{busy=false;root.setAttribute('aria-busy','false');}
    }
    async function authorize(){
        const token=await auth.currentUser?.getIdTokenResult();
        if(token?.claims?.orderDateAdmin!==true) throw Error('الحساب لا يملك صلاحية تعديل التواريخ.');
        const guard=await getDocFromServer(doc(db,'orderDateAdminConfig','enabled'));
        if(guard.data()?.enabled!==true) throw Error('أداة تعديل التواريخ غير مفعلة.');
    }
    $('date-admin-auth').addEventListener('submit', e=>{
        e.preventDefault();
        const input=$('date-admin-password'), password=input.value; input.value='';
        exclusive(async()=>{
            msg('جاري التحقق…');
            await setPersistence(auth,inMemoryPersistence);
            try{
                await signInWithEmailAndPassword(auth,'order-date-admin@ordering-system.invalid',password);
                await authorize();
            }catch(e){await signOut(auth);throw e;}
            $('date-admin-auth').hidden=true; $('date-admin-controls').hidden=false; msg('تم الدخول.');
        });
    });
    $('date-admin-logout').onclick=()=>exclusive(async()=>{
        await signOut(auth);rows=[];clearPreview();$('date-admin-results').replaceChildren();
        $('date-admin-auth').hidden=false;$('date-admin-controls').hidden=true;msg('تم الخروج.');
    });
    $('date-admin-find').onclick=()=>exclusive(async()=>{
        clearPreview();rows=[];$('date-admin-results').replaceChildren();await authorize();
        const day=parseDay($('date-admin-source').value);
        const next=new Date(Date.parse(day+'T00:00Z')+86400000).toISOString().slice(0,10);
        const res=await getDocsFromServer(query(collection(db,'orders'),
            where('createdAt','>=',new Timestamp(instantOf(day,'00:00:00'),0)),
            where('createdAt','<',new Timestamp(instantOf(next,'00:00:00'),0)),orderBy('createdAt','asc'),limit(201)));
        if(res.size>200) throw Error('اليوم يحتوي أكثر من 200 طلبية؛ لم يتم تحميل جزء منها لتفادي اختيار ناقص.');
        rows=res.docs.map(s=>({ref:s.ref,data:s.data()}));
        rows.forEach(({data,ref},i)=>{
            const label=document.createElement('label'),check=document.createElement('input');
            check.type='checkbox';check.dataset.index=i; check.onchange=clearPreview;
            label.className='date-admin-row';label.append(check,document.createTextNode(' '+[data.orderNumber||ref.id.slice(0,10),data.pharmacyName||'—',data.repName||data.representativeName||'—',localTime(data.createdAt.seconds)].join(' | ')));
            $('date-admin-results').append(label);
        });
        msg(rows.length ? 'حدد الطلبيات اللي بدك تنقلها.' : 'ما في طلبيات بهذا اليوم.');
    });
    ['date-admin-source','date-admin-target'].forEach(id=>$(id).onchange=clearPreview);
    $('date-admin-preview').onclick=()=>exclusive(async()=>{
        clearPreview(); const target=parseDay($('date-admin-target').value);
        const selected=[...$('date-admin-results').querySelectorAll('input:checked')].map(el=>rows[Number(el.dataset.index)]);
        if(!selected.length||selected.length>50) throw Error('حدد من طلبية واحدة إلى 50 طلبية.');
        const affected=selected.map(o=>({...o,next:plan(o.data,target)})).filter(o=>Object.keys(o.next).length);
        if(!affected.length) throw Error('ما في تواريخ تحتاج تعديل.');
        const names=['الإدخال','المشرف','مدير السوق','المالية'];
        const summary=affected.map(o=>(o.data.orderNumber||o.ref.id.slice(0,10))+' | '+Object.entries(o.next).map(([k,v])=>names[FIELDS.indexOf(k)]+': '+localTime(v[0])).join('، ')).join('\n');
        shown={target,affected};
        $('date-admin-save').disabled=false;
        msg('معاينة '+affected.length+' طلبية. الفوترة وسجل التدقيق لا يتغيران.\n'+summary);
    });
    $('date-admin-save').onclick=()=>exclusive(async()=>{
        if(!shown)return;
        const pending=shown;
        if(!await window.DadDialog.confirm('تأكيد نقل تواريخ '+pending.affected.length+' طلبية إلى '+pending.target+'؟'))return;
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
        rows=[];$('date-admin-results').replaceChildren();
        msg('تم حفظ التواريخ لـ '+pending.affected.length+' طلبية. إذا لسه ظاهرة بالقائمة القديمة، اضغط تحديث البيانات.');
    });
}
