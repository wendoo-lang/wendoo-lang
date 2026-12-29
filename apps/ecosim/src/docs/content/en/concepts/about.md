# How It Works

This is a small world to play with. **Carnivores**, **herbivores** and **plants** live in it, and each kind follows a brain that you can change. Try something, watch what happens, and make the world your own.

## Try It

1. **Watch** the world for a moment.
2. **Change a brain.** Select **Edit Brain** on a card, add or change a rule, then select **OK**. Every creature of that kind follows the new brain at once.
   - To add a tile, select a **+** in the rule and choose a tile from the dial at the bottom.
   - Select a tile to replace it, delete it or add one beside it. Select a rule's number to move or delete the rule.
3. **Change the world.** Move a **Population** slider, or drag creatures and obstacles around.

Need an idea? Make the plants tell jokes, have the herbivores follow each other, or let the carnivores be afraid of plants. You can also open a brain and ask the AI assistant for ideas. `concept:assistant` has the details.

## Brains and Rules

A brain is a list of rules. **WHEN** is what to look for, and **DO** is what to do about it.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.see",
        "tile.modifier->modifier.actor_kind.herbivore",
        "tile.modifier->modifier.distance.nearby"
      ],
      "do": [
        "tile.actuator->actuator.move",
        "tile.modifier->modifier.movement.toward"
      ],
      "children": []
    }
  ],
  "catalog": []
}
```

This rule makes a hunter: when a herbivore is nearby, the creature moves toward it. The brain checks its rules many times a second, and does the **DO** side of each one whose **WHEN** is true. `concept:rule-evaluation` has the details.

## The World

| Kind      | Eats       | Energy               |
| --------- | ---------- | -------------------- |
| Carnivore | Herbivores | Runs down fast       |
| Herbivore | Plants     | Runs down slowly     |
| Plant     | Nothing    | Comes back by itself |

A creature that gets hungry shows a small gauge under it. One that runs out of energy dies, and a new one appears a few seconds later. Obstacles stand in the way and hide what is behind them.

## Beside the World

- **Time Scale** runs the world in slow motion or up to twice as fast.
- **The speaker button** mutes the sounds of the creatures.
- **Liveliness** rises when carnivores and herbivores both live long. The chart shows how many of each kind are alive.
- **The cards** show how each kind is doing.
- **Dev Panel** has tools for a closer look, and the connection to VS Code.

## See Also

`concept:assistant`
`concept:world-details`
`concept:rule-evaluation`
`concept:pages`
`concept:variables`
`concept:vscode`
