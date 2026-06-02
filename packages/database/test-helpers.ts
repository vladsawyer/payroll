import { getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';

// biome-ignore lint/suspicious/noExplicitAny: introspection helpers operate over arbitrary Drizzle tables
type AnyTable = any;

export interface FkInfo {
  columns: string[];
  foreignColumns: string[];
  foreignTable: string;
  onDelete?: string;
}

export interface IdxInfo {
  name?: string;
  unique: boolean;
  method: string;
  columns: string[];
  isPartial: boolean;
}

export function colNames(table: AnyTable): string[] {
  return Object.values(getTableColumns(table)).map((c: AnyTable) => c.name);
}

export function col(table: AnyTable, dbName: string): AnyTable | undefined {
  return Object.values(getTableColumns(table)).find((c: AnyTable) => c.name === dbName);
}

export function hasCol(table: AnyTable, dbName: string): boolean {
  return colNames(table).includes(dbName);
}

export function foreignKeys(table: AnyTable): FkInfo[] {
  return getTableConfig(table).foreignKeys.map((fk: AnyTable) => {
    const ref = fk.reference();
    return {
      columns: ref.columns.map((c: AnyTable) => c.name),
      foreignColumns: ref.foreignColumns.map((c: AnyTable) => c.name),
      foreignTable: getTableConfig(ref.foreignTable).name,
      onDelete: fk.onDelete,
    };
  });
}

/** FK whose local column matches `localColName`. */
export function fkFor(table: AnyTable, localColName: string): FkInfo | undefined {
  return foreignKeys(table).find((fk) => fk.columns.includes(localColName));
}

export function indexes(table: AnyTable): IdxInfo[] {
  return getTableConfig(table).indexes.map((i: AnyTable) => ({
    name: i.config.name,
    unique: i.config.unique,
    method: i.config.method,
    columns: i.config.columns.map((c: AnyTable) => c.name ?? '(expr)'),
    isPartial: !!i.config.where,
  }));
}

export function indexByName(table: AnyTable, name: string): IdxInfo | undefined {
  return indexes(table).find((i) => i.name === name);
}

export function uniqueIndexes(table: AnyTable): IdxInfo[] {
  return indexes(table).filter((i) => i.unique);
}

export function checks(table: AnyTable): string[] {
  return getTableConfig(table).checks.map((c: AnyTable) => c.name);
}

export function tableName(table: AnyTable): string {
  return getTableConfig(table).name;
}
