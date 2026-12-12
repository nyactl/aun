---One buffer attached to one "lantern open --editor" process.
---
---The buffer is the shared text. Every change of it is reported to the
---process; changes made in the page come back as patches and are applied
---with nvim_buf_set_lines, so they are part of the buffer's undo history.
---The messages are defined in internal/protocol/protocol.go.

local protocol_version = 1

---@class lantern.Session
---@field buffer integer
---@field address string|nil The page's address, once the process has reported it.
---@field private options lantern.Options
---@field private process vim.SystemObj
---@field private stopped boolean
---@field private applying integer|nil Identifier of the patch being applied right now.
---@field private cursor_from_page boolean
---@field private reported_modified boolean The modified flag as last sent to the server.
---@field private group integer
---@field private previous_autoread boolean|nil
---@field private on_stop fun()
local Session = {}
Session.__index = Session

---@param message string
---@param level integer
local function notify(message, level)
  vim.schedule(function()
    vim.notify("lantern: " .. message, level)
  end)
end

---@param buffer integer
---@param options lantern.Options
---@param on_stop fun() Called once when the session has ended.
---@return lantern.Session
function Session.start(buffer, options, on_stop)
  local self = setmetatable({
    buffer = buffer,
    options = options,
    stopped = false,
    cursor_from_page = false,
    on_stop = on_stop,
  }, Session)

  local command = { options.binary, "open", "--editor" }
  if not options.open_browser then
    table.insert(command, "--no-browser")
  end
  if options.configuration then
    vim.list_extend(command, { "--configuration", options.configuration })
  end
  vim.list_extend(command, options.arguments)
  table.insert(command, vim.api.nvim_buf_get_name(buffer))

  local pending = ""
  local started, process = pcall(vim.system, command, {
    stdin = true,
    text = true,
    stdout = function(_, data)
      if not data then
        return
      end
      pending = pending .. data
      local lines = vim.split(pending, "\n", { plain = true })
      pending = table.remove(lines)
      for _, line in ipairs(lines) do
        vim.schedule(function()
          self:receive(line)
        end)
      end
    end,
  }, function(result)
    vim.schedule(function()
      if not self.stopped and result.code ~= 0 then
        notify(vim.trim(result.stderr or "") .. " (exit status " .. result.code .. ")", vim.log.levels.ERROR)
      end
      self:stop()
    end)
  end)
  if not started then
    notify("starting `" .. options.binary .. "` failed: " .. tostring(process), vim.log.levels.ERROR)
    self.stopped = true
    vim.schedule(on_stop)
    return self
  end
  self.process = process

  self:send({
    type = "attach",
    protocolVersion = protocol_version,
    tick = vim.api.nvim_buf_get_changedtick(buffer),
    lines = vim.api.nvim_buf_get_lines(buffer, 0, -1, false),
    modified = vim.bo[buffer].modified,
  })
  self.reported_modified = vim.bo[buffer].modified
  self:watch()
  return self
end

---@private
---@param message table
function Session:send(message)
  if not self.stopped then
    self.process:write(vim.json.encode(message) .. "\n")
  end
end

---@private
function Session:send_buffer()
  self:send({
    type = "bufferReplaced",
    tick = vim.api.nvim_buf_get_changedtick(self.buffer),
    lines = vim.api.nvim_buf_get_lines(self.buffer, 0, -1, false),
  })
end

---Reports the modified flag once the current change is complete, if it differs
---from what the server knows.
---@private
function Session:report_modified()
  vim.schedule(function()
    if self.stopped or not vim.api.nvim_buf_is_valid(self.buffer) then
      return
    end
    local modified = vim.bo[self.buffer].modified
    if modified ~= self.reported_modified then
      self.reported_modified = modified
      self:send({ type = "bufferState", modified = modified })
    end
  end)
end

