---
applyTo: "packages/ui/**"
---

<!-- Last reviewed: 2026-03-07 -->
<!-- Sync: rules duplicated in copilot-instructions.md "Shared UI" section -->

# Shared UI Package -- Architecture & Conventions

`packages/ui` is a **source-only** React component library. There is no build step -- consuming
apps resolve the TypeScript source directly via Vite aliases and tsconfig path mappings.

## Key Constraints

- **No path aliases** within this package. Use relative imports only (e.g., `../ui/button`,
  `../lib/utils`). Consuming apps map `@wendoo/ui` to the source directory; internal
  aliases would not resolve through the host app's toolchain.
- **No app-specific types**. Types like `Archetype`, `Actor`, or other sim-specific concepts
  must not appear here. The brain editor is decoupled from app specifics via
  `BrainEditorProvider` context.
- **Motion does not follow the system's reduced-motion setting.** Use no `prefers-reduced-motion`
  query and no `motion-reduce:` or `motion-safe:` variant.
- **All shadcn/ui primitives live here**. Do not duplicate them in app directories.
- Follow the same Biome conventions as the rest of the monorepo (double quotes, semicolons,
  2-space indent, 120-char line width).

## Package Layout

```
src/
  index.ts                  Top-level barrel export
  scroll-into-scroller.ts   Brings an element into view by scrolling one scroller alone, never an ancestor of it; decides how far
  lib/                      Utility functions
    utils.ts                cn() -- Tailwind class merge (clsx + tailwind-merge)
    color.ts                adjustColor(), saturateColor(), HSL helpers
    file-transfer.ts        downloadTextFile() and pickFile() -- browser file save and open
    index.ts                Barrel
  ui/                       shadcn/ui primitives
    button.tsx, card.tsx, context-menu.tsx, dialog.tsx, dropdown-menu.tsx, input.tsx, slider.tsx
    dialog-surface.tsx      The content of a dialog that turns modal and back without being rendered anew
    index.ts                Barrel
  profile-chip/             The app's sign-in control
    ProfileChip.tsx         Button and menu to sign in and out; the host passes the person, choices and actions
    initials.ts             The letters that stand for a person with no picture
  introduction/             What a home screen says of its app
    Introduction.tsx        Headline, text and links, with a picture beside them; the host passes them all
  project-groups/           Projects as cards
    card-frame.tsx          What every card shares, so that all are one size: the grid, the framed picture, the words under it and the covering button
    project-cards.tsx       The card, with a picture, a drawing of the host's or a block of color in its shape, and the grid of cards, with creation and a deletion that asks first
    example-cards.tsx       The grid of an app's examples: picture or drawing, title and description, in the order given
    ProjectGroups.tsx       A home screen's groups: the person's own projects, the app's examples, and projects that open as copies
  wendoo-logo/              The Wendoo logo
    WendooLogo.tsx          The logo as inline SVG, in color on dark or in the text color; its geometry follows branding/logo
  brain-editor/             Brain editor components
    index.ts                Barrel
    types.ts                TileVisual, TileColorDef
    ArmedTargetContext.tsx   Armed tile-picker target (arm/disarm state + matching predicates)
    BrainEditorContext.tsx   BrainEditorConfig interface, BrainEditorProvider, useBrainEditorConfig
    BrainEditorDialog.tsx    Full editor: the dialog, its session, its history and its footer
    BrainEditorHeader.tsx    The editor's header row: the page control with its arrows, the brain's name, undo/redo, the side panel's button, the brain menu
    editor-menus.ts          Which entries the page menu and the brain menu hold, and in what groups
    BrainEditorTopRow.tsx    The host's row above the header, the keyboard in it, and the close button of an editor without a footer
    ZoomMenuRow.tsx          The zoom as a row of the editor's menu, for an editor without a footer
    editor-area.ts           Lays the editor over an element of the page and follows it
    editor-keyboard.ts       Where the keyboard is as the editor sees it, and keeping it from getting lost beside a page in use
    editor-escape.ts         What Escape does to the editor
    editor-zoom.ts           The range of the zoom, the stops the menu steps through, the view a pinch makes, and the style of the zoomed column
    pinch-input.ts           Which touch, wheel and gesture events are a pinch over the rules
    put-away.ts              The attribute on what the editor puts away, for the tile picker or for typing in the side panel
    brain-editing-state.ts   BrainEditingState: the working copy, history, page and scroll place of one brain, Undo All Changes, and content from outside
    live-brain-edits.ts      LiveBrainEdits: keeps the editing state of each brain and decides when its edits reach the project and what runs it
    editor-session.ts        What a host sees of a session: edit reporting, the brain it is handed, whole-brain loads, footer chrome
    discard-guard.ts         Whether closing a modal session would lose user work
    edit-telemetry.ts        createEditTelemetryBatcher(): the history's edits counted into brain.edits bursts
    brain-editor-events.ts   BrainEditorEventProps, the editor's usage-event catalog, and trackBrainEditorEvent
    BrainEditorSidePanel.tsx The side region beside or below the rules or in their place, holding what the host put in it
    SidePanelTitleRow.tsx    The title row of a side panel below the rules, which is the divider between the two
    SidePanelTitleContext.tsx  Where in that row a panel puts its own controls
    split.ts                 The split of the height between the rules and a side panel below them: its ends, a drag, a key, and what gives way when
    side-panel.ts            The side region's id, its lazy content latch, the classes it lays out with, and the keyboard in it
    BrainPageEditor.tsx      Page rules list with depth flattening
    BrainRuleEditor.tsx      WHEN/DO rule row
    association-panels.ts    Which tiles of a side belong together, read from the side's parse, for the panels behind them
    SideTiles.tsx            One side's tiles on a baseline with the panels behind them, for the editor and the docs
    BrainTile.tsx            Individual tile button with marquee overflow, and its badges
    BrainBadge.tsx           A corner badge of a tile or a capsule: a button with its message in a pop-up
    PanelUnderRules.tsx      What a host stands under the rules: its bar, and its content while it is open
    TileFace.tsx             What a tile's face shows and in which colors, and its corner icon and value frame, for a placed tile and the dial
    TileDial.tsx             The dial of tiles: arc, track and grip, and group names (docs/specs/dial-picker.md)
    tile-dial-geometry.ts    The dial's size, where its tiles stand at a turn, and where a turn comes to rest
    BrainTileEditor.tsx      Placed tile: tap arms the edit point, right-click/long-press opens its menu
    TilePicker.tsx           The tile picker docked at the bottom of the rules: its bar, the dial, the search box, its keyboard and announcements
    BarButton.tsx            One round icon button of the tile picker's bar and of the rule bar
    RuleBar.tsx              The rule bar docked in the picker's place while a rule is marked: Delete, the four steps, New rule above where there is room, the menu, Close
    RuleMenu.tsx             The marked rule's menu, opened from the bar or from a rule's number
    RuleNumber.tsx           The round handle at the head of a rule: tap, drag, long press and right-click
    MarkedRuleContext.tsx    Which rule is marked, for the dialog and the page
    marked-rule-steps.ts     The steps a rule can take, and those of one marking gathered into one history entry
    rule-glide.ts            Moved rules gliding to their places, and the dial sliding away
    edit-point.ts            Edit-point positions around a placed tile, the arming each one takes, and what a gap or a placement marks
    rule-arming.ts           Arms the picker on a rule: at an edit point, a gap or a side's end, and again after each placement and each edit made past the picker
    flatten-rules.ts         A page's rules as one list, each with its nesting depth and the number its row shows, and those of them a print shows
    editor-layers.ts         The editor's stacking steps: association panels, rule content, card chrome, tile picker, side panel, dialog chrome
    TileValue.tsx            Renders literal values or variable names
    CreateVariableDialog.tsx   Dialog for naming a new variable
    variable-naming.ts       Which names the create and rename variable dialogs refuse
    CreateLiteralDialog.tsx    Dialog for app-specific custom literal types
    BrainPrintDialog.tsx     Print preview dialog (visual + text modes)
    BrainPrintView.tsx       Visual print layout
    BrainPrintTextView.tsx   Plain-text print layout
    rule-clipboard.ts        Serialize/deserialize rules for clipboard
    tile-clipboard.ts        Serialize/deserialize tiles for clipboard
    tile-badges.ts           Which tiles of a side carry a badge, and what each badge says
    tile-size.ts             The two sizes a tile stands in a rule at, a sensor or an actuator the larger, for the editor, the docs and print
    rule-reveal.ts           Brings a rule asked for into view, and across to the tiles of it that were named
    edit-marks.ts            What an edit placed and removed, read by comparing the brain before and after it
    edit-mark-display.ts     Starts and ends the marks that fade where an edit placed or removed something
    rule-elements.ts         Finds a rule's card, a tile's box and the place of a gap among the page's elements
    tile-offering.ts         Whether the oracle offers a tile at a side's end or at a position
    tile-offering-model.ts   The tiles offered at a position: grouping, matching, ranking, suggestion order, and what typed text offers
    typed-tile-text.ts       What text typed in the picker's search reads as: a number, a text value, a variable or a word
    picker-keys.ts           The picker's keyboard: what a key does
    hooks/
      useKeyboardUse.ts        Whether the last input was a key, for the keyboard ring
      useTileSelection.ts      Tile selection flow + factory tile handoff
      useShownSidePanel.ts     Whether the side panel is in sight, where it and the rules cannot both be
      useTypingPlace.ts        Whether an on-screen keyboard is up for the side panel or for the rest of the editor
      useEditorShape.ts        How the window holds the editor, and where the side panel stands
      useTileOffering.ts       Oracle query, offering, search and placement for the picker
```

