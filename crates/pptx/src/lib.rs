//! The engine of Slidelight: opens a `.pptx`, reads its script, edits it by
//! patching the original package, and draws slides as HTML.
//!
//! The four modules below are the ones of `crates/docx`, compiled from there
//! without a single change, until both share a crate.

#[allow(dead_code)]
#[path = "../../docx/src/error.rs"]
mod error;
mod find;
#[allow(dead_code)]
#[path = "../../docx/src/ns.rs"]
mod ns;
#[allow(dead_code)]
#[path = "../../docx/src/package.rs"]
mod package;
#[allow(dead_code)]
#[path = "../../docx/src/xml.rs"]
mod xml;

mod arrange;
mod clip;
mod color;
mod compose;
mod deck;
mod fonts;
mod geometry;
mod lines;
mod links;
mod media;
mod metafile;
mod motion;
mod numbers;
mod paint;
mod para;
mod render;
mod script;
mod sections;
mod session;
mod shapes;
mod table;
mod template;
mod text;

pub use arrange::{End, Kind, ShapeView, Shift, Stack, To};
pub use clip::Clip;
pub use deck::Deck;
pub use fonts::{local_faces, office_faces, office_font};
pub use error::{Error, Result};
pub use find::{Rewrite, Role, TextAt};
pub use compose::{LayoutView, Look, Theme, LOOKS};
pub use media::{Media, Picture};
pub use lines::{Line as ScriptLine, Reading, Thing};
pub use motion::{Passing, Transition};
pub use para::{List, Run};
pub use render::{Lacks, Rendered, STYLE};
pub use sections::Section;
pub use session::{Changed, Edit, Fitted, Session, SlideView, Written};
pub use script::{Item, Line, Read, ReadLine, Script, Verdict};
pub use shapes::{Place, Shape, ShapeKey};
pub use template::Composition;
