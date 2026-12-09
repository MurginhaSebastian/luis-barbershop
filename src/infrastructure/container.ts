import { DrizzleConversationStateRepository } from "./db/repositories/conversation-state-repository";
import { MessageBatcher } from "@/application/use-cases/assistant/message-batcher";
import { BotToolExecutor } from "@/application/use-cases/assistant/bot-tool-executor";
import { HandleIncomingMessageUseCase } from "@/application/use-cases/assistant/handle-incoming-message";
import { ChangeAppointmentStatusUseCase } from "@/application/use-cases/agenda/change-appointment-status";
import { GetAgendaUseCase } from "@/application/use-cases/agenda/get-agenda";
import { ManageCatalogUseCase } from "@/application/use-cases/admin/manage-catalog";
import { ManageSiteUseCase } from "@/application/use-cases/admin/manage-site";
import { ManagePushUseCase } from "@/application/use-cases/push/manage-push";
import { ManageScheduleUseCase } from "@/application/use-cases/admin/manage-schedule";
import { GetAvailableSlotsUseCase } from "@/application/use-cases/booking/get-available-slots";
import { BookFromPanelUseCase } from "@/application/use-cases/booking/book-from-panel";
import { CreateAppointmentUseCase } from "@/application/use-cases/booking/create-appointment";
import { BookingConfirmationUseCase } from "@/application/use-cases/booking/booking-confirmation";
import { AssistantPauseUseCase } from "@/application/use-cases/assistant/assistant-pause";
import { ConfirmationCycleUseCase } from "@/application/use-cases/booking/confirmation-cycle";
import { GetChatsUseCase } from "@/application/use-cases/chats/get-chats";
import { GetCatalogUseCase } from "@/application/use-cases/catalog/get-catalog";
import { aiAssistantEnabled, selectAssistant } from "./assistant/select-assistant";
import { getDb } from "./db/client";
import { DrizzleAppointmentRepository } from "./db/repositories/appointment-repository";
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
import { DrizzleProcessedMessageRepository } from "./db/repositories/processed-message-repository";
import { readWhatsAppConfig, WhatsAppCloudSender } from "./whatsapp/whatsapp-cloud";
import type { IMessagingService } from "@/application/ports/messaging";
import { withDevReplies } from "./whatsapp/dev-replies";

const devReplies = (m: IMessagingService) => (process.env.NODE_ENV !== "production" ? withDevReplies(m) : m);

/** Raíz de composición: único sitio donde los casos de uso reciben sus implementaciones concretas. */
export function getUseCases() {
  const db = getDb();
  const vapid = readVapidKeys(process.env);
  const whatsapp = readWhatsAppConfig(process.env);
  const processedMessages = new DrizzleProcessedMessageRepository(db);
  const deps = {
    barbers: new DrizzleBarberRepository(db),
    services: new DrizzleServiceRepository(db),
    products: new DrizzleProductRepository(db),
    customers: new DrizzleCustomerRepository(db),
    schedule: new DrizzleScheduleRepository(db),
    appointments: new DrizzleAppointmentRepository(db),
    siteSettings: new DrizzleSiteSettingsRepository(db),
    images: selectImageStorage(process.env),
    imageOptimizer: new SharpImageOptimizer(),
    pushSubscriptions: new DrizzlePushSubscriptionRepository(db),
    pushSender: vapid ? new WebPushSender(vapid) : null,
    confirmations: new DrizzleConfirmationRepository(db),
    assistantPauses: new DrizzleAssistantPauseRepository(db),
    processedMessages,
    siteUrl: process.env.SITE_URL?.replace(/\/$/, ""),
    rebookByChat: aiAssistantEnabled(process.env) && whatsapp !== null,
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
  const bookingConfirmation = new BookingConfirmationUseCase(deps);
  const assistantPause = new AssistantPauseUseCase(deps);
  const botTools = new BotToolExecutor({
    ...deps,
    availability: getAvailableSlots,
    moveIfCurrent: (original, target, barberId) => deps.appointments.moveIfCurrent(original, target, barberId),
    booking: createAppointment,
    confirmation: bookingConfirmation,
    push: managePush,
  });
  return {
    wasSentByApi: (id: string) => processedMessages.contains("out:" + id),
    getCatalog: new GetCatalogUseCase(deps),
    getAvailableSlots,
    createAppointment,
    bookFromPanel: new BookFromPanelUseCase(deps),
    bookingConfirmation,
    /** Lo que escriben al número automático: se reclama cada mensaje y lo atiende el asistente elegido. */
    incomingMessages: new HandleIncomingMessageUseCase({
      processedMessages: deps.processedMessages,
      assistant: selectAssistant(process.env, {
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
      }),
    }),
    getAgenda: new GetAgendaUseCase(deps),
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

let batcher: MessageBatcher | null | undefined;

/**
 * Agrupa los textos seguidos de un celular (WHATSAPP_DEBOUNCE_MS, 3500 por defecto; 0 lo apaga). Solo con algún proveedor de IA
 * activa: el asistente básico responde a códigos, que no se agrupan. Memoizado: el búfer vive en el proceso.
 */
export function getMessageBatcher(): MessageBatcher | null {
  if (batcher !== undefined) return batcher;
  const raw = process.env.WHATSAPP_DEBOUNCE_MS?.trim();
  const delayMs = raw ? Number(raw) : 3500;
  batcher =
    aiAssistantEnabled(process.env) && delayMs > 0
      ? new MessageBatcher({ delayMs, flush: (message, claimedIds) => getUseCases().incomingMessages.handleClaimed(message, claimedIds) })
      : null;
  return batcher;
}
