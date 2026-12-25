--[[
	Entry point for `npm run test:luau`.

	Loads packages/core's Roblox build and this app's compiled output on the
	Lune Luau runtime and exercises them the way a Studio session would, which
	is the only place emit-level and module-init defects show up. Exits non-zero
	on the first failing check reported by any suite.
]]

local process = require("@lune/process")

local Expect = require("./lib/expect")
local World = require("./lib/world")
local coreSentinels = require("./suites/core-sentinels")
local coreMath = require("./suites/core-math")
local coreCallsiteStore = require("./suites/core-callsite-store")
local coreVmAsyncFault = require("./suites/core-vm-async-fault")
local coreVmCallSite = require("./suites/core-vm-call-site")
local coreVmAddedFields = require("./suites/core-vm-added-fields")
local coreVmReceiver = require("./suites/core-vm-receiver")
local coreVmSetFieldBack = require("./suites/core-vm-set-field-back")
local coreRuleStoreBack = require("./suites/core-rule-store-back")
local brainRuntime = require("./suites/brain-runtime")

local expect = Expect.new()
local world = World.build()

coreSentinels.run(world, expect)
coreMath.run(world, expect)
coreCallsiteStore.run(world, expect)
coreVmAsyncFault.run(world, expect)
coreVmCallSite.run(world, expect)
coreVmAddedFields.run(world, expect)
coreVmReceiver.run(world, expect)
coreVmSetFieldBack.run(world, expect)
coreRuleStoreBack.run(world, expect)
local run = brainRuntime.run(world, expect)

print(
	string.format(
		"ecosim-rbx luau harness: %d frames, %0.1fs sim time, %d blips fired",
		run.frames,
		run.simTimeMs / 1000,
		run.blips
	)
)
process.exit(expect:report("checks"))
