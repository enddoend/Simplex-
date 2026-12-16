(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexSqlCipherWasmfsOpfsMount=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-sqlcipher-wasmfs-opfs-mount-v1';
 function ownData(object,key,label,required){
  if(!object||(typeof object!=='object'&&typeof object!=='function')){
   if(required)throw new TypeError(label+' is unavailable.');
   return undefined;
  }
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor){
   if(required)throw new TypeError(label+' is required.');
   return undefined;
  }
  if(!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function methodFromPrototype(object,key,label){
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be a data method.');
    if(typeof descriptor.value!=='function')throw new TypeError(label+' must be callable.');
    return descriptor.value;
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is required.');
 }
 function create(options){
  const o=options||{};
  const scope=ownData(o,'scope','Worker scope',false)||(typeof globalThis!=='undefined'?globalThis:null);
  if(!scope||('document' in scope))throw new Error('SQLCipher WASMFS OPFS must be initialized inside a dedicated worker.');
  const storage=ownData(o,'storage','Storage API',true);
  const getDirectory=methodFromPrototype(storage,'getDirectory','OPFS getDirectory API');
  const moduleObject=ownData(o,'module','Emscripten module',true);
  const mount=ownData(moduleObject,'_pfcc_sqlcipher_opfs_mount','WASMFS OPFS mount export',true);
  if(typeof mount!=='function')throw new TypeError('WASMFS OPFS mount export must be callable.');
  let state='unmounted';
  let result=null;
  function mountOpfs(){
   if(state==='mounted')return result;
   if(state!=='unmounted')throw new Error('WASMFS OPFS mount is already in progress or has failed.');
   state='mounting';
   let code;
   try{code=mount.call(moduleObject);}
   catch(error){state='failed';throw new Error('WASMFS OPFS mount failed: '+String(error&&error.message||error));}
   if(!Number.isInteger(code)||code!==0){
    state='failed';
    throw new Error('WASMFS OPFS mount returned a non-zero result.');
   }
   state='mounted';
   result=Object.freeze({status:'mounted',mountPath:'/pfcc-simplex'});
   return result;
  }
  return Object.freeze({
   contract:CONTRACT,
   mount:mountOpfs,
   getStatus:function(){return state;}
  });
 }
 return Object.freeze({contract:CONTRACT,create});
});
