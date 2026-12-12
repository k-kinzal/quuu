/** Filled in by the main-process copy extraction; grouped by feature (menu, contextMenu, notification, reasons per feature). */
export const en = {
  assistant: {
    replyNotification: 'QuuuAI replied: {{title}}',
    noReplyUnavailable: 'No reply can only be selected for the current running QuuuAI conversation turn.',
    missingReply: 'The agent ended without a reply or an explicit no-reply decision.',
    unconfirmedExit: 'The agent’s successful exit could not be confirmed; this cannot be treated as no reply.',
    "research": "Looking for a useful next task",
    "memoryTooLarge": "Keep shared memory within {{bytes}} UTF-8 bytes.",
    "memoryConflict": "Shared memory changed in another thread. Reload it before saving.",
    "invalidResult": "The last check did not return a valid proposal. QuuuAI will try again later.",
    "checkFailed": "The last background check could not finish. QuuuAI will try again later.",
    "discussProposal": "Discuss this proposed task: {{title}}\n\nWhy: {{reason}}\n\nSuggested work: {{prompt}}",
    "proposalNotification": "QuuuAI suggests: {{title}}",
    "proposalMissing": "This proposal is no longer available.",
    "proposalClosed": "This proposal is closed. A task cannot be created from it.",
    "proposalAccepted": "A task has already been created from this proposal. It cannot be closed.",
    "projectUnavailable": "Enable the target project before creating this task.",
    "emptyMessage": "Write a message first.",
    "notificationTitle": "QuuuAI"
},
  runners: {
    listenerOff: "Enable Runner connections first.",
    busyRevoke: "Stop this Runner’s active jobs before revoking it.",
    notFound: "Runner or remote workspace was not found.",
    waiting: "Waiting for {{name}} and its required agents.",
    full: "{{name}} has no free execution slots.",
    agentMissing: "{{name}} is unavailable on this Runner.",
    operationFailed: "The Runner operation failed. Open its log for details.",
    disconnected: "The Runner is disconnected or did not respond in time.",
    interrupted: "The remote launch was interrupted before it was recorded.",
    updateRunner: "Update {{name}} to a newer Runner image before signing it in.",
    builtIn: "QuuuAI runs on the controller computer.",
    remoteWorkspace: "This workspace is on a Runner. Use its container shell or review it here.",
  },
  documents: {
    gitFailed: 'Could not read the Git repository. Check the project directory.',
    notFound: 'This document is no longer available. Refresh the document list.',
    tooLarge: 'This document is larger than the 2 MB preview limit.',
    loadFailed: 'Could not load this documentation website. Check the connection and try again.'
  },
  updates: {
    check: 'Check for Updates…',
    checking: 'Checking for Updates…',
    downloading: 'Downloading Update…',
    restart: 'Restart to Update',
    current: 'No newer automatic update is available.',
    unsigned: 'This copy cannot update automatically. Install a certificate-signed release from GitHub Releases to enable automatic updates.',
    portable: 'This copy was not installed, so it cannot update itself. Install Quuu with the installer from GitHub Releases to enable automatic updates.',
    failed: 'The update could not be checked or downloaded. Install Quuu in Applications and try again later, or download the latest release.',
    downloadFailed: 'The update could not be checked or downloaded. Try again later, or download the latest release.',
    ready: 'An update is ready to install.',
    readyDetail: 'Restart now, or the update will be applied the next time you open the app. Running agents continue during the restart.',
    releases: 'Open Releases',
    close: 'Close',
    later: 'Later'
  },
  hooks: {
    "invalidIds": "Hook IDs must be unique and cannot use the system: prefix.",
    "busy": "Waiting for lifecycle hooks to finish.",
    "canceled": "Hook canceled.",
    "interrupted": "Quuu could not confirm the hook result. It was not replayed.",
    "completionFailed": "Completion hook “{{name}}” failed: {{reason}}",
    "timeout": "Hook timed out.",
    "exit": "Command exited with code {{code}}.",
    "emptyInput": "Set a prompt or command for this hook.",
    "noAgent": "No enabled agent is configured for this hook.",
    "notFound": "Hook execution not found."
  },
  worktree: {
    moved: 'The agent moved to a different worktree. Bring its changes back to the managed task worktree before completing.',
    "busy": "The task’s worktree is being prepared or finalized. Try again when it finishes.",
    "gitFailed": "The Git operation failed.",
    "defaultUnknown": "Cannot identify the default branch. Set origin/HEAD to the repository’s default branch.",
    "missing": "The task’s working directory is missing: {{path}}",
    "wrongRepository": "The saved task directory is not a linked worktree of this repository.",
    "dirty": "Commit or discard changes in {{path}} before completing this task.",
    "inProgress": "Finish the Git operation in {{path}} before completing this task.",
    "prUnavailable": "Could not verify whether the Pull Request was merged: {{reason}}",
    "mergeFailed": "Could not merge into {{branch}}. Resolve the conflicts in the task worktree, then complete the task again.\n{{reason}}",
    "baseChanged": "The default branch changed during completion. Try again.",
    "headChanged": "The task branch changed during completion. Review the new changes and try again.",
    "running": "Stop the running task before completing or removing its worktree.",
    "cannotMove": "A task with a managed worktree must stay in its original project and repository."
},
  project: {
    builtInDelete: 'QuuuAI is built into Quuu and cannot be deleted. Disable it instead to stop its tasks.',
    builtInPath: 'QuuuAI runs in the workspace that ships with Quuu. Its directory cannot be changed.',
    builtInWorktree: 'QuuuAI’s workspace is not a Git repository, so its tasks cannot use worktrees.'
  },
  externalLinks: {
    cannotOpen: 'This link could not be opened.',
    pathUnavailable: 'This path does not exist or cannot be accessed: {{path}}'
  },
  taskStatus: {
    draft: 'Draft',
    held: 'Held',
    queued: 'Queued',
    running: 'Running',
    review: 'Review',
    failed: 'Failed',
    done: 'Done'
  },
  dependsMode: {
    done: 'When done',
    finished: 'When finished'
  },
  runStatus: {
    starting: 'Starting',
    running: 'Running',
    succeeded: 'Succeeded',
    failed: 'Failed',
    limited: 'Limit',
    canceled: 'Canceled',
    timeout: 'Timed out'
  },
  logAdapter: {
    claude: 'Claude Code (session logs in ~/.claude)',
    codex: 'Codex (session logs in ~/.codex)',
    cursor: 'Cursor (session logs in ~/.cursor/chats)',
    grok: 'Grok (session logs in ~/.grok/sessions)',
    pi: 'Pi (session logs in ~/.pi/agent/sessions)',
    dsh: 'DSH (session logs in ~/.dsh/sessions)',
    copilot: 'GitHub Copilot (session logs in ~/.copilot)',
    agy: 'Antigravity (transcripts in ~/.gemini/antigravity-cli)',
    opencode: 'opencode (sessions in ~/.local/share/opencode)',
    stdout: 'Standard output log'
  },
  groupStrategy: {
    priority: 'First free slot in defined order',
    'round-robin': 'Rotate in turn',
    'least-busy': 'Pick the least busy'
  },
  runErrorKind: {
    limit: 'Limit / rate limited',
    auth: 'Authentication error',
    timeout: 'Timed out',
    spawn: 'Failed to launch',
    'nonzero-exit': 'Exited with an error',
    orphaned: 'Process disappeared',
    canceled: 'Canceled',
    'invalid-result': 'Invalid agent result',
    'no-agent': 'No agent resolved'
  },
  commitIdentityMode: {
    inherit: 'Follow the app setting',
    off: 'Do not pass an identity',
    custom: "This project's App"
  },
  addAction: {
    draft: 'Add as draft',
    held: 'Add held',
    queued: 'Add',
    now: 'Run now'
  },

  seed: {
    pi: 'Pi 1.1 or later. Runs once with JSON output and resumes saved sessions. Prompts beginning with @ are treated as file references by Pi.',
    dsh: 'DeepSeek Harness (`dsh`). Runs the headless profile with JSON output and resumes saved sessions via --session-id.',
    codex: 'Codex CLI. Reads the conversation and tool calls from its structured session log.',
    cursor: 'Cursor CLI (cursor-agent). Passing an unused ID to --resume creates a chat under that ID.',
    grok: 'Grok CLI. One run with -p. Continues the same session with --resume.',
    copilot: 'GitHub Copilot CLI. It takes no argument for a session ID, so Quuu recovers the real one after launch.',
    agy: 'Antigravity CLI (agy). --add-dir makes the project its workspace; without it the CLI works somewhere else.',
    opencode: 'opencode CLI. One run with `run`. A prompt that opens with a dash cannot be passed to this CLI.',
    opus: 'The default agent. Runs Claude Code non-interactively.',
    sonnet: 'Where Opus falls back when it hits a Limit.',
    group: 'Uses an Opus slot when one is free, and passes to Sonnet when they are full.',
    importedAgent: 'For importing sessions launched directly. Never used by the scheduler.'
  },
  agentCatalog: {
    stdout: 'Standard output',
    external: '{{name}} (external)'
  },
  agents: {
    copyName: '{{name}} copy'
  },
  importedSession: {
    title: '{{command}} session {{id}}'
  },

  menu: {
    about: 'About Quuu',
    settings: 'Settings…',
    hide: 'Hide Quuu',
    hideOthers: 'Hide Others',
    showAll: 'Show All',
    quit: 'Quit Quuu',
    file: 'File',
    newTask: 'New Task',
    newProject: 'New Project…',
    closeWindow: 'Close Window',
    edit: 'Edit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select All',
    findTasks: 'Find Tasks',
    contextMenu: 'Context Menu',
    task: 'Task',
    open: 'Open',
    runNow: 'Run Now',
    markDone: 'Mark Done',
    sendBack: 'Send Back',
    priority: 'Priority',
    openTerminal: 'Open in Terminal',
    resumeTerminal: 'Resume in Terminal',
    openEditor: 'Open in IDE / Editor',
    addAfter: 'Add Follow-Up Task…',
    addBefore: 'Add Prerequisite Task…',
    archive: 'Archive',
    delete: 'Delete…',
    go: 'Go',
    back: 'Back',
    forward: 'Forward',
    goAnywhere: 'Go Anywhere…',
    quuuAI: 'QuuuAI',
    allTasks: 'All Tasks',
    needsReview: 'Needs Review',
    done: 'Done',
    projects: 'Projects',
    noProjectsYet: 'No Projects Yet',
    view: 'View',
    closeDetail: 'Close and Maximize List',
    panels: 'Panels',
    railPanel: 'Menu',
    listPanel: 'List',
    inspectorPanel: 'Inspector',
    focus: 'Focus',
    prevPane: 'Previous Pane',
    nextPane: 'Next Pane',
    projectSettings: 'Project Settings…',
    zoom: 'Zoom',
    actualSize: 'Actual Size',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    fullScreen: 'Full Screen',
    develop: 'Develop',
    reload: 'Reload',
    devTools: 'Developer Tools',
    window: 'Window',
    minimize: 'Minimize',
    zoomWindow: 'Zoom',
    bringAllToFront: 'Bring All to Front',
    help: 'Help',
    howToUse: 'Quuu Help (README)',
    openDataFolder: 'Open Logs and Data Folder'
  },

  contextMenu: {
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select All',
    copyImage: 'Copy Image',
    openLink: 'Open Link in Browser',
    copyLink: 'Copy Link',
    back: 'Back',
    forward: 'Forward',
    reload: 'Reload',
    openPage: 'Open Page in Browser',
    copyPageUrl: 'Copy Page URL',
    inspect: 'Inspect Element'
  },

  notification: {
    followUpTitle: 'Quuu - Follow-up sent',
    reportFailureTitle: 'Quuu - Report failed',
    pullRequestTitle: 'Quuu - Pull request',
    syncConflictTitle: 'Quuu - iPhone sync',
    invalidSstpHost: 'Enter an SSTP hostname or IP address without a scheme or port.',
    invalidSstpPort: 'SSTP port must be an integer between 1 and 65535.',
    invalidSstpScripts: 'Use at most 100 scripts per notification type, with at most 16000 characters each and no null characters.',
    failedTitle: 'Quuu - Failed',
    reviewTitle: 'Quuu - Review'
  },

  tasks: {
    deleteBusy: 'Wait for QuuuAI conversations and background work to finish, then reset again.',
    notFound: 'Task not found',
    projectNotFound: 'Project not found',
    emptyMessage: 'The message is empty',
    dependencyCycle: 'The dependencies would form a cycle',
    newSessionToast: 'Running in a new session: {{title}}',
    newSessionDetail: '{{reason}}. The previous conversation cannot be continued, so the instructions are folded in and it starts over',
    sessionOwnerUnavailable: 'The {{owner}} that opened this session is unavailable',
    cliUnavailable: 'This task belongs to {{cli}}, and no {{cli}} agent can take it',
    pickUnavailable: 'This task is set to {{agent}}, which is disabled',
    noContinuableSession: 'There is no session to continue',
    createStatusInvalid: 'New tasks can only be Draft, Held, or Queued',
    editWhileRunning: 'The message cannot be changed while running',
    holdWhileRunning: 'A running task cannot be held'
  },

  resolveFailure: {
    'no-target': 'No agent is assigned to run this',
    'target-missing': 'The assigned agent / group was not found',
    'no-usable-agent': 'No agent is enabled',
    'pick-unavailable': 'The agent this task is set to is disabled',
    'other-cli': "No agent of this task's CLI is enabled",
    'no-continuable-agent': 'The agent that opened this session is unavailable',
    'all-busy': 'All agent run slots are busy',
    'all-cooling': 'The agents are in Limit cooldown',
    'all-reserved': 'The run slots are held by another task',
    'fallback-full': 'The fallback agent has no slot left to take over'
  },

  scheduler: {
    tickFailed: 'Could not schedule tasks; will retry automatically: {{error}}',
    automationEvalFailed: 'Could not evaluate automations',
    waitingOnBlocker: '{{task}}: waiting on "{{blocker}}"',
    waitingOnBlockerMore: '{{task}}: waiting on "{{blocker}}" and {{count}} more',
    holderName: '"{{title}}"',
    holderNameMore: '"{{title}}" and {{count}} more',
    anotherTask: 'another task',
    slotHeldByTask: '{{project}}: {{holder}} is holding the slot as P0',
    concurrencyLimit: '{{project}}: concurrency limit ({{max}})',
    slotHeld: '{{holder}} is holding the run slot as P0',
    slotHeldForPullRequest: '{{project}}: {{holder}} is keeping the slot while its pull request is checked',
    agentHeldForPullRequest: '{{holder}} is keeping the run slot while its pull request is checked',
    pickBusy: 'Waiting for {{agent}}, the agent this task is set to',
    sentReserved: 'Sent the reserved message: {{title}}',
    reviewToast: 'Review: {{title}}',
    failedToast: 'Failed: {{title}}',
    alreadyRunning: 'Already running',
    projectDisabled: 'The project is disabled',
    cooldownUntil: '{{agent}} is in Limit cooldown (back at {{time}})',
    coolingUntil: 'The agents are in Limit cooldown (back at {{time}})',
    ownerCoolingUntil: 'The {{owner}} that opened this session is in Limit cooldown (back at {{time}})',
    paused: 'The scheduler is paused',
    moreStuck_one: '{{count}} more is stuck for the same reason',
    moreStuck_other: '{{count}} more are stuck for the same reason',
    queueEmptyHeld: 'The queue is empty ({{count}} held)'
  },

  pullRequestFollowUp: {
    failure: 'CI failed on the pull request. Sent back: {{title}}',
    pending: 'CI is still running on the pull request. Sent back: {{title}}',
    conflict: 'The pull request conflicts with its base. Sent back: {{title}}',
    roundsExhausted: 'Left in review after {{count}} rounds over its pull request: {{title}}'
  },

  run: {
    invalidResult: 'The agent result could not be verified. Check its log for details.',
    canceled: 'Canceled',
    timedOut: 'Timed out',
    limitReached: 'Limit reached',
    signalExit: 'Exited on signal {{signal}}',
    commandNotFound: 'Command not found',
    exitCode: 'Exit code {{code}}',
    unknownCode: 'unknown',
    projectDirMissing: 'The project directory does not exist: {{path}}',
    orphanedOnRestart: 'The process was not found when the app restarted'
  },

  workspace: {
    noReopenableSession: 'This task has no session to reopen',
    noEditorConfigured: 'No IDE / editor is set to open with',
    unknownWorkingDir: 'The working directory is unknown',
    dirMissing: 'The directory does not exist: {{dir}}',
    appMissing: 'App not found: {{path}}'
  },

  githubWeb: {
    signInTitle: 'Sign in to GitHub'
  },

  review: {
    recordedPullRequest: 'Pull request #{{number}}',
    tabUnidentified: 'Cannot identify the pull request tab',
    githubOnly: 'Only GitHub pull requests can be opened',
    viewAreaUnreadable: 'Cannot read the pull request view area',
    fetchFailed: 'Could not fetch pull requests',
    prVerificationIncomplete: 'Pull request verification is incomplete. Refresh to retry.',
    prOwnershipUnknown: 'Pull request URLs were found, but this task’s commit ownership could not be verified.',
    filePathUnreadable: 'Cannot read the file path',
    outsideProject: 'Files outside the project cannot be opened',
    taskDiffRevisionUnreadable: 'Cannot read the revision of the task diff',
    historyNotFound: 'No review was kept for that run',
    taskDiffUnreadable: 'Cannot read the task diff',
    fileMissingInRevision: 'The file is not in this revision',
    commitUnreadable: 'Cannot read the commit',
    pullRequestUnreadable: 'Cannot read the pull request',
    repositoryNotFound: 'GitHub repository not found',
    emptyComment: 'Enter a comment',
    pullRequestUnselectable: 'Cannot pick a pull request',
    lineUnselectable: 'Cannot pick a line to comment on',
    pullRequestRevisionUnreadable: 'Cannot read the revision of the pull request',
    commentFailed: 'Could not send the comment',
    commandFailed: 'Could not run the command'
  },

  report: {
    /** The language the report itself is written in. Handed to the generating agent, not drawn. */
    language: 'English',
    failedToast: 'The report for “{{title}}” was not written',
    turnedOff: 'Change reports are turned off',
    noAgent: 'No agent is set to write change reports',
    allCooling: 'Every agent set to write change reports is waiting out a limit',
    projectTurnedOff: 'Change reports are turned off for this project',
    dirMissing: 'The working directory is gone ({{path}})',
    timedOut: 'The report did not finish within {{minutes}} minutes',
    oddExit: 'The generator ended with code {{code}}, so the report may be incomplete',
    noPage: 'The generator wrote no report',
    historyNotFound: 'That report is no longer kept',
    failedExit: 'The generator ended with code {{code}} and wrote no report',
    outsideReports: 'Only generated reports can be shown'
  },
  automation: {
    frequencyUnreadable: 'Choose a daily, weekly, weekday, or continuous frequency without a cron expression',
    noConditions: 'Automation "{{name}}" has no conditions',
    cronUnreadableFor: 'The cron expression of automation "{{name}}" cannot be read',
    nameRequired: 'Enter a name',
    conditionRequired: 'Specify at least one queue condition',
    cronUnreadable: 'The cron expression cannot be read'
  },

  mobileSync: {
    readme: `Quuu

Quuu on the Mac and Quuu on the iPhone talk to each other through this folder.

  mac/    written by the Mac (the iPhone only reads)
  phone/  written by the iPhone (the Mac only reads)
  app/    the iPhone's UI (written by the Mac)

Please do not delete or move anything in here by hand.
If you delete the whole folder, it can be recreated from Quuu's settings on the Mac.
`,
    intentFailed: 'An iPhone action could not be applied',
    imageOmitted: '(image)',
    gone: 'Task not found (it seems to have been deleted on the Mac)',
    wasArchived: 'It had been archived',
    alreadyCreated: 'Already created',
    alreadyGone: 'Already gone',
    editAfterStart: 'It entered execution before the edit ({{status}})',
    alreadyQueued: 'Already queued',
    wasDone: 'It had been marked done',
    alreadyStarted: 'It has already moved on to execution',
    alreadyUnqueued: 'Already off the queue',
    unqueueAfterStart: 'It started running before it could be unqueued',
    notInQueue: 'It was not in the queue ({{status}})',
    alreadyDone: 'Already done',
    doneWhileRunning: 'The next run started before it could be marked done',
    notAwaitingResult: 'It was not waiting for a result ({{status}})',
    ranAgain: 'It has run again since it was read. Check the new result before deciding',
    sendBackDeferred: 'It was running, so the message is held to send when it finishes',
    alreadyArchived: 'Already archived',
    archiveWhileRunning: 'Cannot archive while running',
    unknownDistribution: 'Unknown distribution version',
    emptyDistribution: 'It has no content',
    entryMissing: '{{entry}} is missing',
    stillArriving: 'Not everything has arrived yet',
    screensNotFound: 'The screens to distribute were not found',
    screensEmpty: 'The screens to distribute are empty'
  },

  conversation: {
    undisplayable: '(content that cannot be displayed)',
    moreFiles: '{{file}} and {{count}} more',
    awaitingMore: '(waiting for more)',
    changed: 'The displayed conversation has changed'
  },

  terminal: {
    ptyHostMissing: 'The built-in terminal PTY host was not found',
    ioUnavailable: 'Cannot open the built-in terminal I/O',
    exited: 'The terminal has exited',
    projectTaskNotFound: 'Project task not found'
  },

  telemetry: {
    badEndpoint: 'Enter the OpenTelemetry endpoint as an http:// or https:// URL, for example http://192.168.10.4:4318.'
  },

  network: {
    pairingClosed: 'Pairing is not open on the host. Open pairing in its Settings › Multiple Computers and try again.',
    wrongCode: 'That code does not match the one the host shows.',
    unreachable: 'Could not reach a Quuu host at {{address}}.',
    badAddress: 'Enter the host as an address and port, for example 192.168.1.20:47810.',
    notPaired: 'This computer has not been paired with this host.',
    onHost: 'This opens on the host computer, so it is not available while this window shows the host.'
  },

  ipc: {
    operationFailed: 'The operation could not be completed'
  },

  dialog: {
    cancel: 'Cancel',
    applications: 'Applications'
  },

  githubApp: {
    slugEmpty: 'The app slug is empty',
    connectionFailed: 'Could not connect to GitHub',
    loginNotFound: '{{login}} was not found',
    rateLimited: 'Hit the GitHub rate limit',
    badStatus: 'GitHub returned {{status}}',
    responseUnreadable: 'Could not read the GitHub response',
    notBot: '{{login}} is not a bot',
    description: 'Identity used for GitHub operations by AI agents Quuu launches',
    canceled: 'Canceled',
    browserTimedOut: 'The creation in the browser did not finish',
    createUnconfirmedPage: 'Could not confirm the creation',
    stateMismatch: 'The returned handshake did not match',
    createInProgressPage: 'The creation is already in progress',
    installUnconfirmedPage: 'Could not confirm the installation',
    installUnconfirmed: 'Could not confirm the GitHub App installation',
    installCheckingPage: 'Confirming the installation',
    donePage: 'All set. Return to Quuu',
    logoPending:
      'One thing is left, and GitHub takes it only by hand: the icon. Until it is set, every pull request the agents open wears a badge that is not Quuu.',
    logoDownload: 'Download the icon',
    logoSettings: 'Set it on GitHub',
    createdInstallUnconfirmed: 'Could not confirm the installation of the created GitHub App',
    keyUnreadable: 'Could not read the GitHub App private key',
    keySaveFailed: 'Could not save the GitHub App private key on this computer',
    createButton: 'Create GitHub App'
  }
}
