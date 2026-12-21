import {isMasterUnlocked,readMasterVault,unlockMaster,lockMaster,renewMaster} from './settings-master-session.js?v=20261215_2';
import {loadTool} from './admin-hub.js?v=20261221_rep_display';

const artwork = {
    box: '<path d="M13 27 36 14l23 13v23L36 64 13 50z"/><path d="m13 27 23 13 23-13M36 40v24M24 21l23 13v10"/>',
    store: '<path d="M17 32v28h38V32M13 32l7-14h32l7 14"/><path d="M13 32a8 8 0 0 0 15 3 8 8 0 0 0 16 0 8 8 0 0 0 15-3M29 60V45h14v15M36 21v11"/>',
    people: '<circle cx="32" cy="26" r="9"/><path d="M15 53a17 17 0 0 1 34 0v4H15zM48 19a8 8 0 1 1 0 16m5 5a12 12 0 0 1 10 13h-8"/>',
    map: '<path d="m11 30 14-7 21 8 15-7v32l-15 7-21-8-14 7zM25 25v30M46 48v13"/><path d="M53 25c0 9-13 22-13 22S27 34 27 25a13 13 0 0 1 26 0Z"/><circle cx="40" cy="25" r="4"/>',
    forecast: '<path d="M15 19v40h44M21 48l12-12 9 7 17-21m-10 0h10v10M24 53v5m11-11v11m12-8v8"/>',
    target: '<circle cx="34" cy="39" r="23"/><circle cx="34" cy="39" r="15"/><circle cx="34" cy="39" r="6"/><path d="m34 39 22-22m0 0v-8m0 8h8"/>',
    bonus: '<rect x="14" y="34" width="44" height="27" rx="4"/><path d="M11 26h50v10H11zM36 26v35M36 26c-13 1-19-3-17-9s14-2 17 9Zm0 0c13 1 19-3 17-9s-14-2-17 9Z"/>',
    reports: '<path d="M17 13h28l10 10v38H17zM45 13v12h10M24 53h25m-21-5v-9m8 9V31m8 17V35"/>',
    audit: '<path d="M32 13 51 21v16c0 12-9 19-19 24-10-5-19-12-19-24V21z"/><path d="m23 37 7 7 12-15"/><circle cx="51" cy="48" r="9"/><path d="m57 55 8 8"/>',
    vault: '<rect x="13" y="34" width="46" height="28" rx="6"/><path d="M23 34V25a13 13 0 0 1 26 0v9"/><circle cx="36" cy="45" r="4"/><path d="M36 49v6"/>',
    export: '<path d="M17 16h26l12 12v16M43 16v13h12M17 16v44h15M46 37v21m-8-8 8 8 8-8"/>',
    archive: '<path d="M14 17h44v13H14zM18 30h36v29H18zM29 42h14"/><path d="m27 12 8-5 10 5"/>',
    returns: '<path d="M18 41v14l20 11 20-11V34L38 23l-11 6M38 47v19m0-19 20-13"/><path d="m16 17-8 8 8 8M8 25h12a11 11 0 0 1 11 11"/>',
    pulse: '<rect x="12" y="14" width="48" height="44" rx="6"/><path d="M17 39h10l6-14 7 22 5-12h10M28 64h16"/>',
};
const groups = [
    {label:'البيانات الأساسية', note:'الأصناف والعملاء والتوزيع', tone:'teal', tools:[
        ['products','إدارة الأصناف','تحديث الأصناف والأسعار ومراجعة ملفات Excel.','box','productsPanel'],
        ['pharmacies','إدارة الصيدليات','إضافة الصيدليات وتحديثها ومعالجة التكرار.','store','pharmaciesPanel'],
        ['assignments','توزيع المشرفين','ربط المندوبين بالمشرفين وتعديل التوزيع.','people','assignmentsPanel'],
        ['areas','تدقيق المناطق','مراجعة مناطق الصيدليات والكشوف المرتبطة فيها.','map','areasPanel'],
    ]},
    {label:'التخطيط والأداء', note:'تابع التوقعات والأهداف والحوافز', tone:'blue', tools:[
        ['forecast','توقعات المبيعات','إدارة التوقعات ومراجعتها حسب الفترة.','forecast','forecastAdminPanel'],
        ['targets','تارجت المشرفين','إدخال الأهداف الشهرية ومراجعتها.','target','supervisorTargetsPanel'],
        ['bonus','البونص المنتظم','تحديد شرائح البونص واستيراد إعداداتها.','bonus','regularBonusPanel'],
        ['reports','التقارير','فتح تقارير الطلبيات والمتابعة.','reports',null,'reports.html'],
    ]},
    {label:'التدقيق والأرشيف', note:'راجع الحركات وأدر الملفات التاريخية', tone:'amber', tools:[
        ['audit','مركز التدقيق','بحث في سجل الحركات ومراجعة تواريخ الطلبيات.','audit',null,'audit.html'],
        ['export','تصدير البيانات','تنزيل ملفات الأصناف والصيدليات والمندوبين.','export','exportPanel'],
        ['old-orders','الطلبيات السابقة','معاينة ورفع الطلبيات التاريخية من Excel.','archive','oldOrdersPanel'],
        ['old-returns','المرتجعات السابقة','معاينة ورفع المرتجعات التاريخية.','returns','oldReturnsPanel'],
    ]},
    {label:'أدوات الأدمن', note:'وصول خاص ومتابعة تشغيل النظام', tone:'plum', tools:[
        ['vault','الدليل السري','عرض الأسماء والأرقام ونسخها.','vault','workspaceVaultPanel'],
        ['diagnostics','تشخيص القراءات','مراجعة قراءات Firestore واستهلاكها.','pulse',null,'read-diagnostics.html'],
    ]},
];
const $ = id => document.getElementById(id);
const catalog = $('workspaceCatalog'), hero = $('workspaceHero'), toolBar = $('workspaceToolBar');
const search = $('workspaceSearch'), back = $('workspaceBack'), title = $('workspaceToolTitle');
const embeddedPanel = $('workspaceEmbeddedPanel'), frameHost = $('workspaceEmbedHost');
const embedStatus = $('workspaceEmbedStatus'), retry = $('workspaceEmbedRetry');
const menu=$('workspaceMenu'), menuButton=$('workspaceMenuButton'), menuLinks=$('workspaceMenuLinks');
const unlockForm=$('workspaceMasterForm'), passwordField=$('workspaceMasterPassword'), unlockStatus=$('workspaceMasterStatus'), unlockButton=$('workspaceMasterSubmit');
const protectedPanel=$('workspaceProtectedPanel');
const protectedTools=new Set(['forecast']);
const vaultAction=$('workspaceVaultAction'), protectionNote=$('workspaceProtectionNote');
let vaultMode='', vaultGeneration=0, googleDirectory=null;
document.documentElement.setAttribute('data-settings-google-ready','');
const vaultContent=$('workspaceVaultContent'), vaultStatus=$('workspaceVaultStatus');
const tools = new Map();
let active = '', timeout, previous = '', resetForecast;
const routeFrames = new Set(['audit']);
const knownLegacy = {pass:'vault', settings:'', regularBonus:'bonus'};
const icon = key => '<svg viewBox="0 0 72 72" fill="none" aria-hidden="true"><circle class="scene-halo" cx="37" cy="36" r="27"/><path class="scene-detail" d="M7 15h8m-4-4v8m46 38h8m-4-4v8"/>' + artwork[key] + '</svg>';

