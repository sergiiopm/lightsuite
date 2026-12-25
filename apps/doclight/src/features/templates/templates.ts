/** The templates. Text in brackets is what the person has to write. */
import { formatDate } from "../insert/dates";
import { br, each, level, p, sheet, strong, table, textWidth, withToc, type Inline, type Language, type Paper, type Template } from "./build";

export const TEMPLATE_IDS = ["blank", "letter", "report", "proposal", "contract", "minutes"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

interface Context { language: Language; paper: Paper; date: string; t: (es: string, en: string) => string }

const letter = ({ t, date, ...context }: Context): Template => {
  const parts = sheet({
    ...context, look: { body: "Georgia", heading: "Georgia", size: 21, line: 288 },
    styles: {
      Title: { run: { size: 34, bold: true, letterSpacing: 0 }, paragraph: { spaceAfter: 40 } },
      Subtitle: { run: { size: 18 }, paragraph: { spaceAfter: 720, borders: { bottom: { style: "single", size: 4, space: 10, color: "BFBFBF" } } } },
      Date: { name: "Date", next: "InsideAddress", quick: true, paragraph: { spaceAfter: 400 } },
      InsideAddress: { name: t("Destinatario", "Inside Address"), next: "Salutation", quick: true, paragraph: { spaceAfter: 400, line: { value: 264, rule: "auto" } } },
      Salutation: { name: "Salutation", next: "Normal", quick: true, paragraph: { spaceAfter: 200 } },
      Closing: { name: "Closing", next: "Signature", quick: true, paragraph: { spaceBefore: 320, spaceAfter: 960, keepNext: true } },
      Signature: { name: "Signature", quick: true, paragraph: { spaceAfter: 0, keepLines: true } },
    },
  });
  return { parts, body: { type: "doc", content: [
    p("Title", t("[Tu nombre o empresa]", "[Your name or company]")),
    p("Subtitle", t("[Calle y número], [código postal y ciudad]  ·  [teléfono]  ·  [correo]", "[Street address], [city and postcode]  ·  [phone]  ·  [email]")),
    p("Date", t(`[Ciudad], ${date}`, date)),
    p("InsideAddress", [t("[Nombre del destinatario]", "[Name of the recipient]"), br, t("[Cargo y empresa]", "[Position and company]"), br, t("[Calle y número]", "[Street address]"), br, t("[Código postal y ciudad]", "[City and postcode]")]),
    p("Salutation", t("Estimado/a [nombre]:", "Dear [name],")),
    p(null, t("Le escribo para [motivo de la carta]. Explica en una o dos frases qué necesitas o qué quieres comunicar, para que se entienda sin leer el resto.", "I am writing to [reason for the letter]. Say in one or two sentences what you need or want to tell, so that it is clear without reading the rest.")),
    p(null, t("Da aquí los detalles que ayuden a decidir, como fechas, cantidades o antecedentes. Un párrafo por idea es suficiente.", "Give here the details that help to decide, such as dates, amounts or background. One paragraph for each idea is enough.")),
    p(null, t("Termina con lo que esperas que ocurra ahora y cuándo. Puede localizarme en [teléfono o correo] para cualquier duda.", "End with what you expect to happen next, and when. You can reach me at [phone or email] with any question.")),
    p("Closing", t("Atentamente,", "Yours sincerely,")),
    p("Signature", [strong(t("[Tu nombre]", "[Your name]")), br, t("[Tu cargo]", "[Your position]")]),
  ] } };
};

const report = ({ t, date, ...context }: Context): Template => {
  const title = t("[Título del informe]", "[Title of the report]");
  const number = { run: { color: "7F7F7F" } };
  const parts = sheet({
    ...context, look: { body: "Segoe UI", heading: "Segoe UI Semibold", size: 20, line: 276 }, footer: title, coverWithoutFooter: true,
    styles: {
      Title: { run: { size: 64 }, paragraph: { spaceBefore: 1500 } },
      Subtitle: { run: { size: 28 } },
      Heading1: { paragraph: { numbering: { numId: "3", level: 0 } } },
      Heading2: { paragraph: { numbering: { numId: "3", level: 1 } } },
      Caption: { name: "caption", next: "Normal", run: { size: 17, color: "595959", italic: false }, paragraph: { spaceBefore: 160, spaceAfter: 80, keepNext: true, line: { value: 252, rule: "auto" } } },
    },
    lists: { 3: [level("decimal", "%1", 560, 560, number), level("decimal", "%1.%2", 560, 560, number)] },
  });
  const h1 = (text: string, attrs = {}) => p("Heading1", text, attrs);
  const body = { type: "doc", content: [
    p("Title", title),
    p("Subtitle", t("[Subtítulo o alcance en una línea]", "[Subtitle or scope in one line]")),
    p(null, [strong(t("[Autor]", "[Author]")), br, t("[Departamento o empresa]", "[Department or company]"), br, date]),
    h1(t("Resumen", "Summary"), { pageBreakBefore: true }),
    p(null, t("Resume en cinco o seis líneas la pregunta, lo que se ha encontrado y lo que recomiendas. Quien solo lea este apartado debe poder decidir.", "Sum up in five or six lines the question, what was found and what you recommend. Someone who reads only this section should be able to decide.")),
    h1(t("Contexto", "Background")),
    p(null, t("Explica por qué se hace el informe, a quién afecta y qué se sabía antes de empezar.", "Explain why the report was made, who it affects and what was known before starting.")),
    p("Heading2", t("Objetivos", "Objectives")),
    ...each("ListBullet", t("[Primera pregunta que responde el informe]", "[First question the report answers]"), t("[Segunda pregunta]", "[Second question]"), t("[Lo que queda fuera del alcance]", "[What is out of scope]")),
    p("Heading2", t("Método", "Method")),
    p(null, t("Indica de dónde salen los datos, de qué fechas son y qué límites tienen.", "Say where the data come from, their dates and their limits.")),
    h1(t("Resultados", "Results")),
    p(null, t("Empieza por el dato que más pesa y apóyalo con una tabla o un gráfico.", "Start with the figure that matters most and support it with a table or a chart.")),
    p("Caption", [t("Tabla ", "Table "), { type: "field", attrs: { kind: "other", instr: `SEQ ${t("Tabla", "Table")} \\* ARABIC` }, content: [{ type: "text", text: "1" }] }, t(". [Qué muestra la tabla]", ". [What the table shows]")]),
    table(textWidth(parts), [
      [t("Indicador", "Measure"), t("Antes", "Before"), t("Ahora", "Now"), t("Cambio", "Change")],
      [t("[Indicador 1]", "[Measure 1]"), "0", "0", "0 %"], [t("[Indicador 2]", "[Measure 2]"), "0", "0", "0 %"], [t("[Indicador 3]", "[Measure 3]"), "0", "0", "0 %"],
    ], { columns: [4, 2, 2, 2], align: [undefined, "right", "right", "right"] }),
    h1(t("Conclusiones", "Conclusions")),
    p(null, t("Di qué significan los resultados, sin repetirlos, y con qué seguridad se puede afirmar.", "Say what the results mean, without repeating them, and how sure you can be.")),
    h1(t("Recomendaciones", "Recommendations")),
    ...each("ListNumber", t("[Acción, responsable y fecha]", "[Action, owner and date]"), t("[Acción, responsable y fecha]", "[Action, owner and date]"), t("[Acción, responsable y fecha]", "[Action, owner and date]")),
  ] };
  return withToc({ body, parts }, t("Contenido", "Contents"), [2, 2, 2, 2, 2, 2, 2]);
};

const proposal = ({ t, date, ...context }: Context): Template => {
  const parts = sheet({
    ...context, look: { body: "Segoe UI", heading: "Segoe UI Semibold", size: 20, line: 280, margins: { left: 1500, right: 1500 } },
    footer: t("Propuesta para [cliente]", "Proposal for [client]"),
    styles: {
      Title: { run: { size: 72, letterSpacing: -14 }, paragraph: { spaceBefore: 0, spaceAfter: 160 } },
      Subtitle: { run: { size: 28 }, paragraph: { spaceAfter: 360 } },
      Heading1: { run: { size: 34 } },
    },
  });
  const width = textWidth(parts);
  const money = (value: string) => t(`${value} €`, context.paper === "letter" ? `$${value}` : `£${value}`);
  return { parts, body: { type: "doc", content: [
    p("Title", t("[Nombre del proyecto]", "[Name of the project]")),
    p("Subtitle", t("Propuesta para [cliente]", "Proposal for [client]")),
    table(width, [
      [t("Preparada por", "Prepared by"), t("Fecha", "Date"), t("Válida hasta", "Valid until")],
      [t("[Tu nombre y empresa]", "[Your name and company]"), date, t("[Fecha]", "[Date]")],
    ], { columns: [2, 1.5, 1.2], look: ["firstRow"], styleId: "RuledTable" }),
    p("Heading1", t("Lo que necesitas", "What you need")),
    p(null, t("Describe la situación del cliente con sus propias palabras y qué quiere conseguir. Si se reconoce aquí, seguirá leyendo.", "Describe the situation of the client in their own words and what they want to achieve. If they recognise themselves here, they will keep reading.")),
    p("Heading1", t("Lo que proponemos", "What we propose")),
    p(null, t("Explica la solución en un párrafo y después enumera lo que se entrega.", "Explain the solution in a paragraph and then list what will be delivered.")),
    ...each("ListBullet", [strong(t("[Entrega 1]. ", "[Deliverable 1]. ")), t("Qué incluye y para qué sirve.", "What it includes and what it is for.")], [strong(t("[Entrega 2]. ", "[Deliverable 2]. ")), t("Qué incluye y para qué sirve.", "What it includes and what it is for.")], [strong(t("No incluido. ", "Not included. ")), t("Lo que conviene aclarar desde el principio.", "What is better made clear from the start.")]),
    p("Heading1", t("Calendario", "Timeline")),
    table(width, [
      [t("Fase", "Phase"), t("Qué se hace", "What is done"), t("Plazo", "When")],
      [t("Inicio", "Start"), t("[Reunión, accesos y plan de trabajo]", "[Meeting, access and work plan]"), t("Semana 1", "Week 1")],
      [t("Desarrollo", "Work"), t("[Trabajo principal y primera revisión]", "[Main work and first review]"), t("Semanas 2 a 4", "Weeks 2 to 4")],
      [t("Entrega", "Delivery"), t("[Cambios finales y cierre]", "[Final changes and close]"), t("Semana 5", "Week 5")],
    ], { columns: [1.4, 3.6, 1.6], look: ["firstRow", "firstCol"] }),
    p("Heading1", t("Inversión", "Investment")),
    table(width, [
      [t("Concepto", "Item"), t("Cantidad", "Quantity"), t("Importe", "Amount")],
      [t("[Servicio 1]", "[Service 1]"), "1", money("0")], [t("[Servicio 2]", "[Service 2]"), "1", money("0")],
      [t("Total sin impuestos", "Total before tax"), "", money("0")],
    ], { columns: [4, 1.3, 1.5], align: [undefined, "right", "right"], look: ["firstRow", "lastRow"] }),
    p("Heading1", t("Condiciones", "Terms")),
    ...each("ListBullet", t("Forma de pago, [50 % al empezar y 50 % a la entrega].", "Payment, [50% at the start and 50% on delivery]."), t("Rondas de cambios incluidas, [2].", "Rounds of changes included, [2]."), t("Los trabajos añadidos se presupuestan aparte.", "Additional work is quoted separately.")),
    p("Heading1", t("Siguiente paso", "Next step")),
    p(null, t("Si te encaja, firma esta propuesta y envíala a [correo]. Empezamos el [fecha].", "If it suits you, sign this proposal and send it to [email]. We start on [date]."), { keepNext: true }),
    signatures(width, [t("Por [cliente]", "For [client]"), t("Por [tu empresa]", "For [your company]")], t),
  ] } };
};

/** Two places to sign, side by side. */
function signatures(width: number, names: string[], t: Context["t"]) {
  const block = (name: string) => [p(null, [strong(name)], { spaceBefore: 240, spaceAfter: 900, keepNext: true }), p(null, t("Nombre y firma", "Name and signature"), { borders: { top: { style: "single", size: 4, space: 6, color: "7F7F7F" } } })];
  const node = table(width, [["", "", ""]], { columns: [9, 1, 9], look: [], styleId: "OpenTable" });
  const [left, , right] = node.content![0].content!;
  left.content = block(names[0]);
  right.content = block(names[1]);
  delete right.attrs!.margins;
  return node;
}

const contract = ({ t, date, ...context }: Context): Template => {
  const heading = { run: { size: 22, bold: true } };
  const parts = sheet({
    ...context, look: { body: "Cambria", heading: "Cambria", size: 22, line: 276, margins: { left: 1800, right: 1800 } },
    footer: t("Contrato de prestación de servicios", "Service agreement"),
    styles: {
      Normal: { paragraph: { align: "justify" } },
      Title: { run: { size: 40, letterSpacing: 0 }, paragraph: { align: "left", spaceAfter: 120 } },
      Subtitle: { run: { size: 22 }, paragraph: { align: "left" } },
      Heading1: { run: { size: 26 }, paragraph: { align: "left" } },
      Heading2: { ...heading, paragraph: { align: "left", numbering: { numId: "3", level: 0 } } },
      Clause: { name: t("Cláusula", "Clause"), quick: true, paragraph: { numbering: { numId: "3", level: 1 } } },
      Recital: { name: t("Antecedente", "Recital"), quick: true, paragraph: { numbering: { numId: "4", level: 0 } } },
    },
    lists: {
      3: [level("decimal", "%1.", 600, 600), level("decimal", "%1.%2", 600, 600), level("lowerLetter", "%3)", 1000, 400)],
      4: [level(context.language === "es" ? "upperRoman" : "upperLetter", "%1.", 600, 600)],
    },
  });
  const clause = (title: string, ...items: Inline[]) => [p("Heading2", title), ...each("Clause", ...items)];
  return { parts, body: { type: "doc", content: [
    p("Title", t("Contrato de prestación de servicios", "Service agreement")),
    p("Subtitle", t(`En [ciudad], a ${date}`, date)),
    p("Heading1", t("Reunidos", "Parties")),
    p(null, [t("De una parte, ", "On the one hand, "), strong(t("[nombre o empresa]", "[name or company]")), t(", con NIF [número] y domicilio en [dirección], en adelante el Cliente.", ", with registration number [number] and address at [address] (the Client).")]),
    p(null, [t("De otra parte, ", "On the other hand, "), strong(t("[nombre o empresa]", "[name or company]")), t(", con NIF [número] y domicilio en [dirección], en adelante el Proveedor.", ", with registration number [number] and address at [address] (the Provider).")]),
    p("Heading1", t("Exponen", "Background")),
    ...each("Recital", t("Que el Cliente necesita [servicio que se contrata].", "The Client needs [service to be contracted]."), t("Que el Proveedor tiene los medios y la experiencia para prestarlo.", "The Provider has the means and the experience to provide it."), t("Que ambas partes acuerdan este contrato según las cláusulas siguientes.", "Both parties agree to this contract on the following terms.")),
    p("Heading1", t("Cláusulas", "Terms")),
    ...clause(t("Objeto", "Services"), t("El Proveedor prestará al Cliente [descripción del servicio], con el alcance que se detalla en [anexo o propuesta].", "The Provider will supply the Client with [description of the service], with the scope set out in [annex or proposal]."), t("Cualquier trabajo fuera de ese alcance se acordará por escrito antes de empezar.", "Any work outside that scope will be agreed in writing before it starts.")),
    ...clause(t("Duración", "Term"), t("El contrato empieza el [fecha] y termina el [fecha].", "The contract starts on [date] and ends on [date]."), t("Podrá prorrogarse por acuerdo escrito de las partes.", "It may be extended by written agreement of the parties.")),
    ...clause(t("Precio y forma de pago", "Price and payment"), t("El precio es de [importe] euros, impuestos no incluidos.", "The price is [amount], taxes not included."), t("Las facturas se pagarán por transferencia en un plazo de [30] días desde su emisión.", "Invoices will be paid by bank transfer within [30] days of their date.")),
    ...clause(t("Obligaciones de las partes", "Duties of the parties"), t("El Proveedor realizará el trabajo con la diligencia profesional exigible y en los plazos acordados.", "The Provider will do the work with professional care and within the agreed times."), t("El Cliente facilitará a tiempo la información y los accesos necesarios.", "The Client will supply the necessary information and access in good time.")),
    ...clause(t("Confidencialidad", "Confidentiality"), t("Cada parte mantendrá en secreto la información que reciba de la otra y la usará solo para cumplir este contrato, también cuando haya terminado.", "Each party will keep secret the information received from the other and use it only to perform this contract, also after it ends.")),
    ...clause(t("Propiedad intelectual", "Intellectual property"), t("Los resultados del trabajo pasan a ser del Cliente cuando haya pagado el precio completo.", "The results of the work belong to the Client once the full price has been paid.")),
    ...clause(t("Resolución", "Termination"), t("Cualquiera de las partes puede terminar el contrato con un aviso escrito de [30] días.", "Either party may end the contract with [30] days' written notice."), t("Si una parte incumple y no lo corrige en [15] días desde que se le avise, la otra puede terminarlo de inmediato.", "If a party is in breach and does not remedy it within [15] days of notice, the other may end it at once.")),
    ...clause(t("Ley y jurisdicción", "Governing law"), t("Este contrato se rige por la ley de [país]. Las partes se someten a los juzgados de [ciudad].", "This contract is governed by the law of [country]. The parties submit to the courts of [city].")),
    p(null, t("Las partes firman dos ejemplares en el lugar y la fecha indicados.", "The parties sign two copies on the date stated above."), { spaceBefore: 360, keepNext: true }),
    signatures(textWidth(parts), [t("El Cliente", "The Client"), t("El Proveedor", "The Provider")], t),
  ] } };
};

const minutes = ({ t, date, ...context }: Context): Template => {
  const parts = sheet({
    ...context, look: { body: "Calibri", heading: "Calibri", size: 22, line: 264, margins: context.paper === "letter" ? { top: 1080, bottom: 1200 } : {} }, footer: t("Acta de [nombre de la reunión]", "Minutes of [name of the meeting]"),
    styles: { Title: { run: { size: 48 } }, Subtitle: { run: { size: 26 }, paragraph: { spaceAfter: 240 } }, Heading1: { run: { size: 28 }, paragraph: { spaceBefore: 360 } } },
  });
  const width = textWidth(parts);
  return { parts, body: { type: "doc", content: [
    p("Title", t("Acta de reunión", "Meeting minutes")),
    p("Subtitle", t("[Nombre de la reunión]", "[Name of the meeting]")),
    table(width, [
      [t("Fecha y hora", "Date and time"), t(`${date}, de [10.00] a [11.00]`, `${date}, [10:00] to [11:00]`)],
      [t("Lugar", "Place"), t("[Sala o enlace]", "[Room or link]")],
      [t("Asistentes", "Present"), t("[Nombre, cargo], [nombre, cargo]", "[Name, position], [name, position]")],
      [t("Ausentes", "Absent"), t("[Nombre]", "[Name]")],
      [t("Toma el acta", "Minutes by"), t("[Nombre]", "[Name]")],
    ], { columns: [1.3, 4], look: ["firstCol"] }),
    p("Heading1", t("Orden del día", "Agenda")),
    ...each("ListNumber", t("[Primer tema]", "[First item]"), t("[Segundo tema]", "[Second item]"), t("Ruegos y preguntas", "Any other business")),
    p("Heading1", t("Lo tratado", "Discussion")),
    p("Heading2", t("[Primer tema]", "[First item]")),
    p(null, t("Recoge lo esencial, las posturas y los datos que se dieron, no la conversación entera.", "Record the essentials, the positions and the facts given, not the whole conversation.")),
    p("Heading2", t("[Segundo tema]", "[Second item]")),
    p(null, t("[Resumen]", "[Summary]")),
    p("Heading1", t("Decisiones", "Decisions")),
    ...each("ListBullet", t("[Lo que se ha decidido y desde cuándo]", "[What was decided and from when]"), t("[Otra decisión]", "[Another decision]")),
    p("Heading1", t("Tareas", "Actions")),
    table(width, [
      [t("Tarea", "Action"), t("Responsable", "Owner"), t("Fecha límite", "Due")],
      [t("[Qué hay que hacer]", "[What has to be done]"), t("[Nombre]", "[Name]"), t("[Fecha]", "[Date]")],
      [t("[Qué hay que hacer]", "[What has to be done]"), t("[Nombre]", "[Name]"), t("[Fecha]", "[Date]")],
    ], { columns: [3.6, 1.6, 1.3] }),
    p("Heading1", t("Próxima reunión", "Next meeting")),
    p(null, t("[Fecha, hora y lugar]", "[Date, time and place]")),
  ] } };
};

const blank = (context: Context): Template => ({
  parts: sheet({ ...context, look: { body: "Calibri", heading: "Calibri", size: 22, line: 264 } }),
  body: { type: "doc", content: [p(null)] },
});

const BUILDERS: Record<TemplateId, (context: Context) => Template> = { blank, letter, report, proposal, contract, minutes };

export function buildTemplate(id: TemplateId, language: Language, { paper = "a4", today = new Date() }: { paper?: Paper; today?: Date } = {}): Template {
  const picture = language === "es" ? "d 'de' MMMM 'de' yyyy" : paper === "letter" ? "MMMM d, yyyy" : "d MMMM yyyy";
  return BUILDERS[id]({ language, paper, date: formatDate(today, picture, language), t: (es, en) => (language === "es" ? es : en) });
}
