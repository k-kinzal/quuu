import type { en } from './en.js'

export const ja: typeof en = {
  assistant: {
    replyNotification: 'QuuuAIからの返信：{{title}}',
    noReplyUnavailable: '返信なしは、実行中のQuuuAI会話でのみ選択できます。',
    missingReply: 'Agentは返信も明示的な「返信なし」の選択もせずに終了しました。',
    unconfirmedExit: 'Agentの正常終了を確認できないため、返信なしとして扱えません。',
    "research": "次に役立つタスクを調べています",
    "memoryTooLarge": "共有メモリはUTF-8で{{bytes}}バイト以内にしてください。",
    "memoryConflict": "別のスレッドで共有メモリが変更されました。読み直してから保存してください。",
    "invalidResult": "前回の確認では提案を取得できませんでした。時間をおいて再確認します。",
    "checkFailed": "前回のバックグラウンド確認を完了できませんでした。時間をおいて再確認します。",
    "discussProposal": "次のタスクの提案について相談します：{{title}}\n\n理由：{{reason}}\n\n作業内容：{{prompt}}",
    "proposalNotification": "QuuuAIからの提案：{{title}}",
    "proposalMissing": "この提案は利用できなくなりました。",
    "proposalClosed": "この提案は終了済みです。タスクは作成できません。",
    "proposalAccepted": "この提案からはタスクが作成済みのため、閉じることはできません。",
    "projectUnavailable": "タスクを作成する前に対象プロジェクトを有効にしてください。",
    "emptyMessage": "メッセージを入力してください。",
    "notificationTitle": "QuuuAI"
},
  runners: {
    listenerOff: "先にRunner接続を有効にしてください。",
    busyRevoke: "接続を解除する前に、このRunnerの処理を停止してください。",
    notFound: "Runnerまたはリモート作業領域が見つかりません。",
    waiting: "{{name}}と必要なエージェントの接続を待っています。",
    full: "{{name}}の実行枠が空くのを待っています。",
    agentMissing: "このRunnerでは{{name}}を利用できません。",
    operationFailed: "Runnerの処理に失敗しました。ログを確認してください。",
    disconnected: "Runnerが未接続、または応答がタイムアウトしました。",
    interrupted: "リモート実行の記録前に起動が中断されました。",
    updateRunner: "{{name}}を新しいRunnerイメージに更新してからログインしてください。",
    builtIn: "QuuuAIは母艦のコンピュータで実行します。",
    remoteWorkspace: "作業領域はRunner上にあります。コンテナのシェル、またはアプリの差分表示をご利用ください。",
  },
  documents: {
    gitFailed: 'Gitリポジトリを読み込めませんでした。プロジェクトのディレクトリを確認してください。',
    notFound: 'このドキュメントは見つかりません。ドキュメント一覧を更新してください。',
    tooLarge: 'このドキュメントはプレビューの上限（2 MB）を超えています。',
    loadFailed: 'ドキュメントサイトを読み込めませんでした。接続を確認して再試行してください。'
  },
  updates: {
    check: 'アップデートを確認…',
    checking: 'アップデートを確認中…',
    downloading: 'アップデートをダウンロード中…',
    restart: '再起動してアップデート',
    current: '自動更新できる新しいバージョンはありません。',
    unsigned: 'この配布版は自動更新できません。GitHub Releasesから証明書で署名された配布版をインストールすると、自動更新が利用できます。',
    portable: 'この Quuu はインストールされていないため自動更新できません。GitHub Releases のインストーラーでインストールすると、自動更新が利用できます。',
    failed: 'アップデートを確認またはダウンロードできませんでした。Quuuをアプリケーションフォルダに置いて後で再試行するか、最新の配布版をダウンロードしてください。',
    downloadFailed: '更新を確認またはダウンロードできませんでした。しばらくしてから再度お試しいただくか、最新の配布版をダウンロードしてください。',
    ready: 'アップデートの準備ができました。',
    readyDetail: '今すぐ再起動するか、次回の起動時に更新を適用できます。再起動中も実行中のエージェントは継続します。',
    releases: 'Releasesを開く',
    close: '閉じる',
    later: 'あとで'
  },
  hooks: {
    "invalidIds": "フックIDは一意で、system: から始めることはできません。",
    "busy": "ライフサイクルフックの終了を待っています。",
    "canceled": "フックを停止しました。",
    "interrupted": "フックの実行結果を確認できませんでした。自動で再実行はしていません。",
    "completionFailed": "完了前フック「{{name}}」に失敗しました: {{reason}}",
    "timeout": "フックがタイムアウトしました。",
    "exit": "終了コード {{code}} で終了しました。",
    "emptyInput": "フックのプロンプトまたはコマンドを指定してください。",
    "noAgent": "このフックを実行できる有効なAIが設定されていません。",
    "notFound": "フックの実行が見つかりません。"
  },
  worktree: {
    moved: 'エージェントが別のWorktreeに移動しています。変更をタスクの管理対象Worktreeに取り込んでから完了してください。',
    "busy": "タスクのWorktreeを準備または終了処理中です。処理後に再試行してください。",
    "gitFailed": "Git操作に失敗しました。",
    "defaultUnknown": "デフォルトブランチを特定できません。origin/HEADをリポジトリのデフォルトブランチに設定してください。",
    "missing": "タスクの作業ディレクトリが見つかりません: {{path}}",
    "wrongRepository": "保存されたディレクトリは、このリポジトリのリンクされたWorktreeではありません。",
    "dirty": "タスクを完了する前に、{{path}}の変更をコミットまたは破棄してください。",
    "inProgress": "タスクを完了する前に、{{path}}で進行中のGit操作を終了してください。",
    "prUnavailable": "Pull Requestのマージ状態を確認できませんでした: {{reason}}",
    "mergeFailed": "{{branch}}に取り込めませんでした。タスクのWorktreeで競合を解消してから、もう一度完了してください。\n{{reason}}",
    "baseChanged": "完了処理中にデフォルトブランチが変更されました。再試行してください。",
    "headChanged": "完了処理中にタスクのブランチが変更されました。変更をレビューして再試行してください。",
    "running": "Worktreeを完了または削除する前に、実行中のタスクを停止してください。",
    "cannotMove": "Worktreeを持つタスクのプロジェクトとリポジトリは変更できません。"
},
  project: {
    builtInDelete: 'QuuuAIはQuuuに組み込まれているため削除できません。タスクを止めるには無効にしてください。',
    builtInPath: 'QuuuAIはQuuuに同梱された作業ディレクトリで動きます。ディレクトリは変更できません。',
    builtInWorktree: 'QuuuAIの作業ディレクトリはGitリポジトリではないため、Worktreeを使えません。'
  },
  externalLinks: {
    cannotOpen: 'このリンクを開けませんでした。',
    pathUnavailable: 'このパスが存在しないか、アクセスできません: {{path}}'
  },
  taskStatus: {
    draft: '下書き',
    held: '保留',
    queued: '待機中',
    running: '実行中',
    review: 'レビュー待ち',
    failed: '失敗',
    done: '完了'
  },
  dependsMode: {
    done: '完了になったら',
    finished: '実行が終わったら'
  },
  runStatus: {
    starting: '起動中',
    running: '実行中',
    succeeded: '成功',
    failed: '失敗',
    limited: 'Limit',
    canceled: '中断',
    timeout: 'タイムアウト'
  },
  logAdapter: {
    claude: 'Claude Code (~/.claude のセッションログ)',
    codex: 'Codex (~/.codex のセッションログ)',
    cursor: 'Cursor (~/.cursor/chats のセッションログ)',
    grok: 'Grok (~/.grok/sessions のセッションログ)',
    pi: 'Pi (~/.pi/agent/sessions のセッションログ)',
    dsh: 'DSH (~/.dsh/sessions のセッションログ)',
    copilot: 'GitHub Copilot (~/.copilot のセッションログ)',
    agy: 'Antigravity (~/.gemini/antigravity-cli の記録)',
    opencode: 'opencode (~/.local/share/opencode のセッション)',
    stdout: '標準出力ログ'
  },
  groupStrategy: {
    priority: '定義順に空きを探す',
    'round-robin': '順番に振り分ける',
    'least-busy': '最も空いているものを選ぶ'
  },
  runErrorKind: {
    limit: 'Limit / レート制限',
    auth: '認証エラー',
    timeout: 'タイムアウト',
    spawn: '起動失敗',
    'nonzero-exit': '異常終了',
    orphaned: 'プロセス消失',
    canceled: '中断',
    'invalid-result': 'エージェントの結果を確認できません',
    'no-agent': 'エージェント未解決'
  },
  commitIdentityMode: {
    inherit: 'アプリの設定に従う',
    off: '名義を渡さない',
    custom: 'このプロジェクトの App'
  },
  addAction: {
    draft: '下書きで追加',
    held: '保留で追加',
    queued: '追加',
    now: 'いま実行'
  },

  seed: {
    pi: 'Pi 1.1 以降。JSON 出力で実行し、保存したセッションを再開します。@ で始まるプロンプトは Pi がファイル参照として扱います。',
    dsh: 'DeepSeek Harness（dsh）。headless プロファイルを JSON 出力で実行し、--session-id で保存したセッションを再開します。',
    codex: 'Codex CLI。構造化されたセッションログから会話とツール実行を読む。',
    cursor: 'Cursor CLI（cursor-agent）。--resume に未使用の ID を渡すと、その ID でチャットが作られる。',
    grok: 'Grok CLI。-p の 1 回実行。継続は --resume で同じセッションへ続ける。',
    copilot: 'GitHub Copilot CLI。セッション ID を渡す引数が無いので、Quuu が起動後に実体を拾い直す。',
    agy: 'Antigravity CLI（agy）。--add-dir でプロジェクトを作業対象にする。付けないと CLI は別の場所で作業する。',
    opencode: 'opencode CLI。run の 1 回実行。ダッシュで始まるプロンプトだけはこの CLI に渡せない。',
    opus: '既定のエージェント。Claude Code を非対話で実行する。',
    sonnet: 'Opus が Limit に達したときのフォールバック先。',
    group: 'Opus の枠が空いていればそれを使い、埋まっていれば Sonnet に回す。',
    importedAgent: '直接起動されたセッションの取り込み用。スケジューラからは使われません。'
  },
  agentCatalog: {
    stdout: '標準出力',
    external: '{{name}}（外部）'
  },
  agents: {
    copyName: '{{name}} のコピー'
  },
  importedSession: {
    title: '{{command}} セッション {{id}}'
  },

  menu: {
    about: 'Quuu について',
    settings: '設定…',
    hide: 'Quuu を隠す',
    hideOthers: 'ほかを隠す',
    showAll: 'すべてを表示',
    quit: 'Quuu を終了',
    file: 'ファイル',
    newTask: '新しいタスク',
    newProject: '新しいプロジェクト…',
    closeWindow: 'ウィンドウを閉じる',
    edit: '編集',
    undo: '取り消す',
    redo: 'やり直す',
    cut: 'カット',
    copy: 'コピー',
    paste: 'ペースト',
    selectAll: 'すべてを選択',
    findTasks: 'タスクを検索',
    contextMenu: 'コンテキストメニュー',
    task: 'タスク',
    open: '開く',
    runNow: 'いま実行',
    markDone: '完了にする',
    sendBack: '差し戻す',
    priority: '優先度',
    openTerminal: 'ターミナルで開く',
    resumeTerminal: 'ターミナルで再開',
    openEditor: 'IDE / エディタで開く',
    addAfter: '後に続くタスクを追加…',
    addBefore: '先に終わらせるタスクを追加…',
    archive: 'アーカイブ',
    delete: '削除…',
    go: '移動',
    back: '戻る',
    forward: '進む',
    goAnywhere: 'どこへでも移動…',
    quuuAI: 'QuuuAI',
    allTasks: '全タスク',
    needsReview: '要レビュー',
    done: '完了済み',
    projects: 'プロジェクト',
    noProjectsYet: 'まだありません',
    view: '表示',
    closeDetail: '閉じて一覧を最大化',
    panels: 'パネル',
    railPanel: 'メニュー',
    listPanel: '一覧',
    inspectorPanel: '情報パネル',
    focus: 'フォーカス',
    prevPane: '前の面',
    nextPane: '次の面',
    projectSettings: 'プロジェクト設定…',
    zoom: '表示倍率',
    actualSize: '実際のサイズ',
    zoomIn: '拡大',
    zoomOut: '縮小',
    fullScreen: 'フルスクリーン',
    develop: '開発',
    reload: '再読み込み',
    devTools: '開発者ツール',
    window: 'ウインドウ',
    minimize: 'しまう',
    zoomWindow: '拡大／縮小',
    bringAllToFront: 'すべてを手前に移動',
    help: 'ヘルプ',
    howToUse: 'Quuu の使い方（README）',
    openDataFolder: 'ログとデータの場所を開く'
  },

  contextMenu: {
    undo: '取り消す',
    redo: 'やり直す',
    cut: 'カット',
    copy: 'コピー',
    paste: 'ペースト',
    selectAll: 'すべてを選択',
    copyImage: '画像をコピー',
    openLink: 'リンクをブラウザで開く',
    copyLink: 'リンクをコピー',
    back: '戻る',
    forward: '進む',
    reload: '再読み込み',
    openPage: 'ページをブラウザで開く',
    copyPageUrl: 'ページのURLをコピー',
    inspect: '要素を検証'
  },

  notification: {
    followUpTitle: 'Quuu — 追加指示を送信',
    reportFailureTitle: 'Quuu — レポート作成失敗',
    pullRequestTitle: 'Quuu — プルリクエスト',
    syncConflictTitle: 'Quuu — iPhone 同期',
    invalidSstpHost: 'SSTP のホスト名か IP アドレスを、スキームやポート番号なしで入力してください。',
    invalidSstpPort: 'SSTP のポート番号は 1〜65535 の整数で指定してください。',
    invalidSstpScripts: 'スクリプトは通知種別ごとに100件まで、各16000文字までで、ヌル文字は含められません。',
    failedTitle: 'Quuu — 失敗',
    reviewTitle: 'Quuu — レビュー待ち'
  },

  tasks: {
    deleteBusy: 'QuuuAIの会話やバックグラウンド処理が終了してから、もう一度リセットしてください。',
    notFound: 'タスクが見つかりません',
    projectNotFound: 'プロジェクトが見つかりません',
    emptyMessage: 'メッセージが空です',
    dependencyCycle: '依存が循環します',
    newSessionToast: '新しいセッションで実行します: {{title}}',
    newSessionDetail: '{{reason}}。前の会話は続けられないため、指示を畳んで最初から走らせます',
    sessionOwnerUnavailable: 'セッションを開いた {{owner}} が使えません',
    cliUnavailable: 'このタスクは {{cli}} のものですが、引き受けられる {{cli}} のエージェントがありません',
    pickUnavailable: 'このタスクに指定された {{agent}} が無効化されています',
    noContinuableSession: '続けられるセッションがありません',
    createStatusInvalid: '作成時の状態は下書き・保留・待機中です',
    editWhileRunning: '実行中は送る内容を変更できません',
    holdWhileRunning: '実行中のタスクは保留にできません'
  },

  resolveFailure: {
    'no-target': '実行対象のエージェントが割り当てられていません',
    'target-missing': '割り当てられたエージェント / グループが見つかりません',
    'no-usable-agent': '有効なエージェントがありません',
    'pick-unavailable': 'このタスクに指定されたエージェントが無効化されています',
    'other-cli': 'このタスクの CLI のエージェントが有効になっていません',
    'no-continuable-agent': 'セッションを開いたエージェントが使えません',
    'all-busy': 'エージェントの実行枠が埋まっています',
    'all-cooling': 'エージェントが Limit クールダウン中です',
    'all-reserved': '実行枠が別のタスクに確保されています',
    'fallback-full': 'フォールバック先に引き継げる枠が残っていません'
  },

  scheduler: {
    tickFailed: 'タスクの実行処理に失敗しました。自動で再試行します: {{error}}',
    automationEvalFailed: '自動タスクを評価できませんでした',
    waitingOnBlocker: '{{task}}: 「{{blocker}}」待ち',
    waitingOnBlockerMore: '{{task}}: 「{{blocker}}」 ほか{{count}}件待ち',
    holderName: '「{{title}}」',
    holderNameMore: '「{{title}}」 ほか {{count}} 件',
    anotherTask: '別のタスク',
    slotHeldByTask: '{{project}}: {{holder}}が P0 として枠を確保中',
    concurrencyLimit: '{{project}}: 同時実行上限 ({{max}})',
    slotHeld: '{{holder}}が P0 として実行枠を確保中です',
    slotHeldForPullRequest: '{{project}}: {{holder}}がプルリクエストの確認中のため枠を確保中',
    agentHeldForPullRequest: '{{holder}}がプルリクエストの確認中のため実行枠を確保中です',
    pickBusy: 'このタスクに指定された {{agent}} の実行枠が空くのを待っています',
    sentReserved: '予約したメッセージを送信: {{title}}',
    reviewToast: 'レビュー待ち: {{title}}',
    failedToast: '失敗: {{title}}',
    alreadyRunning: 'すでに実行中です',
    projectDisabled: 'プロジェクトが無効化されています',
    cooldownUntil: '{{agent}} が Limit クールダウン中（{{time}} 復帰）',
    coolingUntil: 'エージェントが Limit クールダウン中です（{{time}} 復帰）',
    ownerCoolingUntil: 'セッションを開いた {{owner}} が Limit クールダウン中です（{{time}} 復帰）',
    paused: 'スケジューラは一時停止中です',
    moreStuck_one: 'ほか {{count}} 件が同じ理由で止まっています',
    moreStuck_other: 'ほか {{count}} 件が同じ理由で止まっています',
    queueEmptyHeld: 'キューは空です（保留 {{count}} 件）'
  },

  pullRequestFollowUp: {
    failure: 'プルリクエストの CI が失敗したので送り返しました: {{title}}',
    pending: 'プルリクエストの CI がまだ実行中なので送り返しました: {{title}}',
    conflict: 'プルリクエストがベースとコンフリクトしているので送り返しました: {{title}}',
    roundsExhausted: 'プルリクエストを {{count}} 回送り返したのでレビュー待ちに残しました: {{title}}'
  },

  run: {
    invalidResult: 'Agentの結果を確認できませんでした。ログを確認してください。',
    canceled: '中断されました',
    timedOut: 'タイムアウトしました',
    limitReached: 'Limit に達しました',
    signalExit: 'シグナル {{signal}} で終了しました',
    commandNotFound: 'コマンドが見つかりません',
    exitCode: '終了コード {{code}}',
    unknownCode: '不明',
    projectDirMissing: 'プロジェクトのディレクトリが存在しません: {{path}}',
    orphanedOnRestart: 'アプリの再起動時にプロセスが見つかりませんでした'
  },

  workspace: {
    noReopenableSession: 'このタスクには開き直せるセッションがありません',
    noEditorConfigured: '開く IDE / エディタが設定されていません',
    unknownWorkingDir: '作業ディレクトリが分かりません',
    dirMissing: 'ディレクトリがありません: {{dir}}',
    appMissing: 'アプリが見つかりません: {{path}}'
  },

  githubWeb: {
    signInTitle: 'GitHubにサインイン'
  },

  review: {
    recordedPullRequest: 'Pull Request #{{number}}',
    tabUnidentified: 'Pull Request のタブを識別できません',
    githubOnly: 'GitHub の Pull Request だけを開けます',
    viewAreaUnreadable: 'Pull Request の表示領域を読めません',
    fetchFailed: 'Pull Request を取得できませんでした',
    prVerificationIncomplete: 'Pull Request の照合が完了していません。更新すると再試行します。',
    prOwnershipUnknown: 'Pull Request のURLは見つかりましたが、このタスクのコミットとの対応を確認できませんでした。',
    filePathUnreadable: 'ファイルのパスを読めません',
    outsideProject: 'プロジェクトの外にあるファイルは開けません',
    taskDiffRevisionUnreadable: 'タスクの差分の版を読めません',
    historyNotFound: 'そのランのレビューは残っていません',
    taskDiffUnreadable: 'タスクの差分を読めません',
    fileMissingInRevision: 'この版にファイルがありません',
    commitUnreadable: 'コミットを読めません',
    pullRequestUnreadable: 'Pull Request を読めません',
    repositoryNotFound: 'GitHub のリポジトリが見つかりません',
    emptyComment: 'コメントを入力してください',
    pullRequestUnselectable: 'Pull Request を選べません',
    lineUnselectable: 'コメントする行を選べません',
    pullRequestRevisionUnreadable: 'Pull Request の版を読めません',
    commentFailed: 'コメントを送信できませんでした',
    commandFailed: 'コマンドを実行できませんでした'
  },

  report: {
    language: '日本語',
    failedToast: '「{{title}}」のレポートを作成できませんでした',
    turnedOff: '変更レポートは無効です',
    noAgent: '変更レポートを書くエージェントが設定されていません',
    allCooling: '変更レポートを書くエージェントはすべて制限の解除待ちです',
    projectTurnedOff: 'このプロジェクトでは変更レポートが無効です',
    dirMissing: '作業ディレクトリがありません（{{path}}）',
    timedOut: '{{minutes}} 分以内にレポートが終わりませんでした',
    oddExit: '生成が終了コード {{code}} で終わりました。レポートは不完全かもしれません',
    noPage: 'レポートが生成されませんでした',
    historyNotFound: 'そのレポートはもう残っていません',
    failedExit: '生成が終了コード {{code}} で終わり、レポートは生成されませんでした',
    outsideReports: '生成されたレポートだけを表示できます'
  },
  automation: {
    frequencyUnreadable: '毎日・毎週・平日・常時の頻度と Cron 式は同時に指定できません',
    noConditions: '自動タスク「{{name}}」に条件がありません',
    cronUnreadableFor: '自動タスク「{{name}}」の Cron 式が読めません',
    nameRequired: '名前を入力してください',
    conditionRequired: '積む条件を 1 つ以上指定してください',
    cronUnreadable: 'Cron 式が読めません'
  },

  mobileSync: {
    readme: `Quuu

Mac の Quuu と iPhone の Quuu が、このフォルダごしにやりとりしています。

  mac/    Mac が書いています（iPhone は読むだけ）
  phone/  iPhone が書いています（Mac は読むだけ）
  app/    iPhone の画面です（Mac が書いています）

中身を手で消したり動かしたりしないでください。
このフォルダごと消した場合は、Mac の Quuu の設定から作り直せます。
`,
    intentFailed: 'iPhone の操作が反映できませんでした',
    imageOmitted: '（画像）',
    gone: 'タスクが見つかりません（Mac 側で削除されたようです）',
    wasArchived: 'アーカイブされていました',
    alreadyCreated: 'すでに作成済みです',
    alreadyGone: 'すでにありません',
    editAfterStart: '書き換える前に実行へ入っていました（{{status}}）',
    alreadyQueued: 'すでに積まれています',
    wasDone: '完了になっていました',
    alreadyStarted: 'すでに実行へ進んでいます',
    alreadyUnqueued: 'すでにキューから外れています',
    unqueueAfterStart: '外す前に実行が始まっていました',
    notInQueue: 'キューにありませんでした（{{status}}）',
    alreadyDone: 'すでに完了です',
    doneWhileRunning: '完了にする前に次の実行が始まっていました',
    notAwaitingResult: '結果を待っている状態ではありませんでした（{{status}}）',
    ranAgain: '読んだ後にもう一度実行されています。新しい結果を見てから決めてください',
    sendBackDeferred: '実行中だったので、終わったら送るように預かりました',
    alreadyArchived: 'すでにアーカイブ済みです',
    archiveWhileRunning: '実行中はアーカイブできません',
    unknownDistribution: '知らない版の配信です',
    emptyDistribution: '中身がありません',
    entryMissing: '{{entry}} がありません',
    stillArriving: 'まだ全部は届いていません',
    screensNotFound: '配る画面が見つかりません',
    screensEmpty: '配る画面が空です'
  },

  conversation: {
    undisplayable: '（表示できない内容）',
    moreFiles: '{{file}} ほか {{count}} 件',
    awaitingMore: '（続きを待つ）',
    changed: '表示している会話が変わりました'
  },

  terminal: {
    ptyHostMissing: '内蔵ターミナルの PTY ホストが見つかりません',
    ioUnavailable: '内蔵ターミナルの入出力を開けません',
    exited: 'ターミナルは終了しています',
    projectTaskNotFound: 'プロジェクトタスクが見つかりません'
  },

  telemetry: {
    badEndpoint: 'OpenTelemetry の送信先は http:// か https:// の URL で入力してください（例: http://192.168.10.4:4318）。'
  },

  network: {
    pairingClosed: '母艦でペアリングが開始されていません。母艦の設定 › 複数のPC でペアリングを開始してから、もう一度お試しください。',
    wrongCode: '母艦に表示されているコードと一致しません。',
    unreachable: '{{address}} の Quuu 母艦に接続できませんでした。',
    badAddress: '母艦をアドレスとポートで入力してください（例: 192.168.1.20:47810）。',
    notPaired: 'このコンピュータはこの母艦とペアリングされていません。',
    onHost: '母艦のコンピュータ上で開く操作のため、母艦を表示している間は使えません。'
  },

  ipc: {
    operationFailed: '操作を完了できませんでした'
  },

  dialog: {
    cancel: 'キャンセル',
    applications: 'アプリケーション'
  },

  githubApp: {
    slugEmpty: 'App のスラッグが空',
    connectionFailed: 'GitHub へ繋がりませんでした',
    loginNotFound: '{{login}} が見つかりませんでした',
    rateLimited: 'GitHub の回数制限に当たりました',
    badStatus: 'GitHub が {{status}} を返しました',
    responseUnreadable: 'GitHub の返事を読めませんでした',
    notBot: '{{login}} は bot ではない',
    description: 'Quuu が起動した AI エージェントの GitHub 操作に使う名義',
    canceled: '中止しました',
    browserTimedOut: 'ブラウザでの作成が終わりませんでした',
    createUnconfirmedPage: '作成を確認できませんでした',
    stateMismatch: '戻ってきた合図が合いませんでした',
    createInProgressPage: '作成はすでに進んでいます',
    installUnconfirmedPage: 'インストールを確認できませんでした',
    installUnconfirmed: 'GitHub App のインストールを確認できませんでした',
    installCheckingPage: 'インストールを確認しています',
    donePage: '設定できました。Quuu に戻ってください',
    logoPending:
      'あと一つ、GitHub が人の手でしか受け取らないものが残っています。アイコンです。設定するまで、エージェントが開く Pull Request はすべて Quuu ではない顔で並びます。',
    logoDownload: 'アイコンをダウンロード',
    logoSettings: 'GitHub で設定する',
    createdInstallUnconfirmed: '作成した GitHub App のインストールを確認できませんでした',
    keyUnreadable: 'GitHub App の秘密鍵を読めませんでした',
    keySaveFailed: 'GitHub App の秘密鍵をこのコンピューターに保存できませんでした',
    createButton: 'GitHub App を作る'
  }
}
