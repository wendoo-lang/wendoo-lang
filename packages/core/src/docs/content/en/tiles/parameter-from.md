```brain noframe when
{
  "tileId": "tile.parameter->from",
  "catalog": []
}
```

# From

Sets the start of the input range of `tile:tile.shaper->mapped`.

---

Place `tile:tile.parameter->from` after `tile:tile.shaper->mapped`, followed by a number.

The number is in the same unit as the input of `tile:tile.shaper->mapped`. It is optional and defaults to 0. An input at this number returns the start of the output range, and so does an input past it on the side away from the end of the input range. A start above the end of the input range reverses the output.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.parameter->input-to`
