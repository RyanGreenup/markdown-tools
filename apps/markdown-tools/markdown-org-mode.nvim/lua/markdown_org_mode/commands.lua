-- Every command the plugin offers, and the whole of what the editor side does
-- with one: name the command, hand the server the buffer and the cursor, let
-- the server push its edit back. Nothing here decides what a promote means or
-- where an admonition goes; that is all in `server/`, in TypeScript.
local ex = require("markdown_org_mode.execute-lsp-command")
local mode = require("markdown_org_mode.mode")
local region_editor = require("markdown_org_mode.region-editor")

-- The callout types GitHub renders, which is what the picker offers until a
-- config says otherwise. Held here rather than only in `defaults` because
-- `M.insert_admonition` works without `setup` having replaced it.
local ADMONITION_TYPES = { "NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION" }

-- The `@field` lines are for the functions generated in loops below, which
-- LuaLS cannot see being assigned.
---@class MarkdownOrgLsp.Commands
---@field admonition_types string[] Callout types the picker offers; `setup` replaces this
---@field promote fun(): boolean
---@field demote fun(): boolean
---@field promote_subtree fun(): boolean
---@field demote_subtree fun(): boolean
---@field promote_heading fun(): boolean
---@field demote_heading fun(): boolean
---@field promote_heading_subtree fun(): boolean
---@field demote_heading_subtree fun(): boolean
---@field promote_list fun(): boolean
---@field demote_list fun(): boolean
---@field promote_list_subtree fun(): boolean
---@field demote_list_subtree fun(): boolean
---@field insert_sibling fun(): boolean
---@field insert_child fun(): boolean
---@field insert_heading_sibling fun(): boolean
---@field insert_heading_child fun(): boolean
---@field insert_list_sibling fun(): boolean
---@field insert_list_child fun(): boolean
---@field edit_region fun(): boolean
---@field edit_code_block fun(): boolean
---@field edit_list_item fun(): boolean
---@field edit_heading fun(): boolean
---@field edit_admonition fun(): boolean
---@field edit_math fun(): boolean
---@field edit_footnote fun(): boolean
---@field table_next_cell fun(): boolean
---@field table_previous_cell fun(): boolean
local M = { admonition_types = ADMONITION_TYPES }

-- The name `vim.lsp.start` gives the client, and so the name every command
-- here looks one up by.
M.CLIENT_NAME = "markdown-org-mode-lsp"
M.ADMONITION_TYPES = ADMONITION_TYPES

local CLIENT_NAME = M.CLIENT_NAME
local TODO_TOGGLE = "todo.toggle"
local EXECUTE_CODE_BLOCK = "markdown.codeBlock.execute"
local INSERT_ADMONITION = "markdown.admonition.insert"
local INSERT_FOOTNOTE = "markdown.footnote.insert"
local LINK_AT = "markdown.link.at"
local SET_LINK = "markdown.link.set"
local LINK_TO_REFERENCE = "markdown.link.toReference"
local FORMAT_TABLE = "markdown.table.format"
local INSERT_TABLE_COLUMN = "markdown.table.insertColumn"
local INSERT_TABLE_ROW = "markdown.table.insertRow"
local FORMAT_TABLE_QUIET = "markdown.table.formatQuiet"
local CREATE_TABLE = "markdown.table.create"
local DWIM_AT_POINT = "markdown.dwim.atPoint"

