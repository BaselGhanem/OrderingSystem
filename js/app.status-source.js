
function extraItemCount(order = {}) {
    return (Array.isArray(order.items) ? order.items : []).filter(item => String(item.note ?? ``).trim() !== ``).length;
}
function extraBadge(order = {}) {
    const count = extraItemCount(order);
    return count ? `<span class="extra-order-badge" title="توجد ملاحظات على مستوى الصنف"><b dir="ltr">Extra</b><small>${count === 1 ? `صنف واحد` : count === 2 ? `صنفان` : `${count} أصناف`}</small></span>` : ``;
}
function matchesExtraFilter(order, id) {
    const value = document.getElementById(id)?.value || ``;
    return !value || (value === `extra` ? extraItemCount(order) > 0 : extraItemCount(order) === 0);
}
function bindExtraNoteMarker(row, noteSelector, nameCell) {
    const note = row.querySelector(noteSelector);
    if (!note || !nameCell) return;
    const update = () => {
        const hasNote = String(note.value ?? ``).trim() !== ``;
        row.classList.toggle(`extra-item-row`, hasNote);
        nameCell.querySelectorAll(`.extra-order-badge`).forEach(badge => badge.remove());
        if (hasNote) nameCell.insertAdjacentHTML(`beforeend`, extraBadge({ items: [{ note: note.value }] }));
    };
    note.addEventListener(`input`, update);
    update();
}
import { ensureForecastBeforeOrder } from './forecast-store.js?v=20261102_monthly_append_v2';
import { loadBonusConfiguration, attachBonusRow } from './regular-bonus.js?v=20261001_bonus1';
import { db, collection, getDocs, query, where, addDoc, doc, updateDoc, getDoc, setDoc, onSnapshot } from './firebase.js';

// ==========================================
// 🚀 1. نظام الإشعارات (Toasts)
// ==========================================
window.showToast = function(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    let icon = 'ph-info';
    if (type === 'success') icon = 'ph-check-circle';
    if (type === 'error') icon = 'ph-warning-circle';
    if (type === 'warning') icon = 'ph-warning';
    
    toast.innerHTML = `<i class="ph ${icon}" style="font-size: 1.4rem;"></i> <span>${message}</span>`;
    container.appendChild(toast);
    
    requestAnimationFrame(() => {
        toast.style.transform = 'translateX(0)';
        toast.style.opacity = '1';
    });

    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.3s forwards';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
};

// ==========================================
// 📡 2. نظام الاتصال (Offline / Online Indicator)
// ==========================================
function updateOnlineStatus() {
    const banner = document.getElementById('offline-banner');
    if (!banner) return;
    if (!navigator.onLine) {
        banner.classList.add('active');
    } else {
        banner.classList.remove('active');
        if (banner.classList.contains('was-offline')) {
            showToast("عاد الاتصال بالإنترنت، النظام يعمل بكفاءة.", "success");
            banner.classList.remove('was-offline');
        }
    }
}
window.addEventListener('online', () => { 
    const banner = document.getElementById('offline-banner');
    if(banner) banner.classList.add('was-offline');
    updateOnlineStatus(); 
});
window.addEventListener('offline', updateOnlineStatus);
updateOnlineStatus();

// ==========================================
// 💾 3. الحفظ التلقائي للمسودة (Auto-save Draft)
// ==========================================
function autoSaveDraft() {
    if (!currentRepId || !currentPharmacyName) return;
    const items = [];
    document.querySelectorAll('#orderBody tr').forEach(r => {
        const s = r.querySelector('.product-input');
        if (s && s.value.trim() !== "") {
            items.push(createProductItemFromRow(r));
        }
    });
    const note = document.getElementById('orderNoteInput')?.value || "";
    const key = `draft_${currentRepId}_${currentPharmacyName}`;
    const status = getEl(`orderDraftStatus`);
    const hasDraft = items.length > 0 || note.trim() !== ``;
    let message = ``;
    try {
        if (hasDraft) localStorage.setItem(key, JSON.stringify({ items, note }));
        else localStorage.removeItem(key);
        if (hasDraft) message = `المسودة محفوظة على هذا الجهاز`;
    } catch {
        message = `تعذر حفظ المسودة على هذا الجهاز`;
    }
    if (status && status.textContent !== message) status.textContent = message;
}

function clearDraft() {
    if (currentRepId && currentPharmacyName) {
        localStorage.removeItem(`draft_${currentRepId}_${currentPharmacyName}`);
    }
}

// ==========================================
// ⚙️ 4. التهيئة الأساسية والمتغيرات
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    if (!localStorage.getItem('notesFeatureSeen')) {
        const featureModal = document.getElementById('featureUpdateModal');
        const closeFeatureBtn = document.getElementById('closeFeatureUpdateBtn');
        
        if(featureModal && closeFeatureBtn) {
            featureModal.style.display = 'flex';
            closeFeatureBtn.addEventListener('click', () => {
                featureModal.style.display = 'none';
                localStorage.setItem('notesFeatureSeen', 'true');
            });
        }
    }
});

window.addEventListener('DOMContentLoaded', () => {
    if (APP_PAGE === 'login') normalizeLoginUrlAfterSwitch();
    const legacyPass = localStorage.getItem('adminPassword');
    if (legacyPass) localStorage.removeItem('adminPassword');

    const adminSession = getAdminSession();
    if (adminSession) {
        const rememberBox = getEl('rememberAdmin') || getEl('rememberMe');
        if (rememberBox) rememberBox.checked = !!adminSession.remember;
    }

    const printBtn = getEl('printDraftBtn');
    if (printBtn) printBtn.addEventListener('click', () => printCurrentDraft());

    const changePharmacyBtn = getEl(`changePharmacyBtn`);
    if (changePharmacyBtn) {
        changePharmacyBtn.addEventListener(`click`, () => openOrderPharmacyPicker());
    }

    initializeSupervisorSearchFilter('managerRepFilter', applyManagerFilters);
    initializeSupervisorSearchFilter('managerPharmacyFilter', applyManagerFilters);
    initializeSupervisorSearchFilter('filterAllRep', filterAllOrders);
    initializeSupervisorSearchFilter('filterAllPharmacy', filterAllOrders);
    getEl(`managerOrderTypeFilter`)?.addEventListener(`change`, applyManagerFilters);
    getEl(`filterAllStatus`)?.addEventListener(`change`, filterAllOrders);
    getEl(`filterAllOrderType`)?.addEventListener(`change`, filterAllOrders);
    getEl('myOrdersDateFrom')?.addEventListener('change', applyMyOrdersFilters);
    getEl('myOrdersDateTo')?.addEventListener('change', applyMyOrdersFilters);
    getEl('myOrdersPharmacyFilter')?.addEventListener('input', applyMyOrdersFilters);
    getEl('myOrdersProductFilter')?.addEventListener('input', applyMyOrdersFilters);
    getEl('myOrdersStatusFilter')?.addEventListener('change', applyMyOrdersFilters);
    getEl(`myOrdersOrderTypeFilter`)?.addEventListener(`change`, applyMyOrdersFilters);
    getEl('selectAllMyOrders')?.addEventListener('change', function() {
        document.querySelectorAll('.my-order-checkbox').forEach(cb => cb.checked = this.checked);
    });
    getEl('printMyOrdersBtn')?.addEventListener('click', () => printSelectedOrders('.my-order-checkbox', currentMyOrdersData));
    getEl('printManagerOrdersBtn')?.addEventListener('click', () => printSelectedOrders('.order-checkbox', managerOrdersData));
    getEl('printAllOrdersBtn')?.addEventListener('click', () => printSelectedOrders('.all-order-checkbox', allOrdersData));
    getEl('printReportsOrdersBtn')?.addEventListener('click', () => printSelectedOrders('.report-order-checkbox', reportsOrdersData));
});
// 🟢 إضافة: دالة لضبط التاريخ الافتراضي على الشهر الحالي
function setDefaultMonthFilter() {
    const date = new Date();
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    
    // أول يوم في الشهر
    const firstDay = `${y}-${m}-01`;
    
    // آخر يوم في الشهر
    const lastDayDate = new Date(y, date.getMonth() + 1, 0);
    const lastDay = `${y}-${m}-${String(lastDayDate.getDate()).padStart(2, '0')}`;

    const fromInput = document.getElementById('managerFilterFrom');
    const toInput = document.getElementById('managerFilterTo');

    // تعيين التواريخ فقط إذا كانت الحقول فارغة (لعدم الكتابة فوق فلتر المستخدم)
    if (fromInput && !fromInput.value) fromInput.value = firstDay;
    if (toInput && !toInput.value) toInput.value = lastDay;
}
function initializeManagerView(managerName, representatives) {
    currentManagerName = managerName;
    isAdmin = true;
    const managerAddBtn = getEl('managerAddNewOrderBtn');
    const picker = getEl(`supervisorOrderPicker`);
    const options = getEl(`supervisorOrderRepOptions`);
    if (managerAddBtn && picker && options) {
        for (const rep of representatives.filter(rep => canPlaceSupervisorOrderFor(rep.name, managerName))) {
            const button = document.createElement(`button`);
            button.type = `button`;
            button.className = `btn-primary`;
            button.textContent = rep.name;
            button.addEventListener(`click`, () => {
                const session = getAdminSession();
                if (session?.type !== `manager` || session.name !== managerName) return goToLogin();
                sessionStorage.setItem(`supervisorOrderRep`, JSON.stringify({
                    id: rep.id,
                    name: rep.name,
                    token: session.token
                }));
                sessionStorage.setItem(`adminOrderMode`, `1`);
                sessionStorage.removeItem(`activeOrderContext`);
                window.location.href = `order.html`;
            });
            options.append(button);
        }
        getEl(`supervisorOrderPickerEmpty`).hidden = options.childElementCount > 0;
        managerAddBtn.onclick = () => picker.showModal();
        managerAddBtn.hidden = false;
    }

    const loginScreen = getEl('loginScreen');
    const managerScreen = getEl('managerScreen');
    const userInfo = getEl('userInfo');
    if (loginScreen) loginScreen.style.display = 'none';
    if (managerScreen) managerScreen.style.display = 'block';
    if (userInfo) userInfo.style.display = 'flex';
    const currentRepNameEl = getEl('currentRepName');
    if (currentRepNameEl) currentRepNameEl.innerHTML = `<i class="ph ph-user-gear"></i> <b>المدير: ${managerName}</b>`;

    ['navOrderBtn', 'navMyOrdersBtn', 'navReportsBtn'].forEach(id => {
        const el = getEl(id);
        if (el) el.style.display = 'none';
    });

    setDefaultMonthFilter();
    const myTeamBtn = getEl('managerMyTeamBtn');
    const financeRejectedBtn = getEl('managerFinanceRejectedBtn');
    const allOrdersBtn = getEl('managerAllOrdersBtn');
    const teamSection = getEl('teamOrdersSection');
    const rejectedSection = getEl('teamFinanceRejectedSection');
    const allSection = getEl('allOrdersSection');

    if (myTeamBtn && financeRejectedBtn && allOrdersBtn && teamSection && rejectedSection && allSection) {
        const managerTabs = [myTeamBtn, financeRejectedBtn, allOrdersBtn];
        const showManagerSection = target => {
            document.querySelectorAll('.supervisor-premium-tabs .btn-subtab[data-target-section]').forEach(button => button.classList.remove('active'));
            ['setTargetsSection', 'targetDashboardSection', 'supervisorReminderSection', 'forecastTeamSection', 'forecastTrackingSection'].forEach(id => { const section = getEl(id); if (section) section.style.display = 'none'; });
            if (getEl('advancedManagerDashboard')) getEl('advancedManagerDashboard').style.display = 'grid';
            if (getEl('managerDateFilters')) getEl('managerDateFilters').style.display = 'block';
            const tracking = getEl(`supervisorOrderTrackingSection`);
            if (tracking) tracking.style.display = target === `tracking` ? `block` : `none`;
            const sharedFilters = getEl(`managerSharedOrderFilters`);
            const filterHost = getEl(target === `tracking` ? `supervisorTrackingFilters` : `managerControls`);
            if (sharedFilters && filterHost) filterHost.prepend(sharedFilters);
            teamSection.style.display = target === 'team' ? 'block' : 'none';
            rejectedSection.style.display = target === 'financeRejected' ? 'block' : 'none';
            allSection.style.display = target === 'all' ? 'block' : 'none';
            if (target === `tracking`) {
                if (unsubAllOrders) { unsubAllOrders(); unsubAllOrders = null; }
                getEl(`managerOrderTrackingBtn`)?.classList.add(`active`);
                applyManagerFilters();
                if (!unsubManagerOrders) loadManagerOrders();
                return;
            }
            if (target === 'team') {
                if (unsubAllOrders) { unsubAllOrders(); unsubAllOrders = null; }
                myTeamBtn.classList.add('active');
                loadManagerOrders();
                return;
            }
            if (target === 'financeRejected') {
                if (unsubAllOrders) { unsubAllOrders(); unsubAllOrders = null; }
                financeRejectedBtn.classList.add('active');
                loadManagerOrders();
                return;
            }
            if (unsubManagerOrders) { unsubManagerOrders(); unsubManagerOrders = null; }
            allOrdersBtn.classList.add('active');
            loadAllCompanyOrders();
        };
        getEl(`managerOrderTrackingBtn`)?.addEventListener(`click`, () => showManagerSection(`tracking`));
        myTeamBtn.onclick = () => showManagerSection('team');
        financeRejectedBtn.onclick = () => showManagerSection('financeRejected');
        allOrdersBtn.onclick = () => showManagerSection('all');
        showManagerSection('team');
    }
    loadManagerOrders();
}

const DEFAULT_REP_MANAGER_MAP = {
    "مراد عمر": "محمد طوالبه",
    "مؤيد الزعبي": "محمد طوالبه",
    "محمد عبدربه": "محمد طوالبه",
    "محمد الفاعوري": "عبدالله الناطور",
    "اجود التلهوني": "عبدالله الناطور",
    "يزيد الرقب": "محمد طوالبه",
    "تامر عقل": "محمد طوالبه",
    "محمد ابو يامين": "عبدالله الناطور",
    "مراد الظاهر": "عبدالله الناطور",
    "آخرين - عبدالله": "عبدالله الناطور",
    "اخرين - عبدالله": "عبدالله الناطور",
    "آخرين - محمد": "محمد طوالبه",
    "اخرين - محمد": "محمد طوالبه"
};
const SUPERVISOR_TARGET_NAMES = [`عبدالله الناطور`, `محمد طوالبه`];

function normalizeOperationalRepName(value = ``) {
    return String(value || ``)
        .trim()
        .replace(/[أإآ]/g, `ا`)
        .replace(/[–—]/g, `-`)
        .replace(/\s*-\s*/g, ` - `)
        .replace(/\s+/g, ` `)
        .toLocaleLowerCase(`ar`);
}

function isOthersRepName(value = ``) {
    const normalized = normalizeOperationalRepName(value);
    return normalized === `اخرين` || normalized.startsWith(`اخرين -`);
}

function getOperationalRepNameForPharmacy(pharmacy = {}, fallbackRepName = ``) {
    const storedName = String(pharmacy.repName || pharmacy.rep_name || pharmacy.rep || ``).trim();
    const normalizedStoredName = normalizeOperationalRepName(storedName);
    if (normalizedStoredName === `اخرين - عبدالله`) return `آخرين - عبدالله`;
    if (normalizedStoredName === `اخرين - محمد`) return `آخرين - محمد`;
    if (!isOthersRepName(fallbackRepName) && !isOthersRepName(storedName)) return fallbackRepName || storedName;

    const supervisor = String(pharmacy.supervisor || pharmacy.supervisorName || pharmacy.managerName || ``).trim();
    if (supervisor.includes(`عبدالله`)) return `آخرين - عبدالله`;
    if (supervisor.includes(`محمد`)) return `آخرين - محمد`;
    return fallbackRepName || storedName || `آخرين`;
}

let repManagerMap = { ...DEFAULT_REP_MANAGER_MAP };

async function loadRepManagerAssignments() {
    try {
        const configSnap = await getDoc(doc(db, 'system_settings', 'rep_supervisor_assignments'));
        if (configSnap.exists()) {
            const savedMap = configSnap.data()?.assignments;
            if (savedMap && typeof savedMap === 'object' && !Array.isArray(savedMap)) {
                repManagerMap = { ...DEFAULT_REP_MANAGER_MAP, ...savedMap };
            }
        }
    } catch (error) {
        console.warn('تعذر تحميل ربط المندوبين بالمشرفين، سيتم استخدام الربط الافتراضي.', error);
    }
}
// 🟢 إضافة: كلمات سر المندوبين المشفرة (Base64) لحمايتها من القراءة المباشرة
const repPasswordsMap = {
    "قضايا": "MjAyNg==",
    "LPO": "MjAyNg==",
    "Settlement": "MjAyNg==",
    "الهاتف": "MjAyNg==",
    "مراد الظاهر": "MzQ3OA==",
    "محمد ابو يامين": "NDA5OQ==",
    "يزيد الرقب": "NDE4Nw==",
    "محمد النسور": "MjAyNg==",
    "مؤيد الزعبي": "MzQ3OQ==",
    "محمد طوالبه": "MjAyNjA0",
    "اجود التلهوني": "MzczNw==",
    "تامر عقل": "MzU2OQ==",
    "Inactive": "MjAyNg==",
    "مغلقه": "MjAyNg==",
    "اخرين": "MjAyNg==",
    "محمد الفاعوري": "NDAyMA==",
    "مراد عمر": "MTUxMA==",
    "محمد عبدربه": "NDAyOQ=="
};
let productsList = [];
let currentRepId = null;
let currentRepName = null;
let currentPharmacyName = null;
let isAdmin = false;
let currentManagerName = null;
let editingOrderId = null;
let allOrdersData = [];
let detailsModalOrder = null;
let currentPharmacyCode = null;
let currentPharmacyId = null;
let currentPharmaciesData = [];
let currentMyOrdersData = [];
let reportsOrdersData = [];
let reservedProductKeys = new Set();
let hiddenProductKeys = new Set();
let reservationStateReady = false;
let unsubInventoryReservations = null;

const RESERVED_ORDER_TYPE = 'reserved';
const REGULAR_ORDER_TYPE = 'regular';
const MIXED_ORDER_WARNING = 'يرجى إدخال طلبية منفصلة للأصناف المحجوزة/المقطوعة';

let unsubMyOrders = null;
let myOrdersSubscriptionKey = ``;
let unsubManagerOrders = null;
let managerOrdersSubscriptionKey = ``;
let unsubAllOrders = null;
let unsubReports = null;


const APP_PAGE = document.body?.dataset?.page || 'legacy';
const COMPANY_LOGO_URL = 'https://www.dadgroup.com/wp-content/uploads/2023/11/uplift-dad-website-05.png';
const ADMIN_SESSION_KEY = 'dad_admin_session_v2';
const ADMIN_SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const REP_SESSION_KEY = `dad_rep_session_v1`;
const LEGACY_ADMIN_KEYS = ['managerName', 'adminType', 'authToken', 'adminPassword'];
const AUTH_SWITCH_PARAMS = ['switch', 'logout', 'reset', 'forceLogin'];

function isAuthSwitchRequest() {
    const params = new URLSearchParams(window.location.search);
    return AUTH_SWITCH_PARAMS.some(key => params.has(key));
}

function clearRoutingSessions() {
    clearAdminSession();
    clearRepSession();
    sessionStorage.removeItem('activeOrderContext');
    sessionStorage.removeItem('adminOrderMode');
}

function normalizeLoginUrlAfterSwitch() {
    if (!isAuthSwitchRequest()) return;
    clearRoutingSessions();
    const cleanPath = window.location.pathname.split('/').pop() || 'login.html';
    window.history.replaceState(null, document.title, cleanPath);
}

function getEl(id) { return document.getElementById(id); }

function parseAppNumber(value) {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const normalized = String(value)
        .replace(/,/g, '')
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[^0-9.\-]/g, '')
        .trim();
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeDateValue(value) {
    if (!value) return null;
    if (value.toDate && typeof value.toDate === 'function') return value.toDate();
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}

