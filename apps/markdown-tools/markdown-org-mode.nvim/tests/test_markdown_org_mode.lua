-- End to end against the real node server. No stubs: the child Neovim spawns
-- `server/markdown-org-mode-lsp.ts` exactly as a user would.
--
-- Every case asserts the same claim from a different angle: the server owns
-- the work, and the editor only asks.

local new_set = MiniTest.new_set
local helpers = dofile("tests/helpers.lua")

local child = helpers.new_child_neovim()
local eq = helpers.expect.equality

local LINES = { "plain first line", "TODO buy milk", "DONE already done" }

local T = new_set({
  hooks = {
    pre_case = function()
      child.setup()
      child.load()
      child.open_markdown_file(LINES)
      -- Fail loudly here rather than letting every assertion below fail
      -- mysteriously because node never started.
      eq(child.wait_for_server(), true)
    end,
    post_once = child.stop,
  },
})

T["capabilities"] = new_set()

T["attachment"] = new_set()

T["attachment"]["ignores unrelated language servers"] = function()
  -- `ex.execute` selects by client name, so a buffer served by something else
  -- is a buffer with nothing to send to. It answers false rather than throwing
  -- or, worse, picking whichever client happens to be first.
  local sent = child.lua_get([==[(function()
    local scratch = vim.api.nvim_create_buf(false, true)
    return require('markdown_org_mode.execute-lsp-command')
      .execute('org.demote', scratch, 'markdown-org-mode-lsp')
  end)()]==])

  eq(sent, false)
end

T["capabilities"]["advertises every command"] = function()
  -- The list is a contract. `Client:exec_cmd` checks it before sending, so a
  -- command missing here is a keypress that silently does nothing.
  eq(
    child.lua_get([==[
      vim.lsp.get_clients({ bufnr = 0, name = 'markdown-org-mode-lsp' })[1]
        .server_capabilities.executeCommandProvider.commands
    ]==]),
    {
      "todo.toggle",
      "todo.completeAll",
      "markdown.codeBlock.get",
      "markdown.codeBlock.setText",
      "markdown.listItem.get",
      "markdown.listItem.setText",
      "markdown.heading.get",
      "markdown.heading.setText",
      "markdown.admonition.get",
      "markdown.admonition.setText",
      "markdown.math.get",
      "markdown.math.setText",
      "markdown.footnote.get",
      "markdown.footnote.setText",
      "markdown.region.get",
      "markdown.region.setText",
      "markdown.admonition.insert",
      "markdown.footnote.insert",
      "markdown.link.at",
      "markdown.link.set",
      "markdown.link.toReference",
      "markdown.codeBlock.execute",
      "markdown.dwim.atPoint",
      "markdown.table.create",
      "markdown.table.format",
      "markdown.table.formatQuiet",
      "markdown.table.insertColumn",
      "markdown.table.insertRow",
      "org.promote",
      "org.demote",
      "org.promoteSubtree",
      "org.demoteSubtree",
      "org.heading.promote",
      "org.heading.demote",
      "org.heading.promoteSubtree",
      "org.heading.demoteSubtree",
      "org.list.promote",
      "org.list.demote",
      "org.list.promoteSubtree",
      "org.list.demoteSubtree",
      "org.insertSibling",
      "org.insertChild",
      "org.heading.insertSibling",
      "org.heading.insertChild",
      "org.list.insertSibling",
      "org.list.insertChild",
    }
  )
end

T["capabilities"]["offers a code action carrying a command, not an edit"] = function()
  local probe = child.lua_get([==[(function()
    local params = {
      textDocument = vim.lsp.util.make_text_document_params(0),
      range = { start = { line = 1, character = 0 }, ['end'] = { line = 1, character = 0 } },
      context = { diagnostics = {} },
    }
    local results = vim.lsp.buf_request_sync(0, 'textDocument/codeAction', params, 2000)
    local actions = {}
    for _, response in pairs(results or {}) do
      vim.list_extend(actions, response.result or {})
    end
    return {
      count = #actions,
      title = actions[1] and actions[1].title,
      command = actions[1] and actions[1].command and actions[1].command.command,
      has_edit = actions[1] ~= nil and actions[1].edit ~= nil,
      has_data = actions[1] ~= nil and actions[1].data ~= nil,
    }
  end)()]==])

  eq(probe.count, 1)
  eq(probe.title, "Mark as DONE")
  -- The layering trick, asserted directly: the action is a wrapper around the
  -- same command the keymap calls. No `edit` to apply and no `data` to
  -- resolve, so there is nothing for the editor to do but forward it.
  eq(probe.command, "todo.toggle")
  eq(probe.has_edit, false)
  eq(probe.has_data, false)
end

T["toggle"] = new_set()

T["toggle"]["is exposed as a module function"] = function()
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })]])
  eq(child.lua_get([[require('markdown_org_mode').todo_toggle()]]), true)
  child.lua([[vim.wait(5000, function()
    return vim.api.nvim_buf_get_lines(0, 1, 2, false)[1] ~= 'TODO buy milk'
  end, 20)]])

  eq(child.lines(0), { "plain first line", "DONE buy milk", "DONE already done" })
end

T["toggle"]["rewrites TODO to DONE"] = function()
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })]])
  child.lua([[require('markdown_org_mode').todo_toggle()]])

  -- The edit arrives as a `workspace/applyEdit` request from the server, so
  -- poll for it. Nothing in lua/ touches the buffer.
  child.lua([[vim.wait(5000, function()
    return vim.api.nvim_buf_get_lines(0, 1, 2, false)[1] ~= 'TODO buy milk'
  end, 20)]])

  eq(child.lines(0), { "plain first line", "DONE buy milk", "DONE already done" })
end

T["toggle"]["rewrites DONE back to TODO"] = function()
  -- A toggle, not a one-way "mark as done". This is why it is a command: the
  -- operation is symmetric and has no natural diagnostic to hang off in the
  -- DONE direction.
  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })]])
  child.lua([[require('markdown_org_mode').todo_toggle()]])
  child.lua([[vim.wait(5000, function()
    return vim.api.nvim_buf_get_lines(0, 2, 3, false)[1] ~= 'DONE already done'
  end, 20)]])

  eq(child.lines(0), { "plain first line", "TODO buy milk", "TODO already done" })
end

T["toggle"]["does nothing on a line with no marker"] = function()
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })]])
  child.lua([[require('markdown_org_mode').todo_toggle()]])
  child.lua([[vim.wait(300)]])

  -- The server answers "nothing to do" and sends no edit. Note what is absent:
  -- no probe, no timeout, no fallthrough. The key is a dedicated one, so there
  -- is no default behaviour to protect, which is exactly the requirement that
  -- makes ../python and ../typescript as large as they are.
  eq(child.lines(0), LINES)
end

T["toggle"]["works through the code action menu too"] = function()
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })]])
  -- Zero plugin code on this path: `apply = true` runs the single action, and
  -- Neovim forwards its `command` to `workspace/executeCommand` on its own.
  -- Same server code as the keymap, reached the other way.
  child.lua([[vim.lsp.buf.code_action({ apply = true })]])
  child.lua([[vim.wait(5000, function()
    return vim.api.nvim_buf_get_lines(0, 1, 2, false)[1] ~= 'TODO buy milk'
  end, 20)]])

  eq(child.lines(0), { "plain first line", "DONE buy milk", "DONE already done" })
end

T["completeAll"] = new_set()

T["completeAll"]["edits every open document at once"] = function()
  local first = child.lua_get([[vim.api.nvim_get_current_buf()]])
  local second = child.open_markdown_file({ "TODO in another file", "plain" })
  eq(child.wait_for_server(second), true)

  child.lua([[require('markdown_org_mode.execute-lsp-command')
    .execute('todo.completeAll', vim.api.nvim_get_current_buf(), 'markdown-org-mode-lsp')]])
  child.lua(
    [==[local buf = ...
    vim.wait(5000, function()
      return vim.api.nvim_buf_get_lines(buf, 0, 1, false)[1] ~= 'TODO in another file'
    end, 20)]==],
    { second }
  )

  -- Both buffers, one command, one `workspace/applyEdit` carrying edits for
  -- two URIs. A code action could not offer this: its range is a cursor
  -- selection in a single file. That asymmetry is the argument for building on
  -- commands and layering actions on top, rather than the reverse.
  eq(child.lines(second), { "DONE in another file", "plain" })
  eq(child.lines(first), { "plain first line", "DONE buy milk", "DONE already done" })
