# markdown-org-mode.nvim

## Introduction

An experimental work-in-progress for an Org-mode-like workflow in Markdown:
TODO/DONE markers, promote and demote for headings and lists, and
org-babel-style code block execution, all built on the back of Mdast and an LSP
command architecture described below.

Based of the third [^1] three spikes, the Python and Typescript variantsteach
the code-action machinery, this implementation puts it to use.

[^1]: /var/home/ryan/.config/nvim.lazy/local/lsp-examples/commands

Same job: `TODO` and `DONE` in a Markdown buffer. Different centre of gravity.

|                 | editor side                       | server side |
| --------------- | --------------------------------- | ----------- |
| `../python`     | 159 lines of Lua in 3 files       | 247         |
| `../typescript` | 158 lines of Lua in 3 files       | 150         |
| here            | **94 lines of Lua in `init.lua`** | 3114        |

## Why the Lua collapsed

Not because commands are magic. Because this example dropped one requirement:
**the key is a dedicated one, so there is no default behaviour to protect.**

That single change deletes the probe, the timeout race, the canceller, the
`nvim_feedkeys` replay, and the whole `actions.lua`. All of that exists in the
other two to answer "does this key apply here?" _in the editor_ before deciding
whether to swallow a keystroke. Here nobody asks: the key means "toggle", the
server decides there is nothing to toggle, and nothing happens.

If you overload `<CR>`, you get that machinery back no matter which protocol
method you use. It is the cost of conditional fallthrough, not the cost of code
actions.

## The three pieces

**1. Commands are the implementation.** The server advertises them at
initialize, and that list is a contract Neovim enforces:

```ts
executeCommandProvider: { commands: ["todo.toggle", "todo.completeAll", ...] }
```

`Client:exec_cmd` checks the name against it and sends nothing if it is missing,
so a typo is a key that silently does nothing rather than an error.

**2. The server pushes the edit back.** `workspace/applyEdit` is a request
travelling _server to client_, the only reversal of direction in these three
examples. Neovim's built-in handler applies it, which is why no line of
`lua/markdown_org_mode/commands.lua` touches a buffer. The client answers
`{ applied: boolean }` and the server awaits it: a client may refuse, and a
server that assumes success desynchronises its own copy of the document.

**3. Code actions become thin wrappers.** A `CodeAction` may carry a `command`
_instead of_ an `edit`:

```ts
{ title: "Mark as DONE", kind: "refactor.rewrite",
  command: { title: "Toggle", command: "todo.toggle", arguments: [uri, line] } }
```

One implementation, two surfaces. A beginner presses `gra`, reads a menu and
picks; someone who does this fifty times a day presses `<M-l>` and never sees a
menu. Neither path duplicates logic, and neither needs `resolve`, because a
command is already as cheap to offer as a string can be.

`todo.completeAll` deliberately has **no** code action. It edits every open
document, which no cursor range can express. That asymmetry is the argument for
building on commands and layering actions on top rather than the reverse.

## The editor side, in full

```lua
client:exec_cmd({
  command = command,
  arguments = { vim.uri_from_bufnr(args.buf), vim.api.nvim_win_get_cursor(0)[1] - 1 },
}, { bufnr = args.buf })
```

That is `commands.lua`, and it is the whole of what a command does here: every
function in it names a command and hands over the buffer and the cursor. The
rest of the Lua is scaffolding around it, split so `init.lua` stays readable in
one screen:

| file                      | what is in it                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `init.lua`                | `setup`: a `FileType` autocmd that calls `client.start`, a sweep of already-open buffers for the lazy-loading case, and the re-export of every command |
| `commands.lua`            | one function per command, each a `workspace/executeCommand`                                                                                            |
| `config.lua`              | the defaults, and how a user's table merges over them                                                                                                  |
| `client.lua`              | `vim.lsp.start` and the keymaps                                                                                                                        |
| `filetypes.lua`           | the markdown extensions Neovim does not know on its own                                                                                                |
| `execute-lsp-command.lua` | the `exec_cmd` call above                                                                                                                              |
| `region-editor.lua`       | the popup that edits a block, list item or section                                                                                                     |
| `mode.lua`                | the cursor and mode a key pressed in insert mode has to give back                                                                                      |

## Promote and demote

Headings and list items are both outlines, so one key moves whichever the cursor
is in. The server decides which from the document; nothing in Lua looks at the
buffer to find out.

| key               | command                                    | acts on                                   |
| ----------------- | ------------------------------------------ | ----------------------------------------- |
| `<M-h>` / `<M-l>` | `org.promote` / `org.demote`               | the heading or list item under the cursor |
| `<M-H>` / `<M-L>` | `org.promoteSubtree` / `org.demoteSubtree` | the same, plus everything nested under it |

Outside a list the cursor does not have to be on the heading: prose belongs to
the section above it, and that is the section that moves. Inside a list the list
wins, because it is the closer reading of where the cursor actually is.

Eight further commands name the kind explicitly, `org.heading.promote` through
`org.list.demoteSubtree`, and are advertised so `:OrgMdListDemote` and friends
work. They need no keybinding: the four above already reach both kinds. What
they add is insistence, so `org.list.demote` on a line with no list says so
rather than quietly demoting the heading above it.

