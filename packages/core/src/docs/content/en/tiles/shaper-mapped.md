```brain noframe when
{
  "tileId": "tile.shaper->mapped",
  "catalog": []
}
```

# Mapped

Moves a number from one scale onto another.

---

Place `tile:tile.shaper->mapped` right after a number, such as a variable or a sensor. It gives a number on a new scale: a distance from 0 to 100 can become a brightness from 0 to 9.

- **`tile:tile.parameter->from`** and the first **`tile:tile.parameter->input-to`** set the scale the number comes in on. The first `to` is the one you always need.
- **`tile:tile.parameter->as`** and the second **`tile:tile.parameter->output-to`** set the scale the answer goes out on. They come after the first `to`.
- **Leave out the scale the answer goes out on** to learn how far along its scale the number is, from none of the way to all of it.

The words can go in any order once the first `to` is in place.

- **A number at the start of its scale gives the start of the new scale**, and a number at the end gives the end.
- **A number past either end gives that end.** The answer never leaves the new scale.
- **A scale written backwards turns the answer around.** `as 9 to 0` gives 9 for a small number and 0 for a big one.
- **It keeps nothing from one check to the next.** The same number always gives the same answer.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [],
      "do": [
        "tile.var->xLevel0000000001",
        "tile.op->assign",
        "tile.var->xNoise0000000001",
        "tile.shaper->mapped",
        "tile.parameter->from",
        "tile.literal->number:<number>->0",
        "tile.parameter->input-to",
        "tile.literal->number:<number>->100",
        "tile.parameter->as",
        "tile.literal->number:<number>->0",
        "tile.parameter->output-to",
        "tile.literal->number:<number>->9"
      ],
      "children": [],
      "comment": "Level runs from 0 to 9 as noise runs from 0 to 100."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xNoise0000000001",
      "varName": "noise",
      "varType": "number:<number>",
      "uniqueId": "xNoise0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLevel0000000001",
      "varName": "level",
      "varType": "number:<number>",
      "uniqueId": "xLevel0000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->0",
      "valueType": "number:<number>",
      "value": 0,
      "valueLabel": "0",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->100",
      "valueType": "number:<number>",
      "value": 100,
      "valueLabel": "100",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->9",
      "valueType": "number:<number>",
      "value": 9,
      "valueLabel": "9",
      "displayFormat": "default"
    }
  ]
}
```

## See Also

`tile:tile.shaper->threshold`
`tile:tile.parameter->input-to`
`tile:tile.parameter->output-to`

```assistant
- Two tiles read to: the input to (tile.parameter->input-to) ends the scale the number comes in on and must be placed; the output to (tile.parameter->output-to) ends the scale the answer goes out on. As and the output to are offered only once the input to has its number; after that the words go in any order.
- Gives a level and keeps no state: nothing resets it, and each think's answer depends on that think's number alone.
- A number at or past an end of the input scale gives that end of the output scale exactly; between them the answer is proportional. A scale written backwards on either side turns the answer around. An input scale with both ends equal always gives the as end.
- After a sensor that reads a number only when it finds something: on a think it finds nothing, mapped is not run, gives nothing, and the rule does not fire.
- To rehearse it, stage the number at each end of the input scale and halfway: expect the two ends of the output scale and the middle between them.
```
