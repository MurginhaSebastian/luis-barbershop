import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { IBarberRepository } from "@/application/ports/repositories/barber-repository";
import type { IProductRepository } from "@/application/ports/repositories/product-repository";
import type { IServiceRepository } from "@/application/ports/repositories/service-repository";
import { CONSULTATION_CUT_ID, type Barber, type Product, type Service } from "@/core/entities/catalog";
import type { Db } from "../client";
import { barbers, products, services } from "../schema";
import { activeRealBarbers, realBarbers } from "./barber-visibility";

export class DrizzleServiceRepository implements IServiceRepository {
  constructor(private readonly db: Db) {}

  async findByIds(ids: readonly string[]): Promise<Service[]> {
    if (ids.length === 0) return [];
    return this.db.select().from(services).where(inArray(services.id, [...ids]));
  }

  async findAllActive(): Promise<Service[]> {
    return this.db.select().from(services).where(and(eq(services.active, true), ne(services.id, CONSULTATION_CUT_ID))).orderBy(services.name);
  }

  async findAll(): Promise<Service[]> {
    return this.db.select().from(services).where(ne(services.id, CONSULTATION_CUT_ID)).orderBy(services.name);
  }

  async save(service: Service): Promise<void> {
    const row = { ...service, area: service.area ?? "barberia" };
    await this.db.insert(services).values(row).onConflictDoUpdate({ target: services.id, set: row });
  }
}

export class DrizzleProductRepository implements IProductRepository {
  constructor(private readonly db: Db) {}

  async findByIds(ids: readonly string[]): Promise<Product[]> {
    if (ids.length === 0) return [];
    return this.db.select().from(products).where(inArray(products.id, [...ids]));
  }

  async findAllActive(): Promise<Product[]> {
    return this.db.select().from(products).where(eq(products.active, true)).orderBy(products.name);
  }

  async findAll(): Promise<Product[]> {
    return this.db.select().from(products).orderBy(products.name);
  }

  async save(product: Product): Promise<void> {
    await this.db.insert(products).values(product).onConflictDoUpdate({ target: products.id, set: product });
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
