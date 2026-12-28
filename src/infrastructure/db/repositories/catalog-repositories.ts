import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { IAdminProductRepository } from "@/application/ports/repositories/product-repository";
import type { IAdminServiceRepository, ServiceGoalChange } from "@/application/ports/repositories/service-repository";
import { CONSULTATION_CUT_ID, isPublicService, type Barber, type Product, type Service } from "@/core/entities/catalog";
import { InvalidCatalogError, NotFoundError } from "@/core/errors/domain-errors";
import type { Db } from "../client";
import { appointmentProducts, appointments, appointmentServices, auditLogs, barbers, products, services } from "../schema";
import { waitingQueue } from "../queue-schema";
import { activeRealBarbers, realBarbers } from "./barber-visibility";

export class DrizzleServiceRepository implements IAdminServiceRepository {
  constructor(private readonly db: Db) {}

  async findByIds(ids: readonly string[]): Promise<Service[]> {
    if (ids.length === 0) return [];
    return this.db.select(serviceFields).from(services).where(and(inArray(services.id, [...ids]), isNull(services.deletedAt)));
  }

  async findAllActive(): Promise<Service[]> {
    return (await this.db.select(serviceFields).from(services).where(and(eq(services.active, true), isNull(services.deletedAt), ne(services.id, CONSULTATION_CUT_ID))).orderBy(services.name)).filter(isPublicService);
  }

  async findAll(): Promise<Service[]> {
    return this.db.select(serviceFields).from(services).where(and(isNull(services.deletedAt), ne(services.id, CONSULTATION_CUT_ID))).orderBy(services.name);
  }

  async save(service: Service, updateOnly = false, goal?: ServiceGoalChange): Promise<void> {
    const { countsForGoal: existingGoal, ...fields } = service;
    void existingGoal;
    const row = { ...fields, area: service.area ?? "barberia", ...(goal && { countsForGoal: goal.countsForGoal }) };
    const persist = async (db: Pick<Db, "update" | "insert">) => {
      if (updateOnly) {
        const updated = await db.update(services).set(row).where(and(eq(services.id, service.id), isNull(services.deletedAt), ne(services.id, CONSULTATION_CUT_ID))).returning({ id: services.id });
        if (!updated.length) throw new NotFoundError("El servicio");
        return;
      }
      await db.insert(services).values(row).onConflictDoUpdate({ target: services.id, set: row, setWhere: isNull(services.deletedAt) });
    };
    if (!goal) return persist(this.db);
    await this.db.transaction(async (tx) => {
      const [owner] = await tx.select({ id: barbers.id }).from(barbers).where(and(eq(barbers.id, goal.actor.staffId),
        eq(barbers.role, "OWNER"), eq(barbers.active, true), eq(barbers.tokenVersion, goal.actor.tokenVersion))).for("share");
      if (!owner || goal.actor.role !== "OWNER") throw new InvalidCatalogError("Solo el dueño puede cambiar la meta.");
      const [before] = await tx.select({ counts: services.countsForGoal }).from(services).where(eq(services.id, service.id)).for("update");
      await persist(tx);
      if (!before || before.counts !== goal.countsForGoal) await tx.insert(auditLogs).values({
        actorId: owner.id, action: "SERVICE_GOAL_UPDATED", subjectType: "service", subjectId: service.id,
        before: before ? { countsForGoal: before.counts } : null, after: { countsForGoal: goal.countsForGoal },
      });
    });
  }

  async delete(id: string, now: Date): Promise<"deleted" | "archived"> {
    return this.db.transaction(async (tx) => {
      const [service] = await tx.select().from(services).where(and(eq(services.id, id), isNull(services.deletedAt), ne(services.id, CONSULTATION_CUT_ID))).for("update");
      if (!service) throw new NotFoundError("El servicio");
      const queueReferences = await tx.select({ id: waitingQueue.id, status: waitingQueue.status }).from(waitingQueue).where(eq(waitingQueue.serviceId, id));
      const waiting = queueReferences.filter((entry) => entry.status === "WAITING");
      if (waiting.length) throw new InvalidCatalogError(`Tiene ${waiting.length} turnos en espera. Retíralos de la cola o define otro servicio antes de eliminarlo.`);
      const linked = await tx.select({ status: appointments.status, start: appointments.startsAt }).from(appointmentServices)
        .innerJoin(appointments, eq(appointmentServices.appointmentId, appointments.id)).where(eq(appointmentServices.serviceId, id));
      const upcoming = linked.filter((a) => a.start >= now && ["PENDING", "CONFIRMED", "AT_RISK"].includes(a.status)).length;
      if (upcoming > 0) throw new InvalidCatalogError(`Tiene ${upcoming} citas futuras. Puedes ocultarlo o cancelar/reprogramar las citas antes de eliminarlo.`);
      if (linked.length || queueReferences.length) {
        await tx.update(services).set({ deletedAt: now, active: false }).where(eq(services.id, id));
        return "archived";
      }
      await tx.delete(services).where(eq(services.id, id));
      return "deleted";
    });
  }
}

