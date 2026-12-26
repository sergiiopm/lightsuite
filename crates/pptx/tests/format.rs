//! The format of letters and paragraphs, through the calls the app makes.

use pptx::{relook, Dress, Edit, Letters, List, Session, Styled, Styles, Wear};
use serde_json::{json, Value};

const SLIDE: &str = "ppt/slides/slide1.xml";
/// What decks of others have inside of a text.
const RICH: &str = concat!(
    "<a:p><a:pPr marL=\"0\" indent=\"0\" foo:x=\"1\" xmlns:foo=\"urn:foo\"><a:buNone/><a:extLst><a:ext uri=\"{9}\"><foo:y/></a:ext></a:extLst></a:pPr>",
    "<a:r><a:rPr lang=\"en-US\" dirty=\"0\" err=\"1\"/><a:t>One two </a:t></a:r>",
    "<a:r><a:rPr lang=\"en-GB\" b=\"1\" dirty=\"0\"><a:hlinkClick r:id=\"rId1\"/></a:rPr><a:t>link</a:t></a:r>",
    "<a:fld id=\"{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}\" type=\"slidenum\"><a:rPr lang=\"en-US\"/><a:pPr/><a:t>7</a:t></a:fld>",
    "<mc:AlternateContent xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\"><mc:Choice xmlns:a14=\"http://schemas.microsoft.com/office/drawing/2010/main\" Requires=\"a14\"><a14:m><m:oMath xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"><m:r><m:t>x</m:t></m:r></m:oMath></a14:m></mc:Choice><mc:Fallback><a:r><a:rPr lang=\"en-US\"/><a:t>x</a:t></a:r></mc:Fallback></mc:AlternateContent>",
    "<a:r><a:rPr lang=\"en-US\" sz=\"3200\" u=\"dbl\" custom=\"1\"><a:latin typeface=\"Georgia\" panose=\"02\"/><a:extLst><a:ext uri=\"{8}\"/></a:extLst></a:rPr><a:t> end 😀</a:t></a:r>",
    "<a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>",
);

fn part(s: &Session, name: &str) -> String {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut text = String::new();
    std::io::Read::read_to_string(&mut zip.by_name(name).unwrap(), &mut text).unwrap();
    text
}
/// The first slide with other shapes after its own, whose ids go from 50.
fn deck(shapes: &str) -> Session {
    let s = Session::new("es-ES").unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(s.bytes().unwrap())).unwrap();
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut file, &mut data).unwrap();
        if file.name() == SLIDE {
            data = String::from_utf8(data).unwrap().replace("</p:spTree>", &format!("{shapes}</p:spTree>")).into_bytes();
        }
        out.start_file(file.name(), zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut out, &data).unwrap();
    }
    let s = Session::open(out.finish().unwrap().into_inner()).unwrap();
    if let Ok(folder) = std::env::var("PPTX_CASES") {
        std::fs::create_dir_all(folder).unwrap();
    }
    s
}
fn boxed(id: u32, style: &str, paras: &str) -> String {
    format!("<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"Box\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"100000\" y=\"100000\"/><a:ext cx=\"5000000\" cy=\"900000\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>{style}<p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp>")
}
fn format(s: &mut Session, places: Value) {
    s.apply(Edit::Format { places: serde_json::from_value(places).unwrap() }, false, None, None).unwrap();
}
/// The text of a shape, as it is in the file.
fn body(s: &Session, id: u32) -> String {
    let xml = part(s, SLIDE);
    let at = xml.find(&format!("id=\"{id}\"")).unwrap();
    let from = at + xml[at..].find("<a:lstStyle/>").unwrap() + 13;
    xml[from..from + xml[from..].find("</p:txBody>").unwrap()].to_string()
}
fn paras(s: &Session, id: u32) -> Vec<Styled> {
    s.styles(256).unwrap().paras.into_iter().filter(|p| p.id == id).collect()
}
fn leave(s: &Session, name: &str) {
    if let Ok(folder) = std::env::var("PPTX_CASES") {
        std::fs::write(format!("{folder}/{name}.pptx"), s.bytes().unwrap()).unwrap();
    }
}

