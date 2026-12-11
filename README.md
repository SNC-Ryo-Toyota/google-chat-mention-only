# Google Chat Space Mention-Only Default

Google Chat（`https://chat.google.com/*`）でスペースを**初めて開いたとき**に、通知設定を自動で **「自分に関連（@メンションのみ）」** へ切り替える Chrome 拡張機能（Manifest V3）です。

## 主な特徴

- **初回アクセス時のみ自動変更**: 一度処理したスペース ID は `chrome.storage.local` に記録するため、あとからユーザーが手動で「すべて」や「なし」に変更しても上書きしません
- **スペースのみ対象**: 1対1 のダイレクトメッセージ（DM）やホーム画面には干渉しません
- **「なし（通知オフ）」を保護**: すでに手動で通知オフにしていたスペースを誤ってオンに戻さない保護オプション（デフォルト ON）を搭載
- **日本語・英語 UI 両対応**: Google Chat の難読化クラス名に依存せず、ARIA 属性と日本語/英語ラベル（「通知」「Notifications」「自分に関連」「For you」等）で操作します
- **ポップアップからいつでも制御**:
  - 自動適用の ON / OFF 切替
  - 適用する通知レベル（`自分に関連（@メンションのみ）` / `なし（通知オフ）`）の選択
  - 現在開いているスペースへの「今すぐ適用」ボタン
  - 処理済みスペース履歴のリセット・直近の動作ログ確認

## インストール手順（macOS / Windows 共通）

### 方法 1: Releases から ZIP をダウンロード（おすすめ・Git 不要）

1. [最新の Releases](https://github.com/SNC-Ryo-Toyota/google-chat-mention-only/releases/latest) を開く
2. **Assets** から `google-chat-mention-only-vX.Y.Z.zip` をダウンロードして展開する
   - 展開したフォルダは Chrome が常に参照するため、削除しない場所（`Documents` 配下など）に配置してください
3. Google Chrome で `chrome://extensions/` を開く
4. 右上の **デベロッパー モード** を ON にする
5. 左上の **パッケージ化されていない拡張機能を読み込む** をクリック
6. 展開した `google-chat-mention-only` フォルダ（`manifest.json` が直下にあるフォルダ）を選択
7. すでに `https://chat.google.com/` を開いている場合は、初回読み込み時のみページをリロードする

### 方法 2: Git Clone して導入（開発者向け）

```bash
git clone https://github.com/SNC-Ryo-Toyota/google-chat-mention-only.git
```

その後、Chrome の `chrome://extensions/` で **デベロッパー モード** を ON にし、クローンしたフォルダを読み込みます。

## アップデート手順

- **ZIP 導入の場合**: 新しい ZIP を同じフォルダへ上書き展開し、`chrome://extensions/` で本拡張機能の更新アイコン（↻）をクリック
- **Git Clone 導入の場合**: `git pull` 後、`chrome://extensions/` で更新アイコン（↻）をクリック

## リリース作成方法（管理者向け）

`manifest.json` の `version` を更新してコミットした後、対応するタグ（例: `v1.1.0`）を push すると GitHub Actions が自動でテスト実行・ZIP パッケージ生成・GitHub Release 作成を行います。

```bash
git tag v1.1.0
git push origin v1.1.0
```

## 仕組みと注意点

Google Chat にはユーザー個人のスペース通知設定を変更する公式 API がないため、未処理スペースを開いた際に画面上のスペースメニュー → 通知ダイアログを短時間で自動操作します。

- ユーザーが別のメニューやダイアログを開いているとき、またはメッセージを入力中のときは実行を延期します
- 同一スペースで自動操作が 3 回連続で失敗した場合はリトライを停止します（無限ループ防止）
- Google Chat の UI 変更などで動作しない場合は、ポップアップ下部の「最近の動作ログ」から失敗理由（`trigger_not_found` / `notifications_menu_item_not_found` / `target_option_not_found` 等）を確認できます

## テストの実行

Node.js 標準のテストランナーで単体テスト・モック DOM による一連の自動操作テストを実行できます。

```bash
node --test tests/*.test.mjs
```
