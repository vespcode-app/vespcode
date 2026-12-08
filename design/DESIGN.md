# VespCode redesign — the design language

Experimental redesign on branch `experiment/redesign`. The reference is
`design/mockup.html` (screenshots: `design/mockup-dark.png`,
`design/mockup-light.png`). Open the HTML and read its CSS: every size, color
and spacing below comes from it.

The goal: modern, flat, simple, precise. A tool for people who live in it all
day. Every existing feature stays; only how things look (and, where it helps,
where they sit) changes.

## Hard rules (what "no AI slop" means here)

- No gradients (except the existing `shimmer` text effect for live work), no
  glows, no blur / glass, no decorative shadows. Shadows only on things that
  float: menus, popovers, tooltips, dialogs, toasts (`shadow-lg shadow-shadow/25`
  at most).
- No pills: `rounded-full` only on dots, avatars, switches, progress rings.
- No colored icon tiles, no emoji, no decorative accent stripes / left borders,
  no ALL-CAPS tracked labels, no hero headings, no "badge soup".
- No cards inside cards. Group with whitespace or a hairline, not a box. A box
  (border + radius) is for things that are genuinely a unit: the composer, a
  code block, a diff, a user message, a dialog, a popup.
- One accent (`accent`), used sparingly: the send button, primary buttons,
  checked switches/checkboxes, focus. Status colors (`success`, `warning`,
  `danger`, `info`) only for status, as text or a 6px dot, never as a filled
  background block (a `/10` tint behind a destructive menu item is fine).
- No motion beyond 150ms color/opacity transitions (popups may also scale from
  0.98). No `active:scale-*` bounces.
- Keep the copy as it is. Don't invent marketing phrasing.

## Color: theme tokens only

Only the theme's classes exist (Tailwind's palette is cleared, see
`src/index.css`): `bg`, `surface`, `raised`, `hover`, `border`, `text`, `muted`,
`accent`, `accent-fg`, `success`, `danger`, `warning`, `info`, `shadow`. Lighter
variants come from opacity (`bg-hover/60`, `border-border/80`). Never hardcode
hex colors (agent brand marks excepted).

Two planes:

