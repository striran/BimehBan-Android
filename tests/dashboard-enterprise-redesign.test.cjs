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

test('phase one removes dashboard theme switching and safely spells out hero, KPI and performance amounts',()=>{
  const shell=bodyOf('function dashShell() {','/* ---------- گزارش و ابزار ---------- */');
  assert.ok(shell.includes('return isCompact() ? pDashMobile() : pDashboard();'));
  assert.ok(!shell.includes('bb-dash-view-picker')&&!shell.includes('DBT.map'));
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['amountWords(displayAmount(s.totalProfit))','amountWords(displayAmount(a.cur.prem))','amountWords(displayAmount(a.cur.comm))','amountWords(displayAmount(a.over))']) {
    assert.ok(page.includes(token),'hero and monetary KPI amounts must be available in words: '+token);
  }
  const trend=bodyOf('function bbDashTrendChart(a, mobile)', 'function bbDashPortfolio()');
  assert.ok(trend.includes('bb-dash-chart-words')&&trend.includes('amountWords(displayAmount(currentValue))'),'performance trend headline must spell out the selected monetary metric');
  const head=bodyOf('<head>','</head>');
  assert.ok(html.indexOf('bb-mobile-dock-critical-v90')<html.indexOf('bb-dashboard-enterprise-premium-css'),'first-paint dock CSS must load before the later legacy dashboard styles');
  const firstPaint=head.slice(head.indexOf('bb-mobile-dock-critical-v90'),head.indexOf('</style>',head.indexOf('bb-mobile-dock-critical-v90')));
  for(const token of ['display:flex!important','flex-wrap:nowrap!important','grid-template-rows:none!important','overflow-x:auto!important','scroll-snap-type:x mandatory!important']) assert.ok(firstPaint.includes(token),'first-paint dock must not use a two-row grid: '+token);
  const polish=bodyOf('<style id="bb-dashboard-phase1-v90-css">','</style>');
  for(const token of ['bb-dash-hero-words','bb-dash-kpi-words','bb-dash-chart-words','overflow-wrap:anywhere','@media(max-width:380px)','@media(prefers-reduced-motion:reduce)']) assert.ok(polish.includes(token),'dashboard polish must include safe responsive styling: '+token);
});

test('executive dashboard becomes the primary classic view on desktop and mobile',()=>{
  const shell=bodyOf('function dashShell() {','/* ---------- گزارش و ابزار ---------- */');
  assert.ok(shell.includes('return isCompact() ? pDashMobile() : pDashboard();'),'dashboard must use one responsive executive layout');
  assert.ok(!shell.includes('bb-dash-view-picker')&&!shell.includes('DBT.map'),'retired dashboard themes must not be selectable');
  assert.ok(html.includes('function pDashboard() { return bbExecutiveDashboard(false); }'));
  assert.ok(html.includes('function pDashMobile() { return bbExecutiveDashboard(true); }'));
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bb-dash-hero','bb-dash-kpis','bb-dash-finance-overview','روند فروش و ترکیب پرتفوی','تحلیل کارمزد و سود شرکت‌های بیمه','میز پیگیری روزانه','کنترل وصول و فرصت‌های فروش','هدف، تحلیل و کنترل منابع','bb-dash-quick-access']) {
    assert.ok(page.includes(token),'executive dashboard must contain '+token);
  }
  assert.equal((page.match(/bb-dash-kpi /g)||[]).length,6,'dashboard must provide six top-level management indicators');
  assert.ok(!page.includes('bbResourcePanel()'),'resource usage panel must be moved out of the dashboard');
  assert.ok(html.includes('h += bbResourcePanel();')&&html.includes('h += bbProviderResourcePanel();'),'resource center must live inside Settings');
});

test('monthly sales goal tracker uses a fintech progress ring while preserving real goal and sales data',()=>{
  const target=bodyOf('function targetPanel(){','function predictivePanel(){');
  for(const token of ['ST.settings.goal','a=analytics()','a.cur.prem','bb-goal-ring-layout','bb-goal-ring-visual','bb-goal-ring-progress','bb-goal-sales','bb-goal-metrics','bb-goal-status','linearGradient','data-a="nav" data-p="tools"']) {
    assert.ok(target.includes(token),'monthly goal ring must retain and display '+token);
  }
  assert.ok(target.includes('Math.min(100,pct)')||target.includes('Math.min(100,Math.max(0,pct))'),'ring fill must cap at 100 percent without capping the displayed achievement');
  const css=bodyOf('<style id="bb-goal-ring-v100-css">','</style>');
  for(const token of ['bb-goal-ring-track','bb-goal-ring-progress','@media(max-width:767px)','@media(max-width:380px)','prefers-reduced-motion:reduce']) {
    assert.ok(css.includes(token),'monthly goal ring responsive styling missing '+token);
  }
});

