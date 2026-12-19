```brain noframe when
{
  "tileId": "tile.parameter->output-to",
  "catalog": []
}
```

# To

Sets the end of the output range of `tile:tile.shaper->mapped`.

---

Place `tile:tile.parameter->output-to` after `tile:tile.shaper->mapped` and its first `to`, `tile:tile.parameter->input-to`, followed by a number. It is the second of the two `to` tiles.

The number is optional and defaults to 1. It is the output for an input at the end of the input range, and for an input past that end. With both `tile:tile.parameter->as` and this `to` left out, the output range is 0 to 1.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.parameter->as`
`tile:tile.parameter->input-to`
