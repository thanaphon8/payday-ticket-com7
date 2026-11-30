import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";
import { PAYMENT_TTL_MINUTES, fulfillPayment } from "@/lib/tickets";
import { compressSlip } from "@/lib/slip";
import { uploadSlip } from "@/lib/drive";

// อัปโหลดรูปขึ้น Drive ใช้เวลานาน ขยายเวลาฟังก์ชัน
export const maxDuration = 60;

const MAX_BYTES = 8 * 1024 * 1024;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp"];

// admin กดอนุมัติ / ปฏิเสธ: body = { action: "approve" } หรือ { action: "reject", reason }
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const { id } = await params;
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
  const paymentId = new ObjectId(id);

  const body = await req.json().catch(() => null);
  const action = body?.action;
  const db = await getDb();
  const payments = db.collection("payments");
  const slips = db.collection("slips");
  const nowIso = new Date().toISOString();

  const pay = await payments.findOne({ _id: paymentId });
  if (!pay) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });

  if (action === "approve") {
    // เปลี่ยนจาก reviewing เป็น approved ได้ครั้งเดียว (กัน admin สองคนกดชนกัน)
    const r = await payments.updateOne(
      { _id: paymentId, status: "reviewing" },
      { $set: { status: "approved", approvedAt: nowIso, reviewedBy: guard.user.id } },
    );
    if (r.matchedCount === 0)
      return NextResponse.json({ error: "รายการนี้ถูกจัดการไปแล้ว รีเฟรชหน้าจอ" }, { status: 409 });
    if (pay.slipId) await slips.updateOne({ _id: pay.slipId }, { $set: { status: "approved" } });
    await fulfillPayment(db, paymentId);
    return NextResponse.json({ ok: true, status: "approved" });
  }

  if (action === "reject") {
    const reason = String(body?.reason ?? "").trim().slice(0, 200);
    if (reason.length < 2) return NextResponse.json({ error: "ใส่เหตุผลที่ปฏิเสธ" }, { status: 400 });
    // ปฏิเสธแล้วให้เวลาผู้ซื้อส่งสลีปใหม่อีก PAYMENT_TTL_MINUTES นาที (ในออเดอร์เดิม)
    // rejectCount / lastRejectReason เก็บไว้ถาวร ใช้ติดแท็ก "แก้ไข" เมื่อผู้ซื้อส่งสลีปใหม่ในออเดอร์เดิม และให้รายการยังอยู่ในแถบ "ปฏิเสธ"
    const r = await payments.updateOne(
      { _id: paymentId, status: "reviewing" },
      {
        $set: {
          status: "rejected",
          rejectReason: reason,
          lastRejectReason: reason,
          reviewedAt: nowIso,
          reviewedBy: guard.user.id,
          expiresAt: new Date(Date.now() + PAYMENT_TTL_MINUTES * 60_000).toISOString(),
        },
        $inc: { rejectCount: 1 },
      },
    );
    if (r.matchedCount === 0)
      return NextResponse.json({ error: "รายการนี้ถูกจัดการไปแล้ว รีเฟรชหน้าจอ" }, { status: 409 });
    if (pay.slipId) await slips.updateOne({ _id: pay.slipId }, { $set: { status: "rejected" } });
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  return NextResponse.json({ error: "action ไม่ถูกต้อง" }, { status: 400 });
}

// admin เปลี่ยนรูปสลีป (multipart field "slip"): อัปรูปใหม่แทนรูปเดิม
// ไม่อ่าน QR / OCR ใหม่ ไม่เปลี่ยนสถานะรายการ ไม่เปลี่ยนผลตรวจเดิม
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const { id } = await params;
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
  const paymentId = new ObjectId(id);

  const db = await getDb();
  const pay = await db.collection("payments").findOne({ _id: paymentId });
  if (!pay) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
  if (!pay.slipId) return NextResponse.json({ error: "รายการนี้ยังไม่มีสลีป" }, { status: 409 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("slip");
  if (!(file instanceof File)) return NextResponse.json({ error: "ยังไม่ได้เลือกรูปสลีป" }, { status: 400 });
  if (!OK_TYPES.includes(file.type)) return NextResponse.json({ error: "ใช้ได้เฉพาะรูป JPG / PNG / WebP" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "รูปใหญ่เกิน 8 MB" }, { status: 413 });

  try {
    const jpg = await compressSlip(Buffer.from(await file.arrayBuffer()));
    const fileId = await uploadSlip(db, `${pay.ref}-${(pay.slipId as ObjectId).toString()}-r${Date.now()}.jpg`, jpg);
    await db.collection("slips").updateOne(
      { _id: pay.slipId },
      { $set: { fileId, replacedAt: new Date().toISOString(), replacedBy: guard.user.id } },
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("เปลี่ยนรูปสลีปไม่สำเร็จ:", e);
    return NextResponse.json({ error: "อัปโหลดรูปไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 502 });
  }
}

// admin ลบตั๋วของรายการนี้: body = { mode: "tickets" | "all" }
//  tickets = ลบเฉพาะตั๋วที่ออกให้ผู้ซื้อ (ตั๋วหายจากบัญชีผู้ใช้) เก็บรายการโอน + สลีปไว้
//  all     = ลบทั้งรายการ: ตั๋วทุกใบ + สลีป + รายการโอน
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const { id } = await params;
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
  const paymentId = new ObjectId(id);

  const body = await req.json().catch(() => null);
  const mode = body?.mode;
  if (mode !== "tickets" && mode !== "all") return NextResponse.json({ error: "mode ไม่ถูกต้อง" }, { status: 400 });

  const db = await getDb();
  const payments = db.collection("payments");
  const pay = await payments.findOne({ _id: paymentId });
  if (!pay) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });

  try {
    const del = await db.collection("orders").deleteMany({ paymentId });

    if (mode === "all") {
      await db.collection("slips").deleteMany({ paymentId });
      await payments.deleteOne({ _id: paymentId });
    } else {
      await payments.updateOne(
        { _id: paymentId },
        { $set: { ticketsDeletedAt: new Date().toISOString(), ticketsDeletedBy: guard.user.id } },
      );
    }
    return NextResponse.json({ ok: true, mode, deletedTickets: del.deletedCount });
  } catch (e) {
    console.error("ลบตั๋วไม่สำเร็จ:", e);
    return NextResponse.json({ error: "ลบไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 500 });
  }
}