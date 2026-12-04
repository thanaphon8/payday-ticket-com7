import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireBooth } from "@/lib/auth";

// บัญชีซุ้ม / จุดรับตั๋วกระดาษ คืนตั๋วที่ตัวเองยิงไปแล้ว: body = { code }
// คืน { result, code, price?, msg? }
//  - undone    = คืนสำเร็จ ตั๋วกลับเป็น "ยังไม่ใช้" (หน้าผู้ใช้เหมือนไม่เคยถูกยิง)
//  - not_used  = ตั๋วใบนี้ยังไม่ถูกยิง (หรือถูกคืนไปแล้ว)
//  - not_owner = ตั๋วใบนี้ถูกยิงโดยซุ้มอื่น คืนได้เฉพาะซุ้มที่ยิง
//  - invalid   = ไม่พบรหัสตั๋วนี้
// ประวัติสแกน "ok" ของใบนี้ที่ซุ้มนี้ยิงล่าสุดจะถูกเปลี่ยนเป็น "undone" (ยอดรายซุ้มไม่นับใบที่คืนแล้ว)
const CODE_RE = /^PD-(BT|BP|LD)-[0-9A-F]{8}$/;

export async function POST(req: Request) {
  const guard = await requireBooth();
  if (!guard.ok) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบบัญชีซุ้ม" }, { status: 401 });
  const booth = guard.booth;

  const body = await req.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase().slice(0, 60) : "";
  if (!code) return NextResponse.json({ error: "ไม่พบรหัสตั๋ว" }, { status: 400 });
  if (!CODE_RE.test(code)) return NextResponse.json({ result: "invalid", code });

  const db = await getDb();
  const orders = db.collection("orders");
  const scans = db.collection("scans");
  const at = new Date().toISOString();

  const order = await orders.findOne({ code });
  if (!order) return NextResponse.json({ result: "invalid", code });

  if (order.used !== true) {
    return NextResponse.json({ result: "not_used", code, msg: "ตั๋วใบนี้ยังไม่ถูกยิง" });
  }

  if (order.usedBoothId !== booth.id) {
    const who = (order.usedBoothName as string | undefined) ?? "ซุ้มอื่น";
    return NextResponse.json({
      result: "not_owner",
      code,
      msg: `ตั๋วใบนี้ถูกยิงที่ ${who} คืนได้เฉพาะซุ้มที่ยิง`,
    });
  }

  const price = typeof order.price === "number" ? order.price : 0;

  // คืนตั๋วแบบ atomic: ต้องเป็นตั๋วที่ใช้แล้วและซุ้มนี้เป็นคนยิงเท่านั้น
  const r = await orders.updateOne(
    { code, used: true, usedBoothId: booth.id },
    {
      $set: { used: false },
      $unset: { usedAt: "", usedBoothId: "", usedBoothName: "" },
    },
  );

  if (r.modifiedCount !== 1) {
    return NextResponse.json({ result: "not_used", code, msg: "ตั๋วใบนี้ยังไม่ถูกยิง" });
  }

  // อัปเดตประวัติ: ล้มเหลวไม่ทำให้การคืนล้ม
  try {
    await scans.findOneAndUpdate(
      { code, boothId: booth.id, result: "ok" },
      { $set: { result: "undone", undoneAt: at } },
      { sort: { at: -1 } },
    );
  } catch (e) {
    console.error("อัปเดตประวัติสแกนตอนคืนตั๋วไม่สำเร็จ:", e);
  }

  return NextResponse.json({ result: "undone", code, price });
}