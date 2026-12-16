'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Repository=require('../../assets/js/storage/smp-encrypted-message-repository.js');
function setup(){
 const records=new Map();
 const store={
  async putMany(rows){const staged=rows.map(row=>({id:row.id,value:structuredClone(row.value)}));staged.forEach(row=>records.set(row.id,row.value));},
  async getMany(ids){return ids.map(id=>({id,value:records.has(id)?structuredClone(records.get(id)):null}));},
  async list(){return Array.from(records.keys(),id=>({id,updatedAt:'2026-12-16T00:00:00.000Z'}));},
  async deleteMany(ids){ids.forEach(id=>records.delete(id));}
 };
 let uuid=0;
 const crypto={randomUUID:()=> 'generated_'+(++uuid)};
 return {repo:Repository.create({sessionStore:store,crypto}),records};
}
test('appends and reads an encrypted-vault message record',async()=>{
 const h=setup();
 const saved=await h.repo.append({conversationId:'creator_1',direction:'outbound',createdAt:'2026-12-16T10:00:00.000Z',payload:{ciphertext:new Uint8Array([1,2,3])}});
 const restored=await h.repo.get('creator_1',saved.messageId);
 assert.equal(restored.direction,'outbound');
 assert.deepEqual(restored.payload.ciphertext,new Uint8Array([1,2,3]));
 assert.equal(h.records.size,1);
});
test('generates IDs, batches atomically through vault batch API and rejects duplicate IDs',async()=>{
 const h=setup();
 const rows=await h.repo.appendMany([
  {conversationId:'c1',messageId:'m1',direction:'inbound',createdAt:'2026-12-16T10:00:00.000Z',payload:{body:'a'}},
  {conversationId:'c1',direction:'inbound',createdAt:'2026-12-16T10:01:00.000Z',payload:{body:'b'}}
 ]);
 assert.equal(rows.length,2);
 await assert.rejects(h.repo.appendMany([
  {conversationId:'c1',messageId:'same',direction:'system',createdAt:'2026-12-16T10:00:00.000Z',payload:{}},
  {conversationId:'c1',messageId:'same',direction:'system',createdAt:'2026-12-16T10:00:00.000Z',payload:{}}
 ]),/duplicate/);
 assert.equal(h.records.size,2);
});
test('lists a conversation in chronological order and supports a before cursor',async()=>{
 const h=setup();
 await h.repo.appendMany([
  {conversationId:'c1',messageId:'m2',direction:'inbound',createdAt:'2026-12-16T10:02:00.000Z',payload:{n:2}},
  {conversationId:'c2',messageId:'x1',direction:'inbound',createdAt:'2026-12-16T10:01:00.000Z',payload:{n:9}},
  {conversationId:'c1',messageId:'m1',direction:'outbound',createdAt:'2026-12-16T10:01:00.000Z',payload:{n:1}}
 ]);
 const page=await h.repo.listConversation('c1',{limit:10});
 assert.deepEqual(page.map(x=>x.messageId),['m1','m2']);
 const older=await h.repo.listConversation('c1',{before:'2026-12-16T10:02:00.000Z'});
 assert.deepEqual(older.map(x=>x.messageId),['m1']);
});
test('removes records, validates identifiers and rejects operations after close',async()=>{
 const h=setup();
 await h.repo.append({conversationId:'c1',messageId:'m1',direction:'system',createdAt:'2026-12-16T10:00:00.000Z',payload:{}});
 assert.equal(await h.repo.remove('c1','m1'),true);
 assert.equal(await h.repo.get('c1','m1'),null);
 await assert.rejects(h.repo.append({conversationId:'../x',direction:'system',createdAt:'2026-12-16T10:00:00.000Z',payload:{}}),/Conversation identity/);
 await h.repo.close();
 await assert.rejects(h.repo.get('c1','m1'),/closed/);
});
