'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const appDir = path.resolve(process.env.BB_PERF_APP_DIR || path.join(__dirname, '../docs'));
const port = Number(process.env.BB_PERF_PORT || 4175);
const build = process.env.BB_PERF_BUILD || 'current';
const baseUrl = 'http://127.0.0.1:' + port;

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))].toFixed(2));
}

function summarizeFrames(deltas) {
  const valid = deltas.filter(n => Number.isFinite(n) && n > 0);
  const elapsed = valid.reduce((sum, n) => sum + n, 0);
  return {
    samples: valid.length,
    effectiveFps: elapsed ? Number((valid.length * 1000 / elapsed).toFixed(1)) : null,
    medianFrameMs: percentile(valid, 0.50),
    p95FrameMs: percentile(valid, 0.95),
    p99FrameMs: percentile(valid, 0.99),
    maxFrameMs: valid.length ? Number(Math.max(...valid).toFixed(2)) : null,
    framesOver24ms: valid.filter(n => n > 24).length,
    framesOver33ms: valid.filter(n => n > 33.3).length,
    framesOver50ms: valid.filter(n => n > 50).length
  };
}

async function main() {
  assert.ok(fs.existsSync(path.join(appDir, 'index.html')), 'App HTML not found in ' + appDir);

  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', appDir], {
    stdio: 'ignore'
  });
  let browser;
  const pageErrors = [];

  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        const response = await fetch(baseUrl + '/');
        if (response.ok) { ready = true; break; }
      } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(ready, 'Local app server did not start.');

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: Number(process.env.BB_PERF_DSF || 1),
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const cpuThrottleRate = Number(process.env.BB_PERF_CPU_RATE || 1);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottleRate });

    await page.addInitScript(() => {
      window.__BB_TEST_MODE__ = true;
      window.__bbPerfCurrent = null;
    });
    await page.route('https://api.github.com/**', async route => {
      const url = new URL(route.request().url());
      const payload = url.pathname.endsWith('/actions/artifacts')
        ? { total_count: 1, artifacts: [{ expired: false, size_in_bytes: 4096 }] }
        : { full_name: 'striran/BimehBan-Android', size: 512, updated_at: '2026-12-24T00:00:00Z' };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    page.on('pageerror', error => pageErrors.push(error.message));

    async function openRoute(route, waitSelector) {
      await page.goto(baseUrl + '/#/' + route, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(expected => location.hash === '#/' + expected, route, { timeout: 10000 });
      if (waitSelector) {
        await page.locator(waitSelector).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      }
      await page.waitForTimeout(350);
    }

    async function measure(label, preferredSelector, variantName, variantCss) {
      let styleHandle = null;
      if (variantCss) {
        styleHandle = await page.addStyleTag({ content: variantCss });
        await page.waitForTimeout(160);
      }

      const target = await page.evaluate(preferred => {
        const visible = el => {
          if (!el || !el.getBoundingClientRect) return false;
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 60 && r.bottom > 0 && r.top < innerHeight;
        };
        const scrollable = el => {
          if (!el || !el.clientHeight || el.scrollHeight <= el.clientHeight + 80) return false;
          const overflow = getComputedStyle(el).overflowY;
          return overflow === 'auto' || overflow === 'scroll' ||
            el === document.scrollingElement || el === document.documentElement || el === document.body;
        };
        let el = preferred ? document.querySelector(preferred) : null;
        if (el && !scrollable(el)) {
          return {
            found: true, scrollable: false, preferred: true, kind: 'element',
            selector: preferred, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
            overflowY: getComputedStyle(el).overflowY
          };
        }
        if (!el) {
          // Prefer the actual nested overflow container (when present) over
          // document height. Several app layouts keep the body stationary.
          const candidates = Array.from(document.querySelectorAll('body *'))
            .filter(node => visible(node) && scrollable(node) &&
              ['auto', 'scroll'].includes(getComputedStyle(node).overflowY))
            .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
          if (candidates.length) el = candidates[0];
        }
        if (!el) {
          const root = document.scrollingElement || document.documentElement;
          if (scrollable(root)) el = root;
        }
        if (!el) {
          return {
            found: false, scrollable: false,
            documentHeight: (document.scrollingElement || document.documentElement).scrollHeight,
            viewportHeight: innerHeight
          };
        }
        const isRoot = el === document.scrollingElement || el === document.documentElement || el === document.body;
        let selector = 'window';
        if (!isRoot) {
          el.setAttribute('data-bb-perf-scroll-target', '1');
          selector = '[data-bb-perf-scroll-target="1"]';
        }
        const r = isRoot ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : el.getBoundingClientRect();
        const styles = Array.from(document.querySelectorAll('#app *'));
        let backdrop = 0, filters = 0, shadows = 0, animated = 0;
        for (const node of styles) {
          const cs = getComputedStyle(node);
          const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
          if (bf !== 'none') backdrop++;
          if (cs.filter && cs.filter !== 'none') filters++;
          if (cs.boxShadow && cs.boxShadow !== 'none') shadows++;
          if (cs.animationName && cs.animationName !== 'none') animated++;
        }
        return {
          found: true, scrollable: true, preferred: !!preferred, kind: isRoot ? 'document' : 'element',
          selector, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
          overflowY: isRoot ? getComputedStyle(document.documentElement).overflowY : getComputedStyle(el).overflowY,
          x: Math.max(12, Math.min(innerWidth - 12, r.left + r.width / 2)),
          y: Math.max(80, Math.min(innerHeight - 80, r.top + Math.min(r.height * 0.55, r.height - 20))),
          startOffset: isRoot ? window.scrollY : el.scrollTop,
          domNodes: document.querySelectorAll('#app *').length,
          backdropFilterElements: backdrop, filteredElements: filters,
          shadowElements: shadows, animatedElements: animated
        };
      }, preferredSelector || null);

      if (!target.scrollable) {
        const noScroll = { label, variant: variantName || 'default', ...target, note: 'No vertical scroll range was found for this surface.' };
        if (styleHandle) await styleHandle.evaluate(el => el.remove());
        return noScroll;
      }

      await page.evaluate(selector => {
        const el = selector === 'window' ? document.scrollingElement : document.querySelector(selector);
        if (el) {
          el.style.scrollBehavior = 'auto';
          if (selector === 'window') window.scrollTo(0, 0);
          else el.scrollTop = 0;
        }
      }, target.selector);
      await page.waitForTimeout(100);

      await page.evaluate(selector => {
        const el = selector === 'window' ? document.scrollingElement : document.querySelector(selector);
        const getOffset = () => selector === 'window' ? window.scrollY : (el ? el.scrollTop : 0);
        const state = {
          deltas: [], longTasks: [], scrollOffsets: [], stop: false,
          scrollEvents: 0, startedAt: performance.now(), lastFrame: 0,
          scrollDeltas: [], scrollActiveUntil: 0, lastScrollAt: 0,
          startOffset: getOffset(), minOffset: getOffset(), maxOffset: getOffset(),
          mutationRecords: 0, observer: null, mutationObserver: null
        };
        const onScroll = () => {
          state.scrollEvents++;
          const stamp = performance.now();
          state.lastScrollAt = stamp;
          state.scrollActiveUntil = stamp + 240;
          const y = getOffset();
          state.scrollOffsets.push(y);
          state.minOffset = Math.min(state.minOffset, y);
          state.maxOffset = Math.max(state.maxOffset, y);
        };
        document.addEventListener('scroll', onScroll, true);
        try {
          state.observer = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) state.longTasks.push(Number(entry.duration.toFixed(2)));
          });
          state.observer.observe({ type: 'longtask', buffered: true });
        } catch (_) {}
        const root = document.getElementById('app');
        if (root) {
          state.mutationObserver = new MutationObserver(records => { state.mutationRecords += records.length; });
          state.mutationObserver.observe(root, { subtree: true, childList: true, attributes: true });
        }
        const frame = ts => {
          if (state.stop) return;
          if (state.lastFrame) {
            const delta = ts - state.lastFrame;
            state.deltas.push(delta);
            if (ts <= state.scrollActiveUntil) state.scrollDeltas.push(delta);
          }
          state.lastFrame = ts;
          requestAnimationFrame(frame);
        };
        window.__bbPerfCurrent = {
          state,
          stop: () => { state.stop = true; },
          detach: () => {
            document.removeEventListener('scroll', onScroll, true);
            if (state.observer) state.observer.disconnect();
            if (state.mutationObserver) state.mutationObserver.disconnect();
          },
          offset: getOffset
        };
        requestAnimationFrame(frame);
      }, target.selector);

      await page.waitForTimeout(120);
      let inputMethod = 'touch-cdp';
      const gestures = [{ distance: 950, speed: 750 }, { distance: 700, speed: 700 }, { distance: -500, speed: 700 }];
      for (const gesture of gestures) {
        await cdp.send('Input.synthesizeScrollGesture', {
          x: Math.round(target.x), y: Math.round(target.y),
          yDistance: gesture.distance, speed: gesture.speed,
          gestureSourceType: 'touch'
        }).catch(() => {});
      }
      await page.waitForTimeout(180);

      let progress = await page.evaluate(() => {
        const s = window.__bbPerfCurrent && window.__bbPerfCurrent.state;
        return s ? { events: s.scrollEvents, range: s.maxOffset - s.minOffset } : { events: 0, range: 0 };
      });
      if (progress.events < 2 || progress.range < 5) {
        inputMethod = 'mouse-wheel-fallback';
        for (let step = 0; step < 16; step++) {
          await page.mouse.wheel(0, 95).catch(() => {});
          await page.waitForTimeout(32);
        }
        await page.waitForTimeout(120);
        progress = await page.evaluate(() => {
          const s = window.__bbPerfCurrent && window.__bbPerfCurrent.state;
          return s ? { events: s.scrollEvents, range: s.maxOffset - s.minOffset } : { events: 0, range: 0 };
        });
      }
      if (progress.events < 2 || progress.range < 5) {
        inputMethod = 'raf-scroll-fallback';
        await page.evaluate(selector => new Promise(resolve => {
          const root = selector === 'window';
          const el = root ? document.scrollingElement : document.querySelector(selector);
          if (!el) { resolve(false); return; }
          const getY = () => root ? window.scrollY : el.scrollTop;
          const max = Math.max(0, el.scrollHeight - el.clientHeight);
          const from = getY();
          const to = Math.min(max, from + 1200);
          if (to <= from + 3) { resolve(false); return; }
          const start = performance.now();
          const duration = 850;
          const step = now => {
            const p = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            const y = from + (to - from) * eased;
            if (root) window.scrollTo(0, y);
            else el.scrollTop = y;
            if (p < 1) requestAnimationFrame(step);
            else resolve(true);
          };
          requestAnimationFrame(step);
        }), target.selector).catch(() => {});
      }
      await page.waitForTimeout(220);

      const measured = await page.evaluate(() => {
        const probe = window.__bbPerfCurrent;
        if (!probe) return { available: false };
        probe.stop();
        probe.detach();
        const state = probe.state;
        const frameWindow = state.scrollDeltas.length >= 3 ? 'scroll-active-window' : 'full-sample-fallback';
        const frameSource = frameWindow === 'scroll-active-window' ? state.scrollDeltas : state.deltas;
        const frameStats = (function() {
          const values = frameSource.filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
          const p = q => values.length ? Number(values[Math.min(values.length - 1, Math.floor((values.length - 1) * q))].toFixed(2)) : null;
          const elapsed = values.reduce((sum, n) => sum + n, 0);
          return {
            samples: values.length,
            effectiveFps: elapsed ? Number((values.length * 1000 / elapsed).toFixed(1)) : null,
            medianFrameMs: p(0.50), p95FrameMs: p(0.95), p99FrameMs: p(0.99),
            maxFrameMs: values.length ? Number(values[values.length - 1].toFixed(2)) : null,
            framesOver24ms: values.filter(n => n > 24).length,
            framesOver33ms: values.filter(n => n > 33.3).length,
            framesOver50ms: values.filter(n => n > 50).length
          };
        })();
        return {
          available: true, durationMs: Number((performance.now() - state.startedAt).toFixed(1)),
          frames: frameStats, frameWindow, allFrames: { samples: state.deltas.length }, scrollEvents: state.scrollEvents,
          scrollRangeObserved: Number((state.maxOffset - state.minOffset).toFixed(1)),
          validScroll: state.scrollEvents >= 2 && state.maxOffset - state.minOffset >= 5,
          startOffset: Number(state.startOffset.toFixed(1)), endOffset: Number(probe.offset().toFixed(1)),
          longTaskCount: state.longTasks.length,
          longTaskTotalMs: Number(state.longTasks.reduce((sum, n) => sum + n, 0).toFixed(1)),
          longestTaskMs: state.longTasks.length ? Math.max(...state.longTasks) : 0,
          mutationRecords: state.mutationRecords
        };
      });

      if (target.selector !== 'window') {
        await page.locator(target.selector).evaluate(el => el.removeAttribute('data-bb-perf-scroll-target')).catch(() => {});
      }
      if (styleHandle) await styleHandle.evaluate(el => el.remove());
      return {
        label, variant: variantName || 'default', inputMethod,
        surface: target.kind, scrollHeight: target.scrollHeight, clientHeight: target.clientHeight,
        overflowY: target.overflowY, domNodes: target.domNodes,
        backdropFilterElements: target.backdropFilterElements, filteredElements: target.filteredElements,
        shadowElements: target.shadowElements, animatedElements: target.animatedElements,
        ...measured
      };
    }

    const results = [];
    async function profileRoute(route, selector) {
      await openRoute(route, selector);
      results.push(await measure(route + '-scroll', null, 'default', null));
    }

    await openRoute('customers', '.bb-customer-workspace');
    // Profile the customer route on both revisions even though their markup differs.
    results.push(await measure('customers-list', null, 'default', null));
    if (build === 'current') {
      results.push(await measure('customers-list', null, 'no-backdrop-filter',
        '* , *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }'));
      results.push(await measure('customers-list', null, 'no-shadows',
        '* , *::before, *::after { box-shadow: none !important; text-shadow: none !important; }'));
      results.push(await measure('customers-list', null, 'no-motion',
        '* , *::before, *::after { animation: none !important; transition: none !important; }'));
    }

    if (build === 'current' && await page.locator('.bb-customer-workspace').count()) {
      const directCard = page.locator('.bb-customer-card[data-a="open"][data-id]').first();
      const nestedOpen = page.locator('.bb-customer-card [data-a="open"][data-id]').first();
      let opened = false;
      if (await directCard.count()) {
        await directCard.click().catch(() => {});
        opened = await page.locator('#dwr .bb-customer-drawer').isVisible().catch(() => false);
      } else if (await nestedOpen.count()) {
        await nestedOpen.click().catch(() => {});
        opened = await page.locator('#dwr .bb-customer-drawer').isVisible().catch(() => false);
      }
      if (opened) {
        const panes = ['profile', 'policies', 'communications', 'documents', 'finance', 'activity'];
        for (const pane of panes) {
          const tab = page.locator('#dwr [data-a="bbcust-pane"][data-pane="' + pane + '"]').first();
          if (!await tab.count()) continue;
          await tab.click().catch(() => {});
          await page.waitForTimeout(130);
          results.push(await measure('customer-dossier-' + pane, '.bb-customer-dossier-main', 'default', null));
        }
      } else {
        results.push({ label: 'customer-dossier', skipped: true, reason: 'No openable customer dossier was available in this fixture.' });
      }
    } else if (build === 'current') {
      results.push({ label: 'customer-dossier', skipped: true, reason: 'Customer workspace selector is unavailable on this revision.' });
    }

    await profileRoute('dashboard', '.bb-executive-dashboard');
    await profileRoute('reminders', '.bb-reminders-page');
    await profileRoute('claims', '.bb-claims-page');

    await page.waitForTimeout(200);
    const report = {
      build,
      appDir,
      viewport: { width: 390, height: 844, mobile: true, deviceScaleFactor: Number(process.env.BB_PERF_DSF || 1), cpuThrottleRate },
      generatedAt: new Date().toISOString(),
      results,
      pageErrors
    };
    const outputPath = process.env.BB_PERF_OUTPUT ? path.resolve(process.env.BB_PERF_OUTPUT) : null;
    if (outputPath) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
    }
    console.log('BB_SCROLL_PROFILE_RESULT=' + JSON.stringify(report));
    if (pageErrors.length) {
      console.error('Browser page errors observed: ' + pageErrors.join(' | '));
    }
    await context.close();
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
