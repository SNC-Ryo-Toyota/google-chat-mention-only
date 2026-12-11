(function () {
  'use strict';

  const ns = window.GoogleChatMentionOnly;
  if (!ns) return;

  const enabledToggle = document.getElementById('enabled-toggle');
  const targetFieldset = document.getElementById('target-fieldset');
  const targetOptionsContainer = document.getElementById('target-options');
  const preserveNoneCheck = document.getElementById('preserve-none-check');
  const preserveNoneLabel = document.getElementById('preserve-none-label');
  const showToastCheck = document.getElementById('show-toast-check');
  const spaceBadge = document.getElementById('space-badge');
  const spaceNameEl = document.getElementById('space-name');
  const applyNowBtn = document.getElementById('apply-now-btn');
  const processedCountEl = document.getElementById('processed-count');
  const resetHistoryBtn = document.getElementById('reset-history-btn');
  const logsListEl = document.getElementById('logs-list');
  const saveStatusEl = document.getElementById('save-status');

  let currentSettings = ns.normalizeSettings(ns.DEFAULT_STORAGE);
  let processedSpaces = {};
  let recentLogs = [];
  let activeTabId = null;
  let statusTimer = null;

  function showSaveStatus(text) {
    saveStatusEl.textContent = text;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      saveStatusEl.textContent = '';
    }, 1800);
  }

  function renderTargetOptions() {
    targetOptionsContainer.innerHTML = '';

    for (const opt of ns.TARGET_LEVEL_OPTIONS) {
      const label = document.createElement('label');
      label.className = 'option-item';
      if (currentSettings.targetLevel === opt.value) {
        label.classList.add('is-selected');
      }

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'target-level';
      input.value = opt.value;
      input.checked = currentSettings.targetLevel === opt.value;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        currentSettings.targetLevel = opt.value;
        saveSettings();
      });

      const textWrap = document.createElement('div');
      textWrap.className = 'option-text';

      const title = document.createElement('span');
      title.className = 'option-label';
      title.textContent = opt.label;

      const hint = document.createElement('span');
      hint.className = 'option-hint';
      hint.textContent = opt.hint;

      textWrap.appendChild(title);
      textWrap.appendChild(hint);
      label.appendChild(input);
      label.appendChild(textWrap);
      targetOptionsContainer.appendChild(label);
    }
  }

  function formatStatusLabel(log) {
    if (log.status === 'updated') {
      return `変更済み → ${ns.getTargetLevelLabel(log.appliedLevel)}`;
    }
    if (log.status === 'skipped') {
      if (log.reason === 'already_target') return 'スキップ（すでに設定済み）';
      if (log.reason === 'preserved_none') return 'スキップ（「なし」を保護）';
      return `スキップ (${log.reason || '-'})`;
    }
    if (log.status === 'failed') {
      return `失敗 (${log.reason || 'unknown'})`;
    }
    return log.status;
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${mi}`;
  }

  function renderLogs() {
    logsListEl.innerHTML = '';
    if (!recentLogs.length) {
      const li = document.createElement('li');
      li.className = 'log-item';
      li.textContent = 'まだ実行履歴はありません。';
      logsListEl.appendChild(li);
      return;
    }

    for (const log of recentLogs.slice(0, 10)) {
      const li = document.createElement('li');
      li.className = 'log-item';
      if (log.status === 'failed') li.classList.add('is-error');

      const title = document.createElement('div');
      const namePart = log.spaceName || log.spaceId || '(不明なスペース)';
      title.textContent = `${namePart}: ${formatStatusLabel(log)}`;

      const meta = document.createElement('div');
      meta.className = 'log-meta';
      meta.textContent = formatTime(log.timestamp);

      li.appendChild(title);
      if (log.debug) {
        const debugEl = document.createElement('div');
        debugEl.className = 'log-meta';
        debugEl.textContent = log.debug;
        li.appendChild(debugEl);
      }
      li.appendChild(meta);
      logsListEl.appendChild(li);
    }
  }

  function renderUI() {
    enabledToggle.checked = currentSettings.enabled;
    targetFieldset.disabled = !currentSettings.enabled;
    preserveNoneCheck.checked = currentSettings.preserveNone;
    showToastCheck.checked = currentSettings.showToast;

    const disablePreserveNone =
      !currentSettings.enabled || currentSettings.targetLevel === 'none';
    preserveNoneCheck.disabled = disablePreserveNone;
    preserveNoneLabel.classList.toggle('is-disabled', disablePreserveNone);

    renderTargetOptions();

    const count = Object.keys(processedSpaces).length;
    processedCountEl.textContent = `処理済みスペース: ${count} 件`;
    resetHistoryBtn.disabled = count === 0;

    renderLogs();
  }

  function saveSettings() {
    renderUI();
    chrome.storage.local.set(
      {
        enabled: currentSettings.enabled,
        targetLevel: currentSettings.targetLevel,
        preserveNone: currentSettings.preserveNone,
        showToast: currentSettings.showToast,
      },
      () => {
        if (chrome.runtime && chrome.runtime.lastError) return;
        showSaveStatus('保存しました');
      }
    );
  }

  function refreshActiveSpaceStatus() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== 'number') {
        setNoSpaceState();
        return;
      }
      activeTabId = tab.id;

      chrome.tabs.sendMessage(activeTabId, { type: 'GET_SPACE_STATUS' }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.spaceId) {
          setNoSpaceState();
          return;
        }

        spaceNameEl.textContent = resp.spaceName || `スペース (${resp.spaceId})`;

        if (!resp.hasTrigger) {
          spaceBadge.textContent = 'ヘッダー待機中';
          spaceBadge.className = 'badge is-pending';
          applyNowBtn.disabled = false;
          return;
        }

        applyNowBtn.disabled = false;

        if (resp.isProcessed) {
          spaceBadge.textContent = '処理済み';
          spaceBadge.className = 'badge is-done';
        } else {
          spaceBadge.textContent = '未処理';
          spaceBadge.className = 'badge is-pending';
        }
      });
    });
  }

  function setNoSpaceState() {
    spaceBadge.textContent = 'スペース外';
    spaceBadge.className = 'badge';
    spaceNameEl.textContent = 'Google Chat のスペースを開くと操作できます';
    applyNowBtn.disabled = true;
  }

  function loadAll() {
    chrome.storage.local.get(ns.DEFAULT_STORAGE, (items) => {
      const merged = Object.assign({}, ns.DEFAULT_STORAGE, items || {});
      currentSettings = ns.normalizeSettings(merged);
      processedSpaces =
        merged.processedSpaces && typeof merged.processedSpaces === 'object'
          ? merged.processedSpaces
          : {};
      recentLogs = Array.isArray(merged.recentLogs) ? merged.recentLogs : [];
      renderUI();
      refreshActiveSpaceStatus();
    });
  }

  enabledToggle.addEventListener('change', () => {
    currentSettings.enabled = enabledToggle.checked;
    saveSettings();
  });

  preserveNoneCheck.addEventListener('change', () => {
    currentSettings.preserveNone = preserveNoneCheck.checked;
    saveSettings();
  });

  showToastCheck.addEventListener('change', () => {
    currentSettings.showToast = showToastCheck.checked;
    saveSettings();
  });

  applyNowBtn.addEventListener('click', () => {
    if (typeof activeTabId !== 'number') return;
    applyNowBtn.disabled = true;
    applyNowBtn.textContent = '適用中...';

    chrome.tabs.sendMessage(activeTabId, { type: 'APPLY_CURRENT_SPACE' }, (resp) => {
      applyNowBtn.textContent = 'このスペースに今すぐ適用';

      if (chrome.runtime.lastError || !resp || !resp.result) {
        showSaveStatus('スペース画面へ接続できませんでした');
        refreshActiveSpaceStatus();
        return;
      }

      const r = resp.result;
      if (r.status === 'updated') {
        showSaveStatus('通知設定を更新しました');
      } else if (r.status === 'skipped' && r.reason === 'already_target') {
        showSaveStatus('すでに同じ設定です');
      } else {
        showSaveStatus(`失敗: ${r.reason || r.status}`);
      }

      loadAll();
    });
  });

  resetHistoryBtn.addEventListener('click', () => {
    chrome.storage.local.set({ processedSpaces: {} }, () => {
      if (chrome.runtime && chrome.runtime.lastError) return;
      processedSpaces = {};
      renderUI();
      refreshActiveSpaceStatus();
      showSaveStatus('履歴をリセットしました');
    });
  });

  loadAll();
})();
