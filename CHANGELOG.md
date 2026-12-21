# Patch notes

What changed in each VespCode release, newest first. The app shows these
behind the `?` in the dock, and each GitHub release carries its own.

Add to `## Unreleased` as you go (`bun run changelog` drafts it from the
`feat:` and `fix:` commits since the last release). `bun run release`
turns it into the new version's section. Write each item as a plain sentence
someone using the app would follow: what they can do now, or what's different
for them, not how it was built. Keep it to one short line (under about 80
characters, or the app cuts it off), without a closing full stop.

## Unreleased

## 0.5.2 — 2026-12-21

### New

- Claude Opus 5.6 and Sonnet 5.6, with Claude Code 2.1.354 or later
- Opus 5.6 is the default model on new installs; your saved default stays

## 0.5.1 — 2026-12-16

### New

- Images Codex generates show in the chat; click one to see it full size
- Codex commands show their output live as they run
- Codex's subagents show in the chat
- Codex's retries, reroutes and MCP servers that fail to start show as notes
- Files Codex cites open from its replies, and its suggestions read cleanly

### Fixed

- Stopping a Codex chat also stops its running commands and subagents
- Switching a Codex chat's access mode takes effect on the next prompt
- MCP servers' questions reach you in Codex chats with full access

## 0.5.0 — 2026-12-08

### New

- A Usage page in Settings, with every agent's plan limits in one place
- Tool groups show the lines an agent read, its search results and file icons
- Commands an agent runs back to back fold into one line

### Changed

- A redesigned look: flatter, sharper surfaces across the app
- A slimmer top bar and dock, with flat tabs shared with the tabs panel
- A new spinner that waves while an agent works and breathes while it waits
- Side panels open and close without animation
- The idle compaction notice sits on the shelf above the composer
- Claude chats start sooner: the agent starts while you type your prompt
- Replies stream more smoothly, and long chats scroll faster

### Fixed

- Opening a long chat no longer stalls the app
- The composer's Tab hint no longer wraps onto a line of its own

## 0.4.1 — 2026-12-05

### New

- Grok is supported as an agent, with its plan usage in the dock
- Pick the folder the file panel shows, from its name at the top of the panel
- Drop files anywhere on a chat to attach them, not just on the composer

### Fixed

- VespCode's own tools show the new app icon in chats

## 0.4.0 — 2026-12-02

### New

- Edit a queued prompt: it moves back into the composer
- Stop a prompt before the agent replies, and edit it in the composer
- Right-click a folder in the file tree to open it in a terminal
- Open an HTML file in a browser tab, from its toolbar
- Each reply shows the files it changed, even after a restart
- Put your files back as they were before any prompt, and undo that
- Checkpoints are cleared with their chat, or after 30 days
- After you undo or restore files, the agent is told which ones
- See an agent's todo list above the composer while it works
- A command palette (`Ctrl+Shift+P`, `⌘⇧P` on macOS)
- Keep your computer awake while agents work, in Settings › General

### Changed

- Queued prompts and usage limits now share a shelf above the composer
- Questions, approvals and plans wait there too, to answer in any order
- Plan usage shows where each limit is heading, and if it'll run out
- Usage turns amber when a limit won't last, not whenever it passes 70%
- One usage popover for every agent in the dock, with sign-in built in

### Fixed

- The transcript says which secret an agent asked for
- On macOS, agents find your tools (like bun and node) when opened from the Dock
- On macOS, Claude's plan usage now shows

## 0.3.1 — 2026-12-01

### New

- Put chats side by side: Split in a chat's header, or Open beside in its menu
- A new Vespa theme, in black and yellow
- Code blocks in replies are syntax-highlighted to match the editor

### Changed

- A new app icon
- Code blocks in replies drop their header, and Copy appears when you hover
- Tables in replies are simpler, and wide ones scroll sideways
- The idle compact notice no longer has a tooltip
- Back and forward are now Alt+Left and Alt+Right on new installs

### Fixed

