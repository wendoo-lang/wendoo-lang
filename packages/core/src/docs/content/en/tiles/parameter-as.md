```brain noframe when
{
  "tileId": "tile.parameter->as",
  "catalog": []
}
```

# As

Sets the start of the output range of `tile:tile.shaper->mapped`.

---

Place `tile:tile.parameter->as` after `tile:tile.shaper->mapped` and its first `to`, `tile:tile.parameter->input-to`, followed by a number.

The number is optional and defaults to 0. It is the output for an input at the start of the input range, and for an input past that start. An output range whose start is above its end reverses the output: `as 9 to 0` returns 9 at the start of the input range and 0 at the end.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.parameter->output-to`
