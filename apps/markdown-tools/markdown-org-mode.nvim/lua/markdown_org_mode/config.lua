-- The defaults, what each one means, and how a user's table merges over them.
-- Kept out of `init.lua` so what the plugin does is not read through 150 lines
-- of documented options.
local commands = require("markdown_org_mode.commands")

local M = {}

---@class MarkdownOrgLsp.Key
---@field n? string Keybindingin in normal mode
---@field i? string Keybinding in insert mode
---@field x? string Keybinding in visual mode
---@field rhs string|fun()  Function or RHS on the keybinding calls
---@field opts? vim.keymap.set.Opts Options for the keybinding

---@class MarkdownOrgLsp.Config
---@field keys table<string, MarkdownOrgLsp.Key>  command name to lhs; false disables
---@field filetypes string[] Filetypes the server attaches to
---@field routes { enabled: boolean } Whether links may be site routes, with vite-navigator.nvim
---@field typescript { enabled: boolean, cmd: string[]? } The TypeScript server used inside mdx
---@field root_markers string[][] Marker groups that decide the workspace root, most preferred first
---@field register_filetypes boolean Teach Neovim the extensions it does not know
---@field disable_default_keybindings boolean
---@field register_commands boolean
---@field keep_within_list boolean Refuse a promote that would take a list item out of its list
---@field format_table_on_insert_leave boolean Straighten the table under the cursor on `InsertLeave`
---@field table_cell_keys MarkdownOrgLsp.CellKeys|false Insert-mode keys that step between table cells
---@field lang_filetypes table<string, string> Info-string language to Neovim filetype, overriding the defaults
---@field lang_extensions table<string, string> Info-string language to file extension, overriding the defaults
---@field popup_lsp boolean Let language servers attach to the region editor popup
---@field popup_abort_key string Key that discards and closes the region editor
---@field admonition_types string[] Callout types offered when inserting an admonition
---@field link_reference boolean Write new links as `[text]` with a `[text]: url` definition below
---@field code_block_abort_key? string Former name of `popup_abort_key`, still honoured
---@field output_mode "stdout"|"combined"|"separate" What a run writes back into the document
---@field execute_timeout_ms integer Milliseconds a code block may run before it is killed
---@field interpreters table<string, MarkdownOrgLsp.Interpreter> Per-language overrides for how code is run

---@class MarkdownOrgLsp.CellKeys
---@field next? string Key that moves to the next cell, growing the table at its end
---@field previous? string Key that moves to the previous cell

---@class MarkdownOrgLsp.Interpreter
---@field command string The binary to run
---@field args string[] Arguments passed before the script path
---@field extension string File extension the script is written with, including the dot
---@field input? "file"|"evcxr" How source reaches the interpreter; omit for a script-path argument

