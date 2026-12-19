```brain noframe when
{
  "tileId": "tile.sensor->previous-page",
  "catalog": []
}
```

# Previous Page

Returns the page the brain was on before it last went to another page, as a text value that identifies the page in the same form its page tile does. Before the brain has gone to another page, it returns the active page.

---

Place `tile:tile.sensor->previous-page` wherever a page tile or a text value can go, on either side of a rule. Most often it goes directly after `tile:tile.actuator->switch-page`, to go back to the page the brain came from.

## Output

A text value that identifies a page. It is the same value that page's own page tile has. It is an identifier, not the page's name: it does not change when the page is renamed.

- Before the brain has gone from one page to another, it returns the active page, the same as `tile:tile.sensor->current-page`.
- After the brain goes from one page to another, it returns the page the brain left.

## Parameters

None.

## Behavior

- It changes only when the brain enters a page from another page. Restarting the active page does not change it, and neither does `tile:tile.actuator->switch-page` with the active page placed after it, since that is a restart too.
- Going back with it makes the page just left the previous page. So using it twice in a row goes back and then forward again: from page A to page B, back to A, and then to B again.
- It keeps no other state; each time it is evaluated, it returns the previous page at that moment.

## Example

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

## See Also

`tile:tile.sensor->current-page`
`tile:tile.actuator->switch-page`
`tile:tile.sensor->on-page-entered`
`concept:pages`
