export const OWNER_ALERT_KINDS = ["report", "waiting-void", "cut-void", "short-cut"] as const;
export type OwnerAlertKind = typeof OWNER_ALERT_KINDS[number];
export type OwnerAlert = {
  kind: OwnerAlertKind; subjectId: string; eventAt: Date; staffId: string | null;
  professional: string; client: string; actor: string | null; reason: string | null;
  turnNumber: number | null; canVoid: boolean;
};
