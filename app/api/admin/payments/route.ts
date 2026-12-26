import { NextResponse } from "next/server";
import { ObjectId, type Document, type Sort } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";
import { expireStale, type PaymentTicket } from "@/lib/tickets";
import type { SlipCheck } from "@/lib/slipOcr";
import { departmentsOf, getCompany } from "../../../components/departments";
import { branchesOf, branchFullLabel } from "../../../components/branches";

const LISTABLE = ["reviewing", "approved", "auto", "rejected"] as const;
const LIST_LIMIT = 300; // ค้นหาฝั่งหน้าเว็บ จึงส่งมาเยอะขึ้นเพื่อให้ค้นเจอ (ส่งออก Excel ใช้ ?all=1 เพื่อดึงทั้งหมด)
const PAGE_SIZE = 20; // จำนวนรายการต่อหน้าเมื่อส่ง ?page= (แถบอนุมัติแล้ว / อัตโนมัติ)

// เคยถูกปฏิเสธ (ไม่ว่าตอนนี้สถานะอะไร) = status rejected หรือมี rejectCount / rejectReason
const EVER_REJECTED = {
  $or: [{ status: "rejected" }, { rejectCount: { $gt: 0 } }, { rejectReason: { $type: "string" } }],
};

// แท็ก "แก้ไข" = ออเดอร์เดิมที่เคยถูกปฏิเสธ แล้วผู้ซื้อส่งสลีปใหม่เข้ามา (ตอนนี้รอตรวจ/อนุมัติแล้ว)
// ออเดอร์ใหม่ที่ผู้ซื้อกดสร้างเอง (QR ใหม่) เป็นคนละรายการ ไม่มี rejectCount จึงไม่ติดแท็ก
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

function avatarUrlOf(id: ObjectId, u: Document | undefined) {
  if (!u || typeof u.avatarFileId !== "string") return null;
  const v = u.avatarAt instanceof Date ? u.avatarAt.toISOString() : String(u.avatarAt ?? "");
  return `/api/admin/users/${id.toString()}/avatar${v ? `?v=${encodeURIComponent(v)}` : ""}`;
}

// ลิงก์ไฟล์สลีปใน Google Drive (เปิดได้เฉพาะบัญชีที่มีสิทธิ์ในไฟล์) ไว้ใส่ใน Excel
function driveUrlOf(slip: Document) {
  return typeof slip.fileId === "string" && slip.fileId ? `https://drive.google.com/file/d/${slip.fileId}/view` : null;
}

// รหัสพนักงาน + บริษัท + แผนก (สำนักงานใหญ่) หรือสาขา (หน้าร้าน) ของผู้ใช้ ตามที่เลือกตอนสมัคร (บัญชีเก่า = null)
function orgOfUser(u: Document | undefined) {
  const cid = typeof u?.companyId === "number" ? u.companyId : null;
  const did = typeof u?.departmentId === "number" ? u.departmentId : null;
  const bid = typeof u?.branchId === "number" ? u.branchId : null;
  const company = cid ? (getCompany(cid)?.name ?? null) : null;
  const dept = cid && did ? (departmentsOf(cid).find((d) => d.id === did)?.name ?? null) : null;
  const branchDoc = cid && bid ? branchesOf(cid).find((b) => b.id === bid) : undefined;
  const branch = branchDoc ? branchFullLabel(branchDoc) : null;
  return {
    empCode: typeof u?.empCode === "string" && u.empCode ? u.empCode : null,
    company,
    department: dept ?? branch,
  };
}

// ค้นหา: ตัดช่องว่าง/ตัวพิมพ์ใหญ่เล็ก / พิมพ์เบอร์โทรมีขีดหรือเว้นวรรคก็เจอ (กติกาเดียวกับหน้า admin)
const fold = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const digitsOf = (s: string) => s.replace(/\D/g, "");
function matches(query: string, fields: (string | null | undefined)[]) {
  const f = fold(query);
  if (!f) return true;
  const d = /^[\d\s-]+$/.test(query) ? digitsOf(query) : "";
  return fields.some((x) => !!x && (fold(x).includes(f) || (d !== "" && digitsOf(x).includes(d))));
}

