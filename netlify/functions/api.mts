import type { Config } from "@netlify/functions";
import { createHash } from "node:crypto";
import { asc, count, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { blocks, evidence } from "../../db/schema.js";

type Block = typeof blocks.$inferSelect;

const SHA256_RE = /^[a-f0-9]{64}$/;
const LIMITS = { caseId: 100, investigator: 120, description: 2000, filename: 255 };

// Serialises a flat object exactly like Python's json.dumps(obj, sort_keys=True),
// so blocks created by the original Python app and new blocks hash the same way.
function pythonJson(obj: Record<string, string | number>): string {
  const esc = (s: string) =>
    JSON.stringify(s).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  const parts = Object.keys(obj)
    .sort()
    .map((k) => `${esc(k)}: ${typeof obj[k] === "number" ? String(obj[k]) : esc(obj[k] as string)}`);
  return `{${parts.join(", ")}}`;
}

function blockHash(b: Omit<Block, "currentHash">): string {
  const payload = pythonJson({
    index: b.index,
    timestamp: b.timestamp,
    filename: b.filename,
    file_hash: b.fileHash,
    previous_hash: b.previousHash,
  });
  return createHash("sha256").update(payload).digest("hex");
}

function toBlockJson(b: Block) {
  return {
    index: b.index,
    timestamp: b.timestamp,
    filename: b.filename,
    file_hash: b.fileHash,
    previous_hash: b.previousHash,
    current_hash: b.currentHash,
  };
}

function nowTimestamp(): string {
  // Same shape as Python's str(datetime.now()): "YYYY-MM-DD HH:MM:SS.ffffff" (UTC)
  return new Date().toISOString().replace("T", " ").replace("Z", "000");
}

async function ensureGenesis() {
  const [first] = await db.select().from(blocks).where(eq(blocks.index, 0));
  if (first) return;
  const genesis = { index: 0, timestamp: nowTimestamp(), filename: "Genesis Block", fileHash: "0", previousHash: "0" };
  await db
    .insert(blocks)
    .values({ ...genesis, currentHash: blockHash(genesis) })
    .onConflictDoNothing();
}

function bad(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > max) return null;
  return v;
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function serializeEvidence(r: typeof evidence.$inferSelect) {
  return {
    id: r.id,
    case_id: r.caseId,
    investigator: r.investigator,
    description: r.description,
    filename: r.filename,
    file_hash: r.fileHash,
    block_index: r.blockIndex,
    upload_time: r.uploadTime,
  };
}

async function registerEvidence(req: Request) {
  const body = await readJson(req);
  if (!body) return bad("Request body must be JSON.");
  const caseId = cleanText(body.case_id, LIMITS.caseId);
  const investigator = cleanText(body.investigator, LIMITS.investigator);
  const description = cleanText(body.description, LIMITS.description);
  const filename = cleanText(body.filename, LIMITS.filename);
  const fileHash = typeof body.file_hash === "string" ? body.file_hash.toLowerCase() : "";
  if (!caseId) return bad("Case ID is required (max 100 characters).");
  if (!investigator) return bad("Investigator name is required (max 120 characters).");
  if (!description) return bad("Description is required (max 2000 characters).");
  if (!filename) return bad("File name is required.");
  if (!SHA256_RE.test(fileHash)) return bad("File hash must be a SHA-256 hex digest.");

  await ensureGenesis();

  const result = await db.transaction(async (tx) => {
    // Serialise appends so two uploads can never claim the same block index.
    await tx.execute(sql`select pg_advisory_xact_lock(7340021)`);
    const [last] = await tx.select().from(blocks).orderBy(desc(blocks.index)).limit(1);
    const block = {
      index: last.index + 1,
      timestamp: nowTimestamp(),
      filename,
      fileHash,
      previousHash: last.currentHash,
    };
    const [savedBlock] = await tx
      .insert(blocks)
      .values({ ...block, currentHash: blockHash(block) })
      .returning();
    const [record] = await tx
      .insert(evidence)
      .values({ caseId, investigator, description, filename, fileHash, blockIndex: savedBlock.index })
      .returning();
    return { block: toBlockJson(savedBlock), evidence: serializeEvidence(record) };
  });

  return Response.json(result, { status: 201 });
}

async function verifyEvidence(req: Request) {
  const body = await readJson(req);
  if (!body) return bad("Request body must be JSON.");
  const caseId = cleanText(body.case_id, LIMITS.caseId);
  const filename = cleanText(body.filename, LIMITS.filename);
  const fileHash = typeof body.file_hash === "string" ? body.file_hash.toLowerCase() : "";
  if (!caseId) return bad("Case ID is required.");
  if (!SHA256_RE.test(fileHash)) return bad("File hash must be a SHA-256 hex digest.");

  const records = await db.select().from(evidence).where(eq(evidence.caseId, caseId)).orderBy(desc(evidence.id));
  const match =
    records.find((r) => r.fileHash === fileHash && r.filename === filename) ??
    records.find((r) => r.fileHash === fileHash);
  const inChain = (await db.select({ index: blocks.index }).from(blocks).where(eq(blocks.fileHash, fileHash))).map(
    (b) => b.index,
  );

  if (match) {
    return Response.json({
      status: "authentic",
      message: "Evidence is authentic. The file matches the hash recorded for this case.",
      record: serializeEvidence(match),
      blocks: inChain,
    });
  }
  const sameName = filename ? records.find((r) => r.filename === filename) : undefined;
  if (sameName) {
    return Response.json({
      status: "tampered",
      message: "Evidence has been modified. The file's hash does not match the hash recorded for this file.",
      record: serializeEvidence(sameName),
      computed_hash: fileHash,
      blocks: inChain,
    });
  }
  return Response.json({
    status: "not_found",
    message: records.length
      ? "No evidence with this file's hash is recorded for this case."
      : "No evidence is recorded for this case ID.",
    computed_hash: fileHash,
    blocks: inChain,
  });
}

async function validateChain() {
  const chain = await db.select().from(blocks).orderBy(asc(blocks.index));
  const problems: { index: number; issue: string }[] = [];
  chain.forEach((b, i) => {
    if (b.index !== i) problems.push({ index: b.index, issue: `Expected block index ${i}` });
    if (blockHash(b) !== b.currentHash) problems.push({ index: b.index, issue: "Block hash does not match its contents" });
    if (i > 0 && b.previousHash !== chain[i - 1].currentHash)
      problems.push({ index: b.index, issue: "Previous hash does not match the prior block" });
  });
  return Response.json({ valid: problems.length === 0, length: chain.length, problems });
}

export default async (req: Request) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
  const method = req.method;

  try {
    if (route === "/stats" && method === "GET") {
      await ensureGenesis();
      const [{ total }] = await db.select({ total: count() }).from(evidence);
      const [{ chainLength }] = await db.select({ chainLength: count() }).from(blocks);
      return Response.json({ total_evidence: total, blocks: chainLength });
    }

    if (route === "/evidence" && method === "GET") {
      const caseId = url.searchParams.get("case_id")?.trim();
      const rows = caseId
        ? await db.select().from(evidence).where(eq(evidence.caseId, caseId)).orderBy(desc(evidence.id))
        : await db.select().from(evidence).orderBy(desc(evidence.id)).limit(500);
      return Response.json({ records: rows.map(serializeEvidence) });
    }

    if (route === "/evidence" && method === "POST") return await registerEvidence(req);
    if (route === "/verify" && method === "POST") return await verifyEvidence(req);

    if (route === "/blockchain" && method === "GET") {
      await ensureGenesis();
      const chain = await db.select().from(blocks).orderBy(asc(blocks.index));
      return Response.json({ chain: chain.map(toBlockJson) });
    }

    if (route === "/blockchain/validate" && method === "GET") return await validateChain();

    if (route === "/blockchain/download" && method === "GET") {
      await ensureGenesis();
      const chain = await db.select().from(blocks).orderBy(asc(blocks.index));
      return new Response(JSON.stringify(chain.map(toBlockJson), null, 4), {
        headers: {
          "content-type": "application/json",
          "content-disposition": 'attachment; filename="blockchain.json"',
        },
      });
    }

    return bad("Not found", 404);
  } catch (err) {
    console.error(err);
    return bad("Something went wrong on the server. Please try again.", 500);
  }
};

export const config: Config = {
  path: "/api/*",
};
