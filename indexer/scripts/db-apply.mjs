// Applies supabase/sql/expose_network.sql for one network: RLS + read-only API views.
//
//   npm run db:apply -- --network base-sepolia              # direct Postgres (DATABASE_URL)
//   npm run db:apply -- --network local --via api           # Supabase Management API (HTTPS only)
//
// Postgres mode needs DATABASE_URL. API mode needs SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF.
// In both modes, if the token + ref are present, the API schema is added to PostgREST's exposed schemas.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const network = flag("network", process.env.PONDER_NETWORK ?? "local");
const slug = network.replaceAll("-", "_");
const ponderSchema = flag("ponder-schema", process.env.DATABASE_SCHEMA ?? `ponder_${slug}`);
const apiSchema = flag("api-schema", `api_${slug}`);
const via = flag("via", process.env.DATABASE_URL ? "pg" : "api");

for (const [label, value] of [["ponder schema", ponderSchema], ["api schema", apiSchema]]) {
  if (!/^[a-z][a-z0-9_]{0,40}$/.test(value)) throw new Error(`Invalid ${label} name: ${value}`);
}

const template = readFileSync(resolve(here, "../../supabase/sql/expose_network.sql"), "utf8");
const sql = template.replaceAll("{{PONDER}}", ponderSchema).replaceAll("{{API}}", apiSchema);

const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.SUPABASE_PROJECT_REF;

async function management(path, init = {}) {
  const res = await fetch(`https://api.supabase.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "milestone-escrow", ...init.headers },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase API ${res.status} on ${path}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

if (via === "pg") {
  const { default: pg } = await import("pg");
  const host = new URL(process.env.DATABASE_URL).hostname;
  const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(host);
  // Supabase's pooler certificate is signed by Supabase's own CA: encrypted, but not verified against Node's store.
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: isLocalHost ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
} else {
  if (!token || !ref) throw new Error("API mode needs SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF.");
  await management(`/v1/projects/${ref}/database/query`, { method: "POST", body: JSON.stringify({ query: sql }) });
}
console.log(`Applied: ${ponderSchema} -> ${apiSchema} (via ${via})`);

// Expose the API schema to PostgREST (additive; never removes schemas that are already exposed).
if (token && ref) {
  const current = await management(`/v1/projects/${ref}/postgrest`);
  const schemas = new Set(String(current.db_schema).split(",").map((s) => s.trim()).filter(Boolean));
  if (!schemas.has(apiSchema)) {
    schemas.add(apiSchema);
    await management(`/v1/projects/${ref}/postgrest`, { method: "PATCH", body: JSON.stringify({ db_schema: [...schemas].join(",") }) });
    console.log(`Exposed ${apiSchema} through PostgREST.`);
  } else {
    console.log(`${apiSchema} is already exposed through PostgREST.`);
  }
} else {
  console.log(`Remember to add "${apiSchema}" to Supabase > Settings > API > Exposed schemas.`);
}
