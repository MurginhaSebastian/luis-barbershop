import { DrizzleConversationStateRepository } from "./db/repositories/conversation-state-repository";
import { joinMessages, MessageBatcher } from "@/application/use-cases/assistant/message-batcher";
import { BotToolExecutor } from "@/application/use-cases/assistant/bot-tool-executor";
import { HandleIncomingMessageUseCase } from "@/application/use-cases/assistant/handle-incoming-message";
import { ChangeAppointmentStatusUseCase } from "@/application/use-cases/agenda/change-appointment-status";
import { GetAgendaUseCase } from "@/application/use-cases/agenda/get-agenda";
import { GetStaffDayUseCase } from "@/application/use-cases/agenda/get-staff-day";
import { OperateStationUseCase } from "@/application/use-cases/agenda/operate-station";
import { GetStationDayUseCase } from "@/application/use-cases/agenda/get-station-day";
import { EarlyClosureUseCase } from "@/application/use-cases/agenda/early-closure";
import { ManageCatalogUseCase } from "@/application/use-cases/admin/manage-catalog";
import { ManageSiteUseCase } from "@/application/use-cases/admin/manage-site";
import { ManagePushUseCase } from "@/application/use-cases/push/manage-push";
import { ManageScheduleUseCase } from "@/application/use-cases/admin/manage-schedule";
import { GetAvailableSlotsUseCase } from "@/application/use-cases/booking/get-available-slots";
import { BookFromPanelUseCase } from "@/application/use-cases/booking/book-from-panel";
import { findFreeSlotsByBarber } from "@/application/use-cases/booking/availability";
import { primaryArea } from "@/core/entities/catalog";
import { shopDateOf } from "@/core/scheduling/availability";
import { BookGroupUseCase } from "@/application/use-cases/booking/book-group";
import { DrizzleCapacityRepository } from "./db/repositories/capacity-repository";
import { projectQueueSlot, projectWaitingCalendar } from "./db/repositories/queue-projection";
import { CreateAppointmentUseCase } from "@/application/use-cases/booking/create-appointment";
import { BookingConfirmationUseCase } from "@/application/use-cases/booking/booking-confirmation";
import { AssistantPauseUseCase, autoResumeMinutes } from "@/application/use-cases/assistant/assistant-pause";
import { ConfirmationCycleUseCase } from "@/application/use-cases/booking/confirmation-cycle";
import { GetChatsUseCase } from "@/application/use-cases/chats/get-chats";
import { GetCatalogUseCase } from "@/application/use-cases/catalog/get-catalog";
import { aiAssistantEnabled, selectAssistant } from "./assistant/select-assistant";
import { getDb, getWhatsAppQueueDb } from "./db/client";
import { closeDueTurns, DrizzleAppointmentRepository } from "./db/repositories/appointment-repository";
import { DrizzleStationRepository } from "./db/repositories/station-repository";
import { DrizzleStaffRepository } from "./db/repositories/staff-repository";
import { DrizzleBarberRepository, DrizzleProductRepository, DrizzleServiceRepository } from "./db/repositories/catalog-repositories";
import { DrizzleCustomerRepository } from "./db/repositories/customer-repository";
import { DrizzleScheduleRepository } from "./db/repositories/schedule-repository";
import { DrizzleSiteSettingsRepository } from "./db/repositories/site-settings-repository";
import { LocalImageStorage } from "./images/local-storage";
import { selectImageStorage } from "./images/select-storage";
import { SharpImageOptimizer } from "./images/sharp-optimizer";
import { DrizzlePushSubscriptionRepository } from "./db/repositories/push-subscription-repository";
import { readVapidKeys, WebPushSender } from "./push/web-push-sender";
import { DrizzleAssistantPauseRepository } from "./db/repositories/assistant-pause-repository";
import { DrizzleConfirmationRepository } from "./db/repositories/confirmation-repository";
import { DrizzleConversationRepository } from "./db/repositories/conversation-repository";
import { DrizzleProcessedMessageRepository, type QueuedMessage } from "./db/repositories/processed-message-repository";
import { readWhatsAppConfig, WhatsAppCloudSender } from "./whatsapp/whatsapp-cloud";
import type { IMessagingService } from "@/application/ports/messaging";
import { withDevReplies } from "./whatsapp/dev-replies";
import { getOwnerAssistant } from "./owner-assistant";
import { WhatsAppMediaNotice } from "./whatsapp/media-notice";

