--[[
	Cheap, explicit sentinels for the Luau-only core defects that shipped
	against this app. Each one fails loudly on the emitted Luau while the Node
	suite stays green, which is the whole reason this harness exists.

	The "nil storage" checks run variables that hold nothing. A Luau table has
	no element for nil: appending one does not lengthen a list, and one in the
	middle of a list leaves its size undefined.
]]

local Host = require("../stubs/host")

local Suite = {}

--- More elements than any case below appends to lists.
local MAX_PUSHES = 100000

--[[
	Runs `fn`, counting the elements appended to core's lists. Past MAX_PUSHES
	each append raises, so a loop that waits for a list to grow ends, and the
	check called `name` fails.
]]
local function bounded(world, expect, name, fn)
	local List = world.core("platform", "list").List
	local push = List.push
	local pushes = 0
	List.push = function(self, ...)
		pushes += 1
		if pushes > MAX_PUSHES then
			error("a list is appended to without end", 0)
		end
		return push(self, ...)
	end
	local ok, message = pcall(fn)
	List.push = push
	expect:ok(name .. ": ends", ok and pushes <= MAX_PUSHES, tostring(message))
end

--[[
	Rules that store `it`, `me` and a sound, whose types declare no starting
	value, and a brain whose first variable is of such a type while others have
	a starting value. The variables stand in the order the rules name them.
]]
local function runVariableRules(world, expect)
	local app = world.core("app")
	local types = world.server("brain", "type-system")
	local Actor = world.server("brain", "actor").Actor
	local ARCHETYPES = world.server("brain", "archetypes").ARCHETYPES
	local roblox = require("@lune/roblox")
	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})

	local HEAR = "tile.sensor->sensor.hear"
	local ASSIGN = "tile.op->assign"
	local IT = "tile.literal->struct:<ActorRef>->it"
	local ME = "tile.literal->struct:<ActorRef>->me"
	local HAPPY = "tile.literal->struct:<Sound>->happy"
	local variableTypes = {
		actor = "struct:<ActorRef>",
		sound = "struct:<Sound>",
		count = "number:<number>",
		text = "string:<string>",
	}

	local function assign(when, target, source)
		return {
			version = 1,
			when = when,
			["do"] = { "tile.var->" .. target, ASSIGN, source },
			children = {},
		}
	end

	--- A creature at `x` whose brain has `rules`, in `engine`.
	local function place(engine, id, x, rules)
		local catalog = { { version = 2, kind = "page", pageId = "SentinelPage", label = "Page" } }
		for name, varType in variableTypes do
			table.insert(
				catalog,
				{ version = 1, kind = "variable", varName = name, varType = varType, uniqueId = name }
			)
		end
		local definition = environment:deserializeBrainJsonFromPlain({
			version = 1,
			name = "Sentinel Brain",
			catalog = catalog,
			pages = { { version = 2, pageId = "SentinelPage", name = "Page", rules = rules } },
		}, "ecosim-rbx")
		local actor = Actor.new(engine, "herbivore", definition, ARCHETYPES.herbivore.mover)
		actor.actorId = id
		return Host.Engine.register(engine, actor, x, 400, 0, ARCHETYPES.herbivore.physics.mass)
	end

	local function newEngine()
		return world.server("brain", "engine").Engine.new(environment, {}, roblox.Instance.new("Folder"))
	end

	for _, case in
		{
			{ "it", { HEAR }, "actor", IT },
			{ "me", {}, "actor", ME },
			{ "a sound", {}, "sound", HAPPY },
		}
	do
		local name = "nil storage: a rule stores " .. case[1]
		bounded(world, expect, name, function()
			local engine = newEngine()
			local maker = place(engine, 1, 300, {})
			local actor = place(engine, 2, 200, { assign(case[2], case[3], case[4]) })
			engine:playSound(maker, world.server("brain", "sounds").findSound("sad"))
			engine:tick(0, 16)
			local stored = actor.brain:getVariable(case[3])
			if case[3] == "sound" then
				local same = environment.brainServices.runtime.functions:get(
					`$$op_eq_{variableTypes.sound}_{variableTypes.sound}_to_{app.CoreTypeIds.Boolean}`
				)
				local verdict = same.fn.exec({}, app.List:from({ stored or app.NIL_VALUE, types.mkSoundValue("happy") }))
				expect:equal(name, verdict.v, true)
			else
				expect:equal(name, stored and stored.native, if case[4] == IT then maker else actor)
			end
		end)
	end

	local name = "nil storage: variables of several types"
	bounded(world, expect, name, function()
		local rules = {
			assign({ HEAR }, "actor", IT),
			assign({ HEAR }, "count", "tile.var->count"),
			assign({ HEAR }, "sound", HAPPY),
			assign({ HEAR }, "text", "tile.var->text"),
		}
		local brain = place(newEngine(), 1, 200, rules).brain
		expect:equal(name .. ": an actor holds nothing", brain:getVariable("actor"), nil)
		expect:equal(name .. ": a number starts at 0", app.extractNumberValue(brain:getVariable("count")), 0)
		expect:equal(name .. ": a sound holds nothing", brain:getVariable("sound"), nil)
		expect:equal(name .. ": a text starts empty", app.extractStringValue(brain:getVariable("text")), "")

		-- A rebuild carries what a variable holds, and seeds one that holds nothing.
		brain:setVariable("text", app.mkStringValue("written"))
		brain:rebuild()
		expect:equal(name .. ": after a rebuild an actor holds nothing", brain:getVariable("actor"), nil)
		expect:equal(name .. ": after a rebuild a text is kept", app.extractStringValue(brain:getVariable("text")), "written")
	end)
