import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../ponder.schema";

/**
 * The Supabase read API (supabase/sql/expose_network.sql) selects Ponder columns by name. If someone renames
 * a column in ponder.schema.ts, this fails instead of breaking the views in production.
 */
const sql = readFileSync(resolve(__dirname, "../../supabase/sql/expose_network.sql"), "utf8");

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

describe("ponder.schema.ts vs the Supabase views", () => {
  const tables = [schema.escrow, schema.milestone, schema.escrowEvent];

  it("uses the table names the SQL reads from", () => {
    for (const t of tables) expect(sql).toContain(`{{PONDER}}.${getTableName(t)}`);
  });

  it("every column of every table is exposed by its view", () => {
    for (const t of tables) {
      const name = getTableName(t);
      // the view body that selects from this table
      const body = sql.split("create or replace view").find((b) => b.includes(`from {{PONDER}}.${name};`));
      expect(body, `view for ${name}`).toBeDefined();
      for (const column of Object.values(getTableColumns(t))) {
        const col = (column as { name: string }).name;
        const re = new RegExp(`(^|[\\s,"])${col}("|::|,|\\s|$)`);
        expect(re.test(body!), `${name}.${col} missing from its view`).toBe(true);
      }
    }
  });

  it("column names are the snake_case of the TypeScript keys", () => {
    for (const t of tables) {
      for (const [key, column] of Object.entries(getTableColumns(t))) {
        expect((column as { name: string }).name).toBe(snake(key));
      }
    }
  });
});