-- Every command that moves an outline one level, as
-- `{ lua_name, command, user_command, description }`.
--
-- The four without a node kind in the name are the ones worth binding a key to:
-- the server decides from the cursor whether it is looking at a heading or a
-- list item. The eight that name a kind exist so a caller can insist on one,
-- and are reachable by `:OrgMd...` or from Lua without a keybinding of their
-- own.
local SHIFT_COMMANDS = {
  { "promote", "org.promote", "OrgMdPromote", "Promote the heading or list item under the cursor" },
  { "demote", "org.demote", "OrgMdDemote", "Demote the heading or list item under the cursor" },
  {
    "promote_subtree",
    "org.promoteSubtree",
    "OrgMdPromoteSubtree",
    "Promote the heading or list item under the cursor, with its children",
  },
  {
    "demote_subtree",
    "org.demoteSubtree",
    "OrgMdDemoteSubtree",
    "Demote the heading or list item under the cursor, with its children",
  },
  { "promote_heading", "org.heading.promote", "OrgMdHeadingPromote", "Promote a markdown heading" },
  { "demote_heading", "org.heading.demote", "OrgMdHeadingDemote", "Demote a markdown heading" },
  {
    "promote_heading_subtree",
    "org.heading.promoteSubtree",
    "OrgMdHeadingPromoteSubtree",
    "Promote a markdown heading and its children",
  },
  {
    "demote_heading_subtree",
    "org.heading.demoteSubtree",
    "OrgMdHeadingDemoteSubtree",
    "Demote a markdown heading and its children",
  },
  { "promote_list", "org.list.promote", "OrgMdListPromote", "Promote a markdown list item" },
  { "demote_list", "org.list.demote", "OrgMdListDemote", "Demote a markdown list item" },
  {
    "promote_list_subtree",
    "org.list.promoteSubtree",
    "OrgMdListPromoteSubtree",
    "Promote a markdown list item and its children",
  },
  {
    "demote_list_subtree",
    "org.list.demoteSubtree",
    "OrgMdListDemoteSubtree",
    "Demote a markdown list item and its children",
  },
}

-- Every command that writes a new outline node, as
-- `{ lua_name, command, user_command, description }`.
--
-- Org's two creation keys, twice over. The two without a node kind in the name
-- are the ones worth binding a key to, for the reason the four bare shifts
-- above are; the four that name a kind exist so a caller can insist on one.
local INSERT_COMMANDS = {
  {
    "insert_sibling",
    "org.insertSibling",
    "OrgMdInsertSibling",
    "Insert a heading or list item at the same level",
  },
  {
    "insert_child",
    "org.insertChild",
    "OrgMdInsertChild",
    "Insert a heading or list item one level deeper",
  },
  {
    "insert_heading_sibling",
    "org.heading.insertSibling",
    "OrgMdInsertHeadingSibling",
    "Insert a heading at the same level",
  },
  {
    "insert_heading_child",
    "org.heading.insertChild",
    "OrgMdInsertHeadingChild",
    "Insert a heading one level deeper",
  },
  {
    "insert_list_sibling",
    "org.list.insertSibling",
    "OrgMdInsertListSibling",
    "Insert a list item at the same level",
  },
  {
    "insert_list_child",
    "org.list.insertChild",
    "OrgMdInsertListChild",
    "Insert a list item one level deeper",
  },
}

