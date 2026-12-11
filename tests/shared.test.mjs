import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const shared = require('../src/shared.js');

test('extractSpaceIdFromUrl extracts IDs from Google Chat space URLs only', () => {
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/room/AAAA1234_xyz'),
    'AAAA1234_xyz'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/room/AAAA1234_xyz/thread999'),
    'AAAA1234_xyz'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/app/chat/space/BBBB-5678'),
    'BBBB-5678'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/1/#chat/space/CCCC9012'),
    'CCCC9012'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/app/chat/space/DDDD3456/thread1'),
    'DDDD3456'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/app/chat/AAQAB1234xyz'),
    'AAQAB1234xyz'
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/app/chat/AAQAB1234xyz/thread1'),
    'AAQAB1234xyz'
  );
  assert.deepEqual(
    shared.extractConversationFromUrl('https://chat.google.com/app/chat/AAQAB1234xyz'),
    { id: 'AAQAB1234xyz', kind: 'unknown' }
  );
  assert.deepEqual(
    shared.extractConversationFromUrl('https://chat.google.com/u/0/app/chat/dm/DM123456'),
    { id: 'DM123456', kind: 'dm' }
  );

  // DMs, Home, Mentions, and non-chat hosts must be ignored
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/app/chat/dm/DM123456'),
    null
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/#chat/dm/DM123456'),
    null
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/app/chat/home'),
    null
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://chat.google.com/u/0/app/chat/mentions'),
    null
  );
  assert.equal(
    shared.extractSpaceIdFromUrl('https://mail.google.com/mail/u/0/#chat/space/AAAA1234'),
    null
  );
});

test('extractSpaceIdFromGroupId distinguishes spaces from DMs', () => {
  assert.equal(shared.extractSpaceIdFromGroupId('space/AAAA_1234'), 'AAAA_1234');
  assert.equal(shared.extractSpaceIdFromGroupId('dm/BBBB_5678'), null);
  assert.equal(shared.extractSpaceIdFromGroupId(''), null);
});

test('classifyNotificationOption classifies Japanese space notification options accurately', () => {
  assert.equal(
    shared.classifyNotificationOption(
      'すべて\nすべての新着メッセージとスレッドへの返信に関する通知'
    ),
    'all'
  );
  assert.equal(
    shared.classifyNotificationOption(
      '主要な会話\nすべての新しい主要な会話、@メンション、フォロー中のスレッドの返信'
    ),
    'main'
  );
  assert.equal(
    shared.classifyNotificationOption(
      '自分に関連\n名前リンクとフォロー中のスレッドに対する返信に関する通知'
    ),
    'mentions'
  );
  assert.equal(
    shared.classifyNotificationOption(
      'フォロー中\nフォロー中のスレッドに対する返信と名前リンクに関する通知'
    ),
    'mentions'
  );
  assert.equal(
    shared.classifyNotificationOption(
      'なし\n通知なし（あなたの名前リンク付きメッセージについては通知ドットを表示）'
    ),
    'none'
  );
  assert.equal(
    shared.classifyNotificationOption('通知オフ\n@メンション時はドットのみ表示'),
    'none'
  );
});

test('classifyNotificationOption classifies English space notification options accurately', () => {
  assert.equal(
    shared.classifyNotificationOption(
      'All\nNotifications for all new messages and replies to threads'
    ),
    'all'
  );
  assert.equal(
    shared.classifyNotificationOption(
      'Main conversations\nNotifications for all new main conversations, @mentions, and replies to threads you follow'
    ),
    'main'
  );
  assert.equal(
    shared.classifyNotificationOption(
      'For you\nNotifications for @mentions and replies to threads you follow'
    ),
    'mentions'
  );
  assert.equal(
    shared.classifyNotificationOption(
      'None\nNo notifications, just an indicator for @mentions'
    ),
    'none'
  );
  assert.equal(shared.classifyNotificationOption('Notify less'), 'mentions');
  assert.equal(shared.classifyNotificationOption('Notifications off'), 'none');
});

test('isNotificationsMenuLabel matches notifications menu items without false positives', () => {
  assert.equal(shared.isNotificationsMenuLabel('通知'), true);
  assert.equal(shared.isNotificationsMenuLabel('通知設定'), true);
  assert.equal(shared.isNotificationsMenuLabel('通知\nすべて'), true);
  assert.equal(shared.isNotificationsMenuLabel('通知: すべて'), true);
  assert.equal(shared.isNotificationsMenuLabel('通知を管理'), true);
  assert.equal(shared.isNotificationsMenuLabel('notifications_active 通知'), true);
  assert.equal(shared.isNotificationsMenuLabel('notifications\n通知設定'), true);
  assert.equal(shared.isNotificationsMenuLabel('お知らせ'), true);
  assert.equal(shared.isNotificationsMenuLabel('Notifications'), true);
  assert.equal(shared.isNotificationsMenuLabel('Notifications: All'), true);
  assert.equal(shared.isNotificationsMenuLabel('Notification settings'), true);

  assert.equal(shared.isNotificationsMenuLabel('メール通知'), false);
  assert.equal(shared.isNotificationsMenuLabel('リアクションの通知'), false);
  assert.equal(shared.isNotificationsMenuLabel('Email notifications'), false);
  assert.equal(shared.isNotificationsMenuLabel('Notification sounds'), false);
});

test('shouldChangeNotificationLevel respects target and preserveNone option', () => {
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('all', 'mentions', { preserveNone: true }),
    { shouldChange: true, reason: 'needs_update' }
  );
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('main', 'mentions', { preserveNone: true }),
    { shouldChange: true, reason: 'needs_update' }
  );
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('mentions', 'mentions', { preserveNone: true }),
    { shouldChange: false, reason: 'already_target' }
  );
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('none', 'mentions', { preserveNone: true }),
    { shouldChange: false, reason: 'preserved_none' }
  );
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('none', 'mentions', { preserveNone: false }),
    { shouldChange: true, reason: 'needs_update' }
  );
  assert.deepEqual(
    shared.shouldChangeNotificationLevel('mentions', 'none', { preserveNone: true }),
    { shouldChange: true, reason: 'needs_update' }
  );
});
