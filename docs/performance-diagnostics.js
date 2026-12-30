(function () {
  'use strict';
  if (window.BBPerfDiag && window.BBPerfDiag.version) return;

  var VERSION = '1.6.0';
  var MAX_UPLOAD_CHARS = 240000;
  var MAX_EVENTS = 1800;
  var MAX_PASSIVE = 100;
  var SESSION_MS = 180000;
  var events = [];
  var passive = [];
  var active = false;
  var startedAt = 0;
  var stopTimer = 0;
  var rafId = 0;
  var lastFrame = 0;
  var observer = null;
  var longFrameObserver = null;
  var resourceObserver = null;
  var mutationObserver = null;
  var sessionId = '';
  var counts = { errors: 0, unhandled: 0, longTasks: 0, longAnimationFrames: 0, slowFrames: 0, verySlowFrames: 0, renders: 0, renderTotalMs: 0, mutations: 0, clicks: 0, scrolls: 0, droppedEvents: 0 };
  var slowEventGroups = Object.create(null);
  var slowEventGroupOrder = [];
  var previousSession = null;
  try { previousSession = JSON.parse(sessionStorage.getItem('bbpd-last-report') || 'null'); } catch (_) {}
  var lastScrollAt = 0;
  var lastClickAt = 0;
  var panel = null;
  var sendInFlight = false;
  var lastSentSessionId = '';

  function now() { return Math.round((window.performance && performance.now) ? performance.now() : Date.now()); }
  function iso() { return new Date().toISOString(); }
  function id() { return 'pd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function scrub(value) {
    var s = String(value == null ? '' : value);
    s = s.replace(/https?:\/\/[^\s"'<>]+/gi, function (url) {
      try { var u = new URL(url); return u.origin + u.pathname; } catch (_) { return '[url]'; }
    });
    s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
    s = s.replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[number]');
    s = s.replace(/\b(?:Bearer|token|password|passwd|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, '[credential]');
    s = s.replace(/[?&](?:token|key|auth|password|secret|code)=[^&#\s]*/gi, '');
    return s.slice(0, 360);
  }
  function pageName() {
    var el = document.getElementById('ptitle');
    var title = el ? scrub(el.textContent || '').slice(0, 60) : '';
    if (/مشتری|پرونده/.test(title)) return 'مشتریان';
    if (/بیمه.?نامه|بیمه نامه/.test(title)) return 'بیمه نامه ها';
    if (/اقساط/.test(title)) return 'اقساط';
    if (/تنظیمات/.test(title)) return 'تنظیمات';
    if (/داشبورد|مرکز فرماندهی|خانه/.test(title)) return 'داشبورد';
    if (/گزارش/.test(title)) return 'گزارش ها';
    var route = String(location.hash || '').match(/^#\/([a-z0-9_-]+)/i);
    var labels = {
      dashboard: 'داشبورد', customers: 'مشتریان', reminders: 'یادآوری‌ها',
      installments: 'اقساط', claims: 'خسارت', tools: 'ابزار و گزارش',
      campaigns: 'کمپین‌ها', docs: 'مدارک لازم', types: 'انواع بیمه',
      settings: 'تنظیمات'
    };
    return route && labels[route[1]] || title || 'نامشخص';
  }
  // Capture only structural DOM labels: tag names and CSS classes, never text,
  // form values, record identifiers or HTML attributes supplied by customer data.
  function domRootLabel(node) {
    var app = document.getElementById('app');
    var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
    if (!el) return '';
    var root = el;
    while (root.parentElement && root.parentElement !== app && root !== app) root = root.parentElement;
    if (root === app) return 'app';
    if (root.parentElement !== app) return 'container';
    var tag = String(root.tagName || 'div').toLowerCase();
    var classes = root.classList ? Array.prototype.filter.call(root.classList, function (name) {
      return /^[a-z][a-z0-9_-]{0,36}$/i.test(name) && !/[0-9]{4,}/.test(name);
    }).slice(0, 3) : [];
    return tag + (classes.length ? '.' + classes.join('.') : '');
  }
  function domScrollRegion(target) {
    if (target === document || target === document.documentElement || target === document.body) return 'document';
    if (target && target.id === 'app') return 'app';
    return domRootLabel(target) || 'container';
  }
  function push(target, item) {
    target.push(item);
    if (target.length > (target === passive ? MAX_PASSIVE : MAX_EVENTS)) { target.shift(); if (target !== passive) counts.droppedEvents++; }
  }
  function record(type, detail, isPassive) {
    var item = {
      t: now(),
      at: iso(),
      type: type,
      page: pageName(),
      detail: detail || {}
    };
    push(isPassive ? passive : events, item);
    if (active) updatePanelSoon();
  }
  var panelRefreshTimer = 0;
  function updatePanelSoon() {
    if (panelRefreshTimer) return;
    // The diagnostic panel is deliberately throttled: event bursts must not cause
    // a full summary/filter/sort/DOM rewrite on every animation frame.
    panelRefreshTimer = window.setTimeout(function () {
      panelRefreshTimer = 0;
      refreshPanel();
    }, 750);
  }
  function targetInfo(target) {
    if (!target || !target.tagName) return {};
    var info = { tag: String(target.tagName).toLowerCase() };
    ['data-a', 'data-x', 'data-p', 'data-tab', 'data-section'].forEach(function (name) {
      var v = target.getAttribute && target.getAttribute(name);
      if (v) info[name] = scrub(v).slice(0, 50);
    });
    if (target.type) info.inputType = String(target.type).slice(0, 20);
    return info;
  }
  function safeError(error) {
    if (!error) return 'Unknown error';
    var msg = error.message || error.reason || error;
    var clean = scrub(msg);
    if (/^(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError)(?::|\b)/i.test(clean) || /^(?:Cannot |Failed to fetch|NetworkError|Load failed|Script error|ResizeObserver loop|QuotaExceededError|SecurityError|AbortError)/i.test(clean)) return clean;
    return '[متن خطا برای حفظ حریم خصوصی حذف شد]';
  }
  function safeResourceName(value) {
    try {
      var u = new URL(String(value));
      var parts = u.pathname.split('/').map(function (part) {
        if (/\.(?:js|css|svg|woff2?|json|html|png|jpe?g|webp)$/i.test(part)) return scrub(part).slice(0, 60);
        if (part.length > 18 || /^[a-f0-9-]{16,}$/i.test(part) || /^\d{5,}$/.test(part)) return '[id]';
        return scrub(part).slice(0, 60);
      });
      return (u.origin + parts.join('/')).slice(0, 150);
    } catch (_) { return '[resource]'; }
  }
  function safeAttributionSource(value) {
    if (!value) return 'inline';
    try {
      var u = new URL(String(value));
      var file = u.pathname.split('/').filter(Boolean).pop() || 'inline';
      file = scrub(file).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 70) || 'script';
      return ((u.hostname || 'other') + ':' + file).slice(0, 120);
    } catch (_) { return 'other'; }
  }
  function safeAttributionToken(value) {
    return scrub(value).replace(/[^A-Za-z0-9_.#>|:@ -]/g, '').slice(0, 100) || 'anonymous';
  }
  function safeStack(error) {
    try {
      if (!error || !error.stack) return null;
      var frames = String(error.stack).split('\n').slice(1, 10).join('\n');
      var stack = scrub(frames).replace(/https?:\/\/[^\s\"'<>]+/gi, function (url) { return safeResourceName(url); });
      return stack.slice(0, 900);
    } catch (_) { return null; }
  }
  function safeRenderCaller(stack) {
    if (!stack) return '';
    try {
      // Skip Error and the render wrapper; retain the caller frames.
      return String(stack).split('\n').slice(2, 5).map(function (line) {
        var location = line.match(/:([0-9]+):[0-9]+\)?\s*$/);
        if (!location) return '';
        var fn = line.match(/\bat\s+([^ (]+)/);
        var name = (fn ? fn[1] : 'anonymous').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 42);
        return (name || 'anonymous') + '@L' + location[1];
      }).filter(Boolean).join('>');
    } catch (_) { return ''; }
  }
  function currentMetrics() {
    var nav = performance && performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
    var mem = performance && performance.memory ? {
      usedJSHeapSize: performance.memory.usedJSHeapSize || null,
      totalJSHeapSize: performance.memory.totalJSHeapSize || null,
      jsHeapSizeLimit: performance.memory.jsHeapSizeLimit || null
    } : null;
    return {
      domNodes: document.getElementsByTagName('*').length,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 },
      orientation: window.innerWidth > window.innerHeight ? 'landscape' : 'portrait',
      online: navigator.onLine,
      visibility: document.visibilityState,
      deviceMemoryGB: navigator.deviceMemory || null,
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      memory: mem,
      navigation: nav ? {
        domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd || 0),
        loadMs: Math.round(nav.loadEventEnd || 0),
        transferSize: nav.transferSize || null
      } : null
    };
  }
  function startFrameProbe() {
    lastFrame = 0;
    function tick(ts) {
      if (!active) return;
      if (lastFrame) {
        var delta = ts - lastFrame;
        if (delta > 50) {
          counts.slowFrames++;
          if (delta > 100) counts.verySlowFrames++;
          record('frame-stall', { intervalMs: Math.round(delta), severity: delta > 100 ? 'high' : 'medium' }, false);
        }
      }
      lastFrame = ts;
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
  }
  function stopObservers() {
    if (observer) { try { observer.disconnect(); } catch (_) {} observer = null; }
    if (longFrameObserver) { try { longFrameObserver.disconnect(); } catch (_) {} longFrameObserver = null; }
    if (resourceObserver) { try { resourceObserver.disconnect(); } catch (_) {} resourceObserver = null; }
    if (mutationObserver) { try { mutationObserver.disconnect(); } catch (_) {} mutationObserver = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }
  function startObservers() {
    if (window.PerformanceObserver) {
      try {
        observer = new PerformanceObserver(function (list) {
          list.getEntries().forEach(function (entry) {
            if (entry.entryType === 'longtask') {
              counts.longTasks++;
              record('long-task', { durationMs: Math.round(entry.duration), startMs: Math.round(entry.startTime) }, false);
            } else if (entry.entryType === 'event' && entry.duration > 80) {
              // Event Timing can emit many entries for one wheel/scroll gesture. Group
              // them by InteractionId, or by event type and one-second bucket when the
              // browser does not expose an InteractionId, retaining the slowest sample.
              var eventName = scrub(entry.name).slice(0, 24);
              var interactionId = entry.interactionId || null;
              var groupKey = eventName + ':' + (interactionId ? 'i' + interactionId : 't' + Math.floor(entry.startTime / 1000));
              var grouped = slowEventGroups[groupKey];
              var duration = Math.round(entry.duration);
              if (grouped) {
                grouped.detail.samples++;
                grouped.detail.maxDurationMs = Math.max(grouped.detail.maxDurationMs || 0, duration);
                if (duration > grouped.detail.durationMs) grouped.detail.durationMs = duration;
              } else {
                record('slow-interaction', { name: eventName, durationMs: duration, maxDurationMs: duration, samples: 1, interactionId: interactionId }, false);
                grouped = events[events.length - 1];
                slowEventGroups[groupKey] = grouped;
                slowEventGroupOrder.push(groupKey);
                if (slowEventGroupOrder.length > 900) delete slowEventGroups[slowEventGroupOrder.shift()];
              }
            } else if (entry.entryType === 'layout-shift' && !entry.hadRecentInput && entry.value > 0.08) {
              record('layout-shift', { value: Number(entry.value.toFixed(4)) }, false);
            }
          });
        });
        try { observer.observe({ entryTypes: ['longtask', 'event', 'layout-shift'] }); }
        catch (_) { observer.observe({ entryTypes: ['longtask'] }); }
      } catch (_) { observer = null; }
      try {
        resourceObserver = new PerformanceObserver(function (list) {
          list.getEntries().slice(-80).forEach(function (entry) {
            var name = '';
            try { name = safeResourceName(entry.name); } catch (_) { name = '[resource]'; }
            record('resource-timing', {
              resource: scrub(name).slice(0, 120),
              durationMs: Math.round(entry.duration),
              transferBytes: entry.transferSize || null,
              kind: entry.initiatorType || 'unknown',
              responseStatus: entry.responseStatus || null
            }, false);
          });
        });
        resourceObserver.observe({ type: 'resource', buffered: false });
      } catch (_) { resourceObserver = null; }
      try {
        var supportedTypes = PerformanceObserver.supportedEntryTypes || [];
        if (supportedTypes.indexOf('long-animation-frame') >= 0) {
          longFrameObserver = new PerformanceObserver(function (list) {
            list.getEntries().forEach(function (entry) {
              counts.longAnimationFrames++;
              var scripts = [];
              try { scripts = Array.prototype.slice.call(entry.scripts || []); } catch (_) { scripts = []; }
              record('long-animation-frame', {
                durationMs: Math.round(entry.duration || 0),
                blockingDurationMs: Math.round(entry.blockingDuration || 0),
                renderStartMs: Math.round(entry.renderStart || 0),
                styleAndLayoutStartMs: Math.round(entry.styleAndLayoutStart || 0),
                styleDurationMs: Math.round(entry.styleDuration || 0),
                layoutDurationMs: Math.round(entry.layoutDuration || 0),
                scriptCount: scripts.length
              }, false);
              scripts.sort(function (a, b) { return (+b.duration || 0) - (+a.duration || 0); }).slice(0, 2).forEach(function (script) {
                var invokerType = ['event-listener','resolve-promise','reject-promise','classic-script','module-script'].indexOf(String(script.invokerType || '')) >= 0 ? String(script.invokerType) : 'unknown';
                var windowAttribution = ['self','same-origin-descendant','cross-origin-descendant'].indexOf(String(script.windowAttribution || '')) >= 0 ? String(script.windowAttribution) : 'unknown';
                record('long-frame-script', {
                  frameDurationMs: Math.round(entry.duration || 0),
                  scriptDurationMs: Math.round(script.duration || 0),
                  executionStartMs: Math.round(script.executionStart || 0),
                  forcedStyleAndLayoutDurationMs: Math.round(script.forcedStyleAndLayoutDuration || 0),
                  forcedStyleDurationMs: Math.round(script.forcedStyleDuration || 0),
                  forcedLayoutDurationMs: Math.round(script.forcedLayoutDuration || 0),
                  pauseDurationMs: Math.round(script.pauseDuration || 0),
                  scriptCharPosition: Math.max(0, Math.round(script.sourceCharPosition || 0)),
                  source: safeAttributionSource(script.sourceURL),
                  function: safeAttributionToken(script.sourceFunctionName || ''),
                  invoker: safeAttributionToken(script.invoker || ''),
                  invokerType: invokerType,
                  windowAttribution: windowAttribution
                }, false);
              });
            });
          });
          longFrameObserver.observe({ type: 'long-animation-frame', buffered: false });
          record('long-frame-support', { supported: true }, false);
        } else {
          record('long-frame-support', { supported: false }, false);
        }
      } catch (_) {
        longFrameObserver = null;
        record('long-frame-support', { supported: false }, false);
      }
    }
    var app = document.getElementById('app');
    if (app && window.MutationObserver) {
      try {
        mutationObserver = new MutationObserver(function (list) {
          // Ignore mutations produced by this diagnostics panel itself. The panel
          // lives inside #app, so observing it without this filter polluted the
          // report with its own periodic metric refreshes.
          function isPanelNode(node) {
            if (!node) return false;
            var element = node.nodeType === 1 ? node : node.parentElement;
            return !!(element && (element.id === 'bbpd-panel' || (element.closest && element.closest('#bbpd-panel'))));
          }
          var relevant = list.filter(function (m) {
            var target = m.target && m.target.nodeType === 1 ? m.target : (m.target && m.target.parentElement);
            if (target && (target.id === 'bbpd-panel' || (target.closest && target.closest('#bbpd-panel')))) return false;
            var changed = [];
            if (m.addedNodes) Array.prototype.forEach.call(m.addedNodes, function (node) { changed.push(node); });
            if (m.removedNodes) Array.prototype.forEach.call(m.removedNodes, function (node) { changed.push(node); });
            return !changed.length || !changed.every(isPanelNode);
          });
          if (!relevant.length) return;
          var added = 0, removed = 0, roots = [];
          function addRoot(node) {
            var label = domRootLabel(node);
            if (label && roots.indexOf(label) < 0 && roots.length < 6) roots.push(label);
          }
          relevant.forEach(function (m) {
            added += m.addedNodes ? m.addedNodes.length : 0;
            removed += m.removedNodes ? m.removedNodes.length : 0;
            var changed = [];
            if (m.addedNodes) Array.prototype.forEach.call(m.addedNodes, function (node) { changed.push(node); });
            if (m.removedNodes) Array.prototype.forEach.call(m.removedNodes, function (node) { changed.push(node); });
            if (changed.length) changed.forEach(addRoot); else addRoot(m.target);
          });
          counts.mutations += relevant.length;
          record('dom-batch', { mutationRecords: relevant.length, addedNodes: added, removedNodes: removed, roots: roots.join('|') }, false);
        });
        mutationObserver.observe(app, { childList: true, subtree: true });
      } catch (_) { mutationObserver = null; }
    }
    startFrameProbe();
  }
  // Probe customer-specific operations and render phases only while a user explicitly
  // records diagnostics. All wrappers are removed when recording stops.
  var operationProbeStop = null;
  var operationProbeNames = ['pCustomers', 'custResults', 'refreshCust', 'filtered', 'drawDrawer', 'xafter', 'applyCurrencyLabels', 'refreshMoneyWords', 'bbApplyDashboardLayout', 'bbBindOrderEditors', 'fab', 'bbTrafficCentralStart', 'decorateMoney', 'page:dashboard', 'page:tools', 'page:customers', 'page:reminders', 'page:campaigns', 'page:installments', 'page:claims', 'page:docs', 'page:types', 'page:settings', 'navs', 'bbInvalidateRenderCaches'];
  function recordOperation(name, durationMs) {
    if (!active || operationProbeNames.indexOf(name) < 0) return;
    var duration = Math.max(0, Number(durationMs) || 0);
    counts.renders++;
    record(duration > 50 ? 'slow-render' : 'render', {
      durationMs: Math.round(duration),
      page: pageName(),
      caller: 'operation:' + name
    }, false);
  }
  function stopOperationProbes() {
    if (typeof operationProbeStop === 'function') {
      try { operationProbeStop(); } catch (_) {}
    }
    operationProbeStop = null;
    [window.__BBPerfOperations, window.__BBPerfMoneyOperations].forEach(function (bridge) {
      if (bridge && typeof bridge.stop === 'function') bridge.stop();
    });
  }
  function startOperationProbes() {
    stopOperationProbes();
    var bridges = [window.__BBPerfOperations, window.__BBPerfMoneyOperations];
    var restorers = [];
    bridges.forEach(function (bridge) {
      if (!bridge || typeof bridge.start !== 'function') return;
      try {
        var restore = bridge.start(recordOperation);
        if (typeof restore === 'function') restorers.push(restore);
      } catch (_) {}
    });
    if (!restorers.length) return false;
    operationProbeStop = function () {
      for (var i = restorers.length - 1; i >= 0; i--) {
        try { restorers[i](); } catch (_) {}
      }
    };
    return true;
  }
  function start() {
    if (active) return;
    active = true;
    startedAt = Date.now();
    sessionId = id();
    lastSentSessionId = '';
    counts = { errors: 0, unhandled: 0, longTasks: 0, slowFrames: 0, verySlowFrames: 0, renders: 0, renderTotalMs: 0, mutations: 0, clicks: 0, scrolls: 0, droppedEvents: 0 };
    slowEventGroups = Object.create(null);
    slowEventGroupOrder = [];
    events = passive.slice(-MAX_PASSIVE);
    startOperationProbes();
    record('session-start', { sessionId: sessionId, durationLimitMs: SESSION_MS }, false);
    record('environment', currentMetrics(), false);
    startObservers();
    stopTimer = window.setTimeout(stop, SESSION_MS);
    refreshPanel();
  }
  function stop() {
    if (!active) return;
    record('session-stop', { sessionId: sessionId, elapsedMs: Date.now() - startedAt }, false);
    active = false;
    stopOperationProbes();
    window.clearTimeout(stopTimer);
    stopTimer = 0;
    if (panelRefreshTimer) window.clearTimeout(panelRefreshTimer);
    panelRefreshTimer = 0;
    stopObservers();
    refreshPanel();
  }
  function summary() {
    var ofType = function (type) { return events.filter(function (e) { return e.type === type; }); };
    var sorted = ofType('frame-stall').map(function (e) { return e.detail.intervalMs || 0; }).sort(function (a,b) { return a-b; });
    var p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .95))] : 0;
    var allRenderEvents = ofType('render').concat(ofType('slow-render'));
    var operationEvents = allRenderEvents.filter(function (item) {
      return !!(item.detail && typeof item.detail.caller === 'string' && item.detail.caller.indexOf('operation:') === 0);
    });
    var renderEvents = allRenderEvents.filter(function (item) {
      return !(item.detail && typeof item.detail.caller === 'string' && item.detail.caller.indexOf('operation:') === 0);
    });
    var callerCounts = {};
    renderEvents.forEach(function (item) {
      var caller = item.detail && item.detail.caller;
      if (caller) caller.split('>').forEach(function (frame) { callerCounts[frame] = (callerCounts[frame] || 0) + 1; });
    });
    var topRenderCallers = Object.keys(callerCounts).map(function (key) { return { caller: key, calls: callerCounts[key] }; })
      .sort(function (a, b) { return b.calls - a.calls; }).slice(0, 6);
    var operationCounts = {};
    operationEvents.forEach(function (item) {
      var operation = String(item.detail.caller || '').slice('operation:'.length);
      if (operation) operationCounts[operation] = (operationCounts[operation] || 0) + 1;
    });
    var topOperations = Object.keys(operationCounts).map(function (operation) {
      return { operation: operation, calls: operationCounts[operation] };
    }).sort(function (a, b) { return b.calls - a.calls; }).slice(0, 5);
    var slowOperations = operationEvents.filter(function (item) { return (+item.detail.durationMs || 0) > 50; }).length;
    var slowInteractionEvents = ofType('slow-interaction');
    var longFrameEvents = ofType('long-animation-frame');
    var longFrameScriptEvents = ofType('long-frame-script');
    var longFrameScriptGroups = Object.create(null);
    longFrameScriptEvents.forEach(function (item) {
      var d = item.detail || {};
      var key = [d.source || '', d.function || '', d.invokerType || ''].join('|');
      var group = longFrameScriptGroups[key] || (longFrameScriptGroups[key] = { source: d.source || 'unknown', function: d.function || 'anonymous', invokerType: d.invokerType || 'unknown', calls: 0, totalDurationMs: 0, maxDurationMs: 0, forcedStyleAndLayoutMs: 0 });
      var duration = +d.scriptDurationMs || 0;
      group.calls++;
      group.totalDurationMs += duration;
      group.maxDurationMs = Math.max(group.maxDurationMs, duration);
      group.forcedStyleAndLayoutMs += +d.forcedStyleAndLayoutDurationMs || 0;
    });
    var topLongFrameScripts = Object.keys(longFrameScriptGroups).map(function (key) { return longFrameScriptGroups[key]; })
      .sort(function (a, b) { return b.totalDurationMs - a.totalDurationMs; }).slice(0, 5);
    return {
      errors: ofType('javascript-error').length + ofType('app-reported-error').length,
      unhandledRejections: ofType('unhandled-rejection').length,
      longTasks: ofType('long-task').length,
      longAnimationFrames: longFrameEvents.length,
      longFrameScripts: longFrameScriptEvents.length,
      longFrameBlockingDurationMs: Math.round(longFrameEvents.reduce(function (sum, e) { return sum + (+e.detail.blockingDurationMs || 0); }, 0)),
      longFrameStyleDurationMs: Math.round(longFrameEvents.reduce(function (sum, e) { return sum + (+e.detail.styleDurationMs || 0); }, 0)),
      longFrameLayoutDurationMs: Math.round(longFrameEvents.reduce(function (sum, e) { return sum + (+e.detail.layoutDurationMs || 0); }, 0)),
      topLongFrameScripts: topLongFrameScripts,
      frameStallsOver50ms: sorted.length,
      frameStallsOver100ms: sorted.filter(function (n) { return n > 100; }).length,
      renderCalls: renderEvents.length,
      renderTotalMs: Math.round(renderEvents.reduce(function (sum, e) { return sum + (+e.detail.durationMs || 0); }, 0)),
      slowRenders: renderEvents.filter(function (e) { return e.type === 'slow-render'; }).length,
      topRenderCallers: topRenderCallers,
      operationCalls: operationEvents.length,
      slowOperations: slowOperations,
      topOperations: topOperations,
      slowInteractionGroups: slowInteractionEvents.length,
      slowInteractionSamples: slowInteractionEvents.reduce(function (sum, item) { return sum + (+item.detail.samples || 1); }, 0),
      resourceErrors: ofType('resource-error').length,
      layoutShifts: ofType('layout-shift').length,
      domMutationRecords: events.filter(function (e) { return e.type === 'dom-batch'; }).reduce(function (sum, e) { return sum + (+e.detail.mutationRecords || 0); }, 0),
      clicks: ofType('ui-click').length,
      scrolls: ofType('scroll').length,
      droppedEvents: counts.droppedEvents,
      frameStallP95Ms: p95
    };
  }
  function diagnosis(existingSummary) {
    var m = existingSummary || summary(), out = [];
    if (m.errors) out.push({ level: 'critical', title: 'خطای اجرایی JavaScript', evidence: m.errors + ' رخداد خطا؛ متن و محل خطا در جدول رویدادها ثبت شده است.' });
    if (m.unhandledRejections) out.push({ level: 'critical', title: 'خطای Promise بدون مدیریت', evidence: m.unhandledRejections + ' رد شدن Promise ثبت شده است.' });
    if (m.longTasks || m.frameStallsOver100ms) out.push({ level: 'warning', title: 'احتمال اشغال شدن رشته اصلی مرورگر', evidence: m.longTasks + ' کار طولانی و ' + m.frameStallsOver100ms + ' مکث فریم بالای ۱۰۰ میلی‌ثانیه.' });
    if (m.slowRenders) out.push({ level: 'warning', title: 'رندر سنگین رابط کاربری', evidence: m.slowRenders + ' رندر اصلی بیش از ۵۰ میلی‌ثانیه طول کشیده است.' });
    if (m.longAnimationFrames) {
      var topFrameScript = (m.topLongFrameScripts || [])[0];
      var frameEvidence = m.longAnimationFrames + ' فریم طولانی ثبت شد؛ زمان style/layout برابر ' + (m.longFrameStyleDurationMs || 0) + '/' + (m.longFrameLayoutDurationMs || 0) + ' میلی‌ثانیه است.';
      if (topFrameScript) frameEvidence += ' سهم پرتکرارتر: ' + topFrameScript.source + ' • ' + topFrameScript.function + ' (' + topFrameScript.totalDurationMs + ' ms).';
      out.push({ level: 'info', title: 'منشأ فریم‌های طولانی', evidence: frameEvidence });
    }
    if (m.slowOperations) {
      var operationNames = (m.topOperations || []).slice(0, 3).map(function (item) { return item.operation + ' (' + item.calls + ')'; }).join('، ');
      out.push({ level: 'warning', title: 'عملیات سنگین رابط کاربری', evidence: m.slowOperations + ' اجرای تابع رابط بیش از ۵۰ میلی‌ثانیه طول کشیده است.' + (operationNames ? ' توابع پرتکرار: ' + operationNames + '.' : '') });
    }
    if (m.resourceErrors) out.push({ level: 'warning', title: 'خطا در بارگذاری منبع یا فایل', evidence: m.resourceErrors + ' خطای بارگذاری منبع ثبت شده است.' });
    if (m.layoutShifts) out.push({ level: 'info', title: 'پرش یا جابه‌جایی چیدمان', evidence: m.layoutShifts + ' تغییر چیدمان بدون ورودی اخیر کاربر ثبت شده است.' });
    if (!out.length) out.push({ level: 'info', title: active ? 'هنوز نشانه قطعی از خطا ثبت نشده' : 'برای تحلیل، ثبت را آغاز کنید', evidence: 'نبود خطای ثبت‌شده به معنی نبود مشکل نیست؛ سناریوی بروز مشکل را هنگام ثبت تکرار کنید.' });
    return out;
  }
  function report() {
    var sum = summary();
    var result = {
      schemaVersion: 2,
      tool: { name: 'BimehBan Performance Diagnostics', version: VERSION },
      session: { id: sessionId || id(), active: active, startedAt: startedAt ? new Date(startedAt).toISOString() : null, durationMs: startedAt ? Date.now() - startedAt : 0 },
      app: { name: 'BimehBan Pro', release: 'r18' },
      environment: {
        userAgent: scrub(navigator.userAgent).slice(0, 220),
        platform: scrub(navigator.platform || 'unknown').slice(0, 60),
        language: navigator.language || null
      },
      metrics: currentMetrics(),
      summary: sum,
      diagnosis: diagnosis(sum),
      events: events.slice(),
      passiveEventsBeforeSession: passive.slice(),
      previousSession: previousSession ? { session: previousSession.session || null, summary: previousSession.summary || null, events: (previousSession.events || []).slice(-500) } : null,
      privacy: {
        fieldValuesCaptured: false,
        customerOrPolicyDataCaptured: false,
        credentialsCaptured: false,
        automaticUpload: false
      },
      upload: { status: 'not-configured-secure-endpoint' }
    };
    return result;
  }
  function uploadSafeReport() {
    var raw = report();
    function pageCategory(value) {
      var s = String(value || '');
      if (/تنظیمات/.test(s)) return 'settings';
      if (/داشبورد|مرکز فرماندهی/.test(s)) return 'dashboard';
      if (/مشتری|پرونده/.test(s)) return 'customer-area';
      if (/بیمه.?نامه/.test(s)) return 'policies';
      if (/گزارش/.test(s)) return 'reports';
      return 'other';
    }
    function browserFamily(ua) {
      if (/Edg\//.test(ua)) return 'Edge';
      if (/Firefox\//.test(ua)) return 'Firefox';
      if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) return 'Chrome';
      if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari';
      return 'Other';
    }
    function osFamily(ua) {
      if (/Android/i.test(ua)) return 'Android';
      if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
      if (/Windows/i.test(ua)) return 'Windows';
      if (/Mac OS/i.test(ua)) return 'macOS';
      if (/Linux/i.test(ua)) return 'Linux';
      return 'Other';
    }
    var numeric = ['durationMs','maxDurationMs','samples','startMs','intervalMs','value','mutationRecords','addedNodes','removedNodes','transferBytes','responseStatus','scrollY','viewportHeight','width','height','line','column','interactionId','blockingDurationMs','renderStartMs','styleAndLayoutStartMs','styleDurationMs','layoutDurationMs','scriptCount','frameDurationMs','scriptDurationMs','executionStartMs','forcedStyleAndLayoutDurationMs','forcedStyleDurationMs','forcedLayoutDurationMs','pauseDurationMs','scriptCharPosition'];
    var enums = {
      invokerType:['event-listener','resolve-promise','reject-promise','classic-script','module-script','unknown'],
      windowAttribution:['self','same-origin-descendant','cross-origin-descendant','unknown'],
      severity:['high','medium','low'],
      tag:['button','a','input','textarea','select','div','span','form','section','nav','li','svg','path'],
      kind:['script','css','img','link','xmlhttprequest','fetch','font','other','unknown'],
      state:['visible','hidden','prerender','unloaded'],
      target:['document','app','container'],
      orientation:['portrait','landscape'],
      inputType:['text','search','email','tel','number','password','checkbox','radio','date','select-one','unknown'],
      format:['json'],
      key:['Enter','Escape','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace','Delete'],
      name:['click','keydown','pointerdown','pointerup','pointermove','pointerrawupdate','touchstart','touchend','touchmove','wheel','mousewheel','mousemove','scroll','input','change','submit','compositionstart','compositionend']
    };
    // A navigation/reload ends the active page instance. pagehide stores that completed
    // recording in sessionStorage; prefer it when this page has no new recording.
    var recovered = raw.previousSession && raw.previousSession.session ? raw.previousSession : null;
    var useRecovered = !!(recovered && recovered.session && recovered.session.startedAt &&
      (!raw.session.startedAt || !(raw.events || []).length));
    var sourceEvents = useRecovered ? (recovered.events || []) : (raw.events || []);
    var sourceSession = useRecovered ? recovered.session : raw.session;
    var sourceSummary = useRecovered && recovered.summary ? recovered.summary : raw.summary;
    var eventsSafe = sourceEvents.slice(-1800).map(function (e) {
      var detail = {};
      Object.keys(e.detail || {}).forEach(function (key) {
        var value = e.detail[key];
        if (numeric.indexOf(key) >= 0 && typeof value === 'number' && isFinite(value)) detail[key] = Math.max(0, Math.min(10000000, value));
        else if (['ctrl','alt','shift','valueCaptured','supported'].indexOf(key) >= 0 && typeof value === 'boolean') detail[key] = value;
        else if (enums[key] && enums[key].indexOf(value) >= 0) detail[key] = value;
        else if (['caller','roots','region','source','function','invoker','phase'].indexOf(key) >= 0 && typeof value === 'string' && /^[A-Za-z0-9_.#>|:@ -]{1,220}$/.test(value)) detail[key] = value.slice(0, 220);
      });
      return { t: e.t, at: e.at, type: e.type, page: pageCategory(e.page), detail: detail };
    });
    function priority(event) {
      var type = String(event && event.type || '');
      if (['session-start','session-stop','environment','diagnostics-ready'].indexOf(type) >= 0) return 120;
      if (['javascript-error','app-reported-error','unhandled-rejection','resource-error','render-threw'].indexOf(type) >= 0) return 110;
      if (['long-animation-frame','long-frame-script','slow-render','slow-interaction','long-task'].indexOf(type) >= 0) return 100;
      if (type === 'sync-phase') return 80;
      if (['frame-stall','scroll','layout-shift'].indexOf(type) >= 0) return 90;
      if (['dom-batch','resource-timing','render','orientation-change','viewport-resize','visibility','network-online','network-offline'].indexOf(type) >= 0) return 60;
      return 10;
    }
    var payload = {
      schemaVersion: 2,
      tool: { name: 'BimehBan Performance Diagnostics', version: raw.tool && typeof raw.tool.version === 'string' ? raw.tool.version : VERSION },
      session: { id: sourceSession.id, active: false, startedAt: sourceSession.startedAt, durationMs: sourceSession.durationMs },
      environment: {
        userAgent: browserFamily(navigator.userAgent || ''),
        platform: osFamily(navigator.userAgent || '')
      },
      metrics: raw.metrics,
      summary: sourceSummary,
      events: eventsSafe
    };
    // The receiver rejects JSON bodies above 300 KB. Keep a margin so the
    // diagnostics upload stays below that server guard even on event-heavy phones.
    // Rank useful evidence first, but restore chronological order in the final report.
    if (JSON.stringify(payload).length > MAX_UPLOAD_CHARS) {
      var groupsByType = Object.create(null);
      eventsSafe.forEach(function (event, index) {
        var type = String(event && event.type || 'unknown');
        if (!groupsByType[type]) groupsByType[type] = [];
        groupsByType[type].push({ event: event, index: index, priority: priority(event) });
      });
      var groups = Object.keys(groupsByType).map(function (type) {
        return { type: type, priority: priority(groupsByType[type][0].event), entries: groupsByType[type].slice().reverse(), cursor: 0 };
      });
      groups.sort(function (a, b) {
        return b.priority - a.priority || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0);
      });
      // Round-robin within event types: a frequent error stream must not crowd
      // out the only long-frame or scroll samples that explain the slowdown.
      var ranked = [];
      var hasMore = true;
      while (hasMore) {
        hasMore = false;
        groups.forEach(function (group) {
          var entry = group.entries[group.cursor];
          if (entry) {
            ranked.push(entry);
            group.cursor++;
            hasMore = true;
          }
        });
      }
      var limit = Math.min(1200, ranked.length);
      while (true) {
        var selected = ranked.slice(0, limit).sort(function (a, b) {
          return a.index - b.index;
        }).map(function (item) { return item.event; });
        var summaryCopy = Object.assign({}, sourceSummary || {});
        summaryCopy.droppedEvents = (Number(summaryCopy.droppedEvents) || 0) + eventsSafe.length - selected.length;
        var candidate = Object.assign({}, payload, { summary: summaryCopy, events: selected });
        if (JSON.stringify(candidate).length <= MAX_UPLOAD_CHARS || limit === 0) {
          payload = candidate;
          break;
        }
        limit = Math.max(0, Math.floor(limit * 0.75));
      }
    }
    return payload;
  }
  function sendReport() {
    if (active) {
      setUploadStatus('ابتدا ثبت را متوقف کنید و سپس گزارش را ارسال کنید.', 'warning');
      toastMessage('ابتدا ثبت را متوقف کنید و سپس گزارش را ارسال کنید.');
      return;
    }
    if (sendInFlight) {
      setUploadStatus('ارسال همین گزارش در حال انجام است؛ لطفاً دوباره دکمه را نزنید.', 'pending');
      return;
    }

    var safePayload = uploadSafeReport();
    var uploadBody = JSON.stringify(safePayload);
    // All uploaded strings are normalized to ASCII labels/ISO timestamps, so
    // this character count equals the UTF-8 request byte count.
    if (uploadBody.length > MAX_UPLOAD_CHARS) {
      setUploadStatus('حجم گزارش پس از پالایش هنوز از حد امن بیشتر است؛ گزارش ارسال نشد و اطلاعات برنامه تغییری نکرده‌اند.', 'error');
      return;
    }
    var reportSessionId = safePayload && safePayload.session ? String(safePayload.session.id || '') : '';
    var sentKey = reportSessionId ? 'bbpd-sent-report:' + reportSessionId : '';
    var wasSent = !!(reportSessionId && lastSentSessionId === reportSessionId);
    if (sentKey) {
      try { wasSent = wasSent || sessionStorage.getItem(sentKey) === '1'; } catch (_) {}
    }
    if (wasSent) {
      setUploadStatus('این گزارش قبلاً از همین نشست ارسال شده و دوباره ارسال نمی‌شود. شناسه نشست: ' + reportSessionId.slice(0, 12), 'success');
      return;
    }

    if (!window.confirm('گزارش تشخیصیِ پالایش‌شده برای بررسی فنی به سرور خصوصی ارسال شود؟\\n\\nمقادیر فرم‌ها، نام و اطلاعات مشتری، بیمه‌نامه، مبالغ، متن خطا و مسیرهای خصوصی ارسال یا ذخیره نمی‌شوند.')) return;
    var button = panel && panel.querySelector('[data-pd-send]');
    sendInFlight = true;
    if (button) button.disabled = true;
    setUploadStatus('در حال ارسال امن گزارش به سرور…', 'pending');

    fetch('https://bnlpryssgzftxulvjqvq.supabase.co/functions/v1/receive-performance-report', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': 'sb_publishable_c3favvhNH30QYKZByjZL4A_kv4RoWYA'
      },
      body: uploadBody
    }).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok || !data || !data.ok) throw new Error(data && data.error ? data.error : 'ارسال ناموفق بود');
        if (reportSessionId) {
          lastSentSessionId = reportSessionId;
          try { sessionStorage.setItem(sentKey, '1'); } catch (_) {}
        }
        try { sessionStorage.removeItem('bbpd-last-report'); } catch (_) {}
        previousSession = null;
        var reportShortId = String(data.reportId || '').slice(0, 8);
        var receiptPrefix = data.duplicate
          ? 'این نشست قبلاً در سرور دریافت شده بود؛ از ایجاد رکورد تکراری جلوگیری شد.'
          : 'گزارش جدید با موفقیت در سرور دریافت شد.';
        if (data.githubArchived) {
          setUploadStatus(receiptPrefix + ' نسخه در مخزن خصوصی GitHub نیز بایگانی شده است. شناسه: ' + reportShortId, 'success');
          toastMessage('گزارش دریافت و در مخزن خصوصی بایگانی شد.');
        } else if (data.githubStatus === 'not_configured') {
          setUploadStatus(receiptPrefix + ' بایگانی مخزن خصوصی GitHub هنوز پیکربندی نشده است. شناسه: ' + reportShortId, 'warning');
          toastMessage('گزارش در سرور دریافت شد؛ بایگانی GitHub هنوز فعال نیست.');
        } else {
          setUploadStatus(receiptPrefix + ' بایگانی مخزن خصوصی GitHub ناموفق بود. شناسه: ' + reportShortId, 'warning');
          toastMessage('گزارش دریافت شد، اما بایگانی GitHub ناموفق بود.');
        }
      });
    }).catch(function (error) {
      setUploadStatus('سرور دریافت گزارش را تأیید نکرد: ' + String(error && error.message || 'خطای شبکه') + '؛ پس از بررسی اتصال می‌توانید دوباره تلاش کنید.', 'error');
      toastMessage('ارسال گزارش ناموفق بود؛ اتصال اینترنت را بررسی کنید.');
    }).finally(function () {
      sendInFlight = false;
      if (button) button.disabled = false;
    });
  }
  function downloadReport() {
    var blob = new Blob([JSON.stringify(report(), null, 2)], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'bimehban-performance-' + (sessionId || id()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    record('report-exported', { format: 'json' }, true);
  }
  function copyReport() {
    var text = JSON.stringify(report(), null, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toastMessage('گزارش در حافظه موقت کپی شد.'); }).catch(function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toastMessage('گزارش کپی شد.'); }
    catch (_) { toastMessage('کپی خودکار ممکن نشد؛ گزارش را دانلود کنید.'); }
    ta.remove();
  }
  function setUploadStatus(message, state) {
    var status = panel && panel.querySelector('[data-pd-upload-status]');
    if (!status) return;
    status.textContent = message;
    status.setAttribute('data-state', state || 'info');
  }
  function toastMessage(message) {
    if (typeof window.toast === 'function') window.toast(message, { type: 'info', dur: 4500 });
    else setUploadStatus(message, 'info');
  }
  function refreshPanel() {
    if (!panel || !panel.isConnected) return;
    var sum = summary();
    var status = panel.querySelector('[data-pd-status]');
    if (status) status.textContent = active ? 'در حال ثبت • توقف خودکار تا ۳ دقیقه' : 'ثبت غیرفعال';
    var metrics = panel.querySelector('[data-pd-metrics]');
    if (metrics) metrics.innerHTML =
      '<div><b>' + sum.errors + '</b><small>خطاهای JS</small></div>' +
      '<div><b>' + sum.unhandledRejections + '</b><small>خطاهای Promise</small></div>' +
      '<div><b>' + sum.longTasks + '</b><small>کارهای طولانی</small></div>' +
      '<div><b>' + sum.frameStallsOver100ms + '</b><small>مکث بالای ۱۰۰ms</small></div>' +
      '<div><b>' + (sum.renderCalls + sum.operationCalls) + '</b><small>رندر و عملیات UI</small></div>' +
      '<div><b>' + sum.domMutationRecords + '</b><small>تغییرات DOM</small></div>';
    var diagnosisEl = panel.querySelector('[data-pd-diagnosis]');
    if (diagnosisEl) diagnosisEl.innerHTML = diagnosis(sum).slice(0, 4).map(function (item) { return '<div class="bbpd-hint ' + item.level + '"><b>' + item.title + '</b><small>' + item.evidence + '</small></div>'; }).join('');
    var startBtn = panel.querySelector('[data-pd-start]');
    var stopBtn = panel.querySelector('[data-pd-stop]');
    if (startBtn) startBtn.disabled = active;
    if (stopBtn) stopBtn.disabled = !active;
  }
  function mountPanel(container) {
    if (!container || typeof container.appendChild !== 'function') return false;
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'bbpd-panel';
      panel.className = 'card sec';
      panel.innerHTML =
        '<div class="bbpd-head"><div><div class="bbpd-kicker">SYSTEM OBSERVABILITY</div><h3>مرکز پایش و عیب‌یابی</h3><p>ثبت هوشمند خطاها، لگ اسکرول، رندر و رویدادهای رابط کاربری</p><small class="bbpd-version" data-pd-version dir="ltr">نسخه ابزار ' + VERSION + '</small></div><span data-pd-status>ثبت غیرفعال</span></div>' +
        '<div class="bbpd-metrics" data-pd-metrics></div>' +
        '<div class="bbpd-diagnosis"><b>برداشت اولیه از شواهد</b><div data-pd-diagnosis></div></div>' +
        '<div class="bbpd-actions"><button type="button" class="btn btn-p" data-pd-start>شروع ثبت ۳ دقیقه‌ای</button><button type="button" class="btn btn-g" data-pd-stop disabled>توقف ثبت</button><button type="button" class="btn btn-s" data-pd-export>دانلود گزارش JSON</button><button type="button" class="btn btn-g" data-pd-copy>کپی گزارش</button><button type="button" class="btn btn-p" data-pd-send>ارسال امن گزارش</button><button type="button" class="btn btn-g" data-pd-repo>پوشه گزارش‌ها در GitHub</button></div>' +
        '<div class="bbpd-upload-status" data-pd-upload-status data-state="info" role="status" aria-live="polite" aria-atomic="true">وضعیت ارسال: هنوز گزارشی ارسال نشده است.</div>' +
        '<div class="bbpd-note"><b>چه چیزهایی ثبت می‌شود؟</b><span>خطاهای JavaScript و Promise، زمان رندر، مکث فریم‌ها، تعاملات دکمه‌ها، اسکرول، تغییرات DOM، جابه‌جایی صفحه، وضعیت شبکه و زمان بارگذاری منابع.</span><b>حریم خصوصی</b><span>مقدار فیلدها، نام مشتری، شماره تماس، اطلاعات بیمه‌نامه، مبالغ، اسناد و رمزها ثبت نمی‌شوند. هیچ ارسال خودکاری انجام نمی‌شود.</span></div>' +
        '<div class="bbpd-foot">گزارش فقط با فشردن دکمه ارسال و تأیید شما به مخزن خصوصی پایش فرستاده می‌شود. موتور همگام‌سازی Firebase مستقل است و تغییری نمی‌کند.<br>برای گزارش دقیق، هنگام بروز مشکل ثبت را شروع کنید و همان مسیر را دوباره انجام دهید؛ سپس توقف و ارسال امن را بزنید.</div>';
    }
    if (panel.parentNode !== container) container.appendChild(panel);
    refreshPanel();
    return true;
  }
  function addStyles() {
    if (document.getElementById('bbpd-style')) return;
    var style = document.createElement('style');
    style.id = 'bbpd-style';
    style.textContent =
      '#bbpd-panel{margin:18px 0 28px!important;padding:20px!important;border:1px solid rgba(45,212,191,.24)!important;background:linear-gradient(145deg,rgba(45,212,191,.08),var(--sf))!important;border-radius:20px!important;box-shadow:0 12px 30px rgba(0,0,0,.12)!important}' +
      '#bbpd-panel .bbpd-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;flex-wrap:wrap}' +
      '#bbpd-panel .bbpd-kicker{font-size:10px;letter-spacing:1.6px;color:var(--b1);font-weight:900}' +
      '#bbpd-panel .bbpd-version{display:inline-flex;margin-top:3px;padding:2px 8px;border:1px solid var(--ln);border-radius:999px;color:var(--tx2);font-size:.68rem;font-weight:800;direction:ltr;unicode-bidi:isolate}' +
      '#bbpd-panel h3{font-size:1.05rem;font-weight:950;color:var(--tx);margin:5px 0}' +
      '#bbpd-panel p,#bbpd-panel .bbpd-note span,#bbpd-panel .bbpd-foot{font-size:.78rem;line-height:1.9;color:var(--tx2)}' +
      '#bbpd-panel [data-pd-status]{padding:7px 12px;border-radius:999px;background:rgba(45,212,191,.12);color:var(--b1);font-size:.72rem;font-weight:900}' +
      '#bbpd-panel .bbpd-metrics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px;margin:17px 0}' +
      '#bbpd-panel .bbpd-metrics>div{padding:12px 8px;border:1px solid var(--ln);border-radius:13px;background:var(--sf2);text-align:center;min-width:0}' +
      '#bbpd-panel .bbpd-metrics b{display:block;font-size:1.15rem;color:var(--tx);font-variant-numeric:tabular-nums}' +
      '#bbpd-panel .bbpd-metrics small{display:block;margin-top:4px;font-size:.65rem;color:var(--tx2)}' +
      '#bbpd-panel .bbpd-diagnosis{margin:0 0 15px;padding:12px;border:1px solid var(--ln);border-radius:14px;background:var(--sf2)}' +
      '#bbpd-panel .bbpd-diagnosis> b{display:block;font-size:.78rem;color:var(--tx);margin-bottom:8px}' +
      '#bbpd-panel .bbpd-hint{padding:8px 10px;border-radius:10px;margin-top:6px;background:rgba(127,160,190,.08)}' +
      '#bbpd-panel .bbpd-hint b{display:block;font-size:.75rem;color:var(--tx)}' +
      '#bbpd-panel .bbpd-hint small{display:block;font-size:.68rem;line-height:1.8;color:var(--tx2)}' +
      '#bbpd-panel .bbpd-hint.critical{border-right:3px solid #fb7185}#bbpd-panel .bbpd-hint.warning{border-right:3px solid #fbbf24}#bbpd-panel .bbpd-hint.info{border-right:3px solid #38bdf8}' +
      '#bbpd-panel .bbpd-actions{display:flex;gap:8px;flex-wrap:wrap}' +
      '#bbpd-panel .bbpd-actions button{min-height:38px}' +
      '#bbpd-panel .bbpd-actions button:disabled{opacity:.42;cursor:not-allowed}' +
      '#bbpd-panel .bbpd-upload-status{margin-top:11px;padding:11px 13px;border:1px solid var(--ln);border-radius:12px;background:var(--sf2);font-size:.78rem;line-height:1.9;color:var(--tx2);overflow-wrap:anywhere}' +
      '#bbpd-panel .bbpd-upload-status[data-state="success"]{border-color:rgba(45,212,191,.45);color:var(--b1)}' +
      '#bbpd-panel .bbpd-upload-status[data-state="error"]{border-color:rgba(251,113,133,.45);color:#fb7185}' +
      '#bbpd-panel .bbpd-upload-status[data-state="pending"]{border-color:rgba(251,191,36,.4);color:var(--tx)}' +
      '#bbpd-panel .bbpd-note{display:grid;grid-template-columns:120px 1fr;gap:7px 12px;margin-top:16px;padding:13px;border-radius:13px;background:rgba(127,160,190,.07)}' +
      '#bbpd-panel .bbpd-note b{font-size:.75rem;color:var(--tx);align-self:start}' +
      '#bbpd-panel .bbpd-foot{margin-top:12px;padding-top:10px;border-top:1px solid var(--ln)}' +
      '@media(max-width:700px){#bbpd-panel{padding:14px!important;margin:14px 0 22px!important}#bbpd-panel .bbpd-metrics{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}#bbpd-panel .bbpd-note{grid-template-columns:1fr;gap:3px}#bbpd-panel .bbpd-note b:not(:first-child){margin-top:8px}#bbpd-panel .bbpd-actions button{flex:1 1 44%;font-size:.72rem}}';
    document.head.appendChild(style);
  }
  function onClick(e) {
    var target = e.target && e.target.closest ? e.target.closest('[data-pd-start],[data-pd-stop],[data-pd-export],[data-pd-copy],[data-pd-send],[data-pd-repo]') : null;
    if (!target) return;
    if (target.hasAttribute('data-pd-start')) start();
    else if (target.hasAttribute('data-pd-stop')) stop();
    else if (target.hasAttribute('data-pd-export')) downloadReport();
    else if (target.hasAttribute('data-pd-copy')) copyReport();
    else if (target.hasAttribute('data-pd-send')) sendReport();
    else if (target.hasAttribute('data-pd-repo')) window.open('https://github.com/striran/BimehBan-Performance-Logs/tree/main/reports', '_blank', 'noopener');
  }
  function onError(event) {
    if (event && event.target && event.target !== window) {
      var el = event.target, src = el.src || el.href || '';
      record('resource-error', { tag: String(el.tagName || '').toLowerCase(), source: safeResourceName(String(src).split('?')[0]) }, !active);
      return;
    }
    counts.errors++;
    record('javascript-error', {
      message: safeError(event.error || event.message || 'Script error'),
      stack: safeStack(event.error),
      source: safeResourceName((event.filename || '').split('?')[0]),
      line: event.lineno || null,
      column: event.colno || null
    }, !active);
  }
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', function (event) {
    counts.unhandled++;
    record('unhandled-rejection', { message: safeError(event.reason), stack: safeStack(event.reason) }, !active);
  });
  window.addEventListener('online', function () { record('network-online', {}, !active); });
  window.addEventListener('offline', function () { record('network-offline', {}, !active); });
  document.addEventListener('visibilitychange', function () { record('visibility', { state: document.visibilityState }, !active); });
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('button,a,[role="button"],[data-a],[data-x]') : null;
    if (!t) return;
    var stamp = now();
    if (stamp - lastClickAt < 90) return;
    lastClickAt = stamp;
    counts.clicks++;
    record('ui-click', targetInfo(t), !active);
  }, true);
  document.addEventListener('submit', function (e) {
    var t = e.target;
    record('form-submit', { tag: t && t.tagName ? String(t.tagName).toLowerCase() : 'form' }, !active);
  }, true);
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')) record('field-change', { tag: t.tagName.toLowerCase(), inputType: t.type || 'unknown', valueCaptured: false }, !active);
  }, true);
  document.addEventListener('keydown', function (e) {
    if (['Enter','Escape','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace','Delete'].indexOf(e.key) >= 0) {
      record('keyboard-navigation', { key: e.key, ctrl: !!e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey, target: targetInfo(e.target) }, !active);
    }
  }, true);
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')) return;
    record('field-interaction', { tag: t.tagName.toLowerCase(), inputType: t.type || 'unknown', valueCaptured: false }, !active);
  }, true);
  document.addEventListener('scroll', function (e) {
    var stamp = now();
    if (stamp - lastScrollAt < 250) return;
    lastScrollAt = stamp;
    counts.scrolls++;
    var target = e.target === document ? 'document' : (e.target && e.target.id === 'app' ? 'app' : 'container');
    record('scroll', { target: target, region: domScrollRegion(e.target), scrollY: Math.round(window.scrollY || 0), viewportHeight: window.innerHeight }, !active);
  }, { capture: true, passive: true });
  window.addEventListener('orientationchange', function () { record('orientation-change', currentMetrics(), !active); });
  window.addEventListener('resize', function () { record('viewport-resize', { width: window.innerWidth, height: window.innerHeight }, !active); }, { passive: true });

  if (typeof window.__err === 'function' && !window.__err.__bbpdWrapped) {
    var originalAppError = window.__err;
    var wrappedAppError = function (message) {
      record('app-reported-error', { message: safeError(message) }, !active);
      return originalAppError.apply(this, arguments);
    };
    wrappedAppError.__bbpdWrapped = true;
    window.__err = wrappedAppError;
  }

  // Render timing is instrumented at the app's lexical render binding in index.html.
  // Wrapping window.render here would miss that binding and could be overwritten.

  addStyles();
  document.addEventListener('click', onClick, true);
  window.addEventListener('pagehide', function () {
    if (active) stop();
    try { var saved = report(); saved.previousSession = null; sessionStorage.setItem('bbpd-last-report', JSON.stringify(saved)); } catch (_) {}
  });
  record('diagnostics-ready', { version: VERSION }, true);

  window.BBPerfDiag = {
    version: VERSION,
    mount: mountPanel,
    refresh: refreshPanel,
    start: start,
    stop: stop,
    report: report,
    recordRender: function (durationMs, stack) {
      if (!active) return;
      var duration = Math.max(0, Number(durationMs) || 0);
      counts.renders++;
      counts.renderTotalMs += duration;
      var caller = safeRenderCaller(stack);
      record(duration > 50 ? 'slow-render' : 'render', { durationMs: Math.round(duration), page: pageName(), caller: caller || null }, false);
    },
    recordRenderError: function (error) {
      if (active) record('render-threw', { message: safeError(error) }, false);
    },
    recordSyncPhase: function (phase, durationMs) {
      if (!active) return;
      var label = String(phase || '');
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(label)) return;
      var duration = Math.max(0, Number(durationMs) || 0);
      record('sync-phase', { phase: label, durationMs: Math.round(duration * 10) / 10 }, false);
    },
    get active() { return active; },
    get summary() { return summary(); }
  };
})();