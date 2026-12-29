import { createHash } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
type Embed=(input:string[])=>Promise<number[][]>;
function valid(v:number[]|undefined):v is number[]{
  return Array.isArray(v) && v.length>0 && v.length<=4096 && v.every(Number.isFinite) && v.some(n=>n!==0);
}

// No searchable text, filenames or queries on disk. Keys are derived only
// from candidates already authorized in the current request.
export async function indexedVectors(query:string, texts:string[], model:string, embed:Embed,
  scope?:string, directory=process.env.KNOWLEDGE_INDEX_DIR, mode:"search"|"inspect"|"rebuild"="search") {
  if(mode!=="search" && (!scope || !directory || !isAbsolute(directory))) throw new Error("未启用持久索引");
  if(!scope || !directory || !isAbsolute(directory)) return embed([query,...texts]);
  const unique=new Map<string,string>();
  const keys=texts.map(t=>{
    const previous=unique.get(t);
    if(previous) return previous;
    const key=digest(JSON.stringify(["v1",scope,model,t]));
    unique.set(t,key);
    return key;
  });
  const vectors=new Map<string,number[]>();
  let db:DatabaseSync|undefined;
  try {
    try {
      mkdirSync(directory,{recursive:true,mode:0o700});
      const path=join(directory,"vectors.sqlite");
      db=new DatabaseSync(path);
      chmodSync(path,0o600);
      db.exec("CREATE TABLE IF NOT EXISTS vectors (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS vectors_age ON vectors(updated)");
      const cutoff=Date.now()-7*86400000;
      db.prepare("DELETE FROM vectors WHERE updated < ?").run(cutoff);
      const get=db.prepare("SELECT value FROM vectors WHERE key=?");
      for(const key of unique.values()){
        const data=get.get(key)?.value;
        if(data instanceof Uint8Array && data.byteLength<=32768 && data.byteLength%8===0){
          const vector=Array.from(new Float64Array(Uint8Array.from(data).buffer));
          if(valid(vector)) vectors.set(key,vector);
        }
      }
    } catch (error) {
      if(mode!=="search") throw error;
      return embed([query,...texts]);
    }
    if(mode==="inspect") return keys.flatMap(k=>vectors.has(k)?[vectors.get(k)!]:[]);
    if(mode==="rebuild") vectors.clear();
    const missing=new Map<string,string>();
    for(const [text,key] of unique) if(!vectors.has(key)) missing.set(key,text);
    const values=await embed([query,...missing.values()]);
    if(values.length!==missing.size+1 || !values.every(v=>valid(v)&&v.length===values[0].length))
      throw new Error("向量无效");
    if([...vectors.values()].some(v=>v.length!==values[0].length)){
      // Refill the changed model immediately, deduplicating repeated chunks.
      vectors.clear();
      missing.clear();
      for(const [text,key] of unique) missing.set(key,text);
      const refreshed=await embed([...missing.values()]);
      if(refreshed.length!==missing.size || !refreshed.every(v=>valid(v)&&v.length===values[0].length))
        throw new Error("向量维度不一致");
      values.splice(1,values.length-1,...refreshed);
    }
    let i=1;
    for(const key of missing.keys()) vectors.set(key,values[i++]);
    if(missing.size) {
      try {
        db.exec("BEGIN IMMEDIATE");
        const put=db.prepare("INSERT OR REPLACE INTO vectors VALUES(?,?,?)");
        for(const key of missing.keys()) put.run(key,new Uint8Array(Float64Array.from(vectors.get(key)!).buffer),Date.now());
        db.exec("DELETE FROM vectors WHERE rowid IN (SELECT rowid FROM vectors ORDER BY updated DESC,rowid DESC LIMIT -1 OFFSET 4096)");
        db.exec("COMMIT");
      } catch (error) { if(db.isTransaction) db.exec("ROLLBACK"); if(mode==="rebuild") throw error; }
    }
    return [values[0],...keys.map(k=>vectors.get(k)!)];
  } finally { db?.close(); }
}
