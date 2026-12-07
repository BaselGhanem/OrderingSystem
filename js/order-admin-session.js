import {db} from './firebase.js';
import {initializeAuth,browserSessionPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {getDocFromServer,doc} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

const auth=initializeAuth(db.app,{persistence:browserSessionPersistence,popupRedirectResolver:browserPopupRedirectResolver});
const permissionDoc=()=>doc(db,'orderDateAdminConfig','enabled');
const el=id=>document.getElementById(id);
let approve, approvedUid=null, busy=false;
export const adminReady=new Promise(resolve=>{approve=resolve;});

const messages={
    'auth/popup-blocked':'اسمح بالنوافذ المنبثقة للموقع ثم جرّب مرة ثانية.',
    'auth/popup-closed-by-user':'انغلقت نافذة Google قبل إكمال الدخول.',
    'auth/unauthorized-domain':'نطاق النظام غير معتمد لتسجيل الدخول بـ Google.',
    'auth/account-exists-with-different-credential':'هالحساب مربوط بطريقة تسجيل دخول ثانية.',
    'permission-denied':'هالحساب ما عنده صلاحية الدخول للأدمن.',
    'resource-exhausted':'حصة Firestore خلصت حالياً. جرّب بعد تجددها.',
    'unavailable':'تعذر الاتصال للتحقق من الصلاحية. جرّب مرة ثانية.'
};
function say(text){const n=el('order-admin-auth-message');if(n)n.textContent=text;}
async function proof() {
    const user=auth.currentUser;
    if(!user) throw Error('اختار حساب Google أولاً.');
    const token=await user.getIdTokenResult();
    if(token.signInProvider!=='google.com'||token.claims.email_verified!==true)throw Error('لازم تدخل بحساب Google المعتمد للأدمن.');
    // Firestore only returns this document to the verified Google account allowed by deployed rules.
    const permission=await getDocFromServer(permissionDoc());
    if(!permission.exists())throw Error('إعداد صلاحيات الأدمن غير موجود.');
    if(auth.currentUser?.uid!==user.uid)throw Error('الجلسة تغيّرت. جرّب مرة ثانية.');
    return {uid:user.uid,canEditDates:permission.data()?.enabled===true};
}
function showAdmin(verified){
    approvedUid=verified.uid;
    document.documentElement.removeAttribute('data-order-admin-locked');
    el('order-admin-auth-shell').hidden=true;
    el('order-admin-session-chip').hidden=false;
    approve(verified);
}
async function operate(pop){
    if(busy||approvedUid)return;
    busy=true;
    const button=el('order-admin-authorize');
    button.disabled=true;
    say('جاري التحقق من صلاحية الأدمن…');
    try {
        if(pop){
            const provider=new GoogleAuthProvider();
            provider.setCustomParameters({prompt:'select_account'});
            await signInWithPopup(auth,provider);
        }
        if(!auth.currentUser){say('');return;}
        showAdmin(await proof());
    } catch(e) {
        if(e?.code==='permission-denied'||(!e?.code&&auth.currentUser))await signOut(auth).catch(()=>{});
        say(messages[e?.code]??(e?.code?'تعذر تسجيل الدخول بـ Google. جرّب مرة ثانية.':e?.message||'تعذر التحقق من الحساب.'));
    } finally{busy=false;button.disabled=false;}
}
export async function endAdminSession(){
    if(!approvedUid)return;
    try{await signOut(auth);}catch{document.documentElement.setAttribute('data-order-admin-locked','');location.reload();}
}
export async function authorizeOrderDates(){
    const verified=await adminReady;
    if(auth.currentUser?.uid!==verified.uid)throw Error('الجلسة انتهت. افتح أداة الأدمن مرة ثانية.');
    const granted=await proof();
    if(!granted.canEditDates)throw Error('صلاحية تعديل التواريخ غير مفعّلة حالياً.');
}
onAuthStateChanged(auth,user=>{
    if(approvedUid&&user?.uid!==approvedUid){
        document.documentElement.setAttribute('data-order-admin-locked','');
        location.reload();
    }
});
const form=el('order-admin-auth-form');
if(form){
    form.addEventListener('submit',e=>{e.preventDefault();operate(true);});
    el('order-admin-end-session').onclick=endAdminSession;
    auth.authStateReady().then(()=>operate(false)).catch(()=>say('تعذر تهيئة تسجيل الدخول. أعد تحميل الصفحة.'));
}
