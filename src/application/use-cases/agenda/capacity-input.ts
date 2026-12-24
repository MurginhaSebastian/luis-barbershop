import { z } from "zod";
import { CAPACITY_CLOCK_TIME } from "@/core/scheduling/capacity";

const clockTime = z.string().regex(CAPACITY_CLOCK_TIME);
export const capacityWindowSchema = z.object({
  staffId: z.uuid().nullable(),
  fromTime: clockTime.optional(),
  toTime: clockTime.optional(),
});
