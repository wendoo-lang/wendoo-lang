# Pages

A brain's rules are arranged on **pages**. One page at a time is the **active page**: on each
frame, only the rules of the active page are evaluated, and the rules on every other page are
not. When the brain starts, its first page is the active page.

Pages let a brain behave differently in different situations. Each page holds the rules for one
situation, and a rule goes to another page when the situation changes. For example, a brain
might have a "forage" page with rules for finding food, a "flee" page with rules for escaping,
and an "idle" page with rules for resting, with rules on each page that go to one of the others.

## Going to Another Page

`tile:tile.actuator->switch-page` goes to another page. Place it on the **DO** side, with the page
directly after it. The page can be specified in three ways:

- **A page tile.** Each page of the brain has its own page tile, labelled with the page's name.
  Renaming the page does not break the tile: it still goes to the same page.
- **The page's name, as text,** exactly as written, capital letters included.
- **The page's position, as a number,** counting from 1 for the first page.

`tile:tile.sensor->current-page` and `tile:tile.sensor->previous-page` return a page in the same
form a page tile does, so either can be placed after `tile:tile.actuator->switch-page` too.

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

### When the Switch Happens

On the frame `tile:tile.actuator->switch-page` fires:

1. The active page stops for the rest of that frame. The child rules of the rule that fired it,
   and every rule below that rule on the page, are not evaluated on that frame. The rules above it
   have already been evaluated.
2. Everything still in progress on the page is stopped. A rule that is waiting for an action that
   takes time stops waiting, and the rest of that rule and its child rules are never evaluated
   for that firing. A THEN rule that is waiting for the rule above it stops waiting.

On the next frame, the new page is the active page, and its rules are evaluated from the top.

### Entering a Page

When the brain enters a page from another page, the state of the tiles on that page resets:

- `tile:tile.sensor->on-page-entered` returns true again, the first time it is evaluated.
- `tile:tile.sensor->sensor.timeout` starts its time over, from the first frame it is evaluated.
- Every shaper on the page resets, as `concept:shapers` describes.

The page is entered again each time the brain comes back to it, so leaving a page and coming back
later resets this state again. Starting the brain counts as entering its first page.

### A Page That Does Not Exist

If the page placed after `tile:tile.actuator->switch-page` does not exist, the tile has no effect:
a number with no page at that position, a number that is not a whole number, such as 1.5, text that is
not the name of a page, and the page tile of a page that has been deleted. The active page stays active,
and the rules below are evaluated as usual.

If the page is a value that is **nothing** on that frame, which means there is no value
at all, such as a variable holding nothing, the tile does not act, and the rules below are
evaluated as usual. `concept:nothing` has the details.

## Restarting the Page

`tile:tile.actuator->switch-page` restarts the active page when the page placed after it is the
active page, specified by `tile:tile.sensor->current-page` or by the active page's own page tile,
name or number, and when no page is placed after it at all.

A restart works like going to another page in two ways: the rest of the page is not evaluated on
that frame, and everything still in progress on the page is stopped. On the next frame, the
page's rules are evaluated from the top.

A restart is not entering the page, so the tiles on the page keep their state:
`tile:tile.sensor->on-page-entered` does not return true again, the timer keeps its time, and
the shapers keep their state. `tile:tile.sensor->previous-page` does not change. A timer in a rule
below the restarting rule still starts its time over, because it is not evaluated on the frame of
the restart.

A restart is useful to keep the rules below the restarting rule from being evaluated on a frame,
and to stop what is in progress on the page.

## Which Page Is Active

`tile:tile.sensor->current-page` returns the active page. `tile:tile.sensor->previous-page`
returns the page the brain was on before it last went to another page. To come back to a page
later, store `tile:tile.sensor->current-page` in a text variable before going to another page,
and later go to the page that variable holds.

## Pages and Variables

Variables belong to the whole brain, not to a page. Every page reads and assigns the same
variables, and going to another page or restarting a page does not change them.
`concept:variables` has the details.