#[test]
fn only_the_letters_that_are_taken_change() {
    let mut s = deck(&boxed(50, "", &RICH.replace("<a:hlinkClick r:id=\"rId1\"/>", "")));
    let before = part(&s, SLIDE);
    let old = body(&s, 50);
    // "two" and nothing else.
    format(&mut s, json!([{ "slide": 256, "id": 50, "para": 0, "from": 4, "to": 7, "letters": { "bold": true, "color": "accent1 75000" } }]));
    let look = "<a:rPr lang=\"en-US\" dirty=\"0\" err=\"1\" b=\"1\"><a:solidFill><a:schemeClr val=\"accent1\"><a:lumMod val=\"75000\"/></a:schemeClr></a:solidFill></a:rPr>";
    let plain = "<a:rPr lang=\"en-US\" dirty=\"0\" err=\"1\"/>";
    let split = format!("<a:r>{plain}<a:t>One </a:t></a:r><a:r>{look}<a:t>two</a:t></a:r><a:r>{plain}<a:t> </a:t></a:r>");
    assert_eq!(body(&s, 50), old.replace(&format!("<a:r>{plain}<a:t>One two </a:t></a:r>"), &split));
    // All of it, with the field, and without touching the equation.
    format(&mut s, json!([{ "slide": 256, "id": 50, "letters": { "size": 20, "underline": true, "font": "Courier New" } }]));
    let now = body(&s, 50);
    let font = "<a:latin typeface=\"Courier New\"/><a:cs typeface=\"Courier New\"/>";
    assert!(now.contains(&format!("type=\"slidenum\"><a:rPr lang=\"en-US\" u=\"sng\" sz=\"2000\">{font}</a:rPr><a:pPr/><a:t>7</a:t></a:fld>")), "{now}");
    assert!(now.contains(&format!("<a:rPr lang=\"en-US\" sz=\"2000\" u=\"dbl\" custom=\"1\">{font}<a:extLst><a:ext uri=\"{{8}}\"/></a:extLst></a:rPr>")), "{now}");
    assert!(now.contains(&format!("<a:endParaRPr lang=\"en-US\" dirty=\"0\" u=\"sng\" sz=\"2000\">{font}</a:endParaRPr>")), "{now}");
    let equation = &RICH[RICH.find("<mc:").unwrap()..RICH.find("</mc:AlternateContent>").unwrap()];
    assert!(now.contains(equation), "{now}");
    leave(&s, "format-letters");
    // Off, and clear, which leaves what nobody here knows.
    format(&mut s, json!([{ "slide": 256, "id": 50, "letters": { "clear": true } }]));
    let now = body(&s, 50);
    assert!(!now.contains("sz=") && !now.contains("latin") && !now.contains(" b=") && !now.contains("solidFill"), "{now}");
    assert!(now.contains("custom=\"1\"") && now.contains("<a:ext uri=\"{8}\"/>") && now.contains("err=\"1\""), "{now}");
    for _ in 0..3 {
        s.undo().unwrap();
    }
    assert_eq!(part(&s, SLIDE), before);
    // An edge in the middle of an emoji is not one.
    let long = "One two link7x end ".encode_utf16().count();
    format(&mut s, json!([{ "slide": 256, "id": 50, "para": 0, "from": long, "to": long + 2, "letters": { "italic": true } }]));
    assert!(body(&s, 50).contains("i=\"1\""));
    assert!(body(&s, 50).contains("<a:t>😀</a:t>"));
}

#[test]
fn off_is_said_only_where_the_place_says_on() {
    let bold = "<a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang=\"es-ES\" b=\"1\"/><a:t>x</a:t></a:r></a:p>";
    let mut s = deck(&boxed(50, "", bold));
    format(&mut s, json!([{ "slide": 256, "id": 50, "letters": { "bold": false } }]));
    assert!(body(&s, 50).contains("<a:rPr lang=\"es-ES\"/>"));
    format(&mut s, json!([{ "slide": 256, "id": 50, "letters": { "bold": false, "underline": false, "given": ["bold", "underline"] } }]));
    assert!(body(&s, 50).contains("<a:rPr lang=\"es-ES\" b=\"0\" u=\"none\"/>"));
    let runs = &paras(&s, 50)[0].runs;
    assert!(!runs[0].bold && runs[0].look.is_some());
}

