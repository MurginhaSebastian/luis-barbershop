import { z } from "zod";

// Herramientas que podrá usar el asistente de IA. Sus parámetros los llena el modelo, así que nunca incluyen el
// celular del cliente: ese lo pone el servidor (ToolContext.verifiedPhone), tomado del remitente firmado por Meta.
// Sin .transform(): el mismo esquema se exporta a JSON Schema para declarar la herramienta al LLM.
// Descripciones cortas a propósito: viajan en cada petición y el límite gratis es por tokens/minuto.

const serviceIds = z.array(z.uuid()).min(1).max(5);
const barberId = z.uuid().nullable().optional().describe("Sin él, sin preferencia.");
const group = z.object({
  area: z.enum(["barberia", "spa"]),
  mode: z.enum(["parallel", "sequential"]),
  people: z.array(z.object({ name: z.string().trim().min(1).max(60).optional(), serviceId: z.uuid().nullable().optional() })).min(2).max(5),
});
const appointmentId = z.uuid().optional().describe("Sin él, la única cita.");

export const BOT_TOOLS = {
  listar_catalogo_y_mis_citas: {
    description: "Citas activas del cliente, con sus ids.",
    schema: z.object({}),
  },
  consultar_huecos_dinamicos: {
    description: "Horas libres de un día (hora de Lima).",
    schema: z.object({
      serviceIds: serviceIds.optional().describe("Omite solo para consultar una hora sin servicio indicado. Se usa un corte base, sin elegirlo ni reservarlo."),
      date: z.iso.date(),
      barberId,
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe("Hora concreta solicitada en HH:mm, para priorizarla."),
      limit: z.union([z.literal(2), z.literal(3)]).optional().describe("Usa 2 si le da igual la hora o el profesional. Por defecto 3."),
      otherProfessionals: z.boolean().optional().describe("Si pregunta por otro profesional, consulta alternativas aunque la hora original esté libre."),
      franja: z.enum(["manana", "tarde"]).optional().describe("Solo si el cliente pide la franja ('en la mañana', 'en la tarde', 'temprano'). 'Mañana' sola es el día siguiente: entonces no la pongas."),
    }),
  },
  consultar_huecos_grupales: {
    description: "Comprueba la hora exacta para 2 a 5 personas en paralelo o seguidas; devuelve profesionales y duración por persona.",
    schema: z.object({ group, barberId, date: z.iso.date().optional(), startTime: z.iso.datetime({ offset: true }).optional() }),
  },
  reservar_cita: {
    description: "Prepara o reserva para quien escribe. Individual sin corte elegido: pendingService true y serviceIds []. Para varias personas usa group.",
    schema: z.object({
      customerName: z.string().trim().min(2).max(60),
      serviceIds: z.array(z.uuid()).max(5),
      pendingService: z.boolean().optional().describe("Solo para una persona que expresamente quiere definir su corte después."),
      notes: z.string().trim().min(1).max(500).optional().describe("Preferencia literal del cliente o aclaración del servicio pendiente, para el barbero."),
      group: group.optional(),
      expectedBarberIds: z.array(z.uuid()).max(5).optional(),
      expectedDurations: z.array(z.number().int().positive()).max(5).optional(),
      barberId,
      startTime: z.iso.datetime({ offset: true }).describe("Tal como lo devolvió consultar_huecos_dinamicos."),
    }),
  },
  confirmar_asistencia: {
    description: "Confirma que el cliente vendrá.",
    schema: z.object({ appointmentId }),
  },
  invitar_a_barberia: {
    description: "Invita al cliente a pasar por la barbería si el corte que pide no figura en la web.",
    schema: z.object({}),
  },
  modificar_cita: {
    description: "Prepara editar una cita existente. Omite el día, hora o barbero que el cliente quiera conservar.",
    schema: z.object({
      appointmentId,
      groupId: z.uuid().optional().describe("Solo al cambiar todo el grupo."),
      barberId: z.uuid().optional(),
      date: z.iso.date().optional(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    }),
  },
  cancelar_cita: {
    description: "Cancela una cita del cliente o un grupo completo si indica groupId.",
    schema: z.object({ appointmentId, groupId: z.uuid().optional() }),
  },
  derivar_a_luis: {
    description: "Pasa a Luis las consultas fuera de alcance y pausa este chat.",
    schema: z.object({}),
  },
} as const;

export type BotToolName = keyof typeof BOT_TOOLS;

export const isBotTool = (name: string): name is BotToolName => Object.hasOwn(BOT_TOOLS, name);

/** Lo que el adaptador del LLM declara: nombre, descripción y parámetros en JSON Schema. */
export function botToolDefinitions() {
  return Object.entries(BOT_TOOLS).map(([name, tool]) => {
    const parameters = z.toJSONSchema(tool.schema, {
      override: ({ jsonSchema }) => {
        // Los patrones de uuid y fecha cuestan cientos de tokens por petición y Zod los valida igual en el servidor.
        delete jsonSchema.pattern;
        // Los límites y additionalProperties tampoco hacen falta: el ejecutor valida con Zod (los descarta o los rechaza).
        for (const key of ["minItems", "maxItems", "minLength", "maxLength"]) delete jsonSchema[key];
        if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
        // El adaptador de Groq usa alias cortos (s1, b1, a1) en vez de uuid: el formato no se declara.
        if (jsonSchema.format === "uuid") delete jsonSchema.format;
      },
    });
    delete parameters.$schema;
    return { name, description: tool.description, parameters };
  });
}