- Chats remember where you'd scrolled when you switch tabs
- A chat scrolled to the bottom stays at the bottom when it's resized
- Long tooltips no longer stretch the window
- Model names no longer disappear in narrow composers

## 0.3.0 — 2026-11-29

### New

- Read what's new in each release from the `?` in the dock
- Rename, reorder and manage projects from the sidebar
- Chats an agent starts are tucked under the chat that started them
- Lists and panels show placeholders while they load
- Copy your own messages with a button
- Choose where web and file links open, on the new General settings page

### Changed

- Outcode is now VespCode, and offers to bring your data over on first launch
- Each chat tab has its own back and forward, like a browser
- The dock shows session and weekly usage, with a setting for the ring style
- Each tool line says what the call did, with actions right on the line
- Runs of searches fold together, and tool groups show how many lines changed
- Unsent prompts from new chats show in the sidebar as drafts again
- The archive chat shortcut and auto-archiving of idle chats are back
- The update button moved from the top bar to the dock
- Diff settings moved to the General settings page

### Fixed

- Long words in your messages now wrap
- The Thinking row no longer flickers between tool calls
- The thought icon lines up with its label
- The access picker stays next to the model picker as the composer grows
- Special characters in rendered HTML pages show correctly

## 0.2.0 — 2026-11-28

### New

- A dock and a framed layout, with your plan usage in the dock
- Slate and Chalk themes, plus your own from the themes folder
- A theme picker that previews the app in each theme
- Selected text is tinted with your theme's accent colour
- Settings for the interface and code fonts, including the system font
- Chat tabs in the top bar, with shortcuts to jump to them by number
- Browser tabs, which agents can use too
- Elements you pick on a page show up as tags in your prompt
- Antigravity is supported as an agent, with its plan usage in the dock
- Agents can start other agents through Outcode's MCP server
- Fork a chat from any of the assistant's replies
- Prompt suggestions
- View attached images in an image viewer
- An Active section in the sidebar for running, unread and waiting chats
- Each turn's work folds away behind a Worked for row
- Watch a background shell's output live in a tab
- Settings for transcript width, compact mode and which tool calls show
- Settings for how tool diffs and file reads look
- Click a chat's title in its header to open its menu
- A right-click menu of our own, with Refresh
- Panel tabs come back after a restart
- Toast notifications

### Changed

- Rebuilt from scratch, and renamed from Hive to Outcode with a new icon

## 0.1.1 — 2026-11-08

### New

- Agents can show images and SVGs in the chat
- Pi is supported as an agent
- The usage panel includes Pi's sessions

### Fixed

- The chat column no longer slides under the minimap

## 0.1.0 — 2026-11-07

### New

- Watch background shells live in the transcript
- File search highlights its matches
- Collapse every result in file search at once
- A redesigned find widget in the file editor
- Tool calls show as compact rows with icons
- Files the agent reads show up in the diff view
- A wider sidebar
- Big pastes fold into a chip in the composer

### Fixed

- Sign in to Claude through your browser, the same way the CLI does
- Refreshing your Claude login no longer gets cut off

## 0.0.9 — 2026-11-06

### New

- Search for text across files from the file panel
- Carry on a chat with a different agent
- Background tasks and compact chips have a new look
- The secret request card now looks like the composer

### Fixed

- Claude's context window shows right away, not only after the first turn
- The conversation keeps a comfortable width as panels shrink
- The composer's placeholder fits on one line

## 0.0.8 — 2026-11-02

### New

- A minimap of the transcript
- A chat details card
- Chat details shows the chat's changes and GitHub status
- Chat details shows whether the branch is in sync
- Chat details shows what the chat has cost
- Choose what chat details shows
- The file tree marks files by their git status
- A shortcut to send a prompt in the background
- Find text in a chat

### Fixed

- The changes row is greyed out when there's nothing to commit

## 0.0.7 — 2026-11-01

### New

- An optional line in the sidebar showing what each agent is doing
- Runtime settings for each provider, and compaction controls for Claude
- A redesigned providers settings page

