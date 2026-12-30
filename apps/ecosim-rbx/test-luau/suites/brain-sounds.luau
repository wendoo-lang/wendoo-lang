--[[
	Runs brains that play and hear sounds through the emitted engine. The
	creatures are placed by hand and stay where they are put. What one hears is
	read from the target its `hear` left at the think.
]]

local Host = require("../stubs/host")

local Suite = {}

local FRAME_MS = 1000 / 60
--- Simulation time from one think of a brain to the next.
local THINK_MS = 100
--- One frame of a whole second, for checks that need no finer time.
local SECOND_MS = 1000

local PLAY = "tile.actuator->actuator.play_sound"
local UNTIL_DONE = "tile.modifier->modifier.until_done"
local IMMEDIATELY = "tile.modifier->modifier.immediately"
local HEAR = "tile.sensor->sensor.hear"
local HEARD_SOUND = "tile.out->struct:<Sound>.heard sound"
local CARNIVORE = "tile.modifier->modifier.actor_kind.carnivore"
local HERBIVORE = "tile.modifier->modifier.actor_kind.herbivore"
local PLANT = "tile.modifier->modifier.actor_kind.plant"
local NEARBY = "tile.modifier->modifier.distance.nearby"
local FAR_AWAY = "tile.modifier->modifier.distance.faraway"
local ASSIGN = "tile.op->assign"
local OR = "tile.op->or"
local EQUAL_TO = "tile.op->eq"
local TRUE = "tile.literal->boolean:<boolean>->true"
local SOUND = "tile.var->sound"
local TEXT = "tile.var->text"

local function soundTile(name)
	return "tile.literal->struct:<Sound>->" .. name
end

local function rule(when, action, trigger, children)
	return { version = 1, when = when, ["do"] = action, trigger = trigger, children = children or {} }
end

local function variable(name, varType)
	return { version = 1, kind = "variable", varName = name, varType = varType, uniqueId = name }
end

local function brainOf(rules)
	return {
		version = 1,
		name = "Sound Brain",
		catalog = {
			{ version = 2, kind = "page", pageId = "SoundSuitePage", label = "Page" },
			variable("sound", "struct:<Sound>"),
			variable("text", "string:<string>"),
		},
		pages = { { version = 2, pageId = "SoundSuitePage", name = "Page", rules = rules } },
	}