end

T["shift"] = new_set()

---Run `command` at `line` in a fresh markdown buffer and return the result.
---@param lines string[]
---@param line integer 1-indexed cursor line
---@param command string a key of `M`, e.g. "demote" or "promote_subtree"
---@return string[] lines
local function shift(lines, line, command)
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua(
    [==[local line, command = ...
    vim.api.nvim_win_set_cursor(0, { line, 0 })
    require('markdown_org_mode')[command]()]==],
    { line, command }
  )
  -- The edit arrives as a `workspace/applyEdit` request from the server, so
  -- poll for it. Nothing in lua/ touches the buffer.
  child.lua(
    [==[local buf, before = ...
    vim.wait(5000, function()
      return table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), '\n') ~= before
    end, 20)]==],
    { buf, table.concat(lines, "\n") }
  )
  return child.lines(buf)
end

T["shift"]["demotes the list item under the cursor"] = function()
  eq(shift({ "- alpha", "- beta" }, 2, "demote"), { "- alpha", "  - beta" })
end

T["shift"]["demotes the heading above the cursor when there is no list"] = function()
  -- Same key, same command, different node. The server decides from the
  -- document which of the two the cursor is in; the editor never asks.
  eq(shift({ "# Title", "", "prose" }, 3, "demote"), { "## Title", "", "prose" })
end

T["shift"]["leaves a list item's children behind without the subtree flag"] = function()
  eq(
    shift({ "- alpha", "  - child", "    - grand" }, 2, "promote"),
    { "- alpha", "- child", "    - grand" }
  )
end

T["shift"]["carries a list item's children with the subtree flag"] = function()
  eq(
    shift({ "- alpha", "  - child", "    - grand" }, 2, "promote_subtree"),
    { "- alpha", "- child", "  - grand" }
  )
end

T["shift"]["indents under an ordered marker by that marker's width"] = function()
  -- Three columns under `1. `, four under `10. `. Neither width is written
  -- down anywhere; both are read off the item being nested under. The moved
  -- item is renumbered to 1 because an ordered item may only interrupt a
  -- paragraph if it is numbered 1, and a new sublist does interrupt one.
  eq(shift({ "1. one", "2. two" }, 2, "demote"), { "1. one", "   1. two" })
  eq(shift({ "10. ten", "11. eleven" }, 2, "demote"), { "10. ten", "    1. eleven" })
end

T["shift"]["refuses a promote that would take a list item out of its list"] = function()
  -- `- bar` promoted to column 0 sits under `1. foo`, where the changed marker
  -- ends the ordered list and starts a new one. Nothing is nested any more, so
  -- no demote would put it back. The server declines rather than do it.
  local lines = { "1. foo", "   - bar", "     - ugh" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').promote_subtree()]])
  child.lua([[vim.wait(300)]])

  eq(child.lines(buf), lines)
end

T["shift"]["allows it when keep_within_list is off"] = function()
  -- The setting travels in `initializationOptions`, so a fresh child with a
  -- different config is the only way to exercise the other answer.
  child.setup()
  child.load({ keep_within_list = false })
  local lines = { "1. foo", "   - bar", "     - ugh" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').promote_subtree()]])
  child.lua(
    [==[local buf = ...
    vim.wait(5000, function()
      return vim.api.nvim_buf_get_lines(buf, 1, 2, false)[1] ~= '   - bar'
    end, 20)]==],
    { buf }
  )

  eq(child.lines(buf), { "1. foo", "- bar", "  - ugh" })
end

T["shift"]["does nothing to an item already at the outermost level"] = function()
  local lines = { "- alpha", "- beta" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').promote()]])
  child.lua([[vim.wait(300)]])

  -- The server answers with a message rather than an edit. Nothing to undo.
  eq(child.lines(buf), lines)
end

T["shift"]["refuses a list command on a line with no list"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').demote_list()]])
  child.lua([[vim.wait(300)]])

  -- Naming the kind means naming it: this does not fall back to the heading
  -- above, which is the whole reason the explicit commands exist.
  eq(child.lines(buf), lines)
end

T["admonition"] = new_set()

---Stub the picker so a case can say which type is chosen without a UI.
---@param choice string|nil nil is the user pressing escape
local function pick(choice)
  child.lua(
    [==[local choice = ...
    vim.ui.select = function(_, _, on_choice) on_choice(choice) end]==],
    { choice }
  )
end

---Block until `buf` has more lines than it started with.
---@param buf integer
---@param count integer
local function wait_for_insert(buf, count)
  child.lua(
    [==[local buf, count = ...
    vim.wait(5000, function()
      return #vim.api.nvim_buf_get_lines(buf, 0, -1, false) > count
    end, 20)]==],
    { buf, count }
  )
end

---Block until the cursor reaches `row` (1-indexed) and, if given, `col`.
---
---A separate wait from `wait_for_insert`, and not one that can be folded into
---it: the edit lands when the server's `workspace/applyEdit` is applied, but
---the cursor moves later, when the reply to the command itself arrives. Waiting
---only for the text and then reading the cursor is a race, and one the buffer
---assertions cannot see because they are already true by then.
---@param row integer
---@param col integer? 0-indexed
local function wait_for_cursor(row, col)
  child.lua(
    [==[local row, col = ...
    vim.wait(5000, function()
      local at = vim.api.nvim_win_get_cursor(0)
      return at[1] == row and (col == nil or at[2] == col)
    end, 20)]==],
    { row, col }
  )
end

T["admonition"]["inserts an empty callout at the cursor"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick("WARNING")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').insert_admonition()]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "# Title", "", "> [!WARNING]", "> ", "", "prose" })
end

T["admonition"]["leaves the cursor in the body, in insert mode"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick("NOTE")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').insert_admonition()]])
  wait_for_insert(buf, #lines)
  wait_for_cursor(4)

  -- A long bracket of a different level: `[1]]]` would close a `[[` string
  -- early, at the wrong bracket.
  eq(child.lua_get([==[vim.api.nvim_win_get_cursor(0)[1]]==]), 4)
  eq(child.lua_get([[vim.fn.mode()]]), "i")
end

T["admonition"]["writes nothing when the picker is dismissed"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick(nil)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').insert_admonition()]])
  child.lua([[vim.wait(300)]])

  eq(child.lines(buf), lines)
end

T["admonition"]["wraps the range given to the user command"] = function()
  local lines = { "first", "second" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick("TIP")

  child.lua([[vim.cmd('1,2OrgMdInsertAdmonition')]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "> [!TIP]", "> first", "> second" })
end

T["admonition"]["wraps the visual selection the default key was pressed on"] = function()
  local lines = { "first", "second", "third" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick("NOTE")

  -- Through the keymap, in visual mode: the range comes from the selection,
  -- which only exists while the mapping is running.
  child.type_keys("gg", "Vj", "<M-a>")
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "> [!NOTE]", "> first", "> second", "third" })
  eq(child.lua_get([[vim.fn.mode()]]), "n")
end

T["admonition"]["nests one under the list item the cursor is in"] = function()
  local lines = { "- item one", "- item two" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  pick("NOTE")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_admonition()]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "- item one", "  > [!NOTE]", "  > ", "- item two" })
end

T["admonition"]["edits the body of a callout without its quote markers"] = function()
  local lines = { "> [!NOTE]", "> body text", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').edit_admonition()]])
  child.lua([==[vim.wait(5000, function()
      return vim.api.nvim_buf_get_name(0):match('%.admonition%-%d+%.md$') ~= nil
    end, 20)]==])

  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "body text" })

  -- Writing the popup sends the text back through the server, which puts the
  -- markers on again. Nothing here touches the source buffer.
  child.lua([[vim.api.nvim_buf_set_lines(0, 0, -1, false, { "one", "", "two" })
    vim.cmd.write()]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "> [!NOTE]", "> one", ">", "> two", "", "after" })
end

T["footnote"] = new_set()

-- What "A note." hashes to at the default key length of seven. Asserted rather
-- than read back, because a key that stopped being a hash of the content and
-- became a counter would still round-trip and no other case would notice.
local NOTE_KEY = "cc929e3"

---Stub the prompt so a case can say what the footnote holds without a UI.
---@param content string|nil nil is the user pressing escape
local function prompt(content)
  child.lua(
    [==[local content = ...
    vim.ui.input = function(_, on_confirm) on_confirm(content) end]==],
    { content }
  )
end

T["footnote"]["writes the reference at the cursor and the definition below"] = function()
  local lines = { "# Title", "", "some prose here", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  prompt("A note.")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 9 })
    require('markdown_org_mode').insert_footnote()]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), {
    "# Title",
    "",
    "some pros[^" .. NOTE_KEY .. "]e here",
    "",
    "[^" .. NOTE_KEY .. "]:",
    "    A note.",
    "",
    "after",
  })
end

T["footnote"]["leaves the cursor just past the reference, still in normal mode"] = function()
  local lines = { "some prose here", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  prompt("A note.")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 9 })
    require('markdown_org_mode').insert_footnote()]])
  wait_for_insert(buf, #lines)
  wait_for_cursor(1, 9 + #("[^" .. NOTE_KEY .. "]"))

  eq(child.lua_get([==[vim.api.nvim_win_get_cursor(0)]==]), { 1, 9 + #("[^" .. NOTE_KEY .. "]") })
  eq(child.lua_get([[vim.fn.mode()]]), "n")
end

T["footnote"]["writes nothing when the prompt is dismissed"] = function()
  local lines = { "some prose here" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  prompt(nil)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_footnote()]])
  child.lua([[vim.wait(300)]])

  eq(child.lines(buf), lines)
end

T["footnote"]["writes nothing when the prompt is left empty"] = function()
  local lines = { "some prose here" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  prompt("   ")

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_footnote()]])
  child.lua([[vim.wait(300)]])

  eq(child.lines(buf), lines)
