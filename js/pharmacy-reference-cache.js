import {db,collection,doc} from './firebase.js';
import {getDocFromServer,getDocsFromServer,getDocsFromCache} from './firestore-meter.js?v=20261006_reads1';
import {createPharmacyReferenceCache} from './pharmacy-reference-core.mjs?v=20261221_shared1';

const ref=collection(db,'pharmacies');
let storage;
try{storage=window.localStorage;}catch{}
const cache=createPharmacyReferenceCache({
    storage,
    local:()=>getDocsFromCache(ref),
    server:()=>getDocsFromServer(ref),
    readRevision:async()=>{
        const snapshot=await getDocFromServer(doc(db,'system_settings','settings_local_revisions_v1'));
        return snapshot.exists()?String(snapshot.data()?.pharmacies??'initial'):'initial';
    },
    lock:action=>globalThis.navigator?.locks?.request
        ? navigator.locks.request('OrderingSystem.pharmacyReference.v1',action)
        : action()
});
export const readSharedPharmacies=options=>cache.get(options);
export const invalidateSharedPharmacies=()=>cache.invalidate();
export const isVerifiedPharmacySnapshot=snapshot=>cache.isVerified(snapshot);
