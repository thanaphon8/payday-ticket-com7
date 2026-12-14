import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { requireBooth } from "@/lib/auth";

// ประวัติการยิง/เงินสดของซุ้มที่ล็อกอินอยู่ (ดึงจาก collection "scans" ตาม boothId ทุกเครื่องเห็นเหมือนกัน)
// GET ?filter=all|barcode|cash &limit=1-100 &before=ISO (เลื่อนหน้า)
// คืน { rows, hasMore, totals? }  (totals ส่งเฉพาะหน้าแรก = ไม่มี before)
//  - rows[].result: ok | duplicate | wrong_type | invalid | cash  (undone = true ถ้าถูกคืนแล้ว)
//  - totals: ยอดรวมทั้งหมดของซุ้ม (ไม่นับที่คืนแล้ว)
const BARCODE = ["ok", "undone", "duplicate", "wrong_type", "invalid"];
const CASH = ["cash", "cash_undone"];

export async function GET(req: Request) {
  const guard = await requireBooth();
  if (!guard.ok) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบบัญชีซุ้ม" }, { status: 401 });
  const booth = guard.booth;

  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "30", 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, limitRaw)) : 30;
  const beforeRaw = url.searchParams.get("before");
  const before = beforeRaw && Number.isFinite(Date.parse(beforeRaw)) ? beforeRaw : null;

  const results = filter === "barcode" ? BARCODE : filter === "cash" ? CASH : [...BARCODE, ...CASH];
  const query: Record<string, unknown> = { boothId: booth.id, result: { $in: results } };
  if (before) query.at = { $lt: before };

  try {
    const db = await getDb();
    const scans = db.collection("scans");

    const docs = await scans
      .find(query)
      .sort({ at: -1, _id: -1 })
      .limit(limit + 1)
      .project({ code: 1, result: 1, at: 1, name: 1, amount: 1 })
      .toArray();

    const hasMore = docs.length > limit;
    const rows = docs.slice(0, limit).map((d) => {
      const r = String(d.result);
      const isCash = r === "cash" || r === "cash_undone";
      return {
        code: d.code as string,
        result: isCash ? "cash" : r === "undone" ? "ok" : r,
        name: (d.name as string | undefined) ?? undefined,
        at: d.at as string,
        price: typeof d.amount === "number" ? d.amount : undefined,
        undone: r === "undone" || r === "cash_undone",
      };
    });

    let totals:
      | { okCount: number; okAmount: number; cashCount: number; cashAmount: number }
      | undefined;
    if (!before) {
      const agg = await scans
        .aggregate([
          { $match: { boothId: booth.id, result: { $in: ["ok", "cash"] } } },
          { $group: { _id: "$result", count: { $sum: 1 }, amount: { $sum: { $ifNull: ["$amount", 0] } } } },
        ])
        .toArray();
      const ok = agg.find((a) => a._id === "ok");
      const cash = agg.find((a) => a._id === "cash");
      totals = {
        okCount: (ok?.count as number | undefined) ?? 0,
        okAmount: (ok?.amount as number | undefined) ?? 0,
        cashCount: (cash?.count as number | undefined) ?? 0,
        cashAmount: (cash?.amount as number | undefined) ?? 0,
      };
    }

    return NextResponse.json({ rows, hasMore, totals }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("โหลดประวัติซุ้มไม่สำเร็จ:", e);
    return NextResponse.json({ error: "โหลดประวัติไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 500 });
  }
}