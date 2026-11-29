# Patch notes

What changed in each VespCode release, newest first. The app shows these
behind the `?` in the dock and in the update dialog.

Add to `## Unreleased` as you go (`bun run changelog` drafts it from the
`feat:` and `fix:` commits since the last release). `bun run release`
turns it into the new version's section. Keep each item to one short line,
without a closing full stop.

## Unreleased

### New

- Renamed to VespCode, with a move-over from Outcode on first launch
- Patch notes behind the `?` in the dock, and in the update dialog
- Rename, reorder and manage projects from the sidebar
- Chats an agent started fold under their parent
- Chat tabs go back and forward like browser tabs
- New chats' unsent prompts stay in the sidebar as drafts
- Placeholders while lists and panels load
- Session and week usage in the dock, with a ring style setting
- Tool lines in the Worked group say what each call did
- Search runs fold together, and tool groups show diff totals and +N
- Line actions in tool groups
- A copy button on your messages

### Fixed

- Long words in your messages wrap
- The Thinking row no longer flashes between tool calls

## 0.2.0 — 2026-11-28

### New

- A dock and a framed layout, with the dock and panels on either side
- Slate and Chalk themes, plus your own from the themes folder
- A theme picker with app previews
- Text selection tinted with the theme's accent
- Interface and code font settings, including the system font
- A settings window with categories down its side
- Rebindable keyboard shortcuts
- In-app updates, with an update button in the top bar
- Toasts
- A new app icon
- Window controls in the top bar
- A resizable left sidebar and a right sidebar
- Chats with Claude Code, streamed live as markdown
- Claude sessions stay alive across prompts, with a stop button
- A rich transcript with tool rows, thoughts, diffs and links
- Chats saved under projects in the sidebar, with sessions resumed
- Chats titled from their first prompt
- A model picker with effort and fast mode
- Pick the model that writes chat titles
- Providers settings and Outcode's own MCP server
- Prompts sent mid-turn go in after the running tool call
- An image viewer for attached images
- The provider's mark on sidebar chat rows
- Subagent rows and a thread view
- A background tasks chip under the composer
- Outcode's mark on its own MCP tool lines
- A prompt minimap down the transcript's edge
- A branch picker beside the folder chip
- Context percent beside the ring
- A plan usage ring in the dock
- Worktrees per chat
- Back and forward through chats
- Chat tabs in the top bar, and jump to them by number
- A simpler secret request card
- Codex as an agent
- Prompt suggestions
- `@` file mentions in the composer
- Commands, skills and file mentions drawn as tags in the composer
- An Active section in the sidebar for running and unread chats
- Sharper tool diffs and file reads, with diff settings
- Project and branch chips under the composer
- A tab strip in the tabs panel
- A searchable file tree, with a toggle for ignored files
- Terminal tabs
- Maximize the tabs panel over the chat
- The composer morphs into a new chat's thread and back
- Edit files in the tabs panel
- A file opened from the tree focuses its tab
- Uncommitted changes in the tabs panel
- Open a chat's menu from its header title
- Git history and commit tabs
- Hand a chat off to another model or agent
- Antigravity as an agent, with its plan usage in the dock
- Notices on the new chat view when an agent CLI has an update
- Agents start other agents through Outcode's MCP server
- Chats awaiting approval show in Active, with threads kept together
- A reworked sidebar of per-project chats with clear statuses
- New chat as an icon by the sidebar search, with a draft row in its project
- A warning above the composer when close to a usage limit
- Our own right-click menu, with Refresh
- A file tree menu: add to chat, copy path, rename, delete
- Notifications for finished, waiting and failed chats, with sounds and a badge
- Transcript width, compact mode and tool-call visibility settings
- Git status marks in the file tree
- Search text across files from the file panel
- Git change marks in the editor gutter
- Idle Claude chats compact themselves, and show the auto-compact point
- A background shell's output live in a tab
- A turn's work folds behind a Worked-for row
- The file tree follows changes on disk
- An open thought shows unboxed under its row
- Fork a chat from any assistant reply
- See and undo a turn's changes
- Browser tabs, with browser tools for agents
- Picked page elements show as tags in the prompt
- Panel tabs come back after a restart
- Find in chat

### Fixed

- Tighter sizes and styles across buttons, menus and segmented controls
- A softer composer focus border
- Settings descriptions fit on one line
- The access menu stays steady when plan mode toggles
- No path tooltip on sidebar project headers
- macOS traffic lights centred and aligned with the top bar
- Tidier Claude settings copy and account line
- Busy-send options renamed to queue, steer and interrupt
- A new chat tab uses the normal tab colour
- A reworked light theme
- Trailing newlines in tool diffs and file reads
- Tool rows' tense, failure colour and labels
- The time shows before the provider mark in sidebar rows
- Cmd+W no longer closes the window on macOS
- The file search has its own row
- The close-tab shortcut closes a markdown preview's tab
- No overscroll bounce on macOS
- Empty panel buttons no longer overflow their shortcut keys
- A pointer cursor on file tree rows
- Antigravity checks no longer start a login; sign in with a pasted code
- Antigravity subagents' work shows under their launch
- No console flashes from Antigravity's background updater
- The composer no longer jumps or slides over the transcript
- Focus moves to the next panel tab when one closes
- Even type in pickers, settings controls and the narrow composer
- A chat's context usage survives restarts
- No busy note in the branch picker
- Claude shows thinking summaries
- Claude's context usage shows as a reply starts
- Claude's background work carries across turns
- The waiting thinking row stays inside its tool group
- App shortcuts work inside browser tabs
- Shorter update dialog copy

