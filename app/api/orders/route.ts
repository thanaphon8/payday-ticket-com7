import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { banMessage, getSessionUser, validPhone } from "@/lib/auth";
import {
  BOOTH_MAX_SETS_PER_USER,
  MAX_QTY_BY_ITEM,
  OPEN_STATUSES,
  PAYMENT_TTL_MINUTES,
  buildPaymentLines,
  expireStale,
  isItemId,
  luckyPackOpen,
  makeRef,
  toOrder,
  toPaymentInfo,
  validEmpCode,
  type ItemId,
} from "@/lib/tickets";
import { makeQrDataUrl } from "@/lib/billerQr";

const MAX_OPEN = 5; // รายการค้างพร้อมกันต่อผู้ใช้ (กันกดรัว ๆ)

// ตั๋วทั้งหมดของผู้ใช้ + รายการโอนเงินที่ยังค้าง (รอโอน / รอตรวจสลีป / สลีปไม่ผ่าน)
export async function GET() {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });

  const db = await getDb();
  const userId = new ObjectId(user.id);
  await expireStale(db, userId);

  const [docs, open] = await Promise.all([
    db.collection("orders").find({ userId }).sort({ at: -1 }).toArray(),
    db
      .collection("payments")
      .find({ userId, status: { $in: OPEN_STATUSES } })
      .sort({ createdAt: -1 })
      .limit(20)
      .toArray(),
  ]);

  // ลำดับที่ถูกรางวัลของตั๋ว Lucky Draw (คนแรก = 1) เรียงแบบเดียวกับ /api/admin/spin-winners
  const rankById = new Map<string, number>();
  if (docs.some((d) => d.ticket === "lucky" && d.won === true)) {
    const winners = await db
      .collection("orders")
      .find({ ticket: "lucky", won: true }, { projection: { _id: 1 } })
      .sort({ wonAt: 1, _id: 1 })
      .toArray();
    winners.forEach((w, i) => rankById.set(w._id.toString(), i + 1));
  }

  const orders = docs.map((d) => ({ ...toOrder(d), wonRank: rankById.get(d._id.toString()) }));
  return NextResponse.json({ orders, pending: open.map(toPaymentInfo) });
}

