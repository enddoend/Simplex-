(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexWorkerMessagePort=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-worker-message-port-v1';
 const METHODS=new Set(['append','appendMany','get','listConversation','remove']);
 const MAX_PENDING=128,MAX_TIMEOUT=60000;
 function own(o,k,label){
  if(!o||(typeof o!=='object'&&typeof o!=='function'))throw new TypeError(label+' is unavailable.');
  const d=Object.getOwnPropertyDescriptor(o,k);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value'))throw new TypeError(label+' must be an own data property.');
  return d.value;
 }
 function method(o,k,label){
  let p=o;
  while(p){
   const d=Object.getOwnPropertyDescriptor(p,k);
   if(d){
    if(!Object.prototype.hasOwnProperty.call(d,'value')||typeof d.value!=='function')throw new TypeError(label+' must be a data method.');
    return d.value;
   }
   p=Object.getPrototypeOf(p);
  }
  throw new TypeError(label+' is required.');
 }
 function validatePort(port){
  if(!port||typeof port!=='object')throw new TypeError('A MessagePort is required.');
  if(typeof port.postMessage!=='function'||typeof port.close!=='function')throw new TypeError('MessagePort methods are required.');
  return port;
 }
 function validateRequest(message){
  if(!message||typeof message!=='object'||Array.isArray(message))throw new TypeError('Worker request must be an object.');
  if(message.contract!==CONTRACT||message.type!=='request')throw new TypeError('Worker request contract is invalid.');
  if(typeof message.id!=='string'||!/^[a-zA-Z0-9_-]{8,128}$/.test(message.id))throw new TypeError('Worker request ID is invalid.');
  if(!METHODS.has(message.method))throw new TypeError('Worker operation is not permitted.');
  return message;
 }
 function createClient(options){
  const o=options||{},port=validatePort(own(o,'port','Worker MessagePort'));
  const crypto=own(o,'crypto','Web Crypto provider');
  const randomUUID=method(crypto,'randomUUID','Cryptographic request ID generator');
  const timeoutMs=o.timeoutMs===undefined?15000:o.timeoutMs;
  if(!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>MAX_TIMEOUT)throw new RangeError('Worker request timeout is outside the permitted range.');
  const pending=new Map();let closed=false;
  function rejectAll(error){pending.forEach(entry=>{clearTimeout(entry.timer);entry.reject(error);});pending.clear();}
  function receive(event){
   const message=event&&event.data;
   if(!message||message.contract!==CONTRACT||message.type!=='response'||typeof message.id!=='string')return;
   const entry=pending.get(message.id);if(!entry)return;
   pending.delete(message.id);clearTimeout(entry.timer);
   if(message.ok===true)entry.resolve(message.value);
   else entry.reject(new Error(typeof message.error==='string'?message.error:'Worker operation failed.'));
  }
  if(typeof port.addEventListener==='function'){port.addEventListener('message',receive);if(typeof port.start==='function')port.start();}
  else port.onmessage=receive;
  function request(name,args){
   if(closed)return Promise.reject(new Error('Worker message client is closed.'));
   if(!METHODS.has(name))return Promise.reject(new TypeError('Worker operation is not permitted.'));
   if(pending.size>=MAX_PENDING)return Promise.reject(new Error('Too many pending worker requests.'));
   const id=randomUUID.call(crypto);
   if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{8,128}$/.test(id)||pending.has(id))return Promise.reject(new Error('Cryptographic request ID is invalid or duplicated.'));
   return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Worker request timed out.'));},timeoutMs);
    pending.set(id,{resolve,reject,timer});
    try{port.postMessage({contract:CONTRACT,type:'request',id,method:name,args});}
    catch(error){clearTimeout(timer);pending.delete(id);reject(error);}
   });
  }
  function close(){
   if(closed)return false;closed=true;
   if(typeof port.removeEventListener==='function')port.removeEventListener('message',receive);
   else if(port.onmessage===receive)port.onmessage=null;
   rejectAll(new Error('Worker message client is closed.'));
   port.close();return true;
  }
  const client={contract:CONTRACT,append:input=>request('append',input),appendMany:inputs=>request('appendMany',inputs),
   get:(conversationId,messageId)=>request('get',{conversationId,messageId}),
   listConversation:(conversationId,options)=>request('listConversation',{conversationId,options:options||{}}),
   remove:(conversationId,messageId)=>request('remove',{conversationId,messageId}),close};
  return Object.freeze(client);
 }
 function attachServer(options){
  const o=options||{},port=validatePort(own(o,'port','Worker MessagePort'));
  const repository=own(o,'repository','Worker-local encrypted message repository');
  const methods={
   append:input=>method(repository,'append','Message append').call(repository,input),
   appendMany:inputs=>method(repository,'appendMany','Message batch append').call(repository,inputs),
   get:input=>method(repository,'get','Message read').call(repository,own(input,'conversationId','Conversation identity'),own(input,'messageId','Message identity')),
   listConversation:input=>method(repository,'listConversation','Conversation listing').call(repository,own(input,'conversationId','Conversation identity'),own(input,'options','Conversation page options')),
   remove:input=>method(repository,'remove','Message delete').call(repository,own(input,'conversationId','Conversation identity'),own(input,'messageId','Message identity'))
  };
  const seen=new Set();let closed=false,chain=Promise.resolve();
  async function dispatch(event){
   const message=validateRequest(event&&event.data);
   if(seen.has(message.id))throw new Error('Worker request replay was rejected.');
   if(seen.size>=4096)throw new Error('Worker request limit reached; establish a fresh channel.');
   seen.add(message.id);
   const result=await methods[message.method](message.args);
   if(!closed)port.postMessage({contract:CONTRACT,type:'response',id:message.id,ok:true,value:result});
  }
  function receive(event){
   if(closed)return;
   chain=chain.then(()=>dispatch(event)).catch(error=>{
    const message=event&&event.data;
    if(!closed&&message&&typeof message.id==='string'){
     try{port.postMessage({contract:CONTRACT,type:'response',id:message.id,ok:false,error:String(error&&error.message||'Worker operation failed.').slice(0,240)});}catch(_ignored){}
    }
   });
  }
  if(typeof port.addEventListener==='function'){port.addEventListener('message',receive);if(typeof port.start==='function')port.start();}
  else port.onmessage=receive;
  return Object.freeze({contract:CONTRACT,close(){
   if(closed)return false;closed=true;
   if(typeof port.removeEventListener==='function')port.removeEventListener('message',receive);
   else if(port.onmessage===receive)port.onmessage=null;
   port.close();return true;
  }});
 }
 return Object.freeze({contract:CONTRACT,createClient,attachServer});
});
