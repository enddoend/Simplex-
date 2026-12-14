(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCDeviceClient = Object.freeze({ ...root.PFCCDeviceClient, ...api });
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const encoder = new TextEncoder();
  const PREFIX = 'device/p256/';
  function b64url(bytes) { let binary=''; bytes.forEach(v=>{binary+=String.fromCharCode(v);}); return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,''); }
  function unb64url(value) { const s=value.replace(/-/g,'+').replace(/_/g,'/'); return Uint8Array.from(atob(s+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0)); }
  function validateUuid(uuid) { if(typeof uuid!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) throw new TypeError('A valid device UUID is required.'); }
  function canonicalRequest(method,route,timestamp,nonce,bodyHash) {
    const verb=String(method||'').toUpperCase();
    if(!/^[A-Z]{3,10}$/.test(verb)) throw new TypeError('Invalid HTTP method.');
    if(typeof route!=='string'||!route.startsWith('/')||/[\r\n?#]/.test(route)) throw new TypeError('Route must be an absolute REST route without query or fragment.');
    if(!Number.isSafeInteger(timestamp)||timestamp<1) throw new TypeError('Invalid request timestamp.');
    if(typeof nonce!=='string'||!/^[A-Za-z0-9_-]{22,64}$/.test(nonce)) throw new TypeError('Invalid request nonce.');
    if(typeof bodyHash!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(bodyHash)) throw new TypeError('Invalid request body hash.');
    return ['PFCC1',verb,route,String(timestamp),nonce,bodyHash].join('\n');
  }
  async function signRequest(options) {
    const s=options||{}; const provider=s.crypto||(typeof crypto!=='undefined'?crypto:null);
    if(!provider||!s.store||!s.passphrase||!s.deviceUuid||!s.method||!s.route) throw new TypeError('Signed requests require Web Crypto, vault, passphrase, device UUID, method and REST route.');
    validateUuid(s.deviceUuid);
    const record=await s.store.get(PREFIX+s.deviceUuid,s.passphrase);
    if(!record||record.version!==1||typeof record.pkcs8!=='string') throw new Error('This browser has no registered signing key. Register it first.');
    const privateKey=await provider.subtle.importKey('pkcs8',unb64url(record.pkcs8),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
    const timestamp=Number.isSafeInteger(s.timestamp)?s.timestamp:Math.floor(Date.now()/1000);
    const nonceBytes=new Uint8Array(24); provider.getRandomValues(nonceBytes); const nonce=b64url(nonceBytes);
    const body=s.body===undefined||s.body===null?'':(typeof s.body==='string'?s.body:JSON.stringify(s.body));
    const digest=await provider.subtle.digest('SHA-256',encoder.encode(body)); const bodyHash=b64url(new Uint8Array(digest));
    const canonical=canonicalRequest(s.method,s.route,timestamp,nonce,bodyHash);
    const signature=new Uint8Array(await provider.subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,encoder.encode(canonical)));
    return {body,canonical,headers:{'X-PFCC-Device':s.deviceUuid,'X-PFCC-Timestamp':String(timestamp),'X-PFCC-Nonce':nonce,'X-PFCC-Body-SHA256':bodyHash,'X-PFCC-Signature':b64url(signature)}};
  }
  return Object.freeze({signRequest,canonicalRequest,validateUuid});
});