#[test]
fn paragraphs_change_what_is_asked_and_keep_the_rest() {
    let mut s = deck(&(boxed(50, "", &format!("{}<a:p/>", RICH.replace("<a:hlinkClick r:id=\"rId1\"/>", ""))) + &boxed(51, "", "<a:p><a:r><a:t>a</a:t></a:r></a:p>")));
    let before = part(&s, SLIDE);
    format(&mut s, json!([{ "slide": 256, "id": 50, "block": { "align": "ctr", "line": 1.5, "before": 12, "list": "number" }, "letters": { "size": 30 } }]));
    let now = body(&s, 50);
    assert!(now.starts_with("<a:p><a:pPr marL=\"285750\" indent=\"-285750\" foo:x=\"1\" xmlns:foo=\"urn:foo\" algn=\"ctr\"><a:lnSpc><a:spcPct val=\"150000\"/></a:lnSpc><a:spcBef><a:spcPts val=\"1200\"/></a:spcBef><a:buFont typeface=\"+mj-lt\"/><a:buAutoNum type=\"arabicPeriod\"/><a:extLst><a:ext uri=\"{9}\"><foo:y/></a:ext></a:extLst></a:pPr>"), "{now}");
    assert!(now.ends_with("</a:pPr><a:endParaRPr sz=\"3000\"/></a:p>"), "{now}");
    let p = &paras(&s, 50)[1];
    assert_eq!((p.align.as_str(), p.list, p.spacing, p.before), ("ctr", List::Number, Some(1.5), 12.0));
    // A level more and back, and a mark that comes and goes, leave it as it was.
    let was = body(&s, 51);
    let step = |by: i8| json!([{ "slide": 256, "id": 51, "block": { "step": by } }]);
    format(&mut s, json!([{ "slide": 256, "id": 51, "block": { "list": "bullet" } }]));
    let listed = body(&s, 51);
    assert!(listed.contains("<a:pPr marL=\"285750\" indent=\"-285750\"><a:buFont typeface=\"Arial\"/><a:buChar char=\"•\"/></a:pPr>"), "{listed}");
    format(&mut s, step(1));
    assert_eq!(paras(&s, 51)[0].level, 1);
    leave(&s, "format-paragraphs");
    format(&mut s, step(-1));
    assert_eq!(body(&s, 51), listed);
    format(&mut s, json!([{ "slide": 256, "id": 51, "block": { "list": "none" } }]));
    assert_eq!(body(&s, 51).replace("<a:pPr/>", ""), was);
    while s.undo().unwrap().is_some() {}
    assert_eq!(part(&s, SLIDE), before);
}

#[test]
fn styles_say_what_is_inherited() {
    let style = "<p:style><a:lnRef idx=\"2\"><a:schemeClr val=\"accent1\"/></a:lnRef><a:fillRef idx=\"1\"><a:schemeClr val=\"accent1\"/></a:fillRef><a:effectRef idx=\"0\"><a:schemeClr val=\"accent1\"/></a:effectRef><a:fontRef idx=\"minor\"><a:schemeClr val=\"lt1\"/></a:fontRef></p:style>";
    let s = deck(&boxed(50, style, RICH.replace("<a:hlinkClick r:id=\"rId1\"/>", "").as_str()));
    let Styles { paras: all, looks, colors, fonts, .. } = s.styles(256).unwrap();
    let title = all.iter().find(|p| p.title).unwrap();
    assert!(title.base.size > 30.0, "{title:?}");
    let own = all.iter().find(|p| p.id == 50).unwrap();
    assert_eq!((own.base.color.as_deref(), own.base.size, own.base.font.as_str(), own.list), (Some("lt1"), 18.0, "+mn-lt", List::None));
    let last = own.runs.last().unwrap();
    let look = &looks[last.look.as_ref().unwrap()];
    assert_eq!((look.size, look.font.as_deref(), look.underline), (Some(32.0), Some("Georgia"), Some(true)));
    assert_eq!(colors.len(), 12);
    assert!(!fonts[1].is_empty());
}

#[test]
fn letters_of_the_page_get_the_same_look() {
    let one = relook(&Wear { bold: true, ..Wear::default() }, &Letters { size: Some(24.0), ..Letters::default() });
    let two = relook(&Wear { look: one.look.clone(), bold: true, italic: false }, &Letters { bold: Some(false), color: Some("ff0000".into()), ..Letters::default() });
    assert!(one.bold && !two.bold && one.look != two.look);
    assert_eq!(relook(&two, &Letters { clear: true, ..Letters::default() }), Wear::default());
    let bad = relook(&two, &Letters { color: Some("\"/><x".into()), ..Letters::default() });
    assert_eq!(bad, two);
}

