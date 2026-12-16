(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexWebLocksLeaseProvider=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-web-locks-lifetime-lease-v1';
 const DEFAULT_RESOURCE='simplex-sqlcipher-opfs-sahpool-v1';
 function method(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(!Object.prototype.hasOwnProperty.call(descriptor,'value')||typeof descriptor.value!=='function')throw new TypeError(label+' must be a data method.');
    return descriptor.value;
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is required.');
 }
 function create(options){
  const o=options||{};
  const locks=o.locks;
  const resource=o.resource===undefined?DEFAULT_RESOURCE:o.resource;
  if(typeof resource!=='string'||!/^[a-z0-9][a-z0-9._:-]{2,127}$/.test(resource))throw new TypeError('Web Locks resource name is invalid.');
  const request=method(locks,'request','Web Locks request API');
  let disposed=false;
  const active=new Set();
  async function acquire(){
   if(disposed)throw new Error('Web Locks lease provider is closed.');
   let resolveLease,rejectLease,resolveRelease;
   let acquired=false,released=false,settled=false;
   const releaseSignal=new Promise(resolve=>{resolveRelease=resolve;});
   const leasePromise=new Promise((resolve,reject)=>{resolveLease=resolve;rejectLease=reject;});
   const requestPromise=Promise.resolve().then(()=>request.call(locks,resource,{mode:'exclusive'},async lock=>{
    if(!lock){
     if(!settled){settled=true;rejectLease(new Error('Web Locks did not grant the exclusive lease.'));}
     return;
    }
    acquired=true;
    const lease=Object.freeze({
     resource,
     release(){
      if(released)return false;
      released=true;
      resolveRelease();
      active.delete(lease);
      return true;
     },
     get released(){return released;}
    });
    active.add(lease);
    if(!settled){settled=true;resolveLease(lease);}
    await releaseSignal;
   }));
   requestPromise.catch(error=>{
    if(!settled){settled=true;rejectLease(new Error('Web Locks lease request failed.'));}
    else if(acquired&&!released){active.forEach(lease=>{if(lease.resource===resource)active.delete(lease);});}
   });
   return leasePromise;
  }
  async function close(){
   if(disposed)return false;
   disposed=true;
   for(const lease of Array.from(active))lease.release();
   return true;
  }
  return Object.freeze({contract:CONTRACT,resource,acquire,close,get activeCount(){return active.size;},get disposed(){return disposed;}});
 }
 return Object.freeze({contract:CONTRACT,create});
});
