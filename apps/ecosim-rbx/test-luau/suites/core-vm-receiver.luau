--[[
	Pins which value each indirect call passes as the receiver on the Roblox
	target. A function that takes a receiver has it as parameter 0:
	`CALL_MEMBER_ARGS` passes the value below the arguments, the same table and
	not a copy, and `CALL_INDIRECT_ARGS` and `CALL_INDIRECT` pass nil. The
	arguments follow the receiver, and a missing one is nil. A function that takes
	none gets the arguments alone. A function that declares a receiver and has no
	parameter for it faults with `ScriptError` under each of the three.
]]

local Suite = {}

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
	local ctx = {
		services = services,
		getVariableBySlot = function()
			return value.NIL_VALUE
		end,
		setVariableBySlot = function() end,
		getSystemVarBySlot = function()
			return value.NIL_VALUE
		end,
		setSystemVarBySlot = function() end,
		time = 0,
		dt = 0,
		currentTick = 0,
	}

	local receiver = value.mkClosedStructValue("struct:<LuauReceiver>", List:from({ value.mkNumberValue(1) }))
	local argument = value.mkNumberValue(10)
	local constants = { value.mkFunctionValue(1), receiver, argument }

	--[[
		The two kinds of call of the function value in constant 0, each with
		`argc` arguments, all of them constant 2.
	]]
	local function memberCall(argc)
		local code = { { op = Op.PUSH_CONST_VAL, a = 0 }, { op = Op.PUSH_CONST_VAL, a = 1 } }
		for _ = 1, argc do
			table.insert(code, { op = Op.PUSH_CONST_VAL, a = 2 })
		end
		table.insert(code, { op = Op.CALL_MEMBER_ARGS, a = argc })
		return code
	end
	local function bareCall(op, argc)
		local code = { { op = Op.PUSH_CONST_VAL, a = 0 } }
		for _ = 1, argc do
			table.insert(code, { op = Op.PUSH_CONST_VAL, a = 2 })
		end
		table.insert(code, { op = op, a = argc })
		return code
	end

	--[[
		Runs `call` on a function of `numParams` parameters that returns its
		local `returned`, and returns the run's result.
	]]
	local function run(call, takesReceiver, numParams, returned)
		table.insert(call, { op = Op.RET })
		local prog = {
			version = bytecode.BYTECODE_VERSION,
			functions = List:from({
				{ code = List:from(call), numParams = 0 },
				{
					code = List:from({ { op = Op.LOAD_LOCAL, a = returned }, { op = Op.RET } }),
					numParams = numParams,
					takesReceiver = takesReceiver,
				},
			}),
			constantPools = { numbers = List:empty(), strings = List:empty(), values = List:from(constants) },
			variableNames = List:empty(),
			entryPoint = 0,
		}
		local vm = vmModule.VM.new(prog, services.runtime, {})
		local fiber = vm:spawnFiber(1, 0, List:empty(), ctx)
		fiber.instrBudget = 100
		return vm:runFiber(fiber, {
			onHandleCompleted = function() end,
			enqueueRunnable = function() end,
			getFiber = function()
				return nil
			end,
		})
	end

	local function returnedBy(call, takesReceiver, numParams, returned)
		local result = run(call, takesReceiver, numParams, returned)
		return if result.status == vmTypes.VmStatus.DONE then result.result else nil
	end

	expect:ok("receiver: a member call passes the object itself", returnedBy(memberCall(1), true, 2, 0) == receiver)
	expect:ok("receiver: a member call passes the argument after it", returnedBy(memberCall(1), true, 2, 1) == argument)
	expect:ok(
		"receiver: a missing argument of a member call is nil",
		returnedBy(memberCall(0), true, 2, 1) == value.NIL_VALUE
	)
	expect:ok(
		"receiver: a member call of a function that takes none passes the argument alone",
		returnedBy(memberCall(1), nil, 1, 0) == argument
	)
	for _, name in { "CALL_INDIRECT_ARGS", "CALL_INDIRECT" } do
		expect:ok(
			`receiver: {name} passes nil for the receiver`,
			returnedBy(bareCall(Op[name], 1), true, 2, 0) == value.NIL_VALUE
		)
		expect:ok(
			`receiver: {name} passes the argument after it`,
			returnedBy(bareCall(Op[name], 1), true, 2, 1) == argument
		)
	end

	local malformed = {
		CALL_MEMBER_ARGS = memberCall(0),
		CALL_INDIRECT_ARGS = bareCall(Op.CALL_INDIRECT_ARGS, 0),
		CALL_INDIRECT = bareCall(Op.CALL_INDIRECT, 0),
	}
	for name, call in malformed do
		local result = run(call, true, 0, 0)
		expect:equal(
			`receiver: {name} faults on a function with no parameter for its receiver`,
			result.status == vmTypes.VmStatus.FAULT and result.error.code,
			value.ErrorCode.ScriptError
		)
	end
end

return Suite
