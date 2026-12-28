--[[
	The brains the runtime suite drives, as persisted brain JSON: creatures speak
	from child rules, a rule restarts its page, a rule reads energy against a
	percent literal, a hurt herbivore flees at speed, and plants shoot.
]]

local SAY = "tile.actuator->actuator.say"
local MOVE = "tile.actuator->actuator.move"
local EAT = "tile.actuator->actuator.eat"
local SEE = "tile.sensor->sensor.see"
local BUMP = "tile.sensor->sensor.bump"
local CARNIVORE = "tile.modifier->modifier.actor_kind.carnivore"
local HERBIVORE = "tile.modifier->modifier.actor_kind.herbivore"
local PLANT = "tile.modifier->modifier.actor_kind.plant"
local TOWARD = "tile.modifier->modifier.movement.toward"
local AWAY_FROM = "tile.modifier->modifier.movement.awayfrom"
local WANDER = "tile.modifier->modifier.movement.wander"
local QUICKLY = "tile.modifier->modifier.quickly"
local SLOWLY = "tile.modifier->modifier.slowly"
local DURATION = "tile.parameter->parameter.duration"
local HALF_SECOND = "tile.literal->number:<number>->0.5[time_seconds]"

local function literal(valueType, value, displayFormat)
	return {
		version = 2,
		kind = "literal",
		valueType = valueType,
		value = value,
		valueLabel = tostring(value),
		displayFormat = displayFormat,
	}
end

local function text(value)
	return literal("string:<string>", value, "default")
end

local function number(value, displayFormat)
	return literal("number:<number>", value, displayFormat)
end

local function rule(when, action, children)
	return { version = 1, when = when, ["do"] = action, children = children or {} }
end

local function sayBriefly(value)
	return rule({}, { SAY, "tile.literal->string:<string>->" .. value, DURATION, HALF_SECOND })
end

local function restartPage()
	return rule({}, { "tile.actuator->switch-page", "tile.sensor->current-page" })
end

local function brain(name, catalog, rules)
	local pageId = "LivelySuite" .. name
	table.insert(catalog, { version = 2, kind = "page", pageId = pageId, label = name })
	return {
		version = 1,
		name = name,
		catalog = catalog,
		pages = { { version = 2, pageId = pageId, name = name, rules = rules } },
	}
end

return {
	carnivore = brain("Carnivore", { text("chomp!"), number(0.5, "time_seconds") }, {
		rule({ BUMP, HERBIVORE }, { EAT }, { sayBriefly("chomp!") }),
		rule({ SEE, HERBIVORE }, { MOVE, TOWARD, QUICKLY }, { restartPage() }),
		rule({}, { MOVE, WANDER }),
	}),
	herbivore = brain(
		"Herbivore",
		{ text("nom!"), text("yikes!"), number(0.75, "percent"), number(0.5, "time_seconds") },
		{
			rule({ BUMP, PLANT }, { EAT }, { sayBriefly("nom!") }),
			rule({ BUMP, CARNIVORE }, { MOVE, AWAY_FROM, QUICKLY, QUICKLY, QUICKLY }, { sayBriefly("yikes!") }),
			rule({
				"tile.literal->struct:<ActorRef>->me",
				"tile.accessor->struct:<ActorRef>->energy pct",
				"tile.op->lt",
				"tile.literal->number:<number>->0.75[percent]",
			}, {}, { rule({ SEE, PLANT }, { MOVE, TOWARD }, { restartPage() }) }),
			rule({}, { MOVE, WANDER, SLOWLY, SLOWLY, SLOWLY }),
		}
	),
	plant = brain("Plant", { number(0.5, "default") }, {
		rule({ SEE, CARNIVORE }, {
			"tile.actuator->actuator.shoot",
			"tile.parameter->parameter.rate",
			"tile.literal->number:<number>->0.5",
		}),
	}),
}