test('financial waterfall uses live engine values and preserves finance actions and insurer breakdown',()=>{
  const finance=bodyOf('function bbFinanceWaterfall(f){','function financeForm()');
  for(const token of ['f.commission','f.variableCost','f.fixed','f.net','afterVariable=commission-variable','net<0','bb-finance-flow-svg','bb-finance-flow-connector','bbFinanceFlowIncome','bbFinanceFlowVariable','bbFinanceFlowFixed','bbFinanceFlowNet','currencyUnit()']) {
    assert.ok(finance.includes(token),'financial waterfall must represent '+token);
  }
  const panel=bodyOf('function financePanel() {','function financeForm()');
  for(const token of ['financeStats()','bbFinanceWaterfall(f)','data-a="finconfig"','bb-finance-metrics','f.rows.slice(0,5)','هزینه متغیر برآوردی','هزینه ثابت ماهانه','سود خالص برآوردی']) {
    assert.ok(panel.includes(token),'finance engine panel must preserve '+token);
  }
  const css=bodyOf('<style id="bb-finance-waterfall-v101-css">','</style>');
  for(const token of ['bb-finance-flow-svg','bb-finance-flow-legend','@media(max-width:767px)','@media(max-width:380px)']) {
    assert.ok(css.includes(token),'financial waterfall responsive styling missing '+token);
  }
});

test('management assistant has separate live premium and commission trend charts',()=>{
  const trend=bodyOf('function bbMgmtDualTrendChart(months){','function bbDashManagementPredictive()');
  for(const token of ['slice(-6)','x.prem','x.comm','bb-mgmt-trend-svg','bb-mgmt-trend-months','currencyUnit()','shortM(current)','previous>0']) {
    assert.ok(trend.includes(token),'assistant trend chart must use '+token);
  }
  const assistant=bodyOf('function bbDashManagementPredictive()','/* ---------- date picker ---------- */');
  assert.ok(assistant.includes('bbMgmtDualTrendChart(a.months)'),'assistant must render the dual six-month trends from analytics data');
  const css=bodyOf('<style id="bb-dashboard-management-fill-v102-css">','</style>');
  for(const token of ['bb-mgmt-trend-pair','bb-mgmt-trend-svg','@media(max-width:480px)','@media(min-width:1024px)','bb-goal-ring-visual','bb-goal-sales','bb-goal-metric','flex:1']) {
    assert.ok(css.includes(token),'management assistant or goal card responsive layout missing '+token);
  }
  assert.ok(css.includes('grid-template-rows:minmax(112px,1fr) minmax(108px,1fr)'),'desktop goal tracker must distribute available height across its information cards');
});

test('existing sales, financial engine, target, insight, campaign and collection tools are preserved',()=>{
  for(const token of ['function insightPanel()','function predictivePanel()','function financeStats()','function financePanel()','function financeForm()','function targetPanel()','function analytics()','function money3(a)','function agingBox(a)','function heat()','function tplPulse()','function tplToday()','function tplBento()']) {
    assert.ok(html.includes(token),'existing capability must remain available: '+token);
  }
  const shell=bodyOf('function dashShell() {','/* ---------- گزارش و ابزار ---------- */');
  assert.ok(!shell.includes('data-a="dashset"')&&!shell.includes('bb-dash-view-picker'),'legacy dashboard theme buttons must not be rendered');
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
  assert.ok(html.includes('در نمای مجموع دستگاه‌ها، عددها فقط جمع دستگاه‌های ثبت‌شده هستند'),'the usage chart note must clarify that aggregate device usage is not the entire Firebase project');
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
  assert.ok(panel.includes('اندازه مخزن کد')&&panel.includes('فضای Artifacts فعال'),'repository size and artifact storage must be shown separately');
  assert.ok(panel.includes('طرح فعلی حساب از API عمومی مخزن قابل تشخیص نیست')&&panel.includes('فضای مشترک با GitHub Packages'),'the UI must disclose account-plan and package-storage uncertainty instead of inventing a remaining quota');
  assert.ok(panel.includes('bbGithubTrafficSection()')&&panel.includes('مجموع فضای قابل‌اندازه‌گیری همین مخزن'),'GitHub panel must include device API traffic and a transparent repository total');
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
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be bumped for the executive dashboard');
});


