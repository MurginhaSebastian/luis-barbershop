import { redirect } from "next/navigation";

/** Compatibilidad con enlaces antiguos: la gestión vive en Equipo y Accesos. */
export default function BarberosPage() {
  redirect("/panel/equipo");
}
