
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
import { db, collection, getDocs, doc, getDoc, updateDoc, query, where, orderBy, limit, startAfter, documentId, onSnapshot } from './firebase.js';
import { getDocFromServer, or } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { createRepresentativeLabels } from './representative-labels.mjs';

let repLabels = createRepresentativeLabels();
const representativeLabel = (order, fallback = '') => repLabels.nameFor(order, fallback);


const COMPANY_LOGO_URL = 'https://www.dadgroup.com/wp-content/uploads/2023/11/uplift-dad-website-05.png';
const WORKFLOW_PAGE = document.body?.dataset?.page || '';
const $ = id => document.getElementById(id);

const STATUS_LABELS = {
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
    orders_staff_edited_returned_to_finance: 'تم تعديله وإرجاعه للمالية',
    returned_to_rep: 'مرجعة للمندوب',
    returned_to_supervisor: 'مرجعة للمشرف',
    returned_to_market_manager: 'مرجعة لمدير السوق',
    returned_to_finance: 'مرجعة للمالية',
    deleted_by_orders_staff: 'محذوفة من فريق المعالجة',
    deleted_by_supervisor: 'محذوف من المشرف',
    approved: 'موافق عليه',
    returned: 'مرتجع',
    rejected: 'مرفوض',
    deleted_by_market_manager: 'محذوف من مدير السوق',
    deleted_by_reports: 'محذوف من التقارير'
};

const state = {
    orders: [],
    visibleOrders: [],
    selectedOrder: null,
    unsub: null,
    productsByName: new Map(),
    pharmacyAreasByCode: new Map(),
    pharmacyAreasByName: new Map(),
    pharmacyAreasLoaded: false,
    pharmacyAreasPromise: null,
    onOrdersChange: null,
    renderToken: 0,
    allOrdersLoaded: false,
    allOrdersLoading: false,
    lastRefreshAt: 0,
    loadToken: 0,
    suspendRender: false,
    ordersStaffTab: 'approved',
    staffLiveById: null,
    staffHistoryById: null,
    staffDepartures: new Map()
};

const financePharmacyHistoryCache = new Map();

const WORKFLOW_CACHE_VERSION = '20260630_orders_staff_export_columns_finance_note_fix1';
const CACHE_MAX_AGE_MS = 1000 * 60 * 60 * 12;
const PAGE_CACHE_KEY = `dad_orders_${WORKFLOW_CACHE_VERSION}_${WORKFLOW_PAGE || 'workflow'}`;
const ALL_ORDERS_CACHE_KEY = `dad_orders_${WORKFLOW_CACHE_VERSION}_orders_staff_all`;
const RESERVED_ORDER_TYPE = 'reserved';
const REGULAR_ORDER_TYPE = 'regular';
const MIXED_ORDER_WARNING = 'يرجى إدخال طلبية منفصلة للأصناف المحجوزة/المقطوعة';

function isReservedOrder(order = {}) {
    return order.orderType === RESERVED_ORDER_TYPE || order.isReservedOrder === true;
}

function getOrderTypeForFilter(order = {}) {
    return isReservedOrder(order) ? RESERVED_ORDER_TYPE : REGULAR_ORDER_TYPE;
}

function reservedOrderBadgeHtml(order = {}) {
    return isReservedOrder(order)
        ? '<span class="reserved-order-badge"><i class="ph ph-lock-key"></i> أصناف محجوزة / مقطوعة</span>'
        : '';
}

function markReservedWorkflowRow(row, order = {}) {
    if (row) row.classList.toggle('reserved-order-row', isReservedOrder(order));
}

function normalizeReservationKey(value) {
    return String(value || '').trim().toLocaleLowerCase('en-US');
}

function reservationKeys(value = {}) {
    const keys = [];
    const productId = value.id || value.productId || value.reservationProductId || '';
    const productCode = value.productCode || value.product_code || value.code || '';
    const name = value.name || value.productName || '';
    if (productId) keys.push(`id:${normalizeReservationKey(productId)}`);
    if (productCode) keys.push(`code:${normalizeReservationKey(productCode)}`);
    if (name) keys.push(`name:${normalizeReservationKey(name)}`);
    return keys;
}

async function loadReservedProductKeys() {
    const snap = await getDocs(collection(db, 'inventoryReservations'));
    const keys = new Set();
    snap.forEach(row => {
        const data = row.data();
        if (data?.active === false) return;
        reservationKeys({ id: data.productId || row.id, ...data }).forEach(key => keys.add(key));
    });
    return keys;
}

function resolveWorkflowProduct(item = {}) {
    const byName = state.productsByName.get(String(item.name || '').trim());
    return byName || item;
}

async function validateWorkflowEditedItems(items = [], order = {}) {
    const reservedKeys = await loadReservedProductKeys();
    const expectedType = isReservedOrder(order) ? RESERVED_ORDER_TYPE : (order.orderType === REGULAR_ORDER_TYPE ? REGULAR_ORDER_TYPE : '');
    const originalNames = new Set((Array.isArray(order.items) ? order.items : []).map(item => String(item.name || '').trim()));
    const tagged = items.map(item => {
        const product = resolveWorkflowProduct(item);
        const name = String(item.name || '').trim();
        let reserved;
        if (expectedType && originalNames.has(name)) reserved = expectedType === RESERVED_ORDER_TYPE;
        else reserved = reservationKeys(product).some(key => reservedKeys.has(key));
        return { ...item, isReservedItem: reserved, reservationProductId: reserved ? (product.id || item.reservationProductId || '') : '' };
    });
    const types = new Set(tagged.map(item => item.isReservedItem === true ? RESERVED_ORDER_TYPE : REGULAR_ORDER_TYPE));
    const derivedType = types.size === 1 ? [...types][0] : '';
    return {
        ok: types.size <= 1 && (!expectedType || !derivedType || expectedType === derivedType),
        items: tagged,
        orderType: expectedType || derivedType || REGULAR_ORDER_TYPE
    };
}

function debounce(fn, delay = 160) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), delay);
    };
}

function nextFrame() {
    return new Promise(resolve => {
        if ('requestIdleCallback' in window) {
            requestIdleCallback(resolve, { timeout: 120 });
        } else {
            setTimeout(resolve, 0);
        }
    });
}

function compactOrder(order = {}) {
    return {
        id: order.id || '',
        status: order.status || '',
        workflowStage: order.workflowStage || '',
        createdAt: order.createdAt || null,
        updatedAt: order.updatedAt || null,
        changedAt: order.changedAt || null,
        repName: order.repName || '',
        representativeName: order.representativeName || '',
        pharmacyName: order.pharmacyName || '',
        pharmacyCode: order.pharmacyCode || order.pharmacy_code || order.customerCode || '',
        pharmacy_code: order.pharmacy_code || '',
        customerCode: order.customerCode || '',
        grandTotal: order.grandTotal || 0,
        total: order.total || 0,
        orderType: order.orderType || '',
        isReservedOrder: order.isReservedOrder === true,
        orderNote: order.orderNote || '',
        note: order.note || '',
        notes: order.notes || '',
        repNote: order.repNote || '',
        representativeNote: order.representativeNote || '',
        items: Array.isArray(order.items) ? order.items : [],
        supervisorStatus: order.supervisorStatus || '',
        supervisorRejectionReason: order.supervisorRejectionReason || '',
        marketManagerStatus: order.marketManagerStatus || '',
        marketManagerRejectionReason: order.marketManagerRejectionReason || '',
        financeStatus: order.financeStatus || '',
        financeApprovalNote: order.financeApprovalNote || '',
        financeVisibleNote: order.financeVisibleNote || '',
        financeRejectionReason: order.financeRejectionReason || '',
        area: order.area || '',
        Area: order.Area || '',
        region: order.region || '',
        Region: order.Region || '',
        pharmacyArea: order.pharmacyArea || '',
        pharmacy_area: order.pharmacy_area || '',
        returnReason: order.returnReason || '',
        returnTarget: order.returnTarget || '',
        returnedBy: order.returnedBy || '',
        returnedByRole: order.returnedByRole || '',
        returnedAt: order.returnedAt || null,
        orderStaffStatus: order.orderStaffStatus || '',
        exportedAt: order.exportedAt || null,
        hiddenByOrderStaff: order.hiddenByOrderStaff === true,
        hiddenAt: order.hiddenAt || null,
        invoicedAt: order.invoicedAt || null,
        isInvoiced: order.isInvoiced === true,
        exportHistory: Array.isArray(order.exportHistory) ? order.exportHistory.slice(-20) : [],
        printHistory: Array.isArray(order.printHistory) ? order.printHistory.slice(-20) : [],
        auditTrail: Array.isArray(order.auditTrail) ? order.auditTrail.slice(-50) : []
    };
}

function sortOrders(orders) {
    return [...orders].sort((a, b) => (getOrderLastActionDate(b)?.getTime() || 0) - (getOrderLastActionDate(a)?.getTime() || 0));
}

function readCache(key) {
    try {
        const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
        if (!raw) return null;
        const payload = JSON.parse(raw);
        if (!payload || !Array.isArray(payload.orders)) return null;
        if (Date.now() - (payload.savedAt || 0) > CACHE_MAX_AGE_MS) return null;
        return payload.orders;
    } catch (error) {
        return null;
    }
}

function writeCache(key, orders) {
    const maxCacheRows = key === ALL_ORDERS_CACHE_KEY ? 2000 : 3000;
    try {
        const compact = orders.slice(0, maxCacheRows).map(compactOrder);
        localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), orders: compact }));
    } catch (error) {
        try { sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), orders: orders.slice(0, 400).map(compactOrder) })); } catch (_) {}
    }
}

function readProductsCache() {
    try {
        const raw = localStorage.getItem(`dad_products_${WORKFLOW_CACHE_VERSION}`) || sessionStorage.getItem(`dad_products_${WORKFLOW_CACHE_VERSION}`);
        if (!raw) return null;
        const payload = JSON.parse(raw);
        if (!payload || !Array.isArray(payload.products)) return null;
        if (Date.now() - (payload.savedAt || 0) > CACHE_MAX_AGE_MS) return null;
        return payload.products;
    } catch (_) {
        return null;
    }
}

function writeProductsCache(products) {
    const compact = products.map(product => ({
        id: product.id || '',
        name: product.name || '',
        productCode: product.productCode || product.product_code || product.code || '',
        product_code: product.product_code || '',
        code: product.code || '',
        price: product.price ?? product.unitPrice ?? product.value ?? 0
    }));
    try {
        localStorage.setItem(`dad_products_${WORKFLOW_CACHE_VERSION}`, JSON.stringify({ savedAt: Date.now(), products: compact }));
    } catch (_) {
        try { sessionStorage.setItem(`dad_products_${WORKFLOW_CACHE_VERSION}`, JSON.stringify({ savedAt: Date.now(), products: compact.slice(0, 1000) })); } catch (__) {}
    }
}

function setLoadingRow(tbodyId, colspan, message = 'جاري تحميل البيانات...') {
    const body = $(tbodyId);
    if (!body) return;
    body.innerHTML = `<tr><td colspan="${colspan}"><div class="empty-state"><i class="ph ph-circle-notch ph-spin"></i><h3>${escapeHtml(message)}</h3></div></td></tr>`;
}

function showDataModeNotice(message) {
    const el = $('dataModeNotice');
    if (el) el.textContent = message || '';
}

function needsMissingMarketApproval(order = {}) {
    if (order.status !== `finance_pending`) return false;
    const audit = Array.isArray(order.auditTrail) ? order.auditTrail : [];
    const enteredBySupervisor = order.createdByRole === `supervisor` ||
        audit.some(entry => entry?.action === `order_created` && entry.role === `supervisor`);
    const isOthers = /^اخرين(?:\s*[-–—]|$)/.test(String(order.repName || order.representativeName || ``).trim().replace(/[أإآ]/g, `ا`));
    if (!enteredBySupervisor && !(isOthers && (order.supervisorApprovedBy || order.supervisorStatus === `supervisor_approved`))) {
        return false;
    }
    const hasMarketApproval = order.marketManagerApprovedAt || order.marketManagerApprovedBy ||
        audit.some(entry => entry?.action === `market_manager_approved` && entry.role === `market_manager`);
    return !hasMarketApproval;
}

function currentPageOrderSource(useSeparateStaffQueries = false) {
    const ordersRef = collection(db, 'orders');
    if (WORKFLOW_PAGE === `market-manager`) return query(ordersRef, where(`status`, `in`, [
        `market_manager_pending`, `supervisor_approved`, `returned_to_market_manager`, `finance_pending`
    ]));
    if (WORKFLOW_PAGE === 'finance-controller') return query(ordersRef, where('status', 'in', ['finance_pending', 'finance_rejected', 'returned_to_finance']));
    if (WORKFLOW_PAGE === 'orders-staff') {
        const filters = [
            where('status', 'in', ['orders_staff_pending', 'orders_staff_hidden', 'orders_staff_exported', 'finance_approved']),
            where('orderStaffStatus', 'in', ['orders_staff_pending', 'orders_staff_hidden', 'orders_staff_exported']),
            where('financeStatus', '==', 'finance_approved')
        ];
        // Same union of current and legacy order states, deduplicated on the server.
        return useSeparateStaffQueries
            ? filters.map(filter => query(ordersRef, filter))
            : query(ordersRef, or(...filters));
    }
    return ordersRef;
}