export class DrizzleProductRepository implements IAdminProductRepository {
  constructor(private readonly db: Db) {}

  async findByIds(ids: readonly string[]): Promise<Product[]> {
    if (ids.length === 0) return [];
    return this.db.select(productFields).from(products).where(and(inArray(products.id, [...ids]), isNull(products.deletedAt)));
  }

  async findAllActive(): Promise<Product[]> {
    return this.db.select(productFields).from(products).where(and(eq(products.active, true), isNull(products.deletedAt))).orderBy(products.name);
  }

  async findAll(): Promise<Product[]> {
    return this.db.select(productFields).from(products).where(isNull(products.deletedAt)).orderBy(products.name);
  }

  async save(product: Product, updateOnly = false): Promise<void> {
    if (updateOnly) {
      const updated = await this.db.update(products).set(product).where(and(eq(products.id, product.id), isNull(products.deletedAt))).returning({ id: products.id });
      if (!updated.length) throw new NotFoundError("El producto");
      return;
    }
    await this.db.insert(products).values(product).onConflictDoUpdate({ target: products.id, set: product, setWhere: isNull(products.deletedAt) });
  }

  async delete(id: string, now: Date): Promise<"deleted" | "archived"> {
    return this.db.transaction(async (tx) => {
      const [product] = await tx.select().from(products).where(and(eq(products.id, id), isNull(products.deletedAt))).for("update");
      if (!product) throw new NotFoundError("El producto");
      const linked = await tx.select({ id: appointmentProducts.appointmentId }).from(appointmentProducts).where(eq(appointmentProducts.productId, id)).limit(1);
      if (linked.length) {
        await tx.update(products).set({ deletedAt: now, active: false }).where(eq(products.id, id));
        return "archived";
      }
      await tx.delete(products).where(eq(products.id, id));
      return "deleted";
    });
  }
}

export class DrizzleBarberRepository implements IBarberRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<Barber | null> {
    const [row] = await this.db.select(barberFields).from(barbers).where(eq(barbers.id, id));
    return row ?? null;
  }

  async findByIds(ids: readonly string[]): Promise<Barber[]> {
    if (ids.length === 0) return [];
    return this.db.select(barberFields).from(barbers).where(inArray(barbers.id, [...ids]));
  }

  async findAllActive(): Promise<Barber[]> {
    return this.db.select(barberFields).from(barbers).where(activeRealBarbers).orderBy(barbers.name);
  }

  async findAll(): Promise<Barber[]> {
    return this.db.select(barberFields).from(barbers).where(realBarbers).orderBy(barbers.name);
  }

  async save(barber: Barber): Promise<void> {
    const row = { ...barber, isOwner: barber.isOwner ?? false, areas: barber.areas ?? ["barberia"] };
    await this.db.insert(barbers).values(row).onConflictDoUpdate({ target: barbers.id, set: {
      ...row, updatedAt: new Date(),
      tokenVersion: sql`${barbers.tokenVersion} + CASE WHEN ${barbers.active} IS DISTINCT FROM excluded.active THEN 1 ELSE 0 END`,
    }, setWhere: realBarbers });
  }
}

const barberFields = { id: barbers.id, name: barbers.name, active: barbers.active, isOwner: barbers.isOwner, areas: barbers.areas };

const serviceFields = { id: services.id, name: services.name, durationMinutes: services.durationMinutes, priceCents: services.priceCents, active: services.active, imageUrl: services.imageUrl, description: services.description, area: services.area, countsForGoal: services.countsForGoal };
const productFields = { id: products.id, name: products.name, priceCents: products.priceCents, active: products.active, imageUrl: products.imageUrl };
