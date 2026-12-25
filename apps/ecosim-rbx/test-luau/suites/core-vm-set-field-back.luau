--[[
	Pins `SET_FIELD_BACK` on the Roblox target. The instruction stores a value
	back into the field it was read from only where the source is a struct whose
	own type registers a `fieldSetter` and declares the name: the setter gets the
	field's id and the value itself. A struct of a plain type keeps what its slot
	holds and gets no added field, and a nil source is left as it is. A field
	declared read-only gets no setter call for a value whose own type has a
	field hook, and gets one for a plain value.

	`LuauBackHooked` and `LuauBackPlain` are registered types with a field `pos`,
	whose id is 2 on the first and 0 on the second. `LuauBackHooked` also has the
	read-only field `target`, whose id is 3.
]]

local Suite = {}

local HOOKED_POS = 2
local HOOKED_TARGET = 3

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local List = world.core("platform", "list").List
	local bytecode = world.core("runtime", "bytecode")
	local CoreTypeIds = world.core("runtime", "core-types").CoreTypeIds
	local value = world.core("runtime", "value")
	local vmModule = world.core("runtime", "vm")
	local vmTypes = world.core("runtime", "vm-types")
	local createServices = world.core("runtime", "test-only-runtime-services-factory").__test__createPlatformServices
	local createBrainServices =
		world.core("brain", "test-only-brain-services-factory").__test__createBrainServices
	local Op = bytecode.Op

	local types = createBrainServices().runtime.types
	local services = createServices({ runtime = { types = types } })
	local stores = {}
	local hookedId = types:addStructType("LuauBackHooked", {
		atomId = 20001,
		fields = List:from({
			{ name = "pos", typeId = CoreTypeIds.Number, fieldIndex = HOOKED_POS },
			{ name = "target", typeId = CoreTypeIds.Any, fieldIndex = HOOKED_TARGET, readOnly = true },
		}),
		fieldSetter = function(source, fieldId, stored)
			table.insert(stores, { source = source, fieldId = fieldId, value = stored })
			return true
		end,
	})
	local plainId = types:addStructType("LuauBackPlain", {
		atomId = 20002,
		fields = List:from({ { name = "pos", typeId = CoreTypeIds.Number, fieldIndex = 0 } }),
	})

	--[[
		Runs `SET_FIELD_BACK` over the three operands. Returns whether the fiber
		finished, and the value the instruction left.
	]]
	local function storeBack(source, name, stored)
		local prog = {
			version = bytecode.BYTECODE_VERSION,
			functions = List:from({
				{
					code = List:from({
						{ op = Op.PUSH_CONST_VAL, a = 0 },
						{ op = Op.PUSH_CONST_VAL, a = 1 },
						{ op = Op.PUSH_CONST_VAL, a = 2 },
						{ op = Op.SET_FIELD_BACK },
						{ op = Op.RET },
					}),
					numParams = 0,
				},
			}),
			constantPools = {
				numbers = List:empty(),
				strings = List:empty(),
				values = List:from({ source, value.mkStringValue(name), stored }),
			},
			variableNames = List:empty(),
			entryPoint = 0,
		}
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
		local done = result.status == vmTypes.VmStatus.DONE
		return done, if done then result.result else nil
	end

	local stored = value.mkNumberValue(5)

	local hooked = value.mkClosedStructValue(hookedId, List:empty())
	local hookedDone, hookedLeft = storeBack(hooked, "pos", stored)
	expect:ok("store back: a hooked type finishes", hookedDone)
	expect:ok("store back: a hooked type leaves the source", hookedLeft == hooked)
	expect:equal("store back: the setter is called once", #stores, 1)
	if #stores == 1 then
		expect:equal("store back: the setter gets the field's id", stores[1].fieldId, HOOKED_POS)
		expect:ok("store back: the setter gets the source", stores[1].source == hooked)
		expect:ok("store back: the setter gets the value itself", stores[1].value == stored)
	end
	storeBack(hooked, "tag", stored)
	expect:equal("store back: the setter is not called for a name the type lacks", #stores, 1)
	expect:equal("store back: a hooked type gets no added field", hooked.added, nil)

	local held = value.mkNumberValue(1)
	local plain = value.mkClosedStructValue(plainId, List:from({ held }))
	local plainDone, plainLeft = storeBack(plain, "pos", stored)
	expect:ok("store back: a plain type finishes", plainDone)
	expect:ok("store back: a plain type leaves the source", plainLeft == plain)
	expect:ok("store back: a plain type keeps its slot", plain.v:get(0) == held)
	storeBack(plain, "tag", stored)
	expect:equal("store back: a plain type gets no added field", plain.added, nil)

	local before = #stores
	local liveDone, liveLeft = storeBack(hooked, "target", value.mkClosedStructValue(hookedId, List:empty()))
	expect:ok("store back: a read-only field given a hooked value finishes", liveDone)
	expect:ok("store back: a read-only field given a hooked value leaves the source", liveLeft == hooked)
	expect:equal("store back: a read-only field given a hooked value gets no setter call", #stores, before)
	storeBack(hooked, "target", plain)
	expect:equal("store back: a read-only field given a plain value gets the setter call", #stores, before + 1)
	expect:ok("store back: that call has the plain value", stores[#stores].value == plain)

	local nilDone, nilLeft = storeBack(value.NIL_VALUE, "pos", stored)
	expect:ok("store back: a nil source finishes", nilDone)
	expect:ok("store back: a nil source is left as it is", nilLeft == value.NIL_VALUE)
end

return Suite
