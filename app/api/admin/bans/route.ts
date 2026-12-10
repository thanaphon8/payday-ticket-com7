import { NextResponse } from "next/server";
import { ObjectId, type Document, type WithId } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { banUser, requireAdmin, unbanUser } from "@/lib/auth";
import type { PaymentTicket } from "@/lib/tickets";
import type { SlipCheck } from "@/lib/slipOcr";
import { departmentsOf, getCompany } from "../../../components/departments";
import { branchesOf, branchFullLabel } from "../../../components/branches";

// ระยะเวลาแบนที่ admin เลือกได้ (นาที) null = ถาวร
const DURATIONS: Record<string, number | null> = {
  "1h": 60,
  "24h": 24 * 60,
  "7d": 7 * 24 * 60,
  permanent: null,
};

const LIST_LIMIT = 200; // หน้าเว็บปกติแสดงล่าสุด 200 คน (ส่งออก Excel ใช้ ?all=1 เพื่อดึงทั้งหมด)

type Org = { empCode: string | null; company: string | null; department: string | null };

// รหัสพนักงาน + บริษัท + แผนก (สำนักงานใหญ่) หรือสาขา (หน้าร้าน) ของผู้ใช้ ตามที่เลือกตอนสมัคร (บัญชีเก่า = null)
function orgOfUser(u: Document): Org {
  const cid = typeof u.companyId === "number" ? u.companyId : null;
  const did = typeof u.departmentId === "number" ? u.departmentId : null;
  const bid = typeof u.branchId === "number" ? u.branchId : null;
  const company = cid ? (getCompany(cid)?.name ?? null) : null;
  const dept = cid && did ? (departmentsOf(cid).find((d) => d.id === did)?.name ?? null) : null;
  const branchDoc = cid && bid ? branchesOf(cid).find((b) => b.id === bid) : undefined;
  const branch = branchDoc ? branchFullLabel(branchDoc) : null;
  return {
    empCode: typeof u.empCode === "string" && u.empCode ? u.empCode : null,
    company,
    department: dept ?? branch,
  };
}

// แท็ก "แก้ไข" = ออเดอร์เดิมที่เคยถูกปฏิเสธ แล้วผู้ซื้อส่งสลีปใหม่เข้ามา (ตอนนี้รอตรวจ/อนุมัติแล้ว)
// ออเดอร์ใหม่ที่ผู้ซื้อกดสร้างเอง (QR ใหม่) เป็นคนละรายการ จึงไม่ติดแท็ก
function retryOf(d: Document) {
  if (d.status !== "reviewing" && d.status !== "approved") return null;
  const count =
    typeof d.rejectCount === "number" && d.rejectCount > 0
      ? d.rejectCount
      : typeof d.rejectReason === "string" && d.rejectReason
        ? 1
        : 0;
  if (count === 0) return null;
  const last = (d.lastRejectReason as string | undefined) ?? (d.rejectReason as string | undefined) ?? null;
  return { count, lastReason: last };
}

function avatarUrlOf(u: WithId<Document>) {
  if (typeof u.avatarFileId !== "string") return null;
  const v = u.avatarAt instanceof Date ? u.avatarAt.toISOString() : String(u.avatarAt ?? "");
  return `/api/admin/users/${u._id.toString()}/avatar${v ? `?v=${encodeURIComponent(v)}` : ""}`;
}

// ลิงก์ไฟล์สลีปใน Google Drive (เปิดได้เฉพาะบัญชีที่มีสิทธิ์ในไฟล์) ไว้ใส่ใน Excel
function driveUrlOf(slip: Document) {
  return typeof slip.fileId === "string" && slip.fileId ? `https://drive.google.com/file/d/${slip.fileId}/view` : null;
}

// รูปแบบเดียวกับรายการในหน้า "รอตรวจ" (/api/admin/payments) เพื่อให้การ์ดหน้าถูกแบนแสดงเหมือนกัน
function toItem(d: WithId<Document>, slip: WithId<Document> | undefined, avatarUrl: string | null, org: Org) {
  const tickets = (d.tickets as PaymentTicket[] | undefined) ?? [];
  return {
    id: d._id.toString(),
    ref: d.ref as string,
    name: d.name as string,
    phone: d.phone as string,
    empCode: org.empCode ?? (typeof d.empCode === "string" && d.empCode ? d.empCode : null),
    company: org.company,
    department: org.department,
    amount: d.amount as number,
    status: d.status as string,
    auto: d.status === "approved" && d.reviewedBy === "auto",
    createdAt: d.createdAt as string,
    slipAt: (d.slipAt as string | undefined) ?? null,
    booth: tickets.filter((t) => t.ticket === "booth").length,
    lucky: tickets.filter((t) => t.ticket === "lucky").length,
    rejectReason: (d.rejectReason as string | undefined) ?? null,
    avatarUrl,
    retry: retryOf(d),
    slip: slip
      ? {
          transRef: slip.transRef as string,
          sendingBank: slip.sendingBank as string,
          driveUrl: driveUrlOf(slip),
          check: (slip.check as SlipCheck | undefined) ?? null,
        }
      : null,
  };
}