test('dashboard repair keeps the traffic chart visible and spells out the four financial summary amounts',()=>{
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bb-dash-money-words','amountWords(displayAmount(s.prem))','amountWords(displayAmount(s.comm))','amountWords(displayAmount(s.coll))','amountWords(displayAmount(s.prizeWon))']) assert.ok(page.includes(token),'financial cards must spell out '+token);
  const panel=bodyOf('function bbResourcePanel()', 'function bbDashTrendChart(a, mobile)');
  assert.ok(panel.includes('bbTrafficSection()'),'Firebase resource panel must include the upload/download traffic chart');
  assert.ok(panel.includes('گزارش مصرف اینترنت دستگاه‌ها'),'traffic analytics panel must have its new central multi-device title');
  const style=bodyOf('<style id="bb-dashboard-enterprise-premium-css">','</style>');
  for(const token of ['#app .bb-dash-portfolio-body{grid-template-columns:minmax(0,1fr)','transform:scaleY(1)','align-items:start','@media(max-width:767px)','#app .profit-chart-layout']) assert.ok(style.includes(token),'dashboard repair CSS must include '+token);
});
test('dashboard refinements improve operations rows, traffic reporting, management modules and chart controls',()=>{
  const ops=bodyOf('function bbDashOperations()', 'function bbExecutiveDashboard(mobile)');
  assert.ok(ops.includes('remItem(r,i,true)'),'dashboard operations must retain the shared reminder actions');
  const traffic=bodyOf('function bbTrafficTotals(range)', 'function bbTrafficFormat(bytes)');
  for(const token of ["range === '7d'","range === '30d'",'activeDays','average:','peak:','days: rows']) assert.ok(traffic.includes(token),'traffic statistics missing '+token);
  const trafficUi=bodyOf('function bbTrafficSection()', 'function pDashMobile()');
  for(const token of ['bb-traffic-day-row','bb-traffic-device-tabs','مجموع دستگاه‌ها','مقایسه مصرف دستگاه‌ها','میانگین روز فعال','روز پرترافیک']) assert.ok(trafficUi.includes(token),'traffic UI missing '+token);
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
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must identify the final dashboard polish');
});

