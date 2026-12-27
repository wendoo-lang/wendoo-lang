--[[
	Pins core's enum host functions on the Roblox target for operands that are
	no member. `$$op_eq_enum` and `$$op_ne_enum` take a number or a string for
	the member it is the value of, and compare by value, a number and a string
	never equal. Not a number, nil, an operand of another kind and a key the
	enum lacks give false under both. `$$conv_enum_to_string`,
	`$$conv_enum_to_number` and `$$conv_enum_to_value` convert a number or a
	string as the value itself, and raise on nil; a string raises where a number
	is asked for.

	The values 0 and the empty string are in the table because both are true in
	a Luau condition.
]]

local Suite = {}

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local List = world.core("platform", "list").List
	local NativeType = world.core("runtime", "type-defs").NativeType
	local value = world.core("runtime", "value")
	local services = world.core("brain", "test-only-brain-services-factory").__test__createBrainServices()
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local types = services.runtime.types
	local functions = services.runtime.functions
	local ctx = { services = createServices({ runtime = { types = types } }) }

	local speed = types:addEnumType("LuauOperandSpeed", {
		atomId = 20001,
		symbols = List:from({
			{ key = "Zero", label = "Zero", value = 0 },
			{ key = "Two", label = "Two", value = 2 },
		}),
		defaultKey = "Zero",
	})
	local label = types:addEnumType("LuauOperandLabel", {
		atomId = 20002,
		symbols = List:from({
			{ key = "Empty", label = "Empty", value = "" },
			{ key = "Ready", label = "Ready", value = "ready" },
		}),
		defaultKey = "Empty",
	})

	local function call(name, ...)
		return functions:get(name).fn.exec(ctx, List:from({ ... }))
	end
	local function member(typeId, key)
		return { t = NativeType.Enum, typeId = typeId, v = key }
	end
	local num = value.mkNumberValue
	local text = value.mkStringValue
	local two = member(speed, "Two")
	local ready = member(label, "Ready")
	local missing = member(speed, "Missing")

	-- Columns: name, the two operands, what == gives, what != gives.
	local comparisons = {
		{ "a member and itself", two, two, true, false },
		{ "two members", two, member(speed, "Zero"), false, true },
		{ "members of two enums", two, ready, false, false },
		{ "a member and its number", two, num(2), true, false },
		{ "a member and its number 0", member(speed, "Zero"), num(0), true, false },
		{ "a member and another number", two, num(3), false, true },
		{ "a member and its string", ready, text("ready"), true, false },
		{ "a member and its empty string", member(label, "Empty"), text(""), true, false },
		{ "a member and another string", ready, text("x"), false, true },
		{ "a member and its number as a string", two, text("2"), false, true },
		{ "a number and itself", num(2), num(2), true, false },
		{ "two numbers", num(2), num(3), false, true },
		{ "a string and itself", text("a"), text("a"), true, false },
		{ "a number and a string", num(2), text("2"), false, true },
		{ "not a number and a member", num(0 / 0), two, false, false },
		{ "not a number twice", num(0 / 0), num(0 / 0), false, false },
		{ "nil and a member", value.NIL_VALUE, two, false, false },
		{ "nil and a number", value.NIL_VALUE, num(2), false, false },
		{ "a boolean and a number", value.TRUE_VALUE, num(1), false, false },
		{ "a key the enum lacks and a number", missing, num(2), false, false },
	}
	for _, row in comparisons do
		local name, a, b, eq, ne = table.unpack(row)
		expect:equal(`enum operands: {name}, ==`, call("$$op_eq_enum", a, b).v, eq)
		expect:equal(`enum operands: {name}, == in the other order`, call("$$op_eq_enum", b, a).v, eq)
		expect:equal(`enum operands: {name}, !=`, call("$$op_ne_enum", a, b).v, ne)
		expect:equal(`enum operands: {name}, != in the other order`, call("$$op_ne_enum", b, a).v, ne)
	end

	-- Columns: function, operand, the kind of the result, its value.
	local conversions = {
		{ "$$conv_enum_to_string", num(2), NativeType.String, call("$$conv_enum_to_string", two).v },
		{ "$$conv_enum_to_string", text(""), NativeType.String, "" },
		{ "$$conv_enum_to_number", num(0), NativeType.Number, 0 },
		{ "$$conv_enum_to_value", num(0), NativeType.Number, 0 },
		{ "$$conv_enum_to_value", text("ready"), NativeType.String, "ready" },
	}
	for _, row in conversions do
		local name, operand, kind, expected = table.unpack(row)
		local result = call(name, operand)
		expect:equal(`enum operands: {name} of a {operand.t} gives a value of its kind`, result.t, kind)
		expect:equal(`enum operands: {name} of a {operand.t} gives the value itself`, result.v, expected)
	end
	expect:raises("enum operands: $$conv_enum_to_number of a string raises", function()
		return call("$$conv_enum_to_number", text("2"))
	end)
	for _, name in { "$$conv_enum_to_string", "$$conv_enum_to_number", "$$conv_enum_to_value" } do
		expect:raises(`enum operands: {name} of nil raises`, function()
			return call(name, value.NIL_VALUE)
		end)
	end
end

return Suite
