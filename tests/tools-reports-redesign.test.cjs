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
  for(const token of ["['customers','مشتریان']","['policies','بیمه‌نامه‌ها']","['installments','اقساط']","['renewals','تمدیدها']","['reminders','یادآوری‌ها']","['campaigns','کمپین‌ها و جشنواره‌ها']",'bbfDetail(rows,c.dataset)','function bbfCSV()','function bbfPrint()','bbflexdelete','bbflexsave','bbflexload','bbflexcsv','bbflexprint'])assert.ok(html.includes(token),'missing report feature '+token);
  for(const id of ['bbf-city','bbf-company','bbf-type','bbf-status','bbf-metric','bbf-group','bbf-chart'])assert.ok(html.includes("bbfOpts('"+id+"'"),'missing report filter '+id);
  assert.ok(html.includes("bbfText('bbf-query'"),'missing report query filter');
  for(const id of ['bbf-from','bbf-to'])assert.ok(html.includes("bbfDate('"+id+"'"),'missing report date filter '+id);
});
test('report builders use real customer/policy/installment/reminder/campaign sources and existing calculator',()=>{
  for(const token of ['D().customers.forEach','D().policies.forEach','rems().forEach','cmpCalc(cm)','p.installments||[]','r.premium','r.commission'])assert.ok(html.includes(token),'missing real data source '+token);
  for(const token of ['id="tl-goal"','id="cv-p"','id="cv-d"','id="cv-n"','id="cv-out"','data-a="csv"'])assert.ok(html.includes(token),'previous utility missing '+token);
  assert.ok(html.includes('ST.settings.bbReportPresets'),'existing saved reports must be preserved');
});
test('report CSV exports detail rows with spreadsheet formula guard and safe current-currency amounts',()=>{
  assert.ok(html.includes('test(v))v='),'CSV formula cells must be neutralized before export');
  assert.ok(html.includes('displayAmount(v||0)'),'money cells must use the active currency display');
  assert.ok(html.includes("a.download='bimehban-'+r.cfg.dataset+'-report-'"),'detail report download name must identify dataset');
  assert.ok(sw.includes('bimehban-pro-enterprise-v76-tools-reports-professional'));
});