test('phase two uses modern aging and collection charts, readable customer money and data-grounded management panels',()=>{
  const aging=bodyOf('function bbDashAgingChart(a)', 'function bbDashCollectionForecast(a)');
  for(const token of ['مجموع مطالبات معوق','money(x.v)','amountWords(displayAmount(x.v))','bb-dash-aging-stack','bb-dash-aging-track']) assert.ok(aging.includes(token),'aging chart must show numeric and written amounts: '+token);
  const forecast=bodyOf('function bbDashCollectionForecast(a)', 'function agenda(');
  for(const token of ['مجموع اقساط سررسید شش‌ماهه','amountWords(displayAmount(total))','bb-dash-forecast-row','bb-dash-forecast-track','amountWords(displayAmount(amount))']) assert.ok(forecast.includes(token),'six-month forecast must show actual monthly amounts: '+token);
  const people=bodyOf('function bbDashPeople(', 'function ring(');
  for(const token of ['bb-dash-person-avatar','bb-dash-person-rank','bb-dash-person-amount','amountWords(displayAmount(amount))','data-a="open"']) assert.ok(people.includes(token),'customer ranking cards must keep amounts distinct and include initial avatars: '+token);
  const page=bodyOf('function bbExecutiveDashboard(mobile)', 'function pDashboard()');
  for(const token of ['bbDashAgingChart(a)','bbDashCollectionForecast(a)','bbDashPeople((a.top||[]).slice(0,3)','bbDashPeople((a.debtors||[]).slice(0,3)','bbDashManagementInsight()','bbDashManagementPredictive()']) assert.ok(page.includes(token),'dashboard must use the phase two visual components: '+token);
  const management=bodyOf('function bbDashManagementInsight()', '/* ---------- date picker ---------- */');
  for(const token of ['bbDashMiniTrend(ms)','bb-mgmt-insight-kpis','bb-mgmt-recommendations','bb-mgmt-evidence-grid','پیشنهادهای مبتنی بر داده']) assert.ok(management.includes(token),'management dashboard must present sourced trends and recommendations: '+token);
  const style=bodyOf('<style id="bb-dashboard-analytics-phase2-css">','</style>');
  for(const token of ['bb-dash-aging-summary','bb-dash-aging-stack','bb-dash-forecast-grid','bb-dash-person-row','bb-dash-person-amount','bb-mgmt-mini-trend','bb-mgmt-recommendation','overflow-wrap:anywhere','@media(max-width:380px)','@media(prefers-reduced-motion:reduce)']) assert.ok(style.includes(token),'phase two visual system must include '+token);
  assert.ok(html.includes('money3(a)'),'existing installment summary must remain available');
});
test('mobile navigation exposes ten destinations through the swipe dock without touching business or sync data',()=>{
  const pages=bodyOf('var PGS = [','var SHORT =');
  const ids=['dashboard','customers','reminders','installments','claims','tools','campaigns','docs','types','settings'];
  ids.forEach(id=>assert.ok(pages.includes("id: '"+id+"'"),'destination missing: '+id));
  const nav=bodyOf('function navs() {','function fab()');
  assert.ok(nav.includes('bbOrderedPages().map'),'mobile dock and desktop sidebar must use saved ordering');
  assert.ok(nav.includes("$('#bn').innerHTML")&&nav.includes('aria-current'),'all main destinations must be available as accessible navigation items');
  assert.ok(!html.includes('function bbNavRenderDock()'),'legacy five-item plus-more override must be removed');
  const style=bodyOf('<style id="bb-personalization-v1-css">','</style>');
  for(const token of ['overflow-x:auto','scroll-snap-type:x mandatory','touch-action:pan-x','min-width:64px'])assert.ok(style.includes(token),'swipe dock styling must include '+token);
  for(const forbidden of ['localStorage','Firebase','ST.data','D().'])assert.ok(!nav.includes(forbidden),'navigation rendering must not mutate business or sync data: '+forbidden);
});


test('final 19-request visual pass strengthens financial typography, dashboard surfaces and overflow safety',()=>{
  const style=bodyOf('<style id="bb-final-ui-polish-v94-css">','</style>');
  for(const token of ['bb-dash-hero-profit>b.num','bb-dash-finance-card.premium>b.num','bb-dash-money-words','letter-spacing','font-variant-numeric:tabular-nums','background:linear-gradient(145deg,rgba(var(--g1),.055)','overflow-wrap:anywhere','@media(max-width:380px)']) {
    assert.ok(style.includes(token),'final dashboard visual rule missing '+token);
  }
  const page=bodyOf('function bbExecutiveDashboard(mobile)','function pDashboard()');
  for(const token of ['amountWords(displayAmount(s.totalProfit))','amountWords(displayAmount(a.cur.prem))','amountWords(displayAmount(a.cur.comm))','amountWords(displayAmount(a.over))']) assert.ok(page.includes(token),'monetary KPI must retain its written amount '+token);
});

test('final visual pass repairs dark reminder surfaces and gives modal/group expansion soft motion',()=>{
  const style=bodyOf('<style id="bb-final-ui-polish-v94-css">','</style>');
  for(const token of ['html[data-theme="dark"] #app .bb-reminders-page .bb-rem-customer-group>summary','html[data-theme="dark"] #app .bb-reminders-page .bb-rem-item','bb-rgroup-avatar','bb-rgroup-count','bbV94ModalIn','bbV94SoftReveal','html.ui-motion-off','#dwr .drw','@media(prefers-reduced-motion:reduce){#dwr .drw','prefers-reduced-motion:reduce']) {
    assert.ok(style.includes(token),'final reminders/motion rule missing '+token);
  }
});