---The reply handler every insert shares: put the cursor in what was written.
---
---The server answers an insert with where the new text starts, and does so only
---once the client has confirmed the edit, so by the time this runs the line is
---in the buffer. Insert mode because the point of writing an empty heading or
---bullet is to type in it.
---@param buf integer the buffer the command was sent for
---@param start_insert boolean whether to enter insert mode on the new line
---@return lsp.Handler handler
local function insert_handler(buf, start_insert)
  return function(err, result)
    if err then
      vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
      return
    end
    if type(result) ~= "table" or not result.ok then
      local message = type(result) == "table" and result.message or "nothing was inserted"
      vim.notify("markdown-org-mode: " .. message, vim.log.levels.WARN)
      return
    end

    -- The window may have moved on while the request was in flight, and a
    -- cursor set from another buffer's line numbers would land anywhere.
    if vim.api.nvim_get_current_buf() ~= buf then return end

    local text = vim.api.nvim_buf_get_lines(buf, result.line, result.line + 1, false)[1] or ""
    local col = math.min(result.character, #text)
    vim.api.nvim_win_set_cursor(0, { result.line + 1, col })
    -- `startinsert!` appends at the end of the line, which is where a new `## `,
    -- `- ` or `> ` already leaves the cursor. A table's first header cell has the
    -- rest of the row to its right, so the bang is only for the targets that want
    -- it - without this it would jump past the closing pipe.
    if start_insert then vim.cmd.startinsert({ bang = col >= #text }) end
  end
end

-- One wrapper per insert command, `M.<lua_name>() -> boolean sent`, on the same
-- terms as the shifts above: the return value says the request reached a
-- server, and whether there was anywhere to write is the server's answer.
for _, insert in ipairs(INSERT_COMMANDS) do
  local lua_name, command = insert[1], insert[2]

  ---@type fun(): boolean
  M[lua_name] = function()
    local buf = vim.api.nvim_get_current_buf()
    return ex.execute_with({
      command = command,
      bufnr = buf,
      client_name = CLIENT_NAME,
      handler = insert_handler(buf, true),
    })
  end
end

---Toggle TODO/DONE on the current line through the attached language server.
---@return boolean sent whether the command was sent to an attached server
function M.todo_toggle()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(TODO_TOGGLE, buf, CLIENT_NAME)
end

-- One wrapper per shift command. Twelve hand-written functions would differ
-- only in the string they pass, and a typo in one of them would be a key that
-- silently does nothing.
--
-- Each is `M.<lua_name>() -> boolean sent`, whether the command reached an
-- attached server. Whether the server then found anything to move is its own
-- business: promoting a level 1 heading sends the request and gets a message
-- back, which is the same shape as every other refusal here.
for _, shift in ipairs(SHIFT_COMMANDS) do
  local lua_name, command = shift[1], shift[2]

  ---@type fun(): boolean
  M[lua_name] = function()
    local buf = vim.api.nvim_get_current_buf()
    return ex.execute(command, buf, CLIENT_NAME)
  end
end

-- One wrapper per region kind, `M.edit_<kind>() -> boolean sent`. Each opens a
-- floating window on the region under the cursor which writes back through the
-- server on `:w`, so the document is only ever changed by an edit the server
-- produced.
--
--   * `edit_region`     whichever of the six the cursor is most specifically
--                       in, and the one worth binding a key to
--   * `edit_code_block` the body of the fenced block, in its own filetype
--   * `edit_list_item`  the children of the item, dedented, its own line left
--                       in the document
--   * `edit_heading`    everything under the heading up to the next heading of
--                       the same or a shallower level, sub-sections included
--   * `edit_admonition` the body of the callout with its `> ` markers stripped,
--                       so what is edited is markdown rather than quoted
--                       markdown, and the `[!NOTE]` line left in the document
--   * `edit_math`       the body of the `$$` block, as latex, with both
--                       delimiter lines left in the document
--   * `edit_footnote`   the body of the `[^key]:` definition, dedented, its
--                       label line left in the document - renaming a footnote
--                       from inside it would orphan every reference to it
--
-- The return value says only that the query reached an attached server. Whether
-- there was a region to open is the server's answer, and arrives as a message.
--
-- Each is safe to press in insert mode, which is why `edit_region` is bound
-- there. The popup is a window of its own, so insert is left before it opens,
-- and the cursor and mode come back when it closes - the same round trip
-- `insert_footnote` makes around its prompt, and for the same reason: the key
-- is pressed in the middle of a sentence that still has to be finished.
for lua_name, kind in pairs({
  edit_region = "auto",
  edit_code_block = "code",
  edit_list_item = "list",
  edit_heading = "heading",
  edit_admonition = "admonition",
  edit_math = "math",
  edit_footnote = "footnote",
}) do
  ---@type fun(): boolean
  M[lua_name] = function()
    local buf = vim.api.nvim_get_current_buf()
    -- Captured before the popup exists, since asking afterwards would report
    -- the popup's own cursor and mode.
    local state = mode.capture()
    mode.leave(state)
    return region_editor.open({
      bufnr = buf,
      client_name = CLIENT_NAME,
      kind = kind,
      -- `if_current`, so closing a popup left open while the author went to
      -- work in another window does not drag them back here.
      on_close = function() mode.restore_if_current(state) end,
    })
  end
end

---Run the code block under the cursor and write its output back.
---
---The result lands in a `text` block tagged `output-of=<id>` just after the
---source, and the source gains an `id=` on its fence if it had none. Running it
---again replaces that same block rather than adding another.
---
---Off a code block this does nothing, quietly: the server decides, so no code
---here looks at the buffer to find out.
---@return boolean sent whether the command reached an attached server
function M.execute_code_block()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(EXECUTE_CODE_BLOCK, buf, CLIENT_NAME)
end

---Do whichever of three things the cursor is on, org's `C-c C-c`.
---
---A code block runs, a table is lined up, a `TODO`/`DONE` marker flips. The server
---chooses, holding the parse, and costs one request either way. On none of the three
---this does nothing, quietly, for the reason `execute_code_block` does.
---@return boolean sent whether the command reached an attached server
function M.dwim_at_point()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(DWIM_AT_POINT, buf, CLIENT_NAME)
end

---Line up the pipes of the table under the cursor.
---
---Every cell is padded to the widest in its column and the delimiter row is
---rebuilt to carry the alignment markers. A table that is already laid out
---correctly is left exactly as it is, so the buffer is never dirtied and no undo
---entry is added.
---
---Off a table this reports that there is no table, the way the shift commands
---report that there is nothing to move: the key was pressed by name.
---@return boolean sent whether the command reached an attached server
function M.format_table()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(FORMAT_TABLE, buf, CLIENT_NAME)
end

---Line up the table under the cursor, saying nothing when there is none.
---
---`format_table` with the refusal swallowed, for the `InsertLeave` hook: leaving
---insert mode is not a request to format, so "no table here" is the ordinary answer
---and not a notification. Other failures, such as prettier balking, still reach the log.
---@return boolean sent whether the command reached an attached server
function M.format_table_quiet()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(FORMAT_TABLE_QUIET, buf, CLIENT_NAME)
end

---Add an empty column to the table under the cursor, after the cursor's own.
---
---The one command that has to say where on the line the cursor is, so it passes
---its own arguments rather than the default `{ uri, line }`, converting the
---byte column `nvim_win_get_cursor` returns to the utf-16 offset the server
---declared. The edit reformats too, and says so off a table.
---@return boolean sent whether the command reached an attached server
function M.table_insert_column()
  local buf = vim.api.nvim_get_current_buf()
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  local character = vim.lsp.util.character_offset(buf, row - 1, col, "utf-16")

  return ex.execute_with({
    command = INSERT_TABLE_COLUMN,
    bufnr = buf,
    client_name = CLIENT_NAME,
    arguments = { vim.uri_from_bufnr(buf), row - 1, character },
  })
end

---Add an empty row to the table under the cursor, below the cursor's own.
---
---From the header or the delimiter row it lands first in the body, there being
---nowhere above the body for a row to go. The edit reformats too, and says so
---off a table.
---@return boolean sent whether the command reached an attached server
function M.table_insert_row()
  local buf = vim.api.nvim_get_current_buf()
  return ex.execute(INSERT_TABLE_ROW, buf, CLIENT_NAME)
end

-- The two motions, `M.table_<direction>_cell() -> boolean handled`. Unlike
-- everything else here they never reach the server, and they answer whether they
-- did anything rather than whether they were sent: they exist to be bound to a
-- key that has to fall through, and the caller needs to know whether to fall.
--
--     vim.keymap.set("i", "<Tab>", function()
--       if require("markdown_org_mode").table_next_cell() then
--         return
--       end
--       -- whatever the key meant to you
--     end)
--
-- The default `<Tab>` and `<S-Tab>` do exactly that, so these are for a normal
-- mode binding or a fallback chain of your own. See `table-cells.lua` for why
-- these two read the buffer when nothing else here does.
for lua_name, direction in pairs({ table_next_cell = 1, table_previous_cell = -1 }) do
  ---@type fun(): boolean
  M[lua_name] = function()
    return require("markdown_org_mode.table-cells").move(direction)
  end
end

---The lines an insert acts on, as 0-indexed `first, last`.
---
---`last` is nil unless there is something selected, which is the difference
---between wrapping a selection and inserting an empty callout. Visual mode is
---left before returning: the picker below is asynchronous, and a selection
---still live when the edit lands would be reapplied over the new text.
---@return integer first, integer? last
local function insert_range()
  local mode = vim.fn.mode()
  if mode ~= "v" and mode ~= "V" and mode ~= "\22" then
    return vim.api.nvim_win_get_cursor(0)[1] - 1, nil
  end

  -- `v` is the other end of the selection and `.` is the cursor, in either
  -- order depending on which way it was made.
  local first, last = vim.fn.line("v") - 1, vim.fn.line(".") - 1
  if first > last then
    first, last = last, first
  end

  vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
  return first, last
end

---Insert a `> [!NOTE]` style admonition, choosing its type from a picker.
---
---Where it lands is the server's decision, not this function's: a selection is
---wrapped, a cursor in a list item gets a child of that item, and anything else
---is inserted at the cursor. Only the type comes from here, because only the
---type cannot be worked out from the document.
---
---Nothing is returned. `vim.ui.select` answers in a callback, so whether the
---request reached a server is not yet known when this returns.
---@param opts? { line?: integer, end_line?: integer } 0-indexed lines, `end_line` inclusive
function M.insert_admonition(opts)
  opts = opts or {}
  local buf = vim.api.nvim_get_current_buf()

  local first, last = opts.line, opts.end_line
  if first == nil then
    first, last = insert_range()
  end

  vim.ui.select(M.admonition_types, { prompt = "Admonition" }, function(choice)
    if choice == nil then return end

    local sent = ex.execute_with({
      command = INSERT_ADMONITION,
      bufnr = buf,
      client_name = CLIENT_NAME,
      arguments = { vim.uri_from_bufnr(buf), first, last or vim.NIL, choice },
      -- The same reply the inserts get, handled the same way. Insert mode only
      -- for an empty callout: a wrap put the cursor on text that is already
      -- written, where insert mode would be an odd thing to be in.
      handler = insert_handler(buf, last == nil),
    })

    if not sent then
      vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
    end
  end)
end

---Columns and rows read off `3x2`, `3 X 2` or `3 2`, or nil when it is neither.
---
---Lenient about the separator and the spaces around it, because this is a line a
---user typed into a prompt. Not lenient about the numbers: the bounds are the
---server's, so there is one place that knows them.
---@param text string?
---@return integer? columns, integer? rows
local function parse_size(text)
  if type(text) ~= "string" then
    return nil
  end

  local columns, rows = text:match("^%s*(%d+)%s*[xX]%s*(%d+)%s*$")
  if columns == nil then
    columns, rows = text:match("^%s*(%d+)%s+(%d+)%s*$")
  end
  if columns == nil then
    return nil
  end

  return tonumber(columns), tonumber(rows)
end

---@param buf integer
---@param line integer 0-indexed
---@param columns integer
---@param rows integer
local function send_table(buf, line, columns, rows)
  local sent = ex.execute_with({
    command = CREATE_TABLE,
    bufnr = buf,
    client_name = CLIENT_NAME,
    arguments = { vim.uri_from_bufnr(buf), line, columns, rows },
    handler = insert_handler(buf, true),
  })

  if not sent then
    vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
  end
end

---Write an empty table at the cursor, asking how big it should be.
---
---Org's `C-c |`, prompt and default included, so `3x2` is three columns with two
---body rows - the header and the delimiter row are not among them. Only the size
---comes from here, because only the size cannot be worked out from the document;
---where the table goes is the server's decision, and a cursor in a list item gets
---one nested in that item.
---
---Nothing is returned when it prompts. `vim.ui.input` answers in a callback, so
---whether the request reached a server is not yet known when this returns.
---@param opts? { line?: integer, columns?: integer, rows?: integer } `line` 0-indexed
function M.table_create(opts)
  opts = opts or {}
  local buf = vim.api.nvim_get_current_buf()
  -- Read before prompting, and through `insert_range` so visual mode is left
  -- while doing it, for the reason that function gives: the prompt is a window of
  -- its own, and a selection still live when the edit lands would be reapplied
  -- over the new table.
  local line = opts.line or insert_range()

  if opts.columns ~= nil and opts.rows ~= nil then
    return send_table(buf, line, opts.columns, opts.rows)
  end

  vim.ui.input({ prompt = "Table size Columns x Rows: ", default = "3x2" }, function(text)
    if text == nil then return end

    local columns, rows = parse_size(text)
    if columns == nil or rows == nil then
      vim.notify(
        ('markdown-org-mode: cannot read "%s" as a table size, try 3x2'):format(text),
        vim.log.levels.WARN
      )
      return
    end

    send_table(buf, line, columns, rows)
  end)
end

---Insert a footnote, prompting for what it says.
---
---The reference lands at the cursor and the definition just below the block the
---cursor is in, which is as near it as a definition can legally sit. The key is
---the server's decision, not this function's: it hashes the content, so the
---same note is always called the same thing and a second note of the same
---wording still gets a name of its own.
---
---The cursor comes back just past the reference rather than going down to the
---definition. The author was in the middle of a sentence, and the point of
---prompting for the content up front is that there is nothing left to type down
---there. `<M-e>` on the definition opens it in the region popup when there is.
---
---Nothing is returned. `vim.ui.input` answers in a callback, so whether the
---request reached a server is not yet known when this returns.
function M.insert_footnote()
  local buf = vim.api.nvim_get_current_buf()
  -- Read before prompting: the prompt is a window of its own, and asking it
  -- afterwards would report wherever the cursor was left instead.
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))

  vim.ui.input({ prompt = "Footnote: " }, function(content)
    if content == nil or content:match("^%s*$") ~= nil then return end

    local sent = ex.execute_with({
      command = INSERT_FOOTNOTE,
      bufnr = buf,
      client_name = CLIENT_NAME,
      arguments = { vim.uri_from_bufnr(buf), row - 1, col, content },
      handler = function(err, result)
        if err then
          vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
          return
        end
        if type(result) ~= "table" or not result.ok then
          local message = type(result) == "table" and result.message or "nothing was inserted"
          vim.notify("markdown-org-mode: " .. message, vim.log.levels.WARN)
          return
        end

        -- The window may have moved on while the prompt was open, and a cursor
        -- set from another buffer's line numbers would land anywhere.
        if vim.api.nvim_get_current_buf() ~= buf then return end

        local text = vim.api.nvim_buf_get_lines(buf, result.line, result.line + 1, false)[1] or ""
        vim.api.nvim_win_set_cursor(0, { result.line + 1, math.min(result.character, #text) })
      end,
    })

    if not sent then
      vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
    end
  end)
end

---The range a link should wrap, as 0-indexed `(line, character)` pairs with an
---exclusive end, or nil when nothing is selected.
---
---Visual mode is left before returning, for the reason `insert_range` leaves
---it: the prompt below is asynchronous, and a selection still live when the
---edit lands would be reapplied over the new text.
---@return { first_line: integer, first_character: integer, last_line: integer, last_character: integer }?
local function selection_range()
  local mode = vim.fn.mode()
  if mode ~= "v" and mode ~= "V" and mode ~= "\22" then return nil end

  -- `v` is the other end of the selection and `.` is the cursor, in either
  -- order depending on which way it was made.
  local _, first_row, first_col = unpack(vim.fn.getpos("v"))
  local _, last_row, last_col = unpack(vim.fn.getpos("."))
  if first_row > last_row or (first_row == last_row and first_col > last_col) then
    first_row, first_col, last_row, last_col = last_row, last_col, first_row, first_col
  end

  local last_line = vim.api.nvim_buf_get_lines(0, last_row - 1, last_row, false)[1] or ""
  local first = first_col - 1
  local last

  if mode == "V" then
    -- Linewise takes whole lines however far along them the cursor happens to
    -- be, which is what the selection is showing.
    first = 0
    last = #last_line
  elseif #last_line == 0 then
    last = 0
  else
    -- The character under the cursor is inside the selection, so the exclusive
    -- end is past it - which is not `col + 1` once that character is multibyte.
    local at = math.min(last_col, #last_line) - 1
    local after = vim.fn.byteidx(last_line, vim.fn.charidx(last_line, at) + 1)
    last = after == -1 and #last_line or after
  end

  vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
  return {
    first_line = first_row - 1,
    first_character = first,
    last_line = last_row - 1,
    last_character = last,
  }
end

---Send the link the prompts produced, and put the cursor past what was written.
---@param buf integer
---@param row integer 0-indexed
---@param col integer 0-indexed
---@param end_row integer? 0-indexed, nil when there is no selection
---@param end_col integer? 0-indexed and exclusive
---@param url string
---@param text string
local function send_link(buf, row, col, end_row, end_col, url, text)
  local sent = ex.execute_with({
    command = SET_LINK,
    bufnr = buf,
    client_name = CLIENT_NAME,
    arguments = {
      vim.uri_from_bufnr(buf),
      row,
      col,
      end_row or vim.NIL,
      end_col or vim.NIL,
      url,
      text,
    },
    handler = function(err, result)
      if err then
        vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
        return
      end
      if type(result) ~= "table" or not result.ok then
        local message = type(result) == "table" and result.message or "nothing was written"
        vim.notify("markdown-org-mode: " .. message, vim.log.levels.WARN)
        return
      end

      -- The window may have moved on while the prompts were open, and a cursor
      -- set from another buffer's line numbers would land anywhere.
      if vim.api.nvim_get_current_buf() ~= buf then return end

      local line = vim.api.nvim_buf_get_lines(buf, result.line, result.line + 1, false)[1] or ""
      vim.api.nvim_win_set_cursor(0, { result.line + 1, math.min(result.character, #line) })
    end,
  })

  if not sent then
    vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
  end
end

---Create or edit a markdown link, org's `C-c C-l`.
---
---One key for three jobs, and the document picks which. With something
---selected the selection becomes the display text and only the destination is
---asked for. On a link both prompts open with what is already there, and the
---rewrite keeps the spelling it found: an image stays an image, a wikilink
---stays a wikilink, and a reference sends its new destination to its
---definition rather than inlining it. On neither, both prompts open empty and a
---new link is written at the cursor.
---
---Leaving the text empty writes `<url>`, which is what a link with nothing to
---show already is. Leaving the URL empty, or pressing escape at either prompt,
---writes nothing.
---
---Nothing is returned. `vim.ui.input` answers in a callback, so whether the
---request reached a server is not yet known when this returns.
function M.insert_link()
  local buf = vim.api.nvim_get_current_buf()
  local selection = selection_range()

  if selection ~= nil then
    vim.ui.input({ prompt = "Link URL: " }, function(url)
      if url == nil or url:match("^%s*$") ~= nil then return end
      send_link(
        buf,
        selection.first_line,
        selection.first_character,
        selection.last_line,
        selection.last_character,
        url,
        ""
      )
    end)
    return
  end

  -- Read before prompting: the prompt is a window of its own, and asking
  -- afterwards would report wherever the cursor was left instead.
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))

  -- What is under the cursor has to come from the server: knowing whether this
  -- is a wikilink or an autolink means parsing the document, which is the
  -- duplication this plugin exists to avoid.
  local sent = ex.execute_with({
    command = LINK_AT,
    bufnr = buf,
    client_name = CLIENT_NAME,
    arguments = { vim.uri_from_bufnr(buf), row - 1, col },
    handler = function(err, result)
      if err then
        vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
        return
      end

      -- A missing link is not a refusal, so the prompts open empty rather than
      -- the key doing nothing: "there is no link here" is a request to write
      -- one.
      --
      -- Tested for as a table rather than for truth: the server's `null`
      -- arrives as `vim.NIL`, which is a userdata sentinel and so passes an
      -- `if`, and indexing it for a default would throw.
      local found = type(result) == "table" and result.ok and result.link or nil
      local link = type(found) == "table" and found or nil

      vim.ui.input({ prompt = "Link URL: ", default = link and link.url or "" }, function(url)
        if url == nil or url:match("^%s*$") ~= nil then return end

        vim.ui.input({ prompt = "Link text: ", default = link and link.text or "" }, function(text)
          -- Escape is nil and abandons the edit; an empty string is an answer,
          -- and the answer is an autolink.
          if text == nil then return end
          send_link(buf, row - 1, col, nil, nil, url, text)
        end)
      end)
    end,
  })

  if not sent then
    vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
  end
end

---Turn the inline link under the cursor into a reference: `[text]` where it
---was and `[text]: url` below the block it is in. The cursor stays on the link.
---
---Nothing is returned: the reply arrives in a callback.
function M.link_to_reference()
  local buf = vim.api.nvim_get_current_buf()
  local row, col = unpack(vim.api.nvim_win_get_cursor(0))
  local character = vim.lsp.util.character_offset(buf, row - 1, col, "utf-16")

  local sent = ex.execute_with({
    command = LINK_TO_REFERENCE,
    bufnr = buf,
    client_name = CLIENT_NAME,
    arguments = { vim.uri_from_bufnr(buf), row - 1, character },
    handler = function(err, result)
      if err then
        vim.notify("markdown-org-mode: " .. tostring(err.message or err), vim.log.levels.ERROR)
        return
      end
      if type(result) ~= "table" or not result.ok then
        local message = type(result) == "table" and result.message or "nothing was written"
        vim.notify("markdown-org-mode: " .. message, vim.log.levels.WARN)
        return
      end
      if vim.api.nvim_get_current_buf() ~= buf then return end

      local line = vim.api.nvim_buf_get_lines(buf, result.line, result.line + 1, false)[1] or ""
      local byte = vim.str_byteindex(line, "utf-16", math.min(result.character, vim.str_utfindex(line, "utf-16")))
      vim.api.nvim_win_set_cursor(0, { result.line + 1, byte })
    end,
  })

  if not sent then
    vim.notify("markdown-org-mode: no language server attached", vim.log.levels.WARN)
  end
end

---Create the `:OrgMd*` user commands.
---
---`opts` is passed to `nvim_create_user_command`, which rejects any key it does
---not recognise, so the plugin's own config must never be forwarded here.
---@param opts? vim.api.keyset.user_command
function M.register(opts)
  opts = vim.tbl_extend("force", { force = true }, opts or {})

  vim.api.nvim_create_user_command("OrgMdTodoToggle", M.todo_toggle, opts)
  vim.api.nvim_create_user_command("OrgMdEditRegion", M.edit_region, opts)
  vim.api.nvim_create_user_command("OrgMdEditCodeBlock", M.edit_code_block, opts)
  vim.api.nvim_create_user_command("OrgMdEditListItem", M.edit_list_item, opts)
  vim.api.nvim_create_user_command("OrgMdEditHeading", M.edit_heading, opts)
  vim.api.nvim_create_user_command("OrgMdEditAdmonition", M.edit_admonition, opts)
  vim.api.nvim_create_user_command("OrgMdEditMath", M.edit_math, opts)
  vim.api.nvim_create_user_command("OrgMdEditFootnote", M.edit_footnote, opts)
  vim.api.nvim_create_user_command("OrgMdInsertFootnote", M.insert_footnote, opts)
  vim.api.nvim_create_user_command("OrgMdInsertLink", M.insert_link, opts)
  vim.api.nvim_create_user_command("OrgMdLinkToReference", M.link_to_reference, opts)
  vim.api.nvim_create_user_command("OrgMdExecuteCodeBlock", M.execute_code_block, opts)
  vim.api.nvim_create_user_command("OrgMdDwimAtPoint", M.dwim_at_point, opts)
  vim.api.nvim_create_user_command("OrgMdFormatTable", M.format_table, opts)
  vim.api.nvim_create_user_command("OrgMdTableInsertColumn", M.table_insert_column, opts)
  vim.api.nvim_create_user_command("OrgMdTableInsertRow", M.table_insert_row, opts)

  -- `nargs = "?"` takes the whole argument unsplit, so `3 2` arrives as one
  -- string and `parse_size` reads either spelling. No argument at all parses to
  -- nil and falls through to the prompt.
  vim.api.nvim_create_user_command("OrgMdTableCreate", function(args)
    local columns, rows = parse_size(args.args)
    if args.args ~= "" and columns == nil then
      vim.notify(
        ('markdown-org-mode: cannot read "%s" as a table size, try 3x2'):format(args.args),
        vim.log.levels.WARN
      )
      return
    end

    M.table_create({ line = args.line1 - 1, columns = columns, rows = rows })
  end, vim.tbl_extend("force", opts, {
    nargs = "?",
    desc = "Create an empty table, prompting for its size",
  }))

  -- `range = true` so `:'<,'>OrgMdInsertAdmonition` wraps those lines. Without
  -- a range Neovim reports line1 == line2 == the cursor's line, which is
  -- indistinguishable from a one-line range, hence the `args.range` check.
  vim.api.nvim_create_user_command("OrgMdInsertAdmonition", function(args)
    M.insert_admonition({
      line = args.line1 - 1,
      end_line = args.range > 0 and args.line2 - 1 or nil,
    })
  end, vim.tbl_extend("force", opts, {
    range = true,
    desc = "Insert an admonition, or wrap the given range in one",
  }))

  for _, spec in ipairs(vim.iter({ SHIFT_COMMANDS, INSERT_COMMANDS }):flatten(1):totable()) do
    local lua_name, user_command, description = spec[1], spec[3], spec[4]
    vim.api.nvim_create_user_command(
      user_command,
      M[lua_name],
      vim.tbl_extend("force", opts, { desc = description })
    )
  end
end

return M
