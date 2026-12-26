//! What decks made by others bring, on 12-foreign.pptx. Each rule was measured against PowerPoint.

use pptx::Deck;

fn deck() -> Deck {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/12-foreign.pptx");
    Deck::open(std::fs::read(file).unwrap()).unwrap()
}

/// The shapes of a slide, one drawing each.
fn shapes(index: usize) -> Vec<String> {
    let html = deck().section(index, "").unwrap();
    html.split("<div class=\"s\"").skip(1).map(str::to_string).collect()
}

fn texts(svg: &str) -> Vec<&str> {
    svg.split("</text>").filter_map(|t| t.rsplit_once('>')).map(|t| t.1).filter(|t| !t.is_empty()).collect()
}

#[test]
fn every_common_chart_is_drawn() {
    let (first, second) = (shapes(0), shapes(1));
    let charts: Vec<&String> = first.iter().chain(&second).collect();
    assert_eq!(charts.len(), 8);
    for (i, chart) in charts.iter().enumerate() {
        assert_eq!(chart.contains("class=\"chart\""), i != 7, "chart {}", i + 1);
    }
    // The radar has a box in its place, which says its kind and has no words, and is counted.
    assert!(charts[7].contains("<div class=\"x0\" data-lacks=\"radar\"></div>"));
    let deck = deck();
    assert_eq!([0, 1, 2].map(|i| deck.lacks(i).unwrap().objects), [vec![], vec!["radar".to_string()], vec![]]);
}

#[test]
fn a_chart_says_its_title_its_values_and_its_names() {
    let charts = shapes(0);
    let said = texts(&charts[0]);
    for word in ["Sales by quarter", "First", "Fourth", "Gamma", "4.3", "2.5", "6", "0"] {
        assert!(said.contains(&word), "{word} not in {said:?}");
    }
    // The axis ends at 6 and goes one by one, as PowerPoint decides.
    assert!(!said.contains(&"7"));
    // In parts of the whole, it goes from 0 to 1.
    let parts = texts(&charts[1]);
    assert!(parts.contains(&"0.2") && parts.contains(&"1"), "{parts:?}");
}

#[test]
fn percentages_add_up_to_a_hundred() {
    // 58.57, 22.86, 10 and 8.57: rounded one by one they would add up to 101.
    let pie = &shapes(1)[0];
    let shares: Vec<&str> = texts(pie).into_iter().filter(|t| t.ends_with('%')).collect();
    assert_eq!(shares, ["58%", "23%", "10%", "9%"]);
}

#[test]
fn a_table_takes_a_style_that_the_file_only_names() {
    let table = &shapes(2)[0];
    let rows: Vec<&str> = table.split("<tr").skip(1).collect();
    assert_eq!(rows.len(), 4);
    assert!(rows[0].contains("background:#4472c4") && rows[0].contains("color:#ffffff"));
    // The line over the totals is of the last row, and the cells above it have to know.
    assert!(rows[2].contains("border-bottom:5px double #4472c4"));
    assert!(rows[3].contains("border-top:5px double #4472c4") && rows[3].contains("font-weight:700"));
}

#[test]
fn a_font_that_is_missing_has_a_similar_one_and_is_named() {
    let lacks = deck().lacks(2).unwrap();
    assert!(lacks.fonts.contains(&"Slidelight Unknown".to_string()), "{:?}", lacks.fonts);
    assert!(deck().lacks(0).unwrap().fonts.iter().all(|f| f != "Slidelight Unknown"));
}

#[test]
fn an_underline_stays_in_its_words() {
    let text = &shapes(2)[4];
    let rest = text.split("<span").find(|s| s.contains("and not this")).unwrap();
    assert!(!rest.contains("underline"));
    let (paragraph, _) = text.split_once("<span").unwrap();
    assert!(!paragraph.contains("underline"));
    assert!(text.contains("underline"));
}

#[test]
fn soft_edges_go_inwards() {
    // Ten points: the middle of the edge is at 8.75 and it is 3.3 wide, in pixels here.
    let soft = &deck().section(2, "").unwrap();
    assert!(soft.contains("operator=\"erode\" radius=\"11.67\"") && soft.contains("stdDeviation=\"4.4\""));
}

#[test]
fn a_text_after_a_tab_starts_at_its_stop() {
    let text = &shapes(2)[1];
    // At 150 and 360 points, the second one for what ends there. The last text needs no box.
    assert_eq!(text.matches("class=\"w\"").count(), 4);
    assert!(text.contains("min-width:200px"));
}

#[test]
fn what_is_drawn_simpler_is_said_by_the_slide_that_has_it() {
    let of = |name: &str| {
        let deck = Deck::open(std::fs::read(format!("{}/tests/fixtures/{name}.pptx", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        (0..deck.slides().unwrap().len()).map(|i| deck.lacks(i).unwrap().simpler).collect::<Vec<_>>()
    };
    assert!(of("01-text").iter().all(Vec::is_empty));
    let drawing = of("03-drawing");
    assert_eq!(drawing.iter().filter(|s| s.contains(&"pattern".to_string())).count(), 1, "{drawing:?}");
}
