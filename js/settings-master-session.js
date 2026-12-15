let material = null, deadline = 0, lastAttempt = 0, timer, encryptedVault;
let resolveFirst;
export const settingsUnlocked = new Promise(resolve => { resolveFirst = resolve; });
const TTL = 5*60*1000;
export const isMasterUnlocked = () => Boolean(material && Date.now() < deadline);
const decode = value => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));

async function loadVault() {
    if (encryptedVault) return encryptedVault;
    const result = await fetch(new URL('../pass.html',import.meta.url),{cache:'no-store'});
    if (!result.ok) throw new Error('تعذر تحميل ملف التحقق. جرّب مرة ثانية.');
    const match = (await result.text()).match(/const payload = (.*);/);
    if (!match) throw new Error('تعذر قراءة ملف التحقق.');
    encryptedVault = JSON.parse(match[1]);
    return encryptedVault;
}
async function decrypt(data, base) {
    const key = await crypto.subtle.deriveKey({name:'PBKDF2',salt:decode(data.salt),iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['decrypt']);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(data.iv)},key,decode(data.data))));
}
export function renewMaster() {
    if (!isMasterUnlocked()) return;
    deadline = Date.now() + TTL;
    clearTimeout(timer);
    timer = setTimeout(lockMaster,TTL);
}
export async function unlockMaster(value) {
    if (Date.now()-lastAttempt < 700) throw Error('جرّب مرة ثانية بعد لحظة.');
    lastAttempt=Date.now();
    const payload = await loadVault();
    const encoded = new TextEncoder().encode(value);
    let base;
    try { base=await crypto.subtle.importKey('raw',encoded,'PBKDF2',false,['deriveKey']); }
    finally { encoded.fill(0); }
    try { await decrypt(payload,base); }
    catch { throw Error('كلمة مرور الإدارة غير صحيحة.'); }
    if (document.documentElement.hasAttribute('data-order-admin-locked')) throw Error('جلسة Google انتهت.');
    material = base;
    deadline = Date.now()+TTL;
    document.documentElement.setAttribute('data-settings-master-open','');
    renewMaster();
    resolveFirst();
}
export function lockMaster() {
    if (!material) return;
    material = null;
    deadline = 0;
    clearTimeout(timer);
    document.documentElement.removeAttribute('data-settings-master-open');
    window.dispatchEvent(new Event('settings:locked'));
}
export async function decryptWithMaster(data) {
    const base = material;
    if (!isMasterUnlocked()) throw Error('جلسة الإدارة مقفلة. افتح الإعدادات من جديد.');
    const result = await decrypt(data,base);
    if (!isMasterUnlocked() || material !== base) throw Error('جلسة الإدارة انتهت.');
    return result;
}
export async function readMasterVault() { return decryptWithMaster(await loadVault()); }
