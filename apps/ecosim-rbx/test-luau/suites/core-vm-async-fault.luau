--[[
	Pins core's VM on the Roblox target when a host async dispatch faults
	after allocating its handle. Hand-assembled programs drive the emitted
	`VM` and `FiberScheduler` over the test-only platform services:

	- `HOST_CALL_ASYNC` whose host function raises a value the suite holds,
	  and `HOST_ACTION_CALL_ASYNC` whose `execAsync` does the same: the fiber
	  faults with `ErrorCode.ScriptError`, the fault's `detail` is that very
	  value, and no handle is live afterwards;
	- on each of the two paths, a dispatch taking no argument over an operand
	  stack at its cap: the push of the handle value overflows, the fiber
	  faults with `ErrorCode.StackOverflow`, and no handle is live afterwards.

	The VM rethrows the raise it caught after freeing the handle, so the code
	and the detail the dispatch loop gives the fault are the raise's own.
	Checks compare codes, states, counts and identities, never message words.
]]

local Suite = {}

local RAISE_ID = 7102
local FULL_STACK_SIZE = 2

--[[
	Runs one program on a fresh VM and returns the faults it reported and the
	VM. `op` is the dispatch opcode, `registerBody` registers the raising body
	under `RAISE_ID` on the registries it is given, `fillStack` pushes
	`FULL_STACK_SIZE` values before the dispatch, and `maxStackSize` caps the
	operand stack when set.
]]
local function runOnce(world, op, registerBody, fillStack, maxStackSize)
	local List = world.core("platform", "list").List
	local Op = world.core("runtime", "bytecode").Op
	local BYTECODE_VERSION = world.core("runtime", "bytecode").BYTECODE_VERSION
	local value = world.core("runtime", "value")
	local vmModule = world.core("runtime", "vm")
	local FunctionRegistry = world.core("runtime", "functions").FunctionRegistry
	local BrainActionRegistry = world.core("runtime", "action-registry").BrainActionRegistry
	local mkCallDef = world.core("runtime", "function-defs").mkCallDef
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices

	local functions = FunctionRegistry.new()
	local actions = BrainActionRegistry.new()
	registerBody(functions, actions, mkCallDef({ type = "seq", items = {} }))

	local code = {}
	if fillStack then
		for _ = 1, FULL_STACK_SIZE do
			table.insert(code, { op = Op.PUSH_CONST_VAL, a = 0 })
		end
	end
	table.insert(code, { op = op, a = RAISE_ID, b = 0, c = 0 })
	table.insert(code, { op = Op.AWAIT })
	table.insert(code, { op = Op.RET })

	local prog = {
		version = BYTECODE_VERSION,
		functions = List:from({ { code = List:from(code), numParams = 0 } }),
		constantPools = { numbers = List:empty(), strings = List:empty(), values = List:from({ value.NIL_VALUE }) },
		variableNames = List:empty(),
		entryPoint = 0,
	}

	local faults = {}
	local options = {
		maxHandles = 2,
		events = {
			onFiberFault = function(payload)
				table.insert(faults, payload.err)
			end,
		},
	}
	if maxStackSize ~= nil then
		options.maxStackSize = maxStackSize
	end
	local services = createServices({ runtime = { functions = functions, actions = actions } })
	local vm = vmModule.VM.new(prog, services.runtime, options)
	local scheduler = vmModule.FiberScheduler.new(vm, { defaultBudget = 1000, autoGcHandles = true })
	local ctx = {
		services = createServices(),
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
	scheduler:spawn(0, List:empty(), ctx)
	scheduler:tick()
	return faults, vm
end

--[[
	The two host paths: the opcode and a registrar putting `body` under
	`RAISE_ID` as an async host function or an async host action.
]]
local function paths()
	return {
		{
			name = "HOST_CALL_ASYNC",
			opName = "HOST_CALL_ASYNC",
			register = function(body)
				return function(functions, _actions, callDef)
					functions:register(RAISE_ID, "raise", true, { exec = body }, callDef)
				end
			end,
		},
		{
			name = "HOST_ACTION_CALL_ASYNC",
			opName = "HOST_ACTION_CALL_ASYNC",
			register = function(body)
				return function(_functions, actions, callDef)
					actions:register({
						binding = "host",
						id = RAISE_ID,
						descriptor = { key = "raise", kind = "actuator", callDef = callDef, isAsync = true },
						execAsync = body,
					})
				end
			end,
		},
	}
end

--[[
	Runs an `ACTION_CALL_ASYNC` of a bytecode action under a fiber cap of one,
	so the scheduler refuses the child fiber the dispatch spawns. Returns the
	faults reported and the VM.
]]
local function runRefusedChild(world)
	local List = world.core("platform", "list").List
	local bytecode = world.core("runtime", "bytecode")
	local value = world.core("runtime", "value")
	local vmModule = world.core("runtime", "vm")
	local mkCallDef = world.core("runtime", "function-defs").mkCallDef
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local Op = bytecode.Op

	local prog = {
		version = bytecode.BYTECODE_VERSION,
		functions = List:from({
			{
				code = List:from({ { op = Op.ACTION_CALL_ASYNC, a = 0, b = 0, c = 0 }, { op = Op.AWAIT }, { op = Op.RET } }),
				numParams = 0,
			},
			{ code = List:from({ { op = Op.PUSH_CONST_VAL, a = 0 }, { op = Op.RET } }), numParams = 0 },
		}),
		constantPools = { numbers = List:empty(), strings = List:empty(), values = List:from({ value.NIL_VALUE }) },
		variableNames = List:empty(),
		entryPoint = 0,
		actions = List:from({
			{
				binding = "bytecode",
				descriptor = {
					key = "child",
					kind = "actuator",
					callDef = mkCallDef({ type = "seq", items = {} }),
					isAsync = true,
				},
				entryFuncId = 1,
			},
		}),
	}
	local faults = {}
	local vm = vmModule.VM.new(prog, createServices().runtime, {
		maxHandles = 2,
		events = {
			onFiberFault = function(payload)
				table.insert(faults, payload.err)
			end,
		},
	})
	local scheduler = vmModule.FiberScheduler.new(vm, { defaultBudget = 1000, autoGcHandles = true, maxFibers = 1 })
	scheduler:spawn(0, List:empty(), {
		services = createServices(),
		time = 0,
		dt = 0,
		currentTick = 0,
	})
	scheduler:tick()
	return faults, vm
end

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local Op = world.core("runtime", "bytecode").Op
	local ErrorCode = world.core("runtime", "value").ErrorCode

	for _, path in paths() do
		local raised = { raisedBy = path.name }
		local bodyCalls = 0
		local faults, vm = runOnce(
			world,
			Op[path.opName],
			path.register(function()
				bodyCalls += 1
				error(raised)
			end),
			false,
			nil
		)
		expect:equal(path.name .. ": the raising body is called", bodyCalls, 1)
		expect:equal(path.name .. ": a raising body faults the fiber once", #faults, 1)
		local fault = faults[1]
		expect:equal(path.name .. ": a raising body faults ScriptError", fault and fault.code, ErrorCode.ScriptError)
		expect:ok(
			path.name .. ": the fault's detail is the raised value",
			fault ~= nil and fault.detail == raised,
			string.format("detail is a %s", typeof(fault and fault.detail))
		)
		expect:equal(path.name .. ": a raising body leaves no live handle", vm.handles:size(), 0)

		local held = 0
		local overflowFaults, overflowVm = runOnce(
			world,
			Op[path.opName],
			path.register(function()
				held += 1
			end),
			true,
			FULL_STACK_SIZE
		)
		expect:equal(path.name .. ": the overflowing dispatch faults once", #overflowFaults, 1)
		expect:equal(
			path.name .. ": the handle push overflow faults StackOverflow",
			overflowFaults[1] and overflowFaults[1].code,
			ErrorCode.StackOverflow
		)
		expect:equal(path.name .. ": the body is never called on an overflow", held, 0)
		expect:equal(path.name .. ": the overflow leaves no live handle", overflowVm.handles:size(), 0)
	end

	local refusedFaults, refusedVm = runRefusedChild(world)
	expect:equal("ACTION_CALL_ASYNC: a refused child faults the dispatcher once", #refusedFaults, 1)
	expect:equal(
		"ACTION_CALL_ASYNC: a refused child faults StackOverflow",
		refusedFaults[1] and refusedFaults[1].code,
		ErrorCode.StackOverflow
	)
	expect:equal("ACTION_CALL_ASYNC: a refused child leaves no live handle", refusedVm.handles:size(), 0)
end

return Suite
