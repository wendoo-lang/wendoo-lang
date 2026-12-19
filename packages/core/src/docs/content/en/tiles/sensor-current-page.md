```brain noframe when
{
  "tileId": "tile.sensor->current-page",
  "catalog": []
}
```

# Current Page

Returns the active page of the brain, as a text value that identifies the page in the same form its page tile does.

---

Place `tile:tile.sensor->current-page` wherever a page tile or a text value can go, on either side of a rule. Most often it goes directly after `tile:tile.actuator->switch-page`, to restart the active page.

## Output

A text value that identifies the active page. It is the same value the page's own page tile has, so the two are equal when compared. It is an identifier, not the page's name: it does not change when the page is renamed.

## Parameters

None.

## Behavior

- It keeps no state; each time it is evaluated, it returns the page that is active at that moment.
- `tile:tile.actuator->switch-page` followed by `tile:tile.sensor->current-page` restarts the active page. A restart does not enter the page again: the page's tiles keep their state. `concept:pages` has the details.
- To come back to a page later, assign `tile:tile.sensor->current-page` to a text variable, and later go to the page that variable holds.

## Example

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.var->xLives0000000001",
        "tile.op->le",
        "tile.literal->number:<number>->0"
      ],
      "do": [
        "tile.var->xReturnTo0000001",
        "tile.op->assign",
        "tile.sensor->current-page"
      ],
      "children": [
        {
          "version": 1,
          "when": [],
          "do": [
            "tile.actuator->switch-page",
            "tile.page->pGameOver0000001"
          ],
          "children": [],
          "comment": "Then goes to the Game Over page."
        }
      ],
      "comment": "When lives is 0 or less, stores this page in return to."
    }
  ],
  "catalog": [
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xLives0000000001",
      "varName": "lives",
      "varType": "number:<number>",
      "uniqueId": "xLives0000000001"
    },
    {
      "version": 1,
      "kind": "variable",
      "tileId": "tile.var->xReturnTo0000001",
      "varName": "return to",
      "varType": "string:<string>",
      "uniqueId": "xReturnTo0000001"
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
      "kind": "page",
      "tileId": "tile.page->pGameOver0000001",
      "pageId": "pGameOver0000001",
      "label": "Game Over"
    }
  ]
}
```

## See Also

`tile:tile.sensor->previous-page`
`tile:tile.actuator->switch-page`
`tile:tile.sensor->on-page-entered`
`concept:pages`