function make(tag, className, text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}
for (const group of groups) {
    const section = make('section','workspace-group');
    section.dataset.tone = group.tone;
    const heading = make('div','workspace-group-heading');
    const h = make('h3','',group.label);
    h.id = 'workspace-group-' + group.tone;
    section.setAttribute('aria-labelledby', h.id);
    heading.append(h, make('span','',group.note));
    const grid = make('div','workspace-card-grid');
    const menuGroup=make('section','workspace-menu-group');
    menuGroup.dataset.tone=group.tone;
    menuGroup.append(make('h3','',group.label));
    for (const [key, label, description, art, panel, url] of group.tools) {
        const external = Boolean(url && !routeFrames.has(key));
        const card = make(external ? 'a' : 'button', 'workspace-tile');
        card.dataset.route = key;
        if (external) card.href = url;
        else {
            card.type = 'button';
            card.setAttribute('aria-controls', panel || embeddedPanel.id);
            card.addEventListener('click', () => navigate(key));
        }
        const scene = make('span','workspace-tile-art');
        scene.innerHTML = icon(art); // Repository-owned SVG paths only.
        const copy = make('span','workspace-tile-copy');
        copy.append(make('strong','',label), make('span','',description));
        const arrow = make('span','workspace-tile-arrow', external ? '↖' : '←');
        arrow.setAttribute('aria-hidden','true');
        card.append(scene, copy, arrow);
        const menuItem = make(external?'a':'button','workspace-menu-item');
        const menuIcon=make('span','workspace-menu-art'); menuIcon.innerHTML=icon(art);
        const menuName=make('span','workspace-menu-label',label);
        const menuArrow=make('span','workspace-menu-arrow',external?'↖':'←'); menuArrow.setAttribute('aria-hidden','true');
        menuItem.append(menuIcon,menuName,menuArrow);

        if (external) menuItem.href=url;
        else {
            menuItem.type='button';
            menuItem.dataset.menuRoute=key;
            menuItem.addEventListener('click',()=>{ menu.close(); navigate(key); });
        }
        menuGroup.append(menuItem);
        grid.append(card);
        tools.set(key,{key,label,description,panel,url,external,card,section});
    }
    section.append(heading,grid);
    menuLinks.append(menuGroup);
    $('workspaceGroups').append(section);
}

