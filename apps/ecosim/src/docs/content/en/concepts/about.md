# How It Works

This is a small world to play with. **Carnivores**, **herbivores** and **plants** live in it, and each kind follows a brain that you can change. A brain is a list of rules like this one:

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

**WHEN** is what to look for, and **DO** is what to do about it. This rule makes a hunter: when a herbivore is nearby, the creature moves toward it. The brain checks its rules many times a second.

## Try It

1. **Watch** the world for a moment.
2. **Change a brain.** Select **Edit Brain** on a card, add or change a rule, then select **OK**. Every creature of that kind follows the new brain at once.
   - To add a tile, select a **+** in the rule and choose a tile from the dial at the bottom.
   - Select a tile to replace or delete it. Select a rule's number to move or delete the rule.
3. **Change the world.** Move a **Population** slider, or drag creatures and obstacles around.

Need an idea? Make the plants tell jokes, have the herbivores follow each other, or let the carnivores be afraid of plants. You can also open a brain and ask the AI assistant.

## The World

| Kind      | Eats       | Energy               |
| --------- | ---------- | -------------------- |
| Carnivore | Herbivores | Runs down fast       |
| Herbivore | Plants     | Runs down slowly     |
| Plant     | Nothing    | Comes back by itself |

A creature that gets hungry shows a small gauge under it. One that runs out of energy dies, and a new one appears a few seconds later. Obstacles stand in the way and hide what is behind them.

## Beside the World

- **Time Scale** slows the world down or speeds it up.
- **Liveliness** rises when carnivores and herbivores both live long.
- **The cards** show how each kind is doing.
- **Dev Panel** has tools for a closer look, and the connection to VS Code.

## See Also

`concept:rule-evaluation`
`concept:assistant`
`concept:world-details`
`concept:vscode`
