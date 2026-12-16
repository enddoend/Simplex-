'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Rpc=require('../../assets/js/storage/smp-worker-message-port.js');
function pair(){
 const a={listeners:new Set(),postMessage(data){queueMicrotask(()=>b.listeners.forEach(fn=>fn({data:structuredClone(data)})));},addEventListener(n,fn){if(n==='message')this.listeners.add(fn);},removeEventListener(n,fn){if(n==='message')this.listeners.delete(fn);},start(){},close(){this.closed=true;}};
 const b={listeners:new Set(),postMessage(data){queueMicrotask(()=>a.listeners.forEach(fn=>fn({data:structuredClone(data)})));},addEventListener(n,fn){if(n==='message')this.listeners.add(fn);},removeEventListener(n,fn){if(n==='message')this.listeners.delete(fn);},start(){},close(){this.closed=true;}};
 let seq=0;return {a,b,crypto:{randomUUID:()=> 'request_'+(++seq)}};
}
function setup(){
 const p=pair(),calls=[];
 const repository={
  append:async value=>(calls.push(['append',value]),{messageId:'m1'}),
  appendMany:async values=>(calls.push(['appendMany',values]),values.length),
  get:async(c,m)=>({conversationId:c,messageId:m}),
  listConversation:async(c,o)=>[{conversationId:c,limit:o.limit||100}],
  remove:async(c,m)=>(calls.push(['remove',c,m]),true)
 };
 const server=Rpc.attachServer({port:p.b,repository});
 const client=Rpc.createClient({port:p.a,crypto:p.crypto,timeoutMs:2000});
 return {client,server,calls,p};
}
test('routes allowlisted message operations through the encrypted repository',async()=>{
 const h=setup();
 assert.deepEqual(await h.client.append({conversationId:'creator1',payload:{ciphertext:'opaque'}}),{messageId:'m1'});
 assert.deepEqual(await h.client.get('creator1','m1'),{conversationId:'creator1',messageId:'m1'});
 assert.deepEqual(await h.client.listConversation('creator1',{limit:5}),[{conversationId:'creator1',limit:5}]);
 assert.equal(await h.client.remove('creator1','m1'),true);
 assert.equal(h.calls.length,2);
 h.client.close();h.server.close();
});
test('client exposes only the narrow API and rejects requests after close',async()=>{
 const h=setup();
 assert.equal(typeof h.client.withDatabaseKey,'undefined');
 h.client.close();
 await assert.rejects(h.client.get('c','m'),/closed/);
 h.server.close();
});
test('server rejects unknown methods and duplicate request IDs',async()=>{
 const p=pair(),server=Rpc.attachServer({port:p.b,repository:{append:async()=>1}});
 const responses=[];p.a.addEventListener('message',event=>responses.push(event.data));
 const request={contract:Rpc.contract,type:'request',id:'request_replay_1',method:'append',args:{}};
 p.a.postMessage(request);await new Promise(resolve=>setImmediate(resolve));
 p.a.postMessage(request);await new Promise(resolve=>setImmediate(resolve));
 p.a.postMessage({contract:Rpc.contract,type:'request',id:'request_unknown_2',method:'dropDatabase',args:{}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(responses.length,3);
 assert.equal(responses[0].ok,true);
 assert.equal(responses[1].ok,false);
 assert.equal(responses[2].ok,false);
 server.close();
});
test('does not expose key derivation or arbitrary repository methods',()=>{
 const p=pair(),server=Rpc.attachServer({port:p.b,repository:{append:async()=>1}});
 const client=Rpc.createClient({port:p.a,crypto:p.crypto});
 assert.equal('withDatabaseKey' in client,false);
 assert.equal('vaultSession' in client,false);
 client.close();server.close();
});