### Fixed

- Thoughts stay folded while they stream in
- Terminal tab tooltips stay on one line
- No more horizontal scrollbar in the composer on macOS

## 0.0.6 — 2026-10-31

### New

- The transcript shows a card while a worktree is being set up
- Claude's task stop and task output calls get their own styling
- Subagents get their own threads
- Hover a subagent to see a card with its details and how long it took
- A breadcrumb for subagents, with back and forward
- Thoughts get a brain icon and a one-line preview
- A redesigned background tasks card
- Scroll through your past prompts in the composer
- Click file and web links in agent replies
- A shortcut to archive a chat
- Maximize the right sidebar
- Comment on lines in a diff
- Back-to-back file edits are grouped together
- The Slate dark palette
- Redesigned folder, branch and workspace pickers
- Search the sidebar, and add projects from it
- A warning above the composer when you're close to a usage limit
- MCP tool calls are labelled with their server and tool
- Git changes show in the editor's gutter
- Inline tags in the composer and in sent prompts
- Undo the changes a turn made
- Changes to files on disk show up without a refresh

## 0.0.5 — 2026-10-31

### New

- A file tree menu to add files to a chat, copy their path, rename or delete them
- File changes in tool calls look like the diff tab
- Choose which model writes chat titles
- Worktree branches are named after what they're for
- Slash commands, including compaction, goals and feedback
- Claude's Skill calls show as skill rows
- Idle chats archive themselves
- Agents can show HTML pages in the chat

### Fixed

- The harness icon is centred in usage model rows
- Sidebar chat cards appear sooner when you hover
- Chats get their title as soon as the first turn starts
- Deleted projects no longer come back in the sidebar

## 0.0.4 — 2026-10-30

### New

- A diff tab in the right sidebar
- See only the latest turn's changes in the diff tab
- An empty right sidebar lists tabs to open, and the diff tab has a shortcut
- A history tab with a commit graph
- Files in diffs and commits start folded
- Shortcuts for the file panel, right sidebar, history, file search and tabs
- A tab's icon turns into its close button when you hover
- Shortcuts are grouped into categories
- The top bar dims behind dialogs and can still be dragged
- Mermaid diagrams and math in markdown
- Settings for where worktrees go and how their branches are prefixed
- Automatic update checks, and a pre-release channel
- Terminal tabs are named after what's running in them
- Delete a worktree chat's branch along with the chat
- A command palette

### Fixed

- The history graph's columns menu no longer crashes
- Clicking outside a dialog closes it again

## 0.0.3 — 2026-10-30

### New

- A progress ring while an update downloads
- A usage panel
- A new app icon
- A built-in MCP server for agents
- Built-in tools get their own mark, and ToolSearch its own row
- Agents can ask you for secrets

## 0.0.2 — 2026-10-29

### Fixed

- Fixes to the release process

## 0.0.1 — 2026-10-29

### New

- Chat with Claude Code, Codex and OpenCode
- Access modes, plan mode and tool approvals
- A model picker with reasoning effort and fast mode
- A sidebar with pins, archive and project groups
- Hover a chat in the sidebar to see a summary card
- Chats name themselves after the first exchange
- A tray for queued prompts: reorder them, send one now, or remove it
- Rebind any shortcut, and see shortcuts in tooltips
- Notifications, sounds and a badge for chats you haven't seen
- Context window and plan usage rings under the composer
- Go back and forward through chats
- A git branch picker, and chats in their own worktrees
- Attachments, `$` skills and `@` file mentions
- Long messages you send are collapsed
- A file panel with a file tree and search
- A resizable right sidebar with file editor and terminal tabs
- See and stop background agents and shells
- Drafts are kept, and new chats' drafts show in the sidebar
- The open chat stays open through a reload
- Agent CLI updates, from the new chat view
- Project favicons in the folder picker
- Updates inside the app

### Fixed

- PowerShell tool calls show as commands
- http(s) links open when clicked
- The branch picker locks once a chat has started
