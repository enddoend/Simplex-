(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.PFCCSimplexEncryptedMessageRepository=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONTRACT='pfcc-simplex-encrypted-message-repository-v1';
 const PREFIX='simplex/messages/';
 const CONVERSATION=/^[a-zA-Z0-9_-]{1,96}$/;
 const MESSAGE=/^[a-zA-Z0-9_-]{1,96}$/;
 const DIRECTIONS=new Set(['inbound','outbound','system']);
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
 function validConversation(value){
  if(typeof value!=='string'||!CONVERSATION.test(value))throw new TypeError('Conversation identity is invalid.');
  return value;
 }
 function validMessage(value){
  if(typeof value!=='string'||!MESSAGE.test(value))throw new TypeError('Message identity is invalid.');
  return value;
 }
 function create(options){
  const o=options||{};
  const sessionStore=own(o,'sessionStore','Unlocked encrypted vault session');
  const putMany=method(sessionStore,'putMany','Encrypted vault batch write');
  const getMany=method(sessionStore,'getMany','Encrypted vault batch read');
  const list=method(sessionStore,'list','Encrypted vault record listing');
  const deleteMany=method(sessionStore,'deleteMany','Encrypted vault batch delete');
  const crypto=own(o,'crypto','Web Crypto provider');
  const randomUUID=method(crypto,'randomUUID','Cryptographic UUID generator');
  let closed=false;
  function assertOpen(){if(closed)throw new Error('Encrypted message repository is closed.');}
  function recordId(conversationId,messageId){
   return PREFIX+validConversation(conversationId)+'/'+validMessage(messageId);
  }
  function normalizeMessage(input){
   const m=input||{};
   const conversationId=validConversation(own(m,'conversationId','Conversation identity'));
   const direction=own(m,'direction','Message direction');
   if(!DIRECTIONS.has(direction))throw new TypeError('Message direction is invalid.');
   const payload=own(m,'payload','Encrypted message payload');
   if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new TypeError('Message payload must be a structured object.');
   const createdAt=own(m,'createdAt','Message timestamp');
   if(typeof createdAt!=='string'||!Number.isFinite(Date.parse(createdAt)))throw new TypeError('Message timestamp must be an ISO-compatible date string.');
   const messageId=m.messageId===undefined?randomUUID.call(crypto):validMessage(m.messageId);
   return Object.freeze({
    id:recordId(conversationId,messageId),
    value:Object.freeze({schema:1,conversationId,messageId,direction,createdAt,payload})
   });
  }
  async function append(input){
   assertOpen();
   const normalized=normalizeMessage(input);
   await putMany.call(sessionStore,[normalized]);
   assertOpen();
   return Object.freeze({conversationId:normalized.value.conversationId,messageId:normalized.value.messageId,createdAt:normalized.value.createdAt});
  }
  async function appendMany(inputs){
   assertOpen();
   if(!Array.isArray(inputs)||inputs.length<1||inputs.length>250)throw new TypeError('Message batch must contain between 1 and 250 messages.');
   const normalized=inputs.map(normalizeMessage);
   const seen=new Set();
   normalized.forEach(item=>{if(seen.has(item.id))throw new TypeError('Message batch contains duplicate message identities.');seen.add(item.id);});
   await putMany.call(sessionStore,normalized);
   assertOpen();
   return normalized.map(item=>Object.freeze({conversationId:item.value.conversationId,messageId:item.value.messageId,createdAt:item.value.createdAt}));
  }
  async function get(conversationId,messageId){
   assertOpen();
   const id=recordId(conversationId,messageId);
   const rows=await getMany.call(sessionStore,[id]);
   assertOpen();
   const row=rows[0];
   if(!row||row.value===null)return null;
   if(!row.value||row.value.schema!==1||row.value.conversationId!==conversationId||row.value.messageId!==messageId)throw new Error('Encrypted message record failed its identity/schema check.');
   return row.value;
  }
  async function listConversation(conversationId,options){
   assertOpen();
   const conversation=validConversation(conversationId);
   const settings=options||{};
   const limit=settings.limit===undefined?100:settings.limit;
   if(!Number.isInteger(limit)||limit<1||limit>250)throw new TypeError('Message page limit must be between 1 and 250.');
   const before=settings.before===undefined?null:settings.before;
   if(before!==null&&(typeof before!=='string'||!Number.isFinite(Date.parse(before))))throw new TypeError('Message cursor must be an ISO-compatible date string.');
   const rows=await list.call(sessionStore);
   assertOpen();
   const ids=rows.filter(row=>typeof row.id==='string'&&row.id.startsWith(PREFIX+conversation+'/')).sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt)));
   const records=await getMany.call(sessionStore,ids.map(row=>row.id));
   assertOpen();
   const messages=records.filter(row=>row&&row.value&&row.value.schema===1&&row.value.conversationId===conversation&&(!before||row.value.createdAt<before)).map(row=>row.value);
   messages.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.messageId.localeCompare(b.messageId));
   return Object.freeze(messages.slice(Math.max(0,messages.length-limit)).map(message=>Object.freeze(message)));
  }
  async function remove(conversationId,messageId){
   assertOpen();
   await deleteMany.call(sessionStore,[recordId(conversationId,messageId)]);
   assertOpen();
   return true;
  }
  async function close(){if(closed)return false;closed=true;return true;}
  return Object.freeze({contract:CONTRACT,append,appendMany,get,listConversation,remove,close,get state(){return closed?'closed':'ready';}});
 }
 return Object.freeze({contract:CONTRACT,create});
});
