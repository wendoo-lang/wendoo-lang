```brain noframe when
{
  "tileId": "tile.sensor->current-page",
  "catalog": []
}
```

# Current Page

Returns the active page of the brain. Store it in a text variable to come back to the page later, or place it after `tile:tile.actuator->switch-page` to restart the page.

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

A rule on the Game Over page can then go to the page `return to` holds.

## See Also

`tile:tile.actuator->switch-page`
`tile:tile.sensor->previous-page`
`concept:pages`
