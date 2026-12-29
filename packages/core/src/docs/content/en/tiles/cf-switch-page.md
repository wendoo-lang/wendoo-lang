```brain noframe do
{ "tile": "${tileId}" }
```

# Go to Page

Goes to another page of the brain: from the next frame, that page's rules are evaluated instead of this page's. With no page after it, or with the active page, it restarts the active page.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->10[time_seconds]"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.page->1KQvjJVmrZZ2BqOd"
      ],
      "children": [],
      "comment": "10 seconds after this page is entered, goes to the Hunt page."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->10[time_seconds]",
      "valueType": "number:<number>",
      "value": 10,
      "valueLabel": "10",
      "displayFormat": "time_seconds"
    },
    {
      "version": 2,
      "kind": "page",
      "tileId": "tile.page->1KQvjJVmrZZ2BqOd",
      "pageId": "1KQvjJVmrZZ2BqOd",
      "label": "Hunt"
    }
  ]
}
```

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xDone0000000001"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.sensor->current-page"
      ],
      "children": [],
      "comment": "When done is true, restarts this page: the rules below are not evaluated on this frame."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xDone0000000001",
      "varName": "done",
      "varType": "boolean:<boolean>",
      "uniqueId": "xDone0000000001"
    }
  ]
}
```

## Parameters

| Parameter | Type | Description |
| --- | --- | --- |
| (anonymous) | `Text` or `Number` | The page to go to: a page tile, the page's name, or its position, with 1 for the first page. Optional, defaults to the active page. |

## Good to Know

- The rest of the page is skipped on that frame: the rule's child rules and every rule below it. Any action still in progress on the page is stopped.
- Going to another page resets that page's timers and shapers. Variables keep their values.
- Restarting a page does not count as entering it: `tile:tile.sensor->on-page-entered` stays false.

## See Also

`tile:tile.sensor->previous-page`
`tile:tile.sensor->on-page-entered`
`concept:pages`