- **Chrome** = `bg-surface`: the top bar and dock, framing the inset box.
- **Work** = `bg-bg`: the inset box (`rounded-[10px] border border-border`, 4px
  from the window's edges) and everything in it: the chats sidebar, chat
  panes, tabs panel, files panel, editors.

Columns inside the box are split by a 1px `border-border` hairline. Lines *inside* a plane
(a header's bottom edge, a list's footer) are quieter: `border-border/80`.

Surfaces on a plane:

- `bg-raised` — a user message, inline code, a filled control.
- `bg-hover` — hover (`hover:bg-hover/60` for list rows) and selected
  (`bg-hover`, text goes `text-text`).
- Popups (menus, popovers, selects, dialogs): `bg-surface` + `border-border`.

Text: `text-text` for content and active things; `text-muted` for
secondary text, icons, placeholders, inactive rows/tabs. Unread / important
rows lift their title to `text-text`; the rest of the row stays muted.

## Type

Font is the user's setting (`font-sans`, Geist by default); code is `font-mono`.

| use | class |
| --- | --- |
| meta: times, counts, kbd hints, section counts | `text-[11px]` |
| secondary: picker labels, chips, footers, group headers, top-bar tabs | `text-xs` (12px) |
| **UI default**: rows, menus, panel tabs, buttons, inputs | `text-[13px]` |
| chat prose, user messages, composer text | `text-sm` (14px), `leading-6` |
| panel/modal titles | `text-[13px] font-medium` or `text-sm font-medium` |
| page titles (settings page heading) | `text-base font-medium` |

- Weights: 400, and 500 for titles / the selected tab / emphasis. 600 only for
  markdown headings. Never bold whole rows.
- `tabular-nums` on every number that changes (times, counts, +/−, percents).
- Paths, commands, branch names in tool/step lines: `font-mono text-xs`.

## Size & shape

- 4px grid. Panel padding `px-2` (rows) / `px-3` (text).
- Heights: icon buttons in rows `size-6`; chrome / toolbar icon buttons
  `size-7`; list rows `h-7.5` (30px; file tree `h-6.5`); menu items `h-7`;
  inputs & buttons `h-7`–`h-8`; panel header rows `h-10`.
- Radius: `rounded-md` (6px) for rows, buttons, inputs, chips, tabs;
  `rounded-lg` (8px) for popups, code blocks, user messages, diff frames,
  dialogs; the composer `rounded-[10px]`.
- Icons: Phosphor, `regular` weight; `fill` only for a toggled-on state.
  `size-4` in chrome and toolbars, `size-3.5` in rows and menus, `size-3` for
  carets. Icons are `text-muted`, `text-text` on hover/active.
- Every icon-only button has a tooltip (use `IconButton`).

## Patterns

**Dock** (the rail beside the inset box): 40px wide, `size-7` buttons on a
30px pitch (`gap-0.5`), `size-4` regular-weight icons. Chats at the top;
update, usage, patch notes, settings at the foot. An open thing is shown by
`bg-hover text-text`, never a filled icon. Usage glyphs fill the same 28px
square (`DockUsage.tsx`). The top bar's first button sits centred over the
rail.

**Panel header** (top of a panel / tab / pane):
`flex h-10 shrink-0 items-center gap-1 border-b border-border/80 px-2` (or
`pl-3 pr-2` when it starts with text). Title `text-[13px] font-medium`;
context after it in `text-xs text-muted`. A tab's own toolbar, under the
tabs panel's strip (changes, history, a file, a browser tab…), is a
secondary bar: the same recipe at `h-9`, so the two don't read as twin headers.

**Tabs panel strip**: tabs, then `+` right after them, then a spacer and the
maximize toggle at the far end. Panel tabs never squeeze below their title:
past the room the strip scrolls. Empty, the panel lists what can be opened
(a muted "Open a tab" label over list rows), a little above the middle.

**List row**: `flex h-7.5 items-center gap-2 rounded-md px-2 text-[13px]
text-muted hover:bg-hover/60`; selected `bg-hover text-text`. Leading icon
`size-3.5`. Trailing meta `text-[11px] text-muted tabular-nums`. Status:
6px dot (`size-1.5 rounded-full bg-info`) for unread; spinner for working;
`text-warning` words for "needs you".

**Group header** (a project, a section in a list): `h-6.5 px-2 text-xs
font-medium text-muted` with a `size-3` caret and a count at the end in
`font-normal opacity-70`. Sentence case.

**Top bar**: 34px; its buttons (toggles, history, new chat, window controls)
`size-7` like the panel toolbars', centred on y=17; tabs start 3px from its top.

**Tabs** (top bar chats, panel tabs): `h-7 rounded-md px-2.5 text-[13px]
text-muted hover:text-text`, as wide as the title (max 200px); top-bar tabs
are `text-xs` (12px) to suit the 34px bar, 3px down from its top, with a
hairline between them. Active top-bar tab: joined to the inset box below,
`bg-bg text-text rounded-t-lg`, outlined on three sides in `border-border`,
covering the box's top edge, its feet curving into it; hovered ones show
the same shape in `bg-hover/60`, standing on the edge. Active panel tab:
`bg-hover text-text`. Close buttons appear on hover / active, their room
kept either way, so switching moves nothing. Working = spinner in the
mark's place; needs-you = warning dot and the title in `text-text`.

**Inputs & search fields**: transparent fill, `border border-border`,
`rounded-md`, `focus:border-muted/60`; placeholder `text-muted`. A search field
on the chrome plane uses `bg-bg`.

**Buttons**: primary `bg-accent text-accent-fg`; secondary `bg-raised
hover:bg-hover`; ghost for toolbars. Text `text-[13px] font-medium`.

**Popups**: `rounded-lg border border-border bg-surface p-1 shadow-lg
shadow-shadow/25`; items `h-7 rounded-md px-2 text-[13px]`,
highlighted `bg-hover`; separators `-mx-1 my-1 h-px bg-border/60`; labels
`px-2 py-1 text-[11px] text-muted`.

**Chips** (attachments, folder/branch under the composer): `h-6 rounded-md
px-1.5 text-xs text-muted`, hover `bg-hover text-text`. Bordered
(`border border-border bg-bg`) only when it's an object (an attachment).

**Empty states**: one line of `text-[13px] text-muted`, centered, optionally a
single `size-5` muted icon above it. No illustrations.

**Status in a turn / step list**: verb in `text-text`, object in `font-mono
text-xs text-muted`, result at the end (`+N` `text-success`, `−N`
`text-danger`, `✓ passed` `text-success`).

## The chat

- Thread column `max-w-3xl` (720px), centered, `px-6`, turns `gap-5`.
- **User message**: a full-width block, left-aligned (not a right bubble):
  `rounded-lg bg-raised px-3.5 py-2.5 text-sm leading-[22px]`. Attachments as
  bordered chips under the text.
- **Assistant prose**: `text-sm leading-6`, no box.
- **Tool steps**: compact rows `h-6.5`, icon `size-3.5 text-muted`, verb
  `text-text`, object mono muted, result at the end. A group collapses under
  a muted header "Worked for 38s · 5 steps" with a `size-3` caret.
- **Turn footer**: `text-xs text-muted`, a diff stat button (`2 files +45 −4`),
  a `1px` vertical divider, then `size-6` icon buttons (copy, fork, undo).
- **Working**: spinner + `shimmer` "Thinking" + elapsed in `tabular-nums`.
- **Code blocks**: `rounded-lg border border-border/80 bg-surface`, a `h-7.5`
  header with the language/file name (mono, muted) and a copy button,
  separated by `border-border/80`.
- **Composer**: `rounded-[10px] border border-border bg-surface`,
  `focus-within:border-muted/60`. Text area on top (`px-3.5 pt-3 text-sm`),
  a toolbar row under it (`p-1.5`): attach, access mode on the left; model
  picker, context, send on the right. Send = `size-7 rounded-[7px] bg-accent
  text-accent-fg`. Folder / branch chips sit *under* the box (`mt-1.5`).

## Working rules for this branch

- Restyle; don't restructure logic, stores or APIs. Keep every feature,
  prop, handler, shortcut, aria label and `data-*` hook that something reads
  (search for usages before renaming or dropping a class that looks like a
  hook, e.g. `group/row`, `data-compact`, `.markdown`, `.toast`).
- Reuse `src/ui/` (it's being restyled to match this spec). Don't fork
  primitives inside features.
- Keep each file's comments accurate; update one if your change makes it wrong.
- Check with `bunx tsc -b` (fast) and `bun run lint`;
  only errors in the files you touched are yours.
