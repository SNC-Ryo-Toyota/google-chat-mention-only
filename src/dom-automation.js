(function (root) {
  'use strict';

  const ns = root.GoogleChatMentionOnly || {};

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function getRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') {
      return { top: 0, left: 0, width: 100, height: 30, right: 100, bottom: 30 };
    }
    return el.getBoundingClientRect();
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.isConnected === false) return false;
    if (el.hidden) return false;
    if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') {
      return false;
    }

    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hidden) return false;
      if (typeof cur.getAttribute === 'function' && cur.getAttribute('aria-hidden') === 'true') {
        return false;
      }
      if (cur.style) {
        if (cur.style.display === 'none' || cur.style.visibility === 'hidden') {
          return false;
        }
      }
      cur = cur.parentElement;
    }

    const view = el.ownerDocument && el.ownerDocument.defaultView;
    if (view && typeof view.getComputedStyle === 'function') {
      try {
        const style = view.getComputedStyle(el);
        if (
          style &&
          (style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.opacity === '0')
        ) {
          return false;
        }
      } catch (_err) {
        // Ignore computed style errors in non-standard environments
      }
    }

    const rect = getRect(el);
    if (rect && (rect.width === 0 || rect.height === 0)) {
      return false;
    }

    return true;
  }

  function isInsideNavigation(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('[role="navigation"], nav'));
  }

  function getElementLabel(el) {
    if (!el) return '';
    const parts = [];
    if (typeof el.getAttribute === 'function') {
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) parts.push(ariaLabel);
      const title = el.getAttribute('title');
      if (title) parts.push(title);
      const tooltip = el.getAttribute('data-tooltip');
      if (tooltip) parts.push(tooltip);
    }
    const text = el.innerText || el.textContent || '';
    if (text) parts.push(text);
    return ns.normalizeText ? ns.normalizeText(parts.join('\n')) : parts.join('\n').trim();
  }

  function getAccessibleText(el, doc) {
    if (!el) return '';
    const parts = [];
    const d = doc || el.ownerDocument;

    if (typeof el.getAttribute === 'function') {
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel) parts.push(ariaLabel);

      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy && d && typeof d.getElementById === 'function') {
        for (const id of labelledBy.trim().split(/\s+/)) {
          const ref = d.getElementById(id);
          if (ref) parts.push(ref.innerText || ref.textContent || '');
        }
      }

      const describedBy = el.getAttribute('aria-describedby');
      if (describedBy && d && typeof d.getElementById === 'function') {
        for (const id of describedBy.trim().split(/\s+/)) {
          const ref = d.getElementById(id);
          if (ref) parts.push(ref.innerText || ref.textContent || '');
        }
      }
    }

    const ownText = el.innerText || el.textContent || '';
    if (ownText.trim()) {
      parts.push(ownText);
    } else if (el.tagName && el.tagName.toLowerCase() === 'input') {
      if (el.id && d && typeof d.querySelector === 'function') {
        const forLabel = d.querySelector(`label[for="${CSS.escape ? CSS.escape(el.id) : el.id}"]`);
        if (forLabel) parts.push(forLabel.innerText || forLabel.textContent || '');
      }
      if (typeof el.closest === 'function') {
        const parentLabel = el.closest('label');
        if (parentLabel) parts.push(parentLabel.innerText || parentLabel.textContent || '');
      }
    }

    // If still empty (e.g. Google Chat puts radio icon and label in sibling nodes),
    // look up to nearest ancestor that contains only this single radio control.
    const combined = ns.normalizeText(parts.join('\n'));
    if (combined) return combined;

    let parent = el.parentElement;
    for (let depth = 0; depth < 4 && parent; depth += 1) {
      const radiosInParent = parent.querySelectorAll
        ? parent.querySelectorAll('[role="radio"], input[type="radio"]').length
        : 1;
      if (radiosInParent > 1) break;
      const parentText = ns.normalizeText(parent.innerText || parent.textContent || '');
      if (parentText) return parentText;
      parent = parent.parentElement;
    }

    return '';
  }

  function triggerClick(el) {
    if (!el) return;
    const view = el.ownerDocument && el.ownerDocument.defaultView;
    const MouseEventCtor = (view && view.MouseEvent) || root.MouseEvent;

    if (typeof MouseEventCtor === 'function' && typeof el.dispatchEvent === 'function') {
      const opts = { bubbles: true, cancelable: true, view: view || undefined };
      el.dispatchEvent(new MouseEventCtor('mousedown', opts));
      el.dispatchEvent(new MouseEventCtor('mouseup', opts));
    }
    if (typeof el.click === 'function') {
      el.click();
    } else if (typeof MouseEventCtor === 'function' && typeof el.dispatchEvent === 'function') {
      el.dispatchEvent(new MouseEventCtor('click', { bubbles: true, cancelable: true }));
    }
  }

  function pressEscape(doc) {
    if (!doc) return;
    const view = doc.defaultView;
    const KeyboardEventCtor = (view && view.KeyboardEvent) || root.KeyboardEvent;
    const target = doc.activeElement || doc.body || doc.documentElement;
    if (!target || typeof KeyboardEventCtor !== 'function') return;

    const opts = {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true,
    };
    target.dispatchEvent(new KeyboardEventCtor('keydown', opts));
    target.dispatchEvent(new KeyboardEventCtor('keyup', opts));
  }

  function waitForCondition(doc, predicate, timeoutMs, pollMs) {
    const timeout = typeof timeoutMs === 'number' ? timeoutMs : 2000;
    const interval = typeof pollMs === 'number' ? pollMs : 50;

    return new Promise((resolve) => {
      const initial = predicate();
      if (initial) {
        resolve(initial);
        return;
      }

      let settled = false;
      let observer = null;
      let pollTimer = null;
      let timeoutTimer = null;

      function finish(value) {
        if (settled) return;
        settled = true;
        if (observer) observer.disconnect();
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        resolve(value);
      }

      function check() {
        try {
          const result = predicate();
          if (result) finish(result);
        } catch (_err) {
          // Ignore transient DOM inspection errors
        }
      }

      const MutationObserverCtor =
        (doc && doc.defaultView && doc.defaultView.MutationObserver) ||
        root.MutationObserver;

      if (typeof MutationObserverCtor === 'function' && doc && doc.documentElement) {
        observer = new MutationObserverCtor(check);
        observer.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-checked', 'aria-expanded', 'aria-hidden', 'style', 'class'],
        });
      }

      pollTimer = setInterval(check, interval);
      timeoutTimer = setTimeout(() => finish(null), timeout);
    });
  }

  function getMainElement(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    const main = doc.querySelector('[role="main"], main');
    if (main && isElementVisible(main)) return main;
    return null;
  }

  function getMainScope(doc) {
    const main = getMainElement(doc);
    if (main) return main;
    if (!doc) return null;
    return doc.body || doc.documentElement;
  }

  function isInsideMain(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('[role="main"], main'));
  }

  function getHeaderButtonsInArea(doc, { excludeMain }) {
    const rootEl = doc && (doc.body || doc.documentElement);
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return [];

    const main = getMainElement(doc);
    const mainRect = main ? getRect(main) : null;
    // On live chat.google.com, global top bar is top ~8..56px, left sidebar is left < mainRect.left,
    // space header sits directly above [role="main"] (top ~72..80px, left >= mainRect.left).
    const hasSpatialMain =
      Boolean(mainRect) &&
      typeof mainRect.top === 'number' &&
      typeof mainRect.left === 'number' &&
      (mainRect.top >= 80 || mainRect.left >= 150);

    const minTop = hasSpatialMain && mainRect.top >= 80 ? 45 : 0;
    const maxTop = hasSpatialMain && mainRect.top >= 80 ? Math.min(200, mainRect.top + 30) : 160;
    const minLeft = hasSpatialMain && mainRect.left >= 150 ? mainRect.left - 60 : -Infinity;

    return Array.from(rootEl.querySelectorAll('button, [role="button"]')).filter((el) => {
      if (!isElementVisible(el) || isInsideNavigation(el)) return false;
      if (excludeMain && main && isInsideMain(el)) return false;

      const rect = getRect(el);
      if (rect.top < minTop || rect.top > maxTop) return false;
      if (rect.left < minLeft) return false;
      return true;
    });
  }

  function detectSpaceName(doc) {
    const candidates = findNotificationTriggerCandidates(doc);
    for (const c of candidates) {
      if (c.type !== 'space_menu_button' || !c.element) continue;
      const txt = ns.normalizeInlineText(c.element.innerText || c.element.textContent || '');
      if (txt && txt.length <= 80 && !ns.isExcludedHeaderControlLabel(txt)) {
        return txt;
      }
    }

    const rootEl = doc && (doc.body || doc.documentElement);
    if (rootEl && typeof rootEl.querySelectorAll === 'function') {
      const main = getMainElement(doc);
      const mainRect = main ? getRect(main) : null;
      const minLeft = mainRect && mainRect.left >= 150 ? mainRect.left - 60 : -Infinity;
      const headings = Array.from(rootEl.querySelectorAll('h1, h2, [role="heading"]'));
      for (const h of headings) {
        if (!isElementVisible(h) || isInsideNavigation(h)) continue;
        const rect = getRect(h);
        if (rect.top < 0 || rect.top > 180 || rect.left < minLeft) continue;
        const text = ns.normalizeInlineText(h.innerText || h.textContent || '');
        if (text && !ns.isExcludedHeaderControlLabel(text)) {
          return text;
        }
      }
    }

    return '';
  }

  function getSearchDocuments(doc) {
    const docs = [];
    if (doc) docs.push(doc);
    try {
      const win = doc && doc.defaultView;
      if (win && win.top && win.top.document && win.top.document !== doc) {
        docs.push(win.top.document);
      }
    } catch (_err) {
      // Cross-origin top frame: ignore
    }
    return docs;
  }

  function detectConversationKindFromDom(doc, expectedId) {
    const docs = getSearchDocuments(doc);

    // 1. Check data-group-id in main pane first (excluding sidebar navigation)
    for (const d of docs) {
      const scope = getMainScope(d);
      if (!scope || typeof scope.querySelectorAll !== 'function') continue;

      const groupNodes = Array.from(scope.querySelectorAll('[data-group-id]')).filter(
        (node) => !isInsideNavigation(node)
      );
      for (const node of groupNodes) {
        const gid = node.getAttribute('data-group-id') || '';
        if (expectedId) {
          if (gid === `space/${expectedId}`) return { kind: 'space', id: expectedId };
          if (gid === `dm/${expectedId}`) return { kind: 'dm', id: expectedId };
        }
      }
      for (const node of groupNodes) {
        const gid = node.getAttribute('data-group-id') || '';
        const spaceId = ns.extractSpaceIdFromGroupId(gid);
        if (spaceId) return { kind: 'space', id: spaceId };
      }
      if (groupNodes.some((n) => /^dm\//.test(n.getAttribute('data-group-id') || ''))) {
        return { kind: 'dm', id: expectedId || null };
      }
    }

    // 2. Check active sidebar item with data-group-id
    for (const d of docs) {
      if (typeof d.querySelectorAll !== 'function') continue;
      const activeItems = Array.from(
        d.querySelectorAll(
          '[role="navigation"] [aria-current="page"], [role="navigation"] [aria-selected="true"], [data-group-id][aria-selected="true"]'
        )
      );
      for (const item of activeItems) {
        const host =
          (item.getAttribute && item.getAttribute('data-group-id') ? item : null) ||
          (item.closest && item.closest('[data-group-id]'));
        if (!host) continue;
        const gid = host.getAttribute('data-group-id') || '';
        const spaceId = ns.extractSpaceIdFromGroupId(gid);
        if (spaceId) return { kind: 'space', id: spaceId };
        if (/^dm\//.test(gid)) return { kind: 'dm', id: expectedId || null };
      }
    }

    // 3. Space-specific UI heuristics (check both header outside main and tabs inside main):
    //    Spaces have Chat/Shared/Tasks tabs, Board/ToDo/Members panel controls, or "Space options" menu
    const rootEl = doc && (doc.body || doc.documentElement);
    if (rootEl && typeof rootEl.querySelectorAll === 'function') {
      const tabs = Array.from(rootEl.querySelectorAll('[role="tab"]')).filter(
        (t) => isElementVisible(t) && !isInsideNavigation(t)
      );
      const tabTexts = tabs.map((t) =>
        ns.normalizeInlineText(t.innerText || t.textContent || '').toLowerCase()
      );
      const hasSpaceTabs =
        tabTexts.some((t) => /^(?:タスク|todo\s*リスト|tasks?)$/.test(t)) ||
        (tabTexts.some((t) => /^(?:チャット|chat)$/.test(t)) &&
          tabTexts.some((t) => /^(?:共有|共有中|ファイル|shared|files?)$/.test(t)));
      if (hasSpaceTabs) {
        return { kind: 'space', id: expectedId || null };
      }

      const headerControls = getHeaderButtonsInArea(doc, { excludeMain: false });
      const hasSpaceControl = headerControls.some((btn) =>
        /(?:スペース|space|メンバーパネル|members?\s+panel|\d+\s*(?:人のメンバー|メンバー|members?)|todo\s*リスト|ボード|\bboard\b)/i.test(
          getElementLabel(btn)
        )
      );
      if (hasSpaceControl) {
        return { kind: 'space', id: expectedId || null };
      }
    }

    return { kind: 'unknown', id: expectedId || null };
  }

  function scoreTriggerButtons(buttons) {
    const candidates = [];

    // 1. Direct Notifications bell/button in space header
    for (const btn of buttons) {
      const label = getElementLabel(btn);
      if (ns.isExcludedHeaderControlLabel(label)) continue;
      if (ns.isNotificationsMenuLabel(label)) {
        candidates.push({
          type: 'direct_notifications_button',
          element: btn,
          score: 200,
          label,
        });
      }
    }

    // 2. Score candidate space-header dropdown / more-options buttons
    for (const btn of buttons) {
      const rect = getRect(btn);

      const ariaLabel = (btn.getAttribute && btn.getAttribute('aria-label')) || '';
      const tooltip = (btn.getAttribute && btn.getAttribute('data-tooltip')) || '';
      const ownText = ns.normalizeInlineText(btn.innerText || btn.textContent || '');
      const fullLabel = getElementLabel(btn);

      if (ns.isExcludedHeaderControlLabel(fullLabel)) continue;
      if (ns.isNotificationsMenuLabel(fullLabel)) continue;

      // Avoid clicking non-menu utility buttons in space header (search, huddle, thread, members, board, etc.)
      if (
        /(?:メンバーを追加|メンバーパネル|add\s+people|add\s+members?|members?\s+panel|ハドル|huddle|ビデオ|video|通話|call|スレッド|threads?|ピン留め|pinned|詳細パネル|side\s+panel|最小化|minimize|閉じる|close|共有中|shared|todo\s*リスト|tasks?|ボード|\bboard\b)/i.test(
          `${ariaLabel} ${tooltip} ${ownText}`
        )
      ) {
        continue;
      }

      const ariaHasPopup = btn.getAttribute && btn.getAttribute('aria-haspopup');
      const hasMenuPopup = ariaHasPopup === 'menu' || ariaHasPopup === 'true';
      const hasPopup = hasMenuPopup || (btn.getAttribute && btn.getAttribute('aria-expanded') !== null);

      const isExplicitSpaceMenu =
        /(?:スペースのオプション|スペース\s*メニュー|スペースの設定|会話のオプション|space\s+options|space\s+menu|space\s+settings|conversation\s+options)/i.test(
          `${ariaLabel} ${tooltip}`
        );
      const isMoreOptions =
        /(?:その他のオプション|その他|more\s+options)/i.test(`${ariaLabel} ${tooltip}`);

      let score = 0;

      if (isExplicitSpaceMenu) {
        score += 150;
      } else if (hasMenuPopup && ownText.length >= 1 && ownText.length <= 80 && !isMoreOptions) {
        // Primary space title dropdown button (e.g. <button aria-haspopup="menu">Space Name</button>)
        score += 145;
      } else if (isMoreOptions && hasPopup) {
        // Secondary fallback: overflow / more-options menu button
        score += 95;
      } else if (hasPopup) {
        score += 45;
        if (ownText.length >= 1 && ownText.length <= 80) {
          score += 35;
        }
      }

      // Check proximity to a header heading (space name)
      const nearHeading =
        (btn.querySelector && Boolean(btn.querySelector('h1, h2, [role="heading"]'))) ||
        (btn.closest && Boolean(btn.closest('h1, h2, [role="heading"]'))) ||
        (btn.parentElement &&
          btn.parentElement.querySelector &&
          Boolean(btn.parentElement.querySelector('h1, h2, [role="heading"]')));
      if (nearHeading) {
        score += 30;
      }

      if (rect.top >= 0 && rect.top <= 120) {
        score += 10;
      }

      if (score >= 60) {
        candidates.push({
          type: 'space_menu_button',
          element: btn,
          score,
          label: fullLabel,
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
  }

  function findNotificationTriggerCandidates(doc) {
    // On live chat.google.com, the space header sits OUTSIDE [role="main"] (directly above the message feed).
    // Search outside [role="main"] first so message-list buttons inside [role="main"] are never confused with header buttons.
    const outsideMainButtons = getHeaderButtonsInArea(doc, { excludeMain: true });
    const outsideCandidates = scoreTriggerButtons(outsideMainButtons);
    if (outsideCandidates.length > 0) {
      return outsideCandidates;
    }

    // Fallback: layouts where the space header is rendered inside [role="main"]
    const allHeaderButtons = getHeaderButtonsInArea(doc, { excludeMain: false });
    return scoreTriggerButtons(allHeaderButtons);
  }

  function findNotificationTrigger(doc) {
    const candidates = findNotificationTriggerCandidates(doc);
    return candidates.length > 0 ? candidates[0] : null;
  }

  function findVisibleMenus(doc) {
    const out = [];
    for (const d of getSearchDocuments(doc)) {
      if (typeof d.querySelectorAll !== 'function') continue;
      const menus = Array.from(d.querySelectorAll('[role="menu"], [role="listbox"]')).filter(
        isElementVisible
      );
      out.push(...menus);
    }
    return out;
  }

  function findVisibleMenuItems(doc) {
    const items = [];
    const seen = new Set();
    const itemSelector =
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]';

    for (const menu of findVisibleMenus(doc)) {
      let foundInMenu = 0;
      for (const el of Array.from(menu.querySelectorAll(itemSelector))) {
        if (isElementVisible(el) && !seen.has(el)) {
          seen.add(el);
          items.push(el);
          foundInMenu += 1;
        }
      }
      if (foundInMenu === 0) {
        for (const el of Array.from(menu.querySelectorAll('button, [role="button"], li'))) {
          if (isElementVisible(el) && !seen.has(el)) {
            seen.add(el);
            items.push(el);
          }
        }
      }
    }

    // Fallback: some Google Chat menus render menuitem elements outside a role="menu" wrapper
    if (items.length === 0) {
      for (const d of getSearchDocuments(doc)) {
        if (typeof d.querySelectorAll !== 'function') continue;
        for (const el of Array.from(
          d.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')
        )) {
          if (isElementVisible(el) && !seen.has(el)) {
            seen.add(el);
            items.push(el);
          }
        }
      }
    }

    return items;
  }

  function findNotificationsMenuItem(doc) {
    const items = findVisibleMenuItems(doc);
    for (const item of items) {
      const label = getElementLabel(item);
      if (ns.isNotificationsMenuLabel(label)) {
        return item;
      }
    }
    return null;
  }

  function extractRadioOptionsFromDialog(dialog, doc) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return [];
    const radios = Array.from(
      dialog.querySelectorAll('[role="radio"], input[type="radio"]')
    ).filter((el) => {
      // Allow visually hidden native radio inputs if their label/container is visible
      if (el.tagName && el.tagName.toLowerCase() === 'input') {
        return el.isConnected !== false;
      }
      return isElementVisible(el);
    });

    const options = [];
    for (const radio of radios) {
      const text = getAccessibleText(radio, doc);
      const level = ns.classifyNotificationOption(text);
      options.push({
        element: radio,
        text,
        level,
        selected: isRadioSelected(radio),
      });
    }
    return options;
  }

  function isRadioSelected(radioEl) {
    if (!radioEl) return false;
    if (radioEl.getAttribute && radioEl.getAttribute('aria-checked') === 'true') {
      return true;
    }
    if (radioEl.checked === true) {
      return true;
    }
    if (radioEl.querySelector) {
      const innerInput = radioEl.querySelector('input[type="radio"]');
      if (innerInput && innerInput.checked === true) return true;
    }
    return false;
  }

  function findNotificationDialog(doc) {
    for (const d of getSearchDocuments(doc)) {
      if (typeof d.querySelectorAll !== 'function') continue;
      const dialogs = Array.from(
        d.querySelectorAll('[role="dialog"], [role="alertdialog"]')
      ).filter(isElementVisible);

      for (const dialog of dialogs) {
        const options = extractRadioOptionsFromDialog(dialog, d);
        const classifiedCount = options.filter((o) => o.level !== null).length;
        if (options.length >= 2 && classifiedCount >= 2) {
          return { dialog, dialogDoc: d, options };
        }
      }
    }
    return null;
  }

  function findDialogButton(dialog, matcher) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return null;
    const buttons = Array.from(dialog.querySelectorAll('button, [role="button"]')).filter(
      isElementVisible
    );
    for (const btn of buttons) {
      const text = ns.normalizeInlineText(btn.innerText || btn.textContent || '');
      const ariaLabel = (btn.getAttribute && btn.getAttribute('aria-label')) || '';
      if (matcher(text) || matcher(ariaLabel)) {
        return btn;
      }
    }
    return null;
  }

  async function closeDialogGracefully(doc, dialog) {
    const targetDoc = (dialog && dialog.ownerDocument) || doc;
    const cancelBtn = findDialogButton(dialog, ns.isCancelButtonLabel);
    if (cancelBtn) {
      triggerClick(cancelBtn);
    } else {
      pressEscape(targetDoc);
    }
    await waitForCondition(targetDoc, () => !isElementVisible(dialog), 1000, 40);
  }

  function hasOpenUserOverlay(doc) {
    for (const d of getSearchDocuments(doc)) {
      if (typeof d.querySelectorAll !== 'function') continue;
      const overlays = Array.from(
        d.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]')
      );
      if (overlays.some(isElementVisible)) return true;
    }
    return false;
  }

  function hasUnsentTypedMessage(doc) {
    if (!doc || !doc.activeElement) return false;
    const active = doc.activeElement;
    const isEditable =
      active.isContentEditable ||
      (active.getAttribute && active.getAttribute('contenteditable') === 'true') ||
      (active.tagName && ['INPUT', 'TEXTAREA'].includes(active.tagName.toUpperCase()));
    if (!isEditable) return false;
    const value =
      typeof active.value === 'string'
        ? active.value
        : active.innerText || active.textContent || '';
    return value.trim().length > 0;
  }

  async function closeMenusGracefully(doc) {
    for (const d of getSearchDocuments(doc)) {
      pressEscape(d);
    }
    await waitForCondition(
      doc,
      () => findVisibleMenus(doc).length === 0 && findVisibleMenuItems(doc).length === 0,
      500,
      30
    );
  }

  async function applyNotificationSetting(doc, options) {
    const opts = Object.assign(
      {
        targetLevel: 'mentions',
        preserveNone: true,
        force: false,
        menuTimeoutMs: 1500,
        dialogTimeoutMs: 2500,
        selectTimeoutMs: 1000,
        closeTimeoutMs: 2500,
      },
      options || {}
    );

    if (!opts.force) {
      if (hasOpenUserOverlay(doc)) {
        return { status: 'deferred', reason: 'user_ui_open' };
      }
      if (hasUnsentTypedMessage(doc)) {
        return { status: 'deferred', reason: 'user_typing' };
      }
    }

    const candidates = findNotificationTriggerCandidates(doc).slice(0, 3);
    if (candidates.length === 0) {
      return { status: 'not_ready', reason: 'trigger_not_found' };
    }

    const spaceName = detectSpaceName(doc);
    let openedMenu = false;
    const attemptLogs = [];

    try {
      let dialogMatch = null;

      for (const trigger of candidates) {
        triggerClick(trigger.element);

        if (trigger.type === 'direct_notifications_button') {
          dialogMatch = await waitForCondition(
            doc,
            () => findNotificationDialog(doc),
            opts.dialogTimeoutMs,
            40
          );
          if (dialogMatch) break;
          attemptLogs.push(`direct[${trigger.label.slice(0, 30)}]:no-dialog`);
          continue;
        }

        // space_menu_button: wait for either notifications menu item OR direct dialog
        openedMenu = true;
        const menuOrDialog = await waitForCondition(
          doc,
          () => {
            const dlg = findNotificationDialog(doc);
            if (dlg) return { kind: 'dialog', value: dlg };
            const item = findNotificationsMenuItem(doc);
            if (item) return { kind: 'menuitem', value: item };
            return null;
          },
          opts.menuTimeoutMs,
          40
        );

        if (menuOrDialog && menuOrDialog.kind === 'dialog') {
          openedMenu = false;
          dialogMatch = menuOrDialog.value;
          break;
        }

        if (menuOrDialog && menuOrDialog.kind === 'menuitem') {
          triggerClick(menuOrDialog.value);
          openedMenu = false;
          dialogMatch = await waitForCondition(
            doc,
            () => findNotificationDialog(doc),
            opts.dialogTimeoutMs,
            40
          );
          if (dialogMatch) break;
          attemptLogs.push(`menu[${trigger.label.slice(0, 30)}]:clicked-item-no-dialog`);
          await closeMenusGracefully(doc);
          continue;
        }

        const seenItems = findVisibleMenuItems(doc)
          .map((el) => ns.normalizeInlineText(getElementLabel(el)))
          .filter(Boolean)
          .slice(0, 8);
        attemptLogs.push(
          `btn[${trigger.label.slice(0, 30)}]->items(${seenItems.join('|') || 'none'})`
        );
        await closeMenusGracefully(doc);
        openedMenu = false;
      }

      if (!dialogMatch) {
        await closeMenusGracefully(doc);
        return {
          status: 'failed',
          reason:
            attemptLogs.length > 0
              ? 'notifications_menu_item_not_found'
              : 'notification_dialog_not_found',
          spaceName,
          debug: attemptLogs.join(' ; '),
        };
      }

      const { dialog, dialogDoc, options: radioOptions } = dialogMatch;
      const activeDoc = dialogDoc || doc;
      const currentOption = radioOptions.find((o) => o.selected) || null;
      const targetOption = radioOptions.find((o) => o.level === opts.targetLevel) || null;

      if (!targetOption) {
        await closeDialogGracefully(activeDoc, dialog);
        return {
          status: 'failed',
          reason: 'target_option_not_found',
          spaceName,
          detectedLevels: radioOptions.map((o) => o.level),
          debug: radioOptions.map((o) => ns.normalizeInlineText(o.text).slice(0, 30)).join(' | '),
        };
      }

      const currentLevel = currentOption ? currentOption.level : null;
      const decision = ns.shouldChangeNotificationLevel(currentLevel, opts.targetLevel, {
        preserveNone: opts.preserveNone,
      });

      if (!decision.shouldChange) {
        await closeDialogGracefully(activeDoc, dialog);
        return {
          status: 'skipped',
          reason: decision.reason,
          previousLevel: currentLevel,
          appliedLevel: currentLevel,
          spaceName,
        };
      }

      triggerClick(targetOption.element);
      const selectedOk = await waitForCondition(
        activeDoc,
        () => isRadioSelected(targetOption.element),
        opts.selectTimeoutMs,
        30
      );

      if (!selectedOk) {
        await closeDialogGracefully(activeDoc, dialog);
        return {
          status: 'failed',
          reason: 'radio_selection_not_reflected',
          previousLevel: currentLevel,
          spaceName,
        };
      }

      const saveBtn = findDialogButton(dialog, ns.isSaveButtonLabel);
      if (!saveBtn) {
        await closeDialogGracefully(activeDoc, dialog);
        return {
          status: 'failed',
          reason: 'save_button_not_found',
          previousLevel: currentLevel,
          spaceName,
        };
      }

      triggerClick(saveBtn);

      const closed = await waitForCondition(
        activeDoc,
        () => !isElementVisible(dialog),
        opts.closeTimeoutMs,
        40
      );

      if (!closed) {
        await sleep(100);
        if (isElementVisible(dialog)) {
          await closeDialogGracefully(activeDoc, dialog);
          return {
            status: 'failed',
            reason: 'dialog_did_not_close_after_save',
            previousLevel: currentLevel,
            spaceName,
          };
        }
      }

      return {
        status: 'updated',
        reason: 'applied',
        previousLevel: currentLevel,
        appliedLevel: opts.targetLevel,
        spaceName,
      };
    } catch (err) {
      if (openedMenu) {
        await closeMenusGracefully(doc);
      }
      return {
        status: 'failed',
        reason: 'unexpected_error',
        errorMessage: err && err.message ? err.message : String(err),
        spaceName,
      };
    }
  }

  const domAutomation = {
    isElementVisible,
    getElementLabel,
    getAccessibleText,
    triggerClick,
    pressEscape,
    waitForCondition,
    detectSpaceName,
    detectConversationKindFromDom,
    findNotificationTriggerCandidates,
    findNotificationTrigger,
    findVisibleMenuItems,
    findNotificationsMenuItem,
    findNotificationDialog,
    findDialogButton,
    extractRadioOptionsFromDialog,
    isRadioSelected,
    hasOpenUserOverlay,
    hasUnsentTypedMessage,
    applyNotificationSetting,
  };

  root.GoogleChatMentionOnly = Object.assign(
    root.GoogleChatMentionOnly || {},
    domAutomation
  );

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = domAutomation;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