end

T["footnote"]["clears the whole list when the cursor is in one"] = function()
  local lines = { "- item one", "- item two", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  prompt("A note.")

  -- Through the insert-mode keymap at the end of the line, which is the way
  -- this is actually reached: mid-sentence, without leaving insert.
  child.type_keys("gg", "A", "<M-f>")
  wait_for_insert(buf, #lines)

  -- Column 0, below the last bullet: a definition indented under an item is
  -- read as part of that item and defines nothing.
  eq(child.lines(buf), {
    "- item one[^" .. NOTE_KEY .. "]",
    "- item two",
    "",
    "[^" .. NOTE_KEY .. "]:",
    "    A note.",
    "",
    "after",
  })
end

T["footnote"]["edits the body of a definition without its indentation"] = function()
  local lines = { "prose[^k]", "", "[^k]:", "    body text", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 4, 0 })
    require('markdown_org_mode').edit_footnote()]])
  child.lua([==[vim.wait(5000, function()
      return vim.api.nvim_buf_get_name(0):match('%.footnote%-%d+%.md$') ~= nil
    end, 20)]==])

  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "body text" })

  -- Writing the popup sends the text back through the server, which indents it
  -- again. The label line is not the region's, so it survives untouched.
  child.lua([[vim.api.nvim_buf_set_lines(0, 0, -1, false, { "one", "", "two" })
    vim.cmd.write()]])
  wait_for_insert(buf, #lines)

  eq(child.lines(buf), { "prose[^k]", "", "[^k]:", "    one", "", "    two", "", "after" })
end

T["footnote"]["reaches a definition through the plain region key"] = function()
  local lines = { "prose[^k]", "", "[^k]:", "    body text", "", "after" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.type_keys("4G", "<M-e>")
  child.lua([==[vim.wait(5000, function()
      return vim.api.nvim_buf_get_name(0):match('%.footnote%-%d+%.md$') ~= nil
    end, 20)]==])

  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "body text" })
end

T["link"] = new_set()

---Stub the two prompts in the order `insert_link` opens them: URL, then text.
---
---A single `vim.ui.input` answering from a queue, because both prompts are the
---same function called twice. `nil` in the queue is the user pressing escape.
---@param answers string[]
local function answer(answers)
  child.lua(
    [==[local answers = ...
    local at = 0
    vim.ui.input = function(_, on_confirm)
      at = at + 1
      on_confirm(answers[at])
    end]==],
    { answers }
  )
end

---Block until `buf`'s line `row` (1-indexed) stops being `before`.
---@param buf integer
---@param row integer
---@param before string
local function wait_for_line(buf, row, before)
  child.lua(
    [==[local buf, row, before = ...
    vim.wait(5000, function()
      return vim.api.nvim_buf_get_lines(buf, row - 1, row, false)[1] ~= before
    end, 20)]==],
    { buf, row, before }
  )
end

