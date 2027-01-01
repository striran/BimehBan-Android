'use strict';
const CACHE_NAME = 'bimehban-pro-enterprise-v140-customer-360-dossier-r303-resource-monitor-center-r304-referral-program-r307-customer-feedback-r2-sim-gateway-r3-sync-app-r7-device-local-nav-r19-install-toolbar-r1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './pwa-orientation.js?v=portrait-lock-v2',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './icons/icon-maskable-512.svg',
  './sync-v3-core.js',
  './sync-v3-transport.js',
  './sync-v3-migration.js',
  './sync-v3-master.js',
  './sync-v3-outbox.js',
  './sync-v3-events.js',
  './sync-v3-engine.js?v=sync-v3-r61',
  './sync-v3-sender.js',
  './sync-v3-keyed-events.js',
  './sync-v3-session.js',
  './sync-v3-rollout.js',
  './sync-v3-bootstrap.js?v=sync-v3-r61',
  './sync-v3-storage.js',
  './sync-v3-app-adapter.js',
  './file-payload-store.js?v=file-store-1',
  './sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r9-order-recovery',
  './sync-v3-event-log.js',
  './performance-diagnostics.js?v=diag-13',
  './ai-health-center.js?v=ui-5',
  './ai-center-settings.js?v=1',
  './sensitive-controls-guard.js?v=2',
  './referral-program.js?v=referral-r3',
  './customer-feedback-core.js?v=feedback-core-r1',
  './customer-feedback-admin.js?v=feedback-admin-r8',
  './feedback.html',
  './customer-feedback.js?v=feedback-r2'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('bimehban-pro-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    const fallback = url.pathname.endsWith('/feedback.html') ? './feedback.html' : './index.html';
    event.respondWith(fetch(request).then(response => {
      if (response && response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(fallback, copy)); }
      return response;
    }).catch(() => caches.match(fallback).then(cached => cached || caches.match('./'))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response && response.ok && response.type === 'basic') { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); }
    return response;
  })));
});