function toDateInputValue(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function getFirstDayOfCurrentMonth() {
    const now = new Date();
    return toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
}

function isOrderInDateRange(order, fromVal, toVal) {
    const date = normalizeDateValue(order.createdAt || order.updatedAt);
    if (!date) return false;
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (fromVal) {
        const f = new Date(fromVal);
        f.setHours(0,0,0,0);
        if (d < f) return false;
    }
    if (toVal) {
        const t = new Date(toVal);
        t.setHours(0,0,0,0);
        if (d > t) return false;
    }
    return true;
}

function formatDateTime(value) {
    const d = normalizeDateValue(value);
    return d ? d.toLocaleString('en-GB') : 'غير متوفر';
}

function getOrderLastActionDate(order = {}) {
    const dates = [order.changedAt, order.updatedAt, order.createdAt]
        .map(value => normalizeDateValue(value))
        .filter(Boolean);
    if (!dates.length) return null;
    return new Date(Math.max(...dates.map(date => date.getTime())));
}

function formatOrderLastAction(order = {}) {
    return formatDateTime(getOrderLastActionDate(order));
}

function getPharmacyCodeFromOrder(order = {}) {
    return order.pharmacyCode || order.pharmacy_code || order.customerCode || '';
}

function getProductCodeFromItem(item = {}) {
    if (item.productCode || item.product_code || item.code) return item.productCode || item.product_code || item.code;
    const product = productsList.find(p => p.name === item.name);
    return product?.productCode || product?.product_code || product?.code || '';
}

function normalizeReservationKey(value) {
    return String(value || '').trim().toLocaleLowerCase('en-US');
}

function getReservationKeys(value = {}) {
    const keys = [];
    const productId = value.id || value.productId || value.reservationProductId || '';
    const productCode = value.productCode || value.product_code || value.code || '';
    const name = value.name || value.productName || '';
    if (productId) keys.push(`id:${normalizeReservationKey(productId)}`);
    if (productCode) keys.push(`code:${normalizeReservationKey(productCode)}`);
    if (name) keys.push(`name:${normalizeReservationKey(name)}`);
    return keys;
}

function rebuildReservedProductKeys(snapshot) {
    const reservedKeys = new Set();
    const hiddenKeys = new Set();
    snapshot.forEach(row => {
        const data = row.data ? row.data() : row;
        const keys = getReservationKeys({ id: data.productId || row.id, ...data });
        if (data?.active !== false) keys.forEach(key => reservedKeys.add(key));
        if (data?.hiddenFromOrders === true) keys.forEach(key => hiddenKeys.add(key));
    });
    reservedProductKeys = reservedKeys;
    hiddenProductKeys = hiddenKeys;
    reservationStateReady = true;
    syncReservationIndicators();
    document.querySelectorAll('.product-suggestions').forEach(list => { list.style.display = 'none'; });
}

async function refreshInventoryReservations() {
    const snap = await getDocs(collection(db, 'inventoryReservations'));
    rebuildReservedProductKeys(snap);
    return reservedProductKeys;
}

function subscribeInventoryReservations() {
    if (unsubInventoryReservations) unsubInventoryReservations();
    unsubInventoryReservations = onSnapshot(collection(db, 'inventoryReservations'), snapshot => {
        rebuildReservedProductKeys(snapshot);
    }, error => {
        console.error('Inventory reservation listener failed:', error);
        reservationStateReady = false;
    });
}

function resolveProductForReservation(value = {}) {
    const name = String(value.name || value.productName || '').trim();
    const code = String(value.productCode || value.product_code || value.code || '').trim();
    return productsList.find(product =>
        (name && String(product.name || '').trim() === name) ||
        (code && String(product.productCode || product.product_code || product.code || '').trim() === code)
    ) || value;
}

function isProductReserved(value = {}) {
    const product = resolveProductForReservation(value);
    return getReservationKeys(product).some(key => reservedProductKeys.has(key));
}

function isProductHidden(value = {}) {
    const product = resolveProductForReservation(value);
    return getReservationKeys(product).some(key => hiddenProductKeys.has(key));
}

function selectableOrderProductNames() {
    return productsList.filter(product => !isProductHidden(product)).map(product => product.name);
}

function getOrderType(order = {}) {
    if (order.orderType === RESERVED_ORDER_TYPE || order.isReservedOrder === true) return RESERVED_ORDER_TYPE;
    return REGULAR_ORDER_TYPE;
}

function getReservedOrderBadge(order = {}) {
    return getOrderType(order) === RESERVED_ORDER_TYPE
        ? '<span class="reserved-order-badge"><i class="ph ph-lock-key"></i> أصناف محجوزة / مقطوعة</span>'
        : '';
}

function markReservedOrderRow(row, order = {}) {
    if (!row) return;
    row.classList.toggle('reserved-order-row', getOrderType(order) === RESERVED_ORDER_TYPE);
}

function setOrderTypeIndicator(type = '') {
    const indicator = getEl('orderTypeIndicator');
    if (!indicator) return;
    indicator.dataset.type = type || 'empty';
    if (type === RESERVED_ORDER_TYPE) {
        indicator.innerHTML = '<i class="ph ph-lock-key"></i><span>طلبية أصناف محجوزة / مقطوعة</span>';
        indicator.style.display = 'inline-flex';
    } else if (type === REGULAR_ORDER_TYPE) {
        indicator.innerHTML = '<i class="ph ph-package"></i><span>طلبية أصناف عادية</span>';
        indicator.style.display = 'inline-flex';
    } else if (type === 'mixed') {
        indicator.innerHTML = '<i class="ph ph-warning-circle"></i><span>لا يمكن دمج النوعين في طلبية واحدة</span>';
        indicator.style.display = 'inline-flex';
    } else {
        indicator.innerHTML = '';
        indicator.style.display = 'none';
    }
}

function getRowReservationType(row) {
    const input = row?.querySelector('.product-input');
    const name = input?.value?.trim() || '';
    if (!name) return '';
    const product = productsList.find(prod => String(prod.name || '').trim() === name);
    if (!product) return '';
    return isProductReserved(product) ? RESERVED_ORDER_TYPE : REGULAR_ORDER_TYPE;
}

function syncReservationIndicators() {
    if (APP_PAGE !== 'order') return;
    const rows = Array.from(document.querySelectorAll('#orderBody tr'));
    const types = new Set();
    rows.forEach(row => {
        const type = getRowReservationType(row);
        row.dataset.reservedItem = type === RESERVED_ORDER_TYPE ? 'true' : 'false';
        row.classList.toggle('reserved-item-row', type === RESERVED_ORDER_TYPE);
        const firstCell = row.querySelector('td');
        if (firstCell) {
            let badge = firstCell.querySelector('.reserved-item-badge');
            if (type === RESERVED_ORDER_TYPE) {
                if (!badge) {
                    badge = document.createElement('span');
                    badge.className = 'reserved-item-badge';
                    badge.innerHTML = '<i class="ph ph-lock-key"></i> محجوز';
                    firstCell.appendChild(badge);
                }
            } else if (badge) {
                badge.remove();
            }
        }
        if (type) types.add(type);
    });
    if (types.size > 1) setOrderTypeIndicator('mixed');
    else if (types.size === 1) setOrderTypeIndicator([...types][0]);
    else setOrderTypeIndicator('');
}

function resetProductRow(row) {
    if (!row) return;
    const input = row.querySelector('.product-input');
    const price = row.querySelector('.price-cell');
    const total = row.querySelector('.row-total');
    if (input) { input.value = ''; input.dataset.productCode = ''; }
    if (price) price.innerText = '0.00';
    if (total) total.innerText = '0.00';
    row.dataset.reservedItem = 'false';
    row.classList.remove('reserved-item-row');
    row.querySelector('.reserved-item-badge')?.remove();
    updateGrandTotal();
    syncReservationIndicators();
}

function enforceNoMixedOrderForRow(row, selectedProduct) {
    if (!row || !selectedProduct || !reservationStateReady) return true;
    const selectedType = isProductReserved(selectedProduct) ? RESERVED_ORDER_TYPE : REGULAR_ORDER_TYPE;
    const otherTypes = new Set();
    document.querySelectorAll('#orderBody tr').forEach(otherRow => {
        if (otherRow === row) return;
        const type = getRowReservationType(otherRow);
        if (type) otherTypes.add(type);
    });
    if (otherTypes.size > 0 && !otherTypes.has(selectedType)) {
        showToast(MIXED_ORDER_WARNING, 'warning');
        resetProductRow(row);
        return false;
    }
    row.dataset.reservedItem = selectedType === RESERVED_ORDER_TYPE ? 'true' : 'false';
    syncReservationIndicators();
    return true;
}

function tagItemsByCurrentReservations(items = []) {
    return items.map(item => {
        const product = resolveProductForReservation(item);
        const reserved = isProductReserved(product);
        return {
            ...item,
            isReservedItem: reserved,
            reservationProductId: reserved ? (product.id || item.reservationProductId || '') : '',
            reservationCheckedAt: new Date().toISOString()
        };
    });
}

function tagItemsForExistingOrder(items = [], order = {}) {
    const expectedType = order.orderType === RESERVED_ORDER_TYPE || order.isReservedOrder === true
        ? RESERVED_ORDER_TYPE
        : order.orderType === REGULAR_ORDER_TYPE
            ? REGULAR_ORDER_TYPE
            : '';
    const originalNames = new Set((Array.isArray(order.items) ? order.items : []).map(item => String(item.name || '').trim()));
    return items.map(item => {
        const name = String(item.name || '').trim();
        let reserved;
        if (expectedType && originalNames.has(name)) reserved = expectedType === RESERVED_ORDER_TYPE;
        else reserved = isProductReserved(resolveProductForReservation(item));
        const product = resolveProductForReservation(item);
        return { ...item, isReservedItem: reserved, reservationProductId: reserved ? (product.id || item.reservationProductId || '') : '' };
    });
}

function evaluateOrderItemTypes(items = []) {
    const types = new Set(items.map(item => item.isReservedItem === true ? RESERVED_ORDER_TYPE : REGULAR_ORDER_TYPE));
    return {
        mixed: types.size > 1,
        orderType: types.size === 1 ? [...types][0] : '',
        isReservedOrder: types.size === 1 && types.has(RESERVED_ORDER_TYPE)
    };
}


const WORKFLOW_STATUS_LABELS = {
    pending: 'قيد موافقة المشرف',
    pending_supervisor_approval: 'قيد موافقة المشرف',
    supervisor_approved: 'معتمد من المشرف',
    market_manager_pending: 'بانتظار مدير السوق',
    market_manager_approved: 'معتمد من مدير السوق',
    market_manager_rejected: 'مرفوض من مدير السوق',
    finance_pending: 'بانتظار المالية',
    finance_approved: 'معتمد مالياً',
    finance_rejected: 'مرفوض مالياً',
    orders_staff_pending: 'جاهز للمعالجة',
    orders_staff_exported: 'تمت الفوترة',
    orders_staff_hidden: 'تمت الفوترة',
    orders_staff_invoiced_and_hidden_after_export: 'تمت الفوترة',
    returned_to_rep: 'مرجعة للمندوب',
    returned_to_supervisor: 'مرجعة للمشرف',
    returned_to_market_manager: 'مرجعة لمدير السوق',
    returned_to_finance: 'مرجعة للمالية',
    deleted_by_orders_staff: 'محذوفة من فريق المعالجة',
    approved: 'موافق عليه',
    returned: 'مرتجع',
    rejected: 'مرفوض',
    deleted_by_market_manager: 'محذوف من مدير السوق',
    deleted_by_supervisor: 'محذوف من المشرف',
    deleted_by_reports: 'محذوف من التقارير'
};

function getWorkflowStatusLabel(status) {
    return WORKFLOW_STATUS_LABELS[status] || status || '-';
}


const SUPERVISOR_FILTER_STATUS_ORDER = [
    'pending_supervisor_approval',
    'pending',
    'supervisor_approved',
    'market_manager_pending',
    'market_manager_approved',
    'market_manager_rejected',
    'returned_to_supervisor',
    'returned_to_rep',
    'finance_pending',
    'finance_approved',
    'finance_rejected',
    'orders_staff_pending',
    'orders_staff_exported',
    'orders_staff_hidden',
    'returned_to_market_manager',
    'returned_to_finance',
    'approved',
    'returned',
    'rejected',
    'deleted_by_orders_staff',
    'deleted_by_market_manager',
    'deleted_by_supervisor',
    'deleted_by_reports'
];

const supervisorTableSortState = {
    manager: { key: 'date', direction: 'desc' },
    all: { key: 'date', direction: 'desc' }
};

function normalizeSupervisorFilterText(value) {
    return String(value ?? '').trim();
}

function getSupervisorOrderDateTimestamp(order = {}) {
    const date = getOrderLastActionDate(order);
    return date ? date.getTime() : 0;
}

function getSupervisorOrderSortValue(order = {}, key = 'date') {
    switch (key) {
        case 'reference':
            return normalizeSupervisorFilterText(order.id).toLocaleLowerCase('ar');
        case 'rep':
            return normalizeSupervisorFilterText(order.repName).toLocaleLowerCase('ar');
        case 'pharmacy':
            return normalizeSupervisorFilterText(order.pharmacyName).toLocaleLowerCase('ar');
        case 'total':
            return parseAppNumber(order.grandTotal);
        case 'status':
            return getWorkflowStatusLabel(getEffectiveOrderStatus(order)).toLocaleLowerCase('ar');
        case 'date':
        default:
            return getSupervisorOrderDateTimestamp(order);
    }
}

function sortSupervisorOrders(orders = [], tableName = 'manager') {
    const state = supervisorTableSortState[tableName] || supervisorTableSortState.manager;
    const directionFactor = state.direction === 'asc' ? 1 : -1;

    return [...orders]
        .map((order, index) => ({ order, index }))
        .sort((left, right) => {
            const a = getSupervisorOrderSortValue(left.order, state.key);
            const b = getSupervisorOrderSortValue(right.order, state.key);
            let comparison = 0;

            if (typeof a === 'number' && typeof b === 'number') {
                comparison = a - b;
            } else {
                comparison = String(a).localeCompare(String(b), 'ar', {
                    numeric: true,
                    sensitivity: 'base'
                });
            }

            return comparison === 0
                ? left.index - right.index
                : comparison * directionFactor;
        })
        .map(entry => entry.order);
}

function updateSupervisorSortHeaders(tableName) {
    const state = supervisorTableSortState[tableName];
    document.querySelectorAll(`.sortable-header-button[data-sort-table="${tableName}"]`).forEach(button => {
        const isActive = button.dataset.sortKey === state.key;
        const icon = button.querySelector('.sort-icon');
        button.classList.toggle('active', isActive);
        button.dataset.direction = isActive ? state.direction : '';
        button.closest('th')?.setAttribute('aria-sort', isActive
            ? (state.direction === 'asc' ? 'ascending' : 'descending')
            : 'none');
        if (icon) {
            icon.className = isActive
                ? 'ph ph-arrow-up sort-icon'
                : 'ph ph-arrows-down-up sort-icon';
        }
    });
}

function initializeSupervisorTableSorting() {
    document.querySelectorAll('.sortable-header-button[data-sort-table][data-sort-key]').forEach(button => {
        button.addEventListener('click', () => {
            const tableName = button.dataset.sortTable;
            const sortKey = button.dataset.sortKey;
            const state = supervisorTableSortState[tableName];
            if (!state) return;

            if (state.key === sortKey) {
                state.direction = state.direction === 'asc' ? 'desc' : 'asc';
            } else {
                state.key = sortKey;
                state.direction = ['date', 'total'].includes(sortKey) ? 'desc' : 'asc';
            }

            updateSupervisorSortHeaders(tableName);
            if (tableName === 'manager') applyManagerFilters();
            if (tableName === 'all') filterAllOrders();
        });
    });

    updateSupervisorSortHeaders('manager');
    updateSupervisorSortHeaders('all');
}

function supervisorOrderMatchesSelections(order, selections, ignoredFilter, fromVal, toVal) {
    const repName = normalizeSupervisorFilterText(order.repName);
    const pharmacyName = normalizeSupervisorFilterText(order.pharmacyName);
    const status = normalizeSupervisorFilterText(getEffectiveOrderStatus(order));
    const orderType = normalizeSupervisorFilterText(getOrderType(order));

    if (ignoredFilter !== 'rep' && selections.rep && !repName.includes(selections.rep)) return false;
    if (ignoredFilter !== 'pharmacy' && selections.pharmacy && !pharmacyName.includes(selections.pharmacy)) return false;
    if (ignoredFilter !== 'status' && selections.status && status !== selections.status) return false;
    if (ignoredFilter !== `orderType` && selections.orderType && orderType !== selections.orderType) return false;
    return isOrderInDateRange(order, fromVal, toVal);
}

function countSupervisorFilterValues(orders, getter) {
    const counts = new Map();
    orders.forEach(order => {
        const value = normalizeSupervisorFilterText(getter(order));
        if (!value) return;
        counts.set(value, (counts.get(value) || 0) + 1);
    });
    return counts;
}

function setSupervisorSelectOptions(select, allLabel, optionRows, selectedValue) {
    if (!select) return;
    const fragment = document.createDocumentFragment();
    const allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = allLabel;
    fragment.appendChild(allOption);

    optionRows.forEach(row => {
        const option = document.createElement('option');
        option.value = row.value;
        option.textContent = row.label;
        fragment.appendChild(option);
    });

    select.replaceChildren(fragment);
    select.value = selectedValue || '';
}


function closeSupervisorSearchFilter(input) {
    const wrapper = input?.closest('.supervisor-filter-search');
    if (wrapper) wrapper.classList.remove('open');
    if (input) input._supervisorActiveIndex = -1;
}

function renderSupervisorSearchOptions(input, { showAllWhenExact = false } = {}) {
    if (!input) return;
    const list = getEl(`${input.id}Suggestions`);
    const wrapper = input.closest('.supervisor-filter-search');
    if (!list || !wrapper) return;

    const rows = Array.isArray(input._supervisorFilterOptions) ? input._supervisorFilterOptions : [];
    const queryText = normalizeSupervisorFilterText(input.value);
    const exactMatch = rows.some(row => normalizeSupervisorFilterText(row.value) === queryText);
    const effectiveQuery = showAllWhenExact && exactMatch ? '' : queryText;
    const filteredRows = effectiveQuery
        ? rows.filter(row => normalizeSupervisorFilterText(row.value).includes(effectiveQuery))
        : rows;

    list.replaceChildren();
    input._supervisorActiveIndex = -1;

    if (filteredRows.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'supervisor-filter-empty';
        empty.textContent = queryText ? 'لا توجد خيارات مطابقة ضمن الفلاتر الحالية' : 'لا توجد خيارات متاحة ضمن الفترة الحالية';
        list.appendChild(empty);
    } else {
        filteredRows.forEach(row => {
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'supervisor-filter-option';
            option.setAttribute('role', 'option');
            option.dataset.value = row.value;

            const name = document.createElement('span');
            name.className = 'supervisor-filter-option-name';
            name.textContent = row.value;

            const count = document.createElement('span');
            count.className = 'supervisor-filter-option-count';
            count.textContent = String(row.count ?? '');

            option.append(name, count);
            option.addEventListener('mousedown', event => event.preventDefault());
            option.addEventListener('click', () => {
                input.value = row.value;
                input._supervisorSelectedValue = row.value;
                closeSupervisorSearchFilter(input);
                if (typeof input._supervisorFilterCallback === 'function') {
                    input._supervisorFilterCallback();
                }
            });
            list.appendChild(option);
        });
    }

    wrapper.classList.add('open');
}

function setSupervisorAutocompleteOptions(input, optionRows) {
    if (!input) return;
    input._supervisorFilterOptions = Array.isArray(optionRows) ? optionRows : [];
    if (input.closest('.supervisor-filter-search')?.classList.contains('open')) {
        renderSupervisorSearchOptions(input);
    }
}

function initializeSupervisorSearchFilter(inputId, onFilterChange) {
    const input = getEl(inputId);
    if (!input || input._supervisorSearchInitialized) return;
    input._supervisorSearchInitialized = true;
    input._supervisorFilterCallback = onFilterChange;
    input._supervisorActiveIndex = -1;

    input.addEventListener('input', () => {
        if (input._supervisorSelectedValue !== input.value) {
            input._supervisorSelectedValue = '';
        }
        if (typeof input._supervisorFilterCallback === 'function') {
            input._supervisorFilterCallback();
        }
        renderSupervisorSearchOptions(input);
    });

    input.addEventListener('focus', () => renderSupervisorSearchOptions(input, { showAllWhenExact: true }));
    input.addEventListener('click', () => renderSupervisorSearchOptions(input, { showAllWhenExact: true }));

    input.addEventListener('keydown', event => {
        const wrapper = input.closest('.supervisor-filter-search');
        const list = getEl(`${input.id}Suggestions`);
        if (!wrapper || !list) return;

        if (event.key === 'Escape') {
            closeSupervisorSearchFilter(input);
            return;
        }

        if (!wrapper.classList.contains('open') && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            renderSupervisorSearchOptions(input, { showAllWhenExact: true });
        }

        const options = Array.from(list.querySelectorAll('.supervisor-filter-option'));
        if (!options.length) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            input._supervisorActiveIndex = (input._supervisorActiveIndex + 1) % options.length;
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            input._supervisorActiveIndex = input._supervisorActiveIndex <= 0
                ? options.length - 1
                : input._supervisorActiveIndex - 1;
        } else if (event.key === 'Enter' && input._supervisorActiveIndex >= 0) {
            event.preventDefault();
            options[input._supervisorActiveIndex]?.click();
            return;
        } else {
            return;
        }

        options.forEach((option, index) => option.classList.toggle('active', index === input._supervisorActiveIndex));
        options[input._supervisorActiveIndex]?.scrollIntoView({ block: 'nearest' });
    });

    document.addEventListener('click', event => {
        const wrapper = input.closest('.supervisor-filter-search');
        if (wrapper && !wrapper.contains(event.target)) closeSupervisorSearchFilter(input);
    });
}

function getSupervisorCascadingConfig(scope) {
    if (scope === 'all') {
        return {
            data: allOrdersRangeData.length ? allOrdersRangeData : allOrdersData,
            repSelect: getEl('filterAllRep'),
            pharmacySelect: getEl('filterAllPharmacy'),
            statusSelect: getEl('filterAllStatus'),
            orderTypeSelect: getEl(`filterAllOrderType`)
        };
    }
    return {
        data: managerOrdersData,
        repSelect: getEl('managerRepFilter'),
        pharmacySelect: getEl('managerPharmacyFilter'),
        statusSelect: getEl('managerStatusFilter'),
        orderTypeSelect: getEl(`managerOrderTypeFilter`)
    };
}

function synchronizeSupervisorCascadingFilters(scope = 'manager') {
    const config = getSupervisorCascadingConfig(scope);
    const data = Array.isArray(config.data) ? config.data : [];
    const fromVal = getEl('managerFilterFrom')?.value || '';
    const toVal = getEl('managerFilterTo')?.value || '';
    const selections = {
        rep: normalizeSupervisorFilterText(config.repSelect?.value),
        pharmacy: normalizeSupervisorFilterText(config.pharmacySelect?.value),
        status: normalizeSupervisorFilterText(config.statusSelect?.value),
        orderType: normalizeSupervisorFilterText(config.orderTypeSelect?.value)
    };

    for (let pass = 0; pass < 4; pass += 1) {
        let changed = false;
        const availableRep = new Set(data
            .filter(order => supervisorOrderMatchesSelections(order, selections, 'rep', fromVal, toVal))
            .map(order => normalizeSupervisorFilterText(order.repName))
            .filter(Boolean));
        const availablePharmacy = new Set(data
            .filter(order => supervisorOrderMatchesSelections(order, selections, 'pharmacy', fromVal, toVal))
            .map(order => normalizeSupervisorFilterText(order.pharmacyName))
            .filter(Boolean));
        const availableStatus = new Set(data
            .filter(order => supervisorOrderMatchesSelections(order, selections, 'status', fromVal, toVal))
            .map(order => normalizeSupervisorFilterText(getEffectiveOrderStatus(order)))
            .filter(Boolean));
        const availableOrderType = new Set(data
            .filter(order => supervisorOrderMatchesSelections(order, selections, `orderType`, fromVal, toVal))
            .map(order => normalizeSupervisorFilterText(getOrderType(order)))
            .filter(Boolean));

        const committedRep = normalizeSupervisorFilterText(config.repSelect?._supervisorSelectedValue);
        const committedPharmacy = normalizeSupervisorFilterText(config.pharmacySelect?._supervisorSelectedValue);

        if (committedRep && selections.rep === committedRep && !availableRep.has(committedRep)) {
            selections.rep = '';
            config.repSelect.value = '';
            config.repSelect._supervisorSelectedValue = '';
            changed = true;
        }
        if (committedPharmacy && selections.pharmacy === committedPharmacy && !availablePharmacy.has(committedPharmacy)) {
            selections.pharmacy = '';
            config.pharmacySelect.value = '';
            config.pharmacySelect._supervisorSelectedValue = '';
            changed = true;
        }
        if (selections.status && !availableStatus.has(selections.status)) {
            selections.status = '';
            changed = true;
        }
        if (selections.orderType && !availableOrderType.has(selections.orderType)) {
            selections.orderType = ``;
            if (config.orderTypeSelect) config.orderTypeSelect.value = ``;
            changed = true;
        }
        if (!changed) break;
    }

    const repCounts = countSupervisorFilterValues(
        data.filter(order => supervisorOrderMatchesSelections(order, selections, 'rep', fromVal, toVal)),
        order => order.repName
    );
    const pharmacyCounts = countSupervisorFilterValues(
        data.filter(order => supervisorOrderMatchesSelections(order, selections, 'pharmacy', fromVal, toVal)),
        order => order.pharmacyName
    );
    const statusCounts = countSupervisorFilterValues(
        data.filter(order => supervisorOrderMatchesSelections(order, selections, 'status', fromVal, toVal)),
        order => getEffectiveOrderStatus(order)
    );
    const orderTypeCounts = countSupervisorFilterValues(
        data.filter(order => supervisorOrderMatchesSelections(order, selections, `orderType`, fromVal, toVal)),
        order => getOrderType(order)
    );

    const textSort = (a, b) => a.localeCompare(b, 'ar', { numeric: true, sensitivity: 'base' });
    const repRows = [...repCounts.entries()]
        .sort(([a], [b]) => textSort(a, b))
        .map(([value, count]) => ({ value, count, label: `${value} (${count})` }));
    const pharmacyRows = [...pharmacyCounts.entries()]
        .sort(([a], [b]) => textSort(a, b))
        .map(([value, count]) => ({ value, count, label: `${value} (${count})` }));

    const dynamicStatuses = [...new Set(data
        .map(order => normalizeSupervisorFilterText(getEffectiveOrderStatus(order)))
        .filter(Boolean))];
    const statusUniverse = [...new Set([...SUPERVISOR_FILTER_STATUS_ORDER, ...dynamicStatuses])];
    const statusRows = statusUniverse
        .map(value => ({ value, count: statusCounts.get(value) || 0 }))
        .filter(row => row.count > 0)
        .map(row => ({
            value: row.value,
            label: `${getWorkflowStatusLabel(row.value)} (${row.count})`
        }));

    const orderTypeRows = [
        { value: REGULAR_ORDER_TYPE, label: `طلبيات أصناف متاحة (${orderTypeCounts.get(REGULAR_ORDER_TYPE) || 0})` },
        { value: RESERVED_ORDER_TYPE, label: `طلبيات أصناف مقطوعة (${orderTypeCounts.get(RESERVED_ORDER_TYPE) || 0})` }
    ].filter(row => orderTypeCounts.get(row.value) > 0);

    setSupervisorAutocompleteOptions(config.repSelect, repRows);
    setSupervisorAutocompleteOptions(config.pharmacySelect, pharmacyRows);
    setSupervisorSelectOptions(config.statusSelect, 'جميع الحالات', statusRows, selections.status);
    setSupervisorSelectOptions(config.orderTypeSelect, `جميع أنواع الطلبيات`, orderTypeRows, selections.orderType);

    return selections;
}

function appOrderHasAuditAction(order = {}, actions = []) {
    const allowed = new Set(actions);
    const rows = Array.isArray(order.auditTrail) ? order.auditTrail : [];
    return rows.some(entry => allowed.has(entry?.action || entry?.type || ''));
}

function appOrderHasHiddenInvoiceEvidence(order = {}) {
    const exportRows = Array.isArray(order.exportHistory) ? order.exportHistory : [];
    return order.status === 'orders_staff_hidden' ||
        order.status === 'orders_staff_invoiced_and_hidden_after_export' ||
        order.orderStaffStatus === 'orders_staff_hidden' ||
        order.orderStaffStatus === 'orders_staff_invoiced_and_hidden_after_export' ||
        order.hiddenByOrderStaff === true ||
        order.isInvoiced === true ||
        !!order.invoicedAt ||
        exportRows.some(entry => entry?.hideAfterExport === true || entry?.invoiced === true) ||
        appOrderHasAuditAction(order, ['orders_staff_hidden', 'orders_staff_hide_after_export', 'orders_staff_invoiced_and_hidden_after_export']);
}

function appOrderHasExportEvidence(order = {}) {
    return order.status === 'orders_staff_exported' ||
        order.orderStaffStatus === 'orders_staff_exported' ||
        !!order.exportedAt ||
        (Array.isArray(order.exportHistory) && order.exportHistory.length > 0) ||
        appOrderHasAuditAction(order, ['orders_staff_export', 'orders_staff_exported']);
}

function getEffectiveOrderStatus(order = {}) {
    const rawStatus = order.status || order.orderStatus || order.workflowStatus || '';
    const terminalOrReturned = rawStatus.startsWith('deleted_') ||
        ['returned_to_rep', 'returned_to_supervisor', 'returned_to_market_manager', 'returned_to_finance', 'market_manager_rejected', 'finance_rejected', 'rejected'].includes(rawStatus);
    if (terminalOrReturned || order.workflowStage === 'deleted') return rawStatus;
    if (appOrderHasHiddenInvoiceEvidence(order)) return 'orders_staff_hidden';
    if (appOrderHasExportEvidence(order)) return 'orders_staff_exported';
    return rawStatus;
}

function isOrderDeleted(order = {}) {
    const statusFields = [
        order.status,
        order.orderStatus,
        order.workflowStatus,
        order.workflowStage,
        order.supervisorStatus,
        order.marketManagerStatus,
        order.financeStatus,
        order.orderStaffStatus
    ];

    return statusFields.some(value => {
        const normalized = String(value || '').trim().toLowerCase();
        return normalized === 'deleted' || normalized.startsWith('deleted_');
    }) ||
        order.isDeleted === true ||
        order.deleted === true ||
        Boolean(order.deletedAt);
}

