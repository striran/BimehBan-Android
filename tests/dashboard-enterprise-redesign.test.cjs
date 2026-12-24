'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');

function bodyOf(startToken,endToken){
  const start=html.indexOf(startToken),end=html.indexOf(endToken,start+startToken.length);
  assert.ok(start>=0&&end>start,'missing source section '+startToken);
  return html.slice(start,end);
}

test('executive dashboard becomes the primary classic view on desktop and mobile',()=>{
  const shell=bodyOf('function dashShell() {','/* ---------- گزارش و ابزار ---------- */');
  assert.ok(shell.includes('return pick + (isCompact() ? pDashMobile() : pDashboard());'),'classic dashboard must use the shared responsive executive dashboard');
  assert.ok(html.includes('function pDashboard() { return bbExecutiveDashboard(false); }'));
  assert.ok(html.includes('function pDashMobile() { return bbExecutiveDashboard(true); }'));
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bb-dash-hero','bb-dash-kpis','bb-dash-finance-overview','روند فروش و ترکیب پرتفوی','تحلیل کارمزد و سود شرکت‌های بیمه','میز پیگیری روزانه','کنترل وصول و فرصت‌های فروش','هدف، تحلیل و کنترل منابع','bb-dash-quick-access','bbResourcePanel()']) {
    assert.ok(page.includes(token),'executive dashboard must contain '+token);
  }
  assert.equal((page.match(/bb-dash-kpi /g)||[]).length,6,'dashboard must provide six top-level management indicators');
});

test('existing sales, financial engine, target, insight, campaign and collection tools are preserved',()=>{
  for(const token of ['function insightPanel()','function predictivePanel()','function financeStats()','function financePanel()','function financeForm()','function targetPanel()','function analytics()','function money3(a)','function agingBox(a)','function heat()','function tplPulse()','function tplToday()','function tplBento()']) {
    assert.ok(html.includes(token),'existing capability must remain available: '+token);
  }
  const shell=bodyOf('function dashShell() {','/* ---------- گزارش و ابزار ---------- */');
  for(const mode of ["t === 'pulse'","t === 'today'",": tplBento()"] ) assert.ok(shell.includes(mode),'existing dashboard layout must remain: '+mode);
  assert.ok(html.includes("var wonCampaigns=(D().campaigns||[]).filter(function(c){return cmpCalc(c).st==='won';})"),'completed campaigns must still expose their register-reward action');
  assert.ok(html.includes("data-a=\"kclaim\""),'claim campaign reward action must remain available');
});

test('trend, portfolio, commission and insurer-profit charts have working selectors',()=>{
  const trend=bodyOf('function bbDashTrendChart(a, mobile)', 'function bbDashPortfolio()');
  assert.ok(trend.includes('data-a="dashmetric"')&&trend.includes('data-a="dashrange"'),'trend chart must allow metric and period selection');
  for(const token of ["['prem','حق بیمه']","['comm','کارمزد']","['n','تعداد']","['6','۶ ماه']","['12','۱۲ ماه']"]) assert.ok(trend.includes(token),'missing trend chart selector '+token);
  assert.ok(trend.includes('currentValue-prevValue'),'growth must be recalculated for the selected metric');
  const portfolio=bodyOf('function bbDashPortfolio()', 'function bbDashBrandRows()');
  for(const token of ["['type','نوع بیمه']","['brand','شرکت']","['city','شهر']","portData(mode)"]) assert.ok(portfolio.includes(token),'portfolio chart mode missing '+token);
  const commission=bodyOf('function bbDashCommissionChart()', 'function bbDashOperations()');
  for(const token of ["['commission','کارمزد']","['count','تعداد صدور']","['average','میانگین']","data-a=\"cmetric\""]) assert.ok(commission.includes(token),'commission chart selector missing '+token);
  const brand=bodyOf('function bbDashBrandRows()', 'function bbDashCommissionChart()');
  assert.ok(brand.includes('cmpCalc(c)')&&brand.includes('rewardValue'),'company profitability must include campaign rewards');
  assert.ok(html.includes("case 'bfilter': ui.brand = id || 'all';"),'company selection must retain the existing customer filtering action');
});

test('daily operations center includes renewals, installments and open claim cases',()=>{
  const ops=bodyOf('function bbDashOperations()', 'function bbExecutiveDashboard(mobile)');
  for(const token of ['rems()','data-p="reminders"','data-p="installments"','data-p="claims"','XCHK.filter','bb-dash-claim-row','پرونده‌های خسارت باز','مدارک ناقص']) {
    assert.ok(ops.includes(token),'daily operations must include '+token);
  }
  assert.ok(ops.includes("c.status!=='paid'&&c.status!=='rejected'"),'closed/paid claims must not count as open operations');
});

