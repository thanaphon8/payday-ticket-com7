import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";
import { downloadSlip } from "@/lib/drive";

// ส่งรูปสลีปจาก Google Drive ให้ admin ดู (รูปไม่เปิดสาธารณะ ผ่านเว็บเราเท่านั้น)
// ใช้ ETag = fileId: ถ้า admin เปลี่ยนรูปสลีปใหม่ fileId จะเปลี่ยน เบราว์เซอร์จะได้รูปใหม่ทันที
// ถ้ายังเป็นรูปเดิมจะตอบ 304 ไม่ต้องดึงจาก Drive ซ้ำ
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return NextResponse.json({ error: "ไม่มีสิทธิ์" }, { status: guard.status });

  const { id } = await params;
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });

  const db = await getDb();
  const pay = await db.collection("payments").findOne({ _id: new ObjectId(id) });
  const slip = pay?.slipId ? await db.collection("slips").findOne({ _id: pay.slipId }) : null;
  if (!slip?.fileId) return NextResponse.json({ error: "ไม่พบรูปสลีป" }, { status: 404 });

  const etag = `"${String(slip.fileId)}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
  }

  try {
    const buf = await downloadSlip(slip.fileId as string);
    return new NextResponse(new Uint8Array(buf), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-cache", ETag: etag },
    });
  } catch (e) {
    console.error("ดึงสลีปจาก Drive ไม่สำเร็จ:", e);
    return NextResponse.json({ error: "ดึงรูปจาก Drive ไม่ได้" }, { status: 502 });
  }
}