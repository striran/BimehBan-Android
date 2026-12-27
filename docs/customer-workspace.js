(function(w){
'use strict';
function renderResults(api){
 var all=api.filtered(),d=api.D(),ui=api.ui;
 var line='<span class="bb-customer-result-count">'+api.fa(all.length)+' مشتری</span><span>'+api.fa(all.reduce(function(n,c){return n+api.polsOf(c.id).length;},0))+' بیمه‌نامه</span><span>کارمزد '+api.money(all.reduce(function(n,c){return n+api.commOf(c.id);},0))+' '+api.currencyUnit()+'</span>';
 function card(c){
  var ps=api.polsOf(c.id),premium=0,commission=0,outstanding=0;
  ps.forEach(function(p){premium+=+p.premium||0;commission+=+p.commission||0;(p.installments||[]).forEach(function(i){if(!i.paid)outstanding+=+i.amount||0;});});
  var nearest=api.near(c.id),status=nearest?api.pstat(nearest):'none';
  var statusText=status==='expired'?'بیمه‌نامه منقضی':status==='soon'?'نزدیک تمدید':status==='active'?'بیمه فعال':'بدون بیمه‌نامه';
  var statusTone=status==='expired'?'danger':status==='soon'?'warning':status==='active'?'success':'muted';
  return '<article class="bb-customer-card'+(ui.sel[c.id]?' selected':'')+'" data-a="open" data-id="'+api.esc(c.id)+'" style="--customer-accent:'+api.tintRgb(c.platform)+'">'+
   '<div class="bb-customer-card-top"><div class="bb-customer-card-person"><span class="bb-customer-card-avatar">'+api.brandLogo(c.platform,48)+'</span><span class="bb-customer-card-identity"><b>'+api.esc(c.name)+'</b><small>'+api.esc(c.city||'شهر ثبت نشده')+'</small><small class="num">'+api.fa(c.phone||'—')+'</small></span></div>'+
   (ui.bulk?'<label class="ck" data-a="bsel" data-id="'+api.esc(c.id)+'"><input type="checkbox"'+(ui.sel[c.id]?' checked':'')+' aria-label="انتخاب مشتری"></label>':'')+'</div>'+
   '<div class="bb-customer-card-status"><span class="bb-customer-status '+statusTone+'"><i></i>'+statusText+'</span><span class="bb-customer-brand">'+api.esc((api.brandOf(c.platform)||{}).name||'')+'</span>'+(nearest?'<span class="bb-customer-expiry">'+api.expChip(c)+'</span>':'')+'</div>'+
   '<div class="bb-customer-card-metrics"><div class="bb-customer-metric bb-customer-stat-premium"><small>مجموع حق بیمه</small><b class="num">'+api.money(premium)+'</b><em>'+api.currencyUnit()+'</em></div><div class="bb-customer-metric bb-customer-stat-commission"><small>کارمزد نمایندگی</small><b class="num">'+api.money(commission)+'</b><em>'+api.currencyUnit()+'</em></div><div class="bb-customer-metric"><small>مانده اقساط</small><b class="num">'+api.money(outstanding)+'</b><em>'+api.currencyUnit()+'</em></div></div>'+
   '<div class="bb-customer-card-footer"><span class="bb-customer-card-policy-count">'+api.ic('shield-check',14)+' '+api.fa(ps.length)+' بیمه‌نامه</span><span class="bb-customer-card-actions">'+api.cActions(c,true)+'</span><button type="button" class="bb-customer-open" data-a="open" data-id="'+api.esc(c.id)+'">مشاهده پرونده '+api.ic('arrow-left',15)+'</button></div></article>';
 }
 function row(c){
  var ps=api.polsOf(c.id),premium=0,commission=0;ps.forEach(function(p){premium+=+p.premium||0;commission+=+p.commission||0;});
  var drag=ui.sort==='manual'&&!api.factive()&&ui.layout==='list';
  return '<article class="bb-customer-row" data-a="open" data-id="'+api.esc(c.id)+'">'+(ui.bulk?'<label class="ck" data-a="bsel" data-id="'+api.esc(c.id)+'"><input type="checkbox"'+(ui.sel[c.id]?' checked':'')+'></label>':'')+(drag?'<span class="grip" data-grip>'+api.ic('grip',16)+'</span>':'')+
   '<span class="bb-customer-row-avatar">'+api.brandLogo(c.platform,42)+'</span><span class="bb-customer-row-identity"><b>'+api.esc(c.name)+'</b><small>'+api.fa(c.phone||'—')+' · '+api.esc(c.city||'شهر ثبت نشده')+'</small></span><span class="bb-customer-row-policy">'+api.fa(ps.length)+' بیمه‌نامه</span><span class="bb-customer-row-money"><small>حق بیمه</small><b>'+api.money(premium)+'</b></span><span class="bb-customer-row-money"><small>کارمزد</small><b>'+api.money(commission)+'</b></span><span class="bb-customer-row-actions">'+api.cActions(c,true)+'</span><button class="bb-customer-row-open" type="button" data-a="open" data-id="'+api.esc(c.id)+'" aria-label="باز کردن پرونده">'+api.ic('chevron-left',17)+'</button></article>';
 }
 var list;
 if(!all.length)list='<div class="bb-customer-empty"><span>'+api.ic(d.customers.length?'search':'users',30)+'</span><b>'+(d.customers.length?'مشتری‌ای با این مشخصات پیدا نشد':'هنوز پرونده‌ای ثبت نشده است')+'</b><small>'+(d.customers.length?'عبارت جست‌وجو یا فیلترها را تغییر دهید.':'برای شروع، اولین مشتری خود را ثبت کنید.')+'</small>'+(d.customers.length?'<button class="btn btn-s btn-sm" data-a="creset">'+api.ic('rotate-ccw',14)+' پاک کردن فیلترها</button>':'<button class="btn btn-p" data-a="newcust">'+api.ic('user-plus',15)+' ثبت مشتری جدید</button>')+'</div>';
 else if(ui.layout==='grid')list='<div class="bb-customer-card-grid">'+all.map(card).join('')+'</div>';
 else list='<div class="bb-customer-row-list">'+all.map(row).join('')+'</div>';
 return {line:line,list:list,count:all.length};
}
function renderPage(api){
 var d=api.D(),ui=api.ui,all=d.customers||[],policies=d.policies||[];
 var insured=all.filter(function(c){return api.polsOf(c.id).length>0;}).length;
 var follow=all.filter(function(c){if(!c.followDate)return false;var days=api.diff(api.today(),c.followDate);return days>=0&&days<=30;}).length;
 var results=renderResults(api);
 return '<section class="bb-customer-workspace"><header class="bb-customer-hero"><div class="bb-customer-hero-copy"><span class="bb-customer-eyebrow">'+api.ic('users',15)+' مدیریت ارتباط با مشتری</span><h2>مرکز مشتریان</h2><p>پرونده‌ها، بیمه‌نامه‌ها، وضعیت مالی و ارتباطات را در یک فضای یکپارچه مدیریت کنید.</p><div class="bb-customer-hero-meta"><span>'+api.ic('shield-check',14)+api.fa(policies.length)+' بیمه‌نامه ثبت‌شده</span><span>'+api.ic('calendar-clock',14)+api.fa(follow)+' پیگیری در ۳۰ روز آینده</span></div></div><div class="bb-customer-hero-actions"><button class="btn btn-p" data-a="newcust">'+api.ic('user-plus',17)+' ثبت مشتری جدید</button><button class="btn btn-g" data-a="btoggle">'+api.ic('list-checks',16)+' انتخاب گروهی</button></div></header>'+
 '<div class="bb-customer-kpis"><article class="bb-customer-kpi"><span class="bb-customer-kpi-icon blue">'+api.ic('users',19)+'</span><span><small>کل مشتریان</small><b>'+api.fa(all.length)+'</b></span></article><article class="bb-customer-kpi"><span class="bb-customer-kpi-icon green">'+api.ic('shield-check',19)+'</span><span><small>دارای بیمه‌نامه</small><b>'+api.fa(insured)+'</b></span></article><article class="bb-customer-kpi"><span class="bb-customer-kpi-icon amber">'+api.ic('user-round',19)+'</span><span><small>بدون بیمه‌نامه</small><b>'+api.fa(Math.max(0,all.length-insured))+'</b></span></article><article class="bb-customer-kpi"><span class="bb-customer-kpi-icon violet">'+api.ic('calendar-check',19)+'</span><span><small>پیگیری در ۳۰ روز</small><b>'+api.fa(follow)+'</b></span></article></div>'+
 '<section class="bb-customer-control-card"><div class="bb-customer-section-heading"><div><span class="bb-customer-section-icon">'+api.ic('sliders-horizontal',17)+'</span><span><b>جست‌وجو و فیلتر</b><small>جست‌وجو در اطلاعات مشتری و مشخصات بیمه‌نامه</small></span></div><b class="bb-customer-control-count">'+api.fa(all.length)+' پرونده</b></div>'+
 '<div class="bb-customer-toolbar"><div class="sbox bb-customer-search'+(ui.q?' has':'')+'"><span class="si">'+api.ic('search',18)+'</span><input class="inp" id="cq" data-in="q" value="'+api.esc(ui.q)+'" placeholder="نام، موبایل، کد ملی، پلاک یا شماره بیمه‌نامه..." autocomplete="off" aria-label="جست‌وجوی مشتریان"><button class="cl" data-a="qclear" aria-label="پاک کردن جست‌وجو">'+api.ic('x',14)+'</button></div>'+
 '<label class="bb-customer-select-filter"><span>نوع بیمه</span><select class="inp" data-ch="type"><option value="all">همه انواع</option>'+d.types.map(function(t){return '<option value="'+api.esc(t.id)+'"'+(ui.type===t.id?' selected':'')+'>'+api.esc(t.name)+'</option>';}).join('')+'</select></label>'+
 '<label class="bb-customer-select-filter"><span>وضعیت پرونده</span><select class="inp" data-ch="status"><option value="all">همه وضعیت‌ها</option>'+[['active','دارای بیمه فعال'],['soon','در آستانه تمدید'],['expired','دارای بیمه منقضی'],['inst','اقساطی'],['none','بدون بیمه‌نامه']].map(function(x){return '<option value="'+x[0]+'"'+(ui.status===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></label>'+
 '<label class="bb-customer-select-filter"><span>مرتب‌سازی</span><select class="inp" data-ch="sort">'+[['new','جدیدترین'],['brand','بر اساس شرکت معرفی'],['name','نام (الف تا ی)'],['pol','بیشترین بیمه‌نامه'],['comm','بیشترین کارمزد'],['exp','نزدیک‌ترین سررسید'],['manual','چیدمان دستی']].map(function(x){return '<option value="'+x[0]+'"'+(ui.sort===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></label>'+
 '<div class="bb-customer-view-actions"><button class="ib'+(ui.layout==='list'?' on':'')+'" data-a="layout" title="تغییر نوع نمایش">'+api.ic(ui.layout==='grid'?'list':'grid',17)+'</button><button class="ib'+(ui.bulk?' on':'')+'" data-a="btoggle" title="انتخاب گروهی">'+api.ic('list-checks',17)+'</button></div></div>'+
 '<div class="bb-customer-filter-band"><div class="bb-customer-filter-heading"><b>شرکت یا بستر معرفی</b><small>برای محدود کردن فهرست انتخاب کنید</small></div><div id="blegend">'+api.brandLegend()+'</div></div><div class="bb-customer-filter-band"><div class="bb-customer-filter-heading"><b>نماهای سریع</b><small>وضعیت‌های پرکاربرد و فیلترهای ذخیره‌شده</small></div><div class="vrow" id="vrow">'+api.viewsHtml()+'</div></div></section>'+
 '<div class="bb-customer-results-head"><div><b>فهرست پرونده‌ها</b><small>برای مشاهده جزئیات، کارت مشتری را باز کنید.</small></div><div class="rline" id="cline">'+results.line+'</div></div><div id="cres" class="bb-customer-results">'+results.list+'</div><div class="bb-customer-bulk-host">'+api.bulkHtml()+'</div></section>';
}
function refreshPage(api){
 var page=renderResults(api),line=document.getElementById('cline'),cards=document.getElementById('cres');
 if(line)line.innerHTML=page.line;if(cards)cards.innerHTML=page.list;
 var views=document.getElementById('vrow'),brands=document.getElementById('blegend');
 if(views)views.innerHTML=api.viewsHtml();if(brands)brands.innerHTML=api.brandLegend();
 var count=document.querySelector('#app .bb-customer-control-count');if(count)count.textContent=api.fa(page.count)+' پرونده';
 var host=document.querySelector('#app .bb-customer-bulk-host');if(host)host.innerHTML=api.bulkHtml();
 var search=document.getElementById('cq');if(search&&document.activeElement!==search)search.value=api.ui.q||'';
 var box=document.querySelector('#app .bb-customer-search');if(box)box.classList.toggle('has',!!api.ui.q);
 if(typeof api.fab==='function')api.fab();
}
function enhanceDrawer(api){
 var $=api.$,cust=api.cust,ui=api.ui,ic=api.ic,esc=api.esc,fa=api.fa,
 polsOf=api.polsOf,typ=api.typ,money=api.money,currencyUnit=api.currencyUnit,
 fj=api.fj,D=api.D,addD=api.addD,xfiles=api.xfiles;

    var root=$('#dwr .drw'),db=root&&root.querySelector('.db'),customer=cust(ui.drawer);
    if(!root||!db||!customer||db.getAttribute('data-bb-customer-drawer')==='1')return;
    db.setAttribute('data-bb-customer-drawer','1');db.classList.add('bb-customer-dossier-body');root.classList.add('bb-customer-drawer');

    // Turn the plain drawer header into a clear customer identity block.
    var head=root.querySelector('.dh2');
    if(head){
      head.classList.add('bb-customer-dossier-header');
      var logo=head.querySelector('.brand'),title=head.querySelector('h3'),identity=title&&title.parentNode,close=head.querySelector('.x');
      var person=document.createElement('div');person.className='bb-customer-dossier-person';
      if(logo)person.appendChild(logo);
      if(identity){
        identity.classList.add('bb-customer-dossier-identity');
        var eyebrow=document.createElement('span');eyebrow.className='bb-customer-dossier-eyebrow';eyebrow.textContent='پرونده مشتری';
        if(title)identity.insertBefore(eyebrow,title);
        var meta=identity.querySelector('small');if(meta)meta.classList.add('bb-customer-dossier-meta');
        person.appendChild(identity);
      }
      if(close){
        close.classList.add('bb-customer-dossier-close');
        var minimizeButton=document.createElement('button');
        minimizeButton.type='button';minimizeButton.className='ib bb-customer-dossier-minimize';
        minimizeButton.setAttribute('data-a','bbcust-minimize');
        minimizeButton.setAttribute('aria-label','جمع کردن پنجره پرونده');
        minimizeButton.title='جمع کردن پنجره';
        minimizeButton.innerHTML='<span aria-hidden="true">−</span>';
        head.insertBefore(person,close);head.insertBefore(minimizeButton,close);
      } else head.appendChild(person);
    }

    var nodes=Array.prototype.slice.call(db.children);
    var dact=nodes.filter(function(n){return n.classList.contains('dact');})[0];
    var dstat=nodes.filter(function(n){return n.classList.contains('dstat');})[0];
    var info=nodes.filter(function(n){return n.classList.contains('dinfo');})[0];
    var policyTitle=nodes.filter(function(n){return n.classList.contains('dst');})[0];
    var policies=nodes.filter(function(n){return n.classList.contains('dpols');})[0];
    var notes=nodes.filter(function(n){return n.classList.contains('note');});
    var balanceNote=notes.filter(function(n){var b=n.querySelector('b');return b&&b.textContent.indexOf('اقساط وصول‌نشده')>=0;})[0];
    var profileNotes=notes.filter(function(n){return n!==balanceNote;});
    var crm=nodes.filter(function(n){return n.classList.contains('crm-panel');});
    // Legacy image attachments are injected by xdrawerAtt() after drawDrawer().
    // Move them into the Documents pane instead of leaving them above the dossier.
    var attachments=nodes.filter(function(n){return n.classList.contains('xatt');})[0];

    // Retire the old standalone action strip; actions now live inside their
    // corresponding dossier sections or the compact card operations menu.
    if(dact)dact.remove();
    if(dstat)dstat.remove();
    if(balanceNote)balanceNote.remove();

    var profile=document.createElement('section');profile.className='bb-customer-pane is-active';profile.setAttribute('data-bb-pane','profile');
    var policyPane=document.createElement('section');policyPane.className='bb-customer-pane';policyPane.setAttribute('data-bb-pane','policies');
    var communicationPane=document.createElement('section');communicationPane.className='bb-customer-pane';communicationPane.setAttribute('data-bb-pane','communications');
    var documentsPane=document.createElement('section');documentsPane.className='bb-customer-pane';documentsPane.setAttribute('data-bb-pane','documents');
    var financePane=document.createElement('section');financePane.className='bb-customer-pane';financePane.setAttribute('data-bb-pane','finance');
    var historyPane=document.createElement('section');historyPane.className='bb-customer-pane';historyPane.setAttribute('data-bb-pane','activity');
    var profileHeading=document.createElement('div');profileHeading.className='bb-customer-pane-heading';
    profileHeading.innerHTML='<span class="bb-customer-pane-heading-icon">'+ic('user',18)+'</span><span><b>اطلاعات هویتی و تماس</b><small>مشخصات ثبت‌شده و راه‌های ارتباط با مشتری</small></span>';
    profile.appendChild(profileHeading);
    var profileActions=document.createElement('div');profileActions.className='bb-customer-profile-actions';
    profileActions.innerHTML='<button type="button" class="btn btn-s btn-sm" data-a="editcust" data-id="'+esc(customer.id)+'">'+ic('pen',14)+' ویرایش مشخصات مشتری</button>';
    profile.appendChild(profileActions);
    if(info)profile.appendChild(info);profileNotes.forEach(function(n){profile.appendChild(n);});
    var customerPolicies=polsOf(customer.id);
    var policyOverview=document.createElement('div');policyOverview.className='bb-customer-policy-overview';
    policyOverview.innerHTML='<span class="bb-customer-policy-overview-icon">'+ic('shield',18)+'</span><span class="bb-customer-policy-overview-copy"><b>تعداد بیمه‌نامه‌ها</b><small>بیمه‌نامه‌های ثبت‌شده برای این مشتری</small></span><strong class="num">'+fa(customerPolicies.length)+'</strong>';
    policyPane.appendChild(policyOverview);
    if(policyTitle)policyPane.appendChild(policyTitle);if(policies)policyPane.appendChild(policies);
    var communicationHeading=document.createElement('div');communicationHeading.className='bb-customer-pane-heading';
    communicationHeading.innerHTML='<span class="bb-customer-pane-heading-icon">'+ic('message-circle',18)+'</span><span><b>ارتباطات مشتری</b><small>تماس‌ها، پیام‌ها، یادداشت‌ها و پیگیری‌های ثبت‌شده</small></span>';
    communicationPane.appendChild(communicationHeading);
    var communicationActions=document.createElement('div');communicationActions.className='bb-customer-communication-actions';
    communicationActions.innerHTML='<a class="btn btn-s" href="tel:'+esc(customer.phone||'')+'">'+ic('phone',15)+' تماس با مشتری</a><button type="button" class="btn btn-p" data-a="smscust" data-id="'+esc(customer.id)+'">'+ic('msg',15)+' ارسال پیامک</button>';
    communicationPane.appendChild(communicationActions);
    if(crm[0])communicationPane.appendChild(crm[0]);
    var documentsHeading=document.createElement('div');documentsHeading.className='bb-customer-pane-heading';
    documentsHeading.innerHTML='<span class="bb-customer-pane-heading-icon">'+ic('folder-open',18)+'</span><span><b>مدارک و فایل‌های مشتری</b><small>مدیریت فایل‌های ذخیره‌شده در پرونده</small></span>';
    documentsPane.appendChild(documentsHeading);
    var requiredDocs=document.createElement('div');requiredDocs.className='bb-customer-document-shortcut';
    requiredDocs.innerHTML='<span><b>مدارک موردنیاز بیمه‌نامه</b><small>چک‌لیست مدارک لازم برای صدور یا تمدید</small></span><button type="button" class="btn btn-s btn-sm" data-a="docsc" data-cid="'+esc(customer.id)+'">'+ic('clipboard-list',14)+' مشاهده چک‌لیست</button>';
    documentsPane.appendChild(requiredDocs);
    if(attachments){attachments.classList.add('bb-customer-attachments');documentsPane.appendChild(attachments);}
    if(crm[1])documentsPane.appendChild(crm[1]);
    var totalPremium=0,totalCommission=0,totalInstallments=0,paidInstallments=0,openInstallments=[];
    customerPolicies.forEach(function(policy){totalPremium+=+policy.premium||0;totalCommission+=+policy.commission||0;(policy.installments||[]).forEach(function(inst){totalInstallments+=+inst.amount||0;if(inst.paid)paidInstallments+=+inst.amount||0;else openInstallments.push({policy:policy,inst:inst});});});
    openInstallments.sort(function(a,b){return String(a.inst.due||'').localeCompare(String(b.inst.due||''));});
    var financeHeading=document.createElement('div');financeHeading.className='bb-customer-pane-heading';
    financeHeading.innerHTML='<span class="bb-customer-pane-heading-icon">'+ic('wallet',18)+'</span><span><b>وضعیت مالی و اقساط</b><small>جمع مبالغ بیمه‌نامه‌ها و وضعیت پرداخت اقساط همین مشتری</small></span>';
    financePane.appendChild(financeHeading);
    var financeCards=document.createElement('div');financeCards.className='bb-customer-finance-kpis';
    financeCards.innerHTML='<article class="premium"><small>مجموع حق بیمه</small><b>'+money(totalPremium)+' <i>'+currencyUnit()+'</i></b></article><article class="commission"><small>مجموع کارمزد نمایندگی</small><b>'+money(totalCommission)+' <i>'+currencyUnit()+'</i></b></article><article class="outstanding"><small>مانده اقساط پرداخت‌نشده</small><b>'+money(Math.max(0,totalInstallments-paidInstallments))+' <i>'+currencyUnit()+'</i></b></article><article class="paid"><small>اقساط پرداخت‌شده</small><b>'+money(paidInstallments)+' <i>'+currencyUnit()+'</i></b></article>';
    financePane.appendChild(financeCards);
    var financeList=document.createElement('section');financeList.className='bb-customer-finance-list';
    financeList.innerHTML='<div class="bb-customer-subhead"><b>اقساط باقی‌مانده</b><span>'+fa(openInstallments.length)+' مورد</span></div>'+(openInstallments.length?'<div class="bb-customer-finance-rows">'+openInstallments.slice(0,20).map(function(item){var policyType=typ(item.policy.typeId),inst=item.inst;return '<article class="bb-customer-finance-row"><span class="bb-customer-finance-icon">'+ic('calendar-clock',16)+'</span><span class="bb-customer-finance-copy"><b>'+esc(policyType?policyType.name:'بیمه‌نامه')+' · قسط '+fa(inst.no)+'</b><small>'+esc(item.policy.insurer||'شرکت بیمه ثبت نشده')+' · سررسید '+fj(inst.due)+'</small></span><strong class="num">'+money(inst.amount)+' '+currencyUnit()+'</strong><button type="button" class="ib sm ok" data-a="instpay" data-pid="'+esc(item.policy.id)+'" data-iid="'+esc(inst.id)+'" title="ثبت پرداخت قسط" aria-label="ثبت پرداخت قسط">'+ic('check',14)+'</button></article>';}).join('')+'</div>':'<div class="bb-customer-empty-state">'+ic('check-circle',19)+'<span>قسط پرداخت‌نشده‌ای برای این مشتری ثبت نشده است.</span></div>');
    financePane.appendChild(financeList);
    var historyHeading=document.createElement('div');historyHeading.className='bb-customer-pane-heading';
    historyHeading.innerHTML='<span class="bb-customer-pane-heading-icon">'+ic('clock',18)+'</span><span><b>سوابق فعالیت پرونده</b><small>رویدادهای قابل استخراج از اطلاعات ثبت‌شده مشتری، بیمه‌نامه‌ها و یادآوری‌ها</small></span>';
    historyPane.appendChild(historyHeading);
    var historyItems=[];
    if(customer.createdAt)historyItems.push({date:customer.createdAt,title:'ایجاد پرونده مشتری',detail:'پرونده در سامانه ثبت شده است.',kind:'user'});
    customerPolicies.forEach(function(policy){var policyType=typ(policy.typeId);historyItems.push({date:policy.start||policy.createdAt||customer.createdAt,title:'بیمه‌نامه ثبت‌شده · '+(policyType?policyType.name:'بیمه'),detail:(policy.insurer||'شرکت بیمه نامشخص')+(policy.number?' · شماره '+policy.number:''),kind:'shield'});});
    (customer.interactions||[]).forEach(function(item){historyItems.push({date:item.date||item.at,title:item.kind||'تعامل با مشتری',detail:(item.subject||'بدون عنوان')+(item.channel?' · '+item.channel:'')+(item.body?' · '+item.body:''),kind:'message-circle'});});
    // Build this customer's reminder history from its own records only.
    // Avoid rems(), which expands reminders across every customer and policy.
    var customerReminderItems=[];
    customerPolicies.forEach(function(policy){
      var policyType=typ(policy.typeId),typeName=policyType?policyType.name:'بیمه';
      customerReminderItems.push({k:'p',date:addD(policy.end,-(policy.remDays||7)),title:customer.name+' — '+typeName,done:!!policy.done});
      if(policy.payType==='inst') (policy.installments||[]).forEach(function(inst){
        customerReminderItems.push({k:'i',date:inst.due,title:customer.name+' — قسط '+fa(inst.no)+' '+typeName,done:!!inst.paid});
      });
    });
    (D().rem||[]).forEach(function(reminder){
      if(reminder.customerId===customer.id)customerReminderItems.push({k:'c',date:reminder.date,title:reminder.title,done:!!reminder.done});
    });
    customerReminderItems.forEach(function(item){historyItems.push({date:item.date,title:item.k==='i'?'سررسید قسط':item.k==='p'?'یادآوری تمدید بیمه‌نامه':'پیگیری دستی',detail:item.title+(item.done?' · انجام‌شده':' · در انتظار اقدام'),kind:item.k==='i'?'wallet':item.k==='p'?'calendar-clock':'bell'});});
    historyItems.sort(function(a,b){return String(b.date||'').localeCompare(String(a.date||''));});
    var historyList=document.createElement('div');historyList.className='bb-customer-history-list';
    historyList.innerHTML=historyItems.length?historyItems.slice(0,30).map(function(item){var dateText=String(item.date||'');try{dateText=/^\d{4}-\d{2}-\d{2}/.test(dateText)?fj(dateText):dateText;}catch(_){}return '<article class="bb-customer-history-item"><span class="bb-customer-history-icon">'+ic(item.kind||'clock',15)+'</span><span class="bb-customer-history-copy"><b>'+esc(item.title)+'</b><small>'+esc(item.detail)+'</small></span><time>'+esc(dateText||'—')+'</time></article>';}).join(''):'<div class="bb-customer-empty-state">'+ic('clock',19)+'<span>هنوز سابقه‌ای برای این پرونده ثبت نشده است.</span></div>';
    historyPane.appendChild(historyList);
    var nav=document.createElement('nav');nav.className='bb-customer-drawer-tabs';nav.setAttribute('aria-label','بخش‌های پرونده مشتری');
    var fileCount=(D().files||[]).filter(function(file){return file.customerId===customer.id;}).length+xfiles(customer.id,'').length,activityCount=(customer.interactions||[]).length,historyCount=historyItems.length;
    nav.innerHTML='<button type="button" class="active" data-a="bbcust-pane" data-pane="profile" title="مشخصات" aria-label="مشخصات">'+ic('user',16)+'<span>مشخصات</span></button>'+
      '<button type="button" data-a="bbcust-pane" data-pane="policies" title="بیمه‌نامه‌ها" aria-label="بیمه‌نامه‌ها">'+ic('shield',16)+'<span>بیمه‌نامه‌ها</span><b>'+fa(customerPolicies.length)+'</b></button>'+
      '<button type="button" data-a="bbcust-pane" data-pane="communications" title="ارتباطات" aria-label="ارتباطات">'+ic('message-circle',16)+'<span>ارتباطات</span><b>'+fa(activityCount)+'</b></button>'+
      '<button type="button" data-a="bbcust-pane" data-pane="documents" title="مدارک" aria-label="مدارک">'+ic('folder-open',16)+'<span>مدارک</span><b>'+fa(fileCount)+'</b></button>'+
      '<button type="button" data-a="bbcust-pane" data-pane="finance" title="مالی و اقساط" aria-label="مالی و اقساط">'+ic('wallet',16)+'<span>مالی و اقساط</span><b>'+fa(openInstallments.length)+'</b></button>'+
      '<button type="button" data-a="bbcust-pane" data-pane="activity" title="سوابق فعالیت" aria-label="سوابق فعالیت">'+ic('clock',16)+'<span>سوابق فعالیت</span><b>'+fa(historyCount)+'</b></button>';
    var navWrap=document.createElement('div');navWrap.className='bb-customer-dossier-nav-wrap';
    var navTitle=document.createElement('div');navTitle.className='bb-customer-dossier-nav-title';
    navTitle.innerHTML='<div class="bb-customer-dossier-nav-title-row"><b>بخش‌های پرونده</b><button type="button" class="bb-customer-nav-collapse" data-a="bbcust-nav-collapse" aria-expanded="true" title="جمع کردن منو"><span aria-hidden="true">‹</span></button></div><small>برای مشاهدهٔ جزئیات، بخش موردنظر را انتخاب کنید.</small>';
    // Tab activation is handled by the single document capture listener below.
    // A listener on this nav cannot run after that listener calls stopImmediatePropagation().
    navWrap.appendChild(navTitle);navWrap.appendChild(nav);

    var dossierLayout=document.createElement('div');dossierLayout.className='bb-customer-dossier-layout';
    var dossierSide=document.createElement('aside');dossierSide.className='bb-customer-dossier-side';
    dossierSide.appendChild(navWrap);
    var dossierMain=document.createElement('main');dossierMain.className='bb-customer-dossier-main';
    [profile,policyPane,communicationPane,documentsPane,financePane,historyPane].forEach(function(pane){dossierMain.appendChild(pane);});
    if(window.innerWidth<768){var collapseControl=navTitle.querySelector('.bb-customer-nav-collapse');if(collapseControl){collapseControl.setAttribute('aria-expanded','true');collapseControl.title='فهرست بخش‌های پرونده';}}
    dossierLayout.appendChild(dossierSide);dossierLayout.appendChild(dossierMain);
    db.appendChild(dossierLayout);
    var backdrop=root.parentNode&&root.parentNode.querySelector('.dback');if(backdrop)backdrop.removeAttribute('data-a');
    root.setAttribute('data-bb-customer-drawer','1');
    // originalDrawDrawer already applies currency formatting to this subtree.
    // Avoid a second full-drawer selector and formatting pass.
  }
  
var mobileStyle=document.createElement('style');mobileStyle.id='bb-customer-dossier-mobile-r13';mobileStyle.textContent='/* The dedicated mobile dossier rules are maintained in customer-workspace.css. */';(document.head||document.documentElement).appendChild(mobileStyle);
w.BBCustomerWorkspace={renderPage:renderPage,refreshPage:refreshPage,enhanceDrawer:enhanceDrawer};
if(typeof w.bbInstallCustomerWorkspace==='function')w.bbInstallCustomerWorkspace(w.BBCustomerWorkspace);
else w.addEventListener('DOMContentLoaded',function(){if(typeof w.bbInstallCustomerWorkspace==='function')w.bbInstallCustomerWorkspace(w.BBCustomerWorkspace);},{once:true});
})(window);
