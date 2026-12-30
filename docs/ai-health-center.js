(function () {
  'use strict';
  var KEY = 'bb-ai-health-center-local-v1';
  var root = null;
  var launcher = null;
  var activeTab = 'chat';
  var activeId = null;
  var activeServerId = null;
  var activeConversation = null;
  var remoteRequests = [];
  var remoteFolders = [];
  var remoteFindings = [];
  var remoteStatus = 'not-loaded';
  var findingsStatus = 'not-loaded';
  var remoteError = '';
  var findingsError = '';
  var findingFilter = 'active';
  var folderFilter = 'all';
  var selectedFindingId = null;
  var progressConversation = null;
  var progressFindingId = null;
  var busy = false;
  var API_URL = 'https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/ai-center-requests';
  var SUPABASE_PUBLIC_KEY = 'sb_publishable_c3favvhNH30QYKZByjZL4A_kv4RoWYA';
  var STATUS_LABELS = {
    queued:'در صف بررسی', reviewing:'در حال بررسی', awaiting_approval:'منتظر تأیید شما',
    approved:'تأیید شده', in_progress:'در حال انجام', testing:'در حال آزمون',
    completed:'تکمیل شده', failed:'نیازمند بررسی مجدد', cancelled:'لغوشده'
  };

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
  function getDeviceId() {
    try {
      if (window.BBSyncV3Core && typeof window.BBSyncV3Core.getDeviceId === 'function')
        return window.BBSyncV3Core.getDeviceId(localStorage, window.crypto) || '';
      return localStorage.getItem('bb_sync_v3_device') || '';
    } catch (_) { return ''; }
  }
  function firebaseCredentials() {
    if (typeof window.fbGetToken !== 'function' || typeof window.fbConfig !== 'function')
      return Promise.reject(new Error('ابتدا اتصال امن Firebase را در تنظیمات برنامه برقرار کنید.'));
    return window.fbGetToken(false).then(function (token) {
      var cfg = window.fbConfig();
      if (!token || !cfg || !cfg.apiKey) throw new Error('نشست امن Firebase روی این دستگاه در دسترس نیست.');
      return { token:token, apiKey:cfg.apiKey };
    });
  }
  function remoteCall(payload) {
    return firebaseCredentials().then(function (credentials) {
      return fetch(API_URL, {
        method:'POST',
        headers:{
          'Content-Type':'application/json',
          'apikey':SUPABASE_PUBLIC_KEY,
          'Authorization':'Bearer ' + credentials.token,
          'x-firebase-api-key':credentials.apiKey
        },
        body:JSON.stringify(payload),
        cache:'no-store'
      });
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || !data || !data.ok) {
          var messages = {
            firebase_auth_required:'نشست Firebase معتبر نیست؛ دوباره اتصال امن را بررسی کنید.',
            rate_limited:'تعداد درخواست‌ها در این ساعت به سقف مجاز رسیده است؛ کمی بعد دوباره تلاش کنید.',
            request_not_found:'این درخواست در تاریخچه مشترک پیدا نشد.',
            request_not_awaiting_approval:'این درخواست دیگر در انتظار تأیید نیست؛ تاریخچه را تازه کنید.',
            request_needs_clarification:'ابتدا به پرسش‌های دستیار پاسخ دهید؛ این درخواست هنوز آماده تأیید نیست.',
            folder_name_exists:'پوشه‌ای با این نام وجود دارد.',
            folder_limit_reached:'سقف تعداد پوشه‌های اختصاصی پر شده است.',
            folder_not_found:'پوشهٔ انتخاب‌شده پیدا نشد.',
            repair_not_supported:'این فایل در محدوده مجاز اصلاح خودکار نیست؛ یافته حفظ شده است.',
            finding_not_available:'این یافته دیگر در وضعیت قابل تغییر نیست.',
            finding_already_linked:'برای این یافته قبلاً درخواست اصلاح ثبت شده است.'
          };
          throw new Error(messages[data && data.error] || 'ارتباط با سرور تاریخچه برقرار نشد.');
        }
        return data;
      });
    });
  }
  function localItem(id) {
    return readItems().filter(function (item) { return item.id === id; })[0] || null;
  }
  function refreshHistory() {
    if (remoteStatus === 'loading') return;
    remoteStatus = 'loading';
    remoteError = '';
    updateBody();
    remoteCall({action:'list'}).then(function (data) {
      remoteRequests = Array.isArray(data.requests) ? data.requests : [];
      remoteFolders = Array.isArray(data.folders) ? data.folders : [];
      remoteStatus = 'ready';
      remoteError = '';
      updateBody();
    }).catch(function (error) {
      remoteStatus = 'error';
      remoteError = error && error.message ? error.message : 'دریافت تاریخچه مشترک ناموفق بود.';
      updateBody();
    });
  }
  function loadConversation(requestId) {
    activeConversation = null;
    updateBody();
    remoteCall({action:'detail',requestId:requestId}).then(function (data) {
      activeConversation = data;
      updateBody();
    }).catch(function (error) {
      activeConversation = null;
      remoteError = error && error.message ? error.message : 'دریافت گفت‌وگو ناموفق بود.';
      updateBody();
    });
  }
  function statusLabel(status) { return STATUS_LABELS[status] || 'ثبت‌شده'; }
  function updateSubmitState(disabled, label) {
    if (!root) return;
    var button = root.querySelector('#bb-ai-submit');
    if (button) { button.disabled = !!disabled; button.innerHTML = icon('send') + ' ' + (label || 'ارسال درخواست'); }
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
      activity:'<path d="M3 12h4l3-8 4 16 3-8h4"/>',
      message:'<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>'
    };
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.spark) + '</svg>';
  }
  function ensureStyles() {
    if (document.getElementById('bb-ai-center-style')) return;
    var style = document.createElement('style');
    style.id = 'bb-ai-center-style';
    style.textContent = [
      '#top .ta #bb-ai-launcher{position:relative;z-index:51;left:auto;bottom:auto;display:inline-flex;flex:0 0 40px;align-items:center;justify-content:center;gap:0;width:40px;min-width:40px;height:40px;padding:0;border:1px solid rgba(var(--g1),.42);border-radius:12px;background:linear-gradient(145deg,rgba(var(--g1),.2),rgba(var(--g2),.14));color:rgb(var(--pt));box-shadow:0 5px 15px rgba(var(--g1),.12),inset 0 1px 0 rgba(255,255,255,.22);cursor:pointer;transition:transform .18s,box-shadow .18s,border-color .18s}',
      '#top .ta #bb-ai-launcher:hover{border-color:rgba(var(--g1),.7);box-shadow:0 7px 18px rgba(var(--g1),.18),inset 0 1px 0 rgba(255,255,255,.24)}#top .ta #bb-ai-launcher:active{transform:scale(.94)}#top .ta #bb-ai-launcher>span,#top .ta #bb-ai-launcher .bb-ai-dot{display:none}',
      '#bb-ai-overlay{position:fixed;inset:0;z-index:1200;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(3,10,20,.68);backdrop-filter:blur(9px);-webkit-backdrop-filter:blur(9px);font-family:var(--font,Vazirmatn),Tahoma,sans-serif}',
      '#bb-ai-overlay.open{display:flex}#bb-ai-window{width:min(100%,760px);height:min( min(820px, calc(100dvh - 36px)), 820px);display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:24px;background:var(--bg2,#0b1522);color:var(--tx,#e9f1fa);box-shadow:0 28px 90px rgba(0,0,0,.42)}',
      '#bb-ai-head{display:flex;align-items:center;gap:12px;padding:15px 17px;border-bottom:1px solid var(--ln,rgba(150,192,235,.13));background:linear-gradient(115deg,rgba(45,212,191,.12),rgba(56,189,248,.07))}',
      '#bb-ai-mark{display:grid;place-items:center;width:42px;height:42px;flex:none;border:1px solid rgba(45,212,191,.32);border-radius:14px;background:linear-gradient(145deg,rgba(45,212,191,.2),rgba(56,189,248,.12));color:#2dd4bf}',
      '#bb-ai-head-copy{min-width:0;flex:1}#bb-ai-head-copy b{display:block;font-size:14px;font-weight:900}#bb-ai-head-copy small{display:block;margin-top:3px;color:var(--tx2,#a9bdd6);font-size:10px}',
      '#bb-ai-close{display:grid;place-items:center;width:36px;height:36px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:11px;color:var(--tx2,#a9bdd6);cursor:pointer}',
      '#bb-ai-tabs{display:flex;flex-wrap:wrap;gap:7px;padding:10px 14px;border-bottom:1px solid var(--ln,rgba(150,192,235,.13))}#bb-ai-tabs button{display:flex;flex:1 1 0;min-width:0;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:7px 10px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:11px;color:var(--tx2,#a9bdd6);font:700 11px var(--font,Vazirmatn),sans-serif;cursor:pointer}#bb-ai-tabs button.active{border-color:rgba(45,212,191,.38);background:rgba(45,212,191,.12);color:var(--v1,#2dd4bf)}',
      '#bb-ai-body{flex:1;min-height:0;overflow:auto;padding:17px;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}',
      '.bb-ai-intro{display:flex;gap:12px;align-items:flex-start;margin-bottom:16px;padding:14px;border:1px solid rgba(45,212,191,.2);border-radius:16px;background:linear-gradient(135deg,rgba(45,212,191,.09),rgba(56,189,248,.045))}.bb-ai-intro .bb-ai-intro-icon{color:#2dd4bf;flex:none}.bb-ai-intro b{display:block;font-size:12px}.bb-ai-intro p{margin-top:5px;color:var(--tx2,#a9bdd6);font-size:10px;line-height:1.9}',
      '.bb-ai-bubble{max-width:92%;margin:12px 0;padding:12px 14px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:16px;background:var(--sf, #101d2e);font-size:12px;line-height:1.95;overflow-wrap:anywhere}.bb-ai-bubble.user{margin-right:auto;border-color:rgba(45,212,191,.22);background:rgba(45,212,191,.09)}.bb-ai-bubble.assistant{margin-left:auto}.bb-ai-bubble small{display:block;margin-top:7px;color:var(--tx3,#8299b5);font-size:9px}',
      '#bb-ai-compose{padding:12px 14px calc(13px + env(safe-area-inset-bottom));border-top:1px solid var(--ln,rgba(150,192,235,.13));background:var(--sf,#101d2e)}#bb-ai-compose label{display:block;margin-bottom:7px;color:var(--tx2,#a9bdd6);font-size:10px;font-weight:800}#bb-ai-input{display:block;width:100%;min-height:78px;max-height:150px;resize:vertical;padding:12px;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:13px;outline:none;background:var(--bg,#070d16);color:var(--tx,#e9f1fa);font:12px/1.9 var(--font,Vazirmatn),Tahoma,sans-serif}#bb-ai-input:focus{border-color:rgba(45,212,191,.65);box-shadow:0 0 0 3px rgba(45,212,191,.1)}',
      '#bb-ai-compose-title{margin-bottom:9px}#bb-ai-title{display:block;box-sizing:border-box;width:100%;min-width:0;margin-top:5px;padding:8px 9px;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:10px;outline:none;background:var(--bg,#070d16);color:var(--tx,#e9f1fa);font:10px var(--font,Vazirmatn),sans-serif;text-align:right}#bb-ai-title:focus{border-color:rgba(45,212,191,.65);box-shadow:0 0 0 3px rgba(45,212,191,.1)}',
      '#bb-ai-compose-foot{display:flex;align-items:center;gap:10px;margin-top:9px}#bb-ai-submit{display:flex;align-items:center;justify-content:center;gap:7px;min-height:40px;padding:9px 16px;border:0;border-radius:12px;background:linear-gradient(135deg,#0d9488,#0891b2);color:#fff;font:800 11px var(--font,Vazirmatn),sans-serif;cursor:pointer}#bb-ai-submit:disabled{opacity:.5;cursor:not-allowed}#bb-ai-compose-foot small{flex:1;color:var(--tx3,#8299b5);font-size:9px;line-height:1.7}',
      '.bb-ai-history-item{display:block;width:100%;margin:8px 0;padding:13px;border:1px solid var(--ln,rgba(150,192,235,.13));border-radius:14px;background:var(--sf,#101d2e);color:var(--tx,#e9f1fa);text-align:right;cursor:pointer}.bb-ai-history-item b{display:block;font-size:11px;line-height:1.8}.bb-ai-history-item small{display:block;margin-top:5px;color:var(--tx3,#8299b5);font-size:9px}.bb-ai-status{display:inline-flex;margin-top:7px;padding:4px 8px;border-radius:99px;background:rgba(251,191,36,.12);color:#fbbf24;font-size:9px;font-weight:800}.bb-ai-empty{text-align:center;padding:35px 12px;color:var(--tx2,#a9bdd6);font-size:11px;line-height:2}.bb-ai-empty strong{display:block;margin-bottom:5px;color:var(--tx,#e9f1fa);font-size:13px}',
      '.bb-ai-approval{margin:14px 0;padding:14px;border:1px solid rgba(45,212,191,.32);border-radius:15px;background:linear-gradient(135deg,rgba(45,212,191,.1),rgba(56,189,248,.045))}.bb-ai-approval b{display:block;font-size:12px}.bb-ai-approval small{display:block;margin:6px 0 11px;color:var(--tx2,#a9bdd6);font-size:10px;line-height:1.8}.bb-ai-approval button{min-height:40px;padding:9px 14px;border:1px solid rgba(45,212,191,.42);border-radius:11px;background:linear-gradient(135deg,#0f766e,#0891b2);color:#fff;font:800 11px var(--font,Vazirmatn),sans-serif;cursor:pointer}.bb-ai-approval button:disabled{opacity:.55;cursor:wait}',
      '.bb-ai-compose-meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:9px}.bb-ai-compose-meta label{display:block;color:var(--tx3,#8299b5);font-size:9px;font-weight:800}.bb-ai-compose-meta input,.bb-ai-compose-meta select,.bb-ai-new-folder input{width:100%;min-width:0;margin-top:5px;padding:8px 9px;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:10px;background:var(--bg,#070d16);color:var(--tx,#e9f1fa);font:10px var(--font,Vazirmatn),sans-serif}.bb-ai-new-folder{grid-column:1/-1;color:var(--tx2,#a9bdd6);font-size:10px}.bb-ai-new-folder summary{cursor:pointer;padding:7px 0;color:var(--v1,#2dd4bf);font-weight:800}.bb-ai-new-folder-row{display:flex;gap:7px}.bb-ai-new-folder-row button{flex:none;padding:7px 10px;border:1px solid rgba(45,212,191,.35);border-radius:10px;background:rgba(45,212,191,.1);color:var(--v1,#2dd4bf);font:800 10px var(--font,Vazirmatn),sans-serif}',
      '.bb-ai-folder-filters,.bb-ai-finding-filters{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 14px}.bb-ai-folder-filter,.bb-ai-finding-filter{padding:7px 10px;border:1px solid var(--ln,rgba(150,192,235,.16));border-radius:99px;background:var(--sf,#101d2e);color:var(--tx2,#a9bdd6);font:700 9px var(--font,Vazirmatn),sans-serif;cursor:pointer}.bb-ai-folder-filter.active,.bb-ai-finding-filter.active{border-color:rgba(45,212,191,.4);background:rgba(45,212,191,.12);color:var(--v1,#2dd4bf)}',
      '.bb-ai-history-row{display:flex;align-items:stretch;gap:7px;margin:8px 0}.bb-ai-history-row .bb-ai-history-item{flex:1;min-width:0;margin:0}.bb-ai-history-row select{width:105px;flex:none;border:1px solid var(--ln,rgba(150,192,235,.15));border-radius:11px;background:var(--bg,#070d16);color:var(--tx2,#a9bdd6);font:9px var(--font,Vazirmatn),sans-serif;padding:5px}',
      '.bb-ai-folder-badge{display:inline-flex;margin-top:7px;padding:3px 8px;border-radius:99px;background:rgba(56,189,248,.1);color:#38bdf8;font-size:9px;font-weight:800}',
      '.bb-ai-finding-card{width:100%;margin:8px 0;padding:13px;border:1px solid var(--ln,rgba(150,192,235,.15));border-radius:15px;background:var(--sf,#101d2e);color:var(--tx,#e9f1fa);text-align:right;cursor:pointer}.bb-ai-finding-top{display:flex;align-items:center;justify-content:space-between;gap:9px}.bb-ai-finding-card b{display:block;font-size:11px;line-height:1.9;overflow-wrap:anywhere}.bb-ai-finding-card small{display:block;margin-top:5px;color:var(--tx3,#8299b5);font-size:9px;direction:ltr;text-align:right}.bb-ai-severity{padding:4px 8px;border-radius:99px;background:rgba(251,191,36,.12);color:#fbbf24;font-size:9px;font-weight:900}.bb-ai-severity.high{background:rgba(251,113,133,.13);color:#fb7185}.bb-ai-severity.low{background:rgba(56,189,248,.12);color:#38bdf8}.bb-ai-finding-status{display:inline-flex;margin-top:7px;padding:4px 8px;border:1px solid var(--ln,rgba(150,192,235,.14));border-radius:99px;color:var(--tx2,#a9bdd6);font-size:9px}',
      '.bb-ai-finding-backdrop{position:fixed;z-index:1300;inset:0;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(2,8,18,.76);backdrop-filter:blur(8px)}.bb-ai-finding-modal{width:min(100%,620px);max-height:min(86dvh,760px);overflow:auto;padding:16px;border:1px solid var(--ln2,rgba(150,192,235,.26));border-radius:20px;background:var(--bg2,#0b1522);color:var(--tx,#e9f1fa);box-shadow:0 24px 80px rgba(0,0,0,.42)}.bb-ai-finding-modal-head{display:flex;align-items:center;gap:10px}.bb-ai-finding-modal-head b{flex:1;font-size:13px}.bb-ai-finding-close{width:34px;height:34px;border:1px solid var(--ln,rgba(150,192,235,.15));border-radius:10px;background:transparent;color:var(--tx2,#a9bdd6);font-size:18px;cursor:pointer}.bb-ai-finding-meta{margin:10px 0;color:var(--tx3,#8299b5);font-size:9px;direction:ltr;text-align:right;overflow-wrap:anywhere}.bb-ai-finding-block{margin:10px 0;padding:11px;border:1px solid var(--ln,rgba(150,192,235,.14));border-radius:12px;background:var(--sf,#101d2e)}.bb-ai-finding-block b{display:block;margin-bottom:5px;font-size:10px}.bb-ai-finding-block p{margin:0;color:var(--tx2,#a9bdd6);font-size:10px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere}.bb-ai-finding-actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:13px}.bb-ai-finding-actions button{flex:1 1 120px;min-height:38px;padding:8px;border:1px solid var(--ln,rgba(150,192,235,.17));border-radius:10px;background:var(--sf,#101d2e);color:var(--tx,#e9f1fa);font:800 10px var(--font,Vazirmatn),sans-serif;cursor:pointer}.bb-ai-finding-actions button.primary{border-color:rgba(45,212,191,.4);background:rgba(45,212,191,.12);color:var(--v1,#2dd4bf)}.bb-ai-finding-actions button:disabled{opacity:.45;cursor:not-allowed}.bb-ai-progress-track{height:8px;margin:12px 0;border-radius:99px;background:var(--ln,rgba(150,192,235,.15));overflow:hidden}.bb-ai-progress-track i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#0d9488,#38bdf8)}.bb-ai-progress-event{margin:8px 0;padding:9px 10px;border-right:2px solid rgba(45,212,191,.45);background:var(--sf,#101d2e);border-radius:9px}.bb-ai-progress-event b{display:block;font-size:10px}.bb-ai-progress-event small{display:block;margin-top:4px;color:var(--tx3,#8299b5);font-size:9px;line-height:1.7}',
      '@media(max-width:600px){#bb-ai-compose-meta{grid-template-columns:1fr 1fr}.bb-ai-history-row select{width:88px}.bb-ai-finding-modal{max-height:92dvh;padding:13px}}',
      '@media(max-width:600px){#top .ta #bb-ai-launcher{flex-basis:36px;width:36px;min-width:36px;height:36px;border-radius:11px}#bb-ai-overlay{padding:0;align-items:stretch}#bb-ai-window{width:100%;height:100%;height:100dvh;max-height:100dvh;border:0;border-radius:0}#bb-ai-head{padding:calc(12px + env(safe-area-inset-top)) 13px 12px}#bb-ai-tabs{gap:6px;padding:8px 10px}#bb-ai-tabs button{flex:1 1 calc(50% - 6px);min-width:calc(50% - 6px);padding:7px 8px;font-size:10px}#bb-ai-body{padding:13px}#bb-ai-compose{padding-bottom:calc(12px + env(safe-area-inset-bottom))}}',
      '@media(max-width:380px){#top{padding:0 8px;gap:6px}#top .ta{gap:4px}#top .ta .ib{width:32px;height:32px;border-radius:9px}#top .ta #bb-ai-launcher{flex-basis:32px;width:32px;min-width:32px;height:32px;border-radius:9px}#top .tlogo{width:32px;height:32px}#top .tt{min-width:0;flex:1}#top .tt h2{max-width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.79rem}}',
      '@media(prefers-reduced-motion:reduce){#bb-ai-launcher,#bb-ai-window *{transition:none!important;animation:none!important}}'
    ].join('');
    document.head.appendChild(style);
  }
  function renderMessages(item) {
    if (activeServerId && activeConversation) {
      var conversation = activeConversation;
      var req = conversation.request || {};
      var html = '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('message') + '</span><div><b>' + escapeHtml(req.title || 'گفت‌وگوی درخواست') + '</b><p>شناسه: ' + escapeHtml(String(req.id || '').slice(-8)) + ' · ' + escapeHtml(statusLabel(req.status)) + '</p></div></div>';
      (conversation.messages || []).forEach(function (message) {
        var role = message.role === 'user' ? 'user' : 'assistant';
        html += '<div class="bb-ai-bubble ' + role + '">' + escapeHtml(message.content || '').replace(/\n/g, '<br>') +
          '<small>' + (role === 'user' ? 'پیام شما' : 'پیام دستیار') + ' · ' + escapeHtml(formatDate(message.created_at)) + '</small></div>';
      });
      if (!(conversation.messages || []).some(function (m) { return m.role !== 'user'; })) {
        html += '<div class="bb-ai-bubble assistant">درخواست شما با موفقیت در سرور امن ثبت شد و در صف پردازش هوشمند قرار دارد؛ پاسخ پس از تکمیل بررسی نمایش داده می‌شود.<small>وضعیت: ' + escapeHtml(statusLabel(req.status)) + '</small></div>';
      }
      if (req.status === 'awaiting_approval') {
        var needsClarification = (conversation.messages || []).some(function (m) {
          return m.role !== 'user' && (String(m.content || '').indexOf('تا روشن‌شدن موارد بالا') >= 0 || String(m.content || '').indexOf('موارد نیازمند پاسخ:') >= 0);
        });
        if (!needsClarification) {
          html += '<div class="bb-ai-approval"><b>برنامه بررسی آماده است</b><small>با تأیید شما، عامل فقط در شاخه آزمایشی اصلاحات را آماده می‌کند؛ انتشار خودکار انجام نمی‌شود.</small><button type="button" data-bb-ai-approve="' + escapeHtml(req.id || '') + '">تأیید اجرای اصلاحات آزمایشی</button></div>';
        } else {
          html += '<div class="bb-ai-approval"><b>اطلاعات بیشتری لازم است</b><small>ابتدا به پرسش‌های دستیار پاسخ دهید؛ هنوز امکان تأیید اجرا فعال نیست.</small></div>';
        }
      }
      if (remoteError) html += '<div class="bb-ai-bubble assistant">' + escapeHtml(remoteError) + '</div>';
      return html;
    }
    if (!item) return '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('spark') + '</span><div><b>دستیار هوشمند بیمه‌بان</b><p>درخواست‌های جدید با حساب امن Firebase در تاریخچه مشترک سرور ثبت می‌شوند. اطلاعات نام، شماره تماس یا جزئیات واقعی مشتریان را در درخواست‌ها وارد نکنید.</p></div></div><div class="bb-ai-bubble assistant">سلام! درخواست اصلاح یا بررسی خود را به فارسی بنویسید. پس از ثبت در سرور خصوصی، درخواست تحلیل می‌شود. برای اجرای اصلاحات کد تأیید جداگانه شما لازم است و انتشار خودکار انجام نمی‌شود.<small>اتصال امن و تاریخچه مشترک · مرحله آزمایشی</small></div>';
    var localState = item.serverId ? 'همگام با تاریخچه مشترک' : 'فقط روی همین دستگاه';
    var html = '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('message') + '</span><div><b>گفت‌وگوی درخواست</b><p>شناسه محلی: ' + escapeHtml(item.id.slice(-8)) + ' · ' + escapeHtml(formatDate(item.createdAt)) + '</p></div></div>';
    html += '<div class="bb-ai-bubble user">' + escapeHtml(item.request).replace(/\n/g, '<br>') + '<small>درخواست شما</small></div>';
    html += '<div class="bb-ai-bubble assistant">این درخواست ' + escapeHtml(localState) + ' است. ' +
      (item.serverId ? 'در صف بررسی سرور قرار دارد.' : 'برای ثبت مشترک، اتصال Firebase این دستگاه را بررسی کنید.') +
      '<small>موتور تحلیل متصل است؛ اجرای خودکار اصلاحات هنوز فعال نشده است.</small></div>';
    return html;
  }
  function renderHistory() {
    var html = '';
    if (remoteStatus === 'loading') html += '<div class="bb-ai-empty">در حال دریافت تاریخچه مشترک امن…</div>';
    if (remoteStatus === 'error') html += '<div class="bb-ai-empty"><strong>تاریخچه مشترک در دسترس نیست</strong>' + escapeHtml(remoteError) + '</div>';
    if (remoteStatus === 'ready') {
      html += '<div class="bb-ai-folder-filters"><button type="button" class="bb-ai-folder-filter ' + (folderFilter === 'all' ? 'active' : '') + '" data-bb-ai-folder-filter="all">همه</button>' +
        remoteFolders.map(function (folder) {
          return '<button type="button" class="bb-ai-folder-filter ' + (folderFilter === folder.id ? 'active' : '') + '" data-bb-ai-folder-filter="' + escapeHtml(folder.id) + '">' + escapeHtml(folder.name) + '</button>';
        }).join('') +
        '<button type="button" class="bb-ai-folder-filter" data-bb-ai-history-refresh>تازه‌سازی</button></div>';
      var filtered = remoteRequests.filter(function (item) { return folderFilter === 'all' || item.folder_id === folderFilter; });
      if (!filtered.length) html += '<div class="bb-ai-empty"><strong>درخواستی در این پوشه وجود ندارد</strong>می‌توانید هنگام ثبت درخواست، پوشهٔ مقصد را انتخاب کنید.</div>';
      html += filtered.map(function (item) {
        var folderOptions = '<option value="">صندوق ورودی</option>' + remoteFolders.map(function (folder) {
          return '<option value="' + escapeHtml(folder.id) + '"' + (folder.id === item.folder_id ? ' selected' : '') + '>' + escapeHtml(folder.name) + '</option>';
        }).join('');
        return '<div class="bb-ai-history-row"><button class="bb-ai-history-item" type="button" data-bb-ai-open="remote:' + escapeHtml(item.id) + '"><b>' + escapeHtml(item.title || 'درخواست جدید') + '</b><small>' + escapeHtml(formatDate(item.latest_message_at || item.created_at)) + '</small><span class="bb-ai-status">' + escapeHtml(statusLabel(item.status)) + '</span><span class="bb-ai-folder-badge">' + escapeHtml((remoteFolders.filter(function (folder) { return folder.id === item.folder_id; })[0] || {}).name || 'صندوق ورودی') + '</span></button><select data-bb-ai-move-request="' + escapeHtml(item.id) + '" aria-label="انتقال درخواست به پوشه">' + folderOptions + '</select></div>';
      }).join('');
    }
    var localOnly = readItems().filter(function (item) { return !item.serverId; });
    if (localOnly.length) {
      html += '<div class="bb-ai-empty"><strong>درخواست‌های محلی این دستگاه</strong>این موارد هنوز در سرور ثبت نشده‌اند.</div>';
      html += localOnly.map(function (item) {
        return '<button class="bb-ai-history-item" type="button" data-bb-ai-open="' + escapeHtml(item.id) + '"><b>' + escapeHtml(item.request.slice(0, 115)) + (item.request.length > 115 ? '…' : '') + '</b><small>' + escapeHtml(formatDate(item.createdAt)) + '</small><span class="bb-ai-status">فقط روی همین دستگاه</span></button>';
      }).join('');
    }
    if (!html) html = '<div class="bb-ai-empty"><strong>هنوز درخواستی ثبت نشده است</strong>اولین درخواست خود را ثبت کنید تا در این قسمت نمایش داده شود.</div>';
    return html;
  }
  function refreshFindings() {
    if (findingsStatus === 'loading') return;
    findingsStatus = 'loading';
    findingsError = '';
    updateBody();
    remoteCall({ action:'findings' }).then(function (data) {
      remoteFindings = Array.isArray(data.findings) ? data.findings : [];
      findingsStatus = 'ready';
      findingsError = '';
      updateBody();
    }).catch(function (error) {
      findingsStatus = 'error';
      findingsError = error && error.message ? error.message : 'دریافت یافته‌ها ناموفق بود.';
      updateBody();
    });
  }
  function findingStatusLabel(status) {
    var labels = {
      detected:'یافته تازه', deferred:'به‌روزرسانی', repair_requested:'درخواست اصلاح ثبت شد',
      in_progress:'در حال آماده‌سازی', testing:'در حال آزمون', completed:'تکمیل‌شده',
      failed:'نیازمند بازبینی', archived:'بایگانی‌شده'
    };
    return labels[status] || 'ثبت‌شده';
  }
  function findingSeverityLabel(value) {
    return value === 'high' ? 'مهم' : value === 'medium' ? 'متوسط' : 'کم';
  }
  function patchableFinding(item) {
    var allowed = ['docs/index.html','docs/ai-health-center.js','docs/ai-center-settings.js','docs/performance-diagnostics.js'];
    return !!item && item.protected_area !== true && allowed.indexOf(item.file_path) >= 0;
  }
  function findingById(id) {
    return remoteFindings.filter(function (item) { return item.id === id; })[0] || null;
  }
  function progressPercent(status) {
    return ({ queued:10, reviewing:20, awaiting_approval:35, approved:45, in_progress:60, testing:85, completed:100, failed:100, cancelled:100 })[status] || 5;
  }
  function progressLabel(status) {
    return STATUS_LABELS[status] || 'در صف ثبت';
  }
  function updateComposerOptions() {
    if (!root) return;
    var select = root.querySelector('#bb-ai-folder');
    if (!select) return;
    var selected = select.value;
    var options = '<option value="">صندوق ورودی</option>' + remoteFolders.map(function (folder) {
      return '<option value="' + escapeHtml(folder.id) + '">' + escapeHtml(folder.name) + '</option>';
    }).join('');
    if (select.getAttribute('data-bb-options') !== options) {
      select.innerHTML = options;
      select.setAttribute('data-bb-options', options);
      if (selected) select.value = selected;
    }
  }
  function renderFindingModal(item) {
    if (!item) return '';
    var canDefer = ['detected','deferred','failed'].indexOf(item.status) >= 0;
    var canArchive = ['detected','deferred','repair_requested','failed'].indexOf(item.status) >= 0;
    var canRepair = patchableFinding(item) && ['detected','deferred','failed'].indexOf(item.status) >= 0 && !item.repair_request_id;
    var repairMarkup = canRepair
      ? '<button type="button" class="primary" data-bb-ai-finding-action="repair" data-id="' + escapeHtml(item.id) + '">شروع اصلاح آزمایشی</button>'
      : '<button type="button" disabled title="این مسیر فعلاً در محدوده مجاز اصلاح خودکار نیست">اصلاح خودکار فعلاً در دسترس نیست</button>';
    var progressMarkup = item.repair_request_id
      ? '<button type="button" data-bb-ai-finding-action="progress" data-id="' + escapeHtml(item.id) + '">مشاهده مراحل و پیشرفت</button>'
      : '';
    return '<div class="bb-ai-finding-backdrop" data-bb-ai-finding-backdrop role="presentation"><section class="bb-ai-finding-modal" role="dialog" aria-modal="true" aria-label="جزئیات یافته">' +
      '<div class="bb-ai-finding-modal-head"><b>جزئیات یافتهٔ ممیزی</b>' +
      (canDefer
        ? '<button class="bb-ai-finding-close" type="button" data-bb-ai-finding-action="defer" data-id="' + escapeHtml(item.id) + '" aria-label="ذخیره در به‌روزرسانی‌ها" title="انتقال به به‌روزرسانی‌ها">×</button>'
        : '<button class="bb-ai-finding-close" type="button" data-bb-ai-finding-close aria-label="بستن">×</button>') +
      '</div>' +
      '<div class="bb-ai-finding-meta">' + escapeHtml(item.file_path || '') + ':' + escapeHtml(String(item.line_number || '')) + '</div>' +
      '<div class="bb-ai-finding-top"><span class="bb-ai-severity ' + escapeHtml(item.severity || '') + '">' + findingSeverityLabel(item.severity) + '</span><span class="bb-ai-finding-status">' + findingStatusLabel(item.status) + '</span></div>' +
      '<div class="bb-ai-finding-block"><b>شرح مشکل</b><p>' + escapeHtml(item.issue || '') + '</p></div>' +
      '<div class="bb-ai-finding-block"><b>شاهد از کد</b><p>' + escapeHtml(item.evidence || '') + '</p></div>' +
      '<div class="bb-ai-finding-block"><b>پیشنهاد اصلاح</b><p>' + escapeHtml(item.recommendation || '') + '</p></div>' +
      (item.protected_area ? '<div class="bb-ai-empty">این یافته در مسیر محافظت‌شده قرار دارد؛ فقط می‌توان آن را مشاهده، پیگیری یا بایگانی کرد.</div>' :
        (!patchableFinding(item) ? '<div class="bb-ai-empty">عامل اصلاح آزمایشی فعلاً فقط چهار فایل رابط مجاز را می‌تواند تغییر دهد. برای این مسیر، اصلاح دستی و بازبینی انسانی لازم است.</div>' : '')) +
      '<div class="bb-ai-finding-actions">' +
      (canDefer ? '<button type="button" data-bb-ai-finding-action="defer" data-id="' + escapeHtml(item.id) + '">ذخیره در به‌روزرسانی‌ها</button>' : '') +
      (canArchive ? '<button type="button" data-bb-ai-finding-action="archive" data-id="' + escapeHtml(item.id) + '">بایگانی</button>' : '') +
      repairMarkup + progressMarkup +
      '</div></section></div>';
  }
  function renderProgressModal() {
    var conversation = progressConversation;
    if (!conversation || !conversation.request) return '';
    var request = conversation.request;
    var percent = progressPercent(request.status);
    var events = Array.isArray(conversation.events) ? conversation.events : [];
    var messages = Array.isArray(conversation.messages) ? conversation.messages.filter(function (item) { return item.role !== 'user'; }) : [];
    var timeline = events.map(function (event) {
      return '<div class="bb-ai-progress-event"><b>' + escapeHtml(event.message || progressLabel(event.status)) + '</b><small>' +
        escapeHtml(progressLabel(event.status || request.status)) + ' · ' + escapeHtml(formatDate(event.created_at)) + '</small></div>';
    }).join('');
    if (!timeline) timeline = messages.map(function (item) {
      return '<div class="bb-ai-progress-event"><b>' + escapeHtml(progressLabel(request.status)) + '</b><small>' +
        escapeHtml(item.content || '') + ' · ' + escapeHtml(formatDate(item.created_at)) + '</small></div>';
    }).join('');
    return '<div class="bb-ai-finding-backdrop" role="presentation"><section class="bb-ai-finding-modal" role="dialog" aria-modal="true" aria-label="پیشرفت اصلاح آزمایشی">' +
      '<div class="bb-ai-finding-modal-head"><b>پیشرفت اصلاح آزمایشی</b><button class="bb-ai-finding-close" type="button" data-bb-ai-progress-close aria-label="بستن">×</button></div>' +
      '<div class="bb-ai-finding-meta">' + escapeHtml(request.title || 'درخواست اصلاح') + '</div>' +
      '<div class="bb-ai-finding-top"><b>' + escapeHtml(progressLabel(request.status)) + '</b><b class="num">' + percent + '%</b></div>' +
      '<div class="bb-ai-progress-track"><i style="width:' + percent + '%"></i></div>' +
      '<div class="bb-ai-empty">درصد فقط از وضعیت واقعی ثبت‌شده در سرور محاسبه شده است. این پنجره پیشرفت بررسی، تأیید و آزمون را از رویدادهای ثبت‌شده نمایش می‌دهد.</div>' +
      timeline +
      '<div class="bb-ai-finding-actions"><button type="button" data-bb-ai-progress-refresh="' + escapeHtml(request.id) + '">تازه‌سازی وضعیت</button><button type="button" data-bb-ai-progress-close>بستن</button></div>' +
      '</section></div>';
  }
  function renderFindings() {
    var html = '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('activity') + '</span><div><b>صندوق یافته‌های هوشمند</b><p>نتایج ممیزی سراسری کد در این بخش نگهداری می‌شوند. بستن پنجره، یافته را حذف نمی‌کند؛ آن را به به‌روزرسانی‌ها منتقل می‌کند.</p></div></div>';
    if (findingsStatus === 'loading') html += '<div class="bb-ai-empty">در حال دریافت یافته‌های ثبت‌شده…</div>';
    else if (findingsStatus === 'error') html += '<div class="bb-ai-empty"><strong>دریافت یافته‌ها ناموفق بود</strong>' + escapeHtml(findingsError) + '</div>';
    else {
      var filters = [['active','یافته‌های تازه'],['deferred','به‌روزرسانی‌ها'],['repair_requested','اصلاحات'],['archived','بایگانی‌شده'],['all','همه']];
      html += '<div class="bb-ai-finding-filters">' + filters.map(function (filter) {
        return '<button type="button" class="bb-ai-finding-filter ' + (findingFilter === filter[0] ? 'active' : '') + '" data-bb-ai-finding-filter="' + filter[0] + '">' + filter[1] + '</button>';
      }).join('') + '<button type="button" class="bb-ai-finding-filter" data-bb-ai-refresh>تازه‌سازی</button></div>';
      var visible = remoteFindings.filter(function (item) {
        if (findingFilter === 'active') return ['detected','failed'].indexOf(item.status) >= 0;
        if (findingFilter === 'all') return true;
        return item.status === findingFilter;
      });
      if (!visible.length) html += '<div class="bb-ai-empty"><strong>موردی در این دسته وجود ندارد</strong>پس از اجرای ممیزی، یافته‌ها در اینجا نمایش داده می‌شوند.</div>';
      html += visible.map(function (item) {
        return '<button class="bb-ai-finding-card" type="button" data-bb-ai-finding-open="' + escapeHtml(item.id) + '">' +
          '<div class="bb-ai-finding-top"><span class="bb-ai-severity ' + escapeHtml(item.severity || '') + '">' + findingSeverityLabel(item.severity) + '</span><span class="bb-ai-finding-status">' + findingStatusLabel(item.status) + '</span></div>' +
          '<b>' + escapeHtml(item.issue || 'یافته ممیزی') + '</b><small>' + escapeHtml(item.file_path || '') + ':' + escapeHtml(String(item.line_number || '')) + '</small></button>';
      }).join('');
      html += '<div class="bb-ai-empty">یافته‌های مسیرهای محافظت‌شده فقط برای مشاهده و پیگیری هستند. اصلاح آزمایشی برای مسیرهای مجاز، پس از تحلیل و تأیید شما آغاز می‌شود.</div>';
      html += renderFindingModal(remoteFindings.filter(function (item) { return item.id === selectedFindingId; })[0] || null);
      html += renderProgressModal();
    }
    return html;
  }

  function updateBody() {
    var body = root && root.querySelector('#bb-ai-body');
    if (!body) return;
    if (activeTab === 'history') {
      body.innerHTML = renderHistory();
    } else if (activeTab === 'findings') {
      body.innerHTML = renderFindings();
    } else if (activeTab === 'diagnostics') {
      var mount = body.querySelector('#bb-ai-diagnostics-mount');
      if (!mount) {
        body.innerHTML =
          '<div class="bb-ai-intro"><span class="bb-ai-intro-icon">' + icon('activity') + '</span><div><b>پایش و عیب‌یابی برنامه</b><p>ثبت کنترل‌شده لگ اسکرول، مکث فریم‌ها، خطاهای اجرایی و زمان رندر؛ ارسال گزارش فقط با اقدام و تأیید شما انجام می‌شود.</p></div></div>' +
          '<div id="bb-ai-diagnostics-mount"></div>';
        mount = body.querySelector('#bb-ai-diagnostics-mount');
      }
      if (window.BBPerfDiag && typeof window.BBPerfDiag.mount === 'function') {
        window.BBPerfDiag.mount(mount);
      } else if (mount) {
        mount.innerHTML = '<div class="bb-ai-empty">ماژول پایش در این نسخه بارگذاری نشده است. برنامه را تازه‌سازی کنید.</div>';
      }
    } else {
      var item = activeId ? localItem(activeId) : null;
      body.innerHTML = renderMessages(item);
    }
    var input = root.querySelector('#bb-ai-input');
    var compose = root.querySelector('#bb-ai-compose');
    var currentRequest = activeServerId && activeConversation ? activeConversation.request : null;
    var requestLocked = !!(currentRequest && ['approved','in_progress','testing'].indexOf(currentRequest.status) >= 0);
    if (compose) compose.style.display = activeTab === 'chat' ? '' : 'none';
    if (input) input.disabled = busy || requestLocked;
    updateSubmitState(busy || requestLocked, requestLocked ? 'در حال اجرای درخواست…' : (activeServerId ? 'ارسال پیام به همین درخواست' : 'ثبت درخواست'));
    updateComposerOptions();
  }
  function openPanel() {
    if (!root) build();
    root.classList.add('open');
    document.documentElement.classList.add('bb-ai-open');
    activeTab = 'chat';
    activeId = null;
    activeServerId = null;
    activeConversation = null;
    updateTabs();
    updateBody();
    if (remoteStatus === 'not-loaded') refreshHistory();
    // Do not auto-focus the request textarea on open; mobile keyboards should
    // appear only after the user deliberately taps an input.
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
    launcher.className = 'ib bb-ai-top-launcher';
    launcher.type = 'button';
    launcher.setAttribute('aria-label', 'باز کردن دستیار هوشمند');
    launcher.setAttribute('title', 'دستیار هوشمند');
    launcher.innerHTML = icon('spark') + '<span>دستیار هوشمند</span>';
    var topActions = document.querySelector('#top .ta');
    var themeToggle = document.getElementById('thb');
    if (topActions && themeToggle && themeToggle.parentNode === topActions) {
      topActions.insertBefore(launcher, themeToggle);
    } else {
      document.body.appendChild(launcher);
    }
    root = document.createElement('div');
    root.id = 'bb-ai-overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'مرکز هوشمند بیمه‌بان پرو');
    root.innerHTML = '<section id="bb-ai-window"><header id="bb-ai-head"><span id="bb-ai-mark">' + icon('spark') + '</span><div id="bb-ai-head-copy"><b>مرکز هوشمند بیمه‌بان پرو</b><small>گفت‌وگو · پایش · یافته‌ها · پوشه‌ها · اصلاحات کنترل‌شده</small></div><button id="bb-ai-close" type="button" aria-label="بستن">' + icon('close') + '</button></header><nav id="bb-ai-tabs"><button type="button" class="active" data-bb-ai-tab="chat">' + icon('message') + ' گفت‌وگو</button><button type="button" data-bb-ai-tab="diagnostics">' + icon('activity') + ' پایش و عیب‌یابی</button><button type="button" data-bb-ai-tab="findings">' + icon('spark') + ' یافته‌ها</button><button type="button" data-bb-ai-tab="history">' + icon('history') + ' تاریخچه</button><button type="button" data-bb-ai-tab="new">' + icon('plus') + ' درخواست جدید</button></nav><main id="bb-ai-body"></main><form id="bb-ai-compose"><div class="bb-ai-compose-title"><label for="bb-ai-title">عنوان درخواست (اختیاری)</label><input id="bb-ai-title" maxlength="120" placeholder="در صورت خالی بودن، عنوان از متن درخواست ساخته می‌شود"></div><label for="bb-ai-input">درخواست خود را بنویسید</label><textarea id="bb-ai-input" maxlength="1800" placeholder="مثلاً: در گوشی، بخش مشتریان هنگام اسکرول مکث دارد؛ علت را بررسی و بدون تغییر ظاهر اصلاح کن…"></textarea><div class="bb-ai-compose-meta"><label>پوشه<select id="bb-ai-folder"><option value="">صندوق ورودی</option></select></label><label>نوع درخواست<select id="bb-ai-request-type"><option value="general">عمومی</option><option value="audit">ممیزی</option><option value="performance">عملکرد</option><option value="repair">اصلاح آزمایشی</option></select></label><details class="bb-ai-new-folder"><summary>+ ساخت پوشهٔ جدید</summary><div class="bb-ai-new-folder-row"><input id="bb-ai-new-folder-name" maxlength="80" placeholder="نام پوشه"><button type="button" data-bb-ai-create-folder>ساخت پوشه</button></div></details></div><div id="bb-ai-compose-foot"><button id="bb-ai-submit" type="submit">' + icon('send') + ' ثبت درخواست</button><small>درخواست را بدون نام، شماره تماس یا اطلاعات واقعی مشتری بنویسید؛ تاریخچه و پوشه‌ها بین دستگاه‌ها مشترک‌اند.</small></div></form></section>';
    document.body.appendChild(root);
    launcher.addEventListener('click', openPanel);
    root.addEventListener('click', function (event) {
      var folderButton = event.target.closest('[data-bb-ai-create-folder]');
      if (folderButton) {
        event.preventDefault();
        if (busy) return;
        var folderInput = root.querySelector('#bb-ai-new-folder-name');
        var folderNameValue = String(folderInput && folderInput.value || '').trim();
        if (folderNameValue.length < 2) { if (typeof window.toast === 'function') window.toast('نام پوشه را وارد کنید.', { type:'warn' }); return; }
        folderButton.disabled = true;
        remoteCall({ action:'create_folder', name:folderNameValue, color:'teal' }).then(function (data) {
          if (data.folder) remoteFolders.push(data.folder);
          remoteFolders.sort(function (a,b) { return Number(a.sort_order || 0) - Number(b.sort_order || 0); });
          if (folderInput) folderInput.value = '';
          updateComposerOptions();
          if (typeof window.toast === 'function') window.toast('پوشه ساخته شد و بین دستگاه‌ها مشترک است.', { type:'success' });
        }).catch(function (error) {
          if (typeof window.toast === 'function') window.toast((error && error.message) || 'ساخت پوشه ناموفق بود.', { type:'warn' });
        }).finally(function () { folderButton.disabled = false; });
        return;
      }
      var refreshButton = event.target.closest('[data-bb-ai-refresh]');
      if (refreshButton) { refreshFindings(); return; }
      var filterButton = event.target.closest('[data-bb-ai-finding-filter]');
      if (filterButton) {
        findingFilter = filterButton.getAttribute('data-bb-ai-finding-filter') || 'active';
        selectedFindingId = null;
        progressConversation = null;
        updateBody();
        return;
      }
      var findingOpen = event.target.closest('[data-bb-ai-finding-open]');
      if (findingOpen) {
        selectedFindingId = findingOpen.getAttribute('data-bb-ai-finding-open') || null;
        progressConversation = null;
        updateBody();
        return;
      }
      var findingClose = event.target.closest('[data-bb-ai-finding-close]');
      if (findingClose) { selectedFindingId = null; updateBody(); return; }
      var findingAction = event.target.closest('[data-bb-ai-finding-action]');
      if (findingAction) {
        event.preventDefault();
        if (busy) return;
        var findingId = findingAction.getAttribute('data-id') || '';
        var operation = findingAction.getAttribute('data-bb-ai-finding-action') || '';
        if (!findingId) return;
        if (operation === 'progress') {
          var progressItem = findingById(findingId);
          if (!progressItem || !progressItem.repair_request_id) return;
          busy = true;
          findingAction.disabled = true;
          remoteCall({ action:'detail', requestId:progressItem.repair_request_id }).then(function (data) {
            progressConversation = data;
            progressFindingId = findingId;
            updateBody();
          }).catch(function (error) {
            if (typeof window.toast === 'function') window.toast((error && error.message) || 'دریافت پیشرفت ناموفق بود.', { type:'warn' });
          }).finally(function () { busy = false; });
          return;
        }
        if (operation === 'defer' || operation === 'archive') {
          busy = true;
          findingAction.disabled = true;
          remoteCall({ action:'update_finding', findingId:findingId, status:operation === 'defer' ? 'deferred' : 'archived' }).then(function (data) {
            remoteFindings = remoteFindings.map(function (item) { return item.id === findingId ? data.finding : item; });
            selectedFindingId = null;
            if (typeof window.toast === 'function') window.toast(operation === 'defer' ? 'یافته در بخش به‌روزرسانی‌ها ذخیره شد؛ حذف نشده است.' : 'یافته به بایگانی منتقل شد.', { type:'success' });
            updateBody();
          }).catch(function (error) {
            if (typeof window.toast === 'function') window.toast((error && error.message) || 'به‌روزرسانی یافته ناموفق بود.', { type:'warn' });
          }).finally(function () { busy = false; });
          return;
        }
        if (operation === 'repair') {
          busy = true;
          findingAction.disabled = true;
          remoteCall({ action:'start_repair', findingId:findingId }).then(function (data) {
            remoteFindings = remoteFindings.map(function (item) {
              return item.id === findingId ? Object.assign({}, item, { status:'repair_requested', repair_request_id:data.request.id }) : item;
            });
            selectedFindingId = null;
            activeTab = 'chat';
            activeServerId = data.request.id;
            activeConversation = { request:data.request, messages:[], events:[] };
            updateTabs();
            updateBody();
            if (typeof window.toast === 'function') window.toast('درخواست اصلاح آزمایشی ثبت شد؛ تحلیل انجام می‌شود و اجرای patch نیازمند تأیید جداگانه شماست.', { type:'success', dur:6000 });
          }).catch(function (error) {
            if (typeof window.toast === 'function') window.toast((error && error.message) || 'ثبت درخواست اصلاح ناموفق بود.', { type:'warn', dur:6000 });
          }).finally(function () { busy = false; });
          return;
        }
      }
      var historyRefresh = event.target.closest('[data-bb-ai-history-refresh]');
      if (historyRefresh) { remoteStatus = 'not-loaded'; refreshHistory(); return; }
      var progressClose = event.target.closest('[data-bb-ai-progress-close]');
      if (progressClose) { progressConversation = null; progressFindingId = null; updateBody(); return; }
      var progressRefresh = event.target.closest('[data-bb-ai-progress-refresh]');
      if (progressRefresh) {
        var requestId = progressRefresh.getAttribute('data-bb-ai-progress-refresh') || '';
        if (!requestId || busy) return;
        busy = true;
        remoteCall({ action:'detail', requestId:requestId }).then(function (data) { progressConversation = data; updateBody(); })
          .catch(function (error) { if (typeof window.toast === 'function') window.toast((error && error.message) || 'تازه‌سازی پیشرفت ناموفق بود.', { type:'warn' }); })
          .finally(function () { busy = false; });
        return;
      }
      var approveButton = event.target.closest('[data-bb-ai-approve]');
      if (approveButton) {
        event.preventDefault();
        if (busy) return;
        var approveId = approveButton.getAttribute('data-bb-ai-approve') || '';
        if (!approveId) return;
        busy = true;
        approveButton.disabled = true;
        approveButton.textContent = 'در حال ثبت تأیید…';
        remoteCall({ action:'approve', requestId:approveId }).then(function (data) {
          activeConversation = data;
          remoteRequests = remoteRequests.map(function (item) { return item.id === approveId ? data.request : item; });
          remoteStatus = 'ready';
          remoteError = '';
          if (typeof window.toast === 'function') window.toast('تأیید ثبت شد؛ عامل اجرایی درخواست را در نوبت بعدی بررسی می‌کند.', { type:'success', dur:5000 });
        }).catch(function (error) {
          if (typeof window.toast === 'function') window.toast((error && error.message) || 'ثبت تأیید ناموفق بود.', { type:'warn', dur:5000 });
        }).finally(function () {
          busy = false;
          updateBody();
        });
        return;
      }
      var target = event.target.closest('[data-bb-ai-tab],[data-bb-ai-open],#bb-ai-close,[data-bb-ai-folder-filter]');
      if (!target) { if (event.target === root) closePanel(); return; }
      if (target.id === 'bb-ai-close') { closePanel(); return; }
      if (target.hasAttribute('data-bb-ai-folder-filter')) {
        folderFilter = target.getAttribute('data-bb-ai-folder-filter') || 'all';
        updateBody();
        return;
      }
      if (target.hasAttribute('data-bb-ai-tab')) {
        var tab = target.getAttribute('data-bb-ai-tab');
        if (tab === 'new') {
          activeTab = 'chat'; activeId = null; activeServerId = null; activeConversation = null; remoteError = '';
        } else activeTab = tab;
        updateTabs(); updateBody();
        if (activeTab === 'history') refreshHistory();
        if (activeTab === 'findings') refreshFindings();
        return;
      }
      if (target.hasAttribute('data-bb-ai-open')) {
        var selected = target.getAttribute('data-bb-ai-open') || '';
        activeTab = 'chat'; activeConversation = null; remoteError = '';
        if (selected.indexOf('remote:') === 0) {
          activeId = null; activeServerId = selected.slice(7);
          updateTabs(); updateBody(); loadConversation(activeServerId);
        } else {
          activeId = selected; activeServerId = null;
          updateTabs(); updateBody();
        }
      }
    });
    root.querySelector('#bb-ai-compose').addEventListener('submit', function (event) {
      event.preventDefault();
      if (busy) return;
      var input = root.querySelector('#bb-ai-input');
      var titleInput = root.querySelector('#bb-ai-title');
      var folderSelect = root.querySelector('#bb-ai-folder');
      var typeSelect = root.querySelector('#bb-ai-request-type');
      var content = String(input.value || '').trim();
      var requestTitle = String(titleInput && titleInput.value || '').trim().slice(0, 120);
      var folderId = String(folderSelect && folderSelect.value || '').trim();
      var requestType = String(typeSelect && typeSelect.value || 'general');
      if (!content) { input.focus(); return; }
      if (content.length > 1800) { if (typeof window.toast === 'function') window.toast('متن درخواست حداکثر ۱۸۰۰ نویسه باشد.', { type:'warn' }); return; }
      busy = true;
      updateSubmitState(true, 'در حال ثبت امن…');
      input.disabled = true;

      function finish() {
        busy = false;
        input.disabled = false;
        input.value = '';
        if (titleInput) titleInput.value = '';
        if (folderSelect) folderSelect.value = '';
        updateSubmitState(false);
        updateBody();
        input.focus();
      }

      if (activeServerId) {
        remoteCall({action:'message',requestId:activeServerId,content:content}).then(function () {
          remoteStatus = 'not-loaded';
          remoteError = '';
          return remoteCall({action:'detail',requestId:activeServerId});
        }).then(function (data) {
          activeConversation = data;
          remoteRequests = remoteRequests.map(function (x) { return x.id === activeServerId ? data.request : x; });
          if (typeof window.toast === 'function') window.toast('پیام به گفت‌وگوی مشترک اضافه شد.', { type:'success' });
        }).catch(function (error) {
          if (typeof window.toast === 'function') window.toast((error && error.message) || 'ثبت پیام ناموفق بود.', { type:'warn', dur:5000 });
        }).finally(finish);
        return;
      }

      var items = readItems();
      var item = { id:'bbai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), request:content, createdAt:new Date().toISOString(), status:'local-draft' };
      items.unshift(item);
      if (!writeItems(items)) {
        finish();
        if (typeof window.toast === 'function') window.toast('ذخیره محلی ممکن نشد؛ فضای ذخیره‌سازی مرورگر را بررسی کنید.', { type:'warn' });
        return;
      }
      activeId = item.id;
      activeServerId = null;
      activeConversation = null;
      remoteCall({action:'create',content:content,title:requestTitle,folderId:folderId,requestType:requestType,deviceId:getDeviceId(),appVersion:'14.0.66'}).then(function (data) {
        item.serverId = data.request.id;
        item.status = data.request.status;
        writeItems(readItems().map(function (x) { return x.id === item.id ? item : x; }));
        activeId = null;
        activeServerId = data.request.id;
        activeConversation = data;
        remoteRequests.unshift(data.request);
        remoteStatus = 'ready';
        if (typeof window.toast === 'function') window.toast('درخواست در سرور امن ثبت شد و بین دستگاه‌ها قابل مشاهده است.', { type:'success', dur:4500 });
      }).catch(function (error) {
        if (typeof window.toast === 'function') window.toast('درخواست فقط روی همین دستگاه ذخیره شد: ' + ((error && error.message) || 'اتصال سرور در دسترس نیست.'), { type:'warn', dur:6000 });
      }).finally(finish);
    });
    root.addEventListener('change', function (event) {
      var moveSelect = event.target && event.target.closest ? event.target.closest('[data-bb-ai-move-request]') : null;
      if (!moveSelect) return;
      var requestId = moveSelect.getAttribute('data-bb-ai-move-request') || '';
      var folderId = moveSelect.value || '';
      if (!requestId || !folderId || busy) return;
      moveSelect.disabled = true;
      remoteCall({ action:'move_request', requestId:requestId, folderId:folderId }).then(function (data) {
        remoteRequests = remoteRequests.map(function (item) { return item.id === requestId ? data.request : item; });
        if (typeof window.toast === 'function') window.toast('درخواست به پوشهٔ انتخاب‌شده منتقل شد.', { type:'success' });
        updateBody();
      }).catch(function (error) {
        if (typeof window.toast === 'function') window.toast((error && error.message) || 'انتقال درخواست ناموفق بود.', { type:'warn' });
        remoteStatus = 'not-loaded';
        refreshHistory();
      }).finally(function () { moveSelect.disabled = false; });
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
    version:'ui-3',
    open:openPanel,
    close:closePanel,
    getLocalHistory:readItems,
    getStatus:function(){return {remoteStatus:remoteStatus,requestCount:remoteRequests.length,busy:busy,version:'ui-3',findingCount:remoteFindings.length,folderCount:remoteFolders.length};},
    refreshHistory:refreshHistory
  };
})();