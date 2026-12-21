import type { Product } from "@/core/entities/catalog";

export interface IProductRepository {
  findByIds(ids: readonly string[]): Promise<Product[]>;
  findAllActive(): Promise<Product[]>;
  /** También los ocultos, para el panel. */
  findAll(): Promise<Product[]>;
  save(product: Product, updateOnly?: boolean): Promise<void>;
}

export interface IAdminProductRepository extends IProductRepository {
  delete(id: string, now: Date): Promise<"deleted" | "archived">;
}
