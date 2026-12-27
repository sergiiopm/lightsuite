//! A conditional format as Excel writes it, and back. The formulas and the values are here those of
//! the file; `format_rules.rs` has them as they are typed.

use super::display;
use super::conditional::{border_name, Dress};
use super::validate::Value;
use crate::engine::types::*;
use crate::xlsx_package::patch::formats::half_link;
use crate::xlsx_package::{a1, xml};

/// What a formula says when it is only a value.
pub(super) fn literal(raw: &str) -> Option<Value> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Some(Value::Number(0.0));
    }
    if let Some(n) = display::parse_plain_number(raw) {
        return Some(Value::Number(n));
    }
    if let Some(inner) = raw.strip_prefix('"').and_then(|r| r.strip_suffix('"')).filter(|_| raw.len() > 1) {
        return (!inner.replace("\"\"", "").contains('"')).then(|| Value::Text(inner.replace("\"\"", "\"")));
    }
    match raw.to_ascii_uppercase().as_str() {
        "TRUE" => Some(Value::Bool(true)),
        "FALSE" => Some(Value::Bool(false)),
        upper => display::is_error_code(upper).then_some(Value::Error),
    }
}

/// A text as a formula says it.
pub(super) fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\"\""))
}

/// The places of a character outside the texts and the parentheses.
fn outside(formula: &str, wanted: char) -> Vec<usize> {
    let (mut inside, mut depth, mut out) = (false, 0, Vec::new());
    for (at, c) in formula.char_indices() {
        match c {
            '"' => inside = !inside,
            _ if inside => {}
            c if c == wanted && depth == 0 => out.push(at),
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
    }
    out
}

/// What a rule about texts looks for, out of its formula.
fn needle(operator: &str, formula: &str) -> Option<String> {
    if operator.contains("ontains") {
        let start = formula.find("SEARCH(")? + "SEARCH(".len();
        let rest = &formula[start..];
        let at = *outside(rest, ',').first()?;
        return Some(rest[..at].trim().to_string());
    }
    let at = *outside(formula, '=').last()?;
    Some(formula[at + 1..].trim().to_string())
}

/// What a `cfRule` looks at. Bars and icons are read in `marks.rs`, and the colors of a scale apart.
pub(super) fn kind_of(text: &str, elems: &[xml::Elem<'_>], rule: &xml::Elem<'_>) -> FormatKind {
    let formulas: Vec<String> = xml::children(elems, rule).filter(|e| matches!(e.local(), "formula" | "f")).map(|e| xml::unescape(e.inner(text)).trim().to_string()).collect();
    let first = || formulas.first().cloned().unwrap_or_default();
    let says = |name: &str, default: bool| rule.attr(name).map_or(default, |v| matches!(&*v, "1" | "true"));
    let number = |name: &str| rule.attr(name).and_then(|v| v.parse::<u32>().ok());
    let name = rule.attr("type").map(|v| v.into_owned()).unwrap_or_default();
    match name.as_str() {
        "cellIs" => {
            let operator = rule.attr("operator").map_or_else(|| "equal".to_string(), |v| v.into_owned());
            FormatKind::Cell { operator, values: formulas }
        }
        "containsText" | "notContainsText" | "beginsWith" | "endsWith" => {
            let operator = match name.as_str() {
                "containsText" => "contains",
                "notContainsText" => "notContains",
                other => other,
            };
            let said = || rule.attr("text").map(|t| quoted(&t));
            // The formula is what counts. When it is another one, it is worked out as it is.
            match needle(operator, &first()).or_else(said) {
                Some(value) => FormatKind::Text { operator: operator.to_string(), value },
                None => FormatKind::Formula { formula: first() },
            }
        }
        "timePeriod" => FormatKind::Date { period: rule.attr("timePeriod").map(|v| v.into_owned()).unwrap_or_default() },
        "duplicateValues" => FormatKind::Repeated { unique: false },
        "uniqueValues" => FormatKind::Repeated { unique: true },
        "containsBlanks" => FormatKind::Blank { not: false },
        "notContainsBlanks" => FormatKind::Blank { not: true },
        "containsErrors" => FormatKind::Error { not: false },
        "notContainsErrors" => FormatKind::Error { not: true },
        "top10" => FormatKind::Top { bottom: says("bottom", false), percent: says("percent", false), rank: number("rank").unwrap_or(10) },
        "aboveAverage" => FormatKind::Average { below: !says("aboveAverage", true), equal: says("equalAverage", false), deviations: number("stdDev").unwrap_or(0) },
        "expression" => FormatKind::Formula { formula: first() },
        "colorScale" => FormatKind::Scale { stops: Vec::new() },
        _ => FormatKind::Other { name },
    }
}

const PERIODS: [&str; 10] = ["yesterday", "today", "tomorrow", "last7Days", "lastWeek", "thisWeek", "nextWeek", "lastMonth", "thisMonth", "nextMonth"];
const COMPARISONS: [&str; 8] = ["greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "equal", "notEqual", "between", "notBetween"];

/// The formula that Excel writes with a period.
fn period_formula(period: &str, cell: &str) -> String {
    let month = |by: &str| {
        let day = if by.is_empty() { "TODAY()".to_string() } else { format!("EDATE(TODAY(),{by})") };
        format!("AND(MONTH({cell})=MONTH({day}),YEAR({cell})=YEAR({day}))")
    };
    match period {
        "yesterday" => format!("FLOOR({cell},1)=TODAY()-1"),
        "today" => format!("FLOOR({cell},1)=TODAY()"),
        "tomorrow" => format!("FLOOR({cell},1)=TODAY()+1"),
        "last7Days" => format!("AND(TODAY()-FLOOR({cell},1)<=6,FLOOR({cell},1)<=TODAY())"),
        "lastWeek" => format!("AND(TODAY()-ROUNDDOWN({cell},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN({cell},0)<(WEEKDAY(TODAY())+7))"),
        "thisWeek" => format!("AND(TODAY()-ROUNDDOWN({cell},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN({cell},0)-TODAY()<=7-WEEKDAY(TODAY()))"),
        "nextWeek" => format!("AND(ROUNDDOWN({cell},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN({cell},0)-TODAY()<(15-WEEKDAY(TODAY())))"),
        "lastMonth" => month("0-1"),
        "nextMonth" => month("0+1"),
        _ => month(""),
    }
}

fn argb(color: &str) -> String {
    format!("FF{}", color.trim_start_matches('#').to_ascii_uppercase())
}

fn is_color(color: &str) -> bool {
    color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// A rule ready to be written.
#[derive(Debug, Clone, Default)]
pub(super) struct Written {
    pub rule: String,
    /// The half of Excel 2010.
    pub half: Option<String>,
}

/// A limit, in the sheet or (with `new`) in its extensions.
fn limit(limit: &FormatLimit, new: bool, icon: bool) -> String {
    let p = if new { "x14:" } else { "" };
    let kind = match limit.kind.as_str() {
        "autoMin" if !new => "min",
        "autoMax" if !new => "max",
        kind => kind,
    };
    let above = if icon && limit.above { " gte=\"0\"" } else { "" };
    if matches!(kind, "min" | "max" | "autoMin" | "autoMax") {
        return format!("<{p}cfvo type=\"{kind}\"/>");
    }
    let value = xml::escape(&limit.value);
    if new { format!("<x14:cfvo type=\"{kind}\"><xm:f>{value}</xm:f></x14:cfvo>") } else { format!("<cfvo type=\"{kind}\" val=\"{value}\"{above}/>") }
}

/// The text of a rule. `None` when Sheetlight does not make rules like that.
pub(super) fn write(kind: &FormatKind, first: CellAddress, priority: i64, stop: bool, format: Option<u32>, id: &str) -> Option<Written> {
    let cell = a1::cell_name(first.row, first.col);
    let format = format.map(|n| format!(" dxfId=\"{n}\"")).unwrap_or_default();
    let stop = if stop { " stopIfTrue=\"1\"" } else { "" };
    let whole = |attrs: &str, formulas: &[String]| {
        let formulas: String = formulas.iter().map(|f| format!("<formula>{}</formula>", xml::escape(f))).collect();
        let end = if formulas.is_empty() { "/>".to_string() } else { format!(">{formulas}</cfRule>") };
        Some(Written { rule: format!("<cfRule {attrs}{format} priority=\"{priority}\"{stop}{end}"), half: None })
    };
    let drawing = |kind: &str, inside: &str| format!("<cfRule type=\"{kind}\" priority=\"{priority}\">{inside}</cfRule>");
    match kind {
        FormatKind::Cell { operator, values } => {
            let wanted = if operator.ends_with("etween") { 2 } else { 1 };
            if !COMPARISONS.contains(&operator.as_str()) || values.len() != wanted {
                return None;
            }
            whole(&format!("type=\"cellIs\" operator=\"{operator}\""), values)
        }
        FormatKind::Text { operator, value } => {
            let (kind, name) = match operator.as_str() {
                "contains" => ("containsText", "containsText"),
                "notContains" => ("notContainsText", "notContains"),
                "beginsWith" | "endsWith" => (operator.as_str(), operator.as_str()),
                _ => return None,
            };
            let said = match literal(value) {
                Some(Value::Text(t)) => Some(t),
                _ => None,
            };
            let length = said.as_ref().map_or_else(|| format!("LEN({value})"), |t| t.encode_utf16().count().to_string());
            let formula = match operator.as_str() {
                "contains" => format!("NOT(ISERROR(SEARCH({value},{cell})))"),
                "notContains" => format!("ISERROR(SEARCH({value},{cell}))"),
                "beginsWith" => format!("LEFT({cell},{length})={value}"),
                _ => format!("RIGHT({cell},{length})={value}"),
            };
            let text = said.as_deref().unwrap_or(value);
            whole(&format!("type=\"{kind}\" operator=\"{name}\" text=\"{}\"", xml::escape(text)), &[formula])
        }
        FormatKind::Date { period } if PERIODS.contains(&period.as_str()) => whole(&format!("type=\"timePeriod\" timePeriod=\"{period}\""), &[period_formula(period, &cell)]),
        FormatKind::Repeated { unique } => whole(if *unique { "type=\"uniqueValues\"" } else { "type=\"duplicateValues\"" }, &[]),
        FormatKind::Blank { not: false } => whole("type=\"containsBlanks\"", &[format!("LEN(TRIM({cell}))=0")]),
        FormatKind::Blank { not: true } => whole("type=\"notContainsBlanks\"", &[format!("LEN(TRIM({cell}))>0")]),
        FormatKind::Error { not: false } => whole("type=\"containsErrors\"", &[format!("ISERROR({cell})")]),
        FormatKind::Error { not: true } => whole("type=\"notContainsErrors\"", &[format!("NOT(ISERROR({cell}))")]),
        FormatKind::Top { bottom, percent, rank } => {
            let most = if *percent { 100 } else { 1000 };
            let (percent, bottom) = (if *percent { " percent=\"1\"" } else { "" }, if *bottom { " bottom=\"1\"" } else { "" });
            (1..=most).contains(rank).then(|| whole(&format!("type=\"top10\"{percent}{bottom} rank=\"{rank}\""), &[])).flatten()
        }
        FormatKind::Average { below, equal, deviations } => {
            let mut attrs = "type=\"aboveAverage\"".to_string();
            for (on, attr) in [(*below, " aboveAverage=\"0\""), (*equal, " equalAverage=\"1\"")] {
                attrs.push_str(if on { attr } else { "" });
            }
            if *deviations > 0 {
                attrs.push_str(&format!(" stdDev=\"{deviations}\""));
            }
            whole(&attrs, &[])
        }
        FormatKind::Formula { formula } => whole("type=\"expression\"", std::slice::from_ref(formula)),
        FormatKind::Scale { stops } if matches!(stops.len(), 2 | 3) && stops.iter().all(|s| is_color(&s.color)) => {
            let limits: String = stops.iter().map(|s| limit(&s.limit, false, false)).collect();
            let colors: String = stops.iter().map(|s| format!("<color rgb=\"{}\"/>", argb(&s.color))).collect();
            Some(Written { rule: drawing("colorScale", &format!("<colorScale>{limits}{colors}</colorScale>")), half: None })
        }
        FormatKind::Bar { min, max, color, gradient, border, hide_value } if is_color(color) => {
            let hide = if *hide_value { " showValue=\"0\"" } else { "" };
            let rgb = argb(color);
            let old = format!("<dataBar{hide}>{}{}<color rgb=\"{rgb}\"/></dataBar>{}", limit(min, false, false), limit(max, false, false), half_link(id));
            let (edge, edges) = if *border {
                (" border=\"1\"", [format!("<x14:borderColor rgb=\"{rgb}\"/>"), "<x14:negativeBorderColor rgb=\"FFFF0000\"/>".to_string()])
            } else {
                ("", Default::default())
            };
            let plain = if *gradient { "" } else { " gradient=\"0\"" };
            let apart = if *border { " negativeBarBorderColorSameAsPositive=\"0\"" } else { "" };
            let half = format!(
                "<x14:cfRule type=\"dataBar\" id=\"{id}\"><x14:dataBar minLength=\"0\" maxLength=\"100\"{hide}{edge}{plain}{apart}>{}{}{}<x14:negativeFillColor rgb=\"FFFF0000\"/>{}<x14:axisColor rgb=\"FF000000\"/></x14:dataBar></x14:cfRule>",
                limit(min, true, false),
                limit(max, true, false),
                edges[0],
                edges[1],
            );
            Some(Written { rule: drawing("dataBar", &old), half: Some(half) })
        }
        FormatKind::Icons { set, limits, reverse, hide_value } => {
            // The sets that are only of Excel 2010 are written in another way.
            let count = set.chars().next().and_then(|c| c.to_digit(10))? as usize;
            if limits.len() + 1 != count || matches!(set.as_str(), "3Stars" | "3Triangles" | "5Boxes") || !set.chars().all(|c| c.is_ascii_alphanumeric()) {
                return None;
            }
            let hide = if *hide_value { " showValue=\"0\"" } else { "" };
            let turned = if *reverse { " reverse=\"1\"" } else { "" };
            let limits: String = limits.iter().map(|l| limit(l, false, true)).collect();
            Some(Written { rule: drawing("iconSet", &format!("<iconSet iconSet=\"{set}\"{hide}{turned}><cfvo type=\"percent\" val=\"0\"/>{limits}</iconSet>")), half: None })
        }
        _ => None,
    }
}

/// A look as a `<dxf>`. What the old one has and is not in a look stays.
pub(super) fn write_look(look: &FormatLook, old: Option<(&str, &FormatLook)>) -> Option<String> {
    let color = |c: &str| format!("<color rgb=\"{}\"/>", argb(c));
    let switch = |name: &str, on: Option<bool>| on.map(|on| format!("<{name}{}/>", if on { "" } else { " val=\"0\"" })).unwrap_or_default();
    let underline = look.underline.map(|on| if on { "<u/>" } else { "<u val=\"none\"/>" }).unwrap_or_default();
    // In the order of Excel.
    let font = format!(
        "{}{}{}{underline}{}",
        switch("b", look.bold),
        switch("i", look.italic),
        switch("strike", look.strike),
        look.color.as_deref().map(color).unwrap_or_default()
    );
    let fill = look.fill.as_deref().map(|c| format!("<fill><patternFill><bgColor rgb=\"{}\"/></patternFill></fill>", argb(c)));
    let border = look.border.as_ref().map(|b| {
        let side = |name: &str| format!("<{name} style=\"{}\">{}</{name}>", border_name(b.style), color(&b.color));
        format!("<border>{}{}{}{}</border>", side("left"), side("right"), side("top"), side("bottom"))
    });
    let font = (!font.is_empty()).then(|| format!("<font>{font}</font>"));
    let mut parts: Vec<(&str, Option<String>)> = vec![("font", font), ("numFmt", None), ("fill", fill), ("alignment", None), ("border", border), ("protection", None), ("extLst", None)];
    if let Some((text, before)) = old {
        let elems = xml::elements(text);
        let fonts = |l: &FormatLook| (l.color.clone(), l.bold, l.italic, l.underline, l.strike);
        for (name, part) in &mut parts {
            let changed = match *name {
                "font" => fonts(before) != fonts(look),
                "fill" => before.fill != look.fill,
                "border" => before.border != look.border,
                _ => false,
            };
            if !changed {
                *part = elems.iter().find(|e| e.depth == 1 && e.local() == *name).map(|e| e.text(text).to_string());
            }
        }
    }
    let inside: String = parts.into_iter().filter_map(|(_, part)| part).collect();
    (!inside.is_empty()).then(|| format!("<dxf>{inside}</dxf>"))
}

/// What a dress is for the panel, with the colors of the workbook.
pub(super) fn look_of(dress: &Dress, color: impl Fn(&ironcalc_base::types::Color) -> Option<String>) -> FormatLook {
    FormatLook {
        fill: dress.fill.clone().flatten().as_ref().and_then(&color),
        color: dress.color.as_ref().and_then(&color),
        bold: dress.bold,
        italic: dress.italic,
        underline: dress.underline,
        strike: dress.strike,
        border: dress.border.iter().flatten().next().map(|(style, of)| BorderSpec { style: *style, color: of.as_ref().and_then(&color).unwrap_or_else(|| "#000000".to_string()) }),
    }
}

/// A format in English as the file wants it, with the prefix of the newest functions. `full` gives
/// the name of a function there.
pub(super) fn with_prefixes(formula: &str, full: &mut dyn FnMut(&str) -> String) -> String {
    let mut out = String::with_capacity(formula.len());
    let (mut quoted, mut word) = (None, String::new());
    for c in formula.chars() {
        if quoted.is_none() && (c.is_alphanumeric() || matches!(c, '_' | '.')) {
            word.push(c);
            continue;
        }
        if !word.is_empty() {
            out.push_str(&if c == '(' && !word.starts_with('_') { full(&word) } else { word.clone() });
            word.clear();
        }
        match quoted {
            Some(q) if q == c => quoted = None,
            None if matches!(c, '"' | '\'') => quoted = Some(c),
            _ => {}
        }
        out.push(c);
    }
    out.push_str(&word);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn again(kind: &FormatKind) -> FormatKind {
        let written = write(kind, CellAddress { row: 1, col: 1 }, 1, false, Some(0), "{A}").unwrap();
        let elems = xml::elements(&written.rule);
        kind_of(&written.rule, &elems, &elems[0])
    }

    #[test]
    fn rules_are_read_as_they_were_written() {
        let text = |operator: &str, value: &str| FormatKind::Text { operator: operator.into(), value: value.into() };
        for kind in [
            FormatKind::Cell { operator: "between".into(), values: vec!["1".into(), "$D$1*2".into()] },
            text("contains", "\"a,b\"\"c&d\""),
            text("notContains", "$D$1"),
            text("beginsWith", "\"x=1\""),
            text("endsWith", "$D$1"),
            FormatKind::Date { period: "last7Days".into() },
            FormatKind::Repeated { unique: true },
            FormatKind::Blank { not: true },
            FormatKind::Error { not: false },
            FormatKind::Top { bottom: true, percent: true, rank: 15 },
            FormatKind::Average { below: true, equal: true, deviations: 2 },
            FormatKind::Formula { formula: "AND($A1>\"b\",1<2)".into() },
        ] {
            assert_eq!(again(&kind), kind);
        }
    }

    #[test]
    fn what_a_look_does_not_know_stays() {
        let old = "<dxf><font><b/></font><numFmt numFmtId=\"9\" formatCode=\"0%\"/><fill><patternFill><bgColor theme=\"4\"/></patternFill></fill></dxf>";
        let before = FormatLook { bold: Some(true), fill: Some("#4472c4".into()), ..FormatLook::default() };
        let look = FormatLook { italic: Some(true), ..before.clone() };
        assert_eq!(write_look(&before, Some((old, &before))).unwrap(), old);
        assert_eq!(write_look(&look, Some((old, &before))).unwrap(), old.replace("<b/>", "<b/><i/>"));
        assert_eq!(write_look(&FormatLook::default(), None), None);
    }

    #[test]
    fn the_newest_functions_get_their_prefix() {
        let mut full = |name: &str| if name == "IFS" { "_xlfn.IFS".to_string() } else { name.to_string() };
        assert_eq!(with_prefixes("IFS(A1=\"IFS(\",SUM('IFS (x'!A1))", &mut full), "_xlfn.IFS(A1=\"IFS(\",SUM('IFS (x'!A1))");
    }
}
