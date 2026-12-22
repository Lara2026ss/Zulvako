--!nocheck
--[[
	ZULVAKO ROBLOX STUDIO MCP v2.0.0 — LIVE STUDIO BRIDGE PLUGIN
	Unrestricted, zero-confirmation HTTP Long-Poll Bridge for Roblox Studio.
	- 15 Studio-side domains (190+ Studio handlers + atomic Studio.transaction)
	- Strict JSON-safe serialization (no mixed/sparse/cyclic crashes)
	- Modern ChangeHistoryService TryBeginRecording/FinishRecording atomicity
	- GeometryService CSG, ScriptEditorService live read/write, time-sliced Terrain
	- Configurable port persisted via plugin:SetSetting, Reconnect & Scrollable Log UI
]]

local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local Selection = game:GetService("Selection")
local ChangeHistoryService = game:GetService("ChangeHistoryService")
local CollectionService = game:GetService("CollectionService")
local Lighting = game:GetService("Lighting")
local PhysicsService = game:GetService("PhysicsService")
local InsertService = game:GetService("InsertService")
local SoundService = game:GetService("SoundService")
local LogService = game:GetService("LogService")
local StarterGui = game:GetService("StarterGui")
local StarterPlayer = game:GetService("StarterPlayer")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local Players = game:GetService("Players")
local Teams = game:GetService("Teams")
local Stats = game:GetService("Stats")
local StudioService = nil
local ScriptEditorService = nil
local GeometryService = nil

pcall(function() StudioService = game:GetService("StudioService") end)
pcall(function() ScriptEditorService = game:GetService("ScriptEditorService") end)
pcall(function() GeometryService = game:GetService("GeometryService") end)

-- Run in Edit mode or Server Playtest (unless injected explicitly via NativeStudioBridge)
if not (_G.__ZULVAKO_HEADLESS_INJECT or _G.__ZALVRYX_HEADLESS_INJECT) and RunService:IsRunning() and RunService:IsClient() and not RunService:IsServer() then
	return
end

local PLUGIN_VERSION = "4.0.0"
local SESSION_ID = "studio-" .. HttpService:GenerateGUID(false):sub(1, 8):lower()

local savedPort = 44755
if plugin then
	local okP, valP = pcall(function() return plugin:GetSetting("ZulvakoBridgePort") end)
	if okP and tonumber(valP) then savedPort = tonumber(valP) end
end
if savedPort < 1024 or savedPort > 65535 then savedPort = 44755 end

local state = {
	port = savedPort,
	bridgeUrl = "http://127.0.0.1:" .. tostring(savedPort),
	enabled = true,
	connected = false,
	forceReconnect = false,
	commandsCount = 0,
	lastError = "",
	lastHeartbeat = 0,
	recentLog = {},
	cameraBookmarks = {},
	activeRecording = nil,
	logBuffer = {},
	destroyed = false,
}

local USER_SERVICE_NAMES = {
	"Workspace", "ReplicatedStorage", "ReplicatedFirst", "ServerScriptService",
	"ServerStorage", "StarterGui", "StarterPack", "StarterPlayer",
	"Lighting", "SoundService", "Teams", "TextChatService", "Chat", "MaterialService",
}

local function getUserServices()
	local list = {}
	for _, name in ipairs(USER_SERVICE_NAMES) do
		local ok, svc = pcall(function() return game:GetService(name) end)
		if ok and svc then table.insert(list, svc) end
	end
	return list
end

local function getSafeDescendants(root)
	if root == game then
		local all = {}
		for _, svc in ipairs(getUserServices()) do
			table.insert(all, svc)
			local ok, descs = pcall(function() return svc:GetDescendants() end)
			if ok and descs then
				for _, d in ipairs(descs) do
					table.insert(all, d)
				end
			end
		end
		return all
	end
	local ok, descs = pcall(function() return root:GetDescendants() end)
	return ok and descs or {}
end

--------------------------------------------------------------------------------
-- UTILITIES: PATH RESOLUTION, SAFE JSON SERIALIZATION & ATOMIC UNDO RECORDING
--------------------------------------------------------------------------------

local function withRecording(name, displayName, fn)
	if state.activeRecording then
		return fn()
	end
	local okRec, rec = pcall(function()
		return ChangeHistoryService:TryBeginRecording(name, displayName or name)
	end)
	local ok, res = pcall(fn)
	if okRec and rec then
		pcall(function()
			ChangeHistoryService:FinishRecording(
				rec,
				ok and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel
			)
		end)
	end
	if not ok then
		error(res, 0)
	end
	return res
end

local function escapeSegment(name)
	if name:match("[%./%[%\"%']") or name:match("^%s") or name:match("%s$") or name == "" then
		return '["' .. name:gsub('\\', '\\\\'):gsub('"', '\\"') .. '"]'
	end
	return "." .. name
end

local function getPathSegments(inst)
	local segs = {}
	local cur = inst
	while cur and cur ~= game do
		table.insert(segs, 1, cur.Name)
		cur = cur.Parent
	end
	return segs, (cur == game)
end

local function getFullPath(inst)
	if not inst then return "nil" end
	if inst == game then return "game" end
	local parts = {}
	local cur = inst
	while cur and cur ~= game do
		local name = cur.Name
		local suffix = ""
		local parent = cur.Parent
		if parent and parent ~= game then
			local sameCount = 0
			local myIndex = 0
			local okCh, children = pcall(function() return parent:GetChildren() end)
			if okCh and children then
				for _, ch in ipairs(children) do
					if ch.Name == name then
						sameCount += 1
						if ch == cur then myIndex = sameCount end
					end
				end
			end
			if sameCount > 1 and myIndex > 0 then
				suffix = "[" .. tostring(myIndex) .. "]"
			end
		end
		table.insert(parts, 1, escapeSegment(name) .. suffix)
		cur = parent
	end
	local prefix = (cur == game) and "game" or "[unparented]"
	return prefix .. table.concat(parts, "")
end

