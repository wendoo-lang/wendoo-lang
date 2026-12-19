```brain noframe when
{
  "tileId": "tile.parameter->below",
  "catalog": []
}
```

# Below

Sets the lower threshold of `tile:tile.shaper->threshold`.

---

Place `tile:tile.parameter->below` after `tile:tile.shaper->threshold`, followed by a number.

The number is in the same unit as the input of `tile:tile.shaper->threshold`. It is optional and defaults to the upper threshold minus a tenth of its distance from 0: 54 for an upper threshold of 60, and 0.45 for the default upper threshold of 0.5. `tile:tile.shaper->threshold` becomes false when its input is at or below the lower threshold, and stays false until its input rises to the upper threshold set by `tile:tile.parameter->above`. A lower threshold at or above the upper threshold leaves only the upper one: the output is true exactly when the input is at or above it.

## See Also

`tile:tile.shaper->threshold`
`tile:tile.parameter->above`
