(function(root, factory) {
  'use strict';
  var core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.BBReferralProgramCore = core;
  function install(app) {
    if (!app || !app.document || !app.BBAppBridge || !app.ST || app.BBReferralProgram) return;
    var bridge = app.BBAppBridge;
    var ui = { tab: 'overview', selectedCustomer: '', search: '', editRule: '', showRuleForm: false, reportType: 'all', fromDate: '', toDate: '' };
    var stylesAdded = false;
    function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
    function state() { return app.ST; }
    function customers() { return state().data.customers || []; }
    function policies() { return state().data.policies || []; }
    function types() { return state().data.types || []; }
    function uid() {
      try { if (app.crypto && app.crypto.randomUUID) return app.crypto.randomUUID(); } catch (_) {}
      return 'rp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }
    function now() { return new Date().toISOString(); }
    function esc(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function(ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
    function fa(value) {
      var digits = '۰۱۲۳۴۵۶۷۸۹';
      return String(value == null ? '' : value).replace(/\d/g, function(d) { return digits[+d]; });
    }
    function number(value) { var n = Number(value); return isFinite(n) ? n : 0; }
    function displayAmount(value) { return bridge.displayAmount ? bridge.displayAmount(number(value)) : number(value); }
    function currencyUnit() { return bridge.currencyUnit ? bridge.currencyUnit() : 'تومان'; }
    function parseAmount(value) { return bridge.parseMoney ? bridge.parseMoney(value) : number(value); }
    function money(value) {
      var amount = bridge.money ? bridge.money(number(value)) : fa(String(Math.round(number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, '٬'));
      return amount + ' ' + currencyUnit();
    }
    function dateOnly(value) {
      if (!value) return '';
      var s = String(value);
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      var d = new Date(s);
      return isNaN(d.getTime()) ? s.slice(0, 10) : d.toISOString().slice(0, 10);
    }
    function config() {
      if (!state().settings.referralProgram || typeof state().settings.referralProgram !== 'object') {
        var stamp = '2026-12-31T00:00:00.000Z', day = '2026-12-31';
        state().settings.referralProgram = {
          version: 1, enabled: true, directRewardsOnly: true, qualifyingPayment: 'fully-paid', codePrefix: 'BB',
          rules: [
            { id: 'rp-default-1', name: 'شروع باشگاه', threshold: 1, rewardType: 'percent', rewardValue: 5, maxAmount: 0, qualificationTypeIds: [], rewardTypeIds: [], validDays: 180, active: true, createdAt: stamp, effectiveFrom: day },
            { id: 'rp-default-2', name: 'همراه وفادار', threshold: 2, rewardType: 'percent', rewardValue: 8, maxAmount: 0, qualificationTypeIds: [], rewardTypeIds: [], validDays: 180, active: true, createdAt: stamp, effectiveFrom: day },
            { id: 'rp-default-3', name: 'سفیر نقره‌ای', threshold: 5, rewardType: 'percent', rewardValue: 15, maxAmount: 0, qualificationTypeIds: [], rewardTypeIds: [], validDays: 270, active: true, createdAt: stamp, effectiveFrom: day },
            { id: 'rp-default-4', name: 'سفیر طلایی', threshold: 10, rewardType: 'free', rewardValue: 100, maxAmount: 0, qualificationTypeIds: [], rewardTypeIds: [], validDays: 365, active: true, createdAt: stamp, effectiveFrom: day }
          ]
        };
      }
      var cfg = state().settings.referralProgram;
      if (!Array.isArray(cfg.rules)) cfg.rules = [];
      if (!cfg.codePrefix) cfg.codePrefix = 'BB';
      return cfg;
    }
    function findCustomer(id) {
      return customers().filter(function(c) { return c && String(c.id) === String(id); })[0] || null;
    }
    function codeFor(customer, prefix) {
      if (!customer || customer.id == null) return '';
      var input = String(customer.id), hash = 2166136261;
      for (var i = 0; i < input.length; i++) { hash ^= input.charCodeAt(i); hash = Math.imul(hash, 16777619); }
      var token = (hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(-7);
      return String(prefix || config().codePrefix || 'BB').replace(/[^A-Z0-9]/gi, '').toUpperCase() + '-' + token;
    }
    function normalizeCode(value) { return String(value || '').trim().toUpperCase().replace(/[\sـ]/g, ''); }
    function resolveCode(code, excludeId) {
      var target = normalizeCode(code);
      if (!target) return { status: 'empty', customer: null };
      var matches = customers().filter(function(c) {
        return c && String(c.id) !== String(excludeId || '') && normalizeCode(codeFor(c)) === target;
      });
      if (!matches.length) return { status: 'not-found', customer: null };
      if (matches.length > 1) return { status: 'ambiguous', customer: null };
      return { status: 'ok', customer: matches[0] };
    }
    function isPolicyPaid(policy) {
      if (!policy || policy.cancelled === true || policy.voided === true ||
          ['cancelled', 'void', 'refunded', 'returned'].indexOf(String(policy.status || '').toLowerCase()) >= 0 ||
          ['cancelled', 'void', 'refunded', 'returned'].indexOf(String(policy.paymentStatus || '').toLowerCase()) >= 0) return false;
      if (policy.payType === 'cash') return policy.paid !== false && policy.paymentStatus !== 'unpaid' && policy.paymentStatus !== 'pending';
      if (policy.payType !== 'inst') return policy.paid === true || policy.paymentStatus === 'paid' || policy.paymentStatus === 'settled';
      var installments = Array.isArray(policy.installments) ? policy.installments : [];
      return installments.length > 0 && installments.every(function(item) { return !!(item && item.paid); });
    }
    function policyMatchesTypes(policy, typeIds) {
      return !Array.isArray(typeIds) || !typeIds.length || typeIds.indexOf(String(policy.typeId)) >= 0;
    }
    function referralStartedForRule(referral, policy, rule) {
      var from = dateOnly(rule && (rule.effectiveFrom || rule.createdAt));
      var referralAt = new Date(referral && referral.createdAt || '').getTime();
      var issuedAtValue = policy && (policy.createdAt || policy.issuedAt);
      var issuedAt = new Date(issuedAtValue || '').getTime();
      var issuedDate = dateOnly(issuedAtValue);
      if (!isFinite(referralAt) || !isFinite(issuedAt) || issuedAt < referralAt || !issuedDate) return false;
      return !from || issuedDate >= from;
    }
    function hasQualifyingPolicy(customer, rule, allPolicies) {
      if (!customer) return false;
      var rows = Array.isArray(allPolicies) ? allPolicies : policies();
      // The policy number is the app's issuance marker; a saved draft without it is not a successful referral.
      return rows.some(function(policy) {
        return policy && String(policy.customerId) === String(customer.id) && !!String(policy.number || '').trim() && isPolicyPaid(policy) &&
          policyMatchesTypes(policy, rule && rule.qualificationTypeIds) && referralStartedForRule(customer.referral, policy, rule);
      });
    }
    function qualifyingCount(referrerId, rule, allCustomers, allPolicies) {
      var rows = Array.isArray(allCustomers) ? allCustomers : customers();
      var list = Array.isArray(allPolicies) ? allPolicies : policies();
      var seen = Object.create(null), count = 0;
      rows.forEach(function(customer) {
        var link = customer && customer.referral;
        if (!link || String(link.referrerCustomerId) !== String(referrerId) || seen[customer.id]) return;
        if (hasQualifyingPolicy(customer, rule, list)) { seen[customer.id] = true; count++; }
      });
      return count;
    }
    function wouldCreateCycle(customerId, referrerId, allCustomers) {
      if (String(customerId) === String(referrerId)) return true;
      var rows = Array.isArray(allCustomers) ? allCustomers : customers();
      var cursor = String(referrerId), visited = Object.create(null), byId = Object.create(null);
      rows.forEach(function(c) { if (c) byId[String(c.id)] = c; });
      while (cursor && !visited[cursor]) {
        if (cursor === String(customerId)) return true;
        visited[cursor] = true;
        var current = byId[cursor];
        cursor = current && current.referral ? String(current.referral.referrerCustomerId || '') : '';
      }
      return false;
    }
    function rewardSnapshot(rule) {
      return {
        ruleId: String(rule.id || rule.ruleId || ''),
        ruleName: String(rule.name || rule.ruleName || 'پاداش معرفی'),
        threshold: number(rule.threshold),
        rewardType: String(rule.rewardType || 'percent'),
        rewardValue: number(rule.rewardValue),
        maxAmount: number(rule.maxAmount),
        rewardTypeIds: Array.isArray(rule.rewardTypeIds) ? rule.rewardTypeIds.map(String) : [],
        validDays: number(rule.validDays),
        effectiveFrom: String(rule.effectiveFrom || '')
      };
    }
    function createRewardRecord(rule, count, at, ownerId) {
      var stamp = at || now(), snapshot = rewardSnapshot(rule), expiresAt = '';
      if (snapshot.validDays > 0) {
        var expiry = new Date(stamp);
        expiry.setDate(expiry.getDate() + snapshot.validDays);
        expiresAt = expiry.toISOString();
      }
      // One deterministic ledger key per referrer/rule prevents duplicate grants from two devices.
      var rewardId = ownerId == null ? uid() : 'rp-reward-' + encodeURIComponent(String(ownerId)) + '-' + encodeURIComponent(snapshot.ruleId);
      return { id: rewardId, ruleId: snapshot.ruleId, snapshot: snapshot, grantedAt: stamp, expiresAt: expiresAt,
        qualificationCountAtGrant: number(count), status: 'available', usedAt: null, usedPolicyId: null };
    }
    function calculateDiscount(reward, premium, commission, typeId, policyId) {
      if (!reward || !reward.snapshot) return { ok: false, amount: 0, reason: 'پاداش معتبر نیست.' };
      var snapshot = reward.snapshot;
      if (reward.status === 'used' && String(reward.usedPolicyId || '') !== String(policyId || '')) return { ok: false, amount: 0, reason: 'این پاداش قبلاً استفاده شده است.' };
      if (reward.status === 'revoked' || reward.status === 'expired') return { ok: false, amount: 0, reason: 'این پاداش قابل استفاده نیست.' };
      if (reward.expiresAt && new Date(reward.expiresAt).getTime() < Date.now() && String(reward.usedPolicyId || '') !== String(policyId || '')) return { ok: false, amount: 0, reason: 'اعتبار این پاداش به پایان رسیده است.' };
      var allowed = Array.isArray(snapshot.rewardTypeIds) ? snapshot.rewardTypeIds : [];
      if (allowed.length && allowed.indexOf(String(typeId)) < 0) return { ok: false, amount: 0, reason: 'این پاداش برای نوع بیمه انتخاب‌شده قابل استفاده نیست.' };
      var gross = Math.max(0, number(premium)), agencyCommission = Math.max(0, number(commission));
      var desired = snapshot.rewardType === 'percent' ? Math.round(gross * Math.max(0, number(snapshot.rewardValue)) / 100) :
        snapshot.rewardType === 'fixed' ? Math.max(0, number(snapshot.rewardValue)) :
        snapshot.rewardType === 'free' ? gross : 0;
      var ceiling = Math.min(gross, agencyCommission);
      if (number(snapshot.maxAmount) > 0) ceiling = Math.min(ceiling, number(snapshot.maxAmount));
      var amount = Math.max(0, Math.min(desired, ceiling));
      if (amount <= 0) return { ok: false, amount: 0, reason: 'کارمزد قابل تخصیص برای این پاداش کافی نیست.' };
      return { ok: true, amount: amount, requestedAmount: desired, capped: amount < desired, reason: '' };
    }
    function getReferrals(referrerId) {
      return customers().filter(function(c) { return c && c.referral && String(c.referral.referrerCustomerId) === String(referrerId); });
    }
    function getRewards(referrer) {
      return referrer && Array.isArray(referrer.referralRewards) ? referrer.referralRewards : [];
    }
    function activeRules() { var cfg = config(); return cfg.enabled === false ? [] : cfg.rules.filter(function(r) { return r && r.active !== false; }); }
    function reconcileCustomerStatus() {
      var changed = false, rows = customers(), rules = config().rules || [], list = policies();
      rows.forEach(function(customer) {
        if (!customer || !customer.referral || !customer.referral.referrerCustomerId) return;
        // Qualification is derived from current policy/payment state, never kept sticky
        // after a qualifying policy is cancelled or an installment is reversed.
        var qualifies = core.isReferralQualified(customer, rules, list);
        var next = qualifies ? 'qualified' : 'pending';
        if (customer.referral.status !== next) { customer.referral.status = next; changed = true; }
        if (qualifies && !customer.referral.qualifiedAt) { customer.referral.qualifiedAt = now(); changed = true; }
      });
      return changed;
    }
    function reconcileRewardStatuses() {
      var changed = false, rows = customers(), rules = config().rules || [], list = policies();
      rows.forEach(function(referrer) {
        getRewards(referrer).forEach(function(reward) {
          if (!reward || !reward.snapshot) return;
          var rule = rules.filter(function(item) { return item && String(item.id) === String(reward.ruleId); })[0];
          if (!rule) return;
          var count = qualifyingCount(referrer.id, rule, rows, list);
          if (core.reconcileRewardQualification(reward, count, now())) changed = true;
        });
      });
      return changed;
    }
    function grantReachedRewards() {
      var changed = false, rules = activeRules(), rows = customers(), list = policies();
      rows.forEach(function(referrer) {
        if (!referrer) return;
        var existingRewards = Array.isArray(referrer.referralRewards) ? referrer.referralRewards : [];
        rules.forEach(function(rule) {
          var already = existingRewards.some(function(item) { return item && String(item.ruleId) === String(rule.id); });
          if (already) return;
          var count = qualifyingCount(referrer.id, rule, rows, list);
          if (count >= Math.max(1, number(rule.threshold))) {
            if (!Array.isArray(referrer.referralRewards)) referrer.referralRewards = [];
            referrer.referralRewards.push(createRewardRecord(rule, count, now(), referrer.id));
            changed = true;
          }
        });
      });
      return changed;
    }
    function reconcile(grant) {
      var changed = reconcileCustomerStatus();
      changed = reconcileRewardStatuses() || changed;
      if (grant !== false) changed = grantReachedRewards() || changed;
      return changed;
    }
    function policyForReward(customerId, rewardId) {
      var customer = findCustomer(customerId);
      if (!customer) return null;
      return getRewards(customer).filter(function(r) { return String(r.id) === String(rewardId); })[0] || null;
    }
    function availableRewards(customerId, policyId) {
      var customer = findCustomer(customerId);
      if (!customer) return [];
      return getRewards(customer).filter(function(reward) {
        if (!reward || reward.status === 'revoked' || reward.status === 'expired') return false;
        if (reward.status === 'used' && String(reward.usedPolicyId || '') !== String(policyId || '')) return false;
        if (reward.expiresAt && new Date(reward.expiresAt).getTime() < Date.now() && String(reward.usedPolicyId || '') !== String(policyId || '')) return false;
        return true;
      });
    }
    function preparePolicyReward(customerId, typeId, premium, commission, rewardId, policyId, existingAmount) {
      if (!rewardId) return null;
      var reward = policyForReward(customerId, rewardId);
      if (!reward) return { ok: false, reason: 'پاداش انتخاب‌شده پیدا نشد.' };
      // Recalculate even when this same policy already consumed the reward:
      // edits to policy type/premium/commission must not bypass the original caps.
      var result = calculateDiscount(reward, premium, commission, typeId, policyId);
      if (!result.ok) return result;
      return { ok: true, rewardId: reward.id, amount: result.amount, capped: result.capped, snapshot: clone(reward.snapshot), ownerCustomerId: String(customerId) };
    }
    function onPolicySaved(policy) {
      if (!policy) return false;
      var changed = false, rewardId = policy.referralRewardId;
      if (rewardId) {
        var reward = policyForReward(policy.customerId, rewardId);
        if (reward && (reward.status !== 'used' || String(reward.usedPolicyId || '') !== String(policy.id))) {
          reward.status = 'used'; reward.usedAt = now(); reward.usedPolicyId = String(policy.id);
          changed = true;
        }
      }
      if (reconcile(true)) changed = true;
      return changed;
    }
    function reconcileAndSave() { if (reconcile(true)) bridge.commit(); }
    function setReferral(customerId, referrerId, reason) {
      var customer = findCustomer(customerId), referrer = referrerId ? findCustomer(referrerId) : null;
      if (!customer) return { ok: false, message: 'مشتری انتخاب‌شده پیدا نشد.' };
      if (referrerId && !referrer) return { ok: false, message: 'معرف انتخاب‌شده پیدا نشد.' };
      if (referrerId && wouldCreateCycle(customer.id, referrer.id, customers())) return { ok: false, message: 'این انتخاب باعث ایجاد حلقه در شبکه معرفی می‌شود.' };
      var old = customer.referral || null;
      if (String(old && old.referrerCustomerId || '') === String(referrer && referrer.id || '')) return { ok: true, changed: false };
      if (old && !String(reason || '').trim()) return { ok: false, message: 'برای تغییر یا حذف معرف قبلی، دلیل تغییر را ثبت کنید.' };
      if (!Array.isArray(customer.referralHistory)) customer.referralHistory = [];
      customer.referralHistory.push({
        id: uid(), at: now(), action: referrer ? (old ? 'changed' : 'assigned') : 'removed',
        previousReferrerId: old ? String(old.referrerCustomerId) : '', nextReferrerId: referrer ? String(referrer.id) : '',
        reason: String(reason || '').trim()
      });
      if (referrer) customer.referral = { referrerCustomerId: String(referrer.id), referrerCode: codeFor(referrer), createdAt: now(), status: 'pending' };
      else customer.referral = null;
      reconcile(true);
      return { ok: true, changed: true };
    }
    function referralInputHtml(customerId) {
      var customer = customerId ? findCustomer(customerId) : null;
      if (customer && customer.referral && customer.referral.referrerCustomerId) {
        var referrer = findCustomer(customer.referral.referrerCustomerId);
        return '<div class="field bb-rp-form-field"><label>معرف این مشتری</label><input class="inp" disabled value="' +
          esc(referrer ? referrer.name + ' · ' + codeFor(referrer) : 'معرف ثبت‌شده') +
          '"><small class="hint">رابطه قبلی ثابت است؛ برای اصلاح آن از بخش «شبکه معرفی» استفاده کنید.</small></div>';
      }
      var prefilled = '';
      try { var urlCode = new URLSearchParams(app.location.search || '').get('ref'); if (!customer && urlCode) prefilled = normalizeCode(urlCode); } catch (_) {}
      var options = customers().filter(function(c) { return c && (!customer || String(c.id) !== String(customer.id)); })
        .map(function(c) { return '<option value="' + esc(codeFor(c)) + '">' + esc(c.name) + '</option>'; }).join('');
      return '<div class="field bb-rp-form-field"><label for="c-referrer-code">کد معرف (اختیاری)</label>' +
        '<input class="inp" id="c-referrer-code" name="referrerCode" list="bb-rp-codes" maxlength="24" autocomplete="off" value="' + esc(prefilled) + '" placeholder="مثلاً BB-3F8K2M1">' +
        '<datalist id="bb-rp-codes">' + options + '</datalist>' +
        '<small class="hint">کد معرفِ مشتری را وارد کنید؛ معرفی پس از صدور و تسویه بیمه‌نامه واجد شرایط موفق می‌شود.</small></div>';
    }
    function customerInfoHtml(customer) {
      if (!customer) return '';
      var direct = customer.referral && customer.referral.referrerCustomerId ? findCustomer(customer.referral.referrerCustomerId) : null;
      var code = codeFor(customer);
      var status = customer.referral && customer.referral.status === 'qualified' ? 'معرفی موفق' : customer.referral ? 'در انتظار خرید واجد شرایط' : 'بدون معرف ثبت‌شده';
      var referred = getReferrals(customer.id);
      var referredHtml = referred.length ? '<div class="bb-rp-profile-referrals"><b>افرادی که با کد این مشتری معرفی شده‌اند · ' + fa(referred.length) + '</b>' +
        referred.slice(0, 6).map(function(child) {
          var sales = referralSales(child.id), names = [];
          sales.forEach(function(policy) {
            var type = types().filter(function(row) { return String(row.id) === String(policy.typeId); })[0];
            var label = type ? String(type.name || '') : '';
            if (label && names.indexOf(label) < 0) names.push(label);
          });
          return '<div><span><strong>' + esc(child.name || 'مشتری بدون نام') + '</strong><small>' +
            (child.referral && child.referral.status === 'qualified' ? 'معرفی موفق' : 'در انتظار خرید واجد شرایط') +
            '</small></span><em>' + esc(names.length ? names.join('، ') : (sales.length ? 'بیمه‌نامه ثبت شده' : 'هنوز بیمه‌نامه‌ای ثبت نشده')) + '</em></div>';
        }).join('') + (referred.length > 6 ? '<small>و ' + fa(referred.length - 6) + ' معرفی دیگر…</small>' : '') + '</div>' : '';
      return '<section class="bb-rp-customer-info"><div><small>کد اختصاصی مشتری</small><b dir="ltr">' + esc(code) + '</b></div>' +
        '<div><small>وضعیت معرفی</small><strong>' + esc(status) + '</strong></div>' +
        (direct ? '<div><small>معرف مستقیم</small><strong>' + esc(direct.name) + '</strong></div>' : '') + referredHtml + '</section>';
    }
    function policyRewardField(customerId, policy) {
      var rewards = availableRewards(customerId, policy && policy.id);
      if (policy && policy.referralRewardId) {
        var current = policyForReward(customerId, policy.referralRewardId);
        if (current) return '<div class="field bb-rp-policy-reward"><label>پاداش باشگاه مشتریان</label><input type="hidden" name="referralRewardId" value="' + esc(current.id) + '"><div class="bb-rp-empty-inline">' +
          esc((current.snapshot && current.snapshot.ruleName || 'پاداش معرفی') + ' · در این بیمه‌نامه ثبت شده') +
          '<br>مبلغ هدیه: ' + money(policy.referralDiscountAmount || 0) + '</div><small class="hint">پاداش مصرف‌شده قابل انتقال یا تغییر نیست؛ حق‌بیمه رسمی بیمه‌گر تغییر نکرده است.</small></div>';
      }
      if (!rewards.length) return '<div class="field bb-rp-policy-reward"><label>پاداش باشگاه مشتریان</label><div class="bb-rp-empty-inline">برای این مشتری پاداش قابل استفاده‌ای ثبت نشده است.</div><small class="hint">حق‌بیمه رسمی بیمه‌گر تغییر نمی‌کند؛ هر هدیه از محل کارمزد قابل تخصیص نمایندگی محاسبه می‌شود.</small></div>';
      var items = rewards.map(function(reward) {
        var snapshot = reward.snapshot || {};
        var label = snapshot.ruleName || 'پاداش معرفی';
        var valueText = snapshot.rewardType === 'percent' ? fa(snapshot.rewardValue) + '٪' :
          snapshot.rewardType === 'fixed' ? money(snapshot.rewardValue) : 'هدیه تا سقف حق‌بیمه';
        return '<option value="' + esc(reward.id) + '">' + esc(label + ' · ' + valueText) + '</option>';
      }).join('');
      return '<div class="field bb-rp-policy-reward"><label for="p-referral-reward">پاداش باشگاه مشتریان</label>' +
        '<select class="inp" id="p-referral-reward" name="referralRewardId"><option value="">بدون پاداش</option>' + items + '</select>' +
        '<small class="hint">مبلغ هدیه حداکثر تا میزان کارمزد قابل تخصیص و سقف قانون است؛ حق‌بیمه رسمی بیمه‌گر تغییر نمی‌کند.</small></div>';
    }
    function ruleRewardLabel(rule) {
      if (rule.rewardType === 'percent') return fa(rule.rewardValue) + '٪ تخفیف';
      if (rule.rewardType === 'fixed') return money(rule.rewardValue) + ' اعتبار';
      return 'هدیه تا سقف حق‌بیمه';
    }
    function icon(name) {
      var paths = {
        'layout-dashboard': '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
        network: '<circle cx="12" cy="5" r="3"/><circle cx="5" cy="19" r="3"/><circle cx="19" cy="19" r="3"/><path d="M12 8v4M5 16v-2h14v2M12 12H5m7 0h7"/>',
        gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8H8.5a2.5 2.5 0 1 1 2.5-2.5V8Zm0 0h3.5a2.5 2.5 0 1 0-2.5-2.5V8Z"/>',
        'sliders-horizontal': '<path d="M4 6h7m4 0h5M4 12h3m4 0h9M4 18h9m4 0h3"/><circle cx="13" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="15" cy="18" r="2"/>',
        'chart-no-axes-combined': '<path d="M3 3v18h18M7 14l4-4 4 3 6-7"/>'
      };
      return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.gift) + '</svg>';
    }
    function getReferrals(referrerId) {
      return customers().filter(function(c) { return c && c.referral && String(c.referral.referrerCustomerId) === String(referrerId); });
    }
    function getRewards(referrer) { return referrer && Array.isArray(referrer.referralRewards) ? referrer.referralRewards : []; }
    function activeRules() { var cfg = config(); return cfg.enabled === false ? [] : cfg.rules.filter(function(r) { return r && r.active !== false; }); }
    function renderCodeCard(customer) {
      if (!customer) return '<div class="bb-rp-empty">برای مشاهده کد معرف، یک مشتری را انتخاب کنید.</div>';
      var code = codeFor(customer), direct = getReferrals(customer.id);
      var qualified = direct.filter(function(c) { return c.referral && c.referral.status === 'qualified'; }).length;
      var rewards = getRewards(customer), available = rewards.filter(function(r) { return r.status === 'available' && (!r.expiresAt || new Date(r.expiresAt).getTime() >= Date.now()); }).length;
      var link = app.location.origin + app.location.pathname + '?ref=' + encodeURIComponent(code);
      return '<section class="bb-rp-code-card"><div class="bb-rp-code-copy"><span class="bb-rp-kicker">کد اختصاصی معرف</span>' +
        '<strong dir="ltr">' + esc(code) + '</strong><small>این کد به شناسه ثابت مشتری متصل است و در همه دستگاه‌ها یکسان می‌ماند.</small></div>' +
        '<div class="bb-rp-code-actions"><button type="button" class="btn btn-p" data-rp-action="copy" data-code="' + esc(code) + '">کپی کد</button>' +
        '<button type="button" class="btn btn-g" data-rp-action="share" data-link="' + esc(link) + '">اشتراک لینک</button></div>' +
        '<div class="bb-rp-code-stats"><span><b>' + fa(direct.length) + '</b><small>معرفی مستقیم</small></span><span><b>' + fa(qualified) + '</b><small>معرفی موفق</small></span><span><b>' + fa(available) + '</b><small>پاداش آماده مصرف</small></span></div></section>';
    }
    function customerSelect(selected, name, includeEmpty, label) {
      var rows = customers().slice().sort(function(a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'fa'); });
      return '<label class="bb-rp-control"><span>' + esc(label || 'مشتری') + '</span><select class="inp" name="' + esc(name) + '">' +
        (includeEmpty ? '<option value="">انتخاب کنید…</option>' : '') +
        rows.map(function(c) { return '<option value="' + esc(c.id) + '"' + (String(selected || '') === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + ' · ' + esc(codeFor(c)) + '</option>'; }).join('') + '</select></label>';
    }
    function typeSelect(name, selected) {
      var chosen = Array.isArray(selected) ? selected.map(String) : [];
      return '<label class="bb-rp-control"><span>' + (name === 'qualificationTypes' ? 'نوع بیمه برای محاسبه معرفی موفق' : 'نوع بیمه مجاز برای مصرف پاداش') + '</span>' +
        '<select class="inp" name="' + name + '" multiple size="4">' +
        types().map(function(t) { return '<option value="' + esc(t.id) + '"' + (chosen.indexOf(String(t.id)) >= 0 ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') +
        '</select><small>برای انتخاب چند مورد، در رایانه Ctrl و در گوشی لمس چندگانه را به‌کار ببرید؛ انتخاب خالی یعنی همه انواع.</small></label>';
    }
    function renderRuleForm() {
      var rule = ui.editRule ? config().rules.filter(function(r) { return String(r.id) === String(ui.editRule); })[0] : null;
      var selected = rule || {};
      return '<form id="bb-rp-rule-form" class="bb-rp-form"><div class="bb-rp-form-head"><div><b>' + (rule ? 'ساخت نسخه جدید از قانون' : 'تعریف قانون پاداش') + '</b><small>هر ویرایش، نسخه تازه‌ای می‌سازد تا پاداش‌های قبلی تغییر نکنند.</small></div>' +
        '<button type="button" class="btn btn-g btn-sm" data-rp-action="cancel-rule">انصراف</button></div>' +
        '<input type="hidden" name="editingId" value="' + esc(rule ? rule.id : '') + '"><div class="bb-rp-form-grid">' +
        '<label class="bb-rp-control"><span>عنوان قانون</span><input class="inp" name="name" required minlength="2" value="' + esc(selected.name || '') + '" placeholder="مثلاً سفیر طلایی"></label>' +
        '<label class="bb-rp-control"><span>تعداد معرفی موفق لازم</span><input class="inp" name="threshold" type="number" min="1" max="10000" required value="' + esc(selected.threshold || 1) + '"></label>' +
        '<label class="bb-rp-control"><span>نوع پاداش</span><select class="inp" name="rewardType"><option value="percent"' + (selected.rewardType === 'percent' || !selected.rewardType ? ' selected' : '') + '>تخفیف درصدی</option><option value="fixed"' + (selected.rewardType === 'fixed' ? ' selected' : '') + '>اعتبار مبلغ ثابت</option><option value="free"' + (selected.rewardType === 'free' ? ' selected' : '') + '>هدیه تا سقف حق‌بیمه</option></select></label>' +
        '<label class="bb-rp-control"><span>مقدار پاداش (درصد یا ' + esc(currencyUnit()) + ')</span><input class="inp" name="rewardValue" type="number" min="0" max="1000000000000" step="0.5" value="' + esc(selected.rewardValue == null ? 5 : (selected.rewardType === 'fixed' ? displayAmount(selected.rewardValue) : selected.rewardValue)) + '"></label>' +
        '<label class="bb-rp-control"><span>سقف مبلغ هدیه (' + esc(currencyUnit()) + '؛ صفر = بدون سقف مستقل)</span><input class="inp" name="maxAmount" type="number" min="0" value="' + esc(displayAmount(selected.maxAmount || 0)) + '"></label>' +
        '<label class="bb-rp-control"><span>اعتبار پاداش (روز؛ صفر = بدون انقضا)</span><input class="inp" name="validDays" type="number" min="0" max="3650" value="' + esc(selected.validDays == null ? 180 : selected.validDays) + '"></label>' +
        typeSelect('qualificationTypes', selected.qualificationTypeIds) + typeSelect('rewardTypes', selected.rewardTypeIds) +
        '</div><div class="bb-rp-form-foot"><span>معرفی موفق = حداقل یک بیمه‌نامه صادرشده و تسویه کامل؛ معرفی تکراری هر مشتری فقط یک‌بار شمرده می‌شود.</span><button type="submit" class="btn btn-p">ذخیره نسخه قانون</button></div></form>';
    }
    function renderRules() {
      var rows = config().rules.slice().sort(function(a, b) { return number(a.threshold) - number(b.threshold); });
      return '<div class="bb-rp-section-head bb-rp-rules-head"><div><h3>قوانین پاداش</h3><p>قوانین را خودتان کنترل کنید؛ تغییر هر قانون از تاریخ جدید اثر می‌گذارد و جایزه‌های صادرشده دست‌نخورده می‌مانند.</p></div><button type="button" class="btn btn-p bb-rp-add-rule-btn" data-rp-action="new-rule" aria-label="افزودن قانون جدید"><span class="bb-rp-add-rule-icon">+</span><span>افزودن قانون جدید</span></button></div>' +
        '<div class="bb-rp-rules-grid">' + rows.map(function(rule) {
          return '<article class="bb-rp-rule-card' + (rule.active === false ? ' is-archived' : '') + '"><div class="bb-rp-rule-top"><span class="bb-rp-rule-icon">' + (rule.rewardType === 'free' ? '★' : rule.rewardType === 'fixed' ? '◇' : '%') + '</span><span class="bb-rp-rule-state">' + (rule.active === false ? 'بایگانی‌شده' : 'فعال') + '</span></div>' +
            '<b>' + esc(rule.name || 'قانون پاداش') + '</b><strong>' + fa(rule.threshold) + ' معرفی موفق</strong><span>' + esc(ruleRewardLabel(rule)) + '</span>' +
            '<small>شروع اثر: ' + fa(dateOnly(rule.effectiveFrom || rule.createdAt)) + ' · ' + (rule.validDays > 0 ? fa(rule.validDays) + ' روز اعتبار' : 'بدون انقضا') + '</small>' +
            '<div class="bb-rp-rule-actions"><button class="btn btn-g btn-sm" type="button" data-rp-action="edit-rule" data-id="' + esc(rule.id) + '">نسخه جدید / ویرایش</button>' +
            (rule.active === false ? '' : '<button class="btn btn-w btn-sm" type="button" data-rp-action="archive-rule" data-id="' + esc(rule.id) + '">بایگانی</button>') + '</div></article>';
        }).join('') + '</div>' + (ui.showRuleForm ? renderRuleForm() : '');
    }
    function referralSales(customerId) { return policies().filter(function(p) { return p && String(p.customerId) === String(customerId); }); }
    function reportRows() {
      var q = String(ui.search || '').trim().toLowerCase(), result = [];
      customers().forEach(function(referrer) {
        var referrals = getReferrals(referrer.id), valid = referrals.filter(function(c) { return c.referral && c.referral.status === 'qualified'; });
        if (!referrals.length) return;
        if (q && String(referrer.name || '').toLowerCase().indexOf(q) < 0 && codeFor(referrer).toLowerCase().indexOf(q) < 0) return;
        var policyList = [];
        referrals.forEach(function(c) {
          referralSales(c.id).forEach(function(p) {
            var policyDate = dateOnly(p.createdAt || p.issuedAt || p.start);
            if (ui.reportType !== 'all' && String(p.typeId) !== String(ui.reportType)) return;
            if (ui.fromDate && policyDate < ui.fromDate) return;
            if (ui.toDate && policyDate > ui.toDate) return;
            policyList.push(p);
          });
        });
        result.push({
          customer: referrer, referrals: referrals.length, qualified: valid.length, policies: policyList.length,
          premium: policyList.reduce(function(s, p) { return s + number(p.premium); }, 0),
          commission: policyList.reduce(function(s, p) { return s + number(p.commission); }, 0)
        });
      });
      return result.sort(function(a, b) { return b.premium - a.premium; });
    }
    function renderReports() {
      var rows = reportRows(), totalPremium = rows.reduce(function(s, r) { return s + r.premium; }, 0), totalCommission = rows.reduce(function(s, r) { return s + r.commission; }, 0);
      return '<div class="bb-rp-section-head"><div><h3>گزارش عملکرد معرفی‌ها</h3><p>فروش بیمه‌نامه‌های مشتریان معرفی‌شده، تفکیک‌شده بر اساس معرف مستقیم.</p></div><div class="bb-rp-export-actions"><button type="button" class="btn btn-g" data-rp-action="export">خروجی CSV / Excel</button><button type="button" class="btn btn-s" data-rp-action="print">چاپ / ذخیره PDF</button></div></div>' +
        '<div class="bb-rp-report-filters"><label class="bb-rp-control"><span>نوع بیمه</span><select class="inp" data-rp-filter="type"><option value="all">همه انواع</option>' +
        types().map(function(t) { return '<option value="' + esc(t.id) + '"' + (ui.reportType === String(t.id) ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') +
        '</select></label><label class="bb-rp-control"><span>جست‌وجوی معرف</span><input class="inp" data-rp-filter="search" value="' + esc(ui.search) + '" placeholder="نام یا کد معرف"></label>' +
        '<label class="bb-rp-control"><span>از تاریخ صدور (شمسی)</span><div class="dw"><input class="inp num" id="rp-from-date" data-jd data-rp-filter="from" value="' + esc(ui.fromDate && bridge.formatJalali ? bridge.formatJalali(ui.fromDate) : '') + '" placeholder="۱۴۰۵/۱۰/۱۱" inputmode="numeric" maxlength="10"><button type="button" class="pb" data-a="pkopen" data-for="rp-from-date" aria-label="انتخاب تاریخ شروع">▦</button></div></label>' +
        '<label class="bb-rp-control"><span>تا تاریخ صدور (شمسی)</span><div class="dw"><input class="inp num" id="rp-to-date" data-jd data-rp-filter="to" value="' + esc(ui.toDate && bridge.formatJalali ? bridge.formatJalali(ui.toDate) : '') + '" placeholder="۱۴۰۵/۱۲/۲۹" inputmode="numeric" maxlength="10"><button type="button" class="pb" data-a="pkopen" data-for="rp-to-date" aria-label="انتخاب تاریخ پایان">▦</button></div></label></div>' +
        '<div class="bb-rp-report-totals"><span><small>فروش منتسب</small><b>' + money(totalPremium) + '</b></span><span><small>کارمزد ثبت‌شده</small><b>' + money(totalCommission) + '</b></span><span><small>معرف فعال</small><b>' + fa(rows.length) + '</b></span></div>' +
        '<div class="bb-rp-table-wrap"><table class="bb-rp-table"><thead><tr><th>معرف</th><th>معرفی موفق</th><th>بیمه‌نامه</th><th>حق‌بیمه</th><th>کارمزد</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function(r) { return '<tr><td><b>' + esc(r.customer.name) + '</b><small dir="ltr">' + esc(codeFor(r.customer)) + '</small></td><td>' + fa(r.qualified) + ' / ' + fa(r.referrals) + '</td><td>' + fa(r.policies) + '</td><td>' + money(r.premium) + '</td><td>' + money(r.commission) + '</td></tr>'; }).join('') :
          '<tr><td colspan="5">هنوز داده‌ای برای گزارش وجود ندارد.</td></tr>') + '</tbody></table></div>' +
        '<div class="bb-rp-report-note">مبالغ این گزارش مجموع بیمه‌نامه‌های ثبت‌شده زیرمجموعه‌های مستقیم است و الزاماً به معنی وصول قطعی از شرکت بیمه نیست.</div>';
    }
    function renderNetwork() {
      var refs = customers().filter(function(c) { return getReferrals(c.id).length; }).sort(function(a, b) { return getReferrals(b.id).length - getReferrals(a.id).length; });
      var flat = customers().filter(function(c) { return c && c.referral && c.referral.referrerCustomerId; });
      var q = String(ui.search || '').trim().toLowerCase();
      if (q) {
        flat = flat.filter(function(c) {
          var ref = findCustomer(c.referral.referrerCustomerId);
          return String(c.name || '').toLowerCase().indexOf(q) >= 0 || String(ref && ref.name || '').toLowerCase().indexOf(q) >= 0 || codeFor(c).toLowerCase().indexOf(q) >= 0;
        });
        refs = refs.filter(function(ref) { return flat.some(function(c) { return String(c.referral.referrerCustomerId) === String(ref.id); }); });
      }
      var assignment = '<form id="bb-rp-link-form" class="bb-rp-form"><div class="bb-rp-form-head"><div><b>ثبت یا اصلاح رابطه معرفی</b><small>هر مشتری فقط یک معرف مستقیم دارد؛ برای تغییر یا حذف رابطه قبلی، دلیل الزامی است.</small></div></div>' +
        '<div class="bb-rp-form-grid">' + customerSelect('', 'customerId', true, 'مشتری معرفی‌شده') + customerSelect('', 'referrerId', true, 'معرف مستقیم') +
        '<label class="bb-rp-control"><span>دلیل ثبت / تغییر</span><input class="inp" name="reason" maxlength="180" placeholder="مثلاً اصلاح ثبت اولیه"></label></div>' +
        '<div class="bb-rp-form-foot"><span>ثبت تغییر، در تاریخچه پرونده مشتری ذخیره و همراه داده مشتری همگام می‌شود.</span><button class="btn btn-p" type="submit">ثبت رابطه معرفی</button></div></form>';
      var network = refs.map(function(referrer) {
        var direct = getReferrals(referrer.id).filter(function(child) { return flat.indexOf(child) >= 0; });
        if (!direct.length) return '';
        return '<article class="bb-rp-network-card"><div class="bb-rp-network-parent"><span class="bb-rp-avatar">' + esc(String(referrer.name || 'م').trim().slice(0, 1)) + '</span><div><b>' + esc(referrer.name) + '</b><small dir="ltr">' + esc(codeFor(referrer)) + '</small></div><span class="bb-rp-count">' + fa(direct.length) + ' زیرمجموعه</span></div>' +
          '<div class="bb-rp-network-children">' + direct.map(function(child) {
            var soldPolicies = referralSales(child.id), count = soldPolicies.length, stateLabel = child.referral.status === 'qualified' ? 'موفق' : 'در انتظار خرید واجد شرایط';
            var soldTypes = [];
            soldPolicies.forEach(function(policy) {
              var type = types().filter(function(row) { return String(row.id) === String(policy.typeId); })[0];
              var label = type ? type.name : 'نوع نامشخص';
              if (soldTypes.indexOf(label) < 0) soldTypes.push(label);
            });
            var salesSummary = soldTypes.length ? 'نوع بیمه: ' + soldTypes.join('، ') : 'هنوز بیمه‌نامه‌ای ثبت نشده است';
            return '<div class="bb-rp-network-child"><span class="bb-rp-avatar small">' + esc(String(child.name || 'م').trim().slice(0, 1)) + '</span><div><b>' + esc(child.name) + '</b><small>' + esc(stateLabel) + ' · ' + fa(count) + ' بیمه‌نامه · ' + esc(salesSummary) + '</small></div><strong dir="ltr">' + esc(codeFor(child)) + '</strong></div>';
          }).join('') + '</div></article>';
      }).join('');
      return '<div class="bb-rp-section-head"><div><h3>شبکه معرفی مستقیم</h3><p>زیرمجموعه‌ها و معرف بالادستی هر مشتری؛ پاداش در نسخه فعلی فقط به معرف مستقیم تعلق می‌گیرد.</p></div><span class="bb-rp-muted">' + fa(flat.length) + ' رابطه ثبت‌شده</span></div>' +
        '<label class="bb-rp-control bb-rp-search"><span>جست‌وجوی نام مشتری یا کد</span><input class="inp" data-rp-filter="search" value="' + esc(ui.search) + '" placeholder="نام معرف یا مشتری معرفی‌شده"></label>' +
        assignment + (network || '<div class="bb-rp-empty">هنوز رابطه معرفی ثبت نشده است.</div>');
    }
    function renderRewards() {
      var list = [];
      customers().forEach(function(c) { getRewards(c).forEach(function(r) { list.push({ owner: c, reward: r }); }); });
      list.sort(function(a, b) { return String(b.reward.grantedAt || '').localeCompare(String(a.reward.grantedAt || '')); });
      return '<div class="bb-rp-section-head"><div><h3>دفتر پاداش‌ها</h3><p>سوابق صدور، مصرف و انقضای پاداش‌ها؛ تعریف هر جایزه هنگام صدور ثابت می‌ماند.</p></div></div>' +
        '<div class="bb-rp-rewards-grid">' + (list.length ? list.map(function(item) {
          var snap = item.reward.snapshot || {}, expired = item.reward.status === 'available' && item.reward.expiresAt && new Date(item.reward.expiresAt).getTime() < Date.now();
          var status = item.reward.status === 'used' ? 'مصرف‌شده' : item.reward.status === 'revoked' ? 'لغوشده' : expired ? 'منقضی' : 'آماده مصرف';
          var tone = item.reward.status === 'used' ? 'used' : expired ? 'expired' : 'available';
          return '<article class="bb-rp-reward-card ' + tone + '"><div class="bb-rp-reward-head"><b>' + esc(item.owner.name) + '</b><span>' + esc(status) + '</span></div>' +
            '<strong>' + esc(snap.ruleName || 'پاداش معرفی') + '</strong><b class="bb-rp-reward-value">' + esc(ruleRewardLabel(snap)) + '</b>' +
            '<small>مبنای صدور: ' + fa(item.reward.qualificationCountAtGrant || snap.threshold) + ' معرفی موفق · ' + fa(dateOnly(item.reward.grantedAt)) + '</small>' +
            (item.reward.usedPolicyId ? '<small>بیمه‌نامه مصرف: ' + esc(item.reward.usedPolicyId) + '</small>' : '') +
            (item.reward.expiresAt ? '<small>انقضا: ' + fa(dateOnly(item.reward.expiresAt)) + '</small>' : '') + '</article>';
        }).join('') : '<div class="bb-rp-empty">هنوز پاداشی صادر نشده است؛ پس از تکمیل شرایط قوانین، پاداش خودکار ثبت می‌شود.</div>') + '</div>';
    }
    function isQualifiedByActiveRules(customer, rules, allPolicies) {
      return !!(customer && rules && rules.length && rules.some(function(rule) {
        return (allPolicies || policies()).some(function(policy) { return core.policyEligible(customer, policy, rule); });
      }));
    }
    function renderReferralDonut(total, qualified) {
      var radius = 34, circumference = 2 * Math.PI * radius;
      var ratio = total > 0 ? Math.max(0, Math.min(1, qualified / total)) : 0;
      var dash = (circumference * ratio).toFixed(2);
      return '<div class="bb-rp-donut-wrap"><svg class="bb-rp-status-donut" viewBox="0 0 96 96" role="img" aria-label="وضعیت معرفی‌ها: ' + fa(qualified) + ' موفق از ' + fa(total) + '">' +
        '<circle cx="48" cy="48" r="' + radius + '" class="bb-rp-donut-track"/>' +
        '<circle cx="48" cy="48" r="' + radius + '" class="bb-rp-donut-success" stroke-dasharray="' + dash + ' ' + circumference.toFixed(2) + '" transform="rotate(-90 48 48)"/>' +
        '<text x="48" y="46" class="bb-rp-donut-value">' + fa(qualified) + '</text><text x="48" y="60" class="bb-rp-donut-caption">موفق</text></svg></div>';
    }
    function renderMonthlySalesChart(referrerRows) {
      var today = new Date(), periods = [], byMonth = Object.create(null), total = 0;
      for (var i = 5; i >= 0; i--) {
        var date = new Date(today.getFullYear(), today.getMonth() - i, 1);
        var key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
        var label = '';
        try { label = new Intl.DateTimeFormat('fa-IR', { month: 'short' }).format(date); }
        catch (_) { label = fa(date.getMonth() + 1); }
        periods.push({ key: key, label: label, premium: 0, policies: 0 });
        byMonth[key] = periods[periods.length - 1];
      }
      (referrerRows || []).forEach(function(referrer) {
        getReferrals(referrer.id).forEach(function(child) {
          referralSales(child.id).forEach(function(policy) {
            if (!policy || !String(policy.number || '').trim()) return;
            var month = dateOnly(policy.createdAt || policy.issuedAt || policy.start).slice(0, 7);
            if (!byMonth[month]) return;
            byMonth[month].premium += number(policy.premium);
            byMonth[month].policies += 1;
            total += number(policy.premium);
          });
        });
      });
      var max = Math.max.apply(Math, periods.map(function(p) { return p.premium; }).concat([1]));
      var bars = periods.map(function(period, index) {
        var x = 22 + index * 55, h = period.premium > 0 ? Math.max(4, period.premium / max * 88) : 2;
        var y = 112 - h;
        return '<g><rect class="bb-rp-sales-bar' + (period.premium > 0 ? '' : ' is-empty') + '" x="' + x + '" y="' + y.toFixed(1) + '" width="29" height="' + h.toFixed(1) + '" rx="6"><title>' +
          esc(period.label + ' · ' + money(period.premium) + ' · ' + fa(period.policies) + ' بیمه‌نامه') + '</title></rect><text class="bb-rp-sales-label" x="' + (x + 14.5) + '" y="132">' + esc(period.label) + '</text></g>';
      }).join('');
      return '<div class="bb-rp-sales-chart-wrap"><svg class="bb-rp-sales-chart" viewBox="0 0 350 144" role="img" aria-label="حق‌بیمه بیمه‌نامه‌های صادرشده مشتریان معرفی‌شده در شش ماه اخیر">' +
        '<line x1="12" y1="114" x2="338" y2="114" class="bb-rp-chart-axis"/>' + bars + '</svg><div class="bb-rp-chart-total"><small>حق‌بیمه ثبت‌شده در شش ماه اخیر</small><b>' + money(total) + '</b></div></div>';
    }
    function renderProgressCards(referrerRows, active) {
      if (!referrerRows.length) return '<div class="bb-rp-empty">هنوز مشتری‌ای با کد معرف خود، شخص دیگری را معرفی نکرده است. پس از ثبت اولین رابطه، روند پیشرفت هر معرف در این بخش نمایش داده می‌شود.</div>';
      if (!active.length) return '<div class="bb-rp-empty">برای نمایش مراحل پیشرفت، ابتدا دست‌کم یک قانون پاداش را فعال کنید.</div>';
      return referrerRows.map(function(referrer) {
        var progress = core.progressSummary(referrer.id, customers(), policies(), active);
        var rewards = getRewards(referrer);
        var available = rewards.filter(function(reward) {
          return reward && reward.status === 'available' && (!reward.expiresAt || new Date(reward.expiresAt).getTime() >= Date.now());
        }).length;
        var usedRewards = rewards.filter(function(reward) { return reward && reward.status === 'used'; }).length;
        var issuedRewards = rewards.filter(function(reward) { return reward && ['available', 'used', 'expired'].indexOf(reward.status) >= 0; }).length;
        var usedIds = rewards.filter(function(reward) { return reward && reward.status === 'used' && reward.usedPolicyId; }).map(function(reward) { return String(reward.usedPolicyId); });
        var usedAmount = policies().filter(function(policy) { return policy && usedIds.indexOf(String(policy.id)) >= 0; }).reduce(function(sum, policy) {
          return sum + number(policy.referralDiscountAmount);
        }, 0);
        var nextText = progress.nextRule ? (esc(progress.nextRule.name) + ' · ' + fa(progress.nextRule.threshold) + ' معرفی موفق') :
          (progress.finalReached ? 'تمام مراحل قوانین فعال تکمیل شده‌اند' : 'قانون فعالی برای پیشرفت وجود ندارد');
        var stages = progress.milestones.map(function(stage) {
          var pct = Math.min(100, Math.round(stage.count * 100 / stage.threshold));
          var tone = stage.completed ? 'completed' : (stage.id === progress.nextRuleId ? 'current' : 'future');
          return '<div class="bb-rp-stage ' + tone + '"><div class="bb-rp-stage-top"><b>' + esc(stage.name) + '</b><span>' +
            (stage.completed ? 'تکمیل‌شده' : fa(stage.count) + ' از ' + fa(stage.threshold)) + '</span></div><div class="bb-rp-stage-track"><i style="width:' + pct + '%"></i></div><small>' +
            esc(ruleRewardLabel({ rewardType: stage.rewardType, rewardValue: stage.rewardValue })) + '</small></div>';
        }).join('');
        var children = getReferrals(referrer.id).map(function(child) {
          var eligible = isQualifiedByActiveRules(child, active, policies());
          var issued = referralSales(child.id).filter(function(policy) { return policy && String(policy.number || '').trim(); });
          var soldTypes = [];
          issued.forEach(function(policy) {
            var type = types().filter(function(item) { return String(item.id) === String(policy.typeId); })[0];
            var label = type ? type.name : 'نوع نامشخص';
            if (soldTypes.indexOf(label) < 0) soldTypes.push(label);
          });
          return '<div class="bb-rp-progress-person"><span class="bb-rp-avatar small">' + esc(String(child.name || 'م').trim().slice(0, 1)) +
            '</span><div class="bb-rp-progress-person-copy"><b>' + esc(child.name || 'مشتری بدون نام') + '</b><small>' +
            (eligible ? 'بیمه‌نامه واجد شرایط و تسویه‌شده' : (issued.length ? 'بیمه‌نامه ثبت شده؛ شرایط پاداش کامل نشده' : 'در انتظار صدور بیمه‌نامه واجد شرایط')) +
            ' · ' + fa(issued.length) + ' بیمه‌نامه' + (soldTypes.length ? ' · ' + esc(soldTypes.join('، ')) : '') +
            '</small></div><span class="bb-rp-progress-status ' + (eligible ? 'qualified' : 'pending') + '">' + (eligible ? 'موفق' : 'در انتظار') + '</span></div>';
        }).join('');
        return '<article class="bb-rp-progress-card"><header class="bb-rp-progress-head"><div><span class="bb-rp-progress-kicker">معرف مستقیم</span><b>' + esc(referrer.name || 'مشتری بدون نام') +
          '</b><small dir="ltr">' + esc(codeFor(referrer)) + '</small></div><span class="bb-rp-progress-count">' + fa(progress.total) + ' معرفی</span></header>' +
          '<div class="bb-rp-progress-stats"><span><small>موفق</small><b>' + fa(progress.qualified) + '</b></span><span><small>در انتظار</small><b>' + fa(progress.pending) +
          '</b></span><span><small>پاداش صادرشده</small><b>' + fa(issuedRewards) + '</b></span><span><small>قابل مصرف</small><b>' + fa(available) + '</b></span></div>' +
          '<section class="bb-rp-next-milestone"><div class="bb-rp-next-top"><div><small>مرحله بعدی پاداش</small><b>' + nextText + '</b></div><strong>' +
          fa(progress.percent) + '٪</strong></div><div class="bb-rp-next-track"><i style="width:' + progress.percent + '%"></i></div>' +
          '<div class="bb-rp-next-foot"><span>' + (progress.nextRule ? 'تا دریافت این مرحله ' + fa(progress.remaining) + ' معرفی موفق باقی مانده' : 'وضعیت: تکمیل') +
          '</span><span>پاداش مصرف‌شده: ' + money(usedAmount) + ' · مصرف: ' + fa(usedRewards) + '</span></div></section>' +
          '<div class="bb-rp-progress-stages">' + stages + '</div><div class="bb-rp-progress-people"><div class="bb-rp-progress-people-title"><b>افراد معرفی‌شده</b><small>' +
          fa(progress.total) + ' نفر</small></div>' + children + '</div></article>';
      }).join('');
    }
    function renderOverview() {
      var allLinks = customers().filter(function(customer) { return customer && customer.referral && customer.referral.referrerCustomerId; });
      var active = activeRules().slice().sort(function(a, b) { return number(a.threshold) - number(b.threshold); });
      var referrers = customers().filter(function(customer) { return customer && getReferrals(customer.id).length; });
      var progressRows = referrers.map(function(referrer) { return { customer: referrer, progress: core.progressSummary(referrer.id, customers(), policies(), active) }; });
      var qualified = progressRows.reduce(function(sum, row) { return sum + row.progress.qualified; }, 0);
      var pending = Math.max(0, allLinks.length - qualified);
      var rewardRows = [];
      customers().forEach(function(customer) { getRewards(customer).forEach(function(reward) { rewardRows.push(reward); }); });
      var available = rewardRows.filter(function(reward) {
        return reward && reward.status === 'available' && (!reward.expiresAt || new Date(reward.expiresAt).getTime() >= Date.now());
      }).length;
      var premium = 0, commission = 0;
      allLinks.forEach(function(child) {
        referralSales(child.id).forEach(function(policy) {
          if (!policy || !String(policy.number || '').trim()) return;
          premium += number(policy.premium);
          commission += number(policy.commission);
        });
      });
      var chosen = findCustomer(ui.selectedCustomer);
      if (!chosen) chosen = referrers[0] || customers()[0] || null;
      if (chosen) ui.selectedCustomer = chosen.id;
      var progressContent = renderProgressCards(referrers, active);
      return '<div class="bb-rp-kpis"><article><small>معرفی‌های ثبت‌شده</small><b>' + fa(allLinks.length) + '</b><span>کل رابطه‌های مستقیم</span></article>' +
        '<article><small>معرفی‌های موفق</small><b>' + fa(qualified) + '</b><span>بیمه‌نامه واجد شرایط و تسویه‌شده</span></article>' +
        '<article><small>در انتظار تکمیل</small><b>' + fa(pending) + '</b><span>نیازمند خرید واجد شرایط</span></article>' +
        '<article><small>پاداش آماده مصرف</small><b>' + fa(available) + '</b><span>اعتبار مشتریان معرف</span></article></div>' +
        '<section class="bb-rp-dashboard-charts"><article class="bb-rp-chart-card"><div class="bb-rp-chart-head"><div><h3>وضعیت معرفی‌ها</h3><p>تفکیک معرفی‌های موفق و در انتظار</p></div><strong>' + fa(allLinks.length) + '</strong></div>' +
        '<div class="bb-rp-chart-body">' + renderReferralDonut(allLinks.length, qualified) + '<div class="bb-rp-chart-legend"><span><i class="qualified"></i><b>' + fa(qualified) + '</b><small>موفق</small></span>' +
        '<span><i class="pending"></i><b>' + fa(pending) + '</b><small>در انتظار</small></span></div></div></article>' +
        '<article class="bb-rp-chart-card"><div class="bb-rp-chart-head"><div><h3>روند فروش معرفی‌ها</h3><p>حق‌بیمه بیمه‌نامه‌های صادرشده در ۶ ماه اخیر</p></div><strong>' + money(premium) + '</strong></div>' +
        renderMonthlySalesChart(referrers) + '<div class="bb-rp-chart-foot">کارمزد منتسب ثبت‌شده: ' + money(commission) + '</div></article></section>' +
        '<section class="bb-rp-progress-section"><div class="bb-rp-section-head"><div><h3>پیشرفت معرف‌ها تا دریافت پاداش</h3><p>درصد پیشرفت، تعداد معرفی باقی‌مانده، پاداش‌های صادرشده و مصرف‌شده برای هر مشتری.</p></div><span class="bb-rp-muted">' +
        fa(referrers.length) + ' معرف دارای زیرمجموعه</span></div><div class="bb-rp-progress-list">' + progressContent + '</div></section>' +
        '<section class="bb-rp-overview-grid"><div class="bb-rp-overview-main"><div class="bb-rp-section-head"><div><h3>کد اختصاصی معرف</h3><p>مشتری را انتخاب کنید تا کد دعوت و آمار شبکه اختصاصی او نمایش داده شود.</p></div></div>' +
        customerSelect(chosen ? chosen.id : '', 'selectedCustomer', true, 'انتخاب مشتری') + '<div id="bb-rp-code-card">' + renderCodeCard(chosen) + '</div></div>' +
        '<aside class="bb-rp-overview-aside"><div class="bb-rp-aside-metric"><small>کارمزد بیمه‌های معرفی‌شده</small><b>' + money(commission) + '</b></div>' +
        '<div class="bb-rp-aside-metric"><small>قوانین فعال</small><b>' + fa(active.length) + '</b></div>' +
        '<div class="bb-rp-aside-note">میزان پیشرفت هر مرحله با قوانین فعال محاسبه می‌شود. معرفی موفق فقط با بیمه‌نامه صادرشده و تسویه کامل شمارش خواهد شد.</div></aside></section>' +
        '<section class="bb-rp-callout"><span>✦</span><div><b>پاداش‌ها با تغییر قوانین بازنویسی نمی‌شوند.</b><small>برای هر تغییر، نسخه تازه قانون ساخته می‌شود و پاداش‌های قبلی با تصویر همان قانون نگهداری می‌شوند.</small></div></section>';
    }
    function renderPage() {
      var cfg = config();
      var content = ui.tab === 'network' ? renderNetwork() : ui.tab === 'rewards' ? renderRewards() :
        ui.tab === 'rules' ? renderRules() : ui.tab === 'reports' ? renderReports() : renderOverview();
      var tabs = [['overview', 'نمای کلی', 'layout-dashboard'], ['network', 'شبکه معرفی', 'network'],
        ['rewards', 'پاداش‌ها', 'gift'], ['rules', 'قوانین پاداش', 'sliders-horizontal'], ['reports', 'گزارش‌ها', 'chart-no-axes-combined']];
      scheduleCenterActiveTab();
      return '<section class="bb-referral-page"><header class="bb-rp-hero"><div><span class="bb-rp-kicker">CUSTOMER GROWTH • REFERRAL CLUB</span>' +
        '<h2>باشگاه مشتریان و معرفی هوشمند</h2><p>جذب مشتری از طریق اعتماد مشتریان فعلی، با کد اختصاصی، قوانین منعطف و گزارش قابل پیگیری.</p></div>' +
        '<button type="button" class="bb-rp-hero-status" data-rp-action="toggle-program"><span class="bb-rp-live-dot"></span>' + (cfg.enabled ? 'سامانه فعال · توقف موقت' : 'سامانه غیرفعال · فعال‌سازی') + '</button></header>' +
        '<nav class="bb-rp-tabs" aria-label="بخش‌های باشگاه">' + tabs.map(function(t) {
          return '<button type="button" class="' + (ui.tab === t[0] ? 'active' : '') + '" data-rp-action="tab" data-tab="' + t[0] + '"><span>' + icon(t[2]) + '</span><b>' + t[1] + '</b></button>';
        }).join('') + '</nav><div class="bb-rp-content">' + content + '</div>' +
        '<footer class="bb-rp-footnote">محاسبه پاداش مستقل از حق‌بیمه رسمی بیمه‌گر است؛ مبلغ قابل اعطا به مشتری از کارمزد قابل تخصیص نمایندگی و سقف قانون بیشتر نخواهد شد.</footer></section>';
    }
    function addStyles() {
      if (stylesAdded) return;
      stylesAdded = true;
      var css = String.raw`
#app .bb-referral-page{display:flex;flex-direction:column;gap:15px;min-width:0;color:var(--tx)}
#app .bb-rp-hero{position:relative;display:flex;align-items:center;justify-content:space-between;gap:18px;padding:clamp(17px,2.2vw,27px);border:1px solid var(--ln);border-radius:24px;overflow:hidden;background:radial-gradient(ellipse at 4% 4%,rgba(var(--g1),.17),transparent 40%),linear-gradient(135deg,var(--sf2),var(--bg));box-shadow:0 12px 30px rgba(8,22,38,.06)}
#app .bb-rp-hero h2{margin:7px 0 4px;font-size:clamp(1.05rem,2vw,1.45rem);font-weight:950}
#app .bb-rp-hero p,#app .bb-rp-section-head p{margin:0;color:var(--tx2);font-size:.77rem;line-height:1.9}
#app .bb-rp-kicker{display:inline-flex;color:var(--v4);font-size:.62rem;font-weight:900;letter-spacing:.08em}
#app .bb-rp-hero-status{display:flex;align-items:center;gap:8px;white-space:nowrap;padding:9px 13px;border:1px solid var(--ln);border-radius:999px;background:var(--sf);font-size:.72rem;font-weight:900}
#app .bb-rp-live-dot{width:8px;height:8px;border-radius:50%;background:#20b981;box-shadow:0 0 0 4px rgba(32,185,129,.12)}
#app .bb-rp-tabs{display:flex;gap:7px;overflow-x:auto;padding:2px 1px 7px;scrollbar-width:none;-webkit-overflow-scrolling:touch;scroll-snap-type:x proximity;scroll-padding-inline:50%;scroll-behavior:smooth;overscroll-behavior-inline:contain}
#app .bb-rp-tabs::-webkit-scrollbar{display:none}
#app .bb-rp-tabs button{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;flex:0 0 auto;min-height:43px;padding:8px 13px;border:1px solid var(--ln);border-radius:13px;background:var(--sf2);color:var(--tx2);font:inherit;font-size:.73rem;font-weight:850;cursor:pointer;scroll-snap-align:center;transition:background .18s,border-color .18s,color .18s,box-shadow .18s}
#app .bb-rp-tabs>.bb-rp-tab-spacer-start,#app .bb-rp-tabs>.bb-rp-tab-spacer-end{display:block;flex:none;width:0;height:1px;pointer-events:none}
#app .bb-rp-tabs button svg{width:17px;height:17px}
#app .bb-rp-tabs button.active{border-color:rgba(var(--g1),.55);background:linear-gradient(135deg,rgba(var(--g1),.16),rgba(var(--g2),.11));color:var(--tx);box-shadow:inset 0 0 0 1px rgba(var(--g1),.1),0 5px 16px rgba(8,22,38,.07)}
#app .bb-rp-tabs button.active:after{content:'';position:absolute;bottom:-1px;left:50%;width:20px;height:3px;border-radius:4px;background:rgb(var(--g1));transform:translateX(-50%)}
#app .bb-rp-rules-head{align-items:flex-start}
#app .bb-rp-rules-head>div{min-width:0;flex:1}
#app .bb-rp-add-rule-btn{display:inline-flex;align-items:center;justify-content:center;gap:9px;flex:none;min-height:46px;padding:10px 17px;border-radius:14px;white-space:nowrap;font-weight:900}
#app .bb-rp-add-rule-icon{display:grid;place-items:center;width:24px;height:24px;border-radius:8px;background:rgba(255,255,255,.18);font-size:1.25rem;line-height:1}
#app .bb-rp-dashboard-charts{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:12px;min-width:0}
#app .bb-rp-chart-card{display:flex;flex-direction:column;gap:10px;min-width:0;padding:15px;border:1px solid var(--ln);border-radius:19px;background:linear-gradient(155deg,var(--sf2),var(--bg));box-shadow:0 8px 22px rgba(8,22,38,.045)}
#app .bb-rp-chart-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
#app .bb-rp-chart-head h3{margin:0 0 4px;font-size:.84rem;font-weight:950}
#app .bb-rp-chart-head p{margin:0;color:var(--tx2);font-size:.63rem;line-height:1.8}
#app .bb-rp-chart-head>strong{font-size:.76rem;color:var(--v4);text-align:left;overflow-wrap:anywhere}
#app .bb-rp-chart-body{display:flex;align-items:center;justify-content:space-evenly;gap:16px;min-height:124px}
#app .bb-rp-donut-wrap{display:grid;place-items:center;flex:none;width:112px;height:112px}
#app .bb-rp-status-donut{width:100%;height:100%;overflow:visible}
#app .bb-rp-donut-track{fill:none;stroke:var(--ln);stroke-width:10}
#app .bb-rp-donut-success{fill:none;stroke:rgb(var(--g1));stroke-width:10;stroke-linecap:round;transition:stroke-dasharray .3s}
#app .bb-rp-donut-value{fill:var(--tx);font-size:17px;font-weight:950;text-anchor:middle}
#app .bb-rp-donut-caption{fill:var(--tx2);font-size:8px;font-weight:800;text-anchor:middle}
#app .bb-rp-chart-legend{display:flex;flex-direction:column;gap:12px;min-width:90px}
#app .bb-rp-chart-legend>span{display:grid;grid-template-columns:10px auto 1fr;align-items:center;gap:7px}
#app .bb-rp-chart-legend i{width:9px;height:9px;border-radius:50%;background:rgb(var(--g1))}
#app .bb-rp-chart-legend i.pending{background:#d9a441}
#app .bb-rp-chart-legend b{font-size:.83rem}
#app .bb-rp-chart-legend small{font-size:.62rem;color:var(--tx2)}
#app .bb-rp-sales-chart-wrap{display:flex;flex-direction:column;gap:3px;min-width:0}
#app .bb-rp-sales-chart{display:block;width:100%;height:auto;min-height:118px;overflow:visible}
#app .bb-rp-chart-axis{stroke:var(--ln);stroke-width:1}
#app .bb-rp-sales-bar{fill:rgba(var(--g1),.78)}
#app .bb-rp-sales-bar.is-empty{fill:var(--ln)}
#app .bb-rp-sales-label{fill:var(--tx2);font-size:9px;text-anchor:middle}
#app .bb-rp-chart-total{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:8px;border-top:1px solid var(--ln)}
#app .bb-rp-chart-total small,#app .bb-rp-chart-foot{color:var(--tx2);font-size:.61rem}
#app .bb-rp-chart-total b{font-size:.77rem;color:var(--v4);text-align:left}
#app .bb-rp-chart-foot{padding-top:5px}
#app .bb-rp-progress-section{display:flex;flex-direction:column;gap:11px;min-width:0}
#app .bb-rp-progress-section>.bb-rp-section-head{margin-bottom:0}
#app .bb-rp-progress-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px;min-width:0}
#app .bb-rp-progress-card{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px;border:1px solid var(--ln);border-radius:18px;background:linear-gradient(155deg,var(--sf2),var(--bg));box-shadow:0 8px 20px rgba(8,22,38,.045)}
#app .bb-rp-progress-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
#app .bb-rp-progress-head>div{display:flex;flex-direction:column;gap:3px;min-width:0}
#app .bb-rp-progress-head>div>b{font-size:.82rem;overflow-wrap:anywhere}
#app .bb-rp-progress-head>div>small{font-size:.6rem;color:var(--tx2)}
#app .bb-rp-progress-kicker{font-size:.57rem;color:var(--v4);font-weight:900}
#app .bb-rp-progress-count{flex:none;padding:6px 9px;border-radius:10px;background:rgba(var(--g1),.1);font-size:.64rem;font-weight:900;white-space:nowrap}
#app .bb-rp-progress-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
#app .bb-rp-progress-stats>span{display:flex;flex-direction:column;gap:4px;min-width:0;padding:8px 6px;border:1px solid var(--ln);border-radius:11px;background:var(--sf)}
#app .bb-rp-progress-stats small{font-size:.57rem;color:var(--tx2)}
#app .bb-rp-progress-stats b{font-size:.9rem;overflow-wrap:anywhere}
#app .bb-rp-next-milestone{padding:11px;border:1px solid rgba(var(--g1),.25);border-radius:14px;background:rgba(var(--g1),.045)}
#app .bb-rp-next-top{display:flex;align-items:center;justify-content:space-between;gap:9px}
#app .bb-rp-next-top>div{display:flex;flex-direction:column;gap:4px;min-width:0}
#app .bb-rp-next-top small{color:var(--tx2);font-size:.59rem}
#app .bb-rp-next-top b{font-size:.72rem;line-height:1.7;overflow-wrap:anywhere}
#app .bb-rp-next-top>strong{flex:none;color:var(--v4);font-size:1.08rem}
#app .bb-rp-next-track,.bb-rp-stage-track{height:8px;overflow:hidden;border-radius:99px;background:var(--ln);margin-top:9px}
#app .bb-rp-next-track>i,.bb-rp-stage-track>i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,rgb(var(--g1)),rgb(var(--g2)))}
#app .bb-rp-next-foot{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px;color:var(--tx2);font-size:.57rem;line-height:1.7}
#app .bb-rp-progress-stages{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
#app .bb-rp-stage{min-width:0;padding:9px;border:1px solid var(--ln);border-radius:11px;background:var(--sf)}
#app .bb-rp-stage-top{display:flex;align-items:center;justify-content:space-between;gap:6px}
#app .bb-rp-stage-top b{font-size:.62rem;overflow-wrap:anywhere}
#app .bb-rp-stage-top span{flex:none;color:var(--tx2);font-size:.56rem}
#app .bb-rp-stage-track{height:5px;margin-top:7px}
#app .bb-rp-stage.completed{border-color:rgba(var(--g1),.32)}
#app .bb-rp-stage.completed .bb-rp-stage-top span{color:var(--v4);font-weight:900}
#app .bb-rp-stage>small{display:block;margin-top:6px;color:var(--tx2);font-size:.56rem}
#app .bb-rp-progress-people{display:flex;flex-direction:column;gap:0;padding-top:8px;border-top:1px solid var(--ln)}
#app .bb-rp-progress-people-title{display:flex;justify-content:space-between;gap:8px;margin-bottom:4px}
#app .bb-rp-progress-people-title b{font-size:.66rem}
#app .bb-rp-progress-people-title small{font-size:.58rem;color:var(--tx2)}
#app .bb-rp-progress-person{display:flex;align-items:center;gap:8px;min-width:0;padding:8px 0;border-bottom:1px dashed var(--ln)}
#app .bb-rp-progress-person:last-child{border-bottom:0}
#app .bb-rp-progress-person-copy{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
#app .bb-rp-progress-person-copy b{font-size:.65rem;overflow-wrap:anywhere}
#app .bb-rp-progress-person-copy small{font-size:.56rem;color:var(--tx2);line-height:1.7}
#app .bb-rp-progress-status{flex:none;padding:5px 7px;border-radius:9px;font-size:.56rem;font-weight:900}
#app .bb-rp-progress-status.qualified{color:#0b977a;background:rgba(16,185,129,.12)}
#app .bb-rp-progress-status.pending{color:#ad7a20;background:rgba(217,164,65,.13)}
#app .bb-rp-content{display:flex;flex-direction:column;gap:16px;min-width:0}
#app .bb-rp-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
#app .bb-rp-kpis article{display:flex;flex-direction:column;gap:6px;min-width:0;padding:15px;border:1px solid var(--ln);border-radius:18px;background:linear-gradient(160deg,var(--sf2),var(--bg));box-shadow:0 7px 18px rgba(8,22,38,.045)}
#app .bb-rp-kpis small,#app .bb-rp-aside-metric small{color:var(--tx2);font-size:.68rem;font-weight:800}
#app .bb-rp-kpis b{font-size:clamp(1rem,2vw,1.4rem);font-weight:950;overflow-wrap:anywhere}
#app .bb-rp-kpis span{color:var(--tx2);font-size:.6rem}
#app .bb-rp-overview-grid{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(210px,.8fr);gap:12px}
#app .bb-rp-overview-main,#app .bb-rp-overview-aside{min-width:0;padding:16px;border:1px solid var(--ln);border-radius:19px;background:var(--sf2)}
#app .bb-rp-overview-aside{display:flex;flex-direction:column;gap:13px}
#app .bb-rp-aside-metric{display:flex;flex-direction:column;gap:5px;padding:12px;border:1px solid var(--ln);border-radius:14px;background:var(--bg)}
#app .bb-rp-aside-metric b{font-size:1.06rem}
#app .bb-rp-aside-note,#app .bb-rp-report-note,#app .bb-rp-footnote{color:var(--tx2);font-size:.67rem;line-height:1.9}
#app .bb-rp-section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
#app .bb-rp-export-actions{display:flex;gap:7px;flex-wrap:wrap}
#app .bb-rp-section-head h3{margin:0 0 4px;font-size:.95rem;font-weight:950}
#app .bb-rp-code-card{margin-top:12px;padding:16px;border:1px solid rgba(var(--g1),.28);border-radius:17px;background:radial-gradient(ellipse at 5% 2%,rgba(var(--g1),.12),transparent 45%),var(--bg)}
#app .bb-rp-code-copy{display:flex;flex-direction:column;gap:6px}
#app .bb-rp-code-copy strong{font-size:clamp(1.5rem,4vw,2rem);font-weight:950;letter-spacing:.08em;color:var(--v4)}
#app .bb-rp-code-copy small{color:var(--tx2);font-size:.67rem;line-height:1.8}
#app .bb-rp-code-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
#app .bb-rp-code-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:15px;padding-top:13px;border-top:1px solid var(--ln)}
#app .bb-rp-code-stats span{display:flex;flex-direction:column;gap:4px}
#app .bb-rp-code-stats b{font-size:1rem}
#app .bb-rp-code-stats small{font-size:.62rem;color:var(--tx2)}
#app .bb-rp-control{display:flex;flex-direction:column;gap:6px;min-width:0}
#app .bb-rp-control>span{font-size:.68rem;color:var(--tx2);font-weight:850}
#app .bb-rp-control>.inp{width:100%;min-width:0;max-width:100%}
#app .bb-rp-control>small{font-size:.59rem;color:var(--tx2);line-height:1.7}
#app .bb-rp-overview-main>.bb-rp-control{margin-bottom:10px}
#app .bb-rp-callout{display:flex;align-items:center;gap:11px;padding:13px 15px;border:1px solid var(--ln);border-radius:15px;background:var(--sf2)}
#app .bb-rp-callout>span{font-size:1.4rem;color:var(--v4)}
#app .bb-rp-callout div{display:flex;flex-direction:column;gap:3px}
#app .bb-rp-callout b{font-size:.73rem}
#app .bb-rp-callout small{color:var(--tx2);font-size:.64rem;line-height:1.8}
#app .bb-rp-form{display:flex;flex-direction:column;gap:13px;padding:15px;border:1px solid var(--ln);border-radius:18px;background:var(--sf2)}
#app .bb-rp-form-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
#app .bb-rp-form-head>div{display:flex;flex-direction:column;gap:4px}
#app .bb-rp-form-head b{font-size:.78rem}
#app .bb-rp-form-head small{color:var(--tx2);font-size:.64rem;line-height:1.8}
#app .bb-rp-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}
#app .bb-rp-form-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--ln)}
#app .bb-rp-form-foot>span{max-width:650px;color:var(--tx2);font-size:.61rem;line-height:1.8}
#app .bb-rp-rules-grid,#app .bb-rp-rewards-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#app .bb-rp-rule-card,#app .bb-rp-reward-card{display:flex;flex-direction:column;gap:7px;min-width:0;padding:14px;border:1px solid var(--ln);border-radius:17px;background:var(--sf2)}
#app .bb-rp-rule-card.is-archived{opacity:.64}
#app .bb-rp-rule-top,#app .bb-rp-reward-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#app .bb-rp-rule-icon{display:grid;place-items:center;width:34px;height:34px;border-radius:11px;background:rgba(var(--g1),.12);color:var(--v4);font-weight:950}
#app .bb-rp-rule-state,#app .bb-rp-reward-head span{font-size:.6rem;color:var(--tx2)}
#app .bb-rp-rule-card>b{font-size:.8rem}
#app .bb-rp-rule-card>strong{font-size:1rem}
#app .bb-rp-rule-card>span,#app .bb-rp-reward-value{color:var(--v4);font-size:.78rem;font-weight:900}
#app .bb-rp-rule-card>small,#app .bb-rp-reward-card>small{color:var(--tx2);font-size:.61rem;line-height:1.7}
#app .bb-rp-rule-actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:5px}
#app .bb-rp-reward-card.available{border-color:rgba(16,185,129,.25)}
#app .bb-rp-reward-card.used{opacity:.72}
#app .bb-rp-network-card{padding:14px;border:1px solid var(--ln);border-radius:17px;background:var(--sf2)}
#app .bb-rp-network-parent,#app .bb-rp-network-child{display:flex;align-items:center;gap:10px;min-width:0}
#app .bb-rp-network-parent{padding-bottom:11px;border-bottom:1px solid var(--ln)}
#app .bb-rp-network-parent>div,#app .bb-rp-network-child>div{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
#app .bb-rp-network-parent small,#app .bb-rp-network-child small{color:var(--tx2);font-size:.62rem}
#app .bb-rp-count{padding:6px 9px;border-radius:10px;background:rgba(var(--g1),.1);font-size:.65rem;font-weight:850;white-space:nowrap}
#app .bb-rp-avatar{display:grid;place-items:center;flex:none;width:38px;height:38px;border-radius:13px;background:rgba(var(--g1),.13);color:var(--v4);font-weight:950}
#app .bb-rp-avatar.small{width:30px;height:30px;border-radius:10px;font-size:.72rem}
#app .bb-rp-network-children{display:flex;flex-direction:column;gap:0;padding-right:24px}
#app .bb-rp-network-child{padding:10px 0;border-bottom:1px dashed var(--ln)}
#app .bb-rp-network-child:last-child{border-bottom:0}
#app .bb-rp-network-child>strong{font-size:.63rem;color:var(--v4);font-weight:850}
#app .bb-rp-search{max-width:440px;margin-bottom:10px}
#app .bb-rp-report-filters{display:grid;grid-template-columns:minmax(170px,.7fr) minmax(220px,1fr);gap:10px;margin-bottom:12px}
#app .bb-rp-report-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-bottom:12px}
#app .bb-rp-report-totals span{display:flex;flex-direction:column;gap:5px;padding:12px;border:1px solid var(--ln);border-radius:14px;background:var(--sf2)}
#app .bb-rp-report-totals small{color:var(--tx2);font-size:.62rem}
#app .bb-rp-report-totals b{font-size:.8rem;overflow-wrap:anywhere}
#app .bb-rp-table-wrap{width:100%;overflow:auto;border:1px solid var(--ln);border-radius:15px;background:var(--sf2)}
#app .bb-rp-table{width:100%;border-collapse:collapse;min-width:630px;font-size:.67rem}
#app .bb-rp-table th,#app .bb-rp-table td{padding:11px 12px;border-bottom:1px solid var(--ln);text-align:right;white-space:nowrap}
#app .bb-rp-table th{color:var(--tx2);font-weight:850;background:var(--bg)}
#app .bb-rp-table td b,#app .bb-rp-table td small{display:block}
#app .bb-rp-table td small{color:var(--tx2);font-size:.57rem;margin-top:3px}
#app .bb-rp-empty,#app .bb-rp-empty-inline{padding:18px;text-align:center;border:1px dashed var(--ln);border-radius:14px;color:var(--tx2);font-size:.7rem;line-height:1.9}
#app .bb-rp-muted{font-size:.64rem;color:var(--tx2)}
/* Referral profile is rendered inside #dwr, not #app. Keep every field scoped to its real host. */
#dwr .bb-rp-customer-info{display:grid;grid-column:1/-1;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0;width:100%;margin-top:12px;padding:11px;border:1px solid var(--ln);border-radius:14px;background:var(--sf2);box-sizing:border-box}
#dwr .bb-rp-customer-info>div{display:flex;flex-direction:column;justify-content:center;gap:5px;min-width:0;padding:10px;border:1px solid var(--ln);border-radius:11px;background:var(--sf)}
#dwr .bb-rp-customer-info small{color:var(--tx2);font-size:.68rem;line-height:1.6}
#dwr .bb-rp-customer-info b{font-size:.84rem;color:var(--v4);overflow-wrap:anywhere}
#dwr .bb-rp-customer-info strong{font-size:.75rem;line-height:1.7;overflow-wrap:anywhere}
#dwr .bb-rp-customer-info>.bb-rp-profile-referrals{display:flex;grid-column:1/-1;flex-direction:column;gap:7px;min-width:0;width:100%;padding-top:10px;border:0;border-top:1px solid var(--ln);border-radius:0;background:transparent}
#dwr .bb-rp-profile-referrals>b{font-size:.72rem;color:var(--tx);line-height:1.8}
#dwr .bb-rp-profile-referrals>div{display:flex;flex-direction:row;justify-content:space-between;align-items:flex-start;gap:10px;min-width:0;padding:8px 0;border-bottom:1px solid var(--ln)}
#dwr .bb-rp-profile-referrals>div>span{display:flex;flex-direction:column;gap:3px;min-width:0}
#dwr .bb-rp-profile-referrals>div>span strong{font-size:.72rem}
#dwr .bb-rp-profile-referrals>div>span small{font-size:.66rem;color:var(--tx2)}
#dwr .bb-rp-profile-referrals em{font-style:normal;font-size:.66rem;color:var(--v4);text-align:right;overflow-wrap:anywhere;min-width:0}
#dwr .bb-rp-profile-referrals>small{font-size:.65rem;color:var(--tx2);line-height:1.7}
/* Two-column action grid prevents long Persian labels from forcing a clipped single row. */
@media(max-width:767px){
  #dwr .bb-customer-profile-actions{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px!important;width:100%!important;min-width:0!important}
  #dwr .bb-customer-profile-actions>.btn{display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:7px!important;flex:none!important;width:100%!important;min-width:0!important;max-width:100%!important;min-height:44px!important;padding:8px 7px!important;white-space:normal!important;text-align:center!important;line-height:1.55!important;font-size:.72rem!important;box-sizing:border-box!important}
  #dwr .bb-customer-profile-actions>.btn svg{flex:0 0 16px!important;width:16px!important;height:16px!important}
}
@media(max-width:370px){
  #dwr .bb-customer-profile-actions{gap:7px!important}
  #dwr .bb-customer-profile-actions>.btn{font-size:.67rem!important;padding:7px 5px!important}
  #dwr .bb-rp-customer-info{padding:8px;gap:6px}
  #dwr .bb-rp-customer-info>div{padding:8px}
}
#app .bb-rp-form-field{margin:8px 0}
#app .bb-rp-policy-reward{padding:11px;border:1px solid rgba(var(--g1),.22);border-radius:13px;background:rgba(var(--g1),.035)}
#app .bb-rp-policy-reward>.hint{line-height:1.8}
@media(max-width:900px){#app .bb-rp-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}#app .bb-rp-overview-grid{grid-template-columns:1fr}#app .bb-rp-overview-aside{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}#app .bb-rp-overview-aside .bb-rp-aside-note{grid-column:1/-1}}
@media(max-width:900px){#app .bb-rp-dashboard-charts{grid-template-columns:1fr}#app .bb-rp-progress-list{grid-template-columns:1fr}}
@media(max-width:767px){#app .bb-rp-hero{align-items:flex-start;flex-direction:column;border-radius:19px;padding:15px}#app .bb-rp-tabs button{padding:8px 10px;min-height:41px}#app .bb-rp-rules-head{align-items:stretch;flex-direction:column;gap:10px}#app .bb-rp-add-rule-btn{width:100%;min-height:48px;white-space:normal}#app .bb-rp-form-grid,#app .bb-rp-rules-grid,#app .bb-rp-rewards-grid,#app .bb-rp-report-filters{grid-template-columns:1fr}#app .bb-rp-form-foot{align-items:stretch;flex-direction:column}#app .bb-rp-form-foot>.btn{width:100%}#app .bb-rp-overview-main,#app .bb-rp-overview-aside{padding:12px;border-radius:16px}#app .bb-rp-network-children{padding-right:10px}#app .bb-rp-network-child{align-items:flex-start;flex-wrap:wrap}#app .bb-rp-network-child>strong{margin-right:40px}#app .bb-rp-report-totals{grid-template-columns:1fr}#app .bb-rp-chart-body{justify-content:space-around;gap:8px}#app .bb-rp-progress-stats{grid-template-columns:repeat(4,minmax(0,1fr))}#app .bb-rp-progress-card{padding:11px}}
@media print{
  @page{margin:12mm}
  body *{visibility:hidden!important}
  #app .bb-referral-page,#app .bb-referral-page *{visibility:visible!important}
  #app .bb-referral-page{position:absolute!important;inset:0 auto auto 0!important;width:100%!important;padding:0!important;background:#fff!important;color:#111!important;box-shadow:none!important}
  #app .bb-rp-tabs,#app .bb-rp-report-filters,#app .bb-rp-export-actions,#app .bb-rp-footnote{display:none!important}
  #app .bb-rp-table-wrap{overflow:visible!important}
  #app .bb-rp-table{min-width:0!important;font-size:9pt!important}
  #app .bb-rp-table th,#app .bb-rp-table td{white-space:normal!important;color:#111!important}
  #app .bb-rp-hero,#app .bb-rp-report-totals span,#app .bb-rp-kpis article{background:#fff!important;box-shadow:none!important;break-inside:avoid}
}
@media(prefers-reduced-motion:reduce){#app .bb-referral-page *{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
      `;
      var style = app.document.createElement('style'); style.id = 'bb-referral-program-styles'; style.textContent = css; app.document.head.appendChild(style);
    }
    function notify(message, type) { if (bridge.toast) bridge.toast(message, { type: type || 'info' }); }
    function save() {
      try { var ok = bridge.commit(); if (ok === false) notify('ذخیره در حافظه دستگاه تأیید نشد؛ تغییر انجام‌شده را بررسی کنید.', 'bad'); return ok !== false; }
      catch (error) { notify('ذخیره انجام نشد: ' + String(error && error.message || error), 'bad'); return false; }
    }
    function openCsv() {
      var rows = reportRows();
      var data = [
        ['خلاصه عملکرد باشگاه مشتریان'],
        ['معرف', 'کد معرف', 'تعداد معرفی', 'معرفی موفق', 'تعداد بیمه‌نامه', 'حق‌بیمه ثبت‌شده', 'کارمزد ثبت‌شده']
      ];
      rows.forEach(function(r) {
        data.push([r.customer.name, codeFor(r.customer), r.referrals, r.qualified, r.policies, r.premium, r.commission]);
      });
      data.push([]);
      data.push(['جزئیات افراد معرفی‌شده و بیمه‌نامه‌ها']);
      data.push(['معرف', 'کد معرف', 'مشتری معرفی‌شده', 'کد مشتری', 'نوع بیمه', 'شرکت بیمه', 'شماره بیمه‌نامه', 'تاریخ ثبت/صدور', 'شروع پوشش', 'حق‌بیمه', 'کارمزد', 'وضعیت معرفی', 'روش پرداخت']);
      var query = String(ui.search || '').trim().toLowerCase();
      customers().forEach(function(child) {
        if (!child || !child.referral || !child.referral.referrerCustomerId) return;
        var referrer = findCustomer(child.referral.referrerCustomerId);
        if (!referrer) return;
        if (query &&
            String(referrer.name || '').toLowerCase().indexOf(query) < 0 &&
            codeFor(referrer).toLowerCase().indexOf(query) < 0 &&
            String(child.name || '').toLowerCase().indexOf(query) < 0 &&
            codeFor(child).toLowerCase().indexOf(query) < 0) return;
        var list = referralSales(child.id).filter(function(policy) {
          var policyDate = dateOnly(policy.createdAt || policy.issuedAt || policy.start);
          if (ui.reportType !== 'all' && String(policy.typeId) !== String(ui.reportType)) return false;
          if (ui.fromDate && policyDate < ui.fromDate) return false;
          if (ui.toDate && policyDate > ui.toDate) return false;
          return true;
        });
        if (!list.length) {
          if (ui.reportType !== 'all' || ui.fromDate || ui.toDate) return;
          data.push([
            referrer.name, codeFor(referrer), child.name, codeFor(child),
            '—', '—', '—', '—', '—', 0, 0,
            child.referral.status === 'qualified' ? 'موفق' : 'در انتظار خرید واجد شرایط',
            'هنوز بیمه‌نامه‌ای ثبت نشده است'
          ]);
          return;
        }
        list.forEach(function(policy) {
          var type = types().filter(function(row) { return String(row.id) === String(policy.typeId); })[0];
          var issueDate = policy.createdAt || policy.issuedAt || policy.start;
          data.push([
            referrer.name, codeFor(referrer), child.name, codeFor(child),
            type ? type.name : 'نوع نامشخص', policy.insurer || '—', policy.number || '—',
            issueDate && bridge.formatJalali ? bridge.formatJalali(dateOnly(issueDate)) : dateOnly(issueDate),
            policy.start && bridge.formatJalali ? bridge.formatJalali(dateOnly(policy.start)) : dateOnly(policy.start),
            number(policy.premium), number(policy.commission),
            child.referral.status === 'qualified' ? 'موفق' : 'در انتظار خرید واجد شرایط',
            policy.payType === 'inst' ? 'اقساطی' : policy.payType === 'cash' ? 'نقدی' : (policy.paymentStatus || 'نامشخص')
          ]);
        });
      });
      var csv = '\uFEFF' + data.map(function(row) {
        return row.map(function(cell) {
          var value = String(cell == null ? '' : cell);
          if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
          return '"' + value.replace(/"/g, '""') + '"';
        }).join(',');
      }).join('\r\n');
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob), a = app.document.createElement('a');
      a.href = url; a.download = 'bimehban-referral-report.csv';
      app.document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function() { URL.revokeObjectURL(url); }, 1200);
    }
    function copyText(value) {
      var textValue = String(value || '');
      if (app.navigator && app.navigator.clipboard && app.navigator.clipboard.writeText) {
        app.navigator.clipboard.writeText(textValue).then(function() { notify('کپی شد ✓', 'success'); }).catch(function() { notify('امکان کپی خودکار وجود ندارد؛ کد را انتخاب و کپی کنید.', 'warn'); });
      } else notify('مرورگر اجازه کپی خودکار نداد؛ کد را انتخاب و کپی کنید.', 'warn');
    }
    function saveRule(form) {
      var cfg = config(), editingId = form.elements.editingId.value, old = editingId ? cfg.rules.filter(function(r) { return String(r.id) === String(editingId); })[0] : null;
      var name = form.elements.name.value.trim(), threshold = Math.floor(number(form.elements.threshold.value)), rewardType = form.elements.rewardType.value;
      var rewardValue = form.elements.rewardType.value === 'fixed' ? parseAmount(form.elements.rewardValue.value) : number(form.elements.rewardValue.value);
      var maxAmount = Math.max(0, parseAmount(form.elements.maxAmount.value)), validDays = Math.max(0, Math.floor(number(form.elements.validDays.value)));
      if (name.length < 2 || threshold < 1 || threshold > 10000) { notify('عنوان یا تعداد معرفی قانون معتبر نیست.', 'warn'); return; }
      if (rewardType === 'percent' && (rewardValue <= 0 || rewardValue > 100)) { notify('درصد پاداش باید بیشتر از صفر و حداکثر ۱۰۰ باشد.', 'warn'); return; }
      if (rewardType === 'fixed' && rewardValue <= 0) { notify('مبلغ پاداش باید بیشتر از صفر باشد.', 'warn'); return; }
      if (rewardType === 'free') rewardValue = 100;
      var oldArchivedAt = old && old.archivedAt;
      if (old) { old.active = false; old.archivedAt = now(); }
      var qualificationTypes = Array.prototype.map.call(form.elements.qualificationTypes.selectedOptions, function(o) { return String(o.value); });
      var rewardTypes = Array.prototype.map.call(form.elements.rewardTypes.selectedOptions, function(o) { return String(o.value); });
      cfg.rules.push({ id: uid(), name: name, threshold: threshold, rewardType: rewardType, rewardValue: rewardValue,
        maxAmount: maxAmount, qualificationTypeIds: qualificationTypes, rewardTypeIds: rewardTypes, validDays: validDays,
        active: true, createdAt: now(), effectiveFrom: new Date().toISOString().slice(0, 10), supersedes: old ? old.id : null });
      if (!save()) {
        cfg.rules.pop();
        if (old) { old.active = true; if (oldArchivedAt === undefined) delete old.archivedAt; else old.archivedAt = oldArchivedAt; }
        ui.editRule = editingId || ''; ui.showRuleForm = true;
        bridge.refresh();
        notify('ذخیره قانون انجام نشد؛ نسخه قبلی حفظ شد.', 'bad');
        return;
      }
      ui.editRule = ''; ui.showRuleForm = false;
      notify(old ? 'نسخه تازه قانون ذخیره شد؛ جوایز قبلی بدون تغییر ماندند.' : 'قانون پاداش ذخیره شد.', 'success');
    }
    function assignRelation(form) {
      var customerId = form.elements.customerId.value, referrerId = form.elements.referrerId.value, reason = form.elements.reason.value.trim();
      var customersBefore = clone(customers());
      var result = setReferral(customerId, referrerId, reason);
      if (!result.ok) { notify(result.message, 'warn'); return; }
      if (!result.changed) { notify('این رابطه از قبل ثبت شده است.', 'info'); return; }
      if (!save()) {
        state().data.customers = customersBefore;
        bridge.refresh();
        return;
      }
      notify('رابطه معرفی ثبت شد و تاریخچه آن در پرونده مشتری نگهداری شد.', 'success');
    }
    function centerActiveTab() {
      var nav = app.document.querySelector('#app .bb-rp-tabs');
      var active = nav && nav.querySelector('button.active');
      if (!nav || !active) return;
      var side = Math.max(0, Math.floor((nav.clientWidth - active.getBoundingClientRect().width) / 2));
      var start = nav.querySelector('.bb-rp-tab-spacer-start'), end = nav.querySelector('.bb-rp-tab-spacer-end');
      if (!start) {
        start = app.document.createElement('span');
        start.className = 'bb-rp-tab-spacer-start';
        start.setAttribute('aria-hidden', 'true');
        nav.insertBefore(start, nav.firstChild);
      }
      if (!end) {
        end = app.document.createElement('span');
        end.className = 'bb-rp-tab-spacer-end';
        end.setAttribute('aria-hidden', 'true');
        nav.appendChild(end);
      }
      start.style.flex = '0 0 ' + side + 'px';
      end.style.flex = '0 0 ' + side + 'px';
      if (typeof active.scrollIntoView === 'function') active.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
    function scheduleCenterActiveTab() {
      if (typeof app.requestAnimationFrame === 'function') {
        app.requestAnimationFrame(function() { app.requestAnimationFrame(centerActiveTab); });
      } else if (typeof app.setTimeout === 'function') app.setTimeout(centerActiveTab, 70);
    }
    function updateTab(next) {
      ui.tab = next; ui.editRule = ''; ui.showRuleForm = false;
      bridge.refresh();
      scheduleCenterActiveTab();
    }
    function renderRefresh() { if (bridge.getPage && bridge.getPage() === 'referrals') bridge.refresh(); }
    function handleClick(event) {
      var button = event.target && event.target.closest ? event.target.closest('[data-rp-action]') : null;
      if (!button) return;
      var action = button.getAttribute('data-rp-action');
      if (action === 'tab') { event.preventDefault(); event.stopImmediatePropagation(); updateTab(button.getAttribute('data-tab')); }
      else if (action === 'copy') { event.preventDefault(); event.stopImmediatePropagation(); copyText(button.getAttribute('data-code')); }
      else if (action === 'share') {
        event.preventDefault(); event.stopImmediatePropagation();
        var link = button.getAttribute('data-link') || '';
        if (app.navigator && app.navigator.share) app.navigator.share({ title: 'دعوت به باشگاه مشتریان بیمه‌بان', text: 'با این لینک می‌توانید بیمه‌نامه خود را ثبت کنید:', url: link }).catch(function() {});
        else copyText(link);
      } else if (action === 'new-rule') { event.preventDefault(); event.stopImmediatePropagation(); ui.editRule = ''; ui.showRuleForm = true; ui.tab = 'rules'; bridge.refresh(); }
      else if (action === 'edit-rule') { event.preventDefault(); event.stopImmediatePropagation(); ui.editRule = button.getAttribute('data-id'); ui.showRuleForm = true; ui.tab = 'rules'; bridge.refresh(); }
      else if (action === 'cancel-rule') { event.preventDefault(); event.stopImmediatePropagation(); ui.editRule = ''; ui.showRuleForm = false; bridge.refresh(); }
      else if (action === 'archive-rule') {
        event.preventDefault(); event.stopImmediatePropagation();
        var rule = config().rules.filter(function(r) { return String(r.id) === String(button.getAttribute('data-id')); })[0];
        if (rule) {
          var wasActive = rule.active, oldArchiveDate = rule.archivedAt;
          rule.active = false; rule.archivedAt = now();
          if (!save()) {
            rule.active = wasActive;
            if (oldArchiveDate === undefined) delete rule.archivedAt; else rule.archivedAt = oldArchiveDate;
            bridge.refresh();
            return;
          }
          notify('قانون بایگانی شد؛ پاداش‌های صادرشده حفظ شدند.', 'success');
        }
      } else if (action === 'toggle-program') {
        event.preventDefault(); event.stopImmediatePropagation();
        var previousEnabled = config().enabled !== false;
        config().enabled = !previousEnabled;
        if (!save()) { config().enabled = previousEnabled; bridge.refresh(); return; }
        notify(config().enabled ? 'باشگاه مشتریان فعال شد.' : 'باشگاه مشتریان موقتاً غیرفعال شد؛ سوابق و پاداش‌ها حفظ شدند.', 'success');
      } else if (action === 'export') { event.preventDefault(); event.stopImmediatePropagation(); openCsv(); }
      else if (action === 'print') { event.preventDefault(); event.stopImmediatePropagation(); if (typeof app.print === 'function') app.print(); }
    }
    function handleSubmit(event) {
      var form = event.target;
      if (!form || !form.id) return;
      if (form.id === 'bb-rp-rule-form' || form.id === 'bb-rp-link-form') {
        event.preventDefault(); event.stopImmediatePropagation();
        if (form.id === 'bb-rp-rule-form') saveRule(form); else assignRelation(form);
      }
    }
    function handleChange(event) {
      var el = event.target;
      if (!el) return;
      if (el.name === 'selectedCustomer') {
        ui.selectedCustomer = el.value;
        var host = app.document.getElementById('bb-rp-code-card');
        if (host) host.innerHTML = renderCodeCard(findCustomer(ui.selectedCustomer));
      }
      if (el.getAttribute && el.getAttribute('data-rp-filter') === 'type') { ui.reportType = el.value || 'all'; bridge.refresh(); }
      if (el.getAttribute && (el.getAttribute('data-rp-filter') === 'from' || el.getAttribute('data-rp-filter') === 'to')) {
        var parsedDate = bridge.parseJalali ? bridge.parseJalali(el.value) : (el.value || '');
        if (el.value && !parsedDate) { notify('تاریخ واردشده معتبر نیست؛ نمونه درست: ۱۴۰۵/۱۰/۱۱', 'warn'); return; }
        if (el.getAttribute('data-rp-filter') === 'from') ui.fromDate = parsedDate || '';
        else ui.toDate = parsedDate || '';
        bridge.refresh();
      }
      if (el.getAttribute && el.getAttribute('data-rp-filter') === 'search') { ui.search = el.value || ''; if (ui.tab === 'reports' || ui.tab === 'network') bridge.refresh(); }
    }
    function handleInput(event) {
      var el = event.target;
      if (el && el.getAttribute && el.getAttribute('data-rp-filter') === 'search') ui.search = el.value || '';
    }
    function handlePolicyPayment(event) {
      var trigger = event.target && event.target.closest ? event.target.closest('[data-a="instpay"],[data-a="rdone"],[data-a="rundo"]') : null;
      if (!trigger) return;
      setTimeout(function() { if (reconcile(true)) bridge.commit(); }, 80);
    }
    function handlePageKey(event) {
      if (event.key === 'Enter' && event.target && event.target.matches && event.target.matches('[data-rp-filter="search"]')) {
        event.preventDefault(); ui.search = event.target.value || ''; bridge.refresh();
      }
    }

    app.BBReferralProgram = {
      codeFor: codeFor, resolveCode: resolveCode, referralInputHtml: referralInputHtml, customerInfoHtml: customerInfoHtml,
      policyRewardField: policyRewardField, preparePolicyReward: preparePolicyReward, onPolicySaved: onPolicySaved,
      setReferral: setReferral, reconcile: reconcileAndSave, renderPage: renderPage
    };
    addStyles();
    bridge.registerPage('referrals', 'باشگاه مشتریان', 'network', 'باشگاه', 'کد معرف، شبکه مشتریان و مدیریت پاداش‌ها', renderPage);
    config();
    if (!Array.isArray(state().settings.navOrder)) state().settings.navOrder = [];
    if (state().settings.navOrder.indexOf('referrals') < 0) state().settings.navOrder.push('referrals');
    bridge.commit();
    app.document.addEventListener('click', handleClick, true);
    app.document.addEventListener('submit', handleSubmit, true);
    app.document.addEventListener('change', handleChange, true);
    app.document.addEventListener('input', handleInput, true);
    app.document.addEventListener('click', handlePolicyPayment, true);
    app.document.addEventListener('keydown', handlePageKey, true);
    app.addEventListener('bimehban:referral-refresh', renderRefresh);
  }
  if (root && root.document && root.BBAppBridge) install(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  return {
    codeFor: function(customer, prefix) {
      if (!customer || customer.id == null) return '';
      var input = String(customer.id), hash = 2166136261;
      for (var i = 0; i < input.length; i++) { hash ^= input.charCodeAt(i); hash = Math.imul(hash, 16777619); }
      return String(prefix || 'BB').replace(/[^A-Z0-9]/gi, '').toUpperCase() + '-' + (hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(-7);
    },
    isPolicyPaid: function(policy) {
      if (!policy || policy.cancelled === true || policy.voided === true ||
          ['cancelled', 'void', 'refunded', 'returned'].indexOf(String(policy.status || '').toLowerCase()) >= 0 ||
          ['cancelled', 'void', 'refunded', 'returned'].indexOf(String(policy.paymentStatus || '').toLowerCase()) >= 0) return false;
      if (policy.payType === 'cash') return policy.paid !== false && policy.paymentStatus !== 'unpaid' && policy.paymentStatus !== 'pending';
      if (policy.payType !== 'inst') return policy.paid === true || policy.paymentStatus === 'paid' || policy.paymentStatus === 'settled';
      var installments = Array.isArray(policy.installments) ? policy.installments : [];
      return installments.length > 0 && installments.every(function(item) { return !!(item && item.paid); });
    },
    policyEligible: function(customer, policy, rule) {
      if (!customer || !policy || String(policy.customerId) !== String(customer.id) || !String(policy.number || '').trim()) return false;
      if (!this.isPolicyPaid(policy)) return false;
      var types = rule && rule.qualificationTypeIds;
      if (Array.isArray(types) && types.length && types.indexOf(String(policy.typeId)) < 0) return false;
      var from = String(rule && (rule.effectiveFrom || rule.createdAt) || '').slice(0, 10);
      var referralAt = new Date(customer.referral && customer.referral.createdAt || '').getTime();
      var issuedAtValue = policy.createdAt || policy.issuedAt;
      var issuedAt = new Date(issuedAtValue || '').getTime();
      var issuedDate = String(issuedAtValue || '').slice(0, 10);
      if (!isFinite(referralAt) || !isFinite(issuedAt) || issuedAt < referralAt || !issuedDate) return false;
      return !from || issuedDate >= from;
    },
    qualifyingCount: function(referrerId, rule, allCustomers, allPolicies) {
      var list = allPolicies || [], seen = Object.create(null), count = 0, self = this;
      (allCustomers || []).forEach(function(customer) {
        if (!customer || !customer.referral || String(customer.referral.referrerCustomerId) !== String(referrerId) || seen[customer.id]) return;
        if (list.some(function(policy) { return self.policyEligible(customer, policy, rule); })) { seen[customer.id] = true; count++; }
      });
      return count;
    },
    isReferralQualified: function(customer, rules, allPolicies) {
      if (!customer || !customer.referral || !customer.referral.referrerCustomerId) return false;
      var self = this, list = Array.isArray(allPolicies) ? allPolicies : [];
      return (Array.isArray(rules) ? rules : []).some(function(rule) {
        return list.some(function(policy) { return self.policyEligible(customer, policy, rule); });
      });
    },
    progressSummary: function(referrerId, allCustomers, allPolicies, rules) {
      var rows = Array.isArray(allCustomers) ? allCustomers : [];
      var list = Array.isArray(allPolicies) ? allPolicies : [];
      var self = this;
      var direct = rows.filter(function(customer) {
        return customer && customer.referral && String(customer.referral.referrerCustomerId) === String(referrerId);
      });
      var active = (Array.isArray(rules) ? rules : []).filter(function(rule) {
        return rule && rule.active !== false && Number(rule.threshold) > 0;
      }).slice().sort(function(a, b) { return Number(a.threshold) - Number(b.threshold); });
      var successful = direct.filter(function(customer) {
        return active.some(function(rule) { return list.some(function(policy) { return self.policyEligible(customer, policy, rule); }); });
      }).length;
      var milestones = active.map(function(rule) {
        var threshold = Math.max(1, Math.floor(Number(rule.threshold) || 1));
        var count = self.qualifyingCount(referrerId, rule, rows, list);
        return {
          id: String(rule.id || ''),
          name: String(rule.name || 'پاداش معرفی'),
          threshold: threshold,
          count: count,
          rewardType: String(rule.rewardType || 'percent'),
          rewardValue: Number(rule.rewardValue) || 0,
          completed: count >= threshold
        };
      });
      var next = milestones.filter(function(item) { return !item.completed; })[0] || null;
      return {
        total: direct.length,
        qualified: successful,
        pending: Math.max(0, direct.length - successful),
        milestones: milestones,
        nextRule: next,
        nextRuleId: next ? next.id : '',
        nextCount: next ? next.count : 0,
        nextThreshold: next ? next.threshold : 0,
        remaining: next ? Math.max(0, next.threshold - next.count) : 0,
        percent: next ? Math.min(100, Math.round(next.count * 100 / next.threshold)) : (milestones.length ? 100 : 0),
        finalReached: milestones.length > 0 && !next
      };
    },
    reconcileRewardQualification: function(reward, qualifyingCount, at) {
      if (!reward || !reward.snapshot || reward.status === 'used' || reward.status === 'expired') return false;
      var threshold = Math.max(1, Number(reward.snapshot.threshold) || 1);
      var count = Math.max(0, Number(qualifyingCount) || 0);
      if (count < threshold && reward.status === 'available') {
        reward.status = 'revoked';
        reward.revokedAt = at || new Date().toISOString();
        reward.revokedReason = 'qualification-reversed';
        return true;
      }
      if (count >= threshold && reward.status === 'revoked' && reward.revokedReason === 'qualification-reversed') {
        reward.status = 'available';
        delete reward.revokedAt;
        delete reward.revokedReason;
        return true;
      }
      return false;
    },
    wouldCreateCycle: function(customerId, referrerId, allCustomers) {
      if (String(customerId) === String(referrerId)) return true;
      var map = Object.create(null), visited = Object.create(null), cursor = String(referrerId);
      (allCustomers || []).forEach(function(c) { if (c) map[String(c.id)] = c; });
      while (cursor && !visited[cursor]) {
        if (cursor === String(customerId)) return true;
        visited[cursor] = true;
        var row = map[cursor];
        cursor = row && row.referral ? String(row.referral.referrerCustomerId || '') : '';
      }
      return false;
    },
    calculateDiscount: function(reward, premium, commission, typeId, policyId) {
      if (!reward || !reward.snapshot) return { ok: false, amount: 0, reason: 'invalid-reward' };
      var snapshot = reward.snapshot;
      if (reward.status === 'used' && String(reward.usedPolicyId || '') !== String(policyId || '')) return { ok: false, amount: 0, reason: 'already-used' };
      if (reward.status === 'revoked' || reward.status === 'expired') return { ok: false, amount: 0, reason: 'unavailable' };
      if (reward.expiresAt && new Date(reward.expiresAt).getTime() < Date.now() && String(reward.usedPolicyId || '') !== String(policyId || '')) return { ok: false, amount: 0, reason: 'expired' };
      var types = snapshot.rewardTypeIds || [];
      if (types.length && types.indexOf(String(typeId)) < 0) return { ok: false, amount: 0, reason: 'wrong-insurance-type' };
      var gross = Math.max(0, Number(premium) || 0), commissionValue = Math.max(0, Number(commission) || 0);
      var requested = snapshot.rewardType === 'percent' ? Math.round(gross * Math.max(0, Number(snapshot.rewardValue) || 0) / 100) :
        snapshot.rewardType === 'fixed' ? Math.max(0, Number(snapshot.rewardValue) || 0) :
        snapshot.rewardType === 'free' ? gross : 0;
      var ceiling = Math.min(gross, commissionValue);
      if (Number(snapshot.maxAmount) > 0) ceiling = Math.min(ceiling, Number(snapshot.maxAmount));
      var amount = Math.max(0, Math.min(requested, ceiling));
      return { ok: amount > 0, amount: amount, requestedAmount: requested, capped: amount < requested, reason: amount > 0 ? '' : 'insufficient-commission' };
    },
    createRewardRecord: function(rule, count, at) {
      var stamp = at || new Date().toISOString(), snapshot = {
        ruleId: String(rule.id || rule.ruleId || ''), ruleName: String(rule.name || rule.ruleName || 'پاداش معرفی'),
        threshold: Number(rule.threshold) || 0, rewardType: String(rule.rewardType || 'percent'),
        rewardValue: Number(rule.rewardValue) || 0, maxAmount: Number(rule.maxAmount) || 0,
        rewardTypeIds: Array.isArray(rule.rewardTypeIds) ? rule.rewardTypeIds.map(String) : [],
        validDays: Number(rule.validDays) || 0, effectiveFrom: String(rule.effectiveFrom || '')
      }, expiresAt = '';
      if (snapshot.validDays > 0) { var expiry = new Date(stamp); expiry.setDate(expiry.getDate() + snapshot.validDays); expiresAt = expiry.toISOString(); }
      return { id: 'reward-' + String(rule.id) + '-' + stamp, ruleId: snapshot.ruleId, snapshot: snapshot, grantedAt: stamp,
        expiresAt: expiresAt, qualificationCountAtGrant: Number(count) || 0, status: 'available', usedAt: null, usedPolicyId: null };
    }
  };
});
