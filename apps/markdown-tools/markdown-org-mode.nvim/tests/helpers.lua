-- Shared test helpers.
--
-- Loaded with `dofile('tests/helpers.lua')`, not `require`: tests/ is not on
-- package.path, and dofile re-reads the file so edits take effect immediately.
--
-- Keep this thin. Everything in here is indirection a reader has to resolve.

local Helpers = {}

Helpers.expect = vim.deepcopy(MiniTest.expect)

---Create a child Neovim with a few plugin-specific conveniences attached.
---The child is where the plugin actually runs; the parent only asserts.
Helpers.new_child_neovim = function()
  local child = MiniTest.new_child_neovim()

  ---Restart into a clean child with the plugin on 'runtimepath' but NOT set up.
  ---Leader is set before any keymap exists, so a case that types a
  ---`<leader>`-prefixed key gets the mapping it expects.
  child.setup = function()
    child.restart({ "-u", "scripts/minimal_init.lua" })
    child.lua([[vim.g.mapleader = ' ']])
  end

  ---Call `require('markdown_org_mode').setup(config)` inside the child.
  ---@param config? table
  child.load = function(config)
    child.lua(string.format([[require('markdown_org_mode').setup(%s)]], vim.inspect(config or {})))
  end

  ---Write `lines` to a temp file with `extension`, open it, and return its
  ---buffer number.
  ---
  ---A real file on disk, not a scratch buffer: the plugin keys off the
  ---`FileType` event, and filetype detection is driven by the extension. That
  ---is also why the extension is worth varying - `mdx` and `mdoc` are names
  ---only this plugin teaches Neovim.
  ---@param lines string[]
  ---@param extension string without the leading dot
  ---@return integer bufnr
  child.open_file = function(lines, extension)
    return child.lua_get(
      [==[(function(lines, extension)
        local path = vim.fn.tempname() .. '.' .. extension
        vim.fn.writefile(lines, path)
        vim.cmd.edit(path)
        return vim.api.nvim_get_current_buf()
      end)(...)]==],
      { lines, extension }
    )
  end

  ---`child.open_file` with the extension every case but the filetype ones want.
  ---@param lines string[]
  ---@return integer bufnr
  child.open_markdown_file = function(lines)
    return child.open_file(lines, "md")
  end

  ---Block until the server has published diagnostics for `bufnr`.
  ---
  ---"Attached" is not "ready": the client appears in `get_clients` as soon as
  ---`initialize` is answered, which can be before `didOpen` has been
  ---processed. Diagnostics are the first thing the server says about a
  ---document, so they are the honest signal that it has one.
  ---@param bufnr? integer defaults to the current buffer
  ---@return boolean ready
  ---
  ---The argument is bound to a named parameter before the inner closure uses
  ---it: `...` is not visible inside a nested function, and referencing it
  ---there fails to even compile with "cannot use '...' outside a vararg
  ---function".
  child.wait_for_server = function(bufnr)
    return child.lua_get(
      [==[(function(buf)
        return vim.wait(20000, function()
          return #vim.lsp.get_clients({ bufnr = buf, name = 'markdown-org-mode-lsp' }) > 0
            and #vim.diagnostic.get(buf) > 0
        end, 20)
      end)(...)]==],
      { bufnr or 0 }
    )
  end

  ---Block until the server has a copy of `bufnr`'s document.
  ---
  ---Same job as `wait_for_server`, for buffers with no TODO in them. Those
  ---publish no diagnostics, so there is nothing to poll for; `codeBlock.get`
  ---answers "no open document" until `didOpen` has been processed and
  ---something else afterwards, which is the same signal without needing a
  ---marker in the fixture.
  ---@param bufnr? integer defaults to the current buffer
  ---@return boolean ready
  child.wait_for_document = function(bufnr)
    return child.lua_get(
      [==[(function(buf)
        return vim.wait(20000, function()
          local client = vim.lsp.get_clients({ bufnr = buf, name = 'markdown-org-mode-lsp' })[1]
          if not client then return false end
          local response = client:request_sync('workspace/executeCommand', {
            command = 'markdown.codeBlock.get',
            arguments = { vim.uri_from_bufnr(buf), 0 },
          }, 1000, buf)
          local reply = response and response.result
          return reply ~= nil and not (reply.message or ''):match('^no open document')
        end, 50)
      end)(...)]==],
      { bufnr or 0 }
    )
  end

  ---@param bufnr integer
  ---@return string[]
  child.lines = function(bufnr)
    return child.lua_get([[vim.api.nvim_buf_get_lines(..., 0, -1, false)]], { bufnr })
  end

  return child
end

return Helpers