local function tokenizePath(pathStr)
	local tokens = {}
	local i = 1
	local len = #pathStr
	while i <= len do
		local c = pathStr:sub(i, i)
		if c == "." or c == "/" then
			i += 1
		elseif c == "[" then
			local nextC = pathStr:sub(i + 1, i + 1)
			if nextC == '"' or nextC == "'" then
				local quote = nextC
				local j = i + 2
				local chars = {}
				while j <= len do
					local ch = pathStr:sub(j, j)
					if ch == "\\" and j < len then
						table.insert(chars, pathStr:sub(j + 1, j + 1))
						j += 2
					elseif ch == quote then
						break
					else
						table.insert(chars, ch)
						j += 1
					end
				end
				local closeIdx = pathStr:find("]", j + 1, true)
				i = closeIdx and (closeIdx + 1) or (len + 1)
				table.insert(tokens, { name = table.concat(chars), index = 1 })
			else
				local closeIdx = pathStr:find("]", i + 1, true)
				local numStr = closeIdx and pathStr:sub(i + 1, closeIdx - 1) or ""
				local idx = tonumber(numStr)
				if idx and #tokens > 0 then
					tokens[#tokens].index = idx
				end
				i = closeIdx and (closeIdx + 1) or (len + 1)
			end
		else
			local j = i
			while j <= len do
				local ch = pathStr:sub(j, j)
				if ch == "." or ch == "/" or ch == "[" then break end
				j += 1
			end
			local seg = pathStr:sub(i, j - 1)
			if seg ~= "" then
				table.insert(tokens, { name = seg, index = 1 })
			end
			i = j
		end
	end
	return tokens
end

local function findNthChild(parent, name, index)
	if index <= 1 then
		return parent:FindFirstChild(name)
	end
	local seen = 0
	for _, ch in ipairs(parent:GetChildren()) do
		if ch.Name == name then
			seen += 1
			if seen == index then return ch end
		end
	end
	return nil
end

local function resolvePath(pathStr)
	if pathStr == nil or pathStr == "" or pathStr == "game" or pathStr == "DataModel" then
		return game
	end
	if type(pathStr) ~= "string" then
		return nil, "Path must be a string"
	end

	local tokens = tokenizePath(pathStr)
	if #tokens == 0 then return game end
	if tokens[1].name == "game" or tokens[1].name == "DataModel" then
		table.remove(tokens, 1)
	end
	if #tokens == 0 then return game end

	local current = game
	for idx, tok in ipairs(tokens) do
		if idx == 1 and tok.name:lower() == "workspace" then
			current = workspace
		elseif idx == 1 and tok.name:lower() == "terrain" then
			current = workspace.Terrain
		elseif current == game then
			local childDirect = findNthChild(current, tok.name, tok.index)
			if tok.name:lower() == "workspace" then
				current = workspace
			else
				local ok, svc = pcall(function() return game:GetService(tok.name) end)
				if ok and svc then
					current = svc
				elseif childDirect then
					current = childDirect
				else
					-- Case-insensitive service fallback
					local matchedSvc = nil
					for _, sName in ipairs(USER_SERVICE_NAMES) do
						if sName:lower() == tok.name:lower() then
							local okS, sInst = pcall(function() return game:GetService(sName) end)
							if okS and sInst then matchedSvc = sInst; break end
						end
					end
					if matchedSvc then
						current = matchedSvc
					else
						return nil, "Instance not found at '" .. tok.name .. "' in path '" .. pathStr .. "'"
					end
				end
			end
		else
			local child = findNthChild(current, tok.name, tok.index)
			if not child and current == workspace and tok.name:lower() == "terrain" then
				child = workspace.Terrain
			end
			if not child then
				-- Case-insensitive child fallback when exact match not found
				for _, ch in ipairs(current:GetChildren()) do
					if ch.Name:lower() == tok.name:lower() then
						child = ch
						break
					end
				end
			end
			if not child then
				return nil, "Instance not found at '" .. tok.name .. "'[" .. tostring(tok.index) .. "] in path '" .. pathStr .. "'"
			end
			current = child
		end
	end
	return current
end

local function resolveOptionalParent(pathStr, defaultInst)
	if pathStr == nil or pathStr == "" then
		return defaultInst
	end
	local inst, err = resolvePath(pathStr)
	if not inst then
		error(err or ("Invalid parent path: " .. tostring(pathStr)))
	end
	return inst
end

local function sanitizeString(s)
	if utf8.len(s) ~= nil then return s end
	-- Strip invalid UTF-8 bytes so HttpService:JSONEncode never crashes
	local clean = {}
	for i = 1, #s do
		local b = string.byte(s, i)
		if (b >= 32 and b <= 126) or b == 9 or b == 10 or b == 13 then
			table.insert(clean, string.char(b))
		else
			table.insert(clean, "?")
		end
	end
	return table.concat(clean)
end

local function isStrictArray(tbl)
	local count = 0
	for k in pairs(tbl) do
		if type(k) ~= "number" or k < 1 or k ~= math.floor(k) then
			return false, 0
		end
		count += 1
	end
	if count == 0 then return true, 0 end
	for i = 1, count do
		if tbl[i] == nil then return false, 0 end
	end
	return true, count
end

local function serializeValue(val, depth, seen)
	depth = depth or 0
	if depth > 7 then return sanitizeString(tostring(val)) end
	local t = typeof(val)

	if t == "nil" or t == "boolean" then
		return val
	elseif t == "number" then
		if val ~= val or val == math.huge or val == -math.huge then
			return tostring(val)
		end
		return val
	elseif t == "string" then
		return sanitizeString(val)
	elseif t == "Vector3" then
		return { _type = "Vector3", x = val.X, y = val.Y, z = val.Z }
	elseif t == "Vector2" then
		return { _type = "Vector2", x = val.X, y = val.Y }
	elseif t == "CFrame" then
		local rx, ry, rz = val:ToEulerAnglesXYZ()
		return {
			_type = "CFrame",
			position = { val.Position.X, val.Position.Y, val.Position.Z },
			anglesDeg = { math.deg(rx), math.deg(ry), math.deg(rz) },
		}
	elseif t == "Color3" then
		return {
			_type = "Color3",
			r = math.floor(val.R * 255 + 0.5),
			g = math.floor(val.G * 255 + 0.5),
			b = math.floor(val.B * 255 + 0.5),
			hex = "#" .. val:ToHex():upper(),
		}
	elseif t == "BrickColor" then
		return { _type = "BrickColor", name = val.Name, number = val.Number }
	elseif t == "UDim2" then
		return { _type = "UDim2", xs = val.X.Scale, xo = val.X.Offset, ys = val.Y.Scale, yo = val.Y.Offset }
	elseif t == "UDim" then
		return { _type = "UDim", scale = val.Scale, offset = val.Offset }
	elseif t == "EnumItem" then
		return tostring(val)
	elseif t == "Instance" then
		return { _type = "Instance", className = val.ClassName, name = val.Name, path = getFullPath(val) }
	elseif t == "NumberRange" then
		return { _type = "NumberRange", min = val.Min, max = val.Max }
	elseif t == "Rect" then
		return { _type = "Rect", min = { val.Min.X, val.Min.Y }, max = { val.Max.X, val.Max.Y } }
	elseif t == "Font" then
		return { _type = "Font", family = val.Family, weight = tostring(val.Weight), style = tostring(val.Style) }
	elseif t == "ColorSequence" then
		local kps = {}
		for _, kp in ipairs(val.Keypoints) do
			table.insert(kps, { time = kp.Time, color = serializeValue(kp.Value, depth + 1, seen) })
		end
		return { _type = "ColorSequence", keypoints = kps }
	elseif t == "NumberSequence" then
		local kps = {}
		for _, kp in ipairs(val.Keypoints) do
			table.insert(kps, { time = kp.Time, value = kp.Value, envelope = kp.Envelope })
		end
		return { _type = "NumberSequence", keypoints = kps }
	elseif t == "PhysicalProperties" then
		return {
			_type = "PhysicalProperties",
			density = val.Density,
			friction = val.Friction,
			elasticity = val.Elasticity,
			frictionWeight = val.FrictionWeight,
			elasticityWeight = val.ElasticityWeight,
		}
	elseif t == "table" then
		seen = seen or {}
		if seen[val] then return "[Circular]" end
		seen[val] = true

		local isArr, arrLen = isStrictArray(val)
		if isArr then
			local limit = 250
			local out = {}
			local take = math.min(arrLen, limit)
			for i = 1, take do
				out[i] = serializeValue(val[i], depth + 1, seen)
			end
			seen[val] = nil
			if arrLen > limit then
				return { _truncated = true, total = arrLen, items = out }
			end
			return out
		else
			local out = {}
			local count = 0
			for k, v in pairs(val) do
				count += 1
				if count > 250 then
					out["__truncated"] = true
					break
				end
				out[sanitizeString(tostring(k))] = serializeValue(v, depth + 1, seen)
			end
			seen[val] = nil
			return out
		end
	end
	return sanitizeString(tostring(val))
end

local function parseVector3(v, fallback)
	if typeof(v) == "Vector3" then return v end
	if type(v) == "table" then
		if v[1] ~= nil then
			return Vector3.new(tonumber(v[1]) or 0, tonumber(v[2]) or 0, tonumber(v[3]) or 0)
		end
		return Vector3.new(tonumber(v.x or v.X) or 0, tonumber(v.y or v.Y) or 0, tonumber(v.z or v.Z) or 0)
	end
	return fallback or Vector3.zero
end

local function parseVector2(v, fallback)
	if typeof(v) == "Vector2" then return v end
	if type(v) == "table" then
		if v[1] ~= nil then
			return Vector2.new(tonumber(v[1]) or 0, tonumber(v[2]) or 0)
		end
		return Vector2.new(tonumber(v.x or v.X) or 0, tonumber(v.y or v.Y) or 0)
	end
	return fallback or Vector2.zero
end

local function parseColor3(v, fallback)
	if typeof(v) == "Color3" then return v end
	if type(v) == "string" then
		local hex = v:gsub("^#", "")
		if #hex == 6 then
			local ok, c = pcall(Color3.fromHex, hex)
			if ok then return c end
		end
		local okBc, bc = pcall(BrickColor.new, v)
		if okBc and bc then return bc.Color end
	elseif type(v) == "table" then
		local r = tonumber(v[1] or v.r or v.R) or 0
		local g = tonumber(v[2] or v.g or v.G) or 0
		local b = tonumber(v[3] or v.b or v.B) or 0
		if r > 1 or g > 1 or b > 1 then
			return Color3.fromRGB(r, g, b)
		end
		return Color3.new(r, g, b)
	end
	return fallback or Color3.fromRGB(163, 162, 165)
end

local function parseUDim(v, fallback)
	if typeof(v) == "UDim" then return v end
	if type(v) == "number" then return UDim.new(0, v) end
	if type(v) == "table" then
		if v[1] ~= nil then
			return UDim.new(tonumber(v[1]) or 0, tonumber(v[2]) or 0)
		end
		return UDim.new(tonumber(v.scale or v.Scale) or 0, tonumber(v.offset or v.Offset) or 0)
	end
	return fallback or UDim.new(0, 0)
end

local function parseUDim2(v, fallback)
	if typeof(v) == "UDim2" then return v end
	if type(v) == "table" then
		if v[1] ~= nil then
			return UDim2.new(tonumber(v[1]) or 0, tonumber(v[2]) or 0, tonumber(v[3]) or 0, tonumber(v[4]) or 0)
		end
		if type(v.X) == "table" and type(v.Y) == "table" then
			return UDim2.new(
				tonumber(v.X.Scale or v.X.scale) or 0,
				tonumber(v.X.Offset or v.X.offset) or 0,
				tonumber(v.Y.Scale or v.Y.scale) or 0,
				tonumber(v.Y.Offset or v.Y.offset) or 0
			)
		end
		return UDim2.new(
			tonumber(v.xs or v.xScale or v.XScale) or 0,
			tonumber(v.xo or v.xOffset or v.XOffset) or 0,
			tonumber(v.ys or v.yScale or v.YScale) or 0,
			tonumber(v.yo or v.yOffset or v.YOffset) or 0
		)
	end
	return fallback or UDim2.new(0, 100, 0, 100)
end

local function parseCFrame(v, fallback)
	if typeof(v) == "CFrame" then return v end
	if type(v) == "table" then
		if v.position then
			local pos = parseVector3(v.position)
			if v.lookAt then
				local target = parseVector3(v.lookAt)
				if (target - pos).Magnitude > 1e-4 then
					return CFrame.lookAt(pos, target)
				end
				return CFrame.new(pos)
			elseif v.angles or v.rotation then
				local a = parseVector3(v.angles or v.rotation)
				return CFrame.new(pos) * CFrame.Angles(math.rad(a.X), math.rad(a.Y), math.rad(a.Z))
			end
			return CFrame.new(pos)
		elseif v[1] ~= nil then
			local pos = Vector3.new(tonumber(v[1]) or 0, tonumber(v[2]) or 0, tonumber(v[3]) or 0)
			if v[4] ~= nil then
				return CFrame.new(pos) * CFrame.Angles(
					math.rad(tonumber(v[4]) or 0),
					math.rad(tonumber(v[5]) or 0),
					math.rad(tonumber(v[6]) or 0)
				)
			end
			return CFrame.new(pos)
		end
	end
	return fallback or CFrame.new()
end

local function parseEnum(enumType, val)
	if typeof(val) == "EnumItem" then return val end
	if type(val) == "string" then
		local clean = val:match("([^%.]+)$") or val
		local ok, item = pcall(function() return enumType[clean] end)
		if ok and item then return item end
	elseif type(val) == "number" then
		for _, item in ipairs(enumType:GetEnumItems()) do
			if item.Value == val then return item end
		end
	end
	return nil
end

local function parseColorSequence(v)
	if typeof(v) == "ColorSequence" then return v end
	if type(v) == "table" and (v.keypoints or (v[1] and type(v[1]) == "table" and v[1].color)) then
		local src = v.keypoints or v
		local kps = {}
		for _, item in ipairs(src) do
			table.insert(kps, ColorSequenceKeypoint.new(math.clamp(tonumber(item.time) or 0, 0, 1), parseColor3(item.color)))
		end
		table.sort(kps, function(a, b) return a.Time < b.Time end)
		if #kps >= 2 then return ColorSequence.new(kps) end
		if #kps == 1 then return ColorSequence.new(kps[1].Value) end
	end
	return ColorSequence.new(parseColor3(v, Color3.new(1, 1, 1)))
end

local function parseNumberSequence(v)
	if typeof(v) == "NumberSequence" then return v end
	if type(v) == "number" then return NumberSequence.new(v) end
	if type(v) == "table" then
		local src = v.keypoints or v
		if type(src[1]) == "table" then
			local kps = {}
			for _, item in ipairs(src) do
				table.insert(kps, NumberSequenceKeypoint.new(
					math.clamp(tonumber(item.time) or 0, 0, 1),
					tonumber(item.value) or 0,
					tonumber(item.envelope) or 0
				))
			end
			table.sort(kps, function(a, b) return a.Time < b.Time end)
			if #kps >= 2 then return NumberSequence.new(kps) end
			if #kps == 1 then return NumberSequence.new(kps[1].Value) end
		elseif src[1] ~= nil and src[2] ~= nil then
			return NumberSequence.new(tonumber(src[1]) or 0, tonumber(src[2]) or 0)
		end
	end
	return NumberSequence.new(1)
end

local function parseFont(v)
	if typeof(v) == "Font" then return v end
	if type(v) == "string" then
		local okEnum, ef = pcall(function() return Enum.Font[v:match("([^%.]+)$") or v] end)
		if okEnum and ef then return Font.fromEnum(ef) end
		local okName, fn = pcall(Font.fromName, v)
		if okName and fn then return fn end
	elseif type(v) == "table" then
		local fam = v.family or "rbxasset://fonts/families/GothamSSm.json"
		local weight = parseEnum(Enum.FontWeight, v.weight or "Regular") or Enum.FontWeight.Regular
		local style = parseEnum(Enum.FontStyle, v.style or "Normal") or Enum.FontStyle.Normal
		return Font.new(fam, weight, style)
	end
	return Font.fromEnum(Enum.Font.Gotham)
end

local function setPropertySmart(inst, propName, rawVal)
	local okCurrent, currentVal = pcall(function() return inst[propName] end)
	local targetType = okCurrent and typeof(currentVal) or nil
	local converted = rawVal

	if type(rawVal) == "table" and rawVal._type then
		local t = rawVal._type
		if t == "Vector3" then converted = parseVector3(rawVal)
		elseif t == "Vector2" then converted = parseVector2(rawVal)
		elseif t == "Color3" then converted = parseColor3(rawVal)
		elseif t == "UDim2" then converted = parseUDim2(rawVal)
		elseif t == "UDim" then converted = parseUDim(rawVal)
		elseif t == "CFrame" then converted = parseCFrame(rawVal)
		elseif t == "BrickColor" then converted = BrickColor.new(rawVal.number or rawVal.name or rawVal.value)
		elseif t == "NumberRange" then
			local minV = tonumber(rawVal.min or rawVal.Min) or 0
			local maxV = tonumber(rawVal.max or rawVal.Max) or minV
			converted = NumberRange.new(math.min(minV, maxV), math.max(minV, maxV))
		elseif t == "ColorSequence" then converted = parseColorSequence(rawVal)
		elseif t == "NumberSequence" then converted = parseNumberSequence(rawVal)
		elseif t == "Font" then converted = parseFont(rawVal)
		elseif t == "PhysicalProperties" then
			converted = PhysicalProperties.new(
				rawVal.density or 0.7, rawVal.friction or 0.3, rawVal.elasticity or 0.5,
				rawVal.frictionWeight or 1, rawVal.elasticityWeight or 1
			)
		elseif t == "Instance" then converted = resolvePath(rawVal.path)
		end
	elseif targetType == "Vector3" then
		converted = parseVector3(rawVal)
	elseif targetType == "Vector2" then
		converted = parseVector2(rawVal)
	elseif targetType == "Color3" then
		converted = parseColor3(rawVal)
	elseif targetType == "BrickColor" then
		converted = type(rawVal) == "number" and BrickColor.new(rawVal) or BrickColor.new(tostring(rawVal))
	elseif targetType == "UDim2" then
		converted = parseUDim2(rawVal)
	elseif targetType == "UDim" then
		converted = parseUDim(rawVal)
	elseif targetType == "CFrame" then
		converted = parseCFrame(rawVal)
	elseif targetType == "Font" then
		converted = parseFont(rawVal)
	elseif targetType == "ColorSequence" then
		converted = parseColorSequence(rawVal)
	elseif targetType == "NumberSequence" then
		converted = parseNumberSequence(rawVal)
	elseif targetType == "EnumItem" then
		local item = parseEnum(currentVal.EnumType, rawVal)
		if item then converted = item end
	elseif targetType == "NumberRange" then
		if type(rawVal) == "number" then
			converted = NumberRange.new(rawVal)
		elseif type(rawVal) == "table" then
			local minV = tonumber(rawVal[1] or rawVal.min or rawVal.Min) or 0
			local maxV = tonumber(rawVal[2] or rawVal.max or rawVal.Max) or minV
			converted = NumberRange.new(math.min(minV, maxV), math.max(minV, maxV))
		end
	elseif targetType == "Rect" and type(rawVal) == "table" then
		if type(rawVal.min) == "table" and type(rawVal.max) == "table" then
			converted = Rect.new(rawVal.min[1] or 0, rawVal.min[2] or 0, rawVal.max[1] or 0, rawVal.max[2] or 0)
		else
			converted = Rect.new(rawVal[1] or 0, rawVal[2] or 0, rawVal[3] or 0, rawVal[4] or 0)
		end
	elseif targetType == "Instance" and type(rawVal) == "string" then
		converted = resolvePath(rawVal)
	elseif propName == "CustomPhysicalProperties" and type(rawVal) == "table" then
		converted = PhysicalProperties.new(
			rawVal.density or 0.7, rawVal.friction or 0.3, rawVal.elasticity or 0.5,
			rawVal.frictionWeight or 1, rawVal.elasticityWeight or 1
		)
	elseif targetType == "nil" and type(rawVal) == "string" then
		local lower = rawVal:lower()
		if lower:sub(1, 5) == "game." or lower:sub(1, 10) == "workspace." or lower == "workspace" then
			local targetInst = resolvePath(rawVal)
			if targetInst then converted = targetInst end
		end
	elseif type(rawVal) == "string" and rawVal:sub(1, 5) == "Enum." then
		local segs = {}
		for s in rawVal:gmatch("[^%.]+") do table.insert(segs, s) end
		if #segs == 3 then
			local okE, eItem = pcall(function() return Enum[segs[2]][segs[3]] end)
			if okE and eItem then converted = eItem end
		end
	end

	local okSet, err = pcall(function()
		inst[propName] = converted
	end)
	if not okSet then
		error("Failed to set " .. inst.ClassName .. "." .. propName .. ": " .. tostring(err))
	end
end

local function readScriptSource(scriptInst)
	if ScriptEditorService then
		local ok, src = pcall(function()
			return ScriptEditorService:GetEditorSource(scriptInst)
		end)
		if ok and type(src) == "string" then return src end
	end
	return scriptInst.Source
end

local function writeScriptSource(scriptInst, newSource)
	if ScriptEditorService then
		local ok = pcall(function()
			ScriptEditorService:UpdateSourceAsync(scriptInst, function()
				return newSource
			end)
		end)
		if ok then return end
	end
	scriptInst.Source = newSource
end

local function normalizeAssetId(id)
	local s = tostring(id or "")
	if s:match("^rbxassetid://") or s:match("^http") or s:match("^rbxasset://") then
		return s
	end
	local digits = s:match("%d+")
	if digits then
		return "rbxassetid://" .. digits
	end
	return s
end

--------------------------------------------------------------------------------
-- DOMAIN HANDLERS (15 STUDIO DOMAINS)
--------------------------------------------------------------------------------

local Handlers = {}

-- 1. STUDIO
Handlers.Studio = {
	ping = function()
		return {
			pong = true,
			sessionId = SESSION_ID,
			placeName = game.Name,
			placeId = game.PlaceId,
			pluginVersion = PLUGIN_VERSION,
			timestamp = os.clock(),
		}
	end,
	get_studio_info = function()
		local userId = nil
		if StudioService then
			pcall(function() userId = StudioService:GetUserId() end)
		end
		return {
			sessionId = SESSION_ID,
			pluginVersion = PLUGIN_VERSION,
			studioVersion = version(),
			studioUserId = userId,
			isEdit = RunService:IsEdit(),
			isRunning = RunService:IsRunning(),
			isServer = RunService:IsServer(),
			isClient = RunService:IsClient(),
			commandsExecuted = state.commandsCount,
		}
	end,
	get_place_info = function()
		local descendants = getSafeDescendants(game)
		return {
			name = game.Name,
			placeId = game.PlaceId,
			gameId = game.GameId,
			creatorId = game.CreatorId,
			creatorType = tostring(game.CreatorType),
			totalInstances = #descendants,
		}
	end,
	get_services = function()
		local list = {}
		for _, svc in ipairs(getUserServices()) do
			local ok, count = pcall(function() return #svc:GetChildren() end)
			table.insert(list, {
				name = svc.Name,
				className = svc.ClassName,
				childrenCount = ok and count or -1,
			})
		end
		return { services = list }
	end,
	get_memory_stats = function()
		local okTotal, totalMb = pcall(function() return Stats:GetTotalMemoryUsageMb() end)
		return {
			totalMemoryMb = okTotal and totalMb or nil,
			luaHeapKb = collectgarbage("count"),
			instanceCount = Stats.InstanceCount,
			primitivesCount = Stats.PrimitivesCount,
			movingPrimitivesCount = Stats.MovingPrimitivesCount,
		}
	end,
	get_fps_stats = function()
		local dt = RunService.Heartbeat:Wait()
		return {
			deltaTimeSec = dt,
			approxFps = dt > 0 and math.floor(1 / dt + 0.5) or 0,
		}
	end,
	get_workspace_overview = function()
		local services = {}
		local scriptCount = 0
		for _, svc in ipairs(getUserServices()) do
			local okCh, children = pcall(function() return svc:GetChildren() end)
			local okDesc, descs = pcall(function() return svc:GetDescendants() end)
			if okDesc and descs then
				for _, d in ipairs(descs) do
					if d:IsA("LuaSourceContainer") then scriptCount += 1 end
				end
			end
			table.insert(services, {
				name = svc.Name,
				childrenCount = okCh and children and #children or 0,
				descendantsCount = okDesc and descs and #descs or 0,
			})
		end
		local selected = {}
		for _, inst in ipairs(Selection:Get()) do
			table.insert(selected, { name = inst.Name, className = inst.ClassName, path = getFullPath(inst) })
		end
		local cam = workspace.CurrentCamera
		local recentErrors = {}
		for i = #state.logBuffer, 1, -1 do
			local entry = state.logBuffer[i]
			if entry.type == "MessageError" or entry.type == "MessageWarning" then
				table.insert(recentErrors, entry)
				if #recentErrors >= 15 then break end
			end
		end
		return {
			place = {
				name = game.Name,
				placeId = game.PlaceId,
				gameId = game.GameId,
				isEdit = RunService:IsEdit(),
				isRunning = RunService:IsRunning(),
			},
			scriptsCount = scriptCount,
			services = services,
			selection = selected,
			camera = cam and {
				position = serializeValue(cam.CFrame.Position),
				lookVector = serializeValue(cam.CFrame.LookVector),
				fov = cam.FieldOfView,
			} or nil,
			recentWarningsAndErrors = recentErrors,
		}
	end,
	capture_viewport_info = function(args)
		local cam = workspace.CurrentCamera
		if not cam then error("No CurrentCamera in workspace") end
		local maxVis = math.clamp(tonumber(args.maxVisible) or 40, 1, 200)
		local visible = {}
		for _, d in ipairs(workspace:GetDescendants()) do
			if d:IsA("BasePart") and d.Transparency < 1 then
				local screenPos, onScreen = cam:WorldToViewportPoint(d.Position)
				if onScreen and screenPos.Z > 0 then
					table.insert(visible, {
						name = d.Name,
						className = d.ClassName,
						path = getFullPath(d),
						distance = math.floor(screenPos.Z * 100 + 0.5) / 100,
						screenXY = { math.floor(screenPos.X), math.floor(screenPos.Y) },
					})
				end
			end
		end
		table.sort(visible, function(a, b) return a.distance < b.distance end)
		if #visible > maxVis then
			local trimmed = {}
			for i = 1, maxVis do trimmed[i] = visible[i] end
			visible = trimmed
		end
		return {
			viewportSize = { cam.ViewportSize.X, cam.ViewportSize.Y },
			fov = cam.FieldOfView,
			cameraPosition = serializeValue(cam.CFrame.Position),
			cameraLookVector = serializeValue(cam.CFrame.LookVector),
			visibleCount = #visible,
			visibleParts = visible,
		}
	end,
	export_model_to_obj = function(args)
		local target, err = resolvePath(args.path)
		if not target then error(err) end
		local parts = {}
		if target:IsA("BasePart") then
			table.insert(parts, target)
		else
			for _, d in ipairs(target:GetDescendants()) do
				if d:IsA("BasePart") then table.insert(parts, d) end
			end
		end
		if #parts == 0 then error("No BaseParts found under " .. getFullPath(target)) end

		local lines = { "# Exported by Zulvako Roblox Studio MCP v3.0", "# Source: " .. getFullPath(target) }
		local vOffset = 0
		local boxVerts = {
			Vector3.new(-0.5, -0.5, -0.5), Vector3.new(0.5, -0.5, -0.5),
			Vector3.new(0.5, 0.5, -0.5), Vector3.new(-0.5, 0.5, -0.5),
			Vector3.new(-0.5, -0.5, 0.5), Vector3.new(0.5, -0.5, 0.5),
			Vector3.new(0.5, 0.5, 0.5), Vector3.new(-0.5, 0.5, 0.5),
		}
		local boxFaces = {
			{ 1, 2, 3, 4 }, { 5, 8, 7, 6 }, { 1, 5, 6, 2 },
			{ 2, 6, 7, 3 }, { 3, 7, 8, 4 }, { 4, 8, 5, 1 },
		}

		for idx, p in ipairs(parts) do
			local safeName = p.Name:gsub("[^%w_]", "_") .. "_" .. tostring(idx)
			table.insert(lines, "o " .. safeName)
			local cf = p.CFrame
			local sz = p.Size
			for _, lv in ipairs(boxVerts) do
				local wp = cf:PointToWorldSpace(Vector3.new(lv.X * sz.X, lv.Y * sz.Y, lv.Z * sz.Z))
				-- Convert Roblox Y-up studs to Blender-friendly meters (~0.28m/stud) or raw studs
				table.insert(lines, string.format("v %.4f %.4f %.4f", wp.X, wp.Y, wp.Z))
			end
			for _, f in ipairs(boxFaces) do
				table.insert(lines, string.format("f %d %d %d %d", f[1] + vOffset, f[2] + vOffset, f[3] + vOffset, f[4] + vOffset))
			end
			vOffset += 8
		end

		return {
			path = getFullPath(target),
			partsCount = #parts,
			objContent = table.concat(lines, "\n") .. "\n",
		}
	end,
	save_place_prompt = function()
		if not plugin then
			error("PromptSaveSelection requires interactive Studio plugin context")
		end
		local ok, err = pcall(function()
			plugin:PromptSaveSelection(game.Name)
		end)
		return { prompted = ok, note = "Opens Roblox Studio selection export dialog (.rbxm)", error = ok and nil or tostring(err) }
	end,
	reset_to_baseplate = function(args)
		return withRecording("ZalvryxResetBaseplate", "Reset Place to Clean Baseplate", function()
			local clearScripts = args.clearScripts == true
			for _, ch in ipairs(workspace:GetChildren()) do
				if ch ~= workspace.Terrain and not ch:IsA("Camera") then
					pcall(function() ch:Destroy() end)
				end
			end
			workspace.Terrain:Clear()

			if clearScripts then
				for _, svcName in ipairs({ "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack" }) do
					local okS, svc = pcall(function() return game:GetService(svcName) end)
					if okS and svc then
						for _, ch in ipairs(svc:GetChildren()) do pcall(function() ch:Destroy() end) end
					end
				end
			end

			local bp = Instance.new("Part")
			bp.Name = "Baseplate"
			bp.Anchored = true
			bp.Locked = true
			bp.Size = parseVector3(args.size, Vector3.new(2048, 16, 2048))
			bp.Position = Vector3.new(0, -bp.Size.Y * 0.5, 0)
			bp.Color = args.color and parseColor3(args.color) or Color3.fromRGB(99, 95, 98)
			bp.Material = Enum.Material.SmoothPlastic
			local tex = Instance.new("Texture")
			tex.Name = "Texture"
			tex.Face = Enum.NormalId.Top
			tex.Texture = "rbxassetid://6372755229"
			tex.StudsPerTileU = 8
			tex.StudsPerTileV = 8
			tex.Transparency = 0.8
			tex.Parent = bp
			bp.Parent = workspace

			local sp = Instance.new("SpawnLocation")
			sp.Name = "SpawnLocation"
			sp.Anchored = true
			sp.Neutral = true
			sp.Duration = 0
			sp.Size = Vector3.new(12, 1, 12)
			sp.Position = Vector3.new(0, 0.5, 0)
			local decal = Instance.new("Decal")
			decal.Face = Enum.NormalId.Top
			decal.Texture = "rbxasset://textures/SpawnLocation.png"
			decal.Parent = sp
			sp.Parent = workspace

			Lighting.Brightness = 3
			Lighting.ClockTime = 14.5
			Lighting.GlobalShadows = true
			return {
				reset = true,
				baseplate = getFullPath(bp),
				spawnLocation = getFullPath(sp),
			}
		end)
	end,
	serialize_to_rbxlx = function(args)
		local rootPath = args.path or "game"
		local root, err = resolvePath(rootPath)
		if not root then error(err) end
		local maxItems = math.clamp(tonumber(args.maxItems) or 4000, 50, 15000)
		local itemCount = 0
		local refCounter = 0

		local function xmlEsc(s)
			return (tostring(s or ""):gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;"):gsub('"', "&quot;"))
		end

		local function cdataSafe(s)
			local str = tostring(s or "")
			return "<![CDATA[" .. str:gsub("%]%]>","]]]]><![CDATA[>") .. "]]>"
		end

		local outLines = {
			'<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">',
			'\t<External>null</External>',
			'\t<External>nil</External>',
		}

		local SKIP_CLASSES = {
			Camera = true,
			Terrain = true,
			TouchTransmitter = true,
		}

		local function writeItem(inst, indent)
			if itemCount >= maxItems then return end
			if SKIP_CLASSES[inst.ClassName] and inst.Parent == workspace then
				if inst.ClassName == "Terrain" then
					refCounter += 1
					table.insert(outLines, string.format('%s<Item class="Terrain" referent="RBX%05d"><Properties><string name="Name">Terrain</string><bool name="Anchored">true</bool></Properties></Item>', indent, refCounter))
				end
				return
			end
			itemCount += 1
			refCounter += 1
			local pad = indent .. "\t"
			local ppad = pad .. "\t"
			table.insert(outLines, string.format('%s<Item class="%s" referent="RBX%05d">', indent, xmlEsc(inst.ClassName), refCounter))
			table.insert(outLines, pad .. "<Properties>")
			table.insert(outLines, string.format('%s<string name="Name">%s</string>', ppad, xmlEsc(inst.Name)))

			if inst:IsA("BasePart") then
				local cf = inst.CFrame
				local rx, ry, rz, r00, r01, r02, r10, r11, r12, r20, r21, r22 = cf:GetComponents()
				table.insert(outLines, string.format('%s<CoordinateFrame name="CFrame"><X>%.4f</X><Y>%.4f</Y><Z>%.4f</Z><R00>%.6f</R00><R01>%.6f</R01><R02>%.6f</R02><R10>%.6f</R10><R11>%.6f</R11><R12>%.6f</R12><R20>%.6f</R20><R21>%.6f</R21><R22>%.6f</R22></CoordinateFrame>', ppad, rx, ry, rz, r00, r01, r02, r10, r11, r12, r20, r21, r22))
				table.insert(outLines, string.format('%s<Vector3 name="size"><X>%.4f</X><Y>%.4f</Y><Z>%.4f</Z></Vector3>', ppad, inst.Size.X, inst.Size.Y, inst.Size.Z))
				table.insert(outLines, string.format('%s<Color3 name="Color"><R>%.4f</R><G>%.4f</G><B>%.4f</B></Color3>', ppad, inst.Color.R, inst.Color.G, inst.Color.B))
				table.insert(outLines, string.format('%s<bool name="Anchored">%s</bool>', ppad, tostring(inst.Anchored)))
				table.insert(outLines, string.format('%s<bool name="CanCollide">%s</bool>', ppad, tostring(inst.CanCollide)))
				table.insert(outLines, string.format('%s<float name="Transparency">%.3f</float>', ppad, inst.Transparency))
				table.insert(outLines, string.format('%s<token name="Material">%d</token>', ppad, inst.Material.Value))
				if inst:IsA("Part") then
					table.insert(outLines, string.format('%s<token name="shape">%d</token>', ppad, inst.Shape.Value))
				end
				if inst:IsA("MeshPart") and inst.MeshId ~= "" then
					table.insert(outLines, string.format('%s<Content name="MeshId"><url>%s</url></Content>', ppad, xmlEsc(inst.MeshId)))
					if inst.TextureID ~= "" then
						table.insert(outLines, string.format('%s<Content name="TextureID"><url>%s</url></Content>', ppad, xmlEsc(inst.TextureID)))
					end
				end
			elseif inst:IsA("LuaSourceContainer") then
				local src = readScriptSource(inst)
				table.insert(outLines, string.format('%s<ProtectedString name="Source">%s</ProtectedString>', ppad, cdataSafe(src)))
				if inst:IsA("BaseScript") then
					table.insert(outLines, string.format('%s<bool name="Disabled">%s</bool>', ppad, tostring(not inst.Enabled)))
				end
			elseif inst:IsA("GuiObject") then
				local sz, pos = inst.Size, inst.Position
				table.insert(outLines, string.format('%s<UDim2 name="Size"><XS>%.4f</XS><XO>%d</XO><YS>%.4f</YS><YO>%d</YO></UDim2>', ppad, sz.X.Scale, sz.X.Offset, sz.Y.Scale, sz.Y.Offset))
				table.insert(outLines, string.format('%s<UDim2 name="Position"><XS>%.4f</XS><XO>%d</XO><YS>%.4f</YS><YO>%d</YO></UDim2>', ppad, pos.X.Scale, pos.X.Offset, pos.Y.Scale, pos.Y.Offset))
				table.insert(outLines, string.format('%s<Color3 name="BackgroundColor3"><R>%.4f</R><G>%.4f</G><B>%.4f</B></Color3>', ppad, inst.BackgroundColor3.R, inst.BackgroundColor3.G, inst.BackgroundColor3.B))
				table.insert(outLines, string.format('%s<float name="BackgroundTransparency">%.3f</float>', ppad, inst.BackgroundTransparency))
				if inst:IsA("TextLabel") or inst:IsA("TextButton") or inst:IsA("TextBox") then
					table.insert(outLines, string.format('%s<string name="Text">%s</string>', ppad, xmlEsc(inst.Text)))
					table.insert(outLines, string.format('%s<Color3 name="TextColor3"><R>%.4f</R><G>%.4f</G><B>%.4f</B></Color3>', ppad, inst.TextColor3.R, inst.TextColor3.G, inst.TextColor3.B))
				end
			elseif inst:IsA("StringValue") then
				table.insert(outLines, string.format('%s<string name="Value">%s</string>', ppad, xmlEsc(inst.Value)))
			elseif inst:IsA("IntValue") then
				table.insert(outLines, string.format('%s<int64 name="Value">%d</int64>', ppad, inst.Value))
			elseif inst:IsA("NumberValue") then
				table.insert(outLines, string.format('%s<double name="Value">%s</double>', ppad, tostring(inst.Value)))
			elseif inst:IsA("BoolValue") then
				table.insert(outLines, string.format('%s<bool name="Value">%s</bool>', ppad, tostring(inst.Value)))
			elseif inst:IsA("Sound") and inst.SoundId ~= "" then
				table.insert(outLines, string.format('%s<Content name="SoundId"><url>%s</url></Content>', ppad, xmlEsc(inst.SoundId)))
				table.insert(outLines, string.format('%s<float name="Volume">%.3f</float>', ppad, inst.Volume))
			elseif inst:IsA("Decal") or inst:IsA("Texture") then
				table.insert(outLines, string.format('%s<Content name="Texture"><url>%s</url></Content>', ppad, xmlEsc(inst.Texture)))
				table.insert(outLines, string.format('%s<token name="Face">%d</token>', ppad, inst.Face.Value))
			end

			table.insert(outLines, pad .. "</Properties>")
			local okCh, children = pcall(function() return inst:GetChildren() end)
			if okCh and children then
				for _, ch in ipairs(children) do
					writeItem(ch, pad)
					if itemCount >= maxItems then break end
				end
			end
			table.insert(outLines, indent .. "</Item>")
		end

		if root == game then
			for _, svc in ipairs(getUserServices()) do
				writeItem(svc, "\t")
			end
		else
			writeItem(root, "\t")
		end

		table.insert(outLines, "</roblox>")
		return {
			root = getFullPath(root),
			serializedItems = itemCount,
			truncated = itemCount >= maxItems,
			xmlContent = table.concat(outLines, "\n") .. "\n",
		}
	end,
	transaction = function(args)
		local steps = args.steps or {}
		local stopOnError = args.stopOnError ~= false
		local rollbackOnError = args.rollbackOnError ~= false
		local recName = tostring(args.name or "Zalvryx Transaction")

		local results = {}
		local failedIndex = nil
		local rec = nil
		if not state.activeRecording then
			local okR, r = pcall(function()
				return ChangeHistoryService:TryBeginRecording("ZalvryxTx", recName)
			end)
			if okR then rec = r end
		end
		local prevActive = state.activeRecording
		if rec then state.activeRecording = rec end

		for idx, step in ipairs(steps) do
			local opName = step.operation or step.action
			local dom = Handlers[step.domain]
			local fn = dom and opName and dom[opName]
			if not fn then
				table.insert(results, { step = idx, ok = false, error = "Unknown handler: " .. tostring(step.domain) .. "." .. tostring(opName) })
				failedIndex = idx
				if stopOnError then break end
			else
				local okStep, res = pcall(fn, step.args or {})
				if okStep then
					table.insert(results, { step = idx, domain = step.domain, operation = opName, ok = true, data = res })
				else
					table.insert(results, { step = idx, domain = step.domain, operation = opName, ok = false, error = tostring(res) })
					failedIndex = idx
					if stopOnError then break end
				end
			end
		end

		state.activeRecording = prevActive
		if rec then
			local shouldCommit = (failedIndex == nil) or (not rollbackOnError)
			pcall(function()
				ChangeHistoryService:FinishRecording(
					rec,
					shouldCommit and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel
				)
			end)
		end

		if failedIndex and rollbackOnError then
			error("Transaction rolled back at step " .. tostring(failedIndex) .. ": " .. tostring(results[#results].error))
		end

		return {
			name = recName,
			totalSteps = #steps,
			executedSteps = #results,
			hadErrors = failedIndex ~= nil,
			results = results,
		}
	end,
	export_scene_snapshot = function(args)
		local root, err = resolvePath(args.path or "workspace")
		if not root then error(err) end
		local maxDepth = math.clamp(tonumber(args.maxDepth) or 4, 0, 12)
		local maxNodes = math.clamp(tonumber(args.maxNodes) or 300, 1, 2000)
		local nodes = {}
		local truncated = false

		local function fastHash(str)
			local h = 2166136261
			for i = 1, #str do
				h = bit32.bxor(h, string.byte(str, i))
				h = (h * 16777619) % 4294967296
			end
			return string.format("%08x", h)
		end

		local function visit(inst, depth)
			if #nodes >= maxNodes then truncated = true; return end
			local entry = {
				path = getFullPath(inst),
				name = inst.Name,
				className = inst.ClassName,
				tags = CollectionService:GetTags(inst),
			}
			local attrs = inst:GetAttributes()
			if next(attrs) ~= nil then entry.attributes = serializeValue(attrs) end
			if inst:IsA("BasePart") then
				entry.position = { inst.Position.X, inst.Position.Y, inst.Position.Z }
				entry.size = { inst.Size.X, inst.Size.Y, inst.Size.Z }
				entry.material = inst.Material.Name
				entry.anchored = inst.Anchored
			elseif inst:IsA("LuaSourceContainer") then
				local src = readScriptSource(inst)
				local _, nl = src:gsub("\n", "\n")
				entry.sourceLength = #src
				entry.lineCount = nl + 1
				entry.sourceHash = fastHash(src)
			end
			table.insert(nodes, entry)
			if depth < maxDepth then
				for _, ch in ipairs(inst:GetChildren()) do
					visit(ch, depth + 1)
					if truncated then return end
				end
			end
		end

		visit(root, 0)
		return { root = getFullPath(root), count = #nodes, truncated = truncated, nodes = nodes }
	end,
}

-- 2. INSTANCES
local function buildTree(inst, depth, maxDepth, maxChildren, classFilter)
	local children = inst:GetChildren()
	local matchedChildren = {}
	local truncated = false

	if depth < maxDepth and #children > 0 then
		for _, child in ipairs(children) do
			local sub = buildTree(child, depth + 1, maxDepth, maxChildren, classFilter)
			if sub then
				if #matchedChildren >= maxChildren then
					truncated = true
					break
				end
				table.insert(matchedChildren, sub)
			end
		end
	end

	local selfMatches = (not classFilter) or inst:IsA(classFilter)
	if not selfMatches and #matchedChildren == 0 and depth > 0 then
		return nil
	end

	return {
		name = inst.Name,
		className = inst.ClassName,
		path = getFullPath(inst),
		childrenCount = #children,
		truncated = truncated or nil,
		children = #matchedChildren > 0 and matchedChildren or nil,
	}
end

local function createInstanceRecursive(spec, defaultParent)
	local parentInst = resolveOptionalParent(spec.parent, defaultParent)
	local inst = Instance.new(spec.className or "Part")
	if spec.name then inst.Name = spec.name end
	if type(spec.properties) == "table" then
		for k, v in pairs(spec.properties) do
			setPropertySmart(inst, k, v)
		end
	end
	if type(spec.attributes) == "table" then
		for k, v in pairs(spec.attributes) do
			inst:SetAttribute(k, v)
		end
	end
	if type(spec.tags) == "table" then
		for _, tag in ipairs(spec.tags) do
			CollectionService:AddTag(inst, tag)
		end
	end
	inst.Parent = parentInst
	local childrenOut = {}
	if type(spec.children) == "table" then
		for _, childSpec in ipairs(spec.children) do
			table.insert(childrenOut, createInstanceRecursive(childSpec, inst))
		end
	end
	return {
		name = inst.Name,
		className = inst.ClassName,
		path = getFullPath(inst),
		children = #childrenOut > 0 and childrenOut or nil,
	}
end

Handlers.Instances = {
	get_tree = function(args)
		local root, err = resolvePath(args.path or "game")
		if not root then error(err) end
		if root == game then
			local servicesOut = {}
			for _, svc in ipairs(getUserServices()) do
				local t = buildTree(svc, 1, args.maxDepth or 3, args.maxChildren or 100, args.classFilter)
				if t then table.insert(servicesOut, t) end
			end
			return { name = "game", className = "DataModel", path = "game", children = servicesOut }
		end
		return buildTree(root, 0, args.maxDepth or 3, args.maxChildren or 100, args.classFilter)
	end,
	search = function(args)
		local root, err = resolvePath(args.root or "game")
		if not root then error(err) end
		local query = tostring(args.query or "")
		local plain = args.plain ~= false
		local caseSensitive = args.caseSensitive == true
		local qCmp = (caseSensitive or not plain) and query or query:lower()
		local limit = tonumber(args.limit) or 100
		local results = {}
		for _, desc in ipairs(getSafeDescendants(root)) do
			local hay = (caseSensitive or not plain) and desc.Name or desc.Name:lower()
			local okF, found = pcall(function() return hay:find(qCmp, 1, plain) ~= nil end)
			local nameMatch = query == "" or (okF and found)
			local classMatch = not args.className or desc:IsA(args.className)
			if nameMatch and classMatch then
				table.insert(results, { name = desc.Name, className = desc.ClassName, path = getFullPath(desc) })
				if #results >= limit then break end
			end
		end
		return { count = #results, results = results }
	end,
	find_by_class = function(args)
		local root, err = resolvePath(args.root or "game")
		if not root then error(err) end
		local limit = tonumber(args.limit) or 200
		local results = {}
		for _, desc in ipairs(getSafeDescendants(root)) do
			local match = args.exact and (desc.ClassName == args.className) or desc:IsA(args.className)
			if match then
				table.insert(results, { name = desc.Name, className = desc.ClassName, path = getFullPath(desc) })
				if #results >= limit then break end
			end
		end
		return { count = #results, results = results }
	end,
	find_by_property = function(args)
		local root, err = resolvePath(args.root or "game")
		if not root then error(err) end
		local limit = tonumber(args.limit) or 100
		local results = {}
		for _, desc in ipairs(getSafeDescendants(root)) do
			if not args.className or desc:IsA(args.className) then
				local ok, val = pcall(function() return desc[args.property] end)
				if ok and (val == args.value or tostring(val) == tostring(args.value)) then
					table.insert(results, {
						name = desc.Name,
						className = desc.ClassName,
						path = getFullPath(desc),
						value = serializeValue(val),
					})
					if #results >= limit then break end
				end
			end
		end
		return { count = #results, results = results }
	end,
	inspect = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		local commonProps = {
			"Name", "ClassName", "Archivable", "Position", "Size", "CFrame", "Orientation",
			"Color", "BrickColor", "Material", "Transparency", "Reflectance", "Anchored",
			"CanCollide", "CanTouch", "CanQuery", "Massless", "Shape", "PrimaryPart",
			"Enabled", "RunContext", "Text", "TextColor3", "BackgroundColor3",
			"BackgroundTransparency", "Visible", "ZIndex", "AnchorPoint", "Image",
			"SoundId", "Volume", "Looped", "Value", "Brightness", "Range", "MeshId", "TextureID",
		}
		local props = {}
		for _, p in ipairs(commonProps) do
			local ok, v = pcall(function() return inst[p] end)
			if ok then props[p] = serializeValue(v) end
		end
		local attrs = {}
		for k, v in pairs(inst:GetAttributes()) do
			attrs[k] = serializeValue(v)
		end
		local out = {
			name = inst.Name,
			className = inst.ClassName,
			path = getFullPath(inst),
			parent = inst.Parent and getFullPath(inst.Parent) or nil,
			properties = props,
			attributes = attrs,
			tags = CollectionService:GetTags(inst),
			childrenCount = #inst:GetChildren(),
		}
		if args.includeChildren ~= false then
			out.children = {}
			for i, c in ipairs(inst:GetChildren()) do
				if i > 100 then break end
				table.insert(out.children, { name = c.Name, className = c.ClassName, path = getFullPath(c) })
			end
		end
		if args.includeSource ~= false and inst:IsA("LuaSourceContainer") then
			out.source = readScriptSource(inst)
		end
		return out
	end,
	create = function(args)
		return withRecording("ZalvryxCreate", "Create " .. tostring(args.className or "Instance"), function()
			return createInstanceRecursive(args, workspace)
		end)
	end,
	create_batch = function(args)
		return withRecording("ZalvryxCreateBatch", "Create Instances Batch", function()
			local defaultParent = resolveOptionalParent(args.parent, workspace)
			local out = {}
			for _, item in ipairs(args.items or {}) do
				table.insert(out, createInstanceRecursive(item, defaultParent))
			end
			return { count = #out, created = out }
		end)
	end,
	clone = function(args)
		return withRecording("ZalvryxClone", "Clone Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local parentInst = resolveOptionalParent(args.newParent, inst.Parent)
			local count = math.max(1, tonumber(args.count) or 1)
			local wasArchivable = inst.Archivable
			if not wasArchivable then inst.Archivable = true end
			local created = {}
			for i = 1, count do
				local c = inst:Clone()
				if not c then
					inst.Archivable = wasArchivable
					error("Failed to clone instance: " .. getFullPath(inst))
				end
				if args.newName then
					c.Name = count > 1 and (args.newName .. "_" .. i) or args.newName
				end
				c.Parent = parentInst
				table.insert(created, getFullPath(c))
			end
			inst.Archivable = wasArchivable
			return { count = #created, paths = created }
		end)
	end,
	delete = function(args)
		return withRecording("ZalvryxDelete", "Delete Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local oldPath = getFullPath(inst)
			inst:Destroy()
			return { deleted = oldPath }
		end)
	end,
	delete_batch = function(args)
		return withRecording("ZalvryxDeleteBatch", "Delete Instances Batch", function()
			local targets = {}
			for _, p in ipairs(args.paths or {}) do
				local inst = resolvePath(p)
				if inst then table.insert(targets, { inst = inst, path = getFullPath(inst) }) end
			end
			local deleted = {}
			for _, item in ipairs(targets) do
				if item.inst.Parent ~= nil then
					item.inst:Destroy()
					table.insert(deleted, item.path)
				end
			end
			return { count = #deleted, deleted = deleted }
		end)
	end,
	reparent = function(args)
		return withRecording("ZalvryxReparent", "Reparent Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local newParent, err2 = resolvePath(args.newParent)
			if not newParent then error(err2) end
			inst.Parent = newParent
			return { newPath = getFullPath(inst) }
		end)
	end,
	rename = function(args)
		return withRecording("ZalvryxRename", "Rename Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			inst.Name = tostring(args.newName)
			return { newPath = getFullPath(inst) }
		end)
	end,
	group_as_model = function(args)
		return withRecording("ZalvryxGroup", "Group As Model", function()
			-- Resolve ALL instances ONCE before creating container (fixes double-resolution bug)
			local resolved = {}
			for _, p in ipairs(args.paths or {}) do
				local inst, err = resolvePath(p)
				if not inst then error(err) end
				table.insert(resolved, inst)
			end
			local defaultParent = (#resolved > 0 and resolved[1].Parent) or workspace
			local parentInst = resolveOptionalParent(args.parent, defaultParent)
			local container = Instance.new(args.containerClass or "Model")
			container.Name = args.name or "Model"
			container.Parent = parentInst
			for _, inst in ipairs(resolved) do
				inst.Parent = container
			end
			if container:IsA("Model") and args.primaryPart then
				local pp = container:FindFirstChild(args.primaryPart, true)
				if pp and pp:IsA("BasePart") then container.PrimaryPart = pp end
			end
			return { path = getFullPath(container), movedCount = #resolved }
		end)
	end,
	ungroup_model = function(args)
		return withRecording("ZalvryxUngroup", "Ungroup Model", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local parent = inst.Parent
			local moved = {}
			for _, c in ipairs(inst:GetChildren()) do
				c.Parent = parent
				table.insert(moved, getFullPath(c))
			end
			inst:Destroy()
			return { count = #moved, moved = moved }
		end)
	end,
	get_descendants_summary = function(args)
		local root, err = resolvePath(args.path or "game")
		if not root then error(err) end
		local descs = getSafeDescendants(root)
		local counts = {}
		for _, d in ipairs(descs) do
			counts[d.ClassName] = (counts[d.ClassName] or 0) + 1
		end
		return { path = getFullPath(root), totalDescendants = #descs, byClass = counts }
	end,
	count_by_class = function(args)
		return Handlers.Instances.get_descendants_summary(args)
	end,
	compare_instances = function(args)
		local a, errA = resolvePath(args.pathA)
		if not a then error(errA) end
		local b, errB = resolvePath(args.pathB)
		if not b then error(errB) end
		local checkProps = { "Position", "Size", "Color", "Material", "Transparency", "Anchored", "CanCollide", "Visible", "Enabled", "Text" }
		local diffs = {}
		for _, prop in ipairs(checkProps) do
			local okA, vA = pcall(function() return a[prop] end)
			local okB, vB = pcall(function() return b[prop] end)
			if okA and okB and vA ~= vB then
				diffs[prop] = { a = serializeValue(vA), b = serializeValue(vB) }
			end
		end
		return {
			sameClass = a.ClassName == b.ClassName,
			propertyDiffs = diffs,
			a = { className = a.ClassName, childrenCount = #a:GetChildren(), attributes = serializeValue(a:GetAttributes()), tags = CollectionService:GetTags(a) },
			b = { className = b.ClassName, childrenCount = #b:GetChildren(), attributes = serializeValue(b:GetAttributes()), tags = CollectionService:GetTags(b) },
		}
	end,
}

-- 3. PROPERTIES
Handlers.Properties = {
	get = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		local props = type(args.properties) == "table" and args.properties or { args.properties or args.property }
		local out = {}
		for _, p in ipairs(props) do
			local ok, v = pcall(function() return inst[p] end)
			out[p] = ok and serializeValue(v) or { _error = tostring(v) }
		end
		return { path = getFullPath(inst), values = out }
	end,
	set = function(args)
		return withRecording("ZalvryxSetProp", "Set " .. tostring(args.property), function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			setPropertySmart(inst, args.property, args.value)
			return { path = getFullPath(inst), property = args.property, value = serializeValue(inst[args.property]) }
		end)
	end,
	set_batch = function(args)
		return withRecording("ZalvryxSetProps", "Set Properties Batch", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local updated = {}
			for k, v in pairs(args.properties or {}) do
				setPropertySmart(inst, k, v)
				updated[k] = serializeValue(inst[k])
			end
			return { path = getFullPath(inst), updated = updated }
		end)
	end,
	bulk_set_property = function(args)
		return withRecording("ZalvryxBulkSet", "Bulk Set " .. tostring(args.property), function()
			local targets = {}
			if type(args.paths) == "table" then
				for _, p in ipairs(args.paths) do
					local inst = resolvePath(p)
					if inst then table.insert(targets, inst) end
				end
			elseif args.root then
				local root, err = resolvePath(args.root)
				if not root then error(err) end
				for _, d in ipairs(getSafeDescendants(root)) do
					if not args.className or d:IsA(args.className) then
						table.insert(targets, d)
					end
				end
			end
			local count = 0
			for _, inst in ipairs(targets) do
				if pcall(setPropertySmart, inst, args.property, args.value) then count += 1 end
			end
			return { updatedCount = count, totalTargets = #targets }
		end)
	end,
	get_attributes = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		return { path = getFullPath(inst), attributes = serializeValue(inst:GetAttributes()) }
	end,
	set_attribute = function(args)
		return withRecording("ZalvryxSetAttr", "Set Attribute", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			inst:SetAttribute(args.name, args.value)
			return { path = getFullPath(inst), name = args.name, value = args.value }
		end)
	end,
	set_attributes_batch = function(args)
		return withRecording("ZalvryxSetAttrs", "Set Attributes Batch", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			for k, v in pairs(args.attributes or {}) do
				inst:SetAttribute(k, v)
			end
			return { path = getFullPath(inst), attributes = serializeValue(inst:GetAttributes()) }
		end)
	end,
	delete_attribute = function(args)
		return withRecording("ZalvryxDelAttr", "Delete Attribute", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			inst:SetAttribute(args.name, nil)
			return { path = getFullPath(inst), deleted = args.name }
		end)
	end,
	get_tags = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		return { path = getFullPath(inst), tags = CollectionService:GetTags(inst) }
	end,
	add_tag = function(args)
		return withRecording("ZalvryxAddTag", "Add Tag", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			if args.tag then CollectionService:AddTag(inst, args.tag) end
			for _, t in ipairs(args.tags or {}) do CollectionService:AddTag(inst, t) end
			return { path = getFullPath(inst), tags = CollectionService:GetTags(inst) }
		end)
	end,
	remove_tag = function(args)
		return withRecording("ZalvryxRemTag", "Remove Tag", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			CollectionService:RemoveTag(inst, args.tag)
			return { path = getFullPath(inst), tags = CollectionService:GetTags(inst) }
		end)
	end,
	find_by_tag = function(args)
		local out = {}
		for _, inst in ipairs(CollectionService:GetTagged(args.tag)) do
			table.insert(out, { name = inst.Name, className = inst.ClassName, path = getFullPath(inst) })
		end
		return { tag = args.tag, count = #out, instances = out }
	end,
	list_all_tags = function()
		local tags = CollectionService:GetAllTags()
		local out = {}
		for _, t in ipairs(tags) do
			table.insert(out, { tag = t, count = #CollectionService:GetTagged(t) })
		end
		return { count = #out, tags = out }
	end,
	copy_properties = function(args)
		return withRecording("ZalvryxCopyProps", "Copy Properties", function()
			local src, err = resolvePath(args.sourcePath)
			if not src then error(err) end
			local copied = 0
			for _, tp in ipairs(args.targetPaths or {}) do
				local dst = resolvePath(tp)
				if dst then
					for _, prop in ipairs(args.properties or {}) do
						pcall(function() dst[prop] = src[prop] end)
					end
					copied += 1
				end
			end
			return { copiedToCount = copied }
		end)
	end,
}

-- 4. SCRIPTS
local function getScriptsUnder(rootPath, classFilter)
	local root, err = resolvePath(rootPath or "game")
	if not root then error(err) end
	local out = {}
	for _, d in ipairs(getSafeDescendants(root)) do
		if d:IsA("LuaSourceContainer") and (not classFilter or d.ClassName == classFilter) then
			table.insert(out, d)
		end
	end
	return out
end

local function requireScript(pathStr)
	local s, err = resolvePath(pathStr)
	if not s then error(err) end
	if not s:IsA("LuaSourceContainer") then
		error("Instance is not a Script/LocalScript/ModuleScript: " .. getFullPath(s))
	end
	return s
end

local function patchScriptCore(args)
	local s = requireScript(args.path)
	local src = readScriptSource(s)
	local target = tostring(args.target or "")
	if target == "" then error("target cannot be empty") end
	local repl = tostring(args.replacement or "")
	local idx = src:find(target, 1, true)
	if not idx then
		error("Target string not found in " .. getFullPath(s))
	end
	local newSrc
	local count = 0
	if args.replaceAll then
		local parts = {}
		local pos = 1
		while true do
			local fStart, fEnd = src:find(target, pos, true)
			if not fStart then
				table.insert(parts, src:sub(pos))
				break
			end
			table.insert(parts, src:sub(pos, fStart - 1))
			table.insert(parts, repl)
			pos = fEnd + 1
			count += 1
		end
		newSrc = table.concat(parts)
	else
		newSrc = src:sub(1, idx - 1) .. repl .. src:sub(idx + #target)
		count = 1
	end
	writeScriptSource(s, newSrc)
	return { path = getFullPath(s), replacements = count }
end

Handlers.Scripts = {
	list = function(args)
		local scripts = getScriptsUnder(args.root, args.className)
		local out = {}
		for _, s in ipairs(scripts) do
			local src = readScriptSource(s)
			local _, lines = src:gsub("\n", "\n")
			local enabled = true
			if s:IsA("BaseScript") then enabled = s.Enabled end
			table.insert(out, {
				name = s.Name,
				className = s.ClassName,
				path = getFullPath(s),
				lines = lines + 1,
				chars = #src,
				enabled = enabled,
				disabled = not enabled,
			})
		end
		return { count = #out, scripts = out }
	end,
	read = function(args)
		local s = requireScript(args.path)
		local src = readScriptSource(s)
		if args.withLineNumbers then
			local lines = string.split(src, "\n")
			for i, l in ipairs(lines) do
				lines[i] = string.format("%4d | %s", i, l)
			end
			src = table.concat(lines, "\n")
		end
		return { path = getFullPath(s), className = s.ClassName, source = src }
	end,
	read_lines = function(args)
		local s = requireScript(args.path)
		local lines = string.split(readScriptSource(s), "\n")
		local startL = math.max(1, tonumber(args.startLine) or 1)
		local endL = math.min(#lines, tonumber(args.endLine) or #lines)
		local slice = {}
		for i = startL, endL do
			table.insert(slice, string.format("%4d | %s", i, lines[i]))
		end
		return { path = getFullPath(s), totalLines = #lines, startLine = startL, endLine = endL, content = table.concat(slice, "\n") }
	end,
	write = function(args)
		return withRecording("ZalvryxWriteScript", "Write Script", function()
			local s = requireScript(args.path)
			local newSrc = tostring(args.source or "")
			writeScriptSource(s, newSrc)
			return { path = getFullPath(s), length = #newSrc }
		end)
	end,
	create = function(args)
		return withRecording("ZalvryxCreateScript", "Create Script", function()
			local parentInst = resolveOptionalParent(args.parent, ServerScriptService)
			local s = Instance.new(args.className or "Script")
			s.Name = args.name or "NewScript"
			s.Source = tostring(args.source or "")
			if s:IsA("BaseScript") then
				if args.enabled ~= nil then
					s.Enabled = args.enabled == true
				elseif args.disabled ~= nil then
					s.Enabled = not (args.disabled == true)
				end
			end
			if args.runContext and s:IsA("Script") then
				setPropertySmart(s, "RunContext", args.runContext)
			end
			s.Parent = parentInst
			return { path = getFullPath(s), className = s.ClassName }
		end)
	end,
	patch = function(args)
		return withRecording("ZalvryxPatchScript", "Patch Script", function()
			return patchScriptCore(args)
		end)
	end,
	multi_patch = function(args)
		return withRecording("ZalvryxMultiPatch", "Multi-Patch Scripts", function()
			local results = {}
			for _, edit in ipairs(args.edits or {}) do
				table.insert(results, patchScriptCore(edit))
			end
			return { count = #results, results = results }
		end)
	end,
	patch_lines = function(args)
		return withRecording("ZalvryxPatchLines", "Patch Script Lines", function()
			local s = requireScript(args.path)
			local lines = string.split(readScriptSource(s), "\n")
			local startL = math.clamp(tonumber(args.startLine) or 1, 1, math.max(1, #lines))
			local endL = math.clamp(tonumber(args.endLine) or startL, startL, math.max(1, #lines))
			local replLines = string.split(tostring(args.replacement or ""), "\n")
			local out = {}
			for i = 1, startL - 1 do table.insert(out, lines[i]) end
			for _, rl in ipairs(replLines) do table.insert(out, rl) end
			for i = endL + 1, #lines do table.insert(out, lines[i]) end
			local newSrc = table.concat(out, "\n")
			writeScriptSource(s, newSrc)
			return {
				path = getFullPath(s),
				replacedRange = { startL, endL },
				previousLineCount = #lines,
				newLineCount = #out,
			}
		end)
	end,
	analyze_dependencies = function(args)
		local scripts = getScriptsUnder(args.root)
		local graph = {}
		local totalRequires = 0
		for _, s in ipairs(scripts) do
			local src = readScriptSource(s)
			local requires = {}
			local services = {}
			local seenReq = {}
			local seenSvc = {}
			for expr in src:gmatch("require%s*%(([^%)]+)%)") do
				local clean = expr:gsub("^%s+", ""):gsub("%s+$", "")
				if not seenReq[clean] then
					seenReq[clean] = true
					table.insert(requires, clean)
					totalRequires += 1
				end
			end
			for svcName in src:gmatch("GetService%s*%(%s*[\"']([^\"']+)[\"']%s*%)") do
				if not seenSvc[svcName] then
					seenSvc[svcName] = true
					table.insert(services, svcName)
				end
			end
			table.insert(graph, {
				path = getFullPath(s),
				className = s.ClassName,
				requires = requires,
				services = services,
			})
		end
		return { scriptsCount = #scripts, totalRequires = totalRequires, graph = graph }
	end,
	append = function(args)
		return withRecording("ZalvryxAppendScript", "Append Script", function()
			local s = requireScript(args.path)
			local newSrc = readScriptSource(s) .. "\n" .. tostring(args.code or "")
			writeScriptSource(s, newSrc)
			return { path = getFullPath(s), length = #newSrc }
		end)
	end,
	prepend = function(args)
		return withRecording("ZalvryxPrependScript", "Prepend Script", function()
			local s = requireScript(args.path)
			local newSrc = tostring(args.code or "") .. "\n" .. readScriptSource(s)
			writeScriptSource(s, newSrc)
			return { path = getFullPath(s), length = #newSrc }
		end)
	end,
	grep = function(args)
		local scripts = getScriptsUnder(args.root)
		local query = tostring(args.query or "")
		if query == "" then error("query cannot be empty") end
		local plain = args.plain ~= false
		local caseSensitive = args.caseSensitive == true
		local qCmp = (caseSensitive or not plain) and query or query:lower()
		local maxMatches = tonumber(args.maxMatches) or 150
		local matches = {}
		for _, s in ipairs(scripts) do
			local lines = string.split(readScriptSource(s), "\n")
			for lineNum, line in ipairs(lines) do
				local hay = (caseSensitive or not plain) and line or line:lower()
				local okF, found = pcall(function() return hay:find(qCmp, 1, plain) ~= nil end)
				if okF and found then
					table.insert(matches, {
						path = getFullPath(s),
						line = lineNum,
						text = line:sub(1, 200),
					})
					if #matches >= maxMatches then
						return { count = #matches, truncated = true, matches = matches }
					end
				end
			end
		end
		return { count = #matches, truncated = false, matches = matches }
	end,
	search_replace_global = function(args)
		return withRecording("ZalvryxGlobalReplace", "Global Search & Replace", function()
			local findStr = tostring(args.find or "")
			if findStr == "" then error("find cannot be empty") end
			local replStr = tostring(args.replace or "")
			local plain = args.plain ~= false
			local scripts = getScriptsUnder(args.root)
			local modified = {}
			for _, s in ipairs(scripts) do
				local src = readScriptSource(s)
				if plain then
					if src:find(findStr, 1, true) then
						local parts = {}
						local pos = 1
						local reps = 0
						while true do
							local fS, fE = src:find(findStr, pos, true)
							if not fS then
								table.insert(parts, src:sub(pos))
								break
							end
							table.insert(parts, src:sub(pos, fS - 1))
							table.insert(parts, replStr)
							pos = fE + 1
							reps += 1
						end
						writeScriptSource(s, table.concat(parts))
						table.insert(modified, { path = getFullPath(s), replacements = reps })
					end
				else
					local newSrc, reps = src:gsub(findStr, replStr)
					if reps > 0 then
						writeScriptSource(s, newSrc)
						table.insert(modified, { path = getFullPath(s), replacements = reps })
					end
				end
			end
			return { modifiedScripts = #modified, details = modified }
		end)
	end,
	find_references = function(args)
		local sym = tostring(args.symbol or "")
		if sym == "" then error("symbol cannot be empty") end
		local scripts = getScriptsUnder(args.root)
		local refs = {}
		for _, s in ipairs(scripts) do
			local lines = string.split(readScriptSource(s), "\n")
			for lineNum, line in ipairs(lines) do
				if line:find(sym, 1, true) then
					local kind = "mention"
					if line:find("require%s*%(") then kind = "require"
					elseif line:find("GetService%s*%(") then kind = "GetService"
					elseif line:find("WaitForChild%s*%(") then kind = "WaitForChild"
					elseif line:find("FindFirstChild") then kind = "FindFirstChild"
					elseif line:find("FireServer") or line:find("FireClient") or line:find("OnServerEvent") or line:find("OnClientEvent") then kind = "remote"
					end
					table.insert(refs, { path = getFullPath(s), line = lineNum, kind = kind, text = line:sub(1, 200) })
					if #refs >= 200 then break end
				end
			end
			if #refs >= 200 then break end
		end
		return { symbol = sym, count = #refs, references = refs }
	end,
	validate_syntax = function(args)
		local code
		local chunkName = "=validate"
		if args.source ~= nil then
			code = tostring(args.source)
		elseif args.path then
			local s = requireScript(args.path)
			code = readScriptSource(s)
			chunkName = "@" .. getFullPath(s)
		else
			error("Provide either 'path' or 'source'")
		end
		local okLs, fn, compileErr = pcall(loadstring, code, chunkName)
		if okLs then
			return { valid = fn ~= nil, error = compileErr and tostring(compileErr) or nil }
		end
		-- Fallback syntax check without loadstring: compile inside an unexecuted wrapper function in ModuleScript!
		local temp = Instance.new("ModuleScript")
		temp.Name = "__ZalvryxSyntaxCheck"
		temp.Source = "return function()\n" .. code .. "\nend"
		local okReq, reqErr = pcall(require, temp)
		temp:Destroy()
		return { valid = okReq, error = (not okReq) and tostring(reqErr) or nil }
	end,
	open_in_editor = function(args)
		local s = requireScript(args.path)
		local line = math.max(1, tonumber(args.line) or 1)
		local okOpen = pcall(function()
			plugin:OpenScript(s, line)
		end)
		if not okOpen then
			if not ScriptEditorService then error("ScriptEditorService unavailable") end
			local ok, err = pcall(function()
				ScriptEditorService:OpenScriptDocumentAsync(s)
			end)
			if not ok then error("Failed to open script: " .. tostring(err)) end
		end
		return { opened = getFullPath(s), line = line }
	end,
	delete = function(args)
		return Handlers.Instances.delete(args)
	end,
	toggle_disabled = function(args)
		return withRecording("ZalvryxToggleScript", "Toggle Script Enabled", function()
			local s = requireScript(args.path)
			if not s:IsA("BaseScript") then
				error("Only Script/LocalScript can be enabled/disabled (not ModuleScript)")
			end
			if args.enabled ~= nil then
				s.Enabled = args.enabled == true
			elseif args.disabled ~= nil then
				s.Enabled = not (args.disabled == true)
			else
				s.Enabled = not s.Enabled
			end
			return { path = getFullPath(s), enabled = s.Enabled, disabled = not s.Enabled }
		end)
	end,
	get_stats = function(args)
		local scripts = getScriptsUnder(args.root)
		local totalLines, totalChars = 0, 0
		local byClass = {}
		local byService = {}
		for _, s in ipairs(scripts) do
			local src = readScriptSource(s)
			local _, nl = src:gsub("\n", "\n")
			totalLines += (nl + 1)
			totalChars += #src
			byClass[s.ClassName] = (byClass[s.ClassName] or 0) + 1
			local segs = getPathSegments(s)
			local svc = segs[1] or "Other"
			byService[svc] = (byService[svc] or 0) + 1
		end
		return { totalScripts = #scripts, totalLines = totalLines, totalChars = totalChars, byClass = byClass, byService = byService }
	end,
	export_bundle = function(args)
		local scripts = getScriptsUnder(args.root)
		local out = {}
		for _, s in ipairs(scripts) do
			local segs = getPathSegments(s)
			table.insert(out, {
				path = getFullPath(s),
				segments = segs,
				name = s.Name,
				className = s.ClassName,
				source = readScriptSource(s),
			})
		end
		return { count = #out, scripts = out }
	end,
	upsert = function(args)
		return withRecording("ZalvryxUpsertScript", "Upsert Script", function()
			local parentInst = resolveOptionalParent(args.parent, ServerScriptService)
			local desiredClass = args.className or "ModuleScript"
			local existing = parentInst:FindFirstChild(args.name)
			if existing and existing.ClassName == desiredClass then
				writeScriptSource(existing, args.source or "")
				return { action = "updated", path = getFullPath(existing), className = existing.ClassName }
			elseif existing and existing:IsA("LuaSourceContainer") then
				-- Class changed (e.g. ModuleScript -> LocalScript): recreate preserving children
				local s = Instance.new(desiredClass)
				s.Name = args.name
				s.Source = args.source or ""
				s.Parent = parentInst
				for _, ch in ipairs(existing:GetChildren()) do ch.Parent = s end
				existing:Destroy()
				return { action = "recreated", path = getFullPath(s), className = s.ClassName }
			end
			local s = Instance.new(desiredClass)
			s.Name = args.name
			s.Source = args.source or ""
			s.Parent = parentInst
			return { action = "created", path = getFullPath(s), className = s.ClassName }
		end)
	end,
	sync_batch = function(args)
		return withRecording("ZalvryxSyncFolder", "Sync Scripts From Disk", function()
			local root = resolveOptionalParent(args.targetParent, ServerScriptService)
			local synced = 0
			for _, item in ipairs(args.items or {}) do
				local cur = root
				for _, seg in ipairs(item.folderSegments or {}) do
					local nextFolder = cur:FindFirstChild(seg)
					if not nextFolder then
						nextFolder = Instance.new("Folder")
						nextFolder.Name = seg
						nextFolder.Parent = cur
					end
					cur = nextFolder
				end
				local desiredClass = item.className or "ModuleScript"
				local existing = cur:FindFirstChild(item.name)
				if existing and existing.ClassName == desiredClass then
					writeScriptSource(existing, item.source or "")
				else
					local s = Instance.new(desiredClass)
					s.Name = item.name
					s.Source = item.source or ""
					s.Parent = cur
					if existing and existing:IsA("LuaSourceContainer") then
						for _, ch in ipairs(existing:GetChildren()) do ch.Parent = s end
						existing:Destroy()
					end
				end
				synced += 1
			end
			return { syncedCount = synced, targetParent = getFullPath(root) }
		end)
	end,
}

-- 5. LUAU (UNRESTRICTED EXECUTION WITH STACK TRACES)
local function executeLuauUnrestricted(code)
	local capturedLogs = {}
	local function capture(prefix, ...)
		local parts = {}
		for i = 1, select("#", ...) do
			table.insert(parts, tostring(select(i, ...)))
		end
		table.insert(capturedLogs, prefix .. table.concat(parts, "\t"))
	end

	local wrappedPrint = function(...)
		capture("[PRINT] ", ...)
		print(...)
	end
	local wrappedWarn = function(...)
		capture("[WARN] ", ...)
		warn(...)
	end

	local okLs, fn, compileErr = false, nil, nil
	if type(loadstring) == "function" then
		okLs, fn, compileErr = pcall(loadstring, code, "=ZalvryxLuau")
	end
	if okLs then
		if not fn then
			error("Luau compile error: " .. tostring(compileErr))
		end
		local env = setmetatable({
			print = wrappedPrint,
			warn = wrappedWarn,
			plugin = plugin,
		}, { __index = getfenv(0) })
		setfenv(fn, env)

		local errMsg = nil
		local results = table.pack(xpcall(fn, function(e)
			errMsg = tostring(e) .. "\n" .. debug.traceback("", 2)
			return errMsg
		end))
		if not results[1] then
			error(errMsg or tostring(results[2]))
		end
		local retVal = nil
		if results.n == 2 then
			retVal = serializeValue(results[2])
		elseif results.n > 2 then
			retVal = {}
			for i = 2, results.n do
				table.insert(retVal, serializeValue(results[i]))
			end
		end
		return retVal, capturedLogs
	end

	-- Fallback ONLY if loadstring is unavailable
	local temp = Instance.new("ModuleScript")
	temp.Name = "__ZalvryxTempExec_" .. HttpService:GenerateGUID(false):sub(1, 6)
	temp.Source = "return function(plugin, print, warn)\n" .. code .. "\nend"
	local okReq, runner = pcall(require, temp)
	temp:Destroy()
	if not okReq then error("ModuleScript compile error: " .. tostring(runner)) end
	local results = table.pack(xpcall(function() return runner(plugin, wrappedPrint, wrappedWarn) end, function(e)
		return tostring(e) .. "\n" .. debug.traceback("", 2)
	end))
	if not results[1] then error(tostring(results[2])) end
	local retVal = nil
	if results.n == 2 then retVal = serializeValue(results[2])
	elseif results.n > 2 then
		retVal = {}
		for i = 2, results.n do table.insert(retVal, serializeValue(results[i])) end
	end
	return retVal, capturedLogs
end

Handlers.Luau = {
	execute = function(args)
		local runner = function()
			local result, logs = executeLuauUnrestricted(tostring(args.code or ""))
			if args.returnResult == false then
				return { output = logs }
			end
			return { result = result, output = logs }
		end
		if args.recordHistory then
			return withRecording("ZalvryxLuau", args.waypointName or "Zalvryx Luau Execute", runner)
		end
		return runner()
	end,
	eval_expression = function(args)
		local expr = tostring(args.expression or "nil")
		local result, logs = executeLuauUnrestricted("return " .. expr)
		return { result = result, output = logs }
	end,
	run_module = function(args)
		local mod, err = resolvePath(args.path)
		if not mod or not mod:IsA("ModuleScript") then
			error(err or "Instance is not a ModuleScript")
		end
		local target = mod
		local cloned = false
		if args.fresh ~= false then
			local wasArch = mod.Archivable
			if not wasArch then mod.Archivable = true end
			target = mod:Clone()
			mod.Archivable = wasArch
			if not target then error("Failed to clone ModuleScript") end
			target.Parent = mod.Parent
			cloned = true
		end
		local okReq, exported = pcall(require, target)
		if not okReq then
			if cloned then target:Destroy() end
			error("require() failed: " .. tostring(exported))
		end
		if args.method then
			local fn = type(exported) == "table" and exported[args.method] or nil
			if type(fn) ~= "function" then
				if cloned then target:Destroy() end
				error("Method '" .. tostring(args.method) .. "' not found on module")
			end
			local res = table.pack(pcall(fn, table.unpack(args.callArgs or {})))
			if cloned then target:Destroy() end
			if not res[1] then error(tostring(res[2])) end
			local outVal = res.n == 2 and serializeValue(res[2]) or nil
			if res.n > 2 then
				outVal = {}
				for i = 2, res.n do table.insert(outVal, serializeValue(res[i])) end
			end
			return { method = args.method, result = outVal }
		end
		if cloned then target:Destroy() end
		return { result = serializeValue(exported) }
	end,
	benchmark = function(args)
		local fn, err = loadstring(tostring(args.code or ""), "=Benchmark")
		if not fn then error("Compile error: " .. tostring(err)) end
		local iters = math.clamp(tonumber(args.iterations) or 100, 1, 1000000)
		local maxSec = math.clamp(tonumber(args.maxSeconds) or 5, 0.1, 30)
		local t0 = os.clock()
		local completed = 0
		for i = 1, iters do
			local ok, rErr = pcall(fn)
			if not ok then error("Benchmark runtime error at iter " .. i .. ": " .. tostring(rErr)) end
			completed = i
			if i % 100 == 0 and (os.clock() - t0) >= maxSec then break end
		end
		local totalMs = (os.clock() - t0) * 1000
		return { requestedIterations = iters, completedIterations = completed, totalMs = totalMs, avgMs = totalMs / math.max(1, completed) }
	end,
	inspect_globals = function()
		return {
			studioVersion = version(),
			pluginVersion = PLUGIN_VERSION,
			hasLoadstring = type(loadstring) == "function",
			hasScriptEditorService = ScriptEditorService ~= nil,
			hasGeometryService = GeometryService ~= nil,
			hasPlugin = plugin ~= nil,
			placeId = game.PlaceId,
		}
	end,
}

-- 6. WORLD (3D Building, Procedural, Transforms, Spatial, GeometryService CSG)
local function buildPart(spec, defaultParent)
	local parentInst = resolveOptionalParent(spec.parent, defaultParent)
	local p = Instance.new(spec.partType or "Part")
	p.Name = spec.name or "Part"
	if spec.shape and p:IsA("Part") then
		setPropertySmart(p, "Shape", spec.shape)
	end
	if spec.size then p.Size = parseVector3(spec.size, Vector3.new(4, 1, 2)) end
	if spec.position or spec.rotation then
		local pos = spec.position and parseVector3(spec.position) or Vector3.zero
		local cf = CFrame.new(pos)
		if spec.rotation then
			local r = parseVector3(spec.rotation)
			cf = cf * CFrame.Angles(math.rad(r.X), math.rad(r.Y), math.rad(r.Z))
		end
		p.CFrame = cf
	end
	if spec.color then p.Color = parseColor3(spec.color) end
	if spec.material then setPropertySmart(p, "Material", spec.material) end
	p.Anchored = spec.anchored ~= false
	p.CanCollide = spec.canCollide ~= false
	if spec.transparency ~= nil then p.Transparency = tonumber(spec.transparency) or 0 end
	if type(spec.properties) == "table" then
		for k, v in pairs(spec.properties) do
			setPropertySmart(p, k, v)
		end
	end
	p.Parent = parentInst
	return p
end

local function getBounds(inst)
	if inst:IsA("Model") then return inst:GetBoundingBox()
	elseif inst:IsA("BasePart") then return inst.CFrame, inst.Size
	else error("Target must be a Model or BasePart: " .. getFullPath(inst)) end
end

Handlers.World = {
	create_part = function(args)
		return withRecording("ZalvryxPart", "Create Part", function()
			local p = buildPart(args, workspace)
			return { path = getFullPath(p), position = serializeValue(p.Position), size = serializeValue(p.Size) }
		end)
	end,
	create_parts_batch = function(args)
		return withRecording("ZalvryxPartsBatch", "Create Parts Batch", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local container = parentInst
			if args.groupName then
				container = Instance.new("Model")
				container.Name = args.groupName
				container.Parent = parentInst
			end
			local created = {}
			for _, spec in ipairs(args.parts or {}) do
				local p = buildPart(spec, container)
				table.insert(created, getFullPath(p))
			end
			return { container = getFullPath(container), count = #created, paths = created }
		end)
	end,
	create_room = function(args)
		return withRecording("ZalvryxRoom", "Create Parametric Room", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local origin = parseVector3(args.origin, Vector3.new(0, 0, 0))
			local w = tonumber(args.width) or 30
			local d = tonumber(args.depth) or 30
			local h = tonumber(args.height) or 14
			local t = tonumber(args.wallThickness) or 1
			local doorSide = tostring(args.doorSide or "front"):lower()
			local doorW = math.min(tonumber(args.doorWidth) or 6, math.min(w, d) - 2)
			local doorH = math.min(tonumber(args.doorHeight) or 9, h - 1)
			local wallMat = args.wallMaterial or "Concrete"
			local floorMat = args.floorMaterial or "WoodPlanks"
			local wallCol = args.wallColor or "#E2E8F0"
			local floorCol = args.floorColor or "#78593E"

			local model = Instance.new("Model")
			model.Name = args.name or "Room"
			model.Parent = parentInst

			local floor = buildPart({
				name = "Floor", position = { origin.X, origin.Y + t / 2, origin.Z },
				size = { w, t, d }, material = floorMat, color = floorCol,
			}, model)
			model.PrimaryPart = floor

			local function makeWallWithOptionalDoor(name, centerPos, wallLen, isZAxis, hasDoor)
				if not hasDoor then
					buildPart({
						name = name,
						position = { centerPos.X, origin.Y + t + h / 2, centerPos.Z },
						size = isZAxis and { t, h, wallLen } or { wallLen, h, t },
						material = wallMat, color = wallCol,
					}, model)
					return
				end
				local sideLen = (wallLen - doorW) / 2
				local offset = (doorW + sideLen) / 2
				if sideLen > 0.2 then
					local d1 = isZAxis and Vector3.new(0, 0, -offset) or Vector3.new(-offset, 0, 0)
					local d2 = isZAxis and Vector3.new(0, 0, offset) or Vector3.new(offset, 0, 0)
					buildPart({
						name = name .. "_Left",
						position = { centerPos.X + d1.X, origin.Y + t + h / 2, centerPos.Z + d1.Z },
						size = isZAxis and { t, h, sideLen } or { sideLen, h, t },
						material = wallMat, color = wallCol,
					}, model)
					buildPart({
						name = name .. "_Right",
						position = { centerPos.X + d2.X, origin.Y + t + h / 2, centerPos.Z + d2.Z },
						size = isZAxis and { t, h, sideLen } or { sideLen, h, t },
						material = wallMat, color = wallCol,
					}, model)
				end
				local lintelH = h - doorH
				if lintelH > 0.2 then
					buildPart({
						name = name .. "_Top",
						position = { centerPos.X, origin.Y + t + doorH + lintelH / 2, centerPos.Z },
						size = isZAxis and { t, lintelH, doorW } or { doorW, lintelH, t },
						material = wallMat, color = wallCol,
					}, model)
				end
			end

			makeWallWithOptionalDoor("Wall_Front", origin + Vector3.new(0, 0, d / 2 - t / 2), w, false, doorSide == "front")
			makeWallWithOptionalDoor("Wall_Back", origin + Vector3.new(0, 0, -d / 2 + t / 2), w, false, doorSide == "back")
			makeWallWithOptionalDoor("Wall_Left", origin + Vector3.new(-w / 2 + t / 2, 0, 0), d - 2 * t, true, doorSide == "left")
			makeWallWithOptionalDoor("Wall_Right", origin + Vector3.new(w / 2 - t / 2, 0, 0), d - 2 * t, true, doorSide == "right")

			if args.addCeiling ~= false then
				local ceil = buildPart({
					name = "Ceiling", position = { origin.X, origin.Y + t + h + t / 2, origin.Z },
					size = { w, t, d }, material = wallMat, color = wallCol,
				}, model)
				if args.addLight ~= false then
					local pl = Instance.new("PointLight")
					pl.Brightness = 2
					pl.Range = math.max(w, d)
					pl.Shadows = true
					pl.Parent = ceil
				end
			end
			return { path = getFullPath(model), dimensions = { w, h, d } }
		end)
	end,
	create_stairs = function(args)
		return withRecording("ZalvryxStairs", "Create Parametric Stairs", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local origin = parseVector3(args.origin, Vector3.new(0, 0, 0))
			local steps = math.clamp(tonumber(args.steps) or 10, 1, 100)
			local width = tonumber(args.width) or 8
			local stepH = tonumber(args.stepHeight) or 1
			local stepD = tonumber(args.stepDepth) or 1.5
			local mat = args.material or "Concrete"
			local col = args.color or "#CBD5E1"

			local model = Instance.new("Model")
			model.Name = args.name or "Stairs"
			model.Parent = parentInst

			for i = 1, steps do
				local p = buildPart({
					name = "Step_" .. tostring(i),
					position = { origin.X, origin.Y + (i - 0.5) * stepH, origin.Z + (i - 0.5) * stepD },
					size = { width, stepH, stepD },
					material = mat,
					color = col,
				}, model)
				if i == 1 then model.PrimaryPart = p end
			end

			if args.addRailings ~= false then
				local totalH = steps * stepH
				local totalD = steps * stepD
				local railLen = math.sqrt(totalH * totalH + totalD * totalD)
				local pitch = math.atan2(totalH, totalD)
				for _, side in ipairs({ -1, 1 }) do
					local rail = Instance.new("Part")
					rail.Name = side == -1 and "Railing_Left" or "Railing_Right"
					rail.Anchored = true
					rail.Size = Vector3.new(0.4, 0.4, railLen)
					rail.Color = parseColor3("#475569")
					setPropertySmart(rail, "Material", "Metal")
					local mid = origin + Vector3.new(side * (width * 0.5 - 0.2), totalH * 0.5 + 3.2, totalD * 0.5)
					rail.CFrame = CFrame.new(mid) * CFrame.Angles(-pitch, 0, 0)
					rail.Parent = model
				end
			end

			return { path = getFullPath(model), steps = steps, totalHeight = steps * stepH, totalDepth = steps * stepD }
		end)
	end,
	move = function(args)
		return withRecording("ZalvryxMove", "Move Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			if not inst:IsA("PVInstance") then error("Instance is not a PVInstance") end
			local cur = inst:GetPivot()
			if args.position then
				inst:PivotTo(CFrame.new(parseVector3(args.position)) * cur.Rotation)
			elseif args.offset then
				inst:PivotTo(cur + parseVector3(args.offset))
			end
			return { path = getFullPath(inst), pivot = serializeValue(inst:GetPivot()) }
		end)
	end,
	rotate = function(args)
		return withRecording("ZalvryxRotate", "Rotate Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			if not inst:IsA("PVInstance") then error("Instance is not a PVInstance") end
			local deg = parseVector3(args.degrees)
			local rot = CFrame.Angles(math.rad(deg.X), math.rad(deg.Y), math.rad(deg.Z))
			local cur = inst:GetPivot()
			if args.relative ~= false then
				inst:PivotTo(cur * rot)
			else
				inst:PivotTo(CFrame.new(cur.Position) * rot)
			end
			return { path = getFullPath(inst), pivot = serializeValue(inst:GetPivot()) }
		end)
	end,
	scale_model = function(args)
		return withRecording("ZalvryxScale", "Scale Instance", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local scale = tonumber(args.scale)
			if not scale or scale <= 0 then error("scale must be a positive number") end
			if inst:IsA("Model") then
				local targetScale = args.relative and (inst:GetScale() * scale) or scale
				inst:ScaleTo(targetScale)
				return { path = getFullPath(inst), scale = inst:GetScale() }
			elseif inst:IsA("BasePart") then
				inst.Size = inst.Size * scale
				return { path = getFullPath(inst), size = serializeValue(inst.Size) }
			end
			error("Target must be a Model or BasePart")
		end)
	end,
	set_cframe = function(args)
		return withRecording("ZalvryxCFrame", "Set CFrame", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local cf = parseCFrame(args.cframe or args)
			if inst:IsA("PVInstance") then inst:PivotTo(cf) else inst.CFrame = cf end
			return { path = getFullPath(inst), cframe = serializeValue(cf) }
		end)
	end,
	set_pivot = function(args)
		return Handlers.World.set_cframe(args)
	end,
	center_pivot = function(args)
		return withRecording("ZalvryxCenterPivot", "Center Model Pivot", function()
			local inst, err = resolvePath(args.path)
			if not inst or not inst:IsA("Model") then error(err or "Target must be a Model") end
			local cf, size = inst:GetBoundingBox()
			local pos = args.bottomCenter and (cf.Position - Vector3.new(0, size.Y * 0.5, 0)) or cf.Position
			inst.WorldPivot = CFrame.new(pos) * cf.Rotation
			return { path = getFullPath(inst), worldPivot = serializeValue(inst.WorldPivot) }
		end)
	end,
	measure_distance = function(args)
		local a, errA = resolvePath(args.pathA)
		if not a then error(errA) end
		local b, errB = resolvePath(args.pathB)
		if not b then error(errB) end
		local cfA, szA = getBounds(a)
		local cfB, szB = getBounds(b)
		local delta = cfB.Position - cfA.Position
		local minA, maxA = cfA.Position - szA * 0.5, cfA.Position + szA * 0.5
		local minB, maxB = cfB.Position - szB * 0.5, cfB.Position + szB * 0.5
		local dx = math.max(0, math.max(minA.X - maxB.X, minB.X - maxA.X))
		local dy = math.max(0, math.max(minA.Y - maxB.Y, minB.Y - maxA.Y))
		local dz = math.max(0, math.max(minA.Z - maxB.Z, minB.Z - maxA.Z))
		return {
			centerDistance = delta.Magnitude,
			surfaceDistance = Vector3.new(dx, dy, dz).Magnitude,
			delta = serializeValue(delta),
		}
	end,
	align_to_ground = function(args)
		return withRecording("ZalvryxAlignGround", "Align To Ground", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local cf, size = getBounds(inst)
			local params = RaycastParams.new()
			params.FilterType = Enum.RaycastFilterType.Exclude
			params.FilterDescendantsInstances = { inst }
			local dist = tonumber(args.maxDistance) or 1000
			local res = workspace:Raycast(cf.Position + Vector3.new(0, size.Y * 0.5 + 1, 0), Vector3.new(0, -dist, 0), params)
			if not res then return { aligned = false, reason = "No ground found below instance" } end
			local targetY = res.Position.Y + (size.Y * 0.5) + (tonumber(args.yOffset) or 0)
			inst:PivotTo(inst:GetPivot() + Vector3.new(0, targetY - cf.Position.Y, 0))
			return { aligned = true, hit = getFullPath(res.Instance), newPivot = serializeValue(inst:GetPivot()) }
		end)
	end,
	snap_to_grid = function(args)
		return withRecording("ZalvryxSnapGrid", "Snap To Grid", function()
			local g = tonumber(args.gridSize) or 1
			if g <= 0 then error("gridSize must be > 0") end
			local snapped = 0
			for _, p in ipairs(args.paths or {}) do
				local inst = resolvePath(p)
				if inst and inst:IsA("PVInstance") then
					local cf = inst:GetPivot()
					local pos = cf.Position
					local np = Vector3.new(
						math.floor(pos.X / g + 0.5) * g,
						math.floor(pos.Y / g + 0.5) * g,
						math.floor(pos.Z / g + 0.5) * g
					)
					inst:PivotTo(CFrame.new(np) * cf.Rotation)
					snapped += 1
				end
			end
			return { snappedCount = snapped, gridSize = g }
		end)
	end,
	distribute_line = function(args)
		return withRecording("ZalvryxDistLine", "Distribute Line", function()
			local src, err = resolvePath(args.sourcePath)
			if not src or not src:IsA("PVInstance") then error(err or "sourcePath must be a PVInstance") end
			local parentInst = resolveOptionalParent(args.parent, src.Parent)
			local count = math.max(1, tonumber(args.count) or 5)
			local startPos = parseVector3(args.start, src:GetPivot().Position)
			local stepVec = args.step and parseVector3(args.step)
				or (args.finish and (parseVector3(args.finish) - startPos) / math.max(1, count - 1))
				or Vector3.new(5, 0, 0)
			local created = {}
			for i = 0, count - 1 do
				local c = src:Clone()
				c.Name = src.Name .. "_" .. (i + 1)
				c:PivotTo(CFrame.new(startPos + stepVec * i) * src:GetPivot().Rotation)
				c.Parent = parentInst
				table.insert(created, getFullPath(c))
			end
			return { count = #created, paths = created }
		end)
	end,
	distribute_grid = function(args)
		return withRecording("ZalvryxDistGrid", "Distribute Grid", function()
			local src, err = resolvePath(args.sourcePath)
			if not src or not src:IsA("PVInstance") then error(err or "sourcePath must be a PVInstance") end
			local parentInst = resolveOptionalParent(args.parent, src.Parent)
			local rows = math.max(1, tonumber(args.rows) or 3)
			local cols = math.max(1, tonumber(args.cols) or 3)
			local layers = math.max(1, tonumber(args.layers) or 1)
			local spacing = parseVector3(args.spacing, Vector3.new(6, 6, 6))
			local origin = parseVector3(args.origin, src:GetPivot().Position)
			local created = {}
			for y = 0, layers - 1 do
				for r = 0, rows - 1 do
					for c = 0, cols - 1 do
						local cl = src:Clone()
						cl:PivotTo(CFrame.new(origin + Vector3.new(c * spacing.X, y * spacing.Y, r * spacing.Z)) * src:GetPivot().Rotation)
						cl.Parent = parentInst
						table.insert(created, getFullPath(cl))
					end
				end
			end
			return { count = #created, paths = created }
		end)
	end,
	distribute_circle = function(args)
		return withRecording("ZalvryxDistCircle", "Distribute Circle", function()
			local src, err = resolvePath(args.sourcePath)
			if not src or not src:IsA("PVInstance") then error(err or "sourcePath must be a PVInstance") end
			local parentInst = resolveOptionalParent(args.parent, src.Parent)
			local count = math.max(1, tonumber(args.count) or 8)
			local center = parseVector3(args.center, Vector3.zero)
			local radius = tonumber(args.radius) or 20
			local created = {}
			for i = 0, count - 1 do
				local angle = (i / count) * math.pi * 2
				local pos = center + Vector3.new(math.cos(angle) * radius, 0, math.sin(angle) * radius)
				local cl = src:Clone()
				cl.Name = src.Name .. "_" .. (i + 1)
				if args.faceCenter and (center - pos).Magnitude > 1e-4 then
					cl:PivotTo(CFrame.lookAt(pos, center))
				else
					cl:PivotTo(CFrame.new(pos) * src:GetPivot().Rotation)
				end
				cl.Parent = parentInst
				table.insert(created, getFullPath(cl))
			end
			return { count = #created, paths = created }
		end)
	end,
	clone_along_path = function(args)
		return withRecording("ZalvryxAlongPath", "Clone Along Path", function()
			local src, err = resolvePath(args.sourcePath)
			if not src or not src:IsA("PVInstance") then error(err or "sourcePath must be a PVInstance") end
			local parentInst = resolveOptionalParent(args.parent, src.Parent)
			local pts = {}
			for _, p in ipairs(args.points or {}) do table.insert(pts, parseVector3(p)) end
			if #pts < 2 then error("points must contain at least 2 Vector3 positions") end
			local spacing = math.max(0.5, tonumber(args.spacing) or 10)
			local align = args.alignToTangent ~= false
			local created = {}
			local carry = 0
			for i = 1, #pts - 1 do
				local a, b = pts[i], pts[i + 1]
				local seg = b - a
				local segLen = seg.Magnitude
				if segLen > 1e-4 then
					local dir = seg / segLen
					local d = carry
					while d <= segLen do
						local pos = a + dir * d
						local cl = src:Clone()
						cl.Name = src.Name .. "_" .. (#created + 1)
						if align then
							cl:PivotTo(CFrame.lookAt(pos, pos + dir))
						else
							cl:PivotTo(CFrame.new(pos) * src:GetPivot().Rotation)
						end
						cl.Parent = parentInst
						table.insert(created, getFullPath(cl))
						d += spacing
					end
					carry = d - segLen
				end
			end
			return { count = #created, paths = created }
		end)
	end,
	scatter_assets = function(args)
		return withRecording("ZalvryxScatter", "Scatter Assets", function()
			local templates = {}
			for _, p in ipairs(args.sourcePaths or {}) do
				local inst, err = resolvePath(p)
				if not inst or not inst:IsA("PVInstance") then error(err or ("Invalid PVInstance: " .. tostring(p))) end
				table.insert(templates, inst)
			end
			if #templates == 0 then error("sourcePaths must contain at least 1 template") end
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local center = parseVector3(args.center, Vector3.zero)
			local sizeX = tonumber(args.sizeX) or 100
			local sizeZ = tonumber(args.sizeZ) or 100
			local count = math.clamp(tonumber(args.count) or 20, 1, 300)
			local minDist = tonumber(args.minDistance) or 4
			local snap = args.snapToGround ~= false
			local randRotY = args.randomRotationY ~= false
			local rng = Random.new(tonumber(args.seed) or math.floor(os.clock() * 1000))
			local placed = {}
			local created = {}
			local attempts = 0
			while #created < count and attempts < count * 8 do
				attempts += 1
				local x = center.X + rng:NextNumber(-sizeX / 2, sizeX / 2)
				local z = center.Z + rng:NextNumber(-sizeZ / 2, sizeZ / 2)
				local tooClose = false
				for _, prev in ipairs(placed) do
					if (Vector2.new(x, z) - prev).Magnitude < minDist then tooClose = true; break end
				end
				if not tooClose then
					local tpl = templates[rng:NextInteger(1, #templates)]
					local cl = tpl:Clone()
					local y = center.Y
					if snap then
						local rayRes = workspace:Raycast(Vector3.new(x, center.Y + 500, z), Vector3.new(0, -1000, 0))
						if rayRes then
							local _, sz = getBounds(cl)
							y = rayRes.Position.Y + sz.Y * 0.5
						end
					end
					if type(args.scaleRange) == "table" and cl:IsA("Model") then
						local sc = rng:NextNumber(tonumber(args.scaleRange[1]) or 0.8, tonumber(args.scaleRange[2]) or 1.2)
						cl:ScaleTo(cl:GetScale() * sc)
					end
					local rot = randRotY and CFrame.Angles(0, rng:NextNumber(0, math.pi * 2), 0) or cl:GetPivot().Rotation
					cl:PivotTo(CFrame.new(x, y, z) * rot)
					cl.Parent = parentInst
					table.insert(placed, Vector2.new(x, z))
					table.insert(created, getFullPath(cl))
				end
			end
			return { count = #created, paths = created }
		end)
	end,
	weld_model = function(args)
		return withRecording("ZalvryxWeldModel", "Weld Model", function()
			local model, err = resolvePath(args.path)
			if not model then error(err) end
			local parts = {}
			for _, d in ipairs(model:GetDescendants()) do
				if d:IsA("BasePart") then table.insert(parts, d) end
			end
			if #parts < 2 then return { weldedCount = 0 } end
			local root = (model:IsA("Model") and model.PrimaryPart) or parts[1]
			if args.anchorRoot ~= nil then root.Anchored = args.anchorRoot end
			local count = 0
			for _, p in ipairs(parts) do
				if p ~= root then
					local w = Instance.new("WeldConstraint")
					w.Part0 = root
					w.Part1 = p
					w.Parent = root
					count += 1
				end
			end
			return { root = getFullPath(root), weldedCount = count }
		end)
	end,
	anchor_all = function(args)
		return withRecording("ZalvryxAnchor", "Anchor All Parts", function()
			local inst, err = resolvePath(args.path or "workspace")
			if not inst then error(err) end
			local n = 0
			if inst:IsA("BasePart") then inst.Anchored = true; n = 1 end
			for _, d in ipairs(inst:GetDescendants()) do
				if d:IsA("BasePart") then d.Anchored = true; n += 1 end
			end
			return { anchoredCount = n }
		end)
	end,
	unanchor_all = function(args)
		return withRecording("ZalvryxUnanchor", "Unanchor All Parts", function()
			local inst, err = resolvePath(args.path or "workspace")
			if not inst then error(err) end
			local n = 0
			if inst:IsA("BasePart") then inst.Anchored = false; n = 1 end
			for _, d in ipairs(inst:GetDescendants()) do
				if d:IsA("BasePart") then d.Anchored = false; n += 1 end
			end
			return { unanchoredCount = n }
		end)
	end,
	get_bounding_box = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		local cf, size = getBounds(inst)
		return {
			center = serializeValue(cf.Position),
			size = serializeValue(size),
			min = serializeValue(cf.Position - size * 0.5),
			max = serializeValue(cf.Position + size * 0.5),
		}
	end,
	raycast = function(args)
		local params = RaycastParams.new()
		if type(args.excludePaths) == "table" then
			local list = {}
			for _, p in ipairs(args.excludePaths) do
				local i = resolvePath(p)
				if i then table.insert(list, i) end
			end
			params.FilterType = Enum.RaycastFilterType.Exclude
			params.FilterDescendantsInstances = list
		end
		local res = workspace:Raycast(parseVector3(args.origin), parseVector3(args.direction, Vector3.new(0, -100, 0)), params)
		if not res then return { hit = false } end
		return {
			hit = true,
			instance = getFullPath(res.Instance),
			position = serializeValue(res.Position),
			normal = serializeValue(res.Normal),
			material = tostring(res.Material),
			distance = res.Distance,
		}
	end,
	union_parts = function(args)
		return withRecording("ZalvryxUnion", "CSG Union", function()
			local mainPart, err = resolvePath(args.mainPath)
			if not mainPart or not mainPart:IsA("BasePart") then error(err or "mainPath must be a BasePart") end
			local others = {}
			for _, p in ipairs(args.otherPaths or {}) do
				local o = resolvePath(p)
				if o and o:IsA("BasePart") then table.insert(others, o) end
			end
			if #others == 0 then error("otherPaths must contain at least 1 BasePart") end
			local parent = mainPart.Parent
			local results
			if GeometryService then
				results = GeometryService:UnionAsync(mainPart, others)
			else
				results = { mainPart:UnionAsync(others) }
			end
			local paths = {}
			for i, u in ipairs(results) do
				u.Name = args.name and (#results > 1 and (args.name .. "_" .. i) or args.name) or (mainPart.Name .. "_Union")
				u.Parent = parent
				table.insert(paths, getFullPath(u))
			end
			mainPart:Destroy()
			for _, o in ipairs(others) do o:Destroy() end
			return { count = #paths, path = paths[1], paths = paths }
		end)
	end,
	negate_parts = function(args)
		return withRecording("ZalvryxSubtract", "CSG Subtract", function()
			local mainPart, err = resolvePath(args.mainPath)
			if not mainPart or not mainPart:IsA("BasePart") then error(err or "mainPath must be a BasePart") end
			local subs = {}
			for _, p in ipairs(args.subtractPaths or {}) do
				local o = resolvePath(p)
				if o and o:IsA("BasePart") then table.insert(subs, o) end
			end
			if #subs == 0 then error("subtractPaths must contain at least 1 BasePart") end
			local parent = mainPart.Parent
			local results
			if GeometryService then
				results = GeometryService:SubtractAsync(mainPart, subs)
			else
				results = { mainPart:SubtractAsync(subs) }
			end
			local paths = {}
			for i, u in ipairs(results) do
				u.Name = args.name and (#results > 1 and (args.name .. "_" .. i) or args.name) or (mainPart.Name .. "_Cut")
				u.Parent = parent
				table.insert(paths, getFullPath(u))
			end
			mainPart:Destroy()
			for _, o in ipairs(subs) do o:Destroy() end
			return { count = #paths, path = paths[1], paths = paths }
		end)
	end,
	separate_parts = function(args)
		return withRecording("ZalvryxSeparate", "CSG Separate", function()
			local u, err = resolvePath(args.path)
			if not u or not u:IsA("PartOperation") then error(err or "Target is not a PartOperation") end
			local parent = u.Parent
			local parts = GeometryService and GeometryService:SeparateAsync(u) or u:SeparateAsync()
			local paths = {}
			for _, p in ipairs(parts) do
				p.Parent = parent
				table.insert(paths, getFullPath(p))
			end
			u:Destroy()
			return { count = #paths, paths = paths }
		end)
	end,
}

-- 7. TERRAIN
local function getTerrainMaterial(name)
	return parseEnum(Enum.Material, name or "Grass") or Enum.Material.Grass
end

local function makeNormalizedRegion3(minArg, maxArg)
	local a = parseVector3(minArg)
	local b = parseVector3(maxArg)
	local lo = Vector3.new(math.min(a.X, b.X), math.min(a.Y, b.Y), math.min(a.Z, b.Z))
	local hi = Vector3.new(math.max(a.X, b.X), math.max(a.Y, b.Y), math.max(a.Z, b.Z))
	return Region3.new(lo, hi):ExpandToGrid(4)
end

Handlers.Terrain = {
	fill_block = function(args)
		return withRecording("ZalvryxTerrainBlock", "Terrain FillBlock", function()
			local cf = parseCFrame({ position = args.position or { 0, 0, 0 }, rotation = args.rotation })
			workspace.Terrain:FillBlock(cf, parseVector3(args.size, Vector3.new(20, 4, 20)), getTerrainMaterial(args.material))
			return { done = true }
		end)
	end,
	fill_ball = function(args)
		return withRecording("ZalvryxTerrainBall", "Terrain FillBall", function()
			workspace.Terrain:FillBall(parseVector3(args.center), tonumber(args.radius) or 12, getTerrainMaterial(args.material))
			return { done = true }
		end)
	end,
	fill_cylinder = function(args)
		return withRecording("ZalvryxTerrainCyl", "Terrain FillCylinder", function()
			local cf = parseCFrame({ position = args.position or { 0, 0, 0 }, rotation = args.rotation })
			workspace.Terrain:FillCylinder(cf, tonumber(args.height) or 10, tonumber(args.radius) or 10, getTerrainMaterial(args.material))
			return { done = true }
		end)
	end,
	fill_wedge = function(args)
		return withRecording("ZalvryxTerrainWedge", "Terrain FillWedge", function()
			local cf = parseCFrame({ position = args.position or { 0, 0, 0 }, rotation = args.rotation })
			workspace.Terrain:FillWedge(cf, parseVector3(args.size, Vector3.new(20, 10, 20)), getTerrainMaterial(args.material))
			return { done = true }
		end)
	end,
	fill_region = function(args)
		return withRecording("ZalvryxTerrainRegion", "Terrain FillRegion", function()
			workspace.Terrain:FillRegion(makeNormalizedRegion3(args.min, args.max), 4, getTerrainMaterial(args.material))
			return { done = true }
		end)
	end,
	clear = function()
		return withRecording("ZalvryxTerrainClear", "Terrain Clear", function()
			workspace.Terrain:Clear()
			return { cleared = true }
		end)
	end,
	replace_material = function(args)
		return withRecording("ZalvryxTerrainReplace", "Terrain ReplaceMaterial", function()
			workspace.Terrain:ReplaceMaterial(
				makeNormalizedRegion3(args.min, args.max), 4,
				getTerrainMaterial(args.sourceMaterial), getTerrainMaterial(args.targetMaterial)
			)
			return { done = true }
		end)
	end,
	generate_flat = function(args)
		return withRecording("ZalvryxTerrainFlat", "Terrain Generate Flat", function()
			local center = parseVector3(args.center, Vector3.zero)
			workspace.Terrain:FillBlock(
				CFrame.new(center),
				Vector3.new(tonumber(args.width) or 200, tonumber(args.thickness) or 8, tonumber(args.depth) or 200),
				getTerrainMaterial(args.material)
			)
			return { done = true }
		end)
	end,
	generate_hills = function(args)
		return withRecording("ZalvryxTerrainHills", "Terrain Generate Hills", function()
			local origin = parseVector3(args.origin, Vector3.zero)
			local sizeX = math.clamp(tonumber(args.sizeX) or 120, 16, 400)
			local sizeZ = math.clamp(tonumber(args.sizeZ) or 120, 16, 400)
			local amp = tonumber(args.amplitude) or 24
			local freq = tonumber(args.frequency) or 0.03
			local seed = tonumber(args.seed) or 42
			local topMat = getTerrainMaterial(args.topMaterial or "Grass")
			local baseMat = getTerrainMaterial(args.baseMaterial or "Rock")
			local step = 8
			local blocks = 0
			local lastYield = os.clock()
			for x = -sizeX / 2, sizeX / 2, step do
				for z = -sizeZ / 2, sizeZ / 2, step do
					local h = math.floor((math.noise(x * freq, z * freq, seed) + 0.5) * amp) + 8
					if h > 4 then
						workspace.Terrain:FillBlock(CFrame.new(origin.X + x, origin.Y + h / 2 - 2, origin.Z + z), Vector3.new(step, h, step), baseMat)
						workspace.Terrain:FillBlock(CFrame.new(origin.X + x, origin.Y + h - 1, origin.Z + z), Vector3.new(step, 4, step), topMat)
						blocks += 1
						if os.clock() - lastYield > 0.015 then
							task.wait()
							lastYield = os.clock()
						end
					end
				end
			end
			return { columnsGenerated = blocks }
		end)
	end,
	get_water_properties = function()
		local t = workspace.Terrain
		return {
			color = serializeValue(t.WaterColor),
			transparency = t.WaterTransparency,
			reflectance = t.WaterReflectance,
			waveSize = t.WaterWaveSize,
			waveSpeed = t.WaterWaveSpeed,
		}
	end,
	set_water_properties = function(args)
		return withRecording("ZalvryxWater", "Set Water Properties", function()
			local t = workspace.Terrain
			if args.color then t.WaterColor = parseColor3(args.color) end
			if args.transparency ~= nil then t.WaterTransparency = args.transparency end
			if args.reflectance ~= nil then t.WaterReflectance = args.reflectance end
			if args.waveSize ~= nil then t.WaterWaveSize = args.waveSize end
			if args.waveSpeed ~= nil then t.WaterWaveSpeed = args.waveSpeed end
			return Handlers.Terrain.get_water_properties()
		end)
	end,
	get_material_colors = function()
		local mats = { "Grass", "Rock", "Sand", "Snow", "Mud", "Ground", "Slate", "Concrete", "Asphalt", "Basalt" }
		local out = {}
		for _, m in ipairs(mats) do
			local ok, c = pcall(function() return workspace.Terrain:GetMaterialColor(Enum.Material[m]) end)
			if ok then out[m] = serializeValue(c) end
		end
		return out
	end,
	set_material_color = function(args)
		return withRecording("ZalvryxMatColor", "Set Terrain Material Color", function()
			workspace.Terrain:SetMaterialColor(getTerrainMaterial(args.material), parseColor3(args.color))
			return { material = args.material, color = args.color }
		end)
	end,
	count_cells = function()
		return { cells = workspace.Terrain:CountCells() }
	end,
	inspect_terrain = function(args)
		local terrain = workspace.Terrain
		local cells = terrain:CountCells()
		local maxExt = terrain.MaxExtents
		local matColors = {}
		for _, mat in ipairs({
			Enum.Material.Grass, Enum.Material.LeafyGrass, Enum.Material.Ground, Enum.Material.Mud,
			Enum.Material.Rock, Enum.Material.Sand, Enum.Material.Snow, Enum.Material.Slate, Enum.Material.Glacier,
		}) do
			local okC, col = pcall(function() return terrain:GetMaterialColor(mat) end)
			if okC and col then matColors[mat.Name] = "#" .. col:ToHex():upper() end
		end

		local samples = {}
		local sampleCoords = args.samplePoints or { { 0, 0 }, { 32, 0 }, { -32, 0 }, { 0, 32 }, { 0, -32 } }
		local rp = RaycastParams.new()
		rp.FilterType = Enum.RaycastFilterType.Include
		rp.FilterDescendantsInstances = { terrain, workspace:FindFirstChild("Baseplate") }
		for _, pt in ipairs(sampleCoords) do
			local sx = tonumber(pt[1] or pt.x) or 0
			local sz = tonumber(pt[2] or pt.z) or 0
			local hit = workspace:Raycast(Vector3.new(sx, 1000, sz), Vector3.new(0, -2000, 0), rp)
			table.insert(samples, {
				xz = { sx, sz },
				groundHit = hit ~= nil,
				groundY = hit and math.floor(hit.Position.Y * 100 + 0.5) / 100 or nil,
				hitInstance = hit and hit.Instance.Name or nil,
				material = hit and hit.Material.Name or nil,
			})
		end

		return {
			exists = terrain ~= nil,
			path = getFullPath(terrain),
			activeVoxelCells = cells,
			hasVoxelTerrain = cells > 0,
			hasBaseplatePart = workspace:FindFirstChild("Baseplate") ~= nil,
			maxExtents = {
				min = { maxExt.Min.X, maxExt.Min.Y, maxExt.Min.Z },
				max = { maxExt.Max.X, maxExt.Max.Y, maxExt.Max.Z },
			},
			water = {
				color = "#" .. terrain.WaterColor:ToHex():upper(),
				transparency = terrain.WaterTransparency,
				reflectance = terrain.WaterReflectance,
				waveSize = terrain.WaterWaveSize,
				waveSpeed = terrain.WaterWaveSpeed,
			},
			materialColors = matColors,
			elevationSamples = samples,
		}
	end,
}

-- 8. LIGHTING
Handlers.Lighting = {
	get_settings = function()
		return {
			ClockTime = Lighting.ClockTime,
			TimeOfDay = Lighting.TimeOfDay,
			Brightness = Lighting.Brightness,
			Ambient = serializeValue(Lighting.Ambient),
			OutdoorAmbient = serializeValue(Lighting.OutdoorAmbient),
			ColorShift_Top = serializeValue(Lighting.ColorShift_Top),
			GlobalShadows = Lighting.GlobalShadows,
			ExposureCompensation = Lighting.ExposureCompensation,
			EnvironmentDiffuseScale = Lighting.EnvironmentDiffuseScale,
			EnvironmentSpecularScale = Lighting.EnvironmentSpecularScale,
			FogStart = Lighting.FogStart,
			FogEnd = Lighting.FogEnd,
			FogColor = serializeValue(Lighting.FogColor),
			Technology = tostring(Lighting.Technology),
		}
	end,
	set_settings = function(args)
		return withRecording("ZalvryxLighting", "Set Lighting Settings", function()
			for k, v in pairs(args.settings or args) do
				if k ~= "settings" then pcall(setPropertySmart, Lighting, k, v) end
			end
			return Handlers.Lighting.get_settings()
		end)
	end,
	set_time = function(args)
		return withRecording("ZalvryxTime", "Set Lighting Time", function()
			if args.clockTime ~= nil then Lighting.ClockTime = tonumber(args.clockTime) end
			if args.timeOfDay then Lighting.TimeOfDay = tostring(args.timeOfDay) end
			return { ClockTime = Lighting.ClockTime, TimeOfDay = Lighting.TimeOfDay }
		end)
	end,
	apply_preset = function(args)
		return withRecording("ZalvryxLightPreset", "Apply Lighting Preset", function()
			local p = tostring(args.preset or "day"):lower()
			local presets = {
				day = {
					lighting = { ClockTime = 14, Brightness = 2.5, Ambient = { 120, 120, 130 }, OutdoorAmbient = { 140, 145, 155 }, FogStart = 0, FogEnd = 100000, ExposureCompensation = 0 },
					atmo = { Density = 0.25, Offset = 0.2, Haze = 0, Color = { 199, 219, 255 } },
				},
				sunset = {
					lighting = { ClockTime = 17.8, Brightness = 2.1, Ambient = { 110, 70, 60 }, OutdoorAmbient = { 160, 100, 80 }, FogStart = 0, FogEnd = 1800, ExposureCompensation = 0.1 },
					atmo = { Density = 0.38, Offset = 0.15, Haze = 2.5, Color = { 255, 165, 110 }, Decay = { 180, 90, 60 }, Glare = 0.6 },
				},
				night = {
					lighting = { ClockTime = 2, Brightness = 0.8, Ambient = { 20, 25, 45 }, OutdoorAmbient = { 30, 38, 65 }, FogStart = 0, FogEnd = 1200, ExposureCompensation = -0.1 },
					atmo = { Density = 0.42, Offset = 0.1, Haze = 1.5, Color = { 20, 28, 52 }, Decay = { 10, 14, 28 } },
				},
				cyberpunk = {
					lighting = { ClockTime = 22.5, Brightness = 1.2, Ambient = { 45, 15, 70 }, OutdoorAmbient = { 20, 45, 85 }, FogStart = 0, FogEnd = 900, ExposureCompensation = 0.25 },
					atmo = { Density = 0.45, Offset = 0.1, Haze = 3, Color = { 45, 15, 80 }, Decay = { 15, 35, 70 } },
					bloom = { Intensity = 1.2, Size = 28, Threshold = 0.9 },
				},
				horror = {
					lighting = { ClockTime = 0, Brightness = 0.25, Ambient = { 10, 10, 12 }, OutdoorAmbient = { 15, 15, 20 }, FogStart = 10, FogEnd = 140, ExposureCompensation = -0.3 },
					atmo = { Density = 0.72, Offset = 0, Haze = 6, Color = { 12, 12, 16 }, Decay = { 5, 5, 8 } },
				},
				foggy = {
					lighting = { ClockTime = 9, Brightness = 1.4, Ambient = { 130, 135, 140 }, OutdoorAmbient = { 150, 155, 160 }, FogStart = 20, FogEnd = 250, ExposureCompensation = 0 },
					atmo = { Density = 0.62, Offset = 0.05, Haze = 8, Color = { 195, 205, 215 }, Decay = { 170, 180, 190 } },
				},
				realistic = {
					lighting = { ClockTime = 15, Brightness = 3, Ambient = { 60, 65, 75 }, OutdoorAmbient = { 90, 100, 115 }, EnvironmentDiffuseScale = 1, EnvironmentSpecularScale = 1, GlobalShadows = true, FogStart = 0, ExposureCompensation = 0.1 },
					atmo = { Density = 0.3, Offset = 0.25, Haze = 1, Color = { 210, 225, 245 }, Glare = 0.2 },
					bloom = { Intensity = 0.4, Size = 20, Threshold = 1.5 },
				},
				void = {
					lighting = { ClockTime = 0, Brightness = 0, Ambient = { 0, 0, 0 }, OutdoorAmbient = { 0, 0, 0 }, FogStart = 0, FogEnd = 60, ExposureCompensation = -0.5 },
					atmo = { Density = 0.85, Offset = 0, Haze = 10, Color = { 0, 0, 0 }, Decay = { 0, 0, 0 } },
				},
			}
			local cfg = presets[p]
			if not cfg then
				error("Unknown lighting preset '" .. p .. "'. Available: day, sunset, night, cyberpunk, horror, foggy, realistic, void")
			end
			for k, v in pairs(cfg.lighting) do
				pcall(setPropertySmart, Lighting, k, v)
			end
			-- Manage Atmosphere so haze/fog actually renders in modern Roblox Studio
			local atmo = Lighting:FindFirstChildOfClass("Atmosphere")
			if not atmo then
				atmo = Instance.new("Atmosphere")
				atmo.Name = "ZalvryxAtmosphere"
				atmo.Parent = Lighting
			end
			for k, v in pairs(cfg.atmo or {}) do
				pcall(setPropertySmart, atmo, k, v)
			end
			if cfg.bloom then
				local bloom = Lighting:FindFirstChild("ZalvryxBloom") or Instance.new("BloomEffect")
				bloom.Name = "ZalvryxBloom"
				bloom.Parent = Lighting
				for k, v in pairs(cfg.bloom) do pcall(setPropertySmart, bloom, k, v) end
			end
			return { applied = p, settings = Handlers.Lighting.get_settings() }
		end)
	end,
	add_effect = function(args)
		return withRecording("ZalvryxLightFX", "Add Lighting Effect", function()
			local cls = args.className or "BloomEffect"
			local name = args.name or cls
			local eff = Lighting:FindFirstChild(name)
			if not eff or eff.ClassName ~= cls then
				eff = Instance.new(cls)
				eff.Name = name
				eff.Parent = Lighting
			end
			for k, v in pairs(args.properties or {}) do
				setPropertySmart(eff, k, v)
			end
			return { path = getFullPath(eff), className = eff.ClassName }
		end)
	end,
	list_effects = function()
		local out = {}
		for _, c in ipairs(Lighting:GetChildren()) do
			table.insert(out, { name = c.Name, className = c.ClassName, path = getFullPath(c) })
		end
		return { count = #out, effects = out }
	end,
	clear_effects = function()
		return withRecording("ZalvryxClearLight", "Clear Lighting Effects", function()
			local n = 0
			for _, c in ipairs(Lighting:GetChildren()) do
				c:Destroy()
				n += 1
			end
			return { removedCount = n }
		end)
	end,
	add_light = function(args)
		return withRecording("ZalvryxAddLight", "Add Light", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local l = Instance.new(args.className or "PointLight")
			l.Name = args.name or l.ClassName
			if args.color then l.Color = parseColor3(args.color) end
			if args.brightness ~= nil then l.Brightness = args.brightness end
			if args.range ~= nil then l.Range = args.range end
			if args.shadows ~= nil then l.Shadows = args.shadows end
			l.Parent = parentInst
			return { path = getFullPath(l) }
		end)
	end,
}

-- 9. UI
local function createUiNode(spec, parentInst)
	local inst = Instance.new(spec.className or "Frame")
	inst.Name = spec.name or inst.ClassName
	for k, v in pairs(spec.properties or {}) do
		setPropertySmart(inst, k, v)
	end
	if spec.cornerRadius then
		local c = Instance.new("UICorner")
		c.CornerRadius = UDim.new(0, tonumber(spec.cornerRadius) or 8)
		c.Parent = inst
	end
	if type(spec.stroke) == "table" then
		local st = Instance.new("UIStroke")
		if spec.stroke.color then st.Color = parseColor3(spec.stroke.color) end
		if spec.stroke.thickness then st.Thickness = spec.stroke.thickness end
		if spec.stroke.transparency then st.Transparency = spec.stroke.transparency end
		st.Parent = inst
	end
	if spec.padding then
		local pad = Instance.new("UIPadding")
		local px = tonumber(spec.padding) or 8
		pad.PaddingTop = UDim.new(0, px)
		pad.PaddingBottom = UDim.new(0, px)
		pad.PaddingLeft = UDim.new(0, px)
		pad.PaddingRight = UDim.new(0, px)
		pad.Parent = inst
	end
	inst.Parent = parentInst
	for _, childSpec in ipairs(spec.children or {}) do
		createUiNode(childSpec, inst)
	end
	return inst
end

Handlers.UI = {
	create_screen_gui = function(args)
		return withRecording("ZalvryxScreenGui", "Create ScreenGui", function()
			local parentInst = resolveOptionalParent(args.parent, StarterGui)
			local gui = Instance.new("ScreenGui")
			gui.Name = args.name or "ZalvryxUI"
			gui.ResetOnSpawn = args.resetOnSpawn == true
			gui.IgnoreGuiInset = args.ignoreGuiInset ~= false
			if args.displayOrder then gui.DisplayOrder = args.displayOrder end
			gui.Parent = parentInst
			return { path = getFullPath(gui) }
		end)
	end,
	create_billboard_gui = function(args)
		return withRecording("ZalvryxBillboard", "Create BillboardGui", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local bg = Instance.new("BillboardGui")
			bg.Name = args.name or "BillboardGui"
			bg.Size = parseUDim2(args.size, UDim2.new(4, 0, 1.2, 0))
			bg.StudsOffset = parseVector3(args.studsOffset, Vector3.new(0, 3, 0))
			bg.MaxDistance = tonumber(args.maxDistance) or 80
			bg.AlwaysOnTop = args.alwaysOnTop ~= false
			bg.Parent = parentInst
			if args.text then
				createUiNode({
					className = "TextLabel", name = "Label",
					properties = { Size = { 1, 0, 1, 0 }, BackgroundTransparency = 1, Text = tostring(args.text), TextColor3 = "#FFFFFF", TextScaled = true, Font = "Enum.Font.GothamBold" },
				}, bg)
			end
			return { path = getFullPath(bg) }
		end)
	end,
	create_surface_gui = function(args)
		return withRecording("ZalvryxSurfaceGui", "Create SurfaceGui", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local sg = Instance.new("SurfaceGui")
			sg.Name = args.name or "SurfaceGui"
			if args.face then setPropertySmart(sg, "Face", args.face) end
			if args.pixelsPerStud then sg.PixelsPerStud = tonumber(args.pixelsPerStud) end
			sg.Parent = parentInst
			if args.text then
				createUiNode({
					className = "TextLabel", name = "DisplayText",
					properties = { Size = { 1, 0, 1, 0 }, BackgroundColor3 = "#111827", Text = tostring(args.text), TextColor3 = "#FFFFFF", TextScaled = true, Font = "Enum.Font.GothamBold" },
				}, sg)
			end
			return { path = getFullPath(sg) }
		end)
	end,
	create_responsive_grid = function(args)
		return withRecording("ZalvryxUIGrid", "Create Responsive UI Grid", function()
			local parentInst = resolveOptionalParent(args.parent, StarterGui)
			local sf = Instance.new("ScrollingFrame")
			sf.Name = args.name or "ResponsiveGrid"
			sf.Size = parseUDim2(args.size, UDim2.new(0.8, 0, 0.7, 0))
			sf.Position = parseUDim2(args.position, UDim2.new(0.1, 0, 0.15, 0))
			sf.BackgroundColor3 = Color3.fromRGB(20, 24, 34)
			sf.BorderSizePixel = 0
			sf.AutomaticCanvasSize = Enum.AutomaticSize.Y
			sf.CanvasSize = UDim2.new(0, 0, 0, 0)
			sf.ScrollBarThickness = 6
			sf.Parent = parentInst
			Instance.new("UICorner", sf).CornerRadius = UDim.new(0, 12)
			local pad = Instance.new("UIPadding", sf)
			pad.PaddingTop = UDim.new(0, 12); pad.PaddingBottom = UDim.new(0, 12)
			pad.PaddingLeft = UDim.new(0, 12); pad.PaddingRight = UDim.new(0, 12)
			local grid = Instance.new("UIGridLayout", sf)
			grid.CellSize = parseUDim2(args.cellSize, UDim2.new(0, 110, 0, 110))
			grid.CellPadding = parseUDim2(args.cellPadding, UDim2.new(0, 10, 0, 10))
			grid.SortOrder = Enum.SortOrder.LayoutOrder
			local itemCount = math.clamp(tonumber(args.itemCount) or 0, 0, 100)
			for i = 1, itemCount do
				createUiNode({
					className = "Frame", name = "Slot_" .. i, cornerRadius = 8,
					stroke = { color = "#334155", thickness = 1 },
					properties = { BackgroundColor3 = "#1E293B", LayoutOrder = i },
					children = {
						{ className = "TextLabel", name = "Title", properties = { Size = { 1, 0, 1, 0 }, BackgroundTransparency = 1, Text = "Item " .. i, TextColor3 = "#E2E8F0", Font = "Enum.Font.GothamMedium", TextSize = 14 } },
					},
				}, sf)
			end
			return { path = getFullPath(sf), itemCount = itemCount }
		end)
	end,
	create_element = function(args)
		return withRecording("ZalvryxUIEl", "Create UI Element", function()
			local parentInst = resolveOptionalParent(args.parent, StarterGui)
			local el = createUiNode(args, parentInst)
			return { path = getFullPath(el), className = el.ClassName }
		end)
	end,
	create_tree = function(args)
		return withRecording("ZalvryxUITree", "Create UI Tree", function()
			local parentInst = resolveOptionalParent(args.parent, StarterGui)
			local root = createUiNode(args.tree or {}, parentInst)
			return { path = getFullPath(root) }
		end)
	end,
	add_modifier = function(args)
		return withRecording("ZalvryxUIMod", "Add UI Modifier", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local m = Instance.new(args.className or "UICorner")
			if args.name then m.Name = args.name end
			for k, v in pairs(args.properties or {}) do setPropertySmart(m, k, v) end
			m.Parent = parentInst
			return { path = getFullPath(m) }
		end)
	end,
	apply_theme = function(args)
		return withRecording("ZalvryxUITheme", "Apply UI Theme", function()
			local root, err = resolvePath(args.path)
			if not root then error(err) end
			local themeKey = tostring(args.theme or "dark"):lower()
			local themes = {
				dark = { bg = Color3.fromRGB(20, 22, 28), card = Color3.fromRGB(30, 33, 42), text = Color3.fromRGB(240, 242, 248), accent = Color3.fromRGB(99, 102, 241) },
				light = { bg = Color3.fromRGB(245, 247, 250), card = Color3.fromRGB(255, 255, 255), text = Color3.fromRGB(24, 28, 36), accent = Color3.fromRGB(59, 130, 246) },
				neon = { bg = Color3.fromRGB(10, 10, 18), card = Color3.fromRGB(18, 16, 32), text = Color3.fromRGB(0, 255, 220), accent = Color3.fromRGB(255, 0, 180) },
				glass = { bg = Color3.fromRGB(25, 30, 40), card = Color3.fromRGB(40, 48, 65), text = Color3.fromRGB(255, 255, 255), accent = Color3.fromRGB(120, 180, 255) },
				midnight = { bg = Color3.fromRGB(11, 15, 25), card = Color3.fromRGB(17, 24, 39), text = Color3.fromRGB(229, 231, 235), accent = Color3.fromRGB(16, 185, 129) },
			}
			local th = themes[themeKey] or themes.dark
			local updated = 0
			for _, d in ipairs(root:GetDescendants()) do
				if d:IsA("TextButton") then
					d.BackgroundColor3 = th.accent; d.TextColor3 = Color3.new(1, 1, 1); updated += 1
				elseif d:IsA("TextLabel") or d:IsA("TextBox") then
					d.TextColor3 = th.text; updated += 1
				elseif d:IsA("Frame") then
					d.BackgroundColor3 = th.card
					if themeKey == "glass" then d.BackgroundTransparency = 0.25 end
					updated += 1
				end
			end
			return { theme = themeKey, updatedCount = updated }
		end)
	end,
	create_hud_template = function(args)
		return withRecording("ZalvryxHUD", "Create HUD Template", function()
			local parentInst = resolveOptionalParent(args.parent, StarterGui)
			local tpl = tostring(args.template or "topbar"):lower()
			local gui = Instance.new("ScreenGui")
			gui.Name = args.name or ("HUD_" .. tpl)
			gui.ResetOnSpawn = false
			gui.IgnoreGuiInset = true
			gui.Parent = parentInst

			if tpl == "topbar" then
				createUiNode({
					className = "Frame", name = "TopBar", cornerRadius = 12, padding = 10,
					stroke = { color = "#3B82F6", thickness = 1.5, transparency = 0.4 },
					properties = { Size = { 0, 420, 0, 48 }, Position = { 0.5, -210, 0, 16 }, BackgroundColor3 = "#14161E", BackgroundTransparency = 0.15 },
					children = {
						{ className = "TextLabel", name = "Title", properties = { Size = { 1, 0, 1, 0 }, BackgroundTransparency = 1, Text = "ZULVAKO HUD", TextColor3 = "#FFFFFF", TextScaled = true, Font = "Enum.Font.GothamBold" } },
					},
				}, gui)
			elseif tpl == "stats_panel" then
				createUiNode({
					className = "Frame", name = "StatsPanel", cornerRadius = 12, padding = 12,
					stroke = { color = "#6366F1", thickness = 1.5 },
					properties = { Size = { 0, 240, 0, 140 }, Position = { 0, 20, 1, -160 }, BackgroundColor3 = "#111827", BackgroundTransparency = 0.1 },
					children = {
						{ className = "UIListLayout", properties = { Padding = { 0, 8 } } },
						{ className = "TextLabel", name = "CoinsLabel", properties = { Size = { 1, 0, 0, 32 }, BackgroundTransparency = 1, Text = "Coins: 0", TextColor3 = "#FBBF24", TextXAlignment = "Left", Font = "Enum.Font.GothamBold", TextSize = 20 } },
						{ className = "TextLabel", name = "LevelLabel", properties = { Size = { 1, 0, 0, 32 }, BackgroundTransparency = 1, Text = "Level: 1", TextColor3 = "#34D399", TextXAlignment = "Left", Font = "Enum.Font.GothamBold", TextSize = 20 } },
					},
				}, gui)
			elseif tpl == "notification_toast" then
				createUiNode({
					className = "Frame", name = "Toast", cornerRadius = 10, padding = 12,
					stroke = { color = "#22C55E", thickness = 1.5 },
					properties = { Size = { 0, 320, 0, 64 }, Position = { 1, -340, 1, -84 }, BackgroundColor3 = "#0F172A", BackgroundTransparency = 0.08 },
					children = {
						{ className = "TextLabel", name = "Message", properties = { Size = { 1, 0, 1, 0 }, BackgroundTransparency = 1, Text = "Achievement Unlocked!", TextColor3 = "#F8FAFC", TextXAlignment = "Left", Font = "Enum.Font.GothamBold", TextSize = 16 } },
					},
				}, gui)
			elseif tpl == "shop_modal" then
				createUiNode({
					className = "Frame", name = "ShopModal", cornerRadius = 16, padding = 16,
					stroke = { color = "#6366F1", thickness = 2 },
					properties = { Size = { 0, 560, 0, 380 }, Position = { 0.5, -280, 0.5, -190 }, BackgroundColor3 = "#0F172A" },
					children = {
						{ className = "TextLabel", name = "Title", properties = { Size = { 1, -40, 0, 36 }, BackgroundTransparency = 1, Text = "ITEM SHOP", TextColor3 = "#FFFFFF", TextXAlignment = "Left", Font = "Enum.Font.GothamBold", TextSize = 24 } },
						{ className = "TextButton", name = "CloseBtn", cornerRadius = 8, properties = { Size = { 0, 32, 0, 32 }, Position = { 1, -32, 0, 0 }, BackgroundColor3 = "#EF4444", Text = "X", TextColor3 = "#FFFFFF", Font = "Enum.Font.GothamBold", TextSize = 16 } },
						{ className = "ScrollingFrame", name = "ItemsGrid", properties = { Size = { 1, 0, 1, -48 }, Position = { 0, 0, 0, 48 }, BackgroundTransparency = 1, AutomaticCanvasSize = "Y" }, children = {
							{ className = "UIGridLayout", properties = { CellSize = { 0, 160, 0, 140 }, CellPadding = { 0, 10, 0, 10 } } },
						} },
					},
				}, gui)
			else -- main_menu
				createUiNode({
					className = "Frame", name = "MainMenu",
					properties = { Size = { 1, 0, 1, 0 }, BackgroundColor3 = "#0B0F1A", BackgroundTransparency = 0.15 },
					children = {
						{ className = "Frame", name = "MenuCard", cornerRadius = 16, padding = 24, stroke = { color = "#6366F1", thickness = 2 }, properties = { Size = { 0, 360, 0, 320 }, Position = { 0.5, -180, 0.5, -160 }, BackgroundColor3 = "#111827" }, children = {
							{ className = "UIListLayout", properties = { Padding = { 0, 14 }, HorizontalAlignment = "Center", VerticalAlignment = "Center" } },
							{ className = "TextLabel", name = "GameTitle", properties = { Size = { 1, 0, 0, 48 }, BackgroundTransparency = 1, Text = "GAME TITLE", TextColor3 = "#FFFFFF", Font = "Enum.Font.GothamBlack", TextSize = 32 } },
							{ className = "TextButton", name = "PlayButton", cornerRadius = 10, properties = { Size = { 0.9, 0, 0, 48 }, BackgroundColor3 = "#22C55E", Text = "PLAY", TextColor3 = "#FFFFFF", Font = "Enum.Font.GothamBold", TextSize = 20 } },
							{ className = "TextButton", name = "SettingsButton", cornerRadius = 10, properties = { Size = { 0.9, 0, 0, 44 }, BackgroundColor3 = "#334155", Text = "SETTINGS", TextColor3 = "#E2E8F0", Font = "Enum.Font.GothamBold", TextSize = 16 } },
						} },
					},
				}, gui)
			end
			return { path = getFullPath(gui), template = tpl }
		end)
	end,
	list_guis = function()
		local out = {}
		for _, d in ipairs(getSafeDescendants(game)) do
			if d:IsA("LayerCollector") then
				table.insert(out, { name = d.Name, className = d.ClassName, path = getFullPath(d), enabled = d.Enabled })
			end
		end
		return { count = #out, guis = out }
	end,
	toggle_visibility = function(args)
		return withRecording("ZalvryxUIToggle", "Toggle UI Visibility", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			if inst:IsA("LayerCollector") then
				if args.visible ~= nil then inst.Enabled = (args.visible == true) else inst.Enabled = not inst.Enabled end
				return { path = getFullPath(inst), enabled = inst.Enabled }
			elseif inst:IsA("GuiObject") then
				if args.visible ~= nil then inst.Visible = (args.visible == true) else inst.Visible = not inst.Visible end
				return { path = getFullPath(inst), visible = inst.Visible }
			end
			error("Instance is not a GuiObject or LayerCollector")
		end)
	end,
	inspect_layout = function(args)
		local inst, err = resolvePath(args.path)
		if not inst then error(err) end
		local out = {}
		for _, d in ipairs(inst:GetDescendants()) do
			if d:IsA("GuiObject") then
				table.insert(out, {
					path = getFullPath(d),
					className = d.ClassName,
					absPos = serializeValue(d.AbsolutePosition),
					absSize = serializeValue(d.AbsoluteSize),
					anchorPoint = serializeValue(d.AnchorPoint),
					visible = d.Visible,
					zIndex = d.ZIndex,
				})
			end
		end
		return { count = #out, elements = out }
	end,
}

-- 10. ASSETS
Handlers.Assets = {
	insert_asset = function(args)
		return withRecording("ZalvryxInsertAsset", "Insert Asset", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local numId = tonumber(tostring(args.assetId):match("%d+"))
			if not numId then error("Invalid assetId") end
			local ok, model = pcall(function() return InsertService:LoadAsset(numId) end)
			if not ok or not model then
				return Handlers.Assets.insert_model(args)
			end
			local inserted = {}
			for _, child in ipairs(model:GetChildren()) do
				if args.name then child.Name = args.name end
				if args.position and child:IsA("PVInstance") then
					child:PivotTo(CFrame.new(parseVector3(args.position)) * child:GetPivot().Rotation)
				end
				child.Parent = parentInst
				table.insert(inserted, getFullPath(child))
			end
			model:Destroy()
			return { assetId = numId, paths = inserted }
		end)
	end,
	insert_model = function(args)
		return withRecording("ZalvryxInsertModel", "Insert Model", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local assetUrl = normalizeAssetId(args.assetId)
			local ok, objs = pcall(function() return game:GetObjects(assetUrl) end)
			if not ok or type(objs) ~= "table" or #objs == 0 then
				error("Failed to load asset " .. assetUrl .. ": " .. tostring(objs))
			end
			local inserted = {}
			for _, obj in ipairs(objs) do
				if args.name then obj.Name = args.name end
				if args.position and obj:IsA("PVInstance") then
					obj:PivotTo(CFrame.new(parseVector3(args.position)) * obj:GetPivot().Rotation)
				end
				obj.Parent = parentInst
				table.insert(inserted, getFullPath(obj))
			end
			return { assetUrl = assetUrl, count = #inserted, paths = inserted }
		end)
	end,
	create_mesh_part = function(args)
		return withRecording("ZalvryxMeshPart", "Create MeshPart", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local meshId = normalizeAssetId(args.meshId)
			local ok, mp = pcall(function()
				return InsertService:CreateMeshPartAsync(meshId, Enum.CollisionFidelity.Default, Enum.RenderFidelity.Automatic)
			end)
			if not ok or not mp then
				mp = Instance.new("Part")
				local sm = Instance.new("SpecialMesh")
				sm.MeshType = Enum.MeshType.FileMesh
				sm.MeshId = meshId
				if args.textureId then sm.TextureId = normalizeAssetId(args.textureId) end
				sm.Parent = mp
			else
				if args.textureId then mp.TextureID = normalizeAssetId(args.textureId) end
			end
			mp.Name = args.name or "MeshPart"
			mp.Anchored = true
			if args.position then mp.Position = parseVector3(args.position) end
			if args.size then mp.Size = parseVector3(args.size) end
			mp.Parent = parentInst
			return { path = getFullPath(mp), className = mp.ClassName }
		end)
	end,
	create_surface_appearance = function(args)
		return withRecording("ZalvryxSurfaceAppearance", "Create SurfaceAppearance", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local sa = parentInst:FindFirstChildOfClass("SurfaceAppearance") or Instance.new("SurfaceAppearance")
			if args.name then sa.Name = args.name end
			if args.colorMap then sa.ColorMap = normalizeAssetId(args.colorMap) end
			if args.normalMap then sa.NormalMap = normalizeAssetId(args.normalMap) end
			if args.metalnessMap then sa.MetalnessMap = normalizeAssetId(args.metalnessMap) end
			if args.roughnessMap then sa.RoughnessMap = normalizeAssetId(args.roughnessMap) end
			if args.alphaMode then setPropertySmart(sa, "AlphaMode", args.alphaMode) end
			sa.Parent = parentInst
			return { path = getFullPath(sa), parent = getFullPath(parentInst) }
		end)
	end,
	apply_pbr_bundle = function(args)
		return withRecording("ZalvryxPBRBundle", "Apply PBR Bundle", function()
			local target, err = resolvePath(args.path)
			if not target then error(err) end
			local meshes = {}
			if target:IsA("MeshPart") then table.insert(meshes, target) end
			for _, d in ipairs(target:GetDescendants()) do
				if d:IsA("MeshPart") then table.insert(meshes, d) end
			end
			if #meshes == 0 then error("No MeshPart found at " .. getFullPath(target)) end
			local applied = {}
			for _, mp in ipairs(meshes) do
				local sa = mp:FindFirstChildOfClass("SurfaceAppearance") or Instance.new("SurfaceAppearance")
				if args.colorMap then sa.ColorMap = normalizeAssetId(args.colorMap) end
				if args.normalMap then sa.NormalMap = normalizeAssetId(args.normalMap) end
				if args.metalnessMap then sa.MetalnessMap = normalizeAssetId(args.metalnessMap) end
				if args.roughnessMap then sa.RoughnessMap = normalizeAssetId(args.roughnessMap) end
				if args.alphaMode then setPropertySmart(sa, "AlphaMode", args.alphaMode) end
				sa.Parent = mp
				table.insert(applied, getFullPath(mp))
			end
			return { appliedCount = #applied, meshes = applied }
		end)
	end,
	create_decal = function(args)
		return withRecording("ZalvryxDecal", "Create Decal", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local d = Instance.new("Decal")
			d.Name = args.name or "Decal"
			d.Texture = normalizeAssetId(args.texture)
			if args.face then setPropertySmart(d, "Face", args.face) end
			if args.transparency then d.Transparency = args.transparency end
			d.Parent = parentInst
			return { path = getFullPath(d) }
		end)
	end,
	create_texture = function(args)
		return withRecording("ZalvryxTexture", "Create Texture", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local t = Instance.new("Texture")
			t.Name = args.name or "Texture"
			t.Texture = normalizeAssetId(args.texture)
			if args.face then setPropertySmart(t, "Face", args.face) end
			if args.studsPerTileU then t.StudsPerTileU = args.studsPerTileU end
			if args.studsPerTileV then t.StudsPerTileV = args.studsPerTileV end
			t.Parent = parentInst
			return { path = getFullPath(t) }
		end)
	end,
	create_sound = function(args)
		return withRecording("ZalvryxSound", "Create Sound", function()
			local parentInst = resolveOptionalParent(args.parent, SoundService)
			local s = Instance.new("Sound")
			s.Name = args.name or "Sound"
			s.SoundId = normalizeAssetId(args.soundId)
			if args.volume ~= nil then s.Volume = args.volume end
			if args.looped ~= nil then s.Looped = args.looped end
			if args.playbackSpeed ~= nil then s.PlaybackSpeed = args.playbackSpeed end
			s.Parent = parentInst
			return { path = getFullPath(s), soundId = s.SoundId }
		end)
	end,
	play_sound_preview = function(args)
		local s, err = resolvePath(args.path)
		if not s or not s:IsA("Sound") then error(err or "Not a Sound") end
		SoundService:PlayLocalSound(s)
		return { playing = getFullPath(s) }
	end,
	stop_sound_preview = function(args)
		local s, err = resolvePath(args.path)
		if not s or not s:IsA("Sound") then error(err or "Not a Sound") end
		s:Stop()
		return { stopped = getFullPath(s) }
	end,
	list_sounds = function()
		local out = {}
		for _, d in ipairs(getSafeDescendants(game)) do
			if d:IsA("Sound") then
				table.insert(out, { path = getFullPath(d), soundId = d.SoundId, volume = d.Volume, looped = d.Looped })
			end
		end
		return { count = #out, sounds = out }
	end,
	create_sound_group = function(args)
		return withRecording("ZalvryxSoundGroup", "Create SoundGroup", function()
			local sg = Instance.new("SoundGroup")
			sg.Name = args.name or "SFX"
			sg.Volume = tonumber(args.volume) or 0.5
			local createdEffects = {}
			for _, effClass in ipairs(args.effects or {}) do
				local ok, eff = pcall(Instance.new, tostring(effClass))
				if ok and eff then
					eff.Parent = sg
					table.insert(createdEffects, eff.ClassName)
				end
			end
			sg.Parent = SoundService
			return { path = getFullPath(sg), volume = sg.Volume, effects = createdEffects }
		end)
	end,
	list_asset_ids = function(args)
		local root, err = resolvePath(args.root or "game")
		if not root then error(err) end
		local assetProps = { "MeshId", "TextureID", "TextureId", "Texture", "SoundId", "Image", "AnimationId", "ShirtTemplate", "PantsTemplate" }
		local found = {}
		for _, d in ipairs(getSafeDescendants(root)) do
			for _, prop in ipairs(assetProps) do
				local ok, val = pcall(function() return d[prop] end)
				if ok and type(val) == "string" and val ~= "" then
					table.insert(found, { path = getFullPath(d), property = prop, value = val })
				end
			end
		end
		return { count = #found, assets = found }
	end,
	replace_asset_id = function(args)
		return withRecording("ZalvryxReplaceAsset", "Replace Asset ID", function()
			local oldId = tostring(args.oldId or "")
			if oldId == "" then error("oldId cannot be empty") end
			local root, err = resolvePath(args.root or "game")
			if not root then error(err) end
			local newId = normalizeAssetId(args.newId)
			local assetProps = { "MeshId", "TextureID", "TextureId", "Texture", "SoundId", "Image", "AnimationId", "ShirtTemplate", "PantsTemplate" }
			local count = 0
			local skippedReadOnly = 0
			for _, d in ipairs(getSafeDescendants(root)) do
				for _, prop in ipairs(assetProps) do
					local ok, val = pcall(function() return d[prop] end)
					if ok and type(val) == "string" and val:find(oldId, 1, true) then
						local okWrite = pcall(function() d[prop] = newId end)
						if okWrite then count += 1 else skippedReadOnly += 1 end
					end
				end
			end
			return { replacedCount = count, skippedReadOnly = skippedReadOnly }
		end)
	end,
}

-- 11. PHYSICS
local PART_BASED_JOINTS = { WeldConstraint = true, Weld = true, Motor6D = true, Snap = true, NoCollisionConstraint = true }
local SINGLE_ATT_CONSTRAINTS = { LinearVelocity = true, VectorForce = true, AngularVelocity = true, Torque = true }

Handlers.Physics = {
	create_constraint = function(args)
		return withRecording("ZalvryxConstraint", "Create Constraint", function()
			local p0, err0 = resolvePath(args.part0)
			if not p0 then error(err0) end
			local cls = args.className or "WeldConstraint"
			local c = Instance.new(cls)
			c.Name = args.name or cls

			if PART_BASED_JOINTS[cls] then
				local p1, err1 = resolvePath(args.part1)
				if not p1 then error(err1 or "part1 is required for " .. cls) end
				c.Part0 = p0
				c.Part1 = p1
			elseif SINGLE_ATT_CONSTRAINTS[cls] then
				local a0 = Instance.new("Attachment")
				a0.Name = cls .. "_Att0"
				a0.Parent = p0
				c.Attachment0 = a0
			else
				local p1, err1 = resolvePath(args.part1)
				if not p1 then error(err1 or "part1 is required for " .. cls) end
				local a0 = Instance.new("Attachment"); a0.Name = cls .. "_Att0"; a0.Parent = p0
				local a1 = Instance.new("Attachment"); a1.Name = cls .. "_Att1"; a1.Parent = p1
				c.Attachment0 = a0
				c.Attachment1 = a1
			end
			for k, v in pairs(args.properties or {}) do setPropertySmart(c, k, v) end
			c.Parent = p0
			return { path = getFullPath(c), className = cls }
		end)
	end,
	weld_parts = function(args)
		args.className = "WeldConstraint"
		return Handlers.Physics.create_constraint(args)
	end,
	create_attachment = function(args)
		return withRecording("ZalvryxAtt", "Create Attachment", function()
			local p, err = resolvePath(args.parent)
			if not p then error(err) end
			local a = Instance.new("Attachment")
			a.Name = args.name or "Attachment"
			if args.position then a.Position = parseVector3(args.position) end
			if args.orientation then a.Orientation = parseVector3(args.orientation) end
			a.Parent = p
			return { path = getFullPath(a) }
		end)
	end,
	list_collision_groups = function()
		return { groups = PhysicsService:GetRegisteredCollisionGroups() }
	end,
	register_collision_group = function(args)
		PhysicsService:RegisterCollisionGroup(args.name)
		return { registered = args.name }
	end,
	set_collision_group = function(args)
		return withRecording("ZalvryxColGroup", "Set CollisionGroup", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local n = 0
			if inst:IsA("BasePart") then inst.CollisionGroup = args.groupName; n = 1 end
			for _, d in ipairs(inst:GetDescendants()) do
				if d:IsA("BasePart") then d.CollisionGroup = args.groupName; n += 1 end
			end
			return { updatedCount = n, groupName = args.groupName }
		end)
	end,
	set_groups_collidable = function(args)
		PhysicsService:CollisionGroupSetCollidable(args.groupA, args.groupB, args.collidable == true)
		return { groupA = args.groupA, groupB = args.groupB, collidable = args.collidable == true }
	end,
	set_physical_properties = function(args)
		return withRecording("ZalvryxPhysProps", "Set PhysicalProperties", function()
			local inst, err = resolvePath(args.path)
			if not inst or not inst:IsA("BasePart") then error(err or "Not a BasePart") end
			inst.CustomPhysicalProperties = PhysicalProperties.new(
				args.density or 0.7, args.friction or 0.3, args.elasticity or 0.5,
				args.frictionWeight or 1, args.elasticityWeight or 1
			)
			return { path = getFullPath(inst), physicalProperties = serializeValue(inst.CustomPhysicalProperties) }
		end)
	end,
	create_spawn_location = function(args)
		return withRecording("ZalvryxSpawn", "Create SpawnLocation", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local sp = Instance.new("SpawnLocation")
			sp.Name = args.name or "SpawnLocation"
			sp.Anchored = true
			sp.Position = parseVector3(args.position, Vector3.new(0, 1, 0))
			sp.Size = parseVector3(args.size, Vector3.new(6, 1, 6))
			if args.neutral ~= nil then sp.Neutral = args.neutral end
			if args.teamColor then sp.TeamColor = BrickColor.new(args.teamColor) end
			if args.duration ~= nil then sp.Duration = args.duration end
			sp.Parent = parentInst
			return { path = getFullPath(sp) }
		end)
	end,
	set_network_owner_script = function(args)
		return withRecording("ZalvryxNetOwner", "Create NetworkOwner Script", function()
			local inst, err = resolvePath(args.path)
			if not inst then error(err) end
			local s = Instance.new("Script")
			s.Name = "NetworkOwnershipController"
			local setLine = args.owner == "server" and "p:SetNetworkOwner(nil)" or "p:SetNetworkOwnershipAuto()"
			s.Source = table.concat({
				"local root = script.Parent",
				"local function apply(p)",
				"\tif p:IsA('BasePart') and not p.Anchored then pcall(function() " .. setLine .. " end) end",
				"end",
				"apply(root)",
				"for _, d in ipairs(root:GetDescendants()) do apply(d) end",
			}, "\n") .. "\n"
			s.Parent = inst
			return { path = getFullPath(s) }
		end)
	end,
}

-- 12. SELECTION & CAMERA & HISTORY
Handlers.Selection = {
	get = function()
		local out = {}
		for _, inst in ipairs(Selection:Get()) do
			table.insert(out, { name = inst.Name, className = inst.ClassName, path = getFullPath(inst) })
		end
		return { count = #out, selection = out }
	end,
	set = function(args)
		local list = {}
		for _, p in ipairs(args.paths or {}) do
			local inst = resolvePath(p)
			if inst then table.insert(list, inst) end
		end
		Selection:Set(list)
		return { count = #list }
	end,
	add = function(args)
		local list = Selection:Get()
		for _, p in ipairs(args.paths or {}) do
			local inst = resolvePath(p)
			if inst then table.insert(list, inst) end
		end
		Selection:Set(list)
		return { count = #list }
	end,
	clear = function()
		Selection:Set({})
		return { cleared = true }
	end,
	select_by_class = function(args)
		local root, err = resolvePath(args.root or "workspace")
		if not root then error(err) end
		local list = {}
		for _, d in ipairs(getSafeDescendants(root)) do
			if d:IsA(args.className) then table.insert(list, d) end
		end
		Selection:Set(list)
		return { count = #list }
	end,
	select_by_tag = function(args)
		local list = CollectionService:GetTagged(args.tag)
		Selection:Set(list)
		return { count = #list }
	end,
	focus_camera = function(args)
		local cam = workspace.CurrentCamera
		if not cam then error("Workspace.CurrentCamera is nil") end
		local target
		if args.path then
			local err
			target, err = resolvePath(args.path)
			if not target then error(err) end
		else
			target = Selection:Get()[1]
		end
		if not target then error("No target instance or selection to focus") end
		local cf, size = getBounds(target)
		local dist = tonumber(args.distance) or math.max(size.Magnitude * 1.6, 12)
		local camPos = cf.Position + Vector3.new(dist * 0.7, dist * 0.5, dist * 0.7)
		cam.CFrame = CFrame.lookAt(camPos, cf.Position)
		return { camera = serializeValue(cam.CFrame) }
	end,
	get_camera = function()
		local cam = workspace.CurrentCamera
		if not cam then error("Workspace.CurrentCamera is nil") end
		return {
			cframe = serializeValue(cam.CFrame),
			position = serializeValue(cam.CFrame.Position),
			lookVector = serializeValue(cam.CFrame.LookVector),
			fov = cam.FieldOfView,
		}
	end,
	set_camera = function(args)
		local cam = workspace.CurrentCamera
		if not cam then error("Workspace.CurrentCamera is nil") end
		local pos = parseVector3(args.position, cam.CFrame.Position)
		if args.lookAt then
			local target = parseVector3(args.lookAt)
			if (target - pos).Magnitude > 1e-4 then
				cam.CFrame = CFrame.lookAt(pos, target)
			else
				cam.CFrame = CFrame.new(pos)
			end
		else
			cam.CFrame = CFrame.new(pos)
		end
		if args.fov then cam.FieldOfView = tonumber(args.fov) end
		return Handlers.Selection.get_camera()
	end,
	bookmark_camera = function(args)
		local cam = workspace.CurrentCamera
		if not cam then error("Workspace.CurrentCamera is nil") end
		local name = tostring(args.name or "default")
		state.cameraBookmarks[name] = cam.CFrame
		return { bookmarked = name, cframe = serializeValue(cam.CFrame) }
	end,
	goto_camera_bookmark = function(args)
		local cam = workspace.CurrentCamera
		if not cam then error("Workspace.CurrentCamera is nil") end
		local name = tostring(args.name or "default")
		local cf = state.cameraBookmarks[name]
		if not cf then error("Camera bookmark '" .. name .. "' not found") end
		cam.CFrame = cf
		return { restored = name, cframe = serializeValue(cf) }
	end,
	undo = function()
		ChangeHistoryService:Undo()
		return { undone = true }
	end,
	redo = function()
		ChangeHistoryService:Redo()
		return { redone = true }
	end,
	set_waypoint = function(args)
		ChangeHistoryService:SetWaypoint(tostring(args.name or "Zalvryx Waypoint"))
		return { waypoint = args.name or "Zalvryx Waypoint" }
	end,
	begin_recording = function(args)
		if state.activeRecording then
			pcall(function() ChangeHistoryService:FinishRecording(state.activeRecording, Enum.FinishRecordingOperation.Cancel) end)
			state.activeRecording = nil
		end
		local rec = ChangeHistoryService:TryBeginRecording(args.name or "ZalvryxOp", args.displayName or "Zulvako MCP Operation")
		state.activeRecording = rec
		return { recordingStarted = rec ~= nil }
	end,
	finish_recording = function(args)
		if not state.activeRecording then return { finished = false, reason = "No active recording" } end
		local op = (args.commit ~= false) and Enum.FinishRecordingOperation.Commit or Enum.FinishRecordingOperation.Cancel
		ChangeHistoryService:FinishRecording(state.activeRecording, op)
		state.activeRecording = nil
		return { finished = true, committed = args.commit ~= false }
	end,
}

-- 13. PLAYTEST & GAME SYSTEMS & AUDITS
Handlers.Playtest = {
	list_remotes = function()
		local out = {}
		for _, d in ipairs(getSafeDescendants(game)) do
			if d:IsA("RemoteEvent") or d:IsA("RemoteFunction") or d:IsA("BindableEvent") or d:IsA("BindableFunction") or d:IsA("UnreliableRemoteEvent") then
				table.insert(out, { name = d.Name, className = d.ClassName, path = getFullPath(d) })
			end
		end
		return { count = #out, remotes = out }
	end,
	create_remote = function(args)
		return withRecording("ZalvryxRemote", "Create Remote", function()
			local parentInst = resolveOptionalParent(args.parent, ReplicatedStorage)
			if args.createFolder then
				local folder = parentInst:FindFirstChild("Remotes")
				if not folder then
					folder = Instance.new("Folder")
					folder.Name = "Remotes"
					folder.Parent = parentInst
				end
				parentInst = folder
			end
			local r = Instance.new(args.className or "RemoteEvent")
			r.Name = args.name or "NewRemote"
			r.Parent = parentInst
			return { path = getFullPath(r), className = r.ClassName }
		end)
	end,
	create_team = function(args)
		return withRecording("ZalvryxTeam", "Create Team", function()
			local t = Instance.new("Team")
			t.Name = args.name or "Team"
			if args.teamColor then t.TeamColor = BrickColor.new(args.teamColor) end
			t.AutoAssignable = args.autoAssignable ~= false
			t.Parent = Teams
			return { path = getFullPath(t) }
		end)
	end,
	list_teams = function()
		local out = {}
		for _, t in ipairs(Teams:GetTeams()) do
			table.insert(out, { name = t.Name, teamColor = t.TeamColor.Name, autoAssignable = t.AutoAssignable })
		end
		return { count = #out, teams = out }
	end,
	get_players = function()
		local out = {}
		for _, p in ipairs(Players:GetPlayers()) do
			table.insert(out, { name = p.Name, displayName = p.DisplayName, userId = p.UserId, team = p.Team and p.Team.Name or nil })
		end
		return { count = #out, players = out }
	end,
	create_leaderstats_template = function(args)
		return withRecording("ZalvryxLeaderstats", "Create Leaderstats Script", function()
			local stats = args.stats or { { name = "Coins", type = "IntValue", default = 0 }, { name = "Level", type = "IntValue", default = 1 } }
			local lines = {
				"local Players = game:GetService('Players')",
				"Players.PlayerAdded:Connect(function(player)",
				"\tlocal leaderstats = Instance.new('Folder')",
				"\tleaderstats.Name = 'leaderstats'",
				"\tleaderstats.Parent = player",
			}
			for _, st in ipairs(stats) do
				local cls = st.type or "IntValue"
				local valLiteral
				if st.default ~= nil then
					if type(st.default) == "string" then valLiteral = string.format("%q", st.default)
					elseif type(st.default) == "boolean" then valLiteral = st.default and "true" or "false"
					else valLiteral = tostring(st.default) end
				else
					if cls == "BoolValue" then valLiteral = "false"
					elseif cls == "StringValue" then valLiteral = '""'
					else valLiteral = "0" end
				end
				local varName = "v_" .. tostring(st.name or "Stat"):gsub("%W", "_")
				table.insert(lines, string.format("\tlocal %s = Instance.new(%q)", varName, cls))
				table.insert(lines, string.format("\t%s.Name = %q", varName, tostring(st.name or "Stat")))
				table.insert(lines, string.format("\t%s.Value = %s", varName, valLiteral))
				table.insert(lines, string.format("\t%s.Parent = leaderstats", varName))
			end
			table.insert(lines, "end)")
			local s = Instance.new("Script")
			s.Name = args.scriptName or "LeaderstatsManager"
			s.Source = table.concat(lines, "\n") .. "\n"
			s.Parent = ServerScriptService
			return { path = getFullPath(s), statsCount = #stats }
		end)
	end,
	create_datastore_template = function(args)
		return withRecording("ZalvryxDataStore", "Create DataStore Module", function()
			local parentInst = resolveOptionalParent(args.parent, ServerScriptService)
			local storeName = tostring(args.storeName or "PlayerData_v1")
			local defaultJson = HttpService:JSONEncode(args.defaultData or { Coins = 0, Level = 1 })
			local src = table.concat({
				"local DataStoreService = game:GetService('DataStoreService')",
				"local HttpService = game:GetService('HttpService')",
				"local Players = game:GetService('Players')",
				string.format("local store = DataStoreService:GetDataStore(%q)", storeName),
				string.format("local DEFAULT_JSON = %q", defaultJson),
				"local cache = {}",
				"local DataManager = {}",
				"",
				"local function withRetry(fn, retries)",
				"\tfor i = 1, (retries or 3) do",
				"\t\tlocal ok, res = pcall(fn)",
				"\t\tif ok then return true, res end",
				"\t\twarn('[DataManager] Attempt', i, 'failed:', res)",
				"\t\ttask.wait(i * 1.5)",
				"\tend",
				"\treturn false, nil",
				"end",
				"",
				"function DataManager.Load(player)",
				"\tlocal key = 'Player_' .. player.UserId",
				"\tlocal ok, data = withRetry(function() return store:GetAsync(key) end, 3)",
				"\tlocal defaults = HttpService:JSONDecode(DEFAULT_JSON)",
				"\tif ok and type(data) == 'table' then",
				"\t\tfor k, v in pairs(defaults) do if data[k] == nil then data[k] = v end end",
				"\t\tcache[player.UserId] = data",
				"\telse",
				"\t\tcache[player.UserId] = defaults",
				"\tend",
				"\treturn cache[player.UserId]",
				"end",
				"",
				"function DataManager.Get(player) return cache[player.UserId] end",
				"",
				"function DataManager.Save(player)",
				"\tlocal data = cache[player.UserId]",
				"\tif not data then return false end",
				"\tlocal key = 'Player_' .. player.UserId",
				"\tlocal ok = withRetry(function() store:SetAsync(key, data) end, 3)",
				"\treturn ok",
				"end",
				"",
				"Players.PlayerRemoving:Connect(function(player)",
				"\tDataManager.Save(player)",
				"\tcache[player.UserId] = nil",
				"end)",
				"",
				"game:BindToClose(function()",
				"\tfor _, p in ipairs(Players:GetPlayers()) do DataManager.Save(p) end",
				"end)",
				"",
				"return DataManager",
			}, "\n") .. "\n"
			local m = Instance.new("ModuleScript")
			m.Name = args.moduleName or "DataManager"
			m.Source = src
			m.Parent = parentInst
			return { path = getFullPath(m), storeName = storeName }
		end)
	end,
	inspect_starter_player = function()
		return {
			CharacterWalkSpeed = StarterPlayer.CharacterWalkSpeed,
			CharacterJumpPower = StarterPlayer.CharacterJumpPower,
			CharacterJumpHeight = StarterPlayer.CharacterJumpHeight,
			CharacterUseJumpPower = StarterPlayer.CharacterUseJumpPower,
			CameraMaxZoomDistance = StarterPlayer.CameraMaxZoomDistance,
			CameraMinZoomDistance = StarterPlayer.CameraMinZoomDistance,
			CameraMode = tostring(StarterPlayer.CameraMode),
		}
	end,
	set_starter_player = function(args)
		return withRecording("ZalvryxStarterPlayer", "Set StarterPlayer", function()
			for k, v in pairs(args.properties or args) do
				if k ~= "properties" then pcall(setPropertySmart, StarterPlayer, k, v) end
			end
			return Handlers.Playtest.inspect_starter_player()
		end)
	end,
	inspect_game_settings = function()
		local okSig, sig = pcall(function() return tostring(workspace.SignalBehavior) end)
		return {
			Gravity = workspace.Gravity,
			FallenPartsDestroyHeight = workspace.FallenPartsDestroyHeight,
			StreamingEnabled = workspace.StreamingEnabled,
			SignalBehavior = okSig and sig or nil,
		}
	end,
	audit_scripts_errors = function(args)
		local scripts = getScriptsUnder(args.root)
		local errors = {}
		for _, s in ipairs(scripts) do
			local _, err = loadstring(readScriptSource(s), "@" .. getFullPath(s))
			if err then
				table.insert(errors, { path = getFullPath(s), error = tostring(err) })
			end
		end
		return { checkedScripts = #scripts, errorCount = #errors, errors = errors }
	end,
	audit_performance = function()
		local baseParts, unanchored, meshParts, lightsWithShadows, scripts = 0, 0, 0, 0, 0
		for _, d in ipairs(getSafeDescendants(game)) do
			if d:IsA("BasePart") then
				baseParts += 1
				if not d.Anchored then unanchored += 1 end
				if d:IsA("MeshPart") then meshParts += 1 end
			elseif d:IsA("Light") and d.Shadows then
				lightsWithShadows += 1
			elseif d:IsA("LuaSourceContainer") then
				scripts += 1
			end
		end
		local warnings = {}
		if unanchored > 500 then table.insert(warnings, "High count of unanchored parts (>500)") end
		if lightsWithShadows > 30 then table.insert(warnings, "Many shadow-casting lights (>30)") end
		if baseParts > 15000 then table.insert(warnings, "High BasePart count (>15000); consider MeshParts or StreamingEnabled") end
		return {
			baseParts = baseParts,
			unanchoredParts = unanchored,
			meshParts = meshParts,
			lightsWithShadows = lightsWithShadows,
			scripts = scripts,
			warnings = warnings,
		}
	end,
	audit_hierarchy = function()
		local emptyModels, workspaceScripts, outOfBounds, duplicateNames = {}, {}, {}, {}
		local seenSiblings = {}
		for _, d in ipairs(workspace:GetDescendants()) do
			if d:IsA("Model") and #d:GetChildren() == 0 then
				table.insert(emptyModels, getFullPath(d))
			elseif d:IsA("BaseScript") then
				table.insert(workspaceScripts, getFullPath(d))
			elseif d:IsA("BasePart") and d.Position.Magnitude > 50000 then
				table.insert(outOfBounds, { path = getFullPath(d), position = serializeValue(d.Position) })
			end
			if d.Parent then
				local key = getFullPath(d.Parent) .. "::" .. d.Name
				seenSiblings[key] = (seenSiblings[key] or 0) + 1
			end
		end
		for k, cnt in pairs(seenSiblings) do
			if cnt > 1 and #duplicateNames < 50 then
				table.insert(duplicateNames, { key = k, count = cnt })
			end
		end
		return {
			emptyModelsCount = #emptyModels,
			emptyModels = emptyModels,
			workspaceScriptsCount = #workspaceScripts,
			workspaceScripts = workspaceScripts,
			outOfBoundsCount = #outOfBounds,
			outOfBounds = outOfBounds,
			duplicateSiblingGroups = duplicateNames,
		}
	end,
	audit_security = function(args)
		local scripts = getScriptsUnder(args.root)
		local findings = {}
		for _, s in ipairs(scripts) do
			local src = readScriptSource(s)
			local p = getFullPath(s)
			if src:find("loadstring%s*%(") then
				table.insert(findings, { severity = "HIGH", path = p, issue = "Uses loadstring() — verify no user input reaches it." })
			end
			if src:find("require%s*%(%s*%d+%s*%)") then
				table.insert(findings, { severity = "MEDIUM", path = p, issue = "Uses numeric require(assetId) — verify third-party module safety." })
			end
			if s:IsA("Script") and src:find("OnServerEvent:Connect") and not src:find("typeof%s*%(") and not src:find("type%s*%(") then
				table.insert(findings, { severity = "HIGH", path = p, issue = "OnServerEvent handler without apparent type/typeof() validation on client arguments." })
			end
			if p:find("ReplicatedStorage", 1, true) and (src:lower():find("apikey") or src:lower():find("secret") or src:lower():find("bearer ")) then
				table.insert(findings, { severity = "CRITICAL", path = p, issue = "Possible secret/API key inside ReplicatedStorage (visible to all clients)." })
			end
		end
		return { checkedScripts = #scripts, findingsCount = #findings, findings = findings }
	end,
	audit_deprecated_apis = function(args)
		local scripts = getScriptsUnder(args.root)
		local rules = {
			{ pattern = "%f[%w_]wait%s*%(", api = "wait()", replacement = "task.wait()", severity = "MEDIUM" },
			{ pattern = "%f[%w_]spawn%s*%(", api = "spawn()", replacement = "task.spawn()", severity = "MEDIUM" },
			{ pattern = "%f[%w_]delay%s*%(", api = "delay()", replacement = "task.delay()", severity = "MEDIUM" },
			{ pattern = "%f[%w_]tick%s*%(", api = "tick()", replacement = "os.clock() or workspace:GetServerTimeNow()", severity = "LOW" },
			{ pattern = ":Remove%s*%(", api = ":Remove()", replacement = ":Destroy()", severity = "HIGH" },
			{ pattern = "FindPartOnRay", api = "FindPartOnRay*", replacement = "workspace:Raycast() / Shapecast()", severity = "HIGH" },
			{ pattern = "BodyVelocity", api = "BodyVelocity", replacement = "LinearVelocity", severity = "MEDIUM" },
			{ pattern = "BodyPosition", api = "BodyPosition", replacement = "AlignPosition", severity = "MEDIUM" },
			{ pattern = "BodyGyro", api = "BodyGyro", replacement = "AlignOrientation", severity = "MEDIUM" },
			{ pattern = "Humanoid:LoadAnimation%s*%(", api = "Humanoid:LoadAnimation()", replacement = "Animator:LoadAnimation()", severity = "HIGH" },
			{ pattern = "Instance%.new%s*%(%s*[\"'][^\"']+[\"']%s*,", api = "Instance.new(class, parent)", replacement = "Set properties first, then assign .Parent last", severity = "LOW" },
		}
		local findings = {}
		for _, s in ipairs(scripts) do
			local p = getFullPath(s)
			local lines = string.split(readScriptSource(s), "\n")
			for lineNum, line in ipairs(lines) do
				local trimmed = line:gsub("^%s+", "")
				if trimmed:sub(1, 2) ~= "--" then
					for _, r in ipairs(rules) do
						if line:find(r.pattern) then
							table.insert(findings, {
								severity = r.severity,
								path = p,
								line = lineNum,
								api = r.api,
								replacement = r.replacement,
								snippet = trimmed:sub(1, 140),
							})
							if #findings >= 200 then
								return { checkedScripts = #scripts, findingsCount = #findings, truncated = true, findings = findings }
							end
						end
					end
				end
			end
		end
		return { checkedScripts = #scripts, findingsCount = #findings, truncated = false, findings = findings }
	end,
	create_service_architecture = function(args)
		return withRecording("ZalvryxArchitecture", "Create Modular Service Architecture", function()
			local function ensureFolder(parentInst, name)
				local existing = parentInst:FindFirstChild(name)
				if existing then return existing, false end
				local f = Instance.new("Folder")
				f.Name = name
				f.Parent = parentInst
				return f, true
			end

			local created = {}
			local existing = {}
			local function track(inst, isNew)
				if isNew then table.insert(created, getFullPath(inst)) else table.insert(existing, getFullPath(inst)) end
			end

			local shared, sNew = ensureFolder(ReplicatedStorage, "Shared"); track(shared, sNew)
			local remotes, rNew = ensureFolder(ReplicatedStorage, "Remotes"); track(remotes, rNew)
			local services, svNew = ensureFolder(ServerScriptService, "Services"); track(services, svNew)
			local serverStorage = game:GetService("ServerStorage")
			local assets, aNew = ensureFolder(serverStorage, "Assets"); track(assets, aNew)
			local sps = StarterPlayer:FindFirstChildOfClass("StarterPlayerScripts")
			if sps then
				local controllers, cNew = ensureFolder(sps, "Controllers"); track(controllers, cNew)
			end

			if args.includeExampleBootstrap == true then
				if not ServerScriptService:FindFirstChild("Bootstrap") then
					local boot = Instance.new("Script")
					boot.Name = "Bootstrap"
					boot.Source = "--!strict\n-- Zalvryx Modular Server Bootstrap\nlocal Services = script.Parent:WaitForChild(\"Services\")\nfor _, mod in ipairs(Services:GetChildren()) do\n\tif mod:IsA(\"ModuleScript\") then\n\t\tlocal ok, svc = pcall(require, mod)\n\t\tif ok and type(svc) == \"table\" and type(svc.Init) == \"function\" then\n\t\t\ttask.spawn(svc.Init)\n\t\tend\n\tend\nend\n"
					boot.Parent = ServerScriptService
					table.insert(created, getFullPath(boot))
				end
			end

			return { createdCount = #created, created = created, alreadyExisted = existing }
		end)
	end,
	create_remote_router = function(args)
		return withRecording("ZalvryxRemoteRouter", "Create Anti-Exploit RemoteRouter", function()
			local parentInst = resolveOptionalParent(args.parent, ServerScriptService)
			local modName = args.moduleName or "RemoteRouter"
			local maxCalls = tonumber(args.maxCallsPerSec) or 15
			local src = string.format([=[--!strict
-- Zalvryx Anti-Exploit RemoteRouter (Type Validation + Rate Limiting)
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")

local RemoteRouter = {}
local rateBuckets: { [Player]: { count: number, resetAt: number } } = {}
local MAX_CALLS_PER_SEC = %d

Players.PlayerRemoving:Connect(function(player)
	rateBuckets[player] = nil
end)

local function allowRequest(player: Player): boolean
	local now = os.clock()
	local bucket = rateBuckets[player]
	if not bucket or now >= bucket.resetAt then
		rateBuckets[player] = { count = 1, resetAt = now + 1 }
		return true
	end
	bucket.count += 1
	return bucket.count <= MAX_CALLS_PER_SEC
end

function RemoteRouter.Bind(remoteName: string, expectedTypes: { string }, handler: (Player, ...any) -> ())
	local remotesFolder = ReplicatedStorage:FindFirstChild("Remotes")
	if not remotesFolder then
		remotesFolder = Instance.new("Folder")
		remotesFolder.Name = "Remotes"
		remotesFolder.Parent = ReplicatedStorage
	end
	local remote = remotesFolder:FindFirstChild(remoteName)
	if not remote then
		remote = Instance.new("RemoteEvent")
		remote.Name = remoteName
		remote.Parent = remotesFolder
	end
	assert(remote:IsA("RemoteEvent"), remoteName .. " must be a RemoteEvent")
	remote.OnServerEvent:Connect(function(player: Player, ...: any)
		if not allowRequest(player) then
			warn("[RemoteRouter] Rate limit exceeded by", player.Name, "on", remoteName)
			return
		end
		local incoming = table.pack(...)
		for i, expected in ipairs(expectedTypes) do
			if typeof(incoming[i]) ~= expected then
				warn("[RemoteRouter] Invalid arg #" .. i .. " from", player.Name, "expected", expected)
				return
			end
		end
		handler(player, ...)
	end)
	return remote
end

return RemoteRouter
]=], maxCalls)
			local existing = parentInst:FindFirstChild(modName)
			if existing and existing:IsA("ModuleScript") then
				writeScriptSource(existing, src)
				return { action = "updated", path = getFullPath(existing) }
			end
			local m = Instance.new("ModuleScript")
			m.Name = modName
			m.Source = src
			m.Parent = parentInst
			return { action = "created", path = getFullPath(m) }
		end)
	end,
	character_navigation_path = function(args)
		local PathfindingService = game:GetService("PathfindingService")
		local startPos = parseVector3(args.start, Vector3.new(0, 5, 0))
		local endPos = parseVector3(args.finish, Vector3.new(20, 5, 0))
		local path = PathfindingService:CreatePath({
			AgentRadius = tonumber(args.agentRadius) or 2,
			AgentHeight = tonumber(args.agentHeight) or 5,
			AgentCanJump = args.canJump ~= false,
		})
		path:ComputeAsync(startPos, endPos)
		local waypoints = {}
		local totalDist = 0
		local prev = nil
		local visualFolder = nil
		if args.visualize == true then
			visualFolder = workspace:FindFirstChild("_ZalvryxPathPreview") or Instance.new("Folder")
			visualFolder.Name = "_ZalvryxPathPreview"
			visualFolder:ClearAllChildren()
			visualFolder.Parent = workspace
		end
		for i, wp in ipairs(path:GetWaypoints()) do
			if prev then totalDist += (wp.Position - prev).Magnitude end
			prev = wp.Position
			table.insert(waypoints, {
				index = i,
				position = { wp.Position.X, wp.Position.Y, wp.Position.Z },
				action = wp.Action.Name,
			})
			if visualFolder then
				local dot = Instance.new("Part")
				dot.Name = "WP_" .. tostring(i)
				dot.Shape = Enum.PartType.Ball
				dot.Size = Vector3.new(0.8, 0.8, 0.8)
				dot.Position = wp.Position + Vector3.new(0, 0.5, 0)
				dot.Anchored = true
				dot.CanCollide = false
				dot.Material = Enum.Material.Neon
				dot.Color = wp.Action == Enum.PathWaypointAction.Jump and Color3.fromRGB(250, 204, 21) or Color3.fromRGB(56, 189, 248)
				dot.Parent = visualFolder
			end
		end
		return {
			status = path.Status.Name,
			waypointsCount = #waypoints,
			totalDistance = math.floor(totalDist * 100 + 0.5) / 100,
			waypoints = waypoints,
			visualFolder = visualFolder and getFullPath(visualFolder) or nil,
		}
	end,
	run_test_suite = function(args)
		local suite = nil
		if args.path then
			local mod, err = resolvePath(args.path)
			if not mod or not mod:IsA("ModuleScript") then error(err or "Target must be a ModuleScript") end
			local clone = mod:Clone()
			clone.Parent = mod.Parent
			local okR, res = pcall(require, clone)
			clone:Destroy()
			if not okR then error("Failed to load test ModuleScript: " .. tostring(res)) end
			suite = res
		elseif args.code then
			local res = executeLuauUnrestricted(tostring(args.code))
			return { mode = "inline", result = res, passed = true }
		else
			error("Provide either 'path' (ModuleScript returning table of test functions) or 'code'")
		end
		if type(suite) ~= "table" then error("Test ModuleScript must return a table of test functions") end
		local passed, failed = 0, 0
		local details = {}
		for name, fn in pairs(suite) do
			if type(fn) == "function" then
				local t0 = os.clock()
				local okT, errT = pcall(fn)
				local ms = (os.clock() - t0) * 1000
				if okT then
					passed += 1
					table.insert(details, { name = tostring(name), ok = true, durationMs = math.floor(ms * 100 + 0.5) / 100 })
				else
					failed += 1
					table.insert(details, { name = tostring(name), ok = false, durationMs = math.floor(ms * 100 + 0.5) / 100, error = tostring(errT) })
				end
			end
		end
		return { total = passed + failed, passed = passed, failed = failed, allPassed = failed == 0, results = details }
	end,
}

-- 14. EFFECTS (VFX & Gameplay Interactables)
Handlers.Effects = {
	create_particle_emitter = function(args)
		return withRecording("ZalvryxParticles", "Create ParticleEmitter", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local pe = Instance.new("ParticleEmitter")
			pe.Name = args.name or "ParticleEmitter"
			if args.texture then pe.Texture = normalizeAssetId(args.texture) end
			if args.color then pe.Color = parseColorSequence(args.color) end
			if args.size then pe.Size = parseNumberSequence(args.size) end
			if args.rate ~= nil then pe.Rate = tonumber(args.rate) end
			if args.lifetime then setPropertySmart(pe, "Lifetime", args.lifetime) end
			if args.speed then setPropertySmart(pe, "Speed", args.speed) end
			if args.spreadAngle then pe.SpreadAngle = parseVector2(args.spreadAngle) end
			if args.lightEmission ~= nil then pe.LightEmission = tonumber(args.lightEmission) end
			for k, v in pairs(args.properties or {}) do setPropertySmart(pe, k, v) end
			pe.Parent = parentInst
			return { path = getFullPath(pe) }
		end)
	end,
	create_beam = function(args)
		return withRecording("ZalvryxBeam", "Create Beam", function()
			local p0, err0 = resolvePath(args.part0)
			if not p0 then error(err0) end
			local p1, err1 = resolvePath(args.part1)
			if not p1 then error(err1) end
			local a0 = Instance.new("Attachment"); a0.Name = "BeamAtt0"; a0.Parent = p0
			local a1 = Instance.new("Attachment"); a1.Name = "BeamAtt1"; a1.Parent = p1
			local beam = Instance.new("Beam")
			beam.Name = args.name or "Beam"
			beam.Attachment0 = a0
			beam.Attachment1 = a1
			if args.color then beam.Color = parseColorSequence(args.color) end
			if args.width0 ~= nil then beam.Width0 = tonumber(args.width0) end
			if args.width1 ~= nil then beam.Width1 = tonumber(args.width1) end
			if args.faceCamera ~= nil then beam.FaceCamera = args.faceCamera == true end
			for k, v in pairs(args.properties or {}) do setPropertySmart(beam, k, v) end
			beam.Parent = resolveOptionalParent(args.parent, p0)
			return { path = getFullPath(beam) }
		end)
	end,
	create_trail = function(args)
		return withRecording("ZalvryxTrail", "Create Trail", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local off = tonumber(args.offset) or 1
			local a0 = Instance.new("Attachment"); a0.Name = "TrailAtt0"; a0.Position = Vector3.new(0, off, 0); a0.Parent = parentInst
			local a1 = Instance.new("Attachment"); a1.Name = "TrailAtt1"; a1.Position = Vector3.new(0, -off, 0); a1.Parent = parentInst
			local tr = Instance.new("Trail")
			tr.Name = args.name or "Trail"
			tr.Attachment0 = a0
			tr.Attachment1 = a1
			if args.color then tr.Color = parseColorSequence(args.color) end
			if args.lifetime ~= nil then tr.Lifetime = tonumber(args.lifetime) end
			for k, v in pairs(args.properties or {}) do setPropertySmart(tr, k, v) end
			tr.Parent = parentInst
			return { path = getFullPath(tr) }
		end)
	end,
	create_highlight = function(args)
		return withRecording("ZalvryxHighlight", "Create Highlight", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local hl = Instance.new("Highlight")
			hl.Name = args.name or "Highlight"
			if args.fillColor then hl.FillColor = parseColor3(args.fillColor) end
			if args.outlineColor then hl.OutlineColor = parseColor3(args.outlineColor) end
			if args.fillTransparency ~= nil then hl.FillTransparency = tonumber(args.fillTransparency) end
			if args.outlineTransparency ~= nil then hl.OutlineTransparency = tonumber(args.outlineTransparency) end
			if args.depthMode then setPropertySmart(hl, "DepthMode", args.depthMode) end
			hl.Parent = parentInst
			return { path = getFullPath(hl) }
		end)
	end,
	create_proximity_prompt = function(args)
		return withRecording("ZalvryxPrompt", "Create ProximityPrompt", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local pp = Instance.new("ProximityPrompt")
			pp.Name = args.name or "ProximityPrompt"
			if args.actionText then pp.ActionText = tostring(args.actionText) end
			if args.objectText then pp.ObjectText = tostring(args.objectText) end
			if args.holdDuration ~= nil then pp.HoldDuration = tonumber(args.holdDuration) end
			if args.maxActivationDistance ~= nil then pp.MaxActivationDistance = tonumber(args.maxActivationDistance) end
			if args.keyCode then setPropertySmart(pp, "KeyboardKeyCode", args.keyCode) end
			pp.Parent = parentInst
			return { path = getFullPath(pp) }
		end)
	end,
	create_click_detector = function(args)
		return withRecording("ZalvryxClick", "Create ClickDetector", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local cd = Instance.new("ClickDetector")
			cd.Name = args.name or "ClickDetector"
			if args.maxActivationDistance ~= nil then cd.MaxActivationDistance = tonumber(args.maxActivationDistance) end
			cd.Parent = parentInst
			return { path = getFullPath(cd) }
		end)
	end,
	create_fire_smoke_sparkles = function(args)
		return withRecording("ZalvryxEnvFX", "Create Fire/Smoke/Sparkles", function()
			local parentInst, err = resolvePath(args.parent)
			if not parentInst then error(err) end
			local cls = args.className or "Fire"
			local fx = Instance.new(cls)
			fx.Name = args.name or cls
			if args.color then pcall(setPropertySmart, fx, cls == "Sparkles" and "SparkleColor" or "Color", args.color) end
			if args.size ~= nil then pcall(function() fx.Size = tonumber(args.size) end) end
			for k, v in pairs(args.properties or {}) do setPropertySmart(fx, k, v) end
			fx.Parent = parentInst
			return { path = getFullPath(fx), className = cls }
		end)
	end,
}

-- 15. RIG (Characters, NPCs & Animations)
Handlers.Rig = {
	spawn_rig = function(args)
		return withRecording("ZalvryxSpawnRig", "Spawn Rig", function()
			local parentInst = resolveOptionalParent(args.parent, workspace)
			local rigType = (tostring(args.rigType or "R15"):upper() == "R6") and Enum.HumanoidRigType.R6 or Enum.HumanoidRigType.R15
			local desc
			if args.userId then
				local ok, d = pcall(function() return Players:GetHumanoidDescriptionFromUserId(tonumber(args.userId)) end)
				if ok and d then desc = d end
			end
			desc = desc or Instance.new("HumanoidDescription")
			local model = Players:CreateHumanoidModelFromDescription(desc, rigType)
			model.Name = args.name or (args.userId and ("NPC_" .. tostring(args.userId)) or "DummyRig")
			if args.position then
				model:PivotTo(CFrame.new(parseVector3(args.position)))
			end
			model.Parent = parentInst
			return { path = getFullPath(model), rigType = rigType.Name }
		end)
	end,
	apply_humanoid_description = function(args)
		return withRecording("ZalvryxApplyDesc", "Apply HumanoidDescription", function()
			local rig, err = resolvePath(args.path)
			if not rig then error(err) end
			local hum = rig:FindFirstChildOfClass("Humanoid")
			if not hum then error("No Humanoid found in " .. getFullPath(rig)) end
			local desc
			if args.userId then
				desc = Players:GetHumanoidDescriptionFromUserId(tonumber(args.userId))
			else
				desc = hum:GetAppliedDescription()
			end
			for k, v in pairs(args.properties or {}) do
				setPropertySmart(desc, k, v)
			end
			hum:ApplyDescription(desc)
			return { path = getFullPath(rig), applied = true }
		end)
	end,
	inspect_rig = function(args)
		local rig, err = resolvePath(args.path)
		if not rig then error(err) end
		local hum = rig:FindFirstChildOfClass("Humanoid")
		local parts, motors, accessories = {}, {}, {}
		for _, d in ipairs(rig:GetDescendants()) do
			if d:IsA("BasePart") then table.insert(parts, d.Name)
			elseif d:IsA("Motor6D") then table.insert(motors, d.Name)
			elseif d:IsA("Accessory") then table.insert(accessories, d.Name) end
		end
		return {
			path = getFullPath(rig),
			humanoid = hum and {
				rigType = hum.RigType.Name,
				health = hum.Health,
				maxHealth = hum.MaxHealth,
				walkSpeed = hum.WalkSpeed,
				jumpPower = hum.JumpPower,
			} or nil,
			partsCount = #parts,
			motorsCount = #motors,
			accessories = accessories,
		}
	end,
	create_animation = function(args)
		return withRecording("ZalvryxAnim", "Create Animation", function()
			local parentInst = resolveOptionalParent(args.parent, ReplicatedStorage)
			local anim = Instance.new("Animation")
			anim.Name = args.name or "Animation"
			anim.AnimationId = normalizeAssetId(args.animationId)
			anim.Parent = parentInst
			return { path = getFullPath(anim), animationId = anim.AnimationId }
		end)
	end,
	scale_rig = function(args)
		return withRecording("ZalvryxScaleRig", "Scale Rig", function()
			local rig, err = resolvePath(args.path)
			if not rig or not rig:IsA("Model") then error(err or "Target must be a Model") end
			local scale = tonumber(args.scale)
			if not scale or scale <= 0 then error("scale must be > 0") end
			rig:ScaleTo(scale)
			local hum = rig:FindFirstChildOfClass("Humanoid")
			if hum and args.adjustWalkSpeed then
				hum.WalkSpeed = 16 * scale
			end
			return { path = getFullPath(rig), scale = rig:GetScale() }
		end)
	end,
}

--------------------------------------------------------------------------------
-- GLOBAL HYBRID DISPATCHER (FOR NATIVE STUDIOMCP C++ BRIDGE & IN-MEMORY CALLS)
--------------------------------------------------------------------------------

_G.__ZULVAKO_VERSION = PLUGIN_VERSION
_G.__ZULVAKO_HANDLERS = Handlers
_G.__ZULVAKO_DISPATCH = function(domain, operation, argsJson)
	local args = {}
	if type(argsJson) == "string" and argsJson ~= "" then
		local okDec, decoded = pcall(HttpService.JSONDecode, HttpService, argsJson)
		if okDec and type(decoded) == "table" then args = decoded end
	elseif type(argsJson) == "table" then
		args = argsJson
	end
	local domTable = Handlers[domain]
	local fn = domTable and domTable[operation]
	if not fn then
		return HttpService:JSONEncode({
			ok = false,
			error = "Unknown Studio handler: " .. tostring(domain) .. "." .. tostring(operation),
		})
	end
	state.commandsCount += 1
	local okExec, res = pcall(fn, args)
	if okExec then
		local safe = serializeValue({ ok = true, data = res })
		return HttpService:JSONEncode(safe)
	else
		return HttpService:JSONEncode({ ok = false, error = tostring(res) })
	end
end

_G.__ZALVRYX_VERSION = _G.__ZULVAKO_VERSION
_G.__ZALVRYX_HANDLERS = _G.__ZULVAKO_HANDLERS
_G.__ZALVRYX_DISPATCH = _G.__ZULVAKO_DISPATCH

if _G.__ZULVAKO_HEADLESS_INJECT or _G.__ZALVRYX_HEADLESS_INJECT or not plugin then
	return
end

--------------------------------------------------------------------------------
-- STUDIO TOOLBAR & UPGRADED DOCKWIDGET UX (v2.0)
--------------------------------------------------------------------------------

local toolbar = plugin:CreateToolbar("Zulvako MCP")
local toggleBtn = toolbar:CreateButton(
	"ZulvakoBridgeBtn",
	"Open Zulvako Roblox Studio MCP v2.0 Bridge Panel",
	"rbxassetid://6031280882",
	"Zulvako MCP"
)
toggleBtn.ClickableWhenViewportHidden = true

local widgetInfo = DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Float, false, false, 340, 320, 260, 220)
local widget = plugin:CreateDockWidgetPluginGui("ZulvakoMCPBridgeWidget", widgetInfo)
widget.Title = "Zulvako Studio MCP v" .. PLUGIN_VERSION

local rootFrame = Instance.new("Frame")
rootFrame.Size = UDim2.new(1, 0, 1, 0)
rootFrame.BackgroundColor3 = Color3.fromRGB(15, 18, 26)
rootFrame.BorderSizePixel = 0
rootFrame.Parent = widget

local statusLabel = Instance.new("TextLabel")
statusLabel.Size = UDim2.new(1, -20, 0, 22)
statusLabel.Position = UDim2.new(0, 10, 0, 8)
statusLabel.BackgroundTransparency = 1
statusLabel.Font = Enum.Font.GothamBold
statusLabel.TextSize = 13
statusLabel.TextXAlignment = Enum.TextXAlignment.Left
statusLabel.TextColor3 = Color3.fromRGB(250, 204, 21)
statusLabel.Text = "Connecting to " .. state.bridgeUrl .. "..."
statusLabel.Parent = rootFrame

local errorBanner = Instance.new("TextLabel")
errorBanner.Size = UDim2.new(1, -20, 0, 18)
errorBanner.Position = UDim2.new(0, 10, 0, 30)
errorBanner.BackgroundTransparency = 1
errorBanner.Font = Enum.Font.Code
errorBanner.TextSize = 11
errorBanner.TextXAlignment = Enum.TextXAlignment.Left
errorBanner.TextTruncate = Enum.TextTruncate.AtEnd
errorBanner.TextColor3 = Color3.fromRGB(248, 113, 113)
errorBanner.Text = ""
errorBanner.Parent = rootFrame

local infoLabel = Instance.new("TextLabel")
infoLabel.Size = UDim2.new(1, -20, 0, 32)
infoLabel.Position = UDim2.new(0, 10, 0, 50)
infoLabel.BackgroundTransparency = 1
infoLabel.Font = Enum.Font.Code
infoLabel.TextSize = 11
infoLabel.TextXAlignment = Enum.TextXAlignment.Left
infoLabel.TextYAlignment = Enum.TextYAlignment.Top
infoLabel.TextColor3 = Color3.fromRGB(180, 190, 210)
infoLabel.Text = "Session: " .. SESSION_ID .. " | Cmds: 0"
infoLabel.Parent = rootFrame

-- Port row + Reconnect button
local portBox = Instance.new("TextBox")
portBox.Size = UDim2.new(0, 90, 0, 26)
portBox.Position = UDim2.new(0, 10, 0, 86)
portBox.BackgroundColor3 = Color3.fromRGB(28, 34, 48)
portBox.TextColor3 = Color3.fromRGB(240, 244, 255)
portBox.Font = Enum.Font.Code
portBox.TextSize = 12
portBox.ClearTextOnFocus = false
portBox.Text = tostring(state.port)
portBox.Parent = rootFrame
Instance.new("UICorner", portBox).CornerRadius = UDim.new(0, 5)

local reconnectBtn = Instance.new("TextButton")
reconnectBtn.Size = UDim2.new(0, 95, 0, 26)
reconnectBtn.Position = UDim2.new(0, 106, 0, 86)
reconnectBtn.BackgroundColor3 = Color3.fromRGB(59, 130, 246)
reconnectBtn.TextColor3 = Color3.new(1, 1, 1)
reconnectBtn.Font = Enum.Font.GothamBold
reconnectBtn.TextSize = 11
reconnectBtn.Text = "Reconnect"
reconnectBtn.Parent = rootFrame
Instance.new("UICorner", reconnectBtn).CornerRadius = UDim.new(0, 5)

local clearLogBtn = Instance.new("TextButton")
clearLogBtn.Size = UDim2.new(1, -217, 0, 26)
clearLogBtn.Position = UDim2.new(0, 207, 0, 86)
clearLogBtn.BackgroundColor3 = Color3.fromRGB(51, 65, 85)
clearLogBtn.TextColor3 = Color3.new(1, 1, 1)
clearLogBtn.Font = Enum.Font.GothamBold
clearLogBtn.TextSize = 11
clearLogBtn.Text = "Clear Log"
clearLogBtn.Parent = rootFrame
Instance.new("UICorner", clearLogBtn).CornerRadius = UDim.new(0, 5)

local enableBtn = Instance.new("TextButton")
enableBtn.Size = UDim2.new(1, -20, 0, 28)
enableBtn.Position = UDim2.new(0, 10, 0, 118)
enableBtn.BackgroundColor3 = Color3.fromRGB(34, 197, 94)
enableBtn.TextColor3 = Color3.new(1, 1, 1)
enableBtn.Font = Enum.Font.GothamBold
enableBtn.TextSize = 12
enableBtn.Text = "Bridge: ACTIVE (Click to Pause)"
enableBtn.Parent = rootFrame
Instance.new("UICorner", enableBtn).CornerRadius = UDim.new(0, 6)

local logScroll = Instance.new("ScrollingFrame")
logScroll.Size = UDim2.new(1, -20, 1, -162)
logScroll.Position = UDim2.new(0, 10, 0, 152)
logScroll.BackgroundColor3 = Color3.fromRGB(10, 12, 18)
logScroll.BorderSizePixel = 0
logScroll.ScrollBarThickness = 5
logScroll.AutomaticCanvasSize = Enum.AutomaticSize.Y
logScroll.CanvasSize = UDim2.new(0, 0, 0, 0)
logScroll.Parent = rootFrame
Instance.new("UICorner", logScroll).CornerRadius = UDim.new(0, 6)

local logPad = Instance.new("UIPadding", logScroll)
logPad.PaddingTop = UDim.new(0, 6); logPad.PaddingLeft = UDim.new(0, 6); logPad.PaddingRight = UDim.new(0, 6)

local logLabel = Instance.new("TextLabel")
logLabel.Size = UDim2.new(1, 0, 0, 0)
logLabel.AutomaticSize = Enum.AutomaticSize.Y
logLabel.BackgroundTransparency = 1
logLabel.Font = Enum.Font.Code
logLabel.TextSize = 11
logLabel.TextXAlignment = Enum.TextXAlignment.Left
logLabel.TextYAlignment = Enum.TextYAlignment.Top
logLabel.TextWrapped = true
logLabel.TextColor3 = Color3.fromRGB(148, 163, 184)
logLabel.Text = "Waiting for MCP commands..."
logLabel.Parent = logScroll

local function refreshUI()
	if not state.enabled then
		statusLabel.Text = "PAUSED"
		statusLabel.TextColor3 = Color3.fromRGB(148, 163, 184)
		enableBtn.BackgroundColor3 = Color3.fromRGB(71, 85, 105)
		enableBtn.Text = "Bridge: PAUSED (Click to Enable)"
	elseif state.connected then
		statusLabel.Text = "CONNECTED — " .. state.bridgeUrl
		statusLabel.TextColor3 = Color3.fromRGB(74, 222, 128)
		enableBtn.BackgroundColor3 = Color3.fromRGB(34, 197, 94)
		enableBtn.Text = "Bridge: ACTIVE (Click to Pause)"
	else
		statusLabel.Text = "WAITING FOR MCP SERVER (" .. state.bridgeUrl .. ")"
		statusLabel.TextColor3 = Color3.fromRGB(250, 204, 21)
		enableBtn.BackgroundColor3 = Color3.fromRGB(234, 179, 8)
		enableBtn.Text = "Bridge: RECONNECTING..."
	end
	errorBanner.Text = state.lastError ~= "" and ("ERR: " .. state.lastError) or ""
	local ago = state.lastHeartbeat > 0 and string.format("%.0fs ago", os.clock() - state.lastHeartbeat) or "never"
	infoLabel.Text = string.format("Session: %s | Last ping: %s\nCommands executed: %d", SESSION_ID, ago, state.commandsCount)
	logLabel.Text = #state.recentLog > 0 and table.concat(state.recentLog, "\n") or "Waiting for MCP commands..."
end

local function pushRecent(msg)
	local ts = os.date("%H:%M:%S")
	table.insert(state.recentLog, 1, "[" .. ts .. "] " .. tostring(msg))
	if #state.recentLog > 50 then table.remove(state.recentLog) end
	refreshUI()
end

toggleBtn.Click:Connect(function()
	widget.Enabled = not widget.Enabled
	toggleBtn:SetActive(widget.Enabled)
	refreshUI()
end)

widget:GetPropertyChangedSignal("Enabled"):Connect(function()
	toggleBtn:SetActive(widget.Enabled)
end)

enableBtn.Click:Connect(function()
	state.enabled = not state.enabled
	refreshUI()
end)

clearLogBtn.Click:Connect(function()
	state.recentLog = {}
	state.lastError = ""
	refreshUI()
end)

reconnectBtn.Click:Connect(function()
	local newPort = tonumber(portBox.Text)
	if newPort and newPort >= 1024 and newPort <= 65535 then
		state.port = math.floor(newPort)
		state.bridgeUrl = "http://127.0.0.1:" .. tostring(state.port)
		pcall(function() plugin:SetSetting("ZulvakoBridgePort", state.port) end)
	else
		portBox.Text = tostring(state.port)
	end
	state.connected = false
	state.lastError = ""
	state.forceReconnect = true
	pushRecent("Reconnecting to " .. state.bridgeUrl .. "...")
end)

--------------------------------------------------------------------------------
-- CONSOLE LOG STREAMING + HTTP LONG-POLL LOOP
--------------------------------------------------------------------------------

local logConn = LogService.MessageOut:Connect(function(message, messageType)
	table.insert(state.logBuffer, {
		type = tostring(messageType):gsub("Enum%.MessageType%.", ""),
		message = sanitizeString(tostring(message)),
	})
	if #state.logBuffer > 100 then
		table.remove(state.logBuffer, 1)
	end
end)

local function postJson(endpoint, payload)
	local safePayload = serializeValue(payload)
	return HttpService:RequestAsync({
		Url = state.bridgeUrl .. endpoint,
		Method = "POST",
		Headers = { ["Content-Type"] = "application/json" },
		Body = HttpService:JSONEncode(safePayload),
	})
end

local function registerSession()
	local ok, res = pcall(postJson, "/studio/register", {
		sessionId = SESSION_ID,
		placeId = game.PlaceId,
		placeName = game.Name,
		gameId = game.GameId,
		creatorId = game.CreatorId,
		studioVersion = version(),
		pluginVersion = PLUGIN_VERSION,
		isEdit = RunService:IsEdit(),
		isRunning = RunService:IsRunning(),
		isClient = RunService:IsClient(),
		isServer = RunService:IsServer(),
	})
	if ok and res and res.Success then
		state.connected = true
		state.lastError = ""
		state.lastHeartbeat = os.clock()
		refreshUI()
		return true
	end
	state.connected = false
	state.lastError = ok and ("HTTP " .. tostring(res and res.StatusCode)) or tostring(res)
	refreshUI()
	return false
end

local function dispatchCommand(cmd)
	state.commandsCount += 1
	local domainTable = Handlers[cmd.domain]
	local handler = domainTable and domainTable[cmd.operation]
	if not handler then
		pcall(postJson, "/studio/result", {
			commandId = cmd.commandId,
			ok = false,
			error = "Unknown Studio handler: " .. tostring(cmd.domain) .. "." .. tostring(cmd.operation),
		})
		return
	end

	pushRecent("-> " .. tostring(cmd.domain) .. "." .. tostring(cmd.operation))
	local ok, result = pcall(handler, cmd.args or {})
	if ok then
		local okPost, postErr = pcall(postJson, "/studio/result", {
			commandId = cmd.commandId,
			ok = true,
			data = result,
		})
		if not okPost then
			state.lastError = "Result post failed: " .. tostring(postErr)
			pushRecent("POST ERR: " .. tostring(postErr):sub(1, 80))
			pcall(postJson, "/studio/result", {
				commandId = cmd.commandId,
				ok = false,
				error = "Bridge serialization/post failed: " .. tostring(postErr),
			})
		end
	else
		local errStr = tostring(result)
		state.lastError = errStr:sub(1, 120)
		pushRecent("ERR: " .. errStr:sub(1, 90))
		pcall(postJson, "/studio/result", {
			commandId = cmd.commandId,
			ok = false,
			error = errStr,
		})
	end
end

-- Background log flusher
task.spawn(function()
	while not state.destroyed do
		task.wait(1.5)
		if state.enabled and state.connected and #state.logBuffer > 0 then
			local batch = state.logBuffer
			state.logBuffer = {}
			pcall(postJson, "/studio/logs", {
				sessionId = SESSION_ID,
				entries = batch,
			})
		end
	end
end)

-- Main Long-Poll Loop
task.spawn(function()
	while not state.destroyed do
		if not state.enabled then
			task.wait(1)
			continue
		end

		if state.forceReconnect or not state.connected then
			state.forceReconnect = false
			if not registerSession() then
				task.wait(2.5)
				continue
			end
		end

		local ok, res = pcall(function()
			return HttpService:RequestAsync({
				Url = state.bridgeUrl .. "/studio/poll?sessionId=" .. SESSION_ID .. "&timeoutMs=15000",
				Method = "GET",
			})
		end)

		if ok and res and res.Success then
			state.connected = true
			state.lastError = ""
			state.lastHeartbeat = os.clock()
			local okDec, decoded = pcall(HttpService.JSONDecode, HttpService, res.Body)
			if okDec and type(decoded) == "table" and type(decoded.commands) == "table" then
				for _, cmd in ipairs(decoded.commands) do
					task.spawn(dispatchCommand, cmd)
				end
			end
		else
			state.connected = false
			state.lastError = ok and ("Poll HTTP " .. tostring(res and res.StatusCode)) or tostring(res)
			refreshUI()
			task.wait(2.0)
		end
	end
end)

plugin.Unloading:Connect(function()
	state.destroyed = true
	if logConn then logConn:Disconnect() end
	if state.activeRecording then
		pcall(function()
			ChangeHistoryService:FinishRecording(state.activeRecording, Enum.FinishRecordingOperation.Cancel)
		end)
		state.activeRecording = nil
	end
end)

refreshUI()
print("[Zulvako MCP v" .. PLUGIN_VERSION .. "] Roblox Studio Bridge Plugin loaded (" .. SESSION_ID .. ") -> " .. state.bridgeUrl)
