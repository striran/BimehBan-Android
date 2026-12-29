(function () {
  'use strict';
  var CARD_ID = 'bb-ai-center-settings-card';
  function icon() {
    return '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 13.8 8.2 19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z"/></svg>';
  }
  function injectCard() { // توضیح فارسی برای injectCard
    var home = document.querySelector('#app .bb-settings-view.bb-settings-home');
    var grid = home && home.querySelector('.bb-settings-grid');
    if (!grid || grid.querySelector('#' + CARD_ID)) return;
    var status = window.BBAIHealthCenter && typeof window.BBAIHealthCenter.getStatus === 'function'
      ? window.BBAIHealthCenter.getStatus() : null;
    var card = document.createElement('button');
    card.type = 'button';
    card.id = CARD_ID;
    card.className = 'bb-settings-category bb-tone-teal bb-ai-center-settings-card';
    card.setAttribute('data-a', 'bbaiopen');
    card.setAttribute('aria-label', 'باز کردن مرکز هوشمند مدیریت و توسعه برنامه');
    card.innerHTML =
      '<span class="bb-settings-icon">' + icon() + '</span>' +
      '<span class="bb-settings-copy"><b>مرکز هوشمند مدیریت و توسعه</b>' +
      '<small>گفت‌وگو، پایش عملکرد، عیب‌یابی و اصلاحات کنترل‌شده</small>' +
      '<em>پایش یکپارچه · اجرای اصلاحات با تأیید شما</em></span>' +
      '<span class="bb-settings-foot"><span>' +
      (status && status.remoteStatus === 'ready' ? 'تاریخچه متصل · ' + String(status.requestCount || 0) + ' درخواست' : 'مدیریت هوشمند برنامه') +
      '</span><b>←</b></span>';
    grid.appendChild(card);
  }
  function scheduleInject() {
    window.setTimeout(injectCard, 0);
    window.setTimeout(injectCard, 120);
  }
  document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest
      ? event.target.closest('[data-a="nav"][data-p="settings"],[data-a="bbsettingsback"],[data-a="bbaiopen"]')
      : null;
    if (!target) return;
    if (target.getAttribute('data-a') === 'bbaiopen') {
      event.preventDefault();
      if (window.BBAIHealthCenter && typeof window.BBAIHealthCenter.open === 'function') {
        window.BBAIHealthCenter.open();
      }
      return;
    }
    scheduleInject();
  }, false);
  window.addEventListener('hashchange', scheduleInject);
  scheduleInject();
})();