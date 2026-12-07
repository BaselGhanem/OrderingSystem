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
const NANOS = 1_000_000_000;
const cmpTime = (a,b)=>a.seconds-b.seconds||a.nanoseconds-b.nanoseconds;
function clockLabel(seconds,nanos){
    return localTime(seconds).slice(11)+(nanos?'.'+String(nanos).padStart(9,'0').replace(/0+$/,''):'');
}

// When clock times conflict after a same-day move, fit the original clock
// readings to a monotone sequence, a second apart for distinct movements.
// Weighted block averages minimize squared clock adjustments. Equal source
// timestamps remain tied; Firestore's rounding cannot rejoin distinct events.
function orderedClockTimes(groups, target) {
    const start=instantOf(target,'00:00:00');
    const end=instantOf(target,'23:59:59')+1;
    const max=(end-start)*NANOS-1000-(groups.length-1)*NANOS;
    if(max<0)throw Error('ما في وقت كافي لترتيب الحركات ضمن تاريخ النقل.');
    const blocks=[];
    for(let i=0;i<groups.length;i++){
        const {seconds,nanoseconds}=groups[i].desired;
        blocks.push({from:i,to:i,sum:(seconds-start-i)*NANOS+nanoseconds,count:1});
        while(blocks.length>1){
            const b=blocks.at(-1),a=blocks.at(-2);
            if(a.sum/a.count<=b.sum/b.count)break;
            blocks.splice(-2,2,{from:a.from,to:b.to,sum:a.sum+b.sum,count:a.count+b.count});
        }
    }
    const placed=[];
    for(const b of blocks){
        const fitted=Math.max(0,Math.min(max,Math.round(b.sum/b.count/1000)*1000));
        for(let i=b.from;i<=b.to;i++){
            const ticks=fitted+i*NANOS;
            placed[i]={seconds:start+Math.floor(ticks/NANOS),nanoseconds:ticks%NANOS};
        }
    }
    return placed;
}
export function previewPlan(data, target) {
    parseDay(target);
    const records=[];
    for(const field of FIELDS){
        const old=data[field];
        if(old==null&&field!=='createdAt')continue;
        if(!Number.isSafeInteger(old?.seconds)||!Number.isInteger(old?.nanoseconds)||old.nanoseconds<0||old.nanoseconds>=NANOS)throw Error('إحدى الطلبيات تحتوي تاريخ غير مدعوم.');
        const clock=localTime(old.seconds).slice(11);
        records.push({field,old,desired:{seconds:instantOf(target,clock),nanoseconds:old.nanoseconds}});
    }
    records.sort((a,b)=>cmpTime(a.old,b.old));
    const groups=[];
    for(const r of records){
        const previous=groups.at(-1);
        if(previous&&cmpTime(previous.old,r.old)===0)previous.records.push(r);
        else groups.push({old:r.old,desired:r.desired,records:[r]});
    }
    const conflict=groups.some((g,i)=>i>0&&cmpTime(groups[i-1].desired,g.desired)>=0);
    const placed=conflict?orderedClockTimes(groups,target):groups.map(g=>g.desired);
    const changes={},clockMoves=[];
    groups.forEach((group,i)=>{
        const value=placed[i];
        if(localTime(value.seconds).slice(0,10)!==target||(i&&cmpTime(placed[i-1],value)>=0))throw Error('تعذّر ترتيب الحركات كلها ضمن تاريخ النقل.');
        for(const r of group.records){
            if(cmpTime(r.old,value)!==0)changes[r.field]=[value.seconds,value.nanoseconds];
            if(cmpTime(r.desired,value)!==0)clockMoves.push({field:r.field,label:FIELD_LABELS[r.field],
                from:clockLabel(r.old.seconds,r.old.nanoseconds),to:clockLabel(value.seconds,value.nanoseconds)});
        }
    });
    return {changes,clockMoves};
}
export function plan(data,target){return previewPlan(data,target).changes;}