T["link"]["writes a new link at the cursor"] = function()
  local buf = child.open_markdown_file({ "Say more here." })
  eq(child.wait_for_document(buf), true)
  answer({ "https://x.example", "shown" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, "Say more here.")

  eq(child.lines(buf), { "Say [shown]more here.", "", "[shown]: https://x.example" })
end

T["link"]["writes an inline link when link_reference is off"] = function()
  -- A fresh child for the reason the keep_within_list case gives: the setting
  -- travels in `initializationOptions`.
  child.setup()
  child.load({ link_reference = false })
  local buf = child.open_markdown_file({ "Say more here." })
  eq(child.wait_for_document(buf), true)
  answer({ "https://x.example", "shown" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, "Say more here.")

  eq(child.lines(buf), { "Say [shown](https://x.example)more here." })
end

T["link"]["writes an autolink when the text is left empty"] = function()
  local buf = child.open_markdown_file({ "Say ." })
  eq(child.wait_for_document(buf), true)
  answer({ "https://x.example", "" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, "Say .")

  eq(child.lines(buf), { "Say <https://x.example>." })
end

T["link"]["leaves the cursor just past what it wrote"] = function()
  local buf = child.open_markdown_file({ "Say more here." })
  eq(child.wait_for_document(buf), true)
  answer({ "https://x.example", "shown" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, "Say more here.")
  wait_for_cursor(1, 4 + #"[shown]")

  eq(child.lua_get([==[vim.api.nvim_win_get_cursor(0)]==]), { 1, 4 + #"[shown]" })
end

T["link"]["writes nothing when either prompt is dismissed"] = function()
  local lines = { "Say more here." }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  -- An empty queue answers nil twice, which is escape at the first prompt.
  answer({})

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 4 })
    require('markdown_org_mode').insert_link()]])
  child.lua([[vim.wait(300)]])

  eq(child.lines(buf), lines)
end

T["link"]["prefills both prompts from the link under the cursor"] = function()
  local buf = child.open_markdown_file({ "Inline [text](https://a.example) here." })
  eq(child.wait_for_document(buf), true)

  -- Record what the prompts were opened with, rather than what they answered.
  child.lua([==[_G.defaults = {}
    vim.ui.input = function(opts, on_confirm)
      table.insert(_G.defaults, opts.default)
      on_confirm(nil)
    end]==])

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 8 })
    require('markdown_org_mode').insert_link()]])
  child.lua([[vim.wait(2000, function() return #_G.defaults > 0 end, 20)]])

  eq(child.lua_get([[_G.defaults]]), { "https://a.example" })
end

T["link"]["rewrites the link under the cursor in place"] = function()
  local before = "Inline [text](https://a.example) here."
  local buf = child.open_markdown_file({ before })
  eq(child.wait_for_document(buf), true)
  answer({ "https://new.example", "renamed" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 8 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, before)

  eq(child.lines(buf), { "Inline [renamed](https://new.example) here." })
end

T["link"]["keeps a wikilink a wikilink"] = function()
  local before = "Wiki [[Target]] here."
  local buf = child.open_markdown_file({ before })
  eq(child.wait_for_document(buf), true)
  answer({ "Target", "shown" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 6 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 1, before)

  eq(child.lines(buf), { "Wiki [[Target|shown]] here." })
end

T["link"]["sends a reference's new destination to its definition"] = function()
  local lines = { "Reference [shown][id] here.", "", "[id]: https://d.example" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  answer({ "https://moved.example", "shown" })

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 11 })
    require('markdown_org_mode').insert_link()]])
  wait_for_line(buf, 3, "[id]: https://d.example")

  eq(child.lines(buf), {
    "Reference [shown][id] here.",
    "",
    "[id]: https://moved.example",
  })
end

-- The default key is `<C-c><C-l>`, which cannot be typed at a headless child:
-- `nvim_input` delivers the `<C-c>` as an interrupt, which tears down whatever
-- the harness is waiting on. So these press a stand-in bound to the same
-- function, which is what the mapping is, and the case below asserts separately
-- that the real key is bound to it.
local function press_visual(keys)
  child.lua([[vim.keymap.set('x', '<F5>',
    require('markdown_org_mode').insert_link, { buffer = 0 })]])
  child.type_keys(unpack(keys))
end

T["link"]["binds the key in normal and visual mode, and not in insert"] = function()
  -- `maparg`, not a scan of `nvim_buf_get_keymap`: it resolves the key by what
  -- was typed, so the assertion does not rest on how Neovim spells a stored
  -- `<C-c>` back to us.
  local modes = child.lua_get([==[(function()
    local found = {}
    for _, mode in ipairs({ 'n', 'x', 'i' }) do
      local map = vim.fn.maparg('<C-c><C-l>', mode, false, true)
      found[mode] = next(map) ~= nil and map.buffer == 1
    end
    return { n = found.n, x = found.x, i = found.i }
  end)()]==])

  -- Insert deliberately absent: `<C-c>` there leaves insert without firing
  -- `InsertLeave`, which is the trap `dwim_at_point` avoids the same way.
  eq(modes, { n = true, x = true, i = false })
end

T["link"]["wraps the visual selection it was pressed on"] = function()
  local before = "Read the manual carefully."
  local buf = child.open_markdown_file({ before })
  eq(child.wait_for_document(buf), true)
  -- One answer only: the selection is the display text, so nothing asks for it.
  answer({ "https://x.example" })

  -- In visual mode: the range comes from the selection, which only exists
  -- while the mapping is running.
  press_visual({ "gg", "0", "9l", "v", "5l", "<F5>" })
  wait_for_line(buf, 1, before)

  eq(child.lines(buf), { "Read the [manual] carefully.", "", "[manual]: https://x.example" })
  eq(child.lua_get([[vim.fn.mode()]]), "n")
end

T["link"]["wraps a linewise selection as whole lines"] = function()
  local before = "Read the manual."
  local buf = child.open_markdown_file({ before })
  eq(child.wait_for_document(buf), true)
  answer({ "https://x.example" })

  press_visual({ "gg", "V", "<F5>" })
  wait_for_line(buf, 1, before)

  eq(child.lines(buf), { "[Read the manual.]", "", "[Read the manual.]: https://x.example" })
end

T["link"]["turns the link under the cursor into a reference"] = function()
  local before = "[Hide dates](https://app.example/t/1)"
  local buf = child.open_markdown_file({ before })
  eq(child.wait_for_document(buf), true)

  child.type_keys("gg", "3l", "<C-c><C-r>")
  wait_for_line(buf, 1, before)

  eq(child.lines(buf), { "[Hide dates]", "", "[Hide dates]: https://app.example/t/1" })
  eq(child.lua_get([==[vim.api.nvim_win_get_cursor(0)]==]), { 1, 1 })
end

T["popup"] = new_set()

---Open the code block at line 2 of a fence and wait for its popup.
---@param lang? string info string, python by default
---@return integer buf the source buffer
local function open_code_popup(lang)
  local buf = child.open_markdown_file({ "```" .. (lang or "python"), "import os", "```" })
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').edit_code_block()]])
  child.lua(
    [==[local source = ...
    vim.wait(5000, function()
      return vim.api.nvim_get_current_buf() ~= source
    end, 20)]==],
    { buf }
  )
  return buf
end

-- A popup that is a `nofile` scratch buffer under a `markdown-org-mode://`
-- name is one Neovim will never start a language server on: its own enable
-- callback returns early on any 'buftype' but the empty one, and a server
-- wants a `file://` URI to find a project root above. So the popup looks like
-- the file it stands for.
T["popup"]["gives a code block a buffer a language server can attach to"] = function()
  local source = open_code_popup()

  eq(child.lua_get([[vim.bo.buftype]]), "")
  eq(child.lua_get([[vim.uri_from_bufnr(0):sub(1, 7)]]), "file://")
  -- The fence says python, so the name has to say `.py`: that suffix is what a
  -- server reads the document's language off.
  eq(child.lua_get([[vim.fn.fnamemodify(vim.api.nvim_buf_get_name(0), ':e')]]), "py")
  -- Beside the document, which is where root detection starts walking up from.
  eq(
    child.lua_get([[vim.fs.dirname(vim.api.nvim_buf_get_name(0))]]),
    child.lua_get([[vim.fs.dirname(vim.api.nvim_buf_get_name(...))]], { source })
  )
end

-- Neovim reads `x.javascript` as javascript quite happily, so a tag that
-- resolves is not thereby a suffix anything else understands. The written-out
-- names have to come off the plugin's own table.
T["popup"]["names a spelled-out language with the suffix a server reads"] = function()
  open_code_popup("javascript")
  eq(child.lua_get([[vim.fn.fnamemodify(vim.api.nvim_buf_get_name(0), ':e')]]), "js")
  eq(child.lua_get([[vim.bo.filetype]]), "javascript")
end

-- A math block is the one region whose language is not an info string: the
-- server says `latex`, and the popup has to land on the `.tex` a tex server
-- reads rather than the `.latex` Neovim resolves happily enough on its own.
T["popup"]["opens a math block as tex and writes it back"] = function()
  local source = child.open_markdown_file({ "$$", "E = mc^2", "$$" })
  eq(child.wait_for_document(source), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').edit_math()]])
  child.lua(
    [==[local source = ...
    vim.wait(5000, function()
      return vim.api.nvim_get_current_buf() ~= source
    end, 20)]==],
    { source }
  )

  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "E = mc^2" })
  eq(child.lua_get([[vim.fn.fnamemodify(vim.api.nvim_buf_get_name(0), ':e')]]), "tex")
  eq(child.lua_get([[vim.bo.filetype]]), "tex")

  child.lua([[vim.api.nvim_buf_set_lines(0, 0, -1, false, { "a^2 + b^2 = c^2" })
    vim.cmd.write()]])
  child.lua(
    [==[local source = ...
    vim.wait(5000, function()
      return vim.api.nvim_buf_get_lines(source, 1, 2, false)[1] == 'a^2 + b^2 = c^2'
    end, 20)]==],
    { source }
  )

  -- The delimiters are outside the region, so a write cannot disturb them.
  eq(child.lines(source), { "$$", "a^2 + b^2 = c^2", "$$" })
end

T["popup"]["never writes that name to the file system"] = function()
  local source = open_code_popup()
  local path = child.lua_get([[vim.api.nvim_buf_get_name(0)]])

  child.lua([[vim.api.nvim_buf_set_lines(0, 0, -1, false, { "import sys" })
    vim.cmd.write()]])
  child.lua(
    [==[local source = ...
    vim.wait(5000, function()
      return vim.api.nvim_buf_get_lines(source, 1, 2, false)[1] == 'import sys'
    end, 20)]==],
    { source }
  )

  -- The write went to the server, which edited the document. Nothing landed on
  -- disk under the name the popup claims.
  eq(child.lines(source), { "```python", "import sys", "```" })
  eq(child.lua_get([[vim.uv.fs_stat(...) == nil]], { path }), true)
end

T["popup"]["stays an isolated scratch buffer when popup_lsp is off"] = function()
  child.setup()
  child.load({ popup_lsp = false })
  open_code_popup()

  eq(child.lua_get([[vim.bo.buftype]]), "acwrite")
  eq(child.lua_get([[vim.api.nvim_buf_get_name(0):match('^markdown%-org%-mode://code/') ~= nil]]), true)
end

-- The popup is a window of its own, which is what makes `<M-e>` in insert mode
-- more than one more line in `keys`: insert has to be left before the popup
-- opens, or the source buffer is left in a mode nothing is typing into, and the
-- cursor and mode have to come back when the popup closes, or the sentence the
-- key was pressed in the middle of cannot be finished.

---Open `lines` as `extension`, put the cursor on `row`, enter insert mode with
---`enter`, and press the region key.
---@param extension string
---@param lines string[]
---@param row integer 1-indexed
---@param enter string keys that enter insert mode, e.g. "A" or "i"
---@return integer source the buffer the key was pressed in
local function press_region_key(extension, lines, row, enter)
  local source = child.open_file(lines, extension)
  eq(child.wait_for_document(source), true)
  child.lua([[local row = ...; vim.api.nvim_win_set_cursor(0, { row, 0 })]], { row })
  if enter ~= "" then
    child.type_keys(enter)
  end
  child.type_keys("<M-e>")
  return source
end

---Poll the child from the parent until `predicate` holds.
---
---Parent side, in separate RPC calls, because `:startinsert` only takes effect
---once the child is back in its main loop. A `vim.wait` inside the child would
---spin until it timed out waiting for a mode its own blocking call is holding
---off.
---@param predicate fun(): boolean
---@param timeout? integer milliseconds, default 5000
---@return boolean
local function wait_for(predicate, timeout)
  local waited = 0
  while waited < (timeout or 5000) do
    if predicate() then
      return true
    end
    vim.uv.sleep(50)
    waited = waited + 50
  end
  return predicate()
end

---@param source integer
---@return boolean opened whether a popup took over the window
local function wait_for_popup(source)
  return child.lua_get(
    [==[(function(source)
      return vim.wait(5000, function()
        return vim.api.nvim_get_current_buf() ~= source
      end, 20)
    end)(...)]==],
    { source }
  )
end

---Abort the popup with its own key and wait to be back in `source`.
---@param source integer
local function close_popup(source)
  child.type_keys("<C-c>")
  eq(
    child.lua_get(
      [==[(function(source)
        return vim.wait(5000, function()
          return vim.api.nvim_get_current_buf() == source
        end, 20)
      end)(...)]==],
      { source }
    ),
    true
  )
  -- The restore is scheduled, so that it lands after the close it follows.
  vim.uv.sleep(200)
end

T["popup"]["is reachable from insert mode, in normal mode itself"] = function()
  local source = press_region_key("md", { "```python", "import os", "```" }, 2, "A")
  eq(wait_for_popup(source), true)

  -- Insert was left on the way in. A popup entered in insert mode would be one
  -- whose first keystroke edits the region instead of moving around it.
  eq(child.lua_get([[vim.fn.mode()]]), "n")
  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "import os" })
