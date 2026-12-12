---Opens buffers in lantern and keeps each one in step with its page.
local M = {}

local Session = require("lantern.session")

---@class lantern.Options
---@field binary string Name or path of the lantern binary.
---@field open_browser boolean Whether lantern opens the browser itself. Off by default over SSH, where the browser is on another machine.
---@field configuration string|nil Path of a configuration file, instead of the default one.
---@field arguments string[] Further arguments for "lantern open", such as { "--port", "8400" }.
local options = {
  binary = "lantern",
  open_browser = vim.env.SSH_CONNECTION == nil,
  configuration = nil,
  arguments = {},
}

---@type table<integer, lantern.Session>
local sessions = {}

---@param overrides lantern.Options|nil
function M.setup(overrides)
  options = vim.tbl_deep_extend("force", options, overrides or {})
end

---@return lantern.Options
function M.options()
  return options
end

---@param buffer integer|nil
---@return integer
local function resolve(buffer)
  if buffer == nil or buffer == 0 then
    return vim.api.nvim_get_current_buf()
  end
  return buffer
end

---Opens the buffer in lantern. A buffer that is open already gets its page shown again.
---@param buffer integer|nil Defaults to the current buffer.
function M.open(buffer)
  buffer = resolve(buffer)
  local running = sessions[buffer]
  if running then
    running:show()
    return
  end
  if vim.api.nvim_buf_get_name(buffer) == "" then
    vim.notify("lantern: the buffer has no file name yet; write it first", vim.log.levels.ERROR)
    return
  end
  sessions[buffer] = Session.start(buffer, options, function()
    sessions[buffer] = nil
  end)
end

---@param buffer integer|nil Defaults to the current buffer.
function M.stop(buffer)
  local running = sessions[resolve(buffer)]
  if running then
    running:stop()
  end
end

---@param buffer integer|nil Defaults to the current buffer.
function M.toggle(buffer)
  buffer = resolve(buffer)
  if sessions[buffer] then
    M.stop(buffer)
  else
    M.open(buffer)
  end
end

---The address of the buffer's page, or nil while there is none.
---@param buffer integer|nil Defaults to the current buffer.
---@return string|nil
function M.address(buffer)
  local running = sessions[resolve(buffer)]
  return running and running.address or nil
end

return M
