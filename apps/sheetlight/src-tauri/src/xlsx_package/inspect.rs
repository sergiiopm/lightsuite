//! `inspect`: fidelity scan of the original package on open.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::engine::types::{CellRange, ChartSpec, EngineResult, FidelityFeature, FidelityWarning, OnSave};

use super::drawing::{self, AnchorKind};
use super::package::{self, Package, REL_CHART, REL_DRAWING};
use super::{a1, patch, xml, FileCriteria, FileFilter, FileChart, OriginalPackage};

#[derive(Default)]
struct Counts(BTreeMap<(u8, u8), u32>);

impl Counts {
    fn add(&mut self, feature: FidelityFeature, on_save: OnSave, n: u32) {
        if n > 0 {
            *self.0.entry((feature as u8, on_save as u8)).or_default() += n;
        }
    }

    fn into_warnings(self) -> Vec<FidelityWarning> {
        const FEATURES: [FidelityFeature; 15] = [
            FidelityFeature::Charts,
            FidelityFeature::Images,
            FidelityFeature::Shapes,
            FidelityFeature::Comments,
            FidelityFeature::DataValidation,
            FidelityFeature::AutoFilter,
            FidelityFeature::ConditionalFormatting,
            FidelityFeature::PivotTables,
            FidelityFeature::Tables,
            FidelityFeature::Macros,
            FidelityFeature::ExternalLinks,
            FidelityFeature::Sparklines,
            FidelityFeature::Slicers,
            FidelityFeature::ChartSheets,
            FidelityFeature::Other,
        ];
        const SAVES: [OnSave; 3] = [OnSave::Preserved, OnSave::Editable, OnSave::Lost];
        self.0
            .into_iter()
            .map(|((f, s), count)| FidelityWarning { feature: FEATURES[f as usize], on_save: SAVES[s as usize], count, cells: Vec::new() })
            .collect()
    }
}

pub fn inspect(bytes: &[u8]) -> EngineResult<(OriginalPackage, Package)> {
    let bytes = Arc::new(bytes.to_vec());
    let package = Package::read_shared(bytes.clone())?;
    let mut out = scan(&package);
    out.dates_from_1904 = patch::dates_from_1904(&package);
    out.bytes = bytes;
    Ok((out, package))
}

/// What the engine does not load. Nothing is lost on save (see `patch`): the warnings only say
/// what there is and whether Sheetlight can edit it.
pub fn scan(package: &Package) -> OriginalPackage {
    let mut counts = Counts::default();
    let mut out = OriginalPackage::default();
    let mut next_chart_id = 1;

    workbook_level(package, &mut counts);

    for (index, (_, path)) in package.worksheets().into_iter().enumerate() {
        let Some(text) = package.view(&path) else { continue };
        // Depth 1 only: `sheetData` can hold millions of cells.
        let elems = xml::elements_upto(&text, 1);
        let Some(root) = xml::root(&elems) else { continue };
        let mut validations: Vec<CellRange> = Vec::new();

        for child in xml::children(&elems, &root) {
            let local = child.local();
            if local == "sheetData" {
                continue;
            }
            let fragment = child.text(&text);
            let sub = xml::elements(fragment);
            let Some(top) = xml::root(&sub) else { continue };
            match local {
                "dataValidations" => {
                    for dv in xml::children(&sub, &top).filter(|e| e.local() == "dataValidation") {
                        validations.extend(dv.attr("sqref").map(|s| a1::parse_sqref(&s)).unwrap_or_default());
                        counts.add(FidelityFeature::DataValidation, OnSave::Preserved, 1);
                    }
                }
                "autoFilter" => {
                    if let Some(filter) = filter(&sub, &top) {
                        out.auto_filters.push((index, filter));
                        counts.add(FidelityFeature::AutoFilter, OnSave::Editable, 1);
                    }
                }
                "conditionalFormatting" => counts.add(FidelityFeature::ConditionalFormatting, OnSave::Editable, 1),
                "oleObjects" | "controls" => {
                    let n = xml::children(&sub, &top).count().max(1) as u32;
                    counts.add(FidelityFeature::Other, OnSave::Preserved, n);
                }
                "extLst" => {
                    for ext in xml::children(&sub, &top).filter(|e| e.local() == "ext") {
                        let sparklines = xml::descendants(&sub, ext, "sparklineGroup").count() as u32;
                        counts.add(FidelityFeature::Sparklines, OnSave::Preserved, sparklines);
                        for dv in xml::descendants(&sub, ext, "dataValidation") {
                            counts.add(FidelityFeature::DataValidation, OnSave::Preserved, 1);
                            if let Some(sqref) = xml::child_text(fragment, &sub, dv, "sqref") {
                                validations.extend(a1::parse_sqref(sqref));
                            }
                        }
                        let x14_cf = xml::descendants(&sub, ext, "conditionalFormatting").count() as u32;
                        counts.add(FidelityFeature::ConditionalFormatting, OnSave::Editable, x14_cf);
                        let slicers = xml::descendants(&sub, ext, "slicer").count() as u32 + xml::descendants(&sub, ext, "timelineRef").count() as u32;
                        counts.add(FidelityFeature::Slicers, OnSave::Preserved, slicers);
                    }
                }
                _ => {}
            }
        }
        if !validations.is_empty() {
            out.data_validations.push((index, validations));
        }

        let sheet_rels = package.rels(&path);
        for rel in sheet_rels.iter().filter(|r| !r.external) {
            let target = package::resolve_target(&path, &rel.target);
            let t = rel.rel_type.as_str();
            if t.ends_with("/pivotTable") {
                counts.add(FidelityFeature::PivotTables, OnSave::Preserved, 1);
            } else if t.ends_with("/table") {
                counts.add(FidelityFeature::Tables, OnSave::Preserved, 1);
                let Some(text) = package.text(&target) else { continue };
                let elems = xml::elements(&text);
                let Some(root) = xml::root(&elems).filter(|r| r.attr("headerRowCount").as_deref() != Some("0")) else { continue };
                let filter = xml::children(&elems, &root).find(|e| e.local() == "autoFilter").and_then(|e| filter(&elems, e));
                if let Some(filter) = filter {
                    out.table_filters.push((index, target, filter));
                }
            } else if t.ends_with("/comments") {
                let n = package.text(&target).map(|c| xml::elements(&c).iter().filter(|e| e.local() == "comment").count()).unwrap_or(0);
                counts.add(FidelityFeature::Comments, OnSave::Editable, n as u32);
            }
        }

        // Drawing: classify anchors, model charts.
        let Some(rel) = sheet_rels.iter().find(|r| r.rel_type == REL_DRAWING && !r.external) else { continue };
        let part = package::resolve_target(&path, &rel.target);
        let Some(dxml) = package.text(&part) else { continue };
        let drels = package.rels(&part);
        let anchors = drawing::parse(&dxml, |id| drels.iter().find(|r| r.id == id && r.rel_type == REL_CHART && !r.external).map(|r| package::resolve_target(&part, &r.target)));
        for (position, anchor) in anchors.iter().enumerate() {
            match anchor.kind {
                AnchorKind::Chart => {
                    let draft = anchor.chart.as_ref().and_then(|c| package.text(&c.path)).and_then(|x| crate::charts::parse_chart_xml(&x).ok().flatten());
                    if let Some(mut draft) = draft {
                        draft.sheet = 0;
                        draft.anchor = drawing::chart_anchor(&dxml, anchor);
                        out.charts.push(FileChart { sheet: index, anchor: position, spec: ChartSpec { id: next_chart_id, draft, from_file: true } });
                        next_chart_id += 1;
                    }
                    counts.add(FidelityFeature::Charts, OnSave::Preserved, 1);
                }
                AnchorKind::Image => {
                    let picture = drawing::picture(&dxml, anchor, |id| drels.iter().find(|r| r.id == id && !r.external).map(|r| package::resolve_target(&part, &r.target)));
                    out.pictures.extend(picture.map(|p| (index, p)));
                    counts.add(FidelityFeature::Images, OnSave::Preserved, 1);
                }
                AnchorKind::Shape | AnchorKind::Other => counts.add(FidelityFeature::Shapes, OnSave::Preserved, 1),
                // Counted in the sheet.
                AnchorKind::Slicer => {}
            }
        }
    }
    out.warnings = counts.into_warnings();
    out
}

