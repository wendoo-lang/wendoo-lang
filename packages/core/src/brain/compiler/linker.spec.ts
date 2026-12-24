import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { compileBrain, linkBrainProgram } from "@wendoo/core/brain/compiler";
import { BrainDef } from "@wendoo/core/brain/model";
import { BrainTileActuatorDef } from "@wendoo/core/brain/tiles";
import {
  type ActionDescriptor,
  BYTECODE_VERSION,
  callSiteCount,
  type FunctionBytecode,
  type Instr,
  isCallInstruction,
  isFunctionValue,
  mkCallDef,
  mkFunctionValue,
  mkNumberValue,
  mkStringValue,
  Op,
  type Program,
  type UnlinkedBrainProgram,
  type UserActionArtifact,
  type Value,
} from "@wendoo/core/runtime";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

function buildBrainWithBytecodeActuator(action: ActionDescriptor): BrainDef {
  const brainDef = new BrainDef(services);
  const pageResult = brainDef.appendNewPage();
  assert.ok(pageResult.success);

  const page = pageResult.value!.page;
  const rule = page.children().get(0)!;
  rule.do().appendTile(new BrainTileActuatorDef("test-link-bytecode-actuator", action));

  return brainDef;
}

/**
 * The pieces of a hand-built artifact: its functions (entry first unless `entryFuncId` says otherwise; `numParams` is
 * 0 when left out), pools and hooks.
 */
interface ArtifactSpec {
  functions: { name: string; code: Instr[]; numParams?: number; takesReceiver?: boolean }[];
  numbers?: number[];
  strings?: string[];
  values?: Value[];
  entryFuncId?: number;
  initializerFuncId?: number;
  activationFuncId?: number;
  deactivationFuncId?: number;
}

/**
 * Link a brain of one page whose rules each place one bytecode actuator,
 * `DO [actuator]`, backed by the artifact `specs[i]` describes. `adjust`, when
 * given, edits the compiled program before it is linked. Returns the program
 * passed to the linker and the linked executable program.
 */
function linkArtifacts(
  specs: ArtifactSpec[],
  adjust: (compiled: UnlinkedBrainProgram) => UnlinkedBrainProgram = (compiled) => compiled
): { unlinked: UnlinkedBrainProgram; executable: Program } {
  const artifacts = new Map<string, UserActionArtifact>();
  const descriptors = specs.map((spec, i): ActionDescriptor => {
    const descriptor: ActionDescriptor = {
      key: `test-link-artifact-${i}`,
      kind: "actuator",
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    };
    artifacts.set(descriptor.key, {
      version: BYTECODE_VERSION,
      functions: List.from(
        spec.functions.map((f) => ({
          code: List.from(f.code),
          numParams: f.numParams ?? 0,
          numLocals: f.numParams ?? 0,
          name: f.name,
          ...(f.takesReceiver ? { takesReceiver: true } : {}),
        }))
      ),
      constantPools: {
        numbers: List.from(spec.numbers ?? []),
        strings: List.from(spec.strings ?? []),
        values: List.from(spec.values ?? []),
      },
      variableNames: List.empty(),
      key: descriptor.key,
      kind: descriptor.kind,
      callDef: descriptor.callDef,
      isAsync: false,
      numStateSlots: 0,
      entryFuncId: spec.entryFuncId ?? 0,
      initializerFuncId: spec.initializerFuncId,
      activationFuncId: spec.activationFuncId,
      deactivationFuncId: spec.deactivationFuncId,
      revisionId: `${descriptor.key}-rev`,
    });
    return descriptor;
  });

  const brainDef = new BrainDef(services);
  const pageResult = brainDef.appendNewPage();
  assert.ok(pageResult.success);
  const page = pageResult.value!.page;
  for (let i = 0; i < descriptors.length; i++) {
    const rule = i === 0 ? page.children().get(0)! : page.appendNewRule();
    rule.do().appendTile(new BrainTileActuatorDef(`${descriptors[i]!.key}-tile`, descriptors[i]!));
  }
  const catalogs = List.from([services.edit.tiles, brainDef.catalog()]);
  const resolver = {
    resolveAction(candidate: ActionDescriptor) {
      const artifact = artifacts.get(candidate.key);
      if (!artifact) return undefined;
      return {
        binding: "bytecode" as const,
        descriptor: candidate,
        artifact,
        metadata: { key: artifact.key, kind: artifact.kind, callDef: artifact.callDef },
      };
    },
  };
  const compiled = compileBrain(brainDef, catalogs, services.shared.conversions, resolver, services.runtime.types);
  assert.ok(compiled.program, `compile diagnostics: ${JSON.stringify(compiled.diagnostics)}`);
  const unlinked = adjust(compiled.program);
  const linked = linkBrainProgram(unlinked, brainDef, catalogs, resolver, services.shared.conversions);
  assert.ok(linked.program, `link diagnostics: ${JSON.stringify(linked.diagnostics)}`);
  return { unlinked, executable: linked.program.program };
}