Nothing happens at the edges. An H1 cannot be promoted, nor can a list item
already at the outermost level, and both answer with a message rather than an
edit.

### Promotes that would leave the list

A promote lands an item beside the item that contained it, which only makes them
siblings if they are written the same way. A bullet under an ordered item is
not:

```markdown
1. foo
   - bar <- promote
```

`- bar` would go to column 0, where the changed marker ends the ordered list and
starts a new one. The item is no longer nested, so it is the first item of its
own list, and `<M-l>` cannot put it back: there is no previous sibling to nest
under. The move has no inverse, so by default it is refused. The same applies to
`*` under `-` and to `1)` under `1.`, which are also separate lists.

```lua
opts = { keep_within_list = false }  -- allow it anyway
```

### What a list shift does and does not touch

Only leading whitespace. The column an item moves to is read off a real node:
the sibling it is nesting under, or that sibling's existing children when it
already has some. So `1. ` indents three, `10. ` indents four, and a list that
already uses four-space steps keeps using them, without any of those widths
being written down.

The obvious alternative, mutating the tree and re-serializing it, was tried and
rejected. `mdast-util-to-markdown` normalizes everything it touches: `+` bullets
become `-`, `_em_` becomes `*em*`, `[[Wikilink]]` comes back escaped, and
ordered markers renumber. That is silent data loss in exchange for pressing an
indent key.

The one exception is the number on a demoted ordered item, which is rewritten to
`1` when the demote starts a new sublist. That is not tidiness, it is required:
an ordered item may only interrupt a paragraph if its number is 1, so

```markdown
1. one 2. two
```

is not a sublist at all. It is the paragraph `one 2. two`. Every other number is
left as the author wrote it, including when a demote joins a sublist that
already exists and so has no paragraph to interrupt.

That distinction is easy to get wrong by reading the output rather than parsing
it, so `server/markdown-list.test.ts` re-parses every shift and asserts the
moved item's actual nesting depth changed by one, rather than that the text
looks right.

## Running code blocks

`<C-c><C-c>` runs the fenced block under the cursor and writes what it printed
into a block underneath. The two are linked by name, not by adjacency: the
source carries `id=`, the result carries `output-of=`.

````markdown
```js id=greet
export function greet(name) {
  return `Hello, ${name}!`;
}
console.log(greet("world"));
```

```text output-of=greet
Hello, world!
```
````

A block with no `id=` gets one written onto its fence the first time it runs,
counting up from the language tag (`python-1`, `python-2`). An id rather than
adjacency means a re-run overwrites the same block after you have moved it,
written prose between the two, or added a second block underneath.

