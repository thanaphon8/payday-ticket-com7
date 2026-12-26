import { NextResponse } from "next/server";
import { type Document } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";
import { departmentsOf, getCompany } from "../../../components/departments";
import { branchesOf, branchFullLabel } from "../../../components/branches";

const PAGE_SIZE = 20;

// ค้นหา: ตัดช่องว่าง/ตัวพิมพ์ใหญ่เล็ก / พิมพ์เบอร์โทรมีขีดหรือเว้นวรรคก็เจอ (กติกาเดียวกับหน้า admin)
const fold = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const digitsOf = (s: string) => s.replace(/\D/g, "");
function matches(query: string, fields: unknown[]) {
  const f = fold(query);
  if (!f) return true;
  const d = /^[\d\s-]+$/.test(query) ? digitsOf(query) : "";
  return fields.some((x) => typeof x === "string" && !!x && (fold(x).includes(f) || (d !== "" && digitsOf(x).includes(d))));
}

function avatarUrlOf(u: Document) {
  if (typeof u.avatarFileId !== "string") return null;
  const v = u.avatarAt instanceof Date ? u.avatarAt.toISOString() : String(u.avatarAt ?? "");
  return `/api/admin/users/${u._id.toString()}/avatar${v ? `?v=${encodeURIComponent(v)}` : ""}`;
}

// บริษัท + แผนก (สำนักงานใหญ่) หรือสาขา (หน้าร้าน) ตามที่เลือกตอนสมัคร (บัญชีเก่า = null)
function orgOfUser(u: Document) {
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

// รายชื่อผู้ลงทะเบียน หน้าละ PAGE_SIZE คน เรียงคนสมัครล่าสุดก่อน (แม้ยังไม่เคยซื้อตั๋ว / ยังไม่มีออเดอร์) สำหรับแถบ "รายชื่อ" ในหน้า admin
// จำนวนตั๋วนับจากตั๋วที่ออกแล้วจริง (รายการที่อนุมัติแล้วเท่านั้น) รวมตั๋วที่ได้จากแพ็ค Pre-order
// boothSets = ตั๋วเข้าซุ้มนับเป็นชุด (1 ชุด = 1 ใบ part "paper") / boothTickets = ตั๋วเข้าซุ้มนับเป็นใบ / lucky = Lucky Draw (ใบ)
// ?page=<เลขหน้า> / ?q=<คำค้นหา> = ค้นจากผู้ลงทะเบียนทั้งหมด
// total = ผู้ลงทะเบียนทั้งหมด / found = จำนวนที่ตรงกับคำค้นหา
// คืน { total, found, page, pageSize, members: [{ id, username, name, phone, empCode, company, department, avatarUrl, createdAt, boothSets, boothTickets, lucky }] }
export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok)
    return NextResponse.json({ error: guard.status === 401 ? "กรุณาเข้าสู่ระบบ" : "ไม่มีสิทธิ์" }, { status: guard.status });

  const params = new URL(req.url).searchParams;
  const search = (params.get("q") ?? "").trim().slice(0, 100);
  const pageNo = Math.max(1, Math.floor(Number(params.get("page"))) || 1);

  const db = await getDb();
  const usersCol = db.collection("users");

  const total = await usersCol.countDocuments({});
  const clampPage = (n: number) => Math.min(pageNo, Math.max(1, Math.ceil(n / PAGE_SIZE)));
  let found = total;
  let page = clampPage(total);
  let users: Document[];
  if (search) {
    // ชื่อบริษัท/แผนกแปลงจากรหัสในโค้ด จึงต้องกรองฝั่งเซิร์ฟเวอร์หลังดึงมา
    const all = await usersCol
      .find({}, { projection: { username: 1, name: 1, phone: 1, empCode: 1, companyId: 1, departmentId: 1, branchId: 1, avatarFileId: 1, avatarAt: 1, createdAt: 1 } })
      .sort({ _id: -1 })
      .toArray();
    const hits = all.filter((u) => {
      const org = orgOfUser(u);
      return matches(search, [u.name, u.username, u.phone, org.empCode, org.company, org.department]);
    });
    found = hits.length;
    page = clampPage(found);
    users = hits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  } else {
    users = await usersCol.find({}).sort({ _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
  }

  // นับตั๋วเฉพาะคนในหน้านี้
  const rows = await db
    .collection("orders")
    .aggregate<{ _id: { u: unknown; t: string; p: string | null }; n: number }>([
      { $match: { userId: { $in: users.map((u) => u._id) }, ticket: { $in: ["booth", "lucky"] } } },
      { $lookup: { from: "payments", localField: "paymentId", foreignField: "_id", as: "pay" } },
      { $match: { "pay.status": "approved" } },
      {
        $group: {
          _id: {
            u: { $ifNull: [{ $arrayElemAt: ["$pay.userId", 0] }, "$userId"] },
            t: "$ticket",
            p: { $ifNull: ["$part", null] },
          },
          n: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const counts = new Map<string, { boothSets: number; boothTickets: number; lucky: number }>();
  for (const r of rows) {
    if (!r._id.u) continue;
    const key = String(r._id.u);
    const c = counts.get(key) ?? { boothSets: 0, boothTickets: 0, lucky: 0 };
    if (r._id.t === "booth") {
      c.boothTickets += r.n;
      if (r._id.p === "paper") c.boothSets += r.n;
    } else if (r._id.t === "lucky") {
      c.lucky += r.n;
    }
    counts.set(key, c);
  }

  return NextResponse.json({
    total,
    found,
    page,
    pageSize: PAGE_SIZE,
    members: users.map((u) => {
      const org = orgOfUser(u);
      const c = counts.get(u._id.toString());
      const created =
        typeof u.createdAt === "string"
          ? u.createdAt
          : u.createdAt instanceof Date
            ? u.createdAt.toISOString()
            : u._id.getTimestamp().toISOString();
      return {
        id: u._id.toString(),
        username: (u.username as string | undefined) ?? "",
        name: (u.name as string | undefined) ?? "",
        phone: (u.phone as string | undefined) ?? "",
        empCode: org.empCode,
        company: org.company,
        department: org.department,
        avatarUrl: avatarUrlOf(u),
        createdAt: created,
        boothSets: c?.boothSets ?? 0,
        boothTickets: c?.boothTickets ?? 0,
        lucky: c?.lucky ?? 0,
      };
    }),
  });
}