const normalize = input => input.normalize('NFKC').toLocaleLowerCase('ar').replace(/[إأآٱ]/g,'ا').replace(/[\u064b-\u065f\u0640]/g,'').trim();
search.addEventListener('input', () => {
    const parts = normalize(search.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const tool of tools.values()) {
        const text = normalize([tool.label,tool.description,tool.key,tool.section.querySelector('h3').textContent].join(' '));
        tool.card.hidden = !parts.every(part => text.includes(part));
        if (!tool.card.hidden) count++;
    }
    for (const section of $('workspaceGroups').children) section.hidden = !section.querySelector('.workspace-tile:not([hidden])');
    $('workspaceNoResults').hidden = count !== 0;
});

function clearFrame() {
    clearTimeout(timeout);
    frameHost.replaceChildren();
    retry.hidden = true;
    embedStatus.hidden = true;
}

function openFrame(tool) {
    const frame = make('iframe','workspace-tool-frame');
    const url = new URL(tool.url,location.href);
    if (url.origin !== location.origin) throw new Error('Unexpected tool origin');
    url.searchParams.set('workspace','settings');

    frame.title = tool.label;
    embedStatus.textContent = 'جاري فتح الأداة…';
    embedStatus.hidden = false;
    frame.addEventListener('load', () => {
        clearTimeout(timeout);
        if (active !== tool.key || !frame.isConnected) return;
        try { embedStatus.hidden = frame.contentDocument.documentElement.classList.contains('settings-embedded-audit'); }
        catch (_) { embedStatus.hidden = false; }
        if (!embedStatus.hidden) { embedStatus.textContent = 'تعذر عرض أداة التدقيق.'; retry.hidden = false; }
    });
    frame.src = url.href;
    frameHost.append(frame);
    timeout = setTimeout(() => {
        if (active === tool.key) { embedStatus.textContent = 'التحميل عم ياخد وقت.'; retry.hidden = false; }
    }, 10000);
}

function showVaultUnlock(mode) {
    vaultMode=mode;
    wipePassword();
    protectionNote.textContent=mode==='migrate'
        ? 'أدخل كلمة السر القديمة لمرة واحدة لنقل الدليل. بعد النقل بيفتح بحساب Google فقط.'
        : 'الدليل القديم بعده مشفّر. هيدا فتح مؤقت لحد ما يتفعّل النقل.';
    unlockButton.textContent=mode==='migrate' ? 'نقل الدليل لمرة واحدة' : 'فتح الدليل القديم';
    $('workspaceVaultPanel').classList.remove('active');
    protectedPanel.classList.add('active');
    passwordField.focus();
}

