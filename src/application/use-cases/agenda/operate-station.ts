import type { IStationRepository, StationCommand, StationResult } from "@/application/ports/repositories/station-repository";
import type { StaffSession } from "@/core/entities/staff-access";
import { canOperateStation } from "@/core/entities/station";

export class OperateStationUseCase {
  constructor(private readonly stations: IStationRepository, private readonly now: () => Date) {}

  async execute(actor: StaffSession, command: StationCommand): Promise<StationResult> {
    if (!canOperateStation(actor, command.staffId)) return "forbidden";
    return this.stations.operate(actor, command, this.now);
  }
}