end

--[[
	The variable and System storage of a runtime over a hand-made program, whose
	`names` lists the variables and `inits` the number each starts at, or false
	for one with no starting value.
]]
local function runStorage(world, expect)
	local List = world.core("platform", "list").List
	local value = world.core("runtime", "value")
	local bytecode = world.core("runtime", "bytecode")
	local BrainRuntime = world.core("runtime", "brain-runtime").BrainRuntime
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local NIL = value.NIL_VALUE
	local num = value.mkNumberValue

	local function newRuntime(names, inits, snapshot)
		local values, initIndexes = List:empty(), List:empty()
		for _, init in inits do
			initIndexes:push(if init then values:size() else -1)
			if init then
				values:push(num(init))
			end
		end
		return BrainRuntime.new({
			version = bytecode.BYTECODE_VERSION,
			functions = List:empty(),
			constantPools = { numbers = List:empty(), strings = List:empty(), values = values },
			variableNames = List:from(names),
			variableInitValues = initIndexes,
		}, List:empty(), createServices(), nil, snapshot)
	end

	--- The number each of `names` holds, "nil" for a stored nil and "-" for one that holds nothing.
	local function held(runtime, names)
		local out = {}
		for _, name in names do
			local v = runtime:getVariable(name)
			table.insert(out, if v == nil then "-" elseif v == NIL then "nil" else tostring(v.v))
		end
		return table.concat(out, " ")
	end

	local names = { "a", "b", "c", "d" }
	local inits = { false, 5, false, 7 }

	bounded(world, expect, "nil storage: clearing", function()
		local runtime = newRuntime(names, inits)
		expect:equal("nil storage: each slot starts at its own value", held(runtime, names), "- 5 - 7")
		for index, name in names do
			runtime:setVariableBySlot(index - 1, num(index))
			expect:equal("nil storage: a write by slot is read by name, " .. name, runtime:getVariable(name).v, index)
		end
		runtime:clearVariable("d")
		runtime:clearVariable("c")
		expect:equal("nil storage: clearing one variable", held(runtime, names), "1 2 - 7")
		expect:equal("nil storage: a cleared slot reads as nil", runtime:getVariableBySlot(2), NIL)
		runtime:setVariable("c", NIL)
		expect:equal("nil storage: a stored nil is no empty slot", held(runtime, names), "1 2 nil 7")
		runtime:clearVariables()
		expect:equal("nil storage: clearing all", held(runtime, names), "- 5 - 7")
	end)

	bounded(world, expect, "nil storage: a host variable", function()
		local runtime = newRuntime({ "a" }, { false })
		runtime:setVariable("host", num(3))
		expect:equal("nil storage: a host variable takes a slot of its own", held(runtime, { "a", "host" }), "- 3")
		runtime:clearVariables()
		runtime:setVariable("host", num(4))
		expect:equal("nil storage: and keeps it when cleared", held(runtime, { "a", "host" }), "- 4")
	end)

	bounded(world, expect, "nil storage: a rebuild", function()
		local before = newRuntime(names, inits)
		before:setVariable("b", num(1))
		before:setVariable("c", num(2))
		local after = newRuntime({ "new", "d", "c", "b", "a" }, { false, 7, false, 5, false }, before:snapshotVariables())
		expect:equal("nil storage: a rebuild carries values by name", held(after, { "new", "d", "c", "b", "a" }), "- 7 2 1 -")
	end)

	bounded(world, expect, "nil storage: System state", function()
		local runtime = newRuntime({}, {})
		runtime:setSystemVarBySlot(2, num(9))
		runtime:setSystemVarBySlot(0, num(8))
		expect:equal("nil storage: System state in slot 0", runtime:getSystemVarBySlot(0).v, 8)
		expect:equal("nil storage: System state never written", runtime:getSystemVarBySlot(1), NIL)
		expect:equal("nil storage: System state in slot 2", runtime:getSystemVarBySlot(2).v, 9)
	end)
