import { sql } from "drizzle-orm";
import { bigserial, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { BookingDraft, PendingAction } from "@/infrastructure/assistant/conversation-memory";
import type { IncomingMessage } from "@/application/ports/assistant";
import type { ServiceArea } from "@/core/entities/catalog";
import { STAFF_AREAS, STAFF_ROLES } from "@/core/entities/staff-access";
import { APPOINTMENT_SOURCES } from "@/core/entities/appointment";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const appointmentStatus = pgEnum("appointment_status", [
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
  "EXPIRED",
  "AT_RISK",
  "IN_PROGRESS",
]);
export const appointmentSource = pgEnum("appointment_source", APPOINTMENT_SOURCES);

export const staffRole = pgEnum("staff_role", STAFF_ROLES);
export const staffArea = pgEnum("staff_area", STAFF_AREAS);

/** Reserva permanente de cada número diario para que nunca se recicle al sentar o anular. */
export const dailyTurns = pgTable("daily_turns", {
  turnDate: date("turn_date").notNull(),
  area: staffArea().notNull(),
  dailyTurnNumber: integer("daily_turn_number").notNull(),
}, (t) => [
  primaryKey({ columns: [t.turnDate, t.area, t.dailyTurnNumber] }),
  check("daily_turn_positive_number", sql`${t.dailyTurnNumber} > 0`),
]);

export const panelPinAttempts = pgTable("panel_pin_attempts", {
  ipKey: text("ip_key").primaryKey(),
  expiresAt: instant("expires_at").notNull(),
  attempts: integer().notNull(),
}, (t) => [index("panel_pin_attempts_expiry_idx").on(t.expiresAt)]);

export const barbers = pgTable(
  "barbers",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    /** Perfil ficticio retirado: se conserva únicamente para las referencias históricas. */
    isDemo: boolean("is_demo").notNull().default(false),
    /** El dueño no se renombra ni se oculta; solo puede haber uno. */
    isOwner: boolean("is_owner").notNull().default(false),
    areas: text().array().$type<ServiceArea[]>().notNull().default(sql`'{barberia}'`),
    slug: text().unique(),
    // Se derivan de los campos que ya usan la agenda y WhatsApp para evitar valores divergentes.
    role: staffRole().generatedAlwaysAs(sql`CASE WHEN is_owner THEN 'OWNER'::staff_role ELSE 'STAFF'::staff_role END`).notNull(),
    area: staffArea().generatedAlwaysAs(sql`CASE WHEN areas[1] = 'spa' THEN 'SPA'::staff_area ELSE 'BARBERIA'::staff_area END`).notNull(),
    pinHash: text("pin_hash"),
    failedPinAttempts: integer("failed_pin_attempts").notNull().default(0),
    lockedUntil: instant("locked_until"),
    permanentlyLocked: boolean("permanently_locked").notNull().default(false),
    tokenVersion: integer("token_version").notNull().default(1),
    allowStaffVoidActiveCut: boolean("allow_staff_void_active_cut").notNull().default(false),
    allowStaffDeleteWaiting: boolean("allow_staff_delete_waiting").notNull().default(true),
    pinUpdatedAt: instant("pin_updated_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("barbers_one_owner_idx").on(t.isOwner).where(sql`${t.isOwner}`),
    check("barbers_areas_valid", sql`cardinality(${t.areas}) > 0 and ${t.areas} <@ array['barberia','spa']`),
    check("barbers_demo_inactive", sql`not ${t.isDemo} or not ${t.active}`),
  ],
);

export const services = pgTable(
  "services",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    priceCents: integer("price_cents").notNull(),
    active: boolean().notNull().default(true),
    imageUrl: text("image_url"),
    area: text().$type<ServiceArea>().notNull().default("barberia"),
    description: text(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    check("services_area_valid", sql`${t.area} in ('barberia','spa')`),
    check("services_duration_positive", sql`${t.durationMinutes} > 0`),
    check("services_price_non_negative", sql`${t.priceCents} >= 0`),
  ],
);

export const products = pgTable(
  "products",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    priceCents: integer("price_cents").notNull(),
    active: boolean().notNull().default(true),
    imageUrl: text("image_url"),
    deletedAt: instant("deleted_at"),
  },
  (t) => [check("products_price_non_negative", sql`${t.priceCents} >= 0`)],
);

export const customers = pgTable("customers", {
  id: uuid().primaryKey(),
  name: text().notNull(),
  /** Normalizado con normalizePhone del dominio. */
  phone: text().unique(),
});

