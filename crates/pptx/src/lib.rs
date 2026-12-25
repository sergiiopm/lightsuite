//! Research spike, not a product: opens a `.pptx`, lists what its slides hold,
//! makes a few edits by patching the original package, and draws slides as HTML.
//!
//! The four modules below are the ones of `crates/docx`, compiled from there
//! without a single change. That is the evidence that they can be shared.

#[allow(dead_code)]
#[path = "../../docx/src/error.rs"]
mod error;
#[allow(dead_code)]
#[path = "../../docx/src/ns.rs"]
mod ns;
#[allow(dead_code)]
#[path = "../../docx/src/package.rs"]
mod package;
#[allow(dead_code)]
#[path = "../../docx/src/xml.rs"]
mod xml;

mod color;
mod deck;
mod geometry;
mod render;
mod script;
mod shapes;
mod text;

pub use deck::Deck;
pub use error::{Error, Result};
pub use render::Rendered;
pub use script::{Line, Script, Verdict};
pub use shapes::{Place, Shape, ShapeKey};
