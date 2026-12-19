```brain noframe when
{
  "tileId": "tile.parameter->input-to",
  "catalog": []
}
```

# To

Sets where the scale a mapped number comes in on ends.

---

Place `tile:tile.parameter->input-to` after `tile:tile.shaper->mapped`, followed by a number. That number is the end of the scale the number `tile:tile.shaper->mapped` reads comes in on: a number there gives the end of the new scale. Every `tile:tile.shaper->mapped` needs this `to`.

## See Also

`tile:tile.shaper->mapped`
`tile:tile.parameter->from`
`tile:tile.parameter->output-to`
