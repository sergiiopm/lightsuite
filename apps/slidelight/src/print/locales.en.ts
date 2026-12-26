export const print = {
  open: "PDF or print…", words: "export, save as pdf, print, printer, paper, handouts, notes, hand out", title: "PDF or print",
  what: "What comes out", slides: "Slides", slidesHint: "One per page, at its own size", notes: "With notes", notesHint: "The slide, and below what is said",
  handout: "To hand out", handoutHint: "Several per page", per: "Slides per page", lines: "3, with lines to write on",
  hidden: "Include the hidden slide|Include the {count} hidden slides", pages: "1 page|{count} pages", preview: "First page",
  pdf: "Save PDF…", paper: "Print…", working: "Getting ready…", number: "Slide {at}", empty: "Every slide is hidden.",
  file: "PDF", done: "{name} saved.", show: "Show in folder", failed: "The PDF has not been saved. {reason}", paperFailed: "It cannot be printed. {reason}",
  blank: "Slide {list} cannot be drawn and comes out blank.|Slides {list} cannot be drawn and come out blank.",
};
/** What is not drawn, by its kind. */
export const lacks = {
  radar: "Radar chart", stock: "Stock chart", surface: "Surface chart", bubble: "Bubble chart", ofPie: "Pie of pie chart", chart: "Chart", chartex: "Chart of a new kind",
  diagram: "SmartArt", ole: "Embedded object", table: "Table", other: "Object", slide: "The whole slide", layout: "Its layout is missing", theme: "Its theme is missing", picture: "The picture is missing", linked: "Picture linked from outside",
  title: "One slide does not come out complete|{count} slides do not come out complete", why: "Slidelight does not draw this yet and leaves a gap. PowerPoint does show it.", whyMissing: "Some things are not in the file and cannot be shown.", at: "Slide {at}", more: "and one more|and {count} more",
  simpler: "Slidelight still draws some things simpler than PowerPoint, without {features}. Nothing changes in the file.",
  units: "A chart has its numbers in thousands, millions or another unit. Here they show in full and without the name of the unit.",
  no_3d: "the 3D effect",
  no_dataTable: "the data table of the chart",
  no_trendline: "the trendline",
  no_errorBars: "the error bars",
  no_chartLines: "the lines that join the data of the chart",
  no_pattern: "the exact pattern of the fills",
  no_tile: "the picture repeated in tiles",
  no_effect: "the glows, reflections or blurs",
  no_textEffect: "the effects of the letters",
  no_wordArt: "the curve of the WordArt text",
  no_doubleLine: "the double lines",
  no_shape: "the exact outline of some shape",
};
