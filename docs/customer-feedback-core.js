(function(root,factory){
  'use strict';
  var api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.BBCustomerFeedbackCore=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function normalizePhone(value){
    var s=String(value==null?'':value).replace(/[۰-۹٠-٩]/g,function(d){var p='۰۱۲۳۴۵۶۷۸۹'.indexOf(d);return String(p>=0?p:'٠١٢٣٤٥٦٧٨٩'.indexOf(d));}).replace(/[^\d+]/g,'');
    if(s.indexOf('+98')===0)s='0'+s.slice(3);
    else if(s.indexOf('0098')===0)s='0'+s.slice(4);
    else if(s.indexOf('98')===0&&s.length===12)s='0'+s.slice(2);
    return /^09\d{9}$/.test(s)?s:'';
  }
  function issuedPolicy(policy){
    if(!policy||!String(policy.number||'').trim())return false;
    var bad=['cancelled','canceled','void','refunded','returned'];
    return policy.cancelled!==true&&policy.voided!==true&&bad.indexOf(String(policy.status||'').toLowerCase())<0;
  }
  function dateValue(policy){
    var raw=policy&&(policy.createdAt||policy.issuedAt||policy.start)||'';
    var date=new Date(raw);
    return isNaN(date.getTime())?null:date;
  }
  function getPurchasedContacts(customers,policies,types,filters){
    var people=Array.isArray(customers)?customers:[];
    var docs=Array.isArray(policies)?policies:[];
    var typeRows=Array.isArray(types)?types:[];
    var opts=filters||{}, byId=Object.create(null);
    docs.forEach(function(policy){
      if(!issuedPolicy(policy))return;
      var customer=people.filter(function(row){return row&&String(row.id)===String(policy.customerId);})[0];
      if(!customer)return;
      if(opts.typeId&&opts.typeId!=='all'&&String(policy.typeId)!==String(opts.typeId))return;
      var date=dateValue(policy);
      if(opts.sinceDays&&opts.sinceDays!=='all'){
        var days=Math.max(1,Number(opts.sinceDays)||1);
        if(!date||date.getTime()<Date.now()-days*86400000)return;
      }
      var type=typeRows.filter(function(row){return String(row.id)===String(policy.typeId);})[0];
      var key=String(customer.id);
      var old=byId[key];
      var item={
        customerId:key,customerName:String(customer.name||'مشتری بدون نام'),
        phone:normalizePhone(customer.phone),policyId:String(policy.id||''),
        policyNumber:String(policy.number||''),policyTypeId:String(policy.typeId||''),
        policyTypeName:String(type&&type.name||'نوع بیمه نامشخص'),
        insurer:String(policy.insurer||''),policyDate:date?date.toISOString():'',
        premium:Number(policy.premium)||0
      };
      if(!old||String(item.policyDate)>String(old.policyDate))byId[key]=item;
    });
    return Object.keys(byId).map(function(key){return byId[key];}).sort(function(a,b){return a.customerName.localeCompare(b.customerName,'fa');});
  }
  function classifyNps(score){
    var n=Number(score);
    if(!Number.isInteger(n)||n<0||n>10)return 'unknown';
    return n>=9?'promoter':n>=7?'passive':'detractor';
  }
  function metrics(campaign,invitations,responses,cases){
    var id=String(campaign&&campaign.id||'');
    var inv=(invitations||[]).filter(function(row){return String(row.campaign_id)===id&&!row.is_test;});
    var ans=(responses||[]).filter(function(row){return String(row.campaign_id)===id&&!row.is_test;});
    var relevantCases=(cases||[]).filter(function(row){return String(row.campaign_id)===id;});
    var count=function(status){return inv.filter(function(row){return row.send_status===status;}).length;};
    var queued=count('queued'),sent=count('sent'),delivered=count('delivered'),failed=count('failed'),skipped=count('skipped');
    var answered=inv.filter(function(row){return row.response_status==='completed';}).length;
    var rated=ans.filter(function(row){return Number.isInteger(Number(row.overall_rating));});
    var average=rated.length?Math.round(rated.reduce(function(sum,row){return sum+Number(row.overall_rating);},0)/rated.length*100)/100:0;
    var npsRows=ans.filter(function(row){return row.nps_score!==null&&row.nps_score!==undefined&&row.nps_score!=='';});
    var promoters=npsRows.filter(function(row){return classifyNps(row.nps_score)==='promoter';}).length;
    var detractors=npsRows.filter(function(row){return classifyNps(row.nps_score)==='detractor';}).length;
    var nps=npsRows.length?Math.round((promoters-detractors)*100/npsRows.length):null;
    return {
      total:Number(campaign&&campaign.total_target)||inv.length,
      eligible:Number(campaign&&campaign.eligible_target)||inv.length,
      queued:queued,sent:sent,delivered:delivered,failed:failed,skipped:skipped,
      answered:answered,remaining:Math.max(0,sent+delivered-answered),
      notSent:queued+failed+skipped,
      excludedNoConsent:Number(campaign&&campaign.excluded_no_consent)||0,
      excludedNoMobile:Number(campaign&&campaign.excluded_no_mobile)||0,
      responseRate:(sent+delivered)>0?Math.round(answered*100/(sent+delivered)):0,
      averageRating:average,nps:nps,npsCount:npsRows.length,promoters:promoters,detractors:detractors,
      openCases:relevantCases.filter(function(row){return ['open','in_progress'].indexOf(row.status)>=0;}).length
    };
  }
  function campaignTotals(campaigns,invitations,responses,cases){
    return (campaigns||[]).reduce(function(sum,campaign){
      var m=metrics(campaign,invitations,responses,cases);
      ['total','eligible','queued','sent','delivered','failed','skipped','answered','remaining','notSent','excludedNoConsent','excludedNoMobile','openCases'].forEach(function(key){sum[key]+=m[key]||0;});
      return sum;
    },{total:0,eligible:0,queued:0,sent:0,delivered:0,failed:0,skipped:0,answered:0,remaining:0,notSent:0,excludedNoConsent:0,excludedNoMobile:0,openCases:0});
  }
  function defaultQuestions(){
    return [
      {id:'overall',type:'rating',required:true,label:'در مجموع چقدر از خدمات بیمه‌بان رضایت دارید؟'},
      {id:'consultation',type:'rating',required:false,label:'مشاوره و توضیحات کارشناس چقدر مفید بود؟'},
      {id:'followup',type:'rating',required:false,label:'پیگیری و پاسخ‌گویی ما را چطور ارزیابی می‌کنید؟'},
      {id:'nps',type:'nps',required:false,label:'چقدر احتمال دارد بیمه‌بان را به دیگران معرفی کنید؟'},
      {id:'comment',type:'text',required:false,label:'چه پیشنهادی برای بهتر شدن خدمات ما دارید؟'}
    ];
  }
  return {
    normalizePhone:normalizePhone,issuedPolicy:issuedPolicy,getPurchasedContacts:getPurchasedContacts,
    classifyNps:classifyNps,metrics:metrics,campaignTotals:campaignTotals,defaultQuestions:defaultQuestions
  };
});