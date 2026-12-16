vim.cmd("set runtimepath+=.")

if #vim.api.nvim_list_uis() == 0 then
  vim.opt.packpath:prepend(vim.fn.stdpath("data") .. "/site")
  vim.pack.add({
    { src = "https://github.com/nvim-mini/mini.test", version = "stable" },
  }, { confirm = false })
  require("mini.test").setup()
end
