'use strict';
const CACHE_NAME = 'bimehban-pro-enterprise-v140-customer-360-dossier-r17';
const ACTIVE_CACHE_NAME = CACHE_NAME + '-customer-workspace-r1-2026-12-27';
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
  './sync-v3-engine.js',
  './sync-v3-sender.js',
  './sync-v3-keyed-events.js',
  './sync-v3-session.js',
  './sync-v3-rollout.js',
  './sync-v3-bootstrap.js',
  './sync-v3-storage.js',
  './sync-v3-app-adapter.js',
  './sync-v3-app.js?v=sync-v3-r61-ui2-customer-workspace-r5',
  './sync-v3-event-log.js',
  './customer-workspace.js?v=customer-workspace-r1',
  './customer-workspace.css?v=customer-workspace-r1'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(ACTIVE_CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('bimehban-pro-') && key !== ACTIVE_CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response && response.ok) { const copy = response.clone(); caches.open(ACTIVE_CACHE_NAME).then(cache => cache.put('./index.html', copy)); }
      return response;
    }).catch(() => caches.match('./index.html').then(cached => cached || caches.match('./'))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response && response.ok && response.type === 'basic') { const copy = response.clone(); caches.open(ACTIVE_CACHE_NAME).then(cache => cache.put(request, copy)); }
    return response;
  })));
});
