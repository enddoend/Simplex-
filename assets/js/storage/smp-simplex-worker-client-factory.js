(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexWorkerClientFactory=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 function own(object,key,label){
  if(!object||(typeof object!=='object'&&typeof object!=='function'))throw new TypeError(label+' is unavailable.');
  const descriptor=Object.getOwnPropertyDescriptor(object,key);
  if(!descriptor||!Object.prototype.hasOwnProperty.call(descriptor,'value'))throw new TypeError(label+' must be an own data property.');
  return descriptor.value;
 }

 function create(options){
  const settings=options||{};
  const WorkerConstructor=own(settings,'Worker','Dedicated Worker constructor');
  const MessageChannelConstructor=own(settings,'MessageChannel','MessageChannel constructor');
  const clientModule=own(settings,'clientModule','SimpleX worker client module');
  const messagePortModule=own(settings,'messagePortModule','Worker MessagePort module');
  const crypto=own(settings,'crypto','Web Crypto provider');
  const workerUrl=own(settings,'workerUrl','Worker URL');
  const baseUrl=own(settings,'baseUrl','Page base URL');
  const secureContext=own(settings,'secureContext','Secure-context assertion');
  if(secureContext!==true)throw new Error('SimpleX worker requires a secure browser context.');
  if(typeof WorkerConstructor!=='function'||typeof MessageChannelConstructor!=='function')throw new TypeError('Native Worker and MessageChannel constructors are required.');
  if(!clientModule||typeof clientModule.create!=='function')throw new TypeError('The SimpleX worker client module is required.');
  if(!messagePortModule||typeof messagePortModule.createClient!=='function')throw new TypeError('The MessagePort RPC module is required.');
  if(!crypto||typeof crypto.randomUUID!=='function')throw new TypeError('A Web Crypto provider with randomUUID is required.');
  if(typeof workerUrl!=='string'||!workerUrl||typeof baseUrl!=='string'||!baseUrl)throw new TypeError('An explicit worker URL and page base URL are required.');

  const page=new URL(baseUrl);
  const target=new URL(workerUrl,page);
  const localHost=page.hostname==='localhost'||page.hostname==='127.0.0.1'||page.hostname==='[::1]';
  if(page.protocol!=='https:'&&!(page.protocol==='http:'&&localHost))throw new Error('SimpleX worker page must use HTTPS or loopback HTTP.');
  if(target.origin!==page.origin)throw new Error('SimpleX worker must be served from the same origin as the WordPress page.');
  if(target.username||target.password||target.hash||target.search)throw new Error('SimpleX worker URL cannot contain credentials, query parameters, or a fragment.');
  if(target.protocol!==page.protocol)throw new Error('SimpleX worker URL scheme must match the WordPress page.');

  // The factory is intentionally lazy: creating a dashboard or a locked vault
  // must not start a worker or expose a passphrase to another execution context.
  return function createWorkerClient(){
   return clientModule.create({
    createWorker:function(){
     return new WorkerConstructor(target.href,{type:'classic',name:'pfcc-simplex-vault'});
    },
    MessageChannel:MessageChannelConstructor,
    messagePortModule,
    crypto
   });
  };
 }

 return Object.freeze({create});
});
