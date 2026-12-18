import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toFileShape, type FileShape } from "@/lib/types";
import { deleteUpload } from "@/lib/files";

export const dynamic = "force-dynamic";

const SWEEP_INTERVAL_MS = 60_000; // Sweep expired files at most once per 60s per container
const lastSweepBySession = new Map<string, number>();

async function sweepExpiredForSession(sessionId: string, now: Date): Promise<void> {
  const expired = await db.file.findMany({
    where: { sessionId, expiresAt: { not: null, lt: now } },
    select: { id: true, storedName: true, fileType: true },
  });

  if (expired.length === 0) return;

  for (const f of expired) {
    try {
      await deleteUpload(f.storedName, f.fileType);
    } catch (err) {
      console.error("[api/sessions/files] failed to delete expired upload:", err);
    }
  }
  await db.file.deleteMany({
    where: { id: { in: expired.map((f) => f.id) } },
  });
}

/**
 * GET /api/sessions/[id]/files
 * Returns non-expired files in a single indexed query ordered by createdAt desc.
 * Throttles expired-row deletion to at most once every 60s so 1.5s polling stays fast.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const now = new Date();
  const nowMs = now.getTime();
  const lastSweep = lastSweepBySession.get(id) ?? 0;

  if (nowMs - lastSweep >= SWEEP_INTERVAL_MS) {
    lastSweepBySession.set(id, nowMs);
    await sweepExpiredForSession(id, now).catch((err) => {
      console.error("[api/sessions/files] sweep error:", err);
    });
  }

  const files = await db.file.findMany({
    where: {
      sessionId: id,
      OR: [{ expiresAt: null }, { expiresAt: { gte: now } }],
    },
    select: {
      id: true,
      sessionId: true,
      filename: true,
      storedName: true,
      mimeType: true,
      size: true,
      fileType: true,
      pageCount: true,
      studentName: true,
      createdAt: true,
      printedAt: true,
      printed: true,
      expiresAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const shapes: FileShape[] = files.map((f) => toFileShape(f));
  return NextResponse.json(
    { files: shapes },
    { headers: { "Cache-Control": "no-store" } },
  );
}
