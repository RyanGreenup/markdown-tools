-- Where the cursor was and what mode it was in, so a key pressed mid-sentence
-- can hand the buffer back the way it found it.
--
-- The region popup is a window of its own. Opening it from insert mode means
-- leaving insert first, or the source buffer is left in a mode nothing is
-- typing into, and it means coming back afterwards: the author was in the
-- middle of a sentence, and the popup was a detour. That round trip is the
-- whole of this module, and nothing here knows what the detour was for.

---@class MarkdownOrgLsp.Mode
local M = {}

---@class MarkdownOrgLsp.State
---@field winid integer
---@field bufnr integer
---@field row integer 1-indexed line
---@field col integer 0-indexed byte column, the point text would be typed at
---@field mode string mode at capture time, as `nvim_get_mode` reports it

---The command that re-enters `state`'s mode, or nil when it was not one that
---inserts. Replace mode gets `startreplace`, not `startinsert`: coming back in
---the wrong one of the two would overwrite the line instead of extending it.
---@param state MarkdownOrgLsp.State
---@return string|nil
local function reenter(state)
  local first = state.mode:sub(1, 1)
  if first == "i" then
    return "startinsert"
  end
  if first == "R" then
    return "startreplace"
  end
  return nil
end

---Record the window, cursor and mode.
---@param winid? integer defaults to the current window
---@return MarkdownOrgLsp.State
function M.capture(winid)
  winid = winid or vim.api.nvim_get_current_win()
  local cursor = vim.api.nvim_win_get_cursor(winid)
  return {
    winid = winid,
    bufnr = vim.api.nvim_win_get_buf(winid),
    row = cursor[1],
    col = cursor[2],
    mode = vim.api.nvim_get_mode().mode,
  }
end

---Forget that the capture happened in an inserting mode, so a later `restore`
---only moves the cursor.
---@param state MarkdownOrgLsp.State
---@return MarkdownOrgLsp.State
function M.forget_mode(state)
  state.mode = "n"
  return state
end

---Drop out of insert mode before something else takes the keyboard.
---@param state MarkdownOrgLsp.State
function M.leave(state)
  if reenter(state) then
    vim.cmd("stopinsert")
  end
end

---@param state MarkdownOrgLsp.State
---@param col integer|nil
---@param only_if_current boolean
local function apply(state, col, only_if_current)
  -- Scheduled because the caller is usually a window closing, and both the
  -- focus change that follows and any `startinsert` have to happen after
  -- Neovim has finished the close, not part way through it.
  vim.schedule(function()
    if not vim.api.nvim_win_is_valid(state.winid) then
      return
    end
    if only_if_current and vim.api.nvim_get_current_win() ~= state.winid then
      return
    end
    vim.api.nvim_set_current_win(state.winid)

    -- The document may be shorter than it was: the popup writes a region back
    -- through the server, and a region can lose lines.
    local row = math.min(state.row, vim.api.nvim_buf_line_count(state.bufnr))
    local line = vim.api.nvim_buf_get_lines(state.bufnr, row - 1, row, false)[1] or ""
    col = math.min(col or state.col, #line)

    local cmd = reenter(state)
    if not cmd then
      -- Normal mode cannot hold the cursor past the last character anyway.
      vim.api.nvim_win_set_cursor(state.winid, { row, math.max(math.min(col, #line - 1), 0) })
      return
    end

    if col >= #line then
      -- `startinsert` puts the cursor before the character it lands on, so
      -- resuming past the end of the line takes the bang variant.
      vim.api.nvim_win_set_cursor(state.winid, { row, math.max(#line - 1, 0) })
      vim.cmd(cmd .. "!")
    else
      vim.api.nvim_win_set_cursor(state.winid, { row, col })
      vim.cmd(cmd)
    end
  end)
end

---Go back to the captured window, cursor and mode.
---@param state MarkdownOrgLsp.State
---@param col? integer 0-indexed byte column, defaults to where the cursor was
function M.restore(state, col)
  apply(state, col, false)
end

---As `restore`, but only when the captured window is the one now focused.
---
---What a popup closing does not license is dragging the author back from
---somewhere else. Neovim focuses the window a closing float was opened from,
---so the ordinary case passes this test, and the case where the author left
---the popup open and went to work elsewhere does not.
---@param state MarkdownOrgLsp.State
---@param col? integer
function M.restore_if_current(state, col)
  apply(state, col, true)
end

return M
