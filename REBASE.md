# Re-base onto the standalone index.html

Stages 1 to 4 were first built on the `index.html` inside `aye-world-main.zip`. The standalone `index.html` uploaded separately is the newer world (waterfall river bed, corrected Nile centre line, rebuilt Songhai city, more Kush), so it is now the base.

- `index.html` = that upload, byte for byte, plus two changes: the portals chunk (`data-aye-chunk="16p"`) and `WORLD_VER` bumped from `aye-world-15` to `aye-world-16` (the two files shared a version tag but held different worlds).
- New world id: `aye-world-16:2948b3f988e792df`. `server/data/world-manifest.json` and `world-manifest.json` regenerated from it.
- The interior stage moved from (256, -272) to (462, -394): the new Kush buildings stand within a few metres of the old spot.
- The old build is kept as `baseline/zip-version-with-stage2-4.index.html`.
- All 80 tests pass on this world.