## 0.1.1 — 2026-11-08

### New

- Agents can show images and SVGs in the chat
- Pi as an agent
- Pi's sessions in the usage panel

### Fixed

- The slid chat column stays clear of the minimap

## 0.1.0 — 2026-11-07

### New

- Background shells show live in the transcript
- File search marks its matches
- Collapse all in file search
- A redesigned find widget in the file editor
- Tool lines as icon rows
- Read files show in the diff view
- A wider sidebar
- Big pastes fold into a chip

### Fixed

- Sign in to Claude through the browser, like the CLI
- Claude login refreshes are no longer cut off

## 0.0.9 — 2026-11-06

### New

- Search text in files from the file panel
- Continue a chat in another agent
- Restyled background tasks and compact chips
- The secret request card restyled as the composer

### Fixed

- Claude's context window shows before the first turn ends
- The conversation stays comfortable before panels hit their minimums
- The composer placeholder fits on one row

## 0.0.8 — 2026-11-02

### New

- A transcript minimap
- A chat details card
- Changes and GitHub rows in chat details
- A sync row in chat details
- The chat's cost in chat details
- Choose what chat details shows
- Git status marks in the file tree
- A send in background shortcut
- Find in chat

### Fixed

- The changes row is disabled when the tree is clean

## 0.0.7 — 2026-11-01

### New

- An optional agent activity line in the sidebar
- Per-provider runtime settings and Claude compaction controls
- A redesigned providers settings page

### Fixed

- Live thoughts stay folded
- Terminal tab tooltips stay on one line
- No horizontal scrollbar in the composer on macOS

## 0.0.6 — 2026-10-31

### New

- A worktree setup card in the transcript
- Styled task stop and output tools for Claude
- Subagent threads
- A subagent hover card, with durations
- A subagent breadcrumb, with back and forward
- A brain icon and preview line for thoughts
- A redesigned background tasks card
- Prompt history in the composer
- Clickable file and web links in agent replies
- An archive chat shortcut
- Maximize the right sidebar
- Comment on diff lines
- Consecutive file edits group together
- The Slate dark palette
- Redesigned folder, branch and workspace pickers
- Sidebar search and Add project
- A warning above the composer when nearing usage limits
- MCP tool calls labelled by server and tool
- Git changes in the editor gutter
- Inline tags in the composer and sent prompts
- Undo a turn's changes
- Folders watched for changes on disk

## 0.0.5 — 2026-10-31

### New

- A file tree menu: add to chat, copy path, rename, delete
- Tool file changes render like the diff tab
- Pick the model that titles chats
- Worktree branches named after what they're for
- Slash commands, with compaction, goals and feedback
- Claude's Skill calls show as skill rows
- Idle chats archive themselves
- Agents can show HTML pages in the chat

### Fixed

- The harness icon is centred in usage model rows
- A shorter hover delay on sidebar chat cards
- Chats get their title as their first turn starts
- Deleted projects stay out of the sidebar

## 0.0.4 — 2026-10-30

### New

- A diff tab in the right sidebar
- A Latest turn scope in the diff tab
- Openable tabs listed in an empty right sidebar, and a diff shortcut
- A history tab with a commit graph
- Diff and commit files start folded
- Shortcuts for the file panel, right sidebar, history, file search and tabs
- A tab's icon turns into its close button on hover
- Shortcuts grouped into categories
- The top bar dims under modals and stays draggable
- Mermaid diagrams and math in markdown
- Worktree location and branch prefix settings
- Automatic update checks and a pre-release channel
- Terminal tabs named after what runs in them
- Delete a worktree chat's branch along with it
- A command palette

### Fixed

- The history graph's columns menu no longer crashes
- Modals close on a backdrop click again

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

- Chats with Claude Code, Codex and OpenCode
- Access modes, plan mode and tool approvals
- A model picker with reasoning effort and fast mode
- A sidebar with pins, archive and project groups
- A chat hover card in the sidebar
- Chats titled automatically after the first exchange
- A queued prompt tray: reorder, send now or remove
- Rebindable shortcuts, shown in tooltips
- Notifications, sounds and an unseen badge
- Context window and plan usage rings under the composer
- Back and forward through chats
- A git branch picker and worktree chats
- Attachments, `$` skills and `@` file mentions
- Long user messages collapse
- A file panel with a file tree and search
- A resizable right sidebar with file editor and terminal tabs
- Background agents and shells, shown and stoppable
- Drafts kept, with new-chat drafts in the sidebar
- The open chat survives reloads
- Agent CLI updates on the new chat view
- Project favicons in the folder picker
- In-app updates

### Fixed

- PowerShell tool calls render as commands
- http(s) links open
- The branch picker locks once a chat starts
