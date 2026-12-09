import { Dict } from "../../platform/dict";
import { List, type ReadonlyList } from "../../platform/list";
import { isDeclaredArgSlot } from "../../runtime";
import type { ActuatorExpr, SensorExpr, SlotExpr } from "./types";

/**
 * One step of the evaluation of a call's placed argument values: the values
 * that fill the slot `slotId`, in the order they evaluate. A step of a
 * repeated slot (`repeated`) holds every value placed for it, gathered into
 * one list; any other step holds one value.
 */
export interface ArgumentEvaluation {
  readonly slotId: number;
  readonly repeated: boolean;
  readonly values: ReadonlyList<SlotExpr>;
}

/**
 * The placed argument values of `call`, in placement order (ascending `at`):
 * its bare values merged with its parameters that carry a value. A lone
 * parameter word places no value and is left out.
 */
function placedArgValues(call: ActuatorExpr | SensorExpr): List<SlotExpr> {
  const anons = call.anons;
  const parameters = call.parameters;
  const values = List.empty<SlotExpr>();
  let a = 0;
  let p = 0;
  while (a < anons.size() || p < parameters.size()) {
    if (p < parameters.size() && (a >= anons.size() || parameters.get(p).at < anons.get(a).at)) {
      const entry = parameters.get(p);
      p++;
      if (entry.expr.kind !== "parameter" || entry.expr.value !== undefined) values.push(entry);
    } else {
      values.push(anons.get(a));
      a++;
    }
  }
  return values;
}

/**
 * The order in which the placed argument values of `call` evaluate: placement
 * order, except that every value of a repeated argument (one from a `repeat`
 * call-spec) evaluates in the argument's one step, which stands where the
 * argument's first value stands. Lone parameter words and modifiers place no
 * value and are in no step.
 */
export function argumentEvaluationOrder(call: ActuatorExpr | SensorExpr): List<ArgumentEvaluation> {
  const argSlots = call.tileDef.action.callDef.argSlots;
  const steps = List.empty<ArgumentEvaluation>();
  const repeatedSteps = new Dict<number, List<SlotExpr>>();
  const placed = placedArgValues(call);
  for (let i = 0; i < placed.size(); i++) {
    const value = placed.get(i);
    const argSlot = argSlots.at(value.slotId);
    if (argSlot === undefined || !isDeclaredArgSlot(argSlot) || argSlot.repeated !== true) {
      steps.push({ slotId: value.slotId, repeated: false, values: List.from([value]) });
      continue;
    }
    const gathered = repeatedSteps.get(value.slotId);
    if (gathered !== undefined) {
      gathered.push(value);
      continue;
    }
    const values = List.from([value]);
    repeatedSteps.set(value.slotId, values);
    steps.push({ slotId: value.slotId, repeated: true, values });
  }
  return steps;
}
