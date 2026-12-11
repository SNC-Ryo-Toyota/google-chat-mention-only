(function (root) {
  'use strict';

  const VALID_TARGET_LEVELS = new Set(['mentions', 'none']);

  const DEFAULT_STORAGE = Object.freeze({
    enabled: true,
    targetLevel: 'mentions',
    preserveNone: true,
    showToast: true,
    processedSpaces: Object.freeze({}),
    recentLogs: Object.freeze([]),
  });

  const TARGET_LEVEL_OPTIONS = Object.freeze([
    Object.freeze({
      value: 'mentions',
      label: '自分に関連（@メンションのみ）',
      shortLabel: '自分に関連 (@メンション)',
      hint: '自分宛の @メンションとフォロー中スレッドの返信のみ通知',
    }),
    Object.freeze({
      value: 'none',
      label: 'なし（通知オフ）',
      shortLabel: 'なし (通知オフ)',
      hint: '通知を完全にオフ（@メンション時はドット表示のみ）',
    }),
  ]);

  const MAX_RECENT_LOGS = 20;

  function normalizeText(value) {
    if (typeof value !== 'string') return '';
    return value
      .replace(/\u3000/g, ' ')
      .replace(/[\r\n\t]+/g, '\n')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  function normalizeInlineText(value) {
    return normalizeText(value).replace(/\n+/g, ' ').trim();
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : true,
      targetLevel: VALID_TARGET_LEVELS.has(src.targetLevel)
        ? src.targetLevel
        : 'mentions',
      preserveNone:
        typeof src.preserveNone === 'boolean' ? src.preserveNone : true,
      showToast: typeof src.showToast === 'boolean' ? src.showToast : true,
    };
  }

  function extractSpaceIdFromGroupId(groupId) {
    if (typeof groupId !== 'string') return null;
    const match = groupId.trim().match(/^space\/([A-Za-z0-9_-]{4,})$/);
    return match ? match[1] : null;
  }

  const RESERVED_CHAT_SEGMENTS = new Set([
    'home',
    'mentions',
    'starred',
    'welcome',
    'search',
    'settings',
    'shortcuts',
    'apps',
    'spaces',
    'board',
    'dm',
    'dms',
    'direct',
    'activity',
    'unread',
    'drafts',
    'threads',
    'frame',
    'world',
  ]);

  function extractConversationFromUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (_err) {
      return null;
    }

    if (parsed.hostname !== 'chat.google.com') return null;

    const path = parsed.pathname || '';
    const hash = parsed.hash || '';

    // 1. Explicit space URL patterns
    const explicitSpacePatterns = [
      /\/(?:u\/\d+\/)?room\/([A-Za-z0-9_-]{4,})(?:\/|$)/,
      /\/(?:u\/\d+\/)?(?:app\/)?(?:chat\/)?space\/([A-Za-z0-9_-]{4,})(?:\/|$)/,
    ];
    for (const pattern of explicitSpacePatterns) {
      const m = path.match(pattern);
      if (m) return { id: m[1], kind: 'space' };
    }

    const explicitHashSpace = hash.match(
      /^#(?:chat\/)?(?:space|room)\/([A-Za-z0-9_-]{4,})(?:\/|$)/
    );
    if (explicitHashSpace) {
      return { id: explicitHashSpace[1], kind: 'space' };
    }

    // 2. Explicit DM URL patterns
    const explicitDmPath = path.match(
      /\/(?:u\/\d+\/)?(?:app\/)?(?:chat\/)?dm\/([A-Za-z0-9_-]{4,})(?:\/|$)/
    );
    if (explicitDmPath) {
      return { id: explicitDmPath[1], kind: 'dm' };
    }
    const explicitHashDm = hash.match(/^#(?:chat\/)?dm\/([A-Za-z0-9_-]{4,})(?:\/|$)/);
    if (explicitHashDm) {
      return { id: explicitHashDm[1], kind: 'dm' };
    }

    // 3. Unified Google Chat URL format:
    //    https://chat.google.com/app/chat/<ID>
    //    https://chat.google.com/u/0/app/chat/<ID>
    //    https://chat.google.com/u/0/app/chat/<ID>/<THREAD_ID>
    const unifiedPath = path.match(
      /\/(?:u\/\d+\/)?app\/chat\/([A-Za-z0-9_-]{4,})(?:\/|$)/
    );
    if (unifiedPath && !RESERVED_CHAT_SEGMENTS.has(unifiedPath[1].toLowerCase())) {
      return { id: unifiedPath[1], kind: 'unknown' };
    }

    const unifiedHash = hash.match(/^#chat\/([A-Za-z0-9_-]{4,})(?:\/|$)/);
    if (unifiedHash && !RESERVED_CHAT_SEGMENTS.has(unifiedHash[1].toLowerCase())) {
      return { id: unifiedHash[1], kind: 'unknown' };
    }

    return null;
  }

  function extractSpaceIdFromUrl(rawUrl) {
    const conv = extractConversationFromUrl(rawUrl);
    if (!conv || conv.kind === 'dm') return null;
    return conv.id;
  }

  function getFirstLineLower(rawText) {
    const normalized = normalizeText(rawText);
    if (!normalized) return '';
    return normalized.split('\n')[0].trim().toLowerCase();
  }

  const OPTION_TITLE_PATTERNS = Object.freeze({
    none: [
      /^なし$/,
      /^通知オフ$/,
      /^通知なし$/,
      /^オフ$/,
      /^ミュート$/,
      /^none$/,
      /^notifications?\s+off$/,
      /^off$/,
    ],
    mentions: [
      /^自分に関連$/,
      /^自分$/,
      /^自分宛(?:て)?(?:のみ)?$/,
      /^フォロー中$/,
      /^自分へのメンション(?:のみ)?$/,
      /^@?メンション(?:のみ)?$/,
      /^名前リンク(?:のみ)?$/,
      /^通知を減らす$/,
      /^for\s+you$/,
      /^following$/,
      /^only\s+@?mentions$/,
      /^@?mentions\s+only$/,
      /^notify\s+less$/,
    ],
    main: [
      /^主要な会話$/,
      /^メインの会話$/,
      /^main\s+conversations?$/,
    ],
    all: [
      /^すべて$/,
      /^すべての通知$/,
      /^すべてのメッセージ$/,
      /^常に通知$/,
      /^すべて通知$/,
      /^all$/,
      /^all\s+notifications$/,
      /^all\s+messages$/,
      /^notify\s+always$/,
    ],
  });

  function classifyNotificationOption(rawText) {
    const normalized = normalizeText(rawText);
    if (!normalized) return null;

    const lines = normalized.split('\n');
    const firstLine = lines[0].trim().toLowerCase();
    const fullLower = normalized.replace(/\n+/g, ' ').toLowerCase();

    // 1. Exact title match on the first line (most reliable)
    for (const level of ['none', 'mentions', 'main', 'all']) {
      if (OPTION_TITLE_PATTERNS[level].some((re) => re.test(firstLine))) {
        return level;
      }
    }

    // 2. Prefix title match (when title and description are concatenated on one line)
    const prefixPatterns = [
      ['none', /^(?:なし|通知オフ|通知なし|none|notifications?\s+off)(?:[\s:：・\-–—]|$)/],
      [
        'mentions',
        /^(?:自分に関連|自分へのメンション|フォロー中|@?メンションのみ|通知を減らす|for\s+you|following|only\s+@?mentions|notify\s+less)(?:[\s:：・\-–—]|$)/,
      ],
      ['main', /^(?:主要な会話|メインの会話|main\s+conversations?)(?:[\s:：・\-–—]|$)/],
      [
        'all',
        /^(?:すべての通知|すべて|常に通知|all\s+notifications|notify\s+always|all)(?:[\s:：・\-–—]|$)/,
      ],
    ];
    for (const [level, re] of prefixPatterns) {
      if (re.test(fullLower)) {
        return level;
      }
    }

    // 3. Description-based fallback (order matters: check none and main before mentions/all)
    if (
      /(?:通知なし|通知を受け取らない|no\s+notifications|just\s+an?\s+(?:indicator|dot))/.test(
        fullLower
      )
    ) {
      return 'none';
    }

    if (/(?:主要な会話|メインの会話|main\s+conversations?)/.test(fullLower)) {
      return 'main';
    }

    if (
      /(?:すべての新着メッセージ|すべての新規メッセージ|新着メッセージと.*返信|all\s+new\s+messages)/.test(
        fullLower
      )
    ) {
      return 'all';
    }

    if (
      /(?:名前リンク|@?メンション|@?mentions|フォロー中のスレッド|threads\s+you\s+follow)/.test(
        fullLower
      )
    ) {
      return 'mentions';
    }

    return null;
  }

  function isNotificationsMenuLabel(rawText) {
    const normalized = normalizeText(rawText);
    if (!normalized) return false;

    const lines = normalized
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean);

    const full = lines.join(' ');
    const excluded = [
      'メール',
      'リアクション',
      '通知音',
      'デスクトップ',
      'ブラウザ',
      'email',
      'reaction',
      'sound',
      'desktop',
      'browser',
    ];
    if (excluded.some((word) => full.includes(word))) {
      return false;
    }

    return lines.some(
      (line) =>
        /^(?:notifications?(?:_[a-z]+)?\s+)?(?:通知設定|通知を管理|通知のカスタマイズ|通知|お知らせ|notifications?|notification\s+settings?|manage\s+notifications?)(?:[\s:：・\-–—(（]|$)/.test(
          line
        ) ||
        /(?:スペースの通知|会話の通知|space\s+notifications?|conversation\s+notifications?)/.test(
          line
        ) ||
        /(?:^|[\s:：・\-–—])(?:通知設定|通知を管理|通知)(?:$|[\s:：・\-–—(（])/.test(line)
    );
  }

  function isSaveButtonLabel(rawText) {
    const text = normalizeInlineText(rawText).toLowerCase();
    return /^(?:保存|適用|完了|save|apply|done)$/.test(text);
  }

  function isCancelButtonLabel(rawText) {
    const text = normalizeInlineText(rawText).toLowerCase();
    return /^(?:キャンセル|閉じる|cancel|close)$/.test(text);
  }

  function isExcludedHeaderControlLabel(rawText) {
    const text = normalizeInlineText(rawText).toLowerCase();
    if (!text) return false;
    return /(?:google\s*アプリ|google\s*apps|google\s*アカウント|google\s*account|ステータス|status|アクティブ|active|サイレント|do\s+not\s+disturb|検索|search|ヘルプ|サポート|help|support|チャットを新規作成|新しいチャット|new\s+chat|ショートカット|shortcuts?|ダイレクト\s*メッセージ|direct\s+messages?|メイン\s*メニュー|main\s+menu|gemini|studio|戻る|back$|ポップアップで開く|open\s+in\s+pop|meet\s*のリンク|send\s+a\s+meet|リアクション|reaction|宛にメッセージを送信|設定$|settings$)/.test(
      text
    );
  }

  function shouldChangeNotificationLevel(currentLevel, targetLevel, options) {
    const preserveNone =
      !options || typeof options.preserveNone !== 'boolean'
        ? true
        : options.preserveNone;

    if (currentLevel === targetLevel) {
      return { shouldChange: false, reason: 'already_target' };
    }

    if (preserveNone && currentLevel === 'none' && targetLevel !== 'none') {
      return { shouldChange: false, reason: 'preserved_none' };
    }

    return { shouldChange: true, reason: 'needs_update' };
  }

  function getTargetLevelLabel(level) {
    const found = TARGET_LEVEL_OPTIONS.find((o) => o.value === level);
    return found ? found.shortLabel : level;
  }

  function appendLog(existingLogs, entry, maxEntries) {
    const limit = typeof maxEntries === 'number' && maxEntries > 0 ? maxEntries : MAX_RECENT_LOGS;
    const list = Array.isArray(existingLogs) ? existingLogs.slice() : [];
    list.unshift(
      Object.assign(
        {
          timestamp: Date.now(),
        },
        entry
      )
    );
    return list.slice(0, limit);
  }

  const shared = {
    VALID_TARGET_LEVELS,
    DEFAULT_STORAGE,
    TARGET_LEVEL_OPTIONS,
    MAX_RECENT_LOGS,
    normalizeText,
    normalizeInlineText,
    normalizeSettings,
    extractSpaceIdFromGroupId,
    extractConversationFromUrl,
    extractSpaceIdFromUrl,
    getFirstLineLower,
    classifyNotificationOption,
    isNotificationsMenuLabel,
    isSaveButtonLabel,
    isCancelButtonLabel,
    isExcludedHeaderControlLabel,
    shouldChangeNotificationLevel,
    getTargetLevelLabel,
    appendLog,
  };

  root.GoogleChatMentionOnly = Object.assign(
    root.GoogleChatMentionOnly || {},
    shared
  );

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = shared;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
