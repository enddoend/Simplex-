'use strict';
(async function(){
  importScripts(
    '/assets/js/storage/smp-web-locks-lifetime-lease.js',
    '/assets/js/storage/smp-sqlcipher-sahpool-admission.js',
    '/assets/js/storage/smp-sqlcipher-opfs-sahpool-adapter.js',
    '/assets/js/storage/smp-sqlcipher-fixture-verifier.js'
  );
  const initModule=(await import('/engine/sqlite3.mjs')).default;
  const sqlite3=await initModule({
    locateFile:function(path){
      return new URL('/engine/'+path, self.location.origin).href;
    }
  });
  const apiContracts=[
    ['PFCCSimplexWebLocksLeaseProvider','create'],
    ['PFCCSimplexSqlCipherSahPoolAdmission','inspect'],
    ['PFCCSimplexSqlCipherOpfsSahPoolAdapter','create'],
    ['PFCCSimplexSqlCipherFixtureVerifier','run']
  ];
  const missingApis=apiContracts.filter(function(entry){
    return !self[entry[0]]||typeof self[entry[0]][entry[1]]!=='function';
  }).map(function(entry){return entry[0]+'.'+entry[1];});
  if(missingApis.length)throw new Error('SQLCipher browser worker dependencies failed to register: '+missingApis.join(', ')+'. Registered PFCC APIs: '+Object.keys(self).filter(function(name){return name.indexOf('PFCCSimplex')===0;}).join(', '));
  const lockProvider=self.PFCCSimplexWebLocksLeaseProvider.create({
    locks:navigator.locks,
    resource:'simplex-sqlcipher-opfs-sahpool-v1'
  });
  const admissionApi=self.PFCCSimplexSqlCipherSahPoolAdmission;
  const adapter=self.PFCCSimplexSqlCipherSahPoolAdapter.create({
    scope:self,
    secureContext:self.isSecureContext,
    admissionApi:admissionApi,
    sqlite3:sqlite3,
    lockProvider:lockProvider
  });
  try{
    await adapter.initialize();
    const result=await self.PFCCSimplexSqlCipherFixtureVerifier.run({
      scope:self,
      crypto:self.crypto,
      createDatabase:function(args){return adapter.createDatabase(args);},
      openDatabase:function(args){return adapter.openDatabase(args);},
      readPersistedFiles:function(filename){return adapter.readPersistedFiles(filename);},
      cleanup:function(filename){return adapter.cleanup(filename);}
    });
    self.postMessage({ok:true,result:result,admission:adapter.admission});
  }finally{
    await adapter.close();
    await lockProvider.close();
  }
})().catch(function(error){
  self.postMessage({
    ok:false,
    error:String(error&&error.message||error),
    stack:String(error&&error.stack||'')
  });
});
