//! Programs that write `.xlsx` files leave out formats that Excel does without and that the engine
//! needs: a list of the styles part, or the whole part.

use super::package::{next_rel_id, Package, Rel, CONTENT_TYPES};
use super::xml;

const PART: &str = "xl/styles.xml";
const TYPE: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
const EMPTY: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"></styleSheet>";

/// The lists, in their order, with the least that each can have.
const LISTS: [(&str, &str); 6] = [
    ("fonts", "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font></fonts>"),
    ("fills", "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>"),
    ("borders", "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"),
    ("cellStyleXfs", "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"),
    ("cellXfs", "<cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs>"),
    ("cellStyles", "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"),
];

/// Adds what is missing. Nothing changes in a file that has it all.
pub fn styles(pkg: &mut Package) {
    let workbook = pkg.workbook_path();
    if !pkg.contains(&workbook) {
        return;
    }
    let mut rels = pkg.rels(&workbook);
    if !rels.iter().any(|rel| rel.rel_type.ends_with("/styles")) && !pkg.contains(PART) {
        rels.push(Rel { id: next_rel_id(&rels), rel_type: REL.into(), target: format!("/{PART}"), external: false });
        pkg.set_rels(&workbook, &rels);
        let mut types = pkg.content_types();
        types.ensure(PART, TYPE, false);
        pkg.set_text(CONTENT_TYPES, types.write());
        pkg.set_text(PART, EMPTY.into());
    }
    let new = pkg.view(PART).and_then(|text| complete(&text));
    if let Some(new) = new {
        pkg.set_text(PART, new);
    }
}

fn complete(text: &str) -> Option<String> {
    let elements = xml::elements_upto(text, 1);
    let root = elements.iter().find(|e| e.local() == "styleSheet")?;
    if root.close_start == root.open_end && root.end == root.open_end {
        return complete(EMPTY);
    }
    let lists: Vec<_> = elements.iter().filter(|e| e.depth == root.depth + 1).collect();
    let missing = |name: &str| !lists.iter().any(|e| e.local() == name);
    if !LISTS.iter().any(|(name, _)| missing(name)) {
        return None;
    }
    let list = |i: usize| match root.name.split_once(':') {
        Some(_) => LISTS[i].1.replacen(LISTS[i].0, &format!("{} xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"", LISTS[i].0), 1),
        None => LISTS[i].1.to_string(),
    };
    // Before the first list that goes after it.
    let mut out = String::with_capacity(text.len() + 1000);
    let mut from = 0;
    let order = |name: &str| if name == "numFmts" { Some(0) } else { LISTS.iter().position(|l| l.0 == name).map(|i| i + 1) };
    let mut next = 0;
    for found in &lists {
        let at = order(found.local()).unwrap_or(LISTS.len() + 1);
        out.push_str(&text[from..found.start]);
        from = found.start;
        while next < LISTS.len() && next + 1 < at {
            if missing(LISTS[next].0) {
                out.push_str(&list(next));
            }
            next += 1;
        }
    }
    out.push_str(&text[from..root.close_start]);
    (next..LISTS.len()).filter(|i| missing(LISTS[*i].0)).for_each(|i| out.push_str(&list(i)));
    out.push_str(&text[root.close_start..]);
    Some(out)
}