test('dashboard visual finish aligns traffic stats, styles six quick actions, uses genuine commission trend and fills desktop cards',()=>{
  const mini=bodyOf('function bbDashProfitMiniTrend(months){','function bbExecutiveDashboard(mobile) {');
  for(const token of ['slice(-6)','x.comm','bb-dash-profit-mini','bbProfitMiniLine','روند کارمزد · ۶ ماه اخیر','x.l']) {
    assert.ok(mini.includes(token),'hero mini trend must use actual monthly commission data: '+token);
  }
  const page=bodyOf('function bbExecutiveDashboard(mobile)','function pDashboard()');
  assert.ok(page.includes('bbDashProfitMiniTrend(a.months)'),'hero profit card must render its six-month trend from analytics');
  for(const token of ['bb-quick-card quick-cyan','bb-quick-card quick-blue','bb-quick-card quick-rose','bb-quick-card quick-violet','bb-quick-card quick-teal','bb-quick-card quick-amber','data-a="newcust"','data-a="addpol"','data-x="claim"','data-a="kadd"','data-p="docs"','data-a="bdownload"']) {
    assert.ok(page.includes(token),'quick action cards must retain their operation and tone: '+token);
  }
  const traffic=bodyOf('function bbTrafficEnsureCss() {','function bbTrafficSection()');
  for(const token of ['.bb-traffic-stats{align-items:stretch}','min-height:86px','height:100%','grid-template-rows:auto auto']) {
    assert.ok(traffic.includes(token),'traffic summary cards must share one consistent geometry: '+token);
  }
  const css=bodyOf('<style id="bb-dashboard-visual-finish-v103-css">','</style>');
  for(const token of ['bb-quick-icon','quick-cyan','quick-blue','quick-rose','quick-violet','quick-teal','quick-amber','@media(min-width:768px)','bb-dash-chart-grid','bb-dash-insight-grid','bb-dash-management-grid','bb-dash-op-list','@media(max-width:767px)']) {
    assert.ok(css.includes(token),'dashboard desktop/mobile visual finish missing '+token);
  }
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be updated for the dashboard visual finish');
});


test('command center hero centers total profit, enlarges commission/reward cards and uses warm profit color',()=>{
  const style=bodyOf('<style id="bb-dashboard-command-center-balance-v120-css">','</style>');
  for(const token of [
    'align-items:stretch!important',
    'text-align:center!important',
    'color:#fbbf24!important',
    'bb-dash-hero-split',
    'grid-template-columns:repeat(2,minmax(0,1fr))',
    'min-height:82px',
    'bb-dash-profit-mini',
    '@media(min-width:1024px)',
    'min-height:260px',
    '@media(max-width:767px)',
    '@media(max-width:380px)',
    'prefers-reduced-motion:reduce'
  ]) assert.ok(style.includes(token),'command center card balance style missing '+token);
  const page=bodyOf('function bbExecutiveDashboard(mobile)','function pDashboard()');
  for(const token of [
    'سود کل ثبت‌شده',
    'کارمزد <b class="num">',
    'جایزه کمپین <b class="num">',
    'bbDashProfitMiniTrend(a.months)'
  ]) assert.ok(page.includes(token),'command center financial content must be preserved: '+token);
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be bumped for this UI-only release');
});


test('desktop receivable aging uses premium proportional bubbles and six-month forecast uses a smooth gradient spline while mobile stays unchanged',()=>{
  const aging=bodyOf('function bbDashAgingChart(a)','function bbDashSmoothPath(points)');
  for(const token of ['bb-dash-aging-desktop','bb-dash-aging-bubbles','bb-dash-aging-bubble-item','Math.sqrt(x.v/maxValue)','--aging-ring','money(x.v)','amountWords(displayAmount(x.v))']) assert.ok(aging.includes(token),'desktop aging bubble chart must preserve measured values and proportions: '+token);
  const forecast=bodyOf('function bbDashSmoothPath(points)','function agenda(');
  for(const token of ['function bbDashSmoothPath(points)','bb-dash-forecast-desktop','bb-dash-forecast-spline','bbCollectionForecastFill','bbCollectionForecastLine','a.next','bb-dash-forecast-months','shortM(amount)','bb-dash-forecast-mobile-chart','bb-dash-forecast-mobile-column']) assert.ok(forecast.includes(token),'six-month forecast spline must be data-driven and retain mobile fallback: '+token);
  const style=bodyOf('<style id="bb-dashboard-premium-aging-forecast-v123-css">','</style>');
  for(const token of ['@media(min-width:768px)','bb-dash-aging-bubbles','bb-dash-aging-orb','bb-dash-forecast-plot','bb-dash-forecast-months','@media(max-width:767px)','prefers-reduced-motion:reduce']) assert.ok(style.includes(token),'premium graph styling must be desktop-only and responsive: '+token);
  const mobile=bodyOf('<style id="bb-mobile-insight-graphs-v104-css">','</style>');
  for(const token of ['@media(max-width:767px)','bb-dash-aging-mobile-chart{display:grid','bb-dash-forecast-mobile-chart{display:grid','bb-dash-forecast-mobile-column']) assert.ok(mobile.includes(token),'existing mobile charts must remain intact: '+token);
  const first=bodyOf('function money3(a)','function heat()');
  assert.ok(first.includes('db-stack')&&first.includes('وصول‌شده')&&first.includes('در آینده')&&first.includes('عقب‌افتاده'),'installment summary ring/stack must remain unchanged');
});