test('Firebase resource metrics are measured from the shared application path and device traffic only',()=>{
  const resource=bodyOf('function bbCloudUsageRecord(value)', 'function bbDashTrendChart(a, mobile)');
  assert.ok(resource.includes('BB_CLOUD_USAGE_KEY'),'shared cloud-path measurement must use an isolated local metric key');
  assert.ok(resource.includes('bbTrafficBytes(JSON.stringify(value))'),'shared path size must be measured from the response value');
  assert.ok(resource.includes("bbTrafficTotals('month')"),'monthly transfer metric must reuse the existing per-device counter');
  assert.ok(resource.includes('storageLimit = 1000000000')&&resource.includes('downloadLimit = 10000000000'),'Firebase free-tier reference thresholds must be present');
  assert.ok(resource.includes('اندازه مسیر داده مشترک برنامه'),'storage must be labelled as this app path, not total project storage');
  assert.ok(resource.includes('این دستگاه'),'traffic must clearly be labelled per device');
  assert.ok(resource.includes('کل پایگاه‌داده یا ترافیک سایر دستگاه‌ها را شامل نمی‌شود'),'the resource note must disclose that these are not whole-project totals');
  assert.ok(resource.includes('console.firebase.google.com/project/bimehban-pro/database'),'link to the authoritative Firebase console must be available');
  assert.ok(html.includes("method === 'GET' && j != null")&&html.includes('bbCloudUsageRecord(j)'),'measurement must happen only on successful existing Firebase GETs');
  assert.ok(html.includes("xs(BB_CLOUD_USAGE_KEY, { bytes: bytes, measuredAt: Date.now() })"),'usage snapshot must stay in local browser metadata, not business records');
});

test('GitHub resource metrics use public repository and artifact APIs and do not invent account quota remaining',()=>{
  const resource=bodyOf('function bbGithubJson(url)', 'function bbResourcePatch(loading)');
  assert.ok(resource.includes('https://api.github.com/repos/striran/BimehBan-Android'),'public repository metadata must be retrieved');
  assert.ok(resource.includes('/actions/artifacts?per_page=100&page='),'artifact pagination must be supported');
  assert.ok(resource.includes('!x.expired'),'only active artifact sizes must be added to the storage total');
  assert.ok(resource.includes('partial: all.length <'),'partial results must be identified');
  assert.ok(resource.includes('6 * 60 * 60 * 1000'),'GitHub API results must be cached to limit API calls');
  const panel=bodyOf('function bbResourcePanel()', 'function bbDashTrendChart(a, mobile)');
  assert.ok(panel.includes('اندازه مخزن کد')&&panel.includes('حجم Artifacts فعال'),'repository size and artifact storage must be shown separately');
  assert.ok(panel.includes('سهمیه باقی‌مانده حساب GitHub از API عمومی مخزن قابل‌مشاهده نیست'),'the UI must not fabricate a personal remaining quota');
  assert.ok(panel.includes('github.com/settings/billing'),'official GitHub billing page link must be available');
  assert.ok(html.includes("case 'bbmetrics-refresh'")&&html.includes('bbPlatformMetricsLoad(true)'),'manual GitHub metrics refresh must be wired');
});

test('dashboard updates do not add writes to policies, claims or sync schema',()=>{
  const fb=bodyOf('function fbDbFetch(method, token, body, etag)', 'function fbInitSettingsMeta()');
  assert.ok(fb.includes("bbTrafficAdd('up'")&&fb.includes("bbTrafficAdd('down'"),'existing network byte counter must remain in place');
  const tracked=bodyOf('function bbCloudUsageRecord(value)', 'function bbDashTrendChart(a, mobile)');
  for(const forbidden of ['D().policies.push','D().claims.push','ST.data.customers','ST.data.policies']) {
    assert.ok(!tracked.includes(forbidden),'dashboard resource metrics must not write business/sync data: '+forbidden);
  }
  assert.ok(html.includes("var BB_CLOUD_USAGE_KEY = 'bb_firebase_shared_path_usage_v1'"));
  assert.ok(html.includes("var BB_PLATFORM_METRICS_KEY = 'bb_platform_metrics_v1'"));
});