end

T["popup"]["gives insert mode back where the cursor was when it closes"] = function()
  local source = press_region_key("md", { "```python", "import os", "```" }, 2, "A")
  eq(wait_for_popup(source), true)
  close_popup(source)

  -- `A` on a nine character line, so column nine: past the last character,
  -- which is where typing carries on from.
  eq(child.lua_get([[vim.fn.mode()]]), "i")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 2, 9 })

  child.type_keys(" # note")
  eq(child.lines(source), { "```python", "import os # note", "```" })
end

T["popup"]["stays in normal mode when the key was pressed there"] = function()
  local source = press_region_key("md", { "```python", "import os", "```" }, 2, "")
  eq(wait_for_popup(source), true)
  close_popup(source)

  eq(child.lua_get([[vim.fn.mode()]]), "n")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 2, 0 })
end

T["popup"]["gives insert mode back when there was no region to edit"] = function()
  -- A plain paragraph under no heading is none of the six regions, so the
  -- server answers with a message and no popup opens. Insert mode was still
  -- left on the way in, and still has to come back.
  local source = press_region_key("md", { "just a sentence" }, 1, "A")
  eq(wait_for(function() return child.lua_get([[vim.fn.mode()]]) == "i" end), true)

  eq(child.lua_get([[vim.api.nvim_get_current_buf()]]), source)
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 1, 15 })
end

-- `<M-e>` is bound by `client.start`, which runs for every filetype in
-- `filetypes`, so nothing about it is specific to `markdown`. These cases hold
-- that: `mdx` and `mdoc` are names only this plugin teaches Neovim, and a
-- filetype whose FileType event never fires is a buffer with no keys at all.
T["filetypes"] = new_set({
  parametrize = { { "md" }, { "mdx" }, { "rmd" }, { "mdoc" } },
})

T["filetypes"]["binds the region key in normal and insert mode"] = function(extension)
  child.open_file({ "# Heading", "", "text" }, extension)

  local bound = child.lua_get([==[(function()
    local found = {}
    for _, mode in ipairs({ 'n', 'i' }) do
      local map = vim.fn.maparg('<M-e>', mode, false, true)
      found[mode] = next(map) ~= nil and map.buffer == 1
    end
    return { filetype = vim.bo.filetype, n = found.n, i = found.i }
  end)()]==])

  eq(bound, { filetype = extension == "md" and "markdown" or extension, n = true, i = true })
end

T["filetypes"]["edits a region from insert mode and comes back"] = function(extension)
  local source = press_region_key(extension, { "```python", "import os", "```" }, 2, "A")
  eq(wait_for_popup(source), true)
  eq(child.lua_get([[vim.api.nvim_buf_get_lines(0, 0, -1, false)]]), { "import os" })
  close_popup(source)

  eq(child.lua_get([[vim.fn.mode()]]), "i")
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 2, 9 })
end

T["execute"] = new_set()