/** Horario común de la barbería; varios tramos por día permiten partir la jornada. */
export const businessHours = pgTable(
  "business_hours",
  {
    weekday: smallint().notNull(),
    openMinute: smallint("open_minute").notNull(),
    closeMinute: smallint("close_minute").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.weekday, t.openMinute] }),
    check("business_hours_weekday", sql`${t.weekday} BETWEEN 0 AND 6`),
    check("business_hours_range", sql`0 <= ${t.openMinute} AND ${t.openMinute} < ${t.closeMinute} AND ${t.closeMinute} <= 1440`),
  ],
);

/** Configuración semanal propia; sin fila se heredan los horarios generales. */
export const staffWeeklyHours = pgTable("staff_weekly_hours", {
  barberId: uuid("barber_id").primaryKey().references(() => barbers.id, { onDelete: "cascade" }),
  week: jsonb().$type<import("@/core/scheduling/availability").BusinessHours[][]>().notNull(),
}, (t) => [check("staff_weekly_hours_week_valid", sql`jsonb_typeof(${t.week}) = 'array' AND jsonb_array_length(${t.week}) = 7`)]);

/** barber_id NULL = bloqueo de toda la barbería (feriado, cierre). */
export const scheduleBlocks = pgTable(
  "schedule_blocks",
  {
    id: uuid().primaryKey().defaultRandom(),
    barberId: uuid("barber_id").references(() => barbers.id, { onDelete: "cascade" }),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    reason: text(),
  },
  (t) => [
    check("schedule_blocks_range", sql`${t.endsAt} > ${t.startsAt}`),
    index("schedule_blocks_barber_starts_idx").on(t.barberId, t.startsAt),
  ],
);

// La restricción EXCLUDE que impide solapes por barbero se mantiene en SQL.
export const appointments = pgTable(
  "appointments",
  {
    id: uuid().primaryKey(),
    barberId: uuid("barber_id").notNull().references(() => barbers.id),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
    customerName: text("customer_name").notNull(),
    notes: text(),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    status: appointmentStatus().notNull().default("PENDING"),
    createdAt: instant("created_at").notNull().defaultNow(),
    /** Cuándo pasó a CONFIRMED (al nacer, por el cliente o por el barbero). */
    confirmedAt: instant("confirmed_at"),
    /** Cuándo se le pidió confirmar, 35 min antes. */
    reminderSentAt: instant("reminder_sent_at"),
    source: appointmentSource().notNull().default("LEGACY"),
    startedAt: instant("started_at"),
    completedAt: instant("completed_at"),
    autoClosed: boolean("auto_closed").notNull().default(false),
    needsServiceAssignment: boolean("needs_service_assignment").notNull().default(false),
    extensionMinutes: integer("extension_minutes").notNull().default(0),
    createdByStaffId: uuid("created_by_staff_id").references(() => barbers.id),
    voidedAt: instant("voided_at"),
    voidedByStaffId: uuid("voided_by_staff_id").references(() => barbers.id),
    voidedReason: text("voided_reason"),
    ownerAlertAt: instant("owner_alert_at"),
    errorReportedAt: instant("error_reported_at"),
    errorReportedByStaffId: uuid("error_reported_by_staff_id").references(() => barbers.id),
    errorReportReason: text("error_report_reason"),
    completedByStaffId: uuid("completed_by_staff_id").references(() => barbers.id),
    shortDurationFlag: boolean("short_duration_flag").notNull().default(false),
    groupId: uuid("group_id"),
    isServicePendingDefinition: boolean("is_service_pending_definition").notNull().default(false),
    turnDate: date("turn_date"),
    turnArea: staffArea("turn_area"),
    dailyTurnNumber: integer("daily_turn_number"),
  },
  (t) => [
    check("appointments_range", sql`${t.endsAt} > ${t.startsAt}`),
    index("appointments_barber_starts_idx").on(t.barberId, t.startsAt),
    index("appointments_group_idx").on(t.groupId),
    uniqueIndex("appointments_one_in_chair_idx").on(t.barberId).where(sql`${t.status} = 'IN_PROGRESS'`),
    uniqueIndex("appointments_daily_turn_idx").on(t.turnDate, t.turnArea, t.dailyTurnNumber),
    foreignKey({ name: "appointments_daily_turn_fk", columns: [t.turnDate, t.turnArea, t.dailyTurnNumber], foreignColumns: [dailyTurns.turnDate, dailyTurns.area, dailyTurns.dailyTurnNumber] }),
    check("appointments_daily_turn_complete", sql`num_nonnulls(${t.turnDate}, ${t.turnArea}, ${t.dailyTurnNumber}) in (0, 3)`),
  ],
);

