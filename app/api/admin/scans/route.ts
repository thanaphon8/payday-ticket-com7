import { NextResponse } from "next/server";
import { ObjectId, type Document } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth";
import { BOOTHS, boothById } from "@/lib/booths";
import { departmentsOf, getCompany } from "../../../components/departments";
import { branchesOf, branchFullLabel } from "../../../components/branches";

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

// ยิงไม่ผ่าน = ซ้ำ / ผิดประเภท / ไม่พบ (ไม่นับรายการที่คืนตั๋ว/คืนเงินสดแล้ว)
const REJECT_RESULTS = ["duplicate", "wrong_type", "invalid"];

// ตอนค้นหา (?q=): ค้นจากประวัติทั้งหมดไม่เกิน SEARCH_POOL รายการล่าสุด แล้วคืนผลที่ตรงไม่เกิน SEARCH_MAX รายการ
const SEARCH_POOL = 20000;
const SEARCH_MAX = 1000;

// ค้นหา: ตัดช่องว่าง/ตัวพิมพ์ใหญ่เล็ก / พิมพ์เบอร์โทรมีขีดหรือเว้นวรรคก็เจอ (กติกาเดียวกับหน้า admin)
const fold = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const digitsOf = (s: string) => s.replace(/\D/g, "");
function matches(query: string, fields: (string | null | undefined)[]) {
  const f = fold(query);
  if (!f) return true;
  const d = /^[\d\s-]+$/.test(query) ? digitsOf(query) : "";
  return fields.some((x) => !!x && (fold(x).includes(f) || (d !== "" && digitsOf(x).includes(d))));
}

// จุดเริ่มนับยอดเงินสดหน้างาน (ตั้งจาก /api/admin/cash-reset) เงินสดที่รับก่อนเวลานี้ไม่นับในยอด แต่ยังอยู่ในประวัติ
type CashDoc = { _id: string; at: string | null; prev: (string | null)[] };

