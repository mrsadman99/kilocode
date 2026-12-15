import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { SessionTable } from "../../session/sql"

/**
 * Service-call usage ledger: one row per service LLM call (auto title, branch
 * naming, commit message, enhance prompt, plan followup) attributed to the
 * parent session whose counters the call was folded into.
 */
export const ServiceUsageTable = sqliteTable(
  "kilo_service_usage",
  {
    id: text().notNull().primaryKey(),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    provider_id: text().notNull(),
    model_id: text().notNull(),
    variant: text(),
    steps: integer().notNull().default(0),
    attempts: integer().notNull().default(1),
    cost: real().notNull().default(0),
    tokens_input: integer().notNull().default(0),
    tokens_output: integer().notNull().default(0),
    tokens_reasoning: integer().notNull().default(0),
    tokens_cache_read: integer().notNull().default(0),
    tokens_cache_write: integer().notNull().default(0),
    status: text().notNull().default("completed"),
    time_created: integer().notNull(),
    time_completed: integer(),
  },
  (table) => [index("kilo_service_usage_session_idx").on(table.session_id, table.time_created)],
)