function getOrderRejectionReason(order = {}) {
    const reasons = [
        order.returnReason,
        order.marketManagerRejectionReason,
        order.financeRejectionReason,
        order.rejectionReason,
        order.rejectReason
    ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    return reasons.length ? String(reasons[0]).trim() : '';
}


function getFinanceWorkflowNote(order = {}) {
    const notes = [
        order.financeApprovalNote,
        order.financeVisibleNote,
        order.financeRejectionReason
    ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    return notes.length ? String(notes[0]).trim() : '';
}

function getOrderFollowupNote(order = {}) {
    const notes = [
        order.financeApprovalNote,
        order.financeVisibleNote,
        order.financeRejectionReason,
        order.returnReason,
        order.marketManagerRejectionReason,
        order.rejectionReason,
        order.rejectReason
    ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    return notes.length ? String(notes[0]).trim() : '';
}

function isRepVisibleOrderStatus(status) {
    const hiddenStatuses = ['deleted_by_market_manager', 'deleted_by_supervisor', 'deleted_by_orders_staff', 'deleted_by_reports'];
    return !hiddenStatuses.includes(status || '');
}

function isSupervisorPendingStatus(status) {
    return ['pending', 'pending_supervisor_approval', 'returned_to_supervisor'].includes(status || 'pending');
}

function isRepApprovedVisibleStatus(status) {
    return [
        'approved',
        'supervisor_approved',
        'market_manager_pending',
        'market_manager_approved',
        'market_manager_rejected',
        'finance_pending',
        'finance_approved',
        'finance_rejected',
        'orders_staff_pending',
        'orders_staff_exported',
        'orders_staff_hidden',
        'returned_to_rep',
        'returned_to_supervisor',
        'returned_to_market_manager',
        'returned_to_finance',
        'rejected'
    ].includes(status || '');
}


// Sales figures after the approval workflow must be based on revenue-impacting statuses only.
// Legacy orders that existed before workflow statuses (empty status / pending / approved / returned) keep the old accounting behavior.
const SALES_POSITIVE_STATUSES = new Set([
    'approved',
    'finance_approved',
    'orders_staff_pending',
    'orders_staff_exported',
    'orders_staff_hidden',
    'orders_staff_invoiced_and_hidden_after_export'
]);

const SALES_RETURN_STATUSES = new Set(['returned']);

const SALES_EXCLUDED_WORKFLOW_STATUSES = new Set([
    'pending_supervisor_approval',
    'supervisor_approved',
    'market_manager_pending',
    'market_manager_approved',
    'market_manager_rejected',
    'finance_pending',
    'finance_rejected',
    'returned_to_rep',
    'returned_to_supervisor',
    'returned_to_market_manager',
    'returned_to_finance',
    'rejected',
    'deleted_by_supervisor',
    'deleted_by_market_manager',
    'deleted_by_orders_staff',
    'deleted_by_reports'
]);

function isFinanciallyExcludedLikeReports(order = {}, status = '') {
    const normalizedStatus = String(status || order.status || order.orderStatus || order.workflowStatus || '').trim();
    return normalizedStatus.startsWith('deleted_') ||
        order.workflowStage === 'deleted' ||
        !!order.deletedAt ||
        order.isDeleted === true ||
        normalizedStatus === 'rejected' ||
        normalizedStatus === 'market_manager_rejected' ||
        normalizedStatus === 'finance_rejected' ||
        order.marketManagerStatus === 'market_manager_rejected' ||
        order.financeStatus === 'finance_rejected';
}

function getOrderSalesBucket(order = {}) {
    const rawStatus = String(order.status || order.orderStatus || order.workflowStatus || '').trim();
    const effectiveStatus = String(getEffectiveOrderStatus(order) || rawStatus || '').trim();
    const status = effectiveStatus || rawStatus;
    const value = parseAppNumber(order.grandTotal);

    if (isFinanciallyExcludedLikeReports(order, status)) {
        return { bucket: 'excluded', value: Math.abs(value), status };
    }

    if (value < 0 || SALES_RETURN_STATUSES.has(status)) {
        return { bucket: 'return', value: Math.abs(value), status };
    }

    return { bucket: 'order', value: Math.abs(value), status };
}

function summarizeOrdersBySalesStatus(orders = []) {
    return orders.reduce((acc, order) => {
        const bucket = getOrderSalesBucket(order);
        acc.countedCount += 1;
        if (bucket.bucket === 'order') {
            acc.ordersTotal += bucket.value;
            acc.orderCount += 1;
        } else if (bucket.bucket === 'return') {
            acc.returnsTotal += bucket.value;
            acc.returnCount += 1;
        } else {
            acc.excludedCount += 1;
        }
        acc.netTotal = acc.ordersTotal - acc.returnsTotal;
        return acc;
    }, { ordersTotal: 0, returnsTotal: 0, netTotal: 0, countedCount: 0, orderCount: 0, returnCount: 0, excludedCount: 0 });
}

function buildAuditEntry(action, user, role, oldValue = null, newValue = null, notes = '') {
    return {
        action,
        user: user || 'System',
        role: role || 'system',
        timestamp: new Date().toISOString(),
        oldValue,
        newValue,
        notes: notes || ''
    };
}

async function updateOrderWithAudit(orderId, updates, auditEntry) {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await getDoc(orderRef);
    const current = snap.exists() ? snap.data() : {};
    const trail = Array.isArray(current.auditTrail) ? current.auditTrail : [];
    await updateDoc(orderRef, {
        ...updates,
        previousStatus: current.status || '',
        changedBy: auditEntry.user,
        changedByRole: auditEntry.role,
        changedAt: new Date(),
        actionType: auditEntry.action,
        auditTrail: [...trail, { ...auditEntry, previousStatus: current.status || '', orderId }],
        updatedAt: new Date()
    });
}

async function recordPrintHistoryForOrders(orders = [], source = 'order_print') {
    const printableOrders = orders.filter(order => order && order.id && order.id !== 'DRAFT');
    if (printableOrders.length === 0) return;

    const actor = currentManagerName || currentRepName || 'System';
    const role = isAdmin ? 'supervisor' : 'representative';
    const printedAt = new Date().toISOString();

    await Promise.allSettled(printableOrders.map(async order => {
        const orderRef = doc(db, 'orders', order.id);
        const snap = await getDoc(orderRef);
        if (!snap.exists()) return;
        const current = snap.data() || {};
        const trail = Array.isArray(current.auditTrail) ? current.auditTrail : [];
        const printHistory = Array.isArray(current.printHistory) ? current.printHistory : [];
        const printEntry = {
            printedAt,
            printedBy: actor,
            printedByRole: role,
            source,
            page: APP_PAGE || ''
        };
        await updateDoc(orderRef, {
            printHistory: [...printHistory, printEntry],
            lastPrintedAt: new Date(),
            lastPrintedBy: actor,
            auditTrail: [
                ...trail,
                buildAuditEntry('order_printed', actor, role, { status: current.status || '' }, { source }, `تمت طباعة الطلبية من ${source}`)
            ],
            updatedAt: new Date()
        });
    }));
}


function isOrderUnderCurrentManager(order = {}) {
    const managerReps = Object.keys(repManagerMap).filter(rep => repManagerMap[rep] === currentManagerName);
    const normalizedUnder = managerReps.map(rep => rep.trim().toLowerCase());
    return normalizedUnder.includes((order.repName || '').trim().toLowerCase());
}

function isOrderWithoutAssignedSupervisor(order = {}) {
    const repName = (order.repName || '').trim();
    const explicitSupervisor = String(order.managerName || order.supervisorName || order.manager || order.supervisor || '').trim();
    const mappedSupervisor = repManagerMap[repName] || '';
    const emptyValues = ['', '-', 'غير محدد', 'غير معرف', 'غير معروف', 'بدون مشرف', 'لا يوجد'];
    const hasExplicitSupervisor = !emptyValues.includes(explicitSupervisor);
    const hasMappedSupervisor = !emptyValues.includes(String(mappedSupervisor).trim());
    return !hasExplicitSupervisor && !hasMappedSupervisor;
}

function canCurrentSupervisorApproveOrder(order = {}) {
    return isSupervisorPendingStatus(order.status) && (isOrderUnderCurrentManager(order) || isOrderWithoutAssignedSupervisor(order));
}

function isDeletedOrderStatus(status = '') {
    return [
        'deleted_by_supervisor',
        'deleted_by_market_manager',
        'deleted_by_orders_staff',
        'deleted_by_reports'
    ].includes(status || '');
}

function canCurrentSupervisorDeleteOrder(order = {}) {
    const status = order.status || 'pending_supervisor_approval';
    if (isDeletedOrderStatus(status)) return false;
    const ownerOk = isOrderUnderCurrentManager(order) || isOrderWithoutAssignedSupervisor(order);
    if (!ownerOk) return false;

    // Supervisor deletion is intentionally restricted to the pre-approval stage only.
    // After supervisor approval, the order must move through return/reject workflow instead of deletion.
    const preApprovalStatuses = ['pending', 'pending_supervisor_approval', 'returned_to_supervisor'];
    const alreadyApproved = order.supervisorStatus === 'supervisor_approved' ||
        !!order.supervisorApprovedAt ||
        ['supervisor_approved', 'market_manager_pending', 'market_manager_approved', 'finance_pending', 'finance_approved', 'orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'].includes(status);

    return preApprovalStatuses.includes(status) && !alreadyApproved;
}

async function confirmSupervisorDeleteOrder(orderId, order = {}, action = 'supervisor_order_soft_deleted') {
    if (!canCurrentSupervisorDeleteOrder(order)) {
        showToast('حذف المشرف مسموح فقط قبل موافقة المشرف. بعد الموافقة استخدم الإرجاع حسب مسار العمل.', 'warning');
        return;
    }
    const refLabel = orderId ? orderId.substring(0, 6).toUpperCase() : '';
    const ok = await window.DadDialog.confirm(`تحذير: سيتم حذف الطلبية ${refLabel} كحذف ناعم مع حفظ سجلها في Firebase. هل تريد المتابعة؟`);
    if (!ok) return;
    await softDeleteOrderBySupervisor(orderId, order, action);
    showToast('تم حذف الطلبية من مسار العمل.', 'success');
}

async function approveOrderBySupervisor(orderId, order = {}, action = 'supervisor_approved') {
    await updateOrderWithAudit(orderId, {
        status: "market_manager_pending",
        workflowStage: "market_manager",
        supervisorStatus: "supervisor_approved",
        supervisorApprovedBy: currentManagerName || 'Supervisor',
        supervisorApprovedAt: new Date(),
        marketManagerStatus: "market_manager_pending"
    }, buildAuditEntry(action, currentManagerName || 'Supervisor', 'supervisor', { status: order.status || 'pending' }, { status: 'market_manager_pending' }));
}

function softDeleteOrderBySupervisor(orderId, order = {}, action = 'supervisor_order_soft_deleted') {
    return updateOrderWithAudit(orderId, {
        status: 'deleted_by_supervisor',
        workflowStage: 'deleted',
        deletedBySupervisor: currentManagerName || 'Supervisor',
        deletedAt: new Date(),
        supervisorStatus: 'deleted_by_supervisor'
    }, buildAuditEntry(action, currentManagerName || 'Supervisor', 'supervisor', { status: order.status || '' }, { status: 'deleted_by_supervisor' }, 'Soft delete only - Firebase document preserved'));
}

async function promptRequiredReturnNote(message) {
    const note = await window.DadDialog.prompt(message, '');
    if (note === null) return null;
    if (!note.trim()) {
        showToast('الملاحظة إجبارية عند إرجاع الطلبية.', 'warning');
        return null;
    }
    return note.trim();
}

async function supervisorReturnToRep(orderId, order = {}) {
    const reason = await promptRequiredReturnNote('اكتب ملاحظة الإرجاع للمندوب:');
    if (reason === null) return;
    const current = order && Object.keys(order).length ? order : {}; 
    await updateOrderWithAudit(orderId, {
        status: 'returned_to_rep',
        workflowStage: 'representative',
        supervisorStatus: 'returned_to_rep',
        returnReason: reason,
        returnTarget: 'representative',
        returnedBy: currentManagerName || 'Supervisor',
        returnedByRole: 'supervisor',
        returnedAt: new Date()
    }, buildAuditEntry('supervisor_returned_to_rep', currentManagerName || 'Supervisor', 'supervisor', { status: current.status || '' }, { status: 'returned_to_rep', returnReason: reason }, reason));
    showToast('تم إرجاع الطلبية للمندوب مع تسجيل الملاحظة.', 'success');
}

function canRepresentativeEditReturnedOrder(order = {}) {
    return (order.status || '') === 'returned_to_rep' && String(order.repId || '') === String(currentRepId || '');
}

function setDefaultMyOrdersFilters() {
    const fromInput = getEl('myOrdersDateFrom');
    const toInput = getEl('myOrdersDateTo');
    if (fromInput && !fromInput.value) fromInput.value = getFirstDayOfCurrentMonth();
    if (toInput && !toInput.value) toInput.value = toDateInputValue(new Date());
}

function createProductItemFromRow(row) {
    const input = row.querySelector('.product-input');
    const selectedProduct = productsList.find(prod => prod.name === input?.value.trim());
    return {
        name: input?.value || '',
        productCode: input?.dataset?.productCode || selectedProduct?.productCode || selectedProduct?.product_code || selectedProduct?.code || '',
        qty: row.querySelector('.qty-input')?.value || 0,
        bonus: row.querySelector('.bonus-input')?.value || 0,
        price: row.querySelector('.price-cell')?.innerText || 0,
        total: row.querySelector('.row-total')?.innerText || 0,
        note: row.querySelector('.item-note-input')?.value.trim() || '',
        isReservedItem: row.dataset.reservedItem === 'true'
    };
}

function buildFlatOrderExportRows(orders) {
    const flatData = [];
    orders.forEach(order => {
        const dateStr = formatDateTime(order.createdAt);
        const items = Array.isArray(order.items) ? order.items : [];
        items.forEach(item => {
            const qty = parseAppNumber(item.qty);
            const bonus = parseAppNumber(item.bonus);
            flatData.push({
                "التاريخ": dateStr,
                "المندوب": order.repName || "غير معروف",
                "كود الصيدلية": getPharmacyCodeFromOrder(order),
                "الصيدلية": order.pharmacyName || "غير معروف",
                "كود المنتج": getProductCodeFromItem(item),
                "الصنف": item.name || "-",
                "الكمية": qty,
                "البونص": bonus,
                "نسبة البونص": (qty > 0 && bonus > 0) ? `${Math.round((bonus / qty) * 100)}%` : "0%",
                "السعر": parseAppNumber(item.price),
                "المجموع الفرعي": parseAppNumber(item.total),
                "ملاحظة الصنف": item.note || "-",
                "الاجمالي الكلي": parseAppNumber(order.grandTotal),
                "ملاحظة الطلبية": order.orderNote || "-",
                "الحالة": getWorkflowStatusLabel(getEffectiveOrderStatus(order))
            });
        });
    });
    return flatData;
}

function getSelectedOrderIds(selector) {
    return Array.from(document.querySelectorAll(`${selector}:checked`)).map(cb => cb.value).filter(Boolean);
}

async function getOrdersForPrint(ids, existingOrders = []) {
    const byId = new Map(existingOrders.map(order => [order.id, order]));
    const orders = [];
    for (const id of ids) {
        // Read the saved order at print time; the list can contain an older snapshot.
        const orderDoc = await getDoc(doc(db, 'orders', id));
        if (orderDoc.exists()) orders.push({ id: orderDoc.id, ...orderDoc.data() });
        else if (byId.has(id)) orders.push(byId.get(id));
    }
    return orders;
}

function escapePrintHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function getPrintableItemBonus(item = {}) {
    return parseAppNumber(item.bonus ?? item.bonusQty ?? item.freeQty ?? item.free ?? 0);
}

function buildPrintableOrder(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const rows = items.map((item, index) => `
        <tr>
            <td>${index + 1}</td>
            <td>${escapePrintHtml(getProductCodeFromItem(item))}</td>
            <td class="item-name">${escapePrintHtml(item.name || '-')}</td>
            <td>${parseAppNumber(item.qty).toLocaleString('en-US')}</td>
            <td>${getPrintableItemBonus(item).toLocaleString('en-US')}</td>
            <td>${parseAppNumber(item.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td>${parseAppNumber(item.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td>${escapePrintHtml(item.note || '-')}</td>
        </tr>
    `).join('');

    return `
        <section class="print-order-page">
            <header class="print-header">
                <img src="${COMPANY_LOGO_URL}" alt="Dar Al Dawaa Logo">
                <div>
                    <h1>طلبية عميل</h1>
                    <p>نسخة جاهزة للإرسال إلى العميل</p>
                </div>
                <div class="print-order-ref">
                    <span>رقم الطلب</span>
                    <strong>${escapePrintHtml((order.id || '').substring(0, 8).toUpperCase())}</strong>
                </div>
            </header>
            <div class="print-info-grid">
                <div><span>آخر تحديث</span><strong>${escapePrintHtml(formatOrderLastAction(order))}</strong></div>
                <div><span>المندوب</span><strong>${escapePrintHtml(order.repName || '-')}</strong></div>
                <div><span>العميل / الصيدلية</span><strong>${escapePrintHtml(order.pharmacyName || '-')}</strong></div>
                <div><span>كود الصيدلية</span><strong>${escapePrintHtml(getPharmacyCodeFromOrder(order) || '-')}</strong></div>
                <div><span>الحالة</span><strong>${getWorkflowStatusLabel(getEffectiveOrderStatus(order))}</strong></div>
                <div><span>الإجمالي</span><strong>${parseAppNumber(order.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} د.ا</strong></div>
            </div>
            <table class="print-items-table">
                <thead>
                    <tr>
                        <th>#</th><th>كود المنتج</th><th>الصنف</th><th>الكمية</th><th>البونص</th><th>السعر</th><th>المجموع</th><th>ملاحظة</th>
                    </tr>
                </thead>
                <tbody>${rows || '<tr><td colspan="8">لا توجد أصناف محفوظة على هذه الطلبية.</td></tr>'}</tbody>
            </table>
            <div class="print-note-box">
                <span>ملاحظات الطلبية</span>
                <p>${escapePrintHtml(order.orderNote || 'لا توجد ملاحظات.')}</p>
            </div>
            <footer class="print-footer">
                <span>Dar Al Dawaa / DAD Group</span>
                <span>تمت الطباعة من نظام الطلبيات</span>
            </footer>
        </section>
    `;
}

async function printSelectedOrders(checkboxSelector, existingOrders = []) {
    const ids = getSelectedOrderIds(checkboxSelector);
    if (ids.length === 0) return showToast('اختر طلبية واحدة على الأقل للطباعة.', 'warning');
    try {
        const orders = await getOrdersForPrint(ids, existingOrders);
        if (orders.length === 0) return showToast('لم يتم العثور على الطلبيات المحددة.', 'error');
        const printable = orders.map(buildPrintableOrder).join('');
        const printWindow = window.open('', '_blank', 'width=1100,height=800');
        if (!printWindow) return showToast('المتصفح منع نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.', 'warning');
        printWindow.document.open();
        printWindow.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>طباعة الطلبيات</title><style>
            @page { size: A4; margin: 12mm; }
            * { box-sizing: border-box; }
            body { margin: 0; font-family: Cairo, Arial, sans-serif; color: #0f172a; background: #fff; }
            .print-order-page { min-height: 273mm; page-break-after: always; display: flex; flex-direction: column; gap: 14px; }
            .print-order-page:last-child { page-break-after: auto; }
            .print-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 3px solid #099999; padding-bottom: 14px; }
            .print-header img { width: 112px; max-height: 58px; object-fit: contain; }
            .print-header h1 { margin: 0; color: #0f3b5c; font-size: 24px; }
            .print-header p { margin: 4px 0 0; color: #64748b; font-weight: 700; }
            .print-order-ref { text-align: center; border: 1px solid #cbd5e1; border-radius: 14px; padding: 10px 14px; min-width: 120px; }
            .print-order-ref span, .print-info-grid span, .print-note-box span { display:block; color: #64748b; font-size: 12px; font-weight: 800; }
            .print-order-ref strong { display:block; margin-top:4px; color:#099999; font-size:18px; }
            .print-info-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
            .print-info-grid div { border: 1px solid #e2e8f0; background: #f8fafc; border-radius: 12px; padding: 10px 12px; }
            .print-info-grid strong { display:block; margin-top: 4px; font-size: 13px; color:#0f172a; }
            .print-items-table { width: 100%; border-collapse: collapse; font-size: 12px; }
            .print-items-table th { background: #0f3b5c; color: white; padding: 8px; border: 1px solid #0f3b5c; }
            .print-items-table td { padding: 8px; border: 1px solid #cbd5e1; vertical-align: top; text-align: center; }
            .print-items-table .item-name { text-align: right; font-weight: 800; }
            .print-note-box { border: 1px solid #fcd34d; background: #fffbeb; border-radius: 12px; padding: 12px; margin-top: auto; }
            .print-note-box p { margin: 6px 0 0; line-height: 1.7; }
            .print-footer { display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 10px; color:#64748b; font-size: 11px; font-weight: 700; }
            @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
            @media (max-width: 700px) { .print-info-grid { grid-template-columns: 1fr; } .print-header { align-items:flex-start; flex-direction:column; } .print-items-table { font-size: 11px; } }
        </style></head><body>${printable}<script>window.onload = () => { window.focus(); window.print(); };<\/script></body></html>`);
        printWindow.document.close();
        recordPrintHistoryForOrders(orders, 'selected_orders_print').catch(error => console.warn('Print history could not be saved', error));
    } catch (error) {
        console.error('Print error:', error);
        showToast('تعذر تجهيز الطباعة.', 'error');
    }
}

function saveAdminSession(name, type, remember) {
    const session = { name, type, token: btoa(encodeURIComponent(`${name}:${Date.now()}`)), savedAt: Date.now(), remember: !!remember };
    const target = remember ? localStorage : sessionStorage;
    target.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
    const other = remember ? sessionStorage : localStorage;
    other.removeItem(ADMIN_SESSION_KEY);
    LEGACY_ADMIN_KEYS.forEach(key => { localStorage.removeItem(key); sessionStorage.removeItem(key); });
    return session;
}

function getAdminSession() {
    let raw = localStorage.getItem(ADMIN_SESSION_KEY);
    let source = 'local';
    if (!raw) { raw = sessionStorage.getItem(ADMIN_SESSION_KEY); source = 'session'; }
    if (!raw) {
        const legacyName = localStorage.getItem('managerName') || sessionStorage.getItem('managerName');
        const legacyType = localStorage.getItem('adminType') || sessionStorage.getItem('adminType');
        const legacyToken = localStorage.getItem('authToken') || sessionStorage.getItem('authToken');
        if (legacyName && legacyType && legacyToken) return saveAdminSession(legacyName, legacyType, !!localStorage.getItem('authToken'));
        return null;
    }
    try {
        const parsed = JSON.parse(raw);
        if (!parsed.name || !parsed.type || !parsed.token) throw new Error('Invalid admin session');
        if (source === 'local' && Date.now() - (parsed.savedAt || 0) > ADMIN_SESSION_TTL) { localStorage.removeItem(ADMIN_SESSION_KEY); return null; }
        return parsed;
    } catch (error) {
        localStorage.removeItem(ADMIN_SESSION_KEY);
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
        return null;
    }
}

function clearAdminSession() {
    localStorage.removeItem(ADMIN_SESSION_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    LEGACY_ADMIN_KEYS.forEach(key => { localStorage.removeItem(key); sessionStorage.removeItem(key); });
}

function getCurrentFilteredAllOrders() {
    const selections = synchronizeSupervisorCascadingFilters('all');
    const fromVal = getEl('managerFilterFrom')?.value;
    const toVal = getEl('managerFilterTo')?.value;
    const source = allOrdersRangeData.length ? allOrdersRangeData : allOrdersData;
    const filtered = source.filter(order => supervisorOrderMatchesSelections(order, selections, null, fromVal, toVal));
    return sortSupervisorOrders(filtered, 'all');
}

function goToLogin() { window.location.href = 'login.html'; }

function getRememberedRepSession() {
    try {
        const session = JSON.parse(localStorage.getItem(REP_SESSION_KEY) || `null`);
        if (!session) return null;
        if (!session.repId || !session.repName || session.remember !== true ||
            !Number.isFinite(session.savedAt) || session.savedAt > Date.now() ||
            Date.now() - session.savedAt > ADMIN_SESSION_TTL) {
            localStorage.removeItem(REP_SESSION_KEY);
            return null;
        }
        return session;
    } catch (_) { localStorage.removeItem(REP_SESSION_KEY); return null; }
}
function saveRepSession(repId, repName, remember) {
    sessionStorage.setItem(`repId`, repId);
    sessionStorage.setItem(`repName`, repName);
    if (remember === true) {
        localStorage.setItem(REP_SESSION_KEY, JSON.stringify({ repId, repName, remember: true, savedAt: Date.now() }));
    } else {
        const previous = getRememberedRepSession();
        if (remember === false || (previous && previous.repId !== repId)) localStorage.removeItem(REP_SESSION_KEY);
    }
}
function loadRepSession() {
    let id = sessionStorage.getItem(`repId`);
    let name = sessionStorage.getItem(`repName`);
    if ((!id || !name) && sessionStorage.getItem(`adminOrderMode`) !== `1`) {
        const remembered = getRememberedRepSession();
        if (remembered) {
            id = remembered.repId; name = remembered.repName;
            saveRepSession(id, name);
        }
    }
    if (id && name) {
        currentRepId = id;
        currentRepName = name;
        return true;
    }
    return false;
}
function clearRepSession() {
    sessionStorage.removeItem(`repId`);
    sessionStorage.removeItem(`repName`);
    localStorage.removeItem(REP_SESSION_KEY);
}

const repSelect = document.getElementById('repSelect');
const pharmacyInput = document.getElementById('pharmacyInput');
const startOrderBtn = document.getElementById('startOrderBtn');
const orderBody = document.getElementById('orderBody');
const addRowBtn = document.getElementById('addRowBtn');

if (addRowBtn) addRowBtn.onclick = () => {
    const productInputs = document.querySelectorAll('#orderBody .product-input');
    if (productInputs.length > 0) {
        const lastInput = productInputs[productInputs.length - 1];
        if (lastInput.value.trim() === "") {
            showToast("الرجاء اختيار الصنف الحالي أولاً قبل إضافة صنف جديد.", "warning");
            lastInput.focus(); 
            return;
        }
    }
    addNewRow();
};

getEl(`orderNoteInput`)?.addEventListener(`input`, autoSaveDraft);

const grandTotalEl = document.getElementById('grandTotal');
const submitOrderBtn = document.getElementById('submitOrderBtn');
const detailsModal = document.getElementById('detailsModal');
const modalItemsBody = document.getElementById('modalItemsBody');

function getManagerName(repName) {
    const exactMatch = repManagerMap[repName];
    if (exactMatch) return exactMatch;
    const normalizedRepName = normalizeOperationalRepName(repName);
    const matchedEntry = Object.entries(repManagerMap)
        .find(([name]) => normalizeOperationalRepName(name) === normalizedRepName);
    return matchedEntry?.[1] || "غير محدد";
}

function canPlaceSupervisorOrderFor(repName, managerName) {
    if (!repName || !managerName) return false;
    const assignedManager = getManagerName(repName);
    if (assignedManager === managerName) return true;
    return assignedManager === `غير محدد` &&
        normalizeOperationalRepName(repName) === `اخرين` &&
        SUPERVISOR_TARGET_NAMES.includes(managerName);
}

function getSupervisorOrderSelection() {
    if (sessionStorage.getItem(`adminOrderMode`) !== `1`) return null;
    const session = getAdminSession();
    if (session?.type !== `manager`) return null;
    try {
        const rep = JSON.parse(sessionStorage.getItem(`supervisorOrderRep`));
        if (!rep?.id || rep.token !== session.token || !canPlaceSupervisorOrderFor(rep.name, session.name)) return null;
        return { rep, managerName: session.name };
    } catch {
        return null;
    }
}

function canPlaceSupervisorOrderAt(pharmacy, selection) {
    if (!pharmacy || !selection || String(pharmacy.rep_id) !== selection.rep.id) return false;
    const repName = getOperationalRepNameForPharmacy(pharmacy, selection.rep.name);
    return getManagerName(repName) === selection.managerName;
}

function finishSupervisorOrder() {
    sessionStorage.removeItem(`supervisorOrderRep`);
    sessionStorage.removeItem(`adminOrderMode`);
    sessionStorage.removeItem(`activeOrderContext`);
    window.location.href = `supervisor.html`;
}

function setupAutocomplete(inputEl, suggestionsEl, dataArray, onSelectCallback) {
    inputEl._autocompleteData = dataArray;
    inputEl._autocompleteCallback = onSelectCallback;
    
    if (inputEl._hasAutocomplete) return;
    inputEl._hasAutocomplete = true;

    let currentFocus = -1;

    function showList() {
        const data = inputEl.classList.contains('product-input') ? selectableOrderProductNames() : (inputEl._autocompleteData || []);
        const cb = inputEl._autocompleteCallback;
        const val = inputEl.value.trim().toLowerCase();
        
        suggestionsEl.innerHTML = '';
        currentFocus = -1;

        const filtered = val ? data.filter(item => item.toLowerCase().includes(val)) : data;

        if (filtered.length > 0) {
            filtered.forEach((item) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item';
                div.style.padding = '8px 12px';
                div.style.cursor = 'pointer';
                div.style.borderBottom = '1px solid #eee';
                div.style.backgroundColor = '#ffffff';
                div.style.color = '#000000';
                div.style.textAlign = 'right';
                div.style.fontSize = '14px';
                
                div.onmouseover = () => div.style.backgroundColor = '#f0f8ff';
                div.onmouseout = () => { if (!div.classList.contains('autocomplete-active')) div.style.backgroundColor = '#ffffff'; };

                if (val) {
                    const matchIndex = item.toLowerCase().indexOf(val);
                    if (matchIndex >= 0) {
                        const before = item.substring(0, matchIndex);
                        const match = item.substring(matchIndex, matchIndex + val.length);
                        const after = item.substring(matchIndex + val.length);
                        div.innerHTML = before + '<strong style="color:#004a99;">' + match + '</strong>' + after;
                    } else { div.innerText = item; }
                } else { div.innerText = item; }

                div.addEventListener('click', function(e) {
                    e.preventDefault();
                    inputEl.value = item;
                    suggestionsEl.style.display = 'none';
                    if (cb) cb(item);
                    inputEl.dispatchEvent(new Event('input')); 
                });
                suggestionsEl.appendChild(div);
            });

            const rect = inputEl.getBoundingClientRect();
            suggestionsEl.style.position = 'absolute';
            suggestionsEl.style.top = (inputEl.offsetTop + inputEl.offsetHeight) + 'px';
            suggestionsEl.style.left = inputEl.offsetLeft + 'px';
            suggestionsEl.style.width = rect.width + 'px';
            suggestionsEl.style.zIndex = '9999999';
            suggestionsEl.style.backgroundColor = '#ffffff';
            suggestionsEl.style.border = '1px solid #ccc';
            suggestionsEl.style.borderRadius = '4px';
            suggestionsEl.style.boxShadow = '0 4px 6px rgba(0,0,0,0.1)';
            suggestionsEl.style.maxHeight = '200px';
            suggestionsEl.style.overflowY = 'auto';
            suggestionsEl.style.display = 'block';
        } else { suggestionsEl.style.display = 'none'; }
    }

    inputEl.addEventListener('input', showList);
    inputEl.addEventListener('click', showList);
    inputEl.addEventListener('focus', showList);

    inputEl.addEventListener('keydown', function(e) {
        if (suggestionsEl.style.display === 'none') return;
        const items = suggestionsEl.getElementsByClassName('autocomplete-item');
        if (e.key === 'ArrowDown') { currentFocus++; if (currentFocus >= items.length) currentFocus = 0; setActive(items); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { currentFocus--; if (currentFocus < 0) currentFocus = items.length - 1; setActive(items); e.preventDefault(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (currentFocus > -1 && items[currentFocus]) items[currentFocus].click(); else if (items.length === 1) items[0].click(); }
    });

    function setActive(items) { 
        for (let i=0; i<items.length; i++) {
            items[i].classList.remove('autocomplete-active'); 
            items[i].style.backgroundColor = '#ffffff';
        }
        if (items[currentFocus]) { 
            items[currentFocus].classList.add('autocomplete-active'); 
            items[currentFocus].style.backgroundColor = '#e6f2ff';
            items[currentFocus].scrollIntoView({ block: 'nearest', behavior: 'smooth' }); 
        } 
    }

    document.addEventListener('click', function(e) { 
        if (!inputEl.contains(e.target) && !suggestionsEl.contains(e.target)) {
            suggestionsEl.style.display = 'none'; 
        }
    });

    suggestionsEl.addEventListener('mousedown', function(e) { e.preventDefault(); });
}


function showRepresentativeHome() {
    if (!currentRepId && !loadRepSession()) return goToLogin();
    const userInfo = getEl(`userInfo`);
    if (userInfo) userInfo.style.display = `flex`;
    if (getEl(`currentRepName`)) getEl(`currentRepName`).innerHTML = `<i class="ph ph-user"></i> المندوب: <b>${escapePrintHtml(currentRepName)}</b>`;
    document.body.dataset.repTab = `my-orders`;
    document.querySelectorAll(`.screen`).forEach(screen => screen.style.display = `none`);
    if (getEl(`myOrdersScreen`)) getEl(`myOrdersScreen`).style.display = `block`;
    document.querySelectorAll(`.btn-tab`).forEach(button => button.classList.remove(`active`));
    getEl(`navMyOrdersBtn`)?.classList.add(`active`);
    const fab = getEl(`newOrderFab`);
    if (fab) fab.style.display = `flex`;
    loadMyOrders();
}

async function openOrderPharmacyPicker() {
    if (!currentRepId && !loadRepSession()) return goToLogin();
    const selection = isAdmin ? getSupervisorOrderSelection() : null;
    if (isAdmin && !selection) return finishSupervisorOrder();
    if (!isAdmin && !await ensureForecastBeforeOrder(currentRepId)) return;
    const modal = getEl(`orderPharmacyModal`);
    const input = getEl(`orderPharmacyInput`);
    const suggestions = getEl(`orderPharmacySuggestions`);
    const confirmButton = getEl(`confirmOrderPharmacyBtn`);
    if (!modal || !input || !suggestions || !confirmButton) return;

    modal.style.display = `flex`;
    input.value = ``;
    input.disabled = true;
    input.placeholder = `جاري تحميل الصيدليات...`;
    input.classList.remove(`input-error`);
    confirmButton.disabled = true;
    suggestions.innerHTML = ``;
    currentPharmaciesData = [];

    try {
        const pharmaciesQuery = query(collection(db, `pharmacies`), where(`rep_id`, `==`, currentRepId));
        const snap = await getDocs(pharmaciesQuery);
        const names = [];
        snap.forEach(pharmacyDoc => {
            const pharmacy = { id: pharmacyDoc.id, ...pharmacyDoc.data() };
            if (selection && !canPlaceSupervisorOrderAt(pharmacy, selection)) return;
            currentPharmaciesData.push(pharmacy);
            if (pharmacy.name) names.push(pharmacy.name);
        });
        names.sort((left, right) => left.localeCompare(right, `ar`));
        setupAutocomplete(input, suggestions, names, () => {
            input.classList.remove(`input-error`);
            confirmButton.disabled = false;
        });
        input.disabled = false;
        input.placeholder = names.length ? `ابحث باسم الصيدلية...` : `لا توجد صيدليات مرتبطة بهذا المندوب`;
        if (names.length) input.focus();
    } catch (error) {
        console.error(`تعذر تحميل صيدليات المندوب:`, error);
        input.placeholder = `تعذر تحميل الصيدليات، حاول مرة أخرى`;
        showToast(`تعذر تحميل الصيدليات المرتبطة بالمندوب.`, `error`);
    }
}

function closeOrderPharmacyPicker() {
    const modal = getEl(`orderPharmacyModal`);
    if (modal) modal.style.display = `none`;
}

function validateOrderPharmacySelection() {
    const input = getEl(`orderPharmacyInput`);
    const confirmButton = getEl(`confirmOrderPharmacyBtn`);
    if (!input || !confirmButton) return null;
    const selectedName = input.value.trim();
    const selectedPharmacy = currentPharmaciesData.find(pharmacy => pharmacy.name === selectedName) || null;
    input.classList.toggle(`input-error`, !!selectedName && !selectedPharmacy);
    confirmButton.disabled = !selectedPharmacy;
    return selectedPharmacy;
}

getEl(`newOrderFab`)?.addEventListener(`click`, () => openOrderPharmacyPicker());
getEl(`closeOrderPharmacyModal`)?.addEventListener(`click`, closeOrderPharmacyPicker);
getEl(`orderPharmacyModal`)?.addEventListener(`click`, event => {
    if (event.target === getEl(`orderPharmacyModal`)) closeOrderPharmacyPicker();
});
getEl(`orderPharmacyInput`)?.addEventListener(`input`, validateOrderPharmacySelection);
getEl(`orderPharmacyInput`)?.addEventListener(`blur`, validateOrderPharmacySelection);
getEl(`confirmOrderPharmacyBtn`)?.addEventListener(`click`, () => {
    const selectedPharmacy = validateOrderPharmacySelection();
    if (!selectedPharmacy) return showToast(`الرجاء اختيار صيدلية صحيحة من القائمة.`, `warning`);

    const selection = isAdmin ? getSupervisorOrderSelection() : null;
    if (isAdmin && !selection) return finishSupervisorOrder();
    if (selection && !canPlaceSupervisorOrderAt(selectedPharmacy, selection)) {
        return showToast(`هاي الصيدلية خارج نطاق مندوبيك.`, `warning`);
    }
    const baseRepName = selection?.rep.name || sessionStorage.getItem(`repName`) || currentRepName || ``;
    currentRepName = getOperationalRepNameForPharmacy(selectedPharmacy, baseRepName);
    currentPharmacyName = selectedPharmacy.name || ``;
    currentPharmacyCode = selectedPharmacy.pharmacyCode || selectedPharmacy.pharmacy_code || selectedPharmacy.customerCode || ``;
    currentPharmacyId = selectedPharmacy.id || ``;
    if (!selection) saveRepSession(currentRepId, currentRepName);
    sessionStorage.setItem(`activeOrderContext`, JSON.stringify({
        repId: currentRepId,
        repName: currentRepName,
        pharmacyName: currentPharmacyName,
        pharmacyCode: currentPharmacyCode,
        pharmacyId: currentPharmacyId,
        isAdminOrder: Boolean(selection)
    }));
    closeOrderPharmacyPicker();
    window.location.href = `order.html`;
});


function scheduleLocalCacheWrite(key, timeKey, payload) {
    const writeCache = () => {
        try {
            localStorage.setItem(key, JSON.stringify(payload));
            localStorage.setItem(timeKey, Date.now().toString());
        } catch (error) {
            console.warn(`تعذر تحديث الكاش المحلي، وسيستمر النظام بالعمل من Firestore.`, error);
        }
    };
    if (`requestIdleCallback` in window) {
        window.requestIdleCallback(writeCache, { timeout: 1200 });
    } else {
        setTimeout(writeCache, 0);
    }
}

function collectActiveRepKeysFromSnapshot(pharmaciesSnap) {
    const ids = new Set();
    const names = new Set();
    pharmaciesSnap.forEach(item => {
        const data = item.data() || {};
        const repId = String(data.rep_id || data.repId || ``).trim();
        const repName = String(data.repName || data.rep_name || data.rep || ``).trim().toLocaleLowerCase();
        if (repId) ids.add(repId);
        if (repName) names.add(repName);
    });
    return { ids: [...ids], names: [...names] };
}

function populateLoginRepresentativeSelect(repsData = []) {
    if (!repSelect) return;
    repSelect.innerHTML = '<option value="">-- اختر المندوب --</option>';
    repsData.forEach(rep => {
        const opt = document.createElement('option');
        opt.value = rep.id;
        opt.textContent = rep.name;
        repSelect.appendChild(opt);
    });
    const lastRepId = localStorage.getItem('dad_last_rep_id');
    if (lastRepId && Array.from(repSelect.options).some(opt => opt.value === lastRepId)) {
        repSelect.value = lastRepId;
        repSelect.dispatchEvent(new Event('change'));
    }
}

async function loadLoginInitialData() {
    normalizeLoginUrlAfterSwitch();
    if (repSelect) {
        repSelect.innerHTML = '<option value="">⏳ جاري تحميل البيانات...</option>';
        repSelect.disabled = true;
    }

    const CACHE_KEY = 'dad_login_reps_cache_v1';
    const CACHE_TIME_KEY = 'dad_login_reps_cache_time_v1';
    const CACHE_EXPIRY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    let repsData = [];
    let activeRepIds = [];
    let activeRepNames = [];
    let loadedFromCache = false;

    try {
        const cached = localStorage.getItem(CACHE_KEY);
        const cacheTime = Number(localStorage.getItem(CACHE_TIME_KEY) || 0);
        if (cached && cacheTime && now - cacheTime < CACHE_EXPIRY) {
            const parsed = JSON.parse(cached);
            repsData = Array.isArray(parsed.reps) ? parsed.reps : [];
            activeRepIds = Array.isArray(parsed.activeRepIds) ? parsed.activeRepIds : [];
            activeRepNames = Array.isArray(parsed.activeRepNames) ? parsed.activeRepNames : [];
            loadedFromCache = repsData.length > 0;
        }
    } catch (error) {
        console.warn(`تعذر قراءة كاش الدخول، سيتم تحميل البيانات مباشرة.`, error);
    }

    if (!loadedFromCache) {
        const [repsSnap, pharmaciesSnap] = await Promise.all([
            getDocs(collection(db, `reps`)),
            getDocs(collection(db, `pharmacies`))
        ]);
        repsSnap.forEach(docSnap => repsData.push({ id: docSnap.id, ...docSnap.data() }));
        const active = collectActiveRepKeysFromSnapshot(pharmaciesSnap);
        activeRepIds = active.ids;
        activeRepNames = active.names;
    }

    const activeIdSet = new Set(activeRepIds.map(value => String(value || ``)));
    const activeNameSet = new Set(activeRepNames.map(value => String(value || ``).trim().toLocaleLowerCase()));
    repsData = repsData.filter(rep => {
        const repNameKey = String(rep.name || ``).trim().toLocaleLowerCase();
        return activeIdSet.has(String(rep.id || ``)) || activeNameSet.has(repNameKey);
    });

    populateLoginRepresentativeSelect(repsData);
    if (!loadedFromCache) {
        scheduleLocalCacheWrite(CACHE_KEY, CACHE_TIME_KEY, { reps: repsData, activeRepIds, activeRepNames });
    }
    await bootstrapPage();
    if (repSelect) repSelect.disabled = false;
}

async function loadOrderInitialData() {
    try { await loadBonusConfiguration(); } catch (error) { console.error(`Bonus configuration unavailable`, error); }
    // صفحة المندوب تحتاج قائمة الأصناف فقط عند تحميلها؛ الصيدليات تُجلب عند فتح زر FAB.
    // تجنب تحميل كل المندوبين وكل الصيدليات هنا يقلل زمن فتح الصفحة وعمليات IndexedDB.
    await loadRepManagerAssignments();
    const CACHE_KEY = 'dad_order_products_cache_v1';
    const CACHE_TIME_KEY = 'dad_order_products_cache_time_v1';
    const CACHE_EXPIRY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    let prodsData = [];
    let loadedFromCache = false;

    try {
        const cached = localStorage.getItem(CACHE_KEY);
        const cacheTime = Number(localStorage.getItem(CACHE_TIME_KEY) || 0);
        if (cached && cacheTime && now - cacheTime < CACHE_EXPIRY) {
            const parsed = JSON.parse(cached);
            prodsData = Array.isArray(parsed.products) ? parsed.products : [];
            loadedFromCache = prodsData.length > 0;
        }
    } catch (error) {
        console.warn(`تعذر قراءة كاش الأصناف، سيتم تحميلها مباشرة.`, error);
    }

    if (!loadedFromCache) {
        const prodSnap = await getDocs(collection(db, `products`));
        prodSnap.forEach(docSnap => prodsData.push({ id: docSnap.id, ...docSnap.data() }));
        scheduleLocalCacheWrite(CACHE_KEY, CACHE_TIME_KEY, { products: prodsData });
    }

    productsList = prodsData.map(prod => ({
        ...prod,
        productCode: prod.productCode || prod.product_code || prod.code || ''
    }));
    productsList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    await bootstrapPage();
}

async function loadInitialData() {
    try {
        if (APP_PAGE === `monthly-export`) return await runMonthlyExport();
        if (APP_PAGE === 'login') return await loadLoginInitialData();
        if (APP_PAGE === 'order') return await loadOrderInitialData();
        await loadRepManagerAssignments();
        if (repSelect) {
            repSelect.innerHTML = '<option value="">⏳ جاري تحميل البيانات...</option>';
            repSelect.disabled = true;
        }

        const CACHE_KEY = 'dad_app_cache_20260625_report_logic_cache_fix1';
        const CACHE_TIME_KEY = 'dad_app_cache_time_20260625_report_logic_cache_fix1';
        const CACHE_EXPIRY = 24 * 60 * 60 * 1000;
        const cachedDataStr = localStorage.getItem(CACHE_KEY);
        const cacheTimeStr = localStorage.getItem(CACHE_TIME_KEY);
        const now = new Date().getTime();
        let repsData = [];
        let prodsData = [];
        let activeRepIds = [];
        let activeRepNames = [];
        let cacheNeedsWrite = false;

        if (cachedDataStr && cacheTimeStr && (now - parseInt(cacheTimeStr, 10) < CACHE_EXPIRY)) {
            const parsed = JSON.parse(cachedDataStr);
            repsData = parsed.reps || [];
            prodsData = parsed.products || [];
            activeRepIds = parsed.activeRepIds || [];
            activeRepNames = parsed.activeRepNames || [];
            if (!activeRepIds.length && !activeRepNames.length) {
                const pharmaciesSnap = await getDocs(collection(db, `pharmacies`));
                const active = collectActiveRepKeysFromSnapshot(pharmaciesSnap);
                activeRepIds = active.ids;
                activeRepNames = active.names;
                cacheNeedsWrite = true;
            }
        } else {
            const [repsSnap, prodSnap, pharmaciesSnap] = await Promise.all([
                getDocs(collection(db, `reps`)),
                getDocs(collection(db, `products`)),
                getDocs(collection(db, `pharmacies`))
            ]);
            repsSnap.forEach(d => repsData.push({ id: d.id, ...d.data() }));
            prodSnap.forEach(d => prodsData.push({ id: d.id, ...d.data() }));
            const active = collectActiveRepKeysFromSnapshot(pharmaciesSnap);
            activeRepIds = active.ids;
            activeRepNames = active.names;
            cacheNeedsWrite = true;
        }

        const activeIdSet = new Set(activeRepIds);
        const activeNameSet = new Set(activeRepNames.map(name => String(name || ``).trim().toLocaleLowerCase()));
        repsData = repsData.filter(rep => {
            const repNameKey = String(rep.name || ``).trim().toLocaleLowerCase();
            return activeIdSet.has(String(rep.id || ``)) || activeNameSet.has(repNameKey);
        });

        const activeVisibleNames = new Set(repsData.map(rep => String(rep.name || ``).trim().toLocaleLowerCase()));
        repManagerMap = Object.fromEntries(
            Object.entries(repManagerMap).filter(([repName]) =>
                activeVisibleNames.has(String(repName || ``).trim().toLocaleLowerCase()) || isOthersRepName(repName)
            )
        );

        if (cacheNeedsWrite) {
            scheduleLocalCacheWrite(CACHE_KEY, CACHE_TIME_KEY, {
                reps: repsData,
                products: prodsData,
                activeRepIds,
                activeRepNames
            });
        }

        if (repSelect) {
            repSelect.innerHTML = '<option value="">-- اختر المندوب --</option>';
            repsData.forEach(d => {
                const opt = document.createElement('option');
                opt.value = d.id;
                opt.textContent = d.name;
                repSelect.appendChild(opt);
            });
            const lastRepId = localStorage.getItem('dad_last_rep_id');
            if (APP_PAGE === 'login' && lastRepId && Array.from(repSelect.options).some(opt => opt.value === lastRepId)) {
                repSelect.value = lastRepId;
                repSelect.dispatchEvent(new Event('change'));
            }
        }

        productsList = prodsData.map(prod => ({
            ...prod,
            productCode: prod.productCode || prod.product_code || prod.code || ''
        }));
        productsList.sort((a,b) => (a.name || '').localeCompare(b.name || ''));
        await bootstrapPage(repsData);
    } catch(e) {
        console.error("خطأ في تحميل البيانات الأولية:", e);
        if (repSelect) repSelect.innerHTML = '<option value="">❌ فشل التحميل</option>';
        showToast("حدث خطأ في تحميل البيانات. يرجى تحديث الصفحة.", "error");
    } finally {
        if (repSelect) repSelect.disabled = false;
    }
}

async function bootstrapPage(representatives = []) {
    if (APP_PAGE === `order`) {
        const delegationRequested = sessionStorage.getItem(`adminOrderMode`) === `1`;
        const selection = delegationRequested ? getSupervisorOrderSelection() : null;
        if (delegationRequested && !selection) return finishSupervisorOrder();
        isAdmin = Boolean(selection);
        currentManagerName = selection?.managerName || null;
        if (selection) {
            currentRepId = selection.rep.id;
            currentRepName = selection.rep.name;
            getEl(`mainTabs`).hidden = true;
            getEl(`logoutBtn`).hidden = true;
            getEl(`backToSupervisorBtn`).hidden = false;
            getEl(`userInfo`).style.display = `flex`;
            getEl(`currentRepName`).textContent = `طلبية بالنيابة عن ${currentRepName}`;
        } else if (!loadRepSession()) return goToLogin();

        const ctxRaw = sessionStorage.getItem(`activeOrderContext`);
        if (!ctxRaw) {
            if (selection) {
                getEl(`newOrderFab`).style.display = `flex`;
                await openOrderPharmacyPicker();
            } else showRepresentativeHome();
            return;
        }
        try {
            const ctx = JSON.parse(ctxRaw);
            if (ctx.repId !== currentRepId || Boolean(ctx.isAdminOrder) !== isAdmin) {
                throw new Error(`Order context does not match the active session`);
            }
            currentRepName = ctx.repName;
            currentPharmacyName = ctx.pharmacyName;
            currentPharmacyCode = ctx.pharmacyCode || ``;
            currentPharmacyId = ctx.pharmacyId || ``;
            if (!selection) saveRepSession(currentRepId, currentRepName);
            getEl(`loginScreen`)?.style && (getEl(`loginScreen`).style.display = `none`);
            getEl(`orderScreen`)?.style && (getEl(`orderScreen`).style.display = `block`);
            getEl(`userInfo`)?.style && (getEl(`userInfo`).style.display = `flex`);
            document.body.dataset.repTab = `order`;
            document.querySelectorAll(`.btn-tab`).forEach(button => button.classList.remove(`active`));
            getEl(`navOrderBtn`)?.classList.add(`active`);
            const fab = getEl(`newOrderFab`);
            if (fab) fab.style.display = isAdmin ? `none` : `flex`;
            if (getEl(`currentRepName`)) getEl(`currentRepName`).innerHTML = `<i class="ph ph-user"></i> المندوب: <b>${escapePrintHtml(currentRepName)}</b>`;
            if (getEl(`orderPharmacyName`)) {
                getEl(`orderPharmacyName`).innerHTML = `${escapePrintHtml(currentPharmacyName)}
                    <button id="showPharmHistoryBtn" class="btn-icon" style="font-size: 0.8rem; padding: 4px 8px; margin-right: 10px;" title="تاريخ آخر طلبية">
                        <i class="ph ph-clock-counter-clockwise"></i> السجل
                    </button>`;
                bindPharmacyHistoryButton();
            }
            try {
                await refreshInventoryReservations();
                subscribeInventoryReservations();
            } catch (error) {
                reservationStateReady = false;
                showToast(`تعذر تحميل حالة الأصناف المحجوزة. لن يتم إرسال الطلبية قبل نجاح التحقق.`, `error`);
            }
            if (!restoreSavedDraft() && orderBody && orderBody.children.length === 0) addNewRow();
            syncReservationIndicators();
            if (!selection) loadMyOrders();
        } catch (error) {
            sessionStorage.removeItem(`activeOrderContext`);
            if (selection) finishSupervisorOrder();
            else if (loadRepSession()) showRepresentativeHome();
            else goToLogin();
        }
    }

    if (APP_PAGE === 'supervisor') {
        const adminSession = getAdminSession();
        if (!adminSession || adminSession.type !== 'manager') return goToLogin();
        isAdmin = true;
        currentManagerName = adminSession.name;
        initializeManagerView(adminSession.name, representatives);
    }

    if (APP_PAGE === 'login') {
        const adminSession = getAdminSession();
        const isAdminOrderMode = sessionStorage.getItem('adminOrderMode') === '1';
        if (adminSession && adminSession.remember && !isAdminOrderMode) {
            if (adminSession.type === 'manager') window.location.href = new URLSearchParams(location.search).get(`returnTo`) === `monthly-export` ? `monthly-export.html` : `supervisor.html`;
            if (adminSession.type === 'reports') window.location.href = 'reports.html';
        }
    }
}

function bindPharmacyHistoryButton() {
    const historyBtn = getEl('showPharmHistoryBtn');
    if (!historyBtn) return;

    historyBtn.onclick = async () => {
        showToast('جاري جلب السجل التاريخي للصيدلية...', 'info');
        try {
            const selectedPharmacy = currentPharmacyName;
            const qFilter = query(collection(db, 'orders'), where('pharmacyName', '==', selectedPharmacy));
            const snap = await getDocs(qFilter);
            const history = [];
            snap.forEach(d => history.push({ id: d.id, ...d.data() }));
            if (history.length === 0) {
                showToast('لا توجد طلبيات سابقة لهذه الصيدلية.', 'warning');
                return;
            }

            history.sort((a, b) => (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
            const body = getEl('pharmacyHistoryBody');
            const modal = getEl('pharmacyHistoryModal');
            const productInput = getEl('pharmacyHistoryProductFilter');
            const productOptions = getEl('pharmacyHistoryProductOptions');
            const clearButton = getEl('clearPharmacyHistoryProductFilter');
            const resultCount = getEl('pharmacyHistoryResultCount');
            if (!body || !modal) return;

            const subtitle = getEl('historyModalSubtitle');
            if (subtitle) subtitle.textContent = `صيدلية ${selectedPharmacy}`;
            if (productInput) productInput.value = '';

            if (productOptions) {
                const names = new Set();
                history.forEach(order => getOrderProductNamesForFilter(order).forEach(name => names.add(name)));
                const fragment = document.createDocumentFragment();
                [...names].sort((a, b) => a.localeCompare(b, 'ar')).forEach(name => {
                    const option = document.createElement('option');
                    option.value = name;
                    fragment.appendChild(option);
                });
                productOptions.replaceChildren(fragment);
            }

            const renderHistory = () => {
                const search = (productInput?.value || '').trim().toLocaleLowerCase();
                const visible = history.filter(order =>
                    !search || getOrderProductNamesForFilter(order)
                        .some(name => name.toLocaleLowerCase().includes(search))
                );

                if (resultCount) resultCount.textContent = `عرض ${visible.length} من ${history.length} طلبية`;
                body.replaceChildren();
                if (!visible.length) {
                    const tr = document.createElement('tr');
                    const td = document.createElement('td');
                    td.colSpan = 5;
                    td.className = 'empty-state';
                    td.textContent = 'لا توجد طلبيات تحتوي الصنف المطلوب';
                    tr.appendChild(td);
                    body.appendChild(tr);
                    return;
                }
                visible.forEach(o => {
                    const tr = document.createElement('tr');
                    tr.className = `row-${o.status}`;
                    tr.innerHTML = `
                        <td>${formatOrderLastAction(o)}</td>
                        <td>${escapePrintHtml(o.repName || '-')}</td>
                        <td>${parseAppNumber(o.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2 })} د.ا</td>
                        <td><span class="status-badge ${getEffectiveOrderStatus(o)}">${getWorkflowStatusLabel(getEffectiveOrderStatus(o))}</span></td>
                        <td><button class="action-btn edit-btn btn-view-history" title="عرض التفاصيل"><i class="ph ph-eye"></i></button></td>
                    `;
                    tr.querySelector('.btn-view-history').onclick = () => showOrderDetails(o);
                    body.appendChild(tr);
                });
            };
            if (productInput) productInput.oninput = renderHistory;
            if (clearButton) clearButton.onclick = () => {
                if (productInput) productInput.value = '';
                renderHistory();
                productInput?.focus();
            };
            renderHistory();
            modal.style.display = 'flex';
        } catch (error) {
            console.error('Pharmacy history failed:', error);
            showToast('تعذر جلب السجل، تأكد من الاتصال.', 'error');
        }
    };
}

function restoreSavedDraft() {
    if (!currentRepId || !currentPharmacyName || !getEl('orderBody')) return false;
    try {
        const draftRaw = localStorage.getItem(`draft_${currentRepId}_${currentPharmacyName}`);
        if (!draftRaw) return false;
        const draft = JSON.parse(draftRaw);
        const body = getEl('orderBody');
        body.innerHTML = '';
        if (Array.isArray(draft.items) && draft.items.length > 0) {
            draft.items.forEach(item => addNewRow(item));
        }
        if (getEl('orderNoteInput')) getEl('orderNoteInput').value = draft.note || '';
        updateGrandTotal();
        showToast("تم استرجاع مسودة الطلبية السابقة.", "info");
        return true;
    } catch (error) {
        return false;
    }
}

function printCurrentDraft() {
    const items = [];
    document.querySelectorAll('#orderBody tr').forEach(row => {
        const item = createProductItemFromRow(row);
        if (item.name.trim()) items.push(item);
    });
    if (items.length === 0) return showToast('لا توجد أصناف في المسودة للطباعة.', 'warning');
    const order = {
        id: 'DRAFT',
        repName: currentRepName || '-',
        pharmacyName: currentPharmacyName || '-',
        pharmacyCode: currentPharmacyCode || '',
        createdAt: new Date(),
        status: 'pending',
        items,
        grandTotal: grandTotalEl?.innerText || 0,
        orderNote: getEl('orderNoteInput')?.value || ''
    };
    const previous = currentMyOrdersData;
    currentMyOrdersData = [order];
    printSelectedOrdersFromObjects([order]);
    currentMyOrdersData = previous;
}

function printSelectedOrdersFromObjects(orders) {
    const printable = orders.map(buildPrintableOrder).join('');
    const printWindow = window.open('', '_blank', 'width=1100,height=800');
    if (!printWindow) return showToast('المتصفح منع نافذة الطباعة.', 'warning');
    printWindow.document.open();
    printWindow.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>طباعة مسودة</title><style>@page{size:A4;margin:12mm}body{font-family:Cairo,Arial,sans-serif}.print-order-page{page-break-after:always}.print-header{display:flex;justify-content:space-between;gap:16px;border-bottom:3px solid #099999;padding-bottom:14px}.print-header img{width:112px;object-fit:contain}.print-info-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.print-info-grid div{border:1px solid #e2e8f0;background:#f8fafc;border-radius:12px;padding:10px}.print-info-grid span,.print-note-box span{display:block;color:#64748b;font-size:12px;font-weight:800}.print-items-table{width:100%;border-collapse:collapse;font-size:12px}.print-items-table th{background:#0f3b5c;color:#fff}.print-items-table th,.print-items-table td{padding:8px;border:1px solid #cbd5e1;text-align:center}.item-name{text-align:right;font-weight:800}.print-note-box{border:1px solid #fcd34d;background:#fffbeb;border-radius:12px;padding:12px;margin-top:14px}.print-footer{display:flex;justify-content:space-between;border-top:1px solid #e2e8f0;padding-top:10px;color:#64748b;font-size:11px;font-weight:700}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>${printable}<script>window.onload=()=>{window.focus();window.print();};<\/script></body></html>`);
    printWindow.document.close();
    recordPrintHistoryForOrders(orders, 'draft_or_direct_print').catch(error => console.warn('Print history could not be saved', error));
}

function addNewRow(prefill = null) {
    if (productsList.length === 0) { 
        setTimeout(() => addNewRow(), 500); 
        return; 
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td data-label="الصنف"><div class="autocomplete-wrapper"><input type="text" class="product-input" placeholder="ابحث باسم الصنف..." style="width:100%;" autocomplete="off"><div class="autocomplete-list product-suggestions"></div></div></td>
        <td data-label="الكمية"><input type="number" class="qty-input" value="1" min="1"></td>
        <td data-label="البونص" style="position:relative;"><input type="number" class="bonus-input" value="0" min="0"><span class="bonus-pct" style="font-size:0.75rem; color:var(--primary); font-weight:bold; display:block; text-align:center; margin-top:4px;"></span></td>
        <td data-label="السعر" class="price-cell">0.00</td>
        <td data-label="المجموع" class="row-total">0.00</td>
        <td data-label="ملاحظة"><input type="text" class="item-note-input" placeholder="ملاحظة..." style="width:100%; padding: 8px;"></td> 
        <td data-label="حذف"><button type="button" class="btn-danger del-row"><i class="ph ph-trash"></i></button></td>
    `;
    
    const s = tr.querySelector('.product-input'), 
          sug = tr.querySelector('.product-suggestions'), 
          q = tr.querySelector('.qty-input'), 
          b = tr.querySelector('.bonus-input'),
          p = tr.querySelector('.price-cell'), 
          t = tr.querySelector('.row-total'),
          bPct = tr.querySelector('.bonus-pct');
          
    const productNames = selectableOrderProductNames();
    
    setupAutocomplete(s, sug, productNames, (selectedName) => {
        const selectedProd = productsList.find(prod => prod.name === selectedName);
        if (!selectedProd) return;
        if (isProductHidden(selectedProd)) {
            resetProductRow(tr);
            return showToast('هذا الصنف مخفي عن ادخال الطلبيات حاليا.', 'warning');
        }
        if (!enforceNoMixedOrderForRow(tr, selectedProd)) return;
        tr.regularBonusChanged?.();
        const pr = parseAppNumber(selectedProd.price);
        s.dataset.productCode = selectedProd?.productCode || selectedProd?.product_code || selectedProd?.code || '';
        p.innerText = pr.toFixed(2);
        t.innerText = (pr * q.value).toFixed(2);
        updateGrandTotal();
        syncReservationIndicators();
    });

    s.addEventListener('blur', function() {
        const val = this.value.trim();
        if (val === "") return;
        const isValid = productsList.some(p => p.name === val && !isProductHidden(p));
        if (!isValid) {
            this.classList.add('input-error');
            let err = this.parentNode.querySelector('.inline-error-msg');
            if(!err) { err = document.createElement('span'); err.className="inline-error-msg"; err.innerText="الصنف غير موجود او مخفي حاليا"; this.parentNode.appendChild(err); }
        } else {
            this.classList.remove('input-error');
            const err = this.parentNode.querySelector('.inline-error-msg');
            if(err) err.remove();
            const selectedProd = productsList.find(prod => prod.name === val);
            if (selectedProd) enforceNoMixedOrderForRow(tr, selectedProd);
            tr.regularBonusChanged?.();
        }
    });

    // 💡 ميزة: حساب نسبة البونص تلقائياً
    function calcBonus() {
        const qVal = parseFloat(q.value) || 0;
        const bVal = parseFloat(b.value) || 0;
        if(qVal > 0 && bVal > 0) {
            bPct.innerText = `${Math.round((bVal / qVal) * 100)}% بونص`;
        } else {
            bPct.innerText = "";
        }
    }

    q.oninput = () => { 
        t.innerText = (parseFloat(p.innerText) * q.value).toFixed(2); 
        calcBonus();
        updateGrandTotal(); 
    };
    b.oninput = () => { calcBonus(); updateGrandTotal(); };

    tr.querySelector('.item-note-input').oninput = () => { autoSaveDraft(); };

    tr.querySelector('.del-row').onclick = () => { 
        tr.remove(); 
        updateGrandTotal(); 
    };

    orderBody.appendChild(tr);
    if (prefill) {
        const product = productsList.find(prod => prod.name === prefill.name);
        s.value = prefill.name || '';
        s.dataset.productCode = prefill.productCode || prefill.product_code || prefill.code || product?.productCode || product?.product_code || product?.code || '';
        q.value = prefill.qty ?? 1;
        b.value = prefill.bonus ?? 0;
        const price = prefill.price !== undefined ? parseAppNumber(prefill.price) : parseAppNumber(product?.price);
        p.innerText = price.toFixed(2);
        t.innerText = prefill.total !== undefined ? parseAppNumber(prefill.total).toFixed(2) : (price * parseAppNumber(q.value)).toFixed(2);
        tr.querySelector('.item-note-input').value = prefill.note || '';
        calcBonus();
        updateGrandTotal();
        const prefillProduct = productsList.find(prod => prod.name === prefill.name);
        if (prefillProduct) {
            tr.dataset.reservedItem = (prefill.isReservedItem === true || isProductReserved(prefillProduct)) ? 'true' : 'false';
        }
        syncReservationIndicators();
    }
    attachBonusRow(tr, name => productsList.find(product => product.name === name), updateGrandTotal);
}

function updateGrandTotal() {
    let g = 0; 
    document.querySelectorAll('#orderBody .row-total').forEach(td => {
        g += parseFloat(td.innerText) || 0;
    });
    if (grandTotalEl) grandTotalEl.innerText = g.toFixed(2);
    
    // تشغيل الحفظ التلقائي عند أي تحديث في الفاتورة
    autoSaveDraft();
}

if (repSelect) repSelect.onchange = async event => {
    const repId = event.target.value;
    const passwordGroup = getEl(`repPasswordGroup`);
    const passwordInput = getEl(`repPasswordInput`);
    const rememberPassword = getEl(`rememberRepPass`);
    if (!repId) {
        if (passwordGroup) passwordGroup.style.display = `none`;
        if (startOrderBtn) startOrderBtn.disabled = true;
        return;
    }

    if (passwordGroup) passwordGroup.style.display = `block`;
    const savedPass = localStorage.getItem(`savedRepPass_${repId}`);
    if (passwordInput) passwordInput.value = savedPass || ``;
    if (rememberPassword) rememberPassword.checked = !!savedPass;
    if (startOrderBtn) startOrderBtn.disabled = false;
};

async function submitRepresentativeLogin(event) {
    event.preventDefault();
    if (!repSelect?.value) return showToast(`الرجاء اختيار اسم المندوب.`, `warning`);

    const selectedRepName = repSelect.options[repSelect.selectedIndex]?.text || ``;
    const repPassInput = getEl(`repPasswordInput`);
    const enteredPass = repPassInput?.value.trim() || ``;
    const expectedHash = repPasswordsMap[selectedRepName];

    if (!enteredPass) {
        repPassInput?.classList.add(`input-error`);
        return showToast(`الرجاء إدخال الرقم السري الخاص بك.`, `warning`);
    }
    if (expectedHash && btoa(enteredPass) !== expectedHash) {
        repPassInput?.classList.add(`input-error`);
        return showToast(`الرقم السري للمندوب غير صحيح!`, `error`);
    }

    repPassInput?.classList.remove(`input-error`);
    const rememberPassword = getEl(`rememberRepPass`);
    if (rememberPassword?.checked) localStorage.setItem(`savedRepPass_${repSelect.value}`, enteredPass);
    else {
        localStorage.removeItem(`savedRepPass_${repSelect.value}`);
        if (repPassInput) repPassInput.value = ``;
    }

    currentRepId = repSelect.value;
    currentRepName = selectedRepName;
    clearAdminSession();
    sessionStorage.removeItem(`adminOrderMode`);
    sessionStorage.removeItem(`supervisorOrderRep`);
    saveRepSession(currentRepId, currentRepName, !!rememberPassword?.checked);
    localStorage.setItem(`dad_last_rep_id`, currentRepId);
    sessionStorage.removeItem(`activeOrderContext`);
    window.location.href = `order.html`;
}
const representativeLoginForm = getEl(`repLoginForm`);
if (representativeLoginForm) representativeLoginForm.addEventListener(`submit`, submitRepresentativeLogin);
else if (startOrderBtn) {
    startOrderBtn.onclick = submitRepresentativeLogin;
    getEl(`repPasswordInput`)?.addEventListener(`keydown`, event => {
        if (event.key === `Enter` && !event.isComposing) { event.preventDefault(); startOrderBtn.click(); }
    });
}

getEl(`backToSupervisorBtn`)?.addEventListener(`click`, finishSupervisorOrder);

if (submitOrderBtn) submitOrderBtn.onclick = async () => {
    if (submitOrderBtn.disabled) return;
    if (!isAdmin && !await ensureForecastBeforeOrder(currentRepId)) return;
    if (!navigator.onLine) {
        showToast("أنت في وضع عدم الاتصال (Offline). لا يمكن إرسال الطلبية الآن.", "error");
        return;
    }

    if (![...document.querySelectorAll(`#orderBody tr`)].every(row => !row.querySelector(`.product-input`)?.value.trim() || row.validateRegularBonus?.() !== false)) return;
    const items = [];
    let invalidItem = false;

    document.querySelectorAll('#orderBody tr').forEach(r => {
        const s = r.querySelector('.product-input');
        if (s && s.value.trim() !== "") {
            const isValid = productsList.some(prod => prod.name === s.value.trim() && !isProductHidden(prod));
            
            if (!isValid) {
                invalidItem = true;
                s.classList.add('input-error');
            } else {
                s.classList.remove('input-error'); 
                items.push(createProductItemFromRow(r));
            }
        }
    });

    if (invalidItem) {
        return showToast("يوجد أصناف غير صحيحة، يرجى اختيار الصنف من القائمة حصراً.", "error");
    }

    if (items.length === 0) return showToast("لا يمكن إرسال طلبية فارغة!", "warning");

    const orderNoteValue = getEl(`orderNoteInput`)?.value.trim() || ``;
    const indicator = getEl(`saving-indicator`);
    submitOrderBtn.disabled = true;
    submitOrderBtn.classList.add(`btn-loading`);
    indicator?.classList.add(`active`);

    try {
        const selection = isAdmin ? getSupervisorOrderSelection() : null;
        if (isAdmin && (!selection || selection.rep.id !== currentRepId)) return finishSupervisorOrder();
        if (selection) {
            const pharmacySnap = await getDoc(doc(db, `pharmacies`, currentPharmacyId));
            const pharmacy = pharmacySnap.data();
            if (!canPlaceSupervisorOrderAt(pharmacy, selection) || pharmacy.name !== currentPharmacyName) {
                return showToast(`تعذر تأكيد ارتباط الصيدلية بالمندوب، اختار الصيدلية مرة ثانية.`, `warning`);
            }
            currentRepName = getOperationalRepNameForPharmacy(pharmacy, selection.rep.name);
        }

        let taggedItems;
        let orderTypeInfo;
        try {
            await refreshInventoryReservations();
            if (items.some(item => isProductHidden(item))) {
                return showToast(`تحتوي الطلبية على صنف مخفي حاليا. احذفه قبل ارسال الطلبية.`, `error`);
            }
            taggedItems = tagItemsByCurrentReservations(items);
            orderTypeInfo = evaluateOrderItemTypes(taggedItems);
        } catch (error) {
            console.error(`Reservation validation failed:`, error);
            return showToast(`تعذر التحقق من حالة الأصناف المحجوزة. حاول مرة أخرى بعد التأكد من الاتصال.`, `error`);
        }
        if (orderTypeInfo.mixed) return showToast(MIXED_ORDER_WARNING, `warning`);

        if (selection && getSupervisorOrderSelection()?.rep.token !== selection.rep.token) return finishSupervisorOrder();
        const initialStatus = selection ? `market_manager_pending` : `pending_supervisor_approval`;
        const orderNoteEl = getEl(`orderNoteInput`);
        const now = new Date();
        await addDoc(collection(db, "orders"), {
            repId: currentRepId,
            repName: currentRepName,
            managerName: selection?.managerName || getManagerName(currentRepName),
            pharmacyName: currentPharmacyName,
            pharmacyCode: currentPharmacyCode, 
            pharmacyId: currentPharmacyId || '',
            items: taggedItems,
            orderType: orderTypeInfo.orderType || REGULAR_ORDER_TYPE,
            isReservedOrder: !!orderTypeInfo.isReservedOrder,
            reservedOrderCreatedAt: orderTypeInfo.isReservedOrder ? now : null,
            orderNote: orderNoteValue,
            grandTotal: parseAppNumber(grandTotalEl.innerText),
            createdAt: now,
            updatedAt: now,
            status: initialStatus,
            previousStatus: '',
            workflowStage: selection ? `market_manager` : `supervisor`,
            supervisorStatus: selection ? `supervisor_approved` : `pending_supervisor_approval`,
            supervisorApprovedBy: selection?.managerName || ``,
            supervisorApprovedAt: selection ? now : null,
            marketManagerStatus: selection ? `market_manager_pending` : ``,
            financeStatus: ``,
            orderStaffStatus: ``,
            createdByRole: selection ? `supervisor` : `representative`,
            auditTrail: [buildAuditEntry(`order_created`, selection?.managerName || currentRepName, selection ? `supervisor` : `representative`, null, { status: initialStatus, orderType: orderTypeInfo.orderType || REGULAR_ORDER_TYPE }, orderNoteValue)]
        });
        
        clearDraft(); // تنظيف المسودة بعد الإرسال الناجح

        const successMessage = isAdmin 
            ? "تم تسجيل الطلبية وتحويلها إلى مدير السوق." 
            : "تم ارسال الطلبية بنجاح، في انتظار موافقة المدير.";
        showToast(successMessage, "success");

        if (selection) return finishSupervisorOrder();

        orderBody.innerHTML = '';
        if (grandTotalEl) grandTotalEl.innerText = '0.00';
        if(orderNoteEl) orderNoteEl.value = '';
        if (getEl(`orderDraftStatus`)) getEl(`orderDraftStatus`).textContent = ``;
        addNewRow();

        const orderScreenEl = getEl('orderScreen');
        const myOrdersScreenEl = getEl('myOrdersScreen');
        if (orderScreenEl && myOrdersScreenEl) {
            orderScreenEl.style.display = 'none';
            myOrdersScreenEl.style.display = 'block';
            loadMyOrders();
            document.querySelectorAll('.btn-tab').forEach(b => b.classList.remove('active'));
            getEl('navMyOrdersBtn')?.classList.add('active');
        }
    } catch(e) { 
        showToast("خطأ في الارسال، يرجى المحاولة لاحقاً.", "error"); 
    } finally {
        submitOrderBtn.disabled = false; 
        submitOrderBtn.classList.remove('btn-loading');
        indicator?.classList.remove(`active`);
    }
};

async function loadMyOrders() {
    if (!currentRepId && !loadRepSession()) { showToast("الرجاء تسجيل الدخول أولاً", "error"); return; }
    const tbody = getEl('myOrdersBody');
    if (!tbody) return;
    setDefaultMyOrdersFilters();
    const subscriptionKey = JSON.stringify([currentRepId]);
    if (unsubMyOrders && myOrdersSubscriptionKey === subscriptionKey) {
        updateMyOrdersProductOptions();
        renderFinanceRejectedOrders();
        applyMyOrdersFilters();
        return;
    }
    tbody.innerHTML = '<tr><td colspan="8"><div class="skeleton" style="height:40px;width:100%;"></div></td></tr>';
    if (unsubMyOrders) unsubMyOrders();
    unsubMyOrders = null;
    myOrdersSubscriptionKey = subscriptionKey;

    try {
        const q = query(collection(db, "orders"), where("repId", "==", currentRepId));
        const stop = onSnapshot(q, (snap) => {
            if (myOrdersSubscriptionKey !== subscriptionKey) return;
            let orders = [];
            snap.forEach(d => orders.push({ id: d.id, ...d.data() }));
            orders.sort((a,b) => (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
            currentMyOrdersData = orders.filter(order => isRepVisibleOrderStatus(getEffectiveOrderStatus(order)));
            updateMyOrdersProductOptions();
            renderFinanceRejectedOrders();
            applyMyOrdersFilters();
        }, () => {
            if (myOrdersSubscriptionKey !== subscriptionKey) return;
            unsubMyOrders = null;
            myOrdersSubscriptionKey = ``;
            showToast("خطأ في جلب البيانات.", "error");
        });
        unsubMyOrders = () => {
            stop();
            if (myOrdersSubscriptionKey === subscriptionKey) {
                unsubMyOrders = null;
                myOrdersSubscriptionKey = ``;
            }
        };
    } catch(e) {
        myOrdersSubscriptionKey = ``;
        showToast("خطأ في جلب البيانات.", "error");
    }
}

function getOrderProductNamesForFilter(order = {}) {
    return (Array.isArray(order.items) ? order.items : [])
        .map(item => String(item?.name || item?.productName || item?.product || '').trim())
        .filter(Boolean);
}

function matchesMyOrdersProductFilter(order, normalizedSearch) {
    if (!normalizedSearch) return true;
    return getOrderProductNamesForFilter(order)
        .some(name => name.toLocaleLowerCase().includes(normalizedSearch));
}

function updateMyOrdersProductOptions() {
    const list = getEl('myOrdersProductOptions');
    if (!list) return;
    const unique = new Set();
    currentMyOrdersData.forEach(order => {
        getOrderProductNamesForFilter(order).forEach(name => unique.add(name));
    });
    const fragment = document.createDocumentFragment();
    [...unique].sort((a, b) => a.localeCompare(b, 'ar')).forEach(name => {
        const option = document.createElement('option');
        option.value = name;
        fragment.appendChild(option);
    });
    list.replaceChildren(fragment);
}

function synchronizeMyOrdersStatusFilter() {
    const statusSelect = getEl('myOrdersStatusFilter');
    if (!statusSelect) return '';

    const fromVal = getEl('myOrdersDateFrom')?.value || '';
    const toVal = getEl('myOrdersDateTo')?.value || '';
    const pharmacyFilter = (getEl('myOrdersPharmacyFilter')?.value || '').toLowerCase().trim();
    const productFilter = (getEl('myOrdersProductFilter')?.value || '').toLocaleLowerCase().trim();
    const orderTypeFilter = normalizeSupervisorFilterText(getEl(`myOrdersOrderTypeFilter`)?.value);
    let selectedStatus = normalizeSupervisorFilterText(statusSelect.value);

    const statusCounts = countSupervisorFilterValues(
        currentMyOrdersData.filter(order => {
            const pharmacyName = (order.pharmacyName || '').toLowerCase();
            const pharmacyCode = String(getPharmacyCodeFromOrder(order) || '').toLowerCase();
            const pharmacyMatches = !pharmacyFilter || pharmacyName.includes(pharmacyFilter) || pharmacyCode.includes(pharmacyFilter);
            const orderTypeMatches = !orderTypeFilter || getOrderType(order) === orderTypeFilter;
            return isOrderInDateRange(order, fromVal, toVal) && pharmacyMatches && orderTypeMatches && matchesMyOrdersProductFilter(order, productFilter);
        }),
        order => getEffectiveOrderStatus(order)
    );

    if (selectedStatus && !statusCounts.has(selectedStatus)) selectedStatus = '';

    const dynamicStatuses = [...new Set(currentMyOrdersData
        .map(order => normalizeSupervisorFilterText(getEffectiveOrderStatus(order)))
        .filter(Boolean))];
    const statusUniverse = [...new Set([...SUPERVISOR_FILTER_STATUS_ORDER, ...dynamicStatuses])];
    const statusRows = statusUniverse
        .map(value => ({ value, count: statusCounts.get(value) || 0 }))
        .filter(row => row.count > 0)
        .map(row => ({
            value: row.value,
            label: `${getWorkflowStatusLabel(row.value)} (${row.count})`
        }));

    setSupervisorSelectOptions(statusSelect, 'جميع الحالات', statusRows, selectedStatus);
    return selectedStatus;
}

function applyMyOrdersFilters() {
    const tbody = getEl('myOrdersBody');
    if (!tbody) return;
    const fromVal = getEl('myOrdersDateFrom')?.value || '';
    const toVal = getEl('myOrdersDateTo')?.value || '';
    const pharmacyFilter = (getEl('myOrdersPharmacyFilter')?.value || '').toLowerCase().trim();
    const productFilter = (getEl('myOrdersProductFilter')?.value || '').toLocaleLowerCase().trim();
    const orderTypeFilter = normalizeSupervisorFilterText(getEl(`myOrdersOrderTypeFilter`)?.value);
    const statusFilter = synchronizeMyOrdersStatusFilter();
    const filtered = currentMyOrdersData.filter(order => {
        const pharmacyName = (order.pharmacyName || '').toLowerCase();
        const pharmacyCode = String(getPharmacyCodeFromOrder(order) || '').toLowerCase();
        const status = normalizeSupervisorFilterText(getEffectiveOrderStatus(order));
        return isOrderInDateRange(order, fromVal, toVal) &&
            (!pharmacyFilter || pharmacyName.includes(pharmacyFilter) || pharmacyCode.includes(pharmacyFilter)) &&
            matchesMyOrdersProductFilter(order, productFilter) &&
            (!statusFilter || status === statusFilter) &&
            (!orderTypeFilter || getOrderType(order) === orderTypeFilter);
    });

    const totalVal = filtered.reduce((sum, order) => sum + parseAppNumber(order.grandTotal), 0);
    if (getEl('myOrdersPendingCount')) getEl('myOrdersPendingCount').innerText = filtered.length;
    if (getEl('myOrdersTotalValue')) getEl('myOrdersTotalValue').innerText = totalVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const badge = getEl('pendingBadge');
    if (badge) { badge.style.display = filtered.length > 0 ? 'inline-block' : 'none'; badge.innerText = filtered.length; }

    tbody.innerHTML = '';
    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><i class="ph ph-package"></i><h3>لا توجد طلبيات ضمن الفلاتر الحالية</h3></div></td></tr>`;
        return;
    }

    filtered.forEach(order => {
        const tr = document.createElement('tr');
        const statusClass = getEffectiveOrderStatus(order) || 'pending';
        tr.className = `row-${statusClass}`;
        tr.innerHTML = `
            <td data-label="تحديد"><input type="checkbox" class="my-order-checkbox" value="${order.id}" style="width:18px;height:18px;cursor:pointer;margin:0;"></td>
            <td data-label="آخر تحديث">${formatOrderLastAction(order)}</td>
            <td data-label="الصيدلية">${order.pharmacyName || '-'}</td>
            <td data-label="كود الصيدلية">${getPharmacyCodeFromOrder(order) || '-'}</td>
            <td data-label="القيمة">${parseAppNumber(order.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td data-label="الحالة"><span class="status-badge ${statusClass}">${getWorkflowStatusLabel(statusClass)}</span></td>
            <td data-label="السبب / الملاحظة">${escapePrintHtml(getOrderFollowupNote(order) || '-')}</td>
            <td data-label="إجراء">
                <button class="btn-view" title="عرض التفاصيل"><i class="ph ph-eye"></i></button>
                ${canRepresentativeEditReturnedOrder(order) ? `<button class="action-btn edit-returned-order-btn" title="تعديل الطلبية المرجعة"><i class="ph ph-pencil"></i></button>` : ''}
            </td>
        `;
        tr.querySelector('.btn-view').onclick = () => showOrderDetails(order);
        tr.querySelector('.edit-returned-order-btn')?.addEventListener('click', () => openEditOrder(order.id, 'representative'));
        tbody.appendChild(tr);
    });
}


function getRepresentativeFinanceJustification(order = {}) {
    return String(order.representativeFinanceJustification || ``).trim();
}

function getFinanceRejectionReasonForRepresentative(order = {}) {
    return String(order.financeRejectionReason || order.financeVisibleNote || `لم يتم تسجيل سبب الرفض`).trim();
}

function renderFinanceRejectedOrders() {
    const container = getEl(`financeRejectedList`);
    if (!container) return;
    const rejectedOrders = currentMyOrdersData
        .filter(order => getEffectiveOrderStatus(order) === `finance_rejected` || order.financeStatus === `finance_rejected`)
        .sort((left, right) => (getOrderLastActionDate(right)?.getTime() || 0) - (getOrderLastActionDate(left)?.getTime() || 0));

    const badge = getEl(`financeRejectedBadge`);
    if (badge) {
        badge.textContent = String(rejectedOrders.length);
        badge.style.display = rejectedOrders.length ? `inline-flex` : `none`;
    }
    if (getEl(`financeRejectedCount`)) getEl(`financeRejectedCount`).textContent = `${rejectedOrders.length} طلبية`;

    if (!rejectedOrders.length) {
        container.innerHTML = `<div class="rep-finance-rejected-empty"><i class="ph ph-check-circle"></i><h3>لا توجد طلبيات مرفوضة مالياً</h3><p>أي طلبية يرفضها المراقب المالي ستظهر هنا تلقائياً.</p></div>`;
        return;
    }

    container.innerHTML = ``;
    rejectedOrders.forEach(order => {
        const card = document.createElement(`article`);
        card.className = `rep-finance-rejected-card`;
        const previousJustification = getRepresentativeFinanceJustification(order);
        card.innerHTML = `
            <div class="rep-finance-rejected-meta">
                <div><small>الصيدلية</small><strong>${escapePrintHtml(order.pharmacyName || `-`)}</strong></div>
                <div><small>آخر تحديث</small><strong>${escapePrintHtml(formatOrderLastAction(order))}</strong></div>
                <div><small>قيمة الطلبية</small><strong>${parseAppNumber(order.grandTotal).toLocaleString(`en-US`, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} د.ا</strong></div>
            </div>
            <div class="rep-finance-rejection-reason"><span>سبب الرفض من حمزة</span><p>${escapePrintHtml(getFinanceRejectionReasonForRepresentative(order))}</p></div>
            ${previousJustification ? `<div class="rep-finance-last-justification"><span>آخر توضيح أرسلته</span><p>${escapePrintHtml(previousJustification)}</p></div>` : ``}
            <div class="rep-finance-justification-box">
                <label for="financeJustification_${order.id}">توضيحك للمالية</label>
                <textarea id="financeJustification_${order.id}" class="rep-finance-justification-input" rows="3" placeholder="مثال: تم التحصيل على شيك رقم ... / شيك مع النقل / تم إرسال الشيك عبر الإيميل...">${escapePrintHtml(previousJustification)}</textarea>
                <div class="rep-finance-justification-actions">
                    <button class="btn-primary rep-finance-justification-submit" type="button"><i class="ph ph-paper-plane-tilt"></i> إرسال التوضيح لحمزة</button>
                </div>
            </div>`;

        const textarea = card.querySelector(`.rep-finance-justification-input`);
        const button = card.querySelector(`.rep-finance-justification-submit`);
        button?.addEventListener(`click`, async () => {
            const justification = textarea?.value.trim() || ``;
            if (!justification) return showToast(`اكتب التوضيح قبل الإرسال.`, `warning`);
            button.disabled = true;
            try {
                await updateOrderWithAudit(order.id, {
                    representativeFinanceJustification: justification,
                    representativeFinanceJustificationAt: new Date(),
                    representativeFinanceJustificationBy: currentRepName || order.repName || `Representative`
                }, buildAuditEntry(
                    `representative_finance_justification`,
                    currentRepName || order.repName || `Representative`,
                    `representative`,
                    { representativeFinanceJustification: previousJustification },
                    { representativeFinanceJustification: justification },
                    justification
                ));
                showToast(`تم إرسال التوضيح إلى حمزة وسيظهر في ملاحظة الطلبية.`, `success`);
            } catch (error) {
                console.error(`تعذر إرسال توضيح المندوب للمالية:`, error);
                showToast(`تعذر إرسال التوضيح. حاول مرة أخرى.`, `error`);
            } finally {
                button.disabled = false;
            }
        });
        container.appendChild(card);
    });
}

// التارجت الشهري للمشرفين محفوظ داخل system_settings، مع نسخة محلية دائمة على الجهاز.
// نعرض النسخة المحلية فورًا، ونبقي Listener واحد فقط للشهر الحالي حتى يصل التغيير عند حدوثه بدل إعادة getDoc مع كل تحديث للبطاقات.
const supervisorTargetCache = new Map();
const SUPERVISOR_TARGET_STORAGE_PREFIX = `dad_supervisor_targets_v1_`;
let supervisorTargetListenerMonth = ``;
let supervisorTargetListenerUnsubscribe = null;
let supervisorTargetListenerPromise = null;
let supervisorTargetRenderToken = 0;

function normalizeSupervisorTargetValues(value = {}) {
    const normalized = {};
    SUPERVISOR_TARGET_NAMES.forEach(name => {
        const raw = value?.[name];
        if (raw !== null && raw !== undefined && raw !== ``) normalized[name] = raw;
    });
    return normalized;
}

function readSupervisorTargetsFromDevice(month) {
    if (!month) return null;
    try {
        const raw = localStorage.getItem(`${SUPERVISOR_TARGET_STORAGE_PREFIX}${month}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed?.targets || typeof parsed.targets !== `object`) return null;
        return normalizeSupervisorTargetValues(parsed.targets);
    } catch (error) {
        console.warn(`تعذر قراءة تارجت ${month} من التخزين المحلي.`, error);
        return null;
    }
}

function persistSupervisorTargetsOnDevice(month, targets = {}) {
    if (!month) return;
    try {
        localStorage.setItem(`${SUPERVISOR_TARGET_STORAGE_PREFIX}${month}`, JSON.stringify({
            targets: normalizeSupervisorTargetValues(targets),
            syncedAt: new Date().toISOString()
        }));
    } catch (error) {
        console.warn(`تعذر حفظ تارجت ${month} على الجهاز.`, error);
    }
}

function areSupervisorTargetsEqual(left = {}, right = {}) {
    return SUPERVISOR_TARGET_NAMES.every(name => String(left?.[name] ?? ``) === String(right?.[name] ?? ``));
}

function resolveSupervisorTargetMonth() {
    const fromValue = getEl(`managerFilterFrom`)?.value || ``;
    const toValue = getEl(`managerFilterTo`)?.value || ``;
    const fromMonth = fromValue ? fromValue.slice(0, 7) : ``;
    const toMonth = toValue ? toValue.slice(0, 7) : ``;

    if (fromMonth && toMonth && fromMonth !== toMonth) return { month: ``, spansMultipleMonths: true };
    return { month: fromMonth || toMonth || ``, spansMultipleMonths: false };
}

function isAllCompanyDashboardScope() {
    return !!getEl(`managerAllOrdersBtn`)?.classList.contains(`active`);
}

function ensureSupervisorTargetListener(month) {
    if (!month) return Promise.resolve({});

    const memoryTargets = supervisorTargetCache.get(month) || null;
    const deviceTargets = memoryTargets || readSupervisorTargetsFromDevice(month);
    if (deviceTargets && !memoryTargets) supervisorTargetCache.set(month, deviceTargets);

    if (supervisorTargetListenerMonth === month && supervisorTargetListenerPromise) {
        return deviceTargets ? Promise.resolve(deviceTargets) : supervisorTargetListenerPromise;
    }

    if (typeof supervisorTargetListenerUnsubscribe === `function`) {
        supervisorTargetListenerUnsubscribe();
        supervisorTargetListenerUnsubscribe = null;
    }

    supervisorTargetListenerMonth = month;
    let initialSettled = false;
    supervisorTargetListenerPromise = new Promise(resolve => {
        supervisorTargetListenerUnsubscribe = onSnapshot(
            doc(db, `system_settings`, `supervisor_targets_${month}`),
            snap => {
                const storedTargets = readSupervisorTargetsFromDevice(month);
                if (snap.metadata.fromCache && storedTargets) {
                    if (!initialSettled) {
                        initialSettled = true;
                        resolve(storedTargets);
                    }
                    return;
                }

                const incoming = snap.exists() && snap.data()?.targets && typeof snap.data().targets === `object`
                    ? normalizeSupervisorTargetValues(snap.data().targets)
                    : {};
                const previous = supervisorTargetCache.get(month) || storedTargets || {};
                const changed = !areSupervisorTargetsEqual(previous, incoming);

                supervisorTargetCache.set(month, incoming);
                persistSupervisorTargetsOnDevice(month, incoming);

                if (!initialSettled) {
                    initialSettled = true;
                    resolve(incoming);
                }

                if (changed && resolveSupervisorTargetMonth().month === month) {
                    requestAnimationFrame(() => updateSupervisorMonthlyTargetCard());
                }
            },
            error => {
                console.warn(`تعذر متابعة تغييرات تارجت المشرفين للشهر ${month}.`, error);
                const fallback = supervisorTargetCache.get(month) || readSupervisorTargetsFromDevice(month) || {};
                if (!initialSettled) {
                    initialSettled = true;
                    resolve(fallback);
                }
            }
        );
    });

    return deviceTargets ? Promise.resolve(deviceTargets) : supervisorTargetListenerPromise;
}

async function loadSupervisorMonthlyTargets(month) {
    if (!month) return {};

    const memoryTargets = supervisorTargetCache.get(month);
    if (memoryTargets) {
        ensureSupervisorTargetListener(month);
        return memoryTargets;
    }

    const deviceTargets = readSupervisorTargetsFromDevice(month);
    if (deviceTargets) {
        supervisorTargetCache.set(month, deviceTargets);
        ensureSupervisorTargetListener(month);
        return deviceTargets;
    }

    return ensureSupervisorTargetListener(month);
}

function getSupervisorTargetSalesOrders() {
    const fromValue = getEl(`managerFilterFrom`)?.value || ``;
    const toValue = getEl(`managerFilterTo`)?.value || ``;
    const source = isAllCompanyDashboardScope() ? allOrdersRangeData : managerOrdersData;
    return (Array.isArray(source) ? source : []).filter(order =>
        !isOrderDeleted(order) && isOrderInDateRange(order, fromValue, toValue)
    );
}

function formatDashboardInteger(value) {
    const parsed = parseAppNumber(value);
    if (!Number.isFinite(parsed)) return `0`;
    return Math.trunc(parsed).toLocaleString(`en-US`, { maximumFractionDigits: 0 });
}

function fitDashboardMetricValue(element) {
    if (!element) return;
    element.style.removeProperty(`font-size`);
    requestAnimationFrame(() => {
        let size = parseFloat(getComputedStyle(element).fontSize) || 32;
        const minimumSize = 18;
        while (element.scrollWidth > element.clientWidth && size > minimumSize) {
            size -= 1;
            element.style.setProperty(`font-size`, `${size}px`, `important`);
        }
    });
}

function setDashboardMetricText(element, text) {
    if (!element) return;
    element.innerText = text;
    fitDashboardMetricValue(element);
}

let dashboardMetricResizeTimer = 0;
window.addEventListener(`resize`, () => {
    clearTimeout(dashboardMetricResizeTimer);
    dashboardMetricResizeTimer = window.setTimeout(() => {
        document.querySelectorAll(`#advancedManagerDashboard .metric-value`).forEach(fitDashboardMetricValue);
    }, 120);
});

function setTargetAchievementDisplay(value = null, isCompanyScope = false) {
    const achievementEl = getEl(`dashTargetAchievement`);
    const bar = getEl(`dashTargetAchievementBar`);
    if (!achievementEl || !bar) return;
    const scopeLabel = isCompanyScope ? `الشركة` : `الفريق`;
    if (value === null || !Number.isFinite(value)) {
        achievementEl.innerText = `نسبة مبيعات ${scopeLabel} من التارجت: -`;
        bar.style.width = `0%`;
        return;
    }
    achievementEl.innerText = `نسبة مبيعات ${scopeLabel} من التارجت: ${value.toFixed(1)}%`;
    bar.style.width = `${Math.max(0, Math.min(value, 100))}%`;
}

async function updateSupervisorMonthlyTargetCard() {
    const requestToken = ++supervisorTargetRenderToken;
    const card = getEl(`dashSupervisorTargetCard`);
    const title = getEl(`dashSupervisorTargetTitle`);
    const targetEl = getEl(`dashSupervisorTargetValue`);
    const scopeEl = getEl(`dashSupervisorTargetScope`);
    const remainingCard = getEl(`dashSupervisorRemainingCard`);
    const remainingValueEl = getEl(`dashSupervisorTargetRemainingValue`);
    const remainingNoteEl = getEl(`dashSupervisorTargetRemainingNote`);
    if (!card || !title || !targetEl || !scopeEl || !remainingCard || !remainingValueEl || !remainingNoteEl) return;

    const isCompanyScope = isAllCompanyDashboardScope();
    const { month, spansMultipleMonths } = resolveSupervisorTargetMonth();
    setTargetAchievementDisplay(null, isCompanyScope);
    remainingCard.dataset.state = ``;

    if (spansMultipleMonths) {
        title.innerText = `التارجت الشهري`;
        setDashboardMetricText(targetEl, `اختر شهرًا واحدًا`);
        scopeEl.innerText = `الفترة المختارة تشمل أكثر من شهر`;
        setDashboardMetricText(remainingValueEl, `-`);
        remainingNoteEl.innerText = `التارجت شهري، لذلك يجب أن تكون الفترة ضمن شهر واحد.`;
        return;
    }
    if (!month) {
        title.innerText = `التارجت الشهري`;
        setDashboardMetricText(targetEl, `-`);
        scopeEl.innerText = `اختر فترة لعرض التارجت`;
        setDashboardMetricText(remainingValueEl, `-`);
        remainingNoteEl.innerText = `-`;
        return;
    }

    const [year, monthNumber] = month.split(`-`);
    const scopeNames = isCompanyScope ? SUPERVISOR_TARGET_NAMES : [currentManagerName];
    title.innerText = isCompanyScope ? `تارجت الشركة ${monthNumber}/${year}` : `تارجت ${monthNumber}/${year}`;
    scopeEl.innerText = isCompanyScope
        ? `مجموع تارجت عبدالله الناطور + محمد طوالبه`
        : `تارجت ${currentManagerName || `المشرف`}`;
    setDashboardMetricText(targetEl, `جاري التحميل...`);
    setDashboardMetricText(remainingValueEl, `...`);
    remainingNoteEl.innerText = ``;

    const monthTargets = await loadSupervisorMonthlyTargets(month);
    if (requestToken !== supervisorTargetRenderToken) return;

    const missingNames = [];
    let target = 0;
    scopeNames.forEach(name => {
        const raw = monthTargets?.[name];
        if (raw === null || raw === undefined || raw === ``) {
            missingNames.push(name);
            return;
        }
        target += parseAppNumber(raw);
    });

    if (missingNames.length) {
        setDashboardMetricText(targetEl, isCompanyScope ? `غير مكتمل` : `غير مدخل`);
        setDashboardMetricText(remainingValueEl, `-`);
        remainingNoteEl.innerText = `أدخل التارجت لـ ${missingNames.join(` و `)} من الإعدادات.`;
        return;
    }

    const summary = summarizeOrdersBySalesStatus(getSupervisorTargetSalesOrders());
    const actualSales = summary.netTotal;
    const remaining = target - actualSales;
    const achievement = target > 0 ? (actualSales / target) * 100 : null;
    setDashboardMetricText(targetEl, formatDashboardInteger(target));
    if (remaining > 0) {
        remainingCard.dataset.state = `pending`;
        setDashboardMetricText(remainingValueEl, formatDashboardInteger(remaining));
        remainingNoteEl.innerText = ``;
    } else {
        remainingCard.dataset.state = `achieved`;
        setDashboardMetricText(remainingValueEl, `0`);
        remainingNoteEl.innerText = `تم تجاوز التارجت بـ ${formatDashboardInteger(Math.abs(remaining))}`;
    }
    setTargetAchievementDisplay(achievement, isCompanyScope);
}

// تحديث بطاقات المشرف. البطاقات العامة تتبع الفلاتر، أما التارجت ونسبة الإنجاز فيعتمدان على نطاق الفريق/الشركة والفترة الزمنية فقط.
function updateAdvancedManagerDashboard(orders) {
    const summary = summarizeOrdersBySalesStatus(orders);
    const uniquePharms = new Set();
    orders.forEach(order => {
        const bucket = getOrderSalesBucket(order);
        if (bucket.bucket === `excluded`) return;
        if (order.pharmacyName) uniquePharms.add(order.pharmacyName);
    });

    const countEl = getEl(`dashDailyCount`); if (countEl) setDashboardMetricText(countEl, summary.countedCount.toLocaleString(`en-US`));
    const totalEl = getEl(`dashTotalValue`); if (totalEl) setDashboardMetricText(totalEl, formatDashboardInteger(summary.ordersTotal));
    const netEl = getEl(`dashNetValue`); if (netEl) setDashboardMetricText(netEl, formatDashboardInteger(summary.netTotal));
    const pharmaciesEl = getEl(`dashUniquePharmacies`); if (pharmaciesEl) setDashboardMetricText(pharmaciesEl, uniquePharms.size.toLocaleString(`en-US`));
    updateSupervisorMonthlyTargetCard();
}

let managerOrdersData = [];
const ALL_ORDERS_PAGE_SIZE = 100;
let allOrdersPageIndex = 0;
let allOrdersHasNextPage = false;
let allOrdersLastFilterKey = ``;
let allOrdersRangeData = [];
let allOrdersRangeKey = ``;
let allOrdersRangeLoadedAt = 0;

function currentAllOrdersRange() {
    return {
        fromValue: document.getElementById('managerFilterFrom')?.value || ``,
        toValue: document.getElementById('managerFilterTo')?.value || ``
    };
}

function allOrdersDateConstraints() {
    const { fromValue, toValue } = currentAllOrdersRange();
    const constraints = [];
    if (fromValue) constraints.push(where("createdAt", ">=", new Date(`${fromValue}T00:00:00`)));
    if (toValue) {
        const exclusiveEnd = new Date(`${toValue}T00:00:00`);
        exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
        constraints.push(where("createdAt", "<", exclusiveEnd));
    }
    return constraints;
}

async function loadAllOrdersRangeData(force = false) {
    const { fromValue, toValue } = currentAllOrdersRange();
    const rangeKey = `${fromValue}|${toValue}`;
    const cacheFresh = Date.now() - allOrdersRangeLoadedAt < 5 * 60 * 1000;
    if (!force && allOrdersRangeKey === rangeKey && cacheFresh) return;
    const source = query(collection(db, "orders"), ...allOrdersDateConstraints());
    const snap = await getDocs(source);
    allOrdersRangeData = [];
    snap.forEach(item => allOrdersRangeData.push({ id: item.id, ...item.data() }));
    allOrdersRangeKey = rangeKey;
    allOrdersRangeLoadedAt = Date.now();
}

function renderAllOrdersPagination() {
    const table = document.getElementById('allOrdersBody')?.closest('table');
    if (!table) return;
    let controls = document.getElementById('allOrdersPagination');
    if (!controls) {
        controls = document.createElement('div');
        controls.id = 'allOrdersPagination';
        controls.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;margin-top:16px;';
        table.parentElement.insertAdjacentElement('afterend', controls);
    }
    controls.innerHTML = `<button type="button" class="btn-secondary" id="allOrdersPrevPage" ${allOrdersPageIndex === 0 ? 'disabled' : ''}><i class="ph ph-arrow-right"></i> السابق</button><strong>صفحة ${allOrdersPageIndex + 1}</strong><button type="button" class="btn-secondary" id="allOrdersNextPage" ${allOrdersHasNextPage ? '' : 'disabled'}>التالي <i class="ph ph-arrow-left"></i></button>`;
    document.getElementById('allOrdersPrevPage')?.addEventListener('click', () => {
        if (allOrdersPageIndex === 0) return;
        allOrdersPageIndex -= 1;
        filterAllOrders();
    });
    document.getElementById('allOrdersNextPage')?.addEventListener('click', () => {
        if (!allOrdersHasNextPage) return;
        allOrdersPageIndex += 1;
        filterAllOrders();
    });
}

async function loadManagerOrders() {
    const tbody = document.getElementById('managerOrdersBody');
    if (!tbody) return;
    const managerReps = Object.keys(repManagerMap).filter(rep => repManagerMap[rep] === currentManagerName);
    const subscriptionKey = JSON.stringify([currentManagerName, [...managerReps].sort()]);
    if (unsubManagerOrders && managerOrdersSubscriptionKey === subscriptionKey) {
        applyManagerFilters();
        return;
    }
    tbody.innerHTML = '<tr><td colspan="7"><div class="skeleton" style="height:40px;width:100%;"></div></td></tr>';
    if (unsubManagerOrders) unsubManagerOrders();
    unsubManagerOrders = null;
    managerOrdersSubscriptionKey = subscriptionKey;

    try {
        if (!managerReps.length) {
            managerOrdersData = [];
            applyManagerFilters();
            return;
        }
        const managerOrdersQuery = query(collection(db, "orders"), where("repName", "in", managerReps));
        const stop = onSnapshot(managerOrdersQuery, (snap) => {
            if (managerOrdersSubscriptionKey !== subscriptionKey) return;
            let allOrders = [];
            snap.forEach(d => {
                const data = d.data();
                if (data.createdAt) {
                    allOrders.push({ id: d.id, ...data });
                }
            });

            allOrders.sort((a, b) => {
                const dateA = getOrderLastActionDate(a)?.getTime() || 0;
                const dateB = getOrderLastActionDate(b)?.getTime() || 0;
                return dateB - dateA;
            });

            const normalizedUnder = managerReps.map(r => r.trim().toLowerCase());

            managerOrdersData = allOrders.filter(o => {
                if (isOrderDeleted(o)) return false;

                const repNameNorm = (o.repName || '').trim().toLowerCase();
                return normalizedUnder.includes(repNameNorm);
            });

            applyManagerFilters(); 
        }, (e) => {
            if (managerOrdersSubscriptionKey !== subscriptionKey) return;
            unsubManagerOrders = null;
            managerOrdersSubscriptionKey = ``;
            showToast("فشل في مزامنة بيانات الفريق", "error");
        });
        unsubManagerOrders = () => {
            stop();
            if (managerOrdersSubscriptionKey === subscriptionKey) {
                unsubManagerOrders = null;
                managerOrdersSubscriptionKey = ``;
            }
        };
    } catch (e) {
        managerOrdersSubscriptionKey = ``;
        showToast("فشل في مزامنة بيانات الفريق", "error");
    }
}

function applyManagerFilters() {
    const selections = synchronizeSupervisorCascadingFilters('manager');
    const fromVal = getEl('managerFilterFrom')?.value;
    const toVal = getEl('managerFilterTo')?.value;

    const filtered = managerOrdersData.filter(order =>
        !isOrderDeleted(order) &&
        matchesExtraFilter(order, `supervisorExtraFilter`) &&
        supervisorOrderMatchesSelections(order, selections, null, fromVal, toVal)
    );
    const financeSelections = { ...selections, status: '' };
    const financeRejectedOrders = managerOrdersData.filter(order =>
        !isOrderDeleted(order) &&
        matchesExtraFilter(order, `supervisorExtraFilter`) &&
        (getEffectiveOrderStatus(order) === 'finance_rejected' || order.financeStatus === 'finance_rejected') &&
        supervisorOrderMatchesSelections(order, financeSelections, null, fromVal, toVal)
    );
    const sorted = sortSupervisorOrders(filtered, 'manager');

    renderManagerOrders(sorted);
    renderSupervisorOrderTracking(filtered);
    renderManagerFinanceRejectedOrders(financeRejectedOrders);
    if (!getEl('managerAllOrdersBtn')?.classList.contains('active')) {
        updateAdvancedManagerDashboard(sorted);
    }
}

function renderSupervisorOrderTracking(orders = []) {
    const tbody = getEl(`supervisorOrderTrackingBody`);
    if (!tbody) return;
    const sorted = [...orders].sort((a, b) =>
        (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
    tbody.innerHTML = sorted.length ? sorted.map(order => {
        const status = getEffectiveOrderStatus(order) || `pending`;
        return `<tr class="row-${escapePrintHtml(status)}">
            <td data-label="اسم العميل">${escapePrintHtml(order.pharmacyName || `-`)}</td>
            <td data-label="تاريخ ادخال الطلبية">${escapePrintHtml(formatDateTime(order.createdAt))}</td>
            <td data-label="الحالة الحالية"><span class="status-badge ${escapePrintHtml(status)}">${escapePrintHtml(getWorkflowStatusLabel(status))}</span>${getReservedOrderBadge(order)}${extraBadge(order)}</td>
            <td data-label="تاريخ اخر حركة">${escapePrintHtml(formatOrderLastAction(order))}</td>
            <td data-label="قيمة الطلبية (د.ا)">${parseAppNumber(order.grandTotal).toLocaleString(`en-US`, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        </tr>`;
    }).join(``) : `<tr><td colspan="5"><div class="empty-state"><i class="ph ph-magnifying-glass"></i><h3>لا توجد طلبيات مطابقة للبحث</h3></div></td></tr>`;
}

function renderManagerOrders(orders) {
    const tbody = document.getElementById('managerOrdersBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    
    if (orders.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="ph ph-magnifying-glass"></i><h3>لا توجد طلبيات مطابقة للبحث</h3></div></td></tr>`;
        return;
    }

    orders.forEach(order => {
        const isApproved = !isSupervisorPendingStatus(order.status);
        const displayDate = formatOrderLastAction(order);
        
        const tr = document.createElement('tr');
        const statusClass = getEffectiveOrderStatus(order) || 'pending';
        tr.className = `row-${statusClass}`; // تلوين موحد حسب الحالة
        markReservedOrderRow(tr, order);
        tr.innerHTML = `
            <td data-label="تحديد"><input type="checkbox" class="order-checkbox" value="${order.id}" style="width: 18px; height: 18px; cursor: pointer; margin: 0;"></td>
            <td data-label="آخر تحديث">${displayDate}</td>
            <td data-label="المندوب">${order.repName || '-'}</td>
            <td data-label="الصيدلية">${order.pharmacyName || '-'}</td>
            <td data-label="القيمة">${parseAppNumber(order.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td data-label="الحالة"><span class="status-badge ${statusClass}">${getWorkflowStatusLabel(statusClass)}</span>${getReservedOrderBadge(order)}${APP_PAGE === `supervisor` ? extraBadge(order) : ``}${getOrderFollowupNote(order) ? `<div class="workflow-reason" style="margin-top:6px;">${escapePrintHtml(getOrderFollowupNote(order))}</div>` : ''}</td>
            <td data-label="إجراء">
                <button class="action-btn edit-btn" title="تعديل"><i class="ph ph-pencil"></i></button>
                ${!isApproved ? `<button class="action-btn approve-btn" title="موافقة"><i class="ph ph-check-circle"></i></button><button class="action-btn return-rep-btn" title="إرجاع للمندوب"><i class="ph ph-arrow-u-down-right"></i></button>` : ''}
                ${canCurrentSupervisorDeleteOrder(order) ? `<button class="action-btn delete-btn" title="حذف الطلبية"><i class="ph ph-trash"></i></button>` : ''}
            </td>
        `;
        
        tr.querySelector('.edit-btn').onclick = () => openEditOrder(order.id, 'manager');
        tr.querySelector('.delete-btn')?.addEventListener('click', () => confirmSupervisorDeleteOrder(order.id, order, 'supervisor_row_soft_delete'));
        if (!isApproved) {
            tr.querySelector('.return-rep-btn')?.addEventListener('click', () => supervisorReturnToRep(order.id, order));
            tr.querySelector('.approve-btn').onclick = async () => { 
                if(await window.DadDialog.confirm("هل توافق على تمرير الطلبية؟")) {
                    await approveOrderBySupervisor(order.id, order, 'supervisor_approved'); 
                    showToast("تم اعتماد الطلبية وتحويلها إلى مدير السوق", "success");
                } 
            };
        }
        tbody.appendChild(tr);
    });
}

function renderManagerFinanceRejectedOrders(orders) {
    const tbody = document.getElementById('managerFinanceRejectedBody');
    const countEl = document.getElementById('managerFinanceRejectedCount');
    if (countEl) countEl.textContent = `${orders.length} طلبية`;
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!orders.length) {
        tbody.innerHTML = `<tr><td colspan="7"><div class="supervisor-rejected-finance-empty"><i class="ph ph-check-circle"></i><h3>لا توجد طلبيات مرفوضة مالياً</h3><p>أي طلبية مرفوضة مالياً ضمن فريقك ستظهر هنا تلقائياً.</p></div></td></tr>`;
        return;
    }

    const sorted = [...orders].sort((a, b) => (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
    sorted.forEach(order => {
        const financeComment = String(order.financeRejectionReason || order.financeVisibleNote || '-').trim() || '-';
        const repComment = String(order.representativeFinanceJustification || '-').trim() || '-';
        const tr = document.createElement('tr');
        tr.className = 'row-finance_rejected';
        markReservedOrderRow(tr, order);
        tr.innerHTML = `
            <td data-label="آخر تحديث">${escapePrintHtml(formatOrderLastAction(order))}</td>
            <td data-label="المندوب">${escapePrintHtml(order.repName || '-')}</td>
            <td data-label="الصيدلية">${escapePrintHtml(order.pharmacyName || '-')}</td>
            <td data-label="القيمة">${parseAppNumber(order.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td data-label="تعليق المالية" class="comment-cell"><div class="comment-block finance-comment"><span class="comment-title">تعليق المالية</span><span>${escapePrintHtml(financeComment)}</span></div></td>
            <td data-label="تعليق المندوب" class="comment-cell"><div class="comment-block rep-comment"><span class="comment-title">تعليق المندوب</span><span>${escapePrintHtml(repComment)}</span></div></td>
            <td data-label="إجراء"><button class="action-btn view-btn" title="عرض التفاصيل"><i class="ph ph-eye"></i></button></td>
        `;
        tr.querySelector('.view-btn')?.addEventListener('click', () => showOrderDetails(order));
        tbody.appendChild(tr);
    });
}
document.getElementById('managerStatusFilter')?.addEventListener('change', applyManagerFilters);


document.getElementById('selectAllOrders')?.addEventListener('change', function() {
    const checkboxes = document.querySelectorAll('.order-checkbox');
    checkboxes.forEach(cb => cb.checked = this.checked);
});

async function handleBulkAction(actionType) {
    const selectedCheckboxes = document.querySelectorAll('.order-checkbox:checked');
    const orderIds = Array.from(selectedCheckboxes).map(cb => cb.value);
    
    if (orderIds.length === 0) {
        showToast("الرجاء تحديد طلبية واحدة على الأقل", "warning");
        return;
    }

    const actionText = actionType === 'approve' ? 'الموافقة على' : 'حذف';
    if (!await window.DadDialog.confirm(`هل أنت متأكد من ${actionText} ${orderIds.length} طلبية دفعة واحدة؟`)) return;

    try {
        const skipped = [];
        const promises = orderIds.map(id => {
            const order = managerOrdersData.find(o => o.id === id) || {};
            if (actionType === 'approve') {
                if (!isSupervisorPendingStatus(order.status)) {
                    skipped.push(id);
                    return Promise.resolve('skipped_not_pending');
                }
                return approveOrderBySupervisor(id, order, 'supervisor_bulk_approved');
            }
            if (!canCurrentSupervisorDeleteOrder(order)) {
                skipped.push(id);
                return Promise.resolve('skipped_not_deletable');
            }
            return softDeleteOrderBySupervisor(id, order, 'supervisor_bulk_soft_delete');
        });
        
        await Promise.all(promises);
        const skippedMessage = actionType === 'approve'
            ? `تم تنفيذ الاعتماد للطلبيات القابلة للاعتماد فقط. تم تجاوز ${skipped.length} طلبية.`
            : `تم حذف الطلبيات المسموح حذفها فقط. تم تجاوز ${skipped.length} طلبية لأنها ليست قبل موافقة المشرف.`;
        showToast(skipped.length ? skippedMessage : "تم تنفيذ العملية المجمعة بنجاح", skipped.length ? "warning" : "success");
        if(document.getElementById('selectAllOrders')) document.getElementById('selectAllOrders').checked = false;
    } catch (error) {
        showToast("حدث خطأ أثناء التنفيذ", "error");
    }
}

document.getElementById('bulkApproveBtn')?.addEventListener('click', () => handleBulkAction('approve'));
document.getElementById('bulkDeleteBtn')?.addEventListener('click', () => handleBulkAction('delete'));

async function loadAllCompanyOrders(force = false) {
    const tbody = document.getElementById('allOrdersBody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="7"><div class="skeleton" style="height:40px;width:100%;"></div></td></tr>';
    
    if (unsubAllOrders) { unsubAllOrders(); unsubAllOrders = null; }

    try {
        await loadAllOrdersRangeData(force);
        allOrdersData = [...allOrdersRangeData];
        filterAllOrders();
    } catch(e) { 
        showToast("خطأ في التحميل", "error"); 
    }
}

function renderAllOrders(orders) {
    const tbody = document.getElementById('allOrdersBody');
    tbody.innerHTML = '';
    if(orders.length === 0) { 
        tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="ph ph-package"></i><h3>لا توجد بيانات مطابقة</h3></div></td></tr>`; 
        return; 
    }
    orders.forEach(order => {
        const tr = document.createElement('tr');
        const statusClass = getEffectiveOrderStatus(order) || 'pending';
        tr.className = `row-${statusClass}`; // تلوين موحد حسب الحالة
        markReservedOrderRow(tr, order);
        const displayDate = formatOrderLastAction(order);
        
        const canApproveFromAll = canCurrentSupervisorApproveOrder(order);
        const unassignedBadge = isOrderWithoutAssignedSupervisor(order) ? '<small class="workflow-reason" style="color:#92400e;">بدون مشرف محدد</small>' : '';
        tr.innerHTML = `
            <td data-label="تحديد"><input type="checkbox" class="all-order-checkbox" value="${order.id}" style="width: 18px; height: 18px; cursor: pointer; margin: 0;"></td>
            <td data-label="آخر تحديث">${displayDate}</td>
            <td data-label="المندوب" class="all-rep-col">${order.repName || '-'}</td>
            <td data-label="الصيدلية" class="all-pharm-col">${order.pharmacyName || '-'}${unassignedBadge}</td>
            <td data-label="القيمة">${parseAppNumber(order.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td data-label="الحالة"><span class="status-badge ${statusClass}">${getWorkflowStatusLabel(statusClass)}</span>${getReservedOrderBadge(order)}${APP_PAGE === `supervisor` ? extraBadge(order) : ``}</td>
            <td data-label="إجراء"><button class="btn-view" title="عرض التفاصيل"><i class="ph ph-eye"></i></button>
                <button class="action-btn edit-btn" title="تعديل"><i class="ph ph-pencil"></i></button>
                ${canApproveFromAll ? `<button class="action-btn approve-all-order-btn" title="موافقة"><i class="ph ph-check-circle"></i></button>` : ''}
                ${canCurrentSupervisorDeleteOrder(order) ? `<button class="action-btn delete-all-order-btn" title="حذف الطلبية"><i class="ph ph-trash"></i></button>` : ''}</td>
        `;
        tr.querySelector('.edit-btn').onclick = () => openEditOrder(order.id, 'all');
        tr.querySelector('.btn-view').onclick = () => showOrderDetails(order);
        tr.querySelector('.delete-all-order-btn')?.addEventListener('click', () => confirmSupervisorDeleteOrder(order.id, order, isOrderWithoutAssignedSupervisor(order) ? 'supervisor_soft_delete_unassigned_from_all_orders' : 'supervisor_soft_delete_from_all_orders'));
        tr.querySelector('.approve-all-order-btn')?.addEventListener('click', async () => {
            if (!await window.DadDialog.confirm('اعتماد الطلبية وتحويلها إلى مدير السوق؟')) return;
            await approveOrderBySupervisor(order.id, order, isOrderWithoutAssignedSupervisor(order) ? 'supervisor_approved_unassigned_order' : 'supervisor_approved_all_orders');
            showToast('تم اعتماد الطلبية وتحويلها إلى مدير السوق', 'success');
        });
        tbody.appendChild(tr);
    });
}

function updateAllOrdersStats(orders) {
    const summary = summarizeOrdersBySalesStatus(orders);
    const fmt = value => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (getEl('totalOrdersCount')) getEl('totalOrdersCount').innerText = summary.countedCount;
    if (getEl('totalOrdersSum')) getEl('totalOrdersSum').innerText = fmt(summary.ordersTotal);
    if (getEl('totalNetSum')) getEl('totalNetSum').innerText = fmt(summary.netTotal);
}

function showOrderDetails(order) {
    const modal = getEl('detailsModal');
    const body = getEl('modalItemsBody');
    if (!modal || !body) return;
    detailsModalOrder = order;
    body.innerHTML = '';
    const subtitle = getEl('modalPharmacySubtitle');
    if (subtitle) subtitle.innerText = `الصيدلية: ${order.pharmacyName || '-'} - المندوب: ${order.repName || '-'}${getPharmacyCodeFromOrder(order) ? ' - كود الصيدلية: ' + getPharmacyCodeFromOrder(order) : ''}`;

    const noteContainer = getEl('modalOrderNoteContainer');
    const noteText = getEl('modalOrderNoteText');
    if (noteContainer && noteText) {
        const note = order.orderNote || order.note || '';
        noteContainer.style.display = note ? 'block' : 'none';
        noteText.innerText = note;
    }


    const financeNote = getFinanceWorkflowNote(order);
    let detailNotice = document.getElementById('modalFinanceNotice');
    if (!detailNotice) {
        detailNotice = document.createElement('div');
        detailNotice.id = 'modalFinanceNotice';
        detailNotice.className = 'workflow-banner';
        const container = noteContainer?.parentElement || modal.querySelector('.modal-content');
        container?.insertBefore(detailNotice, (body.closest('.table-responsive') || body.parentElement));
    }
    if (detailNotice) {
        if (financeNote) {
            detailNotice.style.display = 'block';
            detailNotice.innerHTML = `<strong>ملاحظة المالية للمتابعة:</strong> ${escapePrintHtml(financeNote)}`;
        } else {
            detailNotice.style.display = 'none';
            detailNotice.innerHTML = '';
        }
    }

    const modalContent = modal.querySelector('.modal-content') || modal.firstElementChild;
    if(modalContent) {
        modalContent.style.display = 'flex';
        modalContent.style.flexDirection = 'column';
        modalContent.style.maxHeight = '90vh';
        const tableWrap = body.closest('.table-responsive') || body.parentElement;
        if(tableWrap) {
            tableWrap.style.flex = '1';
            tableWrap.style.overflowY = 'auto';
        }
    }

    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach(i => {
        const row = document.createElement('tr');
        if (APP_PAGE === `supervisor` && String(i.note ?? ``).trim()) row.classList.add(`extra-item-row`);
        const qtyVal = parseAppNumber(i.qty);
        const bonusVal = parseAppNumber(i.bonus);
        const bonusPctStr = (qtyVal > 0 && bonusVal > 0)
            ? `<div style="font-size:0.75rem; color:var(--primary); font-weight:bold; margin-top:2px;">${Math.round((bonusVal / qtyVal) * 100)}% بونص</div>`
            : '';
        row.innerHTML = `
            <td style="font-weight:600;">${escapePrintHtml(i.name || '-')} ${APP_PAGE === `supervisor` ? extraBadge({ items: [i] }) : ``}</td>
            <td>${getProductCodeFromItem(i) || '-'}</td>
            <td style="text-align:center;">${qtyVal}</td>
            <td style="text-align:center;">${bonusVal} ${bonusPctStr}</td>
            <td style="text-align:center;">${parseAppNumber(i.price).toFixed(2)}</td>
            <td style="text-align:center;">${parseAppNumber(i.total).toFixed(2)}</td>
            <td class="extra-item-note">${escapePrintHtml(i.note || '-')}</td>
        `;
        body.appendChild(row);
    });
    let footer = getEl('detailsModalActions');
    if (!footer) {
        footer = document.createElement('div');
        footer.id = 'detailsModalActions';
        footer.className = 'workflow-modal-footer';
        footer.style.marginTop = '16px';
        footer.style.display = 'flex';
        footer.style.justifyContent = 'space-between';
        footer.style.gap = '10px';
        footer.style.flexWrap = 'wrap';
        modal.querySelector('.modal-content')?.appendChild(footer);
    }
    if (APP_PAGE === 'supervisor') {
        const canApprove = canCurrentSupervisorApproveOrder(order);
        const canDelete = canCurrentSupervisorDeleteOrder(order);
        footer.innerHTML = `
            <button class="btn-secondary" id="detailsEditOrderBtn" type="button"><i class="ph ph-pencil"></i> تعديل الكميات / الأصناف / البونص</button>
            ${canApprove ? `<button class="btn-success" id="detailsApproveOrderBtn" type="button"><i class="ph ph-check-circle"></i> اعتماد الطلبية</button>` : ''}
            ${canDelete ? `<button class="btn-danger" id="detailsDeleteOrderBtn" type="button"><i class="ph ph-trash"></i> حذف الطلبية</button>` : ''}
        `;
        getEl('detailsEditOrderBtn')?.addEventListener('click', () => { modal.style.display = 'none'; openEditOrder(order.id, 'all'); });
        getEl('detailsApproveOrderBtn')?.addEventListener('click', async () => {
            if (!detailsModalOrder || !await window.DadDialog.confirm('اعتماد الطلبية وتحويلها إلى مدير السوق؟')) return;
            await approveOrderBySupervisor(detailsModalOrder.id, detailsModalOrder, isOrderWithoutAssignedSupervisor(detailsModalOrder) ? 'supervisor_approved_unassigned_order_from_popup' : 'supervisor_approved_from_popup');
            showToast('تم اعتماد الطلبية وتحويلها إلى مدير السوق', 'success');
            modal.style.display = 'none';
        });
        getEl('detailsDeleteOrderBtn')?.addEventListener('click', async () => {
            if (!detailsModalOrder) return;
            await confirmSupervisorDeleteOrder(detailsModalOrder.id, detailsModalOrder, isOrderWithoutAssignedSupervisor(detailsModalOrder) ? 'supervisor_soft_delete_unassigned_from_popup' : 'supervisor_soft_delete_from_popup');
            modal.style.display = 'none';
        });
    } else {
        footer.innerHTML = '';
        footer.style.display = 'none';
    }
    modal.style.display = 'flex';
}

function filterAllOrders() {
    const selections = synchronizeSupervisorCascadingFilters('all');
    const fromVal = getEl('managerFilterFrom')?.value;
    const toVal = getEl('managerFilterTo')?.value;
    const filterKey = `${getEl(`supervisorExtraFilter`)?.value || ``}|${selections.rep}|${selections.pharmacy}|${selections.status}|${selections.orderType}|${fromVal || ``}|${toVal || ``}`;
    if (allOrdersLastFilterKey && allOrdersLastFilterKey !== filterKey) allOrdersPageIndex = 0;
    allOrdersLastFilterKey = filterKey;

    const summaryFiltered = allOrdersRangeData.filter(order =>
        !isOrderDeleted(order) &&
        matchesExtraFilter(order, `supervisorExtraFilter`) &&
        supervisorOrderMatchesSelections(order, selections, null, fromVal, toVal)
    );
    const sortedAll = sortSupervisorOrders(summaryFiltered, 'all');
    const totalPages = Math.max(1, Math.ceil(sortedAll.length / ALL_ORDERS_PAGE_SIZE));
    if (allOrdersPageIndex >= totalPages) allOrdersPageIndex = totalPages - 1;
    const start = allOrdersPageIndex * ALL_ORDERS_PAGE_SIZE;
    const sorted = sortedAll.slice(start, start + ALL_ORDERS_PAGE_SIZE);
    allOrdersHasNextPage = allOrdersPageIndex + 1 < totalPages;

    renderAllOrders(sorted);
    renderAllOrdersPagination();
    updateAllOrdersStats(summaryFiltered);
    if (getEl('managerAllOrdersBtn')?.classList.contains('active')) {
        updateAdvancedManagerDashboard(summaryFiltered);
    }
}

const exportAllOrdersBtn = getEl('exportAllOrdersBtn');
if (exportAllOrdersBtn) exportAllOrdersBtn.onclick = () => {
    const btn = exportAllOrdersBtn;
    btn.disabled = true;
    btn.innerHTML = "<i class='ph ph-spinner ph-spin'></i><span>جاري التجهيز...</span>";
    try {
        const ordersToExport = getCurrentFilteredAllOrders();
        const flatData = buildFlatOrderExportRows(ordersToExport);
        if(flatData.length === 0) {
            showToast("لا توجد بيانات مطابقة للفلاتر للتصدير", "warning");
            return;
        }
        const ws = XLSX.utils.json_to_sheet(flatData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "الطلبيات");
        XLSX.writeFile(wb, "تقرير_الطلبيات_المفلترة.xlsx");
        showToast("تم تصدير الملف بنجاح", "success");
    } catch(e) {
        showToast("حدث خطأ أثناء التصدير", "error");
    } finally {
        btn.disabled = false;
        btn.innerHTML = "<i class='ph ph-file-xls'></i><span>تصدير جميع الطلبيات</span>";
    }
};

async function ensureProductsLoaded() {
    if (productsList.length > 0) return true;
    try {
        const prodSnap = await getDocs(collection(db, "products"));
        productsList = [];
        prodSnap.forEach(d => productsList.push({ id: d.id, ...d.data() }));
        productsList.sort((a,b) => a.name.localeCompare(b.name));
        return true;
    } catch(e) {
        return false;
    }
}

async function openEditOrder(orderId, userType) {
    if (userType === `representative`) {
        try { await loadBonusConfiguration(); } catch (error) { showToast(`تعذر تحميل شرائح البونص. أعد المحاولة لاحقا.`, `error`); return; }
    }
    const loaded = await ensureProductsLoaded();
    if (!loaded) { showToast("لم يتم تحميل المنتجات بشكل صحيح.", "error"); return; }

    const orderDoc = await getDoc(doc(db, "orders", orderId));
    if (!orderDoc.exists()) return showToast("الطلب غير موجود بالقاعدة.", "error");
    const order = orderDoc.data();
    editingOrderId = orderId;
    const isRepresentativeReturnedEdit = userType === 'representative' && canRepresentativeEditReturnedOrder({ id: orderId, ...order });
    const isSupervisorOrderEdit = APP_PAGE === 'supervisor' && userType !== 'representative';
    const lockRepSelection = isSupervisorOrderEdit || isRepresentativeReturnedEdit;
    const originalRepId = String(order.repId || '').trim();
    const originalRepName = String(order.repName || currentRepName || '').trim();

    let repOptionsHTML = '<option value="">-- اختر المندوب --</option>';
    const mainRepSelect = document.getElementById('repSelect');
    if(mainRepSelect && !lockRepSelection) {
        Array.from(mainRepSelect.options).forEach(opt => {
            if (opt.value) {
                repOptionsHTML += `<option value="${escapePrintHtml(opt.value)}" ${opt.value === order.repId ? 'selected' : ''}>${escapePrintHtml(opt.textContent)}</option>`;
            }
        });
    }

    const repFieldHTML = lockRepSelection
        ? `
                    <div style="flex: 1; min-width: 200px;">
                        <label style="font-weight: 600; font-size: 14px; margin-bottom: 8px; display: block; color: #333;">المندوب:</label>
                        <input type="text" value="${escapePrintHtml(originalRepName || 'غير محدد')}" readonly style="width: 100%; padding: 10px; border: 1px solid #cbd5e1; border-radius: 6px; outline: none; font-family: inherit; font-size: 14px; background: #f8fafc; color: #334155;">
                        <input type="hidden" id="editRepId" value="${escapePrintHtml(originalRepId)}">
                    </div>`
        : `
                    <div style="flex: 1; min-width: 200px;">
                        <label style="font-weight: 600; font-size: 14px; margin-bottom: 8px; display: block; color: #333;">المندوب:</label>
                        <select id="editRepSelect" style="width: 100%; padding: 10px; border: 1px solid #ccc; border-radius: 6px; outline: none; font-family: inherit; font-size: 14px;">
                            ${repOptionsHTML}
                        </select>
                    </div>`;

    let editPharmaciesData = [];
    let editPharmacyNames = [];
    let selectedEditPharmacy = null;
    let editPharmacyWasChanged = false;
    const pharmacyChoiceMap = new Map();
    const normalizeEditPharmacyName = value => String(value ?? ``)
        .normalize(`NFKC`)
        .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\uFEFF]/g, ``)
        .replace(/[أإآٱ]/g, `ا`).replace(/ى/g, `ي`)
        .replace(/[–—−]/g, `-`).replace(/\s*-\s*/g, `-`)
        .replace(/\s+/g, ` `).trim().toLocaleLowerCase(`ar`);
    const editPharmacyCode = pharmacy => String(pharmacy?.pharmacyCode || pharmacy?.pharmacy_code || pharmacy?.customerCode || ``).trim();
    const refreshEditPharmacyOptions = () => {
        pharmacyChoiceMap.clear();
        const counts = new Map();
        editPharmaciesData.forEach(p => {
            const k = normalizeEditPharmacyName(p.name);
            if (k) counts.set(k, (counts.get(k) || 0) + 1);
        });
        editPharmacyNames = editPharmaciesData.map(p => {
            const name = String(p.name || ``).trim();
            if (!name) return null;
            const code = editPharmacyCode(p);
            let label = counts.get(normalizeEditPharmacyName(name)) > 1 ? `${name} [${code || p.id || `بدون كود`}]` : name;
            if (pharmacyChoiceMap.has(label)) label = `${label} [${p.id || `مكرر`}]`;
            pharmacyChoiceMap.set(label, p);
            return label;
        }).filter(Boolean);
    };
    const resolveEditPharmacy = value => {
        const key = normalizeEditPharmacyName(value);
        if (!key) return { pharmacy: null, ambiguous: false };
        if (selectedEditPharmacy && normalizeEditPharmacyName(selectedEditPharmacy.name) === key
            && editPharmaciesData.includes(selectedEditPharmacy)) return { pharmacy: selectedEditPharmacy, ambiguous: false };
        const matches = editPharmaciesData.filter(p => normalizeEditPharmacyName(p.name) === key);
        const sameRep = lockRepSelection || String(document.getElementById(`editRepSelect`)?.value || ``) === originalRepId;
        if (sameRep && key === normalizeEditPharmacyName(order.pharmacyName)) {
            const id = String(order.pharmacyId || ``).trim();
            const code = String(getPharmacyCodeFromOrder(order) || ``).trim();
            const existing = (id && matches.find(p => String(p.id || ``).trim() === id))
                || (code && matches.find(p => editPharmacyCode(p) === code));
            return { pharmacy: existing || { name: order.pharmacyName, id, pharmacyCode: code, pharmacy_code: code }, ambiguous: false };
        }
        return { pharmacy: matches.length === 1 ? matches[0] : null, ambiguous: matches.length > 1 };
    };
    const onEditPharmacySelected = label => {
        editPharmacyWasChanged = true;
        selectedEditPharmacy = pharmacyChoiceMap.get(label) || null;
        if (selectedEditPharmacy) editPharmInput.value = selectedEditPharmacy.name || ``;
        editPharmInput.style.border = `1px solid #ccc`;
    };
    try {
        let pharmSnap;
        if (originalRepId) {
            const q = query(collection(db, "pharmacies"), where("rep_id", "==", originalRepId));
            pharmSnap = await getDocs(q);
        } else {
            pharmSnap = await getDocs(collection(db, "pharmacies"));
        }
        pharmSnap.forEach(d => {
            const data = d.data();
            editPharmaciesData.push({ id: d.id, ...data });
            if (data.name) editPharmacyNames.push(data.name);
        });
        if (order.pharmacyName && !editPharmacyNames.includes(order.pharmacyName)) {
            editPharmaciesData.push({
                name: order.pharmacyName,
                pharmacyCode: getPharmacyCodeFromOrder(order),
                pharmacy_code: getPharmacyCodeFromOrder(order),
                id: order.pharmacyId || '',
                rep_id: originalRepId
            });
            editPharmacyNames.push(order.pharmacyName);
        }
    } catch (error) {
        console.warn(`تعذر تحميل صيدليات تعديل الطلبية:`, error);
        showToast(`تعذر تحميل قائمة الصيدليات. يمكن إبقاء الصيدلية الأصلية.`, `warning`);
    }

    const editModal = document.getElementById('editOrderModal');
    if (editModal) editModal.style.display = 'flex';

    const container = document.getElementById('editOrderContainer');
    if (!container) return;

    container.innerHTML = `
        <div style="display: flex; flex-direction: column; height: 100%; max-height: 85vh; background: #fff; overflow: hidden;">
            <div style="flex: 0 0 auto; padding-bottom: 15px; margin-bottom: 10px; border-bottom: 2px solid #eee;">
                <h3 style="margin: 0 0 15px 0; color: #004a99;"><i class="ph ph-pencil-simple"></i> تعديل طلبية</h3>
                <div style="display: flex; gap: 15px; flex-wrap: wrap; background: #f8f9fa; padding: 15px; border-radius: 8px; border: 1px solid #e0e0e0;">
${repFieldHTML}
                    <div style="flex: 1; min-width: 200px; position: relative;">
                        <label style="font-weight: 600; font-size: 14px; margin-bottom: 8px; display: block; color: #333;">اسم الصيدلية:</label>
                        <div class="autocomplete-wrapper" style="width: 100%;">
                            <input type="text" id="editPharmacyInput" value="${escapePrintHtml(order.pharmacyName || '')}" placeholder="ابحث عن الصيدلية..." style="width:100%; padding: 10px; border: 1px solid #ccc; border-radius: 6px; outline: none; font-family: inherit; font-size: 14px;" autocomplete="off">
                            <div id="editPharmacySuggestions" class="autocomplete-list"></div>
                        </div>
                    </div>
                </div>
            </div>
            
            <div style="flex: 1 1 auto; overflow-y: auto; min-height: 0; border: 1px solid #ddd; border-radius: 8px; margin-bottom: 10px; background: #fff;">
                <table class="order-table" style="width: 100%; border-collapse: collapse; text-align: right; margin: 0;">
                    <thead style="background-color: #004a99; color: white; position: sticky; top: 0; z-index: 10;">
                        <tr>
                            <th style="padding: 12px; font-weight: normal; border-bottom: none;">الصنف</th>
                            <th style="padding: 12px; text-align: center; width: 70px; font-weight: normal; border-bottom: none;">الكمية</th>
                            <th style="padding: 12px; text-align: center; width: 70px; font-weight: normal; border-bottom: none;">البونص</th>
                            <th style="padding: 12px; text-align: center; width: 90px; font-weight: normal; border-bottom: none;">السعر</th>
                            <th style="padding: 12px; text-align: center; width: 100px; font-weight: normal; border-bottom: none;">المجموع</th>
                            <th style="padding: 12px; text-align: center; width: 120px; font-weight: normal; border-bottom: none;">ملاحظة</th>
                            <th style="padding: 12px; text-align: center; width: 50px; font-weight: normal; border-bottom: none;">حذف</th>
                        </tr>
                    </thead>
                    <tbody id="editOrderBody"></tbody>
                </table>
            </div>

            <div style="flex: 0 0 auto; background: #fff; padding-top: 10px; border-top: 2px solid #eee;">
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 15px; padding: 15px; background: #f8f9fa; border-radius: 8px; border: 1px solid #e0e0e0;">
                    <div>
                        <button type="button" id="editAddRowBtn" style="padding: 10px 20px; border-radius: 6px; cursor: pointer; border: 1px solid #004a99; background: #e6f2ff; color: #004a99; font-weight: bold; font-family: inherit; transition: all 0.2s;">
                            <i class="ph ph-plus"></i> إضافة صنف
                        </button>
                    </div>
                    <div style="display: flex; align-items: center; gap: 20px; flex-wrap: wrap;">
                        <h3 style="margin: 0; color: #d32f2f; font-size: 18px; font-weight: bold;"> الإجمالي: <span id="editGrandTotal">${parseFloat(order.grandTotal).toFixed(2)}</span> </h3>
                        <div style="display: flex; gap: 10px;">
                            <button type="button" onclick="closeEditModal()" style="padding: 10px 20px; border-radius: 6px; cursor: pointer; border: 1px solid #ccc; background: #fff; color: #333; font-weight: bold; font-family: inherit;"> إلغاء </button>
                            <button type="button" id="saveEditOrderBtn" style="padding: 10px 20px; border-radius: 6px; cursor: pointer; background: #004a99; color: white; border: none; font-weight: bold; font-family: inherit; display: flex; align-items: center; gap: 5px;"> <i class="ph ph-floppy-disk"></i> حفظ التعديلات </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;

    const editRepSelect = document.getElementById('editRepSelect');
    const editPharmInput = document.getElementById('editPharmacyInput');
    const editPharmSuggestions = document.getElementById('editPharmacySuggestions');

    refreshEditPharmacyOptions();
                setupAutocomplete(editPharmInput, editPharmSuggestions, editPharmacyNames, onEditPharmacySelected);

    if (editRepSelect && !lockRepSelection) {
        editRepSelect.addEventListener('change', async function() {
            const selectedRepId = this.value;
            editPharmacyWasChanged = true;
            editPharmaciesData = [];
            editPharmacyNames = [];
            selectedEditPharmacy = null;
            pharmacyChoiceMap.clear();
            editPharmInput.value = ``; 
            
            if (!selectedRepId) {
                editPharmInput.placeholder = 'اختر المندوب أولاً';
                refreshEditPharmacyOptions();
                setupAutocomplete(editPharmInput, editPharmSuggestions, editPharmacyNames, onEditPharmacySelected);
                return;
            }

            editPharmInput.placeholder = 'جاري تحميل الصيدليات...';
            try {
                const q = query(collection(db, "pharmacies"), where("rep_id", "==", selectedRepId));
                const pharmSnap = await getDocs(q);
                if (editRepSelect.value !== selectedRepId) return;
                pharmSnap.forEach(d => {
                    const data = d.data();
                    editPharmaciesData.push({ id: d.id, ...data });
                    if (data.name) editPharmacyNames.push(data.name);
                });
                editPharmInput.placeholder = 'ابحث عن الصيدلية...';
                refreshEditPharmacyOptions();
                setupAutocomplete(editPharmInput, editPharmSuggestions, editPharmacyNames, onEditPharmacySelected);
            } catch (error) { editPharmInput.placeholder = 'خطأ في التحميل'; }
        });
    }

    editPharmInput.addEventListener(`input`, event => {
        if (event.isTrusted) editPharmacyWasChanged = true;
        if (selectedEditPharmacy && normalizeEditPharmacyName(editPharmInput.value) !== normalizeEditPharmacyName(selectedEditPharmacy.name)) selectedEditPharmacy = null;
    });
    editPharmInput.addEventListener(`blur`, function() {
        const val = this.value.trim();
        this.style.border = editPharmacyWasChanged && val && !resolveEditPharmacy(val).pharmacy ? `2px solid red` : `1px solid #ccc`;
    });

    const editBody = document.getElementById('editOrderBody');
    if (editBody) editBody.innerHTML = ''; 

    function updateEditTotal() {
        let total = 0;
        document.querySelectorAll('#editOrderBody .row-total').forEach(td => total += parseFloat(td.innerText) || 0);
        const grandTotalEl = document.getElementById('editGrandTotal');
        if (grandTotalEl) grandTotalEl.innerText = total.toFixed(2);
    }

function addEditRow(productName='', qty=1, bonus=0, price=0, rowTotal=0, note='') {
        const tr = document.createElement('tr');
        tr.style.borderBottom = "1px solid #eee";
        tr.innerHTML = `
            <td style="padding: 8px;"><div class="autocomplete-wrapper"><input type="text" class="product-input" value="${productName.replace(/"/g, '&quot;')}" style="width:100%; min-width:200px; padding:8px; border:1px solid #ccc; border-radius:4px; outline:none;" autocomplete="off"><div class="autocomplete-list product-suggestions"></div></div></td>
            <td style="padding: 8px; text-align: center;"><input type="number" class="qty-input" value="${qty}" min="1" style="width: 65px; text-align: center; padding: 8px; border:1px solid #ccc; border-radius:4px; outline:none;"></td>
            <td style="padding: 8px; text-align: center; position:relative;">
                <input type="number" class="bonus-input" value="${bonus}" min="0" style="width: 65px; text-align: center; padding: 8px; border:1px solid #ccc; border-radius:4px; outline:none;">
                <span class="edit-bonus-pct" style="font-size:0.75rem; color:#004a99; font-weight:bold; display:block; text-align:center; margin-top:4px;"></span>
            </td>
            <td class="price-cell" style="padding: 8px; text-align: center; font-weight: bold; color: #333;">${parseFloat(price).toFixed(2)}</td>
            <td class="row-total" style="padding: 8px; text-align: center; font-weight: bold; color: #d32f2f;">${parseFloat(rowTotal).toFixed(2)}</td>
            <td style="padding: 8px;"><input type="text" class="item-note-input" value="${escapePrintHtml(note)}" placeholder="ملاحظة..." style="width:100%; min-width:100px; padding: 8px; border:1px solid #ccc; border-radius:4px; outline:none;"></td>
            <td style="padding: 8px; text-align: center;"><button type="button" class="btn-danger del-row" style="padding: 6px 10px; border-radius: 4px; border:none; background:#dc3545; color:white; cursor:pointer;"><i class="ph ph-trash"></i></button></td>
        `;
        const s = tr.querySelector('.product-input'), sug = tr.querySelector('.product-suggestions');
        const q = tr.querySelector('.qty-input'), p = tr.querySelector('.price-cell'), t = tr.querySelector('.row-total');
        const b = tr.querySelector('.bonus-input'), bPct = tr.querySelector('.edit-bonus-pct'); // 🟢 جلب حقول البونص
        const productNames = selectableOrderProductNames();
        
        // 🟢 وظيفة حساب نسبة البونص للتعديل
        function calcEditBonus() {
            const qVal = parseFloat(q.value) || 0;
            const bVal = parseFloat(b.value) || 0;
            if(qVal > 0 && bVal > 0) {
                bPct.innerText = `${Math.round((bVal / qVal) * 100)}% بونص`;
            } else {
                bPct.innerText = "";
            }
        }

        setupAutocomplete(s, sug, productNames, (selectedName) => { 
            const prod = productsList.find(pr => pr.name === selectedName);
            if (prod && isProductHidden(prod) && !(Array.isArray(order.items) && order.items.some(item => item.name === selectedName))) {
                s.value = '';
                s.dataset.productCode = '';
                return showToast('هذا الصنف مخفي عن ادخال الطلبيات حاليا.', 'warning');
            }
            tr.regularBonusChanged?.();
            const pr = prod ? parseFloat(prod.price) : 0; 
            s.dataset.productCode = prod?.productCode || prod?.product_code || prod?.code || ''; 
            p.innerText = pr.toFixed(2); 
            t.innerText = (pr * q.value).toFixed(2); 
            updateEditTotal(); 
        });

        s.addEventListener('blur', function() {
            const val = this.value.trim();
            if (val === "") return;
            const isValid = productsList.some(pr => pr.name === val && (!isProductHidden(pr) || (Array.isArray(order.items) && order.items.some(item => item.name === val))));
            if (!isValid) { this.style.border = "2px solid red"; } 
            else { this.style.border = "1px solid #ccc"; }
        });

        q.oninput = () => { 
            t.innerText = (parseFloat(p.innerText) * q.value).toFixed(2); 
            calcEditBonus(); // 🟢 التحديث عند تغيير الكمية
            updateEditTotal(); 
        };
        b.oninput = () => { calcEditBonus(); updateEditTotal(); }; // 🟢 التحديث عند تغيير البونص

        tr.querySelector('.del-row').onclick = () => { tr.remove(); updateEditTotal(); };
        
        if (APP_PAGE === `supervisor`) bindExtraNoteMarker(tr, `.item-note-input`, tr.querySelector(`td`));
        if (editBody) editBody.appendChild(tr);
        if (userType === `representative`) attachBonusRow(tr, name => productsList.find(product => product.name === name), updateEditTotal, { preserveExisting: !!productName });
        calcEditBonus(); // 🟢 حساب النسبة لحظة تحميل السطر للمرة الأولى
        updateEditTotal();
    }    
    if (order.items && order.items.length > 0) {
        order.items.forEach(item => { addEditRow(item.name, item.qty, item.bonus, item.price, item.total, item.note || ''); });
    } else { addEditRow(); }   
    const editAddBtn = document.getElementById('editAddRowBtn');
    if (editAddBtn) editAddBtn.onclick = () => addEditRow();
    
    const saveBtn = document.getElementById('saveEditOrderBtn');
    if (saveBtn) {
        const newSaveBtn = saveBtn.cloneNode(true);
        saveBtn.parentNode.replaceChild(newSaveBtn, saveBtn);
        newSaveBtn.onclick = async () => {
            const items = [];
            let invalidItem = false;

            const newRepId = lockRepSelection ? originalRepId : (editRepSelect?.value || '');
            if (!lockRepSelection && !newRepId) { editRepSelect.style.border = "2px solid red"; return showToast("يرجى اختيار المندوب أولاً.", "warning"); }
            const selectedBaseRepName = lockRepSelection ? originalRepName : editRepSelect.options[editRepSelect.selectedIndex].text;

            const newPharmName = editPharmInput.value.trim();
            // Updating items must never require reselecting or revalidating the order's existing pharmacy.
            // Only an explicit pharmacy/representative change requires resolving a pharmacy from the list.
            const { pharmacy: selectedPharm, ambiguous } = editPharmacyWasChanged
                ? resolveEditPharmacy(newPharmName)
                : { pharmacy: {
                    name: order.pharmacyName || ``,
                    id: order.pharmacyId || ``,
                    pharmacyCode: getPharmacyCodeFromOrder(order),
                    pharmacy_code: getPharmacyCodeFromOrder(order)
                }, ambiguous: false };
            if (!selectedPharm || !String(selectedPharm.name || ``).trim()) {
                editPharmInput.style.border = `2px solid red`;
                return showToast(ambiguous
                    ? `يوجد أكثر من صيدلية بهذا الاسم. اختر الصيدلية مع كودها من القائمة.`
                    : `يرجى اختيار صيدلية صحيحة من القائمة.`, `error`);
            }
            const newRepName = !editPharmacyWasChanged && lockRepSelection
                ? originalRepName
                : getOperationalRepNameForPharmacy(selectedPharm, selectedBaseRepName);
            const pharmacyChangeFields = editPharmacyWasChanged ? {
                pharmacyName: selectedPharm.name || newPharmName,
                pharmacyCode: editPharmacyCode(selectedPharm),
                pharmacyId: selectedPharm.id || order.pharmacyId || ``
            } : {};

            if (![...document.querySelectorAll(`#editOrderBody tr`)].every(row => !row.querySelector(`.product-input`)?.value.trim() || row.validateRegularBonus?.() !== false)) return;
            document.querySelectorAll('#editOrderBody tr').forEach(r => {
                const inp = r.querySelector('.product-input');
                if (inp && inp.value.trim() !== "") {
                    const isValid = productsList.some(prod => prod.name === inp.value.trim());
                    if (!isValid) { invalidItem = true; inp.style.border = "2px solid red"; } 
                    else {
                        inp.style.border = "1px solid #ccc";
                        items.push(createProductItemFromRow(r));                    
                    }
                }
            });

            if (invalidItem) return showToast("تأكد من صحة الأصناف المختارة.", "error");
            if (items.length === 0) return showToast("لا يمكن حفظ مسودة فارغة!", "warning");

            let validatedItems = items;
            let editedTypeInfo;
            try {
                await refreshInventoryReservations();
                const originalNames = new Set((Array.isArray(order.items) ? order.items : []).map(item => String(item.name || '').trim()));
                if (items.some(item => isProductHidden(item) && !originalNames.has(String(item.name || '').trim()))) {
                    return showToast('لا يمكن اضافة صنف مخفي عند تعديل الطلبية.', 'error');
                }
                validatedItems = tagItemsForExistingOrder(items, order);
                editedTypeInfo = evaluateOrderItemTypes(validatedItems);
                const expectedType = order.orderType === RESERVED_ORDER_TYPE || order.isReservedOrder === true ? RESERVED_ORDER_TYPE : (order.orderType === REGULAR_ORDER_TYPE ? REGULAR_ORDER_TYPE : '');
                if (editedTypeInfo.mixed || (expectedType && editedTypeInfo.orderType && editedTypeInfo.orderType !== expectedType)) {
                    return showToast(MIXED_ORDER_WARNING, 'warning');
                }
            } catch (error) {
                return showToast('تعذر التحقق من حالة الأصناف المحجوزة. لم يتم حفظ التعديل.', 'error');
            }

            try {
                const grandTotalEl = document.getElementById('editGrandTotal');
                const newGrandTotal = grandTotalEl ? parseFloat(grandTotalEl.innerText) : 0;
                
                const workflowReset = (isSupervisorPendingStatus(order.status) || isRepresentativeReturnedEdit)
                    ? { status: "pending_supervisor_approval", workflowStage: "supervisor", supervisorStatus: "pending_supervisor_approval", returnResolvedAt: new Date(), returnResolvedBy: newRepName }
                    : {};
                const actorName = isRepresentativeReturnedEdit ? newRepName : (currentManagerName || 'Supervisor');
                await updateOrderWithAudit(editingOrderId, { 
                    repId: newRepId, repName: newRepName, managerName: getManagerName(newRepName), 
                    ...pharmacyChangeFields,
                    items: validatedItems, grandTotal: newGrandTotal,
                    orderType: order.orderType || editedTypeInfo.orderType || REGULAR_ORDER_TYPE,
                    isReservedOrder: (order.orderType || editedTypeInfo.orderType) === RESERVED_ORDER_TYPE || order.isReservedOrder === true,
                    lastEditedBy: actorName, lastEditedByRole: isRepresentativeReturnedEdit ? 'representative' : 'supervisor', lastEditedAt: new Date(),
                    ...workflowReset
                }, buildAuditEntry(isRepresentativeReturnedEdit ? 'representative_resubmitted_returned_order' : 'supervisor_order_edited', actorName, isRepresentativeReturnedEdit ? 'representative' : 'supervisor', { orderId: editingOrderId, status: order.status || '' }, { grandTotal: newGrandTotal, status: workflowReset.status || order.status || '' }));
                showToast("تم تحديث الطلبية بنجاح", "success");
                closeEditModal();
            } catch (e) { showToast("حدث خطأ أثناء التحديث", "error"); }
        };
    }
}
function closeEditModal() { 
    const editModal = document.getElementById('editOrderModal');
    if (editModal) { editModal.style.display = 'none'; }
    editingOrderId = null; 
}
window.closeEditModal = closeEditModal;

async function loadReports() {
    const body = getEl('reportsBody');
    if (!body) return;
    body.innerHTML = '<tr><td colspan="7"><div class="skeleton" style="height:40px;width:100%;"></div></td></tr>';
    if(unsubReports) unsubReports();

    try {
        const reportsQuery = !isAdmin && currentRepId
            ? query(collection(db, "orders"), where("repId", "==", currentRepId))
            : collection(db, "orders");
        unsubReports = onSnapshot(reportsQuery, (snap) => {
            let os = [];
            snap.forEach(d => os.push({ id: d.id, ...d.data() }));
            os.sort((a,b) => (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
            if (!isAdmin && currentRepName) os = os.filter(o => o.repName === currentRepName);
            reportsOrdersData = os;
            const productChoices = new Set();
            os.forEach(order => (Array.isArray(order.items) ? order.items : []).forEach(item => {
                const name = String(item?.name || item?.productName || item?.product || '').trim();
                if (name) productChoices.add(name);
            }));
            const productOptions = getEl('reportProductOptions');
            if (productOptions) {
                productOptions.replaceChildren(...[...productChoices].sort((a,b) => a.localeCompare(b, 'ar')).map(name => {
                    const option = document.createElement('option');
                    option.value = name;
                    return option;
                }));
            }
            body.innerHTML = '';
            if (os.length === 0) {
                body.innerHTML = `<tr><td colspan="7"><div class="empty-state"><i class="ph ph-package"></i><h3>لا توجد طلبيات</h3></div></td></tr>`;
                return;
            }
            os.forEach(o => {
                const tr = document.createElement('tr');
                tr.className = `row-${o.status}`;
                tr.dataset.productNames = (Array.isArray(o.items) ? o.items : []).map(item => String(item?.name || item?.productName || item?.product || '')).join(' ').toLocaleLowerCase();
                tr.innerHTML = `
                    <td data-label="تحديد"><input type="checkbox" class="report-order-checkbox" value="${o.id}" style="width:18px;height:18px;cursor:pointer;margin:0;"></td>
                    <td data-label="آخر تحديث">${formatOrderLastAction(o)}</td>
                    <td data-label="المندوب" class="rep-col">${o.repName || '-'}</td>
                    <td data-label="الصيدلية" class="pharm-col">${o.pharmacyName || '-'}</td>
                    <td data-label="القيمة">${parseAppNumber(o.grandTotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td data-label="الحالة"><span class="status-badge ${getEffectiveOrderStatus(o)}">${getWorkflowStatusLabel(getEffectiveOrderStatus(o))}</span></td>
                    <td data-label="إجراء"><button class="btn-view" style="color:#004a99;"><i class="ph ph-eye"></i></button></td>
                `;
                tr.querySelector('.btn-view').onclick = () => showOrderDetails(o);
                body.appendChild(tr);
            });
            filterReportsTable();
        });
    } catch(e) { showToast("خطأ في الاتصال بالبيانات", "error"); }
}

function filterReportsTable() {
    const repFilter = (getEl('filterRep')?.value || '').trim().toLocaleLowerCase();
    const pharmFilter = (getEl('filterPharmacy')?.value || '').trim().toLocaleLowerCase();
    const productFilter = (getEl('filterReportProduct')?.value || '').trim().toLocaleLowerCase();
    document.querySelectorAll('#reportsBody tr').forEach(row => {
        if(row.children.length > 1) {
            const rep = row.querySelector('.rep-col')?.textContent.toLocaleLowerCase() || '';
            const pharm = row.querySelector('.pharm-col')?.textContent.toLocaleLowerCase() || '';
            const products = row.dataset.productNames || '';
            row.style.display = (rep.includes(repFilter) && pharm.includes(pharmFilter) && products.includes(productFilter)) ? '' : 'none';
        }
    });
}
function setupReportProductFilter() {
    const rep = getEl('filterRep');
    const pharmacy = getEl('filterPharmacy');
    if (!rep || !pharmacy || !rep.parentElement || rep.parentElement !== pharmacy.parentElement) return;
    if (getEl('filterReportProduct')) return;

    const panel = rep.parentElement;
    panel.classList.add('report-filter-panel');
    panel.style.removeProperty('display');
    panel.style.removeProperty('gap');
    panel.style.removeProperty('flex-wrap');

    const product = document.createElement('input');
    product.id = 'filterReportProduct';
    product.type = 'search';
    product.setAttribute('list', 'reportProductOptions');
    product.setAttribute('autocomplete', 'off');
    product.placeholder = 'ابحث أو اختر الصنف';

    const productOptions = document.createElement('datalist');
    productOptions.id = 'reportProductOptions';
    panel.appendChild(productOptions);

    [
        [rep, 'المندوب'],
        [pharmacy, 'الصيدلية'],
        [product, 'الصنف']
    ].forEach(([input, title]) => {
        input.removeAttribute('style');
        input.classList.add('report-filter-input');
        const field = document.createElement('div');
        field.className = 'report-filter-field';
        const label = document.createElement('label');
        label.htmlFor = input.id;
        label.textContent = title;
        field.append(label, input);
        panel.appendChild(field);
    });

    const style = document.createElement('style');
    style.textContent = `
        #reportsScreen .report-filter-panel {
            display:grid; grid-template-columns:repeat(3,minmax(0,1fr));
            gap:12px; margin-bottom:20px; padding:16px;
            border:1px solid rgba(9,153,153,.15); border-radius:16px;
            background:rgba(9,153,153,.035);
        }
        #reportsScreen .report-filter-field {display:flex; flex-direction:column; gap:7px; min-width:0}
        #reportsScreen .report-filter-field label {font-size:13px; font-weight:700; color:#087b7b}
        #reportsScreen .report-filter-input {
            width:100%; min-width:0; box-sizing:border-box;
            padding:12px 13px; border:1px solid #cbdede;
            border-radius:11px; background:#fff; color:#173b43;
            font:inherit; outline:none;
            transition:border-color .2s ease,box-shadow .2s ease;
        }
        #reportsScreen .report-filter-input:focus {
            border-color:#099999; box-shadow:0 0 0 3px rgba(9,153,153,.12);
        }
        @media(max-width:760px) {
            #reportsScreen .report-filter-panel {grid-template-columns:1fr; padding:12px; gap:10px}
        }
    `;
    document.head.appendChild(style);
}
setupReportProductFilter();

getEl('filterRep')?.addEventListener('input', filterReportsTable);
getEl('filterPharmacy')?.addEventListener('input', filterReportsTable);
getEl('filterReportProduct')?.addEventListener('input', filterReportsTable);
getEl('selectAllReportsOrders')?.addEventListener('change', function() {
    document.querySelectorAll('.report-order-checkbox').forEach(cb => cb.checked = this.checked);
});

const exportExcelBtn = getEl('exportExcelBtn');
if (exportExcelBtn) exportExcelBtn.onclick = async () => {
    const btn = exportExcelBtn;
    btn.innerHTML = "<i class='ph ph-spinner ph-spin'></i> جاري...";
    try {
        const snap = await getDocs(collection(db, "orders"));
        let allOrders = [];
        snap.forEach(d => allOrders.push({ id: d.id, ...d.data() }));
        if (!isAdmin && currentRepName) allOrders = allOrders.filter(o => o.repName === currentRepName);
        const flatData = buildFlatOrderExportRows(allOrders);
        if (flatData.length === 0) { showToast("لا توجد بيانات للتصدير", "warning"); return; }
        const ws = XLSX.utils.json_to_sheet(flatData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "الطلبيات");
        XLSX.writeFile(wb, "تقرير_طلبيات.xlsx");
        showToast("اكتمل التصدير!", "success");
    } catch (e) { showToast("حدث خطأ في استخراج البيانات", "error"); }
    finally { btn.innerHTML = "<i class='ph ph-file-xls'></i> تصدير للاكسل"; }
};

const navOrderBtn = getEl(`navOrderBtn`);
if (navOrderBtn) navOrderBtn.onclick = () => openOrderPharmacyPicker();
const navMyOrdersBtn = getEl(`navMyOrdersBtn`);
if (navMyOrdersBtn) navMyOrdersBtn.onclick = () => {
    document.body.dataset.repTab = `my-orders`;
    document.querySelectorAll(`.screen`).forEach(screen => screen.style.display = `none`);
    getEl(`myOrdersScreen`).style.display = `block`;
    document.querySelectorAll(`.btn-tab`).forEach(button => button.classList.remove(`active`));
    navMyOrdersBtn.classList.add(`active`);
    loadMyOrders();
};
const navFinanceRejectedBtn = getEl(`navFinanceRejectedBtn`);
if (navFinanceRejectedBtn) navFinanceRejectedBtn.onclick = () => {
    document.body.dataset.repTab = `finance-rejected`;
    document.querySelectorAll(`.screen`).forEach(screen => screen.style.display = `none`);
    getEl(`financeRejectedScreen`).style.display = `block`;
    document.querySelectorAll(`.btn-tab`).forEach(button => button.classList.remove(`active`));
    navFinanceRejectedBtn.classList.add(`active`);
    renderFinanceRejectedOrders();
};
const navReportsBtn = getEl('navReportsBtn');
if (navReportsBtn) navReportsBtn.onclick = () => {
    document.body.dataset.repTab = 'reports';
    document.querySelectorAll('.screen').forEach(s => s.style.display = 'none');
    getEl('reportsScreen').style.display = 'block';
    document.querySelectorAll('.btn-tab').forEach(b => b.classList.remove('active'));
    navReportsBtn.classList.add('active');
    loadReports();
};
const logoutBtn = getEl('logoutBtn');
if (logoutBtn) logoutBtn.onclick = async () => {
    if (!await window.DadDialog.confirm("هل أنت متأكد من تسجيل الخروج؟")) return;
    clearRepSession();
    clearAdminSession();
    sessionStorage.removeItem('activeOrderContext');
    sessionStorage.removeItem('adminOrderMode');
    window.location.href = 'login.html';
};

let selectedAdminType = null;
let selectedAdminName = null;

document.querySelectorAll('.btn-admin-opt').forEach(btn => {
    btn.onclick = (e) => {
        document.querySelectorAll('.btn-admin-opt').forEach(b => b.classList.remove('active'));
        const targetBtn = e.currentTarget;
        targetBtn.classList.add('active');
        selectedAdminType = targetBtn.getAttribute('data-type');
        selectedAdminName = targetBtn.getAttribute('data-name');
    };
});

const adminModeBtn = getEl('adminModeBtn');
if (adminModeBtn) adminModeBtn.onclick = () => {
    const isNoticeShown = localStorage.getItem('systemUpdate_v1');
    if (!isNoticeShown && getEl('updateNoticeModal')) {
        getEl('updateNoticeModal').style.display = 'flex';
        const closeBtn = getEl('closeUpdateNoticeBtn');
        if (closeBtn) closeBtn.onclick = () => {
            getEl('updateNoticeModal').style.display = 'none';
            localStorage.setItem('systemUpdate_v1', 'true');
            openAdminLoginBox();
        };
    } else { openAdminLoginBox(); }
};

function openAdminLoginBox() {
    const modal = getEl('adminLoginModal');
    if (!modal) return;
    modal.style.display = 'flex';
    const passInput = getEl('adminPasswordInput');
    if (passInput) { passInput.value = ''; passInput.focus(); }
}

const confirmAdminLoginBtn = getEl('confirmAdminLoginBtn');
function submitAdminLogin(e) {
    e.preventDefault();
    if (!selectedAdminType) return showToast("الرجاء تحديد هويتك من البطاقات أعلاه", "warning");
    const pass = getEl('adminPasswordInput')?.value || '';
    const SECRET_HASH = "MjAyNjA0";
    if (btoa(pass) === SECRET_HASH) {
        const rememberMe = !!(getEl('rememberAdmin')?.checked || getEl('rememberMe')?.checked);
        clearRepSession();
        sessionStorage.removeItem(`activeOrderContext`);
        sessionStorage.removeItem(`adminOrderMode`);
        saveAdminSession(selectedAdminName, selectedAdminType, rememberMe);
        if (selectedAdminType === 'reports') {
            sessionStorage.removeItem('adminOrderMode');
            window.location.href = 'reports.html';
        } else {
            window.location.href = new URLSearchParams(location.search).get(`returnTo`) === `monthly-export` ? `monthly-export.html` : `supervisor.html`;
        }
    } else {
        showToast("رمز المرور غير صحيح!", "error");
    }
}
const administratorLoginForm = getEl(`adminLoginForm`);
if (administratorLoginForm) administratorLoginForm.addEventListener(`submit`, submitAdminLogin);
else if (confirmAdminLoginBtn) {
    confirmAdminLoginBtn.onclick = submitAdminLogin;
    getEl(`adminPasswordInput`)?.addEventListener(`keydown`, event => {
        if (event.key === `Enter` && !event.isComposing) { event.preventDefault(); confirmAdminLoginBtn.click(); }
    });
}
getEl('selectAllAllOrders')?.addEventListener('change', function() {
    const checkboxes = document.querySelectorAll('.all-order-checkbox');
    checkboxes.forEach(cb => cb.checked = this.checked);
});

async function handleAllOrdersBulkAction(actionType) {
    const selectedCheckboxes = document.querySelectorAll('.all-order-checkbox:checked');
    const orderIds = Array.from(selectedCheckboxes).map(cb => cb.value);
    if (orderIds.length === 0) { return showToast("الرجاء تحديد طلبية واحدة على الأقل", "warning"); }
    const actionText = actionType === 'approve' ? 'الموافقة على' : 'حذف';
    if (!await window.DadDialog.confirm(`تحذير: هل أنت متأكد من ${actionText} ${orderIds.length} طلبية دفعة واحدة؟`)) return;
    try {
        const skipped = [];
        const promises = orderIds.map(id => {
            const order = allOrdersData.find(o => o.id === id) || {};
            if (actionType === 'approve') {
                if (!canCurrentSupervisorApproveOrder(order)) {
                    skipped.push(id);
                    return Promise.resolve('skipped_not_allowed');
                }
                return approveOrderBySupervisor(id, order, isOrderWithoutAssignedSupervisor(order) ? 'supervisor_bulk_approved_unassigned_orders' : 'supervisor_bulk_approved_all_orders');
            }
            if (!canCurrentSupervisorDeleteOrder(order)) {
                skipped.push(id);
                return Promise.resolve('skipped_not_allowed_to_delete');
            }
            return softDeleteOrderBySupervisor(id, order, isOrderWithoutAssignedSupervisor(order) ? 'supervisor_bulk_soft_delete_unassigned_orders' : 'supervisor_bulk_soft_delete_all_orders');
        });
        await Promise.all(promises);
        showToast(skipped.length ? `تم تنفيذ الأمر على الطلبيات المسموحة فقط. تم تجاوز ${skipped.length} طلبية.` : "تم تنفيذ الأمر بنجاح", skipped.length ? "warning" : "success");
        if(getEl('selectAllAllOrders')) getEl('selectAllAllOrders').checked = false;
    } catch (error) { showToast("حدث خطأ أثناء التنفيذ الشامل", "error"); }
}

getEl('bulkApproveAllBtn')?.addEventListener('click', () => handleAllOrdersBulkAction('approve'));
getEl('bulkDeleteAllBtn')?.addEventListener('click', () => handleAllOrdersBulkAction('delete'));

window.closeModal = () => { const modal = getEl('detailsModal'); if (modal) modal.style.display = 'none'; detailsModalOrder = null; };

// تفعيل فرز جداول المشرف
initializeSupervisorTableSorting();

// تشغيل التحميل المبدئي
loadInitialData();

// فلاتر التاريخ (للمدير)
const managerFilterFrom = document.getElementById('managerFilterFrom');
const managerFilterTo = document.getElementById('managerFilterTo');
const btnTodayOrders = document.getElementById('btnTodayOrders');
const btnClearManagerFilter = document.getElementById('btnClearManagerFilter');

function handleManagerDateChange() {
    applyManagerFilters();
    if (document.getElementById('managerAllOrdersBtn')?.classList.contains('active')) {
        allOrdersPageIndex = 0;
        loadAllCompanyOrders();
    } else {
        filterAllOrders();
    }
}
managerFilterFrom?.addEventListener('change', handleManagerDateChange);
managerFilterTo?.addEventListener('change', handleManagerDateChange);

btnTodayOrders?.addEventListener('click', () => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const todayStr = `${yyyy}-${mm}-${dd}`;
    managerFilterFrom.value = todayStr;
    managerFilterTo.value = todayStr;
    handleManagerDateChange();
});

btnClearManagerFilter?.addEventListener('click', () => {
    if (managerFilterFrom) managerFilterFrom.value = '';
    if (managerFilterTo) managerFilterTo.value = '';

    [
        'managerRepFilter',
        'managerPharmacyFilter',
        'managerStatusFilter',
        `managerOrderTypeFilter`,
        `supervisorExtraFilter`,
        'filterAllRep',
        'filterAllPharmacy',
        'filterAllStatus',
        `filterAllOrderType`
    ].forEach(id => {
        const control = getEl(id);
        if (!control) return;
        control.value = '';
        control._supervisorSelectedValue = '';
        closeSupervisorSearchFilter(control);
    });

    handleManagerDateChange();
    showToast('تم محو جميع الفلاتر', 'success');
});


// Uses the existing supervisor export schema; server-only reads prevent stale downloads.
async function runMonthlyExport() {
    const status = getEl(`exportStatus`);
    const retry = getEl(`retryExport`);
    const download = getEl(`downloadExport`);
    const session = getAdminSession();
    if (!session || session.type !== `manager`) {
        location.replace(`login.html?returnTo=monthly-export`);
        return;
    }
    const monthPicker = getEl(`exportMonth`);
    const now = new Date();
    if (!monthPicker.value) monthPicker.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, `0`)}`;
    monthPicker.onchange = () => { if (!monthPicker.disabled) runMonthlyExport(); };
    const month = monthPicker.value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        status.textContent = `اختر شهرا صحيحا للتصدير.`;
        retry.hidden = false;
        return;
    }
    const [year, monthNumber] = month.split(`-`).map(Number);
    const start = new Date(year, monthNumber - 1, 1);
    const end = new Date(year, monthNumber, 1);
    retry.onclick = runMonthlyExport;
    retry.hidden = true;
    download.hidden = true;
    monthPicker.disabled = true;
    status.textContent = `جاري جلب جميع طلبيات الشهر من الخادم...`;
    getEl(`exportPeriod`).textContent = `${month}-01 — ${month}-${new Date(year, monthNumber, 0).getDate()}`;
    try {
        const { getDocsFromServer } = await import(`https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js`);
        const [snapshot, products] = await Promise.all([
            getDocsFromServer(query(collection(db, `orders`), where(`createdAt`, `>=`, start), where(`createdAt`, `<`, end))),
            getDocsFromServer(collection(db, `products`))
        ]);
        productsList = products.docs.map(item => ({ id: item.id, ...item.data() }));
        const orders = sortSupervisorOrders(snapshot.docs.map(item => ({ id: item.id, ...item.data() })), `all`);
        const rows = buildFlatOrderExportRows(orders);
        if (!rows.length) {
            status.textContent = `لا توجد أصناف طلبيات للتصدير خلال هذا الشهر.`;
            retry.hidden = false;
            return;
        }
        const sheet = XLSX.utils.json_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, `الطلبيات`);
        const filename = `تقرير_الطلبيات_المفلترة.xlsx`;
        download.onclick = () => XLSX.writeFile(workbook, filename);
        download.hidden = false;
        status.textContent = `تم تجهيز ${orders.length.toLocaleString(`en-US`)} طلبية و${rows.length.toLocaleString(`en-US`)} صنف. إذا لم يبدأ التنزيل اضغط الزر أدناه.`;
        download.click();
    } catch (error) {
        console.error(`Monthly export failed`, error);
        status.textContent = `تعذر تجهيز الملف الكامل. تحقق من الاتصال ثم أعد المحاولة.`;
        retry.hidden = false;
    } finally {
        monthPicker.disabled = false;
    }
    retry.onclick = runMonthlyExport;
}

getEl(`supervisorExtraFilter`)?.addEventListener(`change`, () => { allOrdersPageIndex = 0; applyManagerFilters(); filterAllOrders(); });