---Run the block at `line` and wait for the server to push the result back.
---@param lines string[]
---@param line integer 1-indexed cursor line
---@return string[] lines the buffer afterwards
local function execute(lines, line)
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua(
    [==[vim.api.nvim_win_set_cursor(0, { ..., 0 })
    require('markdown_org_mode').execute_code_block()]==],
    { line }
  )
  -- Longer than the other waits here: this one spans a real interpreter
  -- starting up, not just a parse.
  child.lua(
    [==[local buf, count = ...
    vim.wait(15000, function()
      return #vim.api.nvim_buf_get_lines(buf, 0, -1, false) > count
    end, 20)]==],
    { buf, #lines }
  )
  return child.lines(buf)
end

T["execute"]["runs a block and writes its output back"] = function()
  eq(execute({ "```python", 'print("hi")', "```" }, 2), {
    "```python id=python-1",
    'print("hi")',
    "```",
    "",
    "```text output-of=python-1",
    "hi",
    "```",
  })
end

T["execute"]["keeps the id the author wrote"] = function()
  eq(execute({ "```js id=greet", 'console.log("Hello, world!");', "```" }, 2), {
    "```js id=greet",
    'console.log("Hello, world!");',
    "```",
    "",
    "```text output-of=greet",
    "Hello, world!",
    "```",
  })
end

T["execute"]["strips the types off a TypeScript block"] = function()
  eq(execute({ "```ts", "const answer: number = 41;", "console.log(answer + 1);", "```" }, 2), {
    "```ts id=ts-1",
    "const answer: number = 41;",
    "console.log(answer + 1);",
    "```",
    "",
    "```text output-of=ts-1",
    "42",
    "```",
  })
end

T["execute"]["replaces the same output block on a re-run"] = function()
  local buf = child.open_markdown_file({
    "```python id=demo",
    'print("first")',
    "```",
    "",
    "```text output-of=demo",
    "stale",
    "```",
  })
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').execute_code_block()]])
  child.lua([[vim.wait(15000, function()
    return vim.api.nvim_buf_get_lines(0, 5, 6, false)[1] ~= 'stale'
  end, 20)]])

  -- Replaced in place, not appended to. The id is what makes that possible.
  eq(child.lines(buf), {
    "```python id=demo",
    'print("first")',
    "```",
    "",
    "```text output-of=demo",
    "first",
    "```",
  })
end

T["execute"]["writes a traceback back when the code fails"] = function()
  local lines = execute({ "```python", "raise ValueError('boom')", "```" }, 2)

  -- A program that ran and failed is a result, not a protocol error: the whole
  -- reason to press the key again is to read the traceback.
  eq(lines[5], "```text output-of=python-1")
  eq(lines[6], "[exit 1]")
  eq(vim.tbl_contains(lines, "ValueError: boom"), true)
end

T["execute"]["does nothing off a code block"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').execute_code_block()]])
  child.lua([[vim.wait(500)]])

  -- Silently. The key means "run this block", and the server decides there is
  -- no block; nothing in lua/ looked at the buffer to find that out.
  eq(child.lines(buf), lines)
end

T["execute"]["does nothing for a language it cannot run"] = function()
  local lines = { "```brainfuck", "+[]", "```" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').execute_code_block()]])
  child.lua([[vim.wait(500)]])

  -- Named a language, so the refusal is worth saying out loud - but it is a
  -- `window/showMessage`, and the document is untouched, id included.
  eq(child.lines(buf), lines)
end

T["table"] = new_set()

T["table"]["lines the pipes up"] = function()
  eq(
    shift({ "| name | qty |", "|-|-|", "| apple | 1 |" }, 1, "format_table"),
    { "| name  | qty |", "| ----- | --- |", "| apple | 1   |" }
  )
end

T["table"]["formats the table the cursor is in, from any of its rows"] = function()
  eq(
    shift({ "prose", "", "| a | bb |", "|-|-|", "| 1 | 2 |" }, 5, "format_table"),
    { "prose", "", "| a   | bb  |", "| --- | --- |", "| 1   | 2   |" }
  )
end

T["table"]["leaves a table that is already formatted completely alone"] = function()
  local lines = { "| a   | b   |", "| --- | --- |", "| 1   | 2   |" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').format_table()]])
  child.lua([[vim.wait(500)]])

  -- Not merely unchanged: untouched. The server sends no edit at all, so there
  -- is no undo entry to step back over and the buffer never becomes modified.
  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

---Run `command` with the cursor at `line`,`col` and return the resulting lines.
---
---Like `shift` above, but the column matters: `table_insert_column` is the one
---command that reads where on the line the cursor is.
---@param lines string[]
---@param line integer 1-indexed cursor line
---@param col integer 0-indexed cursor column
---@param command string a key of `M`, e.g. "table_insert_row"
---@return string[] lines
local function table_edit(lines, line, col, command)
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua(
    [==[local line, col, command = ...
    vim.api.nvim_win_set_cursor(0, { line, col })
    require('markdown_org_mode')[command]()]==],
    { line, col, command }
  )
  child.lua(
    [==[local buf, before = ...
    vim.wait(5000, function()
      return table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), '\n') ~= before
    end, 20)]==],
    { buf, table.concat(lines, "\n") }
  )
  return child.lines(buf)
end

T["table"]["inserts a row below the cursor's, formatted"] = function()
  eq(
    table_edit({ "| a | b |", "| - | - |", "| 1 | 2 |" }, 3, 0, "table_insert_row"),
    { "| a   | b   |", "| --- | --- |", "| 1   | 2   |", "|     |     |" }
  )
end

T["table"]["inserts a column after the cursor's, formatted"] = function()
  -- Column 1 is inside the first cell, so the new column lands between the two.
  eq(
    table_edit({ "| a | b |", "| - | - |", "| 1 | 2 |" }, 1, 1, "table_insert_column"),
    { "| a   |     | b   |", "| --- | --- | --- |", "| 1   |     | 2   |" }
  )
end

T["table"]["inserts a column after the last when the cursor is in it"] = function()
  eq(
    table_edit({ "| a | b |", "| - | - |", "| 1 | 2 |" }, 1, 6, "table_insert_column"),
    { "| a   | b   |     |", "| --- | --- | --- |", "| 1   | 2   |     |" }
  )
end

---Block until the create's reply handler has run.
---
---Insert mode is the last thing it does, and the only signal that says the
---cursor has been placed: the lines change the moment the server's edit lands,
---which is a round trip before the reply that carries the position.
local function wait_for_insert()
  child.lua([[vim.wait(5000, function() return vim.fn.mode() == 'i' end, 20)]])
end

T["table"]["creates a table from the prompt, and lands in its first cell"] = function()
  answer({ "2x1" })
  local buf = child.open_markdown_file({ "prose" })
  eq(child.wait_for_document(buf), true)

  child.lua([[require('markdown_org_mode').table_create()]])
  wait_for_insert()

  eq(child.lines(buf), { "|     |     |", "| --- | --- |", "|     |     |", "", "prose" })
  -- Column 2 and not the end of the line, which `startinsert!` would have given:
  -- the first cell has the rest of the row to its right.
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 1, 2 })
  eq(child.lua_get([[vim.fn.mode()]]), "i")
end

T["table"]["offers org's own size as the prompt's default"] = function()
  child.lua([==[_G.defaults = {}
    vim.ui.input = function(opts, on_confirm)
      table.insert(_G.defaults, opts.default)
      on_confirm(nil)
    end]==])
  local buf = child.open_markdown_file({ "prose" })
  eq(child.wait_for_document(buf), true)

  child.lua([[require('markdown_org_mode').table_create()]])
  child.lua([[vim.wait(2000, function() return #_G.defaults > 0 end, 20)]])

  eq(child.lua_get([[_G.defaults]]), { "3x2" })
end

T["table"]["takes the size from the command's argument instead of prompting"] = function()
  child.lua([[_G.prompted = false
    vim.ui.input = function() _G.prompted = true end]])
  local buf = child.open_markdown_file({ "prose" })
  eq(child.wait_for_document(buf), true)

  -- `nargs = "?"` hands over the whole argument unsplit, so the spaced spelling
  -- arrives as one string rather than two.
  child.lua([[vim.cmd('OrgMdTableCreate 2 0')]])
  wait_for_insert()

  eq(child.lines(buf), { "|     |     |", "| --- | --- |", "", "prose" })
  eq(child.lua_get([[_G.prompted]]), false)
end

T["table"]["leaves a freshly created table alone when insert mode is left"] = function()
  answer({ "2x1" })
  local buf = child.open_markdown_file({ "prose" })
  eq(child.wait_for_document(buf), true)

  child.lua([[require('markdown_org_mode').table_create()]])
  wait_for_insert()

  local lines = child.lines(buf)
  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.type_keys("<Esc>")
  child.lua([[vim.wait(500)]])

  -- The create writes prettier's own layout, so the `InsertLeave` hook finds
  -- nothing to straighten and the create costs one undo entry, not two.
  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

T["table"]["binds the create key in normal and visual mode, and not in insert"] = function()
  local buf = child.open_markdown_file({ "prose" })
  eq(child.wait_for_document(buf), true)

  -- `maparg`, not a scan of `nvim_buf_get_keymap`, for the reason the link case
  -- gives: it resolves the key by what was typed.
  local modes = child.lua_get([==[(function()
    local found = {}
    for _, mode in ipairs({ 'n', 'x', 'i' }) do
      local map = vim.fn.maparg('<C-c>|', mode, false, true)
      found[mode] = next(map) ~= nil and map.buffer == 1
    end
    return { n = found.n, x = found.x, i = found.i }
  end)()]==])

  eq(modes, { n = true, x = true, i = false })
end

---The code action titles offered at `line`, 1-indexed.
---@param line integer
---@return string[] titles
local function action_titles(line)
  return child.lua_get(
    [==[(function(line)
      local params = {
        textDocument = vim.lsp.util.make_text_document_params(0),
        range = {
          start = { line = line - 1, character = 0 },
          ['end'] = { line = line - 1, character = 0 },
        },
        context = { diagnostics = {} },
      }
      local results = vim.lsp.buf_request_sync(0, 'textDocument/codeAction', params, 2000)
      local titles = {}
      for _, response in pairs(results or {}) do
        for _, action in ipairs(response.result or {}) do
          table.insert(titles, action.title)
        end
      end
      return titles
    end)(...)]==],
    { line }
  )
end

T["table"]["offers the three table actions inside a table"] = function()
  local buf = child.open_markdown_file({ "| a | b |", "| - | - |", "| 1 | 2 |" })
  eq(child.wait_for_document(buf), true)

  -- The menu is gated on a parse rather than on computing each action's edits,
  -- so this is the assertion that the cheap check and the commands agree.
  local titles = action_titles(1)
  eq(vim.tbl_contains(titles, "Format table"), true)
  eq(vim.tbl_contains(titles, "Insert table column"), true)
  eq(vim.tbl_contains(titles, "Insert table row"), true)
end

T["table"]["offers no table action off a table"] = function()
  local buf = child.open_markdown_file({ "just prose", "", "more prose" })
  eq(child.wait_for_document(buf), true)

  local titles = action_titles(1)
  eq(vim.tbl_contains(titles, "Format table"), false)
  eq(vim.tbl_contains(titles, "Insert table column"), false)
  eq(vim.tbl_contains(titles, "Insert table row"), false)
end

T["table"]["offers no reformat for a table already laid out"] = function()
  local buf = child.open_markdown_file({ "| a   | b   |", "| --- | --- |", "| 1   | 2   |" })
  eq(child.wait_for_document(buf), true)

  -- The inserts always have something to do; the reformat does not, and is the
  -- one entry still computed rather than assumed.
  local titles = action_titles(1)
  eq(vim.tbl_contains(titles, "Format table"), false)
  eq(vim.tbl_contains(titles, "Insert table column"), true)
  eq(vim.tbl_contains(titles, "Insert table row"), true)
end

T["table"]["formats the table when insert mode is left"] = function()
  local buf = child.open_markdown_file({ "| a | b |", "| - | - |", "| 1 | 2 |" })
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })]])
  child.type_keys("i", "<Esc>")
  child.lua(
    [==[local buf, before = ...
    vim.wait(5000, function()
      return table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), '\n') ~= before
    end, 20)]==],
    { buf, "| a | b |\n| - | - |\n| 1 | 2 |" }
  )

  eq(child.lines(buf), { "| a   | b   |", "| --- | --- |", "| 1   | 2   |" })
