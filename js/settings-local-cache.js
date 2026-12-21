import {readSharedPharmacies,invalidateSharedPharmacies} from './pharmacy-reference-cache.js?v=20261221_shared1';
import {db,collection,doc,setDoc} from './firebase.js';
import {getDocFromServer,getDocFromCache,getDocsFromServer,getDocsFromCache} from './firestore-meter.js?v=20261006_reads1';
import {createSettingsLocalCache} from './settings-local-cache-core.mjs?v=20261221_reads2';

const shared=Symbol.for('OrderingSystem.settingsLocalCache.v1');
const reference=()=>doc(db,'system_settings','settings_local_revisions_v1');
const collections=new Set(['products','pharmacies','reps']);
let initialization=null,timer=null;
const publishing=new Set();
const parentApi=()=>{
    try{
        return window.parent!==window ? window.parent[shared] : null;
    }catch{return null;}
};
export function initializeSettingsCache(uid){
    if(!uid||initialization)return;
    let storage;try{storage=window.localStorage;}catch{}
    const c=createSettingsLocalCache({
        storage,scope:uid,
        readVersions:async()=>{const snap=await getDocFromServer(reference());return snap.exists()?snap.data():{};},
        publishVersions:value=>setDoc(reference(),value,{merge:true}),
        onChange:groups=>window.dispatchEvent(new CustomEvent('settings:dataChanged',{detail:{groups}}))
    });
    initialization=c;
    window[shared]={readCollection:readSettingCollection,readDocument:readSettingDocument,mark:markSettingDatasetsChanged};
    const checkIfActive=()=>{
        if(document.hidden||!document.body.dataset.settingsTool)return;
        if(document.documentElement.hasAttribute('data-order-admin-locked'))return;
        if(['products','pharmacies','assignments','areas','bonus','targets'].includes(document.body.dataset.settingsTool))void c.check();
    };
    window.addEventListener('focus',checkIfActive);
    window.addEventListener('online',checkIfActive);
    document.addEventListener('visibilitychange',checkIfActive);
    setInterval(checkIfActive,60000);
}
export async function readSettingCollection(key,{force=false}={}){
    if(!collections.has(key))throw new Error('Not a settings reference collection');
    const parent=parentApi();
    if(parent)return parent.readCollection(key,{force});
    if(key==='pharmacies')return readSharedPharmacies({force});
    const ref=collection(db,key);
    if(!initialization)return getDocsFromServer(ref);
    return initialization.read({key,group:key,force,local:()=>getDocsFromCache(ref),server:()=>getDocsFromServer(ref),size:s=>s.size??s.docs.length});
}
export async function readSettingDocument(group,path,{force=false}={}){
    const parent=parentApi();
    if(parent)return parent.readDocument(group,path,{force});
    const allowed=group==='assignments'&&path==='system_settings/rep_supervisor_assignments'
        || group==='bonus'&&path==='settings/regularBonus'
        || group==='targets'&&/^system_settings\/supervisor_targets_20\d\d-(0[1-9]|1[0-2])$/.test(path);
    if(!allowed)throw new Error('Not a settings reference document');
    const ref=doc(db,...path.split('/'));
    if(!initialization)return getDocFromServer(ref);
    return initialization.read({key:path,group,force,local:()=>getDocFromCache(ref),server:()=>getDocFromServer(ref),size:s=>Number(s.exists())});
}
export function markSettingDatasetsChanged(...groups){
    const parent=parentApi();
    if(parent){parent.mark(...groups);return;}
    if(groups.includes('pharmacies'))invalidateSharedPharmacies();
    if(!initialization)return;
    initialization.invalidate(groups);
    for(const group of groups)publishing.add(group);
    clearTimeout(timer);
    timer=setTimeout(()=>{
        const keys=[...publishing];publishing.clear();
        void initialization.announce(keys);
    },350);
}