// ประวัติการยิงตั๋วเข้างานสำหรับหน้า admin: ?limit=200 (สูงสุด 500) &booth=<id ซุ้ม> (กรองเฉพาะซุ้ม) &q=<คำค้นหา> (ค้นจากประวัติทั้งหมด)
// คืน { total, rejected, cashCount, cashAmount, cashResetAt, cashCanUndo, booths, scans }
//  - total      = จำนวนตั๋วที่ยิงสำเร็จ (result = "ok") ทุกซุ้มรวมกัน
//  - rejected   = จำนวนครั้งที่ยิงแล้วไม่ผ่าน (ซ้ำ / ผิดประเภท / ไม่พบ)
//  - cashCount / cashAmount = จำนวนครั้ง / เงินรวมที่ซุ้มรับเป็นเงินสด (result = "cash" ไม่นับที่คืนแล้ว และไม่นับก่อนจุดรีเซ็ต)
//  - cashResetAt = เวลาที่เริ่มนับเงินสดใหม่ (null = นับตั้งแต่เริ่มต้น) / cashCanUndo = ย้อนกลับการรีเซ็ตได้ไหม
//  - booths     = สรุปรายซุ้ม [{ id, name, kind, count, amount, cashCount, cashAmount, rejected, lastAt }]
//                 (amount = เงินที่ยิงบาร์โค้ด, cashAmount = เงินสด) ไม่ขึ้นกับ q
//  - scans      = ประวัติล่าสุด (ซุ้มไหน ยิง/รับเงินสดให้ใคร เวลาไหน มูลค่าเท่าไหร่ + รหัสพนักงาน/บริษัท/แผนกของเจ้าของตั๋ว)
export async function GET(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) {
    return NextResponse.json({ error: guard.status === 401 ? "กรุณากรอกรหัสผ่าน admin" : "ไม่มีสิทธิ์" }, { status: guard.status });
  }

  const params = new URL(req.url).searchParams;
  const raw = Number(params.get("limit"));
  const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(500, Math.floor(raw)) : 200;
  const boothParam = params.get("booth") ?? "";
  const filter = boothParam && boothById(boothParam) ? { boothId: boothParam } : {};
  const q = (params.get("q") ?? "").trim().slice(0, 100);

  const db = await getDb();
  const scans = db.collection("scans");

  const cashDoc = await db.collection<CashDoc>("settings").findOne({ _id: "cashReset" });
  const cashResetAt = cashDoc?.at ?? null;
  const cashCanUndo = (cashDoc?.prev.length ?? 0) > 0;

  // เงินสดที่รับก่อนจุดรีเซ็ตไม่นับ (at เป็น ISO string เทียบตามตัวอักษรได้)
  const pipeline: Document[] = [];
  if (cashResetAt) pipeline.push({ $match: { $nor: [{ result: "cash", at: { $lt: cashResetAt } }] } });
  pipeline.push({
    $group: {
      _id: { b: "$boothId", r: "$result" },
      count: { $sum: 1 },
      amount: { $sum: { $ifNull: ["$amount", 0] } },
      lastAt: { $max: "$at" },
    },
  });

  const [total, rejected, docs, grouped] = await Promise.all([
    scans.countDocuments({ result: "ok" }),
    scans.countDocuments({ result: { $in: REJECT_RESULTS } }),
    scans
      .find(filter)
      .sort({ at: -1 })
      .limit(q ? SEARCH_POOL : limit)
      .toArray(),
    scans.aggregate(pipeline).toArray(),
  ]);

  const stat = new Map<
    string,
    { count: number; amount: number; cashCount: number; cashAmount: number; rejected: number; lastAt: string | null }
  >();
  for (const g of grouped) {
    const key = g._id as { b?: string; r?: string } | null;
    const id = key?.b;
    if (!id) continue; // ประวัติเก่าก่อนแยกบัญชีซุ้ม ไม่มีซุ้ม
    const r = key?.r ?? "";
    const s = stat.get(id) ?? { count: 0, amount: 0, cashCount: 0, cashAmount: 0, rejected: 0, lastAt: null };
    if (r === "ok") {
      s.count += g.count as number;
      s.amount += g.amount as number;
    } else if (r === "cash") {
      s.cashCount += g.count as number;
      s.cashAmount += g.amount as number;
    } else if (REJECT_RESULTS.includes(r)) {
      s.rejected += g.count as number;
    } else {
      continue; // undone / cash_undone ไม่นับ
    }
    const last = g.lastAt as string | undefined;
    if (last && (!s.lastAt || last > s.lastAt)) s.lastAt = last;
    stat.set(id, s);
  }

  let cashCount = 0;
  let cashAmount = 0;
  stat.forEach((s) => {
    cashCount += s.cashCount;
    cashAmount += s.cashAmount;
  });

  // เจ้าของตั๋ว: code → order → user (ไว้แสดง/ค้นหาด้วยรหัสพนักงาน บริษัท แผนก)
  const codes = Array.from(new Set(docs.map((d) => d.code).filter((c): c is string => typeof c === "string")));
  const orderDocs = codes.length
    ? await db
        .collection("orders")
        .find({ code: { $in: codes } }, { projection: { code: 1, userId: 1, empCode: 1 } })
        .toArray()
    : [];
  const orderByCode = new Map(orderDocs.map((o) => [o.code as string, o]));
  const userIds = Array.from(
    new Map(
      orderDocs
        .map((o) => o.userId)
        .filter((x): x is ObjectId => x instanceof ObjectId)
        .map((x) => [x.toString(), x] as const),
    ).values(),
  );
  const userDocs = userIds.length
    ? await db
        .collection("users")
        .find({ _id: { $in: userIds } }, { projection: { empCode: 1, companyId: 1, departmentId: 1, branchId: 1 } })
        .toArray()
    : [];
  const userById = new Map(userDocs.map((u) => [u._id.toString(), u]));

  const rows = docs.map((d) => {
    const order = orderByCode.get(d.code as string);
    const uid = order?.userId instanceof ObjectId ? order.userId.toString() : "";
    const org = orgOfUser(uid ? userById.get(uid) : undefined);
    return {
      id: d._id.toString(),
      code: d.code as string,
      result: d.result as string,
      at: d.at as string,
      name: (d.name as string | undefined) ?? null,
      phone: (d.phone as string | undefined) ?? null,
      empCode: org.empCode ?? (typeof order?.empCode === "string" && order.empCode ? order.empCode : null),
      company: org.company,
      department: org.department,
      ticket: (d.ticket as string | undefined) ?? null,
      firstUsedAt: (d.firstUsedAt as string | undefined) ?? null,
      boothId: (d.boothId as string | undefined) ?? null,
      boothName: (d.boothName as string | undefined) ?? null,
      amount: typeof d.amount === "number" ? d.amount : null,
    };
  });

  const found = q
    ? rows
        .filter((s) => matches(q, [s.name, s.phone, s.empCode, s.company, s.department, s.code, s.boothName]))
        .slice(0, SEARCH_MAX)
    : rows;

  return NextResponse.json({
    total,
    rejected,
    cashCount,
    cashAmount,
    cashResetAt,
    cashCanUndo,
    booths: BOOTHS.map((b) => ({
      id: b.id,
      name: b.name,
      kind: b.kind,
      ...(stat.get(b.id) ?? { count: 0, amount: 0, cashCount: 0, cashAmount: 0, rejected: 0, lastAt: null }),
    })),
    scans: found,
  });
}