end

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local types = world.server("brain", "type-system")
	local sounds = world.server("brain", "sounds")
	local Engine = world.server("brain", "engine").Engine
	local Actor = world.server("brain", "actor").Actor
	local ARCHETYPES = world.server("brain", "archetypes").ARCHETYPES
	local roblox = require("@lune/roblox")

	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})

	--[[
		Places `creatures`, each `{ kind, x, rules }` on one line of the world.
		`log` lists what the sound output is told, as "+happy" and "-", and
		`starts` when each sound started.
	]]
	local function stage(creatures, obstacles)
		local engine = Engine.new(environment, obstacles or {}, roblox.Instance.new("Folder"))
		local log, starts = {}, {}
		engine.soundOutput = {
			started = function(_, _actor, sound)
				table.insert(log, "+" .. sound.name)
				table.insert(starts, engine.simTime)
			end,
			ended = function()
				table.insert(log, "-")
			end,
		}
		local actors = {}
		for index, item in creatures do
			local kind = item[1]
			local definition = environment:deserializeBrainJsonFromPlain(brainOf(item[3] or {}), "ecosim-rbx")
			local actor = Actor.new(engine, kind, definition, ARCHETYPES[kind].mover)
			actor.actorId = index
			actors[index] = Host.Engine.register(engine, actor, item[2], 400, 0, ARCHETYPES[kind].physics.mass)
		end
		local function tick(count, dtMs)
			for _ = 1, count or 1 do
				engine:tick(engine.simTime, dtMs or FRAME_MS)
			end
		end
		--- Runs frames as long as the time between two thinks, so every creature thinks once in each, in order.
		local function think(count)
			tick(count, THINK_MS)
		end
		return { engine = engine, actors = actors, log = log, starts = starts, tick = tick, think = think }
	end

	local function logged(staged)
		return table.concat(staged.log, " ")
	end

	--- The id of the creature that is the target of what `actor` heard in the last tick; nil when it heard none.
	local function targetOf(actor)
		return (next(actor.debugTargetPositions))
	end

	-- Playing ----------------------------------------------------------

	local s = stage({ { "herbivore", 500, { rule({}, { PLAY, soundTile("happy") }) } } })
	s.think()
	expect:equal("sounds: a rule plays the sound placed", logged(s), "+happy")
	expect:equal("sounds: its name shows beside the creature", s.actors[1].visuals.sound, "happy")
	s.tick(69)
	expect:equal("sounds: it plays over and over, each to its end", logged(s), "+happy - +happy - +happy")
	if s.starts[2] ~= nil then
		local late = s.starts[2] - s.starts[1] - sounds.findSound("happy").ms
		expect:ok("sounds: the next starts at the first think after the end", late > -1e-6 and late < THINK_MS + FRAME_MS + 1e-6)
	end

	s = stage({ { "herbivore", 500, { rule({}, { PLAY }) } } })
	s.think()
	expect:equal("sounds: with none placed it is hello", logged(s), "+hello")

	s = stage({
		{ "herbivore", 500, { rule({}, { PLAY, soundTile("sad") }), rule({}, { PLAY, soundTile("scared") }) } },
	})
	s.think(3)
	expect:equal("sounds: a creature makes one at a time, and drops the rest", logged(s), "+sad")

	s = stage({ { "herbivore", 500, { rule({}, { PLAY, SOUND }) } } })
	s.actors[1].brain:setVariable("sound", types.mkSoundValue("yum"))
	s.think()
	expect:equal("sounds: it plays what a variable holds", logged(s), "+yum")

	s = stage({ { "herbivore", 500, { rule({}, { PLAY, SOUND }) } } })
	s.think(3)
	expect:equal("sounds: it plays nothing for a variable that holds none", logged(s), "")

	-- Waiting ----------------------------------------------------------

	local function thenSad(...)
		return { rule({}, { PLAY, ... }), rule({}, { PLAY, soundTile("sad") }, "then") }
	end

	s = stage({ { "herbivore", 500, thenSad(soundTile("happy")) } })
	s.tick(20)
	expect:equal("sounds: the rule goes on at once, and its THEN is dropped", logged(s), "+happy")

	s = stage({ { "herbivore", 500, thenSad(soundTile("happy"), UNTIL_DONE) } })
	s.tick(60)
	expect:equal("sounds: with until done its THEN comes after the end", logged(s), "+happy - +sad")

	s = stage({ { "herbivore", 500, thenSad(SOUND, UNTIL_DONE) } })
	s.actors[1].brain:setVariable("sound", types.mkSoundValue("kazoo"))
	s.think(3)
	expect:equal("sounds: a name of no sound plays nothing and holds nothing up", logged(s), "+sad")

	s = stage({
		{
			"herbivore",
			500,
			{ rule({}, { PLAY, soundTile("sad"), UNTIL_DONE }), rule({}, { TEXT, ASSIGN, soundTile("happy") }, "then") },
		},
	})
	s.engine:playSound(s.actors[1], sounds.findSound("bored"))
	s.think(3)
	expect:equal("sounds: until done does not wait for a call that is dropped", app.extractStringValue(s.actors[1].brain:getVariable("text")), "happy")
	expect:equal("sounds: nor does the dropped one play", logged(s), "+bored")

	-- Cutting off --------------------------------------------------------

	s = stage({ { "herbivore", 500, { rule({}, { PLAY, soundTile("scared"), IMMEDIATELY }) } } })
	s.engine:playSound(s.actors[1], sounds.findSound("sad"))
	s.think(2)
	expect:equal("sounds: immediately cuts off one started without it", logged(s), "+sad - +scared")
	expect:equal("sounds: the name of the new one shows", s.actors[1].visuals.sound, "scared")

	s = stage({
		{
			"herbivore",
			500,
			{
				rule({}, { PLAY, soundTile("happy"), IMMEDIATELY }),
				rule({}, { PLAY, soundTile("scared"), IMMEDIATELY }),
				rule({}, { PLAY, soundTile("sad") }),
			},
		},
	})
	s.tick(75)
	expect:equal("sounds: one started immediately is not cut off", logged(s), "+happy - +happy - +happy")

	s = stage({
		{
			"herbivore",
			500,
			{
				rule({}, { PLAY, soundTile("sad"), UNTIL_DONE }),
				rule({}, { TEXT, ASSIGN, soundTile("happy") }, "then"),
				rule({ SOUND }, { PLAY, SOUND, IMMEDIATELY }),
			},
		},
	})
	s.think(3)
	expect:equal("sounds: a rule waits for its sound", app.extractStringValue(s.actors[1].brain:getVariable("text")), "")
	s.actors[1].brain:setVariable("sound", types.mkSoundValue("scared"))
	s.think(3)
	expect:equal("sounds: until it is cut off", logged(s), "+sad - +scared")
	expect:equal("sounds: and goes on then", app.extractStringValue(s.actors[1].brain:getVariable("text")), "happy")

	s = stage({ { "herbivore", 500, { rule({}, { PLAY, SOUND, IMMEDIATELY }) } } })
	s.engine:playSound(s.actors[1], sounds.findSound("sad"))
	s.think(2)
	s.actors[1].brain:setVariable("sound", types.mkSoundValue("kazoo"))
	s.think(2)
	expect:equal("sounds: neither nothing nor a name of no sound cuts one off", logged(s), "+sad")

	-- The THEN is immediate itself, since the rule above fires again right after it and would cut it off.
	s = stage({
		{
			"herbivore",
			500,
			{
				rule({}, { PLAY, soundTile("happy"), IMMEDIATELY, UNTIL_DONE }),
				rule({}, { PLAY, soundTile("sad"), IMMEDIATELY }, "then"),
			},
		},
	})
	s.engine:playSound(s.actors[1], sounds.findSound("bored"))
	s.tick(60)
	expect:equal("sounds: immediately until done cuts off, then waits", logged(s), "+bored - +happy - +sad")

	-- Ending -----------------------------------------------------------

	s = stage({ { "herbivore", 500 } })
	local endings = 0
	s.engine:playSound(s.actors[1], sounds.findSound("sad"), function()
		endings += 1
	end)
	s.think()
	s.actors[1]:replaceBrain()
	s.tick(1, SECOND_MS - THINK_MS - 1)
	s.tick()
	expect:equal("sounds: one goes on through a new brain, to its last millisecond", logged(s), "+sad")
	s.tick()
	expect:equal("sounds: and ends in the tick after", logged(s), "+sad -")
	expect:equal("sounds: its name goes with it", s.actors[1].visuals.sound, nil)
	expect:equal("sounds: whoever waits is told once", endings, 1)

	s = stage({ { "herbivore", 500 }, { "plant", 600 } })
	endings = 0
	s.engine:playSound(s.actors[2], sounds.findSound("sad"), function()
		endings += 1
	end)
	s.actors[2].energy = 0
	-- A plant regrows energy only while it has some.
	s.think()
	expect:equal("sounds: the death of the creature breaks one off", logged(s), "+sad -")
	s.tick(2, SECOND_MS)
	expect:equal("sounds: that is told once, and to the output alone", logged(s) .. endings, "+sad -0")

	-- Hearing ----------------------------------------------------------

	--[[
		The index among `makers`, each `{ kind, distance, sound }`, of the one a
		herbivore hears with `filters` placed; nil when it hears none.
	]]
	local function heardBy(filters, makers, obstacles)
		local creatures = { { "herbivore", 200, { rule({ HEAR, table.unpack(filters) }, {}) } } }
		for _, maker in makers do
			table.insert(creatures, { maker[1], 200 + maker[2] })
		end
		local staged = stage(creatures, obstacles)
		for index, maker in makers do
			staged.engine:playSound(staged.actors[index + 1], sounds.findSound(maker[3]))
		end
		staged.think()
		local heard = targetOf(staged.actors[1])
		return if heard == nil then nil else heard - 1
	end

	local pair = { { "carnivore", 100, "sad" }, { "plant", 200, "bored" } }
	expect:equal("hear: any sound, and the nearest maker is it", heardBy({}, pair), 1)
	expect:equal("hear: only the sound placed", heardBy({ soundTile("bored") }, pair), 2)
	expect:equal("hear: not one nobody makes", heardBy({ soundTile("happy") }, pair), nil)
	expect:equal("hear: only the kind placed", heardBy({ PLANT }, pair), 2)
	expect:equal("hear: a sound and a kind", heardBy({ CARNIVORE, soundTile("sad") }, pair), 1)
	expect:equal("hear: a sound of another kind", heardBy({ CARNIVORE, soundTile("bored") }, pair), nil)
	expect:equal("hear: not a kind that is silent", heardBy({ HERBIVORE }, pair), nil)
	expect:equal("hear: nothing for a variable that holds no sound", heardBy({ SOUND }, pair), nil)
	expect:equal("hear: through an obstacle", heardBy({}, pair, { { x = 230, y = 200, width = 20, height = 400 } }), 1)

	-- Two makers equally far away: the one that began first, which the order of a Luau table would not tell.
	for count = 2, 8 do
		local makers = {}
		for index = 1, count do
			makers[index] = { "plant", 100, "sad" }
		end
		expect:equal("hear: of equals the one that began first, " .. count, heardBy({}, makers), 1)
	end

	-- Each filter, the farthest or nearest whole pixel that passes it, and the next one, which does not.
	for _, limit in
		{
			{ {}, 600, 601 },
			{ { NEARBY }, 100, 101 },
			{ { NEARBY, NEARBY }, 70, 71 },
			{ { NEARBY, NEARBY, NEARBY }, 57, 58 },
			{ { FAR_AWAY }, 300, 299 },
			{ { FAR_AWAY, FAR_AWAY }, 425, 424 },
			{ { FAR_AWAY, FAR_AWAY, FAR_AWAY }, 520, 519 },
		}
	do
		local filters, passes, fails = limit[1], limit[2], limit[3]
		expect:equal(`hear: {#filters} filters at {passes}`, heardBy(filters, { { "carnivore", passes, "sad" } }), 1)
		expect:equal(`hear: {#filters} filters at {fails}`, heardBy(filters, { { "carnivore", fails, "sad" } }), nil)
	end

	-- The first creature thinks ahead of the second.
	for maker = 1, 2 do
		local rules = { rule({ SOUND }, { PLAY, SOUND }), rule({ HEAR }, {}) }
		s = stage({ { "herbivore", 200, rules }, { "herbivore", 300, rules } })
		local listener = s.actors[3 - maker]
		s.actors[maker].brain:setVariable("sound", types.mkSoundValue("sad"))
		s.think()
		expect:equal(`hear: not in the tick it starts in, maker {maker}`, targetOf(listener), nil)
		s.think()
		expect:equal(`hear: in the next, maker {maker}`, targetOf(listener), maker)
		expect:equal(`hear: never oneself, maker {maker}`, targetOf(s.actors[maker]), nil)
	end

	-- A maker that cuts its sound off thinks ahead of the listener, then after it.
	for maker = 1, 2 do
		local makes = { rule({}, { PLAY, soundTile("sad") }), rule({ SOUND }, { PLAY, SOUND, IMMEDIATELY }) }
		--- In which of four ticks the listener hears with `filters`. The sound is cut off in the third.
		local function hears(...)
			local listens = { rule({ HEAR, ... }, {}) }
			local first, second = if maker == 1 then makes else listens, if maker == 1 then listens else makes
			local staged = stage({ { "herbivore", 200, first }, { "herbivore", 300, second } })
			local listener = staged.actors[3 - maker]
			local heard = {}
			for tick = 1, 4 do
				if tick == 3 then
					staged.actors[maker].brain:setVariable("sound", types.mkSoundValue("ouch"))
				end
				staged.think()
				heard[tick] = targetOf(listener) ~= nil
			end
			return heard
		end
		local sad, ouch, any = hears(soundTile("sad")), hears(soundTile("ouch")), hears()
		expect:ok(`hear: a sound to the end of the tick it is cut off in, maker {maker}`, sad[2] and sad[3] and not sad[4])
		expect:ok(`hear: then the one in its place, from the next tick, maker {maker}`, not ouch[3] and ouch[4])
		expect:ok(`hear: without a gap between them, maker {maker}`, any[2] and any[3] and any[4])
	end

	-- The heard sound -----------------------------------------------------

	--- The name of the sound `actor` has stored in its variable; nil when that holds nothing.
	local function soundIn(actor)
		return types.extractSoundName(actor.brain:getVariable("sound"))
	end
	--- Stages a herbivore that runs `rules`, beside a carnivore that makes sad and a plant farther away that makes ouch.
	local function besideMakers(rules)
		local staged = stage({ { "herbivore", 200, rules }, { "carnivore", 300 }, { "plant", 500 } })
		staged.engine:playSound(staged.actors[2], sounds.findSound("sad"))
		staged.engine:playSound(staged.actors[3], sounds.findSound("ouch"))
		return staged
	end

	for _, case in
		{ { "the nearest maker", {}, "sad" }, { "the kind placed", { PLANT }, "ouch" }, { "the distance placed", { FAR_AWAY }, "ouch" } }
	do
		s = besideMakers({ rule({ HEAR, table.unpack(case[2]) }, { SOUND, ASSIGN, HEARD_SOUND }) })
		s.think()
		expect:equal("heard sound: of " .. case[1], soundIn(s.actors[1]), case[3])
	end

	s = besideMakers({
		rule({ HEAR }, {}, nil, { rule({ HEARD_SOUND, EQUAL_TO, soundTile("sad") }, { PLAY, HEARD_SOUND }) }),
	})
	s.think()
	expect:equal("heard sound: compared and played in a child rule", s.actors[1].visuals.sound, "sad")

	-- `or true` has the rules fire whether or not `hear` is true.
	s = besideMakers({
		rule({ HEAR, OR, TRUE }, { SOUND, ASSIGN, HEARD_SOUND }),
		rule({ HEAR, OR, TRUE }, { PLAY, HEARD_SOUND }),
	})
	s.think()
	expect:equal("heard sound: while one is heard", soundIn(s.actors[1]), "sad")
	s.tick(4, SECOND_MS)
	expect:equal("heard sound: nothing when none is heard any more", soundIn(s.actors[1]), nil)
	expect:equal("heard sound: which then plays nothing", s.actors[1].visuals.sound, nil)

	-- Library API ------------------------------------------------------

	local runtime = environment.brainServices.runtime
	local actorRef = runtime.types:get(types.EcosimTypeIds.ActorRef)
	--- The name of the sound user TypeScript reads of `referent`; nil when it reads none.
	local function soundOf(referent)
		local value = actorRef.fieldGetter(types.mkActorRefDirect(referent), actorRef.fieldIndexByName:get("sound"), { data = s.actors[1] })
		return types.extractSoundName(value)
	end
	--[[
		Has `referent` play the sound called `name` as user TypeScript does, with
		`immediately` when it is not nil. Returns the list of what the call gives.
	]]
	local function play(referent, name, immediately)
		local results = {}
		local handle = {
			resolve = function(_, value)
				table.insert(results, value.v)
			end,
		}
		local options = app.NIL_VALUE
		if immediately ~= nil then
			local held = app.List:from({ if immediately then app.TRUE_VALUE else app.FALSE_VALUE })
			options = app.mkClosedStructValue(types.EcosimTypeIds.PlaySoundOptions, held)
		end
		local args = app.List:from({ types.mkActorRefDirect(referent), types.mkSoundValue(name), options })
		runtime.functions:get("ActorRef.playSound").fn.exec({}, args, handle)
		return results
	end

	s = stage({ { "herbivore", 500 }, { "plant", 600 } })
	local singer, plant = s.actors[1], s.actors[2]
	s.think()
	local first = play(singer, "sad")
	expect:equal("playSound: starts the sound", logged(s), "+sad")
	expect:equal("playSound: gives nothing while it plays", #first, 0)
	expect:equal("sound: not in the tick it starts in", soundOf(singer), nil)
	s.think()
	expect:equal("sound: in the next", soundOf(singer), "sad")
	expect:equal("sound: none of a silent creature", soundOf(plant), nil)
	expect:equal("playSound: false when it is dropped", play(singer, "happy")[1], false)
	expect:equal("playSound: false when it is dropped, not immediately", play(singer, "happy", false)[1], false)
	local second = play(singer, "scared", true)
	expect:equal("playSound: immediately cuts off", logged(s), "+sad - +scared")
	expect:ok("playSound: true, once, for one cut off", #first == 1 and first[1] == true)
	expect:equal("sound: the one cut off, to the end of the tick", soundOf(singer), "sad")
	s.think()
	expect:equal("sound: then the one in its place", soundOf(singer), "scared")
	s.tick(2, SECOND_MS)
	expect:ok("playSound: true, once, at the end", #second == 1 and second[1] == true)
	expect:equal("sound: none after the end", soundOf(singer), nil)

	expect:equal("playSound: false for a name of no sound", play(singer, "kazoo")[1], false)
	local wall = world.server("brain", "barrier").wallBarriers(1600, 1200)[1]
	expect:equal("playSound: false for a wall", play(wall, "happy")[1], false)
	expect:equal("sound: none of a wall", soundOf(wall), nil)

	local last = play(plant, "bored")
	plant.energy = 0
	s.think()
	expect:ok("playSound: true, once, when the creature dies", #last == 1 and last[1] == true)
	expect:equal("playSound: false for a dead creature", play(plant, "happy")[1], false)
	expect:equal("sound: none of a dead creature", soundOf(plant), nil)

	-- The value ----------------------------------------------------------

	local function verdict(op, left, right)
		local id = types.EcosimTypeIds.Sound
		local fn = environment.brainServices.runtime.functions:get(`$$op_{op}_{id}_{id}_to_{app.CoreTypeIds.Boolean}`)
		return fn.fn.exec({}, app.List:from({ left, right })).v
	end
	local happy, sad, NIL = types.mkSoundValue("happy"), types.mkSoundValue("sad"), app.NIL_VALUE
	for _, case in
		{
			{ "the same", types.mkSoundValue("happy"), true, false },
			{ "another", sad, false, true },
			{ "nothing", NIL, false, false },
		}
	do
		expect:equal("sound value: eq " .. case[1], verdict("eq", happy, case[2]), case[3])
		expect:equal("sound value: ne " .. case[1], verdict("ne", happy, case[2]), case[4])
	end

	-- The label ----------------------------------------------------------

	local part = roblox.Instance.new("Part")
	local visuals = world.server("world", "visuals").createCreatureVisuals(part, 1)
	local label, bubble = part:FindFirstChild("SoundLabel"), part:FindFirstChild("SpeechBubble")
	expect:equal("sound label: hidden while the creature is silent", label.Enabled, false)
	visuals:setSound("yum")
	expect:equal("sound label: shown with a sound", label.Enabled, true)
	expect:equal("sound label: with its name", label:FindFirstChildOfClass("TextLabel").Text, "yum")
	expect:ok("sound label: clear of the body on the right", label.StudsOffset.X - label.Size.X.Scale / 2 > 1)
	visuals:setSpeech("hi")
	expect:equal("sound label: shares the anchor of an open bubble", label.StudsOffsetWorldSpace, bubble.StudsOffsetWorldSpace)
	local apart = label.StudsOffset.Y - bubble.StudsOffset.Y
	expect:ok("sound label: and stands clear above it", apart > (label.Size.Y.Scale + bubble.Size.Y.Scale) / 2)
	visuals:setSpeech(nil)
	expect:ok("sound label: goes back beside the body", label.StudsOffset.X > 1 and label.StudsOffsetWorldSpace.Y == 0)
	visuals:setSound(nil)
	expect:equal("sound label: hidden when the sound ends", label.Enabled, false)
end

return Suite
