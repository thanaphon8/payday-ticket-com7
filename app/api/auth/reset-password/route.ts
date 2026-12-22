import { NextResponse } from "next/server";
import { getDb } from "@/lib/mongodb";
import { hashPassword, validPassword, validUsername } from "@/lib/auth";
import { validEmpCode } from "@/lib/tickets";

const BAD = { error: "ข้อมูลไม่ถูกต้อง" };

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const username = String(body?.username ?? "").trim();
    const usernameLower = username.toLowerCase();
    const empCode = String(body?.empCode ?? "").replace(/\D/g, "");
    const password = String(body?.password ?? "");
    const companyId =
      typeof body?.companyId === "number" &&
      Number.isInteger(body.companyId) &&
      body.companyId > 0 &&
      body.companyId <= 99999
        ? (body.companyId as number)
        : null;

    if (
      companyId === null ||
      !validUsername(username) ||
      !validEmpCode(empCode)
    ) {
      return NextResponse.json(BAD, { status: 400 });
    }
    if (!validPassword(password)) {
      return NextResponse.json(
        { errors: { password: "รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร" } },
        { status: 400 }
      );
    }

    const db = await getDb();
    const u = await db
      .collection("users")
      .findOne({ usernameLower, companyId, empCode });
    if (!u) return NextResponse.json(BAD, { status: 401 });

    await db.collection("users").updateOne(
      { _id: u._id },
      {
        $set: {
          passwordHash: await hashPassword(password),
          passwordChangedAt: new Date(),
        },
      }
    );

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("reset-password failed", e);
    return NextResponse.json({ error: "เซิร์ฟเวอร์ผิดพลาด" }, { status: 500 });
  }
}