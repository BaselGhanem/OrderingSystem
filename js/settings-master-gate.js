import {isMasterUnlocked,lockMaster,renewMaster,unlockMaster} from './settings-master-session.js?v=20261215_2';

const $ = id => document.getElementById(id);
const form=$('workspaceMasterForm'), field=$('workspaceMasterPassword'), state=$('workspaceMasterStatus');
const submit=$('workspaceMasterSubmit');
form.addEventListener('submit', async event=>{
    event.preventDefault();
    if (submit.disabled || !field.value) return;
    const value=field.value;
    field.value='';
    submit.disabled=true;
    state.textContent='جاري التحقق…';
    try { await unlockMaster(value); state.textContent=''; }
    catch(error) { state.textContent=error.message; field.focus(); }
    finally { submit.disabled=false; }
});
$('workspaceLock').addEventListener('click',lockMaster);
for(const name of ['pointerdown','keydown']) window.addEventListener(name,renewMaster,{passive:true});
window.addEventListener('settings:activity',renewMaster);
window.addEventListener('settings:locked',()=>{
    $('workspaceEmbedHost').replaceChildren();
    $('workspaceVaultContent').replaceChildren();
    location.reload();
});
window.addEventListener('pageshow',event=>{
    if(event.persisted && isMasterUnlocked()) lockMaster();
});
new MutationObserver(()=>{
    if (document.documentElement.hasAttribute('data-order-admin-locked')) lockMaster();
}).observe(document.documentElement,{attributes:true,attributeFilter:['data-order-admin-locked']});
field.focus();
