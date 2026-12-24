import type { GroupBookingInput } from "@/application/use-cases/booking/book-group";
import type { AppointmentProposal } from "@/application/use-cases/assistant/bot-tool-executor";
import type { ServiceArea } from "@/core/entities/catalog";

export interface BookingDraft {
  area?: ServiceArea;
  awaitingMidnightDate?: boolean;
  serviceIds?: string[];
  barberId?: string | null;
  date?: string;
  time?: string;
  customerName?: string;
  pendingService?: boolean;
  notes?: string;
}

export interface BookingOffer {
  serviceIds: string[];
  barberId?: string | null;
  customerName: string;
  startTime: string;
  expectedBarberIds?: string[];
  expectedDurations?: number[];
  pendingService?: boolean;
  notes?: string;
  group?: Pick<GroupBookingInput, "area" | "mode" | "people">;
}

export type PendingAction =
  | { kind: "BOOKING_OFFER"; booking: BookingOffer; allowConsultation: boolean }
  | { kind: "APPOINTMENT_PROPOSAL"; proposal: AppointmentProposal };

export interface ConversationMemory {
  read(phone: string, now: Date): Promise<{ draft: BookingDraft | null; pending: PendingAction | null }>;
  mergeDraft(phone: string, patch: BookingDraft, now: Date): Promise<void>;
  savePending(phone: string, action: PendingAction, now: Date): Promise<void>;
  takePending(phone: string, now: Date): Promise<PendingAction | "expired" | null>;
  clearPending(phone: string): Promise<void>;
  clearDraft(phone: string): Promise<void>;
}

export type AssistantReply = string | { text: string; pending?: PendingAction; mutated?: boolean; handoff?: boolean };
