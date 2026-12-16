'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const manifestPath = path.join(
  __dirname,
  '../../assets/js/protocol/simplex-agent-v7-events.json'
);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

test('pins the official SimpleX Agent event API and wire versions separately', () => {
  assert.equal(manifest.contract, 'simplex-agent-event-api');
  assert.equal(manifest.agentApiVersion, 7);
  assert.equal(manifest.smpAgentProtocolVersion, 8);
  assert.equal(manifest.upstreamCommit, '30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2');
  assert.equal(manifest.upstreamModule, 'src/Simplex/Messaging/Agent/Protocol.hs');
  assert.equal(manifest.eventType, 'AEvent');
  assert.equal(manifest.envelopeType, 'ATransmission');
  assert.equal(manifest.envelopeSignature, '(ACorrId, AEntityId, AEvt)');
});

test('records the complete upstream AEvent GADT constructor set', () => {
  const events = manifest.events;
  assert.equal(Object.keys(events).length, 48);
  const allowedEntities = new Set(['connection', 'none', 'receive-file', 'send-file']);
  for (const [name, event] of Object.entries(events)) {
    assert.match(name, /^[A-Z][A-Z0-9_]*$/);
    assert.ok(allowedEntities.has(event.entity), name);
    assert.equal(typeof event.signature, 'string', name);
    assert.ok(event.signature.length > 0, name);
    assert.match(event.signature, /AEvent A(EConn|ENone|ERcvFile|ESndFile)$/);
  }
});

test('retains the typed message, receipt, ratchet and error event payloads', () => {
  assert.equal(eventsSignature('MSG'), 'MsgMeta -> MsgFlags -> MsgBody -> AEvent AEConn');
  assert.equal(eventsSignature('SENT'), 'AgentMsgId -> Maybe SMPServer -> AEvent AEConn');
  assert.equal(eventsSignature('RCVD'), 'MsgMeta -> NonEmpty MsgReceipt -> AEvent AEConn');
  assert.equal(eventsSignature('RSYNC'), 'RatchetSyncState -> Maybe AgentCryptoError -> ConnectionStats -> AEvent AEConn');
  assert.equal(eventsSignature('ERR'), 'AgentErrorType -> AEvent AEConn');
  assert.equal(eventsSignature('DELD'), 'AEvent AEConn');
});

test('does not present Haskell event types as a JSON bridge encoding', () => {
  assert.match(manifest.note, /not a JSON encodings|not a JSON/i);
});

function eventsSignature(name) {
  return manifest.events[name].signature;
}
