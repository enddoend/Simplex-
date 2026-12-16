(function(root,factory){
'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.PFCCSimplexSqliteWalRegions=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const CONTRACT='pfcc-sqlite-wal-shm-regions-v1';
const R=Object.freeze({OK:0,MISUSE:21,IOERR_SHMSIZE:4874});
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
function create(options){
 const o=options||{},scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
 if(scope&&scope.document)throw new Error('WAL shared-memory regions require a dedicated worker.');
 const maxHandles=o.maxHandles===undefined?32:o.maxHandles,maxRegions=o.maxRegions===undefined?8:o.maxRegions,maxBytes=o.maxBytes===undefined?16*1024*1024:o.maxBytes;
 for(const [v,min,max] of [[maxHandles,1,128],[maxRegions,1,64],[maxBytes,4096,256*1024*1024]])if(!Number.isSafeInteger(v)||v<min||v>max)throw new TypeError('Invalid WAL shared-memory resource limit.');
 const databases=new Map(),handles=new Map();let next=1,closed=false;
 function active(){if(closed)throw new Error('WAL region manager is closed.');}
 function db(id){let d=databases.get(id);if(!d){d={regions:new Map(),bytes:0};databases.set(id,d);}return d;}
 function validHandle(h){active();const r=h&&handles.get(h.id);if(!r||r.closed||r.facade!==h)throw new Error('Invalid WAL region handle.');return r;}
 function open(id){active();if(typeof id!=='string'||!ID.test(id))throw new TypeError('Invalid database identifier.');if(handles.size>=maxHandles)throw new Error('WAL region handle limit reached.');
  const r={id:next++,databaseId:id,mapped:new Map(),closed:false,facade:null};
  const h=Object.freeze({id:r.id,databaseId:id,xShmMap(iRegion,size,extend){return map(r,iRegion,size,extend);},xShmUnmap(deleteFlag){return unmap(r,deleteFlag);},xClose(){return closeHandle(r);},isClosed(){return r.closed;}});
  r.facade=h;handles.set(r.id,r);return h;
 }
 function map(r,index,size,extend){
  active();if(r.closed||!Number.isInteger(index)||index<0||index>=maxRegions||!Number.isSafeInteger(size)||size<1||size>maxBytes||typeof extend!=='boolean')return null;
  const existing=r.mapped.get(index);if(existing){return existing.size===size?existing.bytes:null;}
  const d=db(r.databaseId);let region=d.regions.get(index);
  if(!region){if(!extend)return null;if(d.regions.size>=maxRegions||d.bytes+size>maxBytes)return null;region={size,bytes:new Uint8Array(size),owners:new Set(),deletePending:false};d.regions.set(index,region);d.bytes+=size;}
  if(region.size!==size||region.deletePending)return null;
  region.owners.add(r.id);r.mapped.set(index,region);return region.bytes;
 }
 function unmap(r,deleteFlag){
  active();if(r.closed||typeof deleteFlag!=='boolean')return R.MISUSE;
  const d=databases.get(r.databaseId);
  for(const [index,region] of r.mapped){region.owners.delete(r.id);if(deleteFlag)region.deletePending=true;
   if(region.deletePending&&region.owners.size===0){d.regions.delete(index);d.bytes-=region.size;}
  }
  r.mapped.clear();if(d&&d.regions.size===0)databases.delete(r.databaseId);return R.OK;
 }
 function closeHandle(r){if(r.closed)return R.OK;unmap(r,false);r.closed=true;handles.delete(r.id);return R.OK;}
 function close(){if(closed)return;for(const r of handles.values()){unmap(r,false);r.closed=true;}handles.clear();databases.clear();closed=true;}
 return Object.freeze({contract:CONTRACT,open,close,stats(){let regions=0,bytes=0;for(const d of databases.values()){regions+=d.regions.size;bytes+=d.bytes;}return Object.freeze({handles:handles.size,databases:databases.size,regions,bytes,closed});},isClosed:()=>closed});
}
return Object.freeze({create,contract:CONTRACT,resultCodes:R});
});