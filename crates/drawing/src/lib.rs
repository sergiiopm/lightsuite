//! Draws the objects of Office files: shapes with their text, groups, SmartArt and charts, with the colors and the
//! fonts of the file. Any application can use it, see `README.md`.
//!
//! The four modules below are the ones of `crates/docx`, compiled from there without a single change, until they
//! have a crate of their own.

#[path = "../../docx/src/error.rs"]
pub mod error;
#[path = "../../docx/src/ns.rs"]
pub mod ns;
#[path = "../../docx/src/package.rs"]
pub mod package;
#[path = "../../docx/src/xml.rs"]
pub mod xml;

pub mod canvas;
mod charts;
pub mod color;
pub mod dom;
pub mod fonts;
pub mod geometry;
pub mod metafile;
mod numbers;
pub mod paint;
pub mod place;
mod simpler;
pub mod text;
mod warp;
pub mod word;

pub use canvas::{Canvas, Host, Lacks, Src};

/// How text is laid out. The page has to have it.
pub const STYLE: &str = include_str!("../assets/objects.css");

/// The same for a page that also has other things: it only reaches what is inside `root`, a selector.
pub fn style_inside(root: &str) -> String {
    format!(
        "{root} {{ text-align: left; text-indent: 0; white-space: normal; letter-spacing: normal; color: #000; font: 10pt sans-serif; text-rendering: geometricPrecision;\n\
         * {{ box-sizing: content-box; }}\ndiv.s, svg {{ position: absolute; overflow: visible; max-width: none; max-height: none; }}\n{STYLE}}}\n"
    )
}
