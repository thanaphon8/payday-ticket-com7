import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";

// จุดเริ่มนับยอดเงินสดหน้างาน (ไม่ลบประวัติสแกน แค่ตั้งเวลาเริ่มนับใหม่)
// at   = เวลาเริ่มนับปัจจุบัน (null = นับตั้งแต่เริ่มต้น)
// prev = ประวัติจุดเริ่มนับก่อนหน้า ใช้ย้อนกลับการรีเซ็ตทีละครั้ง
type CashDoc = { _id: string; at: string | null; prev: (string | null)[] };
const DOC_ID = "cashReset";

function guardError(status: number) {
  return NextResponse.json({ error: status === 401 ? "กรุณากรอกรหัสผ่าน admin" : "ไม่มีสิทธิ์" }, { status });
}

export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guardError(guard.status);

  const db = await getDb();
  const doc = await db.collection<CashDoc>("settings").findOne({ _id: DOC_ID });
  return NextResponse.json({ resetAt: doc?.at ?? null, canUndo: (doc?.prev.length ?? 0) > 0 });
}

// body: { action: "reset" } = ตั้งจุดเริ่มนับใหม่ตั้งแต่ตอนนี้ / { action: "undo" } = ย้อนกลับการรีเซ็ตครั้งล่าสุด
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guardError(guard.status);

  const body = (await req.json().catch(() => ({}))) as { action?: string };
  const db = await getDb();
  const col = db.collection<CashDoc>("settings");
  const doc = await col.findOne({ _id: DOC_ID });
  const at = doc?.at ?? null;
  const prev = doc?.prev ?? [];

  if (body.action === "reset") {
    const now = new Date().toISOString();
    const next: CashDoc = { _id: DOC_ID, at: now, prev: [...prev, at].slice(-50) };
    await col.replaceOne({ _id: DOC_ID }, next, { upsert: true });
    return NextResponse.json({ ok: true, resetAt: now, canUndo: true });
  }

  if (body.action === "undo") {
    if (prev.length === 0) {
      return NextResponse.json({ error: "ไม่มีการรีเซ็ตให้ย้อนกลับ" }, { status: 400 });
    }
    const restored = prev[prev.length - 1];
    const next: CashDoc = { _id: DOC_ID, at: restored, prev: prev.slice(0, -1) };
    await col.replaceOne({ _id: DOC_ID }, next, { upsert: true });
    return NextResponse.json({ ok: true, resetAt: restored, canUndo: next.prev.length > 0 });
  }

  return NextResponse.json({ error: "คำสั่งไม่ถูกต้อง" }, { status: 400 });
}