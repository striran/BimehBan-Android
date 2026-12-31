'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const referral = require('../docs/referral-program.js');

test('referral code is deterministic for the same customer id', () => {
  const customer = { id: 'customer-123' };
  const first = referral.codeFor(customer);
  assert.match(first, /^BB-[A-Z0-9]{7}$/);
  assert.equal(referral.codeFor(customer), first);
  assert.notEqual(referral.codeFor({ id: 'customer-124' }), first);
});

test('cash policies count as settled; installment policies require every installment paid', () => {
  assert.equal(referral.isPolicyPaid({ payType: 'cash', premium: 1000 }), true);
  assert.equal(referral.isPolicyPaid({ payType: 'inst', installments: [] }), false);
  assert.equal(referral.isPolicyPaid({ payType: 'inst', installments: [{ paid: true }, { paid: false }] }), false);
  assert.equal(referral.isPolicyPaid({ payType: 'inst', installments: [{ paid: true }, { paid: true }] }), true);
  assert.equal(referral.isPolicyPaid({ payType: 'cash', cancelled: true }), false);
  assert.equal(referral.isPolicyPaid({ payType: 'unknown' }), false);
  assert.equal(referral.isPolicyPaid({ payType: 'unknown', paymentStatus: 'settled' }), true);
});

test('a qualifying referral requires a paid policy of the selected type after rule effective date', () => {
  const customer = { id: 'c2', referral: { referrerCustomerId: 'c1', createdAt: '2026-12-10T10:00:00.000Z' } };
  const rule = { effectiveFrom: '2026-12-01', qualificationTypeIds: ['fire'] };
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-1', start: '2026-12-11', createdAt: '2026-12-10T10:01:00.000Z', payType: 'cash' }, rule), true);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-2', start: '2026-12-11', createdAt: '2026-12-10T09:59:00.000Z', payType: 'cash' }, rule), false);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', start: '2026-12-11', payType: 'cash' }, rule), false);
  const renewedRule = { effectiveFrom: '2026-12-20', qualificationTypeIds: ['fire'] };
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-3', start: '2026-12-25', createdAt: '2026-12-25T10:00:00.000Z', payType: 'cash' }, renewedRule), true);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-4', start: '2026-12-05', payType: 'cash' }, rule), false);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'third-party', number: 'F-5', start: '2026-12-11', payType: 'cash' }, rule), false);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-6', start: '2026-11-30', payType: 'cash' }, rule), false);
  assert.equal(referral.policyEligible(customer, { customerId: 'c2', typeId: 'fire', number: 'F-7', start: '2026-12-11', createdAt: '2026-12-11T10:00:00.000Z', payType: 'inst', installments: [{ paid: false }] }, rule), false);
});

test('a referred customer is counted once even when they have several qualifying policies', () => {
  const rule = { effectiveFrom: '2026-12-01', qualificationTypeIds: [] };
  const rows = [
    { id: 'c1' },
    { id: 'c2', referral: { referrerCustomerId: 'c1', createdAt: '2026-12-02' } },
    { id: 'c3', referral: { referrerCustomerId: 'c1', createdAt: '2026-12-03' } }
  ];
  const policies = [
    { customerId: 'c2', typeId: 'fire', number: 'F-8', start: '2026-12-04', createdAt: '2026-12-04T10:00:00.000Z', payType: 'cash' },
    { customerId: 'c2', typeId: 'auto', number: 'A-9', start: '2026-12-05', createdAt: '2026-12-05T10:00:00.000Z', payType: 'cash' },
    { customerId: 'c3', typeId: 'fire', number: 'F-10', start: '2026-12-06', createdAt: '2026-12-06T10:00:00.000Z', payType: 'inst', installments: [{ paid: true }] }
  ];
  assert.equal(referral.qualifyingCount('c1', rule, rows, policies), 2);
});

test('referral graph rejects self-referrals and indirect cycles', () => {
  const rows = [
    { id: 'a' },
    { id: 'b', referral: { referrerCustomerId: 'a' } },
    { id: 'c', referral: { referrerCustomerId: 'b' } }
  ];
  assert.equal(referral.wouldCreateCycle('a', 'a', rows), true);
  assert.equal(referral.wouldCreateCycle('a', 'c', rows), true);
  assert.equal(referral.wouldCreateCycle('c', 'a', rows), false);
});

test('rewards are capped by commission, premium and optional rule maximum', () => {
  const reward = { status: 'available', snapshot: { rewardType: 'percent', rewardValue: 10, maxAmount: 3500, rewardTypeIds: ['fire'] } };
  const result = referral.calculateDiscount(reward, 100000, 9000, 'fire');
  assert.equal(result.ok, true);
  assert.equal(result.requestedAmount, 10000);
  assert.equal(result.amount, 3500);
  assert.equal(result.capped, true);
  const noCommission = referral.calculateDiscount(reward, 100000, 0, 'fire');
  assert.equal(noCommission.ok, false);
  assert.equal(noCommission.amount, 0);
  const typeMismatch = referral.calculateDiscount(reward, 100000, 9000, 'auto');
  assert.equal(typeMismatch.ok, false);
});