end

T["table"]["leaves insert mode off a table without touching the buffer"] = function()
  local lines = { "just prose", "", "more prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })]])
  child.type_keys("i", "<Esc>")
  child.lua([[vim.wait(500)]])

  -- The hook fires on every insert-mode exit, so off a table it must cost nothing:
  -- no edit, and the quiet command means no message.
  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

T["table"]["does not stack the insert-leave hook when the file is reloaded"] = function()
  local buf = child.open_markdown_file({ "| a | b |", "| - | - |", "| 1 | 2 |" })
  eq(child.wait_for_document(buf), true)

  -- `FileType` fires again on `:e`, and the hook is buffer-local, so without
  -- the clear in `client.start` this buffer would carry two of them.
  child.lua([[vim.cmd('edit')]])
  local hooks = child.lua_get([[#vim.api.nvim_get_autocmds({
    event = 'InsertLeave',
    buffer = vim.api.nvim_get_current_buf(),
  })]])

  eq(hooks, 1)
end

T["cells"] = new_set()

local CELL_TABLE = { "| name | qty |", "| ---- | --- |", "| a    | 1   |", "| b    | 2   |" }

---The cursor after `keys` are typed from `line`,`col`, as 1-indexed row and 0-indexed col.
---@return integer[] cursor
local function cell_cursor(lines, line, col, keys)
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { ... })]], { line, col })
  child.type_keys("i", keys, "<Esc>")
  return child.lua_get([[vim.api.nvim_win_get_cursor(0)]])
end

T["cells"]["steps to the next cell"] = function()
  -- From `name`, at column 2, to `qty`, at column 9. `<Esc>` steps one left of
  -- wherever insert mode left the cursor, so the assertion is on 8, not 9.
  eq(cell_cursor(CELL_TABLE, 1, 2, "<Tab>"), { 1, 8 })
end

T["cells"]["steps from the last cell of a row to the first of the next"] = function()
  -- Over the delimiter row, the way org's TAB does: no cursor ever lands on it.
  eq(cell_cursor(CELL_TABLE, 1, 9, "<Tab>"), { 3, 1 })
end

T["cells"]["steps back to the previous cell"] = function()
  eq(cell_cursor(CELL_TABLE, 3, 9, "<S-Tab>"), { 3, 1 })
end

T["cells"]["steps back over the delimiter row into the header"] = function()
  eq(cell_cursor(CELL_TABLE, 3, 2, "<S-Tab>"), { 1, 8 })
end

T["cells"]["grows the table when it steps off the end"] = function()
  local buf = child.open_markdown_file(CELL_TABLE)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 4, 9 })]])
  child.type_keys("i", "<Tab>")

  -- Wait for the cursor, not for the line: the row lands first and the cursor
  -- follows in the command's reply, so waiting on the text would race it.
  child.lua([[vim.wait(5000, function()
    return vim.api.nvim_win_get_cursor(0)[1] == 5
  end, 20)]])
  child.type_keys("<Esc>")

  -- The row is the server's to add, so the cursor only follows once the edit
  -- has landed, which is what the command's reply is awaited for.
  eq(child.lines(buf), {
    "| name | qty |",
    "| ---- | --- |",
    "| a    | 1   |",
    "| b    | 2   |",
    "|      |     |",
  })
  eq(child.lua_get([[vim.api.nvim_win_get_cursor(0)]]), { 5, 1 })
end

-- A table whose last row is entirely empty does not parse as a table at all, and
-- takes the row above it with it. Growing one leaves exactly that, so these are
-- the cases the treesitter-only version of this got wrong.
local EMPTIED = { "| a | b |", "| - | - |", "| 1 | 2 |", "|   |   |" }

T["cells"]["steps through a trailing row that is still empty"] = function()
  eq(cell_cursor(EMPTIED, 4, 2, "<Tab>"), { 4, 5 })
end

T["cells"]["steps back out of a trailing row that is still empty"] = function()
  eq(cell_cursor(EMPTIED, 4, 2, "<S-Tab>"), { 3, 5 })
end

T["cells"]["steps into a trailing row that is still empty"] = function()
  eq(cell_cursor(EMPTIED, 3, 6, "<Tab>"), { 4, 1 })
end

T["cells"]["stays in the table the cursor is in when another follows it"] = function()
  -- The table below starts nearer the cursor than the one it is in starts, so
  -- picking a table by distance rather than by "the last one at or above" put
  -- the cursor in neither.
  local lines = { "| a | b |", "| - | - |", "| 1 | 2 |", "", "| c | d |", "| - | - |", "| 3 | 4 |" }
  eq(cell_cursor(lines, 3, 2, "<Tab>"), { 3, 5 })
end

T["cells"]["does not walk out of the table into a code block below it"] = function()
  local lines = { "| a | b |", "| - | - |", "| 1 | 2 |", "", "```lua", "x | y", "```" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  -- The end of the table is walked down over row-shaped lines, so this asserts
  -- the walk stops: a pipe inside the block below is not a cell of the table.
  child.lua([[vim.keymap.set("i", "<Tab>", function()
    vim.api.nvim_put({ "X" }, "c", false, true)
  end)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 6, 0 })]])
  child.type_keys("i", "<Tab>", "<Esc>")

  eq(child.lines(buf)[6], "Xx | y")
end

T["cells"]["falls through to an existing mapping off a table"] = function()
  local buf = child.open_markdown_file({ "just prose", "" })
  eq(child.wait_for_document(buf), true)

  -- The whole point of the key. A global insert-mode `<Tab>`, of the kind a
  -- completion plugin sets, has to keep working everywhere we do not act.
  child.lua([[vim.keymap.set("i", "<Tab>", function()
    vim.api.nvim_put({ "FELL-THROUGH" }, "c", false, true)
  end)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })]])
  child.type_keys("i", "<Tab>", "<Esc>")

  eq(child.lines(buf)[1], "FELL-THROUGHjust prose")
end

T["cells"]["falls through inside a code block full of pipes"] = function()
  local buf = child.open_markdown_file({ "```lua", "local t = { a | b }", "```" })
  eq(child.wait_for_document(buf), true)

  -- Treesitter rather than a look at the line: a fenced block is not a table
  -- however many pipes it holds, and this is the case a regex would get wrong.
  child.lua([[vim.keymap.set("i", "<Tab>", function()
    vim.api.nvim_put({ "FELL-THROUGH" }, "c", false, true)
  end)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 12 })]])
  child.type_keys("i", "<Tab>", "<Esc>")

  eq(child.lines(buf)[2], "local t = { FELL-THROUGHa | b }")
