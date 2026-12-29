# Pages

A brain's rules are arranged on **pages**, and only the rules of the active page are evaluated. Use a page for each situation, such as finding food or running away, and go to another page when the situation changes.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xFood00000000001",
        "tile.op->lt",
        "tile.literal->number:<number>->10"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.page->pForage000000001"
      ],
      "children": [],
      "comment": "When food is under 10, goes to the Forage page."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xFood00000000001",
      "varName": "food",
      "varType": "number:<number>",
      "uniqueId": "xFood00000000001"
    },
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "default"
    },
    {
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->pForage000000001",
      "pageId": "pForage000000001",
      "label": "Forage"
    }
  ]
}
```

The brain starts on its first page.

## Going to Another Page

Place `tile:tile.actuator->switch-page` on the **DO** side, then the page to go to. Each page has its own tile, labelled with its name.

The rest of the current page is skipped, and anything still in progress on it is stopped. The new page starts on the next frame.

## Entering a Page

Each time the brain enters a page from another one, the page starts fresh:

- `tile:tile.sensor->on-page-entered` returns true once, which makes it a good place to set things up.
- Timers and shapers start over.

Variables are not reset. Every page shares the same ones.

## Going Back

`tile:tile.sensor->previous-page` returns the page the brain was on before. Place it after `tile:tile.actuator->switch-page` to go back there.

## See Also

`tile:tile.actuator->switch-page`
`tile:tile.sensor->on-page-entered`
`concept:variables`
