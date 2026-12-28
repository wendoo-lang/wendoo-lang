--[[
	Flies blips through the emitted engine, past creatures and crates placed by
	hand. Every blip starts at (100, 100) and travels along +x at 6 px a step,
	unless a check says otherwise.
]]

local Suite = {}

local STEP_MS = 1000 / 60

--- Sixty steps in one frame: a blip travels 360 px in it.
local LONG_FRAME_MS = STEP_MS * 60

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local Engine = world.server("brain", "engine").Engine
	local Barrier = world.server("brain", "barrier").Barrier
	local roblox = require("@lune/roblox")

	-- An engine holding `barriers` and herbivores, 15 px in radius, at `creatures`; and a blip in flight.
	local function shoot(barriers, creatures, y)
		local engine = Engine.new(nil, {}, roblox.Instance.new("Folder"))
		engine.barriers = barriers
		local actors = {}
		for index, place in creatures do
			local actor = {
				actorId = index + 1,
				archetype = "herbivore",
				isDying = false,
				sprite = { x = place[1], y = place[2] },
				hits = 0,
			}
			function actor:drainEnergy()
				self.hits += 1
			end
			table.insert(engine.actorList, actor)
			engine.actorsById[actor.actorId] = actor
			actors[index] = actor
		end
		local blip = engine:spawnBlip(1, 100 - 16, y or 100, 1, 0)
		return engine, blip, actors
	end

	local function crate(x, y, width, height, angle)
		return Barrier.new("obstacle", 1, { position = { x = x, y = y }, angle = angle or 0 }, width, height)
	end

	local engine, blip = shoot({ crate(150, 100, 40, 40) }, {})
	for _ = 1, 4 do
		engine:tickBlips(STEP_MS)
	end
	expect:ok("blips: one whose edge is 2 px short of a crate flies on", blip.alive)
	engine:tickBlips(STEP_MS)
	expect:equal("blips: one whose edge reaches a crate is gone", blip.alive, false)

	engine, blip = shoot({ crate(150, 125, 40, 40) }, {})
	engine:tickBlips(LONG_FRAME_MS)
	expect:ok("blips: one that passes 5 px beside a crate flies on", blip.alive)
	expect:ok("blips: it travels the whole frame", math.abs(blip.x - 460) < 1e-6)

	local creature
	engine, blip, creature = shoot({ crate(300, 100, 1, 200) }, { { 330, 100 } })
	engine:tickBlips(LONG_FRAME_MS)
	expect:equal("blips: a long frame does not jump a thin crate", blip.alive, false)
	expect:equal("blips: a creature behind the crate is not hit", creature[1].hits, 0)

	-- The creature leans on the back of the crate, 3 px from its face.
	for start = 0, 3 do
		engine, blip, creature = shoot({ crate(300 + start, 100, 2, 200) }, { { 317 + start, 100 } })
		engine:tickBlips(LONG_FRAME_MS)
		expect:equal("blips: nor one that leans on its back, " .. start, creature[1].hits, 0)
		expect:equal("blips: the crate takes that shot, " .. start, blip.alive, false)
	end

	engine, blip, creature = shoot({ crate(300, 100, 40, 200) }, { { 330 + 60, 100 }, { 264, 100 } })
	engine:tickBlips(LONG_FRAME_MS)
	expect:equal("blips: a creature before the crate is hit", creature[2].hits, 1)
	expect:equal("blips: and it alone", creature[1].hits, 0)
	expect:equal("blips: that shot is spent", blip.alive, false)

	-- An eighth of a turn puts a corner of the square 28 px from its center, 8 px past its side.
	engine, blip = shoot({ crate(200, 126, 40, 40, math.pi / 4) }, {})
	engine:tickBlips(LONG_FRAME_MS)
	expect:equal("blips: a turned crate stops one by its corner", blip.alive, false)
	engine, blip = shoot({ crate(200, 126, 40, 40) }, {})
	engine:tickBlips(LONG_FRAME_MS)
	expect:ok("blips: the same crate not turned does not", blip.alive)

	engine, blip = shoot({ crate(222, 122, 40, 40, math.pi / 4) }, {}, 80)
	engine:tickBlips(LONG_FRAME_MS)
	expect:ok("blips: one that clears the corner of a turned crate flies on", blip.alive)
end

return Suite
