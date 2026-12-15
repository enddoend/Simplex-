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
    const buildCreateCommand = settings.buildCreateCommand;
    const authorization = settings.authorization === undefined
      ? new Uint8Array(0) : copyBytes(settings.authorization, 'SMP authorization', 0, 255);
    const entityId = settings.entityId === undefined
      ? new Uint8Array(0) : copyBytes(settings.entityId, 'SMP entity ID', 0, 255);

    if (!runtime || typeof runtime.sendRequest !== 'function') throw new TypeError('An authenticated SMP connection runtime is required.');
    if (!lifecycleApi || typeof lifecycleApi.QueueLifecycle !== 'function') throw new TypeError('The SMP queue lifecycle API is required.');
    if (!responseParser || typeof responseParser.parse !== 'function') throw new TypeError('The SMP router response parser is required.');
    if (!commandBuilder || typeof commandBuilder.subscribe !== 'function') throw new TypeError('The SMP command builder is required.');
    if (typeof buildCreateCommand !== 'function' || typeof parseIds !== 'function') {
      throw new TypeError('Protocol-reviewed CREATE command and IDS payload parser functions are required.');
    }

    const lifecycle = new lifecycleApi.QueueLifecycle({ onChange: settings.onState });
    let queueId = null;
    let serverDhKey = null;
    let operation = null;

    async function request(command, expectedType, extraFields) {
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
      if (operation) throw new Error('An SMP queue operation is already in progress.');
      operation = 'create';
      try {
        lifecycle.startCreate();
        const command = copyBytes(await buildCreateCommand(context || {}), 'SMP CREATE command', 1, 255);
        lifecycle.awaitIds();
        const response = await request(command, 'IDS');
        const ids = await parseIds(response.payload, context || {});
        if (!ids || typeof ids !== 'object') throw new TypeError('IDS parser did not return queue metadata.');
        const accepted = lifecycle.acceptIds({ queueId: ids.queueId, serverDhKey: ids.serverDhKey });
        queueId = accepted.queueId;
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
      if (operation) throw new Error('An SMP queue operation is already in progress.');
      const snapshot = lifecycle.snapshot();
      if (snapshot.state !== 'queue_created' || !queueId) {
        throw new Error('An SMP queue must be created before subscribing.');
      }
      operation = 'subscribe';
      try {
        lifecycle.beginSubscribe();
        const command = copyBytes(await commandBuilder.subscribe(context || {}), 'SMP SUB command', 1, 255);
        await request(command, 'SOK', { entityId: queueId.slice() });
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
