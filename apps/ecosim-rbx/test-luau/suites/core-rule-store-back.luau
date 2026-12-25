--[[
	Compiles and runs, on the Roblox target, a rule that assigns through a link:
	`$root mark x = 5`. The compiled rule tests the object in `$root` against
	each registered type that has a field setter and declares `mark`, in the
	order of their type ids. An instance of one gets the changed `mark` through
	its setter, since its getter hands out a copy. Any other object keeps its
	field, which the assignment changed in place.

	`LuauRuleGauge` and `LuauRuleMeter` have a field getter and a field setter
	and declare `mark` under different ids. They are registered in the reverse of
	the order of their type ids. `LuauRulePlain` declares `mark` and has no hooks.

	A second rule, `$root core mark x = 5`, goes through a read-only field that
	holds a host object. `LuauRulePallet`, which types `$root`, declares `core`
	writable; `LuauRuleCrate`, which `$root` holds, declares it read-only and has
	a setter that rejects every store. The field is left as it is, so that setter
	is not called.
]]

local Suite = {}

local GAUGE_MARK = 0
local METER_MARK = 1

--[[
	Runs the checks against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local List = world.core("platform", "list").List
	local Op = world.core("runtime", "bytecode").Op
	local coreTypes = world.core("runtime", "core-types")
	local CoreTypeIds = coreTypes.CoreTypeIds
	local value = world.core("runtime", "value")
	local Struct = world.core("runtime", "type-defs").NativeType.Struct

	local function structId(name)
		return coreTypes.mkTypeId(Struct, name)
	end
	local posId = structId("LuauRulePos")
	local gaugeId = structId("LuauRuleGauge")
	local meterId = structId("LuauRuleMeter")
	local plainId = structId("LuauRulePlain")
	local palletId = structId("LuauRulePallet")
	local crateId = structId("LuauRuleCrate")

	local function mkPos(x, y)
		return value.mkClosedStructValue(posId, List:from({ value.mkNumberValue(x), value.mkNumberValue(y) }))
	end

	--[[
		Runs `<root> <links> = 5` in an environment of its own, with `$root`, a
		variable of type `rootType`, holding `root`. Each link is the type id and
		the name of a field. Returns the host marks, with the number of stores
		the setter of `LuauRuleCrate` was asked for as `crateStores`, the number
		of faults and the linked build.
	]]
	local function runRule(rootType, links, root)
		local marks = {
			[gaugeId] = { x = 1, y = 2, stores = 0 },
			[meterId] = { x = 3, y = 4, stores = 0 },
			crateStores = 0,
		}
		local numberTile = nil
		local module = {
			id = "luau-rule-store-back",
			install = function(_self, api)
				api:defineType({
					coreType = Struct,
					typeId = posId,
					name = "LuauRulePos",
					atomId = 20011,
					fields = List:from({
						{ name = "x", typeId = CoreTypeIds.Number, fieldIndex = 0 },
						{ name = "y", typeId = CoreTypeIds.Number, fieldIndex = 1 },
					}),
					accessors = true,
				})
				local function defineHooked(name, typeId, atomId, markId)
					local mark = marks[typeId]
					api:defineType({
						coreType = Struct,
						typeId = typeId,
						name = name,
						atomId = atomId,
						fields = List:from({ { name = "mark", typeId = posId, fieldIndex = markId } }),
						fieldGetter = function(_source, fieldId)
							return if fieldId == markId then mkPos(mark.x, mark.y) else nil
						end,
						fieldSetter = function(_source, fieldId, stored)
							if fieldId ~= markId then
								return false
							end
							mark.x = stored.v:get(0).v
							mark.y = stored.v:get(1).v
							mark.stores += 1
							return true
						end,
						accessors = true,
					})
				end
				defineHooked("LuauRuleMeter", meterId, 20013, METER_MARK)
				defineHooked("LuauRuleGauge", gaugeId, 20012, GAUGE_MARK)
				api:defineType({
					coreType = Struct,
					typeId = plainId,
					name = "LuauRulePlain",
					atomId = 20014,
					fields = List:from({ { name = "mark", typeId = posId, fieldIndex = 0 } }),
				})
				api:defineType({
					coreType = Struct,
					typeId = palletId,
					name = "LuauRulePallet",
					atomId = 20015,
					fields = List:from({ { name = "core", typeId = gaugeId, fieldIndex = 0 } }),
					accessors = true,
				})
				api:defineType({
					coreType = Struct,
					typeId = crateId,
					name = "LuauRuleCrate",
					atomId = 20016,
					fields = List:from({ { name = "core", typeId = gaugeId, fieldIndex = 0, readOnly = true } }),
					fieldGetter = function()
						return value.mkNativeStructValue(gaugeId, {})
					end,
					fieldSetter = function()
						marks.crateStores += 1
						return false
					end,
				})
				numberTile = app.BrainTileLiteralDef.new(
					CoreTypeIds.Number,
					5,
					{ valueLabel = "luau five", persist = false },
					api.brainServices
				)
				api:registerTile(numberTile)
			end,
		}
		local environment = app.createWendooEnvironment({ modules = { app.coreModule(), module } })
		local brainDef = app.BrainDef:emptyBrainDef(environment.brainServices, "Luau Store Back")
		local rootTile = app.BrainTileVariableDef.new("variable:luau.root", "root", rootType, "luau.root")
		brainDef:catalog():registerTileDef(rootTile)

		local tiles = environment.brainServices.edit.tiles
		local rule = brainDef:pages():get(0):children():get(0)
		local side = rule["do"](rule)
		side:appendTile(rootTile)
		for _, link in links do
			side:appendTile(tiles:get(app.mkAccessorTileId(link.typeId, link.name)))
		end
		side:appendTile(tiles:get(app.mkOperatorTileId(app.CoreOpId.Assign)))
		side:appendTile(numberTile)

		local faults = 0
		local build = environment:linkBrain(brainDef)
		local brain = environment:createBrain(brainDef, {
			vmEvents = {
				onFiberFault = function()
					faults += 1
				end,
			},
		})
		brain:startup()
		brain:setVariable("root", root)
		brain:think(16)
		return marks, faults, build
	end

	local markX = { { typeId = gaugeId, name = "mark" }, { typeId = posId, name = "x" } }

	for _, case in
		{
			{ name = "gauge", typeId = gaugeId, x = 5, y = 2 },
			{ name = "meter", typeId = meterId, x = 5, y = 4 },
		}
	do
		local marks, faults = runRule(gaugeId, markX, value.mkNativeStructValue(case.typeId, {}))
		local stored = marks[case.typeId]
		expect:equal(string.format("rule store back: a %s raises no fault", case.name), faults, 0)
		expect:equal(string.format("rule store back: the host of a %s has the new x", case.name), stored.x, case.x)
		expect:equal(string.format("rule store back: the host of a %s keeps its y", case.name), stored.y, case.y)
		expect:equal(string.format("rule store back: the setter of a %s runs once", case.name), stored.stores, 1)
		expect:equal(
			string.format("rule store back: no other setter runs for a %s", case.name),
			marks[gaugeId].stores + marks[meterId].stores,
			1
		)
	end

	local plainMark = mkPos(6, 7)
	local plain = value.mkClosedStructValue(plainId, List:from({ plainMark }))
	local plainMarks, plainFaults, build = runRule(gaugeId, markX, plain)
	expect:equal("rule store back: a plain struct raises no fault", plainFaults, 0)
	expect:equal(
		"rule store back: a plain struct runs no setter",
		plainMarks[gaugeId].stores + plainMarks[meterId].stores,
		0
	)
	expect:ok("rule store back: a plain struct keeps its field", plain.v:get(0) == plainMark)
	expect:equal("rule store back: a plain struct's field has the new x", plainMark.v:get(0).v, 5)

	local heldMarks, heldFaults = runRule(
		palletId,
		{ { typeId = palletId, name = "core" }, markX[1], markX[2] },
		value.mkNativeStructValue(crateId, {})
	)
	expect:equal("rule store back: a read-only field holding a host object raises no fault", heldFaults, 0)
	expect:equal("rule store back: the setter of the read-only field is not called", heldMarks.crateStores, 0)
	expect:equal("rule store back: the host object it holds has the new x", heldMarks[gaugeId].x, 5)
	expect:equal("rule store back: the setter of the held object runs once", heldMarks[gaugeId].stores, 1)

	local program = build.program.program
	local tested = {}
	program.functions:forEach(function(fn)
		fn.code:forEach(function(ins)
			if ins.op == Op.INSTANCE_OF then
				table.insert(tested, program.types:get(ins.a).typeId)
			end
		end)
	end)
	expect:equal(
		"rule store back: the types are tested in the order of their ids",
		table.concat(tested, " "),
		gaugeId .. " " .. meterId
	)
end

return Suite