async function openVault() {
    const request=++vaultGeneration;
    const visible=()=>active==='vault'&&request===vaultGeneration&&document.documentElement.hasAttribute('data-settings-google-ready');
    vaultAction.hidden=true;
    vaultStatus.textContent='جاري فتح الدليل…';
    try {
        if (googleDirectory) { drawDirectory(googleDirectory); return; }
        const {readDirectoryForGoogleAdmin}=await import('./settings-private-directory.js?v=20261215_1');
        const entries=await readDirectoryForGoogleAdmin();
        if(!visible())return;
        if(entries){googleDirectory=entries;drawDirectory(entries);return;}
        vaultStatus.textContent='الدليل الحالي بعده مشفّر. انقله لمرة واحدة حتى يفتح بحساب Google من دون كلمة سر.';
        vaultAction.textContent='نقل الدليل لمرة واحدة';
        vaultAction.onclick=()=>showVaultUnlock('migrate');
        vaultAction.hidden=false;
    } catch(error){
        if(!visible())return;
        if (/permission-denied/.test(error?.code||'')) {
            if(isMasterUnlocked()) {
                try {
                    const entries=await readMasterVault();
                    if(visible()&&isMasterUnlocked()){drawDirectory(entries);return;}
                } catch (_) { if(!visible())return; }
            }
            vaultStatus.textContent='الدليل بحاجة تفعيل التخزين الخاص قبل ما يفتح بحساب Google وحده.';
            vaultAction.textContent='فتح الدليل القديم مؤقتا';
            vaultAction.onclick=()=>showVaultUnlock('legacy');
            vaultAction.hidden=false;
        } else vaultStatus.textContent='تعذر فتح الدليل. جرّب تحدّث الصفحة.';
    }
}
function drawDirectory(rows) {
    const entries=rows.filter(row=>Array.isArray(row)&&row.length===2&&row.every(value=>typeof value==='string'));
    vaultAction.hidden=true;
        const input=make('input','workspace-vault-search');
        input.type='search'; input.placeholder='ابحث بالاسم أو الرقم'; input.setAttribute('aria-label','ابحث بالاسم أو الرقم');
        const list=make('div','workspace-vault-grid');
        const draw=()=>{
            const term=normalize(input.value);
            const visible=entries.filter(row=>row.some(value=>normalize(value).includes(term)));
            list.replaceChildren(...visible.map(([name,number])=>{
                const item=make('article','workspace-vault-item');
                const heading=make('h3','',name); heading.dir='auto';
                const value=make('span','',number); value.dir='ltr';
                const copy=make('button','','نسخ الرقم'); copy.type='button';
                copy.setAttribute('aria-label','نسخ رقم '+name);
                copy.addEventListener('click',async()=>{
                    if(active!=='vault'||!document.documentElement.hasAttribute('data-settings-google-ready'))return;
                    try { await navigator.clipboard.writeText(number); vaultStatus.textContent='تم نسخ الرقم.'; }
                    catch (_) { vaultStatus.textContent='تعذر النسخ التلقائي. فيك تنسخ الرقم مباشرة.'; }
                });
                item.append(heading,value,copy);return item;
            }));
            vaultStatus.textContent=visible.length ? visible.length+' نتيجة' : 'ما في نتائج مطابقة.';
        };
        input.addEventListener('input',draw);
        vaultContent.replaceChildren(input,list);
        draw();
}
async function lazyTool(tool) {
    if (tool.key==='vault') return openVault();

    if (['assignments','areas'].includes(tool.key)) return loadTool(tool.key);
    if (!['forecast','bonus'].includes(tool.key)) return;
    const panel = $(tool.panel);
    if (panel.dataset.workspaceLoading) return;
    panel.dataset.workspaceLoading = 'true';
    if (!panel.hasChildNodes() || panel.dataset.workspaceError) {
        delete panel.dataset.workspaceError;
        panel.textContent = 'جاري تحميل الأداة…';
    }
    try {
        if (tool.key === 'forecast') {
            const {mount,resetForecast:reset} = await import('./forecast-admin.js?v=20261221_rep_display');
            resetForecast=reset;
            if (isMasterUnlocked()) await mount({masterMode:true});
        } else await import('./regular-bonus-admin.js?v=20261221_reads2');
    } catch (error) {
        panel.dataset.workspaceError = 'true';
        panel.textContent = 'تعذر تحميل الأداة. حدّث الصفحة وحاول مرة ثانية.';
        console.error('Settings tool failed to load',tool.key,error);
    } finally { delete panel.dataset.workspaceLoading; }
}

