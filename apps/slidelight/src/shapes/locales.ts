import { registerMessages } from "@/app/i18n";

const es = {
  gallery: "Formas", find: "Buscar una forma", text: "Cuadro de texto", nothing: "Ninguna forma con ese nombre",
  lines: "Líneas y flechas", rectangles: "Rectángulos", basic: "Formas básicas", arrows: "Flechas de bloque", flow: "Diagrama de flujo", callouts: "Bocadillos", stars: "Estrellas",
  wordsText: "caja, letras, escribir", wordsLines: "línea, flecha, conector, trazo", wordsRectangles: "rectángulo, cuadrado, caja, forma", wordsBasic: "forma, figura", wordsArrows: "flecha, dirección", wordsFlow: "diagrama, flujo, proceso", wordsCallouts: "globo, llamada, viñeta, diálogo", wordsStars: "estrella, destacado",
  line: "Línea", arrow: "Línea con flecha", doubleArrow: "Línea con dos flechas", elbow: "Conector en ángulo", elbowArrow: "Conector en ángulo con flecha", curve: "Conector curvo", curveArrow: "Conector curvo con flecha",
  rect: "Rectángulo", roundRect: "Rectángulo redondeado", snip1Rect: "Rectángulo con esquina cortada", round2SameRect: "Rectángulo redondeado arriba",
  ellipse: "Elipse", triangle: "Triángulo", rtTriangle: "Triángulo rectángulo", parallelogram: "Paralelogramo", trapezoid: "Trapecio", diamond: "Rombo", pentagon: "Pentágono", hexagon: "Hexágono", octagon: "Octágono", plus: "Cruz", donut: "Anillo", can: "Cilindro", cube: "Cubo", cloud: "Nube", heart: "Corazón",
  rightArrow: "Flecha derecha", leftArrow: "Flecha izquierda", upArrow: "Flecha arriba", downArrow: "Flecha abajo", leftRightArrow: "Flecha doble horizontal", upDownArrow: "Flecha doble vertical", homePlate: "Flecha de bloque", chevron: "Cheurón",
  flowChartProcess: "Proceso", flowChartDecision: "Decisión", flowChartTerminator: "Inicio o fin", flowChartInputOutput: "Datos", flowChartDocument: "Documento", flowChartMagneticDisk: "Base de datos",
  wedgeRectCallout: "Bocadillo rectangular", wedgeRoundRectCallout: "Bocadillo redondeado", wedgeEllipseCallout: "Bocadillo ovalado", cloudCallout: "Bocadillo de pensamiento",
  star4: "Estrella de 4 puntas", star5: "Estrella de 5 puntas", star8: "Estrella de 8 puntas", irregularSeal1: "Explosión",
};
const en: Record<keyof typeof es, string> = {
  gallery: "Shapes", find: "Search for a shape", text: "Text box", nothing: "No shape with that name",
  lines: "Lines and arrows", rectangles: "Rectangles", basic: "Basic shapes", arrows: "Block arrows", flow: "Flowchart", callouts: "Callouts", stars: "Stars",
  wordsText: "box, letters, write", wordsLines: "line, arrow, connector, stroke", wordsRectangles: "rectangle, square, box, shape", wordsBasic: "shape, figure", wordsArrows: "arrow, direction", wordsFlow: "diagram, flow, process", wordsCallouts: "balloon, speech, bubble, dialogue", wordsStars: "star, highlight",
  line: "Line", arrow: "Line with arrow", doubleArrow: "Line with two arrows", elbow: "Elbow connector", elbowArrow: "Elbow connector with arrow", curve: "Curved connector", curveArrow: "Curved connector with arrow",
  rect: "Rectangle", roundRect: "Rounded rectangle", snip1Rect: "Snipped rectangle", round2SameRect: "Rectangle with round top",
  ellipse: "Ellipse", triangle: "Triangle", rtTriangle: "Right triangle", parallelogram: "Parallelogram", trapezoid: "Trapezoid", diamond: "Diamond", pentagon: "Pentagon", hexagon: "Hexagon", octagon: "Octagon", plus: "Cross", donut: "Ring", can: "Cylinder", cube: "Cube", cloud: "Cloud", heart: "Heart",
  rightArrow: "Right arrow", leftArrow: "Left arrow", upArrow: "Up arrow", downArrow: "Down arrow", leftRightArrow: "Left-right arrow", upDownArrow: "Up-down arrow", homePlate: "Arrow block", chevron: "Chevron",
  flowChartProcess: "Process", flowChartDecision: "Decision", flowChartTerminator: "Start or end", flowChartInputOutput: "Data", flowChartDocument: "Document", flowChartMagneticDisk: "Database",
  wedgeRectCallout: "Rectangular callout", wedgeRoundRectCallout: "Rounded callout", wedgeEllipseCallout: "Oval callout", cloudCallout: "Thought bubble",
  star4: "4-point star", star5: "5-point star", star8: "8-point star", irregularSeal1: "Explosion",
};
declare module "@/app/i18n" {
  interface Messages { shapes: typeof es }
}
registerMessages("shapes", { es, en });