The editing command classes and `BrainCommandHistory` (undo/redo) live in
`packages/core/src/brain/model/commands/` and are imported from
`@wendoo/core/brain/model`; this package re-exports them from its
barrel for consuming apps.

## BrainEditorContext

The `BrainEditorProvider` context decouples the brain editor from app-specific concerns.
Host apps supply a `BrainEditorConfig` object with:

| Field                        | Type                          | Purpose                                                 |
| ---------------------------- | ----------------------------- | ------------------------------------------------------- |
| `dataTypeIcons`              | `ReadonlyMap<string, string>` | Type ID -> icon URL                                     |
| `dataTypeNames`              | `ReadonlyMap<string, string>` | Type ID -> display name                                 |
| `isAppVariableFactoryTileId` | `(id: string) => boolean`     | Identifies app-specific variable factory tiles          |
| `customLiteralTypes`         | `CustomLiteralType[]`         | Optional app-defined literal tile types (e.g., Vector2) |
| `onTileDocs` | `(tileDef: IBrainTileDef) => void` | Optional callback opening a tile's documentation (docs integration) |
| `docsIntegration` | `{ isOpen, toggle, close, reportMode? }` | Optional docs sidebar controls, for Documentation in the editor's `...` menu |
| `isBrokenTile` | `(tile) => boolean` | Whether the code of a user's tile fails to compile, which gives the tile an error badge |
| `brokenTileAction` | `BadgeAction`: `{ label, run }` | What a press on that badge does in place of showing its message, such as opening the host's list of errors. The tile picker closes first |
| `sidePanel` | `EditorSidePanel`: `{ isOpen, isOpenByDefault?, setOpen, content \| outsideId, onContentShown?, label?, icon?, news?, buttonRef? }` | Optional panel that belongs to the brain, with one button in the header. With `content` it is a side region laid out beside or below the rules, or in their place. With `outsideId`, the id of the element the host stands it in, the editor has the button alone; `label` is what the host calls the region, which its toggle takes its accessible name from; `setOpen` is told whether the press was made by touch, and `onContentShown` whether the `content` is in sight |
| `telemetry` | `TelemetryProvider` | Optional sink for the editor's usage events (see Usage Events below); absent, the editor reports none |

### CustomLiteralType

Each entry defines a literal type the host supports: it formats values for
tiles, may draw them in a placed literal's value box, and -- when it carries the
four DIALOG MEMBERS (`isValid`, `parseValue`, `toInputState`,
`renderInputFields`) -- supports `CreateLiteralDialog` naming the value of a
new tile and of one being edited in place. An entry carrying none of them is
DISPLAY-ONLY: `isDialogLiteralType` says which an entry is, and
`dialogLiteralType` finds a type's dialog-capable entry, which every dialog
path reads, so a display-only type is never offered a value dialog:

| Field               | Type                                                                                  | Purpose                                                    |
| ------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `typeId`            | `string`                                                                              | The brain type system type ID                              |
| `description`       | `string`                                                                              | Description shown in the dialog                            |
| `nameBase`          | `string`                                                                              | Optional. The word this type's default names are numbered from ("image" -> "image 1"); falls back to the `dataTypeNames` entry, then to a generic word |
| `isValid`           | `(state: Record<string, string>) => boolean`                                          | Optional dialog member. Whether the current input state can be submitted |
| `parseValue`        | `(state: Record<string, string>) => unknown`                                          | Optional dialog member. The runtime value the input state names |
| `toInputState`      | `(value: unknown) => Record<string, string>`                                          | Optional dialog member. The input state an existing value opens seeded with |
| `renderInputFields` | `(state, onChange: (key, value) => void, onSubmit: () => void) => ReactNode`          | Optional dialog member. The input fields for this literal type |
| `formatValue`       | `(value: unknown) => string`                                                          | How the value reads in a tile                              |
| `renderValue`       | `(value: unknown) => ReactNode`                                                       | Optional. What a placed literal's value box draws instead of the `formatValue` text; `undefined`, as omitting it does, draws that text |

A placed literal offers value entries in its tile menu when a
`customLiteralTypes` entry carrying the dialog members matches its value type
AND the edit-time tile catalog holds a literal factory producing that type. `literalValueEditor` resolves that
pair and reads one more thing from the brain's own catalog: `editable`, true
only for a literal that catalog holds. The model behind the entries is
`brain-editor/tile-menu-model.ts`, and it offers two:

- **Edit Value...**, on an `editable` literal alone. `editLiteralValue` puts the
  submitted value and name on the literal: one carrying a `uniqueId` is edited
  in place through `EditLiteralCommand`, so the catalog entry and EVERY
  placement move together under one tile id and undo restores value and name
  everywhere; one whose id follows its content is replaced by a freshly minted
  literal, leaving other placements as they stand.
- **Duplicate...**, on both populations. `duplicateLiteralValue` always mints
  through the factory and replaces the placement, so a literal an environment
  catalog provides is forked rather than changed.

Every literal of a dialog-capable `customLiteralTypes` type also takes a NAME,
which the dialog stands its own field for (`literalTypeTakesName` decides, and
the built-in text and number forms and a display-only type take none). That field is REQUIRED: `literalNameAccepted`
refuses a name of nothing but whitespace, and the dialog takes no submission
while it does. What the field holds is trimmed on the way out --
`submittedLiteralName` drops the surrounding whitespace, so " rock " names
"rock" -- and a name that trims to nothing is unreachable, since the accept gate
above already refuses it. Hosts opening the dialog seed the field: an edit with the literal's current
word, and both a creation and a duplicate with `unusedNumberedName`
(`brain-editor/literal-naming.ts`) -- over the type's base word for a creation,
over the forked literal's own word for a duplicate. That one function is the
whole naming rule, and it is flat the way a filesystem is: it stems its word by
dropping a single trailing run of digits ("image 1" -> "image", "rock v2"
unchanged), then appends the smallest free number, counting from 2 where the
bare stem is itself taken and from 1 where it is not. So a creation is offered
"image 1", a fork of "rock" is offered "rock 2", and a fork of "image 1" is
offered "image 2" -- never "image 1 2", and a freed number is reused rather than
counted past. `takenLiteralNames` scans the environment catalogs AND the brain's
own, since a default name has to be free of both; `takenLiteralNamesAround`
takes those two apart -- the host config's `tileCatalogs` and the brain's own
catalog -- and is what every host calls, so no surface can scan one and forget
the other. Duplicate names are legal -- the defaults only steer toward unique
ones.

The dialog's description is the type's own prose for a custom-typed literal, and
it renders VISUALLY HIDDEN there (`sr-only`), reaching the screen reader alone;
the built-in text and number forms still show theirs.

The name travels as the third argument of the dialog's `onSubmit` into
`manufactureLiteralTile`, which sets it on the literal it resolves to -- so a
factory ignoring the `displayName` manufacture option still yields a named
literal, and a name submitted for content the catalog already holds renames that
literal in place. Two facts bind anything touching this:

- **The name never takes part in the tile id.** `mkLiteralTileId` reads the
  value type, the value label and the display format alone, so renaming keeps a
  literal's identity and two literals may share one name.
- **The name is the literal's `displayName`, which the `displayName` option
  and `setDisplayName` write into its `metadata.label`.** Core's `tileLabel`
  reads that label, which is the name the parser's messages and the assistant
  use, and `resolveTileVisualFrom` reads it, which is the name the picker's
  tiles, the tile captions and the assistant transcript's chips show.

