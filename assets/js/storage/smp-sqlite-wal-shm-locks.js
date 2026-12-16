(function (root, factory) {
'use strict';
const api=factory();
if(typeof module==='object'&&module.exports) module.exports=api;
if(root) root.PFCCSimplexSqliteWalShmLocks=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const CONTRACT='pfcc-sqlite-wal-shm-locks-v1';
const F=Object.freeze({UNLOCK:1,LOCK:2,SHARED:4,EXCLUSIVE:8,NLOCK:8});
const R=Object.freeze({OK:0,BUSY:5,IOERR_SHMLOCK:5130,MISUSE:21});
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
function create(options){
 const o=options||{}, scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
 if(scope&&scope.document) throw new Error('WAL shared-memory locks require a dedicated worker.');
 const max=o.maxHandles===undefined?64:o.maxHandles;
 if(!Number.isInteger(max)||max<1||max>256) throw new TypeError('Invalid WAL lock handle limit.');
 const dbs=new Map(),handles=new Map();let next=1,closed=false;
 function active(){if(closed)throw new Error('WAL lock coordinator is closed.');}
 function db(id){let s=dbs.get(id);if(!s){s=Array.from({length:F.NLOCK},()=>({readers:new Set(),writer:null}));dbs.set(id,s);}return s;}
 function cleanup(id,s){if(s.every(x=>!x.readers.size&&x.writer===null))dbs.delete(id);}
 function get(h){active();const r=h&&handles.get(h.id);if(!r||r.closed||r.facade!==h)throw new Error('Invalid WAL lock handle.');return r;}
 function open(id){
  active();if(typeof id!=='string'||!ID.test(id))throw new TypeError('Invalid WAL database identifier.');
  if(handles.size>=max)throw new Error('WAL lock handle limit reached.');
  const r={id:next++,databaseId:id,closed:false,facade:null};
  const h=Object.freeze({id:r.id,databaseId:id,
   xShmLock(offset,count,flags){return lock(r,offset,count,flags);},
   xShmBarrier(){get(h);return R.OK;},
   xClose(){return closeHandle(r);},isClosed(){return r.closed;}});
  r.facade=h;handles.set(r.id,r);return h;
 }
 function lock(r,offset,count,flags){
  active();
  if(r.closed||!Number.isInteger(offset)||!Number.isInteger(count)||offset<0||count<1||offset+count>F.NLOCK||!Number.isInteger(flags))return R.MISUSE;
  const op=flags&(F.LOCK|F.UNLOCK),mode=flags&(F.SHARED|F.EXCLUSIVE);
  if((op!==F.LOCK&&op!==F.UNLOCK)||(mode!==F.SHARED&&mode!==F.EXCLUSIVE)||(flags&~15)!==0)return R.MISUSE;
  const slots=db(r.databaseId).slice(offset,offset+count);
  if(op===F.LOCK){
   for(const s of slots){
    if(mode===F.SHARED){if(s.writer!==null&&s.writer!==r.id)return R.BUSY;}
    else if((s.writer!==null&&s.writer!==r.id)||Array.from(s.readers).some(x=>x!==r.id))return R.BUSY;
   }
   for(const s of slots){if(mode===F.SHARED)s.readers.add(r.id);else{s.readers.delete(r.id);s.writer=r.id;}}
  }else{
   const all=dbs.get(r.databaseId);
   for(let i=offset;i<offset+count;i++){const s=all[i];s.readers.delete(r.id);if(s.writer===r.id)s.writer=null;}
   cleanup(r.databaseId,all);
  }
  return R.OK;
 }
 function release(r){const s=dbs.get(r.databaseId);if(s){for(const x of s){x.readers.delete(r.id);if(x.writer===r.id)x.writer=null;}cleanup(r.databaseId,s);}}
 function closeHandle(r){if(r.closed)return R.OK;active();release(r);r.closed=true;handles.delete(r.id);return R.OK;}
 function close(){if(closed)return;for(const r of handles.values()){release(r);r.closed=true;}handles.clear();dbs.clear();closed=true;}
 return Object.freeze({contract:CONTRACT,open,close,stats:()=>Object.freeze({handles:handles.size,databases:dbs.size,closed}),isClosed:()=>closed});
}
return Object.freeze({create,contract:CONTRACT,flags:F,resultCodes:R});
});