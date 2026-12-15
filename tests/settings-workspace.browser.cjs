const assert = require('node:assert/strict');
const {test} = require('node:test');
const {chromium} = require('playwright');
const {randomBytes,pbkdf2Sync,createCipheriv}=require('node:crypto');
const {createServer} = require('node:http');
const {readFileSync,mkdirSync} = require('node:fs');
const {resolve,extname} = require('node:path');
const root = resolve(__dirname,'..');
const types = {'.html':'text/html; charset=UTF-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
const fixturePassword='ui-fixture-only';
function encryptFixture(value) {
    const salt=randomBytes(16),iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',pbkdf2Sync(fixturePassword,salt,600000,32,'sha256'),iv);
    const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final(),cipher.getAuthTag()]);
    return JSON.stringify({salt:salt.toString('base64'),iv:iv.toString('base64'),data:data.toString('base64')});
}
const fixtureVault=encryptFixture([['Fixture Contact','123456789']]);
const fixtureForecast=encryptFixture({matrix:[['test']],year:2026});
const mockFirebase = `
    export const db={}, collection=(...x)=>x, doc=(...x)=>x, query=(...x)=>x,
    where=(...x)=>x, orderBy=(...x)=>x, limit=(...x)=>x, startAfter=(...x)=>x, documentId=()=>'id',
    getDocs=async()=>({docs:[],size:0,empty:true,forEach(){}}), getDoc=async()=>({exists:()=>false}),
    onSnapshot=(q,fn)=>{fn?.({docs:[],forEach(){}});return ()=>{}},
    addDoc=()=>{throw Error('Writes prohibited in fixture')}, deleteDoc=addDoc, setDoc=addDoc, updateDoc=addDoc, writeBatch=addDoc;
`;
const mockSession = `
    const fixture = new URLSearchParams(top.location.search).has('fixture');
    export const adminReady = new Promise(resolve=>{
        if (!fixture) return;
        document.documentElement.removeAttribute('data-order-admin-locked');
        document.getElementById('order-admin-auth-shell').hidden = true;
        document.getElementById('order-admin-session-chip').hidden = false;
        resolve({uid:'fixture',canEditDates:false});
    });
    export const authorizeOrderDates = async()=>{throw Error('Writes prohibited in fixture')};
    export const endAdminSession = async()=>document.documentElement.setAttribute('data-order-admin-locked','');
`;
async function serve() {
    const server = createServer((req,res)=>{
        const u = new URL(req.url,'http://localhost');
        const prefix = '/OrderingSystem/';
        const name = u.pathname.startsWith(prefix) ? u.pathname.slice(prefix.length) : '';
        let file = resolve(root, decodeURIComponent(name === 'setting' ? 'setting.html':name));
        if (!name || !file.startsWith(root+'/')) { res.writeHead(404).end(); return; }
        if (name === 'js/firestore-meter.js') {
            res.writeHead(200,{'content-type':types['.js']}).end(mockFirebase + `
export const getDocFromServer=async ref=>{
    if(ref.at(-1)!=='privateDirectoryV1') return getDoc(ref);
    const route=new URLSearchParams(top.location.search).get('directory');
    if(route==='ready')return {exists:()=>true,data:()=>({schema:1,entries:[{name:'Directory fixture',number:'5551234'}]})};
    if(route==='setup')return {exists:()=>false};
    const error=new Error('Permission denied');error.code='permission-denied';throw error;
},getDocsFromServer=getDocs,getDocFromCache=getDoc,getDocsFromCache=getDocs,FieldPath={},arrayUnion=(...x)=>x,runTransaction=addDoc,serverTimestamp=()=>null;
`);
            return;
        }
        if (name === 'js/order-admin-session.js' || name === 'js/firebase.js') {
            res.writeHead(200,{'content-type':types['.js']}).end(name.endsWith('firebase.js')?mockFirebase:mockSession);
            return;
        }
        try {
            let content=readFileSync(file);
            if(name==='pass.html') content=content.toString().replace(/const payload = .*;/,'const payload = '+fixtureVault+';');
            if(name==='forecast-baseline.enc.json') content=fixtureForecast;
            res.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream'}).end(content);
        }
        catch { if(!res.headersSent) res.writeHead(404);res.end(); }
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return {server,url:'http://127.0.0.1:'+server.address().port+'/OrderingSystem/'};
}

test('Settings cards, all tools and locked entry use one responsive workspace',async()=>{
    const {server,url}=await serve();
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined,args:['--no-sandbox','--disable-gpu','--single-process','--disable-software-rasterizer']}).catch(error=>{server.close();throw error;});
    const page=await browser.newPage({viewport:{width:1440,height:1050}});
    await page.route('**/*', route=>route.request().url().startsWith(url) ? route.continue() : route.abort());
    page.setDefaultTimeout(7500);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    try {
        for(const path of ['setting','audit.html?workspace=settings','pass.html?workspace=settings']){
            await page.goto(url+path);
            await page.waitForURL('**/setting*');
            assert.equal(await page.locator('html').getAttribute('data-order-admin-locked'),'');
            assert(await page.getByRole('button',{name:'المتابعة باستخدام Google'}).isVisible());
            assert.equal(await page.locator('html.settings-embedded-view').count(),0,'direct links remain standalone');
            assert.equal(await page.locator('iframe').count(),0);
        }
        async function openGoogle(path='', directory='') {
            await page.goto(url+'setting?fixture&run='+Math.random()+'&directory='+directory+path);
            await page.locator('html[data-settings-google-ready]').waitFor({state:'attached'});
        }
        async function openEncrypted(wrong=false) {
            const input=page.getByLabel('كلمة مرور البيانات المشفرة');
            await input.waitFor();
            if (wrong) {
                await input.fill('wrong');
                await page.locator('#workspaceMasterSubmit').click();
                await page.locator('#workspaceMasterStatus').getByText('كلمة مرور الإدارة غير صحيحة.').waitFor();
                await page.waitForTimeout(750);
            }
            await input.fill(fixturePassword);
            await page.locator('#workspaceMasterSubmit').click();
            await page.locator('html[data-settings-master-open]').waitFor({state:'attached'});
        }
        await openGoogle();
        assert.equal(await page.locator('input[type=password]:visible').count(),0);
        await page.locator('.workspace-tile').first().waitFor();
        assert.equal(await page.locator('.workspace-tile:visible').count(),14);
        assert.equal(await page.locator('.workspace-tile svg').count(),14);
        assert.equal(await page.locator('iframe').count(),0);
        if(process.env.SETTINGS_SHOTS){mkdirSync(process.env.SETTINGS_SHOTS,{recursive:true});await page.screenshot({path:process.env.SETTINGS_SHOTS+'/desktop.png',fullPage:true});}
        await page.getByRole('searchbox',{name:'ابحث عن وظيفة'}).fill('الاصناف');
        assert.deepEqual(await page.locator('.workspace-tile:visible').evaluateAll(els=>els.map(e=>e.dataset.route)),['products','export']);
        await page.getByRole('searchbox',{name:'ابحث عن وظيفة'}).fill('لا_توجد_وظيفة');
        assert(await page.locator('#workspaceNoResults').isVisible());
        await page.getByRole('searchbox',{name:'ابحث عن وظيفة'}).fill('');
        await page.locator('#workspaceMenuButton').click();
        assert(await page.getByRole('dialog',{name:'قائمة الإدارة'}).isVisible());
        assert.equal(await page.locator('#workspaceMenuLinks svg').count(),14);
        if(process.env.SETTINGS_SHOTS)await page.screenshot({path:process.env.SETTINGS_SHOTS+'/menu.png'});
        await page.locator('[data-menu-route="products"]').click();
        assert(await page.locator('#productsPanel').isVisible());
        assert.equal(await page.getByRole('dialog').isVisible(),false);
        assert.equal(await page.locator('#productsPanel details[open]').count(),0);
        await page.locator('#workspaceBack').click();
        const routePanels={products:'productsPanel',pharmacies:'pharmaciesPanel',assignments:'assignmentsPanel',areas:'areasPanel',forecast:'forecastAdminPanel',targets:'supervisorTargetsPanel',bonus:'regularBonusPanel',export:'exportPanel','old-orders':'oldOrdersPanel','old-returns':'oldReturnsPanel'};
        for(const [key,panel] of Object.entries(routePanels)){
            await page.locator('[data-route="'+key+'"]').click();
            if (key==='forecast') await openEncrypted(true);
            await page.locator('#'+panel).waitFor();
            assert(await page.locator('#'+panel).isVisible(), key);
            assert.equal(new URL(page.url()).hash,'#'+key);
            assert.equal(await page.locator('.settings-card.active').count(),1);
            if (key==='forecast') {
                await page.locator('#fcAdminControls').waitFor();
                assert.equal(await page.locator('#fcAdminPassword').count(),0);
            }
            if (key==='pharmacies') {
                assert(await page.locator('#newPharmacyName').isVisible());
                assert.equal(await page.locator('#newPharmacySupervisor').isVisible(),false);
                assert.equal(await page.locator('#newPharmacyArea').count(),0);
                if(process.env.SETTINGS_SHOTS)await page.screenshot({path:process.env.SETTINGS_SHOTS+'/pharmacy-new.png'});
            }
            if (key==='bonus') await page.locator('#bonusSearch').waitFor();
            if (key==='areas'||key==='assignments') await page.locator('#'+panel+' iframe').waitFor();

            await page.locator('#workspaceBack').click();
            assert(await page.locator('#workspaceCatalog').isVisible());
        }
        await page.locator('[data-route="audit"]').click();
        assert.equal(new URL(page.url()).pathname,'/OrderingSystem/setting');
        let inner=page.frameLocator('iframe[title="مركز التدقيق"]');
        await inner.locator('.settings-embedded-audit #auditLoadPanel').waitFor();
        assert(await inner.locator('#date-admin-panel').isVisible(),'date admin retained');
        assert.equal(await inner.locator('.audit-nav-pair').isVisible(),false);
        await page.locator('#workspaceBack').click();
        assert.equal(await page.locator('#workspaceEmbedHost iframe').count(),0);
        await page.locator('[data-route="vault"]').click();
        await page.getByText('Fixture Contact').waitFor();
        assert.equal(await page.locator('input[type=password]:visible').count(),0,'no nested password prompt');
        assert.equal(await page.locator('#workspaceEmbedHost iframe').count(),0,'vault is native to setting');
        await page.goBack();
        assert.equal(await page.getByText('Fixture Contact').count(),0,'leaving vault clears its rendered contents');
        await openGoogle('#areas');
        await page.locator('#areasPanel').waitFor();
        assert(await page.locator('#areasPanel').isVisible());
        assert.equal(await page.locator('input[type=password]:visible').count(),0);
        await openGoogle();
        await page.locator('[data-route=vault]').click();
        await page.getByRole('button',{name:'فتح الدليل القديم مؤقتا'}).waitFor();
        assert.equal(await page.locator('input[type=password]:visible').count(),0);
        await page.getByRole('button',{name:'فتح الدليل القديم مؤقتا'}).click();
        await page.locator('#workspaceMasterForm').waitFor();
        assert.equal(await page.getByText('Fixture Contact').count(),0);
        await openGoogle('#vault','ready');
        await page.getByText('Directory fixture').waitFor();
        assert.equal(await page.locator('input[type=password]:visible').count(),0);
        await openGoogle('#vault','setup');
        await page.getByRole('button',{name:'نقل الدليل لمرة واحدة'}).waitFor();
        assert.equal(await page.locator('input[type=password]:visible').count(),0);
        await openGoogle();
        await page.setViewportSize({width:390,height:844});
        await page.locator('.workspace-tile').first().waitFor();
        assert.equal(await page.locator('.workspace-card-grid').first().evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        await page.getByRole('button',{name:/إدارة الأصناف/}).focus();
        await page.keyboard.press('Enter');
        assert(await page.locator('#productsPanel').isVisible());
        await page.locator('#workspaceBack').click();
        if(process.env.SETTINGS_SHOTS)await page.screenshot({path:process.env.SETTINGS_SHOTS+'/mobile.png',fullPage:true});
        assert.match(await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),/Almarai/);
        await page.evaluate(()=>document.fonts.ready);
        assert.equal(await page.evaluate(()=>document.fonts.check('700 16px Almarai','الأصناف')),true);
        assert.deepEqual(errors,[]);
    } finally { await browser.close(); server.close(); }
});
