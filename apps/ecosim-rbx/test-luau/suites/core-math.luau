--[[
	Pins core's Roblox `MathOps.floor`, `MathOps.ceil` and `MathOps.round` to
	the Node implementation, which is the reference: each must return the
	number Node's `Math.floor`, `Math.ceil` and `Math.round` return for every
	input. The table covers both sides of a half, exact halves of both signs
	(JavaScript rounds a half toward positive infinity, so -2.5 gives -2), the
	largest number below 0.5, magnitudes around 2^31, 2^32, 2^52 and 2^53 of
	both signs, not a number, and both infinities.

	Results compare by value, so a zero of either sign matches a zero of the
	other; not a number matches not a number.
]]

local Suite = {}

local INF = math.huge
local NAN = 0 / 0

-- Expected columns are the output of packages/core/dist/node/platform/math.js
-- run under Node on each input. Columns: input, floor, ceil, round.
local CASES = {
	{ 0.4, 0, 1, 0 },
	{ 0.6, 0, 1, 1 },
	{ 2.4, 2, 3, 2 },
	{ 2.6, 2, 3, 3 },
	{ -0.4, -1, -0, -0 },
	{ -0.6, -1, -0, -1 },
	{ -2.4, -3, -2, -2 },
	{ -2.6, -3, -2, -3 },
	{ 0.5, 0, 1, 1 },
	{ 2.5, 2, 3, 3 },
	{ 3.5, 3, 4, 4 },
	{ -0.5, -1, -0, -0 },
	{ -2.5, -3, -2, -2 },
	{ -3.5, -4, -3, -3 },
	{ 7, 7, 7, 7 },
	{ -7, -7, -7, -7 },
	{ 0, 0, 0, 0 },
	{ 0.49999999999999994, 0, 1, 0 },
	{ -0.49999999999999994, -1, -0, -0 },
	{ 2147483647, 2147483647, 2147483647, 2147483647 },
	{ 2147483647.5, 2147483647, 2147483648, 2147483648 },
	{ 2147483648, 2147483648, 2147483648, 2147483648 },
	{ 2147483648.5, 2147483648, 2147483649, 2147483649 },
	{ 2147483649, 2147483649, 2147483649, 2147483649 },
	{ -2147483647, -2147483647, -2147483647, -2147483647 },
	{ -2147483647.5, -2147483648, -2147483647, -2147483647 },
	{ -2147483648, -2147483648, -2147483648, -2147483648 },
	{ -2147483648.5, -2147483649, -2147483648, -2147483648 },
	{ -2147483649, -2147483649, -2147483649, -2147483649 },
	{ 4294967295, 4294967295, 4294967295, 4294967295 },
	{ 4294967295.5, 4294967295, 4294967296, 4294967296 },
	{ 4294967296, 4294967296, 4294967296, 4294967296 },
	{ 4294967296.5, 4294967296, 4294967297, 4294967297 },
	{ 4294967297, 4294967297, 4294967297, 4294967297 },
	{ -4294967295, -4294967295, -4294967295, -4294967295 },
	{ -4294967295.5, -4294967296, -4294967295, -4294967295 },
	{ -4294967296, -4294967296, -4294967296, -4294967296 },
	{ -4294967296.5, -4294967297, -4294967296, -4294967296 },
	{ -4294967297, -4294967297, -4294967297, -4294967297 },
	{ 4503599627370495.5, 4503599627370495, 4503599627370496, 4503599627370496 },
	{ 4503599627370497, 4503599627370497, 4503599627370497, 4503599627370497 },
	{ -4503599627370497, -4503599627370497, -4503599627370497, -4503599627370497 },
	{ 9007199254740991, 9007199254740991, 9007199254740991, 9007199254740991 },
	{ 9007199254740992, 9007199254740992, 9007199254740992, 9007199254740992 },
	{ 9007199254740994, 9007199254740994, 9007199254740994, 9007199254740994 },
	{ -9007199254740991, -9007199254740991, -9007199254740991, -9007199254740991 },
	{ -9007199254740992, -9007199254740992, -9007199254740992, -9007199254740992 },
	{ -9007199254740994, -9007199254740994, -9007199254740994, -9007199254740994 },
	{ NAN, NAN, NAN, NAN },
	{ INF, INF, INF, INF },
	{ -INF, -INF, -INF, -INF },
}

local FUNCTIONS = { "floor", "ceil", "round" }

local function sameNumber(actual, expected)
	if expected ~= expected then
		return actual ~= actual
	end
	return actual == expected
end

--[[
	Calls each of the three functions on every input of the table, recording
	one check per call on `expect`.
]]
function Suite.run(world, expect)
	local MathOps = world.core("platform", "math").MathOps
	for _, row in CASES do
		local input = row[1]
		for column, name in FUNCTIONS do
			local expected = row[column + 1]
			local actual = MathOps[name](input)
			expect:ok(
				string.format("MathOps.%s(%.17g)", name, input),
				sameNumber(actual, expected),
				string.format("expected %.17g, got %.17g", expected, actual)
			)
		end
	end
end

return Suite