`renderValue` is resolved by the literal's value type alone, so a literal the
environment catalog provides and one a document catalog holds draw the same.
`TileValue` consults it for the value box of a placed tile, of a tile on the
picker's dial and of a printed one, and `DocsTileChip` of `packages/docs` for that
of a tile illustrated on a docs page; the assistant transcript's chips carry a
tile's label rather than its value box.
`customLiteralValueNode` (exported from `TileValue.tsx`) is the shared reading
of it. **Every value tile frames the same, at the same minimums:** the white
frame -- the element marked `kTileValueFrameAttribute`, a `border-[3px]` white
box -- is drawn around whatever the value box carries, text and node alike, with
no opt-out, and the value box (`min-h-16`) and the label line (`flex-1`) are
sized identically whichever it carries. That equality is what puts the label
lines of the value tiles on one rule at one height, so nothing may make either
minimum conditional on what the box draws. `literal-value-render.spec.tsx`
pins it by comparing the two elements' classes across a text tile and a
node-drawing tile.

`tileFace` calls `customLiteralValueNode` for one decision about the same
tile, and one only:

- **A node is drawn on the panel token.** The frame's interior is the tile's own
  lighter fill behind text and `var(--color-panel)` behind a node, so a drawing
  floats on the app's plate color with the frame's own padding standing as
  margin around it, rather than on a bright tile tint. The white border and the
  inset ring are the same either way.

The geometry a node is drawn into follows from those minimums. The tile height
is fixed at `h-24`, which leaves 74px of content; the value box takes its 64px
minimum and the label line the 20px below it, overflowing into the tile's own
bottom padding exactly as a text tile does. The frame takes 14px of the box's
height and 22px of its width in border and padding, and across the tile's own
minimum width (`min-w-24`) the value box is 52px wide. So a node has 50px of
height, beyond which the value box clips it rather than let it push the label
out, and 30px of width before the tile widens toward `max-w-72` to carry it.

### What a tile's visual turns on

`TileVisual` (`brain-editor/types.ts`) carries two flags the host's `resolveTileVisual` sets for a tile:

- `drawsArt`: a value tile draws its own icon at the size of any tile's art, with its value type's icon in the
  corner, in place of the framed value. The editor, the dial, print and `DocsRule` of `packages/docs` all ask
  `tileFaceKind` (`tile-visual-utils.ts`), so a new surface that draws tiles asks it too.
- `waitsOnlyOnRequest`: an asynchronous action whose rule goes on at once unless a tile of the call says to
  wait. A placed tile of it carries no clock badge.

### The tile picker

The picker stands for as long as a position is armed, and at no other time.
Never gate it on whether the position offers a tile
(`TileOfferingState.positionOffersTile`): its bar acts on the marked tile
either way, and where nothing is offered the dial shows one line saying so
(`data-picker-empty`).

On a side that holds tiles every target carries the marked tile's index
(`anchorTileIndex`), and only an empty side's target carries none. Build targets
with `armRuleSide`, `armRuleGap` or `armRuleSideEnd` in
`brain-editor/rule-arming.ts`, which keep that so and arm the picker again after
each placement, and read the marked tile with `markedTile` in
`brain-editor/ArmedTargetContext.tsx`. A control of the bar that has nothing to
act on is disabled, never left out.

The picker stays open while the keyboard is elsewhere, so a rule can change under
it. An edit that is not the picker's own needs nothing from its author:
`followRuleEdits` arms the picker anew. Anything that scrolls the rules holds
clear of the picker by the scroller's `scroll-padding-bottom`, which
`src/scroll-into-scroller.ts` reads and the browser's own scrolling obeys.

A menu or a dialog a control of the rules opens carries `kEditorPopupAttribute`
(`brain-editor/rule-elements.ts`), which is how a press or a key in it is known not
to be meant for the marked rule.

The marked tile's menu offers Duplicate through `duplicateMarked`: at Replace
always, and at Before and After only where the position takes a literal of that
value type as it stands. It hands the type's factory and a `LiteralCreationSeed`
to the target's `onTileSelected`, so nothing is minted, placed or recorded until
the create dialog is submitted. A new-rule entry is defined once, in
`kNewRuleEntries` (`brain-editor/page-grid-model.ts`), for this menu and the
rule's.

In a low editor the header, the row above it and the footer are not laid out while the picker is open,
nor the picker's bar while it searches (`put-away.ts`). Measure what is there rather
than assume a height for them. `ui.css` sets `kLowEditorVar` on the rules' region while the editor
is low; read that where code has to know it.

The picker's keys, search and announcements are described in
`docs/devs/dial-picker.md`.

### How selection looks

