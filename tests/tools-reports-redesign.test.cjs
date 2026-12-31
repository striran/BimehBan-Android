'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');
test('tools page has three professional workspaces and real analysis sections',()=>{
  for(const token of ['bbt-page','data-a="bbtooltab"','bbt-overview','bbt-kpis','bbt-chart-grid','bbt-quick-grid','bbt-utilities','bbt-report-workspace'])assert.ok(html.includes(token),'missing tools component '+token);
  for(const tab of ['overview','reports','utilities'])assert.ok(html.includes('data-tab="'+tab+'"'),'missing tools tab '+tab);
});
test('report builder covers six datasets, filters, charts, saved presets, print and detailed CSV',()=>{
  for(const token of ["id:'customers',title:'مشتریان'","id:'policies',title:'بیمه‌نامه‌ها'","id:'installments',title:'اقساط'","id:'renewals',title:'تمدیدها'","id:'reminders',title:'یادآوری‌ها'","id:'campaigns',title:'کمپین‌ها و جشنواره‌ها'","bbfDetail(rows,c.dataset)","function bbfCSV()","function bbfPrint()","bbflexdelete","bbflexsave","bbflexload","bbflexcsv","bbflexprint"])assert.ok(html.includes(token),"missing report feature "+token);
  for(const id of ['bbf-city','bbf-company','bbf-type','bbf-status','bbf-metric','bbf-group','bbf-chart'])assert.ok(html.includes("bbfOpts('"+id+"'"),'missing report filter '+id);
  assert.ok(html.includes("bbfText('bbf-query'"),'missing report query filter');
  for(const id of ['bbf-from','bbf-to'])assert.ok(html.includes("bbfDate('"+id+"'"),'missing report date filter '+id);
});
test('report builders use real customer/policy/installment/reminder/campaign sources and existing calculator',()=>{
  for(const token of ['D().customers.forEach','D().policies.forEach','rems().forEach','cmpCalc(cm)','p.installments||[]','r.premium','r.commission'])assert.ok(html.includes(token),'missing real data source '+token);
  for(const token of ['id="tl-goal"','id="cv-p"','id="cv-d"','id="cv-n"','id="cv-out"','data-a="csv"'])assert.ok(html.includes(token),'previous utility missing '+token);
  assert.ok(html.includes('ST.settings.bbReportPresets'),'existing saved reports must be preserved');
  assert.ok(html.includes("if(action==='bbfdataset')"),'dataset cards must update the original report dataset selector');
  assert.ok(!html.includes('.sliders(Boolean)')&&html.includes('.filter(Boolean)'),'city list filtering must use the native Array.filter method');
});
test('report CSV exports detail rows with spreadsheet formula guard and safe current-currency amounts',()=>{
  assert.ok(html.includes('test(v))v='),'CSV formula cells must be neutralized before export');
  assert.ok(html.includes('displayAmount(v||0)'),'money cells must use the active currency display');
  assert.ok(html.includes("a.download='bimehban-'+r.cfg.dataset+'-report-'"),'detail report download name must identify dataset');
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be refreshed for the chart and utilities release');
});

test('mobile document kind selector and the upgraded commission calculator retain currency readability',()=>{
  assert.ok(html.includes('#app .bb-doc-kind-field select.inp'),'document kind selector must have a targeted mobile style');
  assert.ok(html.includes('text-align-last:center!important'),'selected document kind text must be centered');
  assert.ok(html.includes('id="bbt-comm-premium" data-bbt-commission="premium"'),'commission premium must use the upgraded live calculator');
  assert.ok(html.includes('amountWords(displayAmount(net))'),'net commission result must show the amount in words in the current currency');
  assert.ok(html.includes('id="bbt-comm-expense" data-bbt-commission="expense"'),'commission simulator must account for expenses');
});
test('quick policy search uses professional live results and preserves customer opening',()=>{
  for(const token of ['function bbtPolicySearchData()','function bbtPolicySearchResults(data)','bbt-policy-searchbar','bbt-policy-filter','bbt-policy-card','bbt-policy-clear','data-a="open"'])assert.ok(html.includes(token),'missing quick policy search feature '+token);
  assert.ok(html.includes('p.number,p.insurer'),'quick search must cover the policy number and insurer');
});

test('report charts include explicit colors and seven useful chart modes with semantic guardrails',()=>{
  for(const token of ["['bar','رتبه‌بندی افقی رنگی']","['column','ستونی رنگی']","['donut','حلقوی چندبخشی']","['line','روند خطی ماهانه']","['area','روند ناحیه‌ای ماهانه']","['stacked','ترکیب پرداخت / مانده اقساط']","['lollipop','رتبه‌بندی نقطه‌ای']"])assert.ok(html.includes(token),'missing chart mode '+token);
  assert.ok(html.includes("chartColors=['#3978D8'"),'charts must use a defined explicit palette');
  assert.ok(!html.includes('--bb-chart-'),'charts must not reference undefined chart color variables');
  assert.ok(html.includes("if(c.group!=='month')"),'trend charts must require month grouping');
  assert.ok(html.includes("if(c.dataset!=='installments')"),'stacked payment chart must require installment data');
});
test('professional utilities include installment planning, cash flow, renewals, sales opportunities and read-only data health',()=>{
  for(const token of ['bbt-plan-result-grid','bbt-pro-card cash','bbt-pro-card renew','bbt-pro-card sales','bbt-pro-card health','cash.d30V','renew.d30','noPolicy.length','duplicateNumbers','گزارش فقط‌خواندنی'])assert.ok(html.includes(token),'missing advanced utility '+token);
  assert.ok(html.includes('updateBbtCommissionCalculator()'),'commission calculator must update live');
  assert.ok(html.includes('bbt-pro-quality-row'),'data quality summary must be visible');
});

