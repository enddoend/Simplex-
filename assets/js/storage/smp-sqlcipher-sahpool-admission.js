(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherSahPoolAdmission=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-sahpool-admission-v1';
 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(object,key);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 // Browser Web Crypto capabilities are specified as native prototype
 // accessors (Crypto.subtle), not own data properties. Resolve this one
 // platform capability through its descriptor without accepting arbitrary
 // application-supplied getters.
 function platformValue(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(Object.prototype.hasOwnProperty.call(descriptor,'value'))return descriptor.value;
    // Never invoke an accessor installed directly on the supplied object.
    // Native Web APIs expose Crypto.subtle on the platform prototype.
    if(current===object||typeof descriptor.get!=='function')throw new TypeError(label+' is unavailable.');
    return descriptor.get.call(object);
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is unavailable.');
 }
 function method(object,key,label){
  let current=object;
  while(current){
   const d=Object.getOwnPropertyDescriptor(current,key);
   if(d){
    if(!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be a data method.');
    if(typeof d.value!=='function')throw new TypeError(label+' must be callable.');
    return d.value;
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is required.');
 }
 function optionalOwn(options,key){
  try{return own(options,key,key+' capability');}catch(_){return undefined;}
 }
 function inspect(options){
  const o=options||{};
  const scope=own(o,'scope','Dedicated worker scope');
  if(!scope||(typeof scope!=='object'&&typeof scope!=='function'))throw new TypeError('Dedicated worker scope must be an object.');
  const failures=[];
  if('document' in scope)failures.push('dedicated-worker-only');
  if(optionalOwn(o,'secureContext')!==true)failures.push('secure-context-required');
  const cryptoProvider=optionalOwn(o,'crypto');
  try{const subtle=platformValue(cryptoProvider,'subtle','Web Crypto subtle API');method(subtle,'digest','Web Crypto SHA-256 digest');}
  catch(_){failures.push('web-crypto-unavailable');}
  const storage=optionalOwn(o,'storage');
  try{method(storage,'getDirectory','OPFS getDirectory');}
  catch(_){failures.push('opfs-unavailable');}
  const fileHandleCtor=optionalOwn(o,'FileSystemFileHandle');
  try{const prototype=own(fileHandleCtor,'prototype','FileSystemFileHandle prototype');method(prototype,'createSyncAccessHandle','OPFS SyncAccessHandle API');}
  catch(_){failures.push('opfs-sync-access-handle-unavailable');}
  const lockProvider=optionalOwn(o,'lockProvider');
  try{method(lockProvider,'acquire','Web Locks lifetime lease API');}
  catch(_){failures.push('web-locks-lifetime-lease-unavailable');}
  const sqlite3=optionalOwn(o,'sqlite3');
  try{const installer=own(sqlite3,'installOpfsSAHPoolVfs','SQLCipher SAH Pool installer');if(typeof installer!=='function')throw new TypeError('Installer is not callable.');}
  catch(_){failures.push('sqlcipher-sahpool-installer-unavailable');}
  const unique=Object.freeze(Array.from(new Set(failures)));
  return Object.freeze({
   contract:CONTRACT,admitted:unique.length===0,failures:unique,
   requirements:Object.freeze({dedicatedWorker:true,secureContext:true,webCrypto:true,opfs:true,syncAccessHandles:true,webLocksLifetimeLease:true,sqlcipherSahPoolInstaller:true}),
   assurance:'capability-presence-only-not-runtime-or-cryptographic-verification',productionReady:false
  });
 }
 return Object.freeze({contract:CONTRACT,inspect});
});
