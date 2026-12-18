// บัญชีสำหรับยิงบาร์โค้ดที่หน้า /ticket: 15 ซุ้ม (ตั๋วเล่นซุ้ม ฿50) + 1 จุดรับตั๋วกระดาษ (staff)
// ตั้ง username / รหัสผ่านใน .env.local ตาม key ของแต่ละบัญชี (รหัสผ่านยาวอย่างน้อย 8 ตัว ไม่ตั้ง = ปิดบัญชีนั้น)
//   BOOTH_1_USER, BOOTH_1_PASSWORD ... BOOTH_15_USER, BOOTH_15_PASSWORD
//   BOOTH_PAPER_USER, BOOTH_PAPER_PASSWORD
// id ใช้เก็บในประวัติสแกน อย่าเปลี่ยนหลังเปิดใช้งานแล้ว (เปลี่ยน name ได้ตลอด)
// หน้าเกม (แข่งยอดขาย) จัดรถแต่ละคันตาม id ซุ้มด้านล่างนี้ (TEAM_GROUPS ใน page.tsx) ถ้าเปลี่ยน id ต้องแก้ที่นั่นด้วย
export type BoothKind = "play" | "paper";
export type Booth = { id: string; key: string; name: string; kind: BoothKind };

export const BOOTHS: readonly Booth[] = [
  { id: "b1", key: "1", name: "ปาโป่ง", kind: "play" },
  { id: "b2", key: "2", name: "ตึกบลงหม้อ", kind: "play" },
  { id: "b3", key: "3", name: "โยนห่วง", kind: "play" },
  { id: "b4", key: "4", name: "คล้องขวด", kind: "play" },
  { id: "b5", key: "5", name: "ยิงปืนจุกน้ำปลา", kind: "play" },
  { id: "b6", key: "6", name: "เรียงของให้ตรงกล่อง", kind: "play" },
  { id: "b7", key: "7", name: "ตักไข่", kind: "play" },
  { id: "b8", key: "8", name: "น้ำเต้าปูปลา", kind: "play" },
  { id: "b9", key: "9", name: "ปากระป๋อง", kind: "play" },
  { id: "b10", key: "10", name: "กดหยุดเวลา 7 วิ", kind: "play" },
  { id: "b11", key: "11", name: "บิงโก", kind: "play" },
  { id: "b12", key: "12", name: "สอยดาว", kind: "play" },
  { id: "b13", key: "13", name: "เตะบอล", kind: "play" },
  { id: "b14", key: "14", name: "ปาลูกดอก", kind: "play" },
  { id: "b15", key: "15", name: "ขายของ", kind: "play" },
  { id: "paper", key: "PAPER", name: "จุดรับตั๋วกระดาษ", kind: "paper" },
];

export const boothById = (id: string) => BOOTHS.find((b) => b.id === id);

export function boothCreds(b: Booth) {
  return {
    user: process.env[`BOOTH_${b.key}_USER`] ?? "",
    password: process.env[`BOOTH_${b.key}_PASSWORD`] ?? "",
  };
}