/** The bytecode action the linker bound for placement `i`. */
function boundAction(executable: Program, i: number) {
  const action = executable.actions!.get(i)!;
  if (action.binding !== "bytecode") {
    assert.fail("expected a bytecode executable action");
  }
  return action;
}

describe("linkBrainProgram", () => {
  test("merges bytecode-backed actions into the executable program with remapped tables", () => {
    const action: ActionDescriptor = {
      key: "test-link-bytecode-action",
      kind: "actuator",
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    };
    const artifact: UserActionArtifact = {
      version: BYTECODE_VERSION,
      functions: List.from([
        {
          code: List.from([{ op: Op.CALL, a: 1, b: 0 }, { op: Op.RET }]),
          numParams: 0,
          numLocals: 0,
          name: "user-entry",
        },
        {
          code: List.from([
            { op: Op.LOAD_VAR_SLOT, a: 0 },
            { op: Op.POP },
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 0,
          name: "user-helper",
        },
        {
          code: List.from([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }]),
          numParams: 0,
          numLocals: 0,
          name: "user-activation",
        },
      ]),
      constantPools: {
        numbers: List.empty<number>(),
        strings: List.empty<string>(),
        values: List.from([mkNumberValue(42)]),
      },
      variableNames: List.from(["artifactVar"]),
      key: action.key,
      kind: action.kind,
      callDef: action.callDef,
      isAsync: false,
      numStateSlots: 2,
      entryFuncId: 0,
      activationFuncId: 2,
      revisionId: "rev-1",
    };

    const brainDef = buildBrainWithBytecodeActuator(action);
    const catalogs = List.from([services.edit.tiles, brainDef.catalog()]);
    const resolver = {
      resolveAction(candidate: ActionDescriptor) {
        if (candidate.key === action.key) {
          return {
            binding: "bytecode" as const,
            descriptor: action,
            artifact,
            metadata: {
              key: artifact.key,
              kind: artifact.kind,
              callDef: artifact.callDef,
              outputType: artifact.outputType,
            },
          };
        }
        return undefined;
      },
    };
    const compiled = compileBrain(brainDef, catalogs, services.shared.conversions, resolver, services.runtime.types)
      .program!;
    const unlinked = {
      ...compiled,
      variableNames: List.from(["brainVar"]),
    };
    const funcOffset = unlinked.functions.size();
    const constOffset = unlinked.constantPools.values.size();
    const variableOffset = unlinked.variableNames.size();

    const linked = linkBrainProgram(unlinked, brainDef, catalogs, resolver, services.shared.conversions);
    const executable = linked.program!.program;

    assert.equal(executable.actions!.size(), 1);
    assert.equal(executable.functions.size(), funcOffset + artifact.functions.size());
    assert.equal(executable.constantPools.values.size(), constOffset + artifact.constantPools.values.size());
    assert.equal(executable.variableNames.size(), variableOffset + artifact.variableNames.size());

    const linkedAction = executable.actions!.get(0)!;
    assert.equal(linkedAction.binding, "bytecode");
    if (linkedAction.binding !== "bytecode") {
      assert.fail("expected bytecode executable action");
    }

    assert.equal(linkedAction.entryFuncId, funcOffset + artifact.entryFuncId);
    assert.equal(linkedAction.activationFuncId, funcOffset + artifact.activationFuncId!);
    assert.equal(linkedAction.numStateSlots, artifact.numStateSlots);
    assert.equal(executable.variableNames.get(variableOffset), "artifactVar");

    const entryFn = executable.functions.get(linkedAction.entryFuncId)!;
    const entryCall = entryFn.code.get(0)!;
    assert.equal(entryCall.op, Op.CALL);
    assert.equal(entryCall.a, funcOffset + 1);

    const helperFn = executable.functions.get(funcOffset + 1)!;
    assert.equal(helperFn.code.get(0)!.op, Op.LOAD_VAR_SLOT);
    assert.equal(helperFn.code.get(0)!.a, variableOffset);
    assert.equal(helperFn.code.get(2)!.op, Op.PUSH_CONST_VAL);
    assert.equal(helperFn.code.get(2)!.a, constOffset);

    const activationFn = executable.functions.get(linkedAction.activationFuncId!)!;
    assert.equal(activationFn.code.get(0)!.op, Op.PUSH_CONST_VAL);
    assert.equal(activationFn.code.get(0)!.a, constOffset);
  });

  test("offsets each artifact's call-site operands by the call-site count linked before it", () => {
    // Three rules: DO [a], DO [b], DO [c]. Artifact `a` makes calls with
    // operands 0 and 1, `b` makes none, `c` makes calls with operands 0, 1 and
    // 2. The rules' own operands count R; `a` is offset by R, `b` shifts
    // nothing, so `c` is offset by R + 2.
    const mkDescriptor = (key: string): ActionDescriptor => ({
      key,
      kind: "actuator",
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    });
    const mkArtifact = (descriptor: ActionDescriptor, code: Instr[]): UserActionArtifact => ({
      version: BYTECODE_VERSION,
      functions: List.from([{ code: List.from(code), numParams: 0, numLocals: 0, name: `${descriptor.key}-entry` }]),
      constantPools: { numbers: List.empty<number>(), strings: List.empty<string>(), values: List.empty() },
      variableNames: List.empty(),
      key: descriptor.key,
      kind: descriptor.kind,
      callDef: descriptor.callDef,
      isAsync: false,
      numStateSlots: 0,
      entryFuncId: 0,
      revisionId: `${descriptor.key}-rev`,
    });
    const keys = ["test-link-calls-a", "test-link-calls-b", "test-link-calls-c"];
    const descriptors = keys.map(mkDescriptor);
    const artifacts = new Map<string, UserActionArtifact>([
      [
        keys[0]!,
        mkArtifact(descriptors[0]!, [
          { op: Op.HOST_CALL, a: 0, b: 0, c: 0 },
          { op: Op.HOST_ACTION_CALL, a: 0, b: 0, c: 1 },
          { op: Op.RET },
        ]),
      ],
      [keys[1]!, mkArtifact(descriptors[1]!, [{ op: Op.PUSH_CONST_NUM, a: 0 }, { op: Op.RET }])],
      [
        keys[2]!,
        mkArtifact(descriptors[2]!, [
          { op: Op.HOST_CALL_ASYNC, a: 0, b: 0, c: 0 },
          { op: Op.ACTION_CALL, a: 0, b: 0, c: 1 },
          { op: Op.HOST_ACTION_CALL_ASYNC, a: 0, b: 0, c: 2 },
          { op: Op.RET },
        ]),
      ],
    ]);

    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    const page = pageResult.value!.page;
    for (let i = 0; i < keys.length; i++) {
      const rule = i === 0 ? page.children().get(0)! : page.appendNewRule();
      rule.do().appendTile(new BrainTileActuatorDef(`${keys[i]}-tile`, descriptors[i]!));
    }
    const catalogs = List.from([services.edit.tiles, brainDef.catalog()]);
    const resolver = {
      resolveAction(candidate: ActionDescriptor) {
        const artifact = artifacts.get(candidate.key);
        if (!artifact) return undefined;
        return {
          binding: "bytecode" as const,
          descriptor: candidate,
          artifact,
          metadata: { key: artifact.key, kind: artifact.kind, callDef: artifact.callDef },
        };
      },
    };
    const compiled = compileBrain(brainDef, catalogs, services.shared.conversions, resolver, services.runtime.types)
      .program!;
    const ruleCount = callSiteCount(compiled.functions);
    assert.equal(ruleCount, 3, "the rules' three action calls take operands 0, 1 and 2");

    const linked = linkBrainProgram(compiled, brainDef, catalogs, resolver, services.shared.conversions);
    const functions = linked.program!.program.functions;

    const operandsOf = (f: FunctionBytecode): number[] =>
      f.code
        .toArray()
        .filter((ins) => isCallInstruction(ins.op))
        .map((ins) => ins.c ?? 0);
    for (let i = 0; i < compiled.functions.size(); i++) {
      assert.deepEqual(functions.get(i), compiled.functions.get(i), `rule function ${i} is untouched`);
    }
    const names = functions
      .toArray()
      .slice(compiled.functions.size())
      .map((f) => f.name);
    assert.deepEqual(
      names,
      keys.map((k) => `${k}-entry`),
      "the artifacts are appended in placement order"
    );
    const base = compiled.functions.size();
    assert.deepEqual(operandsOf(functions.get(base)!), [ruleCount, ruleCount + 1]);
    assert.deepEqual(operandsOf(functions.get(base + 1)!), []);
    assert.deepEqual(operandsOf(functions.get(base + 2)!), [ruleCount + 2, ruleCount + 3, ruleCount + 4]);
  });

  test("appends each of an artifact's three constant pools after the program's and offsets each push by its own pool", () => {
    // The program carries entries of its own in each pool beside what the
    // brain compiler put there, so every pool's offset is above 0 and the
    // three offsets differ: a push of one pool offset by another pool's size
    // reads the wrong entry.
    const numbers = [2.5, 3.5];
    const strings = ["artifact-text"];
    const values: Value[] = [mkNumberValue(42), mkStringValue("artifact-value")];
    const { unlinked, executable } = linkArtifacts(
      [
        {
          functions: [
            {
              name: "pools-entry",
              code: [
                { op: Op.PUSH_CONST_NUM, a: 1 },
                { op: Op.PUSH_CONST_STR, a: 0 },
                { op: Op.PUSH_CONST_VAL, a: 1 },
                { op: Op.PUSH_CONST_NUM, a: 0 },
                { op: Op.PUSH_CONST_VAL, a: 0 },
                { op: Op.RET },
              ],
            },
          ],
          numbers,
          strings,
          values,
        },
      ],
      (compiled) => ({
        ...compiled,
        constantPools: {
          numbers: List.from([...compiled.constantPools.numbers.toArray(), 7, 8, 9]),
          strings: List.from([...compiled.constantPools.strings.toArray(), "program-text"]),
          values: List.from([...compiled.constantPools.values.toArray(), mkNumberValue(99)]),
        },
      })
    );
    const before = unlinked.constantPools;
    const pools = executable.constantPools;
    const offsets = [before.numbers.size(), before.strings.size(), before.values.size()];
    assert.ok(
      offsets.every((n) => n > 0),
      `pool offsets: ${JSON.stringify(offsets)}`
    );
    assert.equal(new Set(offsets).size, 3, `pool offsets: ${JSON.stringify(offsets)}`);

    assert.deepEqual(pools.numbers.toArray(), [...before.numbers.toArray(), ...numbers]);
    assert.deepEqual(pools.strings.toArray(), [...before.strings.toArray(), ...strings]);
    assert.deepEqual(pools.values.toArray(), [...before.values.toArray(), ...values]);

    const entry = executable.functions.get(boundAction(executable, 0).entryFuncId)!;
    assert.deepEqual(
      entry.code.toArray().map((ins) => ins.a),
      [
        before.numbers.size() + 1,
        before.strings.size(),
        before.values.size() + 1,
        before.numbers.size(),
        before.values.size(),
        undefined,
      ]
    );
    for (let i = 0; i < unlinked.functions.size(); i++) {
      assert.deepEqual(executable.functions.get(i), unlinked.functions.get(i), `program function ${i} is untouched`);
    }
  });

  test("offsets two artifacts independently: each entry, helper call and constant by what is linked before it", () => {
    // Each artifact is an entry calling its helper (function 1), which pushes
    // its one value constant. The second artifact's tables start where the
    // first's end.
    const helperArtifact = (tag: string, value: number): ArtifactSpec => ({
      functions: [
        {
          name: `${tag}-entry`,
          code: [{ op: Op.CALL, a: 1, b: 0 }, { op: Op.RET }],
        },
        {
          name: `${tag}-helper`,
          code: [{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }],
        },
      ],
      values: [mkNumberValue(value)],
    });
    const { unlinked, executable } = linkArtifacts([helperArtifact("first", 10), helperArtifact("second", 20)]);
    const funcBase = unlinked.functions.size();
    const valueBase = unlinked.constantPools.values.size();

    const expectations = [
      { entryFuncId: funcBase, helperFuncId: funcBase + 1, valueIndex: valueBase, value: 10 },
      { entryFuncId: funcBase + 2, helperFuncId: funcBase + 3, valueIndex: valueBase + 1, value: 20 },
    ];
    for (let i = 0; i < expectations.length; i++) {
      const expected = expectations[i]!;
      const action = boundAction(executable, i);
      assert.equal(action.entryFuncId, expected.entryFuncId, `artifact ${i} entry`);
      const call = executable.functions.get(action.entryFuncId)!.code.get(0)!;
      assert.equal(call.op, Op.CALL);
      assert.equal(call.a, expected.helperFuncId, `artifact ${i} calls its own helper`);
      const push = executable.functions.get(expected.helperFuncId)!.code.get(0)!;
      assert.equal(push.op, Op.PUSH_CONST_VAL);
      assert.equal(push.a, expected.valueIndex, `artifact ${i} pushes its own constant`);
      assert.deepEqual(executable.constantPools.values.get(expected.valueIndex), mkNumberValue(expected.value));
    }
  });

  test("offsets the initializer, activation and deactivation function ids by the artifact's function offset", () => {
    // The entry is the artifact's last function, so no hook id coincides with
    // its position in the artifact list.
    const { unlinked, executable } = linkArtifacts([
      {
        functions: [
          { name: "hooks-initializer", code: [{ op: Op.RET }] },
          { name: "hooks-activation", code: [{ op: Op.RET }] },
          { name: "hooks-deactivation", code: [{ op: Op.RET }] },
          { name: "hooks-entry", code: [{ op: Op.RET }] },
        ],
        entryFuncId: 3,
        initializerFuncId: 0,
        activationFuncId: 1,
        deactivationFuncId: 2,
      },
      { functions: [{ name: "no-hooks-entry", code: [{ op: Op.RET }] }] },
    ]);
    const base = unlinked.functions.size();
    const withHooks = boundAction(executable, 0);
    const nameOf = (funcId: number | undefined) => executable.functions.get(funcId!)!.name;

    assert.deepEqual(
      [withHooks.entryFuncId, withHooks.initializerFuncId, withHooks.activationFuncId, withHooks.deactivationFuncId],
      [base + 3, base, base + 1, base + 2]
    );
    assert.equal(nameOf(withHooks.initializerFuncId), "hooks-initializer");
    assert.equal(nameOf(withHooks.activationFuncId), "hooks-activation");
    assert.equal(nameOf(withHooks.deactivationFuncId), "hooks-deactivation");

    const withoutHooks = boundAction(executable, 1);
    assert.equal(withoutHooks.entryFuncId, base + 4);
    assert.equal(withoutHooks.initializerFuncId, undefined);
    assert.equal(withoutHooks.activationFuncId, undefined);
    assert.equal(withoutHooks.deactivationFuncId, undefined);
  });

  test("offsets the funcId of a function-value constant and of every function value its captures hold", () => {
    // The second constant captures a number, which links as it is, and a
    // function value, whose funcId is offset like the constant's own.
    const { unlinked, executable } = linkArtifacts([
      {
        functions: [
          {
            name: "fnval-entry",
            code: [{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.RET }],
          },
          { name: "fnval-target", code: [{ op: Op.RET }] },
        ],
        values: [mkFunctionValue(1), mkFunctionValue(0, List.from<Value>([mkNumberValue(5), mkFunctionValue(1)]))],
      },
    ]);
    const funcBase = unlinked.functions.size();
    const valueBase = unlinked.constantPools.values.size();

    const plain = executable.constantPools.values.get(valueBase);
    assert.ok(isFunctionValue(plain), "the first constant is a function value");
    assert.equal(plain.funcId, funcBase + 1);
    assert.equal(executable.functions.get(plain.funcId)!.name, "fnval-target");

    const capturing = executable.constantPools.values.get(valueBase + 1);
    assert.ok(isFunctionValue(capturing), "the second constant is a function value");
    assert.equal(capturing.funcId, funcBase);
    assert.ok(capturing.captures, "the second constant keeps its captures");
    assert.equal(capturing.captures.size(), 2);
    assert.deepEqual(capturing.captures.get(0), mkNumberValue(5));
    const captured = capturing.captures.get(1);
    assert.ok(isFunctionValue(captured), "the second capture is a function value");
    assert.equal(captured.funcId, funcBase + 1);
  });

  test("keeps the receiver flag of an artifact's function and leaves the count operand of a member call", () => {
    const { unlinked, executable } = linkArtifacts([
      {
        functions: [
          {
            name: "receiver-entry",
            code: [
              { op: Op.PUSH_CONST_VAL, a: 0 },
              { op: Op.PUSH_CONST_VAL, a: 1 },
              { op: Op.CALL_MEMBER_ARGS, a: 0 },
              { op: Op.RET },
            ],
          },
          {
            name: "receiver-target",
            code: [{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }],
            numParams: 1,
            takesReceiver: true,
          },
        ],
        values: [mkFunctionValue(1), mkNumberValue(7)],
      },
    ]);
    const funcBase = unlinked.functions.size();
    assert.ok(funcBase > 0, "the artifact is linked after functions of the program");
    const entry = executable.functions.get(funcBase)!;
    const target = executable.functions.get(funcBase + 1)!;
    assert.equal(target.name, "receiver-target");
    assert.equal(target.takesReceiver, true);
    assert.ok(!entry.takesReceiver);
    assert.deepEqual(entry.code.get(2), { op: Op.CALL_MEMBER_ARGS, a: 0 });
  });
});
