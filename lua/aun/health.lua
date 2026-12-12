local M = {}

function M.check()
  vim.health.start("aun")
  if vim.fn.has("nvim-0.11") == 0 then
    vim.health.error("Neovim 0.11 or newer is needed")
  else
    vim.health.ok("Neovim is new enough")
  end
  local binary = require("aun").options().binary
  if vim.fn.executable(binary) == 0 then
    vim.health.error("the aun binary `" .. binary .. "` is not executable", {
      "Build it with `make build` and put bin/aun on the PATH,",
      "or pass its path to require('aun').setup({ binary = ... }).",
    })
    return
  end
  local result = vim.system({ binary, "version" }, { text = true }):wait()
  if result.code == 0 then
    vim.health.ok("aun " .. vim.trim(result.stdout))
  else
    vim.health.error("`aun version` failed: " .. vim.trim(result.stderr or ""))
  end
end

return M
