(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Sender=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function sameVersion(a,b){return !!a&&!!b&&Number(a.clock)===Number(b.clock)&&String(a.device)===String(b.device);}
  function wireEnvelope(envelope){var out=clone(envelope);delete out.localHash;return out;}
  function validPushKey(key){return typeof key==='string'&&/^[A-Za-z0-9_-]{20}$/.test(key);}
  // POST creates one unique, time-ordered Firebase child and the journal item
  // in the same server operation. It avoids client-clock collisions and the
  // gap/reordering window that exists between reserving and writing a counter.
  async function writeJournal(transport,path,envelope){
    var journalPath='changesV2/'+envelope.version.device;
    var event={path:path,version:clone(envelope.version)};
    var result=await transport.request(journalPath,'POST',event);
    var key=result&&result.data&&result.data.name;
    if(!validPushKey(key))throw new Error('Firebase did not return a valid journal event key; the record write is retained in the outbox.');
    return journalPath+'/'+key;
  }
  function createSender(transport,core){
    if(!transport||typeof transport.request!=='function'||!core||typeof core.validEnvelope!=='function')throw new Error('Firebase transport and sync core are required.');
    async function send(path,envelope){
      if(typeof path!=='string'||!path||!core.validEnvelope(envelope))throw new Error('Invalid record write.');
      var current=await transport.request(path,'GET');
      if(!current||!current.etag)throw new Error('Firebase did not return an ETag; write stopped safely.');
      var remote=current.data;
      if(remote!==null&&remote!==undefined){
        if(!core.validEnvelope(remote))throw new Error('Remote record envelope is invalid; write stopped safely.');
        if(sameVersion(envelope.version,remote.version)){
          if(core.compare(envelope,remote)===0){await writeJournal(transport,path,envelope);return {ok:true,alreadyPresent:true};}
          return {conflict:true,reason:'same-version-different-content',remote:clone(remote)};
        }
        if(!envelope.baseVersion||!sameVersion(envelope.baseVersion,remote.version)){
          return {conflict:true,reason:'remote-diverged',remote:clone(remote)};
        }
      }else if(envelope.baseVersion&&String(envelope.baseVersion.device)!==String(envelope.version.device)){
        return {conflict:true,reason:'remote-record-missing'};
      }
      var result=await transport.request(path,'PUT',wireEnvelope(envelope),current.etag);
      if(result&&result.conflict)return {conflict:true,reason:'etag-race'};
      // Firebase must echo the exact logical revision it accepted before a
      // journal pointer is published. Without this check a successful-looking
      // write response could create an event whose record is not yet readable
      // at that revision on a peer device.
      var committed=result&&result.data;
      if(!core.validEnvelope(committed)||!sameVersion(committed.version,envelope.version)||
         !!committed.deleted!==!!envelope.deleted){
        throw new Error('Firebase record write was not confirmed; journal was not published and the outbox item remains pending.');
      }
      await writeJournal(transport,path,envelope);
      return {ok:true};
    }
    return {send:send};
  }
  return {createSender:createSender,wireEnvelope:wireEnvelope,writeJournal:writeJournal,validPushKey:validPushKey};
});