function render(key, focus = false, force = false) {
    const candidate = tools.get(key);
    const tool = candidate && !candidate.external ? candidate : null;
    const next = tool?.key || '';
    if (!force && next === active && (!next || document.body.dataset.settingsTool)) return;
    if (active) previous = active;
    active = next;
    document.body.dataset.settingsTool = active;
    clearFrame();
    vaultGeneration++;
    vaultMode='';
    vaultAction.hidden=true;
    vaultContent.replaceChildren();
    vaultStatus.textContent='';
    menuLinks.querySelectorAll('[data-menu-route]').forEach(item=>item.setAttribute('aria-current',item.dataset.menuRoute===active?'page':'false'));
    document.querySelectorAll('.settings-card.active').forEach(panel => panel.classList.remove('active'));
    hero.hidden = Boolean(tool);
    catalog.hidden = Boolean(tool);
    toolBar.hidden = !tool;
    if (!tool) {
        if (focus) (tools.get(previous)?.card.hidden === false ? tools.get(previous).card : $('workspaceCatalogTitle')).focus();
        return;
    }
    title.textContent = tool.label;
    if (protectedTools.has(tool.key) && !isMasterUnlocked()) {
        wipePassword();
        protectionNote.textContent='إدارة التوقعات فيها ملف مرجعي مشفّر بكلمة السر الحالية.';
        unlockButton.textContent='فتح الأداة';
        protectedPanel.classList.add('active');
    } else if (routeFrames.has(tool.key)) {
        embeddedPanel.classList.add('active');
        openFrame(tool);
    } else {
        $(tool.panel).classList.add('active');
        void lazyTool(tool);
    }
    if (!protectedPanel.classList.contains('active')) {
        window.dispatchEvent(new CustomEvent('settings:opened',{detail:{key:active}}));
    }
    if (focus) { window.scrollTo(0,0); title.focus({preventScroll:true}); }
}

function locationKey() {
    try { const hash = decodeURIComponent(location.hash.slice(1)); return Object.hasOwn(knownLegacy,hash) ? knownLegacy[hash] : hash; }
    catch (_) { return ''; }
}
function navigate(key) {
    if (key === active) return;
    const url = new URL(location.href);
    url.hash = key;
    history.pushState(null,'',url);
    render(key,true);
}
back.addEventListener('click', () => navigate(''));
retry.addEventListener('click',()=>{if(active==='audit'){clearFrame();openFrame(tools.get('audit'));}});
menuButton.addEventListener('click',()=>menu.showModal());
$('workspaceMenuHome').addEventListener('click',()=>{menu.close();navigate('');});
function wipePassword(){passwordField.value='';unlockStatus.textContent='';}
unlockForm.addEventListener('submit',async event=>{
    event.preventDefault();
    if ((!protectedTools.has(active)&&!(active==='vault'&&vaultMode))||!passwordField.value||unlockButton.disabled) return;
    const value=passwordField.value,target=active,mode=vaultMode;
    passwordField.value='';
    unlockButton.disabled=true;
    unlockStatus.textContent='جاري التحقق…';
    try {
        await unlockMaster(value);
        if(target==='vault'&&mode==='migrate'){
            const {transferLegacyDirectory}=await import('./settings-private-directory.js?v=20261215_1');
            const saved = await transferLegacyDirectory(await readMasterVault());
            if(document.documentElement.hasAttribute('data-settings-google-ready'))googleDirectory=saved;
        }
        if(active===target)render(active,true,true);
    }
    catch(error){unlockStatus.textContent=error.message;passwordField.focus();}
    finally{unlockButton.disabled=false;}
});
for(const event of ['pointerdown','keydown'])window.addEventListener(event,renewMaster,{passive:true});
window.addEventListener('settings:activity',renewMaster);
window.addEventListener('settings:locked',()=>{
    resetForecast?.();
    vaultContent.replaceChildren();
    if ((active==='vault'||protectedTools.has(active))&&document.documentElement.hasAttribute('data-settings-google-ready')) render(active,false,true);
});
window.addEventListener('pageshow',event=>{if(event.persisted&&isMasterUnlocked())lockMaster();});
$('workspaceMenuClose').addEventListener('click',()=>menu.close());
menu.addEventListener('click',event=>{if(event.target===menu){const r=menu.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)menu.close();}});

window.addEventListener('hashchange', () => render(locationKey(),true));
window.addEventListener('popstate', () => render(locationKey(),true));
document.querySelectorAll('a[href="#areas"]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault();
    navigate('areas');
}));
render(locationKey());
// Fail closed immediately when the parent authentication module locks the session.
new MutationObserver(() => {
    if (document.documentElement.hasAttribute('data-order-admin-locked')) {
        document.documentElement.removeAttribute('data-settings-google-ready');
        clearFrame();
        vaultGeneration++;
        vaultContent.replaceChildren();
        googleDirectory=null;
        lockMaster();
    }
}).observe(document.documentElement,{attributes:true,attributeFilter:['data-order-admin-locked']});
