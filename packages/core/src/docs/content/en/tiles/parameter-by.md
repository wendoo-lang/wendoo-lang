```brain noframe when
{
  "tileId": "tile.parameter->by",
  "catalog": []
}
```

# By

Sets how far a number must move before changed is true.

---

Place `tile:tile.parameter->by` after `tile:tile.shaper->changed`, followed by a number. `tile:tile.shaper->changed` is then true only once the number it reads has moved at least that much, up or down, since the last time it was true. If the value is not a number, `tile:tile.parameter->by` has no effect.

## See Also

`tile:tile.shaper->changed`
