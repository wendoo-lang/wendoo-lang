--[[
	Pins the added fields of a struct value on the Roblox target: `SET_FIELD`
	with a name the value's type lacks stores the value under that name on the
	struct value itself, the names keep the order of their first store, and
	`STRUCT_DEEP_COPY` and `STORE_VAR_SLOT` give the copy added fields of its
	own. `STRUCT_COPY_EXCEPT` carries the added fields it does not exclude.

	The hand-assembled programs run over a `Pair` value, a struct type the
	program type table holds with the one field `left`. The first stores `z`,
	`a`, then `z` again, so the order of first store differs from both the
	alphabetical order and the order of last store.
]]

local Suite = {}

local PAIR_TYPE_ID = "struct:<LuauPair>"

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local List = world.core("platform", "list").List
	local bytecode = world.core("runtime", "bytecode")
	local value = world.core("runtime", "value")
	local vmModule = world.core("runtime", "vm")
	local vmTypes = world.core("runtime", "vm-types")
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local Op = bytecode.Op

	local services = createServices()
	local variable = value.NIL_VALUE
	local ctx = {
		services = services,
		getVariableBySlot = function()
			return variable
		end,
		setVariableBySlot = function(_, _, stored)
			variable = stored
		end,
		getSystemVarBySlot = function()
			return value.NIL_VALUE
		end,
		setSystemVarBySlot = function() end,
		time = 0,
		dt = 0,
		currentTick = 0,
	}

	--[[
		Runs `code` over `constants` and returns the value it leaves, or nil
		when the fiber does not finish.
	]]
	local function run(code, constants)
		table.insert(code, { op = Op.RET })
		local prog = {
			version = bytecode.BYTECODE_VERSION,
			functions = List:from({ { code = List:from(code), numParams = 0 } }),
			constantPools = { numbers = List:empty(), strings = List:empty(), values = List:from(constants) },
			variableNames = List:from({ "kept" }),
			entryPoint = 0,
			types = List:from({
				{
					tag = "struct",
					typeId = PAIR_TYPE_ID,
					name = "LuauPair",
					maxFieldId = 0,
					fields = List:from({ { name = "left", fieldIndex = 0 } }),
				},
			}),
		}
		local vm = vmModule.VM.new(prog, services.runtime, {})
		local fiber = vm:spawnFiber(1, 0, List:empty(), ctx)
		fiber.instrBudget = 100
		local result = vm:runFiber(fiber, {
			onHandleCompleted = function() end,
			enqueueRunnable = function() end,
			getFiber = function()
				return nil
			end,
		})
		return if result.status == vmTypes.VmStatus.DONE then result.result else nil
	end

	local function push(constant)
		return { op = Op.PUSH_CONST_VAL, a = constant }
	end

	local function read(source, name)
		local result = run({ push(0), push(1), { op = Op.GET_FIELD } }, { source, value.mkStringValue(name) })
		return result and result.v
	end

	--[[
		The names of `source`'s added fields, in order, joined by spaces.
	]]
	local function addedNames(source)
		local names = {}
		if source.added ~= nil then
			source.added:forEach(function(field)
				table.insert(names, field.name)
			end)
		end
		return table.concat(names, " ")
	end

	local pair = value.mkClosedStructValue(PAIR_TYPE_ID, List:from({ value.mkNumberValue(1) }))
	expect:equal("added fields: a value starts with none", pair.added, nil)

	run({
		push(0),
		push(1),
		push(2),
		{ op = Op.SET_FIELD },
		push(3),
		push(4),
		{ op = Op.SET_FIELD },
		push(1),
		push(5),
		{ op = Op.SET_FIELD },
	}, {
		pair,
		value.mkStringValue("z"),
		value.mkNumberValue(7),
		value.mkStringValue("a"),
		value.mkNumberValue(8),
		value.mkNumberValue(9),
	})
	expect:equal("added fields: the names keep the order of first store", addedNames(pair), "z a")
	expect:equal("added fields: a second store replaces the value", read(pair, "z"), 9)
	expect:equal("added fields: the second name reads its value", read(pair, "a"), 8)
	expect:equal("added fields: the slot of the type is untouched", read(pair, "left"), 1)

	local copy = run({ push(0), { op = Op.STRUCT_DEEP_COPY } }, { pair })
	run({ push(0), push(0), { op = Op.STORE_VAR_SLOT, a = 0 } }, { pair })
	local excepted = run(
		{ push(0), push(1), { op = Op.STRUCT_COPY_EXCEPT, a = 1 } },
		{ pair, value.mkStringValue("z") }
	)
	run(
		{ push(0), push(1), push(2), { op = Op.SET_FIELD } },
		{ pair, value.mkStringValue("a"), value.mkNumberValue(0) }
	)
	expect:ok("added fields: a deep copy is another value", copy ~= nil and copy ~= pair)
	if copy ~= nil then
		expect:equal("added fields: a deep copy keeps the names in order", addedNames(copy), "z a")
		expect:equal("added fields: a store into the original does not reach the copy", read(copy, "a"), 8)
	end
	expect:equal("added fields: STORE_VAR_SLOT keeps the names in order", addedNames(variable), "z a")
	expect:equal("added fields: a store into the original does not reach the variable", read(variable, "a"), 8)
	expect:ok("added fields: STRUCT_COPY_EXCEPT gives a value", excepted ~= nil)
	if excepted ~= nil then
		expect:equal("added fields: STRUCT_COPY_EXCEPT leaves the excluded field out", addedNames(excepted), "a")
		expect:equal("added fields: STRUCT_COPY_EXCEPT carries the other's value", read(excepted, "a"), 8)
		expect:equal("added fields: STRUCT_COPY_EXCEPT copies the slot", read(excepted, "left"), 1)
	end
	expect:equal("added fields: the store reached the original", read(pair, "a"), 0)
end

return Suite