test('a reward record preserves the rule snapshot when the active rule later changes', () => {
  const rule = { id: 'rule-1', name: 'پاداش اول', threshold: 1, rewardType: 'percent', rewardValue: 5, maxAmount: 0, rewardTypeIds: [], validDays: 30 };
  const reward = referral.createRewardRecord(rule, 1, '2026-12-31T12:00:00.000Z');
  rule.rewardValue = 40;
  rule.name = 'قانون جدید';
  assert.equal(reward.snapshot.rewardValue, 5);
  assert.equal(reward.snapshot.ruleName, 'پاداش اول');
  assert.equal(reward.status, 'available');
  assert.match(reward.expiresAt, /^2027-/);
});

test('a referral loses qualification when its only qualifying policy is refunded or reversed', () => {
  const customer = { id: 'new-customer', referral: { referrerCustomerId: 'referrer', createdAt: '2026-12-10T10:00:00.000Z' } };
  const rule = { id: 'rule-1', effectiveFrom: '2026-12-01', qualificationTypeIds: [] };
  const paid = { customerId: 'new-customer', typeId: 'fire', number: 'F-11', createdAt: '2026-12-11T10:00:00.000Z', payType: 'cash' };
  assert.equal(referral.isReferralQualified(customer, [rule], [paid]), true);
  assert.equal(referral.isReferralQualified(customer, [rule], [{ ...paid, number: '' }]), false,
    'a paid draft without an issued policy number must not count as a successful referral');
  assert.equal(referral.isReferralQualified(customer, [rule], [{ ...paid, paymentStatus: 'refunded' }]), false);
  assert.equal(referral.isReferralQualified(customer, [rule], [{ ...paid, status: 'cancelled' }]), false);
  assert.equal(referral.isReferralQualified(customer, [rule], [{ ...paid, paid: false }]), false);
});

test('an unused reward is revoked when qualification falls below its threshold and restored if payment is corrected', () => {
  const reward = { status: 'available', snapshot: { threshold: 2 } };
  assert.equal(referral.reconcileRewardQualification(reward, 1, '2026-12-31T12:00:00.000Z'), true);
  assert.equal(reward.status, 'revoked');
  assert.equal(reward.revokedReason, 'qualification-reversed');
  assert.equal(referral.reconcileRewardQualification(reward, 2, '2026-12-31T12:05:00.000Z'), true);
  assert.equal(reward.status, 'available');
  assert.equal('revokedReason' in reward, false);
});

test('a consumed reward is never silently revoked after later policy changes', () => {
  const reward = { status: 'used', usedPolicyId: 'policy-1', snapshot: { threshold: 1 } };
  assert.equal(referral.reconcileRewardQualification(reward, 0), false);
  assert.equal(reward.status, 'used');
});

test('referral dashboard progress follows active reward thresholds and only counts qualifying paid policies', () => {
  const rows = [
    { id: 'referrer' },
    { id: 'referred-1', referral: { referrerCustomerId: 'referrer', createdAt: '2026-12-02T09:00:00.000Z' } },
    { id: 'referred-2', referral: { referrerCustomerId: 'referrer', createdAt: '2026-12-02T10:00:00.000Z' } }
  ];
  const policies = [
    { id: 'policy-1', customerId: 'referred-1', typeId: 'fire', number: 'F-100', createdAt: '2026-12-03T09:00:00.000Z', payType: 'cash' }
  ];
  const rules = [
    { id: 'first', name: 'شروع', threshold: 1, rewardType: 'percent', rewardValue: 5, effectiveFrom: '2026-12-01' },
    { id: 'second', name: 'مرحله دوم', threshold: 2, rewardType: 'percent', rewardValue: 8, effectiveFrom: '2026-12-01' },
    { id: 'archived', name: 'قانون بایگانی', threshold: 3, active: false, rewardType: 'percent', rewardValue: 10, effectiveFrom: '2026-12-01' }
  ];
  const summary = referral.progressSummary('referrer', rows, policies, rules);
  assert.equal(summary.total, 2);
  assert.equal(summary.qualified, 1);
  assert.equal(summary.pending, 1);
  assert.deepEqual(summary.milestones.map(item => item.count), [1, 1]);
  assert.equal(summary.milestones[0].completed, true);
  assert.equal(summary.nextRuleId, 'second');
  assert.equal(summary.remaining, 1);
  assert.equal(summary.percent, 50);
});
