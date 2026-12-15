(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpErrorParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIMPLE = new Set(['BLOCK','SESSION','AUTH','SERVICE','CRYPTO','QUOTA','EXPIRED','NO_MSG','LARGE_MSG','INTERNAL','DUPLICATE_']);
  const CMD = new Set(['UNKNOWN','SYNTAX','PROHIBITED','NO_AUTH','HAS_AUTH','NO_ENTITY']);
  const HANDSHAKE = new Set(['PARSE','IDENTITY','BAD_AUTH','BAD_SERVICE']);
  const TRANSPORT = new Set(['BLOCK','VERSION','LARGE_MSG','SESSION','NO_AUTH']);
  const BROKER = new Set(['BASIC_AUTH','NO_SESSION','TIMEOUT','HOST','NO_SERVICE']);
  const NETWORK = new Set(['UNKNOWNCA','FAILED','TIMEOUT']);
  const TOKEN = /^[A-Z][A-Z0-9_]*$/;

  function parse(input) {
    if (typeof input !== 'string') throw new TypeError('SMP error must be a string.');
    if (!input.startsWith('ERR ')) throw new SyntaxError('SMP error must start with ERR.');
    if (/[\r\n\0]/.test(input)) throw new SyntaxError('SMP error contains forbidden control characters.');
    const body = input.slice(4);
    const split = body.indexOf(' ');
    const code = split === -1 ? body : body.slice(0, split);
    const detail = split === -1 ? '' : body.slice(split + 1);
    if (!TOKEN.test(code)) throw new SyntaxError('Invalid SMP error code.');

    if (SIMPLE.has(code)) {
      if (detail) throw new SyntaxError('Unexpected details for SMP error ' + code + '.');
      return Object.freeze({ code, category: 'simple', detail: '' });
    }
    if (code === 'CMD') {
      if (!CMD.has(detail)) throw new SyntaxError('Invalid SMP command error subtype.');
      return Object.freeze({ code, category: 'command', detail });
    }
    if (code === 'BLOCKED') {
      const match = /^reason=(spam|content)(?:,notice=(.+))?$/.exec(detail);
      if (!match) throw new SyntaxError('Invalid SMP BLOCKED error details.');
      let notice;
      if (match[2] !== undefined) {
        try { notice = JSON.parse(match[2]); } catch (error) { throw new SyntaxError('Invalid JSON notice in SMP BLOCKED error.'); }
      }
      return Object.freeze({ code, category: 'blocked', reason: match[1], notice });
    }
    if (code === 'STORE') {
      if (!detail) throw new SyntaxError('SMP STORE error requires its opaque detail.');
      return Object.freeze({ code, category: 'store', detail });
    }
    if (code === 'PROXY') {
      const parts = detail.split(' ');
      const subtype = parts.shift();
      const rest = parts.join(' ');
      if (subtype === 'PROTOCOL') {
        if (!rest) throw new SyntaxError('SMP PROXY PROTOCOL requires a nested error.');
        const nested = parse('ERR ' + rest);
        return Object.freeze({ code, category: 'proxy', subtype, nested });
      }
      if (subtype === 'BROKER') {
        const brokerParts = rest.split(' ');
        const brokerCode = brokerParts.shift();
        const brokerDetail = brokerParts.join(' ');
        if (!BROKER.has(brokerCode) && brokerCode !== 'RESPONSE' && brokerCode !== 'UNEXPECTED' && brokerCode !== 'NETWORK' && brokerCode !== 'TRANSPORT') {
          throw new SyntaxError('Invalid SMP proxy broker error subtype.');
        }
        if (['RESPONSE','UNEXPECTED'].includes(brokerCode) && !brokerDetail) throw new SyntaxError('SMP broker error requires opaque detail.');
        if (brokerCode === 'TRANSPORT') {
          const transportParts = brokerDetail.split(' ');
          const transportCode = transportParts.shift();
          const transportDetail = transportParts.join(' ');
          if (!TRANSPORT.has(transportCode) && transportCode !== 'HANDSHAKE') throw new SyntaxError('Invalid SMP transport error subtype.');
          if (transportCode === 'HANDSHAKE' && !HANDSHAKE.has(transportDetail)) throw new SyntaxError('Invalid SMP handshake error subtype.');
          if (transportCode !== 'HANDSHAKE' && transportDetail) throw new SyntaxError('Unexpected SMP transport error details.');
          return Object.freeze({ code, category: 'proxy', subtype, brokerCode, transportCode, transportDetail });
        }
        if (brokerCode === 'NETWORK') {
          const networkParts = brokerDetail.split(' ');
          const networkCode = networkParts.shift();
          const networkDetail = networkParts.join(' ');
          if (networkCode && !['CONNECT','TLS','SUBSCRIBE', ...NETWORK].includes(networkCode)) throw new SyntaxError('Invalid SMP network error subtype.');
          if (['CONNECT','TLS','SUBSCRIBE'].includes(networkCode) && !networkDetail) throw new SyntaxError('SMP network error requires opaque detail.');
          if (NETWORK.has(networkCode) && networkDetail) throw new SyntaxError('Unexpected SMP network error details.');
          return Object.freeze({ code, category: 'proxy', subtype, brokerCode, networkCode: networkCode || null, networkDetail });
        }
        return Object.freeze({ code, category: 'proxy', subtype, brokerCode, detail: brokerDetail });
      }
      if (subtype === 'BASIC_AUTH' || subtype === 'NO_SESSION') {
        if (rest) throw new SyntaxError('Unexpected details for SMP proxy error.');
        return Object.freeze({ code, category: 'proxy', subtype });
      }
      throw new SyntaxError('Invalid SMP proxy error subtype.');
    }
    throw new SyntaxError('Unknown SMP error code.');
  }

  return Object.freeze({ parse });
});
