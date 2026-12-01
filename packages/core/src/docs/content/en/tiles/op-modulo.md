```brain noframe do
{ "tile": "${tileId}" }
```

# Modulo

Gives the remainder left over when the left number is divided by the right number.

---

Use on the DO side to compute a remainder, or on the WHEN side inside a comparison.
`7` modulo `3` is `1`. The remainder takes the sign of the left number, so `-7` modulo `3`
is `-1`. Modulo by zero produces nothing, not a number. `concept:nothing` has the details.

## See Also

`tile:tile.op->div`
`tile:tile.op->mul`
`tile:tile.op->add`
`tile:tile.op->sub`
