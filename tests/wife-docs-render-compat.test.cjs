'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.join(__dirname,'../docs/index.html'),'utf8');
const sw=fs.readFileSync(path.join(__dirname,'../docs/service-worker.js'),'utf8');
const initMatch=html.match(/<script id="bb-wife-doc-render-compat-init">([\\s\\S]*?)<\\/script>/);
const cssMatch=html.match(/<style id="bb-wife-doc-render-compat-css">([\\s\\S]*?)<\\/style>/);

function compatEnabled(deviceId,userAgent,width){
  const classes=new Set();
  const context={
    localStorage:{getItem:key=>key==='bb_sync_v3_device'?deviceId:null},
    window:{innerWidth:width,matchMedia:query=>({matches:width<768})},
    navigator:{userAgent},
    document:{documentElement:{classList:{add:name=>classes.add(name)}}}
  };
  vm.runInNewContext(initMatch[1],context);
  return classes.has('bb-wife-doc-render-compat');
}

test('wife-device docs renderer fallback is limited to the intended Android phone',()=>{
  assert.ok(initMatch,'early device-scoped compatibility initializer must exist');
  assert.equal(compatEnabled('e41a845d179a8281facb232b20a993ab','Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile',411),true);
  assert.equal(compatEnabled('9d0692b033acf4b95deda03d98af41d0','Mozilla/5.0 (Linux; Android 10) Chrome/130 Mobile',411),false);
  assert.equal(compatEnabled('e41a845d179a8281facb232b20a993ab','Mozilla/5.0 (Windows NT 10.0) Chrome/130',1366),false);
  assert.equal(compatEnabled('e41a845d179a8281facb232b20a993ab','Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',390),false);
});

test('docs-only compatibility mode disables transform and opacity entry effects without changing other pages',()=>{
  assert.ok(cssMatch,'targeted docs compatibility stylesheet must exist');
  const css=cssMatch[1];
  assert.ok(css.includes('#app .bb-doc-page [data-st]'));
  assert.ok(css.includes('animation:none!important'));
  assert.ok(css.includes('opacity:1!important'));
  assert.ok(css.includes('transform:none!important'));
  assert.ok(css.includes('.bb-doc-type:hover'));
  assert.ok(css.includes('.bb-doc-item-modern:hover'));
  assert.ok(!css.includes('#app [data-st]'),'the fallback must not disable transitions across the whole app');
  assert.ok(sw.includes('bimehban-pro-enterprise-v140-customer-360-dossier-r291'));
  assert.ok(html.includes("var BB_APP_VERSION='14.0.70';"));
  assert.ok(html.includes("service-worker.js?v=sw-r291"));
});
