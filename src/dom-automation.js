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

  function getMainScope(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    const main = doc.querySelector('[role="main"], main');
    if (main && isElementVisible(main)) return main;
    return doc.body || doc.documentElement;
  }

  function detectSpaceName(doc) {
    const scope = getMainScope(doc);
    if (!scope || typeof scope.querySelectorAll !== 'function') return '';

    const headings = Array.from(scope.querySelectorAll('h1, h2, [role="heading"]'));
    for (const h of headings) {
      if (!isElementVisible(h) || isInsideNavigation(h)) continue;
      const rect = getRect(h);
      if (rect.top > 180) continue;
      const text = ns.normalizeInlineText(h.innerText || h.textContent || '');
      if (text && !ns.isExcludedHeaderControlLabel(text)) {
        return text;
      }
    }

    const trigger = findNotificationTrigger(doc);
    if (trigger && trigger.element) {
      const txt = ns.normalizeInlineText(
        trigger.element.innerText || trigger.element.textContent || ''
      );
      if (txt && txt.length <= 80 && !ns.isExcludedHeaderControlLabel(txt)) {
        return txt;
      }
    }

    return '';
  }

  function findNotificationTrigger(doc) {
    const scope = getMainScope(doc);
    if (!scope || typeof scope.querySelectorAll !== 'function') return null;

    const buttons = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(
      (el) => isElementVisible(el) && !isInsideNavigation(el)
    );

    // 1. Check if the space header directly exposes a Notifications bell/button
    for (const btn of buttons) {
      const rect = getRect(btn);
      if (rect.top > 160) continue;
      const label = getElementLabel(btn);
      if (ns.isExcludedHeaderControlLabel(label)) continue;
      if (ns.isNotificationsMenuLabel(label)) {
        return { type: 'direct_notifications_button', element: btn };
      }
    }

    // 2. Score candidate space-header dropdown / more-options buttons
    let best = null;
    let bestScore = -1;

    for (const btn of buttons) {
      const rect = getRect(btn);
      if (rect.top > 160) continue;

      const ariaLabel = (btn.getAttribute && btn.getAttribute('aria-label')) || '';
      const tooltip = (btn.getAttribute && btn.getAttribute('data-tooltip')) || '';
      const ownText = ns.normalizeInlineText(btn.innerText || btn.textContent || '');
      const fullLabel = getElementLabel(btn);

      if (ns.isExcludedHeaderControlLabel(fullLabel)) continue;

      const hasPopup =
        btn.getAttribute &&
        (btn.getAttribute('aria-haspopup') === 'menu' ||
          btn.getAttribute('aria-haspopup') === 'true' ||
          btn.getAttribute('aria-expanded') !== null);

      let score = 0;

      if (
        /(?:スペースのオプション|スペース\s*メニュー|スペースの設定|会話のオプション|space\s+options|space\s+menu|space\s+settings|conversation\s+options)/i.test(
          `${ariaLabel} ${tooltip}`
        )
      ) {
        score += 120;
      } else if (
        /(?:その他のオプション|その他|more\s+options)/i.test(`${ariaLabel} ${tooltip}`) &&
        hasPopup
      ) {
        score += 95;
      }

      if (hasPopup) {
        score += 45;
        if (ownText.length >= 1 && ownText.length <= 80) {
          score += 35;
        }
      }

      // Check proximity to a header heading (space name)
      const nearHeading =
        (btn.querySelector && Boolean(btn.querySelector('h1, h2, [role="heading"]'))) ||
        (btn.closest && Boolean(btn.closest('h1, h2, [role="heading"]')));
      if (nearHeading) {
        score += 50;
      }

      // Space header is typically in the upper-left area of the main pane
      if (rect.top >= 0 && rect.top <= 110) {
        score += 10;
      }

      if (score >= 70 && score > bestScore) {
        bestScore = score;
        best = btn;
      }
    }

    if (best) {
      return { type: 'space_menu_button', element: best };
    }

    return null;
  }

  function findVisibleMenus(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    return Array.from(doc.querySelectorAll('[role="menu"]')).filter(isElementVisible);
  }

  function findNotificationsMenuItem(doc) {
    const menus = findVisibleMenus(doc);
    for (const menu of menus) {
      const items = Array.from(
        menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')
      ).filter(isElementVisible);

      for (const item of items) {
        const label = getElementLabel(item);
        if (ns.isNotificationsMenuLabel(label)) {
          return item;
        }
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
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const dialogs = Array.from(
      doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')
    ).filter(isElementVisible);

    for (const dialog of dialogs) {
      const options = extractRadioOptionsFromDialog(dialog, doc);
      const classifiedCount = options.filter((o) => o.level !== null).length;
      if (options.length >= 2 && classifiedCount >= 2) {
        return { dialog, options };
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
    const cancelBtn = findDialogButton(dialog, ns.isCancelButtonLabel);
    if (cancelBtn) {
      triggerClick(cancelBtn);
    } else {
      pressEscape(doc);
    }
    await waitForCondition(doc, () => !isElementVisible(dialog), 1000, 40);
  }

  function hasOpenUserOverlay(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return false;
    const overlays = Array.from(
      doc.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]')
    );
    return overlays.some(isElementVisible);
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

  async function applyNotificationSetting(doc, options) {
    const opts = Object.assign(
      {
        targetLevel: 'mentions',
        preserveNone: true,
        force: false,
        menuTimeoutMs: 2000,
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

    const trigger = findNotificationTrigger(doc);
    if (!trigger) {
      return { status: 'not_ready', reason: 'trigger_not_found' };
    }

    const spaceName = detectSpaceName(doc);
    let openedMenu = false;

    try {
      triggerClick(trigger.element);

      if (trigger.type === 'space_menu_button') {
        openedMenu = true;
        const menuItem = await waitForCondition(
          doc,
          () => findNotificationsMenuItem(doc),
          opts.menuTimeoutMs,
          40
        );

        if (!menuItem) {
          pressEscape(doc);
          return {
            status: 'failed',
            reason: 'notifications_menu_item_not_found',
            spaceName,
          };
        }

        triggerClick(menuItem);
        openedMenu = false;
      }

      const dialogMatch = await waitForCondition(
        doc,
        () => findNotificationDialog(doc),
        opts.dialogTimeoutMs,
        40
      );

      if (!dialogMatch) {
        pressEscape(doc);
        return {
          status: 'failed',
          reason: 'notification_dialog_not_found',
          spaceName,
        };
      }

      const { dialog, options: radioOptions } = dialogMatch;
      const currentOption = radioOptions.find((o) => o.selected) || null;
      const targetOption = radioOptions.find((o) => o.level === opts.targetLevel) || null;

      if (!targetOption) {
        await closeDialogGracefully(doc, dialog);
        return {
          status: 'failed',
          reason: 'target_option_not_found',
          spaceName,
          detectedLevels: radioOptions.map((o) => o.level),
        };
      }

      const currentLevel = currentOption ? currentOption.level : null;
      const decision = ns.shouldChangeNotificationLevel(currentLevel, opts.targetLevel, {
        preserveNone: opts.preserveNone,
      });

      if (!decision.shouldChange) {
        await closeDialogGracefully(doc, dialog);
        return {
          status: 'skipped',
          reason: decision.reason,
          previousLevel: currentLevel,
          appliedLevel: currentLevel,
          spaceName,
        };
      }

      // Click target radio option
      triggerClick(targetOption.element);
      const selectedOk = await waitForCondition(
        doc,
        () => isRadioSelected(targetOption.element),
        opts.selectTimeoutMs,
        30
      );

      if (!selectedOk) {
        await closeDialogGracefully(doc, dialog);
        return {
          status: 'failed',
          reason: 'radio_selection_not_reflected',
          previousLevel: currentLevel,
          spaceName,
        };
      }

      const saveBtn = findDialogButton(dialog, ns.isSaveButtonLabel);
      if (!saveBtn) {
        await closeDialogGracefully(doc, dialog);
        return {
          status: 'failed',
          reason: 'save_button_not_found',
          previousLevel: currentLevel,
          spaceName,
        };
      }

      triggerClick(saveBtn);

      const closed = await waitForCondition(
        doc,
        () => !isElementVisible(dialog),
        opts.closeTimeoutMs,
        40
      );

      if (!closed) {
        // Give one brief moment and still report success if target stayed selected,
        // otherwise close gracefully.
        await sleep(100);
        if (isElementVisible(dialog)) {
          await closeDialogGracefully(doc, dialog);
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
        pressEscape(doc);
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
    findNotificationTrigger,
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
