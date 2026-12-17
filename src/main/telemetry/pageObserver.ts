export const OBSERVER_WORLD_NAME = 'debugbrowser_observer';
export const OBSERVER_BINDING_NAME = '__debugBrowserReport';

/**
 * Runs inside a CDP isolated execution world so it can inspect DOM, Web Vitals,
 * broken images, and accessibility without mutating the target page's global `window`.
 */
export const PAGE_OBSERVER_SCRIPT = `
(() => {
  if (globalThis.__debugBrowserObserverInstalled) return;
  globalThis.__debugBrowserObserverInstalled = true;

  const report = (payload) => {
    try {
      const fn = globalThis['${OBSERVER_BINDING_NAME}'];
      if (typeof fn === 'function') {
        fn(JSON.stringify({ ...payload, timestamp: Date.now() }));
      }
    } catch {
      // Ignore serialization or teardown errors
    }
  };

  const cssSelector = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) {
      try {
        return '#' + CSS.escape(el.id);
      } catch {
        return '#' + el.id;
      }
    }
    const parts = [];
    let current = el;
    let depth = 0;
    while (current && current.nodeType === 1 && depth < 4) {
      let part = current.tagName.toLowerCase();
      if (current.id) {
        part = '#' + current.id;
        parts.unshift(part);
        break;
      }
      if (current.classList && current.classList.length > 0) {
        const cls = Array.from(current.classList)
          .slice(0, 2)
          .map((c) => '.' + c.replace(/[^a-zA-Z0-9_-]/g, ''))
          .join('');
        if (cls) part += cls;
      }
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(
          (child) => child.tagName === current.tagName
        );
        if (siblings.length > 1) {
          part += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
        }
      }
      parts.unshift(part);
      current = parent;
      depth += 1;
    }
    return parts.join(' > ');
  };

  // 1. Cumulative Layout Shift (CLS)
  let clsTotal = 0;
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const clsObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput && typeof entry.value === 'number' && entry.value > 0) {
            clsTotal += entry.value;
            const selectors = [];
            if (Array.isArray(entry.sources)) {
              for (const src of entry.sources) {
                if (src && src.node) {
                  const sel = cssSelector(src.node);
                  if (sel) selectors.push(sel);
                }
              }
            }
            report({
              type: 'page_observer_cls',
              value: entry.value,
              cumulativeScore: clsTotal,
              selectors
            });
          }
        }
      });
      clsObserver.observe({ type: 'layout-shift', buffered: true });
    }
  } catch {
    // Unsupported entry type
  }

  // 2. Largest Contentful Paint (LCP)
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const lcpObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          report({
            type: 'page_observer_lcp',
            valueMs: last.startTime,
            selector: last.element ? cssSelector(last.element) : undefined
          });
        }
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    }
  } catch {
    // Unsupported entry type
  }

  // 3. Main-thread Long Tasks (> 50ms)
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const ltObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= 50) {
            report({
              type: 'page_observer_long_task',
              durationMs: entry.duration,
              startTime: entry.startTime,
              name: entry.name || 'self'
            });
          }
        }
      });
      ltObserver.observe({ type: 'longtask', buffered: true });
    }
  } catch {
    // Unsupported entry type
  }

  // 4. Deterministic Broken Asset & Accessibility Audit
  const reportedKeys = new Set();
  const emitOnce = (key, payload) => {
    if (reportedKeys.has(key)) return;
    reportedKeys.add(key);
    report(payload);
  };

  const hasAccessibleName = (el) => {
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim().length > 0) return true;

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy && labelledBy.trim().length > 0) {
      const ids = labelledBy.trim().split(/\\s+/);
      if (ids.some((id) => document.getElementById(id)?.textContent?.trim())) return true;
    }

    const title = el.getAttribute('title');
    if (title && title.trim().length > 0) return true;

    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (el.type === 'submit' || el.type === 'button' || el.type === 'reset') {
        if ((el.value || '').trim().length > 0) return true;
      }
      if (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) {
        return true;
      }
      if (el.closest('label')) return true;
      return false;
    }

    const text = (el.textContent || '').trim();
    if (text.length > 0) return true;

    const imgWithAlt = el.querySelector('img[alt]:not([alt=""])');
    if (imgWithAlt) return true;

    const svgTitle = el.querySelector('svg title');
    if (svgTitle && (svgTitle.textContent || '').trim().length > 0) return true;

    return false;
  };

  const runDomAudit = () => {
    try {
      if (!document || !document.documentElement) return;

      // Document meta checks
      if (!document.title || document.title.trim().length === 0) {
        emitOnce('meta:title', {
          type: 'page_observer_a11y',
          issueType: 'missing-title',
          detail: 'Document has an empty or missing <title> element.'
        });
      }

      const lang = document.documentElement.getAttribute('lang');
      if (!lang || lang.trim().length === 0) {
        emitOnce('meta:lang', {
          type: 'page_observer_a11y',
          issueType: 'missing-lang',
          selector: 'html',
          detail: 'Root <html> element is missing a valid lang attribute.'
        });
      }

      // Broken images & missing alt
      const imgs = document.querySelectorAll('img');
      let imgCount = 0;
      for (const img of imgs) {
        imgCount += 1;
        if (imgCount > 150) break;
        const selector = cssSelector(img);
        const src = img.currentSrc || img.getAttribute('src') || '';

        if (src && img.complete && img.naturalWidth === 0) {
          emitOnce('broken-img:' + src + ':' + selector, {
            type: 'page_observer_broken_image',
            src,
            selector
          });
        }

        if (!img.hasAttribute('alt')) {
          emitOnce('missing-alt:' + selector, {
            type: 'page_observer_a11y',
            issueType: 'missing-alt',
            selector,
            detail: 'Image element ' + selector + ' is missing an alt attribute.'
          });
        }
      }

      // Unlabeled interactive controls
      const controls = document.querySelectorAll(
        'button, a[href], input:not([type="hidden"]), select, textarea'
      );
      let controlChecked = 0;
      for (const ctrl of controls) {
        controlChecked += 1;
        if (controlChecked > 200) break;
        if (ctrl.getAttribute('aria-hidden') === 'true') continue;
        const style = window.getComputedStyle(ctrl);
        if (style.display === 'none' || style.visibility === 'hidden') continue;

        if (!hasAccessibleName(ctrl)) {
          const selector = cssSelector(ctrl);
          emitOnce('unlabeled:' + selector, {
            type: 'page_observer_a11y',
            issueType: 'unlabeled-control',
            selector,
            detail:
              'Interactive <' +
              ctrl.tagName.toLowerCase() +
              '> (' +
              selector +
              ') has no accessible name or label.'
          });
        }
      }

      // Duplicate IDs
      const idCounts = new Map();
      const withIds = document.querySelectorAll('[id]');
      let idChecked = 0;
      for (const node of withIds) {
        idChecked += 1;
        if (idChecked > 400) break;
        const id = node.id;
        if (!id) continue;
        idCounts.set(id, (idCounts.get(id) || 0) + 1);
      }
      for (const [id, count] of idCounts.entries()) {
        if (count > 1) {
          emitOnce('dup-id:' + id, {
            type: 'page_observer_a11y',
            issueType: 'duplicate-id',
            selector: '#' + id,
            detail: 'Element id="' + id + '" is duplicated ' + count + ' times in the document.'
          });
        }
      }
    } catch {
      // Ignore DOM audit errors during teardown
    }
  };

  let auditTimer = null;
  const scheduleAudit = (delayMs = 500) => {
    if (auditTimer) clearTimeout(auditTimer);
    auditTimer = setTimeout(runDomAudit, delayMs);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scheduleAudit(300), { once: true });
    window.addEventListener('load', () => scheduleAudit(400), { once: true });
  } else {
    scheduleAudit(200);
    window.addEventListener('load', () => scheduleAudit(400), { once: true });
  }

  // Catch late broken image error events immediately
  window.addEventListener(
    'error',
    (ev) => {
      const target = ev.target;
      if (target && target.tagName === 'IMG') {
        const src = target.currentSrc || target.getAttribute('src') || '';
        const selector = cssSelector(target);
        emitOnce('broken-img:' + src + ':' + selector, {
          type: 'page_observer_broken_image',
          src,
          selector
        });
      }
    },
    true
  );

  // Re-run debounced audit on DOM mutations
  try {
    const mo = new MutationObserver(() => scheduleAudit(800));
    const startObserver = () => {
      if (document.body) {
        mo.observe(document.body, { childList: true, subtree: true, attributes: false });
      }
    };
    if (document.body) startObserver();
    else document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } catch {
    // Ignore MutationObserver failure
  }
})();
`;
