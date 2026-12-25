# Doclight interface mockup

`mockup.html` is self-contained; open it in a browser. `marca.html` compares
suite marks and their colors. Edit the `.src.html` files; fonts and
`marks.js` are embedded at build time.

- **Icons** are drawn for Lightsuite on a 20 px grid. A hairline shows what is
  already on the page, solid ink shows what the tool does. No rounded caps.
- **Interface is neutral** and set in Schibsted Grotesk (both decided). Color
  belongs only to the app mark.
- **Text formats are letters**, set in type and localized (N K S in Spanish).
- **The outline is a thin line with a marker** on the current heading (decided).
- **The mark is the flat ribbon in one color** (decided). See `packages/brand`.
- **Nothing scales.** Presses darken the background; menus fade in over 120 ms
  and out over 80 ms.
