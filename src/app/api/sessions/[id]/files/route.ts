import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toFileShape, type FileShape } from "@/lib/types";
import { deleteUpload } from "@/lib/files";

export const dynamic = "force-dynamic";

/**
 * GET /api/sessions/[id]/files
 * First sweeps expired files for this session (silent delete), then returns
 * the remaining files ordered by createdAt desc.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const now = new Date();
  // Find expired rows belonging to this session.
  const expired = await db.file.findMany({
    where: { sessionId: id, expiresAt: { not: null, lt: now } },
    select: { id: true, storedName: true, fileType: true },
  });

  if (expired.length > 0) {
    // Wipe disk files first (best-effort so storage errors never block listing), then DB rows.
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

  const files = await db.file.findMany({
    where: { sessionId: id },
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
