'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const manifestPath = path.join(
  __dirname,
  '../../assets/js/protocol/simplex-agent-api-v7-signatures.json'
);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const expected = {
  createConnection: {
    argumentCount: 10,
    signature: 'ConnectionModeI c => AgentClient -> NetworkRequestMode -> UserId -> Bool -> Bool -> SConnectionMode c -> Maybe (UserConnLinkData c) -> Maybe CRClientData -> CR.InitialKeys -> UseRatchetKeys -> SubscriptionMode -> AE (ConnId, CreatedConnLink c)'
  },
  joinConnection: {
    argumentCount: 8,
    signature: 'AgentClient -> NetworkRequestMode -> UserId -> ConnId -> Bool -> ConnectionRequestUri c -> ConnInfo -> PQSupport -> SubscriptionMode -> AE SndQueueSecured'
  },
  allowConnection: {
    argumentCount: 3,
    signature: 'AgentClient -> ConnId -> ConfirmationId -> ConnInfo -> AE ()'
  },
  sendMessage: {
    argumentCount: 4,
    signature: 'AgentClient -> ConnId -> PQEncryption -> MsgFlags -> MsgBody -> AE (AgentMsgId, PQEncryption)'
  },
  ackMessage: {
    argumentCount: 3,
    signature: 'AgentClient -> ConnId -> AgentMsgId -> Maybe MsgReceiptInfo -> AE ()'
  },
  subscribeConnection: {
    argumentCount: 1,
    signature: 'AgentClient -> ConnId -> AE ()'
  },
  synchronizeRatchet: {
    argumentCount: 3,
    signature: 'AgentClient -> ConnId -> PQSupport -> Bool -> AE ConnectionStats'
  },
  suspendConnection: {
    argumentCount: 2,
    signature: 'AgentClient -> NetworkRequestMode -> ConnId -> AE ()'
  },
  deleteConnection: {
    argumentCount: 2,
    signature: 'AgentClient -> NetworkRequestMode -> ConnId -> AE ()'
  }
};

test('pins the documented SimpleX Agent API and SMP wire protocol versions', () => {
  assert.equal(manifest.contract, 'simplex-agent-client-api');
  assert.equal(manifest.agentApiVersion, 7);
  assert.equal(manifest.smpAgentProtocolVersion, 8);
  assert.equal(manifest.upstreamCommit, '30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2');
  assert.equal(manifest.upstreamModule, 'src/Simplex/Messaging/Agent.hs');
});

test('contains the exact typed signatures for all nine supported Agent operations', () => {
  assert.deepEqual(Object.keys(manifest.operations).sort(), Object.keys(expected).sort());
  for (const [operation, contract] of Object.entries(expected)) {
    assert.deepEqual(manifest.operations[operation], contract, operation);
    const afterAgentClient = contract.signature.split('AgentClient -> ')[1];
    assert.ok(afterAgentClient, operation + ' must carry the upstream AgentClient handle');
    assert.equal((afterAgentClient.match(/ -> /g) || []).length, contract.argumentCount, operation);
  }
});

test('does not misrepresent the provenance manifest as a bridge wire codec', () => {
  assert.match(manifest.note, /not a JSON wire codec/i);
});
