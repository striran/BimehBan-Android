(function () {
  'use strict';
  var KEY = 'bb-ai-health-center-local-v1';
  var root = null;
  var launcher = null;
  var activeTab = 'chat';
  var activeId = null;
  var busy = false;

  function readItems() {
    try {
      var value = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(value) ? value.slice(0, 40) : [];
    } catch (_) { return []; }
  }
  function writeItems(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items.slice(0, 40))); return true; }
    catch (_) { return false; }
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch];
    });
  }
  function formatDate(value) {
    try { return new Intl.DateTimeFormat('fa-IR', { dateStyle:'medium', timeStyle:'short' }).format(new Date(value)); }
    catch (_) { return ''; }
  }
  function icon(name) {
    var paths = {
      spark:'<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/>',
      close:'<path d="m18 6-12 12M6 6l12 12"/>',
      send:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
      history:'<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
      plus:'<path d="M12 5v14M5 12h14"/>',
      message:'<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>'
    };
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.spark) + '</svg>';
  }
  function ensureStyles() {
    if (document.getElementById('bb-ai-center-style')) return;
    var style = document.createElement('style');
    style.id = 'bb-ai-center-style';
    style.textContent = [
      '#bb-ai-launcher{position:fixed;z-index:899;left:18px;bottom:calc(82px + env(safe-area-inset-bottom));display:flex;align-items:center;gap:9px;padding:11px 16px;border:1px solid rgba(45,212,191,.42);border-radius:999px;background:linear-gradient(135deg,#0d9488,#0891b2);color:#fff;font:800 13px/1.2 var(--font, Vazirmatn),Tahoma,sans-serif;box-shadow:0 10px 28px rgba(8,145,178,.28),inset 0 1px 0 rgba(255,255,255,.25);cursor:pointer;transition:transform .18s,box-shadow .18s}',
      '#bb-ai-launcher:active{transform:scale(.96)}#bb-ai-launcher .bb-ai-dot{width:7px;height:7px;border-radius:50%;background:#a7f3d0;box-shadow:0 0 0 4px rgba(167,243,208,.16)}',
      '#bb-ai-overlay{position:fixed;inset:0;z-index:1200;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(3,10,20,.68);backdrop-filter:blur(9px);-webkit-backdrop-filter:blur(9px);font-family:var(--font,Vazirmatn),Tahoma,sans-serif}',
      '#bb-ai-overlay.open{display:flex}#bb-ai-window{width:min(100%,760px);height:min( min(820px, calc(100dvh - 36px)), 820px);display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:24px;background:var(--bg2,#0b1522);color:var(--tx,#e9f1fa);box-shadow:0 28px 90px rgba(0,0,0,.42)}',
      '#bb-ai-head{display:flex;align-items:center;gap:12px;padding:15px 17px;border-bottom:1px solid var(--ln,rgba(150,192,235,.13));background:linear-gradient(115deg,rgba(45,212,191,.12),rgba(56,189,248,.07))}',
      '#bb-ai-mark{display:grid;place-items:center;width:42px;height:42px;flex:none;border:1px solid rgba(45,212,191,.32);border-radius:14px;background:linear-gradient(145deg,rgba(45,212,191,.2),rgba(56,189,248,.12));color:#2dd4bf}',
      '#bb-ai-head-copy{min-width:0;flex:1}#bb-ai-head-copy b{display:block;font-size:14px;font-weight:900}#bb-ai-head-copy small{display:block;margin-top:3px;color:var(--tx2,#a9bdd6);font-size:10px}',
      '#bb-ai-close{display:grid;place-items:center;width:36px;height:36px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:11px;color:var(--tx2,#a9bdd6);cursor:pointer}',
      '#bb-ai-tabs{display:flex;gap:7px;padding:10px 14px;border-bottom:1px solid var(--ln,rgba(150,192,235,.13))}#bb-ai-tabs button{display:flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:7px 13px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:11px;color:var(--tx2,#a9bdd6);font:700 11px var(--font,Vazirmatn),sans-serif;cursor:pointer}#bb-ai-tabs button.active{border-color:rgba(45,212,191,.38);background:rgba(45,212,191,.12);color:var(--v1,#2dd4bf)}',
      '#bb-ai-body{flex:1;min-height:0;overflow:auto;padding:17px;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}',
      '.bb-ai-intro{display:flex;gap:12px;align-items:flex-start;margin-bottom:16px;padding:14px;border:1px solid rgba(45,212,191,.2);border-radius:16px;background:linear-gradient(135deg,rgba(45,212,191,.09),rgba(56,189,248,.045))}.bb-ai-intro .bb-ai-intro-icon{color:#2dd4bf;flex:none}.bb-ai-intro b{display:block;font-size:12px}.bb-ai-intro p{margin-top:5px;color:var(--tx2,#a9bdd6);font-size:10px;line-height:1.9}',
      '.bb-ai-bubble{max-width:92%;margin:12px 0;padding:12px 14px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:16px;background:var(--sf, #101d2e);font-size:12px;line-height:1.95;overflow-wrap:anywhere}.bb-ai-bubble.user{margin-right:auto;border-color:rgba(45,212,191,.22);background:rgba(45,212,191,.09)}.bb-ai-bubble.assistant{margin-left:auto}.bb-ai-bubble small{display:block;margin-top:7px;color:var(--tx3,#8299b5);font-size:9px}',
      '#bb-ai-compose{padding:12px 14px calc(13px + env(safe-area-inset-bottom));border-top:1px solid var(--ln,rgba(150,192,235,.13));background:var(--sf,#101d2e)}#bb-ai-compose label{display:block;margin-bottom:7px;color:var(--tx2,#a9bdd6);font-size:10px;font-weight:800}#bb-ai-input{display:block;width:100%;min-height:78px;max-height:150px;resize:vertical;padding:12px;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:13px;outline:none;background:var(--bg,#070d16);color:var(--tx,#e9f1fa);font:12px/1.9 var(--font,Vazirmatn),Tahoma,sans-serif}#bb-ai-input:focus{border-color:rgba(45,212,191,.65);box-shadow:0 0 0 3px rgba(45,212,191,.1)}',
      '#bb-ai-compose-foot{display:flex;align-items:center;gap:10px;margin-top:9px}#bb-ai-submit{display:flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:9px 16px;border:0;border-radius:12px;background:linear-gradient(135deg,#0d9488,#0891b2);color:#fff;font:800 11px var(--font,Vazirmatn),sans-serif;cursor:pointer}#bb-ai-submit:disabled{opacity:.5;cursor:not-allowed}#bb-ai-compose-foot small{flex:1;color:var(--tx3,#8299b5);font-size:9px;line-height:1.7}',
      '.bb-ai-history-item{display:block;width:100%;margin:8px 0;padding:13px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:14px;background:var(--sf,#101d2e);color:var(--tx,#e9f1fa);text-align:right;cursor:pointer}.bb-ai-history-item b{display:block;font-size:11px;line-height:1.8}.bb-ai-history-item small{display:block;margin-top:5px;color:var(--tx3,#8299b5);font-size:9px}.bb-ai-status{display:inline-flex;margin-top:7px;padding:4px 8px;border-radius:99px;background:rgba(251,191,36,.12);color:#fbbf24;font-size:9px;font-weight:800}.bb-ai-empty{text-align:center;padding:35px 12px;color:var(--tx2,#a9bdd6);font-size:11px;line-height:2}.bb-ai-empty strong{display:block;margin-bottom:5px;color:var(--tx,#e9f1fa);font-size:13px}',
      '@media(max-width:600px){#bb-ai-launcher{left:12px;bottom:calc(76px + env(safe-area-inset-bottom));padding:10px 13px;font-size:11px}#bb-ai-overlay{padding:0;align-items:stretch}#bb-ai-window{width:100%;height:100%;height:100dvh;max-height:100dvh;border:0;border-radius:0}#bb-ai-head{padding:calc(12px + env(safe-area-inset-top)) 13px 12px}#bb-ai-body{padding:13px}#bb-ai-compose{padding-bottom:calc(12px + env(safe-area-inset-bottom))}}',
      '@media(prefers-reduced-motion:reduce){#bb-ai-launcher,#bb-ai-window *{transition:none!important;animation:none!important}}'
    ].join('');
    document.head.appendChild(style);
  }
  function renderMessages(item) {
    if (!item) return '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('spark') + '</span><div><b>دستیار هوشمند بیمه‌بان</b><p>درخواست اصلاح، بررسی خطا یا پیشنهاد بهبود را به زبان فارسی بنویسید. در این نسخه آزمایشی، درخواست‌ها فقط روی همین دستگاه ذخیره می‌شوند.</p></div></div><div class="bb-ai-bubble assistant">سلام! من آماده‌ام درخواست شما درباره طراحی، سرعت، خطاها یا سازگاری بیمه‌بان پرو را ثبت کنم.<small>نسخه آزمایشی رابط · بدون اتصال به موتور هوش مصنوعی</small></div>';
    var html = '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('message') + '</span><div><b>گفت‌وگوی درخواست</b><p>شناسه: ' + escapeHtml(item.id.slice(-8)) + ' · ' + escapeHtml(formatDate(item.createdAt)) + '</p></div></div>';
    html += '<div class="bb-ai-bubble user">' + escapeHtml(item.request).replace(/\n/g, '<br>') + '<small>درخواست شما</small></div>';
    html += '<div class="bb-ai-bubble assistant">درخواست شما در حافظه همین دستگاه ثبت شد. برای ارسال به عامل هوشمند، اتصال امن سرور و احراز هویت هنوز باید تکمیل شود؛ بنابراین هنوز تغییری در کد ایجاد یا منتشر نشده است.<small>وضعیت: آماده اتصال به سرور</small></div>';
    return html;
  }
  function renderHistory() {
    var items = readItems();
    if (!items.length) return '<div class="bb-ai-empty"><strong>هنوز درخواستی ثبت نشده است</strong>بعد از ثبت اولین درخواست، تاریخچه و وضعیت آن در این قسمت نمایش داده می‌شود.</div>';
    return items.map(function (item) {
      return '<button class="bb-ai-history-item" type="button" data-bb-ai-open="' + escapeHtml(item.id) + '"><b>' + escapeHtml(item.request.slice(0, 115)) + (item.request.length > 115 ? '…' : '') + '</b><small>' + escapeHtml(formatDate(item.createdAt)) + '</small><span class="bb-ai-status">ثبت محلی · منتظر اتصال سرور</span></button>';
    }).join('');
  }
  function updateBody() {
    var body = root && root.querySelector('#bb-ai-body');
    if (!body) return;
    if (activeTab === 'history') body.innerHTML = renderHistory();
    else {
      var item = readItems().filter(function (x) { return x.id === activeId; })[0] || null;
      body.innerHTML = renderMessages(item);
    }
    var input = root.querySelector('#bb-ai-input');
    if (input && activeTab === 'chat') input.value = '';
    var compose = root.querySelector('#bb-ai-compose');
    if (compose) compose.style.display = activeTab === 'chat' ? '' : 'none';
  }
  function openPanel() {
    if (!root) build();
    root.classList.add('open');
    document.documentElement.classList.add('bb-ai-open');
    activeTab = 'chat';
    activeId = null;
    updateTabs();
    updateBody();
    var input = root.querySelector('#bb-ai-input');
    if (input) setTimeout(function () { input.focus({ preventScroll:true }); }, 80);
  }
  function closePanel() {
    if (root) root.classList.remove('open');
    document.documentElement.classList.remove('bb-ai-open');
  }
  function updateTabs() {
    if (!root) return;
    root.querySelectorAll('#bb-ai-tabs button').forEach(function (button) {
      button.classList.toggle('active', button.getAttribute('data-bb-ai-tab') === activeTab);
    });
  }
  function build() {
    ensureStyles();
    launcher = document.createElement('button');
    launcher.id = 'bb-ai-launcher';
    launcher.type = 'button';
    launcher.setAttribute('aria-label', 'باز کردن دستیار هوشمند');
    launcher.innerHTML = icon('spark') + '<span>دستیار هوشمند</span><i class="bb-ai-dot"></i>';
    document.body.appendChild(launcher);
    root = document.createElement('div');
    root.id = 'bb-ai-overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'مرکز هوشمند بیمه‌بان پرو');
    root.innerHTML = '<section id="bb-ai-window"><header id="bb-ai-head"><span id="bb-ai-mark">' + icon('spark') + '</span><div id="bb-ai-head-copy"><b>مرکز هوشمند بیمه‌بان پرو</b><small>درخواست اصلاحات · تاریخچه · پیگیری انتشار</small></div><button id="bb-ai-close" type="button" aria-label="بستن">' + icon('close') + '</button></header><nav id="bb-ai-tabs"><button type="button" class="active" data-bb-ai-tab="chat">' + icon('message') + ' گفت‌وگو</button><button type="button" data-bb-ai-tab="history">' + icon('history') + ' تاریخچه</button><button type="button" data-bb-ai-tab="new">' + icon('plus') + ' درخواست جدید</button></nav><main id="bb-ai-body"></main><form id="bb-ai-compose"><label for="bb-ai-input">درخواست خود را بنویسید</label><textarea id="bb-ai-input" maxlength="1800" placeholder="مثلاً: در گوشی، بخش مشتریان هنگام اسکرول مکث دارد؛ علت را بررسی و بدون تغییر ظاهر اصلاح کن…"></textarea><div id="bb-ai-compose-foot"><button id="bb-ai-submit" type="submit">' + icon('send') + ' ثبت درخواست آزمایشی</button><small>فعلاً فقط روی این دستگاه ذخیره می‌شود؛ ارسال به سرور هنوز فعال نیست.</small></div></form></section>';
    document.body.appendChild(root);
    launcher.addEventListener('click', openPanel);
    root.addEventListener('click', function (event) {
      var target = event.target.closest('[data-bb-ai-tab],[data-bb-ai-open],#bb-ai-close');
      if (!target) { if (event.target === root) closePanel(); return; }
      if (target.id === 'bb-ai-close') { closePanel(); return; }
      if (target.hasAttribute('data-bb-ai-tab')) {
        var tab = target.getAttribute('data-bb-ai-tab');
        if (tab === 'new') { activeTab = 'chat'; activeId = null; }
        else activeTab = tab;
        updateTabs(); updateBody();
        if (activeTab === 'chat') { var input = root.querySelector('#bb-ai-input'); if (input) input.focus(); }
        return;
      }
      if (target.hasAttribute('data-bb-ai-open')) {
        activeId = target.getAttribute('data-bb-ai-open');
        activeTab = 'chat'; updateTabs(); updateBody();
      }
    });
    root.querySelector('#bb-ai-compose').addEventListener('submit', function (event) {
      event.preventDefault();
      if (busy) return;
      var input = root.querySelector('#bb-ai-input');
      var request = String(input.value || '').trim();
      if (!request) { input.focus(); return; }
      var items = readItems();
      var item = { id:'bbai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), request:request, createdAt:new Date().toISOString(), status:'local-draft' };
      items.unshift(item);
      if (!writeItems(items)) {
        if (typeof window.toast === 'function') window.toast('ذخیره محلی ممکن نشد؛ فضای ذخیره‌سازی مرورگر را بررسی کنید.', { type:'warn' });
        return;
      }
      activeId = item.id;
      activeTab = 'chat';
      updateTabs(); updateBody();
      if (typeof window.toast === 'function') window.toast('درخواست به‌صورت آزمایشی روی این دستگاه ذخیره شد؛ هنوز به سرور ارسال نشده است.', { type:'info', dur:5000 });
    });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape' && root.classList.contains('open')) closePanel(); });
    updateBody();
  }
  function start() {
    if (document.body) build();
    else document.addEventListener('DOMContentLoaded', build, { once:true });
  }
  start();
  window.BBAIHealthCenter = {
    version:'ui-1',
    open:openPanel,
    close:closePanel,
    getLocalHistory:readItems
  };
})();