import { NextResponse } from "next/server";

// ปิดการคืนแล้ว ทั้งตั๋ว (ซุ้มเกม / ตั๋วกระดาษ) และเงินสด: ทุกคำขอถูกปฏิเสธ (403)
export async function POST() {
  return NextResponse.json({ error: "ไม่อนุญาตให้คืนตั๋วหรือคืนเงินสด" }, { status: 403 });
}