end

--[[
	Runs the sentinels against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	-- F18: the brain barrel used to form a module-init require cycle
	-- (brain -> model -> brain-json-codec -> braindef -> brain). The loader
	-- raises on a cycle, so reaching these symbols is the assertion.
	local brainBarrel = world.core("brain")
	expect:ok("F18 core brain barrel loads", brainBarrel ~= nil, "brain barrel returned nil")
	local model = world.core("brain", "model")
	expect:equal("F18 brain/model exports BrainDef", typeof(model.BrainDef), "table")
	expect:equal("F18 brain/model exports brainJsonFromPlain", typeof(model.brainJsonFromPlain), "function")

	-- F20: `isArray` used to emit string arithmetic on the element access, so
	-- it threw on Luau the moment it was called. It reports true for values
	-- exposing `size` and `push` members, which is what core's List is.
	local app = world.core("app")
	local TypeUtils = world.core("platform", "types").TypeUtils
	expect:equal("F20 TypeUtils.isArray on a List", TypeUtils.isArray(app.List.new()), true)
	expect:equal("F20 TypeUtils.isArray on a plain table", TypeUtils.isArray({ 1, 2, 3 }), false)
	expect:equal("F20 TypeUtils.isArray on a number", TypeUtils.isArray(7), false)

	-- F23: bit32 returns 0 for shift counts of 32 or more, so every bit at or
	-- above the app capability offset silently vanished.
	local BitSet = world.core("util", "bitset").BitSet
	local offset = app.APP_CAPABILITY_BIT_OFFSET
	expect:equal("F23 APP_CAPABILITY_BIT_OFFSET", offset, 32)

	local bits = BitSet.new()
	bits:set(0)
	bits:set(31)
	bits:set(offset)
	bits:set(offset + 1)
	expect:equal("F23 BitSet bit 0", bits:get(0), 1)
	expect:equal("F23 BitSet bit 31", bits:get(31), 1)
	expect:equal("F23 BitSet bit 32", bits:get(offset), 1)
	expect:equal("F23 BitSet bit 33", bits:get(offset + 1), 1)
	expect:equal("F23 BitSet unset bit 34", bits:get(offset + 2), 0)
	expect:equal("F23 BitSet cardinality", bits:cardinality(), 4)

	bits:set(offset + 1, 0)
	expect:equal("F23 BitSet clears bit 33", bits:get(offset + 1), 0)
	expect:equal("F23 BitSet keeps bit 32 after clearing 33", bits:get(offset), 1)

	runVariableRules(world, expect)
	runStorage(world, expect)
end

return Suite