#[test]
fn a_text_is_written_with_the_looks_of_the_page() {
    let mut s = deck(&boxed(50, "", RICH.replace("<a:hlinkClick r:id=\"rId1\"/>", "").as_str()));
    let before = part(&s, SLIDE);
    let runs = paras(&s, 50)[0].runs.clone();
    let text: String = runs.iter().map(|r| r.text.as_str()).collect();
    // The last piece goes to a line of its own.
    let (last, first) = runs.split_last().unwrap();
    let cut = text.len() - last.text.len();
    let write = |text: String, runs: Vec<Vec<pptx::Run>>| Edit::Text { slide: 256, id: 50, nth: 0, text, runs: Some(runs), cell: None, grow: None };
    s.apply(write(format!("{}\n{}", &text[..cut], &text[cut..]), vec![first.to_vec(), vec![last.clone()]]), false, None, None).unwrap();
    let now = paras(&s, 50);
    assert_eq!((&now[0].runs[..], &now[1].runs[..]), (first, std::slice::from_ref(last)));
    // The same text with the same looks changes nothing.
    let there = body(&s, 50);
    s.apply(write(format!("{}\n{}", &text[..cut], &text[cut..]), vec![first.to_vec(), vec![last.clone()]]), false, None, None).unwrap();
    assert_eq!(body(&s, 50), there);
    leave(&s, "format-split");
    s.undo().unwrap();
    assert_eq!(part(&s, SLIDE), before);
    let places: Vec<Dress> = serde_json::from_value(json!([{ "slide": 256, "id": 50, "para": 9, "letters": {} }])).unwrap();
    assert!(s.apply(Edit::Format { places }, false, None, None).is_err());
}

