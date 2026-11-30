// บัญชีสำหรับยิงบาร์โค้ดที่หน้า /ticket: 7 ซุ้ม (ตั๋วเล่นซุ้ม ฿50) + 1 จุดรับตั๋วกระดาษ (staff)
// ตั้ง username / รหัสผ่านใน .env.local ตาม key ของแต่ละบัญชี (รหัสผ่านยาวอย่างน้อย 8 ตัว ไม่ตั้ง = ปิดบัญชีนั้น)
//   BOOTH_1_USER, BOOTH_1_PASSWORD ... BOOTH_7_USER, BOOTH_7_PASSWORD
//   BOOTH_PAPER_USER, BOOTH_PAPER_PASSWORD
// id ใช้เก็บในประวัติสแกน อย่าเปลี่ยนหลังเปิดใช้งานแล้ว (เปลี่ยน name ได้ตลอด)
export type BoothKind = "play" | "paper";
export type Booth = { id: string; key: string; name: string; kind: BoothKind };

export const BOOTHS: readonly Booth[] = [
  { id: "b1", key: "1", name: "ตักไข่", kind: "play" },
  { id: "b2", key: "2", name: "ปาโป่ง", kind: "play" },
  { id: "b3", key: "3", name: "โยนห่วง", kind: "play" },
  { id: "b4", key: "4", name: "ปาตัวเลข", kind: "play" },
  { id: "b5", key: "5", name: "ปาป๋อง", kind: "play" },
  { id: "b6", key: "6", name: "โยนบอล", kind: "play" },
  { id: "b7", key: "7", name: "ยิงปืน", kind: "play" },
  { id: "paper", key: "PAPER", name: "จุดรับตั๋วกระดาษ", kind: "paper" },
];

export const boothById = (id: string) => BOOTHS.find((b) => b.id === id);

export function boothCreds(b: Booth) {
  return {
    user: process.env[`BOOTH_${b.key}_USER`] ?? "",
    password: process.env[`BOOTH_${b.key}_PASSWORD`] ?? "",
  };
}