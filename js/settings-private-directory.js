import {db,doc,setDoc} from './firebase.js';
import {getDocFromServer,serverTimestamp} from './firestore-meter.js?v=20261006_reads1';
import {adminReady} from './order-admin-session.js?v=20261207-admin';
const ref = () => doc(db,'orderDateAdminConfig','privateDirectoryV1');

function cleanEntries(rows) {
    if (!Array.isArray(rows) || !rows.length || rows.length>1000) throw Error('عدد السجلات في الدليل غير صالح.');
    return rows.map(({name,number}) => {
        if (typeof name!=='string'||typeof number!=='string'||!name.trim()||!number.trim()||name.length>200||number.length>120) {
            throw Error('أحد سجلات הדليل غير صالح.');
        }
        return {name,number};
    });
}
export async function readDirectoryForGoogleAdmin() {
    await adminReady;
    const snap=await getDocFromServer(ref());
    if (!snap.exists()) return null;
    const data=snap.data();
    if(data.schema!==1) throw Error('نسخة الدليل غير معروفة.');
    return cleanEntries(data.entries).map(({name,number})=>[name,number]);
}
export async function transferLegacyDirectory(rows) {
    const {uid}=await adminReady;
    // A missing document with open reads returns 404; it must instead deny a
    // no-credential request before any contact is uploaded.
    const project=db.app.options.projectId;
    const publicProbe=await fetch('https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/databases/(default)/documents/orderDateAdminConfig/privateDirectoryV1',{credentials:'omit',cache:'no-store'});
    const diagnosis=await publicProbe.json().catch(()=>null);
    if(publicProbe.status!==403||diagnosis?.error?.status!=='PERMISSION_DENIED'||!/insufficient permissions/i.test(diagnosis?.error?.message||'')) {
        throw Error('تعذر التحقق من منع الوصول العام. ما تم رفع أي بيانات.');
    }
    const entries=cleanEntries(rows.map(([name,number])=>({name,number})));
    // The deployed rule must allow creating this exact document for the verified
    // admin only. A regular client must never be able to update or delete it.
    const existing=await readDirectoryForGoogleAdmin();
    if (existing) throw Error('الدليل منقول مسبقا؛ ما تم تغيير أي سجل.');
    await setDoc(ref(),{schema:1,entries,createdBy:uid,createdAt:serverTimestamp()});
    const saved=await readDirectoryForGoogleAdmin();
    if (JSON.stringify(saved)!==JSON.stringify(entries.map(({name,number})=>[name,number]))) throw Error('ما قدرنا نتحقق من بيانات الدليل المنقول.');
    return saved;
}
