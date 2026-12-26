//! The table styles of Office that a file only names, written out of `assets/table-styles.txt`.

const ALL: &str = include_str!("../assets/table-styles.txt");
const REGIONS: [(&str, &str); 12] = [
    ("all", "wholeTbl"),
    ("rows", "band1H"),
    ("columns", "band1V"),
    ("other-columns", "band2V"),
    ("last-column", "lastCol"),
    ("first-column", "firstCol"),
    ("last-row", "lastRow"),
    ("bottom-right", "seCell"),
    ("bottom-left", "swCell"),
    ("first-row", "firstRow"),
    ("top-right", "neCell"),
    ("top-left", "nwCell"),
];
const EDGES: [(char, &str); 6] = [('l', "left"), ('r', "right"), ('t', "top"), ('b', "bottom"), ('h', "insideH"), ('v', "insideV")];

/// The styles that a slide names, as the list of a file would have them.
pub(crate) fn named_in(slide: &str) -> String {
    let mut out = String::from("<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\">");
    let mut done: Vec<&str> = Vec::new();
    for name in slide.split("<a:tableStyleId>").skip(1).filter_map(|t| t.split('<').next()) {
        let id = name.trim_matches(['{', '}']);
        if id.len() == 36 && !done.contains(&id) {
            done.push(id);
            if let Some(body) = style(id) {
                out.push_str(&format!("<a:tblStyle styleId=\"{name}\">{body}</a:tblStyle>"));
            }
        }
    }
    out + "</a:tblStyleLst>"
}

fn style(id: &str) -> Option<String> {
    let mut lines = ALL.lines().skip_while(|l| !(l.starts_with("= ") && l.ends_with(id)));
    let accent = lines.next()?.split(' ').nth(1)?.parse().unwrap_or(1);
    let regions: Vec<(&str, &str)> = lines.skip_while(|l| l.starts_with('=')).map_while(|l| l.split_once(": ")).collect();
    let find = |name: &str| regions.iter().find(|r| r.0 == name).map(|r| region(r.1, accent));
    let mut out = find("behind").map(|[_, _, paint]| format!("<a:tblBg>{paint}</a:tblBg>")).unwrap_or_default();
    for (name, tag) in REGIONS {
        let Some([letters, lines, paint]) = find(name) else { continue };
        out.push_str(&format!("<a:{tag}>{letters}<a:tcStyle><a:tcBdr>{lines}</a:tcBdr>{paint}</a:tcStyle></a:{tag}>"));
    }
    Some(out)
}

/// What a region says of its letters, of its lines and of what is under them.
fn region(says: &str, accent: u8) -> [String; 3] {
    let (mut bold, mut color, mut lines, mut paint) = ("", String::new(), String::new(), String::new());
    let mut edges: Vec<(char, &str)> = Vec::new();
    for item in says.split(", ") {
        match item.split_once(' ') {
            None => bold = " b=\"on\"",
            Some(("text", c)) => color = scheme(c, accent),
            Some(("fill", "none")) => paint.push_str("<a:fill><a:noFill/></a:fill>"),
            Some(("fill", c)) => {
                let own = || format!("<a:fill><a:solidFill>{}</a:solidFill></a:fill>", scheme(c, accent));
                paint.push_str(&of_theme("fillRef", c, accent).unwrap_or_else(own));
            }
            Some(("effect", c)) => paint.extend(of_theme("effectRef", c, accent)),
            Some((sides, line)) => edges.extend(sides.chars().map(|s| (s, line))),
        }
    }
    for (side, tag) in EDGES {
        let Some((_, line)) = edges.iter().find(|e| e.0 == side) else { continue };
        lines.push_str(&format!("<a:{tag}>{}</a:{tag}>", stroke(line, accent)));
    }
    let letters = if bold.is_empty() && color.is_empty() {
        String::new()
    } else {
        let font = if color.is_empty() { "" } else { "<a:fontRef idx=\"minor\"/>" };
        format!("<a:tcTxStyle{bold}>{font}{color}</a:tcTxStyle>")
    };
    [letters, lines, paint]
}

fn stroke(says: &str, accent: u8) -> String {
    let Some((width, color)) = says.split_once(':') else { return "<a:ln><a:noFill/></a:ln>".into() };
    of_theme("lnRef", says, accent).unwrap_or_else(|| {
        let (kind, points) = width.strip_prefix("double").map_or(("sng", width), |w| ("dbl", w));
        let width = points.parse::<u32>().unwrap_or(1) * 12_700;
        format!("<a:ln w=\"{width}\" cmpd=\"{kind}\"><a:solidFill>{}</a:solidFill></a:ln>", scheme(color, accent))
    })
}

/// One of the looks that the theme has by number.
fn of_theme(tag: &str, says: &str, accent: u8) -> Option<String> {
    let (number, color) = says.strip_prefix("theme")?.split_once(':')?;
    Some(format!("<a:{tag} idx=\"{number}\">{}</a:{tag}>", scheme(color, accent)))
}

fn scheme(says: &str, accent: u8) -> String {
    let at = says.find(['~', '_', '%']).unwrap_or(says.len());
    let (name, change) = says.split_at(at);
    let name = match name {
        "accent" => format!("accent{accent}"),
        "next" => format!("accent{}", accent + 1),
        other => other.into(),
    };
    let change = change.split_at_checked(1).map_or(String::new(), |(kind, value)| {
        let kind = [("~", "tint"), ("_", "shade"), ("%", "alpha")].iter().find(|k| k.0 == kind).map_or("tint", |k| k.1);
        format!("<a:{kind} val=\"{value}000\"/>")
    });
    format!("<a:schemeClr val=\"{name}\">{change}</a:schemeClr>")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_style_is_well_formed_and_says_all_of_its_line() {
        let ids: Vec<&str> = ALL.lines().filter(|l| l.starts_with("= ")).filter_map(|l| l.split(' ').nth(2)).collect();
        assert_eq!(ids.len(), 74);
        let slide: String = ids.iter().map(|i| format!("<a:tableStyleId>{{{i}}}</a:tableStyleId>")).collect();
        let text = named_in(&slide);
        crate::deck::parse("", &text).unwrap();
        assert_eq!(text.matches("<a:tblStyle ").count(), ids.len());
        assert_eq!(text.matches("<a:wholeTbl>").count(), ids.len());
        for line in ALL.lines().filter(|l| !l.starts_with(['#', '=']) && !l.is_empty()) {
            let name = line.split(": ").next().unwrap();
            assert!(name == "behind" || REGIONS.iter().any(|r| r.0 == name), "{line}");
        }
    }

    #[test]
    fn a_style_takes_the_accent_of_its_name() {
        let one = style("5C22544A-7EE6-4342-B048-85BDC9FD1C3A").unwrap();
        let six = style("93296810-A885-4BE3-A3E7-6D5BEEA58F35").unwrap();
        assert!(one.contains("<a:schemeClr val=\"accent1\"><a:tint val=\"20000\"/></a:schemeClr>") && !one.contains("accent6"));
        assert_eq!(one.replace("accent1", "accent6"), six);
        assert_eq!(style("00000000-0000-0000-0000-000000000000"), None);
    }
}