const devReplies = (m: IMessagingService) => (process.env.NODE_ENV !== "production" ? withDevReplies(m) : m);
const mediaNotice = new WhatsAppMediaNotice();

/** Raíz de composición: único sitio donde los casos de uso reciben sus implementaciones concretas. */
export function getUseCases() {
  const db = getDb();
  const vapid = readVapidKeys(process.env);
  const whatsapp = readWhatsAppConfig(process.env);
  const processedMessages = new DrizzleProcessedMessageRepository(db);
  const stations = new DrizzleStationRepository(db);
  const staff = new DrizzleStaffRepository(db);
  const capacity = new DrizzleCapacityRepository(db);
  const deps = {
    barbers: new DrizzleBarberRepository(db),
    services: new DrizzleServiceRepository(db),
    products: new DrizzleProductRepository(db),
    customers: new DrizzleCustomerRepository(db),
    schedule: new DrizzleScheduleRepository(db),
    appointments: new DrizzleAppointmentRepository(db),
    closeDueTurns: (now: Date, staffId?: string) => closeDueTurns(db, now, staffId),
    projectQueue: (id: string, now: Date) => projectQueueSlot(db, id, now),
    projectWaiting: (now: Date) => projectWaitingCalendar(db, now),
    findCapacityBlocks: (id: string, range: import("@/core/entities/time-slot").TimeSlot) => capacity.findBlocks(id, range),
    siteSettings: new DrizzleSiteSettingsRepository(db),
    images: selectImageStorage(process.env),
    imageOptimizer: new SharpImageOptimizer(),
    pushSubscriptions: new DrizzlePushSubscriptionRepository(db),
    pushSender: vapid ? new WebPushSender(vapid) : null,
    confirmations: new DrizzleConfirmationRepository(db),
    assistantPauses: new DrizzleAssistantPauseRepository(db),
    processedMessages,
    messaging: whatsapp ? devReplies(new WhatsAppCloudSender(whatsapp, fetch, (id) => processedMessages.claim("out:" + id))) : null,
    confirmationNumber: whatsapp?.displayNumber ?? null,
    now: () => new Date(),
    randomBytes: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
  };
  const conversations = new DrizzleConversationRepository(db);
  const memory = new DrizzleConversationStateRepository(db);
  const managePush = new ManagePushUseCase(deps);
  const getAvailableSlots = new GetAvailableSlotsUseCase(deps);
  const createAppointment = new CreateAppointmentUseCase(deps);
  const bookGroup = new BookGroupUseCase({ ...deps, saveMany: (entries, customer) => deps.appointments.saveMany(entries, customer) });
  const bookingConfirmation = new BookingConfirmationUseCase(deps);
  const assistantPause = new AssistantPauseUseCase({ ...deps, autoResumeMinutes: autoResumeMinutes(process.env), ownerPhone: whatsapp?.ownerPhone });
  const botTools = new BotToolExecutor({
    ...deps,
    availability: getAvailableSlots,
    moveIfCurrent: (original, target, barberId) => deps.appointments.moveIfCurrent(original, target, barberId),
    booking: createAppointment,
    groupBooking: bookGroup,
    changeGroup: (members, start, now, preview) => deps.appointments.changeGroup(members, start, now, preview),
    pendingSlot: async (appointment, barberId, start, now) => {
      const professional = await deps.barbers.findById(appointment.barberId);
      if (!professional) return undefined;
      const slots = await findFreeSlotsByBarber(deps, barberId, shopDateOf(start), appointment.slot.durationMinutes, primaryArea(professional), { now, primaryAreaOnly: true });
      return slots.flatMap((entry) => entry.slots).find((slot) => slot.start.getTime() === start.getTime());
    },
    confirmation: bookingConfirmation,
    push: managePush,
  });
  return {
    wasSentByApi: (id: string) => processedMessages.contains("out:" + id),
    closeDueTurns: deps.closeDueTurns,
    getCatalog: new GetCatalogUseCase(deps),
    getAvailableSlots,
    createAppointment,
    bookGroup,
    bookFromPanel: new BookFromPanelUseCase(deps),
    bookingConfirmation,
    /** Lo que escriben al número automático: se reclama cada mensaje y lo atiende el asistente elegido. */
    incomingMessages: new HandleIncomingMessageUseCase({
      processedMessages: deps.processedMessages,
      assistant: mediaNotice.wrap(selectAssistant(process.env, {
        ...deps,
        fallback: bookingConfirmation,
        botNumber: deps.confirmationNumber,
        tools: botTools,
        pause: assistantPause,
        push: managePush,
        conversations,
        memory,
        completedHistory: async (phone) => {
          const customer = await deps.customers.findByPhone(phone);
          if (!customer) return [];
          const completed = await deps.appointments.findRecentCompleted(customer.id);
          const barbers = await deps.barbers.findByIds([...new Set(completed.map((appointment) => appointment.barberId))]);
          return completed.map((appointment) => ({
            services: appointment.services.map((service) => service.name),
            barber: barbers.find((barber) => barber.id === appointment.barberId)?.name,
            date: appointment.slot.start,
          }));
        },
      }), deps.messaging, assistantPause),
    }),
    getAgenda: new GetAgendaUseCase(deps),
    earlyClosure: new EarlyClosureUseCase(deps),
    getStaffDay: new GetStaffDayUseCase(deps.appointments),
    operateStation: new OperateStationUseCase(stations, deps.now),
    getStationDay: new GetStationDayUseCase({
      ...deps,
      pendingAssignments: (staffId) => deps.appointments.findNeedsServiceAssignment(staffId),
      shortAppointments: (ids) => stations.shortAppointments(ids),
      ownerAlerts: (ids) => stations.ownerAlerts(ids),
      countCompleted: (staffId, range) => stations.countCompleted(staffId, range),
    }),
    listActiveStations: () => staff.listActiveStations(),
    findActiveStation: (slug: string) => staff.findActiveStation(slug),
    assistantPause,
    getChats: new GetChatsUseCase({ ...deps, conversations }),
    manageCatalog: new ManageCatalogUseCase(deps),
    manageSchedule: new ManageScheduleUseCase(deps),
    manageSite: new ManageSiteUseCase(deps),
    managePush,
    confirmationCycle: new ConfirmationCycleUseCase({ ...deps, alerts: managePush }),
    changeAppointmentStatus: new ChangeAppointmentStatusUseCase(deps),
  };
}

