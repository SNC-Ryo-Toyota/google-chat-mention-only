import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('../src/shared.js');
const domAuto = require('../src/dom-automation.js');

class MockElement {
  constructor(tagName, attrs = {}, text = '') {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attrs = Object.assign({}, attrs);
    this.children = [];
    this.parentElement = null;
    this.ownerDocument = null;
    this.hidden = false;
    this.style = {};
    this._ownText = text;
    this._rect = { top: 20, left: 20, width: 120, height: 32, right: 140, bottom: 52 };
    this._onClick = null;
    this.dispatchedEvents = [];
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (this.ownerDocument && cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get textContent() {
    if (this.children.length === 0) return this._ownText;
    const childTexts = this.children.map((c) => c.textContent).filter(Boolean);
    return [this._ownText, ...childTexts].filter(Boolean).join('\n');
  }

  get innerText() {
    return this.textContent;
  }

  appendChild(child) {
    child.parentElement = this;
    this._assignDoc(child, this.ownerDocument);
    this.children.push(child);
    return child;
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  _assignDoc(node, doc) {
    node.ownerDocument = doc;
    for (const c of node.children) {
      this._assignDoc(c, doc);
    }
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  getBoundingClientRect() {
    return this._rect;
  }

  matches(selector) {
    return selector
      .split(',')
      .map((s) => s.trim())
      .some((part) => this._matchSimple(part));
  }

  _matchSimple(sel) {
    if (sel === 'button') return this.tagName === 'BUTTON';
    if (sel === 'main') return this.tagName === 'MAIN';
    if (sel === 'nav') return this.tagName === 'NAV';
    if (sel === 'h1' || sel === 'h2') return this.tagName === sel.toUpperCase();
    if (sel === 'input[type="radio"]') {
      return this.tagName === 'INPUT' && this.getAttribute('type') === 'radio';
    }
    const roleMatch = sel.match(/^\[role="([^"]+)"\]$/);
    if (roleMatch) return this.getAttribute('role') === roleMatch[1];
    const attrExists = sel.match(/^\[([a-zA-Z0-9_-]+)\]$/);
    if (attrExists) return this.getAttribute(attrExists[1]) !== null;
    return false;
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  dispatchEvent(evt) {
    this.dispatchedEvents.push(evt);
    return true;
  }

  click() {
    if (typeof this._onClick === 'function') {
      this._onClick();
    }
  }
}

class MockDocument {
  constructor() {
    this.documentElement = new MockElement('html');
    this.documentElement.ownerDocument = this;
    this.body = new MockElement('body');
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
    this.defaultView = {
      MouseEvent: function MouseEvent(type, opts) {
        this.type = type;
        Object.assign(this, opts);
      },
      KeyboardEvent: function KeyboardEvent(type, opts) {
        this.type = type;
        Object.assign(this, opts);
      },
    };
  }

  querySelector(sel) {
    return this.documentElement.querySelector(sel);
  }

  querySelectorAll(sel) {
    return this.documentElement.querySelectorAll(sel);
  }

  getElementById(id) {
    const walk = (node) => {
      if (node.getAttribute('id') === id) return node;
      for (const c of node.children) {
        const found = walk(c);
        if (found) return found;
      }
      return null;
    };
    return walk(this.documentElement);
  }
}

function buildJapaneseSpaceMock({ initialSelected = 'all' } = {}) {
  const doc = new MockDocument();
  const main = new MockElement('div', { role: 'main' });
  doc.body.appendChild(main);

  // Header button (space dropdown)
  const spaceBtn = new MockElement('button', {
    'aria-haspopup': 'menu',
    'aria-label': '開発チーム スペースのオプション',
  }, '開発チーム');
  main.appendChild(spaceBtn);

  let savedLevel = initialSelected;
  let dialogOpen = false;
  let activeMenu = null;
  let activeDialog = null;

  function openDialog() {
    activeDialog = new MockElement('div', { role: 'dialog' });
    dialogOpen = true;

    const defs = [
      { key: 'all', text: 'すべて\nすべての新着メッセージとスレッドへの返信に関する通知' },
      { key: 'main', text: '主要な会話\nすべての新しい主要な会話、@メンション、フォロー中のスレッドの返信' },
      { key: 'mentions', text: '自分に関連\n名前リンクとフォロー中のスレッドに対する返信に関する通知' },
      { key: 'none', text: 'なし\n通知なし（あなたの名前リンク付きメッセージについては通知ドットを表示）' },
    ];

    let selectedKey = initialSelected;
    const radios = defs.map((def) => {
      const radio = new MockElement(
        'div',
        { role: 'radio', 'aria-checked': def.key === selectedKey ? 'true' : 'false' },
        def.text
      );
      radio._onClick = () => {
        selectedKey = def.key;
        radios.forEach((r, idx) => {
          r.setAttribute('aria-checked', defs[idx].key === selectedKey ? 'true' : 'false');
        });
      };
      activeDialog.appendChild(radio);
      return radio;
    });

    const cancelBtn = new MockElement('button', {}, 'キャンセル');
    cancelBtn._onClick = () => {
      dialogOpen = false;
      activeDialog.remove();
    };
    const saveBtn = new MockElement('button', {}, '保存');
    saveBtn._onClick = () => {
      savedLevel = selectedKey;
      dialogOpen = false;
      activeDialog.remove();
    };

    activeDialog.appendChild(cancelBtn);
    activeDialog.appendChild(saveBtn);
    doc.body.appendChild(activeDialog);
  }

  spaceBtn._onClick = () => {
    activeMenu = new MockElement('div', { role: 'menu' });
    const item1 = new MockElement('div', { role: 'menuitem' }, 'メンバーを管理');
    const item2 = new MockElement('div', { role: 'menuitem' }, '通知設定');
    item2._onClick = () => {
      activeMenu.remove();
      setTimeout(openDialog, 10);
    };
    activeMenu.appendChild(item1);
    activeMenu.appendChild(item2);
    doc.body.appendChild(activeMenu);
  };

  return {
    doc,
    getSavedLevel: () => savedLevel,
    isDialogOpen: () => dialogOpen,
  };
}

test('applyNotificationSetting switches Japanese space from All to For you (mentions)', async () => {
  const mock = buildJapaneseSpaceMock({ initialSelected: 'all' });
  const result = await domAuto.applyNotificationSetting(mock.doc, {
    targetLevel: 'mentions',
    preserveNone: true,
    menuTimeoutMs: 500,
    dialogTimeoutMs: 500,
  });

  assert.equal(result.status, 'updated');
  assert.equal(result.previousLevel, 'all');
  assert.equal(result.appliedLevel, 'mentions');
  assert.equal(mock.getSavedLevel(), 'mentions');
  assert.equal(mock.isDialogOpen(), false);
});

test('applyNotificationSetting skips when already set to mentions', async () => {
  const mock = buildJapaneseSpaceMock({ initialSelected: 'mentions' });
  const result = await domAuto.applyNotificationSetting(mock.doc, {
    targetLevel: 'mentions',
    preserveNone: true,
    menuTimeoutMs: 500,
    dialogTimeoutMs: 500,
  });

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'already_target');
  assert.equal(mock.getSavedLevel(), 'mentions');
  assert.equal(mock.isDialogOpen(), false);
});

test('applyNotificationSetting preserves None when preserveNone is enabled', async () => {
  const mock = buildJapaneseSpaceMock({ initialSelected: 'none' });
  const result = await domAuto.applyNotificationSetting(mock.doc, {
    targetLevel: 'mentions',
    preserveNone: true,
    menuTimeoutMs: 500,
    dialogTimeoutMs: 500,
  });

  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'preserved_none');
  assert.equal(mock.getSavedLevel(), 'none');
  assert.equal(mock.isDialogOpen(), false);
});

test('applyNotificationSetting handles English UI direct notifications button', async () => {
  const doc = new MockDocument();
  const main = new MockElement('main');
  doc.body.appendChild(main);

  const heading = new MockElement('h1', {}, 'Engineering Space');
  main.appendChild(heading);

  const bellBtn = new MockElement('button', { 'aria-label': 'Notifications' }, '');
  main.appendChild(bellBtn);

  let savedLevel = 'main';
  bellBtn._onClick = () => {
    const dialog = new MockElement('div', { role: 'dialog' });
    const defs = [
      { key: 'all', text: 'All\nNotifications for all new messages' },
      { key: 'main', text: 'Main conversations\nNotifications for all new main conversations and @mentions' },
      { key: 'mentions', text: 'For you\nNotifications for @mentions and replies to threads you follow' },
      { key: 'none', text: 'None\nNo notifications, just an indicator for @mentions' },
    ];
    let selected = savedLevel;
    const radios = defs.map((def) => {
      const r = new MockElement(
        'div',
        { role: 'radio', 'aria-checked': def.key === selected ? 'true' : 'false' },
        def.text
      );
      r._onClick = () => {
        selected = def.key;
        radios.forEach((el, idx) => {
          el.setAttribute('aria-checked', defs[idx].key === selected ? 'true' : 'false');
        });
      };
      dialog.appendChild(r);
      return r;
    });
    const saveBtn = new MockElement('button', {}, 'Save');
    saveBtn._onClick = () => {
      savedLevel = selected;
      dialog.remove();
    };
    dialog.appendChild(saveBtn);
    doc.body.appendChild(dialog);
  };

  const result = await domAuto.applyNotificationSetting(doc, {
    targetLevel: 'mentions',
    preserveNone: true,
    dialogTimeoutMs: 500,
  });

  assert.equal(result.status, 'updated');
  assert.equal(result.previousLevel, 'main');
  assert.equal(result.appliedLevel, 'mentions');
  assert.equal(result.spaceName, 'Engineering Space');
  assert.equal(savedLevel, 'mentions');
});

test('applyNotificationSetting defers when user already has a dialog open', async () => {
  const mock = buildJapaneseSpaceMock({ initialSelected: 'all' });
  const existingDialog = new MockElement('div', { role: 'dialog' }, 'Other dialog');
  mock.doc.body.appendChild(existingDialog);

  const result = await domAuto.applyNotificationSetting(mock.doc, {
    targetLevel: 'mentions',
    force: false,
  });

  assert.equal(result.status, 'deferred');
  assert.equal(result.reason, 'user_ui_open');
});

test('applyNotificationSetting falls back to second candidate button when first menu lacks notifications', async () => {
  const doc = new MockDocument();
  const main = new MockElement('div', { role: 'main' });
  doc.body.appendChild(main);

  // First button has highest score (explicit space options label) but opens a non-notifications menu
  const wrongBtn = new MockElement(
    'button',
    { 'aria-haspopup': 'menu', 'aria-label': 'スペースのオプション' },
    ''
  );
  let wrongClicked = false;
  let wrongMenu = null;
  wrongBtn._onClick = () => {
    wrongClicked = true;
    wrongMenu = new MockElement('div', { role: 'menu' });
    wrongMenu.appendChild(new MockElement('div', { role: 'menuitem' }, 'リンクをコピー'));
    doc.body.appendChild(wrongMenu);
  };
  doc.body.dispatchEvent = (evt) => {
    if (evt && evt.key === 'Escape' && wrongMenu) {
      wrongMenu.remove();
      wrongMenu = null;
    }
    return true;
  };

  // Second button opens the actual notifications menu
  const spaceBtn = new MockElement(
    'button',
    { 'aria-haspopup': 'menu' },
    '開発チーム'
  );
  let savedLevel = 'all';
  spaceBtn._onClick = () => {
    const menu = new MockElement('div', { role: 'menu' });
    const notifItem = new MockElement('div', { role: 'menuitem' }, '通知\nすべて');
    notifItem._onClick = () => {
      menu.remove();
      const dialog = new MockElement('div', { role: 'dialog' });
      const rAll = new MockElement('div', { role: 'radio', 'aria-checked': 'true' }, 'すべて');
      const rMentions = new MockElement(
        'div',
        { role: 'radio', 'aria-checked': 'false' },
        '自分に関連'
      );
      rMentions._onClick = () => {
        rAll.setAttribute('aria-checked', 'false');
        rMentions.setAttribute('aria-checked', 'true');
      };
      const saveBtn = new MockElement('button', {}, '保存');
      saveBtn._onClick = () => {
        savedLevel = 'mentions';
        dialog.remove();
      };
      dialog.appendChild(rAll);
      dialog.appendChild(rMentions);
      dialog.appendChild(saveBtn);
      doc.body.appendChild(dialog);
    };
    menu.appendChild(notifItem);
    doc.body.appendChild(menu);
  };

  main.appendChild(wrongBtn);
  main.appendChild(spaceBtn);

  const result = await domAuto.applyNotificationSetting(doc, {
    targetLevel: 'mentions',
    menuTimeoutMs: 120,
    dialogTimeoutMs: 500,
  });

  assert.equal(wrongClicked, true);
  assert.equal(result.status, 'updated');
  assert.equal(savedLevel, 'mentions');
});

test('detectConversationKindFromDom distinguishes space vs dm via data-group-id and tabs', () => {
  const dmDoc = new MockDocument();
  const dmMain = new MockElement('main');
  dmMain.appendChild(new MockElement('div', { 'data-group-id': 'dm/XYZ12345' }));
  dmDoc.body.appendChild(dmMain);
  assert.equal(domAuto.detectConversationKindFromDom(dmDoc, 'XYZ12345').kind, 'dm');

  const spaceDoc = new MockDocument();
  const spaceMain = new MockElement('main');
  spaceMain.appendChild(new MockElement('div', { role: 'tab' }, 'チャット'));
  spaceMain.appendChild(new MockElement('div', { role: 'tab' }, 'タスク'));
  spaceDoc.body.appendChild(spaceMain);
  assert.equal(domAuto.detectConversationKindFromDom(spaceDoc, 'AAQAB999').kind, 'space');
});

test('handles real chat.google.com layout where space header sits outside [role="main"]', async () => {
  const doc = new MockDocument();

  const makeEl = (tag, attrs, text, rect) => {
    const el = new MockElement(tag, attrs, text);
    el._rect = Object.assign({ width: 100, height: 32 }, rect);
    el._rect.right = el._rect.left + el._rect.width;
    el._rect.bottom = el._rect.top + el._rect.height;
    return el;
  };

  // Global top bar (top: 8..16)
  doc.body.appendChild(
    makeEl('div', { role: 'button', 'aria-label': 'メインメニュー', 'aria-expanded': 'true' }, '', {
      top: 8,
      left: 20,
    })
  );
  doc.body.appendChild(
    makeEl('c-wiz', { role: 'button', 'aria-label': 'サポート', 'aria-haspopup': 'true' }, '', {
      top: 12,
      left: 855,
    })
  );

  // Left sidebar outside [role="navigation"] (left: 16..34)
  doc.body.appendChild(
    makeEl('button', {}, '新しいチャット', { top: 66, left: 16 })
  );
  doc.body.appendChild(
    makeEl('div', { role: 'button', 'aria-expanded': 'false' }, 'ダイレクト メッセージ', {
      top: 172,
      left: 34,
    })
  );

  // Space header OUTSIDE [role="main"] (top: 72..80, left: 488..1169)
  doc.body.appendChild(
    makeEl('button', { 'aria-label': '戻る' }, '', { top: 78, left: 488, width: 32 })
  );
  const spaceTitleBtn = makeEl(
    'button',
    { 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    'org_tech-as-oms-nuroチーム',
    { top: 72, left: 524, width: 220 }
  );
  doc.body.appendChild(spaceTitleBtn);

  const moreOptionsBtn = makeEl(
    'button',
    { 'aria-label': 'その他のオプション', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    '',
    { top: 72, left: 983, width: 32 }
  );
  let moreOptionsClicked = false;
  moreOptionsBtn._onClick = () => {
    moreOptionsClicked = true;
  };
  doc.body.appendChild(moreOptionsBtn);

  doc.body.appendChild(
    makeEl('button', { 'aria-label': 'メンバーパネル, 7 人のメンバー', 'aria-expanded': 'false' }, '', {
      top: 76,
      left: 1009,
      width: 32,
    })
  );
  doc.body.appendChild(
    makeEl('button', { 'aria-label': 'ボード', 'aria-expanded': 'false' }, '', {
      top: 76,
      left: 1169,
      width: 32,
    })
  );

  // [role="main"] wraps ONLY the scrollable message feed
  const main = makeEl('div', { role: 'main' }, '', {
    top: 120,
    left: 480,
    width: 720,
    height: 600,
  });
  main.appendChild(new MockElement('div', { 'data-group-id': 'space/AAQAREAL123' }));
  // Message-level buttons inside [role="main"] (must NOT be selected as header triggers)
  main.appendChild(
    makeEl('button', { 'aria-label': 'リアクションを追加' }, '', { top: 25, left: 1015, width: 28 })
  );
  main.appendChild(
    makeEl('button', { 'aria-label': 'その他のオプション', 'aria-haspopup': 'menu' }, '', {
      top: 25,
      left: 1050,
      width: 28,
    })
  );
  doc.body.appendChild(main);

  // Wire space title dropdown menu -> Notifications -> Dialog
  let savedLevel = 'all';
  spaceTitleBtn._onClick = () => {
    const menu = new MockElement('div', { role: 'menu' });
    const notifItem = new MockElement('div', { role: 'menuitem' }, 'notifications_active\n通知');
    notifItem._onClick = () => {
      menu.remove();
      const dialog = new MockElement('div', { role: 'dialog' });
      const rAll = new MockElement('div', { role: 'radio', 'aria-checked': 'true' }, 'すべて');
      const rMentions = new MockElement('div', { role: 'radio', 'aria-checked': 'false' }, '自分に関連');
      rMentions._onClick = () => {
        rAll.setAttribute('aria-checked', 'false');
        rMentions.setAttribute('aria-checked', 'true');
      };
      const saveBtn = new MockElement('button', {}, '保存');
      saveBtn._onClick = () => {
        savedLevel = 'mentions';
        dialog.remove();
      };
      dialog.appendChild(rAll);
      dialog.appendChild(rMentions);
      dialog.appendChild(saveBtn);
      doc.body.appendChild(dialog);
    };
    menu.appendChild(notifItem);
    doc.body.appendChild(menu);
  };

  assert.deepEqual(domAuto.detectConversationKindFromDom(doc, 'AAQAREAL123'), {
    kind: 'space',
    id: 'AAQAREAL123',
  });
  assert.equal(domAuto.detectSpaceName(doc), 'org_tech-as-oms-nuroチーム');

  const candidates = domAuto.findNotificationTriggerCandidates(doc);
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].element, spaceTitleBtn);
  assert.equal(candidates[1].element, moreOptionsBtn);

  const result = await domAuto.applyNotificationSetting(doc, {
    targetLevel: 'mentions',
    menuTimeoutMs: 500,
    dialogTimeoutMs: 500,
  });

  assert.equal(result.status, 'updated');
  assert.equal(result.spaceName, 'org_tech-as-oms-nuroチーム');
  assert.equal(savedLevel, 'mentions');
  assert.equal(moreOptionsClicked, false);
});