test('dashboard layout and resource controls are responsive and the PWA cache is updated',()=>{
  for(const token of ['bb-dashboard-enterprise-premium-css','@media(max-width:1200px)','@media(max-width:767px)','@media(max-width:380px)','bb-dash-chart-grid','bb-dash-ops-grid','bb-resource-columns','bb-dash-quick-grid']) {
    assert.ok(html.includes(token),'missing responsive dashboard style '+token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v88-mobile-glass-dock'),'service worker cache must be bumped for the executive dashboard');
});


test('dashboard repair keeps the traffic chart visible and spells out the four financial summary amounts',()=>{
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bb-dash-money-words','amountWords(displayAmount(s.prem))','amountWords(displayAmount(s.comm))','amountWords(displayAmount(s.coll))','amountWords(displayAmount(s.prizeWon))']) assert.ok(page.includes(token),'financial cards must spell out '+token);
  const panel=bodyOf('function bbResourcePanel()', 'function bbDashTrendChart(a, mobile)');
  assert.ok(panel.includes('bbTrafficSection()'),'Firebase resource panel must include the upload/download traffic chart');
  assert.ok(panel.includes('مصرف اینترنت این دستگاه'),'traffic chart must be clearly labelled per device');
  const style=bodyOf('<style id="bb-dashboard-enterprise-premium-css">','</style>');
  for(const token of ['#app .bb-dash-portfolio-body{grid-template-columns:minmax(0,1fr)','transform:scaleY(1)','align-items:start','@media(max-width:767px)','#app .profit-chart-layout']) assert.ok(style.includes(token),'dashboard repair CSS must include '+token);
});
test('dashboard refinements improve operations rows, traffic reporting, management modules and chart controls',()=>{
  const ops=bodyOf('function bbDashOperations()', 'function bbExecutiveDashboard(mobile)');
  assert.ok(ops.includes('remItem(r,i,true)'),'dashboard operations must retain the shared reminder actions');
  const traffic=bodyOf('function bbTrafficTotals(range)', 'function bbTrafficFormat(bytes)');
  for(const token of ["range === '7d'","range === '30d'",'activeDays','average:','peak:','days: rows']) assert.ok(traffic.includes(token),'traffic statistics missing '+token);
  const trafficUi=bodyOf('function bbTrafficSection()', 'function pDashMobile()');
  for(const token of ['bb-traffic-day-row','bb-traffic-scope-options','این دستگاه','همه دستگاه‌ها · غیرفعال','گزارش مرکزی ندارد','میانگین هر روزِ ثبت‌شده','روز پرترافیک']) assert.ok(trafficUi.includes(token),'traffic UI missing '+token);
  const commission=bodyOf('function bbDashCommissionChart()', 'function bbDashOperations()');
  assert.ok(commission.includes('palette')&&commission.includes('--bar-top:')&&commission.includes('--bar-bottom:'),'commission bars must use a distinct color palette');
  for(const token of ['bb-mgmt-insight','bb-mgmt-predictive','bb-mgmt-finance','bb-mgmt-target']) assert.ok(html.includes(token),'management panel must be redesigned: '+token);
  for(const token of ['#app .bb-dash-ops-card .bb-rem-item{display:grid','bb-traffic-day-row{display:grid','bb-mgmt-card:before','min-height:38px','--bar-top']) assert.ok(html.includes(token),'refinement layout style missing '+token);
});

test('final dashboard polish keeps overdue words visible and makes finance insights actionable and clearly sourced',()=>{
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bb-dash-kpi-words','amountWords(displayAmount(a.over))','bb-dash-insight-installments','bb-dash-insight-aging','bb-dash-insight-forecast','bb-dash-insight-crosssell','bb-dash-insight-top','bb-dash-insight-debtors','a.single/s.n*100','a.none/s.n*100','فروش جدید یا دریافتی تخمینی']) {
    assert.ok(page.includes(token),'dashboard must include the final finance improvement '+token);
  }
  const styles=bodyOf('<style id="bb-dashboard-final-polish-v87">','</style>');
  for(const token of ['.bb-dash-kpi-words','grid-template-columns:repeat(3,minmax(0,1fr))','@media(min-width:1201px)','@media(max-width:767px)','align-items:stretch','overflow-wrap:anywhere']) {
    assert.ok(styles.includes(token),'premium dashboard styling must include '+token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v88-mobile-glass-dock'),'service worker cache must identify the final dashboard polish');
});

test('mobile navigation provides five primary pages and a five-card More panel without touching business or sync data',()=>{
  const script=bodyOf('/* BB MOBILE NAVIGATION V88 START */','/* BB MOBILE NAVIGATION V88 END */');
  const style=bodyOf('<style id="bb-mobile-navigation-v88">','</style>');
  assert.ok(html.includes("PGS.splice(4, 0, { id: 'claims'"),'claims must remain a real page in the main page registry');
  assert.ok(script.includes("BB_NAV_PRIMARY=['dashboard','customers','reminders','installments','claims']"),'the five primary destinations must include claims');
  assert.ok(script.includes('secondary=PGS.filter(function(p){return BB_NAV_PRIMARY.indexOf(p.id)<0;})'),'all other registered destinations must be placed in More');
  for(const token of ['bbnavmore','bb-nav-more-panel','bb-nav-more-item','data-a="bbnavclose"','aria-expanded','Escape','navs=function(){bbOriginalNavs();bbNavRenderDock();}']) {
    assert.ok(script.includes(token),'mobile navigation must include '+token);
  }
  for(const token of ['grid-template-columns:repeat(6,minmax(0,1fr))','bb-nav-more-grid','@media(max-width:380px)','env(safe-area-inset-bottom)','prefers-reduced-motion']) {
    assert.ok(style.includes(token),'responsive dock styling must include '+token);
  }
  for(const forbidden of ['localStorage','Firebase','ST.data','D().']) {
    assert.ok(!script.includes(forbidden),'navigation must not touch business/sync data: '+forbidden);
  }
});
