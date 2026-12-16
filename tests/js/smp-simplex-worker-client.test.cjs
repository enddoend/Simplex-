'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Client=require('../../assets/js/storage/smp-simplex-worker-client.js');
class FakePort{
 constructor(){this.listeners=new Set();this.closed=false;this.onmessage=null;}
 addEventListener(name,fn){if(name==='message')this.listeners.add(fn);}
 removeEventListener(name,fn){this.listeners.delete(fn);}
 start(){}
 postMessage(message){if(this.peer&&!this.peer.closed)for(const fn of this.peer.listeners)fn({data:message});}
 close(){this.closed=true;}
}
class FakeChannel{
 constructor(){this.port1=new FakePort();this.port2=new FakePort();this.port1.peer=this.port2;this.port2.peer=this.port1;}
}
function harness(){
 const calls=[];
 let worker;
 const rpcClient={append:async x=>x,appendMany:async x=>x,get:async(a,b)=>[a,b],listConversation:async(a,b)=>[a,b],remove:async(a,b)=>[a,b],close(){calls.push('rpc-close');}};
 const rpc={createClient:({port,crypto})=>{calls.push(['rpc-create',!!port,crypto===webcrypto]);return rpcClient;}};
 const webcrypto={};
 const client=Client.create({createWorker:()=>worker={postMessage(message,transfers){
  calls.push(['worker-message',message.type,message.passphrase||null,transfers.length]);
  if(message.type==='unlock')transfers[0].postMessage({contract:'pfcc-simplex-worker-bootstrap-v1',type:'ready',rpcContract:'pfcc-simplex-worker-message-port-v1'});
  if(message.type==='lock')transfers[0].postMessage({contract:'pfcc-simplex-worker-bootstrap-v1',type:'locked'});
 },terminate(){calls.push('worker-terminate');}},MessageChannel:FakeChannel,messagePortModule:rpc,crypto:webcrypto,timeoutMs:1000});
 return {client,calls,get worker(){return worker;}};
}
test('requires unlock before encrypted message operations',async()=>{
 const h=harness();
 assert.equal(h.client.state,'locked');
 await assert.rejects(h.client.get('c','m'),/Unlock/);
});
test('performs worker handshake before exposing repository operations',async()=>{
 const h=harness();
 await h.client.unlock('correct horse battery staple');
 assert.equal(h.client.state,'unlocked');
 assert.deepEqual(await h.client.get('conversation-1','message-1'),['conversation-1','message-1']);
 assert.deepEqual(h.calls[0],['worker-message','unlock','correct horse battery staple',1]);
 assert.ok(h.calls.some(x=>Array.isArray(x)&&x[0]==='rpc-create'));
 await h.client.close();
 assert.equal(h.client.state,'closed');
 assert.ok(h.calls.includes('rpc-close'));
 assert.ok(h.calls.includes('worker-terminate'));
});
test('rejects short passphrases without creating a worker',async()=>{
 const h=harness();
 await assert.rejects(h.client.unlock('short'),/12 to 4096/);
 assert.equal(h.calls.length,0);
});
test('does not allow a second unlock after successful startup',async()=>{
 const h=harness();
 await h.client.unlock('correct horse battery staple');
 await assert.rejects(h.client.unlock('correct horse battery staple'),/already unlocked/);
 await h.client.close();
});