/** Foto del servicio al reservar (nombre, duración y precio de ese momento). */
export const appointmentServices = pgTable(
  "appointment_services",
  {
    appointmentId: uuid("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    position: smallint().notNull(),
    serviceId: uuid("service_id").notNull().references(() => services.id),
    name: text().notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    priceCents: integer("price_cents").notNull(),
  },
  (t) => [primaryKey({ columns: [t.appointmentId, t.position] })],
);

export const appointmentProducts = pgTable(
  "appointment_products",
  {
    appointmentId: uuid("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
    position: smallint().notNull(),
    productId: uuid("product_id").notNull().references(() => products.id),
    name: text().notNull(),
    quantity: integer().notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.appointmentId, t.position] }),
    check("appointment_products_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

/** Una sola fila con lo que se ve en la portada; se lee con readSiteSettings, que completa lo que falte. */
export const siteSettings = pgTable(
  "site_settings",
  {
    id: smallint().primaryKey().default(1),
    data: jsonb().notNull(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [check("site_settings_single_row", sql`${t.id} = 1`)],
);

/** Dispositivos del panel que reciben avisos push; el endpoint identifica al dispositivo. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  endpoint: text().primaryKey(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  createdAt: instant("created_at").notNull().defaultNow(),
});

/** Código y plazo para confirmar cada cita por WhatsApp. El código no es único: se busca junto al celular. */
export const bookingConfirmations = pgTable(
  "booking_confirmations",
  {
    appointmentId: uuid("appointment_id")
      .primaryKey()
      .references(() => appointments.id, { onDelete: "cascade" }),
    code: text().notNull(),
    confirmBy: instant("confirm_by").notNull(),
  },
  (t) => [index("booking_confirmations_code_idx").on(t.code), index("booking_confirmations_confirm_by_idx").on(t.confirmBy)],
);

/**
 * Lo último que se dijeron el cliente y el asistente de IA, para que entienda "¿a qué hora?" en el siguiente
 * mensaje. El asistente usa las últimas 4 horas y lo más viejo se borra al escribir: no es un archivo de chats.
 */
export const assistantMessages = pgTable(
  "assistant_messages",
  {
    // Secuencia, no uuid: dos turnos guardados en el mismo instante conservan su orden.
    id: bigserial({ mode: "number" }).primaryKey(),
    phone: text().notNull(),
    role: text().notNull(),
    content: text().notNull(),
    createdAt: instant("created_at").notNull(),
  },
  (t) => [
    check("assistant_messages_role", sql`${t.role} IN ('user', 'assistant')`),
    index("assistant_messages_phone_idx").on(t.phone, t.createdAt),
  ],
);

/** Borrador y propuesta vigentes de cada conversación, con vencimientos independientes. */
export const conversationState = pgTable("conversation_state", {
  phone: text().primaryKey(),
  draft: jsonb().$type<BookingDraft>(),
  draftExpiresAt: instant("draft_expires_at"),
  pendingAction: jsonb("pending_action").$type<PendingAction>(),
  pendingActionExpiresAt: instant("pending_action_expires_at"),
});

/** Ids atendidos y mensajes aceptados que todavía esperan procesamiento. */
export const processedMessages = pgTable("processed_messages", {
  messageId: text("message_id").primaryKey(),
  processedAt: instant("processed_at").notNull().defaultNow(),
  pendingMessage: jsonb("pending_message").$type<{ message: IncomingMessage; batchable: boolean }>(),
}, (t) => [index("processed_messages_pending_idx").on(t.processedAt).where(sql`${t.pendingMessage} IS NOT NULL`)]);

/** Chats donde el asistente se calla porque Luis atiende: hasta cuándo y por qué ('luis' escribió, 'handoff' lo pidió el cliente). */
export const assistantPauses = pgTable(
  "assistant_pauses",
  {
    phone: text().primaryKey(),
    pausedUntil: instant("paused_until").notNull(),
    reason: text().notNull(),
  },
  (t) => [check("assistant_pauses_reason", sql`${t.reason} IN ('luis', 'handoff')`)],
);

/** Una revisión pertenece a la versión concreta de la alerta, no borra su auditoría. */
export const ownerAlertReviews = pgTable("owner_alert_reviews", {
  kind: text().notNull(),
  subjectId: uuid("subject_id").notNull(),
  eventAt: instant("event_at").notNull(),
  reviewedAt: instant("reviewed_at").notNull().defaultNow(),
  reviewedByStaffId: uuid("reviewed_by_staff_id").notNull().references(() => barbers.id),
}, (t) => [
  primaryKey({ columns: [t.kind, t.subjectId, t.eventAt] }),
  check("owner_alert_reviews_kind", sql`${t.kind} in ('report', 'waiting-void', 'cut-void', 'short-cut')`),
]);

export const ownerServiceAudits = pgTable("owner_service_audits", {
  id: uuid().primaryKey().defaultRandom(),
  actorId: uuid("actor_id").notNull().references(() => barbers.id),
  serviceId: uuid("service_id").notNull(),
  changedAt: instant("changed_at").notNull(),
  before: jsonb(),
  after: jsonb().notNull(),
});
