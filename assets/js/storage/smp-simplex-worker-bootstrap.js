(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexWorkerBootstrap=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-worker-bootstrap-v1';
 const RPC_CONTRACT='pfcc-simplex-worker-message-port-v1';
 function data(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 // isSecureContext is a native WorkerGlobalScope accessor in browsers.
 // Keep injected dependencies strict while allowing that platform getter.
 function platformValue(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  let current=object;
  while(current){
   const descriptor=Object.getOwnPropertyDescriptor(current,key);
   if(descriptor){
    if(Object.prototype.hasOwnProperty.call(descriptor,'value'))return descriptor.value;
    if(typeof descriptor.get!=='function')throw new TypeError(label+' is unavailable.');
    return descriptor.get.call(object);
   }
   current=Object.getPrototypeOf(current);
  }
  throw new TypeError(label+' is unavailable.');
 }
 function callable(object,key,label){
  const fn=data(object,key,label);
  if(typeof fn!=='function')throw new TypeError(label+' must be callable.');
  return fn;
 }
 function create(options){
  const settings=options||{};
  const scope=data(settings,'scope','Dedicated worker scope');
  if(!scope||typeof scope!=='object'||'document' in scope)throw new Error('Vault bootstrap requires a dedicated worker.');
  if(platformValue(scope,'isSecureContext','Worker secure-context state')!==true)throw new Error('Vault bootstrap requires a secure context.');
  const vaultStore=data(settings,'vaultStore','Worker-local VaultStore');
  const runtimeModule=data(settings,'runtimeModule','SQLCipher worker runtime module');
  const runtimeOptions=data(settings,'runtimeOptions','Worker-local runtime dependencies');
  const messagePortModule=data(settings,'messagePortModule','Worker MessagePort module');
  const add=callable(scope,'addEventListener','Worker message listener');
  const remove=callable(scope,'removeEventListener','Worker message listener removal');
  const unlock=callable(vaultStore,'unlockProtocolStore','Vault unlock operation');
  const closeStore=callable(vaultStore,'close','Vault store shutdown');
  const createRuntime=callable(runtimeModule,'create','SQLCipher runtime factory');
  const attachServer=callable(messagePortModule,'attachServer','MessagePort server factory');
  let state='locked',session=null,runtime=null,server=null,unlockPromise=null,closePromise=null;
  let controlPort=null;
  function send(port,type,extra){
   if(!port||typeof port.postMessage!=='function')return;
   port.postMessage(Object.assign({contract:CONTRACT,type},extra||{}));
  }
  async function shutdown(){
   if(state==='closed')return true;
   state='closing';
   if(server){try{server.close();}catch(_){}server=null;}
   if(runtime){try{await runtime.close();}catch(error){state='failed';throw error;}runtime=null;}
   if(session){try{await session.close();}catch(error){state='failed';throw error;}session=null;}
   await closeStore.call(vaultStore);
   if(controlPort){try{controlPort.close();}catch(_){}controlPort=null;}
   state='closed';
   return true;
  }
  async function onMessage(event){
   const message=event&&event.data;
   if(!message||message.contract!==CONTRACT)return;
   if(message.type==='lock'){
    const replyPort=event.ports&&event.ports[0];
    try{
     if(unlockPromise){try{await unlockPromise;}catch(_){}}
     await shutdown();
     send(replyPort,'locked');
    }catch(_){send(replyPort,'lock-error');}
    finally{if(replyPort&&typeof replyPort.close==='function'){try{replyPort.close();}catch(_){}}}
    return;
   }
   if(message.type!=='unlock')return;
   if(state!=='locked'||unlockPromise){send(event.ports&&event.ports[0],'error',{message:'Worker is not in the locked state.'});return;}
   const port=event.ports&&event.ports[0];
   if(!port||typeof port.postMessage!=='function'||typeof port.close!=='function'){
    send(null,'error',{message:'A dedicated RPC MessagePort is required.'});return;
   }
   controlPort=port;
   let passphrase=message.passphrase;
   try{message.passphrase=null;}catch(_){}
   if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>4096){
    passphrase=null;send(port,'error',{message:'Vault passphrase is invalid.'});try{port.close();}catch(_){}controlPort=null;return;
   }
   state='unlocking';
   unlockPromise=(async()=>{
    try{
     session=await unlock.call(vaultStore,passphrase);
     passphrase=null;
     if(state!=='unlocking')throw new Error('Worker was closed during vault unlock.');
     const runtimeConfig=Object.assign({},runtimeOptions,{scope,secureContext:true,vaultSession:session});
     runtime=createRuntime.call(runtimeModule,runtimeConfig);
     await callable(runtime,'initialize','SQLCipher runtime initialization').call(runtime);
     server=attachServer.call(messagePortModule,{port,repository:data(runtime,'messages','Encrypted message repository')});
     state='unlocked';
     send(port,'ready',{rpcContract:RPC_CONTRACT});
     return true;
    }catch(error){
     passphrase=null;
     if(server){try{server.close();}catch(_){}server=null;}
     if(runtime){try{await runtime.close();}catch(_){}runtime=null;}
     if(session){try{await session.close();}catch(_){}session=null;}
     state='failed';
     send(port,'error',{message:'Vault unlock or worker initialization failed.'});
     try{port.close();}catch(_){}
     controlPort=null;
     throw error;
    }finally{unlockPromise=null;}
   })();
   try{await unlockPromise;}catch(_){}
  }
  add.call(scope,'message',onMessage);
  function close(){
   if(closePromise)return closePromise;
   remove.call(scope,'message',onMessage);
   closePromise=(async()=>{
    if(unlockPromise){try{await unlockPromise;}catch(_){}}
    await shutdown();
    return true;
   })();
   return closePromise;
  }
  return Object.freeze({contract:CONTRACT,close,get state(){return state;}});
 }
 return Object.freeze({contract:CONTRACT,create});
});
