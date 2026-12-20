```brain noframe do
{ "tile": "${tileId}" }
```

# Go to Page

Goes to another page of the brain: from the next frame, the rules of that page are evaluated instead of the rules of the active page. When the page placed after it is the active page, or no page is placed after it, it restarts the active page instead.

---

Place `tile:tile.actuator->switch-page` on the **DO** side, with the page directly after it.

## Parameters

| Parameter   | Type               | Description                                                                                                                                                                                                                          |
| ----------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (anonymous) | `Text` or `Number` | The page to go to: a page tile, the page's name as text, or the page's position as a number, counting from 1 for the first page. Optional. Default: the active page, which restarts it. |

- Each page has its own page tile, labelled with the page's name. Renaming the page does not break the tile.
- A name must be written exactly as the page's name is, capital letters included.
- `tile:tile.sensor->current-page` and `tile:tile.sensor->previous-page` return a page in the same form a page tile does, so either can be placed after it.

## Going to Another Page

On the frame the rule fires:

- The rest of the active page is not evaluated on that frame: not the child rules of the rule that fired, and not any rule below it. The rules above it have already been evaluated.
- Everything still in progress on the page is stopped. A rule waiting for an action that takes time stops waiting, and the rest of that rule and its child rules are never evaluated for that firing.

On the next frame, the new page is the active page and its rules are evaluated from the top. Entering the page resets the state of its tiles: `tile:tile.sensor->on-page-entered` returns true again, `tile:tile.sensor->sensor.timeout` starts its time over, and its shapers reset. Variables keep their values.

## Restarting the Page

It restarts the active page when the page placed after it is the active page, specified by `tile:tile.sensor->current-page` or by the active page's own tile, name or number, and when no page is placed after it. The rest of the page is not evaluated on that frame and everything in progress on the page is stopped, as above, and on the next frame the page's rules are evaluated from the top.

A restart does not enter the page again, so its tiles keep their state: `tile:tile.sensor->on-page-entered` does not return true again, the timer keeps its time, the shapers keep their state, and `tile:tile.sensor->previous-page` does not change. A timer in a rule below the restarting rule still starts its time over, because it is not evaluated on the frame of the restart.

## When There Is No Such Page

- If the page does not exist, the tile has no effect, and the rules below are evaluated as usual. That is the case for a number with no page at that position, a number that is not a whole number, such as 1.5, text that is not the name of a page, and the page tile of a deleted page.
- If the page is a value that is **nothing** on that frame, which means there is no value at all, such as a variable holding nothing, the tile does not act, and the rules below are evaluated as usual. `concept:nothing` has the details.
- Placing `tile:tile.literal->nil:<nil>->nil` after it counts the same as placing no page: it restarts the active page.

## Examples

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

## See Also

`tile:tile.sensor->current-page`
`tile:tile.sensor->previous-page`
`tile:tile.sensor->on-page-entered`
`concept:pages`
`concept:rule-evaluation`