function showToast(message, type = 'info') {
    const container = $('toast-container');
    if (!container) return window.DadDialog.alert(message);
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'ph-check-circle' : type === 'error' ? 'ph-warning-circle' : type === 'warning' ? 'ph-warning' : 'ph-info';
    toast.innerHTML = `<i class="ph ${icon}" style="font-size:1.25rem"></i><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    requestAnimationFrame(() => {
        toast.style.transform = 'translateX(0)';
        toast.style.opacity = '1';
    });
    setTimeout(() => {
        toast.style.animation = 'fadeOut 0.25s forwards';
        setTimeout(() => toast.remove(), 250);
    }, 3600);
}

function parseNumber(value) {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const normalized = String(value)
        .replace(/,/g, '')
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[^0-9.\-]/g, '')
        .trim();
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
}

function formatMoney(value) {
    return parseNumber(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function normalizeDate(value) {
    if (!value) return null;
    if (value.toDate && typeof value.toDate === 'function') return value.toDate();
    if (typeof value === 'object' && typeof value.seconds === 'number') {
        return new Date(value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000));
    }
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}

function formatDateTime(value) {
    const d = normalizeDate(value);
    return d ? d.toLocaleString('en-GB') : '-';
}

function getOrderLastActionDate(order = {}) {
    const dates = [order.changedAt, order.updatedAt, order.createdAt]
        .map(value => normalizeDate(value))
        .filter(Boolean);
    if (!dates.length) return null;
    return new Date(Math.max(...dates.map(date => date.getTime())));
}

function formatOrderLastAction(order = {}) {
    return formatDateTime(getOrderLastActionDate(order));
}

function toDateInputValue(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function firstDayOfMonth() {
    const now = new Date();
    return toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function statusLabel(status) {
    return STATUS_LABELS[status] || status || '-';
}

function getOrderNote(order = {}) {
    return order.orderNote || order.note || order.notes || order.repNote || order.representativeNote || order.order_note || '';
}


function getFinanceVisibleNote(order = {}) {
    const notes = [
        order.financeApprovalNote,
        order.financeVisibleNote,
        order.financeRejectionReason
    ].filter(v => v !== undefined && v !== null && String(v).trim() !== '');
    return notes.length ? String(notes[0]).trim() : '';
}

function getFinanceApprovalExportNote(order = {}) {
    const approvalNote = String(order.financeApprovalNote || '').trim();
    if (approvalNote) return approvalNote;

    const status = order.status || '';
    const financeStatus = order.financeStatus || '';
    const isFinanceApprovedFlow = financeStatus === 'finance_approved' || [
        'orders_staff_pending',
        'orders_staff_exported',
        'orders_staff_hidden'
    ].includes(status);

    return isFinanceApprovedFlow ? String(order.financeVisibleNote || '').trim() : '';
}

function getRawPrimaryStatus(order = {}) {
    return order.status || order.orderStatus || order.workflowStatus || '';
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

function orderHasAuditAction(order = {}, actions = []) {
    const allowed = new Set(actions);
    const rows = Array.isArray(order.auditTrail) ? order.auditTrail : [];
    return rows.some(entry => allowed.has(entry?.action || entry?.type || ''));
}

function orderHasHiddenInvoiceEvidence(order = {}) {
    const exportRows = Array.isArray(order.exportHistory) ? order.exportHistory : [];
    return order.orderStaffStatus === 'orders_staff_hidden' ||
        order.hiddenByOrderStaff === true ||
        order.isInvoiced === true ||
        !!order.invoicedAt ||
        exportRows.some(entry => entry?.hideAfterExport === true || entry?.invoiced === true) ||
        orderHasAuditAction(order, ['orders_staff_hidden', 'orders_staff_hide_after_export', 'orders_staff_invoiced_and_hidden_after_export']);
}

function orderHasStaffExportEvidence(order = {}) {
    const exportRows = Array.isArray(order.exportHistory) ? order.exportHistory : [];
    return order.orderStaffStatus === 'orders_staff_exported' ||
        order.orderStaffExported === true ||
        !!order.exportedAt ||
        exportRows.some(entry => {
            const source = String(entry?.source || '').toLowerCase();
            const userRole = String(entry?.role || entry?.exportedByRole || '').toLowerCase();
            const fileName = String(entry?.fileName || '').toLowerCase();
            return source.includes('orders_staff') ||
                userRole.includes('orders_staff') ||
                fileName.startsWith('orders_staff_') ||
                entry?.orderStaffExport === true;
        }) ||
        orderHasAuditAction(order, ['orders_staff_export', 'orders_staff_exported']);
}

function orderHasExportEvidence(order = {}) {
    return orderHasStaffExportEvidence(order);
}

function getPrimaryStatus(order = {}) {
    const rawStatus = getRawPrimaryStatus(order);
    const terminalOrReturned = rawStatus.startsWith('deleted_') ||
        ['returned_to_rep', 'returned_to_supervisor', 'returned_to_market_manager', 'returned_to_finance', 'market_manager_rejected', 'finance_rejected', 'rejected'].includes(rawStatus);
    if (terminalOrReturned || order.workflowStage === 'deleted') return rawStatus;
    if (rawStatus === 'orders_staff_hidden' || orderHasHiddenInvoiceEvidence(order)) return 'orders_staff_hidden';
    if (rawStatus === 'orders_staff_exported' || orderHasExportEvidence(order)) return 'orders_staff_exported';
    return rawStatus;
}

function getWorkflowFollowUp(order = {}) {
    const status = getPrimaryStatus(order);
    const supervisorState = order.supervisorStatus || '';
    const marketState = order.marketManagerStatus || '';
    const financeState = order.financeStatus || '';
    const staffState = order.orderStaffStatus || '';
    const returnedBy = order.returnedBy ? ` — أرجعها: ${order.returnedBy}` : '';
    const returnReason = order.returnReason ? `سبب الإرجاع: ${order.returnReason}` : '';

    if (status === 'returned_to_rep') return { ownerKey: 'representative', owner: 'المندوب', detail: returnReason || `مطلوب تعديل الطلبية من المندوب${returnedBy}` };
    if (status === 'pending' || status === 'pending_supervisor_approval' || supervisorState === 'pending_supervisor_approval') return { ownerKey: 'supervisor', owner: 'المشرف', detail: 'بانتظار موافقة المشرف' };
    if (status === 'returned_to_supervisor') return { ownerKey: 'supervisor', owner: 'المشرف', detail: returnReason || `مطلوب مراجعة المشرف${returnedBy}` };
    if (status === 'supervisor_approved' || status === 'market_manager_pending' || marketState === 'market_manager_pending') return { ownerKey: 'market_manager', owner: 'مدير السوق', detail: 'بانتظار موافقة مدير السوق' };
    if (status === 'returned_to_market_manager') return { ownerKey: 'market_manager', owner: 'مدير السوق', detail: returnReason || `مطلوب مراجعة مدير السوق${returnedBy}` };
    if (status === 'market_manager_rejected' || marketState === 'market_manager_rejected') return { ownerKey: 'market_manager', owner: 'مدير السوق', detail: order.marketManagerRejectionReason || 'مرفوض من مدير السوق' };
    if (status === 'market_manager_approved' || status === 'finance_pending' || financeState === 'finance_pending') return { ownerKey: 'finance_controller', owner: 'المراقب المالي', detail: 'بانتظار الاعتماد المالي' };
    if (status === 'finance_rejected' || financeState === 'finance_rejected') return { ownerKey: 'finance_controller', owner: 'المراقب المالي', detail: order.financeRejectionReason || 'مرفوض مالياً' };
    if (status === 'returned_to_finance') return { ownerKey: 'finance_controller', owner: 'المراقب المالي', detail: returnReason || `مرجعة للمراقب المالي${returnedBy}` };
    if (status === 'orders_staff_hidden' || staffState === 'orders_staff_hidden' || orderHasHiddenInvoiceEvidence(order)) return { ownerKey: 'orders_staff', owner: 'قسم الطلبيات', detail: 'تمت الفوترة / مخفية بعد التصدير' };
    if (status === 'orders_staff_exported' || staffState === 'orders_staff_exported' || orderHasExportEvidence(order)) return { ownerKey: 'orders_staff', owner: 'قسم الطلبيات', detail: 'تم التصدير ولم تُخفَ بعد' };
    if (status === 'finance_approved' || status === 'orders_staff_pending' || staffState === 'orders_staff_pending') return { ownerKey: 'orders_staff', owner: 'قسم الطلبيات', detail: 'جاهزة للمعالجة / التصدير' };
    if (status === 'deleted_by_orders_staff' || status === 'deleted_by_market_manager' || status === 'deleted_by_supervisor' || status === 'deleted_by_reports') return { ownerKey: 'none', owner: 'لا يوجد', detail: 'الطلبية محذوفة من مسار العمل' };
    return { ownerKey: '', owner: '-', detail: statusLabel(status) };
}


function historyDate(value) {
    const d = normalizeDate(value) || (typeof value === 'string' ? new Date(value) : null);
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-GB') : '-';
}

function workflowStepState(order = {}, stepKey = '') {
    const status = getPrimaryStatus(order);
    const stage = order.workflowStage || '';
    const deleted = status.startsWith('deleted_') || stage === 'deleted';
    if (deleted) return 'danger';
    const completed = {
        supervisor: ['supervisor_approved', 'market_manager_pending', 'market_manager_approved', 'finance_pending', 'finance_approved', 'orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'].includes(status) || order.supervisorStatus === 'supervisor_approved',
        market_manager: ['market_manager_approved', 'finance_pending', 'finance_approved', 'orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'].includes(status) || order.marketManagerStatus === 'market_manager_approved',
        finance: ['finance_approved', 'orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'].includes(status) || order.financeStatus === 'finance_approved',
        orders_staff: ['orders_staff_exported', 'orders_staff_hidden'].includes(status) || ['orders_staff_exported', 'orders_staff_hidden'].includes(order.orderStaffStatus || '')
    };
    const currentOwner = getWorkflowFollowUp(order).ownerKey;
    if (currentOwner === stepKey) return 'active';
    return completed[stepKey] ? 'done' : 'pending';
}

function workflowTimelineHtml(order = {}) {
    const steps = [
        { key: 'supervisor', label: 'المشرف', icon: 'ph-user-check' },
        { key: 'market_manager', label: 'مدير السوق', icon: 'ph-briefcase' },
        { key: 'finance', label: 'المالية', icon: 'ph-calculator' },
        { key: 'orders_staff', label: 'قسم الطلبيات', icon: 'ph-package' }
    ];
    const follow = getWorkflowFollowUp(order);
    const cards = steps.map(step => {
        const stateName = workflowStepState(order, step.key);
        return `<div class="timeline-step ${stateName}"><i class="ph ${step.icon}"></i><span>${escapeHtml(step.label)}</span></div>`;
    }).join('');
    return `<div class="workflow-insight-card"><div class="insight-title"><i class="ph ph-git-branch"></i> مسار الطلبية</div><div class="workflow-timeline">${cards}</div><div class="workflow-current-owner"><b>المطلوب من:</b> ${escapeHtml(follow.owner || '-')} — ${escapeHtml(follow.detail || statusLabel(getPrimaryStatus(order)))}</div></div>`;
}

function auditViewerHtml(order = {}) {
    const trail = Array.isArray(order.auditTrail) ? order.auditTrail : [];
    if (trail.length === 0) return `<div class="history-empty">لا يوجد سجل تدقيق محفوظ لهذه الطلبية.</div>`;
    return `<div class="history-list">${trail.slice(-12).reverse().map(entry => {
        const action = entry.action || entry.type || 'إجراء';
        const user = entry.user || entry.actor || entry.changedBy || 'System';
        const role = entry.role || entry.changedByRole || '-';
        const ts = entry.timestamp || entry.at || entry.changedAt || entry.createdAt;
        const notes = entry.notes || entry.note || entry.reason || '';
        return `<div class="history-item"><strong>${escapeHtml(statusLabel(action) || action)}</strong><span>${escapeHtml(user)} / ${escapeHtml(role)} — ${escapeHtml(historyDate(ts))}</span>${notes ? `<small>${escapeHtml(notes)}</small>` : ''}</div>`;
    }).join('')}</div>`;
}

function exportHistoryHtml(order = {}) {
    const history = Array.isArray(order.exportHistory) ? order.exportHistory : [];
    if (history.length === 0 && !order.exportedAt) return `<div class="history-empty">لا يوجد سجل تصدير لهذه الطلبية.</div>`;
    const rows = history.length ? history : [{ exportedAt: order.exportedAt, exportedBy: order.exportedBy || '-', source: 'legacy_export' }];
    return `<div class="history-list">${rows.slice(-8).reverse().map(entry => `<div class="history-item"><strong>${escapeHtml(entry.fileName || entry.source || 'تصدير')}</strong><span>${escapeHtml(entry.exportedBy || entry.user || '-')} — ${escapeHtml(historyDate(entry.exportedAt || entry.timestamp))}</span>${entry.hideAfterExport || entry.invoiced ? '<small>تمت الفوترة وإخفاء الطلبية من العرض الافتراضي.</small>' : ''}</div>`).join('')}</div>`;
}

function printHistoryHtml(order = {}) {
    const history = Array.isArray(order.printHistory) ? order.printHistory : [];
    if (history.length === 0 && !order.lastPrintedAt) return `<div class="history-empty">لا يوجد سجل طباعة لهذه الطلبية.</div>`;
    const rows = history.length ? history : [{ printedAt: order.lastPrintedAt, printedBy: order.lastPrintedBy || '-', source: 'legacy_print' }];
    return `<div class="history-list">${rows.slice(-8).reverse().map(entry => `<div class="history-item"><strong>${escapeHtml(entry.source || 'طباعة')}</strong><span>${escapeHtml(entry.printedBy || entry.user || '-')} — ${escapeHtml(historyDate(entry.printedAt || entry.timestamp))}</span></div>`).join('')}</div>`;
}

function renderWorkflowInsights(prefix, order = {}) {
    const timeline = $(`${prefix}WorkflowTimeline`);
    const audit = $(`${prefix}AuditViewer`);
    const exports = $(`${prefix}ExportHistory`);
    const prints = $(`${prefix}PrintHistory`);
    if (timeline) timeline.innerHTML = workflowTimelineHtml(order);
    if (audit) audit.innerHTML = auditViewerHtml(order);
    if (exports) exports.innerHTML = exportHistoryHtml(order);
    if (prints) prints.innerHTML = printHistoryHtml(order);
}

function canOrdersStaffTouchOrder(order = {}) {
    const status = getPrimaryStatus(order);
    const staffState = order.orderStaffStatus || '';
    const hidden = status === 'orders_staff_hidden' || staffState === 'orders_staff_hidden' || orderHasHiddenInvoiceEvidence(order);
    const deleted = status.startsWith('deleted_') || order.workflowStage === 'deleted';
    if (hidden || deleted) return false;
    return ['finance_approved', 'orders_staff_pending', 'orders_staff_exported'].includes(status) || ['orders_staff_pending', 'orders_staff_exported'].includes(staffState);
}

function buildExportEntry(source, user, ordersCount = 1, hideAfterExport = false, fileName = '') {
    return {
        source,
        exportedBy: user || 'System',
        exportedAt: new Date().toISOString(),
        ordersCount,
        hideAfterExport: !!hideAfterExport,
        invoiced: !!hideAfterExport,
        fileName
    };
}

function getPharmacyCode(order = {}) {
    return order.pharmacyCode || order.pharmacy_code || order.customerCode || '';
}

function normalizeLookupKey(value = '') {
    return String(value || '').trim().toLowerCase();
}

function getOrderArea(order = {}) {
    const directArea = order.area || order.Area || order.region || order.Region || order.pharmacyArea || order.pharmacy_area || '';
    if (directArea && directArea !== '-') return directArea;

    const codeKey = normalizeLookupKey(getPharmacyCode(order));
    if (codeKey && state.pharmacyAreasByCode.has(codeKey)) return state.pharmacyAreasByCode.get(codeKey) || '';

    const nameKey = normalizeLookupKey(order.pharmacyName || order.pharmacy || '');
    if (nameKey && state.pharmacyAreasByName.has(nameKey)) return state.pharmacyAreasByName.get(nameKey) || '';

    return directArea || '';
}

function getItemProductCode(item = {}) {
    if (item.productCode || item.product_code || item.code) return item.productCode || item.product_code || item.code;
    const product = state.productsByName.get(item.name || '');
    return product?.productCode || product?.product_code || product?.code || '';
}

function productCatalog() {
    return Array.from(state.productsByName.values()).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
}

function getProductByName(name = '') {
    return state.productsByName.get(String(name || '').trim()) || null;
}

function getProductPrice(product = {}, fallback = 0) {
    return parseNumber(product.price ?? product.unitPrice ?? product.value ?? fallback);
}

function productOptionsHtml(selectedName = '') {
    const products = productCatalog();
    const selected = String(selectedName || '').trim();
    const hasSelected = selected && products.some(product => String(product.name || '').trim() === selected);
    const options = products.map(product => {
        const name = String(product.name || '').trim();
        const selectedAttr = name === selected ? ' selected' : '';
        return `<option value="${escapeHtml(name)}"${selectedAttr}>${escapeHtml(name)}</option>`;
    }).join('');
    const manualOption = selected && !hasSelected ? `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>` : '';
    return `<option value="">اختر الصنف</option>${manualOption}${options}`;
}

function workflowProductFieldWidth(selectedName = '') {
    const names = [selectedName, ...productCatalog().map(product => product?.name || '')]
        .map(name => String(name || '').trim())
        .filter(Boolean);
    const longest = names.reduce((max, name) => Math.max(max, name.length), 0);
    return Math.max(longest + 8, 32);
}

function itemCountLabel(order = {}) {
    const count = Array.isArray(order.items) ? order.items.length : 0;
    if (!count) return '0';
    return `${count} صنف`;
}

function buildOrderSummaryRowActions(kind = 'staff') {
    if (kind === 'market') {
        return `<select class="workflow-action-select market-row-action-select" aria-label="اتخاذ إجراء">
                    <option value="">اتخاذ إجراء</option>
                    <option value="view">عرض وتعديل</option>
                    <option value="approve">اعتماد وتحويل للمالية</option>
                    <option value="reject">رفض الطلبية</option>
                    <option value="return_rep">إرجاع للمندوب</option>
                    <option value="return_supervisor">إرجاع للمشرف</option>
                    <option value="delete">حذف الطلبية</option>
                </select>`;
    }
    return `<button class="action-btn staff-edit-btn" type="button" title="عرض وتعديل"><i class="ph ph-eye"></i> عرض</button>
            <button class="action-btn staff-return-btn" type="button"><i class="ph ph-arrow-u-down-left"></i> إرجاع</button>
            <button class="action-btn danger-btn staff-delete-btn" type="button"><i class="ph ph-trash"></i> حذف</button>`;
}

function getBonusPct(item = {}) {
    const qty = parseNumber(item.qty);
    const bonus = parseNumber(item.bonus);
    if (item.bonusPct !== undefined && item.bonusPct !== '') return parseNumber(item.bonusPct);
    return qty > 0 && bonus > 0 ? (bonus / qty) * 100 : 0;
}

function calculateItem(item = {}) {
    const qty = Math.max(0, parseNumber(item.qty));
    const bonus = Math.max(0, parseNumber(item.bonus));
    const price = Math.max(0, parseNumber(item.price));
    const total = qty * price;
    return {
        ...item,
        productCode: getItemProductCode(item),
        qty,
        bonus,
        bonusPct: qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : 0,
        price,
        total: Number(total.toFixed(3))
    };
}

function calculateGrandTotal(items = []) {
    return Number(items.reduce((sum, item) => sum + parseNumber(item.total), 0).toFixed(3));
}

function getOrdersStaffFilterDate(order = {}) {
    const status = getPrimaryStatus(order);
    const staffState = order.orderStaffStatus || '';
    const financeApproved = status === 'orders_staff_pending' || status === 'finance_approved' || staffState === 'orders_staff_pending' || order.financeStatus === 'finance_approved';
    const exported = status === 'orders_staff_exported' || staffState === 'orders_staff_exported' || orderHasStaffExportEvidence(order);
    const hidden = status === 'orders_staff_hidden' || staffState === 'orders_staff_hidden' || orderHasHiddenInvoiceEvidence(order);

    if (financeApproved) {
        return normalizeDate(order.financeApprovedAt || order.orderStaffReadyAt || order.updatedAt || order.changedAt || order.createdAt);
    }
    if (hidden) {
        return normalizeDate(order.invoicedAt || order.hiddenAt || order.exportedAt || order.updatedAt || order.changedAt || order.createdAt);
    }
    if (exported) {
        return normalizeDate(order.exportedAt || order.updatedAt || order.changedAt || order.createdAt);
    }
    return normalizeDate(order.createdAt || order.updatedAt || order.changedAt);
}

function getFilterDate(order = {}) {
    if (WORKFLOW_PAGE === 'orders-staff') return getOrdersStaffFilterDate(order);
    return normalizeDate(order.createdAt || order.updatedAt || order.changedAt);
}

function inDateRange(order, from, to) {
    const date = getFilterDate(order);
    if (!date) return true;
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (from) {
        const f = new Date(`${from}T00:00:00`);
        if (d < f) return false;
    }
    if (to) {
        const t = new Date(`${to}T00:00:00`);
        if (d > t) return false;
    }
    return true;
}

function setDefaultDateFilters() {
    const from = $('filterDateFrom');
    const to = $('filterDateTo');
    const today = toDateInputValue(new Date());
    if (WORKFLOW_PAGE === 'orders-staff') {
        if (from) from.value = today;
        if (to) to.value = today;
        return;
    }
    if (from && !from.value) from.value = firstDayOfMonth();
    if (to && !to.value) to.value = today;
}

function selectedIds(selector = '.workflow-order-checkbox') {
    return Array.from(document.querySelectorAll(`${selector}:checked`)).map(cb => cb.value).filter(Boolean);
}

function auditEntry(action, user, role, oldValue = null, newValue = null, notes = '') {
    return {
        action,
        user: user || 'Workflow Page',
        role,
        timestamp: new Date().toISOString(),
        oldValue,
        newValue,
        orderId: state.selectedOrder?.id || '',
        notes: notes || ''
    };
}

async function updateOrderWithAudit(orderId, updates, entry) {
    const ref = doc(db, 'orders', orderId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Order not found');
    const current = snap.data();
    if (entry.role === `finance_controller` && needsMissingMarketApproval(current)) {
        showToast(`الطلبية بانتظار اعتماد مدير السوق.`, `warning`);
        return false;
    }
    const trail = Array.isArray(current.auditTrail) ? current.auditTrail : [];
    const localUpdates = {
        ...updates,
        previousStatus: current.status || '',
        changedBy: entry.user,
        changedByRole: entry.role,
        changedAt: new Date(),
        actionType: entry.action,
        auditTrail: [...trail, { ...entry, previousStatus: current.status || '', orderId }],
        updatedAt: new Date()
    };
    await updateDoc(ref, localUpdates);
    const index = state.orders.findIndex(order => order.id === orderId);
    if (index >= 0) state.orders[index] = { ...state.orders[index], ...localUpdates };
    if (WORKFLOW_PAGE === 'orders-staff') {
        for (const records of [state.staffLiveById, state.staffHistoryById]) {
            if (records?.has(orderId)) records.set(orderId, { ...records.get(orderId), ...localUpdates });
        }
    }
    if (state.selectedOrder?.id === orderId) state.selectedOrder = { ...state.selectedOrder, ...localUpdates };
    if (WORKFLOW_PAGE === 'orders-staff' && state.staffLiveById) {
        writeCache(PAGE_CACHE_KEY, Array.from(state.staffLiveById.values()));
    } else {
        writeCache(state.allOrdersLoaded ? ALL_ORDERS_CACHE_KEY : PAGE_CACHE_KEY, state.orders);
    }
    if (!state.suspendRender) state.onOrdersChange?.();
    return true;
}

async function loadProducts() {
    try {
        const cached = readProductsCache();
        if (cached) {
            cached.forEach(data => { if (data.name) state.productsByName.set(data.name, data); });
        }
    } catch (_) {}

    setTimeout(async () => {
        try {
            const snap = await getDocs(collection(db, 'products'));
            const products = [];
            snap.forEach(d => {
                const data = { id: d.id, ...d.data() };
                products.push(data);
                if (data.name) state.productsByName.set(data.name, data);
            });
            writeProductsCache(products);
            state.onOrdersChange?.();
        } catch (error) {
            console.warn('Products could not be loaded', error);
        }
    }, 0);
}

async function loadPharmacyAreas() {
    if (state.pharmacyAreasLoaded) return;
    if (state.pharmacyAreasPromise) return state.pharmacyAreasPromise;

    state.pharmacyAreasPromise = (async () => {
        try {
            const snap = await getDocs(collection(db, 'pharmacies'));
            state.pharmacyAreasByCode.clear();
            state.pharmacyAreasByName.clear();
            snap.forEach(d => {
                const data = d.data() || {};
                const area = String(data.area || data.Area || data.region || data.Region || '').trim();
                const code = String(data.pharmacyCode || data.pharmacy_code || data.customerCode || '').trim();
                const name = String(data.name || data.Name || data.pharmacyName || data.PharmacyName || '').trim();
                if (code) state.pharmacyAreasByCode.set(normalizeLookupKey(code), area);
                if (name) state.pharmacyAreasByName.set(normalizeLookupKey(name), area);
            });
            state.pharmacyAreasLoaded = true;
        } catch (error) {
            console.warn('Pharmacy areas could not be loaded', error);
        } finally {
            state.pharmacyAreasPromise = null;
        }
    })();

    return state.pharmacyAreasPromise;
}

async function refreshOrdersFromFirebase(source = currentPageOrderSource(), cacheKey = PAGE_CACHE_KEY, markAllLoaded = false) {
    const startedAt = Date.now();
    const loadToken = ++state.loadToken;
    try {
        const sources = Array.isArray(source) ? source : [source];
        const freshById = new Map();
        const results = await Promise.allSettled(sources.map(src => getDocs(src)));
        results.forEach(result => {
            if (result.status !== 'fulfilled') {
                console.warn('Workflow partial orders query failed', result.reason);
                return;
            }
            result.value.forEach(d => freshById.set(d.id, { id: d.id, ...d.data() }));
        });
        if (loadToken !== state.loadToken && !markAllLoaded) return state.orders;
        if (!freshById.size && results.some(result => result.status === 'rejected')) {
            throw results.find(result => result.status === 'rejected')?.reason || new Error('Orders query failed');
        }
        state.orders = sortOrders(Array.from(freshById.values()));
        state.lastRefreshAt = Date.now();
        if (markAllLoaded) state.allOrdersLoaded = true;
        writeCache(cacheKey, state.orders);
        showDataModeNotice(`آخر تحديث: ${new Date().toLocaleTimeString('en-GB')} — ${state.orders.length} طلبية`);
        state.onOrdersChange?.();
        return state.orders;
    } catch (error) {
        console.error('Workflow orders load failed', error);
        showToast('فشل تحميل الطلبيات من Firebase. تم عرض آخر نسخة مخزنة إن وجدت.', 'error');
        return state.orders;
    } finally {
        console.debug(`workflow load ${WORKFLOW_PAGE}: ${Date.now() - startedAt}ms`);
    }
}

async function refreshAllOrdersForStaffPaginated() {
    const ordersRef = collection(db, 'orders');
    const pageSize = 250;
    const maxPages = 80;
    const loadToken = ++state.loadToken;
    let lastDoc = null;
    let allOrders = [];

    try {
        for (let page = 0; page < maxPages; page++) {
            const pageQuery = lastDoc
                ? query(ordersRef, orderBy(documentId()), startAfter(lastDoc), limit(pageSize))
                : query(ordersRef, orderBy(documentId()), limit(pageSize));
            const snap = await getDocs(pageQuery);
            if (loadToken !== state.loadToken) return state.orders;
            if (snap.empty) break;

            snap.forEach(d => allOrders.push({ id: d.id, ...d.data() }));
            lastDoc = snap.docs[snap.docs.length - 1];
            state.orders = sortOrders(allOrders);
            state.allOrdersLoaded = true;
            showDataModeNotice(`تم تحميل ${state.orders.length} طلبية من التخزين/Firebase...`);
            if (page === 0 || allOrders.length % 1000 === 0 || snap.size < pageSize) state.onOrdersChange?.();
            await nextFrame();

            if (snap.size < pageSize) break;
        }
        state.allOrdersLoaded = true;
        writeCache(ALL_ORDERS_CACHE_KEY, state.orders);
        showDataModeNotice(`آخر تحديث للكل: ${new Date().toLocaleTimeString('en-GB')} — ${state.orders.length} طلبية`);
        return state.orders;
    } catch (error) {
        console.error('Paginated all orders load failed', error);
        showToast('فشل تحميل كل الطلبيات. تم إبقاء آخر بيانات ظاهرة بدون تعليق الصفحة.', 'error');
        return state.orders;
    }
}

function syncStaffOrderRows() {
    const merged = new Map(state.staffHistoryById || []);
    for (const [id, order] of state.staffLiveById || []) merged.set(id, order);
    state.orders = sortOrders(Array.from(merged.values()));
}

function refreshDepartedStaffOrder(id, history) {
    const token = state.staffDepartures.get(id);
    history.delete(id);
    // A document removed from a query carries its previous values; read only
    // that document if it was in the already-loaded history, not the archive.
    getDocFromServer(doc(db, 'orders', id)).then(snapshot => {
        if (state.staffHistoryById !== history || state.staffDepartures.get(id) !== token ||
            state.staffLiveById?.has(id)) return;
        if (snapshot.exists()) history.set(id, { id, ...snapshot.data() });
        syncStaffOrderRows();
        state.onOrdersChange?.();
    }).catch(error => console.warn('Unable to refresh departed staff order.', error.code));
}

function subscribeOrders(onChange, useSeparateStaffQueries = false) {
    state.onOrdersChange = onChange;
    const cached = useSeparateStaffQueries ? null : readCache(PAGE_CACHE_KEY);
    if (cached) {
        state.orders = sortOrders(cached);
        if (WORKFLOW_PAGE === 'orders-staff') state.staffLiveById = new Map(cached.map(order => [order.id, order]));
        showDataModeNotice('تم عرض نسخة مخزنة محليًا، ويتم تحديثها الآن من Firebase.');
        onChange();
    } else if (!useSeparateStaffQueries) {
        const target = WORKFLOW_PAGE === 'market-manager' ? ['marketOrdersBody', 9] : WORKFLOW_PAGE === 'finance-controller' ? ['financeOrdersBody', 9] : ['ordersStaffBody', 12];
        setLoadingRow(target[0], target[1]);
    }

    if (state.unsub) {
        try { state.unsub(); } catch (_) {}
        state.unsub = null;
    }

    const source = currentPageOrderSource(useSeparateStaffQueries);
    const sources = Array.isArray(source) ? source : [source];
    const sourceMaps = new Map();
    const unsubscribers = sources.map((source, sourceIndex) => onSnapshot(source, snapshot => {
        const rows = new Map();
        snapshot.forEach(item => rows.set(item.id, { id: item.id, ...item.data() }));
        sourceMaps.set(sourceIndex, rows);
        if (sourceMaps.size < sources.length) return;

        const liveById = new Map();
        sourceMaps.forEach(map => map.forEach((order, id) => liveById.set(id, order)));

        if (WORKFLOW_PAGE === 'orders-staff') {
            const previous = state.staffLiveById;
            state.staffLiveById = liveById;
            for (const id of liveById.keys()) state.staffDepartures.delete(id);
            for (const id of previous?.keys() || []) {
                if (liveById.has(id) || (!state.allOrdersLoading && !state.staffHistoryById?.has(id))) continue;
                state.staffDepartures.set(id, Symbol(id));
                if (state.staffHistoryById?.has(id)) refreshDepartedStaffOrder(id, state.staffHistoryById);
            }
            syncStaffOrderRows();
        } else {
            state.orders = sortOrders(Array.from(liveById.values()));
        }

        state.lastRefreshAt = Date.now();
        writeCache(PAGE_CACHE_KEY, WORKFLOW_PAGE === 'orders-staff' ? Array.from(liveById.values()) : state.orders);
        showDataModeNotice(`مزامنة مباشرة: ${new Date().toLocaleTimeString('en-GB')} — ${state.orders.length} طلبية`);
        state.onOrdersChange?.();
    }, error => {
        if (WORKFLOW_PAGE === 'orders-staff' && !useSeparateStaffQueries &&
            ['failed-precondition', 'invalid-argument', 'unimplemented'].includes(error.code)) {
            console.warn('Orders Staff union query unavailable; restoring separate realtime queries.', error.code);
            subscribeOrders(onChange, true);
            return;
        }
        console.warn(`Workflow realtime listener failed (${WORKFLOW_PAGE})`, error);
        if (WORKFLOW_PAGE !== 'orders-staff') sourceMaps.set(sourceIndex, new Map());
        showDataModeNotice('تعذر التحديث المباشر مؤقتًا؛ آخر بيانات مخزنة ما زالت ظاهرة.');
    }));

    state.unsub = () => unsubscribers.forEach(unsubscribe => {
        try { unsubscribe(); } catch (_) {}
    });
}

async function ensureOrdersStaffAllLoaded() {
    if (WORKFLOW_PAGE !== 'orders-staff' || state.allOrdersLoaded || state.allOrdersLoading) return;
    state.allOrdersLoading = true;
    const rangeKey = state.staffHistoryRangeKey;
    setLoadingRow('ordersStaffBody', 19, 'جاري تحميل طلبيات الفترة المختارة...');
    try {
        await refreshAllOrdersForStaffPaginated();
    } finally {
        if (state.staffHistoryRangeKey === rangeKey) state.allOrdersLoading = false;
    }
}

function buildItemsPreview(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    if (items.length === 0) return '-';
    return items.slice(0, 3).map(item => `${escapeHtml(item.name || '-')}: ${parseNumber(item.qty)}`).join('<br>') + (items.length > 3 ? `<br><small>+${items.length - 3} أصناف أخرى</small>` : '');
}

function updateStats(orders) {
    if ($('ordersCount')) $('ordersCount').textContent = orders.length;
    if ($('ordersValue')) $('ordersValue').textContent = formatMoney(orders.reduce((sum, order) => sum + parseNumber(order.grandTotal), 0));
}

function setTableEmpty(tbodyId, colspan, message) {
    const body = $(tbodyId);
    if (body) body.innerHTML = `<tr><td colspan="${colspan}"><div class="empty-state"><i class="ph ph-package"></i><h3>${escapeHtml(message)}</h3></div></td></tr>`;
}

function bindCommonFilters(applyFn) {
    const debouncedApply = debounce(applyFn, 180);
    ['filterDateFrom', 'filterDateTo', 'filterPharmacy', 'filterRepresentative', 'filterProduct', 'filterStatus', 'showHiddenMode', 'filterRequiredOwner', `filterOrderType`].forEach(id => {
        $(id)?.addEventListener('input', debouncedApply);
        $(id)?.addEventListener('change', debouncedApply);
    });
}

async function confirmReason(message, requireReason = false) {
    const reason = await window.DadDialog.prompt(message, '');
    if (reason === null) return null;
    if (requireReason && !reason.trim()) {
        showToast('سبب الرفض مطلوب.', 'warning');
        return null;
    }
    return reason.trim();
}
async function confirmRequiredNote(message) {
    const note = await window.DadDialog.prompt(message, '');
    if (note === null) return null;
    if (!note.trim()) {
        showToast('الملاحظة إجبارية لإرجاع الطلبية خطوة للوراء.', 'warning');
        return null;
    }
    return note.trim();
}

function returnTargetPayload(target, actor, role, reason) {
    const base = {
        returnReason: reason,
        returnTarget: target,
        returnedBy: actor,
        returnedByRole: role,
        returnedAt: new Date()
    };
    if (target === 'representative') return {
        ...base,
        status: 'returned_to_rep',
        workflowStage: 'representative',
        supervisorStatus: 'returned_to_rep'
    };
    if (target === 'supervisor') return {
        ...base,
        status: 'returned_to_supervisor',
        workflowStage: 'supervisor',
        supervisorStatus: 'returned_to_supervisor',
        marketManagerStatus: 'returned_to_supervisor'
    };
    if (target === 'market_manager') return {
        ...base,
        status: 'returned_to_market_manager',
        workflowStage: 'market_manager',
        marketManagerStatus: 'returned_to_market_manager',
        financeStatus: 'returned_to_market_manager'
    };
    if (target === 'finance') return {
        ...base,
        status: 'returned_to_finance',
        workflowStage: 'finance',
        financeStatus: 'returned_to_finance',
        orderStaffStatus: 'returned_to_finance'
    };
    return base;
}

async function returnOrderStep(orderId, target, reason, actor, role, action) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    const updates = returnTargetPayload(target, actor, role, reason);
    const saved = await updateOrderWithAudit(orderId, updates, auditEntry(action, actor, role, { status: order.status || '', returnReason: order.returnReason || '' }, { status: updates.status, returnReason: reason }, reason));
    if (saved) showToast(`تم إرجاع الطلبية وتسجيل الملاحظة بنجاح.`, `success`);
}


function buildWorkflowItemRow(item = {}, index = 0, prefix = 'mm') {
    const calc = calculateItem(item);
    return `
        <tr class="${prefix === `mm` && String(calc.note ?? ``).trim() ? `extra-item-row` : ``}" data-index="${index}"${prefix === `staff` ? ` data-approved-bonus="${calc.bonus}"` : ``}>
            <td>${index + 1}</td>
            <td class="${prefix}-code-cell" data-original-code="${escapeHtml(getItemProductCode(calc) || '')}">${escapeHtml(getItemProductCode(calc) || '-')}</td>
            <td class="item-name-cell">${prefix === `mm` ? extraBadge({ items: [calc] }) : ``}
                <select class="${prefix}-product workflow-product-select" style="min-width:${workflowProductFieldWidth(calc.name || '')}ch; width:100%;">
                    ${productOptionsHtml(calc.name || '')}
                </select>
            </td>
            <td><input class="${prefix}-qty" type="number" min="0" step="1" value="${calc.qty}"></td>
            <td><input class="${prefix}-bonus"${prefix === `staff` ? ` readonly aria-readonly="true" title="تعديل البونص للمشرف ومدير السوق والأدمن فقط"` : ``} type="number" min="0" step="1" value="${calc.bonus}"></td>
            <td><input class="${prefix}-bonus-pct"${prefix === `staff` ? ` readonly aria-readonly="true" title="النسبة للعرض فقط"` : ``} type="number" min="0" step="0.01" value="${calc.bonusPct}"></td>
            <td class="${prefix}-price" data-price="${calc.price}">${formatMoney(calc.price)}</td>
            <td class="${prefix}-subtotal">${formatMoney(calc.total)}</td>
            <td><input class="${prefix}-note workflow-item-note-input" type="text" value="${escapeHtml(calc.note || '')}" placeholder="ملاحظة الصنف"></td>
            <td><button class="action-btn ${prefix === 'mm' ? 'workflow-delete-item' : 'staff-delete-item'}" type="button" title="حذف الصنف"><i class="ph ph-trash"></i></button></td>
        </tr>
    `;
}

function fullOrderRows(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    return items.map((item, index) => buildWorkflowItemRow(item, index, 'mm')).join('');
}

function updateMarketRowProduct(row) {
    const select = row.querySelector('.mm-product');
    const selectedName = select?.value || '';
    const product = getProductByName(selectedName);
    const codeCell = row.querySelector('.mm-code-cell');
    const fallbackCode = codeCell?.dataset.originalCode || (codeCell?.textContent === '-' ? '' : codeCell?.textContent) || '';
    const code = product?.productCode || product?.product_code || product?.code || fallbackCode;
    const price = getProductPrice(product, parseNumber(row.querySelector('.mm-price')?.dataset.price));
    const priceCell = row.querySelector('.mm-price');
    if (codeCell) codeCell.textContent = code || '-';
    if (priceCell) {
        priceCell.dataset.price = String(price);
        priceCell.textContent = formatMoney(price);
    }
}

function recalcMarketRow(row, source = '') {
    updateMarketRowProduct(row);
    const qtyInput = row.querySelector('.mm-qty');
    const bonusInput = row.querySelector('.mm-bonus');
    const pctInput = row.querySelector('.mm-bonus-pct');
    const price = parseNumber(row.querySelector('.mm-price')?.dataset.price);
    let qty = Math.max(0, parseNumber(qtyInput?.value));
    let bonus = Math.max(0, parseNumber(bonusInput?.value));
    let pct = Math.max(0, parseNumber(pctInput?.value));

    if (source === 'pct') {
        bonus = qty > 0 ? Math.round((qty * pct) / 100) : 0;
        if (bonusInput) bonusInput.value = bonus;
    } else {
        pct = qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : 0;
        if (pctInput) pctInput.value = pct;
    }

    if (qtyInput) qtyInput.value = qty;
    const subtotal = qty * price;
    row.querySelector('.mm-subtotal').textContent = formatMoney(subtotal);
    updateMarketModalTotal();
}

function updateMarketModalTotal() {
    let total = 0;
    document.querySelectorAll('#marketOrderItemsBody tr').forEach(row => {
        if (row.dataset.deleted !== '1') total += parseNumber(row.querySelector('.mm-subtotal')?.textContent);
    });
    if ($('marketModalGrandTotal')) $('marketModalGrandTotal').textContent = `${formatMoney(total)} د.ا`;
}

function bindMarketItemRow(row) {
    bindExtraNoteMarker(row, `.mm-note`, row.querySelector(`.item-name-cell`));
    row.querySelector('.mm-product')?.addEventListener('change', () => recalcMarketRow(row, 'product'));
    row.querySelector('.mm-qty')?.addEventListener('input', () => recalcMarketRow(row, 'qty'));
    row.querySelector('.mm-bonus')?.addEventListener('input', () => recalcMarketRow(row, 'bonus'));
    row.querySelector('.mm-bonus-pct')?.addEventListener('input', () => recalcMarketRow(row, 'pct'));
    row.querySelector('.workflow-delete-item')?.addEventListener('click', async () => {
        if (!await window.DadDialog.confirm('هل أنت متأكد من حذف هذا الصنف من الطلبية؟ سيتم تسجيل العملية في سجل التدقيق.')) return;
        row.dataset.deleted = '1';
        row.style.display = 'none';
        updateMarketModalTotal();
    });
    recalcMarketRow(row);
}

function addMarketItemRow(item = {}) {
    const body = $('marketOrderItemsBody');
    if (!body) return;
    const empty = body.querySelector('td[colspan]')?.closest('tr');
    if (empty) empty.remove();
    const index = body.querySelectorAll('tr').length;
    body.insertAdjacentHTML('beforeend', buildWorkflowItemRow({ qty: 1, bonus: 0, ...item }, index, 'mm'));
    bindMarketItemRow(body.lastElementChild);
    updateMarketModalTotal();
}

function openMarketOrderModal(order) {
    state.selectedOrder = order;
    $('marketModalTitle').textContent = `طلبية ${order.id.substring(0, 8).toUpperCase()}`;
    $('marketModalMeta').innerHTML = `
        <span><b>آخر تحديث:</b> ${escapeHtml(formatOrderLastAction(order))}</span>
        <span><b>المندوب:</b> ${escapeHtml(representativeLabel(order, '-'))}</span>
        <span><b>الصيدلية:</b> ${escapeHtml(order.pharmacyName || '-')}</span>
        <span><b>كود الصيدلية:</b> ${escapeHtml(getPharmacyCode(order) || '-')}</span>
    `;
    $('marketOrderNote').textContent = [getOrderNote(order), getFinanceVisibleNote(order) ? `ملاحظة المالية: ${getFinanceVisibleNote(order)}` : ''].filter(Boolean).join(' | ') || 'لا توجد ملاحظات.';
    renderWorkflowInsights('market', order);
    $('marketOrderItemsBody').innerHTML = fullOrderRows(order) || `<tr><td colspan="10">لا توجد أصناف.</td></tr>`;
    document.querySelectorAll('#marketOrderItemsBody tr').forEach(bindMarketItemRow);
    if ($('marketModalActionSelect')) $('marketModalActionSelect').value = '';
    $('marketOrderModal').style.display = 'flex';
}

function closeMarketOrderModal() {
    if ($('marketOrderModal')) $('marketOrderModal').style.display = 'none';
    if ($('marketModalActionSelect')) $('marketModalActionSelect').value = '';
    state.selectedOrder = null;
}

function collectMarketModalItems() {
    const originalItems = Array.isArray(state.selectedOrder?.items) ? state.selectedOrder.items : [];
    const kept = [];
    const deleted = [];
    document.querySelectorAll('#marketOrderItemsBody tr').forEach(row => {
        const index = Number(row.dataset.index);
        const original = originalItems[index] || {};
        if (row.dataset.deleted === '1') {
            deleted.push({ index, item: original });
            return;
        }
        const qty = Math.max(0, parseNumber(row.querySelector('.mm-qty')?.value));
        const bonus = Math.max(0, parseNumber(row.querySelector('.mm-bonus')?.value));
        const price = parseNumber(row.querySelector('.mm-price')?.dataset.price);
        const productName = row.querySelector('.mm-product')?.value || original.name || '';
        const product = getProductByName(productName);
        const productCode = product?.productCode || product?.product_code || product?.code || row.querySelector('.mm-code-cell')?.textContent || getItemProductCode(original);
        kept.push(calculateItem({
            ...original,
            name: productName,
            qty,
            bonus,
            bonusPct: qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : 0,
            price,
            total: qty * price,
            note: row.querySelector('.mm-note')?.value || '',
            productCode,
            product_code: productCode,
            code: productCode
        }));
    });
    return { kept, deleted, grandTotal: calculateGrandTotal(kept) };
}

async function saveMarketEdits(options = {}) {
    const { close = true, silent = false } = options;
    if (!state.selectedOrder) return false;
    const { kept, deleted, grandTotal } = collectMarketModalItems();
    if (kept.length === 0) { showToast('لا يمكن حفظ طلبية بدون أصناف.', 'warning'); return false; }
    let reservationValidation;
    try {
        reservationValidation = await validateWorkflowEditedItems(kept, state.selectedOrder);
    } catch (error) {
        showToast('تعذر التحقق من حالة الأصناف المحجوزة. لم يتم حفظ التعديل.', 'error');
        return false;
    }
    if (!reservationValidation.ok) { showToast(MIXED_ORDER_WARNING, 'warning'); return false; }
    const validatedItems = reservationValidation.items;
    const oldValue = {
        items: state.selectedOrder.items || [],
        grandTotal: state.selectedOrder.grandTotal || 0
    };
    await updateOrderWithAudit(state.selectedOrder.id, {
        items: validatedItems,
        grandTotal,
        orderType: reservationValidation.orderType,
        isReservedOrder: reservationValidation.orderType === RESERVED_ORDER_TYPE,
        marketManagerEditedAt: new Date(),
        marketManagerEditedBy: 'Market Manager',
        marketManagerDeletedItems: deleted
    }, auditEntry('market_manager_edit', 'Market Manager', 'market_manager', oldValue, { items: validatedItems, grandTotal, orderType: reservationValidation.orderType }, deleted.length ? `Deleted items: ${deleted.length}` : ''));
    if (!silent) showToast('تم حفظ تعديلات مدير السوق.', 'success');
    if (close) closeMarketOrderModal();
    return true;
}


async function approveSelectedMarketOrderFromModal() {
    if (!state.selectedOrder) return;
    if (!await window.DadDialog.confirm('سيتم حفظ أي تعديلات حالية ثم اعتماد الطلبية وتحويلها إلى المالية. هل تريد المتابعة؟')) return;
    const orderId = state.selectedOrder.id;
    const saved = await saveMarketEdits({ close: false, silent: true });
    if (saved) await marketApprove(orderId);
}

async function marketApprove(orderId, options = {}) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    await updateOrderWithAudit(orderId, {
        status: 'finance_pending',
        workflowStage: 'finance',
        marketManagerStatus: 'market_manager_approved',
        marketManagerApprovedBy: 'Market Manager',
        marketManagerApprovedAt: new Date(),
        financeStatus: 'finance_pending'
    }, auditEntry('market_manager_approved', 'Market Manager', 'market_manager', { status: order.status }, { status: 'finance_pending' }));
    if (!options.silent) showToast('تم اعتماد الطلبية وتحويلها إلى المالية.', 'success');
    if (!options.keepModalOpen) closeMarketOrderModal();
}

async function marketReject(orderId, reason = '', options = {}) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    await updateOrderWithAudit(orderId, {
        status: 'market_manager_rejected',
        workflowStage: 'market_manager',
        marketManagerStatus: 'market_manager_rejected',
        marketManagerRejectedBy: 'Market Manager',
        marketManagerRejectedAt: new Date(),
        marketManagerRejectionReason: reason
    }, auditEntry('market_manager_rejected', 'Market Manager', 'market_manager', { status: order.status }, { status: 'market_manager_rejected' }, reason));
    if (!options.silent) showToast('تم رفض الطلبية من مدير السوق.', 'success');
    if (!options.keepModalOpen) closeMarketOrderModal();
}

async function marketDeleteOrder(orderId) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    await updateOrderWithAudit(orderId, {
        status: 'deleted_by_market_manager',
        workflowStage: 'deleted',
        deletedByMarketManager: 'Market Manager',
        deletedAt: new Date(),
        marketManagerStatus: 'deleted_by_market_manager'
    }, auditEntry('market_manager_order_deleted', 'Market Manager', 'market_manager', { status: order.status, items: order.items || [] }, { status: 'deleted_by_market_manager' }, 'Soft delete only'));
    showToast('تم حذف الطلبية كحذف ناعم مع حفظ سجل التدقيق.', 'success');
    closeMarketOrderModal();
}

function getMarketManagerDisplayStatus(order = {}) {
    const status = order.status || ``;
    return status === `supervisor_approved` || needsMissingMarketApproval(order)
        ? `market_manager_pending`
        : status;
}

function applyMarketFilters() {
    const rep = ($('filterRepresentative')?.value || '').toLowerCase().trim();
    const pharm = ($('filterPharmacy')?.value || '').toLowerCase().trim();
    const status = $('filterStatus')?.value || '';
        const from = $('filterDateFrom')?.value || '';
    const to = $('filterDateTo')?.value || '';
    state.visibleOrders = state.orders.filter(order => {
        const orderStatus = getMarketManagerDisplayStatus(order);
        const awaitingMarketManager = orderStatus === `market_manager_pending`;
        const eligible = awaitingMarketManager || orderStatus === `returned_to_market_manager`;
        const statusMatch = status === `awaiting_market_manager` ? awaitingMarketManager
            : status === `supervisor_approved` ? order.status === status
                : (status ? orderStatus === status : eligible);
        return statusMatch &&
            matchesExtraFilter(order, `marketExtraFilter`) &&
            inDateRange(order, from, to) &&
            (!rep || representativeLabel(order).toLowerCase().includes(rep)) &&
            (!pharm || (order.pharmacyName || '').toLowerCase().includes(pharm) || getPharmacyCode(order).toLowerCase().includes(pharm));
    });
    renderMarketOrders();
}

async function handleMarketAction(order, action) {
    if (!order || !action) return;
    if (action === 'view') {
        openMarketOrderModal(order);
        return;
    }
    if (action === 'approve') {
        if (await window.DadDialog.confirm('اعتماد الطلبية وتحويلها إلى المالية؟')) marketApprove(order.id);
        return;
    }
    if (action === 'reject') {
        const reason = await confirmReason('سبب رفض مدير السوق:', true);
        if (reason !== null) marketReject(order.id, reason);
        return;
    }
    if (action === 'return_rep') {
        const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمندوب:');
        if (reason !== null) returnOrderStep(order.id, 'representative', reason, 'Market Manager', 'market_manager', 'market_manager_returned_to_rep');
        return;
    }
    if (action === 'return_supervisor') {
        const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمشرف:');
        if (reason !== null) returnOrderStep(order.id, 'supervisor', reason, 'Market Manager', 'market_manager', 'market_manager_returned_to_supervisor');
        return;
    }
    if (action === 'delete') {
        if (await window.DadDialog.confirm('تحذير: سيتم حذف الطلبية من مسار العمل كحذف ناعم ولن تظهر للمراحل التالية. هل تريد المتابعة؟')) marketDeleteOrder(order.id);
    }
}

async function handleMarketModalAction(action) {
    if (!state.selectedOrder || !action) return;
    if (action === 'approve') {
        approveSelectedMarketOrderFromModal();
        return;
    }
    if (action === 'reject') {
        const reason = await confirmReason('سبب رفض مدير السوق:', true);
        if (reason !== null) marketReject(state.selectedOrder.id, reason);
        return;
    }
    if (action === 'return_rep') {
        const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمندوب:');
        if (reason !== null) returnOrderStep(state.selectedOrder.id, 'representative', reason, 'Market Manager', 'market_manager', 'market_manager_returned_to_rep').then(closeMarketOrderModal);
        return;
    }
    if (action === 'return_supervisor') {
        const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمشرف:');
        if (reason !== null) returnOrderStep(state.selectedOrder.id, 'supervisor', reason, 'Market Manager', 'market_manager', 'market_manager_returned_to_supervisor').then(closeMarketOrderModal);
        return;
    }
    if (action === 'delete') {
        if (await window.DadDialog.confirm('تحذير: هل تريد حذف الطلبية بالكامل من مسار العمل؟')) marketDeleteOrder(state.selectedOrder.id);
    }
}

function renderMarketOrders() {
    const body = $('marketOrdersBody');
    if (!body) return;
    const token = ++state.renderToken;
    body.innerHTML = '';
    updateStats(state.visibleOrders);
    if (state.visibleOrders.length === 0) return setTableEmpty('marketOrdersBody', 9, 'لا توجد طلبيات بانتظار مدير السوق');

    const renderChunk = async (startIndex = 0) => {
        if (token !== state.renderToken) return;
        const fragment = document.createDocumentFragment();
        const chunk = state.visibleOrders.slice(startIndex, startIndex + 50);
        chunk.forEach(order => {
            const tr = document.createElement('tr');
            const displayStatus = getMarketManagerDisplayStatus(order);
            tr.innerHTML = `
                <td data-label="تحديد"><input class="workflow-order-checkbox" type="checkbox" value="${order.id}"></td>
                <td data-label="آخر تحديث">${escapeHtml(formatOrderLastAction(order))}</td>
                <td data-label="المندوب">${escapeHtml(representativeLabel(order, '-'))}</td>
                <td data-label="الصيدلية" class="staff-pharmacy-cell" title="${escapeHtml(order.pharmacyName || '-')}">${escapeHtml(order.pharmacyName || '-')}</td>
                <td data-label="الأصناف"><button class="action-btn view-btn" type="button" title="عرض تفاصيل الأصناف"><i class="ph ph-eye"></i> ${escapeHtml(itemCountLabel(order))}</button></td>
                <td data-label="الإجمالي">${formatMoney(order.grandTotal)} د.ا</td>
                <td data-label="الحالة"><span class="status-badge ${escapeHtml(displayStatus)}">${escapeHtml(displayStatus === 'market_manager_pending' ? 'بانتظار اعتماد مدير السوق' : statusLabel(displayStatus))}</span>${reservedOrderBadgeHtml(order)}${extraBadge(order)}</td>
                <td data-label="ملاحظة الطلب" class="workflow-note-cell" title="${escapeHtml(getOrderNote(order) || '-')}">${escapeHtml(getOrderNote(order) || '-')}</td>
                <td data-label="الإجراءات" class="workflow-actions-cell">${buildOrderSummaryRowActions('market')}</td>
            `;
            tr.querySelector('.view-btn')?.addEventListener('click', () => openMarketOrderModal(order));
            tr.querySelector('.market-row-action-select')?.addEventListener('change', event => {
                const action = event.target.value;
                event.target.value = '';
                handleMarketAction(order, action);
            });
            fragment.appendChild(tr);
        });
        body.appendChild(fragment);
        if (startIndex + 50 < state.visibleOrders.length) {
            await nextFrame();
            renderChunk(startIndex + 50);
        }
    };
    renderChunk();
}

async function marketBulk(action) {
    const ids = selectedIds();
    if (ids.length === 0) return showToast('اختر طلبية واحدة على الأقل.', 'warning');
    if (action === 'approve') {
        if (!await window.DadDialog.confirm(`اعتماد ${ids.length} طلبية وتحويلها إلى المالية؟`)) return;
        state.suspendRender = true;
        const results = await Promise.allSettled(ids.map(id => marketApprove(id, { silent: true, keepModalOpen: true })));
        state.suspendRender = false;
        state.onOrdersChange?.();
        showToast(`تم تنفيذ الاعتماد: ${results.filter(r => r.status === 'fulfilled').length}/${ids.length}`, 'success');
    }
    if (action === 'reject') {
        const reason = await confirmReason(`سبب رفض ${ids.length} طلبية من مدير السوق:`, true);
        if (reason === null) return;
        state.suspendRender = true;
        const results = await Promise.allSettled(ids.map(id => marketReject(id, reason, { silent: true, keepModalOpen: true })));
        state.suspendRender = false;
        state.onOrdersChange?.();
        showToast(`تم تنفيذ الرفض: ${results.filter(r => r.status === 'fulfilled').length}/${ids.length}`, 'success');
    }
    $('selectAllWorkflow') && ($('selectAllWorkflow').checked = false);
}

function initMarketManager() {
    setDefaultDateFilters();
    bindCommonFilters(applyMarketFilters);
    $('selectAllWorkflow')?.addEventListener('change', e => document.querySelectorAll('.workflow-order-checkbox').forEach(cb => cb.checked = e.target.checked));
    $('bulkApproveBtn')?.addEventListener('click', () => marketBulk('approve'));
    $('bulkRejectBtn')?.addEventListener('click', () => marketBulk('reject'));
    $('closeMarketModalBtn')?.addEventListener('click', closeMarketOrderModal);
    $('marketOrderModal')?.addEventListener('click', event => {
        if (event.target?.id === 'marketOrderModal') closeMarketOrderModal();
    });
    $('addMarketItemBtn')?.addEventListener('click', () => addMarketItemRow());
    $('saveMarketEditsBtn')?.addEventListener('click', saveMarketEdits);
    $('marketModalActionSelect')?.addEventListener('change', event => {
        const action = event.target.value;
        event.target.value = '';
        handleMarketModalAction(action);
    });
    subscribeOrders(applyMarketFilters);
}

function orderToFinanceExportRow(order) {
    return {
        'التاريخ': formatDateTime(order.createdAt),
        'كود الصيدلية': getPharmacyCode(order),
        'اسم الصيدلية': order.pharmacyName || '',
        'المندوب': representativeLabel(order),
        'ملاحظة الطلبية': getOrderNote(order),
        'قيمة الطلبية': parseNumber(order.grandTotal)
    };
}

async function exportFinanceOrders(orders, scope = 'visible') {
    if (orders.length === 0) return showToast('لا توجد طلبيات للتصدير.', 'warning');
    if (typeof XLSX === 'undefined') return showToast('مكتبة Excel غير محملة. أعد فتح الصفحة وحاول مرة أخرى.', 'error');
    const rows = orders.map(orderToFinanceExportRow);
    if (rows.length === 0) return showToast('لا توجد طلبيات قابلة للتصدير.', 'warning');
    const headers = ['التاريخ', 'كود الصيدلية', 'اسم الصيدلية', 'المندوب', 'ملاحظة الطلبية', 'قيمة الطلبية'];
    const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
    ws['!cols'] = [
        { wch: 20 },
        { wch: 15 },
        { wch: 28 },
        { wch: 22 },
        { wch: 42 },
        { wch: 15 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Finance Orders');
    const financeFileName = `finance_orders_${scope}_${toDateInputValue(new Date())}.xlsx`;
    XLSX.writeFile(wb, financeFileName);
    const exportEntry = buildExportEntry('finance_excel', 'Hamza', orders.length, false, financeFileName);
    state.suspendRender = true;
    await Promise.allSettled(orders.map(order => {
        const previousHistory = Array.isArray(order.exportHistory) ? order.exportHistory : [];
        return updateOrderWithAudit(order.id, {
            exportHistory: [...previousHistory, exportEntry],
            financeExportedAt: new Date(),
            financeExportedBy: 'Hamza'
        }, auditEntry('finance_export', 'Hamza', 'finance_controller', { status: order.status || '' }, { exportFileName: financeFileName }, 'تصدير مالي بدون تغيير الحالة'));
    }));
    state.suspendRender = false;
    state.onOrdersChange?.();
    showToast('تم تصدير ملف Excel المختصر وتسجيل سجل التصدير بدون تغيير حالة الطلبيات.', 'success');
}

function applyFinanceFilters() {
    const pharm = ($('filterPharmacy')?.value || '').toLowerCase().trim();
    const status = $('filterStatus')?.value || '';
        const from = $('filterDateFrom')?.value || '';
    const to = $('filterDateTo')?.value || '';
    state.visibleOrders = state.orders.filter(order => {
        if (needsMissingMarketApproval(order)) return false;
        const financeState = order.financeStatus || (order.status === 'finance_pending' ? 'finance_pending' : '');
        const isFinancePending = order.status === 'finance_pending' || (order.marketManagerStatus === 'market_manager_approved' && financeState === 'finance_pending');
        const isFinanceRejected = order.status === 'finance_rejected' || financeState === 'finance_rejected';
        const isReturnedToFinance = order.status === 'returned_to_finance' || financeState === 'returned_to_finance';
        const statusMatch = status
            ? order.status === status || financeState === status
            : (isFinancePending || isFinanceRejected || isReturnedToFinance);
        return statusMatch &&
            inDateRange(order, from, to) &&
            (!pharm || (order.pharmacyName || '').toLowerCase().includes(pharm) || getPharmacyCode(order).toLowerCase().includes(pharm));
    });
    renderFinanceOrders();
}

function renderFinanceOrders() {
    const body = $('financeOrdersBody');
    if (!body) return;
    const token = ++state.renderToken;
    body.innerHTML = '';
    updateStats(state.visibleOrders);
    if (state.visibleOrders.length === 0) return setTableEmpty('financeOrdersBody', 9, 'لا توجد طلبيات مالية بانتظار الاعتماد');
    applyFinanceSort();

    const renderChunk = async (startIndex = 0) => {
        if (token !== state.renderToken) return;
        const fragment = document.createDocumentFragment();
        const chunk = state.visibleOrders.slice(startIndex, startIndex + 75);
        chunk.forEach(order => {
            const tr = document.createElement('tr');
            const financeDateTime = formatDateTime(getOrderLastActionDate(order));
            const isPending = order.status === 'finance_pending' || (order.financeStatus || '') === 'finance_pending';
            const isRejected = order.status === 'finance_rejected' || (order.financeStatus || '') === 'finance_rejected';
            const isReturnedToFinance = order.status === 'returned_to_finance' || (order.financeStatus || '') === 'returned_to_finance';
            const orderNote = String(getOrderNote(order) || ``).trim();
            const financeNote = String(getFinanceVisibleNote(order) || ``).trim();
            const repJustification = String(order.representativeFinanceJustification || ``).trim();
            const notesMatch = orderNote && financeNote && orderNote.localeCompare(financeNote, `ar`, { sensitivity: `base` }) === 0;
            const noteParts = [];
            if (orderNote && orderNote !== `-`) noteParts.push(escapeHtml(orderNote));
            if (financeNote && !notesMatch) noteParts.push(`<div class="finance-note-detail">${escapeHtml(financeNote)}</div>`);
            if (repJustification) noteParts.push(`<div class="finance-rep-justification"><strong>رد المندوب:</strong> ${escapeHtml(repJustification)}</div>`);
            const noteHtml = noteParts.length ? noteParts.join(``) : `-`;
            const statusHtml = isPending
                ? `<span class="status-badge finance_pending">بانتظار المالية</span>`
                : isRejected
                    ? `<span class="status-badge finance_rejected">مرفوض مالياً</span>`
                    : isReturnedToFinance
                        ? `<span class="status-badge returned_to_finance">مرجعة للمالية</span>`
                        : `<span class="status-badge ${order.status}">${statusLabel(order.status)}</span>`;
            const approveLabel = isRejected ? 'اعتماد بدلاً من الرفض' : 'اعتماد';
            const rejectLabel = isRejected ? 'تعديل سبب الرفض' : 'رفض';
            const actionHtml = (isPending || isRejected || isReturnedToFinance)
                ? `<select class="finance-action-select" aria-label="اختر إجراء للطلبية"><option value="" selected>الإجراء</option><option value="approve">${approveLabel}</option><option value="reject">${rejectLabel}</option><option value="return">إرجاع لمدير السوق</option></select>`
                : `<span class="finance-no-action">لا يوجد إجراء</span>`;
            tr.innerHTML = `
                <td data-column="select"><input class="workflow-order-checkbox" type="checkbox" value="${order.id}"></td>
                <td data-column="date" data-label="آخر تحديث" class="finance-date-cell">${escapeHtml(financeDateTime)}</td>
                <td data-column="pharmacyCode" data-label="كود الصيدلية" class="finance-code-cell">${escapeHtml(getPharmacyCode(order) || '-')}</td>
                <td data-column="pharmacyName" data-label="اسم الصيدلية" class="finance-pharmacy-cell"><div class="finance-pharmacy-inline"><span>${escapeHtml(order.pharmacyName || '-')}</span><button class="finance-history-trigger" type="button" title="سجل الموافقات السابقة" aria-label="سجل الموافقات السابقة"><i class="ph ph-eye"></i></button></div></td>
                <td data-column="representative" data-label="المندوب">${escapeHtml(representativeLabel(order, '-'))}</td>
                <td data-column="note" data-label="ملاحظة الطلبية" class="workflow-note-cell">${noteHtml}</td>
                <td data-column="value" data-label="قيمة الطلبية" class="finance-value-cell">${formatMoney(order.grandTotal)}</td>
                <td data-column="status" data-label="الحالة" class="finance-status-cell">${statusHtml}</td>
                <td data-column="actions" data-label="الإجراءات المالية" class="workflow-actions-cell">${actionHtml}</td>
            `;
            tr.querySelector('.finance-history-trigger')?.addEventListener('click', () => openFinancePharmacyHistory(order));
            tr.querySelector('.finance-action-select')?.addEventListener('change', async event => {
                const action = event.target.value;
                event.target.value = '';
                if (action === 'approve') {
                    if (!await window.DadDialog.confirm('اعتماد الطلبية مالياً وتحويلها إلى فريق المعالجة؟')) return;
                    const note = await window.DadDialog.prompt('يمكنك كتابة ملاحظة اختيارية للمندوب والمشرف عند الاعتماد (اختياري):', order.financeApprovalNote || order.financeVisibleNote || '');
                    if (note !== null) financeApprove(order.id, note.trim());
                }
                if (action === 'reject') {
                    const reason = await confirmReason(isRejected ? 'تعديل سبب الرفض المالي (سيظهر للمندوب والمشرف):' : 'سبب الرفض المالي (سيظهر للمندوب والمشرف):', true);
                    if (reason !== null) financeReject(order.id, reason);
                }
                if (action === 'return') {
                    const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع لمدير السوق:');
                    if (reason !== null) returnOrderStep(order.id, 'market_manager', reason, 'Hamza', 'finance_controller', 'finance_returned_to_market_manager');
                }
            });
            fragment.appendChild(tr);
        });
        body.appendChild(fragment);
        if (startIndex + 75 < state.visibleOrders.length) {
            await nextFrame();
            renderChunk(startIndex + 75);
        }
    };
    renderChunk();
}

function splitFinanceDateTime(value) {
    const formatted = formatDateTime(value);
    const parts = formatted.split(',').map(part => part.trim()).filter(Boolean);
    if (parts.length > 1) return [parts[0], parts.slice(1).join('، ')];
    const fallback = formatted.match(/^(.*?\d{4})(?:\s+)(.+)$/);
    return fallback ? [fallback[1], fallback[2]] : [formatted || '-', '-'];
}

const financeSortState = { key: 'date', direction: 'desc' };

function financeTimestamp(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function financeSortValue(order, key) {
    const timestamp = financeTimestamp(getOrderLastActionDate(order));
    if (key === 'date') return timestamp;
    if (key === 'pharmacyCode') return getPharmacyCode(order) || '';
    if (key === 'pharmacyName') return order.pharmacyName || '';
    if (key === 'representative') return representativeLabel(order);
    if (key === `note`) return order.representativeFinanceJustification || getOrderNote(order) || getFinanceVisibleNote(order) || ``;
    if (key === 'value') return Number(order.grandTotal) || 0;
    if (key === 'status') return statusLabel(order.financeStatus || order.status || '');
    return '';
}

function applyFinanceSort() {
    const { key, direction } = financeSortState;
    const multiplier = direction === 'asc' ? 1 : -1;
    state.visibleOrders.sort((a, b) => {
        const aValue = financeSortValue(a, key);
        const bValue = financeSortValue(b, key);
        if (typeof aValue === 'number' && typeof bValue === 'number') return (aValue - bValue) * multiplier;
        return String(aValue).localeCompare(String(bValue), 'ar', { numeric: true, sensitivity: 'base' }) * multiplier;
    });
}

function updateFinanceSortIndicators() {
    document.querySelectorAll('.finance-workflow-table th[data-sort]').forEach(header => {
        const active = header.dataset.sort === financeSortState.key;
        header.classList.toggle('sort-active', active);
        header.setAttribute('aria-sort', active ? (financeSortState.direction === 'asc' ? 'ascending' : 'descending') : 'none');
        const icon = header.querySelector('i');
        if (icon) icon.className = active
            ? `ph ${financeSortState.direction === 'asc' ? 'ph-caret-up' : 'ph-caret-down'}`
            : 'ph ph-caret-up-down';
    });
}

function initFinanceSorting() {
    localStorage.removeItem('financeControllerColumnOrderV1');
    document.querySelectorAll('.finance-workflow-table th[data-sort]').forEach(header => {
        header.querySelector('.finance-sort-btn')?.addEventListener('click', () => {
            const key = header.dataset.sort || 'date';
            financeSortState.direction = financeSortState.key === key && financeSortState.direction === 'asc' ? 'desc' : 'asc';
            financeSortState.key = key;
            updateFinanceSortIndicators();
            renderFinanceOrders();
        });
    });
    updateFinanceSortIndicators();
}

function getFinanceApprovalAuditEntry(order = {}) {
    const trail = Array.isArray(order.auditTrail) ? order.auditTrail : [];
    return [...trail]
        .filter(entry => {
            const action = String(entry?.action || '').trim().toLowerCase();
            const newStatus = String(entry?.newValue?.status || entry?.newValue?.financeStatus || '').trim().toLowerCase();
            return action === 'finance_approved' || newStatus === 'finance_approved';
        })
        .sort((a, b) => financeTimestamp(b?.timestamp) - financeTimestamp(a?.timestamp))[0] || null;
}

function getFinanceApprovalDate(order = {}) {
    const directDate = normalizeDate(order.financeApprovedAt);
    if (directDate) return directDate;

    const auditEntry = getFinanceApprovalAuditEntry(order);
    const auditDate = normalizeDate(auditEntry?.timestamp);
    if (auditDate) return auditDate;

    const status = String(order.status || '').trim();
    const staffStatus = String(order.orderStaffStatus || '').trim();
    const legacyApprovedStatuses = ['orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'];
    if (legacyApprovedStatuses.includes(status) || legacyApprovedStatuses.includes(staffStatus)) {
        return normalizeDate(order.orderStaffReadyAt || order.changedAt || order.updatedAt || order.exportedAt || order.createdAt);
    }
    return null;
}

function isFinanceApprovedHistoryOrder(order = {}) {
    if (normalizeDate(order.financeApprovedAt)) return true;
    if (String(order.financeStatus || '').trim() === 'finance_approved') return true;
    if (getFinanceApprovalAuditEntry(order)) return true;

    // Legacy/finalized orders may no longer carry finance_approved as their current status.
    // Reaching Orders Staff / Invoiced means the order already passed Finance in this workflow.
    const status = String(order.status || '').trim();
    const staffStatus = String(order.orderStaffStatus || '').trim();
    const legacyApprovedStatuses = ['orders_staff_pending', 'orders_staff_exported', 'orders_staff_hidden'];
    return legacyApprovedStatuses.includes(status) || legacyApprovedStatuses.includes(staffStatus);
}

function financeHistoryCacheKey(order = {}) {
    const code = String(getPharmacyCode(order) || '').trim().toLowerCase();
    const name = String(order.pharmacyName || '').trim().toLowerCase();
    return `${code}::${name}`;
}

async function fetchFinanceApprovedHistoryForOrder(referenceOrder = {}) {
    const cacheKey = financeHistoryCacheKey(referenceOrder);
    if (financePharmacyHistoryCache.has(cacheKey)) return financePharmacyHistoryCache.get(cacheKey);

    const ordersRef = collection(db, 'orders');
    const rawCode = referenceOrder.pharmacyCode ?? referenceOrder.pharmacy_code ?? referenceOrder.customerCode ?? '';
    const referenceCode = String(getPharmacyCode(referenceOrder) || '').trim();
    const referenceName = String(referenceOrder.pharmacyName || '').trim();
    const requests = [];

    if (referenceName) requests.push(getDocs(query(ordersRef, where('pharmacyName', '==', referenceName))));
    if (rawCode !== '' && rawCode !== null && rawCode !== undefined) {
        requests.push(getDocs(query(ordersRef, where('pharmacyCode', '==', rawCode))));
    }

    if (!requests.length) return [];

    const results = await Promise.allSettled(requests);
    const uniqueOrders = new Map();
    let successfulQuery = false;

    results.forEach(result => {
        if (result.status !== 'fulfilled') return;
        successfulQuery = true;
        result.value.forEach(docSnap => uniqueOrders.set(docSnap.id, { id: docSnap.id, ...docSnap.data() }));
    });

    if (!successfulQuery) throw new Error('Unable to load pharmacy finance history');

    const referenceNameKey = referenceName.toLowerCase();
    const rows = Array.from(uniqueOrders.values())
        .filter(candidate => {
            const candidateCode = String(getPharmacyCode(candidate) || '').trim();
            const candidateName = String(candidate.pharmacyName || '').trim().toLowerCase();
            const sameCode = Boolean(referenceCode && candidateCode && candidateCode === referenceCode);
            const sameName = Boolean(referenceNameKey && candidateName === referenceNameKey);
            return (sameCode || sameName) && isFinanceApprovedHistoryOrder(candidate);
        })
        .sort((a, b) => financeTimestamp(getFinanceApprovalDate(b)) - financeTimestamp(getFinanceApprovalDate(a)));

    financePharmacyHistoryCache.set(cacheKey, rows);
    return rows;
}

function buildFinanceHistoryMarkup(rows = []) {
    if (!rows.length) {
        return `<div class="finance-history-empty"><i class="ph ph-clock-counter-clockwise"></i><strong>لا توجد موافقات مالية سابقة لهذه الصيدلية</strong><p>لم يتم العثور على طلبية سابقة اجتازت الموافقة المالية لهذه الصيدلية.</p></div>`;
    }
    return `<div class="finance-history-list">${rows.map(item => `
        <div class="finance-history-item">
            <div class="finance-history-stat"><span>تاريخ الموافقة</span><strong>${escapeHtml(formatDateTime(getFinanceApprovalDate(item)))}</strong></div>
            <div class="finance-history-stat"><span>قيمة الطلبية</span><strong>${escapeHtml(formatMoney(item.grandTotal))}</strong></div>
            <div class="finance-history-stat"><span>المندوب</span><strong>${escapeHtml(representativeLabel(item, '-'))}</strong></div>
        </div>`).join('')}</div>`;
}

async function openFinancePharmacyHistory(order) {
    const modal = $('financePharmacyHistoryModal');
    const content = $('financeHistoryContent');
    const title = $('financeHistoryTitle');
    const subtitle = $('financeHistorySubtitle');
    if (!modal || !content) return;

    const code = getPharmacyCode(order) || '-';
    title.textContent = `سجل الموافقات السابقة — ${order.pharmacyName || 'الصيدلية'}`;
    if (subtitle) subtitle.textContent = `كود الصيدلية: ${code}`;
    content.innerHTML = `<div class="finance-history-empty"><i class="ph ph-circle-notch ph-spin"></i><strong>جاري تحميل السجل...</strong></div>`;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';

    try {
        const rows = await fetchFinanceApprovedHistoryForOrder(order);
        if (!modal.hidden) content.innerHTML = buildFinanceHistoryMarkup(rows);
    } catch (error) {
        console.error('Failed to load finance pharmacy history:', error);
        if (!modal.hidden) {
            content.innerHTML = `<div class="finance-history-empty"><i class="ph ph-warning-circle"></i><strong>تعذر تحميل سجل الصيدلية</strong><p>أعد المحاولة بعد التأكد من الاتصال.</p></div>`;
        }
        showToast('تعذر تحميل سجل الموافقات السابقة للصيدلية.', 'error');
    }
}

function closeFinancePharmacyHistory() {
    const modal = $('financePharmacyHistoryModal');
    if (!modal) return;
    modal.hidden = true;
    document.body.style.overflow = '';
}

function initFinanceHistoryModal() {
    $('financeHistoryCloseBtn')?.addEventListener('click', closeFinancePharmacyHistory);
    $('financePharmacyHistoryModal')?.addEventListener('click', event => {
        if (event.target?.dataset?.closeFinanceHistory === 'true') closeFinancePharmacyHistory();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeFinancePharmacyHistory();
    });
}

async function financeApprove(orderId, approvalNote = '') {
    const order = state.orders.find(o => o.id === orderId) || {};
    const normalizedNote = String(approvalNote || '').trim();
    const saved = await updateOrderWithAudit(orderId, {
        status: 'orders_staff_pending',
        workflowStage: 'orders_staff',
        financeStatus: 'finance_approved',
        financeApprovedBy: 'Hamza',
        financeApprovedAt: new Date(),
        financeApprovalNote: normalizedNote,
        financeVisibleNote: normalizedNote,
        financeRejectionReason: '',
        orderStaffStatus: 'orders_staff_pending',
        hiddenByOrderStaff: false
    }, auditEntry('finance_approved', 'Hamza', 'finance_controller', { status: order.status, financeApprovalNote: order.financeApprovalNote || '', financeRejectionReason: order.financeRejectionReason || '' }, { status: 'orders_staff_pending', financeApprovalNote: normalizedNote }, normalizedNote || 'تم الاعتماد المالي بدون ملاحظة إضافية'));
    if (!saved) return;
    financePharmacyHistoryCache.clear();
    showToast(normalizedNote ? 'تم الاعتماد المالي وتحويل الطلبية إلى فريق المعالجة مع حفظ الملاحظة.' : 'تم الاعتماد المالي وتحويل الطلبية إلى فريق المعالجة.', 'success');
}

async function financeReject(orderId, reason = '') {
    const order = state.orders.find(o => o.id === orderId) || {};
    const normalizedReason = String(reason || '').trim();
    const saved = await updateOrderWithAudit(orderId, {
        status: 'finance_rejected',
        workflowStage: 'finance',
        financeStatus: 'finance_rejected',
        financeRejectedBy: 'Hamza',
        financeRejectedAt: new Date(),
        financeRejectionReason: normalizedReason,
        financeVisibleNote: normalizedReason,
        financeApprovalNote: ''
    }, auditEntry('finance_rejected', 'Hamza', 'finance_controller', { status: order.status, financeRejectionReason: order.financeRejectionReason || '' }, { status: 'finance_rejected', financeRejectionReason: normalizedReason }, normalizedReason));
    if (!saved) return;
    showToast('تم رفض الطلبية مالياً مع حفظ الملاحظة للمندوب والمشرف.', 'success');
}

function initFinanceController() {
    setDefaultDateFilters();
    bindCommonFilters(applyFinanceFilters);
    $('selectAllWorkflow')?.addEventListener('change', e => document.querySelectorAll('.workflow-order-checkbox').forEach(cb => cb.checked = e.target.checked));
    $('financeExportSelectedBtn')?.addEventListener('click', () => exportFinanceOrders(getOrdersByIds(selectedIds()), 'selected'));
    $('financeExportVisibleBtn')?.addEventListener('click', () => exportFinanceOrders(state.visibleOrders, 'visible'));
    initFinanceSorting();
    initFinanceHistoryModal();
    subscribeOrders(applyFinanceFilters);
}

const ORDER_STAFF_EXPORT_HEADERS = [
    'Order Date&time',
    'Representative Name',
    'Area',
    'Pharmacy Code',
    'Pharmacy Name',
    'Product Code',
    'Product Name',
    'Price',
    'Quantity',
    'Bonus Quantity',
    'Subtotal',
    'Item Note',
    'Order Note',
    'Return Note',
    'Finance Note'
];

function orderToExportRows(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    return items.map(item => {
        const calc = calculateItem(item);
        return {
            'Order Date&time': formatDateTime(order.createdAt),
            'Representative Name': representativeLabel(order),
            'Area': getOrderArea(order),
            'Pharmacy Code': getPharmacyCode(order),
            'Pharmacy Name': order.pharmacyName || '',
            'Product Code': getItemProductCode(calc),
            'Product Name': calc.name || '',
            'Price': calc.price,
            'Quantity': calc.qty,
            'Bonus Quantity': calc.bonus,
            'Subtotal': calc.total,
            'Item Note': calc.note || '',
            'Order Note': getOrderNote(order),
            'Return Note': order.returnReason || '',
            'Finance Note': getFinanceApprovalExportNote(order)
        };
    });
}

function applyOrdersStaffFilters() {
    const pharm = ($('filterPharmacy')?.value || '').toLowerCase().trim();
    const rep = ($('filterRepresentative')?.value || '').toLowerCase().trim();
    const product = ($('filterProduct')?.value || '').toLowerCase().trim();
    const statusMode = $('showHiddenMode')?.value || 'active';
    const requiredOwner = $('filterRequiredOwner')?.value || '';
        const from = $('filterDateFrom')?.value || '';
    const to = $('filterDateTo')?.value || '';

    const normalizedStatusMode = statusMode === 'all' ? 'followup' : statusMode;
    if (normalizedStatusMode === 'followup' && !state.allOrdersLoaded) {
        ensureOrdersStaffAllLoaded();
        return;
    }

    state.visibleOrders = state.orders.filter(order => {
        if (isOrderDeleted(order)) return false;

        const status = getPrimaryStatus(order);
        const followUp = getWorkflowFollowUp(order);
        const staffState = order.orderStaffStatus || '';
        const isInvoiced = status === 'orders_staff_hidden' || staffState === 'orders_staff_hidden' || orderHasHiddenInvoiceEvidence(order);
        const isHidden = isInvoiced && (order.hiddenByOrderStaff === true || !!order.hiddenAt ||
            (Array.isArray(order.exportHistory) && order.exportHistory.some(entry => entry?.hideAfterExport === true)));
        const isActive = (status === 'orders_staff_pending' || status === 'finance_approved' || staffState === 'orders_staff_pending' || order.financeStatus === 'finance_approved') && !isInvoiced;
        const isExported = isInvoiced || orderHasStaffExportEvidence(order);
        let modeOk = isActive;
        if (normalizedStatusMode === 'followup') modeOk = true;
        if (normalizedStatusMode === 'hidden') modeOk = isHidden;
        if (normalizedStatusMode === 'exported') modeOk = isExported && !isHidden;
        const itemMatch = !product || (Array.isArray(order.items) && order.items.some(item => `${item.name || ''} ${getItemProductCode(item)}`.toLowerCase().includes(product)));
        return modeOk && itemMatch &&
            inDateRange(order, from, to) &&
            (!requiredOwner || followUp.ownerKey === requiredOwner) &&
            (!pharm || (order.pharmacyName || '').toLowerCase().includes(pharm) || getPharmacyCode(order).toLowerCase().includes(pharm)) &&
            (!rep || representativeLabel(order).toLowerCase().includes(rep));
    });
    renderOrdersStaffRows();
}

function renderOrdersStaffRows() {
    const body = $('ordersStaffBody');
    if (!body) return;
    const token = ++state.renderToken;
    body.innerHTML = '';
    updateStats(state.visibleOrders);
    if (state.visibleOrders.length === 0) return setTableEmpty('ordersStaffBody', 12, 'لا توجد طلبيات ضمن الفلاتر الحالية');

    const renderChunk = async (startIndex = 0) => {
        if (token !== state.renderToken) return;
        const fragment = document.createDocumentFragment();
        const chunk = state.visibleOrders.slice(startIndex, startIndex + 50);
        chunk.forEach(order => {
            const followUp = getWorkflowFollowUp(order);
            const tr = document.createElement('tr');
            const staffCanAct = canOrdersStaffTouchOrder(order);
            const staffActionsHtml = staffCanAct
                ? `<button class="action-btn staff-return-btn" type="button"><i class="ph ph-arrow-u-down-left"></i> إرجاع للمالية</button><button class="action-btn danger-btn staff-delete-btn" type="button"><i class="ph ph-trash"></i> حذف</button>`
                : `<span class="status-badge orders_staff_hidden">مقفلة / تمت الفوترة</span>`;
            tr.innerHTML = `
                <td data-label="تحديد"><input class="workflow-order-checkbox" type="checkbox" value="${order.id}"></td>
                <td data-label="آخر تحديث" class="staff-date-cell">${escapeHtml(formatOrderLastAction(order))}</td>
                <td data-label="الصيدلية" class="staff-pharmacy-cell" title="${escapeHtml(order.pharmacyName || '-')}">${escapeHtml(order.pharmacyName || '-')}</td>
                <td data-label="المندوب" class="staff-rep-cell" title="${escapeHtml(representativeLabel(order, '-'))}">${escapeHtml(representativeLabel(order, '-'))}</td>
                <td data-label="الحالة"><span class="status-badge ${escapeHtml(getPrimaryStatus(order))}">${escapeHtml(statusLabel(getPrimaryStatus(order)))}</span>${reservedOrderBadgeHtml(order)}</td>
                <td data-label="المطلوب من">${escapeHtml(followUp.owner || '-')}</td>
                <td data-label="تفصيل المتابعة" class="workflow-note-cell" title="${escapeHtml(followUp.detail || '-')}">${escapeHtml(followUp.detail || '-')}</td>
                <td data-label="الأصناف"><button class="action-btn staff-edit-btn" type="button" title="عرض تفاصيل الأصناف"><i class="ph ph-eye"></i> ${escapeHtml(itemCountLabel(order))}</button></td>
                <td data-label="الإجمالي">${formatMoney(order.grandTotal)} د.ا</td>
                <td data-label="ملاحظة الطلب" class="workflow-note-cell" title="${escapeHtml(getOrderNote(order) || '-')}">${escapeHtml(getOrderNote(order) || '-')}</td>
                <td data-label="ملاحظة الإرجاع" class="workflow-note-cell" title="${escapeHtml(order.returnReason || '-')}">${escapeHtml(order.returnReason || '-')}</td>
                <td data-label="الإجراءات" class="workflow-actions-cell">${staffActionsHtml}</td>
            `;
            tr.querySelectorAll('.staff-edit-btn').forEach(btn => btn.addEventListener('click', () => openStaffOrderModal(order)));
            tr.querySelector('.staff-return-btn')?.addEventListener('click', async () => {
                const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمالية:');
                if (reason !== null) staffReturnToFinance(order.id, reason);
            });
            tr.querySelector('.staff-delete-btn')?.addEventListener('click', () => staffDeleteOrder(order.id));
            fragment.appendChild(tr);
        });
        body.appendChild(fragment);
        if (startIndex + 50 < state.visibleOrders.length) {
            await nextFrame();
            renderChunk(startIndex + 50);
        }
    };
    renderChunk();
}

function fullStaffOrderRows(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    return items.map((item, index) => buildWorkflowItemRow(item, index, 'staff')).join('');
}

function updateStaffModalTotal() {
    let total = 0;
    document.querySelectorAll('#staffOrderItemsBody tr').forEach(row => {
        if (row.dataset.deleted !== '1') total += parseNumber(row.querySelector('.staff-subtotal')?.textContent);
    });
    if ($('staffModalGrandTotal')) $('staffModalGrandTotal').textContent = `${formatMoney(total)} د.ا`;
}

function updateStaffRowProduct(row) {
    const select = row.querySelector('.staff-product');
    const selectedName = select?.value || '';
    const product = getProductByName(selectedName);
    const codeCell = row.querySelector('.staff-code-cell');
    const fallbackCode = codeCell?.dataset.originalCode || (codeCell?.textContent === '-' ? '' : codeCell?.textContent) || '';
    const code = product?.productCode || product?.product_code || product?.code || fallbackCode;
    const price = getProductPrice(product, parseNumber(row.querySelector('.staff-price')?.dataset.price));
    const priceCell = row.querySelector('.staff-price');
    if (codeCell) codeCell.textContent = code || '-';
    if (priceCell) {
        priceCell.dataset.price = String(price);
        priceCell.textContent = formatMoney(price);
    }
}

function recalcStaffRow(row, source = '') {
    updateStaffRowProduct(row);
    const qtyInput = row.querySelector('.staff-qty');
    const bonusInput = row.querySelector('.staff-bonus');
    const pctInput = row.querySelector('.staff-bonus-pct');
    const price = parseNumber(row.querySelector('.staff-price')?.dataset.price);
    let qty = Math.max(0, parseNumber(qtyInput?.value));
    const bonus = Math.max(0, parseNumber(row.dataset.approvedBonus));
    const pct = qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : 0;
    if (bonusInput) bonusInput.value = bonus;
    if (pctInput) pctInput.value = pct;
    if (qtyInput) qtyInput.value = qty;
    row.querySelector('.staff-subtotal').textContent = formatMoney(qty * price);
    updateStaffModalTotal();
}

function bindStaffItemRow(row) {
    row.querySelector('.staff-product')?.addEventListener('change', () => recalcStaffRow(row, 'product'));
    row.querySelector('.staff-qty')?.addEventListener('input', () => recalcStaffRow(row, 'qty'));
    row.querySelector('.staff-delete-item')?.addEventListener('click', async () => {
        if (!await window.DadDialog.confirm('هل أنت متأكد من حذف هذا الصنف من الطلبية؟')) return;
        row.dataset.deleted = '1';
        row.style.display = 'none';
        updateStaffModalTotal();
    });
    recalcStaffRow(row);
}

function addStaffItemRow(item = {}) {
    const body = $('staffOrderItemsBody');
    if (!body) return;
    const empty = body.querySelector('td[colspan]')?.closest('tr');
    if (empty) empty.remove();
    const index = body.querySelectorAll('tr').length;
    body.insertAdjacentHTML('beforeend', buildWorkflowItemRow({ qty: 1, bonus: 0, ...item }, index, 'staff'));
    bindStaffItemRow(body.lastElementChild);
    updateStaffModalTotal();
}

function openStaffOrderModal(order) {
    state.selectedOrder = order;
    $('staffModalTitle').textContent = `تعديل طلبية ${order.id.substring(0, 8).toUpperCase()}`;
    $('staffModalMeta').innerHTML = `
        <span><b>المندوب:</b> ${escapeHtml(representativeLabel(order, '-'))}</span>
        <span><b>الصيدلية:</b> ${escapeHtml(order.pharmacyName || '-')}</span>
        <span><b>كود الصيدلية:</b> ${escapeHtml(getPharmacyCode(order) || '-')}</span>
    `;
    $('staffOrderNote').textContent = [getOrderNote(order), getFinanceVisibleNote(order) ? `ملاحظة المالية: ${getFinanceVisibleNote(order)}` : ''].filter(Boolean).join(' | ') || 'لا توجد ملاحظات.';
    const canEdit = canOrdersStaffTouchOrder(order);
    ['addStaffItemBtn', 'saveStaffEditsBtn', 'returnStaffToFinanceBtn', 'deleteStaffOrderBtn'].forEach(id => { const btn = $(id); if (btn) btn.disabled = !canEdit; });
    $('staffOrderItemsBody').innerHTML = fullStaffOrderRows(order) || `<tr><td colspan="10">لا توجد أصناف.</td></tr>`;
    document.querySelectorAll('#staffOrderItemsBody tr').forEach(bindStaffItemRow);
    $('staffOrderModal').style.display = 'flex';
}

function closeStaffOrderModal() {
    $('staffOrderModal').style.display = 'none';
    state.selectedOrder = null;
}

function collectStaffModalItems() {
    const originalItems = Array.isArray(state.selectedOrder?.items) ? state.selectedOrder.items : [];
    const kept = [];
    const deleted = [];
    document.querySelectorAll('#staffOrderItemsBody tr').forEach(row => {
        const index = Number(row.dataset.index);
        const original = originalItems[index] || {};
        if (row.dataset.deleted === '1') {
            deleted.push({ index, item: original });
            return;
        }
        const qty = Math.max(0, parseNumber(row.querySelector('.staff-qty')?.value));
        const bonus = Math.max(0, parseNumber(originalItems[index] ? calculateItem(original).bonus : 0));
        const price = parseNumber(row.querySelector('.staff-price')?.dataset.price);
        const productName = row.querySelector('.staff-product')?.value || original.name || '';
        const product = getProductByName(productName);
        const productCode = product?.productCode || product?.product_code || product?.code || row.querySelector('.staff-code-cell')?.textContent || getItemProductCode(original);
        kept.push(calculateItem({
            ...original,
            name: productName,
            qty,
            bonus,
            bonusPct: qty > 0 ? Number(((bonus / qty) * 100).toFixed(2)) : 0,
            price,
            total: qty * price,
            note: row.querySelector('.staff-note')?.value || '',
            productCode,
            product_code: productCode,
            code: productCode
        }));
    });
    return { kept, deleted, grandTotal: calculateGrandTotal(kept) };
}

async function saveStaffEdits(options = {}) {
    if (!state.selectedOrder) return false;
    const { close = true, silent = false } = options;
    if (!canOrdersStaffTouchOrder(state.selectedOrder)) {
        showToast('لا يمكن تعديل طلبية تمت فوترتها أو حذفها. افتح الطلبية من المتابعة فقط للعرض.', 'warning');
        return false;
    }

    const confirmMove = await window.DadDialog.confirm('تنبيه مهم: بعد حفظ تعديل قسم الطلبيات، ستعود الطلبية تلقائياً إلى المالية للمراجعة والاعتماد مرة أخرى. هل تريد المتابعة؟');
    if (!confirmMove) return false;

    const reason = await confirmRequiredNote('اكتب سبب تعديل قسم الطلبيات لإرساله إلى المالية:');
    if (reason === null) return false;

    const { kept, deleted, grandTotal } = collectStaffModalItems();
    if (kept.length === 0) { showToast('لا يمكن حفظ طلبية بدون أصناف.', 'warning'); return false; }
    let reservationValidation;
    try {
        reservationValidation = await validateWorkflowEditedItems(kept, state.selectedOrder);
    } catch (error) {
        showToast('تعذر التحقق من حالة الأصناف المحجوزة. لم يتم حفظ التعديل.', 'error');
        return false;
    }
    if (!reservationValidation.ok) { showToast(MIXED_ORDER_WARNING, 'warning'); return false; }
    const validatedItems = reservationValidation.items;
    await updateOrderWithAudit(state.selectedOrder.id, {
        items: validatedItems,
        grandTotal,
        orderType: reservationValidation.orderType,
        isReservedOrder: reservationValidation.orderType === RESERVED_ORDER_TYPE,
        status: 'returned_to_finance',
        workflowStage: 'finance',
        financeStatus: 'returned_to_finance',
        orderStaffStatus: 'orders_staff_edited_returned_to_finance',
        returnReason: reason,
        returnTarget: 'finance',
        returnedBy: 'Ziad/Zakaria',
        returnedByRole: 'orders_staff',
        returnedAt: new Date(),
        orderStaffEditedBy: 'Ziad/Zakaria',
        orderStaffEditedAt: new Date(),
        orderStaffDeletedItems: deleted,
        hiddenByOrderStaff: false
    }, auditEntry('orders_staff_edit_returned_to_finance', 'Ziad/Zakaria', 'orders_staff', { items: state.selectedOrder.items || [], grandTotal: state.selectedOrder.grandTotal || 0, status: state.selectedOrder.status || '' }, { items: validatedItems, grandTotal, status: 'returned_to_finance', orderType: reservationValidation.orderType }, reason));
    if (!silent) showToast('تم حفظ تعديل قسم الطلبيات وإرجاع الطلبية إلى المالية للمراجعة.', 'success');
    if (close) closeStaffOrderModal();
    return true;
}


async function staffReturnToFinance(orderId, reason) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    if (!canOrdersStaffTouchOrder(order)) {
        showToast('لا يمكن إرجاع طلبية تمت فوترتها أو حذفها.', 'warning');
        return;
    }
    await returnOrderStep(orderId, 'finance', reason, 'Ziad/Zakaria', 'orders_staff', 'orders_staff_returned_to_finance');
}

async function staffDeleteOrder(orderId) {
    const order = state.orders.find(o => o.id === orderId) || state.selectedOrder || {};
    if (!canOrdersStaffTouchOrder(order)) {
        showToast('لا يمكن حذف طلبية تمت فوترتها أو حذفها سابقاً.', 'warning');
        return;
    }
    if (!await window.DadDialog.confirm('تحذير: سيتم حذف الطلبية بالكامل من مسار العمل كحذف ناعم. هل تريد المتابعة؟')) return;
    await updateOrderWithAudit(orderId, {
        status: 'deleted_by_orders_staff',
        workflowStage: 'deleted',
        orderStaffStatus: 'deleted_by_orders_staff',
        deletedByOrdersStaff: 'Ziad/Zakaria',
        deletedAt: new Date()
    }, auditEntry('orders_staff_order_deleted', 'Ziad/Zakaria', 'orders_staff', { status: order.status || '', items: order.items || [] }, { status: 'deleted_by_orders_staff' }, 'حذف ناعم من فريق المعالجة'));
    showToast('تم حذف الطلبية كحذف ناعم وحفظ سجل التدقيق.', 'success');
    closeStaffOrderModal();
}

function syncOrdersStaffTabFromMode() {
    if (WORKFLOW_PAGE !== 'orders-staff') return;
    const mode = $('showHiddenMode')?.value || 'active';
    state.ordersStaffTab = (mode === 'active') ? 'approved' : 'followup';
    document.querySelectorAll('.orders-staff-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.staffTab === state.ordersStaffTab);
    });
}

function setOrdersStaffTab(tab) {
    if (WORKFLOW_PAGE !== 'orders-staff') return;
    state.ordersStaffTab = tab === 'followup' ? 'followup' : 'approved';
    const modeSelect = $('showHiddenMode');
    if (modeSelect) modeSelect.value = state.ordersStaffTab === 'approved' ? 'active' : 'followup';
    syncOrdersStaffTabFromMode();
    applyOrdersStaffFilters();
}

function getOrdersByIds(ids) {
    const uniq = new Set(ids);
    return state.visibleOrders.filter(order => uniq.has(order.id));
}

function isOrdersStaffExportEligible(order = {}) {
    return canOrdersStaffTouchOrder(order);
}

async function exportOrders(orders) {
    if (orders.length === 0) return showToast('لا توجد طلبيات للتصدير.', 'warning');
    if (typeof XLSX === 'undefined') return showToast('مكتبة Excel غير محملة. أعد فتح الصفحة وحاول مرة أخرى.', 'error');
    const fromApproved = state.ordersStaffTab === 'approved';
    await loadPharmacyAreas();
    if (fromApproved && state.staffLiveById) {
        orders = orders.map(order => state.staffLiveById.get(order.id))
            .filter(order => order && isOrdersStaffExportEligible(order));
        if (!orders.length) return showToast('الطلبيات المختارة لم تعد جاهزة للتصدير.', 'warning');
    }
    const rows = orders.flatMap(orderToExportRows);
    if (rows.length === 0) return showToast('لا توجد أصناف قابلة للتصدير.', 'warning');
    const exportFileName = `orders_staff_${toDateInputValue(new Date())}.xlsx`;
    const ws = XLSX.utils.json_to_sheet(rows, { header: ORDER_STAFF_EXPORT_HEADERS });
    ws['!cols'] = [
        { wch: 22 },
        { wch: 24 },
        { wch: 18 },
        { wch: 15 },
        { wch: 32 },
        { wch: 16 },
        { wch: 34 },
        { wch: 12 },
        { wch: 10 },
        { wch: 14 },
        { wch: 14 },
        { wch: 28 },
        { wch: 36 },
        { wch: 36 },
        { wch: 36 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Orders');
    XLSX.writeFile(wb, exportFileName);

    const allEligibleForStatusUpdate = orders.every(isOrdersStaffExportEligible);
    if (!allEligibleForStatusUpdate) {
        showToast('تم تصدير ملف Excel فقط بدون تغيير حالة الطلبيات لأن القائمة تحتوي طلبيات ليست عند قسم الطلبيات.', 'warning');
        return;
    }

    const hide = await window.DadDialog.confirm(`تمت فوترة هذه الطلبيات بمجرد تصدير ملف Excel.

هل تريد إخفاءها من العرض الافتراضي؟
موافق = إخفاء الطلبيات المفوترة.
إلغاء = إبقاؤها ظاهرة ضمن الطلبيات المفوترة.`);
    const action = hide ? 'orders_staff_invoiced_and_hidden_after_export' : 'orders_staff_invoiced_after_export';
    state.suspendRender = true;
    const stillEligible = fromApproved && state.staffLiveById
        ? orders.map(order => state.staffLiveById.get(order.id)).filter(order => order && isOrdersStaffExportEligible(order))
        : orders;
    const results = await Promise.allSettled(stillEligible.map(order => {
        const previousHistory = Array.isArray(order.exportHistory) ? order.exportHistory : [];
        const exportEntry = buildExportEntry('orders_staff_excel', 'Ziad/Zakaria', orders.length, hide, exportFileName);
        exportEntry.invoiced = true;
        const invoiceMoment = new Date();
        return updateOrderWithAudit(order.id, {
            status: 'orders_staff_hidden',
            orderStaffStatus: 'orders_staff_hidden',
            exportedBy: 'Ziad/Zakaria',
            exportedAt: invoiceMoment,
            exportHistory: [...previousHistory, exportEntry],
            hiddenByOrderStaff: !!hide,
            hiddenAt: hide ? invoiceMoment : null,
            isInvoiced: true,
            invoicedAt: invoiceMoment,
            invoicedBy: 'Ziad/Zakaria'
        }, auditEntry(action, 'Ziad/Zakaria', 'orders_staff', { status: order.status, orderStaffStatus: order.orderStaffStatus || '' }, { status: 'orders_staff_hidden', orderStaffStatus: 'orders_staff_hidden', hiddenAfterExport: hide, exportFileName }));
    }));
    state.suspendRender = false;
    state.onOrdersChange?.();
    showToast(`تم تصدير الملف واعتبار الطلبيات مفوترة: ${results.filter(r => r.status === 'fulfilled').length}/${orders.length}`, 'success');
}

function initOrdersStaff() {
    setDefaultDateFilters();
    if ($('showHiddenMode')) $('showHiddenMode').value = 'active';
    syncOrdersStaffTabFromMode();
    bindCommonFilters(() => {
        syncOrdersStaffTabFromMode();
        applyOrdersStaffFilters();
    });
    $('approvedByFinanceTab')?.addEventListener('click', () => setOrdersStaffTab('approved'));
    $('followupOrdersTab')?.addEventListener('click', () => setOrdersStaffTab('followup'));
    $('selectAllWorkflow')?.addEventListener('change', e => document.querySelectorAll('.workflow-order-checkbox').forEach(cb => cb.checked = e.target.checked));
    $('exportSelectedBtn')?.addEventListener('click', () => exportOrders(getOrdersByIds(selectedIds())));
    $('exportVisibleBtn')?.addEventListener('click', () => exportOrders(state.visibleOrders));
    $('closeStaffModalBtn')?.addEventListener('click', closeStaffOrderModal);
    $('addStaffItemBtn')?.addEventListener('click', () => addStaffItemRow());
    $('saveStaffEditsBtn')?.addEventListener('click', () => saveStaffEdits());
    $('returnStaffToFinanceBtn')?.addEventListener('click', async () => {
        if (!state.selectedOrder) return;
        const reason = await confirmRequiredNote('اكتب ملاحظة الإرجاع للمالية:');
        if (reason !== null) staffReturnToFinance(state.selectedOrder.id, reason).then(closeStaffOrderModal);
    });
    $('deleteStaffOrderBtn')?.addEventListener('click', () => state.selectedOrder && staffDeleteOrder(state.selectedOrder.id));
    subscribeOrders(applyOrdersStaffFilters);
}

async function boot() {
    const banner = $('offline-banner');
    const updateOnlineStatus = () => {
        if (!banner) return;
        banner.classList.toggle('active', !navigator.onLine);
    };
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();

    loadProducts();
    try {
        const directory = await getDocs(collection(db, 'reps'));
        repLabels = createRepresentativeLabels(directory.docs.map(row => ({
            ...row.data(), id: row.data().id ?? row.id
        })));
    } catch {
        // The original name stays visible if this role cannot read the directory.
    }
    if (WORKFLOW_PAGE === 'market-manager') initMarketManager();
    if (WORKFLOW_PAGE === 'finance-controller') initFinanceController();
    if (WORKFLOW_PAGE === 'orders-staff') initOrdersStaff();
}

boot();

document.getElementById(`marketExtraFilter`)?.addEventListener(`change`, applyMarketFilters);

