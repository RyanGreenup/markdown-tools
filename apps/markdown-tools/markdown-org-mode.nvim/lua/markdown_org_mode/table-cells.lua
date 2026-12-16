-- Moving between the cells of a table.
--
-- The one place any Lua here reads the document, and the key is the reason. A
-- `<Tab>` that falls through to whatever the user already bound has to decide
-- whether it applies before Neovim moves on, and the server cannot answer in the
-- time a keystroke allows: `workspace/executeCommand` is a round trip, and by the
-- time it returns the keystroke is long gone. Treesitter answers synchronously,
-- so this asks treesitter. See the head of the README for why the rest of the
-- plugin does not have to.
--
-- Treesitter says *whether* the cursor is in a table; the lines say where the
-- cells are. That split is not tidiness. Asking treesitter alone gets the answer
-- wrong exactly where this plugin needs it most: a table whose last row is
-- entirely empty does not parse as a table at all, and takes the row above it out
-- with it. Growing a table leaves precisely that, so `<Tab>` off the end would
-- add a row and then refuse to move through it. Scanning the lines of a region
-- treesitter has already vouched for keeps the guarantee that matters - a fenced
-- block full of pipes is never mistaken for a table - without inheriting that.
--
-- Nothing here edits. The one case that does, growing the table when `<Tab>`
-- runs off the end of it, is still `markdown.table.insertRow` on the server.
local ex = require("markdown_org_mode.execute-lsp-command")

local M = {}

local INSERT_TABLE_ROW = "markdown.table.insertRow"
local CLIENT_NAME = "markdown-org-mode-lsp"

-- A line that could be a row: anything up to the first `|` that a table may be
-- written behind, which is list indentation or blockquote markers.
local ROW_PATTERN = "^[%s>]*|"

---@param bufnr integer
---@param row integer 0-indexed
---@return string
local function line_at(bufnr, row)
  return vim.api.nvim_buf_get_lines(bufnr, row, row + 1, false)[1] or ""
end

---Whether `line` is the `| --- | :-: |` row, which carries alignment, not content.
---
---Never a cursor destination, the way org's TAB steps over it too.
---@param line string
---@return boolean
local function is_delimiter(line)
  local body = line:match("^[%s>]*(|.*)$")
  if body == nil then
    return false
  end
  return body:match("^[%s|:%-]+$") ~= nil and body:match("%-") ~= nil
end

