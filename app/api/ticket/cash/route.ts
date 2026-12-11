import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getDb } from "@/lib/mongodb";
import { requireBooth } from "@/lib/auth";

// บัญชีซุ้ม (play) บันทึกเงินสดที่รับหน้างานแทนการยิงบาร์โค้ด: body = { amount }
// คืน { result: "cash", code, amount, at }
//  - code = รหัสรายการเงินสด (CASH-XXXXXXXX) ใช้คืนเงินสดผ่าน /api/ticket/undo
// บันทึกลง collection "scans" ด้วย result = "cash" ให้หน้า admin รวมยอดกับเงินที่ยิงบาร์โค้ด
// จุดรับตั๋วกระดาษ (paper) ไม่มีมูลค่า รับเงินสดไม่ได้
const MAX_AMOUNT = 100000;

export async function POST(req: Request) {
  const guard = await requireBooth();
  if (!guard.ok) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบบัญชีซุ้ม" }, { status: 401 });
  const booth = guard.booth;

  if (booth.kind !== "play") {
    return NextResponse.json({ error: "จุดรับตั๋วกระดาษรับเงินสดไม่ได้" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const amount = typeof body?.amount === "number" ? body.amount : NaN;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
    return NextResponse.json({ error: "จำนวนเงินไม่ถูกต้อง" }, { status: 400 });
  }

  const code = `CASH-${randomBytes(4).toString("hex").toUpperCase()}`;
  const at = new Date().toISOString();

  try {
    const db = await getDb();
    await db.collection("scans").insertOne({
      code,
      result: "cash",
      method: "cash",
      at,
      boothId: booth.id,
      boothName: booth.name,
      amount,
    });
  } catch (e) {
    console.error("บันทึกเงินสดไม่สำเร็จ:", e);
    return NextResponse.json({ error: "บันทึกเงินสดไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 500 });
  }

  return NextResponse.json({ result: "cash", code, amount, at });
}