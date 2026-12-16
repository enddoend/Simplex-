(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueController = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function copyBytes(value, label, min, max) {
    let bytes;
    if (value instanceof Uint8Array) bytes = value;
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
    else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else throw new TypeError(label + ' must be binary data.');
    if (bytes.byteLength < min || bytes.byteLength > max) {
      throw new RangeError(label + ' has an invalid byte length.');
    }
    return bytes.slice();
  }

  function create(options) {
    const settings = options || {};
    const runtime = settings.runtime;
    const lifecycleApi = settings.lifecycleApi;
    const responseParser = settings.responseParser;
    const commandBuilder = settings.commandBuilder;
    const parseIds = settings.parseIds;
    const authorizeContact = settings.authorizeContact;
    const bindQueueToContact = settings.bindQueueToContact;
    const buildCreateCommand = settings.buildCreateCommand;
    const authorization = settings.authorization === undefined
      ? new Uint8Array(0) : copyBytes(settings.authorization, 'SMP authorization', 0, 255);
    const entityId = settings.entityId === undefined
      ? new Uint8Array(0) : copyBytes(settings.entityId, 'SMP entity ID', 0, 255);

    if (!runtime || typeof runtime.sendRequest !== 'function') throw new TypeError('An authenticated SMP connection runtime is required.');
    if (!lifecycleApi || typeof lifecycleApi.QueueLifecycle !== 'function') throw new TypeError('The SMP queue lifecycle API is required.');
    if (!responseParser || typeof responseParser.parse !== 'function') throw new TypeError('The SMP router response parser is required.');
    if (!commandBuilder || typeof commandBuilder.subscribe !== 'function') throw new TypeError('The SMP command builder is required.');
    if (typeof authorizeContact !== 'function') throw new TypeError('A server-authoritative contact membership authorization callback is required.');
    if (typeof bindQueueToContact !== 'function') throw new TypeError('An encrypted queue-to-contact binding callback is required.');
    if (typeof buildCreateCommand !== 'function' || typeof parseIds !== 'function') {
      throw new TypeError('Protocol-reviewed CREATE command and IDS payload parser functions are required.');
    }

    const lifecycle = new lifecycleApi.QueueLifecycle({ onChange: settings.onState });
    let queueId = null;
    let serverDhKey = null;
    let operation = null;
    let boundContactId = null;

    function requireContactId(value) {
      if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(value)) {
        throw new TypeError('A valid local contact ID is required for SMP queue operations.');
      }
      return value;
    }

    async function assertContactAccess(contactId) {
      const decision = await authorizeContact(contactId);
      if (decision !== true && !(decision && decision.allowed === true)) {
        throw new Error('SMP queue operation is blocked: contact membership is not authorized.');
      }
    }

    async function request(command, expectedType, extraFields, contactId) {
      await assertContactAccess(contactId);
      const pending = runtime.sendRequest(command, Object.assign({
        authorization: authorization.slice(),
        entityId: entityId.slice()
      }, extraFields || {}));
      const envelope = await pending.promise;
      const response = responseParser.parse(envelope.command, settings.errorParser);
      if (response.category !== 'response' || response.type !== expectedType) {
        throw new Error('Unexpected SMP response; expected ' + expectedType + '.');
      }
      return response;
    }

    async function createQueue(context) {
      const contactId = requireContactId(context && context.contactId);
      if (boundContactId && boundContactId !== contactId) throw new Error('This queue controller is already bound to another contact.');
      await assertContactAccess(contactId);
      if (operation) throw new Error('An SMP queue operation is already in progress.');
      operation = 'create';
      try {
        lifecycle.startCreate();
        const command = copyBytes(await buildCreateCommand(context || {}), 'SMP CREATE command', 1, 255);
        lifecycle.awaitIds();
        const response = await request(command, 'IDS', null, contactId);
        const ids = await parseIds(response.payload, context || {});
        if (!ids || typeof ids !== 'object') throw new TypeError('IDS parser did not return queue metadata.');
        await bindQueueToContact(copyBytes(ids.queueId, 'SMP queue ID', 16, 24), contactId);
        const accepted = lifecycle.acceptIds({ queueId: ids.queueId, serverDhKey: ids.serverDhKey });
        queueId = accepted.queueId;
        boundContactId = contactId;
        serverDhKey = accepted.serverDhKey;
        return Object.freeze({
          state: accepted.state,
          queueId: accepted.queueId,
          serverDhKey: accepted.serverDhKey
        });
      } catch (error) {
        if (lifecycle.snapshot().state === 'creating' || lifecycle.snapshot().state === 'awaiting_ids') {
          try { lifecycle.fail('CREATE_FAILED'); } catch (ignored) { /* preserve original error */ }
        }
        throw error;
      } finally {
        operation = null;
      }
    }

    async function subscribe(context) {
      const snapshot = lifecycle.snapshot();
      if (snapshot.state !== 'queue_created' || !queueId) {
        throw new Error('An SMP queue must be created before subscribing.');
      }
      const contactId = requireContactId(context && context.contactId !== undefined ? context.contactId : boundContactId);
      if (!boundContactId || contactId !== boundContactId) throw new Error('SMP SUB contact does not match the queue owner.');
      await assertContactAccess(contactId);
      if (operation) throw new Error('An SMP queue operation is already in progress.');
      operation = 'subscribe';
      try {
        lifecycle.beginSubscribe();
        const command = copyBytes(await commandBuilder.subscribe(context || {}), 'SMP SUB command', 1, 255);
        await request(command, 'SOK', { entityId: queueId.slice() }, contactId);
        const active = lifecycle.markSubscribed();
        return Object.freeze({ state: active.state, queueId: active.queueId });
      } catch (error) {
        if (lifecycle.snapshot().state === 'subscribing') {
          try { lifecycle.fail('SUBSCRIBE_FAILED'); } catch (ignored) { /* preserve original error */ }
        }
        throw error;
      } finally {
        operation = null;
      }
    }

    function getSnapshot() { return lifecycle.snapshot(); }

    return Object.freeze({
      createQueue,
      subscribe,
      getSnapshot,
      get queueId() { return queueId ? queueId.slice() : null; },
      get serverDhKey() { return serverDhKey ? serverDhKey.slice() : null; }
    });
  }

  return Object.freeze({ create });
});
