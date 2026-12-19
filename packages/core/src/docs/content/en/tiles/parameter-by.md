```brain noframe when
{
  "tileId": "tile.parameter->by",
  "catalog": []
}
```

# By

Sets the smallest change of a number that makes `tile:tile.shaper->changed` return true.

---

Place `tile:tile.parameter->by` after `tile:tile.shaper->changed`, followed by a number.

The number is in the same unit as the input of `tile:tile.shaper->changed`. It is optional and has no default: without it, any change from the frame before makes `tile:tile.shaper->changed` true. With it, `tile:tile.shaper->changed` is true only when the number has moved at least this amount, up or down, from the value it had the last time `tile:tile.shaper->changed` was true (at first, from the first value it evaluated). With 0 or a negative number, any change counts. It applies only when the input is a number; with any other input, it is ignored.

## See Also

`tile:tile.shaper->changed`