// รายชื่อผู้ใช้ที่ถูกแบนอยู่ตอนนี้ (bannedUntil ยังไม่ถึงเวลา) พร้อมรายการ + สลีปที่ทำให้ถูกแบน
// ?all=1 = ดึงทุกคน ไม่จำกัดจำนวน (ใช้ตอนส่งออก Excel) ถ้าไม่ใส่ = ล่าสุด LIST_LIMIT คน
// รายการที่ทำให้ถูกแบน = users.banPaymentId / แบนเก่าที่ไม่ได้เก็บไว้ ใช้รายการล่าสุดที่เคยส่งสลีปแทน (payment = null ถ้าไม่เคยส่ง)
// คืน { bans: [{ id, username, name, phone, empCode, company, department, avatarUrl, bannedUntil, bannedAt, banReason, payment }] } (แบนถาวร bannedUntil = ปี 9999)
export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok)
    return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const all = new URL(req.url).searchParams.get("all") === "1";

  const db = await getDb();
  const payments = db.collection("payments");
  const cursor = db
    .collection("users")
    .find({ bannedUntil: { $gt: new Date().toISOString() } })
    .sort({ bannedAt: -1 });
  const users = await (all ? cursor : cursor.limit(LIST_LIMIT)).toArray();

  const wantedIds = users.map((u) => u.banPaymentId).filter((x): x is ObjectId => x instanceof ObjectId);
  const wanted = wantedIds.length ? await payments.find({ _id: { $in: wantedIds } }).toArray() : [];
  const payById = new Map(wanted.map((p) => [p._id.toString(), p]));

  const payOf = await Promise.all(
    users.map(async (u) => {
      const found = u.banPaymentId instanceof ObjectId ? payById.get(u.banPaymentId.toString()) : undefined;
      if (found) return found;
      return payments.findOne({ userId: u._id, slipId: { $ne: null } }, { sort: { slipAt: -1 } });
    }),
  );

  const slipIds = payOf.map((p) => p?.slipId).filter((x): x is ObjectId => x instanceof ObjectId);
  const slipDocs = slipIds.length ? await db.collection("slips").find({ _id: { $in: slipIds } }).toArray() : [];
  const slipById = new Map(slipDocs.map((s) => [s._id.toString(), s]));

  return NextResponse.json({
    bans: users.map((u, i) => {
      const p = payOf[i];
      const avatarUrl = avatarUrlOf(u);
      const org = orgOfUser(u);
      return {
        id: u._id.toString(),
        username: (u.username as string | undefined) ?? "",
        name: (u.name as string | undefined) ?? "",
        phone: (u.phone as string | undefined) ?? "",
        empCode: org.empCode,
        company: org.company,
        department: org.department,
        avatarUrl,
        bannedUntil: u.bannedUntil as string,
        bannedAt: (u.bannedAt as string | undefined) ?? null,
        banReason: (u.banReason as string | undefined) ?? null,
        payment: p ? toItem(p, p.slipId ? slipById.get(String(p.slipId)) : undefined, avatarUrl, org) : null,
      };
    }),
  });
}

// POST body:
//  - { action: "unban", userId }                          ปลดแบน
//  - { action: "ban", paymentId, duration }               admin แบนผู้ซื้อของรายการนั้นเอง (duration = 1h | 24h | 7d | permanent)
//    แบนอย่างเดียว ไม่ยุ่งกับสถานะรายการ (ยังค้างรอ admin อนุมัติ/ปฏิเสธ)
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok)
    return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const body = await req.json().catch(() => null);

  if (body?.action === "unban") {
    const userId = String(body?.userId ?? "");
    if (!ObjectId.isValid(userId)) return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400 });
    await unbanUser(userId);
    return NextResponse.json({ ok: true });
  }

  if (body?.action === "ban") {
    const paymentId = String(body?.paymentId ?? "");
    const duration = String(body?.duration ?? "");
    if (!ObjectId.isValid(paymentId) || !Object.prototype.hasOwnProperty.call(DURATIONS, duration))
      return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400 });

    const db = await getDb();
    const pay = await db.collection("payments").findOne({ _id: new ObjectId(paymentId) });
    if (!pay || !(pay.userId instanceof ObjectId))
      return NextResponse.json({ error: "ไม่พบรายการหรือผู้ซื้อ" }, { status: 404 });

    const exists = await db.collection("users").countDocuments({ _id: pay.userId }, { limit: 1 });
    if (exists === 0) return NextResponse.json({ error: "ไม่พบบัญชีผู้ซื้อ" }, { status: 404 });

    const until = await banUser(
      pay.userId,
      `admin แบนเอง (รายการ ${String(pay.ref ?? "")})`,
      DURATIONS[duration],
      pay._id,
    );
    return NextResponse.json({ ok: true, bannedUntil: until });
  }

  return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400 });
}