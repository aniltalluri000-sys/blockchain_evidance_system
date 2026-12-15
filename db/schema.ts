import { pgTable, serial, text, integer, timestamp, index } from "drizzle-orm/pg-core";

export const evidence = pgTable(
  "evidence",
  {
    id: serial().primaryKey(),
    caseId: text("case_id").notNull(),
    investigator: text().notNull(),
    description: text().notNull(),
    filename: text().notNull(),
    fileHash: text("file_hash").notNull(),
    blockIndex: integer("block_index"),
    uploadTime: timestamp("upload_time", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("evidence_case_id_idx").on(t.caseId)],
);

// Hash-linked chain. Timestamps are kept as text because they are part of the hashed payload.
export const blocks = pgTable("blocks", {
  index: integer().primaryKey(),
  timestamp: text().notNull(),
  filename: text().notNull(),
  fileHash: text("file_hash").notNull(),
  previousHash: text("previous_hash").notNull(),
  currentHash: text("current_hash").notNull(),
});