/** Fotos en el disco del servidor (desarrollo, o hosting con disco propio). */
export function getLocalImages() {
  return new LocalImageStorage(process.env.UPLOADS_DIR || ".uploads");
}

/** La clave pública VAPID: el navegador la necesita para suscribirse. No es secreta. */
export function getVapidPublicKey(): string | null {
  return readVapidKeys(process.env)?.publicKey ?? null;
}

/** Credenciales de WhatsApp, o null si no está configurado. Las usa el webhook para verificar a Meta. */
export function getWhatsAppConfig() {
  return readWhatsAppConfig(process.env);
}

/** El número de WhatsApp del asistente de IA, o null si no está activo (reservar por ahí solo tiene sentido con IA). */
export function getAssistantWhatsApp(): string | null {
  if (!aiAssistantEnabled(process.env)) return null;
  return getWhatsAppConfig()?.displayNumber ?? null;
}

let batcher: MessageBatcher | undefined;

export function getWhatsAppInbox() {
  const inbox = new DrizzleProcessedMessageRepository(getDb());
  const worker = new DrizzleProcessedMessageRepository(getWhatsAppQueueDb());
  const queue = (batcher ??= new MessageBatcher({
    flush: async ({ from }, ids) => {
      const cases = getUseCases();
      const { incomingMessages, managePush } = cases;
      const whatsapp = getWhatsAppConfig();
      const owner = whatsapp?.ownerPhone && from === whatsapp.ownerPhone
        ? getOwnerAssistant({ ...whatsapp, ownerPhone: whatsapp.ownerPhone }, cases) : null;
      const outcome = await worker.runQueued(from, ids, (messages) => owner
        ? owner.handleMessage(joinMessages(messages)) : incomingMessages.handleQueued(joinMessages(messages)));
      if (outcome?.kind === "confirmed" || outcome?.kind === "cancelled") {
        const { kind, appointment } = outcome;
        await (kind === "confirmed" ? managePush.notifyConfirmed(appointment) : managePush.notifyCancelled(appointment))
          .catch((error) => console.error(`aviso al barbero (${kind})`, error));
      }
    },
  }));
  const schedule = (messages: readonly QueuedMessage[]) => Promise.all(messages.map(({ message, batchable }) =>
    queue.add(message, !batchable).catch((error) => console.error(`mensaje pendiente de WhatsApp (…${message.from.slice(-3)})`, error))));
  return {
    enqueue: (messages: readonly QueuedMessage[]) => inbox.enqueue(messages),
    schedule,
    recover: async () => schedule(await inbox.queued()),
  };
}
