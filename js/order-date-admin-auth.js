import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import {getAuth,setPersistence,inMemoryPersistence,signInWithEmailAndPassword,signOut} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import {getFirestore,getDocFromServer,doc} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

const accountIdentifier = 'order-date-adming@ordering-system.invalid';

export function createOrderAdministration(options) {
    const app = initializeApp(options, 'audit-order-date-admin');
    const auth = getAuth(app);
    const db = getFirestore(app);
    async function authorize() {
        if (!auth.currentUser) throw Error('سجل الدخول أولا.');
        const snapshot = await getDocFromServer(doc(db, 'orderDateAdminConfig', 'enabled'));
        const config = snapshot.data();
        if (config?.enabled !== true || config.uid !== auth.currentUser.uid) {
            throw Error('صلاحية إدارة الطلبيات غير مفعلة لهذا الحساب.');
        }
    }
    const logout = () => signOut(auth);
    return {
        db, authorize, logout,
        async login(password) {
            await setPersistence(auth, inMemoryPersistence);
            try {
                await signInWithEmailAndPassword(auth, accountIdentifier, password);
                await authorize();
            } catch (error) {
                await logout();
                throw error;
            }
        }
    };
}
