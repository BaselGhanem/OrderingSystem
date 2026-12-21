export function createSettingsLocalCache({storage,scope,now=Date.now,readVersions,publishVersions,onChange=()=>{},newVersion=()=>crypto.randomUUID(),versionMs=120000,maxAgeMs=3600000,fallbackAgeMs=300000}) {
    const entries=new Map(), pending=new Map(), generations=new Map(), dirty=new Set();
    let versions=null,lastCheck=-Infinity,versionRequest=null;
    const storageKey=key=>'dad_settings_local_v1:'+scope+':'+key;
    const versionOf=(group,map)=>map?.[group]??'initial';
    function stored(key){
        try{const value=JSON.parse(storage.getItem(storageKey(key))||'null');return value?.at>0&&typeof value.rev==='string'?value:null;}catch{return null;}
    }
    function saveMeta(key,meta){try{storage.setItem(storageKey(key),JSON.stringify(meta));}catch{}}
    function forgetMeta(key){try{storage.removeItem(storageKey(key));}catch{}}
    async function check({force=false}={}){
        if(versionRequest)return versionRequest;
        if(!force&&now()-lastCheck<versionMs)return versions;
        versionRequest=(async()=>{
            try{
                const current=await readVersions();
                const old=versions;
                versions={};
                for(const [k,v] of Object.entries(current??{}))if(typeof v==='string'&&v.length<110)versions[k]=v;
                if(old){
                    const changed=[...new Set([...Object.keys(old),...Object.keys(versions)])].filter(key=>versionOf(key,old)!==versionOf(key,versions)&&!dirty.has(key));
                    if(changed.length)onChange(changed);
                }
            } catch {versions=null;} finally{lastCheck=now();}
            return versions;
        })().finally(()=>{versionRequest=null;});
        return versionRequest;
    }
    const ageOk=(m,rev)=>m&&m.verifiedRevision!==false&&m.rev===rev&&now()>=m.at&&now()-m.at<maxAgeMs;
    async function read({key,group=key,local,server,size,force=false}){
        const epoch=generations.get(group)??0;
        const jobKey=key+':'+epoch+':'+force;
        if(pending.has(jobKey))return pending.get(jobKey);
        if(!force&&pending.has(`${key}:${epoch}:true`))return pending.get(`${key}:${epoch}:true`);
        const job=(async()=>{
            const map=await check();
            const rev=versionOf(group,map);
            const usable=!dirty.has(group);
            const remembered=entries.get(key);
            const persisted=stored(key);
            // A revision probe can fail while collection reads still succeed. Reuse only a
            // recent complete server result from this generation; never reuse pre-write data.
            const freshForFallback=remembered?.meta?.epoch===epoch&&now()>=remembered.meta.at&&now()-remembered.meta.at<Math.min(fallbackAgeMs,maxAgeMs);
            if(!force&&(!map||!usable)&&freshForFallback)return remembered.value;
            if(!force&&!map&&usable&&persisted&&now()>=persisted.at&&now()-persisted.at<Math.min(fallbackAgeMs,maxAgeMs)){
                try{const found=await local();if(size(found)===persisted.size){entries.set(key,{value:found,meta:{...persisted,epoch},group});return found;}}catch{}
            }
            if(!force&&map&&usable){
                if(ageOk(remembered?.meta,rev))return remembered.value;
                if(ageOk(persisted,rev)){
                    try{
                        const found=await local();
                        if(size(found)===persisted.size){
                            entries.set(key,{value:found,meta:persisted,group});
                            return found;
                        }
                    } catch {}
                }
            }
            try{
                const value=await server();
                if((generations.get(group)??0)===epoch){
                    const meta={rev,at:now(),size:size(value),epoch,verifiedRevision:Boolean(map&&usable)};
                    entries.set(key,{value,meta,group});
                    if(usable)saveMeta(key,meta);
                }
                return value;
            }catch(error){
                // Only known complete local query results are usable offline.
                if(!force&&usable){
                    if(remembered)return remembered.value;
                    if(persisted){
                        try{const found=await local();if(size(found)===persisted.size)return found;}catch{}
                    }
                }
                throw error;
            }
        })().finally(()=>pending.delete(jobKey));
        pending.set(jobKey,job);
        return job;
    }
    function invalidate(groups){
        for(const group of groups){
            dirty.add(group);
            generations.set(group,(generations.get(group)??0)+1);
            forgetMeta(group);
            for(const [key,entry] of entries)if(entry.group===group){entries.delete(key);forgetMeta(key);}
        }
    }
    async function announce(groups){
        const revs=Object.fromEntries(groups.map(group=>[group,newVersion()]));
        const epochs=Object.fromEntries(groups.map(group=>[group,generations.get(group)]));
        try{
            await publishVersions(revs);
            if(versions)Object.assign(versions,revs);
            for(const group of groups)if(epochs[group]===generations.get(group))dirty.delete(group);
        }catch{ /* next opening uses fresh reads in this tab, with a bounded cache lifetime elsewhere */ }
    }
    return {read,check,invalidate,announce};
}
