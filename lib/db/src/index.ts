import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = drizzle(pool, { schema });

export * from "./schema";

// Re-export query operators so consumers build SQL with the SAME drizzle-orm
// instance the schema/tables use. Importing operators directly from
// "drizzle-orm" in another package can resolve a different pnpm copy (e.g. a
// peer-dep variant), producing "separate declarations of a private property"
// type errors against our columns.
export { eq, and, or, not, sql, asc, desc, inArray, isNull } from "drizzle-orm";
