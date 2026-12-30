--[[
	When a creature thinks, and what it does between two thinks, through the
	emitted engine. A brain thinks 10 times in a second of simulation time,
	however long the frames are: each creature has turns 100 ms apart, offset by
	its id, and thinks in the first frame at or after one. It keeps to the course
	it set until its next think, and finds there what happened since the last.
]]

local Host = require("../stubs/host")

local Suite = {}

local FRAME_MS = 1000 / 60

local MOVE = "tile.actuator->actuator.move"
local BUMP = "tile.sensor->sensor.bump"
local HEAR = "tile.sensor->sensor.hear"
local SAY = "tile.actuator->actuator.say"
local GO = "tile.var->go"
local TRUE = "tile.literal->boolean:<boolean>->true"

local function rule(when, action)
	return { version = 1, when = when, ["do"] = action, children = {} }
end

local function brainOf(rules)
	return {
		version = 1,
		name = "Turns Brain",
		catalog = {
			{ version = 2, kind = "page", pageId = "TurnsSuitePage", label = "Page" },
			{ version = 1, kind = "variable", varName = "go", varType = "boolean:<boolean>", uniqueId = "go" },
		},
		pages = { { version = 2, pageId = "TurnsSuitePage", name = "Page", rules = rules } },
	}
end

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local sounds = world.server("brain", "sounds")
	local Engine = world.server("brain", "engine").Engine
	local Actor = world.server("brain", "actor").Actor
	local ARCHETYPES = world.server("brain", "archetypes").ARCHETYPES
	local movement = world.server("brain", "movement")
	local roblox = require("@lune/roblox")

	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})

	--- Places `creatures`, each `{ kind, rules }`, in a row; `thinks` lists for each the ticks it thought in.
	local function stage(creatures)
		local engine = Engine.new(environment, {}, roblox.Instance.new("Folder"))
		local actors, thinks, times = {}, {}, {}
		for index, item in creatures do
			local kind = item[1]
			local definition = environment:deserializeBrainJsonFromPlain(brainOf(item[2] or {}), "ecosim-rbx")
			local actor = Actor.new(engine, kind, definition, ARCHETYPES[kind].mover)
			actor.actorId = index
			actors[index] = Host.Engine.register(engine, actor, 100 * index, 400, 0, ARCHETYPES[kind].physics.mass)
			thinks[index], times[index] = {}, {}
			local think = actor.brain.think
			actor.brain.think = function(selfBrain, time)
				table.insert(thinks[index], engine.tickCount)
				table.insert(times[index], time)
				return think(selfBrain, time)
			end
		end
		local function tick(count, dtMs)
			for _ = 1, count or 1 do
				engine:tick(engine.simTime, dtMs or FRAME_MS)
			end
		end
		return { engine = engine, actors = actors, thinks = thinks, times = times, tick = tick }
	end

	--- Runs frames until the creature `index` of `staged` has just thought.
	local function untilThink(staged, index)
		local before = #staged.thinks[index]
		while #staged.thinks[index] == before do
			staged.tick()
		end
	end

	-- The rate, over ten seconds each -----------------------------------------

	for _, case in { { "60 frames a second", FRAME_MS, 600 }, { "30", FRAME_MS * 2, 300 }, { "120", FRAME_MS / 2, 1200 }, { "23", 1000 / 23, 230 } } do
		local s = stage({ { "plant" }, { "plant" }, { "plant" } })
		s.tick(case[3], case[2])
		for index = 1, 3 do
			local count = #s.thinks[index]
			expect:ok(`turns: 10 thinks a second at {case[1]}, creature {index}`, math.abs(count - 100) <= 1, `{count}`)
			local even = true
			for at = 3, count do
				even = even and s.times[index][at] - s.times[index][at - 1] == 100
			end
			expect:ok(`turns: 100 ms apart on the brain's clock at {case[1]}, creature {index}`, even)
		end
	end

	local s = stage({ { "plant" } })
	s.tick(5, 350)
	expect:equal("turns: one think in a frame longer than the time between two", #s.thinks[1], 5)

	-- The turns ------------------------------------------------------------

	local many = {}
	for index = 1, 12 do
		many[index] = { "plant" }
	end
	s = stage(many)
	s.tick()
	local first = 0
	for index = 1, 12 do
		first += #s.thinks[index]
	end
	expect:equal("turns: each creature thinks in its first frame", first, 12)
	s.tick(60)
	local perTick, most, ticks = {}, 0, 0
	for index = 1, 12 do
		for _, at in s.thinks[index] do
			if at > 7 then
				ticks += if perTick[at] then 0 else 1
				perTick[at] = (perTick[at] or 0) + 1
				most = math.max(most, perTick[at])
			end
		end
	end
	expect:equal("turns: a creature thinks in every frame", ticks, 54)
	expect:ok("turns: and no frame carries much more than its part", most <= 3, `{most}`)

	-- The course -----------------------------------------------------------

	s = stage({ { "herbivore", { rule({ GO }, { MOVE }) } } })
	local mover = s.actors[1]
	local given = {}
	local step = mover.mover.step
	mover.mover.step = function(selfMover, sprite, dtSec, contributions)
		table.insert(given, #contributions)
		return step(selfMover, sprite, dtSec, contributions)
	end
	s.tick()
	mover.brain:setVariable("go", app.TRUE_VALUE)
	untilThink(s, 1)
	mover.brain:setVariable("go", app.FALSE_VALUE)
	table.clear(given)
	s.tick(6)
	expect:equal("turns: a course is held to the next think and ends there", table.concat(given, " "), "1 1 1 1 1 0")

	--- The headings of a body that starts at 1.5 and follows a course to 0, set anew every `held` frames.
	local function headings(held)
		local body = Actor.new(s.engine, "herbivore", mover.brainDef, ARCHETYPES.herbivore.mover)
		Host.Engine.register(s.engine, body, 0, 0, 1.5, ARCHETYPES.herbivore.physics.mass)
		local course, list = {}, {}
		for frame = 0, 59 do
			if frame % held == 0 then
				course = { movement.turnToAngle(body, 0, 0.5, 2.5) }
			end
			body.mover:step(body.sprite, FRAME_MS / 1000, course)
			table.insert(list, string.format("%.9f", body.sprite.rotation))
		end
		return table.concat(list, " ")
	end
	expect:equal("turns: a course that aims somewhere turns the body as one set in every frame", headings(6), headings(1))

	-- Between two thinks -----------------------------------------------------

	s = stage({ { "herbivore", { rule({ BUMP }, { SAY, TRUE }) } }, { "plant" } })
	s.tick()
	untilThink(s, 1)
	s.tick(2)
	s.engine:handleActorCollision(1, 2)
	untilThink(s, 1)
	expect:equal("turns: a touch is there at the next think", next(s.actors[1].debugTargetPositions), 2)
	untilThink(s, 1)
	expect:equal("turns: and only there", next(s.actors[1].debugTargetPositions), nil)

	for _, case in { { "cut off", 1000, true }, { "ended", 40, false } } do
		s = stage({
			{ "herbivore", { rule({ HEAR, "tile.literal->struct:<Sound>->sad" }, {}) } },
			{ "plant" },
		})
		s.tick()
		untilThink(s, 1)
		local sad = table.clone(sounds.findSound("sad"))
		sad.ms = case[2]
		s.engine:playSound(s.actors[2], sad)
		s.tick(2)
		if case[3] then
			s.engine:playSound(s.actors[2], sounds.findSound("ouch"), nil, true)
		end
		untilThink(s, 1)
		expect:equal(`turns: a sound {case[1]} before the next think is heard there`, next(s.actors[1].debugTargetPositions), 2)
		untilThink(s, 1)
		expect:equal(`turns: once, {case[1]}`, next(s.actors[1].debugTargetPositions), nil)
	end
end

return Suite
