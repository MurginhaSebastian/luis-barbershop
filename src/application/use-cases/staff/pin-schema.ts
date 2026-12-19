import { z } from "zod";
import type { StaffRole } from "@/core/entities/staff-access";

const pinSchemas = {
  OWNER: z.string().regex(/^\d{6}$/u),
  STAFF: z.string().regex(/^\d{4}$/u),
};

/** El rol lo determina el servidor a partir del perfil real. */
export const pinSchemaForRole = (role: StaffRole) => pinSchemas[role];
