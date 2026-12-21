'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
(async()=>{
  const server=spawn('python3',['-m','http.server','4173','--directory','docs'],{stdio:'ignore'});
  let browser;
  try{
    let ready=false;
    for(let i=0;i<40;i++){
      try{const response=await fetch('http://127.0.0.1:4173/');if(response.ok){ready=true;break;}}catch(_){}
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.ok(ready,'local app server did not start');
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:4173/#/settings',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!window.BBSyncV3Core&&!!window.BBSyncV3Master&&!!window.BBSyncV3AppAdapter&&typeof window.bbV3Register==='function',{timeout:15000});
    assert.equal(await page.locator('#app').count(),1,'main app root is missing');
    assert.equal(await page.locator('[data-x="v3ready"]').count(),1,'incremental sync readiness control is missing');
    assert.equal(await page.locator('[data-x="v3pause"]').count(),1,'legacy pause control is missing');
    assert.equal(await page.locator('[data-x="v3activate"]').count(),1,'activation control is missing');
    assert.equal(await page.locator('[data-x="fbmasterlocal"]').count(),1,'safe master-device control is missing');
    assert.equal(await page.locator('#bbv3conflicts').count(),1,'conflict review area is missing');
    assert.deepEqual(errors,[],'browser raised JavaScript errors: '+errors.join('; '));
    console.log('Browser smoke passed: SPA booted, v3 and master modules loaded, master/rollout controls rendered, no page errors.');
  }finally{
    if(browser)await browser.close();
    server.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
