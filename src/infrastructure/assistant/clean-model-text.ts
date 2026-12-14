/** Con letra, cifra o emoji: lo que distingue una línea con contenido de una de puro relleno ("¡", "... …"). */
const CONTENT = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
/** Muletillas que el modelo suelta a veces: "Oops! Parece…", "Sorry…". */
const FILLER_LINE = /^\W*(oops|sorry)\b/i;
/** "¿Quieres ? ? ? ?": tres o más signos sueltos seguidos. */
const QUESTION_RUN = /(?:\?\s+){3,}/;
const LEADING_JUNK = /^(?:[\s?]|\.{2,}|…)+/;
/** Instrucciones de formato copiadas del prompt: "(una por línea)", "(ver slots)", "(startTime)". */
const FORMAT_HINT = /[ \t]*\([^()\n]*\b(?:por l[ií]nea|slots?|starttimes?|herramientas?)\b[^()\n]*\)/gi;

/** El modelo a veces añade ejemplos a la pregunta por el servicio aunque nadie los pidió. */
const SERVICE_EXAMPLES = /(¿qu[eé] servicio\b[^?¿()\r\n]*?\??)[ \t]*\((?:por ejemplo|p\.[ \t]*ej\.|ejemplo|ej\.)[^()\r\n]*\)/gi;

/** Caracteres invisibles y asteriscos de negrita sin texto: basura del modelo. */
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff]/g;
const EMPTY_BOLD = /(^|\s)\*{1,2}(?=\s*[?!.,]|\s*$)/gm;
const REASONING_TAG = /<(think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const META_START = /^(?:[>#*\s-]*)(?:(?:an[aá]lisis|razonamiento|verificaci[oó]n de reglas|notas? internas?|analysis|reasoning|thinking)\b|(?:es|no es) (?:el )?inicio de chat\b|como el cliente (?:pidi[oó]|pregunt[oó]|dijo)\b|puedo preguntar sin consultar\b|(?:debo|tengo que|hay que) (?:verificar|revisar|seguir|responder|consultar|llamar|preguntar)\b)/iu;
const FINAL_LABEL = /^[>*#\s-]*(?:respuesta final|mensaje (?:final|al cliente)|final answer)\s*:?\**[ \t]*/imu;

/** Descarta el preámbulo interno y conserva el mensaje separado por párrafo o con etiqueta de respuesta. */
function stripReasoning(text: string): string {
  const clean = text.replace(REASONING_TAG, "").trim();
  const paragraphs = clean.split(/\n[ \t]*\n/u);
  while (paragraphs.length && META_START.test(paragraphs[0])) {
    const paragraph = paragraphs.shift()!;
    const final = FINAL_LABEL.exec(paragraph);
    if (final) return [paragraph.slice(final.index + final[0].length), ...paragraphs].join("\n\n");
  }
  return paragraphs.join("\n\n").replace(FINAL_LABEL, "");
}

/** Quita el relleno basura que el modelo a veces antepone a su respuesta. Si no queda nada, devuelve "". */
export function cleanModelText(text: string): string {
  return stripReasoning(text.replace(INVISIBLE, "").replace(/\r\n/g, "\n"))
    .replace(EMPTY_BOLD, "$1")
    .replace(FORMAT_HINT, "")
    .replace(SERVICE_EXAMPLES, "$1")
    .split("\n")
    .map((line) => (line.trim() === "" ? "" : line))
    .filter((line) => line === "" || (CONTENT.test(line) && !QUESTION_RUN.test(line + " ") && !(FILLER_LINE.test(line) && line.length <= 40)))
    .join("\n")
    .replace(LEADING_JUNK, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
