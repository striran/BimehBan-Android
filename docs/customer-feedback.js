(function(){
  'use strict';
  var API='https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback';
  var KEY='sb_publishable_c3favvhNH30QYKZByjZL4A_kv4RoWYA';
  var token=new URLSearchParams(location.search).get('t')||'';
  var form=document.getElementById('survey-form'),state=document.getElementById('state'),submit=document.getElementById('submit'),optout=document.getElementById('optout');
  var ratings={overall:0,consultation:0,followup:0},nps=null,allowSubmit=false;
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function say(title,message,icon){
    state.innerHTML='<div class="state-icon">'+(icon||'✓')+'</div><strong>'+esc(title)+'</strong>'+esc(message);
    state.classList.add('show');
  }
  function setFormVisible(visible){
    if(!form)return;
    form.hidden=!visible;
    if(visible){form.classList.remove('bb-survey-hidden');form.style.removeProperty('display');}
    else{form.classList.add('bb-survey-hidden');form.style.setProperty('display','none','important');}
  }
  async function api(action,extra){
    var response=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json','apikey':KEY},body:JSON.stringify(Object.assign({action:action,token:token},extra||{})),cache:'no-store'});
    var data=await response.json().catch(function(){return {};});
    if(!response.ok||!data.ok)throw new Error(data.error||'request_failed');
    return data;
  }
  function renderStars(){
    document.querySelectorAll('[data-rating]').forEach(function(host){
      var key=host.getAttribute('data-rating');
      host.innerHTML=[1,2,3,4,5].map(function(n){return '<button class="star" type="button" data-star="'+n+'" aria-label="'+n+' از ۵ ستاره" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="m12 2.7 2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.26l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93L12 2.7Z"/></svg></button>';}).join('');
      host.addEventListener('click',function(event){
        var button=event.target.closest('[data-star]');if(!button)return;
        ratings[key]=Number(button.getAttribute('data-star'));
        host.querySelectorAll('[data-star]').forEach(function(item){var active=Number(item.getAttribute('data-star'))<=ratings[key];item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active&&Number(item.getAttribute('data-star'))===ratings[key]));});
      });
    });
  }
  function renderNps(){
    var host=document.getElementById('nps-scale');
    host.innerHTML=Array.from({length:11},function(_,n){return '<button type="button" data-nps="'+n+'" aria-pressed="false">'+n+'</button>';}).join('');
    host.addEventListener('click',function(event){var button=event.target.closest('[data-nps]');if(!button)return;nps=Number(button.getAttribute('data-nps'));host.querySelectorAll('button').forEach(function(item){var active=Number(item.getAttribute('data-nps'))===nps;item.classList.toggle('active',active);item.setAttribute('aria-pressed',String(active));});});
  }
  async function init(){
    if(!/^[a-f0-9]{64}$/i.test(token)){say('لینک معتبر نیست','لینک نظرسنجی ناقص است یا به‌درستی باز نشده است.','!');return;}
    renderStars();renderNps();
    try{
      var data=await api('public_view');
      document.getElementById('survey-title').textContent=data.title||'نظر شما برای ما ارزشمند است';
      document.getElementById('survey-intro').textContent=data.intro||'با چند پاسخ کوتاه به ما کمک می‌کنید خدمات بهتری ارائه کنیم.';
      optout.hidden=false;
      if(data.alreadyAnswered){setFormVisible(false);say('پاسخ شما قبلاً ثبت شده است','از وقتی که برای ثبت نظر گذاشتید سپاسگزاریم.','✓');return;}
      if(Array.isArray(data.questions)&&data.questions.length){
        var allowed=Object.create(null);
        data.questions.forEach(function(q){if(q&&q.id)allowed[String(q.id)]=true;});
        document.querySelectorAll('[data-survey-question]').forEach(function(section){
          section.hidden=!allowed[section.getAttribute('data-survey-question')];
        });
      }
      setFormVisible(true);state.classList.remove('show');allowSubmit=true;
    }catch(error){
      var message=error.message==='link_expired_or_invalid'?'این لینک معتبر نیست یا مهلت آن به پایان رسیده است.':error.message==='survey_closed'?'مهلت این نظرسنجی به پایان رسیده است.':'در حال حاضر امکان دریافت نظرسنجی وجود ندارد. لطفاً بعداً دوباره تلاش کنید.';
      say('امکان باز کردن نظرسنجی نیست',message,'!');
    }
  }
  form.addEventListener('submit',async function(event){
    event.preventDefault();if(!allowSubmit||!ratings.overall)return;
    submit.disabled=true;submit.textContent='در حال ثبت پاسخ…';
    try{
      var result=await api('public_submit',{overallRating:ratings.overall,consultationRating:ratings.consultation||null,followupRating:ratings.followup||null,npsScore:nps,comment:document.getElementById('comment').value||''});
      allowSubmit=false;setFormVisible(false);optout.hidden=false;say('سپاس از همراهی شما',result.message||'نظر شما با موفقیت ثبت شد و به بهبود خدمات ما کمک می‌کند.','✓');
    }catch(error){
      say('ثبت پاسخ انجام نشد',error.message==='already_answered'?'پاسخ این دعوت‌نامه قبلاً ثبت شده است.':'ارتباط برقرار نشد؛ دوباره تلاش کنید.','!');
      setFormVisible(true);submit.disabled=false;submit.textContent='تلاش دوباره برای ثبت نظر';
    }
  });
  optout.addEventListener('click',async function(event){
    event.preventDefault();if(!confirm('آیا مطمئن هستید که دیگر پیامک نظرسنجی از بیمه‌بان دریافت نکنید؟'))return;
    try{await api('public_optout');setFormVisible(false);optout.hidden=true;say('درخواست شما ثبت شد','دیگر برای شماره شما پیامک نظرسنجی ارسال نخواهد شد.','✓');}
    catch(_){say('ثبت درخواست انجام نشد','لطفاً کمی بعد دوباره تلاش کنید.','!');}
  });
  init();
})();