--[[
	Runs a brain that senses and acts on barriers -- the arena's walls and its
	obstacles -- on the emitted Luau.

	Each rule of the brain leaves a trace of its own: `bump wall` raises a speech bubble, a sighted
	obstacle nearby steers at `quickly` (1.5), a wall touched steers at two
	`quickly` tiles (2), a part of an obstacle on the left steers at three (2.5),
	and the wander at `slowly` (0.5).
]]

local Host = require("../stubs/host")

local Suite = {}

--- One frame as long as the time between two thinks, so the creature thinks in each.
local FRAME_MS = 100

local MOVE = "tile.actuator->actuator.move"
local QUICKLY = "tile.modifier->modifier.quickly"
local IT = "tile.literal->struct:<ActorRef>->it"

local function rule(when, action)
	return { version = 1, when = when, ["do"] = action, children = {} }
end

local BRAIN = {
	version = 1,
	name = "Barrier Brain",
	catalog = {
		{ version = 2, kind = "page", pageId = "BarrierSuitePage", label = "Page" },
	},
	pages = {
		{
			version = 2,
			pageId = "BarrierSuitePage",
			name = "Page",
			rules = {
				rule(
					{ "tile.sensor->sensor.bump", "tile.modifier->modifier.barrier_kind.wall" },
					{ "tile.actuator->actuator.say", IT }
				),
				rule(
					{ "tile.sensor->sensor.bump", "tile.modifier->modifier.barrier_kind.wall" },
					{ MOVE, "tile.modifier->modifier.movement.awayfrom", QUICKLY, QUICKLY }
				),
				rule({
					"tile.sensor->sensor.see",
					"tile.modifier->modifier.barrier_kind.obstacle",
					"tile.modifier->modifier.distance.nearby",
				}, { MOVE, "tile.modifier->modifier.movement.toward", IT, QUICKLY }),
				rule({
					"tile.sensor->sensor.see",
					"tile.modifier->modifier.barrier_kind.obstacle",
					"tile.modifier->modifier.sight_side.left",
				}, { "tile.actuator->actuator.turn", "tile.modifier->modifier.turn.right", QUICKLY, QUICKLY, QUICKLY }),
				rule({}, { MOVE, "tile.modifier->modifier.movement.wander", "tile.modifier->modifier.slowly" }),
			},
		},
	},
}

--[[
	Runs the suite against the mounted world, recording every check on
	`expect`.
]]
function Suite.run(world, expect)
	local app = world.core("app")
	local vision = world.server("brain", "vision")
	local barrier = world.server("brain", "barrier")
	local Actor = world.server("brain", "actor").Actor
	local ARCHETYPES = world.server("brain", "archetypes").ARCHETYPES

	local environment = app.createWendooEnvironment({
		modules = { app.coreModule(), world.server("brain").createEcosimModule() },
	})
	local definition = environment:deserializeBrainJsonFromPlain(BRAIN, "ecosim-rbx")
	local engine = Host.Engine.new(environment, vision, barrier, app.Vector2, {
		{ x = 700, y = 600, width = 100, height = 200 },
	})
	local actor = Actor.new(engine, "carnivore", definition, ARCHETYPES.carnivore.mover)
	actor.actorId = 1
	engine:register(actor, 0, 0, 0, ARCHETYPES.carnivore.physics.mass)
	actor.sprite.pinned = true

	-- The steering contributions of the latest frame, by their speed multiplier.
	local steering = {}
	local step = actor.mover.step
	actor.mover.step = function(selfMover, sprite, dtSec, contributions)
		table.clear(steering)
		for _, contribution in contributions do
			steering[contribution.speedMultiplier or 1] = contribution
		end
		return step(selfMover, sprite, dtSec, contributions)
	end

	local function frameAt(x, y, rotation)
		actor.sprite.x, actor.sprite.y, actor.sprite.rotation = x, y, rotation
		engine:step(FRAME_MS)
		local count = 0
		for _ in steering do
			count += 1
		end
		return count
	end

	-- In the open: the wander alone steers, whole at its own speed and priority.
	expect:equal("barriers: in the open only the wander steers", frameAt(1200, 600, 0), 1)
	expect:ok("barriers: the wander steers in the open", steering[0.5] ~= nil)
	expect:equal("barriers: no wall is bumped in the open", actor.visuals.speechSets, 0)

	-- 80 px from the obstacle's surface and level with it: straight ahead,
	-- though the obstacle's center is 130 px away and off to the side.
	frameAt(570, 660, 0)
	expect:ok("barriers: an obstacle 80 px away is seen nearby", steering[1.5] ~= nil)
	if steering[1.5] ~= nil then
		expect:equal("barriers: it is steered to by its nearest point", steering[1.5].turn, 0)
	end

	expect:ok("barriers: the part of it past 45 degrees is seen on the left", steering[2.5] ~= nil)

	frameAt(400, 600, 0)
	expect:equal("barriers: an obstacle wholly in front is not seen on the left", steering[2.5], nil)

	frameAt(570, 660, math.pi)
	expect:equal("barriers: nor is one behind", steering[2.5], nil)
	expect:equal("barriers: an obstacle outside the sight cone is not seen", steering[1.5], nil)

	-- 40 px from the obstacle the wander alone still carries one contribution
	-- at its own speed and priority.
	expect:equal("barriers: beside an obstacle the wander stays one steering", frameAt(610, 660, math.pi), 1)
	expect:equal("barriers: beside an obstacle the wander keeps its priority", steering[0.5].weight, 0.5)

	-- Up against the west wall, which the body touches from 14.25 px.
	frameAt(14.25, 300, 0)
	expect:equal("barriers: a touched wall is bumped", actor.visuals.speechSets, 1)
	expect:ok("barriers: a touched wall is a target", steering[2] ~= nil)
	if steering[2] ~= nil then
		expect:ok("barriers: away from the wall is straight ahead", math.abs(steering[2].turn) < 1e-9)
	end

	frameAt(17, 300, 0)
	expect:equal("barriers: a wall 2.75 px clear of the body is not bumped", steering[2], nil)
end

return Suite
