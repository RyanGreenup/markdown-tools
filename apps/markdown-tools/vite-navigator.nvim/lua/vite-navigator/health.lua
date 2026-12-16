local M = {}

function M.check()
  vim.health.start("vite-navigator")

  if vim.fn.has("nvim-0.12") == 1 then
    vim.health.ok("Neovim 0.12 or newer")
  else
    vim.health.error("Neovim 0.12 or newer is required")
  end

  local cmd = require("vite-navigator.config").options.cmd
  local shown = table.concat(cmd, " ")
  local ran, result = pcall(require("vite-navigator.cli").version)
  if ran and result.code == 0 then
    vim.health.ok(("`%s` runs (version %s)"):format(shown, vim.trim(result.stdout)))
  else
    vim.health.error(("`%s` does not run"):format(shown), {
      "Build the CLI: pnpm --filter @ryangreenup/vite-navigator-cli build",
      "Or set `cmd` in setup() to a command that runs it",
    })
  end
end

return M
