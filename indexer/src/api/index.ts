import { db } from "ponder:api";
import schema from "ponder:schema";
import { Hono } from "hono";
import { graphql } from "ponder";

/**
 * Ponder requires an API entrypoint. The web app reads indexed data from Supabase (PostgREST), so this
 * only exposes the GraphQL explorer, handy to inspect the index while developing: http://localhost:42069/graphql
 */
const app = new Hono();

app.use("/graphql", graphql({ db, schema }));

export default app;
