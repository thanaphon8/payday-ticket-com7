import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { downloadAvatar } from "@/lib/drive";
import { EMP_CODE_LENGTH, EMP_CODE_MIN, validEmpCode } from "@/lib/tickets";

// ปิด 2 ตัวท้ายของ username ด้วย xx (ปิดที่เซิร์ฟเวอร์ ไม่ส่งตัวเต็มออกไป)
const maskUsername = (u: string) => `${u.slice(0, -2)}xx`;

// /api/avatar/[id] ต้อง login ก่อน หน้านี้ยังไม่ login จึงส่งรูปเป็น data URL ไปพร้อมผลลัพธ์
async function avatarDataUrl(fileId: unknown): Promise<string | null> {
  if (typeof fileId !== "string") return null;
  try {
    return `data:image/jpeg;base64,${(await downloadAvatar(fileId)).toString("base64")}`;
  } catch (e) {
    console.error("ดึงรูปโปรไฟล์ไม่สำเร็จ:", e);
    return null;
  }
}

// ตรวจสอบ username ที่เคยตั้งไว้ จากบริษัท + รหัสพนักงาน
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const companyId = body?.companyId;
  const empCode = String(body?.empCode ?? "").replace(/\D/g, "");

  const errors: Record<string, string> = {};
  if (typeof companyId !== "number" || !Number.isInteger(companyId) || companyId <= 0)
    errors.companyId = "เลือกบริษัทของคุณ";
  if (!validEmpCode(empCode))
    errors.empCode = `รหัสพนักงานต้องเป็นตัวเลข ${EMP_CODE_MIN}-${EMP_CODE_LENGTH} หลัก`;
  if (Object.keys(errors).length > 0) return NextResponse.json({ errors }, { status: 400 });

  try {
    const db = await getDb();
    // รหัสพนักงานไม่ได้บังคับไม่ซ้ำ คนเดียวอาจสมัครไว้หลายบัญชี จึงคืนเป็นรายการ
    const users = await db
      .collection("users")
      .find({ companyId, empCode }, { projection: { _id: 0, username: 1, name: 1, avatarFileId: 1 } })
      .limit(5)
      .toArray();
    if (users.length === 0)
      return NextResponse.json({ error: "ไม่พบบัญชีของรหัสพนักงานนี้ในบริษัทที่เลือก" }, { status: 404 });

    const accounts = await Promise.all(
      users.map(async (u) => ({
        name: String(u.name ?? ""),
        username: maskUsername(String(u.username)),
        avatar: await avatarDataUrl(u.avatarFileId),
      }))
    );
    return NextResponse.json({ accounts });
  } catch (e) {
    console.error("check username failed", e);
    return NextResponse.json({ error: "ตรวจสอบไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 500 });
  }
}
