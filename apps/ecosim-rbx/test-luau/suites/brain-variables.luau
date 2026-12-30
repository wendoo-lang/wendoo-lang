--[[
	Runs an edited brain on living creatures through the emitted engine, and
	checks what each keeps: its variables and its page, and not its timers.
	Also checks that a creature follows the pages of its brain through an update.
]]

local roblox = require("@lune/roblox")

local Suite = {}

local STEP_MS = 100

local SEE = "tile.sensor->sensor.see"
local TIMEOUT = "tile.sensor->sensor.timeout"
local ASSIGN = "tile.op->assign"
local TRUE = "tile.literal->boolean:<boolean>->true"

local function rule(when, action)
	return { version = 1, when = when, ["do"] = action or {}, children = {} }
end

local function variable(name, varType)
	return { version = 1, kind = "variable", varName = name, varType = varType, uniqueId = name }
end

local function page(id, rules)
	return { version = 2, pageId = id, name = id, rules = rules }
end

--[[
	A two-page brain that reads `score`, `spot`, `friend` and `label`, and sets
	`rang` when one second has passed on its first page. `label` is of `labelType`.
	With `pageBefore`, a page of that id stands before the two.
]]
local function timedBrain(labelType, pageBefore)
	local brain = {
		version = 1,
		name = "Timed Brain",
		catalog = {
			{ version = 2, kind = "page", pageId = "VariablesFirst", label = "First" },
			{ version = 2, kind = "page", pageId = "VariablesSecond", label = "Second" },
			{
				version = 2,
				kind = "literal",
				tileId = TRUE,
				valueType = "boolean:<boolean>",
				value = true,
				valueLabel = "true",
				displayFormat = "default",
			},
			variable("score", "number:<number>"),
			variable("rang", "boolean:<boolean>"),
			variable("spot", "struct:<Vector2>"),
			variable("friend", "struct:<ActorRef>"),
			variable("label", labelType),
		},
		pages = {
			page("VariablesFirst", {
				rule({ TIMEOUT }, { "tile.var->rang", ASSIGN, TRUE }),
				rule({ "tile.var->score" }),
				rule({ "tile.var->spot" }),
				rule({ "tile.var->friend" }),
				rule({ "tile.var->label" }),
			}),
			page("VariablesSecond", { rule({}) }),
		},
	}
	if pageBefore then
		table.insert(brain.catalog, { version = 2, kind = "page", pageId = pageBefore, label = pageBefore })
		table.insert(brain.pages, 1, page(pageBefore, { rule({}) }))
	end
	return brain