// รายการสำหรับหน้า admin: ?status=reviewing (ค่าเริ่มต้น) | approved | auto | rejected
// ?all=1 = ดึงทุกรายการ ไม่จำกัดจำนวน (ใช้ตอนส่งออก Excel) ถ้าไม่ใส่ = ล่าสุด LIST_LIMIT รายการ
// ?q=<คำค้นหา> = ค้นจากทุกรายการของสถานะนั้น (ไม่ติดลิมิต) แล้วส่งกลับเฉพาะรายการที่ตรง
//   กรองจากข้อมูลเฉพาะช่องที่ใช้ค้นก่อน แล้วค่อยดึงรายการเต็ม + สลีปเฉพาะรายการที่จะส่งกลับ
// ?page=<เลขหน้า> = แบ่งหน้าละ PAGE_SIZE รายการ (ใช้คู่กับ q ได้) คืน total / page / pageSize เพิ่มด้วย
// auto = อนุมัติแล้วโดยระบบอัตโนมัติ (reviewedBy = "auto") ซึ่งยังนับรวมอยู่ใน approved ด้วย
// rejected = ทุกรายการที่เคยถูกปฏิเสธ (แม้ผู้ซื้อส่งสลีปใหม่แล้วก็ยังอยู่ในแถบนี้)
// คืน { counts: { reviewing, approved, auto, rejected, bans }, payments: [...] }
// counts.bans = จำนวนผู้ใช้ที่ถูกแบนอยู่ตอนนี้ (ใช้แสดงจุดแดงที่เมนู "ถูกแบน")
// slip.check = ผล OCR เทียบกับรายการ (null = สลีปเก่าที่ยังไม่เคยตรวจ) / slip.driveUrl = ลิงก์รูปสลีปใน Google Drive
// avatarUrl = รูปโปรไฟล์ผู้ซื้อ / retry = ไม่ใช่ null ถ้าส่งสลีปใหม่ในออเดอร์เดิมหลังถูกปฏิเสธ (แท็ก "แก้ไข")
// empCode / company / department = ข้อมูลของผู้ซื้อ (ไว้ให้หน้าเว็บค้นหา)
// username = ชื่อผู้ใช้ที่ผู้ซื้อลงทะเบียนไว้ (null = ไม่พบบัญชี)
export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const params = new URL(req.url).searchParams;
  const q = params.get("status") ?? "reviewing";
  const search = (params.get("q") ?? "").trim().slice(0, 100);
  const all = params.get("all") === "1";
  const pageNo = params.has("page") && params.get("all") !== "1" ? Math.max(1, Math.floor(Number(params.get("page"))) || 1) : 0;
  const status = (LISTABLE as readonly string[]).includes(q) ? q : "reviewing";
  const filter =
    status === "auto"
      ? { status: "approved", reviewedBy: "auto" }
      : status === "rejected"
        ? EVER_REJECTED
        : { status };

  const db = await getDb();
  await expireStale(db);
  const payments = db.collection("payments");

  // รอตรวจ: เก่าสุดก่อน (ตรวจตามคิว) / ประวัติ: ใหม่สุดก่อน
  const order: Sort = status === "reviewing" ? { slipAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };

  const [reviewing, approved, auto, rejected, bans] = await Promise.all([
    payments.countDocuments({ status: "reviewing" }),
    payments.countDocuments({ status: "approved" }),
    payments.countDocuments({ status: "approved", reviewedBy: "auto" }),
    payments.countDocuments(EVER_REJECTED),
    db.collection("users").countDocuments({ bannedUntil: { $gt: new Date().toISOString() } }),
  ]);

  const clampPage = (total: number) => Math.min(pageNo, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const statusTotal = { reviewing, approved, auto, rejected }[status as (typeof LISTABLE)[number]];
  let total: number = statusTotal;
  let docs: Document[];
  if (search) {
    const light = await payments
      .find(filter, { projection: { name: 1, phone: 1, ref: 1, empCode: 1, userId: 1 } })
      .sort(order)
      .toArray();
    const ownerIds = new Map<string, ObjectId>();
    for (const d of light) if (d.userId instanceof ObjectId) ownerIds.set(d.userId.toString(), d.userId);
    const owners = await db
      .collection("users")
      .find(
        { _id: { $in: Array.from(ownerIds.values()) } },
        { projection: { username: 1, empCode: 1, companyId: 1, departmentId: 1, branchId: 1 } },
      )
      .toArray();
    const ownerById = new Map(owners.map((u) => [u._id.toString(), u]));
    const hits = light.filter((d) => {
      const u = d.userId instanceof ObjectId ? ownerById.get(d.userId.toString()) : undefined;
      const org = orgOfUser(u);
      return matches(search, [d.name, u?.username, d.phone, org.empCode ?? d.empCode, org.company, org.department, d.ref]);
    });
    total = hits.length;
    const start = pageNo ? (clampPage(total) - 1) * PAGE_SIZE : 0;
    const shown = pageNo ? hits.slice(start, start + PAGE_SIZE) : hits;
    docs = await payments
      .find({ _id: { $in: shown.map((d) => d._id) } })
      .sort(order)
      .toArray();
  } else {
    const cursor = payments.find(filter).sort(order);
    if (pageNo) cursor.skip((clampPage(total) - 1) * PAGE_SIZE).limit(PAGE_SIZE);
    else if (!all) cursor.limit(LIST_LIMIT);
    docs = await cursor.toArray();
  }

  const slipIds = docs.map((d) => d.slipId).filter((x): x is ObjectId => x instanceof ObjectId);
  const slipDocs = slipIds.length ? await db.collection("slips").find({ _id: { $in: slipIds } }).toArray() : [];
  const slipById = new Map(slipDocs.map((s) => [s._id.toString(), s]));

  const uniqUsers = new Map<string, ObjectId>();
  for (const d of docs) if (d.userId instanceof ObjectId) uniqUsers.set(d.userId.toString(), d.userId);
  const userIds = Array.from(uniqUsers.values());

  const userDocs = userIds.length
    ? await db
        .collection("users")
        .find(
          { _id: { $in: userIds } },
          {
            projection: {
              username: 1,
              avatarFileId: 1,
              avatarAt: 1,
              empCode: 1,
              companyId: 1,
              departmentId: 1,
              branchId: 1,
            },
          },
        )
        .toArray()
    : [];
  const userById = new Map(userDocs.map((u) => [u._id.toString(), u]));

  const list = docs.map((d) => {
    const tickets = d.tickets as PaymentTicket[];
    const slip = d.slipId ? slipById.get(String(d.slipId)) : undefined;
    const uid = d.userId instanceof ObjectId ? d.userId : null;
    const user = uid ? userById.get(uid.toString()) : undefined;
    const org = orgOfUser(user);
    return {
      id: d._id.toString(),
      ref: d.ref as string,
      name: d.name as string,
      phone: d.phone as string,
      username: typeof user?.username === "string" && user.username ? user.username : null,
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
      avatarUrl: uid ? avatarUrlOf(uid, user) : null,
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
  });

  const counts = { reviewing, approved, auto, rejected, bans };
  if (!pageNo) return NextResponse.json({ counts, payments: list });

  return NextResponse.json({ counts, payments: list, total, page: clampPage(total), pageSize: PAGE_SIZE });
}