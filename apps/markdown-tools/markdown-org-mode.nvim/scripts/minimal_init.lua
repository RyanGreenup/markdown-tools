-- Loaded by the parent test runner (`make test`) *and* by every child Neovim
-- (`child.restart({ '-u', 'scripts/minimal_init.lua' })`).
--
-- Keep it inert: it puts the plugin on 'runtimepath' but never calls
-- `require('markdown_org_mode').setup()`. That way "plugin not set up yet" stays a
-- state the tests can assert about.

-- Make the plugin under test requireable in both parent and child
vim.cmd("set rtp+=.")

-- `#nvim_list_uis() == 0` is true in headless Neovim, which is the only place
-- the test framework itself is needed.
if #vim.api.nvim_list_uis() == 0 then
  -- Children are started with `--clean`, which drops user directories from
  -- 'packpath'. Without this, `vim.pack.add` below fails with
  -- `E919: Directory not found in 'packpath'`.
  vim.opt.packpath:prepend(vim.fn.stdpath("data") .. "/site")

  -- Installs to `stdpath('data')/site/pack/core/opt/`, i.e. outside this repo,
  -- so there is no `deps/` directory to hide from git, .luarc.json or stylua.
  -- `confirm = false` is required: an install prompt would hang headless Neovim.
  vim.pack.add({
    { src = "https://github.com/nvim-mini/mini.test", version = "stable" },
  }, { confirm = false })

  require("mini.test").setup()
end
