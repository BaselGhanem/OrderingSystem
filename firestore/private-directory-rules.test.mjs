import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,serverTimestamp,setDoc,updateDoc,deleteDoc} from 'firebase/firestore';

const baseline=readFileSync(new URL('./order-date-admin.candidate.rules',import.meta.url),'utf8');
const rule=readFileSync(new URL('./private-directory-rule.snippet',import.meta.url),'utf8');
const rules=baseline.replace('match /orders/{id}',rule+'\nmatch /orders/{id}');
const env=await initializeTestEnvironment({projectId:'demo-ordering-private-directory',firestore:{rules}});
try {
    await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'orderDateAdminConfig','enabled'),{uid:'approved',enabled:true}));
    const provider={firebase:{sign_in_provider:'google.com'},email_verified:true};
    const admin=env.authenticatedContext('approved',provider).firestore();
    const other=env.authenticatedContext('other',provider).firestore();
    const unverified=env.authenticatedContext('approved',{...provider,email_verified:false}).firestore();
    const wrongProvider=env.authenticatedContext('approved',{...provider,firebase:{sign_in_provider:'password'}}).firestore();
    const nobody=env.unauthenticatedContext().firestore();
    const path=db=>doc(db,'orderDateAdminConfig','privateDirectoryV1');
    const create=(db,createdBy)=>setDoc(path(db),{schema:1,createdBy,createdAt:serverTimestamp(),entries:[{name:'Fixture contact',number:'5551234'}]});
    for(const db of [other,unverified,wrongProvider,nobody]){
        await assertFails(getDoc(path(db)));
        await assertFails(create(db,'approved'));
    }
    await assertSucceeds(getDoc(path(admin)));
    await assertFails(create(admin,'other'));
    await assertSucceeds(create(admin,'approved'));
    await assertSucceeds(getDoc(path(admin)));
    await assertFails(getDocs(collection(admin,'orderDateAdminConfig')));
    await assertFails(updateDoc(path(admin),{entries:[]}));
    await assertFails(deleteDoc(path(admin)));
    await assertFails(getDoc(path(nobody)));
    await assertFails(getDoc(path(other)));
    console.log('17 Firestore private-directory permission assertions passed.');
} finally { await env.cleanup(); }
