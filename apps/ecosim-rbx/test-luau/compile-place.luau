--[[
	Entry point for `npm run test:place`.

	Packs the Rojo project in the working directory into a place file in a
	fresh temporary directory, compiles every script in that place with the
	Luau compiler, and removes the directory again. Prints the full name and
	the compiler's message for each script that does not compile.

	Each node of the project tree that mounts a `$path` must hold at least one
	script of its own, not counting the nodes the project nests under it, so a
	missing or empty build output fails the check as well.

	Exits non-zero on any failure. Must run with the directory holding
	`default.project.json` as the working directory; the npm script guarantees
	that.
]]

local datetime = require("@lune/datetime")
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")

local PROJECT_FILE = "default.project.json"
local PLACE_FILE = "place.rbxl"

local failures = {}

local function fail(detail)
	table.insert(failures, detail)
end

--[[
	Returns the first line of an error value, without the stack traceback Lune
	appends to errors raised by its own libraries.
]]
local function firstLine(err)
	return string.match(tostring(err), "^[^\n]*")
end

--[[
	Creates an empty directory under the system temporary directory and
	returns its path.
]]
local function makeTempDir()
	local base = string.gsub(process.env.TMPDIR or process.env.TEMP or "/tmp", "[/\\]$", "")
	local dir = string.format("%s/ecosim-rbx-place-%d", base, datetime.now().unixTimestampMillis)
	if fs.isDir(dir) then
		error("the temporary directory already exists: " .. dir, 0)
	end
	fs.writeDir(dir)
	return dir
end

--[[
	Calls `visit` with the instance path and project node of every node in the
	project tree that mounts a `$path`. The root node maps to the DataModel,
	whose path is empty.
]]
local function eachMount(node, path, visit)
	if node["$path"] ~= nil then
		visit(path, node)
	end
	for key, child in node do
		if string.sub(key, 1, 1) ~= "$" then
			local childPath = table.clone(path)
			table.insert(childPath, key)
			eachMount(child, childPath, visit)
		end
	end
end

--[[
	Counts the scripts at and under `instance`. When `node` is given, the
	children it names are skipped: the project nests them under the mount, so
	they are not the mount's own.
]]
local function countScripts(instance, node)
	local count = if instance:IsA("LuaSourceContainer") then 1 else 0
	for _, child in instance:GetChildren() do
		if node == nil or node[child.Name] == nil then
			count += countScripts(child)
		end
	end
	return count
end

--[[
	Checks the place file at `placePath` against the project and returns the
	number of scripts it holds.
]]
local function checkPlace(placePath, project)
	local game = roblox.deserializePlace(fs.readFile(placePath))

	local scripts = 0
	for _, inst in game:GetDescendants() do
		if inst:IsA("LuaSourceContainer") then
			scripts += 1
			local ok, err = pcall(luau.compile, inst.Source)
			if not ok then
				fail(string.format("%s does not compile: %s", inst:GetFullName(), firstLine(err)))
			end
		end
	end
	if scripts == 0 then
		fail("the place holds no scripts")
	end

	eachMount(project.tree, {}, function(path, node)
		local instance = game
		for _, name in path do
			instance = instance:FindFirstChild(name)
			if instance == nil then
				break
			end
		end
		local name = table.concat(path, ".")
		if instance == nil then
			fail(string.format("the place has no %s, mounted from %s", name, node["$path"]))
		elseif countScripts(instance, node) == 0 then
			fail(string.format("%s, mounted from %s, holds no scripts", name, node["$path"]))
		end
	end)

	return scripts
end

if not fs.isFile(PROJECT_FILE) then
	error("test:place must run with the directory holding " .. PROJECT_FILE .. " as the working directory", 0)
end
local project = serde.decode("json", fs.readFile(PROJECT_FILE))

local tempDir = makeTempDir()
local placePath = tempDir .. "/" .. PLACE_FILE
local ok, result = pcall(function()
	local ran, build = pcall(process.exec, "rojo", { "build", PROJECT_FILE, "--output", placePath })
	if not ran then
		fail("could not run rojo: " .. firstLine(build))
		return 0
	end
	if not build.ok then
		fail(string.format("rojo build exited with code %d:\n%s%s", build.code, build.stdout, build.stderr))
		return 0
	end
	return checkPlace(placePath, project)
end)
fs.removeDir(tempDir)
if not ok then
	fail(firstLine(result))
end

if #failures > 0 then
	for _, detail in failures do
		print("FAIL " .. detail)
	end
	print(string.format("ecosim-rbx place check: %d failures", #failures))
	process.exit(1)
end
print(string.format("ecosim-rbx place check: %d scripts compile", result))
