const DAY = 24 * 60 * 60 * 1000;
const INVALIDATED = 'dad_cache_invalidated_at';
const OLD_SUPERVISOR = 'dad_app_cache_20260625_report_logic_cache_fix1';
const OLD_SUPERVISOR_TIME = 'dad_app_cache_time_20260625_report_logic_cache_fix1';
const SCOPES = {
    directory: {
        key:'dad_app_cache_reference_directory_v1',
        legacy:[
            ['dad_login_reps_cache_v1','dad_login_reps_cache_time_v1','reps'],
            [OLD_SUPERVISOR,OLD_SUPERVISOR_TIME,'reps']
        ],
        normalize(value){
            if(!Array.isArray(value)||!value.every(r=>r&&(typeof r.id==='string'||Number.isFinite(r.id))&&typeof r.name==='string'))return null;
            return value.map(({id,name})=>({id:String(id),name}));
        }
    },
    products: {
        key:'dad_app_cache_reference_products_v1',
        legacy:[
            ['dad_order_products_cache_v1','dad_order_products_cache_time_v1','products'],
            [OLD_SUPERVISOR,OLD_SUPERVISOR_TIME,'products']
        ],
        normalize(value){return Array.isArray(value)&&value.every(p=>p&&typeof p==='object'&&!Array.isArray(p))?value:null;}
    }
};
export function createOrderingReferenceStore(storage,now=Date.now){
    const pending=new Map();
    const read=key=>{
        try{return storage.getItem(key);}catch{return null;}
    };
    const parse=key=>{
        try{return JSON.parse(read(key));}catch{return null;}
    };
    const epoch=()=>Date.parse(read(INVALIDATED)??'')||0;
    function validTime(value,checkedAt){
        return Number.isFinite(value)&&value>0&&value<=checkedAt&&checkedAt-value<DAY&&value>=epoch();
    }
    function get(config){
        const at=now(), cached=parse(config.key);
        if(cached&&validTime(cached.verifiedAt,at)){
            const clean=config.normalize(cached.value);
            if(clean!==null)return {value:clean,source:'verified-local'};
        }
        const legacy=[];
        for(const [key,timeKey,property] of config.legacy){
            const at=Number(read(timeKey)),old=parse(key);
            const clean=validTime(at,now())&&old ? config.normalize(old[property]) : null;
            if(clean?.length)legacy.push({at,value:clean,source:'existing-local'});
        }
        legacy.sort((a,b)=>b.at-a.at);
        return legacy[0]??null;
    }
    return async (name,fetchReference)=>{
        const config=SCOPES[name];
        if(!config)throw Error('Unknown ordering reference scope');
        const cached=get(config);
        if(cached)return cached;
        if(pending.has(name))return pending.get(name);
        const invalidation=epoch();
        const run=Promise.resolve().then(fetchReference).then(({value,verified})=>{
            const clean=config.normalize(value);
            if(clean===null)throw Error('Invalid ordering reference data');
            const verifiedForThisGeneration=verified===true&&invalidation===epoch();
            if(verifiedForThisGeneration){
                try{storage.setItem(config.key,JSON.stringify({value:clean,verifiedAt:now()}));}catch{/* cache is optional */}
            }
            return {value:clean,source:verifiedForThisGeneration?'server':'unverified-local'};
        }).finally(()=>pending.delete(name));
        pending.set(name,run);
        return run;
    };
}