fn filter(elems: &[xml::Elem<'_>], root: &xml::Elem<'_>) -> Option<FileFilter> {
    let range = a1::parse_range(&root.attr("ref")?)?;
    let (mut columns, mut no_button) = (Vec::new(), Vec::new());
    for column in xml::children(elems, root).filter(|e| e.local() == "filterColumn") {
        let Some(id) = column.attr("colId").and_then(|v| v.parse::<u32>().ok()) else { continue };
        let on = |name: &str| matches!(column.attr(name).as_deref(), Some("1" | "true"));
        if on("hiddenButton") || matches!(column.attr("showButton").as_deref(), Some("0" | "false")) {
            no_button.push(range.c0 + id);
        }
        if xml::children(elems, column).next().is_none() {
            continue;
        }
        let list = xml::children(elems, column).find(|e| e.local() == "filters");
        let criteria = list.map(|list| {
            let number = |e: &xml::Elem<'_>, name: &str| e.attr(name).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
            FileCriteria {
                values: xml::children(elems, list).filter(|e| e.local() == "filter").filter_map(|e| e.attr("val")).map(|v| v.into_owned()).collect(),
                blank: matches!(list.attr("blank").as_deref(), Some("1" | "true")),
                dates: xml::children(elems, list).filter(|e| e.local() == "dateGroupItem").map(|e| (number(e, "year") as i32, number(e, "month"), number(e, "day"))).collect(),
            }
        });
        columns.push((range.c0 + id, criteria));
    }
    Some(FileFilter { range, columns, no_button })
}

/// Workbook-level features: macros, external links, pivot caches, slicers,
/// chartsheets and other sheet kinds.
fn workbook_level(package: &Package, counts: &mut Counts) {
    let workbook = package.workbook_path();
    let rels = package.rels(&workbook);
    let has_vba = rels.iter().any(|r| r.rel_type.ends_with("/vbaProject")) || package.names().any(|n| n.eq_ignore_ascii_case("xl/vbaProject.bin"));
    counts.add(FidelityFeature::Macros, OnSave::Preserved, u32::from(has_vba));
    let external = rels.iter().filter(|r| r.rel_type.ends_with("/externalLink")).count() as u32;
    counts.add(FidelityFeature::ExternalLinks, OnSave::Preserved, external);
    if let Some(text) = package.text(&workbook) {
        let elems = xml::elements(&text);
        for sheet in elems.iter().filter(|e| e.local() == "sheet" && e.depth == 2) {
            let Some(id) = sheet.attr("r:id") else { continue };
            let Some(rel) = rels.iter().find(|r| r.id == id) else { continue };
            if rel.rel_type.ends_with("/chartsheet") {
                counts.add(FidelityFeature::ChartSheets, OnSave::Preserved, 1);
            } else if !rel.rel_type.ends_with("/worksheet") {
                counts.add(FidelityFeature::Other, OnSave::Preserved, 1);
            }
        }
    }
}
