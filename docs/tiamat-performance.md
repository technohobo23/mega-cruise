# Large ships and fleet rendering

The selected ship uses the complete `ShipRenderer`. `BerthedShipRenderer` uses
the same renderer in exterior mode: actual hull, decks, authored walls and glass,
bridges, stacks, stern features and open-deck aquatic attractions. It omits enclosed
room furnishings, stairs and construction grids. The complete wall/window shell is
retained so inset facades remain intact. Exterior geometry is retained until
dimensions, partitions or outdoor attractions change. Selecting a boat releases
its exterior view and rebinds the
single complete renderer to its saved layout. Sailing hides the berthed boats.
`BridgeLayout` supplies wheelhouse anchors for every class, including the forward
bridges on both liner classes.

`ShipRenderer` retains floors, walls and furnishings by deck and toggles visibility
for cutaways. Hulls include level-dependent architecture, so the three most recently
visited hull views are cached separately. Eviction disposes owned geometry and
unregisters animations. A new deck manager, vessel, footprint, deck count or layout
revision invalidates the structural views.

`DeckManager` owns layout revisions and cached corridor connectivity. Wall, door,
stair and footprint mutations invalidate it. Room IDs, types and cell coordinates
form the corridor query key because callers can edit those independently. Reports
return copies of mutable collections. Empty decks skip room environment calculations.

Static batching copies buffer data into `BufferGeometry`, avoiding expensive
parametric constructor calls during cloning. Yard and hangar additive light decals
are batched as well; their blending does not depend on triangle order.
Water captures skip meshes wholly outside their clipping half-space, rather than
submitting their triangles for the fragment shader to discard. Dynamic instances
and shaders without clipping retain their normal paths. Pool captures also require
a water surface inside the camera frustum. Deck finishes are shared across renderers
and survives ship selection without generating another texture.

Tiamat wake, spray and the ocean hull mask use the stern from `tiamatHullBounds`,
rather than the smaller ships' fixed stern. The wake field's trailing extent is
bounded to retain enough resolution around the propeller sources on large hulls.

## Measured comparison

December 6, 2026: isolated Chromium, 1280x800, RTX 3060, a copied five-ship save
with a 70x12x12 Tiamat and seven rooms. Identical animation-loop instrumentation
measured CPU submission time and aggregated all capture and viewport draw calls.

| Measurement | Original branch | Optimized |
| --- | ---: | ---: |
| Median drydock CPU/frame | 77.8 ms | 21.9 ms |
| Median sailing CPU/frame | 66.4 ms | 13.8 ms |
| Drydock draw calls/frame | 4,789 | 1,669 |
| Sailing draw calls/frame | 1,118 | 925 |
| Deck change CPU time | 1.1-5.1 s | 0.05-0.47 s |
| Cached top-deck revisit | 5.0 s | 0.020 s |

The actual frame interval depends on GPU load, browser and viewport. The copied
save was used for sailing measurements; the live save was verified unchanged.

## Validation

The full 192-test run initially passed 177 tests. Its bridge test was updated for
berthed exteriors and passes in focused checks. Each of the other 14 failures was
reproduced on the unchanged original branch at `a6708d3`: fleet bow migration,
hangar triangle budget, Leviathan width, three structural checks, seven older deck
growth/gangway/stair checks, and the legacy 79-column Tiamat expectation.

Focused checks cover actual exterior geometry matching the selected model, retained
outdoor pools, authored walls and inset windows, omitted enclosed contents, shared teak, buffer disposal and reuse, ship switching,
deck caching and construction invalidation, stern foam, clipped capture draw calls,
and the Tiamat beach/cutaway rendering. Production builds use a separate Next cache
so they do not interrupt the localhost development server.