---@class MarkdownOrgLsp.Config
M.defaults = {
  --- If false, no keybindings are set from the defaults
  disable_default_keybindings = false,
  register_commands = true,
  --- Every filetype (usually a markdown dialect) the server understands. Replace the list entirely to narrow
  --- it (it does not deepmerge); the server parses content, not extensions, so adding a further
  --- markdown superset here generally just works.
  filetypes = { "markdown", "mdx", "rmd", "mdoc" },
  --- Links as site routes. In a site that vite-navigator.nvim can map
  --- (Fumadocs, TanStack Start, SolidStart, Astro, MkDocs, mdBook and others) a
  --- link such as `/docs/guide/setup` is followed to the file that serves it,
  --- completed, checked, and rewritten when that file moves. Does nothing
  --- unless vite-navigator.nvim is installed.
  routes = {
    enabled = true,
  },
  --- TypeScript inside mdx: hover, completion, go to definition, rename and
  --- diagnostics in imports, JSX tags and `{expressions}`, answered by a
  --- TypeScript server this plugin runs itself. `cmd` is the command for that
  --- server and must speak LSP on stdio; left nil, the `tsc --lsp --stdio` of
  --- the TypeScript 7 installed with the plugin is used. Set `enabled = false`
  --- to treat JSX as plain text.
  typescript = {
    enabled = true,
    ---@type string[]?
    cmd = nil,
  },
  --- What marks the top of a workspace, as groups tried in order: the first
  --- group with a match anywhere above the file decides the root. Links are
  --- followed, completed and kept up to date within that root. Replace the
  --- list entirely to change it (it does not deepmerge).
  root_markers = {
    { ".git", ".jj", ".hg" },
    { "mkdocs.yml", "book.toml", "_toc.yml" },
    { "package.json", "Cargo.toml", "pyproject.toml" },
  },
  --- Map `.mdx` and `.mdoc` to their filetypes when nothing else has. Set false
  --- to keep filetype detection entirely under your own config's control.
  register_filetypes = true,
  --- Map a fenced block's info string to the filetype its editor buffer gets,
  --- for tags Neovim and the plugin's own table both miss. Keys are lowercased.
  lang_filetypes = {},
  --- Map a fenced block's info string to the extension its editor buffer's name
  --- ends in, for tags the plugin's own table misses. Keys are lowercased, and
  --- values carry no leading dot. Only relevant while `popup_lsp` holds: it is
  --- the extension a language server reads the popup's language off.
  lang_extensions = {},
  --- Give the region editor popup a buffer a language server will attach to: an
  --- empty 'buftype' and a name beside the source document, so a block of
  --- Python gets the completion, diagnostics and hover a `.py` file would, with
  --- the project's own root. The name is never written to; `:w` still goes to
  --- this plugin's server, which edits the document. Set false for the isolated
  --- scratch buffer the popup used to be.
  popup_lsp = true,
  --- Refuse a promote that would take a list item out of the list it is in
  --- rather than up one level inside it, which happens when the item's marker
  --- does not match the list it would land in:
  ---
  ---     1. foo
  ---        - bar     <- promoting this puts `- bar` in column 0, where the
  ---                     changed marker ends the ordered list and starts a new
  ---                     one. Nothing is nested any more, so no demote will
  ---                     put it back.
  ---
  --- Set false to allow it.
  keep_within_list = true,
  --- Realign the table under the cursor on `InsertLeave`, so it is straight without
  --- reaching for `<M-t>`. Silent no-op off a table; no edit, and so no undo step, on
  --- one already aligned. The server's edit lands late, so `u` undoes it before the typing.
  format_table_on_insert_leave = true,
  --- Insert-mode keys that step between the cells of the table under the cursor,
  --- org's TAB and S-TAB. `<Tab>` off the last cell adds a row and lands in it,
  --- the way org grows a table as you fill it.
  ---
  --- These are the one pair of keys here with something to fall back to, so they
  --- are the one pair that does: off a table, or backwards off the front of one,
  --- whatever `<Tab>` meant before this plugin attached happens instead, so
  --- completion and snippets keep it. That decision is made by treesitter rather
  --- than by the server, because a key cannot wait for a round trip.
  ---
  --- Set false to leave both keys alone, or name others. In normal mode `<Tab>`
  --- is `<C-i>`, so nothing is bound there; `table_next_cell` and
  --- `table_previous_cell` are exported for anyone who wants it anyway.
  table_cell_keys = { next = "<Tab>", previous = "<S-Tab>" },
  popup_abort_key = "<C-c>",
  --- Callout types offered when inserting an admonition, in the order the
  --- picker lists them. These five are what GitHub renders; a renderer that
  --- knows more of them (Obsidian's ABSTRACT, QUESTION, SUCCESS and so on) is
  --- reason to extend the list: the server writes whatever name it is given,
  --- checking only that it is one a callout marker can hold.
  admonition_types = commands.ADMONITION_TYPES,
  --- How many hex characters of a footnote's content hash become its key, so
  --- `[^a1b2c3d]` at the default seven. The key is a hash rather than a number
  --- because a number renumbers as the document grows, and every reference to
  --- it goes stale; a hash is stable for as long as the content is.
  ---
  --- Raising this is the opt-in for longer keys. There is no need to raise it
  --- against collisions: a key already taken is widened a character at a time
  --- until it is free, and this only says where the widening starts.
  footnote_key_length = 7,
  --- Write a new link (or a wrapped selection) as a reference, with its
  --- destination in a definition below the block it sits in:
  ---
  ---     some text regarding [some link]
  ---
  ---     [some link]: http://localhost:38080/
  ---
  --- Set false for an inline `[some link](http://localhost:38080/)`. A link
  --- already in the document keeps whichever spelling it has.
  link_reference = true,
  --- What a run writes into the `output-of=` block:
  ---
  ---   "stdout"   what the program printed, and on failure its traceback
  ---              and exit code instead
  ---   "combined" stdout and stderr together, always
  ---   "separate" two blocks, tagged `stream=stdout` and `stream=stderr`
  ---
  --- A single block overrides this by writing `results=<mode>` on its own
  --- fence, the way org-babel's `:results` header argument works.
  output_mode = "stdout",
  --- How long a block may run before the interpreter is killed. Whatever it
  --- printed before then is still written back.
  execute_timeout_ms = 10000,
  --- Add a language, or replace how a known one is run. Keys are lowercased
  --- info-string tags and merge over the server's defaults, which already
  --- cover common JavaScript, TypeScript, Python, shell, Rust and scripting
  --- language tags. See the README for the complete table.
  ---
  ---     interpreters = {
  ---       ruby = { command = "ruby", args = {}, extension = ".rb" },
  ---     }
  interpreters = {},
  --- Each default key is one of the functions in `commands.lua`, which is all
  --- a key ever is here: a command name sent to the server.
  keys = {
    -- One key for all three regions, the way the plain promote is one key for
    -- both outlines: the server decides whether the cursor is in a code block,
    -- a list item or a section. The kind-specific functions need no key of
    -- their own for the same reason the explicit shift commands do not.
    --
    -- Insert mode as well as normal, for the reason `format_table` and
    -- `insert_footnote` have it: the block worth editing is usually the one
    -- being written. The popup is a window of its own, so insert cannot simply
    -- be left running in a buffer nothing is typing into - `edit_region` leaves
    -- it before the popup opens and puts the cursor and the mode back when the
    -- popup closes, so the sentence can be finished.
    edit_region = {
      n = "<M-e>",
      i = "<M-e>",
      rhs = commands.edit_region,
      opts = {
        desc = "Edit the region under the cursor in a popup",
      },
    },
    -- Org's "do the thing here", all three of them, so one key replaces three. Normal
    -- mode only: `<C-c>` in insert leaves insert without firing `InsertLeave`, making a
    -- mapping there a trap. The prefix costs a bare `<C-c>` one 'timeoutlen', the
    -- ordinary price, and it is unbound in a markdown buffer anyway.
    dwim_at_point = {
      n = "<C-c><C-c>",
      rhs = commands.dwim_at_point,
      opts = {
        desc = "Run the code block, line up the table, or toggle the todo under the cursor",
      },
    },
    -- Org's `C-c C-l`, and the same three jobs behind it: wrap the selection,
    -- edit the link under the cursor, or write a new one. Normal and visual
    -- only, for the reason `dwim_at_point` above is normal only - `<C-c>` in
    -- insert leaves insert without firing `InsertLeave`, so a mapping there is
    -- a trap - and the second key is `<C-l>`, which shares the prefix already
    -- paid for.
    insert_link = {
      n = "<C-c><C-l>",
      x = "<C-c><C-l>",
      rhs = commands.insert_link,
      opts = {
        desc = "Create or edit a link, or wrap the selection in one",
      },
    },
    -- Turns the inline link under the cursor into a reference, the url moved to
    -- a definition below the block. Normal only, under the same `<C-c>` prefix
    -- as `insert_link`, and for the same reason.
    link_to_reference = {
      n = "<C-c><C-r>",
      rhs = commands.link_to_reference,
      opts = {
        desc = "Turn the link under the cursor into a reference",
      },
    },
    -- Org's `C-c |`, the one table key that makes a table rather than editing
    -- one. One prompt, org's own wording and org's own `3x2` default, where the
    -- rows are body rows - the header and the delimiter row are not among them.
    --
    -- Normal and visual, not insert, for the reason `dwim_at_point` and
    -- `insert_link` are: `<C-c>` in insert leaves insert without firing
    -- `InsertLeave`, so a mapping there is a trap. The second key shares the
    -- `<C-c>` prefix those two already pay for, and `|` needs no escaping in a
    -- `vim.keymap.set` lhs the way it would in a `:map` line.
    table_create = {
      n = "<C-c>|",
      x = "<C-c>|",
      -- Not `commands.table_create` itself: it takes a size, and a key must pass
      -- none so the prompt is what answers.
      rhs = function()
        commands.table_create()
      end,
      opts = {
        desc = "Create an empty table, prompting for its size",
      },
    },
    -- Insert mode as well as normal, which the shifts have and the code block
    -- run does not: lining a table up is the thing most wanted halfway through
    -- typing a row, and a table already laid out correctly produces no edit at
    -- all, so the key is safe to lean on while typing.
    format_table = {
      n = "<M-t>",
      i = "<M-t>",
      rhs = commands.format_table,
      opts = {
        desc = "Format the table under the cursor",
      },
    },
    -- Org-mode's own table keys, what a reader coming from org reaches for:
    -- `M-S-<right>` grows the table sideways, `M-S-<down>` downwards. Insert
    -- mode as well, for the same reason `<M-t>` has it.
    table_insert_column = {
      n = "<M-S-Right>",
      i = "<M-S-Right>",
      rhs = commands.table_insert_column,
      opts = {
        desc = "Insert a table column after the cursor's",
      },
    },
    table_insert_row = {
      n = "<M-S-Down>",
      i = "<M-S-Down>",
      rhs = commands.table_insert_row,
      opts = {
        desc = "Insert a table row below the cursor's",
      },
    },
    -- Normal and visual, one key: with something selected it wraps the
    -- selection, and without it inserts an empty callout where the cursor is.
    -- Insert mode is left out because the type still has to be picked, and a
    -- picker over an insert-mode key would interrupt the typing it is for.
    insert_admonition = {
      n = "<M-a>",
      x = "<M-a>",
      -- Not `commands.insert_admonition` itself: it takes a range, and a key
      -- must pass none so the range is read from the mode instead.
      rhs = function()
        commands.insert_admonition()
      end,
      opts = {
        desc = "Insert an admonition, or wrap the selection in one",
      },
    },
    -- Insert mode as well as normal, for the reason `format_table` has it: a
    -- footnote is wanted halfway through the sentence it hangs off, and the
    -- cursor comes back where it was, so the sentence can be finished.
    insert_footnote = {
      n = "<M-f>",
      i = "<M-f>",
      rhs = commands.insert_footnote,
      opts = {
        desc = "Insert a footnote, prompting for its content",
      },
    },
    -- Only the four context-aware commands get a key. Following org-mode, the
    -- plain key moves the thing under the cursor and the shifted key takes its
    -- children along.
    promote = {
      n = "<M-h>",
      i = "<M-h>",
      rhs = commands.promote,
      opts = {
        desc = "Promote the heading or list item under the cursor",
      },
    },
    demote = {
      n = "<M-l>",
      i = "<M-l>",
      rhs = commands.demote,
      opts = {
        desc = "Demote the heading or list item under the cursor",
      },
    },
    promote_subtree = {
      n = "<M-H>",
      i = "<M-H>",
      rhs = commands.promote_subtree,
      opts = {
        desc = "Promote the heading or list item under the cursor, with its children",
      },
    },
    demote_subtree = {
      n = "<M-L>",
      i = "<M-L>",
      rhs = commands.demote_subtree,
      opts = {
        desc = "Demote the heading or list item under the cursor, with its children",
      },
    },
    -- Org's two creation keys, and only the two context-aware commands get one,
    -- the same way only the four context-aware shifts do. Insert mode as well
    -- as normal, for the reason the shifts have it: this is a key pressed in
    -- the middle of writing, not before starting.
    --
    -- `<M-S-CR>` needs a terminal that tells shift-enter apart from enter,
    -- which means the kitty keyboard protocol (kitty, wezterm, foot, ghostty;
    -- Neovim enables it where it is available). Where it is not, `<C-CR>` is
    -- the usual second choice and is a one-line `keys` override.
    insert_sibling = {
      n = "<M-CR>",
      i = "<M-CR>",
      rhs = commands.insert_sibling,
      opts = {
        desc = "Insert a heading or list item at the same level",
      },
    },
    insert_child = {
      n = "<M-S-CR>",
      i = "<M-S-CR>",
      rhs = commands.insert_child,
      opts = {
        desc = "Insert a heading or list item one level deeper",
      },
    },
  },
}

---Merge a user's options over the defaults.
---@param opts? MarkdownOrgLsp.Config
---@return MarkdownOrgLsp.Config merged
function M.resolve(opts)
  -- `opts` is documented optional, and the disable check below indexes it.
  opts = opts or {}

  -- Options this function must control, whatever the caller passed.
  local overrides = {
    text = true,
  }

  -- Precedence, lowest to highest: defaults, then user opts, then overrides.
  -- `filetypes` is a list, and tbl_deep_extend merges lists by index, so a
  -- user list shorter than the default would inherit the default's tail.
  -- We assume the user intends to overwrite them entirely.
  local merged = vim.tbl_deep_extend("force", M.defaults, opts, overrides)
  merged.filetypes = opts.filetypes or M.defaults.filetypes
  merged.root_markers = opts.root_markers or M.defaults.root_markers
  -- A list too, and for the same reason: four types offered instead of five
  -- should not leave CAUTION on the end of the menu.
  merged.admonition_types = opts.admonition_types or M.defaults.admonition_types

  -- Drop the defaults if asked. This works on the merged copy: clearing
  if merged.disable_default_keybindings then
    merged.keys = opts.keys or {}
  end

  -- `code_block_abort_key` was this option's name while the popup only ever
  -- held a code block. It still works, because a key is muscle memory.
  merged.popup_abort_key = opts.code_block_abort_key or merged.popup_abort_key

  return merged
end

return M
