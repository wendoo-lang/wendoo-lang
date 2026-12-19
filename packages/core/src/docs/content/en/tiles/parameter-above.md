```brain noframe when
{
  "tileId": "tile.parameter->above",
  "catalog": []
}
```

# Above

Sets the upper threshold of `tile:tile.shaper->threshold`.

---

Place `tile:tile.parameter->above` after `tile:tile.shaper->threshold`, followed by a number.

The number is in the same unit as the input of `tile:tile.shaper->threshold`. It is optional and defaults to 0.5. `tile:tile.shaper->threshold` becomes true when its input is at or above the upper threshold, and stays true until its input falls to the lower threshold set by `tile:tile.parameter->below`.

## See Also

`tile:tile.shaper->threshold`
`tile:tile.parameter->below`