Three signs, each with one meaning (`docs/specs/dial-picker.md`, "How selection
looks"): a lighter ground for what holds the selection, one white line at the exact
spot, and the accent ring where the keyboard is. Give a new control in the
rules no selected look of its own: a focused button inside `.brain-page-frame` gets
the ring, and `data-lit` (`kLitAttribute`) keeps it off what is lit.

### The rule bar

While a rule is marked the rule bar stands in the picker's dock. An edit of a whole
rule goes through `operateRule` or `moveRule` of `PageGridContext.tsx`, whichever
control or key asks for it, so that what is marked afterwards is settled in one
place. Run a step of the marked rule through `MarkedRuleSteps`, never through a
batch: while a batch is open Undo does nothing and the entry is not counted. A
control that is to do nothing while it may hold the keyboard takes `aria-disabled`,
not `disabled`. See `docs/devs/dial-picker.md`, "The Rule Bar".

## Color Token Contract

`src/ui.css` is the home of the shared token contract. Components reference token
NAMES only and never a palette literal for a role the contract covers; each app
supplies the VALUES in its own `globals.css`, which is imported after `ui.css` so
the app values win. The `--color-brain-*` group covers the editor: the page
canvas and the rule cards, which are GRADIENT PAIRS and have no flat token --
`desk-from` / `desk-to` / `desk-glow` and `rule-from` / `rule-to`, applied as a
`linear-gradient` in a style prop, so `bg-brain-desk` and `bg-brain-rule` do not
exist and resolve to nothing; `desk-shade` (the shade cast onto the desk: the
desk's inner-edge vignette and the shadows of the tile picker's bar and dial);
`rule-lit-*` / `rule-half-lit-*` (the ground of the rule holding the selection,
and of the rules nested under a marked one); `tile-border` and `armed` (the white
line at the exact spot of the selection), `association-when` / `association-do` (the panels
behind the tiles of a side that belong together, alpha included: every panel
takes the same fill, so one inside another reads stronger), `edit-mark` (what fades for a moment where a tile
was placed, or a tile or a rule removed), `accent` / `on-accent`, `ink` and `recess`,
`inline-ink` (the label an inline chip carries in documentation prose),
`amber` / `amber-ink`, `warn` / `warn-edge` / `warn-ink` (the badge of a
problem the brain still builds with), `timed` / `timed-ink` (the badge on an
action that may take time; the ink draws both the chip's edge and its glyph),
`capsule` / `capsule-edge` / `capsule-ink` with their `-otherwise` and `-then`
triples (the trigger-mode switch at its two marked modes), and `pill` /
`pill-hover` / `pill-edge` / `pill-ink`.

Shadows a theme retunes are tokens of the same contract, in two shapes:

- `--color-brain-desk-shade` is a color, composed into each surface's
  `box-shadow` in its style prop, geometry fixed at the use site. It carries
  its alpha: the shade's strength is what a theme sets, and no surface steps
  it, so the alpha-step rule below does not apply to it.
- `--shadow-brain-rule` is a whole `box-shadow` value, so a theme sets the
  rule card's geometry along with its color. The editor's rule card and the
  docs illustration of one both wear it. Read it as
  `shadow-(--shadow-brain-rule)`, never `shadow-brain-rule`: Tailwind bakes a
  `--shadow-*` theme value into its utility at build time, so that utility
  keeps the default under any override.

Neither is registered with `@property`. Themes set them on the document root,
and a registered `inherits: false` property would not reach the surfaces
below it.

Roles the whole design system already names are taken from it, not re-minted
under `--color-brain-*`: the editor's removal control and its badge for a
problem that stops the brain from building read in `--color-destructive` /
`--color-destructive-foreground`. A diagnostic's badge is an error or a warning
by the severity `diagnosticSeverity` gives its code (`diagBadgeKind` in
`brain-editor/tile-badges.ts`); a tile whose own definition fails to compile
carries an error badge. A tile's badge and the trigger-mode switch's badge take
their look from one choice, `problemBadgeClasses` in `brain-editor/BrainBadge.tsx`.

A badge is a button beside its tile, never inside it. Its message shows in one pop-up, while the mouse
rests on it or after a press, and the messages are written in `tile-badges.ts` for someone new to brains:
give each code that takes a badge a sentence there that is true on the tile the badge lands on. A badge is
no cell of the page grid. It follows its tile in the document and has a tab stop while the selection rests
on that tile, so Tab reaches it from there.

Rules a theme must hold to:

- Amber is semantic and is never used as an accent. Its two meanings are
  separately named: `amber` marks text naming no tile that fits, `warn` badges
  a problem the brain still builds with. Retuning one must not move the other.
- The accent and the two side hues a tile is filled in must stay mutually
  distinguishable.

Alpha steps stay on the utility (`text-brain-ink/70`), not in the token, so a
theme supplies one ink and the hierarchy of steps follows.

Side hues do NOT come through CSS: they arrive per tile as `TileVisual.colorDef`
from `BrainEditorConfig`.

Tile chrome derived from a tile's own hue lives in
`brain-editor/tile-visual-utils.ts` (`kDefaultTileHue`, `tileEdgeColor`,
`tileBorderColor`); `packages/docs` imports it so a documentation illustration
and a placed tile cannot drift. Custom properties inherit, so `packages/docs`
also picks up whichever host app renders it, with no threading and no config.

## Surface Insets -- the seam in `src/ui/surface-insets.ts`

A surface covering part of the viewport publishes its footprint through
`publishInset(property, value)`; an element that lays itself out around it
carries the footprint by calling `attachInsetSurface(element)` and reading the
property from its own CSS with `var()`. `withdrawInset(property)` stops
publishing and clears the property from every attached surface.

`DialogContent` (`src/ui/dialog.tsx`) and `DialogSurface`
(`src/ui/dialog-surface.tsx`), which the brain editor stands on, are the attached
surfaces: `useInsetSurfaceRef` attaches the portaled content element and passes the
node on to whatever ref the caller forwarded.

**Never publish an inset on `document.documentElement`, or on any other
ancestor of a large subtree.** Custom properties are inherited by default, so a
write on a shared ancestor invalidates style recalculation for every element
below it. Measured with the brain editor open on a 57-rule brain (10,673
elements under the dialog): a write on the root costs ~336ms, the same write on
the dialog itself ~20ms. The drag of the docs panel's resize separator
republishes per pointer event, which is what made that panel unusable on a
low-end Chromebook.

Two things make the scoped scheme correct:

- **Each property is registered `inherits: false` in `src/ui.css`.** That is
  what bounds the write: a non-inherited custom property cannot reach a
  descendant's computed style, so the recalculation stops at the surface
  element. Removing `inherits: false` silently restores the old cost.
  `surface-insets.spec.ts` pins the registration.
- **Attaching replays what is published.** A dialog opened while the docs panel
  is already open takes the current footprint at mount.

Registering a property also declares the `initial-value` every consumer falls
back to while nothing is published, which is the geometry an app with no docs
package installed lays out at.

### `--docs-panel-inset`

`DocsSidebar` in `packages/docs` publishes the share of the viewport width its
open desktop panel covers, as a CSS percentage. It publishes `0%` whenever the
panel covers nothing a desktop layout has to avoid -- closed, unmounted, or in
its mobile full-screen shape.

`DialogContent`'s `left` and `max-width` subtract it, so a dialog centres
itself in the width the panel leaves free. `BrainEditorDialog` repeats the same
subtraction in its own classes, because it replaces both properties. In an area of
the page it takes off only what the panel covers of the area (`useAreaPlace` in
`brain-editor/editor-area.ts`).

- Read it with a `0%` fallback (`var(--docs-panel-inset,0%)`), matching the
  registered initial value.
- Keep it a percentage. The panel's own width is viewport-relative, so a
  window resize reflows both sides with no listener; a pixel value would go
  stale.
- The panel republishes on every pointer move of its resize separator,
  alongside the inline width it writes on its own `aside`, so consumers track a
  live drag with no React render per frame. Anything reading it must therefore
  work from CSS, not from a React render.
- Nothing in the type system checks this. A change on either side has to be
  matched by hand; `language-docs.instructions.md` carries the publisher's half.

### `--keyboard-inset` and `--viewport-pan`

`src/ui/keyboard-inset.ts` publishes, through the same seam, the two edges of what
is in sight, both in CSS pixels:

- `--keyboard-inset`: the height of the layout viewport's bottom edge that the
  soft keyboard covers.
- `--viewport-pan`: the height at its top that the browser has panned out of sight
  to show a field above the keyboard, as Safari does on an iPhone.

Both read `0px` whenever the whole layout viewport is reachable. What they leave of
the layout viewport is the visual viewport's height.

`DialogContent` (`src/ui/dialog.tsx`) consumes both. Its `top` subtracts half the
inset and adds half the pan, so a dialog centres itself in the height in sight.
Every dialog that replaces `top` has to repeat that, or start at the pan where it
fills the screen, and every one that sets or limits its height has to give up both.
Four do: `BrainEditorDialog`, `ExtensionBrowserDialog`, `ProvidersDialog` in
`packages/assistant-panel` and `SettingsDialog` in `apps/ecosim`.

Rules for this contract:

- Read each with a `0px` fallback (`var(--keyboard-inset,0px)`), matching the
  registered initial value. Both are withdrawn whenever no dialog is open, and
  never published in an environment with no `visualViewport`.
- Keep it a length, not a percentage. Keyboard height has no relation to
  viewport height, and the publisher re-writes the property on every visual
  viewport `resize` and `scroll`, so nothing goes stale.
- **Derive it from occlusion, never from `visualViewport.height` alone.** The
  visual viewport also moves under pinch-zoom and under browser chrome
  collapsing on scroll; a height-only reading drifts on both and the dialog
  looks broken while nothing is wrong. `keyboardInsetPx` computes
  `innerHeight - (visualViewport.height * visualViewport.scale +
  visualViewport.offsetTop)`, clamped at zero: the scale factor puts the visual
  height back into layout pixels so a pinch-zoom reads `0`, and the offset
  cancels a viewport that has merely been scrolled. `keyboard-inset.spec.ts`
  pins those cases.
- There is no threshold. Measured on desktop Chrome, `innerHeight` and
  `visualViewport.height` agree exactly, so the property reads `0px` and
  desktop geometry is untouched. Add one only against a measured non-zero
  resting delta.
- The publisher is subscription-counted and lives inside the portaled dialog
  content, which mounts only while a dialog is open. Nested dialogs each hold a
  subscription; the last release detaches the listeners and removes the
  property. Anything else that needs the inset takes its own subscription
  rather than assuming a dialog is up.
- Nothing in the type system checks this. A change on either side has to be
  matched by hand.
- The pan is never more than the height the keyboard hides, which `viewportPanPx`
  clamps it to. A pan within a pinch-zoom alone therefore reads `0`, and so does an
  offset a browser still reports after the keyboard has gone.

## The Editor's Shapes

`useEditorShape` (`brain-editor/hooks/useEditorShape.ts`) is the one place that
decides how the brain editor stands. Nothing it reads depends on its answer, so a
shape cannot undo the condition it was chosen for: it reads the window, never the
soft keyboard. Where a host gives the editor an `area`, that element takes the
window's place in all of this, with the same limits.

- THE WINDOW. In a `roomy` window the editor is a dialog with a margin. In a
  `narrow` one (below `sm`) and a `low` one (less than 560 px high) it fills all that
  is in sight, less the documentation panel; a low one drops the border and most of
  the padding.
  The rows around the rules are tight in both (`isTight`): 40 px high, with controls
  of 40 px under a coarse pointer too, where a `roomy` window gives them 44. The
  header's buttons keep to 40 px of width in any editor narrower than 30rem.
- THE SIDE PANEL. An open one stands `beside` the rules from a window 1024 px wide
  on; `below` them, in the split, in a narrower one at least 600 px high, a dialog on a
  phone held upright included; and `in-rules-place` in every other.

`useShownSidePanel` settles which of the two is in sight where only one can be. A panel
the host has open by default alone gives way to the rules until the person asks for it.
As a window loses the room for both, the one the keyboard is in stays, and the rules
where it is in neither. The host is told of none of this, only of what the person
presses, through `setOpen`.

THE SPLIT, a side panel `below` the rules (`docs/specs/live-brain-editor.md`, "The split"):

- `split.ts` holds its rules as pure functions: `splitStand` says whether the panel stands in the
  `split`, as its `title` row alone, or as the `panel` that has the rules' place too. Decide what
  gives way there and nowhere else. Its title row is also away while the picker searches, by
  `ui.css`.
- `SidePanelTitleRow` is the divider. It shows the host's `label`, `icon` and `news` mark, and a
  close button. A drag writes `--side-panel-share` on the box of the two and renders nothing until
  it ends or something gives way, since a render of the editor is too slow to follow a finger.
- The height is CSS alone (`kPanelHeight`), so it fits any box in the same frame. The share is the
  editor's own, or the host's by `panelShare`.
- A panel puts its controls in the row by a portal into the element of `SidePanelTitleContext`, and then stands no
  heading of its own. The panel of `packages/assistant-panel` does. A panel that does not has two.
- The rules out of sight behind the panel keep the height they come back with, so a reveal
  scrolls them to where they will stand.

While the side panel stands in the rules' place:

- The rules stay laid out under it (`kRulesAwayAttribute`), so they keep page, zoom
  and scroll position, and a reveal still scrolls them. `visibility: hidden` takes
  them out of the reach of Tab, of a screen reader and of `focus()`.
- Going out of sight closes the tile picker and lets a marked rule go, keeping its
  steps, so nothing of the rules listens for keys.
- The panel's button in the header is the way back, in glyph and in name. So are a
  page chosen, added or removed in the header, and a place revealed for the
  person. A reveal of an assistant's edit leaves the panel where it is.
- In a low editor the header, the row above it and the footer are put away while a
  text field of the panel holds the keyboard, and in the split at any height while an on-screen
  keyboard is up for it. The panel may put away parts of its own then, marked with
  the same attribute. While anything is away, a press elsewhere in the panel takes the
  keyboard from the field only as it ends, so that the header coming back does not move what is
  being pressed.
- The dialog settles the keyboard as the rules go and come back, never leaving it on
  what is out of sight.

The header is one row in every shape (`docs/specs/live-brain-editor.md`, "The
header"). A container query on the editor's width (`@min-[30rem]/brain-editor`) alone
decides whether its arrows stand and whether the page control fills the row, and one
at 44rem whether the brain's name stands in the middle. That name is there for a host
without `givenBrainName`, and Rename is in the brain menu at every width. A host
can leave out the brain's name and the footer, and add a row above the header; see
"What a host changes around the rules".

An entry of the header's two menus has its key and its group in `editor-menus.ts`.
What it does stands in `menuActions` of `BrainEditorDialog.tsx`, or in
`BrainEditorHeader.tsx` for what the header does itself. A command on a page goes in
the page menu, and one on the brain in the brain menu.

Undo and redo are the brain's wherever in the editor they are pressed, except in a
text field, which keeps them (`keepsHistoryKeys` in `history-shortcut.ts`).

A name is edited in a field in the header. Enter and leaving the field save, and Escape
takes the edit back. The menu gives the keyboard straight to the field, in the same
press, since a phone shows its keyboard for nothing later; afterwards the keyboard
goes to the button the field was opened from unless something else took it.

While the tile picker is open in a low editor the header, the row above it and the
footer are put away. See `docs/specs/dial-picker.md`, "Low spaces".

## The Editor's Host Contract

`BrainEditorDialog` takes one of two prop shapes, discriminated by `continuous`:

- **Modal** -- `BrainEditorDialogProps`, `continuous` absent or false. The footer
  stands Cancel and OK. OK hands `onSubmit` the edited brain; Cancel, and Escape
  once nothing else in the editor claims it, close through the discard
  confirmation while the session holds user work.
- **Continuous** -- `ContinuousBrainEditorDialogProps`, `continuous: true`. The
  footer stands a single close control, Escape closes without confirming, and
  there is no `onSubmit`: the host already holds every edit, through `onChange` or
  the editing state.

`brainEditorChrome` (`brain-editor/editor-session.ts`) is the one reading of
that choice: the footer's controls in order, where the close button and the zoom
stand, and whether a close confirms a discard. The dialog renders its rows from it.

`onChange` is optional in a modal session and required in a continuous one,
unless the host gives an `editingState` and listens on that.
`watchBrainEdits` feeds it from the command history, never from `BrainDef`
model events, which fire mid-drag:

- **Person and Tool origins report; the Editor origin never does.** The starting
  rule given to an empty brain and content a host brings in from outside reach
  no host.
- **The unit is the command or the batch.** Each command, undo and redo reports once.
  Names commit on blur or Enter and drags record at drop, so no keystroke or
  pointer move reports on its own. A batch reports once as it closes, ended or
  aborted, and the commands it gathers report nothing -- an assistant proposal
  replays through one. A step of the marked rule reports as it is taken, though
  the steps share an entry.
- **`snapshot()` is lazy.** It reads the working copy when called, not when the
  edit was reported, so a host debouncing the stream reads the latest state.

**A host is always handed a detached copy.** `detachedBrainSnapshot` takes a
working copy carrying the brain's id and purges tiles no page places from THE
COPY; OK and `snapshot()` both go through it. Never purge the working copy in
place: tile commands never re-add a tile to the brain's own catalog, so undoing
a tile's removal after an in-place purge leaves a placement whose tile the
catalog no longer holds.

**Every edit is a step on the history, a whole-brain load included.** Load
from File goes through `replaceBrainContent`, which
carries the loaded brain's persisted references over and runs a
`ReplaceBrainCommand`, as Paste Brain does. The working copy keeps its id
across a load, and a load undoes like any edit. The page shown stays where the
new content holds a page of its id, and is the first otherwise. In a modal
session the undo floor is the opening state: the history begins as the editor
opens and standing the working copy up is not a command, so undoing back to it
reads clean again -- `hasDiscardableEdits` compares the undo depth with the depth
the editor opened at, and nothing else.

### What a host changes around the rules

Optional props, each on its own. Without them the editor stands as described above.

| Prop | Session | What it does |
| --- | --- | --- |
| `topRow: ReactNode` | any | Stands the host's content in a row above the header, across the whole dialog |
| `hideFooter: boolean` | continuous | Leaves the footer out. The zoom goes to the top of the menu, and the close button to the end of the top row, or of the header where there is no top row |
| `neverCloses: boolean` | continuous | In an `area`, leaves the person no way to close the editor: no row has a close button, and Escape does all else it does and is then the page's. A dialog closes all the same |
| `givenBrainName: string` | any | The brain's own name is neither shown nor renamed. A saved file, a print and the dialog's accessible name take this one. The brain keeps its name, in the saved file's content too |
| `brainExports: readonly BrainExport[]` (`{ label, run }`) | any | Lists what the host can export the brain as, as the last group of the brain menu |
| `area: HTMLElement \| null` | any | Stands the editor over that element in place of a dialog; see "In an area of the page" |
| `isSeeThrough: boolean` | any | In an `area`, lets what it holds show between the rules and faintly through them |
| `surfaceOver: SurfaceOverEditor` (`{ isModal, rightInset?, onClose }`) | any | In an `area`, says that something of the host's stands over the editor. Escape calls `onClose` ahead of closing the editor. With `isModal` the editor is inert, its tile picker closes and a marked rule is let go. With `rightInset`, a CSS length, the editor ends that far from the right edge of the window, or at the documentation where that reaches further |
| `zoom: KeptZoom` (`{ value, onChange }`) | any | Has the host keep the zoom: `value` is the one the editor opens at and shows, whichever brain it shows |
| `panelShare: KeptPanelShare` (`{ value, onChange }`) | any | Has the host keep the share of the height a side panel below the rules has. Start it at `kOpeningPanelShare` |
| `panelUnderRules: PanelUnderRules` (`{ title, content, isOpen, setOpen }`) | any | Stands a panel of the host's under the rules. Its bar, 44 px high, is there for as long as this is given; the open content takes its height from the lower end of the rules, which stay where they are at any scroll place. It is shut while the tile picker is open, and a press on the bar then closes the picker. The content keeps its state meanwhile, and scrolls for itself |
| `onTilePicker: (picker \| undefined) => void` | any | Tells of the tile picker as it opens, with a `close` for the host, and with undefined as it closes, both before the browser paints. For a host that gives the editor's `area` more room meanwhile |
| `onEditedBrain: (editedBrain \| undefined) => void` | any | Hands out what `EditedBrainProvider` takes, for a panel of the host's outside the editor |
| `leavesKeyboard: boolean` | any | In an `area`, leaves the keyboard as the editor opens with what holds it in the page |
| `returnFocusTo: () => HTMLElement \| null \| undefined` | any | Asked once the editor has closed for the element that takes the keyboard |

There is always exactly one close control, but for `neverCloses`: with a footer it is the
footer's, and the top row then has none.

The editor gives the top row its ground (`bg-background`), its height (48 px, or 40 px
where the rows are tight) and its close button. The host draws what is in it. Tabs that
are to look like one piece with the header:

- a list `flex h-full items-end`, so that each tab reaches the bottom of the row;
- each tab a button as high as the row, the whole of it a target, with the drawn tab
  inside it a little lower (`h-[calc(100%-0.375rem)] rounded-t-xl`), clear of the accent
  line at the dialog's top edge;
- the chosen tab on `bg-card` in `text-card-foreground`, the header's own ground, and the
  others without a ground in `text-muted-foreground`;
- `aria-controls` naming the rules' region (`kBrainRulesRegionId`);
- `min-w-0` on the tabs and `truncate` on their names, since a phone leaves about 340 px.

The row stands before the header in the order of Tab and inside the dialog's focus
trap. While the keyboard is in it (`keyboardIsInTopRow`), showing another editing state
leaves it there, so that arrow keys can go on along the tabs. From anywhere else the
page shown takes the keyboard. In a low space the row is put away with the header.

### In an area of the page

```tsx
const [area, setArea] = useState<HTMLElement | null>(null);
const [zoom, setZoom] = useState(0.7);
const [editedBrain, setEditedBrain] = useState<EditedBrain>();

<div ref={setArea}><div inert={isOpen && hasRoom}>{/* what the editor covers */}</div></div>
<EditedBrainProvider value={editedBrain}>{/* the assistant's panel */}</EditedBrainProvider>
<BrainEditorDialog
  area={hasRoom ? area : null}
  isSeeThrough
  zoom={{ value: zoom, onChange: setZoom }}
  onEditedBrain={setEditedBrain}
  returnFocusTo={() => openButtonRef.current}
  ...
/>
```

- **The host makes what the editor covers `inert`.** The editor takes every press over
  its area, but does nothing about Tab or a screen reader in what lies under it.
- It is drawn at `z-40` in the document (`kAreaLayer`), below every dialog, menu and
  popover (`z-50`) and the documentation (`z-60`). What the host stands over it goes between, and
  is told by `surfaceOver`. The host moves the keyboard into it and back.
- It is a named dialog that is not modal. The page around it stays in use, Tab goes on
  into it, and neither a press nor the keyboard there closes the editor.
- With the keyboard in that page Escape is the page's, but for an open documentation
  panel, which it closes (`decideEditorEscape`), and while a `surfaceOver` stands. Undo and redo are the brain's from
  there too, except in a text field.
- A page shown anew leaves the keyboard where it is in the page. A tap there lets a
  marked rule go, and leaves the tile picker open.
- It follows the area as its size, the window or a scroller around it changes, and as a
  soft keyboard comes, goes or pans the page, not one moved by a transform or an animation alone.
- Taking `area` away turns the editor into the modal dialog, and giving it back turns it
  again, with nothing rendered anew: scroll, tile picker, a text being typed and the
  keyboard stay. The keyboard comes in from the page as it turns modal.
- `onEditedBrain` is told in the layout pass, and once more with undefined as the editor
  closes. A host whose panel lies over the rules wraps `reveal`, whose second argument
  says that the person asked for the place.
- Where the panel stands outside, give `sidePanel` an `outsideId` for a button in the
  header, or leave `sidePanel` out for none. The button carries the host's `news`. Put
  `kOutsidePanelAttribute` on the element that holds it there. As `sidePanel` turns from an
  `outsideId` to a `content`, the keyboard in that element keeps the panel in sight where it
  takes the rules' place. A panel that comes or goes leaves the rules mounted. To move one
  panel between the two without mounting it anew, as ecosim does, render it in a portal of your
  own, give a place for its element as the `content`, and hand it the title row it finds there
  with `SidePanelTitleContext`.

How solid the grounds are is set by `--brain-rules-area-solid` and `--brain-rule-solid`
(`src/ui.css`, "See-through grounds"). They are the same whatever
the system's transparency setting. Nothing there blurs, and no new shadow or filter belongs on the
see-through ground: the page behind it moves all the time.

### The editing state

The dialog always edits through a `BrainEditingState`
(`brain-editor/brain-editing-state.ts`). Given `srcBrainDef` it makes one on each
opening and drops it at the close. A host with a continuous session may make one
for each brain, keep it, and pass it as `editingState` in place of `srcBrainDef`:

```tsx
const state = new BrainEditingState(brainDef, { tileCatalogs: () => environment.tileCatalogs() });

state.watchEdits((snapshot, origin) => save(snapshot, origin));

<BrainEditorDialog continuous editingState={state} isOpen={isOpen} onOpenChange={setIsOpen} />
```

- It holds the working copy, its history, the page shown and the scroll place, so
  all four are there after a close. Passing another state while the editor stands
  open shows that one, and neither loses anything. It never follows the brain it
  was made from, so a host may replace that one as edits are saved.
- `tileCatalogs` is read again wherever tiles are resolved. Give it where the
  project's libraries or TypeScript tiles can change while the state is kept. Each
  opening, undo and redo resolves the placed tiles anew, as loading the brain would: one
  whose library has gone shows as missing, and one whose library is back is whole. No step
  is added. Call `resolveTiles()` as the catalogs change, for a state that is shown then.
- `watchEdits(listener)` reports by the rule of `watchBrainEdits`, with the origin,
  person or tool, whether the editor shows the state, shows another or is closed.
  The dialog's `onChange` reports only while the state is shown.
- A batch still open as the state goes out of sight plays on, and reports once as
  it closes. Undo, redo and Undo All Changes are disabled until then, in a new
  opening too.
- `snapshot()` is the detached copy, read with the editor open or closed.
- `replaceFromOutside(brain)` puts content from elsewhere in as one undoable step
  that is not reported; its undo is an edit and is reported. End a
  running assistant turn first.
- **Undo All Changes** stands in the menu for a kept state only. It returns to the
  content the state had when it was first shown in this opening, held as JSON, so
  ids of pages and rules survive and the limit of the history does not matter. It
  is one ordinary step. It is disabled while the content is the same, which leaves
  out tiles placed nowhere and rule ids, and while a batch is open.
- The starting rule for an empty brain is given once, as the state is first shown.

### Live edits

`LiveBrainEdits` (`brain-editor/live-brain-edits.ts`) keeps an editing state for each brain and is
the one way its edits leave the editor. The rules are in `docs/specs/live-brain-editor.md`, "Live
edits". It knows brains by the host's own string keys, is no React code, and must not depend on
`bridge-app` or `assistant-panel`: a host hands it functions.

```ts
const edits = new LiveBrainEdits<string>({
  sourceOf: (id) => brains.get(id),
  tileCatalogs: () => environment.tileCatalogs(),
  save: (id, brain) => store.save(id, brain),
});
```

- Call `open(key)`, which answers the state to show, as the editor opens and as it turns to another
  brain, and `close()` once as it closes. Turning to another brain stops the assistant and hands over
  what waits on the one before.
- `onFirstShown` and `onFirstStored` tell of each brain once for each opening of the editor, however
  often it turns to it.
- `save` may be synchronous or answer a promise. A throw or a rejection is logged, and the save is
  made again with the next edit or hand-over.
- `setRunner(update, when)` is for a host where something runs the brains. `when` is `live`, or
  `close` for one update as the editor closes or turns to another brain. Leave it out where nothing does.
- `followTurns(turns)` is for a host with an assistant; an `Assistant` of `assistant-panel` fits as it is.
- Call `flush()` before the stored project is read or left, and as the page is hidden.
- Call `resolveTiles()` when the environment's tiles change, as after a compile, and before the
  editor is rendered with the new `tileCatalogs`: what the picker offers is worked out from the
  placed tiles in that render. It is no edit, so nothing is saved.
- For content from outside call `replaceFromOutside(key, brain)`. A host where the person's edits
  win asks `hasUnsaved(key)` first.
- `forget(key)` and `forgetAll()` save nothing. Call one when a brain is removed, the project closes,
  or the environment the states were made in is replaced.

## Edit Marks

Where an edit placed or removed something, a mark shows for a moment and fades
(`--color-brain-edit-mark`, `--brain-edit-mark-duration`): a wash over the ground of
a placed tile, and a soft glow in the gap a removed tile or rule left. It is never a
line, which is the sign of the exact spot of the selection. It is the same whoever
made the edit, is for the eye alone, and tells a screen reader nothing. What was removed goes at once; the glow
stands in the layout that follows and takes no room in it.

- `watchEditMarks` (`brain-editor/edit-marks.ts`) finds the marks by comparing
  the tile ids of every rule before and after an edit of the history. Rules match
  by rule id, so a moved rule leaves none, and tiles that shifted are matched in
  order. A tile replaced by an equal one leaves none.
- Where equal tiles stand side by side the states do not say which of them is
  meant, and the place the command touched does (`BrainCommand.touchedTile` in
  `packages/core`). Where no one place is known -- several commands run at once,
  or a batch of several undone or redone -- the last of the run is taken.
- Tiles removed side by side leave one gap. A tile that took the place of another
  is washed and leaves no gap. A removed rule is one glow, whatever it held and
  whatever was nested under it; a removed page leaves none.
- Each step of a batch counts as it lands, so a proposal the assistant replays
  step by step shows its marks one after another. An undo or redo counts for what
  it brings back and takes away. Editor-origin changes, a load of a whole brain,
  and the taking back of an aborted batch do not.
- Editing a literal in place leaves no mark. An edit that swaps the literal's
  tile for one of another id runs as `EditPlacedLiteralCommand`
  (`brain-editor/tile-menu-model.ts`), which is what tells it from a
  replacement; use it for any new edit of that kind.
- `showEditMarks` (`brain-editor/edit-mark-display.ts`) starts a mark once its
  place is in view of the rules, and gives up on one that does not come into view
  soon after the edit. Each edit's marks wait on their own; a later edit does not
  end the wait, and only the editor closing or the page turning ends them all. A
  mark that no longer holds when it would start is left out: its tile or the
  tiles around its gap have changed, or its rule is back.
- A mark is an attribute set directly on an element that stands already, so it
  adds no element and renders no rule card, and the end of the fade takes it off.
  The wash is a `::before` (`data-edit-placed`) of the tile's box, behind its art and
  label. The glow is an `::after` (`data-edit-gap`) of
  what stands beside the gap: the box of the tile before it, or at the start of a
  side the tile after it or the side's end; for a rule the card above, or the card
  below or the end of the page.
- The glow is centred in the 8px between two tiles and the 4px between two rules.

## Bringing an Edit into View

`EditedBrain.reveal(place)` is the one way into the rules from outside the
editor. Its second argument says that the person asked for the place, which
brings back rules the side panel stands in the place of. A place names a page, a
rule, and the tiles of that rule to show, or the gap between two of them. The
assistant's landed edits name the tiles they placed or the gap they left
(`LandedEdit.tiles` in `packages/assistant-bridge`). Whether a landed edit moves
the view at all is decided once, before `reveal` is called, by the assistant
panel's workspaces. The person's own placing, undo and redo do not go through
it.

`showReveal` (`brain-editor/rule-reveal.ts`) carries it out in the page:

- It runs on the frame after the render, when a tile just placed has taken the
  width of its label.
- Down goes by the rule's card, or for a rule that is gone by the card next to
  the place it left. Across goes by the tiles, or by what stands on either side
  of the gap, through `acrossOffset` (`src/scroll-into-scroller.ts`): not at all
  while they are in view, back to the start of the rules where that shows them,
  and otherwise by the least it takes. Tiles that do not all fit show from the
  first.
- A rule named without tiles goes across to its start only after a pause longer
  than a step of an assistant's batch. The next reveal replaces it, so a change of
  trigger followed by a placement further along does not swing the view.
- Every move is a single jump, never a smooth scroll, so steps in quick
  succession have no running motion to fight with.
- A press or a key in the rules gives up a move still due. A page rendered anew
  does not repeat one already carried out.

## Usage Events

The editor reports its usage events through the config's `telemetry`. The
catalog is `BrainEditorEventProps` in `brain-editor/brain-editor-events.ts`,
reported with `trackBrainEditorEvent`; the app's table of events with their
owners is in `ecosim.instructions.md` ("Analytics Events").

`createEditTelemetryBatcher(history, telemetry, options?)` in
`brain-editor/edit-telemetry.ts` counts a history's changes in bursts and
reports each as one `brain.edits { userEdits, toolEdits, undos }`:

- It reads `BrainCommandHistory.onChange`'s origin and kind. An executed entry
  counts as `userEdits` (Person) or `toolEdits` (Tool), an undo by either as
  `undos`; a command joining an open batch counts nothing and the batch counts
  once as it closes. Editor-origin changes, redos, clears and discarded batches
  count nothing and neither start nor extend a burst.
- A burst is reported when `kEditBurstIdleMs` (60 seconds) pass with no counted
  change, when the page is hidden (`visibilitychange` to hidden, or
  `pagehide`), or when the returned dispose runs; a burst counting nothing
  reports nothing. Dispose also stops every listener and the timer.
- `options.page` replaces the document and window as the source of the page
  hiding; with neither present the batcher hears no page.

`BrainEditorDialog` runs one over its history while it stands open with a
config carrying `telemetry`, in modal and continuous sessions alike, and
disposes it as it closes or shows another editing state, so a closed editor holds
no burst.

## Dialogs, Portals and Focus

The constraints here are not enforced by types, and each has cost a bug.

**A controlled Radix `Dialog` with no `DialogTrigger` drops the keyboard on `document.body`
when it closes.** Radix composes an internal `onUnmountAutoFocus` that unconditionally
prevents the default and focuses `context.triggerRef.current`; with no trigger rendered
that ref is null, so focus falls to the body. Every dialog in this package is controlled
and trigger-less, so every one inherits the trap. Pass an explicit `onCloseAutoFocus`, or
make sure some other cleanup takes the keyboard back after the dialog unmounts.

This matters more than it looks: **focus moving to the body fires `focusout` but no
`focusin`**, so any mechanism listening for `focusin` to reclaim a stranded keyboard --
the brain editor's included -- is blind to that landing and cannot recover from it.

Further facts make `onCloseAutoFocus` harder to write than it looks:

- **It also fires when the `modal` prop changes.** Radix picks a different content
  component per mode, so flipping `modal` builds everything in the dialog anew and the
  unmounted scope runs a full close pass. A dialog that turns modal and back while it
  stands uses `DialogSurface` (`src/ui/dialog-surface.tsx`), whose modality is a prop; the
  brain editor does, for the documentation panel and for an `area`. It is made of the
  parts Radix's own dialog is made of, so keep their versions with it.
- **A strict-mode development build runs it with the dialog still standing.** The pass
  runs from a `setTimeout(0)`. The editor marks its content with
  `data-brain-editor-content` and reads whether one still stands.
- **A dialog that is not modal does not keep the keyboard.** Radix takes it back for a
  modal one as what held it is removed. The editor does so for itself where it is not
  modal (`useKeyboardKept` in `brain-editor/editor-keyboard.ts`), and knows its own menus
  and dialogs by `kEditorPopupAttribute`: put it on every one.
- **Restoring to the recorded opener needs a fallback that cannot be unmounted.** Checking
  `isConnected` and returning is what drops the keyboard on the body, because the
  restoration Radix then runs targets a null `triggerRef`. `brain-editor/editor-return-focus.ts`
  records the opener plus its ancestors, hands the keyboard to the nearest one still
  connected, and falls through to the document's `main` landmark.

**A modal `Dialog` takes pointer events from everything outside it, and a press there
closes it.** `Toaster` (`src/ui/sonner.tsx`) gives toasts their pointer events back and
keeps a press on one from the dialog, so a toast with an action works over an open dialog.
Render toasts through it.

**Portaled content cannot be server-rendered, so it cannot be asserted in a spec.**
`packages/ui` has no jsdom and specs render through `react-dom/server` only. Radix's
`Portal` renders `null` until a client layout effect gives it `document.body` as a
container, so `renderToStaticMarkup(<SomeDialog isOpen />)` returns the empty string --
no attribute, no marker, no text inside a dialog, menu, popover or tooltip ever reaches
server markup. Verify those surfaces in a browser; pin the module-level predicates behind
them instead, which is what `keyboard-hold.spec.ts` does.

## Pinch Zoom of the Rules

`hooks/usePinchZoom.ts` zooms the rules by hand. Four facts bind anything touching this:

- **While a pinch runs, the rules are seen at another zoom than the `zoom` prop.** The hook
  styles the column and the room for the dock directly and hands the zoom over as it ends.
  What turns the scroll place into the rules' own size reads the ref the hook returns.
- **`rulesLayerStyle` is the only style that depends on the zoom**, beside the height of the
  dock's room. The hook and the render both use it, so nothing moves at the hand-over.
- **The column is out of flow (`absolute`) and `w-max`.** A transform leaves the size an element
  is laid out at as it was, and a scroller counts that size for a child in flow. Out of flow,
  only the size the column is seen at counts, so the scroll range ends where the rules end.
- **A press in the rules ends at `pointercancel`.** A second finger sends one to whatever is
  pressed. A drag or a timer started by a press has to hear it.

## Touch Targets

Under a coarse pointer every control in the app chrome measures at least 44px on
both axes, and every field the keyboard types into is set at 1rem -- below 16px
iOS Safari zooms the page in when a field takes focus, and that applies to
`<select>` exactly as it does to `<input>`.

**The floor is shared, not per call site.** It lives in `src/ui.css` under
"Coarse-pointer target floor": a base-layer rule that floors `button`, `select`,
`textarea`, `input` and `a[href]`, plus a utilities-layer rule that sets the type
size on the three field elements. A new control in either app is covered the day
it is written, with nothing to remember.

Rules that bind anything touching this:

- **Never detect the device or the user agent.** iPadOS Safari reports a macOS
  user agent, so a UA check misses the exact device this floor exists for.
  `@media (pointer: coarse)` -- the `pointer-coarse:` variant in Tailwind -- is
  the only signal.
- **Floor with `min-h` / `min-w`, never `h` / `w`.** A minimum leaves the call
  site's own height describing the fine-pointer geometry, and it survives
  `tailwind-merge` when a caller overrides the size, which a matching `h-*` would
  not.
- **The size floor sits in the base layer**, so a call site that must stay
  smaller overrides it with a `pointer-coarse:min-h-*` / `pointer-coarse:min-w-*`
  utility.
- **The type floor sits in the utilities layer**, because a `text-sm` on the
  field would otherwise win over a base rule. It therefore outranks every
  font-size utility: a field that wants to read larger under a coarse pointer has
  to mark its own size important (`pointer-coarse:text-lg!`).
- **A control whose shape would break must be exempted in `ui.css`, not worked
  around at the call site**, and the exemption says what reaches 44px instead.
  Two stand today: everything inside `[data-brain-editor-content]`, which sizes
  its own controls, and `role="switch"`, whose pill would square off into a blob
  and which grows a `::before` hit area instead.
- **Primitives keep their own `pointer-coarse:` floors** even where the shared
  rule would repeat them, because the shared rule stops at the brain editor's
  edge and the editor uses `Button`, `Input` and the menu rows. Menu rows are not
  `<button>` at all -- Radix renders `div[role="menuitem"]` -- so
  `dropdown-menu.tsx` and `context-menu.tsx` carry the only floor those rows get.
- **`::before` insets are measured from the padding box.** A transparent border
  makes that box smaller than the rect you are aiming at, and the difference is
  silent -- the `Switch` pill's 2px border left its band at 40x40 while the
  intended target was 44x44. Subtract the border before choosing the inset.
- **A `::before` band paints over whatever sits under it, so it needs the space
  to be free.** The band belongs to a positioned element and its neighbours
  usually are not positioned, so it wins the hit test against them whatever the
  DOM order. A band is therefore only correct where the layout already leaves
  44px clear; where controls are packed closer, the spacing has to give first.
  `Slider` is the open case: its root box is the 8px track, since Radix
  positions the thumb absolutely, and neither the element floor nor a band
  reaches 44px for it today.

Geometry is unassertable here: `packages/ui` has no jsdom and specs render
through `react-dom/server`. Verify a coarse floor in a browser by replaying the
`@media (pointer: coarse)` blocks into the live page unconditionally, which
exercises the real cascade; measure with `getBoundingClientRect`, never a
screenshot.

## Safe Areas

An app whose viewport has `viewport-fit=cover` reaches under a phone's notch and home bar. What fills the
page carries `p-safe-area` (`src/ui.css`), and what stands at one edge pads that edge with the browser's
`env(safe-area-inset-*)`. All of them are 0 in an app without it.

## Adding UI Primitives

To add a new shadcn/ui component:

1. Create the component file in `src/ui/` following existing patterns
2. Export it from `src/ui/index.ts`
3. It will automatically be available via `import { ... } from "@wendoo/ui"` in consuming apps

## Documentation System

The documentation sidebar, registry, markdown renderer, and standalone docs page live in
`packages/docs` (`@wendoo/docs`). See `language-docs.instructions.md` for full details.

The brain editor integrates with docs via two optional `BrainEditorConfig` fields:

- `onTileDocs` -- callback invoked when a user opens a placed tile's documentation, by
  selecting Docs in the tile's menu (the picker's bar, right-click, or long-press on touch); see `BrainTileMenu.tsx`
- `docsIntegration` -- `{ isOpen, toggle, close }` for Documentation in the editor's
  `...` menu, for Escape closing an open panel instead of the editor, and
  for close-on-exit behavior (used by `BrainEditorDialog.tsx`)

These are wired up by the host app (see `apps/ecosim/src/ProjectView.tsx` `DocsBrainEditorProvider`).

## Consuming This Package

A consuming app must serve three icons under `assets/brain/icons/` of its public root, because
this package loads them by fixed name through `staticAssetUrl`: `question_mark.svg`, the icon
`tileIconUrl` (`tile-visual-utils.ts`) gives a tile whose visual names none and whose type, for a
parameter, an accessor or a factory, has none in `dataTypeIcons`, and `page.svg` and `brain2.svg`,
the editor's own chrome (`BrainEditorDialog.tsx`).

In a new webapp, add these configurations:

**package.json**: `"@wendoo/ui": "file:../../packages/ui"`

**Vite config**:

```js
resolve: {
  alias: {
    "@wendoo/ui": path.resolve(__dirname, "../../packages/ui/src"),
  },
},
```

**DO NOT ADD `resolve.dedupe: ["react", "react-dom"]`.** `@vitejs/plugin-react` already sets it, so an
explicit copy duplicates a guarantee an existing layer provides. Verified 2026-08-02: with the line
removed, `resolve.dedupe` still resolves to `["react","react-dom"]`, and a production build contains
exactly one React, from the app's own `node_modules`.

**NEVER PUT THIS PACKAGE IN `optimizeDeps.exclude`.** That is the real hazard, and it caused a live
`Invalid hook call` in `apps/microbit-sim`:

- The package is ALIASED TO SOURCE, so Vite never prebundles it and the exclusion buys nothing.
- **IT IS NOT WHAT GIVES YOU HOT RELOAD.** That is the reason someone reaches for it, and it is
  wrong: the ALIAS is what makes Vite treat these files as project source, watched and hot-reloaded
  natively. `optimizeDeps` only governs prebundling of things resolved into `node_modules`.
  Confirmed 2026-08-02 -- HMR on `packages/ui` works with the exclusion removed, and `apps/ecosim`
  has run the whole project with the alias and WITHOUT the exclusion.
- But excluding it stops Vite's dependency SCANNER walking into that source, so the Radix packages it
  imports are missed on the first pass and discovered mid-load on the first page request.
- Vite then runs a SECOND optimize pass and reloads. Modules served inside that window get a second
  React instance -- `Invalid hook call`, naming whichever Radix component was late (it named
  `<DropdownMenu>`), healed by the reload that follows.

That is why the failure was cold-start-only, `--force`-only, and confined to one app: `apps/ecosim`
excludes only `@wendoo/core` and `zod`, and never saw it.

Two things worth knowing if you are diagnosing something similar:

- **Matching React versions does NOT fix a genuine duplication.** Hook dispatch lives in module-scoped
  state, so two copies of the SAME version are still two instances. Only single-instance resolution
  helps.
- **There is no `vite.config.*` at any package root.** Every script passes `--config vite/config.*.mjs`.
  Running bare `npx vite` therefore uses Vite's built-in defaults -- no aliases, no plugins, and so no
  `plugin-react` dedupe -- which reproduces this error for reasons that have nothing to do with the
  repo's real configuration.

**Toasts have one owner: this package.** `src/ui/sonner.tsx` exports `toast` and the `Toaster`
region it raises toasts in, and `sonner` is a dependency of this package alone among the shared
packages -- `@wendoo/docs` imports `toast` from `@wendoo/ui`. Two rules bind a consuming app:

- **Every page the app mounts renders `Toaster`**, the standalone docs page included (pass it as a
  child of `DocsPage`). A toast raised on a page with no `Toaster` is silently dropped.
- **One sonner module copy per bundle.** Because this package is aliased to source, its `sonner`
  import resolves from `packages/ui/node_modules`; an app importing `sonner` from its own
  `node_modules` gets a second copy, and toasts raised through one copy never reach the other's
  `Toaster`. Raise toasts through `@wendoo/ui`'s `toast`; an app that still depends on `sonner`
  directly must set `resolve.dedupe: ["sonner"]` in its production config, as `apps/ecosim` does.

**tsconfig.json**:

```json
{
  "compilerOptions": {
    "paths": {
      "@wendoo/ui": ["../../packages/ui/src/index.ts"],
      "@wendoo/ui/*": ["../../packages/ui/src/*"]
    }
  }
}
```
