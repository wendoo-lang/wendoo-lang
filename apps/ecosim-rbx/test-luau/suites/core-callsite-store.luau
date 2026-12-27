--[[
	Pins core's call-site store on the Roblox target when host code reaches
	call-site host state with no call site bound: the store's
	`getHostState`, `setHostState` and `clearHostState` raise on a nil call
	site, and so do `getCallSiteState`, `setCallSiteState` and
	`clearCallSiteState` given a context whose `currentCallSiteId` is nil. A
	refused access reads and changes no call site's state, and through a bound
	call site, id 0 included, the helpers read, write and clear its state.

	On this target assigning to a nil key of a Luau table raises a string, so
	the write checks also hold that the raised value is the store's error, an
	instance of core's platform `Error`. The read and the clear only look a nil
	key up, which Luau allows, so there the raise alone is the store's.

	Also calls core's host function `$$conv_enum_to_value` on a context: a
	member of a registered enum gives its declared value as it is, the number 0
	and the empty string included, both of which are true in a Luau condition,
	and an operand of another kind than an enum value, a number or a string, or
	a key the enum lacks, raises.
]]

local Suite = {}

--[[
	Runs the `$$conv_enum_to_value` checks, recording every check on `expect`.
]]
local function checkEnumToValue(world, expect)
	local List = world.core("platform", "list").List
	local NativeType = world.core("runtime", "type-defs").NativeType
	local value = world.core("runtime", "value")
	local services = world.core("brain", "test-only-brain-services-factory").__test__createBrainServices()
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local types = services.runtime.types
	local ctx = { services = createServices({ runtime = { types = types } }) }

	local numeric = types:addEnumType("LuauNumericEnum", {
		atomId = 20001,
		symbols = List:from({
			{ key = "Zero", label = "Zero", value = 0 },
			{ key = "Two", label = "Two", value = 2 },
		}),
		defaultKey = "Zero",
	})
	local text = types:addEnumType("LuauStringEnum", {
		atomId = 20002,
		symbols = List:from({
			{ key = "Empty", label = "Empty", value = "" },
			{ key = "Digit", label = "Digit", value = "0" },
		}),
		defaultKey = "Empty",
	})

	local entry = services.runtime.functions:get("$$conv_enum_to_value")
	local function call(operand)
		return entry.fn.exec(ctx, List:from({ operand }))
	end
	local function member(typeId, key)
		return { t = NativeType.Enum, typeId = typeId, v = key }
	end

	for _, case in
		{
			{ typeId = numeric, key = "Zero", t = NativeType.Number, v = 0 },
			{ typeId = numeric, key = "Two", t = NativeType.Number, v = 2 },
			{ typeId = text, key = "Empty", t = NativeType.String, v = "" },
			{ typeId = text, key = "Digit", t = NativeType.String, v = "0" },
		}
	do
		local result = call(member(case.typeId, case.key))
		expect:equal(`enum to value: {case.key} gives a value of its kind`, result.t, case.t)
		expect:equal(`enum to value: {case.key} gives its declared value`, result.v, case.v)
	end
	expect:raises("enum to value: a nil operand raises", function()
		return call(value.NIL_VALUE)
	end)
	expect:raises("enum to value: a key the enum lacks raises", function()
		return call(member(numeric, "Missing"))
	end)
end

--[[
	Runs the call-site checks and the enum value checks against the mounted
	world, recording every check on `expect`.
]]
function Suite.run(world, expect)
	local store = world.core("runtime", "callsite-store").createCallsiteStore()
	local context = world.core("runtime", "context")
	local PlatformError = world.core("platform", "error").Error
	local unbound = { services = { brain = { callsite = store } }, currentCallSiteId = nil }

	local kept = { count = 3 }
	store:setHostState(5, kept)

	expect:raises("callsite store getHostState(nil) raises", function()
		return store:getHostState(nil)
	end)
	expect:raises("callsite store clearHostState(nil) raises", function()
		store:clearHostState(nil)
	end)
	local _, storeWriteRaise = expect:raises("callsite store setHostState(nil) raises", function()
		store:setHostState(nil, { count = 99 })
	end)
	expect:ok(
		"callsite store setHostState(nil) raises the platform Error",
		typeof(storeWriteRaise) == "table" and getmetatable(storeWriteRaise) == PlatformError,
		string.format("raised a %s", typeof(storeWriteRaise))
	)
	expect:raises("getCallSiteState with no call site raises", function()
		return context.getCallSiteState(unbound)
	end)
	expect:raises("clearCallSiteState with no call site raises", function()
		context.clearCallSiteState(unbound)
	end)
	local _, helperWriteRaise = expect:raises("setCallSiteState with no call site raises", function()
		context.setCallSiteState(unbound, { count = 99 })
	end)
	expect:ok(
		"setCallSiteState with no call site raises the platform Error",
		typeof(helperWriteRaise) == "table" and getmetatable(helperWriteRaise) == PlatformError,
		string.format("raised a %s", typeof(helperWriteRaise))
	)

	expect:equal("callsite 5 keeps its host state after the refusals", store:getHostState(5), kept)
	expect:equal("callsite 5 host state is unchanged after the refusals", kept.count, 3)

	for _, id in { 0, 5 } do
		local bound = { services = { brain = { callsite = store } }, currentCallSiteId = id }
		local payload = { id = id }
		context.setCallSiteState(bound, payload)
		expect:equal(string.format("callsite %d reads what it wrote", id), context.getCallSiteState(bound), payload)
		context.clearCallSiteState(bound)
		expect:equal(string.format("callsite %d reads nil after a clear", id), context.getCallSiteState(bound), nil)
	end

	checkEnumToValue(world, expect)
end

return Suite
