'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../docs/sync-v3-app.js'),'utf8');

test('Firebase reconnect never starts v3 migration merely because legacy sync is paused',()=>{
  assert.match(source,/if\(FB\.v3Active\)return activate\(\)\.then\(function\(\)\{return result;\}\);/);
  assert.doesNotMatch(source,/if\(FB\.v3Active\s*\|\|\s*FB\.v3Paused\)return activate\(/);
});

test('v3 local saves retain the existing app change-tracking hook before persistence',()=>{
  const block=source.match(/save=function\(\)\{([\s\S]*?)\n  \};root\.save=save;/);
  assert.ok(block,'v3 save wrapper must exist');
  assert.match(block[1],/try\{xtrack\(\);\}catch\(e\)\{\}\s*_save\(\);/);
  assert.ok(block[1].indexOf('xtrack()')<block[1].indexOf('_save()'));
});
