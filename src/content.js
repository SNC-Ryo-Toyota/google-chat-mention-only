(function (root) {
  'use strict';

  const ns = root.GoogleChatMentionOnly;
  if (!ns) return;

  const MAX_AUTO_RETRIES_PER_SPACE = 3;
  const MAX_NOT_READY_RETRIES_PER_SPACE = 8;
  const CHECK_DEBOUNCE_MS = 450;
  const POLL_INTERVAL_MS = 1200;
  const STORAGE_LOCK_TTL_MS = 8000;
  const LOCK_STORAGE_KEY = 'activeRunLock';

  let state = {
    settings: ns.normalizeSettings(ns.DEFAULT_STORAGE),
    processedSpaces: {},
    recentLogs: [],
  };

  let inFlight = false;
  let scheduledTimer = null;
  let lastSeenSpaceId = null;
  const sessionFailCounts = new Map();
  const sessionNotReadyCounts = new Map();

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function loadState() {
    return new Promise((resolve) => {
      if (!hasChromeStorage()) {
        resolve(state);
        return;
      }
      chrome.storage.local.get(ns.DEFAULT_STORAGE, (items) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(state);
          return;
        }
        const merged = Object.assign({}, ns.DEFAULT_STORAGE, items);
        state = {
          settings: ns.normalizeSettings(merged),
          processedSpaces:
            merged.processedSpaces && typeof merged.processedSpaces === 'object'
              ? Object.assign({}, merged.processedSpaces)
              : {},
          recentLogs: Array.isArray(merged.recentLogs) ? merged.recentLogs.slice() : [],
        };
        resolve(state);
      });
    });
  }

  function persistSpaceResult(spaceId, result) {
    return new Promise((resolve) => {
      if (!hasChromeStorage()) {
        resolve();
        return;
      }

      chrome.storage.local.get(
        { processedSpaces: {}, recentLogs: [] },
        (current) => {
          const nextProcessed = Object.assign(
            {},
            current.processedSpaces && typeof current.processedSpaces === 'object'
              ? current.processedSpaces
              : {}
          );

          if (result.status === 'updated' || result.status === 'skipped') {
            nextProcessed[spaceId] = {
              status: result.status,
              reason: result.reason || '',
              previousLevel: result.previousLevel || null,
              appliedLevel: result.appliedLevel || null,
              spaceName: result.spaceName || '',
              updatedAt: Date.now(),
            };
          }

          const nextLogs = ns.appendLog(current.recentLogs, {
            spaceId,
            spaceName: result.spaceName || '',
            status: result.status,
            reason: result.reason || '',
            previousLevel: result.previousLevel || null,
            appliedLevel: result.appliedLevel || null,
            errorMessage: result.errorMessage || '',
            debug: result.debug || '',
          });

          state.processedSpaces = nextProcessed;
          state.recentLogs = nextLogs;

          chrome.storage.local.set(
            {
              processedSpaces: nextProcessed,
              recentLogs: nextLogs,
            },
            () => resolve()
          );
        }
      );
    });
  }

  function acquireRunLock(spaceId) {
    return new Promise((resolve) => {
      if (!hasChromeStorage()) {
        resolve(true);
        return;
      }
      const now = Date.now();
      chrome.storage.local.get({ [LOCK_STORAGE_KEY]: null }, (items) => {
        const lock = items[LOCK_STORAGE_KEY];
        if (lock && lock.spaceId === spaceId && now - lock.at < STORAGE_LOCK_TTL_MS) {
          resolve(false);
          return;
        }
        chrome.storage.local.set(
          { [LOCK_STORAGE_KEY]: { spaceId, at: now } },
          () => resolve(true)
        );
      });
    });
  }

  function releaseRunLock() {
    if (!hasChromeStorage()) return;
    chrome.storage.local.remove(LOCK_STORAGE_KEY);
  }

  function getCurrentSpaceId() {
    const urls = [window.location.href];
    try {
      if (window.top && window.top !== window && window.top.location) {
        urls.push(window.top.location.href);
      }
    } catch (_err) {
      // Cross-origin frame: ignore
    }

    let urlConv = null;
    for (const u of urls) {
      const c = ns.extractConversationFromUrl(u);
      if (c) {
        urlConv = c;
        break;
      }
    }

    if (urlConv && urlConv.kind === 'dm') {
      return null;
    }

    const domInfo = ns.detectConversationKindFromDom(
      document,
      urlConv ? urlConv.id : null
    );

    if (domInfo.kind === 'dm') {
      return null;
    }

    if (urlConv && urlConv.kind === 'space') {
      return urlConv.id;
    }

    if (domInfo.kind === 'space') {
      return domInfo.id || (urlConv ? urlConv.id : null);
    }

    if (urlConv && urlConv.kind === 'unknown' && urlConv.id) {
      return urlConv.id;
    }

    return null;
  }

  function showToast(message, variant) {
    if (!state.settings.showToast) return;
    const doc = document;
    if (!doc.body) return;

    const existing = doc.getElementById('gchat-mention-only-toast');
    if (existing) existing.remove();

    const toast = doc.createElement('div');
    toast.id = 'gchat-mention-only-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = message;

    const bg = variant === 'error' ? '#b71c1c' : '#00695c';
    Object.assign(toast.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '2147483647',
      maxWidth: '340px',
      padding: '10px 14px',
      borderRadius: '8px',
      background: bg,
      color: '#ffffff',
      fontSize: '12px',
      fontWeight: '500',
      lineHeight: '1.4',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", sans-serif',
      boxShadow: '0 4px 14px rgba(0, 0, 0, 0.22)',
      opacity: '0',
      transform: 'translateY(8px)',
      transition: 'opacity 0.18s ease, transform 0.18s ease',
      pointerEvents: 'none',
    });

    doc.body.appendChild(toast);
    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 220);
    }, 2800);
  }

  function isTopFrame() {
    try {
      return window === window.top;
    } catch (_err) {
      return false;
    }
  }

  async function runForSpace(spaceId, { force = false } = {}) {
    if (!spaceId) {
      return { status: 'not_space', reason: 'no_space_id' };
    }
    if (inFlight) {
      return { status: 'deferred', reason: 'already_running' };
    }

    // Only execute in the frame that actually renders the space header trigger
    const trigger = ns.findNotificationTrigger(document);
    if (!trigger) {
      if (force) {
        const failed = {
          status: 'failed',
          reason: 'trigger_not_found',
          spaceName: ns.detectSpaceName(document),
        };
        await persistSpaceResult(spaceId, failed);
        showToast('スペースのメニューボタンが見つかりませんでした', 'error');
        return failed;
      }
      return { status: 'not_ready', reason: 'trigger_not_found' };
    }

    await loadState();

    if (!force) {
      if (!state.settings.enabled) {
        return { status: 'disabled', reason: 'extension_disabled' };
      }
      if (state.processedSpaces[spaceId]) {
        return { status: 'already_processed', reason: 'cached_processed' };
      }
      const failCount = sessionFailCounts.get(spaceId) || 0;
      if (failCount >= MAX_AUTO_RETRIES_PER_SPACE) {
        return { status: 'skipped', reason: 'max_retries_reached' };
      }
    }

    const gotLock = await acquireRunLock(spaceId);
    if (!gotLock) {
      return { status: 'deferred', reason: 'locked_by_other_frame' };
    }

    inFlight = true;
    try {
      const result = await ns.applyNotificationSetting(document, {
        targetLevel: state.settings.targetLevel,
        preserveNone: force ? false : state.settings.preserveNone,
        force,
      });

      if (result.status === 'updated' || result.status === 'skipped') {
        sessionFailCounts.delete(spaceId);
        sessionNotReadyCounts.delete(spaceId);
        await persistSpaceResult(spaceId, result);

        if (result.status === 'updated') {
          const targetLabel = ns.getTargetLevelLabel(result.appliedLevel);
          const prefix = result.spaceName ? `「${result.spaceName}」の` : '';
          showToast(`${prefix}通知設定を「${targetLabel}」に変更しました`, 'success');
        }
      } else if (result.status === 'failed') {
        sessionFailCounts.set(spaceId, (sessionFailCounts.get(spaceId) || 0) + 1);
        await persistSpaceResult(spaceId, result);
        if (force) {
          showToast(`通知設定の自動変更に失敗しました (${result.reason})`, 'error');
        }
      }

      return result;
    } finally {
      inFlight = false;
      releaseRunLock();
    }
  }

  function scheduleCheck(delayMs) {
    if (scheduledTimer) clearTimeout(scheduledTimer);
    scheduledTimer = setTimeout(async () => {
      scheduledTimer = null;
      if (!state.settings.enabled || inFlight) return;
      const spaceId = getCurrentSpaceId();
      if (!spaceId) {
        lastSeenSpaceId = null;
        return;
      }

      if (spaceId !== lastSeenSpaceId) {
        lastSeenSpaceId = spaceId;
        sessionNotReadyCounts.delete(spaceId);
      }

      if (state.processedSpaces[spaceId]) return;
      if ((sessionFailCounts.get(spaceId) || 0) >= MAX_AUTO_RETRIES_PER_SPACE) return;

      const result = await runForSpace(spaceId, { force: false });
      if (result.status === 'deferred' || result.status === 'not_ready') {
        const tries = (sessionNotReadyCounts.get(spaceId) || 0) + 1;
        sessionNotReadyCounts.set(spaceId, tries);
        if (tries < MAX_NOT_READY_RETRIES_PER_SPACE && !scheduledTimer && !state.processedSpaces[spaceId]) {
          scheduledTimer = setTimeout(() => {
            scheduledTimer = null;
            scheduleCheck(0);
          }, 1200);
        }
      }
    }, typeof delayMs === 'number' ? delayMs : CHECK_DEBOUNCE_MS);
  }

  // Listen for storage updates from popup
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      let shouldRecheck = false;

      if (
        changes.enabled ||
        changes.targetLevel ||
        changes.preserveNone ||
        changes.showToast
      ) {
        state.settings = ns.normalizeSettings({
          enabled: changes.enabled ? changes.enabled.newValue : state.settings.enabled,
          targetLevel: changes.targetLevel
            ? changes.targetLevel.newValue
            : state.settings.targetLevel,
          preserveNone: changes.preserveNone
            ? changes.preserveNone.newValue
            : state.settings.preserveNone,
          showToast: changes.showToast
            ? changes.showToast.newValue
            : state.settings.showToast,
        });
        if (state.settings.enabled) shouldRecheck = true;
      }

      if (changes.processedSpaces) {
        state.processedSpaces =
          changes.processedSpaces.newValue &&
          typeof changes.processedSpaces.newValue === 'object'
            ? Object.assign({}, changes.processedSpaces.newValue)
            : {};
        sessionFailCounts.clear();
        sessionNotReadyCounts.clear();
        if (state.settings.enabled) shouldRecheck = true;
      }

      if (changes.recentLogs) {
        state.recentLogs = Array.isArray(changes.recentLogs.newValue)
          ? changes.recentLogs.newValue.slice()
          : [];
      }

      if (shouldRecheck) {
        scheduleCheck(300);
      }
    });
  }

  // Listen for popup commands (current space status & manual apply)
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return undefined;

      if (message.type === 'GET_SPACE_STATUS') {
        const spaceId = getCurrentSpaceId();
        const hasTrigger = Boolean(ns.findNotificationTrigger(document));
        if (!hasTrigger && !isTopFrame()) {
          // Only reply from the frame rendering the trigger or the top chat frame
          return undefined;
        }
        sendResponse({
          spaceId,
          spaceName: ns.detectSpaceName(document),
          hasTrigger,
          isProcessed: Boolean(spaceId && state.processedSpaces[spaceId]),
          record: spaceId ? state.processedSpaces[spaceId] || null : null,
        });
        return false;
      }

      if (message.type === 'APPLY_CURRENT_SPACE') {
        const spaceId = getCurrentSpaceId();
        const hasTrigger = Boolean(ns.findNotificationTrigger(document));
        if (!hasTrigger && !isTopFrame()) {
          return undefined;
        }
        runForSpace(spaceId, { force: true }).then((result) => {
          sendResponse({ spaceId, result });
        });
        return true;
      }

      return undefined;
    });
  }

  // Observe SPA navigation & DOM updates
  window.addEventListener('popstate', () => scheduleCheck(400));
  window.addEventListener('hashchange', () => scheduleCheck(400));

  if (typeof MutationObserver === 'function' && document.body) {
    const observer = new MutationObserver(() => {
      const spaceId = getCurrentSpaceId();
      if (spaceId && spaceId !== lastSeenSpaceId) {
        scheduleCheck(CHECK_DEBOUNCE_MS);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Fallback poll for pushState-based navigation and late header mount
  setInterval(() => {
    if (!state.settings.enabled || inFlight) return;
    const spaceId = getCurrentSpaceId();
    if (!spaceId) return;
    if (spaceId !== lastSeenSpaceId) {
      scheduleCheck(250);
      return;
    }
    if (
      !scheduledTimer &&
      !state.processedSpaces[spaceId] &&
      (sessionFailCounts.get(spaceId) || 0) < MAX_AUTO_RETRIES_PER_SPACE &&
      (sessionNotReadyCounts.get(spaceId) || 0) < MAX_NOT_READY_RETRIES_PER_SPACE &&
      ns.findNotificationTrigger(document)
    ) {
      scheduleCheck(100);
    }
  }, POLL_INTERVAL_MS);

  loadState().then(() => {
    scheduleCheck(600);
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
