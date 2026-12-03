export const FIELD_LABELS = Object.freeze({
    "createdAt": "الإدخال",
    "supervisorApprovedAt": "موافقة المشرف",
    "marketManagerApprovedAt": "موافقة مدير السوق",
    "financeApprovedAt": "موافقة المالية",
    "marketManagerRejectedAt": "رفض مدير السوق",
    "financeRejectedAt": "رفض المالية",
    "returnedAt": "الإرجاع",
    "returnResolvedAt": "معالجة الإرجاع",
    "representativeFinanceJustificationAt": "رد المندوب للمالية",
    "orderStaffReadyAt": "جاهزية قسم الطلبيات",
    "marketManagerEditedAt": "تعديل مدير السوق",
    "orderStaffEditedAt": "تعديل قسم الطلبيات",
    "reportsEditedAt": "تعديل التقارير",
    "lastEditedAt": "آخر تعديل",
    "lastManualStatusChangeAt": "تعديل الحالة",
    "financeExportedAt": "تصدير المالية",
    "exportedAt": "التصدير",
    "invoicedAt": "تمت الفوترة",
    "hiddenAt": "الإخفاء",
    "lastPrintedAt": "آخر طباعة",
    "deletedAt": "الحذف",
    "updatedAt": "آخر تحديث",
    "changedAt": "آخر حركة"
});
export const FIELDS = Object.freeze(Object.keys(FIELD_LABELS));
const formatter = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Amman',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export const localTime = seconds => formatter.format(new Date(seconds * 1000));
export function parseDay(s) {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(s) || new Date(s + 'T00:00Z').toJSON()?.slice(0,10) !== s) throw Error('اختر تاريخ صحيح من 2000 إلى 2099.');
    return s;
}
export function instantOf(day, time) {
    parseDay(day);
    const wall = Date.parse(day + 'T' + time + 'Z') / 1000;
    const matches = [3, 2].map(offset=>wall-offset*3600).filter(t=>localTime(t)===day+' '+time);
    if (matches.length!==1) throw Error('الوقت غير محدد بشكل وحيد على هذا اليوم بتوقيت عمان.');
    return matches[0];
}
export const signature = data => JSON.stringify(FIELDS.map(k => data[k] == null ? null : [data[k].seconds,data[k].nanoseconds]));
export function plan(data, target) {
    parseDay(target);
    const changes={}, before=[], after=[];
    for (const k of FIELDS) {
        const v=data[k];
        if (v==null && k!=='createdAt') continue;
        if (!Number.isSafeInteger(v?.seconds) || !Number.isInteger(v?.nanoseconds) || v.nanoseconds<0 || v.nanoseconds>999999999) throw Error('إحدى الطلبيات تحتوي تاريخ غير مدعوم.');
        const sec=instantOf(target, localTime(v.seconds).slice(11));
        before.push([v.seconds,v.nanoseconds]); after.push([sec,v.nanoseconds]);
        if (sec!==v.seconds) changes[k]=after.at(-1);
    }
    const cmp=(a,b)=>Math.sign(a[0]-b[0]||a[1]-b[1]);
    for(let i=0;i<before.length;i++) for(let j=i+1;j<before.length;j++){
        if(cmp(before[i],before[j])!==cmp(after[i],after[j])) throw Error('نقل أحد الطلبات لهذا اليوم يغيّر ترتيب الحركات أو يدمج وقت حركتين.');
    }
    return changes;
}
