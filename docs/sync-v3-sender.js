(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Sender=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function sameVersion(a,b){return !!a&&!!b&&Number(a.clock)===Number(b.clock)&&String(a.device)===String(b.device);}
  function wireEnvelope(envelope){var out=clone(envelope);delete out.localHash;return out;}
  function eventKey(version){return String(Number(version.clock)).padStart(16,'0');}
  // Concurrent windows of the same installed app share one device ID. If they
  // allocate the same logical clock for different record paths, disambiguate
  // only the journal key; the record envelope/version remains unchanged.
  function pathHash(value){
    var a=2166136261,b=0x9e3779b9,s=String(value);
    for(var i=0;i<s.length;i++){
      var c=s.charCodeAt(i);
      a=Math.imul(a^c,16777619)>>>0;
      b=Math.imul(b^c,2246822519)>>>0;
    }
    return ('00000000'+a.toString(16)).slice(-8)+('00000000'+b.toString(16)).slice(-8);
  }
  function sameJournalItem(existing,event){
    return !!existing&&existing.path===event.path&&sameVersion(existing.version,event.version);
  }
  async function writeJournal(transport,path,envelope){
    var base='changes/'+envelope.version.device+'/'+eventKey(envelope.version);
    var event={path:path,version:clone(envelope.version)};
    var written=await transport.request(base,'PUT',event,'null_etag');
    if(!written||!written.conflict)return base;
    var existing=await transport.request(base,'GET');
    if(sameJournalItem(existing&&existing.data,event))return base;
    var unique=base+'-'+pathHash(path);
    var retry=await transport.request(unique,'PUT',event,'null_etag');
    if(retry&&retry.conflict){
      var duplicate=await transport.request(unique,'GET');
      if(!sameJournalItem(duplicate&&duplicate.data,event))
        throw new Error('Journal event key collision; the record write is retained in the outbox.');
    }
    return unique;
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
      await writeJournal(transport,path,envelope);
      return {ok:true};
    }
    return {send:send};
  }
  return {createSender:createSender,wireEnvelope:wireEnvelope,eventKey:eventKey,pathHash:pathHash,writeJournal:writeJournal};
});