end

T["cells"]["falls through stepping back off the front of a table"] = function()
  local buf = child.open_markdown_file(CELL_TABLE)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.keymap.set("i", "<S-Tab>", function()
    vim.api.nvim_put({ "X" }, "c", false, true)
  end)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 2 })]])
  child.type_keys("i", "<S-Tab>", "<Esc>")

  -- There is no cell before the first, and nothing to grow, so the key is not
  -- ours and whatever it meant happens instead.
  eq(child.lines(buf)[1], "| Xname | qty |")
end

T["cells"]["does not stack its mapping when the file is reloaded"] = function()
  local buf = child.open_markdown_file(CELL_TABLE)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.cmd('edit')]])

  -- Re-attaching must not capture our own mapping as the thing to fall through
  -- to, or the key would call itself.
  local mapped = child.lua_get([[(function()
    local found = 0
    for _, map in ipairs(vim.api.nvim_buf_get_keymap(0, 'i')) do
      if vim.fn.keytrans(vim.keycode(map.lhs)) == '<Tab>' then found = found + 1 end
    end
    return found
  end)()]])

  eq(mapped, 1)
  eq(cell_cursor(CELL_TABLE, 1, 2, "<Tab>"), { 1, 8 })
end

T["table"]["does nothing off a table"] = function()
  local lines = { "just prose", "" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').format_table()]])
  child.lua([[vim.wait(500)]])

  -- The refusal arrives as a `window/showMessage`, the way a promote at level 1
  -- does. The document is untouched.
  eq(child.lines(buf), lines)
end

T["dwim"] = new_set()

T["dwim"]["lines the table up"] = function()
  eq(
    shift({ "| name | qty |", "|-|-|", "| apple | 1 |" }, 3, "dwim_at_point"),
    { "| name  | qty |", "| ----- | --- |", "| apple | 1   |" }
  )
end

T["dwim"]["flips the marker on the line"] = function()
  eq(
    shift({ "plain first line", "TODO buy milk" }, 2, "dwim_at_point"),
    { "plain first line", "DONE buy milk" }
  )
end

T["dwim"]["runs the block the cursor is in"] = function()
  local buf = child.open_markdown_file({ "```python", 'print("hi")', "```" })
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').dwim_at_point()]])
  -- The interpreter arm, so `execute`'s long wait, not the parse-length one above.
  child.lua(
    [==[local buf = ...
    vim.wait(15000, function()
      return #vim.api.nvim_buf_get_lines(buf, 0, -1, false) > 3
    end, 20)]==],
    { buf }
  )

  eq(child.lines(buf), {
    "```python id=python-1",
    'print("hi")',
    "```",
    "",
    "```text output-of=python-1",
    "hi",
    "```",
  })
end

T["dwim"]["prefers the block to a marker written inside it"] = function()
  local buf = child.open_markdown_file({ "```python", '# TODO print("hi")', "```" })
  eq(child.wait_for_document(buf), true)
  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').dwim_at_point()]])
  child.lua(
    [==[local buf = ...
    vim.wait(15000, function()
      return #vim.api.nvim_buf_get_lines(buf, 0, -1, false) > 3
    end, 20)]==],
    { buf }
  )

  -- The marker arm is a line-local search and would have matched that comment. It is
  -- asked last for exactly this reason: the line ran, it did not become `# DONE`.
  eq(child.lines(buf)[2], '# TODO print("hi")')
end

T["dwim"]["does nothing on a line that is none of the three"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').dwim_at_point()]])
  child.lua([[vim.wait(500)]])

  -- Silently and without an edit: most of a document is prose, and a key that announced
  -- itself there would be pressed once and never again.
  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

T["insert"] = new_set()

---Block until `buf` holds more lines than it started with.
---
---Every insert adds at least one line, and the edit arrives asynchronously
---through `workspace/applyEdit`, so there is nothing to assert until it has.
---@param buf integer
---@param count integer
local function wait_for_new_line(buf, count)
  child.lua(
    [==[local buf, count = ...
    vim.wait(5000, function()
      return #vim.api.nvim_buf_get_lines(buf, 0, -1, false) > count
    end, 20)]==],
    { buf, count }
  )
end

---Block until the cursor has been put in the new item.
---
---A later moment than `wait_for_new_line`, and the two are not
---interchangeable. The server awaits `workspace/applyEdit` before replying, so
---the line is in the buffer one round trip before the reply carrying the
---cursor arrives - waiting on the line count and then asserting the mode is a
---race the buffer wins.
local function wait_for_insert_mode()
  child.lua([[vim.wait(5000, function() return vim.fn.mode() == 'i' end, 20)]])
end

T["insert"]["writes a sibling bullet below the item and everything under it"] = function()
  local lines = { "- alpha", "  - child", "- beta" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_sibling()]])
  wait_for_new_line(buf, #lines)

  eq(child.lines(buf), { "- alpha", "  - child", "- ", "- beta" })
end

T["insert"]["writes a child bullet at the column the existing sublist uses"] = function()
  local lines = { "- alpha", "    - child", "- beta" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_child()]])
  wait_for_new_line(buf, #lines)

  -- Four columns, not two: the document already said what one level is worth.
  eq(child.lines(buf), { "- alpha", "    - child", "    - ", "- beta" })
end

T["insert"]["leaves the cursor at the end of the new item, in insert mode"] = function()
  local lines = { "- alpha" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_sibling()]])
  wait_for_insert_mode()

  eq(child.lua_get([==[vim.api.nvim_win_get_cursor(0)]==]), { 2, 2 })
  eq(child.lua_get([[vim.fn.mode()]]), "i")
end

T["insert"]["numbers a fresh ordered sublist 1, the only number that parses"] = function()
  local lines = { "1. one", "2. two" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').insert_child()]])
  wait_for_new_line(buf, #lines)

  eq(child.lines(buf), { "1. one", "2. two", "   1. " })
end

T["insert"]["counts an ordered sibling on from the item beside it"] = function()
  local lines = { "1. one", "2. two" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 2, 0 })
    require('markdown_org_mode').insert_sibling()]])
  wait_for_new_line(buf, #lines)

  eq(child.lines(buf), { "1. one", "2. two", "3. " })
end

T["insert"]["writes a subheading through the default key"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  -- Through the keymap rather than the function, so the default binding is
  -- exercised too. Terminals differ on shift-enter; `type_keys` does not.
  child.type_keys("gg", "<M-S-CR>")
  wait_for_insert_mode()

  eq(child.lines(buf), { "# Title", "", "prose", "", "## " })
  eq(child.lua_get([[vim.fn.mode()]]), "i")
end

T["insert"]["acts on the section prose belongs to"] = function()
  local lines = { "# Title", "", "prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 3, 0 })
    require('markdown_org_mode').insert_sibling()]])
  wait_for_new_line(buf, #lines)

  eq(child.lines(buf), { "# Title", "", "prose", "", "# " })
end

T["insert"]["writes a level 1 heading where there is no outline at all"] = function()
  local lines = { "just prose" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_child()]])
  wait_for_new_line(buf, #lines)

  -- A bullet is never invented: it would mean nothing where no list is.
  eq(child.lines(buf), { "just prose", "", "# " })
end

T["insert"]["refuses a child of a level 6 heading without editing"] = function()
  local lines = { "###### Deep" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    require('markdown_org_mode').insert_child()]])
  child.lua([[vim.wait(500)]])

  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

T["insert"]["says there is no list when asked for one by name"] = function()
  local lines = { "# Title" }
  local buf = child.open_markdown_file(lines)
  eq(child.wait_for_document(buf), true)

  local tick = child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]])
  child.lua([[vim.api.nvim_win_set_cursor(0, { 1, 0 })
    vim.cmd('OrgMdInsertListChild')]])
  child.lua([[vim.wait(500)]])

  -- The explicit commands insist, for the reason `:OrgMdListDemote` does: no
  -- heading is quietly written instead.
  eq(child.lines(buf), lines)
  eq(child.lua_get([[vim.api.nvim_buf_get_changedtick(0)]]), tick)
end

return T
