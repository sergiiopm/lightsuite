//! The engine of Slidelight: opens a `.pptx`, reads its script, edits it by
//! patching the original package, and draws slides as HTML.
//!
//! What is not only of presentations, such as shapes, charts, colors and fonts, is in `crates/drawing`.

use drawing::{error, geometry, ns, package, xml};

mod arrange;
mod carry;
mod clip;
mod comments;
mod compose;
mod deck;
mod find;
mod footers;
mod format;
mod grid;
mod lines;
mod links;
mod looks;
mod media;
mod motion;
mod paint;
mod para;
mod play;
mod render;
mod script;
mod sections;
mod session;
mod shapes;
mod stream;
mod table;
mod tables;
mod template;
mod text;

pub use arrange::{gallery, outline, End, Route, ShapeView, Shift, Stack, To};
pub use carry::{Arrived, Carried};
pub use clip::Clip;
pub use comments::Remark;
pub use deck::Deck;
pub use drawing::fonts::{local_faces, office_faces, office_font};
pub use error::{Error, Result};
pub use footers::{Dated, Footers};
pub use find::{Rewrite, Role, TextAt};
pub use grid::Change as TableChange;
pub use format::{relook, Block, Dress, Letters, Style, Styled, Styles, Wear};
pub use compose::{LayoutView, Look, Theme, LOOKS};
pub use media::{Media, Picture};
pub use lines::{Line as ScriptLine, Reading, Thing};
pub use looks::{describe, Look as LetterLook};
pub use motion::{Passing, Transition};
pub use paint::{Coat, Painted};
pub use para::{List, Run};
pub use play::{Act, Play, Reel};
pub use render::{Lacks, Rendered, STYLE};
pub use sections::Section;
pub use session::{Changed, Edit, Fitted, Session, SlideView, Written};
pub use script::{Item, Line, Read, ReadLine, Script, Verdict};
pub use shapes::{Place, Shape, ShapeKey};
pub use stream::{Packed, Stream};
pub use template::Composition;