Running the block is one of three things `<C-c><C-c>` does; see
[the dwim key](#the-dwim-key) for the other two. `:OrgMdExecuteCodeBlock` and
`markdown.codeBlock.execute` are the block on its own, which is what the
code-block-only key would call if you bound one.

| tag                                                  | runs with                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------- |
| `js`, `javascript`, `mjs`, `node`                    | `node`, as an ES module, so `import` and top-level `await` work |
| `ts`, `typescript`                                   | `node`, which strips the types itself                           |
| `py`, `python`, `python3`                            | `python3`                                                       |
| `rs`, `rust`                                         | `evcxr --disable-readline`                                      |
| `bash`                                               | `bash`                                                          |
| `sh`, `shell`, `shellscript`, `posix`, `posix-shell` | `sh`                                                            |
| `fish`                                               | `fish`                                                          |
| `zsh`                                                | `zsh`                                                           |
| `lua`                                                | `lua`                                                           |
| `rb`, `ruby`                                         | `ruby`                                                          |
| `pl`, `perl`                                         | `perl`                                                          |
| `php`                                                | `php`                                                           |
| `r`                                                  | `Rscript`                                                       |
| `jl`, `julia`                                        | `julia`                                                         |
| `go`, `golang`                                       | `go run`                                                        |
| `java`                                               | `java` source-file mode                                         |
| `powershell`, `ps1`, `pwsh`                          | `pwsh -File`                                                    |

Type stripping is not compiling, so a TypeScript block using `enum` or
`namespace` is refused by node itself. That refusal is stderr like any other and
gets written back where you can read it.

Add a language, or change how one runs:

```lua
opts = {
  interpreters = {
    python = { command = "uv", args = { "run", "python" }, extension = ".py" },
  },
}
```

### What gets written back

`output_mode` decides. The default is `stdout`:

| mode       | the result block holds                                                   |
| ---------- | ------------------------------------------------------------------------ |
| `stdout`   | what the program printed; on failure its exit code and traceback instead |
| `combined` | stdout and stderr together, always                                       |
| `separate` | two blocks, tagged `stream=stdout` and `stream=stderr`                   |

A single block overrides the setting by writing `results=<mode>` on its own
fence, which is org-babel's `:results` header argument spelled the way an info
string can spell it.

The three are entries in `OUTPUT_FORMATTERS` in
`server/markdown-code-block-output.ts`, and a formatter returns a _list_ of
blocks rather than a string. That is the whole extension point: wanting stdout
and stderr apart, or a third block holding how long the run took, is a new entry
in that table and nothing else. `output_edits` already creates, finds and
replaces one block per spec, matching each by its id _and_ its attributes, so
neither the edit machinery nor the command nor any Lua has to change.

Nothing here is sandboxed. `<C-c><C-c>` runs the code in the buffer as you, the
same as `:!` does, so a block runs when you ask for it and never on open, on
save, or from the `gra` menu. `execute_timeout_ms` (10s by default) kills a
block that hangs, keeping whatever it printed first.

## Editing a region in a popup

`<M-e>` opens whatever the cursor is in as a floating buffer, and `:w` sends it
back. `<C-c>` throws the edit away. Nothing is written by the editor itself: the
popup asks the server for the region and hands it back, so the document only
ever changes through an edit the server produced.

The key is bound in insert mode as well as normal, because the block worth
editing is usually the one being written. The popup is a window of its own, so
insert mode cannot just be left running in the document behind it: `mode.lua`
records the window, cursor and mode, insert is left before the popup opens, and
all three come back when it closes, so the sentence the key was pressed in the
middle of can be finished. Nothing comes back if the popup is left open and the
work moves to another window; being dragged back from there is not something
closing a popup licenses.

Which region is the server's decision, innermost first, the same rule the plain
`<M-h>` follows:

| the cursor is in    | the popup holds                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| a fenced code block | its body, in that language's filetype, dedented                                                                                             |
| a `$$` math block   | its body as `tex`, dedented and unquoted; both `$$` lines stay in the document                                                              |
| an admonition       | its body with the `> ` markers stripped, so what you edit is markdown rather than quoted markdown; the `[!NOTE]` line stays in the document |
| a list item         | the item's children, dedented; its own line stays in the document                                                                           |
| a footnote          | the body of the `[^key]:` definition, dedented; the label line stays in the document                                                        |
| a section           | everything under the heading up to the next heading of the same or a shallower level, sub-sections included                                 |

A fence and a math block cannot overlap, so nothing rests on their order. A list
item, an admonition and a footnote definition each nest inside the others, so
none wins by rule: all three are resolved and the narrowest is taken. A callout
written under a bullet opens as the callout, and a list written inside a
footnote opens as the list item.

The label line stays out of the footnote's region for the reason a heading line
stays out of a section's: it is what the region hangs off, and rewriting it from
inside would rename the note and orphan every reference to it.

The popup is exactly the region's lines, so a trailing blank line in it is a
trailing blank line in the document, and emptying it deletes the region. Writing
to an item that has no children yet inserts them at its content column.

### Language servers in the popup

A block of python opens with the completion, diagnostics and hover a `.py` file
would have. That takes two things Neovim insists on before it will attach a
server: an empty `'buftype'`, because its own enable callback returns early on
anything else, and a `file://` name it can walk up from to find the project's
`pyproject.toml` or `tsconfig.json`. So the popup buffer takes a name beside the
source document, `notes/README.code-42.py` for a block anchored at line 42 of
`notes/README.md`, and the extension comes from the fence's info string
(`lang_extensions` for a tag the built-in table misses).

That name is only a claim. `:w` still goes to this plugin's server, which edits
the document, and the path is never created: `git status` and a file picker see
nothing. One consequence is worth knowing, and is usually welcome: `BufWritePre`
now fires on the popup, so a format-on-save setup formats the block's code
before it is sent back.

Set `popup_lsp = false` for the isolated scratch buffer the popup used to be.

Six commands, for a caller that wants to say which:

| command                | region                                                   |
| ---------------------- | -------------------------------------------------------- |
| `:OrgMdEditRegion`     | whichever of the five the cursor is most specifically in |
| `:OrgMdEditCodeBlock`  | the fenced block                                         |
| `:OrgMdEditMath`       | the math block's body                                    |
| `:OrgMdEditListItem`   | the item's children                                      |
| `:OrgMdEditHeading`    | the section's contents                                   |
| `:OrgMdEditAdmonition` | the callout's body                                       |

An explicit one says there is nothing of that kind under the cursor rather than
falling back to another, for the reason `:OrgMdListDemote` does.

On the server the six are the `get`/`setText` pairs in `REGION_COMMANDS`, and
all of them go through `markdownRegionGet` and `markdownRegionSetEdits` in
`server/markdown-region.ts`. A region is a run of whole lines plus the prefix
they carry, so a new kind is a function returning those two things.

## Inserting an admonition

`<M-a>` picks a callout type through `vim.ui.select` and writes it. Where it
lands is the server's decision, not the key's:

| pressed on         | what happens                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a visual selection | the selected lines are quoted under the marker, keeping their relative indentation, blank lines included so the callout does not end at the first one              |
| a list item        | an empty callout is written as a child of that item, at the column the item's own marker declares, with no blank line that would make the list loose               |
| anything else      | an empty callout is written at the cursor, separated by a blank line from a non-blank neighbour so it does not swallow the paragraph below it as lazy continuation |

Without a selection the cursor lands in the body, in insert mode. The syntax is
GitHub's, which Obsidian and most static site generators also render:

```markdown
> [!WARNING]
> here be dragons
```

`:OrgMdInsertAdmonition` does the same, and takes a range:
`:'<,'>OrgMdInsertAdmonition` wraps those lines.

The five types offered are the ones GitHub renders. A renderer that knows more
of them is reason to extend the list:

```lua
admonition_types = { "NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION", "QUESTION" },
```

The server writes whatever name it is given, checking only that it is one a
`[!...]` marker can hold. On the server this is `markdown.admonition.insert`,
handled by `markdownAdmonitionInsertEdits` in `server/markdown-admonition.ts`,
which returns the edits and where the cursor should end up; the reply is only
acted on once the client says it applied them.

## Creating and editing links

`<C-c><C-l>`, org's own link key, and org's own three jobs behind it. Which one
runs is the document's decision:

| pressed on          | what happens                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| a visual selection  | the selection becomes the display text and only the destination is asked for                                     |
| a link              | both prompts open with what is already there, and the rewrite keeps the spelling it found                        |
| anything else       | both prompts open empty and a new link is written at the cursor                                                   |

Normal and visual only, for the reason `<C-c><C-c>` is normal only: `<C-c>` in
insert leaves insert without firing `InsertLeave`, so a mapping there is a trap.

Leaving the text empty writes `<url>`, which is what a link with nothing to show
already is. Leaving the URL empty, or pressing escape at either prompt, writes
nothing.

A new link, or a wrapped selection, is written as a reference by default, with
its destination in a definition below the block it sits in:

```md
some text regarding [some link]

[some link]: http://localhost:38080/
```

A label already defined with the same url is reused without a second
definition; one defined with a different url gets a `-2`, `-3`... suffix, written
as `[some link][some link-2]`. Text a label cannot hold (brackets, a line break)
falls back to an inline link. For inline links always:

```lua
link_reference = false,
```

A link already in the document keeps its spelling whichever way this is set.

### The five spellings

Editing recognises every form markdown has for a link, and writes back the one
it found:

| written             | form        | an edit of it                                              |
| ------------------- | ----------- | ---------------------------------------------------------- |
| `[text](url)`       | inline      | stays inline, or collapses to `<url>` if the text is cleared |
| `![alt](url)`       | image       | stays an image                                              |
| `<url>`             | autolink    | becomes `[text](url)` once it is given text                  |
| `https://example`   | bare        | the same, brackets and all                                   |
| `[[Target\|text]]`  | wiki        | stays a wikilink; the target is a target, not a url          |
| `[text][id]`        | reference   | the new destination goes to the `[id]:` definition           |

satteri normalises the middle four into ordinary `link` nodes - a wikilink
arrives with its target in `url` and no trace of the brackets it was written
with - so the node alone cannot say what was typed. The source text at the
node's own offsets can, and that is what `form_of` in `server/markdown-link.ts`
reads. It is the whole reason an edit does not quietly rewrite `<https://x>` as
`[https://x](https://x)`.

The one direction a spelling is allowed to change is the one that adds
information: an autolink or a bare url has nowhere to put display text, so
giving it some promotes it to an inline link, and taking an inline link's text
away collapses it back rather than writing `[](url)`, which renders as an empty
click target. A wikilink stays a wikilink either way, being a different
namespace rather than a different spelling.

A reference keeps its label and sends the destination to its definition, which
is the point of the spelling. A collapsed `[id][]` or shortcut `[id]` shows its
own label, so while the text still is the label the source is left alone; once
it is not, the reference is written out in full as `[text][id]` so the text has
somewhere to live. A `[text][id]` with no `[id]:` under it is not a reference at
all - CommonMark leaves it as the characters it is written with - so the key
writes a new link there rather than editing something that only looks like one.

Titles survive: `[text](url "T")` keeps its title, and a definition keeps its
own. A destination holding whitespace or parentheses is wrapped in `<>`, which
is the only way markdown can hold one.

`:OrgMdInsertLink` does the same. On the server this is two commands rather than
one, `markdown.link.at` and `markdown.link.set`: the first is the only command
here besides `markdown.region.get` that answers with data rather than an edit,
because the client cannot know whether it is looking at a wikilink or an
autolink without reparsing the document, and that is exactly the duplication
this plugin exists to avoid.

### Converting a link to a reference

`<C-c><C-r>` (`:OrgMdLinkToReference`, or the "Convert link to reference" code
action) turns the inline link under the cursor into a shortcut reference and
moves its destination to a definition below the block it is in:

```markdown
[Hide dates](https://app.example/t/1)
```

```markdown
[Hide dates]

[Hide dates]: https://app.example/t/1
```

Definitions written from the same block stack under one another. A definition
that already has that label is reused when it points at the same place; when it
points elsewhere the new label is numbered, `[text][text 2]`.

## Inserting a footnote

`<M-f>` asks what the note says through `vim.ui.input` and writes both halves of
it: the `[^key]` reference where the cursor was, and the definition in the first
place below it a definition can legally sit. Normal mode and insert, because a
footnote is wanted halfway through the sentence it hangs off.

```markdown
Some prose[^309d23e] here.

[^309d23e]:
    A note about it.

Next paragraph.
```

The key is a hash of the content rather than a number. A number renumbers as the
document grows and every reference to it goes stale, whereas a hash is stable
for as long as the content is, and the same note written twice in two files is
called the same thing in both. A key already taken widens a character at a time
until it is free; two notes of identical wording, which no width can separate,
fall back to counting.

Seven hex characters by default. Raise it for longer keys:

```lua
footnote_key_length = 12,
```

Where the definition lands is the server's decision. It goes after the top-level
block the cursor is in, not the innermost one: a definition indented under a
list item is read as part of that item and defines nothing, so a footnote taken
from inside a list still clears the whole list. Blank lines are added on either
side where a neighbour is not blank already.

The label gets a line of its own and the content is indented under it, rather
than the more compact `[^key]: A note about it.`. Both parse the same, but only
this shape is a region: `<M-e>` on the definition opens the body in the popup,
where the note can grow to several paragraphs. The compact spelling still reads
back, as a definition whose body is empty.

The cursor comes back just past the reference rather than going down to the
definition. The sentence was mid-flight, and the content was already typed at
the prompt, so there is nothing to do down there.

`:OrgMdInsertFootnote` does the same. On the server this is
`markdown.footnote.insert`, handled by `markdownFootnoteInsertEdits` in
`server/markdown-footnote.ts`, which returns the edits, the name it chose and
where the cursor should end up; the reply is only acted on once the client says
it applied the edits.

## Inserting a heading or item

Org's two creation keys. Whichever outline the cursor is in is the one that
grows, decided the same way `<M-h>` decides what to promote:

| key | command | writes |
| --- | --- | --- |
| `<M-CR>` | `org.insertSibling` | a heading or list item at the same level |
| `<M-S-CR>` | `org.insertChild` | the same, one level deeper |

Both land after everything nested under the thing they were pressed on: a
sibling written before its predecessor's children would have adopted them. The
cursor ends up at the end of the new line in insert mode, which is the whole
point of writing an empty one.

Four further commands name the kind, `org.heading.insertSibling` through
`org.list.insertChild`, and are advertised so `:OrgMdInsertListChild` and
friends work. They need no keybinding for the reason the explicit shifts do
not: the two above already reach both kinds. What they add is insistence.

`<M-S-CR>` needs a terminal that can tell shift-enter from enter, which means
the kitty keyboard protocol - kitty, wezterm, foot and ghostty have it, and
Neovim turns it on where it is available. Where it is not, rebind:

```lua
keys = { insert_child = { n = "<C-CR>", i = "<C-CR>", rhs = function()
  require("markdown_org_mode").insert_child()
end } },
```

### Where a new item goes

A child's column is read off a real node, the same rule a demote follows, so
nothing here has a width written down:

```markdown
- alpha
    - child     <- four columns, because the document said four
```

`<M-S-CR>` on `- alpha` writes `    - `, not `  - `. Only where there is no
sublist yet is the column computed, from the marker and its gap, so `1. `
indents three and `10. ` four.

The marker itself is copied, because changing it would start a new list: `*`
stays `*`, `1)` stays `1)`. An ordered sibling counts on from the item beside
it, and an ordered child joining an existing sublist counts on from that
sublist's last item. A child *starting* one is written `1.` whatever its
parent's number, which is not tidiness but grammar - an ordered item may only
interrupt a paragraph if its number is 1, so

```markdown
2. two
   3. three
```

is not a sublist, it is the paragraph `two 3. three`. A task item's sibling
comes back unchecked; its child does not come back a task at all, a sublist
under a task ordinarily being its detail rather than more tasks.

No blank line is written around a new item, which would make the list loose and
so change how every one of its items renders. A new heading does get one, and
lands against the content it follows rather than after the gap that separates
two sections.

### Where it says no, and where it guesses

A child of a level 6 heading is refused - there is no level 7 - as is any
insert on a setext heading, whose level is its underline rather than a `#` this
module could write one more of. Both say so, the way a promote at level 1 does.

The one place it guesses is a document with no outline in it yet. There is no
list to be a sibling in and no heading to be shallower than, so both keys write
`# `, at the end of the preamble:

```markdown
prose about the thing

# <- here, not above the prose
```

A bullet is never invented. A heading means something anywhere in a document;
a bullet only means something where a list already is.

On the server these are `INSERT_COMMANDS` in `server/markdown-org-mode-lsp.ts`,
handled by `markdownInsertEditsFor` in `server/markdown-insert.ts`, which
returns the edits and the cursor exactly as the admonition insert above does.
`gra` offers the two context-aware ones wherever there is an outline to hang
them off - not on a document with none, where the fallback would put two
entries in the menu describing nothing the reader can see.

## Formatting a table

`<M-t>` lines up the pipes of the table the cursor is in. Every cell is padded
to the widest in its column, and the delimiter row is rebuilt to match, keeping
whichever alignment markers it already carried:

```markdown
| name   | qty |  cost |
| :----- | --- | ----: |
| apple  | 1   |  2.00 |
| banana | 22  | 30.00 |
```

becomes

```markdown
| name   | qty |  cost |
| :----- | --- | ----: |
| apple  | 1   |  2.00 |
| banana | 22  | 30.00 |
```

Normal and insert mode both, which is the point: a table is most worth
straightening halfway through typing a row. A table already laid out correctly
produces no edit at all, so the key is safe to lean on - the buffer never
becomes modified and no undo entry is added. Off a table it says so, the way a
promote at level 1 does. `:OrgMdFormatTable` does the same, and `gra` offers it
as a code action wherever it would change something.

Mostly the key is not needed at all, because leaving insert mode straightens the
table under the cursor by itself. `InsertLeave` rather than every keystroke: a
table is crooked for as long as a cell is half typed, and rewriting it under the
cursor mid-word would fight the typing. Off a table it does nothing and says
nothing, which it has to, firing as often as it does.

```lua
format_table_on_insert_leave = false,
```

turns it off. The one thing it cannot do is join the insert's own undo entry:
the edit comes back from the server after the fact, so `u` steps over the
reformat first and the typing second.

A ragged row is left ragged: one with more cells than the header keeps them and
one with fewer stays short. GFM drops the extra when rendering, but dropping
text that was typed is the worse of the two.

The layout itself is prettier's. Only the table's own lines are handed over, so
the prose around it is never touched, and `[[wikilinks]]`, `$x^2$`, `x^2^`,
`_emphasis_` and an escaped `` `x\|y` `` all survive exactly as typed. A table
indented in a list item or quoted in an admonition keeps its prefix.

On the server this is `markdown.table.format`, handled by
`markdownTableFormatEdits` in `server/markdown-table.ts`.

### Creating the table

| key       | command             | what it writes                         |
| --------- | ------------------- | -------------------------------------- |
| `<C-c>\|` | `:OrgMdTableCreate` | an empty table, prompting for its size |

Org's `C-c |`, prompt and default included: `Table size Columns x Rows: `,
answered `3x2`. The rows are body rows, so `3x2` is three columns, a header, a
delimiter row and two rows to fill in. `3 2` works too, and
`:OrgMdTableCreate 3x2` skips the prompt.

The cursor lands in the first header cell in insert mode, where `<Tab>` carries
on from - across the row, then down into a new one once it runs off the end. The
table is written exactly as the formatter would lay it out, so leaving insert
mode straight afterwards produces no edit: the create is one undo entry, not two.

A cursor in a list item gets the table nested in that item, indented to its
content column, the way an admonition insert does. Anywhere else it goes above
the cursor's line with a blank line either side of it, which is not cosmetic - a
header written straight under a paragraph is read as another line of that
paragraph, and the line directly below a table is read as another row of it.

Inside an existing table it says so rather than writing one: contiguous pipe
lines parse as a single table, so the new one would merge with its host and have
its delimiter row read as content. `<M-S-Right>` and `<M-S-Down>` are the keys
for that case. There is no code action, for the reason the admonition and the
footnote have none - a menu entry cannot ask how big.

Normal and visual mode only. `<C-c>` in insert leaves insert without firing
`InsertLeave`, so a mapping there is a trap; the second key shares the `<C-c>`
prefix `<C-c><C-c>` and `<C-c><C-l>` already pay for.

On the server this is `markdown.table.create`, handled by
`markdownTableCreateEdits` in `server/markdown-table.ts`.

### Growing the table

Org-mode's own two keys, and they reformat as part of the same edit rather than
leaving a crooked table behind:

| key           | command                   | what it adds                                   |
| ------------- | ------------------------- | ---------------------------------------------- |
| `<M-S-Right>` | `:OrgMdTableInsertColumn` | an empty column after the one the cursor is in |
| `<M-S-Down>`  | `:OrgMdTableInsertRow`    | an empty row below the one the cursor is on    |

The column key is the only thing in this plugin that reads where on the line the
cursor is, rather than just which line. A cursor left of the first pipe counts
as the first column and one past the last counts as the last, so the key does
something sensible from anywhere on the row. On the delimiter row it reads the
columns off the header, whose pipes sit in the same places.

A new row is as wide as the header. On the header or the delimiter row it lands
first in the body, there being nowhere above the body for a row to go.

Both take the table apart into cells and put it back through prettier, so a cell
moved sideways is moved, not rewritten: the same `[[wikilinks]]` and `$x^2$`
come out the other side. Existing alignment markers are kept and the new column
starts unaligned. `gra` offers both as code actions anywhere in a table.

On the server these are `markdown.table.insertColumn` and
`markdown.table.insertRow`, handled by `markdownTableInsertColumnEdits` and
`markdownTableInsertRowEdits` beside the formatter.

### Stepping between cells, and the one key that falls through

`<Tab>` and `<S-Tab>` move between cells in insert mode, skipping the delimiter
row the way org does. `<Tab>` off the last cell adds a row and lands in it, so a
table grows as you fill it.

This is the only key here with something to fall back to, and the only one that
does. Off a table, or backwards off the front of one, whatever `<Tab>` meant
before this plugin attached happens instead, so completion and snippets keep it.
Set `table_cell_keys = false` to leave both keys alone, or name others.

That fallthrough is the reason this one feature reads the document in Lua. Every
other key here is one the plugin owns outright, so it can name a command and let
the server decide whether there was anything to do - the answer arriving a
round trip later costs nothing when nothing else wanted the key. `<Tab>` cannot
wait: Neovim needs to know *now* whether the keystroke was consumed. So
`table-cells.lua` asks treesitter, which answers synchronously.

It asks treesitter only *whether* the cursor is in a table, then reads the cells
off the lines. That split is not tidiness. A table whose last row is entirely
empty does not parse as a table at all, and takes the row above it with it -
and growing a table leaves precisely that, so a pure treesitter reading would
add a row and then refuse to step through it. Anchoring on a table treesitter
has already found keeps the guarantee that matters, that a fenced block full of
pipes is never mistaken for a table, without inheriting that hole.

For a normal-mode binding, or a fallback chain of your own, the motions are
exported and answer whether they did anything:

```lua
vim.keymap.set("i", "<Tab>", function()
  if require("markdown_org_mode").table_next_cell() then
    return
  end
  -- whatever the key means to you
end)
```

Nothing is bound in normal mode, where `<Tab>` is `<C-i>`: taking the jumplist
away inside every markdown buffer is a worse trade than the motion is worth.

## The dwim key

`<C-c><C-c>` does whichever of three things the cursor is sitting on:

| where the cursor is                 | what happens                                                          |
| ----------------------------------- | --------------------------------------------------------------------- |
| in a fenced code block              | [the block runs](#running-code-blocks) and its output is written back |
| in a table                          | [the pipes line up](#formatting-a-table)                              |
| on a line carrying `TODO` or `DONE` | the marker flips                                                      |
| anywhere else                       | nothing, silently                                                     |

Which one is the server's decision. Nothing in `lua/` looks at the buffer to
make it: the client sends `markdown.dwim.atPoint` with a URI and a line, and the
server, which has already parsed the document, picks the arm and sends back the
edit. A client that decided for itself would need its own parser to do it, which
is the duplication [the whole file](#why-the-lua-collapsed) is about avoiding.

The order is most specific first: block, then table, then marker. The first two
ask the parse; the marker is a line-local search that would happily match a
`TODO` written in a comment inside a block or in a table cell, so it is asked
last and the block on that line runs instead.

The three are all still there on their own, under `:OrgMdExecuteCodeBlock`,
`<M-t>` (or `:OrgMdFormatTable`) and `:OrgMdTodoToggle`, and they are the ones
to bind when a key should do one thing. The named table command says "line 12 is
not in a table" out loud, because it was asked by name; the dwim key never does,
because being on none of the three is the ordinary answer for most of a
document.

## Links across files, MDX, and routes

Beyond its commands the server is an ordinary language server for `.md` and
`.mdx`, and the only one either needs. It reads both with the same code, so
everything on this page works the same in both.

It keeps a graph of the workspace: every document, every asset a document
points at, and every link between them, in all the spellings (inline,
reference, image, autolink, wiki link, and in mdx the `href` and `src` of a tag
and the specifier of an `import`). The workspace is the nearest folder above
the file that has one of `root_markers`, a repository root by default. From
the graph it answers:

| Request                      | Answer                                                              |
| ---------------------------- | ------------------------------------------------------------------- |
| Go to definition             | The file a link names, at the heading its `#anchor` names           |
| References                   | Every link to this heading, or to this file                         |
| Hover                        | What the link leads to                                              |
| Completion                   | Paths, `#` anchors, wiki names, reference labels, footnote keys     |
| Rename                       | A heading with every anchor that names it; a label; a footnote key  |
| Document and workspace symbol | The heading outline                                                |
| Folding                      | Headings, fenced code, JSX blocks                                   |
| Diagnostics                  | A link to a file or heading that is not there; an mdx syntax error  |
| File rename                  | Every link to the file, and every relative link inside it, rewritten |

The last one is the automatic link update. It runs when a file or folder is
renamed through the language client, which is what `Snacks.rename`, the Snacks
explorer and yazi.nvim do; `:saveas` and a rename in a shell do not ask. Each
link keeps its spelling: a relative link stays relative, a wiki link stays a
name, and an extension that was left out stays left out.

### TypeScript inside mdx

In an mdx buffer the imports, the JSX tags and the `{expressions}` are
TypeScript, and they are answered by the TypeScript 7 server: hover, completion
with auto-import, signature help, go to definition, references, rename, and
type errors as diagnostics. The prose around them stays Markdown. Neovim sees
one server, because this one runs TypeScript as a child and passes requests on
by where the cursor is.

It shows TypeScript a TSX file made of the document's own text with the prose
blanked out, so every position is the same line and column as in the buffer.
While a tag is half typed the mdx parser refuses the document; the regions are
then found by a scan, so completion works inside the tag being written.

`typescript = { enabled = false }` turns this off. `typescript.cmd` names
another server, as a command that speaks LSP on stdio.

### Links that are routes

A site generator serves `content/docs/guide/setup.mdx` at `/docs/guide/setup`,
and its pages link to each other that way. With
[vite-navigator.nvim](../vite-navigator.nvim) installed, which knows what
Fumadocs, TanStack Start, SolidStart, Astro, MkDocs, mdBook and others serve,
such a link is followed to its file, completed after a `/`, reported when it
leads nowhere, and rewritten to the new route when the file moves. An asset is
a route too: `public/logo.svg` is `/logo.svg`.

`routes = { enabled = false }` turns this off. Without vite-navigator.nvim it
does nothing, and links are paths.

## Try it

```sh
npm install
printf '# Title\n\nprose\n\n- alpha\n  - child\n- beta\n\n1. one\n2. two\n' > /tmp/demo.md
nvim -u NONE --cmd 'set rtp+=$PWD' --cmd 'filetype on' \
  -c 'lua require("markdown_org_mode").setup()' /tmp/demo.md
```

`<M-l>` on `- beta` nests it under `- alpha`, and `<M-h>` puts it back. `<M-l>`
on `2. two` indents it three columns, because that is how wide `1. ` is. On
`prose` the same key demotes `# Title`, because there is no closer outline. On
`# Title` itself `<M-h>` does nothing and says why. `gra` offers the same four
moves as a menu.

`<M-CR>` on `- alpha` writes a bullet below `  - child`, because a sibling goes
after everything nested under the item it sits beside. `<M-S-CR>` there writes
one at column 2 instead, taking the width from `  - child` rather than from any
number in this repository. On `1. one` it writes `   1. `, a fresh sublist
having to start at 1 to be a sublist at all. On `prose` `<M-CR>` writes a second
`# ` heading, the same reason `<M-l>` there moves `# Title`.

`:OrgMdTodoToggle` toggles a `TODO`/`DONE` marker on the cursor line, and `gra`
offers that as an action too.

For the code blocks, open a file with one in it:

````sh
printf '# Demo\n\n```python\nprint("hi")\n```\n' > /tmp/demo.md
````

`<C-c><C-c>` inside the block rewrites the fence to ` ```python id=python-1 `
and appends a ` ```text output-of=python-1 ` block holding `hi`. Press it again
and that block is replaced, not duplicated. Change the body to
`print(undefined_name)` and the traceback lands there instead.

No build step: node 22.18+ strips the types itself. `npm run check` typechecks
without emitting.

## Install

```lua
{
  "ryangreenup/markdown-org-mode.nvim",
  dev = true,
  ft = { "markdown", "mdx" },
  build = "npm install",
  opts = {
    -- root_markers = { { ".git" }, { "package.json" } },
    -- typescript = { enabled = true, cmd = nil },
    -- routes = { enabled = true },
    -- keep_within_list = false,
    -- popup_abort_key = "<C-q>",
    -- lang_filetypes = { mermaid = "mermaid" },
    -- lang_extensions = { ["c++"] = "cpp" },
    -- popup_lsp = false,
    -- admonition_types = { "NOTE", "TIP", "WARNING" },
    -- output_mode = "separate",
    -- execute_timeout_ms = 30000,
    -- interpreters = { ruby = { command = "ruby", args = {}, extension = ".rb" } },
    -- format_table_on_insert_leave = false,
    -- table_cell_keys = { next = "<Tab>", previous = "<S-Tab>" },  -- false to unbind
    -- keys = {
    --   demote = { n = "<Tab>", i = "<Tab>", rhs = function()
    --     require("markdown_org_mode").demote()
    --   end },
    -- },
    -- disable_default_keybindings = true,
  },
}
```

## Tests

```sh
make test        # everything: vitest, then the editor integration cases
make test_ts     # vitest only
make test_lua    # the editor integration cases only
make test_file FILE=tests/test_markdown_org_mode.lua  # one file
```

The vitest suites cover the parsing and edit generation on their own:
`server/markdown-list.test.ts` is where the indentation rules are pinned down,
including the ones that only bite in odd documents (task-list markers, two-digit
ordered markers, lazy continuation lines, and the bullet and emphasis characters
a re-serializing implementation would have rewritten).
`server/markdown-shift.test.ts` covers which node a bare promote picks, and
`server/markdown-region.test.ts` covers which region a popup opens, both for a
named kind and for the automatic one, and that reading a region and writing it
straight back leaves the document byte for byte as it was.
`server/markdown-insert.test.ts` covers where a new heading or item lands, and
in particular the numbers: an ordered sibling counting on, a fresh ordered
sublist forced to 1, and a child joining an existing sublist counting from that
sublist rather than from its parent.

`server/code-execution.test.ts` spawns the real interpreters rather than
stubbing them, because what it needs to prove is that node treats a `.ts` file
the way this code assumes and that a Python traceback names the file rather than
`<stdin>`. A mock would only prove the mock agrees with itself.
`server/markdown-code-block-output.test.ts` pins the linking down: an id
generated only when absent, a result block found again after it has been moved
away from its source, a block nested in a list item keeping its indent, and a
fence that grows when the output itself contains one.

`tests/test_markdown_org_mode.lua` runs the same operations against the real
node server from a real Neovim: the advertised command list, a code action that
carries a `command` and no `edit`, TODO toggling both directions and the
no-marker no-op, `completeAll` rewriting two open buffers from one request, and
the shifts end to end including the ones the server refuses, and real Python and
TypeScript blocks being run, written back, and re-run onto the same block.
