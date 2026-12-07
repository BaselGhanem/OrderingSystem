import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {getFirestore,getDocFromServer,doc} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

export function createGoogleDateAdministration(options) {
    const app = initializeApp(options, 'audit-order-date-google');
    const auth = initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
    const db = getFirestore(app);
    const logout = () => signOut(auth);
    async function authorize() {
        const user = auth.currentUser;
        if (!user) throw Error('اختار Authorize Google أولاً.');
        const token = await user.getIdTokenResult();
        if (token.signInProvider !== 'google.com' || token.claims.email_verified !== true) {
            throw Error('صلاحية تعديل التواريخ مرتبطة بحساب باسل المعتمد على Google فقط.');
        }
        const config = await getDocFromServer(doc(db,'orderDateAdminConfig','enabled'));
        if (config.data()?.enabled !== true) throw Error('صلاحية تعديل التواريخ غير مفعّلة حالياً.');
    }
    return {
        db, authorize, logout,
        async login() {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({prompt:'select_account'});
            try {
                await signInWithPopup(auth,provider);
                await authorize();
            } catch (error) {
                await logout();
                const messages = {
                    'auth/popup-blocked':'المتصفح منع نافذة Google. اسمح بالنوافذ المنبثقة للموقع وجرّب مرة ثانية.',
                    'auth/popup-closed-by-user':'انغلقت نافذة Google قبل إكمال الدخول.',
                    'auth/account-exists-with-different-credential':'حساب Google مرتبط بطريقة دخول ثانية في هذا المشروع. ما تغيّرت أي بيانات.',
                    'auth/unauthorized-domain':'نطاق الموقع غير معتمد لتسجيل Google.',
                    'auth/operation-not-allowed':'تسجيل Google غير مفعّل في نظام الطلبيات.',
                    'resource-exhausted':'حصة Firestore خلصت حالياً. جرّب مرة ثانية بعد تجددها.',
                    'permission-denied':'Google سجّل الدخول، بس صلاحية تعديل التواريخ مش مفعّلة لهالحساب.'
                };
                if (messages[error?.code]) throw Error(messages[error.code]);
                throw error;
            }
        }
    };
}
