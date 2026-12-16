(function(root,factory){
'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.PFCCSimplexSqliteWalConnection=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const CONTRACT='pfcc-sqlite-wal-shm-connection-v1';
const RC=Object.freeze({OK:0,MISUSE:21,IOERR:10});
function create(options){
 const o=options||{},scope=o.scope||(typeof globalThis!=='undefined'?globalThis:null);
 if(scope&&scope.document)throw new Error('SQLite WAL connection adapter requires a dedicated worker.');
 const regions=o.regions,locks=o.locks;
 if(!regions||typeof regions.open!=='function'||!locks||typeof locks.open!=='function')throw new TypeError('WAL region and lock managers are required.');
 let closed=false;const connections=new Map();let next=1;
 function active(){if(closed)throw new Error('WAL connection adapter is closed.');}
 function open(databaseId){
  active();if(typeof databaseId!=='string'||!databaseId)throw new TypeError('Database identifier is required.');
  const regionHandle=regions.open(databaseId);
  let lockHandle;
  try{lockHandle=locks.open(databaseId);}catch(error){regionHandle.xClose();throw error;}
  const record={id:next++,databaseId,regionHandle,lockHandle,closed:false,facade:null};
  const h=Object.freeze({
   id:record.id,databaseId,
   xShmMap(index,size,extend){return invoke(record,()=>regionHandle.xShmMap(index,size,extend),null);},
   xShmUnmap(deleteFlag){return invoke(record,()=>regionHandle.xShmUnmap(deleteFlag),RC.MISUSE);},
   xShmLock(offset,count,flags){return invoke(record,()=>lockHandle.xShmLock(offset,count,flags),RC.MISUSE);},
   xShmBarrier(){return invoke(record,()=>lockHandle.xShmBarrier(),RC.MISUSE);},
   xClose(){return closeConnection(record);},
   isClosed(){return record.closed;}
  });
  record.facade=h;connections.set(record.id,record);return h;
 }
 function invoke(record,fn,fallback){if(closed||record.closed)return fallback;try{return fn();}catch(_){return fallback;}}
 function closeConnection(record){
  if(record.closed)return RC.OK;
  if(closed)return RC.MISUSE;
  let result=RC.OK;
  try{const r=record.lockHandle.xClose();if(r!==RC.OK)result=RC.IOERR;}catch(_){result=RC.IOERR;}
  try{const r=record.regionHandle.xClose();if(r!==RC.OK)result=RC.IOERR;}catch(_){result=RC.IOERR;}
  record.closed=true;connections.delete(record.id);return result;
 }
 function close(){if(closed)return;for(const record of Array.from(connections.values()))closeConnection(record);closed=true;}
 return Object.freeze({contract:CONTRACT,open,close,stats:()=>Object.freeze({connections:connections.size,closed}),isClosed:()=>closed});
}
return Object.freeze({create,contract:CONTRACT,resultCodes:RC});
});