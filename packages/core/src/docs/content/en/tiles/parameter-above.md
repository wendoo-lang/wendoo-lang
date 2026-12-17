```brain noframe when
{
  "tileId": "tile.parameter->above",
  "catalog": []
}
```

# Above

Sets the high line of a threshold.

---

Place `tile:tile.parameter->above` after `tile:tile.shaper->threshold`, followed by a number. That number is the high line: the answer turns yes when the number `tile:tile.shaper->threshold` reads is at or above it.

## See Also

`tile:tile.shaper->threshold`
`tile:tile.parameter->below`