test('desktop installment status uses a real three-tone doughnut while mobile retains its original segmented summary',()=>{
  const source=bodyOf('function money3(a)','function heat()');
  for(const token of ['bb-dash-installment-desktop','bb-dash-installment-donut','conic-gradient(','bb-dash-installment-legend-row','مجموع کل اقساط','amountWords(displayAmount(total))','bb-dash-installment-mobile','db-stack','وصول‌شده','در آینده','عقب‌افتاده']) assert.ok(source.includes(token),'installment donut must represent '+token);
  const style=bodyOf('<style id="bb-dashboard-installment-donut-v124-css">','</style>');
  for(const token of ['@media(min-width:768px)','bb-dash-installment-donut','bb-dash-installment-legend','@media(max-width:767px)','bb-dash-installment-mobile{display:block!important}','prefers-reduced-motion:reduce']) assert.ok(style.includes(token),'installment donut responsive styling missing '+token);
});


test('dashboard refresh polish loads critical layouts before first paint, avoids stretching rows and adds distinct live mini charts',()=>{
  const head=bodyOf('<head>','</head>');
  assert.ok(head.includes('bb-dashboard-command-center-balance-v120-css'),'hero balance styles must be available before the dashboard script runs');
  assert.ok(head.includes('bb-dashboard-layout-refresh-v125-css')&&head.includes('bb-dashboard-initial-shell-guard-v125-css'),'dashboard layout and nav first-paint guards must load in HEAD');
  const body=html.slice(html.indexOf('<body>'));
  assert.ok(!body.includes('bb-dashboard-command-center-balance-v120-css'),'late body style must not reintroduce first-paint flicker');
  const render=bodyOf('function render() {','function apply()');
  assert.ok(render.indexOf('navs();')<render.indexOf('bb-shell-ready')&&render.indexOf("rootEl.classList.toggle('view-mobile'")<render.indexOf('bb-shell-ready')&&render.indexOf('bbApplyDashboardLayout(root)')<render.indexOf('bb-shell-ready'),'navigation must become visible only after first render has applied the current view');
  const hero=bodyOf('function bbDashHeroSalesTrend(months)','function bbExecutiveDashboard(mobile)');
  for(const token of ['slice(-6)','x.prem','حق‌بیمه صادرشده','bb-dash-hero-sales-mini'])assert.ok(hero.includes(token),'hero side chart must use real six-month premium data: '+token);
  const page=bodyOf('function bbExecutiveDashboard(mobile)','function pDashboard()');
  assert.ok(page.includes('bbDashHeroSalesTrend(a.months)'),'the premium mini chart must render in the greeting column');
  assert.ok(page.includes('bbDashPeople((a.top||[]).slice(0,3)'),'customer ranking card must show at most three rows');
  assert.ok(page.includes('bbDashPeople((a.debtors||[]).slice(0,3)'),'overdue ranking card must show at most three rows');
  const ops=bodyOf('function bbDashOperations()','function bbDashProfitMiniTrend(months)');
  for(const token of ['renewalsAll','installmentsAll','renewalsAll.slice(0,3)','installmentsAll.slice(0,3)','claims.slice(0,3)','fa(renewalsAll.length)','fa(installmentsAll.length)'])assert.ok(ops.includes(token),'operations card should compact display rows but preserve total counts: '+token);
  const installment=bodyOf('function money3(a)','function heat()');
  for(const token of ['paidCount','futureCount','overdueCount','bb-dash-installment-counts','تعداد اقساط به تفکیک وضعیت','bb-dash-installment-donut','bb-dash-installment-mobile'])assert.ok(installment.includes(token),'installment chart must combine amount doughnut and count comparison: '+token);
  const layout=bodyOf('<style id="bb-dashboard-layout-refresh-v125-css">','</style>');
  for(const token of ['bb-dash-hero-sales-mini','@media(max-width:767px)','grid-auto-rows:auto!important','min-height:0!important','bb-dash-people-list{justify-content:flex-start!important','bb-dash-installment-counts-grid'])assert.ok(layout.includes(token),'dashboard content-sized layout rule missing '+token);
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier'),'service worker cache must be bumped for dashboard first-paint/layout repairs');
});