#[test]
fn a_line_that_is_split_or_joined_moves_its_letters() {
    let mut s = deck(&boxed(50, "", &(RICH.replace("<a:hlinkClick r:id=\"rId1\"/>", "<a:hlinkClick r:id=\"\" action=\"ppaction://hlinkshowjump?jump=nextslide\"/>") + "<a:p><a:r><a:rPr lang=\"fr-FR\"/><a:t>b</a:t></a:r></a:p>")));
    let before = part(&s, SLIDE);
    let old = body(&s, 50);
    let runs = |s: &Session| paras(s, 50).into_iter().map(|p| p.runs).collect::<Vec<_>>();
    let write = |s: &mut Session, runs: &[Vec<pptx::Run>]| {
        let text = runs.iter().map(|p| p.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("\n");
        s.apply(serde_json::from_value(json!({ "type": "text", "slide": 256, "id": 50, "nth": 0, "text": text, "runs": runs })).unwrap(), false, None, None).unwrap();
    };
    let whole = runs(&s);
    // In the first run, before the link, the field and the equation.
    let mut cut = whole.clone();
    let mut first = cut[0][0].clone();
    first.text = "One".into();
    cut[0][0].text = " two ".into();
    cut.insert(0, vec![first]);
    write(&mut s, &cut);
    let now = body(&s, 50);
    let at = old.find(" two ").unwrap();
    let ppr = &old[5..old.find("</a:pPr>").unwrap() + 8];
    let props = "<a:rPr lang=\"en-US\" dirty=\"0\" err=\"1\"/>";
    let end = "<a:endParaRPr lang=\"en-US\" dirty=\"0\"/>";
    assert_eq!(now, format!("{}</a:t></a:r>{end}</a:p><a:p>{ppr}<a:r>{props}<a:t>{}", &old[..at], &old[at..]));
    leave(&s, "format-split");
    // And joined again, it is what it was.
    write(&mut s, &whole);
    assert_eq!(body(&s, 50), old);
    while s.undo().unwrap().is_some() {}
    assert_eq!(part(&s, SLIDE), before);
}

#[test]
fn a_shape_is_painted_and_nothing_else_of_it_changes() {
    let style = "<p:style><a:lnRef idx=\"2\"><a:schemeClr val=\"accent1\"/></a:lnRef><a:fillRef idx=\"1\"><a:schemeClr val=\"accent2\"/></a:fillRef><a:effectRef idx=\"0\"><a:schemeClr val=\"accent1\"/></a:effectRef><a:fontRef idx=\"minor\"/></p:style>";
    let rest = "<a:effectLst/><a:extLst><a:ext uri=\"{1}\"/></a:extLst>";
    let shape = |id, props: &str| boxed(id, style, "<a:p/>").replace("</a:prstGeom></p:spPr>", &format!("</a:prstGeom>{props}</p:spPr>"));
    let line = "<a:ln w=\"25400\" cap=\"rnd\" foo:x=\"1\" xmlns:foo=\"urn:foo\"><a:solidFill><a:srgbClr val=\"FF0000\"/></a:solidFill><a:round/><a:tailEnd type=\"arrow\"/></a:ln>";
    let group = format!("<p:grpSp><p:nvGrpSpPr><p:cNvPr id=\"60\" name=\"g\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{}</p:grpSp>", shape(61, ""));
    let mut s = deck(&(shape(50, "") + &shape(51, &format!("<a:gradFill><a:gsLst/></a:gradFill>{line}{rest}")) + &group));
    let before = part(&s, SLIDE);
    let seen = |s: &Session, id: u32| s.styles(256).unwrap().shapes.into_iter().find(|p| p.id == id).unwrap();
    let (one, two) = (seen(&s, 50), seen(&s, 51));
    assert_eq!((one.fill.as_deref(), one.line.as_deref(), one.fills), (Some("accent2"), Some("accent1"), true));
    assert_eq!((two.fill.as_deref(), two.line.as_deref(), two.width, two.dash.as_str()), (None, Some("FF0000"), 2.0, "solid"));
    let paint = |s: &mut Session, ids: &[u32], coat: Value| {
        let shapes: Vec<Value> = ids.iter().map(|id| json!({ "id": id, "nth": 0 })).collect();
        s.apply(serde_json::from_value(json!({ "type": "paint", "slide": 256, "shapes": shapes, "coat": coat })).unwrap(), false, None, None).unwrap();
    };
    paint(&mut s, &[50, 51, 60], json!({ "fill": "accent3 75000" }));
    assert_eq!([50, 51, 61].map(|id| seen(&s, id).fill.unwrap()), ["accent3 75000"; 3]);
    let fill = "<a:solidFill><a:schemeClr val=\"accent3\"><a:lumMod val=\"75000\"/></a:schemeClr></a:solidFill>";
    assert!(part(&s, SLIDE).contains(&format!("</a:prstGeom>{fill}{line}{rest}</p:spPr>")));
    paint(&mut s, &[51], json!({ "width": 4.5, "dash": "dash", "line": "tx1" }));
    let new = line.replace("25400", "57150").replace("<a:srgbClr val=\"FF0000\"/></a:solidFill>", "<a:schemeClr val=\"tx1\"/></a:solidFill><a:prstDash val=\"dash\"/>");
    assert!(part(&s, SLIDE).contains(&format!("{fill}{new}{rest}")), "{}", part(&s, SLIDE));
    paint(&mut s, &[50], json!({ "line": "none", "fill": "none" }));
    assert_eq!((seen(&s, 50).fill.unwrap(), seen(&s, 50).line.unwrap()), ("none".into(), "none".into()));
    // A thickness is given to be seen.
    paint(&mut s, &[50], json!({ "width": 3 }));
    assert_eq!(seen(&s, 50).line.as_deref(), Some("tx1"));
    leave(&s, "paint");
    while s.undo().unwrap().is_some() {}
    assert_eq!(part(&s, SLIDE), before);
}

#[test]
fn what_is_new_is_seen_where_it_falls() {
    let mut s = Session::new("es-ES").unwrap();
    let add = |s: &mut Session, edit: Value| s.apply(serde_json::from_value(edit).unwrap(), false, None, None).unwrap();
    // The cover of this program is dark, of the color of its shapes.
    add(&mut s, json!({ "type": "shape", "slide": 256, "kind": "rect", "at": [600000, 600000, 2000000, 1000000] }));
    add(&mut s, json!({ "type": "shape", "slide": 256, "kind": "text", "at": [600000, 3600000, 2000000, 400000] }));
    let xml = part(&s, SLIDE);
    let fill = xml.split("<a:fillRef idx=\"1\"><a:schemeClr val=\"").nth(1).unwrap().split('"').next().unwrap();
    assert_ne!(fill, "accent1");
    assert!(xml.contains("<a:endParaRPr lang=\"es-ES\"><a:solidFill><a:schemeClr val=\"bg1\"/></a:solidFill></a:endParaRPr>"), "{xml}");
    // Over the shape that is there, another color.
    let from = xml.len();
    add(&mut s, json!({ "type": "shape", "slide": 256, "kind": "ellipse", "at": [900000, 700000, 400000, 400000] }));
    let xml = part(&s, SLIDE);
    assert!(xml.len() > from && xml.contains("<a:fillRef idx=\"1\"><a:schemeClr val=\"accent1\"/>"), "{xml}");
    leave(&s, "fresh");
}
