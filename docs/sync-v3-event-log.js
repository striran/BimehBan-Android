(function () {
  'use strict';

  var STORAGE_KEY = 'bb_event_log_v1';
  var MAX_ITEMS = 100;
  var MAX_MESSAGE = 6000;
  var MAX_DETAILS = 10000;
  var lastPanel = null;

  function plain(value) {
    var text = '';
    if (value == null) return '';
    if (typeof value === 'string') text = value;
    else if (value && value.message) text = String(value.message);
    else {
      try { text = JSON.stringify(value); }
      catch (_) { text = String(value); }
    }
    return String(text)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li)>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[ \t]+/g, ' ')
      .trim()
      .slice(0, MAX_MESSAGE);
  }

  function readEntries() {
    try {
      var value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(value) ? value.filter(function (item) {
        return item && typeof item === 'object' && typeof item.message === 'string';
      }).slice(-MAX_ITEMS) : [];
    } catch (_) { return []; }
  }

  function writeEntries(entries) {
    var list = entries.slice(-MAX_ITEMS);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      return;
    } catch (_) {}
    while (list.length > 10) {
      list.shift();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        return;
      } catch (_) {}
    }
  }

  function timeText(value) {
    try {
      return new Date(value).toLocaleString('fa-IR');
    } catch (_) {
      return new Date(value).toISOString();
    }
  }

  function levelText(level) {
    return level === 'error' ? 'خطا' :
      level === 'warning' ? 'هشدار' :
      level === 'success' ? 'موفقیت' : 'اطلاع';
  }

  function renderPanel() {
    var panel = document.querySelector('[data-bbevent-panel]');
    if (!panel) return;
    var listNode = panel.querySelector('[data-bbevent-list]');
    var countNode = panel.querySelector('[data-bbevent-count]');
    if (!listNode) return;
    var entries = readEntries();
    var expanded = panel.getAttribute('data-bbevent-expanded') === 'true';
    if (countNode) countNode.textContent = 'تعداد پیام‌های ذخیره‌شده: ' + entries.length;
    listNode.textContent = '';

    if (!entries.length) {
      panel.removeAttribute('data-bbevent-expanded');
      var empty = document.createElement('p');
      empty.className = 'bb-el-empty';
      empty.textContent = 'هنوز پیامی ثبت نشده است.';
      listNode.appendChild(empty);
      return;
    }

    function createEntryCard(item) {
      var card = document.createElement('article');
      card.className = 'bb-el-entry bb-el-' + (item.level || 'info');

      var meta = document.createElement('div');
      meta.className = 'bb-el-meta';
      var level = document.createElement('b');
      level.textContent = levelText(item.level);
      var time = document.createElement('time');
      time.textContent = timeText(item.at);
      meta.appendChild(level);
      meta.appendChild(time);

      var source = document.createElement('div');
      source.className = 'bb-el-source';
      source.textContent = item.source || 'برنامه';

      var message = document.createElement('div');
      message.className = 'bb-el-message';
      message.textContent = item.message;

      card.appendChild(meta);
      card.appendChild(source);
      card.appendChild(message);

      if (item.details) {
        var details = document.createElement('details');
        details.className = 'bb-el-details';
        var summary = document.createElement('summary');
        summary.textContent = 'جزئیات فنی';
        var pre = document.createElement('pre');
        pre.textContent = item.details;
        details.appendChild(summary);
        details.appendChild(pre);
        card.appendChild(details);
      }
      return card;
    }

    // Keep the newest event visible; the remaining recent events are opt-in.
    var visibleEntries = entries.slice(-25).reverse();
    var firstRow = document.createElement('div');
    firstRow.className = 'bb-el-first-row';
    firstRow.appendChild(createEntryCard(visibleEntries[0]));

    if (visibleEntries.length > 1) {
      var moreCount = visibleEntries.length - 1;
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'btn btn-g btn-sm bb-el-toggle';
      toggle.setAttribute('data-bbevent-action', 'toggle-more');
      toggle.setAttribute('data-more-count', String(moreCount));
      toggle.setAttribute('aria-controls', 'bb-event-log-more');
      toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggle.textContent = expanded ? 'بستن گزارش‌های بیشتر' : 'نمایش بقیه گزارش‌ها (' + moreCount.toLocaleString('fa-IR') + ')';
      firstRow.appendChild(toggle);
    }
    listNode.appendChild(firstRow);

    if (visibleEntries.length > 1) {
      var more = document.createElement('div');
      more.className = 'bb-el-more';
      more.id = 'bb-event-log-more';
      more.setAttribute('data-bbevent-more', '1');
      more.hidden = !expanded;
      visibleEntries.slice(1).forEach(function (item) {
        more.appendChild(createEntryCard(item));
      });
      listNode.appendChild(more);
    }
  }

  function record(level, message, source, details) {
    try {
      var text = plain(message);
      if (!text) return;
      var now = Date.now();
      var entries = readEntries();
      var previous = entries.length ? entries[entries.length - 1] : null;
      if (previous && previous.level === level && previous.message === text &&
          now - Number(previous.at || 0) < 1200) return;

      entries.push({
        at: now,
        level: level || 'info',
        source: plain(source || 'برنامه').slice(0, 100),
        message: text,
        details: String(details || '').slice(0, MAX_DETAILS)
      });
      writeEntries(entries);
      renderPanel();
    } catch (_) {}
  }

  function inferLevel(message, bad) {
    if (bad) return 'error';
    return /خطا|ناموفق|توقف|تعارض|ناسازگار|ناقص|رد شد|معتبر نیست/i.test(message) ? 'warning' : 'info';
  }

  function installWrappers() {
    // toast() and xstat() are closure-scoped inside the main SPA IIFE. They
    // now write to this logger directly; wrapping window properties would miss
    // internal calls and make the on-screen report appear empty.
    if (typeof window.xafter === 'function' && !window.xafter.__bbEventLogWrapped) {
      var originalAfter = window.xafter;
      var wrappedAfter = function () {
        var result = originalAfter.apply(this, arguments);
        try { ensurePanel(); } catch (_) {}
        return result;
      };
      wrappedAfter.__bbEventLogWrapped = true;
      window.xafter = wrappedAfter;
    }
  }

  function ensurePanel() {
    var host = document.getElementById('xset');
    if (!host || host.querySelector('[data-bbevent-panel]')) return;

    var panel = document.createElement('section');
    panel.className = 'xsec bb-event-log';
    panel.setAttribute('data-bbevent-panel', '1');
    panel.innerHTML =
      '<h4>🧾 گزارش پیام‌ها و خطاها <span class="bb-el-count" data-bbevent-count></span></h4>' +
      '<p class="bb-el-help">پیام‌های برنامه، تغییر وضعیت همگام‌سازی و خطاها اینجا ذخیره می‌شوند؛ حتی اگر اعلان کوتاه ناپدید شود یا برنامه را ببندید. این گزارش فقط روی همین دستگاه نگهداری می‌شود.</p>' +
      '<div class="bb-el-actions">' +
      '<button type="button" class="btn btn-p btn-sm" data-bbevent-action="copy">کپی گزارش کامل</button>' +
      '<button type="button" class="btn btn-g btn-sm" data-bbevent-action="download">دانلود فایل گزارش</button>' +
      '</div>' +
      '<div class="bb-el-list" data-bbevent-list role="log" aria-live="polite"></div>' + '<p class="bb-el-feedback" data-bbevent-feedback aria-live="polite"></p>';
    var syncSection = Array.prototype.slice.call(host.querySelectorAll('.xsec')).find(function (section) {
      var heading = section.querySelector('h4');
      return heading && heading.textContent.indexOf('همگام‌سازی امن') >= 0;
    });
    if (syncSection && syncSection.parentNode) syncSection.insertAdjacentElement('afterend', panel);
    else host.appendChild(panel);
    lastPanel = panel;
    renderPanel();
  }

  function exportText() {
    var entries = readEntries();
    var lines = [
      'بیمه‌بان پرو - گزارش پیام‌ها و خطاها',
      'نسخه ثبت رویداد: r15',
      'زمان تهیه گزارش: ' + timeText(Date.now()),
      'تعداد رویدادها: ' + entries.length,
      '----------------------------------------'
    ];
    entries.forEach(function (item, index) {
      lines.push(
        '#' + (index + 1) + ' | ' + timeText(item.at) + ' | ' + levelText(item.level) + ' | ' + (item.source || 'برنامه'),
        item.message
      );
      if (item.details) lines.push('جزئیات فنی:\n' + item.details);
      lines.push('----------------------------------------');
    });
    return lines.join('\n');
  }

  function legacyCopy(value) {
    var input = document.createElement('textarea');
    input.value = value;
    input.setAttribute('readonly', 'readonly');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    input.style.pointerEvents = 'none';
    document.body.appendChild(input);
    input.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    input.remove();
    return ok;
  }

  function handleActions(event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-bbevent-action]') : null;
    if (!button) return;
    var action = button.getAttribute('data-bbevent-action');
    if (action !== 'copy' && action !== 'download' && action !== 'toggle-more') return;
    event.preventDefault();
    event.stopPropagation();

    if (action === 'toggle-more') {
      var panel = button.closest('[data-bbevent-panel]');
      var more = panel && panel.querySelector('[data-bbevent-more]');
      if (!panel || !more) return;
      var opening = more.hidden;
      more.hidden = !opening;
      panel.setAttribute('data-bbevent-expanded', opening ? 'true' : 'false');
      button.setAttribute('aria-expanded', opening ? 'true' : 'false');
      button.textContent = opening ? 'بستن گزارش‌های بیشتر' :
        'نمایش بقیه گزارش‌ها (' + Number(button.getAttribute('data-more-count') || 0).toLocaleString('fa-IR') + ')';
      return;
    }

    var text = exportText();

    if (action === 'copy') {
      var status = document.querySelector('[data-bbevent-feedback]');
      var promise = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); })
        : Promise.resolve(legacyCopy(text));
      promise.then(function (ok) {
        if (status) status.textContent = ok ? 'گزارش کپی شد؛ اینجا در پیام برای پشتیبانی جای‌گذاری کنید.' : 'کپی خودکار انجام نشد؛ از دکمه دانلود فایل گزارش استفاده کنید.';
      }).catch(function () {
        if (status) status.textContent = 'کپی خودکار انجام نشد؛ از دکمه دانلود فایل گزارش استفاده کنید.';
      });
      return;
    }

    try {
      var blob = new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = 'bimehban-event-log-' + new Date().toISOString().slice(0, 10) + '.txt';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      var feedback = document.querySelector('[data-bbevent-feedback]');
      if (feedback) feedback.textContent = 'فایل گزارش در پوشه دانلودها ذخیره می‌شود.';
    } catch (_) {
      var feedback2 = document.querySelector('[data-bbevent-feedback]');
      if (feedback2) feedback2.textContent = 'ساخت فایل گزارش ممکن نشد؛ از کپی گزارش کامل استفاده کنید.';
    }
  }

  function addStyles() {
    if (document.getElementById('bb-event-log-style')) return;
    var style = document.createElement('style');
    style.id = 'bb-event-log-style';
    style.textContent =
      '.bb-event-log{border:1px solid var(--ln);border-radius:16px;background:var(--sf);padding:14px;margin:12px 0}' +
      '.bb-event-log h4{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}' +
      '.bb-event-log .bb-el-count{font-size:.68rem;font-weight:600;color:var(--tx3)}' +
      '.bb-event-log .bb-el-help{font-size:.76rem;line-height:1.9;color:var(--tx3);margin:7px 0 11px}' +
      '.bb-event-log .bb-el-actions{display:flex;gap:8px;flex-wrap:wrap}' +
      '.bb-event-log .bb-el-list{display:grid;gap:8px;margin-top:12px;max-height:390px;overflow:auto;overscroll-behavior:contain}' +
      '.bb-event-log .bb-el-first-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(116px,156px);align-items:stretch;gap:8px;min-width:0}' +
      '.bb-event-log .bb-el-first-row>.bb-el-entry{width:100%;min-width:0}' +
      '.bb-event-log .bb-el-toggle{width:100%;min-width:0;align-self:stretch;white-space:normal;overflow-wrap:anywhere;line-height:1.7;min-height:42px;padding-inline:8px}' +
      '.bb-event-log .bb-el-more{display:grid;gap:8px;margin-top:8px}' +
      '.bb-event-log .bb-el-more[hidden]{display:none!important}' +
      '.bb-event-log .bb-el-entry{border:1px solid var(--ln);border-radius:12px;padding:10px;background:var(--sf2,var(--sf));min-width:0}' +
      '.bb-event-log .bb-el-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.7rem;color:var(--tx3)}' +
      '.bb-event-log .bb-el-error .bb-el-meta b{color:var(--bdT)}' +
      '.bb-event-log .bb-el-warning .bb-el-meta b{color:var(--wnT)}' +
      '.bb-event-log .bb-el-success .bb-el-meta b{color:var(--okT)}' +
      '.bb-event-log .bb-el-source{font-size:.68rem;color:var(--tx3);margin-top:4px}' +
      '.bb-event-log .bb-el-message{font-size:.8rem;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:3px;color:var(--tx)}' +
      '.bb-event-log .bb-el-details{margin-top:7px;font-size:.72rem;color:var(--tx3)}' +
      '.bb-event-log .bb-el-details pre{white-space:pre-wrap;overflow-wrap:anywhere;direction:ltr;text-align:left;max-height:180px;overflow:auto;font-size:.68rem;padding:8px;border-radius:8px;background:var(--bg);color:var(--tx)}' +
      '.bb-event-log .bb-el-empty{font-size:.76rem;color:var(--tx3);margin:4px 0}' +
      '.bb-event-log [data-bbevent-feedback]{font-size:.7rem;color:var(--tx3);min-height:1.4em;margin:8px 0 0}' +
      '@media(max-width:600px){.bb-event-log{padding:11px}.bb-event-log .bb-el-list{max-height:45vh;min-width:0}.bb-event-log .bb-el-actions>*{flex:1 1 140px}.bb-event-log .bb-el-first-row{grid-template-columns:minmax(0,1fr) minmax(98px,112px);gap:6px;align-items:stretch}.bb-event-log .bb-el-toggle{width:100%;min-width:0;min-height:100%;align-self:stretch;font-size:.67rem;padding-inline:6px}}';
    document.head.appendChild(style);
  }

  function boot() {
    addStyles();
    installWrappers();
    document.addEventListener('click', handleActions, true);
    window.addEventListener('error', function (event) {
      var error = event.error;
      record('error', event.message || (error && error.message) || 'خطای نامشخص جاوااسکریپت',
        'خطای جاوااسکریپت', error && error.stack ? error.stack : (event.filename ? event.filename + ':' + event.lineno + ':' + event.colno : ''));
    });
    window.addEventListener('unhandledrejection', function (event) {
      var reason = event.reason;
      record('error', reason && reason.message ? reason.message : String(reason || 'خطای ناهمگام نامشخص'),
        'خطای Promise', reason && reason.stack ? reason.stack : '');
    });

    ensurePanel();
    var app = document.getElementById('app');
    if (app && window.MutationObserver) {
      var observer = new MutationObserver(function () {
        if (document.getElementById('xset') && !document.querySelector('[data-bbevent-panel]')) ensurePanel();
      });
      observer.observe(app, { childList: true, subtree: true });
    }
    record('info', 'ثبت پیام‌ها و خطاها فعال شد.', 'راه‌اندازی گزارش');
  }

  window.BBEventLog = {
    record: record,
    exportText: exportText,
    render: renderPanel,
    version: 'r15'
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();