test('quick policy result list uses modern responsive cards and clear active filters',()=>{
  for(const token of [
    '#app .bbt-policy-card-list{gap:10px!important',
    'color-mix(in srgb,rgb(var(--g1)) 18%,var(--ln))',
    '#app .bbt-policy-card-meta>span',
    '#app .bbt-policy-filter.on{',
    '@media(max-width:650px){#app .bbt-policy-card',
    '@media(max-width:380px){#app .bbt-policy-card',
    '@media(prefers-reduced-motion:reduce){#app .bbt-policy-card'
  ])assert.ok(html.includes(token),'missing responsive modern policy list styling '+token);
  assert.ok(html.includes("data-a=\"open\" data-id=\"'+esc(c.id)+'\""),'policy result cards must still open the related customer dossier');
});
test('report chart selections render automatically and enforce chart-specific data requirements',()=>{
  assert.ok(html.includes("if(c.chart==='line'||c.chart==='area')"),'monthly trends must switch grouping to month');
  assert.ok(html.includes("if(c.chart==='stacked')"),'stacked mode must switch to installment data');
  assert.ok(html.includes("if(ui.toolsTab==='reports')setTimeout(function(){bbfRun();},0)"),'opening reports must populate the preview');
  assert.ok(html.includes("if(ui.toolsTab==='reports'&&document.getElementById('bbf-output'))bbfRun();"),'dataset card selection must refresh the preview');
  assert.ok(html.includes("document.addEventListener('change',function(e){\n    var el=e.target;"),'report filters and chart selections must refresh the preview');
});
test('donut and monthly sales goal geometry remain circular and do not overflow narrow screens',()=>{
  assert.ok(html.includes("bbtChartGoalHotfixCss.id='bbt-chart-goal-hotfix-v134'"),'final chart/goal CSS hotfix must load');
  assert.ok(html.includes('height:clamp(170px,25vw,220px)!important'),'donut height must match its width on desktop');
  assert.ok(html.includes('height:clamp(160px,54vw,190px)!important'),'donut must stay circular on mobile');
  assert.ok(html.includes('#app .bbt-goal-layout>.db-gauge{width:100%!important;max-width:145px;min-width:0'),'goal gauge must fit its grid column');
  assert.ok(html.includes('max-width:330px;min-width:0;margin-top:8px'),'goal input field must be constrained to its content column');
});


test('tools overview renders four live summary KPI cards and four analytical panels',()=>{
  const marker=html.indexOf('function bbtOverview(){');
  const start=html.indexOf('bbtp-kpis',marker);
  const end=html.indexOf('bbtp-quick-card',start);
  assert.ok(marker>=0&&start>marker&&end>start,'tools overview markup must be present in its renderer');
  const overview=html.slice(start,end);
  assert.equal(overview.split('class="bbtp-kpi ').length-1,4,'tools overview must render four premium KPI cards');
  assert.ok(html.includes("bbtOverviewPremiumCss.id='bbt-overview-premium-analytics-v131'"),'premium KPI styling must target the live overview class family');
  const mainStart=overview.indexOf('bbtp-main-grid');
  const secondaryStart=overview.indexOf('bbtp-secondary-grid');
  assert.ok(mainStart>=0&&secondaryStart>mainStart,'both tools analytics grids must exist');
  const mainGrid=overview.slice(mainStart,secondaryStart);
  const secondaryGrid=overview.slice(secondaryStart);
  assert.equal((mainGrid.match(/class="bbtp-card bbtp-/g)||[]).length,2,'main analytics grid must include the sales/commission and insurer panels');
  assert.equal((secondaryGrid.match(/class="bbtp-card bbtp-/g)||[]).length,2,'secondary analytics grid must include type and insight panels');
});

test('helper tools people lists use modern responsive customer cards and preserve customer opening',()=>{
  const marker=html.indexOf('function bbtUtilities(){');
  const end=html.indexOf('function bbfOpts(',marker);
  assert.ok(marker>=0&&end>marker,'helper utilities renderer must be present');
  const utilities=html.slice(marker,end);
  for(const token of [
    'function bbtPersonRow(cu,meta,status)',
    'bbt-pro-person-avatar',
    'bbt-pro-person-info',
    'bbt-pro-person-status',
    'data-a="open"',
    "bbtPersonRow(cu,meta,fa(x.left)+' روز')",
    "bbtPersonRow(cu,meta,'بدون بیمه')",
    "esc(meta||'اطلاعات تکمیلی ثبت نشده')"
  ])assert.ok(utilities.includes(token),'missing modern people-list feature '+token);
  for(const token of [
    '#app .bbt-pro-list-row:focus-visible',
    '#app .bbt-pro-list-row>.bbt-pro-person-avatar',
    '@media(max-width:650px)',
    '@media(max-width:370px)',
    '@media(prefers-reduced-motion:reduce)'
  ])assert.ok(html.includes(token),'missing responsive/accessibility styling '+token);
});
