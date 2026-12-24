# 公開・運用時のセキュリティ設定

## 公開してよい設定と、公開してはいけない設定

- `js/config.js` の Firebase Web API キー、プロジェクトID、アプリIDは公開クライアント用です。秘密鍵ではありませんが、Google Cloud の API キー制限と Firebase Authentication の承認済みドメインを設定してください。
- 公開サイトの送信元 `staohcsis.github.io` は Firebase Authentication の承認済みドメインに登録済みです。友達だけが Google の同意画面で止まる場合は、Google Cloud の OAuth 同意画面がテスト中でないか、対象ユーザーがテストユーザーに登録されているかを確認してください。
- GitHub Pages は Firebase Hosting ではないため、標準の Google ログインはモバイルを含めポップアップを使用します。`authDomain` が別オリジンのままリダイレクトを使うと、第三者ストレージを制限するブラウザーで認証後にログイン画面へ戻ることがあります。ポップアップが開かない場合はブラウザーの設定を確認するか、アプリ内ブラウザーではなく Safari / Chrome で公開サイトを開いてください。`ISMusicConfig.authRedirectEnabled` は通常 `false` のままにし、同一オリジンで Firebase 認証ヘルパーを配信するプロキシ・静的ホスティングと、対応する `authDomain`・OAuth リダイレクトURIを設定した場合にのみ `true` にしてください。詳細は [Firebase のリダイレクト認証のベストプラクティス](https://firebase.google.com/docs/auth/web/redirect-best-practices) を参照してください。
- Drive API キーは公開ファイルの取得用です。必要な API と Web サイトのリファラーに制限してください。非公開ファイルの認可には使用できません。
- サービスアカウント秘密鍵、OAuth クライアントシークレット、管理者トークン、環境固有の秘密はリポジトリに追加しないでください。公開済みの秘密情報は削除だけでなく、無効化・再発行してください。
- 再生音量は同じブラウザーのローカルストレージに保存し、ログイン中のアカウントや端末間では同期しません。未保存時は 80% です。
- Google 認証は Firebase のローカル永続化を使用します。認証・カタログ同期を待っている間やオフライン時は、端末にダウンロード済みの楽曲だけを表示・再生します。音源と曲情報は端末の IndexedDB / OPFS に保存され、クラウドへの投稿・編集・承認はオフライン時に実行できません。HTTPS で一度開くと Service Worker がアプリ本体を保存し、次回のオフライン起動にも対応します。
- 楽曲・アーティスト・アルバムのカタログは `localStorage` ではなく IndexedDB の `catalog` に保存します。旧 `ismusic_v3_data` / `ismusic_v2_data` は移行後に削除します。画像・歌詞を含むカタログは容量制限の小さい `localStorage` に書き戻さず、IndexedDB の保存に失敗した場合は通知します。ログイン・ライブラリ・設定と、ダウンロード済み音源は別に保持します。

## バージョン管理

- UI に表示するバージョンは `x.y.z` 形式です。小改善は `z` を1増やし、中程度の改善は `y` を1増やして `z` を0に戻し、大改善は `x` を1増やして `y` と `z` を0に戻します。公開するたびに `index.html` と `js/config.js` の値を合わせ、Service Worker のシェルキャッシュ名も更新します。

## Firestore

- `firestore.rules` を本番プロジェクトへデプロイしてください。`firebase.json` はそのルールを参照します。
- ローカルの `firestore.rules` はブラウザーから自動では読み込まれません。本番では Firebase コンソールまたは CLI で最後に公開されたルールが適用されます。CLI から公開する場合は、同じプロジェクトに対してデプロイしてください。
- 例: `firebase deploy --only firestore:rules --project ismusic-f248a`
- 管理者は管理者用の信頼できる環境から `admins/{uid}` を作成してください。ブラウザーから管理者を作成・変更することはできません。
- 楽曲・アーティストはログイン済みユーザーに読み取りを許可します。アーティスト情報と曲の詳細編集は製作者本人のみ、管理者は他人の作品を削除のみできます。申請内容は本人と管理者だけが閲覧できます。
- アーティスト申請の削除は本人または管理者が行えます。承認済み・却下済みの申請も本人のアカウント削除時に消せます。画面上の申請取り消しは承認前だけに限定しています。Drive の削除は投稿・アーティスト・アルバムのデータがある場合に実行します。
- 楽曲・アルバムの公開日は `createdAt`（作成日時）を日本時間で表示します。作成日時がない場合は `updatedAt`、旧形式のアルバムでは収録曲の最も古い日時を補助的に使用します。詳細画面には年月日、アルバムカードには年のみを表示します。
- `albums/{albumId}` はログイン済みユーザーに読み取りを許可し、所有アーティスト本人のみ作成・編集・削除できます。アルバム自身が `trackIds` とアルバム別の `trackNumbers` を保持し、同じ楽曲を複数のアルバムに収録できます。楽曲の音源・ジャケット・歌詞は元の `tracks/{trackId}` を参照し、アルバム編集・削除では変更しません。旧形式の楽曲側のアルバム情報は既存データの表示にのみ使用し、新規作成・変更はできません。
- 楽曲の `singleRelease` は単独配信の可否です。未設定を含め既定は `true` で、アルバムのみで配信する場合に明示的に `false` を設定します。未配信の楽曲もアルバムから再生できますが、ホーム・新着・通常検索の単独楽曲には表示しません。アーティスト本人は詳細画面から管理できます。
- `userLibraries/{uid}/tracks/{trackId}`、`userLibraries/{uid}/albums/{albumId}` と `userLibraries/{uid}/playlists/{playlistId}` は本人のみ読み書きできます。同じアカウントの端末間でライブラリとプレイリストを同期し、端末に保存した音源は同期しません。既存の端末データは初回同期時にクラウドへ取り込み、以後はクラウドの変更を反映します。アルバムの登録は収録曲の登録とは独立しています。
- 楽曲の `trackNumber` は任意の1〜999、`duration` は任意の0以上の秒数です。楽曲を更新できる製作者だけがこれらを保存でき、再生数の更新では変更できません。
- 再生数は `tracks/{trackId}.playCount`（曲全体）、`playStats/{uid}/tracks/{trackId}.playCount`（アカウント別・曲別）、`playStats/{uid}.playCount`（アカウント合計）に、同一トランザクションで1ずつ加算します。個人の集計は本人のみ閲覧でき、各カウンターの単独更新は禁止します。既存のローカル再生履歴は初回移行時の表示用で、過去の履歴をクラウドへ一括加算することはしません。ルールが3つの更新後の値を照合するため、クライアントは `FieldValue.increment()` ではなく、トランザクションで読み取った値に1を加えます。
- 既存の `artists` / `tracks` に保存済みの `ownerEmail` は、必要に応じて管理者がバックアップと移行計画を作成したうえで削除してください。新規書き込みでは保存しません。
- `userProfiles/{uid}` は本人のみ読み書きでき、カスタムアカウント画像を保存します。画像は縮小済みのデータURLに限定し、他人のプロフィール画像は取得できません。

## Drive と GAS

- 現在の `ISMusicConfig.driveAccess` は `public` です。画面上のログイン必須設定では、公開 Drive ファイルを保護できません。公開してよい音源・画像だけを公開し、親フォルダの権限も確認してください。
- ログイン済みユーザー限定にする場合は、`driveAccess` を `authenticated` にし、`driveFetchProxyUrl` に HTTPS の取得プロキシを設定してください。プロキシURLは、末尾にURLエンコードしたファイルIDを連結できる形式にします。例: `https://example.com/media?fileId=`。このモードでは公開 Drive URL へフォールバックせず、設定済みプロキシにだけ `Authorization: Bearer <Firebase ID token>` を送ります。GAS の公開 Webhook をそのまま取得プロキシとして指定することはできません。プロキシは認証付きのファイル取得を実装する必要があります。
- GAS Webhook は URL の公開だけで操作できないようにし、Firebase ID トークンの署名・有効期限・対象プロジェクトを検証してください。`ownerUid`、フォルダID、`origin` はクライアントから送られる値なので単独で信頼しないでください。操作対象の所有者と管理者権限をサーバー側で照合してください。
- GAS の確認用本体は `コード.gs` です。デプロイする場合は Firebase ID トークンを使って Firestore の `admins/{uid}`、`approvedPublishers/{uid}`、必要時は `artists` を照合します。管理者は Firestore の `admins/{uid}` で管理し、GAS の `ADMIN_EMAIL` は Drive の所有者を共有先に重複追加しないためだけに使用します。GAS の `UrlFetchApp` は Firestore REST API へ HTTPS でアクセスするため、対象プロジェクトで Firestore API が有効であることを確認してください。既存の投稿者に承認ドキュメントがなくても、本人所有のアーティストがあれば投稿できます。
- Drive のフォルダ・ファイルIDは、`ISMusic/<uid>/<artist>/Music/<trackId>/<title>/` 配下の対象に限定します。フォルダを指定した削除は曲のタイトルフォルダだけです。差し替え時の個別ファイル削除には `trackId` を送ります。既存データが別構造の場合は、先に構造と保存済みIDを確認してください。
- iPhone の音源選択は `audio/*` ではなく WAV / M4A / MP3 の拡張子を指定しています。写真ではなく「ファイル」または「ブラウズ」から、端末・iCloud Drive などに保存した音源を選択してください。
- 端末の OPFS は音源を `.bin` として保存するため、再生時に元のファイル名（WAV / M4A / MP3）や音源ヘッダーからMIMEタイプを復元します。既存の端末キャッシュも再ダウンロードなしで読み直せます。ブラウザーが対応していない形式・コーデックは、この復元では再生できるようにはなりません。
- ダウンロード時は音源のほか、IndexedDB に曲名・アーティスト・歌詞・関連アルバム情報・ジャケットを保存します。曲のジャケットがない場合は、保存済みのアルバムジャケットを再生画面の代替に使います。ジャケットの取得に失敗しても音源は保存され、オンライン時に再取得します。以前に保存済みの曲でジャケットが端末にない場合も、オンラインでアプリを開くと再取得します。
- アプリ本体（HTML・JS・CSS・画像）はオンライン時にネットワーク優先・`no-cache` で取得し、通信できない場合だけ Service Worker のキャッシュを使用します。更新時は旧シェルキャッシュだけを削除し、IndexedDB / OPFS のダウンロード済み音源・ジャケット・歌詞や、ログイン・ライブラリ・設定の端末データは削除しません。開いている画面は再生・編集・処理中でなければ更新時に再読み込みし、使用中は終了後の再読み込みを通知します。表示バージョンは `js/config.js` の `appVersion` が基準です。初期HTMLの表示値も同じ値に合わせてください。
- アップロード時の `origin_not_allowed` は GAS 側の許可オリジン判定です。公開サイトは `https://staohcsis.github.io/ISMusic/`、ブラウザーが送るオリジンは末尾スラッシュなしの `https://staohcsis.github.io` です。GAS の許可リストをこの値で確認し、変更後は新しいバージョンをデプロイしてください。ローカルの `file://` / `null` は本番の許可リストに追加しないでください。ローカルHTTPで検証する場合だけ、使用する `http://localhost:4173` などを開発用に明示的に許可してください。
- `コード.gs` は確認用のコピーです。本番 Webhook は別途 GAS にデプロイしてください。取得プロキシはこの本体には含まれません。
- 音源・ジャケット・歌詞を差し替えた後は、Firestore に新しいIDを保存してから、既存の GAS `deleteTrackFolder` アクションへ古いファイルIDだけを送ってゴミ箱に移します。`trackId` を送り、`trackFolderId` は送らず、曲フォルダ全体は削除しません。GAS は対象外のIDや削除失敗をエラーにし、戻り値の `trashedCount` も確認します。

## 検証

- ブラウザーの回帰テスト: `tests/browser-tests.js`
- Google ログインフローの回帰テスト: `node tests/auth-flow.test.cjs`
- オフライン再生・DL済み曲の復元・同期状態の回帰テスト: `node tests/offline.test.cjs`
- アプリ更新・ネットワーク優先キャッシュ・ダウンロードデータ保護の回帰テスト: `node tests/service-worker.test.cjs`
- ライブラリ同期・登録済み楽曲のみの表示・アルバム・戻るボタンの回帰テスト: `node tests/library-albums.test.cjs`
- ホームおすすめ・検索の回帰テスト: `node tests/discovery.test.cjs`
- アカウント削除の回帰テスト: `node tests/account-deletion.test.cjs`
- アカウントのアーティスト申請と歌詞表示（初期表示・再生中タブの開閉と曲変更時の状態保持・間奏・通常テキスト）の回帰テスト: `node tests/account-lyrics.test.cjs`
- 管理者専用の承認待ち通知（件数・権限・表示位置）の回帰テスト: `node tests/approval-notifications.test.cjs`
- 音量の保存・復元の回帰テスト: `node tests/volume.test.cjs`
- モバイルのスクロール連動ナビゲーション・簡略プレーヤーの回帰テスト: `node tests/mobile-navigation.test.cjs`
- 音源ファイル選択の回帰テスト: `node tests/audio-picker.test.cjs`（iPhone 実機の選択画面は別途確認してください）
- GAS 権限チェックの回帰テスト: `node tests/gas-permissions.test.cjs`（ネットワーク不要のモックテスト。実環境の認証・Drive操作は別途確認してください）
- Firestore ルールの回帰テスト: Firestore エミュレーターを起動した状態で `node tests/firestore-rules.test.cjs`。別ポートの場合は `FIRESTORE_EMULATOR_HOST` に `127.0.0.1:8080` などを指定してください。