test('desktop operations cards remain content-sized after the final visual overrides',()=>{
  const css=bodyOf('<style id="bb-dashboard-desktop-ops-align-and-installment-chart-v126">','</style>');
  const ops=css.slice(0,css.indexOf('/* Fill the installment card'));
  assert.ok(ops.includes('grid-auto-rows:auto!important'),'desktop operation rows must use content sizing');
  assert.ok(!ops.includes('grid-auto-rows:1fr!important'),'desktop operation rows must not be stretched to equal free-space tracks');
  assert.ok(ops.includes('height:auto!important')&&ops.includes('align-self:start!important'),'operation cards must follow their natural content height');
});

test('dashboard analytics are calculated once per render and invalidated with shared render caches',()=>{
  const cache=bodyOf('var bbDataIndexCache=null,bbStatsCache=null,bbAnalyticsCache=null;','function bbSavedStateSizeKB()');
  assert.ok(cache.includes('bbAnalyticsCache=null'),'analytics cache must be cleared with the other render-scoped caches');
  const analytics=bodyOf('function analytics() {','var DC =');
  assert.ok(analytics.includes('if(bbAnalyticsCache)return bbAnalyticsCache;'),
    'repeated dashboard modules must reuse the same analytics result during one render');
  assert.ok(analytics.includes('return bbAnalyticsCache={ months: months, next: next, cur: cur'),
    'the first analytics call must populate the render-scoped result');
  const render=bodyOf('function render() {','function apply() {');
  assert.ok(render.includes('bbInvalidateRenderCaches();'),
    'each route render must begin with fresh analytics data');
});

test('dashboard layout does not re-append sections when their requested order is already correct',()=>{
  const layout=bodyOf('function bbApplyDashboardLayout(root){','function bbBindOrderEditors(root){');
  assert.ok(layout.includes('var orderedNodes=nodes.slice().sort('),
    'the desired order must be computed without mutating the live child list');
  assert.ok(layout.includes('if(!nodes.every(function(el,i){return el===orderedNodes[i];}))orderedNodes.forEach(function(el){shell.appendChild(el);});'),
    'DOM moves must happen only when the actual order differs from the requested order');
  assert.ok(layout.includes('shell.classList.toggle(\'bb-dash-editing\',!!ui.dashLayoutEdit)'),
    'dashboard edit mode must remain available');
});

test('dashboard cards regain refined depth and reminder-row surfaces while honoring visual and motion preferences',()=>{
  const css=bodyOf('<style id="bb-dashboard-visual-effects-r301">','</style>');
  for(const token of ['radial-gradient','box-shadow:0 14px 32px','bb-dash-ops-card .bb-rem-item','translateY(-3px)','prefers-reduced-motion:no-preference','ui-glow-off','ui-depth-low','ui-motion-off']) {
    assert.ok(css.includes(token),'dashboard visual finish must include '+token);
  }
  assert.ok(css.includes('html:not(.ui-glow-off):not(.ui-glow-high):not(.ui-depth-low):not(.ui-depth-high) #app .bb-executive-dashboard .bb-dash-card:not(.bb-dash-insight-card)'),'mobile defaults must continue to respect manual glow and depth preferences');
  assert.ok(html.includes("var BB_APP_VERSION='14.0.81';"));
  assert.ok(html.includes("service-worker.js?v=sw-r306"));
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r303'));
});
