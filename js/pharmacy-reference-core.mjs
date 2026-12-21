// A complete, server-verified pharmacy directory is shared by all pages on this
// origin. Firestore already owns the document storage; localStorage holds only
// completeness/version metadata, not a second copy of the directory.
export function createPharmacyReferenceCache({
    storage, local, server, readRevision, now=Date.now,
    token=()=>crypto.randomUUID(), lock=action=>action(),
    maxAgeMs=7*86400000, fallbackAgeMs=86400000, revisionMs=120000
}){
    const markerKey='dad_pharmacy_reference_v1', revisionKey=markerKey+':revision', epochKey=markerKey+':epoch';
    const fallback=new Map(), verified=new WeakSet();
    let pending=null, forced=null;
    function read(key){
        try{return storage.getItem(key);}catch{return fallback.get(key)??null;}
    }
    function write(key,value){
        fallback.set(key,value);
        try{storage.setItem(key,value);}catch{}
    }
    function remove(key){
        fallback.delete(key);
        try{storage.removeItem(key);}catch{}
    }
    function json(key){try{return JSON.parse(read(key));}catch{return null;}}
    const epoch=()=>read(epochKey)??'initial';
    const fresh=(at,ttl)=>Number.isFinite(at)&&now()>=at&&now()-at<ttl;
    const signature=snapshot=>{
        // Count alone cannot detect a same-size but different cached result.
        let hash=2166136261;
        for(const id of snapshot.docs.map(row=>row.id).sort()){
            for(let i=0;i<id.length;i++)hash=Math.imul(hash^id.charCodeAt(i),16777619);
            hash=Math.imul(hash^255,16777619);
        }
        return snapshot.size+':'+(hash>>>0);
    };
    function invalidate(){
        write(epochKey,token());
        remove(markerKey);
        remove(revisionKey);
    }
    async function revision(generation,force){
        const prev=json(revisionKey);
        if(!force&&prev?.epoch===generation&&fresh(prev.at,revisionMs))return prev.rev;
        let rev=null;
        try{rev=await readRevision();}catch{}
        if(epoch()===generation)write(revisionKey,JSON.stringify({epoch:generation,at:now(),rev}));
        return rev;
    }
    async function load(force){
        const generation=epoch();
        const rev=await revision(generation,force);
        if(epoch()!==generation)return load(force);
        const meta=json(markerKey);
        const acceptable=meta?.epoch===generation&&(
            rev!==null
                ? meta.rev===rev&&fresh(meta.at,maxAgeMs)
                : fresh(meta.at,fallbackAgeMs)
        );
        if(!force&&acceptable){
            try{
                const snap=await local();
                if(epoch()!==generation)return load(force);
                if(!snap.metadata?.hasPendingWrites&&signature(snap)===meta.signature){
                    verified.add(snap);
                    return snap;
                }
            }catch{}
        }
        const snap=await server();
        if(epoch()!==generation)return load(force);
        if(snap.metadata?.fromCache===false&&!snap.metadata.hasPendingWrites){
            write(markerKey,JSON.stringify({epoch:generation,at:now(),rev,signature:signature(snap)}));
            verified.add(snap);
        }
        return snap;
    }
    function get({force=false}={}){
        if(forced)return forced;
        if(!force&&pending)return pending;
        if(force){
            const previous=pending;
            forced=Promise.resolve(previous).catch(()=>{}).then(()=>lock(()=>load(true))).finally(()=>{forced=null;});
            return forced;
        }
        pending=Promise.resolve().then(()=>lock(()=>load(false))).finally(()=>{pending=null;});
        return pending;
    }
    return {get,invalidate,isVerified:snapshot=>verified.has(snapshot)};
}
