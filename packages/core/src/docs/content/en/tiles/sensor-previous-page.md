```brain noframe when
{
  "tileId": "tile.sensor->previous-page",
  "catalog": []
}
```

# Previous Page

Returns the page the brain was on before this one. Place it after `tile:tile.actuator->switch-page` to go back. Until the brain has gone to another page, it returns the active page.

```brain
{
  "ruleJsons": [
    {
      "version": 1,
      "when": [
        "tile.sensor->sensor.timeout",
        "tile.literal->number:<number>->3[time_seconds]"
      ],
      "do": [
        "tile.actuator->switch-page",
        "tile.sensor->previous-page"
      ],
      "children": [],
      "comment": "3 seconds after this page is entered, goes back to the page the brain came from."
    }
  ],
  "catalog": [
    {
      "version": 2,
      "kind": "literal",
      "tileId": "tile.literal->number:<number>->3[time_seconds]",
      "valueType": "number:<number>",
      "value": 3,
      "valueLabel": "3",
      "displayFormat": "time_seconds"
    }
  ]
}
```

## Good to Know

- It goes back only one page. Used again on the page you return to, it takes you forward again.

## See Also

`tile:tile.actuator->switch-page`
`tile:tile.sensor->current-page`
`concept:pages`
