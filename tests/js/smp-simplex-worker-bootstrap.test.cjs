'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Bootstrap=require('../../assets/js/storage/smp-simplex-worker-bootstrap.js');
function harness(){
 const calls=[];
 const scope={isSecureContext:true,addEventListener(name,fn){this.listener=fn;},removeEventListener(name,fn){if(this.listener===fn)this.listener=null;}};
 const session={close:async()=>{calls.push('session-close');}};
 const vaultStore={unlockProtocolStore:async pass=>{calls.push(['unlock',pass]);return session;},close:async()=>{calls.push('store-close');}};
 const repository={contract:'messages'};
 const runtime={messages:repository,initialize:async()=>{calls.push('runtime-initialize');},close:async()=>{calls.push('runtime-close');}};
 const runtimeModule={create:options=>{calls.push(['runtime-create',options.scope===scope,options.vaultSession===session]);return runtime;}};
 const messagePortModule={attachServer:options=>{calls.push(['attach',options.port.name,options.repository===repository]);return {close(){calls.push('server-close');}};}};
 const port={name:'rpc',closed:false,postMessage(message){calls.push(['port-message',message.type,message.rpcContract]);},close(){this.closed=true;calls.push('port-close');}};
 const controller=Bootstrap.create({scope,vaultStore,runtimeModule,runtimeOptions:{sqlite3:{}},messagePortModule});
 return {calls,scope,port,controller};
}
test('does not create a runtime or unlock the vault before explicit unlock',()=>{
 const h=harness();
 assert.equal(h.controller.state,'locked');
 assert.equal(h.calls.length,0);
});
test('unlocks inside the worker before attaching the narrow RPC server',async()=>{
 const h=harness();
 await h.scope.listener({data:{contract:'pfcc-simplex-worker-bootstrap-v1',type:'unlock',passphrase:'correct horse battery staple'},ports:[h.port]});
 assert.equal(h.controller.state,'unlocked');
 assert.deepEqual(h.calls.filter(x=>typeof x==='string'||(Array.isArray(x)&&x[0]!=='port-message')).map(x=>Array.isArray(x)?x[0]:x),['unlock','runtime-create','runtime-initialize','attach']);
 assert.deepEqual(h.calls.find(x=>Array.isArray(x)&&x[0]==='runtime-create'),['runtime-create',true,true]);
 assert.ok(h.calls.some(x=>Array.isArray(x)&&x[0]==='port-message'&&x[1]==='ready'));
});
test('lock tears down RPC, runtime, session and IndexedDB store',async()=>{
 const h=harness();
 await h.scope.listener({data:{contract:'pfcc-simplex-worker-bootstrap-v1',type:'unlock',passphrase:'correct horse battery staple'},ports:[h.port]});
 const replyPort={postMessage(message){h.calls.push(['shutdown-ack',message.type]);},close(){h.calls.push('shutdown-reply-close');}};
 await h.scope.listener({data:{contract:'pfcc-simplex-worker-bootstrap-v1',type:'lock'},ports:[replyPort]});
 assert.ok(h.calls.some(x=>Array.isArray(x)&&x[0]==='shutdown-ack'&&x[1]==='locked'));
 assert.equal(h.controller.state,'closed');
 assert.ok(h.calls.includes('server-close'));
 assert.ok(h.calls.includes('runtime-close'));
 assert.ok(h.calls.includes('session-close'));
 assert.ok(h.calls.includes('store-close'));
 assert.equal(h.port.closed,true);
});
test('rejects non-dedicated and insecure worker scopes',()=>{
 assert.throws(()=>Bootstrap.create({scope:{document:{},isSecureContext:true},vaultStore:{},runtimeModule:{},runtimeOptions:{},messagePortModule:{}}),/dedicated worker/);
 assert.throws(()=>Bootstrap.create({scope:{isSecureContext:false,addEventListener(){},removeEventListener(){}},vaultStore:{},runtimeModule:{},runtimeOptions:{},messagePortModule:{}}),/secure context/);
});


test('accepts native-style inherited isSecureContext getter on WorkerGlobalScope',()=>{
 const prototype=Object.create(Object.prototype,{
  isSecureContext:{get(){return true;},configurable:true}
 });
 const scope=Object.create(prototype);
 scope.addEventListener=function(){};
 scope.removeEventListener=function(){};
 const controller=Bootstrap.create({
  scope,
  vaultStore:{unlockProtocolStore:async()=>({}),close:async()=>{}},
  runtimeModule:{create:()=>({initialize:async()=>{},close:async()=>{},messages:{}})},
  runtimeOptions:{},
  messagePortModule:{attachServer:()=>({close(){}})}
 });
 assert.equal(controller.state,'locked');
});
