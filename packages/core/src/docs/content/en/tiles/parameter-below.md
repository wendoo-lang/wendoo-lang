```brain noframe when
{
  "tileId": "tile.parameter->below",
  "catalog": []
}
```

# Below

Sets the low line of a threshold.

---

Place `tile:tile.parameter->below` after `tile:tile.shaper->threshold`, followed by a number. That number is the low line: `tile:tile.shaper->threshold` becomes false when the number it reads is at or below it.

## See Also

`tile:tile.shaper->threshold`
`tile:tile.parameter->above`