---Reports buffer changes, cursor movement, scrolling and the modified flag.
---@private
function Session:watch()
  local buffer = self.buffer
  vim.api.nvim_buf_attach(buffer, false, {
    on_lines = function(_, _, tick, first, last, new_last)
      if self.stopped then
        return true
      end
      self:send({
        type = "bufferChanged",
        tick = tick,
        hunk = {
          startLine = first,
          endLine = last,
          lines = vim.api.nvim_buf_get_lines(buffer, first, new_last, false),
        },
        lineCount = vim.api.nvim_buf_line_count(buffer),
        patchIdentifier = self.applying or 0,
      })
      self:report_modified()
    end,
    on_reload = function()
      self:send_buffer()
    end,
    on_detach = function()
      self:stop()
    end,
  })

  -- A clean buffer follows the file when lantern reports a change on disk.
  self.previous_autoread = vim.bo[buffer].autoread
  vim.bo[buffer].autoread = true

  self.group = vim.api.nvim_create_augroup("lantern_buffer_" .. buffer, { clear = true })
  local function on(events, callback, pattern)
    vim.api.nvim_create_autocmd(events, {
      group = self.group,
      buffer = pattern == nil and buffer or nil,
      pattern = pattern,
      callback = callback,
    })
  end
  on({ "CursorMoved", "CursorMovedI" }, function()
    if self.cursor_from_page then
      self.cursor_from_page = false
      return
    end
    local row, byte_column = unpack(vim.api.nvim_win_get_cursor(0))
    local line = vim.api.nvim_buf_get_lines(buffer, row - 1, row, false)[1] or ""
    self:send({
      type = "cursor",
      line = row - 1,
      column = vim.str_utfindex(line, "utf-16", math.min(byte_column, #line), false),
    })
  end)
  on("WinScrolled", function()
    local window = vim.api.nvim_get_current_win()
    if vim.api.nvim_win_get_buf(window) == buffer then
      self:send({ type = "viewport", topLine = vim.fn.line("w0", window) - 1 })
    end
  end, "*")
  on("BufWritePost", function()
    self:report_modified()
  end)
  on("VimLeavePre", function()
    self:stop()
  end, "*")
end

---@private
---@param line string
function Session:receive(line)
  if self.stopped or line == "" then
    return
  end
  local decoded, message = pcall(vim.json.decode, line)
  if not decoded or type(message) ~= "table" then
    notify("unreadable message from the lantern process", vim.log.levels.WARN)
    return
  end
  local handler = self["on_" .. tostring(message.type)]
  if handler then
    handler(self, message)
  end
end

---@private
function Session:on_ready(message)
  if message.protocolVersion ~= protocol_version then
    notify(
      ("the plugin speaks protocol version %d, the binary %d; update the older one"):format(
        protocol_version,
        message.protocolVersion
      ),
      vim.log.levels.ERROR
    )
    self:stop()
    return
  end
  self.address = message.address
  if not self.options.open_browser then
    notify("open " .. message.address, vim.log.levels.INFO)
  end
end

---Applies a change made in the page, unless the buffer changed since the
---server computed it; then the server merges again.
---@private
function Session:on_applyPatch(message)
  local buffer = self.buffer
  local tick = vim.api.nvim_buf_get_changedtick(buffer)
  if tick ~= message.expectedTick or not vim.bo[buffer].modifiable then
    self:send({ type = "patchRejected", patchIdentifier = message.patchIdentifier, tick = tick })
    return
  end
  self.applying = message.patchIdentifier
  -- From the last hunk to the first, so earlier line numbers stay valid.
  for index = #message.hunks, 1, -1 do
    local hunk = message.hunks[index]
    vim.api.nvim_buf_set_lines(buffer, hunk.startLine, hunk.endLine, true, hunk.lines)
  end
  self.applying = nil
  self:send({ type = "patchApplied", patchIdentifier = message.patchIdentifier })
end

---@private
---@param command string
function Session:in_buffer(command)
  local succeeded, problem = pcall(vim.api.nvim_buf_call, self.buffer, function()
    vim.cmd(command)
  end)
  if not succeeded then
    notify(tostring(problem), vim.log.levels.ERROR)
  end
end

---@private
function Session:on_undo()
  self:in_buffer("silent! undo")
end

---@private
function Session:on_redo()
  self:in_buffer("silent! redo")
end

---@private
function Session:on_save()
  if vim.bo[self.buffer].modified then
    self:in_buffer("silent write")
  end
end

---@private
function Session:on_checkTime()
  self:in_buffer("silent! checktime " .. self.buffer)
end

---@private
function Session:on_requestBuffer()
  self:send_buffer()
end

---Moves the cursor of every window that shows the buffer.
---@private
function Session:on_cursor(message)
  local row = math.min(message.line + 1, vim.api.nvim_buf_line_count(self.buffer))
  local line = vim.api.nvim_buf_get_lines(self.buffer, row - 1, row, false)[1] or ""
  local reachable, byte_column = pcall(vim.str_byteindex, line, "utf-16", message.column, false)
  for _, window in ipairs(vim.fn.win_findbuf(self.buffer)) do
    self.cursor_from_page = window == vim.api.nvim_get_current_win()
    vim.api.nvim_win_set_cursor(window, { row, reachable and byte_column or #line })
  end
end

---Shows the page again, for when its tab was closed.
function Session:show()
  if not self.address then
    return
  end
  if self.options.open_browser then
    vim.ui.open(self.address)
  else
    notify("open " .. self.address, vim.log.levels.INFO)
  end
end

---Ends the session: the process exits when its input closes.
function Session:stop()
  if self.stopped then
    return
  end
  self.stopped = true
  if self.process then
    pcall(self.process.write, self.process, nil)
    local process = self.process
    vim.defer_fn(function()
      if not process:is_closing() then
        process:kill("sigterm")
      end
    end, 1000)
  end
  if self.group then
    pcall(vim.api.nvim_del_augroup_by_id, self.group)
  end
  if vim.api.nvim_buf_is_valid(self.buffer) and self.previous_autoread ~= nil then
    vim.bo[self.buffer].autoread = self.previous_autoread
  end
  self.on_stop()
end

return Session
