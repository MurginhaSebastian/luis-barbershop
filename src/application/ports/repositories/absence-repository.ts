export interface AbsenceConflict {
  id: string;
  kind: "appointment" | "waiting";
  name: string;
  phone: string | null;
  start: string | null;
  alternatives: { id: string; name: string }[];
}
