(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexWorkerClient=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-worker-bootstrap-v1';
 const RPC_CONTRACT='pfcc-simplex-worker-message-port-v1';
 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }
 function callable(object,key,label){
  const fn=own(object,key,label);
  if(typeof fn!=='function')throw new TypeError(label+' must be callable.');
  return fn;
 }
 function create(options){
  const settings=options||{};
  const createWorker=callable(settings,'createWorker','Dedicated Worker factory');
  const Channel=own(settings,'MessageChannel','MessageChannel constructor');
  const rpc=own(settings,'messagePortModule','MessagePort RPC module');
  const crypto=own(settings,'crypto','Web Crypto provider');
  const timeoutMs=settings.timeoutMs===undefined?20000:settings.timeoutMs;
  const shutdownTimeoutMs=settings.shutdownTimeoutMs===undefined?1500:settings.shutdownTimeoutMs;
  if(typeof Channel!=='function')throw new TypeError('MessageChannel constructor is required.');
  if(!rpc||typeof rpc.createClient!=='function')throw new TypeError('MessagePort RPC client module is required.');
  if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw new RangeError('Worker startup timeout is outside the permitted range.');
  if(!Number.isInteger(shutdownTimeoutMs)||shutdownTimeoutMs<100||shutdownTimeoutMs>10000)throw new RangeError('Worker shutdown timeout is outside the permitted range.');
  let worker=null,port=null,rpcClient=null,closed=false,starting=null,closing=null;
  async function awaitWorkerShutdown(target){
   if(!target||typeof target.addEventListener!=='function'||typeof target.removeEventListener!=='function')return false;
   const requestId='pfcc-lock-'+Date.now().toString(36);
   return new Promise(resolve=>{
    let settled=false;
    const finish=value=>{
     if(settled)return;settled=true;clearTimeout(timer);
     target.removeEventListener('message',receive);
     resolve(value);
    };
    const receive=event=>{
     const message=event&&event.data;
     if(!message||message.contract!==CONTRACT||message.requestId!==requestId)return;
     if(message.type==='locked')finish(true);
     else if(message.type==='lock-error')finish(false);
    };
    const timer=setTimeout(()=>finish(false),shutdownTimeoutMs);
    target.addEventListener('message',receive);
    try{target.postMessage({contract:CONTRACT,type:'lock',requestId});}
    catch(_){finish(false);}
   });
  }
  function closeResources(){
   if(closing)return closing;
   if(closed)return Promise.resolve(false);
   closed=true;
   closing=(async()=>{
    if(rpcClient){try{rpcClient.close();}catch(_){}rpcClient=null;}
    if(port){try{port.close();}catch(_){}port=null;}
    if(worker){
     const target=worker;
     await awaitWorkerShutdown(target);
     try{target.terminate();}catch(_){}
     worker=null;
    }
    return true;
   })();
   return closing;
  }
  async function unlock(passphrase){
   if(closed)throw new Error('Worker client is closed.');
   if(rpcClient)throw new Error('Worker vault is already unlocked.');
   if(starting)return starting;
   if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>4096)throw new TypeError('Vault passphrase must contain 12 to 4096 characters.');
   starting=(async()=>{
    worker=createWorker();
    if(!worker||typeof worker.postMessage!=='function'||typeof worker.terminate!=='function')throw new TypeError('Worker factory did not return a Dedicated Worker.');
    const channel=new Channel();
    port=channel.port1;
    if(!port||typeof port.addEventListener!=='function'||typeof port.removeEventListener!=='function'||typeof port.start!=='function')throw new TypeError('MessageChannel port1 must support event listeners.');
    const handshake=await new Promise((resolve,reject)=>{
     let settled=false;
     const finish=(error,value)=>{
      if(settled)return;settled=true;clearTimeout(timer);
      port.removeEventListener('message',receive);
      if(error)reject(error);else resolve(value);
     };
     const receive=event=>{
      const message=event&&event.data;
      if(!message||message.contract!==CONTRACT)return;
      if(message.type==='ready'&&message.rpcContract===RPC_CONTRACT){finish(null,true);return;}
      if(message.type==='error')finish(new Error(typeof message.message==='string'?message.message:'Worker unlock failed.'));
     };
     const timer=setTimeout(()=>finish(new Error('Worker startup timed out.')),timeoutMs);
     port.addEventListener('message',receive);
     port.start();
     try{worker.postMessage({contract:CONTRACT,type:'unlock',passphrase},[channel.port2]);}
     catch(error){finish(error);}
    });
    if(!handshake)throw new Error('Worker handshake failed.');
    rpcClient=rpc.createClient({port,crypto});
    return true;
   })().catch(async error=>{
    await closeResources();
    throw error;
   }).finally(()=>{starting=null;});
   return starting;
  }
  function requireClient(){
   if(closed)throw new Error('Worker client is closed.');
   if(!rpcClient)throw new Error('Unlock the worker vault before using encrypted messages.');
   return rpcClient;
  }
  function close(){
   if(starting)return starting.catch(()=>{}).then(()=>closeResources());
   return closeResources();
  }
  return Object.freeze({
   contract:'pfcc-simplex-worker-client-v1',
   unlock,
   // Keep the public RPC surface promise-based even while locked. This lets
   // callers handle the locked state with one consistent async error path.
   append:input=>Promise.resolve().then(()=>requireClient().append(input)),
   appendMany:inputs=>Promise.resolve().then(()=>requireClient().appendMany(inputs)),
   get:(conversationId,messageId)=>Promise.resolve().then(()=>requireClient().get(conversationId,messageId)),
   listConversation:(conversationId,options)=>Promise.resolve().then(()=>requireClient().listConversation(conversationId,options)),
   remove:(conversationId,messageId)=>Promise.resolve().then(()=>requireClient().remove(conversationId,messageId)),
   close,
   get state(){return closed?'closed':rpcClient?'unlocked':starting?'unlocking':'locked';}
  });
 }
 return Object.freeze({create});
});
