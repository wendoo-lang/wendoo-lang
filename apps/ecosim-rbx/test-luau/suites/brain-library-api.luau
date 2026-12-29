--[[
	Calls the host functions user TypeScript reaches the world and its rule's
	target through, on the emitted Luau. The creature that looks stands at
	(500, 384) heading 0, so +x is ahead of it and +y to its right.
]]

local Suite = {}

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local List = app.List
	local NIL = app.NIL_VALUE
	local types = world.server("brain", "type-system")
	local barrier = world.server("brain", "barrier")

	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})
	local runtime = environment.brainServices.runtime

	local function creature(actorId, x, y)
		return {
			actorId = actorId,
			archetype = "plant",
			energy = 50,
			maxEnergy = 100,
			isDying = false,
			sprite = { x = x, y = y, rotation = 0, body = {} },
			debugTargetPositions = {},
		}
	end

	local plant = creature(2, 600, 484)
	local dead = creature(3, 600, 384)
	dead.isDying = true
	local rock = barrier.Barrier.new("obstacle", 1, { position = { x = 560, y = 384 }, angle = 0 }, 20, 400)
	local barriers = barrier.wallBarriers(1600, 1200)
	table.insert(barriers, rock)

	local looker = creature(1, 500, 384)
	looker.engine = {
		barriers = barriers,
		getActorById = function(_, id)
			return if id == plant.actorId then plant else nil
		end,
		getBarrierById = function(_, id)
			return if id == rock.id then rock else nil
		end,
	}

	local variables = {}
	local ctx = {
		data = looker,
		services = {
			runtime = runtime,
			brain = {
				ruleVars = {
					getByName = function(_, _rule, name)
						return variables[name] or NIL
					end,
					setByName = function(_, _rule, name, value)
						variables[name] = value
					end,
				},
			},
		},
	}

	local function call(name, ...)
		return runtime.functions:get(name).fn.exec(ctx, List:from({ ... }))
	end
	local ref = types.mkActorRefDirect

	expect:equal("library api: every wall", app.extractListValue(call("EngineContext.getWalls", NIL)):size(), 4)
	local obstacles = app.extractListValue(call("EngineContext.getObstacles", NIL))
	expect:equal("library api: every obstacle", obstacles:size(), 1)
	expect:equal("library api: an obstacle is the barrier itself", obstacles:get(0).native, rock)

	local actorRef = runtime.types:get(types.EcosimTypeIds.ActorRef)
	local function field(value, name)
		return actorRef.fieldGetter(value, actorRef.fieldIndexByName:get(name), ctx)
	end
	expect:equal("library api: the kind of an obstacle", app.extractStringValue(field(ref(rock), "kind")), "obstacle")
	expect:equal("library api: the kind of a plant", app.extractStringValue(field(ref(plant), "kind")), "plant")

	-- The plant's brain has the pages Grow and Frozen, and is on Frozen.
	local pages = List:from({
		{ pageIndex = 0, pageId = "pGrow", pageName = "Grow" },
		{ pageIndex = 1, pageId = "pFrozen", pageName = "Frozen" },
	})
	plant.brain = {
		getCurrentPageId = function()
			return "pFrozen"
		end,
		getPages = function()
			return pages
		end,
	}
	dead.brain = plant.brain
	local page = field(ref(plant), "current page")
	local pageType = runtime.types:get(types.EcosimTypeIds.Page)
	local function pageField(name)
		return pageType.fieldGetter(page, pageType.fieldIndexByName:get(name), ctx)
	end
	expect:equal("current page: its name", app.extractStringValue(pageField("name")), "Frozen")
	expect:equal("current page: its number", app.extractNumberValue(pageField("number")), 2)
	expect:equal("current page: none for an obstacle", field(ref(rock), "current page"), nil)
	expect:equal("current page: none for a dead creature", field(ref(dead), "current page"), nil)

	local pageTypeId, stringTypeId, numberTypeId =
		types.EcosimTypeIds.Page, app.CoreTypeIds.String, app.CoreTypeIds.Number
	-- Checks `equal to` and `not equal to`, each with the page first and then second.
	local function compares(name, operandTypeId, operand, equal, notEqual)
		for op, expected in { eq = equal, ne = notEqual } do
			local function verdict(leftTypeId, rightTypeId, left, right)
				local fn = `$$op_{op}_{leftTypeId}_{rightTypeId}_to_{app.CoreTypeIds.Boolean}`
				return call(fn, left, right).v
			end
			expect:equal(`current page: {op} {name}`, verdict(pageTypeId, operandTypeId, page, operand), expected)
			expect:equal(`current page: {name} {op}`, verdict(operandTypeId, pageTypeId, operand, page), expected)
		end
	end
	compares("its id", stringTypeId, app.mkStringValue("pFrozen"), true, false)
	compares("its name", stringTypeId, app.mkStringValue("Frozen"), true, false)
	compares("another name", stringTypeId, app.mkStringValue("Grow"), false, true)
	compares("its position", numberTypeId, app.mkNumberValue(2), true, false)
	compares("another position", numberTypeId, app.mkNumberValue(1), false, true)
	compares("not-a-number", numberTypeId, app.mkNumberValue(0 / 0), false, false)
	compares("itself", pageTypeId, page, true, false)
	compares("nothing", pageTypeId, NIL, false, false)

	-- A plant's body is 7.5 pixels in radius, and the world is 1600 by 1200.
	local function placedAt(name, x, y, expectedX, expectedY)
		local mover = creature(4, 400, 300)
		mover.engine = { worldWidth = 1600, worldHeight = 1200 }
		mover.sprite.setPosition = function(sprite, toX, toY)
			sprite.x, sprite.y = toX, toY
		end
		local place = types.mkVector2Value(app.Vector2.new(x, y))
		expect:ok(name .. " is taken", actorRef.fieldSetter(ref(mover), actorRef.fieldIndexByName:get("position"), place, ctx))
		expect:equal(name .. ", x", mover.sprite.x, expectedX)
		expect:equal(name .. ", y", mover.sprite.y, expectedY)
	end
	placedAt("library api: a place inside the world", 612.25, 99.5, 612.25, 99.5)
	placedAt("library api: a place past the left and bottom edges", -200, 5000, 7.5, 1192.5)
	placedAt("library api: a place past the right and top edges", math.huge, -math.huge, 1592.5, 7.5)
	placedAt("library api: an x that is not a number", 0 / 0, 200, 400, 200)
	placedAt("library api: a y that is not a number", 200, 0 / 0, 200, 300)

	local function pointIs(name, target, side, x, y)
		local value = call("ActorRef.nearestPointOn", ref(looker), ref(target), side and app.mkStringValue(side) or NIL)
		if x == nil then
			expect:equal(name, value, NIL)
			return
		end
		local point = types.extractVector2(value)
		if expect:ok(name .. " exists", point ~= nil) then
			expect:ok(name, math.abs(point.X - x) < 1e-6 and math.abs(point.Y - y) < 1e-6)
		end
	end
	pointIs("library api: a creature is its center", plant, nil, 600, 484)
	pointIs("library api: 45 degrees is in front", plant, "front", 600, 484)
	pointIs("library api: and not on the right", plant, "right")
	pointIs("library api: a rock is its nearest point", rock, nil, 550, 384)
	pointIs("library api: a rock is on its left part", rock, "left", 550, 334)
	pointIs("library api: a wall behind is on the left", barriers[1], "left", 0, 384)
	pointIs("library api: a wall behind is not in front", barriers[1], "front")
	pointIs("library api: an unknown side", rock, "behind")
	pointIs("library api: a dead creature", dead)

	local function foundCount()
		local found = app.extractListValue(variables.targetActors)
		return found and found:size()
	end
	call("BrainContext.setTargetActor", NIL, ref(plant))
	expect:equal("library api: a target alone", call("BrainContext.getTargetActor", NIL).native, plant)
	expect:equal("library api: is all that was found", foundCount(), 1)
	expect:ok("library api: with its position", app.isListValue(variables.targetPositions))

	call("BrainContext.setTargetActor", NIL, ref(rock), app.mkListValue("", List:from({ ref(plant), ref(dead), ref(rock) })))
	expect:equal("library api: an obstacle as the target", call("BrainContext.getTargetActor", NIL).native, rock)
	expect:equal("library api: found with a plant, the dead left out", foundCount(), 2)
	expect:equal("library api: by their ids alone", variables.targetPositions, NIL)

	call("BrainContext.setTargetActor", NIL, NIL)
	for _, name in { "targetActor", "targetPos", "targetActors", "targetPositions" } do
		expect:equal("library api: null clears " .. name, variables[name], NIL)
	end
end

return Suite