---The byte span of every cell on `line`, as 0-indexed `{ from, to }`, `to` exclusive.
---
---Split on unescaped pipes, which is what GFM splits on: a `|` inside a code span
---divides cells too unless it is written `\|`. Whatever precedes the first pipe is
---the line's prefix, not a cell.
---@param line string
---@return integer[][]
local function cell_spans(line)
  local spans = {}
  local from = nil
  local index = 1

  while index <= #line do
    local char = line:sub(index, index)
    if char == "\\" then
      index = index + 2
    elseif char == "|" then
      if from ~= nil then
        table.insert(spans, { from - 1, index - 1 })
      end
      from = index + 1
      index = index + 1
    else
      index = index + 1
    end
  end

  -- A row may be written without its closing pipe, and then the last cell runs
  -- to the end of the line.
  if from ~= nil and from <= #line and line:sub(from):match("%S") then
    table.insert(spans, { from - 1, #line })
  end

  return spans
end

---The lines of the table containing `row`, or nil when there is no table there.
---
---Treesitter finds the table and so answers the question a fenced block full of
---pipes would otherwise get wrong. The end is then walked down over lines that
---are shaped like rows, because the parser drops a trailing all-empty row and the
---row above it, and those are still the table as far as anyone editing it is
---concerned.
---@param bufnr integer
---@param row integer 0-indexed
---@return integer? first, integer? last both 0-indexed and inclusive
local function table_extent(bufnr, row)
  local ok, parser = pcall(vim.treesitter.get_parser, bufnr)
  if not ok or parser == nil then
    return nil
  end

  -- The buffer's own tree, never `get_parser(bufnr, "markdown")`: that would read
  -- a Lua file full of `|` as a table.
  if parser:lang() ~= "markdown" then
    return nil
  end

  local trees = parser:parse()
  local tree = trees and trees[1]
  if tree == nil then
    return nil
  end

  local first, last = nil, nil
  -- Every table in the document, not the node under the cursor: with a trailing
  -- empty row the cursor's own line has no `pipe_table` above it to find.
  --
  -- The last table starting at or above the cursor, which is the only one it can
  -- be in. Nearest-by-distance would pick the table below when two sit close
  -- together and the cursor is in the last row of the one above.
  local function visit(node)
    if node:type() == "pipe_table" then
      local start_row, _, end_row, end_col = node:range()
      if start_row <= row and (first == nil or start_row > first) then
        -- A node ending at column 0 stops on the line above.
        first, last = start_row, end_col == 0 and end_row - 1 or end_row
      end
      return
    end
    for child in node:iter_children() do
      if child:named() then
        visit(child)
      end
    end
  end
  visit(tree:root())

  if first == nil or last == nil then
    return nil
  end

  -- Down over whatever else is shaped like a row. Stops at a fence, a blank line
  -- or prose, so a code block below the table is never walked into.
  local total = vim.api.nvim_buf_line_count(bufnr)
  while last + 1 < total and line_at(bufnr, last + 1):match(ROW_PATTERN) do
    last = last + 1
  end

  if row > last then
    return nil
  end
  return first, last
end

---Every cell of the table, in document order, as `{ row, from, to }`.
---@param bufnr integer
---@param first integer
---@param last integer
---@return integer[][]
local function cells_of(bufnr, first, last)
  local cells = {}
  for row = first, last do
    local line = line_at(bufnr, row)
    if not is_delimiter(line) then
      for _, span in ipairs(cell_spans(line)) do
        table.insert(cells, { row, span[1], span[2] })
      end
    end
  end
  return cells
end

---The cell holding the cursor, or the last one before it.
---
---Zero when there is nothing before it at all. A cursor on the delimiter row, or
---on the `|` that opens a line, is "after" the last cell of the row above, which
---is what makes `<Tab>` from the delimiter row land on the first cell below it
---without the delimiter row being a case of its own.
---@param cells integer[][]
---@param row integer
---@param col integer
---@return integer index, boolean inside
local function locate(cells, row, col)
  local index, inside = 0, false

  for i, cell in ipairs(cells) do
    local cell_row, from, to = cell[1], cell[2], cell[3]
    if cell_row < row or (cell_row == row and from <= col) then
      index = i
      inside = cell_row > row or (cell_row == row and to >= col)
    end
  end

  return index, inside
end

---Where in a cell to leave the cursor: its first non-blank, or one space in when
---it is empty, which is where the formatter's padding puts the text.
---@param bufnr integer
---@param cell integer[]
---@return integer row, integer col both 0-indexed
local function target(bufnr, cell)
  local row, from, to = cell[1], cell[2], cell[3]
  local text = line_at(bufnr, row):sub(from + 1, to)
  local blanks = text:match("^%s*") or ""

  if #blanks == #text then
    return row, math.min(from + 1, to)
  end
  return row, from + #blanks
end

---Add a row below `row` and put the cursor in it once the edit has landed.
---
---The command answers only after the server has had its edit applied, so the
---handler is the first moment the new row exists to move into. Whichever row the
---cursor was on, the server puts the new one directly below it.
---@param bufnr integer
---@param row integer 0-indexed
---@return boolean sent
local function grow(bufnr, row)
  return ex.execute_with({
    command = INSERT_TABLE_ROW,
    bufnr = bufnr,
    client_name = CLIENT_NAME,
    arguments = { vim.uri_from_bufnr(bufnr), row },
    handler = function()
      vim.schedule(function()
        if vim.api.nvim_get_current_buf() ~= bufnr then
          return
        end

        local spans = cell_spans(line_at(bufnr, row + 1))
        if spans[1] == nil then
          return
        end

        local cell_row, cell_col = target(bufnr, { row + 1, spans[1][1], spans[1][2] })
        vim.api.nvim_win_set_cursor(0, { cell_row + 1, cell_col })
      end)
    end,
  })
end

---Move the cursor one cell along the table it is in.
---
---The return value is what makes the key fall through: false means the cursor is
---not in a table, or is at an end the table does not grow from, and whatever the
---key meant before this plugin took it should happen instead.
---@param direction integer 1 for the next cell, -1 for the previous
---@return boolean handled
function M.move(direction)
  local bufnr = vim.api.nvim_get_current_buf()
  local position = vim.api.nvim_win_get_cursor(0)
  local row, col = position[1] - 1, position[2]

  local first, last = table_extent(bufnr, row)
  if first == nil or last == nil then
    return false
  end

  local cells = cells_of(bufnr, first, last)
  if #cells == 0 then
    return false
  end

  local index, inside = locate(cells, row, col)
  -- Backwards from between two cells lands on the one before, which is the cell
  -- `locate` already returned; from inside one it is the cell before that.
  local wanted = direction > 0 and index + 1 or (inside and index - 1 or index)

  local cell = cells[wanted]
  if cell ~= nil then
    local cell_row, cell_col = target(bufnr, cell)
    vim.api.nvim_win_set_cursor(0, { cell_row + 1, cell_col })
    return true
  end

  -- Off the end: org grows the table rather than stopping, and tabbing through a
  -- table filling it in as it lengthens is the half of org's TAB people keep.
  if direction > 0 then
    return grow(bufnr, row)
  end

  -- Off the front there is nothing to add, so the key was never ours.
  return false
end

---Move to the next cell. See `M.move`.
---@return boolean handled
function M.next()
  return M.move(1)
end

---Move to the previous cell. See `M.move`.
---@return boolean handled
function M.previous()
  return M.move(-1)
end

return M
