```brain noframe when
{
  "tileId": "tile.parameter->input-to",
  "catalog": []
}
```

# To

Sets the end of the input range of `tile:tile.shaper->mapped`.

---

Place `tile:tile.parameter->input-to` after `tile:tile.shaper->mapped`, followed by a number. It is the first of the two `to` tiles.

The number is in the same unit as the input of `tile:tile.shaper->mapped`. It is required: every `tile:tile.shaper->mapped` needs it, and it has no default. An input at this number returns the end of the output range, and an input past it returns the end of the output range too. `tile:tile.parameter->as` and the second `to`, `tile:tile.parameter->output-to`, can be placed only after this `to` has its number.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.parameter->from`
`tile:tile.parameter->output-to`