end

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local List = world.core("platform", "list").List
	local value = world.core("runtime", "value")
	local Engine = world.server("brain", "engine").Engine
	local Actor = world.server("brain", "actor").Actor
	local num = value.mkNumberValue

	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})
	local function definition(labelType, pageBefore)
		return environment:deserializeBrainJsonFromPlain(timedBrain(labelType, pageBefore), "ecosim-rbx")
	end
	local function numberOf(actor, name)
		return value.extractNumberValue(actor.brain:getVariable(name))
	end

	local engine = Engine.new(environment, {}, roblox.Instance.new("Folder"))
	local first = definition("number:<number>")
	engine.brains = { carnivore = first, herbivore = first, plant = first }
	local function newCreature()
		local actor = Actor.new(engine, "herbivore", engine:getBrainDef("herbivore"))
		table.insert(engine.actorsByArchetype.herbivore, actor)
		return actor
	end
	local one, two = newCreature(), newCreature()
	local function think(from, to)
		for time = from, to, STEP_MS do
			one.brain:think(time)
		end
	end
	local function rang()
		return value.extractBooleanValue(one.brain:getVariable("rang"))
	end

	local spot = value.mkClosedStructValue("struct:<Vector2>", List:from({ num(1), num(2) }))
	one.brain:setVariable("score", num(7))
	two.brain:setVariable("score", num(3))
	one.brain:setVariable("spot", spot)
	one.brain:setVariable("friend", value.mkNativeStructValue("struct:<ActorRef>", two))
	one.brain:setVariable("label", num(5))
	think(100, 900)
	engine:updateBrainDef("herbivore", definition("string:<string>"))

	expect:equal("variables: an edited brain keeps a number", numberOf(one, "score"), 7)
	expect:equal("variables: each creature keeps its own", numberOf(two, "score"), 3)
	local kept = one.brain:getVariable("spot")
	expect:equal("variables: it keeps a struct", kept.v:get(0).v + kept.v:get(1).v, 3)
	expect:ok("variables: as a copy", kept ~= spot, "the same table")
	expect:equal("variables: it keeps an actor", one.brain:getVariable("friend").native, two)
	expect:equal(
		"variables: one with another type starts over",
		value.extractStringValue(one.brain:getVariable("label")),
		""
	)

	think(1000, 1800)
	expect:equal("variables: a timer starts over", rang(), false)
	think(1900, 2200)
	expect:equal("variables: and runs", rang(), true)

	one.brain:requestPageChange(1)
	think(2300, 2300)
	expect:equal("variables: the creature goes to its second page", one.brain:getCurrentPageId(), "VariablesSecond")
	engine:updateBrainDef("herbivore", definition("string:<string>", "VariablesAdded"))
	expect:equal(
		"variables: an edited brain stays on it, with a page added before it",
		one.brain:getCurrentPageId(),
		"VariablesSecond"
	)
	expect:equal("variables: and keeps the page it came from", one.brain:getPreviousPageId(), "VariablesFirst")
	expect:equal("variables: each creature stays on its own", two.brain:getCurrentPageId(), "VariablesFirst")

	one.brain:rebuild()
	expect:equal("variables: a rebuilt brain stays on it", one.brain:getCurrentPageId(), "VariablesSecond")
	expect:equal("variables: a rebuilt brain keeps them", numberOf(one, "score"), 7)
	expect:equal("variables: a struct too", one.brain:getVariable("spot").v:get(1).v, 2)

	local spawned = newCreature()
	expect:equal("variables: a new creature starts with none", numberOf(spawned, "score"), 0)
	expect:equal("variables: and on the first page", spawned.brain:getCurrentPageId(), "VariablesAdded")

	one.brain:requestPageChange(1)
	engine:updateBrainDef("herbivore", definition("string:<string>"))
	expect:equal(
		"variables: an edited brain starts on the page it was about to go to",
		one.brain:getCurrentPageId(),
		"VariablesFirst"
	)
	engine:updateBrainDef("herbivore", definition("string:<string>", "VariablesAdded"))
	one.brain:requestPageChange(0)
	think(2350, 2350)
	expect:equal("variables: the creature goes to the added page", one.brain:getCurrentPageId(), "VariablesAdded")
	engine:updateBrainDef("herbivore", definition("string:<string>"))
	expect:equal(
		"variables: an edited brain without its page starts on the first",
		one.brain:getCurrentPageId(),
		"VariablesFirst"
	)
	one.brain:shutdown()
	one.brain:startup()
	expect:equal("variables: so does one shut down and started", one.brain:getCurrentPageId(), "VariablesFirst")

	-- Pages ------------------------------------------------------------

	--- A brain that sees on its first page, and on its second with `secondSees`.
	local function seeingBrain(secondSees)
		return environment:deserializeBrainJsonFromPlain({
			version = 1,
			name = "Seeing Brain",
			catalog = {
				{ version = 2, kind = "page", pageId = "SeeingFirst", label = "First" },
				{ version = 2, kind = "page", pageId = "SeeingSecond", label = "Second" },
			},
			pages = {
				page("SeeingFirst", { rule({ SEE }) }),
				page("SeeingSecond", { rule(if secondSees then { SEE } else {}) }),
			},
		}, "ecosim-rbx")
	end
	local function goToPage(index)
		one.brain:requestPageChange(index)
		think(2400, 2400)
	end
	engine:updateBrainDef("herbivore", seeingBrain(false))
	expect:equal("pages: a creature with an edited brain looks on a page that sees", one.hasVision, true)
	goToPage(1)
	expect:equal("pages: and stops looking on a page that does not", one.hasVision, false)
	one.brain:rebuild()
	expect:equal("pages: a rebuilt brain is still on that page", one.hasVision, false)
	goToPage(0)
	expect:equal("pages: the creature follows the rebuilt brain to a page that sees", one.hasVision, true)
	goToPage(1)
	expect:equal("pages: and to one that does not", one.hasVision, false)
	engine:updateBrainDef("herbivore", seeingBrain(true))
	expect:equal("pages: an edit lets the page the creature is on see", one.hasVision, true)
end

return Suite
