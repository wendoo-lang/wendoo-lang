--[[
	Pins the call site core's VM binds for a call on the Roblox target. A
	call made under no action body binds its operand `c`; a call made inside
	an action body binds `S * (p + 1) + c`, where `p` is the call site of the
	innermost action body and `S` the program's call-site count, one more than
	its largest operand.

	The hand-assembled program: function 0 calls the host function `count` at
	call site 0, then the synchronous bytecode action `counter` at call sites 1
	and 2. The action's body, function 1, calls `count` at call site 3, so S is
	4 and the body's call binds 11 under placement 1 and 15 under placement 2.
	`count` adds one to the state of the call site it is bound to, through
	`getCallSiteState` and `setCallSiteState`, and records the call site and
	the count. The program runs twice on one context, so each call site counts
	to 2 on its own.
]]

local Suite = {}

local COUNT_FN_ID = 7111
local RULE_SITE = 0
local PLACEMENT_A = 1
local PLACEMENT_B = 2
local BODY_SITE = 3
local CALL_SITE_COUNT = BODY_SITE + 1

--[[
	The call site a call with operand `c` binds inside the body placed at `p`.
]]
local function bound(p, c)
	return CALL_SITE_COUNT * (p + 1) + c
end

--[[
	Runs the program twice and returns what `count` recorded, in order.
]]
local function runTwice(world)
	local List = world.core("platform", "list").List
	local bytecode = world.core("runtime", "bytecode")
	local value = world.core("runtime", "value")
	local vmModule = world.core("runtime", "vm")
	local context = world.core("runtime", "context")
	local FunctionRegistry = world.core("runtime", "functions").FunctionRegistry
	local mkCallDef = world.core("runtime", "function-defs").mkCallDef
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local Op = bytecode.Op

	local records = {}
	local callDef = mkCallDef({ type = "seq", items = {} })
	local functions = FunctionRegistry.new()
	functions:register(COUNT_FN_ID, "count", false, {
		exec = function(ctx)
			local count = (context.getCallSiteState(ctx) or 0) + 1
			context.setCallSiteState(ctx, count)
			table.insert(records, { site = ctx.currentCallSiteId, count = count })
			return value.NIL_VALUE
		end,
	}, callDef)

	local prog = {
		version = bytecode.BYTECODE_VERSION,
		functions = List:from({
			{
				code = List:from({
					{ op = Op.HOST_CALL, a = COUNT_FN_ID, b = 0, c = RULE_SITE },
					{ op = Op.POP },
					{ op = Op.ACTION_CALL, a = 0, b = 0, c = PLACEMENT_A },
					{ op = Op.POP },
					{ op = Op.ACTION_CALL, a = 0, b = 0, c = PLACEMENT_B },
					{ op = Op.POP },
					{ op = Op.PUSH_CONST_VAL, a = 0 },
					{ op = Op.RET },
				}),
				numParams = 0,
			},
			{
				code = List:from({
					{ op = Op.HOST_CALL, a = COUNT_FN_ID, b = 0, c = BODY_SITE },
					{ op = Op.POP },
					{ op = Op.PUSH_CONST_VAL, a = 0 },
					{ op = Op.RET },
				}),
				numParams = 0,
			},
		}),
		constantPools = { numbers = List:empty(), strings = List:empty(), values = List:from({ value.NIL_VALUE }) },
		variableNames = List:empty(),
		entryPoint = 0,
		actions = List:from({
			{
				binding = "bytecode",
				descriptor = { key = "counter", kind = "actuator", callDef = callDef, isAsync = false },
				entryFuncId = 1,
				numStateSlots = 0,
			},
		}),
	}

	local services = createServices({ runtime = { functions = functions } })
	local vm = vmModule.VM.new(prog, services.runtime, {})
	local scheduler = vmModule.FiberScheduler.new(vm, { defaultBudget = 1000, autoGcHandles = true })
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
	for _ = 1, 2 do
		scheduler:spawn(0, List:empty(), ctx)
		scheduler:tick()
	end
	return records
end

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local records = runTwice(world)
	local expected = {
		{ site = RULE_SITE, count = 1 },
		{ site = bound(PLACEMENT_A, BODY_SITE), count = 1 },
		{ site = bound(PLACEMENT_B, BODY_SITE), count = 1 },
		{ site = RULE_SITE, count = 2 },
		{ site = bound(PLACEMENT_A, BODY_SITE), count = 2 },
		{ site = bound(PLACEMENT_B, BODY_SITE), count = 2 },
	}
	expect:equal("call site binding: count is called six times", #records, #expected)
	for i, want in expected do
		local got = records[i]
		expect:equal(string.format("call site binding: call %d binds call site %d", i, want.site), got and got.site, want.site)
		expect:equal(
			string.format("call site binding: call %d counts %d at its call site", i, want.count),
			got and got.count,
			want.count
		)
	end
end

return Suite
