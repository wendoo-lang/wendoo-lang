import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { mkActuatorTileId, mkParameterTileId, mkSensorTileId } from "@wendoo/core/runtime";
import { compileUserTile } from "../compiler/compile.js";
import type { ExtractedParam } from "../compiler/types.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { registerUserTile } from "./registration-bridge.js";

let services: BrainServices;

function compileProgram(source: string) {
  const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
  assert.deepStrictEqual(result.diagnostics, [], `Compile errors: ${JSON.stringify(result.diagnostics)}`);
  assert.ok(result.program);
  return result.program!;
}

describe("registration-bridge", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("registers a bytecode-backed sensor action without touching FunctionRegistry", () => {
    const program = compileProgram(`
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "phase6-reg-sensor",
  onExecute(ctx: Context): number {
    return 1;
  },
});
`);

    registerUserTile(program, services);

    const { actions, functions } = services.runtime;
    const { tiles } = services.edit;
    const action = actions.getByKey(program.key);
    assert.ok(action, "bytecode action should be registered");
    assert.equal(action!.binding, "bytecode");
    if (action!.binding === "bytecode") {
      assert.equal(action!.artifact, program);
      assert.equal(action!.artifact.entryFuncId, program.entryFuncId);
      assert.equal(action!.artifact.activationFuncId, program.activationFuncId);
    }

    assert.equal(functions.get(program.key), undefined, "FunctionRegistry should not receive a wrapper entry");
    assert.ok(tiles.has(mkSensorTileId(program.key)), "sensor tile metadata should be registered");
  });

  test("registers actuator metadata plus named and anonymous parameter tiles", () => {
    const program = compileProgram(`
import { Actuator, param, type Context } from "wendoo";

export default Actuator({
  id: "regactuator",
  name: "phase6-reg-actuator",
  args: [
    param("distance", { type: "number" }),
    param("label", { type: "string" }),
    param("target", { type: "number", anonymous: true }),
  ],
  onExecute(ctx: Context, args: { distance: number | undefined; label: string | undefined; target: number | undefined }): void {
  },
});
`);

    registerUserTile(program, services);

    const { tiles } = services.edit;
    assert.ok(tiles.has(mkActuatorTileId(program.key)), "actuator tile metadata should be registered");
    assert.ok(tiles.has(mkParameterTileId(`${TEST_PROJECT_NAMESPACE}:user.regactuator.distance`)));
    assert.ok(tiles.has(mkParameterTileId(`${TEST_PROJECT_NAMESPACE}:user.regactuator.label`)));
    assert.ok(tiles.has(mkParameterTileId("anon.number")));
  });

  test("throws a plain error when a parameter type cannot be resolved", () => {
    const program = compileProgram(`
import { Actuator, param, type Context } from "wendoo";

export default Actuator({
  id: "regunknownparam",
  name: "phase6-reg-unknown-param",
  args: [
    param("target", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { target: number | undefined }): void {
  },
});
`);

    (program.args[0] as ExtractedParam).type = "vector2";

    assert.throws(
      () => registerUserTile(program, services),
      /Unknown parameter type "vector2" for "test-project:user\.actuator\.regunknownparam"/
    );
  });

  test("preserves artifact-local activation ids for direct core linking", () => {
    const program = compileProgram(`
import { Sensor, type Context } from "wendoo";

let counter = 0;

export default Sensor({
  name: "phase6-activation-sensor",
  onExecute(ctx: Context): number {
    counter += 1;
    return counter;
  },
  onPageEntered(ctx: Context): void {
    counter = 10;
  },
});
`);

    assert.ok(program.activationFuncId !== undefined, "expected activationFuncId for stateful action");

    registerUserTile(program, services);

    const action = services.runtime.actions.getByKey(program.key);
    assert.ok(action, "bytecode action should be registered");
    assert.equal(action!.binding, "bytecode");
    if (action!.binding === "bytecode") {
      assert.equal(action!.artifact.entryFuncId, program.entryFuncId);
      assert.equal(action!.artifact.activationFuncId, program.activationFuncId);
      assert.equal(action!.artifact.revisionId, program.revisionId);
    }
  });
});
