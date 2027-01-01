'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const server = spawn('python3', ['-m', 'http.server', '4173', '--directory', 'docs'], { stdio: 'ignore' });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try { const response = await fetch('http://127.0.0.1:4173/'); if (response.ok) { ready = true; break; } } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(ready, 'app shell did not start');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(() => { window.__BB_TEST_MODE__ = true; });

    await page.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback', async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: {
          'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-firebase-api-key'
        }});
        return;
      }
      const body = route.request().postDataJSON();
      const payload = body.action === 'dashboard'
        ? { ok: true, campaigns: [], invitations: [], responses: [], cases: [], preferences: [] }
        : body.action === 'settings'
          ? { ok: true, provider: 'unconfigured', configured: false }
          : { ok: true };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-firebase-api-key'
        },
        body: JSON.stringify(payload)
      });
    });

    await page.goto('http://127.0.0.1:4173/#/reminders', { waitUntil: 'domcontentloaded' });
    await page.locator('#bn>.bi[data-p="customer-feedback"]').waitFor({ state: 'attached', timeout: 15000 });
    await page.evaluate(() => {
      window.fbGetToken = async () => 'customer-feedback-navigation-test-token';
      window.fbConfig = () => ({ apiKey: 'customer-feedback-navigation-test-key' });
    });

    // A single tap from an ordinary page must open the hyphenated route directly.
    await page.locator('#bn>.bi[data-p="customer-feedback"]').evaluate(el => el.click());
    await page.waitForFunction(() => location.hash === '#/customer-feedback', null, { timeout: 5000 });
    await page.locator('#app .bb-customer-feedback .bb-cf-tabs').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal((await page.locator('#ptitle').textContent()).trim(), 'صدای مشتری');
    assert.equal(await page.locator('#bn>.bi[data-p="customer-feedback"][aria-current="page"]').count(), 1,
      'Customer Voice must be the active main navigation destination after one click');

    async function openTab(tab) {
      await page.locator('#app .bb-cf-tabs [data-cf-action="tab"][data-tab="' + tab + '"]').click();
      await page.waitForFunction(tabName => location.hash === '#/customer-feedback/' + tabName, tab);
      await page.waitForFunction(tabName => {
        const active = document.querySelector('#app .bb-cf-tabs [data-cf-action="tab"][aria-current="page"]');
        return !!active && active.getAttribute('data-tab') === tabName && active.getAttribute('aria-pressed') === 'true';
      }, tab);
      try {
        await page.waitForFunction(tabName => {
          const nav=document.querySelector('#app .bb-cf-tabs'),active=nav&&nav.querySelector('button.active');
          if(!nav||!active)return false;
          const n=nav.getBoundingClientRect(),a=active.getBoundingClientRect();
          return Math.abs((a.left+a.width/2)-(n.left+n.width/2))<5;
        }, tab, {timeout:5000});
      } catch (error) {
        console.log('CUSTOMER_VOICE_TAB_CENTER_DEBUG', await page.locator('#app .bb-cf-tabs').evaluate(nav => {
          const active=nav.querySelector('button.active'),n=nav.getBoundingClientRect(),a=active&&active.getBoundingClientRect();
          return {direction:getComputedStyle(nav).direction,scrollLeft:nav.scrollLeft,scrollWidth:nav.scrollWidth,clientWidth:nav.clientWidth,nav:{left:n.left,right:n.right,center:n.left+n.width/2},active:a&&{left:a.left,right:a.right,center:a.left+a.width/2},hash:location.hash};
        }));
        throw error;
      }
    }

    await openTab('campaigns');
    await page.locator('#app [data-cf-action="new-campaign"]').click();
    await page.waitForFunction(() => location.hash === '#/customer-feedback/campaigns/new');
    await page.locator('#app #bb-cf-campaign-form').waitFor({state:'visible',timeout:5000});
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/customer-feedback/campaigns');
    await openTab('contacts');
    await openTab('analytics');
    await openTab('settings');
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/customer-feedback/analytics');

    const activeStyles = await page.locator('#app .bb-cf-tabs [data-tab="analytics"]').evaluate(el => ({
      backgroundImage: getComputedStyle(el).backgroundImage,
      borderColor: getComputedStyle(el).borderTopColor,
      ariaCurrent: el.getAttribute('aria-current'),
      className: el.className
    }));
    assert.match(activeStyles.backgroundImage, /linear-gradient/,
      'active Customer Voice tab must have a distinctive gradient surface');
    assert.equal(activeStyles.ariaCurrent, 'page');
    assert.match(activeStyles.className, /active/);

    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/customer-feedback/contacts');
    assert.equal(await page.locator('#app .bb-cf-tabs [data-tab="contacts"][aria-current="page"]').count(), 1,
      'hardware/browser Back must return one tab at a time');
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/customer-feedback/campaigns');
    assert.equal(await page.locator('#app .bb-cf-tabs [data-tab="campaigns"][aria-current="page"]').count(), 1);
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/customer-feedback');
    assert.equal(await page.locator('#app .bb-cf-tabs [data-tab="overview"][aria-current="page"]').count(), 1);
    await page.goBack();
    await page.waitForFunction(() => location.hash === '#/reminders');
    await page.locator('#app .bb-reminders-page').waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(pageErrors, [], 'navigation must not produce JavaScript runtime errors: ' + pageErrors.join('; '));
    console.log('PASS: one-tap Customer Voice navigation, persistent active tab styling, deep tab history and stepwise Back behavior.');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
