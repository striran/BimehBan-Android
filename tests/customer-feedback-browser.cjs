'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const server = spawn('python3', ['-m', 'http.server', '4174', '--directory', 'docs'], { stdio: 'ignore' });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try { const response = await fetch('http://127.0.0.1:4174/feedback.html'); if (response.ok) { ready = true; break; } } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(ready, 'public survey page did not start');
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const received = [];
    await page.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback', async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: {
          'Access-Control-Allow-Origin': 'http://127.0.0.1:4174',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'apikey, content-type'
        }});
        return;
      }
      const body = route.request().postDataJSON();
      received.push(body);
      const payload = body.action === 'public_view'
        ? { ok: true, alreadyAnswered: false, title: 'صدای مشتری بیمه‌بان', intro: 'نظر شما به بهتر شدن خدمات کمک می‌کند.', questions: [{id:'overall'},{id:'consultation'},{id:'followup'},{id:'nps'},{id:'comment'}] }
        : body.action === 'public_submit'
          ? { ok: true, message: 'پاسخ آزمایشی با موفقیت ثبت شد.' }
          : { ok: true, message: 'درخواست لغو دریافت پیامک ثبت شد.' };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4174', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'apikey, content-type' },
        body: JSON.stringify(payload)
      });
    });
    const token = 'a'.repeat(64);
    await page.goto('http://127.0.0.1:4174/feedback.html?t=' + token, { waitUntil: 'domcontentloaded' });
    await page.locator('#survey-form').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#survey-title').textContent(), 'صدای مشتری بیمه‌بان');
    for (const question of ['overall','consultation','followup','nps','comment']) {
      assert.equal(await page.locator('[data-survey-question="'+question+'"]').isVisible(), true);
    }
    assert.equal(await page.locator('[data-rating="overall"] .star').count(), 5);
    assert.equal(await page.locator('#nps-scale button').count(), 11);
    await page.locator('[data-rating="overall"] [data-star="5"]').click();
    await page.locator('[data-rating="consultation"] [data-star="4"]').click();
    await page.locator('[data-rating="followup"] [data-star="3"]').click();
    await page.locator('#nps-scale [data-nps="10"]').click();
    await page.locator('#comment').fill('پاسخ آزمایشی از مرورگر موبایل');
    await page.locator('#submit').click();
    await page.getByText('سپاس از همراهی شما', { exact: true }).waitFor({ timeout: 10000 });
    const submit = received.find(item => item.action === 'public_submit');
    assert.ok(submit, 'a public_submit request must be sent');
    assert.equal(submit.overallRating, 5);
    assert.equal(submit.consultationRating, 4);
    assert.equal(submit.followupRating, 3);
    assert.equal(submit.npsScore, 10);
    assert.equal(submit.comment, 'پاسخ آزمایشی از مرورگر موبایل');
    assert.equal(await page.locator('#survey-form').isHidden(), true, 'the completed form must not be submitted twice');
    assert.equal(await page.locator('#optout').isHidden(), false, 'the opt-out link remains available after submitting a response');
    assert.equal(received.filter(item => item.action === 'public_submit').length, 1);
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#optout').click();
    await page.getByText('درخواست شما ثبت شد').waitFor({ timeout: 10000 });
    assert.equal(received.filter(item => item.action === 'public_optout').length, 1);

    const completedPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    await completedPage.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4174', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'apikey, content-type' },
        body: JSON.stringify({ ok: true, alreadyAnswered: true, title: 'صدای مشتری' })
      });
    });
    await completedPage.goto('http://127.0.0.1:4174/feedback.html?t=' + 'b'.repeat(64), { waitUntil: 'domcontentloaded' });
    await completedPage.getByText('پاسخ شما قبلاً ثبت شده است').waitFor({ timeout: 10000 });
    assert.equal(await completedPage.locator('#survey-form').isHidden(), true);
    assert.equal(await completedPage.locator('#optout').isHidden(), false, 'a previously answered customer can still opt out');

    const selectivePage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    await selectivePage.route('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/customer-feedback', async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: {'Access-Control-Allow-Origin':'http://127.0.0.1:4174','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'apikey, content-type'} });
        return;
      }
      await route.fulfill({ status: 200, contentType:'application/json', headers:{'Access-Control-Allow-Origin':'http://127.0.0.1:4174','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'apikey, content-type'}, body:JSON.stringify({ok:true,alreadyAnswered:false,title:'نظرسنجی انتخابی',intro:'سؤال‌های انتخاب‌شده',questions:[{id:'overall'},{id:'nps'}]}) });
    });
    await selectivePage.goto('http://127.0.0.1:4174/feedback.html?t='+'c'.repeat(64),{waitUntil:'domcontentloaded'});
    await selectivePage.locator('#survey-form').waitFor({state:'visible',timeout:10000});
    assert.equal(await selectivePage.locator('[data-survey-question="overall"]').isVisible(),true);
    assert.equal(await selectivePage.locator('[data-survey-question="nps"]').isVisible(),true);
    assert.equal(await selectivePage.locator('[data-survey-question="consultation"]').isHidden(),true);
    assert.equal(await selectivePage.locator('[data-survey-question="followup"]').isHidden(),true);
    assert.equal(await selectivePage.locator('[data-survey-question="comment"]').isHidden(),true);

    const invalidPage = await browser.newPage();
    await invalidPage.goto('http://127.0.0.1:4174/feedback.html?t=bad', { waitUntil: 'domcontentloaded' });
    await invalidPage.getByText('لینک معتبر نیست').waitFor({ timeout: 10000 });
    console.log('PASS: mobile survey layout, ratings, NPS, comment, success state, duplicate protection and invalid-token state.');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
