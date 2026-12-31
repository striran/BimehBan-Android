'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const edgeFunctionSource = fs.readFileSync(path.join(root, 'supabase/functions/receive-performance-report/index.ts'), 'utf8');
const aiCenterFunctionSource = fs.readFileSync(path.join(root, 'supabase/functions/ai-center-requests/index.ts'), 'utf8');
const aiCenterProcessorFunctionSource = fs.readFileSync(path.join(root, 'supabase/functions/ai-center-processor/index.ts'), 'utf8');
const aiCenterMigrationSource = fs.readFileSync(path.join(root, 'supabase/migrations/20261227161514_create_ai_center_requests_and_history.sql'), 'utf8');
const aiCenterPreAuthMigrationSource = fs.readFileSync(path.join(root, 'supabase/migrations/20261227163729_add_ai_center_pre_auth_rate_limit.sql'), 'utf8');

const clientSource = fs.readFileSync(path.join(root, 'docs/performance-diagnostics.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8');
const serviceWorkerSource = fs.readFileSync(path.join(root, 'docs/service-worker.js'), 'utf8');
assert.ok(htmlSource.includes('ai-health-center.js?v=ui-5'), 'HTML must load the current AI center UI');
assert.ok(serviceWorkerSource.includes('ai-health-center.js?v=ui-5'), 'service worker must precache the current AI center UI');
assert.ok(serviceWorkerSource.includes('dossier-r303'), 'service worker cache must be bumped for customer runtime diagnostics');
assert.ok(aiCenterFunctionSource.includes('accounts:lookup?key='), 'AI center must validate Firebase ID tokens with Identity Toolkit');
assert.ok(aiCenterFunctionSource.includes('EXPECTED_FIREBASE_UID'), 'AI center must bind requests to the authorized Firebase UID');
assert.ok(aiCenterFunctionSource.includes('preAuthRateLimit'), 'AI center must rate-limit callers before Firebase token verification');
assert.ok(aiCenterFunctionSource.includes('rpc/allow_ai_center_pre_auth'), 'pre-auth reads must use a separate higher rate limit from writes');
assert.ok(aiCenterFunctionSource.includes('[ایمیل حذف شد]') && aiCenterFunctionSource.includes('[شماره تماس حذف شد]'), 'AI center must redact contact details before persistence');
assert.ok(aiCenterFunctionSource.includes('0x06f0') && aiCenterFunctionSource.includes('0x0660'), 'AI center must normalize Persian and Arabic digits before phone redaction');
assert.ok(aiCenterFunctionSource.includes('EdgeRuntime.waitUntil(task)'), 'queued AI requests must be handed to a non-blocking server task');
assert.ok(aiCenterFunctionSource.includes('/functions/v1/ai-center-processor'), 'authenticated request intake must trigger the internal processor');
assert.ok(aiCenterFunctionSource.includes('status: "in.(completed,awaiting_approval,failed)"'), 'follow-up messages must requeue eligible conversations for another AI response');
assert.ok(aiCenterFunctionSource.includes('scheduleAiProcessor(body.requestId)'), 'follow-up messages must trigger a fresh analysis cycle');
const aiCenterProcessorTriggerSource = aiCenterFunctionSource.slice(
  aiCenterFunctionSource.indexOf('function scheduleAiProcessor'),
  aiCenterFunctionSource.indexOf('async function listRequests')
);
assert.ok(aiCenterProcessorTriggerSource.includes('"apikey": SERVICE_KEY'), 'processor trigger must use the server secret key in the apikey header');
assert.ok(!aiCenterProcessorTriggerSource.includes('"Authorization": "Bearer " + SERVICE_KEY'), 'processor trigger must not send a secret API key as a JWT bearer token');
assert.ok(aiCenterProcessorFunctionSource.includes('OPENAI_API_KEY'), 'the processor must require a server-side OpenAI API key');
assert.ok(aiCenterProcessorFunctionSource.includes('api.openai.com/v1/responses'), 'the processor must use the current Responses API');
assert.ok(aiCenterProcessorFunctionSource.includes('"store": false') || aiCenterProcessorFunctionSource.includes('store: false'), 'provider responses must not be stored by default');
assert.ok(aiCenterProcessorFunctionSource.includes('type: "json_schema"'), 'AI assessment must use structured JSON output');
assert.ok(aiCenterProcessorFunctionSource.includes('apikey: SERVICE_KEY'), 'the processor must authenticate internal calls with the server-side secret key');
assert.ok(!aiCenterProcessorFunctionSource.includes('Authorization: "Bearer " + SERVICE_KEY'), 'the processor must not send the Supabase secret key as a JWT bearer token');
assert.ok(aiCenterProcessorFunctionSource.includes('changeCategories.includes(value.category)'), 'all change-oriented categories must require explicit user approval regardless of model risk labels');
assert.ok(aiCenterProcessorFunctionSource.includes('mandatoryApproval.test(conversationText)'), 'requests mentioning sync, authentication, financial, customer, policy or code changes must require approval based on server-side content checks');
assert.ok(aiCenterProcessorFunctionSource.includes('status: "eq.queued"') && aiCenterProcessorFunctionSource.includes('status: "reviewing"'), 'the worker must atomically claim only queued requests');
assert.ok(aiCenterProcessorFunctionSource.includes('"approval_required"') && aiCenterProcessorFunctionSource.includes('هیچ تغییری هنوز اجرا نشده است'), 'the first AI stage must stop at an approval-gated plan');
assert.ok(!aiCenterProcessorFunctionSource.includes('api.github.com'), 'the first AI stage must not create commits or publish code');
assert.ok(!aiCenterProcessorFunctionSource.includes('customer_records') && !aiCenterProcessorFunctionSource.includes('policy_records'), 'the first AI stage must not query customer or policy data');

assert.ok(aiCenterPreAuthMigrationSource.includes('request_count >= 120'), 'pre-auth rate limit must allow normal history navigation while limiting abuse');
assert.ok(aiCenterMigrationSource.includes('enable row level security'), 'AI center tables must enable RLS');
assert.ok(aiCenterMigrationSource.includes('from anon, authenticated'), 'AI center tables must revoke browser-role access');

assert.ok(htmlSource.includes('performance-diagnostics.js?v=diag-13'), 'HTML must request the bumped diagnostic asset URL');
assert.ok(serviceWorkerSource.includes('performance-diagnostics.js?v=diag-13'), 'service worker app shell must precache the same diagnostic asset URL');
assert.ok(serviceWorkerSource.includes('dossier-r303'), 'service worker cache name must be bumped to activate the updated app shell');
assert.ok(clientSource.includes('Ignore mutations produced by this diagnostics panel itself'), 'DOM observer must exclude its own diagnostics UI');
assert.ok(clientSource.includes('recordRender: function (durationMs, stack)'), 'diagnostics API must accept measured lexical render timings');
assert.ok(edgeFunctionSource.includes('structuralDetailKeys = new Set(["caller", "roots", "region", "source", "function", "invoker", "phase"])'), 'server must preserve only allowlisted structural render/DOM and bounded script attribution labels');
assert.ok(edgeFunctionSource.includes('slowInteractionSamples'), 'server summary must preserve grouped slow interaction sample counts');
assert.ok(edgeFunctionSource.includes('maxDurationMs') && edgeFunctionSource.includes('samples'), 'server must retain bounded grouped interaction metrics');
assert.ok(htmlSource.includes('var bbPerfMeasuredRender=render;'), 'the app lexical render binding must be instrumented before it is exported');
assert.ok(edgeFunctionSource.includes('const osInput = String(environment.platform ?? ua).slice(0, 100);'), 'server must read OS family from the separate platform field');
assert.ok(edgeFunctionSource.includes('if (["Edge", "Firefox", "Chrome", "Safari", "Other"].includes(ua)) return ua;'), 'server must accept normalized browser-family enums');
assert.ok(edgeFunctionSource.includes('os: osFamily(osInput)'), 'server must persist the OS family derived from platform');
assert.ok(edgeFunctionSource.includes('req.headers.get("cf-connecting-ip")'), 'rate limiting must use the Cloudflare-provided client IP header');
assert.ok(!edgeFunctionSource.includes('x-forwarded-for') , 'rate limiting must not trust the spoofable leftmost X-Forwarded-For value');
assert.ok(edgeFunctionSource.includes('Deno.env.get("GITHUB_REPORTS_TOKEN")'), 'GitHub token must be read only from server-side secrets');
assert.ok(edgeFunctionSource.includes('api.github.com/repos/striran/BimehBan-Performance-Logs/contents/'), 'server must target the private report archive');
assert.ok(!clientSource.includes('GITHUB_REPORTS_TOKEN'), 'GitHub token must never be embedded in the browser client');
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (_) { res.writeHead(400); return res.end(); }
  const file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  });
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of [{ width: 320, height: 844 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.goto('http://127.0.0.1:' + port + '/docs/index.html#/settings', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.BBPerfDiag && window.BBAIHealthCenter, { timeout: 20000 });
      await page.waitForTimeout(150);
      const landingSettingsProbe = await page.evaluate(() => {
        const view = document.querySelector('#app .bb-settings-view.bb-settings-home');
        const legacy = view && view.querySelector('.bb-settings-original');
        return {
          view: !!view,
          legacyContentPresent: !!(legacy && legacy.querySelector('#bb-security-center #xset')),
          legacySections: legacy ? legacy.querySelectorAll('.card.sec').length : -1,
          decoratedPanels: legacy ? legacy.querySelectorAll('.bb-settings-panel').length : -1,
          decoratedControls: legacy ? legacy.querySelectorAll('.bb-control-tile').length : -1
        };
      });
      assert.equal(landingSettingsProbe.view, true, 'Settings landing page must render normally');
      assert.equal(landingSettingsProbe.legacyContentPresent, true, 'the lightweight sync/settings host must remain available for existing runtime hooks');
      assert.equal(landingSettingsProbe.legacySections, 0, 'the landing page must not build the hidden legacy settings sections');
      assert.equal(landingSettingsProbe.decoratedPanels, 0, 'hidden legacy panels must skip the expensive decoration pass on the landing page');
      assert.equal(landingSettingsProbe.decoratedControls, 0, 'hidden legacy controls must not be rebuilt into visual tiles on the landing page');
      await page.locator('[data-a="bbsettingscat"][data-cat="appearance"]').click();
      await page.waitForFunction(() => document.querySelector('#app .bb-settings-view[data-category="appearance"]'));
      const categorySettingsProbe = await page.evaluate(() => {
        const view = document.querySelector('#app .bb-settings-view[data-category="appearance"]');
        const panel = view && view.querySelector('#s1');
        return {
          decoratedPanels: view ? view.querySelectorAll('.bb-settings-panel').length : 0,
          decoratedControls: view ? view.querySelectorAll('.bb-control-tile').length : 0,
          headingRole: panel && panel.querySelector(':scope > .bb-settings-panel-head')?.getAttribute('role')
        };
      });
      assert.ok(categorySettingsProbe.decoratedPanels >= 8, 'category view must still decorate all existing settings panels');
      assert.ok(categorySettingsProbe.decoratedControls >= 5, 'existing settings controls must retain their premium visual tiles');
      assert.equal(categorySettingsProbe.headingRole, 'button', 'collapsible setting headings must retain their keyboard-accessible role');
      await page.locator('[data-a="bbsettingssection"][data-section="appearance-ui"]').click();
      await page.waitForFunction(() => document.querySelector('#app #s1.bb-settings-panel.bb-nested-direct'));
      assert.equal(await page.locator('#app #s1 [data-appearance-control="theme"]').count(), 1, 'the nested Appearance workspace must retain its live theme control');
      await page.locator('[data-a="bbsettingssectionback"]').click();
      await page.waitForFunction(() => document.querySelector('#app .bb-settings-view[data-category="appearance"]'));
      await page.locator('[data-a="bbsettingsback"]').click();
      await page.waitForFunction(() => document.querySelector('#app .bb-settings-view.bb-settings-home'));
      assert.equal(await page.locator('#bbpd-panel').count(), 0, 'diagnostics panel must not be injected into Settings');
      assert.equal(await page.locator('#bb-ai-launcher').count(), 1, 'AI health center launcher must be available on phone and desktop');
      assert.equal(await page.locator('#top .ta #bb-ai-launcher').count(), 1, 'assistant launcher must be in the fixed top action bar');
      assert.equal(await page.locator('#bb-ai-launcher').evaluate(el => el.nextElementSibling && el.nextElementSibling.id === 'thb'), true, 'assistant launcher must sit immediately beside the theme toggle');
      assert.equal(await page.locator('#bb-ai-launcher').evaluate(el => getComputedStyle(el).position), 'relative', 'assistant launcher must no longer float over page content');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, 'the assistant top-bar control must not introduce horizontal page overflow');
      assert.equal(await page.evaluate(() => typeof window.fbGetToken === 'function' && typeof window.fbConfig === 'function'), true, 'the app Firebase auth helpers must be available to the isolated AI center');

      // Customer operations live in the app's private IIFE. The only public
      // surface is a bounded opt-in timing bridge; no record data is exposed.
      const customerProbeAvailability = await page.evaluate(() => ({
        available: !!(window.__BBPerfOperations &&
          typeof window.__BBPerfOperations.start === 'function' &&
          typeof window.__BBPerfOperations.active === 'function')
      }));
      assert.equal(customerProbeAvailability.available, true, 'private customer diagnostics bridge must be available');
      await page.evaluate(() => window.BBPerfDiag.start());
      await page.evaluate(() => { location.hash = '#/dashboard'; });
      await page.waitForFunction(() => !!document.querySelector('#app .bb-executive-dashboard'));
      await page.evaluate(() => { location.hash = '#/reminders'; });
      await page.waitForFunction(() => !!document.querySelector('#app .bb-reminders-page'));
      await page.evaluate(() => { location.hash = '#/customers'; });
      await page.waitForFunction(() =>
        (document.querySelector('#ptitle')?.textContent || '').includes('مشتری') &&
        document.querySelectorAll('#app .bb-customer-card').length > 0
      );

      const customerLayoutProbe = await page.evaluate(() => {
        const workspace = document.querySelector('#app .bb-customer-workspace');
        const kpiGrid = workspace && workspace.querySelector('.bb-customer-kpis');
        const kpis = Array.from(workspace ? workspace.querySelectorAll('.bb-customer-kpi') : []);
        const customerCards = Array.from(workspace ? workspace.querySelectorAll('.bb-customer-results .bb-customer-card') : []).slice(0, 8);
        const rect = element => { const r = element.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
        const overlaps = (a,b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        const kpiRects = kpis.map(rect), cardRects = customerCards.map(rect);
        const hasOverlap = list => list.some((a,i)=>list.slice(i+1).some(b=>overlaps(a,b)));
        const bounds = workspace ? rect(workspace) : null;
        return {
          count:kpis.length,
          columns:kpiGrid ? getComputedStyle(kpiGrid).gridTemplateColumns.split(' ').length : 0,
          kpiOverlap:hasOverlap(kpiRects),
          kpiOutside:kpiRects.some(r=>!bounds||r.width<=0||r.height<=0||r.left<bounds.left-1||r.right>bounds.right+1),
          cardOverlap:hasOverlap(cardRects),
          cardCount:customerCards.length,
          pageWidth:document.documentElement.scrollWidth,
          viewportWidth:document.documentElement.clientWidth
        };
      });
      assert.equal(customerLayoutProbe.count,4,'all four customer overview cards must be rendered');
      assert.equal(customerLayoutProbe.kpiOverlap,false,'customer overview KPI cards must never overlap');
      assert.equal(customerLayoutProbe.kpiOutside,false,'customer overview KPI cards must stay inside the customer workspace');
      assert.equal(customerLayoutProbe.cardOverlap,false,'customer result cards must not overlap');
      assert.ok(customerLayoutProbe.cardCount>0,'customer result cards must remain visible');
      assert.ok(customerLayoutProbe.pageWidth<=customerLayoutProbe.viewportWidth+1,'the full customer screen must not overflow horizontally: '+JSON.stringify(customerLayoutProbe));
      assert.equal(customerLayoutProbe.columns,viewport.width<=767?2:4,'customer KPI columns must adapt to the viewport');
      const customerCard = page.locator('#app .bb-customer-card').first();
      const customerName = await customerCard.locator('.bb-customer-card-identity>b').innerText();
      await page.locator('#cq').fill(customerName.slice(0, 3));
      await customerCard.locator('.bb-customer-open').click();
      await page.waitForFunction(() => !!document.querySelector('#dwr.open .bb-customer-drawer'));
      await page.evaluate(() => window.BBPerfDiag.stop());
      const customerOperationProbe = await page.evaluate(() => {
        const report = window.BBPerfDiag.report();
        const events = report.events.filter(event =>
          (event.type === 'render' || event.type === 'slow-render') &&
          typeof event.detail.caller === 'string' &&
          event.detail.caller.indexOf('operation:') === 0
        );
        const callers = Array.from(new Set(events.map(event => event.detail.caller)));
        const labels = Array.from(new Set(events.map(event => event.detail.page)));
        return {
          callers,
          labels,
          operationCalls: report.summary.operationCalls,
          slowOperations: report.summary.slowOperations,
          restored: !window.__BBPerfOperations.active(),
          moneyBridgeRestored: !window.__BBPerfMoneyOperations.active()
        };
      });
      for (const name of ['pCustomers','custResults','refreshCust','filtered','drawDrawer']) {
        assert.ok(customerOperationProbe.callers.includes('operation:' + name),
          'diagnostics must time the real customer operation: ' + name + ' / ' + JSON.stringify(customerOperationProbe));
      }
      for (const name of ['xafter','applyCurrencyLabels','refreshMoneyWords','bbApplyDashboardLayout','bbBindOrderEditors','fab','bbTrafficCentralStart','decorateMoney']) {
        assert.ok(customerOperationProbe.callers.includes('operation:' + name),
          'diagnostics must time the render phase: ' + name + ' / ' + JSON.stringify(customerOperationProbe));
      }
      for (const name of ['page:dashboard','page:reminders','page:customers','navs','bbInvalidateRenderCaches']) {
        assert.ok(customerOperationProbe.callers.includes('operation:' + name),
          'diagnostics must time page generation and pre-render phases: ' + name + ' / ' + JSON.stringify(customerOperationProbe));
      }
      assert.ok(['داشبورد','یادآوری‌ها','مشتریان'].every(label => customerOperationProbe.labels.includes(label)),
        'per-page render operations must retain their route attribution: ' + JSON.stringify(customerOperationProbe));
      assert.ok(customerOperationProbe.operationCalls >= customerOperationProbe.callers.length,
        'operation summary must include the instrumented customer functions');
      assert.equal(customerOperationProbe.restored, true, 'stopping diagnostics must restore the private customer functions');
      assert.equal(customerOperationProbe.moneyBridgeRestored, true, 'stopping diagnostics must restore the private money decorator');
      await page.evaluate(() => { location.hash = '#/settings'; });
      await page.waitForFunction(() => !!document.querySelector('#app .bb-settings-view.bb-settings-home'));

      await page.evaluate(() => {
        window.fbGetToken = () => Promise.resolve('mock-firebase-id-token');
        window.fbConfig = () => ({ apiKey:'AIzaSyMockFirebasePublicWebKeyForBrowserTests0000' });
      });
      const aiRequestId = '00000000-0000-4000-8000-000000000001';
      const aiCreatedAt = new Date().toISOString();
      const aiMessages = [];
      const aiRequest = { id:aiRequestId, title:'درخواست تست تاریخچه مشترک', status:'queued', created_at:aiCreatedAt, updated_at:aiCreatedAt, latest_message_at:aiCreatedAt };
      await page.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-requests', async route => {
        const request = route.request();
        if (request.method() === 'OPTIONS') {
          return route.fulfill({ status:200, headers:{ 'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization, apikey, content-type, x-client-info, x-firebase-api-key', 'access-control-allow-methods':'POST, OPTIONS' }, body:'ok' });
        }
        const payload = request.postDataJSON();
        let data;
        if (payload.action === 'create') {
          aiMessages.push({ id:'mock-message-1', role:'user', content:payload.content, created_at:new Date().toISOString() });
          data = { ok:true, request:aiRequest, messages:aiMessages.slice(), events:[] };
        } else if (payload.action === 'list') {
          data = { ok:true, requests:[aiRequest] };
        } else if (payload.action === 'detail') {
          data = { ok:true, request:aiRequest, messages:aiMessages.slice(), events:[] };
        } else if (payload.action === 'message') {
          aiMessages.push({ id:'mock-message-' + (aiMessages.length + 1), role:'user', content:payload.content, created_at:new Date().toISOString() });
          data = { ok:true, request:aiRequest, message:aiMessages[aiMessages.length - 1], event:{} };
        } else {
          data = { ok:false, error:'unsupported_action' };
        }
        return route.fulfill({ status:payload.action === 'list' || payload.action === 'detail' ? 200 : 201, contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:JSON.stringify(data) });
      });
      await page.locator('#bb-ai-launcher').click();
      assert.equal(await page.locator('#bb-ai-overlay.open').count(), 1, 'AI health center dialog must open');
      await page.waitForTimeout(120);
      const composerUi = await page.evaluate(() => {
        const title = document.querySelector('#bb-ai-title');
        const folder = document.querySelector('#bb-ai-folder');
        const titleStyle = title ? getComputedStyle(title) : null;
        const folderStyle = folder ? getComputedStyle(folder) : null;
        return {
          focusedRequest: document.activeElement === document.querySelector('#bb-ai-input'),
          titleRadius: titleStyle && titleStyle.borderRadius,
          folderRadius: folderStyle && folderStyle.borderRadius,
          titleBorder: titleStyle && titleStyle.borderTopColor,
          folderBorder: folderStyle && folderStyle.borderTopColor,
          titleBackground: titleStyle && titleStyle.backgroundColor,
          folderBackground: folderStyle && folderStyle.backgroundColor
        };
      });
      assert.equal(composerUi.focusedRequest, false, 'opening the AI Center must not focus the request textarea or trigger the mobile keyboard');
      assert.equal(composerUi.titleRadius, composerUi.folderRadius, 'title input must match the neighboring composer field radius');
      assert.equal(composerUi.titleBorder, composerUi.folderBorder, 'title input must match the neighboring composer field border');
      assert.equal(composerUi.titleBackground, composerUi.folderBackground, 'title input must match the neighboring composer field background');
      assert.equal(await page.locator('#bb-ai-tabs [data-bb-ai-tab="chat"]').count(), 1, 'chat tab must be available');
      assert.equal(await page.locator('#bb-ai-tabs [data-bb-ai-tab="diagnostics"]').count(), 1, 'integrated diagnostics tab must be available');
      await page.locator('#bb-ai-input').fill('تست تاریخچه مشترک');
      await page.locator('#bb-ai-submit').click();
      await page.waitForFunction(() => /در صف بررسی/.test(document.querySelector('#bb-ai-body')?.innerText || ''));
      assert.equal(await page.evaluate(() => window.BBAIHealthCenter.getLocalHistory().length), 1, 'request must keep a local recovery copy');
      assert.ok(await page.locator('#bb-ai-body').innerText().then(text => text.includes('درخواست شما')), 'created server request must render in the chat');
      await page.locator('#bb-ai-tabs [data-bb-ai-tab="history"]').click();
      await page.waitForFunction(() => document.querySelectorAll('.bb-ai-history-item').length === 1);
      assert.ok(await page.locator('.bb-ai-history-item').innerText().then(text => text.includes('تاریخچه مشترک')), 'history must label the server-backed item');
      await page.locator('.bb-ai-history-item').click();
      await page.waitForFunction(() => document.querySelector('#bb-ai-body')?.innerText.includes('تست تاریخچه مشترک'));
      await page.locator('#bb-ai-input').fill('پیام پیگیری آزمایشی');
      await page.locator('#bb-ai-submit').click();
      await page.waitForFunction(() => document.querySelector('#bb-ai-body')?.innerText.includes('پیام پیگیری آزمایشی'));
      await page.locator('#bb-ai-tabs [data-bb-ai-tab="diagnostics"]').click();
      await page.waitForFunction(() => document.querySelector('#bbpd-panel'), { timeout: 10000 });
      assert.equal(await page.locator('#bbpd-panel').count(), 1, 'diagnostics panel must mount inside the AI Center');
      assert.equal(await page.locator('[data-pd-version]').innerText(), 'نسخه ابزار 1.6.0', 'diagnostics tool version must be readable in the panel');
      assert.equal(await page.locator('#bb-ai-overlay.open').count(), 1, 'diagnostics must be interactive while the AI Center is open');
      assert.equal(await page.locator('[data-pd-diagnosis]').count(), 1, 'quick diagnosis area must be visible in the integrated panel');
      await page.locator('[data-pd-start]').click();
      await page.waitForFunction(() => window.BBPerfDiag.active);
      await page.evaluate(() => window.BBPerfDiag.recordSyncPhase('trackLocal.trackData', 17.5));
      const loafSupported = await page.evaluate(() => (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes || []).includes('long-animation-frame'));
      if (loafSupported) {
        await page.evaluate(() => {
          const trigger = document.createElement('button');
          trigger.addEventListener('click', function bbpdLoafSyntheticHandler() {
            const started = performance.now();
            while (performance.now() - started < 85) {}
          });
          document.body.appendChild(trigger);
          trigger.click();
          trigger.remove();
        });
        await page.waitForFunction(() => window.BBPerfDiag.report().events.some(e => e.type === 'long-animation-frame'), { timeout: 5000 });
        const loafSample = await page.evaluate(() => {
          const report = window.BBPerfDiag.report();
          return {
            frames: report.events.filter(e => e.type === 'long-animation-frame'),
            scripts: report.events.filter(e => e.type === 'long-frame-script'),
            support: report.events.find(e => e.type === 'long-frame-support')
          };
        });
        assert.ok(loafSample.frames.length > 0, 'supported Chrome must report long animation frames');
        assert.ok(loafSample.frames.some(e => e.detail.durationMs >= 50), 'LoAF events must retain the measured frame duration');
        assert.equal(loafSample.support?.detail?.supported, true, 'LoAF support detection must be explicit');
        for (const script of loafSample.scripts) {
          assert.ok(typeof script.detail.source === 'string' && script.detail.source.length <= 120, 'script attribution source must be bounded and sanitized');
          assert.ok(typeof script.detail.function === 'string' && script.detail.function.length <= 100, 'script function attribution must be bounded');
        }
      }
      await page.waitForTimeout(120); // Exclude the click/start update from the DOM-mutation baseline.
      const panelMutationCount = await page.evaluate(() => window.BBPerfDiag.report().events.filter(e => e.type === 'dom-batch').length);
      await page.evaluate(() => {
        const metrics = document.querySelector('#bbpd-panel [data-pd-metrics]');
        metrics.innerHTML = '<div>diagnostics-only-test</div>';
      });
      await page.waitForTimeout(80);
      const panelMutationCountAfter = await page.evaluate(() => window.BBPerfDiag.report().events.filter(e => e.type === 'dom-batch').length);
      assert.equal(panelMutationCountAfter, panelMutationCount, 'diagnostics panel mutations must not be counted as application DOM churn');
      await page.evaluate(() => window.render());
      await page.waitForTimeout(80);
      const measuredEvents = await page.evaluate(() => window.BBPerfDiag.report().events.filter(e => e.type === 'render' || e.type === 'slow-render'));
      assert.ok(measuredEvents.length > 0, 'actual app render calls must be measured through the lexical render binding');
      assert.ok(measuredEvents.some(e => typeof e.detail.caller === 'string' && /@L[0-9]+/.test(e.detail.caller)), 'measured renders must retain a sanitized caller chain');
      const domTrace = await page.evaluate(() => window.BBPerfDiag.report().events.filter(e => e.type === 'dom-batch').slice(-1)[0]);
      assert.ok(domTrace && typeof domTrace.detail.roots === 'string' && domTrace.detail.roots.length > 0, 'DOM batches must identify structural roots without reading user content');
      await page.evaluate(() => {
        window.__err(new Error('synthetic diagnostic test error'));
        window.dispatchEvent(new ErrorEvent('error', { message: 'synthetic window error', filename: 'http://127.0.0.1/test.js', lineno: 7, colno: 2 }));
        document.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
      await page.locator('[data-pd-stop]').click();
      const result = await page.evaluate(() => window.BBPerfDiag.report());
      assert.ok(result.events.some(e => e.type === 'app-reported-error'), 'app-level errors must be captured');
      assert.ok(result.events.some(e => e.type === 'javascript-error'), 'window errors must be captured');
      assert.ok(result.events.some(e => e.type === 'session-start'), 'session start must be traced');
      assert.ok(result.events.some(e => e.type === 'session-stop'), 'session stop must be traced');
      assert.ok(result.events.some(e => e.type === 'sync-phase' && e.detail.phase === 'trackLocal.trackData' && e.detail.durationMs === 17.5), 'sync phase timing must be captured locally');
      assert.ok(result.events.some(e => e.type === 'scroll' && e.detail.region === 'document'), 'scroll events must identify the structural scroll region');
      assert.ok(Array.isArray(result.diagnosis) && result.diagnosis.length > 0, 'report must include quick evidence-based diagnosis');
      assert.equal(result.privacy.fieldValuesCaptured, false);
      assert.ok(!JSON.stringify(result).includes('synthetic diagnostic test error'), 'arbitrary error text must be redacted');
      assert.equal(result.privacy.customerOrPolicyDataCaptured, false);

      assert.equal(result.privacy.automaticUpload, false);
      let uploadedPayload = null;
      let uploadAttempt = 0;
      await page.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/receive-performance-report', async route => {
        if (route.request().method() === 'OPTIONS') {
          return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' }, body: 'ok' });
        }
        uploadedPayload = route.request().postDataJSON();
        uploadAttempt++;
        const archiveResult = uploadAttempt === 1
          ? { githubArchived: true, githubStatus: 'archived' }
          : { githubArchived: false, githubStatus: 'not_configured' };
        return route.fulfill({ status: 201, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, reportId: 'test-report-id', receivedAt: new Date().toISOString(), ...archiveResult }) });
      });
      page.on('dialog', dialog => dialog.accept());
      await page.locator('[data-pd-send]').click();
      await page.waitForFunction(() => /بایگانی شد/.test(document.querySelector('[data-pd-upload-status]')?.textContent || ''));
      assert.ok(uploadedPayload, 'secure upload button must POST a report after explicit confirmation');
      assert.equal(uploadedPayload.schemaVersion, 2);
      assert.equal(uploadedPayload.tool.version, '1.6.0', 'the sanitizer must preserve the actual client diagnostics version');
      assert.equal(uploadedPayload.environment.userAgent, 'Chrome', 'browser family must be sent as a bounded enum');
      assert.equal(uploadedPayload.environment.platform, 'Linux', 'OS family must be sent separately from browser family');
      assert.ok(uploadedPayload.events.every(e => typeof e.page === 'string' && !/https?:|@|\\d{7}/.test(e.page)), 'uploaded page labels must be category-only');
      assert.ok(!JSON.stringify(uploadedPayload).includes('synthetic diagnostic test error'), 'uploaded report must omit arbitrary error text');
      assert.ok(!JSON.stringify(uploadedPayload).includes('stack'), 'uploaded report must omit stack traces');
      assert.ok(uploadedPayload.events.some(e => e.detail && typeof e.detail.caller === 'string'), 'uploaded render events must retain only sanitized caller labels');
      assert.ok(uploadedPayload.events.some(e => e.type === 'sync-phase' && e.detail.phase === 'trackLocal.trackData' && e.detail.durationMs === 17.5), 'uploaded reports must retain sanitized sync phase durations');
      assert.ok(uploadedPayload.events.every(e => !e.detail || !e.detail.roots || /^[A-Za-z0-9_.#>|:@ -]{1,220}$/.test(e.detail.roots)), 'uploaded DOM roots must remain structural and bounded');
      await page.locator('[data-pd-send]').click();
      await page.waitForFunction(() => /قبلاً از همین نشست ارسال شده/.test(document.querySelector('[data-pd-upload-status]')?.textContent || ''));
      assert.equal(uploadAttempt, 1, 'a successful session must not be uploaded twice from the same page');
      await page.locator('#bb-ai-close').click();
      assert.equal(await page.locator('#bb-ai-overlay.open').count(), 0, 'dialog must close cleanly');

      // A full navigation while recording must preserve and upload the just-finished
      // session from sessionStorage rather than sending a new empty page instance.
      await page.evaluate(() => window.BBPerfDiag.start());
      // The scroll recorder intentionally throttles events to one per 250 ms.
      // Let the prior test session's last scroll leave that window before
      // generating the event whose persistence this section verifies.
      await page.waitForTimeout(280);
      await page.evaluate(() => {
        document.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
      await page.waitForTimeout(120);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.BBPerfDiag && window.BBAIHealthCenter, { timeout: 20000 });
      await page.locator('#bb-ai-launcher').click();
      await page.locator('#bb-ai-tabs [data-bb-ai-tab="diagnostics"]').click();
      await page.waitForFunction(() => document.querySelector('#bbpd-panel'), { timeout: 10000 });
      await page.locator('[data-pd-send]').click();
      await page.waitForFunction(() => /بایگانی مخزن خصوصی GitHub هنوز پیکربندی نشده است/.test(document.querySelector('[data-pd-upload-status]')?.textContent || ''));
      assert.equal(uploadAttempt, 2, 'a newly recovered session must be uploaded after a page reload');
      assert.ok(uploadedPayload.session.startedAt, 'recovered session must retain its original start time');
      assert.ok(uploadedPayload.session.durationMs > 0, 'recovered session must retain its elapsed duration');
      assert.ok(uploadedPayload.events.some(e => e.type === 'session-start'), 'recovered upload must include session-start');
      assert.ok(uploadedPayload.events.some(e => e.type === 'scroll'), 'recovered upload must include recorded scroll activity');

      assert.equal(await page.locator('#bbpd-panel').count(), 1);
      assert.deepEqual(pageErrors, [], 'diagnostics must not cause uncaught browser errors');
      await context.close();
    }
    process.stdout.write('Performance diagnostics browser checks passed at phone and desktop viewports.\n');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.exitCode = 1;
});
