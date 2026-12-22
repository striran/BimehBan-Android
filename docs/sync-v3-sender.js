(function(root,factory){
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBSyncV3Sender=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function clone(v){return v==null?v:JSON.parse(JSON.stringify(v));}
  function sameVersion(a,b){return !!a&&!!b&&Number(a.clock)===Number(b.clock)&&String(a.device)===String(b.device);}
  function wireEnvelope(envelope){var out=clone(envelope);delete out.localHash;return out;}
  function eventKey(sequence){return String(Number(sequence)).padStart(16,'0');}
  function sameJournalItem(existing,event){
    return !!existing&&existing.path===event.path&&sameVersion(existing.version,event.version);
  }
  async function allocateJournalSequence(transport,device,floor){
    var sequencePath='changes/_sequence/'+device;
    for(var attempt=0;attempt<12;attempt++){
      var current=await transport.request(sequencePath,'GET');
      if(!current||!current.etag)throw new Error('Firebase did not return an ETag for the journal sequence; the record write is retained in the outbox.');
      var previous=current.data==null?0:Number(current.data);
      if(!Number.isSafeInteger(previous)||previous<0)throw new Error('The Firebase journal sequence is invalid; the record write is retained in the outbox.');
      var next=Math.max(previous,Math.floor(Number(floor)||0)+1);
      if(!Number.isSafeInteger(next)||next<1)throw new Error('The journal sequence is exhausted; the record write is retained in the outbox.');
      var written=await transport.request(sequencePath,'PUT',next,current.etag);
      if(written&&written.conflict)continue;
      return next;
    }
    throw new Error('Could not reserve a unique journal sequence after concurrent updates; the record write is retained in the outbox.');
  }
  async function writeJournal(transport,path,envelope,options){
    options=options||{};
    var initial=0;
    if(typeof options.getInitialSequence==='function'){
      try{initial=Number(options.getInitialSequence())||0;}catch(_){}
    }
    var floor=Math.max(Number(envelope.version.clock)||0,initial);
    for(var attempt=0;attempt<6;attempt++){
      var sequence=await allocateJournalSequence(transport,envelope.version.device,floor);
      var eventPath='changes/'+envelope.version.device+'/'+eventKey(sequence);
      var event={path:path,version:clone(envelope.version)};
      var written=await transport.request(eventPath,'PUT',event,'null_etag');
      if(!written||!written.conflict)return eventPath;
      var existing=await transport.request(eventPath,'GET');
      if(sameJournalItem(existing&&existing.data,event))return eventPath;
      floor=sequence;
    }
    throw new Error('The reserved journal sequence was unexpectedly occupied; the record write is retained in the outbox.');
  }
  function createSender(transport,core,options){
    options=options||{};
    if(!transport||typeof transport.request!=='function'||!core||typeof core.validEnvelope!=='function')throw new Error('Firebase transport and sync core are required.');
    async function send(path,envelope){
      if(typeof path!=='string'||!path||!core.validEnvelope(envelope))throw new Error('Invalid record write.');
      var current=await transport.request(path,'GET');
      if(!current||!current.etag)throw new Error('Firebase did not return an ETag; write stopped safely.');
      var remote=current.data;
      if(remote!==null&&remote!==undefined){
        if(!core.validEnvelope(remote))throw new Error('Remote record envelope is invalid; write stopped safely.');
        if(sameVersion(envelope.version,remote.version)){
          if(core.compare(envelope,remote)===0){await writeJournal(transport,path,envelope,options);return {ok:true,alreadyPresent:true};}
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
      await writeJournal(transport,path,envelope,options);
      return {ok:true};
    }
    return {send:send};
  }
  return {createSender:createSender,wireEnvelope:wireEnvelope,eventKey:eventKey,writeJournal:writeJournal,allocateJournalSequence:allocateJournalSequence};
});
