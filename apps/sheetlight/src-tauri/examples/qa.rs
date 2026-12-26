//! Headless driver for `tools/excel-qa`: opens, edits and saves workbooks through the
//! engine actor, the same path as the app, without a window.
//!
//!     cargo run --example qa -- jobs.json results.json
//!
//! `jobs.json` is an array of `{"in", "out"?, "steps"?, "dump"?}`. A step is an array of
//! engine operations (one undo step), `"undo"` or `"redo"`. Operations use the wire format
//! of the contract, except that a sheet may be given by name or, as `"#0"`, by position.

#[allow(dead_code)]
#[path = "../tests/common/actor.rs"]
mod actor;

use std::path::Path;
use std::time::Instant;

use actor::Actor;
use serde_json::{json, Value};
use sheetlight_lib::engine::types::*;

/// Replaces sheet names and positions by the ids the engine gave them.
fn resolve_sheets(value: &mut Value, sheets: &[SheetMeta]) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map.iter_mut() {
                let id = inner.as_str().filter(|_| key == "sheet").and_then(|name| match name.strip_prefix('#').and_then(|n| n.parse::<usize>().ok()) {
                    Some(index) => sheets.get(index),
                    None => sheets.iter().find(|s| s.name == name),
                }).map(|s| s.id);
                match id {
                    Some(id) => *inner = json!(id),
                    None => resolve_sheets(inner, sheets),
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|item| resolve_sheets(item, sheets)),
        _ => {}
    }
}

fn dump(actor: &Actor, info: &DocumentInfo) -> Value {
    let mut sheets = Vec::new();
    for meta in &info.sheets {
        let used = actor.sheet_info(info.doc, meta.id).used_range;
        let mut cells = Vec::new();
        if let Some(used) = used {
            for row in used.r0..=used.r1 {
                for col in used.c0..=used.c1 {
                    let cell = actor.cell(info.doc, meta.id, row, col);
                    if cell.value != CellValue::Empty || !cell.input.is_empty() {
                        cells.push(json!({"row": row, "col": col, "cell": cell}));
                    }
                }
            }
        }
        sheets.push(json!({"name": meta.name, "cells": cells}));
    }
    json!(sheets)
}

fn run(actor: &Actor, job: &Value) -> Result<Value, String> {
    let text = |key: &str| job.get(key).and_then(Value::as_str);
    let input = text("in").ok_or("missing `in`")?;
    let started = Instant::now();
    let info = actor.open(Path::new(input)).map_err(|e| format!("open: {e}"))?;
    let open_ms = started.elapsed().as_secs_f64() * 1000.0;
    let outcome = edit_and_save(actor, job, &info).map(|mut result| {
        result["openMs"] = json!(open_ms);
        result["warnings"] = json!(info.warnings);
        result
    });
    actor.close(info.doc);
    outcome
}

fn edit_and_save(actor: &Actor, job: &Value, info: &DocumentInfo) -> Result<Value, String> {
    let mut clip = 0;
    for step in job.get("steps").and_then(Value::as_array).into_iter().flatten() {
        match step.as_str() {
            Some("undo") => drop(actor.undo(info.doc)),
            Some("redo") => drop(actor.redo(info.doc)),
            Some(other) => return Err(format!("unknown step {other}")),
            None if step.get("copy").is_some() => {
                let mut what = step["copy"].clone();
                resolve_sheets(&mut what, &actor.info(info.doc).sheets);
                let sheet = serde_json::from_value(what["sheet"].clone()).map_err(|e| format!("copy: {e}"))?;
                let range = serde_json::from_value(what["range"].clone()).map_err(|e| format!("copy: {e}"))?;
                let doc = info.doc;
                clip = actor.call(move |state| state.copy(doc, sheet, range)).map_err(|e| format!("copy: {e}"))?.clip_id;
            }
            None => {
                let mut ops = step.clone();
                for op in ops.as_array_mut().into_iter().flatten().filter(|op| op["type"] == "paste") {
                    op["source"]["clipId"] = json!(clip);
                }
                resolve_sheets(&mut ops, &actor.info(info.doc).sheets);
                let ops: Vec<EngineOp> = serde_json::from_value(ops).map_err(|e| format!("ops: {e}"))?;
                actor.apply(info.doc, ops).map_err(|e| format!("apply: {e}"))?;
            }
        }
    }
    let mut result = json!({});
    if let Some(out) = job.get("out").and_then(Value::as_str) {
        let started = Instant::now();
        let options = SaveOptions { format: SaveFormat::Xlsx, sheet: None, csv: None, agreed: Vec::new() };
        let saved = actor.save(info.doc, Path::new(out), options).map_err(|e| format!("save: {e}"))?;
        result["saveMs"] = json!(started.elapsed().as_secs_f64() * 1000.0);
        result["lost"] = json!(saved.lost);
    }
    if let Some(path) = job.get("dump").and_then(Value::as_str) {
        let cells = dump(actor, &actor.info(info.doc));
        std::fs::write(path, cells.to_string()).map_err(|e| format!("dump: {e}"))?;
    }
    Ok(result)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [jobs, results] = args.as_slice() else {
        eprintln!("usage: qa <jobs.json> <results.json>");
        std::process::exit(2);
    };
    let jobs: Vec<Value> = serde_json::from_slice(&std::fs::read(jobs).expect("read jobs")).expect("parse jobs");
    let actor = Actor::start();
    let out: Vec<Value> = jobs
        .iter()
        .map(|job| {
            // The engine survives a panic of one job, and so does this loop.
            let run = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&actor, job)));
            match run {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => json!({"error": error}),
                Err(_) => json!({"error": "panic"}),
            }
        })
        .collect();
    std::fs::write(results, json!(out).to_string()).expect("write results");
}