// เริ่มซื้อ: body = { items: [{ ticket, qty }], name, phone }  (ticket = "booth" | "lucky" | "luckypack" | "boothsingle")
// รหัสพนักงานดึงจากบัญชีผู้ใช้ (ตั้งตอนสมัคร / ในโปรไฟล์) ไม่รับจากหน้าเว็บ
// ซื้อ Lucky Draw (รวมแพ็ค Pre-order) แล้วบัญชียังไม่มีรหัสพนักงาน = ปฏิเสธ
// แพ็ค Pre-order (200 บาท / 7 ใบ) ซื้อได้ไม่จำกัดแพ็ค แต่ปิดขายเมื่อถึงเวลา LUCKY_PACK_DEADLINE
// ตั๋วเข้าซุ้มแพ็ค 100 ซื้อได้ 1 ชุดต่อบัญชี (นับเฉพาะรายการที่อนุมัติแล้ว = มีตั๋วในบัญชีแล้ว)
// ตั๋วเข้าซุ้มใบเดี่ยว (50 บาท) ซื้อได้ไม่จำกัด แต่ต้องเคยซื้อแพ็ค 100 (อนุมัติแล้ว) มาก่อนเท่านั้น
// ผู้ใช้ที่ถูกแบน (สลีปไม่ผ่านการตรวจอัตโนมัติ) สร้างรายการไม่ได้จนกว่าจะหมดเวลาแบนหรือ admin ปลดแบน
// ยังไม่ออกตั๋ว สร้างรายการรอโอน + QR พร้อมเพย์ (ยอด + Ref1 ฝังใน QR)
// ตั๋วถูกออกเมื่อ admin อนุมัติสลีปเท่านั้น (ดู /api/admin/payments/[id])
export async function POST(req: Request) {
  const user = await getSessionUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (user.bannedUntil) return NextResponse.json({ error: banMessage(user.bannedUntil) }, { status: 403 });

  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  const phone = String(body?.phone ?? "").replace(/\D/g, "");
  const items: unknown = body?.items;

  if (name.length < 2) return NextResponse.json({ error: "กรอกชื่อ-นามสกุลให้ครบ" }, { status: 400 });
  if (!validPhone(phone))
    return NextResponse.json({ error: "เบอร์โทรต้องมี 10 หลัก ขึ้นต้นด้วย 0" }, { status: 400 });
  if (!Array.isArray(items) || items.length === 0)
    return NextResponse.json({ error: "ยังไม่ได้เลือกตั๋ว" }, { status: 400 });

  // รวมจำนวนต่อประเภท (กันส่งประเภทเดียวกันซ้ำหลายรายการเพื่อเลี่ยงเพดานจำนวน)
  const qtyByTicket = new Map<ItemId, number>();
  for (const it of items) {
    const qty = Math.floor(Number(it?.qty));
    if (!isItemId(it?.ticket) || !(qty >= 1))
      return NextResponse.json({ error: "รายการตั๋วไม่ถูกต้อง" }, { status: 400 });
    qtyByTicket.set(it.ticket, (qtyByTicket.get(it.ticket) ?? 0) + qty);
  }

  const wanted: { ticket: ItemId; qty: number }[] = [];
  for (const [ticket, qty] of qtyByTicket) {
    if (qty > MAX_QTY_BY_ITEM[ticket]) {
      return NextResponse.json(
        {
          error:
            ticket === "booth"
              ? `ตั๋วเข้าซุ้มซื้อได้ ${BOOTH_MAX_SETS_PER_USER} ชุดต่อบัญชี`
              : "รายการตั๋วไม่ถูกต้อง",
        },
        { status: 400 },
      );
    }
    wanted.push({ ticket, qty });
  }

  // แพ็ค Pre-order ปิดขายเมื่อถึงเวลาที่กำหนด (ตรวจที่เซิร์ฟเวอร์เสมอ ไม่เชื่อเวลาจากหน้าเว็บ)
  if (wanted.some((w) => w.ticket === "luckypack") && !luckyPackOpen())
    return NextResponse.json({ error: "แพ็ค Lucky Draw Pre-order ปิดรับแล้ว" }, { status: 400 });

  // ซื้อ Lucky Draw (รวมแพ็ค Pre-order) ต้องมีรหัสพนักงานในบัญชี
  const hasLucky = wanted.some((w) => w.ticket === "lucky" || w.ticket === "luckypack");
  const empCode = user.empCode ?? "";
  if (hasLucky && !validEmpCode(empCode))
    return NextResponse.json(
      { error: "บัญชียังไม่มีรหัสพนักงาน กรุณากรอกในหน้าโปรไฟล์ก่อนซื้อ Lucky Draw" },
      { status: 400 },
    );

  const db = await getDb();
  const payments = db.collection("payments");
  const userId = new ObjectId(user.id);
  await expireStale(db, userId);

  // ตั๋วเข้าซุ้ม: นับชุด 100 บาทที่ซื้อและอนุมัติแล้ว (นับจากใบ paper ที่ออกให้ 1 ใบต่อ 1 ชุด)
  // - แพ็ค 100: ซื้อได้ 1 ชุดต่อบัญชี มีอยู่แล้ว = ซื้อซ้ำไม่ได้
  // - ใบเดี่ยว 50: ต้องมีแพ็ค 100 ในบัญชีแล้วเท่านั้น (ซื้อพร้อมแพ็ค 100 ในรายการเดียวกันไม่ได้)
  const wantsBoothSet = wanted.some((w) => w.ticket === "booth");
  const wantsBoothSingle = wanted.some((w) => w.ticket === "boothsingle");
  if (wantsBoothSet || wantsBoothSingle) {
    const ownedBooth = await db.collection("orders").countDocuments({ userId, ticket: "booth", part: "paper" });
    if (wantsBoothSet && ownedBooth >= BOOTH_MAX_SETS_PER_USER)
      return NextResponse.json(
        { error: `ตั๋วเข้าซุ้มซื้อได้ ${BOOTH_MAX_SETS_PER_USER} ชุดต่อบัญชี คุณซื้อไปแล้ว` },
        { status: 400 },
      );
    if (wantsBoothSingle && ownedBooth < BOOTH_MAX_SETS_PER_USER)
      return NextResponse.json(
        { error: "ตั๋วเข้าซุ้มใบเดี่ยวซื้อได้เฉพาะผู้ที่ซื้อตั๋วเข้าซุ้มแพ็ค 100 บาทแล้วเท่านั้น" },
        { status: 400 },
      );
  }

  const openCount = await payments.countDocuments({ userId, status: { $in: OPEN_STATUSES } });
  if (openCount >= MAX_OPEN)
    return NextResponse.json(
      { error: "มีรายการค้างอยู่หลายรายการ กรุณาจัดการรายการเดิมในหน้า “ตั๋วของฉัน” ก่อน" },
      { status: 429 },
    );

  // ราคามาจากเซิร์ฟเวอร์เสมอ ไม่เชื่อค่าจากหน้าเว็บ
  const { tickets, amount } = buildPaymentLines(wanted);
  const ref = makeRef();

  let qrUrl: string;
  try {
    qrUrl = await makeQrDataUrl(ref, amount);
  } catch (e) {
    console.error("สร้าง QR ไม่สำเร็จ:", e);
    const detail = process.env.NODE_ENV !== "production" && e instanceof Error ? ` (${e.message})` : "";
    return NextResponse.json({ error: `ระบบรับชำระเงินยังไม่พร้อม${detail}` }, { status: 500 });
  }

  const paymentId = new ObjectId();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + PAYMENT_TTL_MINUTES * 60_000).toISOString();

  await payments.insertOne({
    _id: paymentId,
    userId,
    name,
    phone,
    ...(hasLucky ? { empCode } : {}), // รหัสพนักงานจากบัญชี (ใส่ให้ตั๋ว Lucky Draw ตอน admin อนุมัติ)
    tickets, // รหัสตั๋วถูกล็อกไว้ตั้งแต่ตอนนี้
    amount, // หน่วยบาท
    ref,
    status: "awaiting_slip",
    slipId: null,
    createdAt: createdAt.toISOString(),
    expiresAt,
    fulfilled: false,
  });

  return NextResponse.json({
    payment: { id: paymentId.toString(), amount, expiresAt, ref, status: "awaiting_slip", qrUrl },
  });
}