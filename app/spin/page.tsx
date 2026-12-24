"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

// ต้องตรงกับ EMP_CODE_LENGTH ใน lib/tickets.ts (จำนวนหลักสูงสุด / รหัสสั้นกว่านี้ช่องหน้าแสดง x)
const EMP_LEN = 7;
const SHOW_MAX = 120; // จำนวนตั๋วสูงสุดที่วาดหล่นในโหล (ตัวเลข "เหลือ ... ใบ" นับจริงทั้งหมด)
const WINNERS_SHOW_MAX = 50; // รายชื่อผู้ถูกรางวัลที่วาดสูงสุดกี่คน (ตัวเลขรวมนับจริงทั้งหมด / ต้องตรงกับ WINNERS_SHOW_MAX ใน app/api/spin/route.ts)
const FALL_BATCH = 10; // ตั๋วใหม่หล่นชุดละกี่ใบ (เหมือนหน้า display)
const FALL_BATCH_MS = 1000; // เว้นระยะระหว่างชุดกี่ ms
const FALL_STAGGER = 0.08; // หน่วงตั๋วใหม่แต่ละใบห่างกันกี่วินาที
const JAR_COLS = 7; // จำนวนตั๋วต่อ 1 ชั้นในโหล
const JAR_ROW_MAX = 5; // ระยะห่างชั้นสูงสุด (% ของความสูงโหล) ตอนตั๋วน้อย
const JAR_FILL = 20; // ตอนตั๋วเยอะ กองจะสูงถึงกี่ % ของโหล (กองอยู่ก้นโหล)
const TICKET_W = 13; // ความกว้างตั๋ว (% ของความกว้างโหล)
const FIRST_STOP_MS = 2000; // ตัวเลขสปินกี่ ms (นับจากกดเริ่ม) ก่อนหยุดหลักแรก
const ZOOM_CENTER_Y = 0.6; // ตอนซูม ตัวเลขอยู่สูงจากบนจอกี่ส่วน (0.5 = กลางจอ / มากกว่า = ตัวตู้ต่ำลง)
const ZOOM_IN_MS = 1100; // ซูมเข้าหาตัวเลขตอนกดสุ่ม ใช้เวลากี่ ms (ความเร็วเดิม) + ฉากมืดขึ้นตามนี้
const ZOOM_OUT_MS = 2600; // ซูมกลับตำแหน่งเดิมหลังผลออก ใช้เวลากี่ ms (ยิ่งมากยิ่งช้า/นุ่ม)
const ZOOM_OUT_DELAY_MS = 900; // ผลออกแล้วรอกี่ ms ก่อนเริ่มซูมกลับ
const STEP_MS = 1000; // ระยะห่างระหว่างการหยุดแต่ละหลัก (รอ 1 วิก่อนแสดงเลขถัดไป)
const POLL_MS = 3000; // รีเฟรชโหลสด: ตั๋วที่ admin เพิ่งอนุมัติจะหล่นเข้าโหลเอง
const TOAST_MS = 3500; // ป้าย "+N ใบใหม่" แสดงกี่ ms ก่อนเริ่มจางหาย
const TOAST_FADE_MS = 600; // ระยะเวลาจางหายของป้าย (ต้องตรงกับ keyframes pdToastOut)
const BULBS = 22; // จำนวนหลอดไฟประดับตู้
const WIN_BULBS_X = 16; // จำนวนหลอดไฟขอบบน/ล่างของการ์ดผู้ถูกรางวัล
const WIN_BULBS_Y = 6; // จำนวนหลอดไฟขอบซ้าย/ขวาของการ์ดผู้ถูกรางวัล
const CURSOR_HIDE_MS = 5000; // ไม่ขยับเมาส์กี่ ms แล้วซ่อนเมาส์
const LOGO_SRC = "/img/com.png"; // โลโก้บนหัวตู้และโหลตั๋ว
const STRIP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; // แถบตัวเลขที่เลื่อนวนในแต่ละหลัก
// ตัวเลขวิ่งตอนสุ่ม: ล็อกจังหวะไว้ที่ STRIP_FPS ภาพ/วินาที ให้เห็นเหมือนกันทุกจอ (60/120/144/240Hz)
// จำนวนภาพต่อรอบ (10 เลข) ต้องมากกว่า 20 = ขยับไม่ถึงครึ่งเลขต่อภาพ ไม่งั้นตาจะเห็นเลขวิ่งย้อน/กระพริบ
const STRIP_FPS = 60;
const STRIP_STEPS = 22; // หลักแรกกี่ภาพต่อรอบ (ยิ่งมากยิ่งช้า)
const STRIP_STEPS_ADD = 2; // หลักถัดไปช้าลงหลักละกี่ภาพ

const MAX_BATCH = 20; // สุ่มทีเดียวได้สูงสุดกี่คน (ต้องตรงกับ MAX_BATCH ใน app/api/spin/route.ts)
const BATCH_SPIN_MS = 4500; // โหมดสุ่มหลายคน: เครื่องทำงานกี่ ms (นับจากกดเริ่ม) แล้ว "ตู้ม" ออกพร้อมกัน
const BATCH_DENSE_MIN = 7; // ผู้ถูกรางวัลตั้งแต่กี่คนขึ้นไป ใช้ตารางเต็มหน้าจอ (การ์ดยืดเต็มช่อง)

// ไฟรั่วออกจากตัวตู้ตอนสุ่ม (l/t = ตำแหน่ง %, r = หมุนองศา, d = หน่วงวินาที, u = ความเร็วกะพริบวินาที)
const BOLTS = [
  { l: -6, t: 6, r: -35, d: 0, u: 0.31 },
  { l: 98, t: 14, r: 30, d: 0.1, u: 0.27 },
  { l: -7, t: 48, r: -70, d: 0.17, u: 0.36 },
  { l: 99, t: 52, r: 75, d: 0.05, u: 0.29 },
  { l: 20, t: -6, r: 10, d: 0.22, u: 0.33 },
  { l: 72, t: -7, r: -15, d: 0.12, u: 0.25 },
  { l: -5, t: 80, r: -110, d: 0.28, u: 0.34 },
  { l: 97, t: 82, r: 105, d: 0.08, u: 0.3 },
  { l: 45, t: 96, r: 170, d: 0.19, u: 0.28 },
  { l: 8, t: 30, r: -50, d: 0.25, u: 0.26 },
  { l: 92, t: 34, r: 55, d: 0.14, u: 0.35 },
  { l: 58, t: -5, r: 5, d: 0.3, u: 0.32 },
  { l: 28, t: 95, r: 160, d: 0.04, u: 0.37 },
  { l: 82, t: 94, r: -165, d: 0.2, u: 0.24 },
  { l: -4, t: 64, r: -90, d: 0.11, u: 0.38 },
  { l: 96, t: 66, r: 95, d: 0.26, u: 0.23 },
];

const HIT_MS = 380; // เวลาที่ค้อนกระทบปุ่ม (ต้องตรงกับ keyframes pdHammer ที่ 38%)
// แอนิเมชันตอนกดเริ่มสุ่ม: สุ่ม 1 แบบทุกรอบ ตัวเลข = น้ำหนัก (ยิ่งมากยิ่งออกบ่อย / 0 = ไม่ใช้แบบนั้น)
const START_FX = { hammer: 1, caveman: 1, ticket: 1 };
function pickStartFx(): keyof typeof START_FX {
  let r = Math.random() * (START_FX.hammer + START_FX.caveman + START_FX.ticket);
  if ((r -= START_FX.caveman) < 0) return "caveman";
  if ((r -= START_FX.ticket) < 0) return "ticket";
  return "hammer";
}

// ตั๋วลอยจากโหลไปสอดเข้าช่องตู้ (เหมือนใส่แผ่นเกม) เวลานับจากกดเริ่ม
const TK_RISE_MS = 700; // ลอยพ้นปากโหล
const TK_FLY_MS = 1650; // บินมาถึงหน้าช่อง
const TK_ALIGN_MS = 2050; // พลิกนอนเล็งช่องเสร็จ
const TK_IN_MS = 2750; // เข้าช่องหมดใบ
const TK_POWER_AT_MS = TK_IN_MS + 100; // ตู้เริ่มเรืองแสง + สั่น
const TK_CAM_BACK_MS = TK_IN_MS + 200; // กล้องเริ่มถอย + ตู้เริ่มซูมเข้ามุมสุ่มพร้อมกัน (ไม่รอให้สั่นเสร็จ)
const TK_CAM_MS = 1100; // ถอยจากช่องไปมุมสุ่มใช้เวลาเท่าไร (เคลื่อนรวดเดียว)
const TK_POWER_MS = 1200; // เรืองแสง + สั่นนานเท่าไร
const TK_FADE_MS = 1000; // แสงค่อย ๆ จางหลังสั่นเสร็จ (ทับช่วงเริ่มสุ่ม)
const TK_START_MS = TK_POWER_AT_MS + TK_POWER_MS; // สั่นเสร็จ → เริ่มสุ่ม
const TK_END_MS = TK_START_MS + 400; // ล้างแอนิเมชันตั๋ว (กล้องถอยเสร็จก่อนหน้านี้แล้ว)
const TK_ZOOM = 2.3; // กล้องซูมกี่เท่า (1 = ไม่ซูม)
// สุ่มทีเดียวหลายคน: ตั๋วคลี่เป็นพัดเท่าจำนวนคน แล้วหุบเหลือใบเดียวก่อนสอด (แทรกหลัง TK_FLY_MS ทุกอย่างหลังจากนั้นเลื่อนออกไป)
const TK_FAN_MAX = 7; // คลี่สูงสุดกี่ใบ
const TK_FAN_OPEN_MS = 400;
const TK_FAN_HOLD_MS = 650;
const TK_FAN_CLOSE_MS = 350;
const TK_FAN_MS = TK_FAN_OPEN_MS + TK_FAN_HOLD_MS + TK_FAN_CLOSE_MS;
const fanMs = (n: number) => (n > 1 ? TK_FAN_MS : 0);
const TK_MIN_VW = 1024; // จอแคบกว่านี้โหลอยู่ใต้ตู้ (มองไม่เห็นพร้อมกัน) = ใช้ค้อนแทน

// คนยุคหินเดินมาจากขวาแล้วกระโดดเอาไม้ตีปุ่ม เวลานับจากกดเริ่ม
const CAVE_STEP_MS = 375; // เดินโยกซ้าย-ขวา 1 รอบ
const CAVE_STEPS = 6; // จำนวนรอบที่เดิน
const CAVE_WALK_MS = CAVE_STEP_MS * CAVE_STEPS; // เดินถึงจุดกระโดด
const CAVE_JUMP_MS = CAVE_WALK_MS + 180; // ย่อตัวเสร็จ เริ่มกระโดด
const CAVE_HIT_MS = CAVE_JUMP_MS + 440; // ไม้โดนปุ่ม → เริ่มสุ่ม
const CAVE_END_MS = 3800; // ร่วงออกนอกจอเสร็จ (ต้องมากกว่า CAVE_HIT_MS + 860)
const CAVE_ZOOM = 2; // กล้องซูมเข้าหาตัวกี่เท่า (1 = ไม่ซูม)
const CAVE_HIT_DEG = -15; // มุมแขนตอนไม้โดนปุ่ม (0 = ชี้ซ้ายตรง ๆ / บวก = เงื้อขึ้น)

// เศษปุ่มที่แตกกระจาย (ทิศทาง x/y หน่วย px, หมุน r องศา, ขนาด s px)
const SHARDS = [
  { x: -150, y: -80, r: -220, s: 26 },
  { x: -90, y: -120, r: 160, s: 20 },
  { x: -30, y: -140, r: 300, s: 24 },
  { x: 40, y: -130, r: -180, s: 18 },
  { x: 100, y: -110, r: 240, s: 26 },
  { x: 160, y: -70, r: -300, s: 22 },
  { x: -160, y: 50, r: 200, s: 20 },
  { x: -100, y: 90, r: -140, s: 24 },
  { x: -20, y: 110, r: 260, s: 18 },
  { x: 60, y: 100, r: -240, s: 22 },
  { x: 120, y: 80, r: 180, s: 26 },
  { x: 170, y: 40, r: -160, s: 18 },
];

// แสงโบเก้ไฟร้านอาหารด้านหลัง (ตำแหน่ง l/t เป็น %, ขนาด s px, สี c, ความสว่าง o, หน่วงแอนิเมชัน d วินาที)
const BOKEH = [
  { l: 2, t: 8, s: 190, c: "#ffb347", o: 0.55, d: 0 },
  { l: 14, t: 38, s: 120, c: "#ff7a45", o: 0.45, d: -1.2 },
  { l: 6, t: 68, s: 210, c: "#ffd27a", o: 0.4, d: -2.1 },
  { l: 22, t: 6, s: 100, c: "#ffe0a0", o: 0.5, d: -0.6 },
  { l: 30, t: 82, s: 160, c: "#ff5a5a", o: 0.35, d: -3 },
  { l: 40, t: 2, s: 140, c: "#ffb347", o: 0.45, d: -1.8 },
  { l: 48, t: 60, s: 90, c: "#ffd27a", o: 0.35, d: -2.6 },
  { l: 56, t: 90, s: 200, c: "#ff7a45", o: 0.4, d: -0.3 },
  { l: 62, t: 14, s: 170, c: "#ffe0a0", o: 0.4, d: -3.4 },
  { l: 70, t: 46, s: 110, c: "#ff5a5a", o: 0.35, d: -1.5 },
  { l: 78, t: 4, s: 130, c: "#ffd27a", o: 0.5, d: -2.4 },
  { l: 84, t: 72, s: 220, c: "#ffb347", o: 0.45, d: -0.9 },
  { l: 92, t: 28, s: 180, c: "#ff7a45", o: 0.45, d: -3.1 },
  { l: 94, t: 88, s: 120, c: "#ffe0a0", o: 0.4, d: -1.9 },
  { l: 36, t: 44, s: 80, c: "#ffd27a", o: 0.25, d: -2.8 },
  { l: 66, t: 78, s: 90, c: "#ff5a5a", o: 0.3, d: -0.7 },
];

type PoolTicket = { code: string; empCode: string };
type Winner = {
  code: string;
  empCode: string;
  name: string;
  wonAt: string | null;
  company: string | null; // บริษัทที่เลือกตอนสมัคร (บัญชีเก่า = null)
  department: string | null; // แผนก (สำนักงานใหญ่) หรือสาขา (หน้าร้าน)
  userId: string | null; // ไอดีผู้ใช้ ใช้ดึงรูปโปรไฟล์จาก /api/avatar/[id]
  avatarAt: string | null; // เวลาที่อัปโหลดรูปโปรไฟล์ (null = ไม่มีรูป)
};
type SpinData = { total: number; winnersTotal?: number; pool: PoolTicket[]; winners: Winner[] };
// เข้าด้วยรหัสผ่าน admin อย่างเดียว (ไม่ต้อง login บัญชีผู้ใช้) ใช้ cookie ปลดล็อกเดียวกับหน้า /admin
type Gate = "loading" | "ok" | "locked";

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";

const avatarSrc = (w: Winner) =>
  w.userId && w.avatarAt ? `/api/avatar/${w.userId}?v=${encodeURIComponent(w.avatarAt)}` : "";

// โหลดรูปผู้ถูกรางวัลไว้ก่อนการ์ดโผล่
const avatarCache = new Map<string, HTMLImageElement>();
function preloadAvatars(list: Winner[]) {
  for (const w of list) {
    const src = avatarSrc(w);
    if (!src || avatarCache.has(src)) continue;
    const img = new Image();
    img.onerror = () => avatarCache.delete(src);
    img.src = src;
    avatarCache.set(src, img);
  }
}

// เทียบข้อมูลที่ poll มากับของเดิม: ไม่เปลี่ยน = ไม่ setState (กันวาดรายชื่อ/โหลใหม่ทุก 3 วินาทีโดยไม่จำเป็น)
function sameWinners(a: Winner[], b: Winner[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].code !== b[i].code || a[i].avatarAt !== b[i].avatarAt || a[i].name !== b[i].name) return false;
  }
  return true;
}
function samePool(a: PoolTicket[], b: PoolTicket[]) {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  return a[0].code === b[0].code && a[a.length - 1].code === b[b.length - 1].code;
}

// รูปโปรไฟล์ผู้ถูกรางวัล: มีรูปแสดงรูป / ไม่มีหรือโหลดไม่ได้ แสดงตัวอักษรแรกของชื่อ
// className = ขนาด + ขนาดตัวอักษร + ring
function WinnerAvatar({ w, className, eager }: { w: Winner; className: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = avatarSrc(w);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        aria-hidden
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        onError={() => setFailed(true)}
        className={`block flex-none rounded-full bg-[#2a2a2a] object-cover ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`flex flex-none items-center justify-center rounded-full bg-[#e50914] font-bold uppercase text-white [text-shadow:none] ${className}`}
    >
      {Array.from(w.name.trim())[0] ?? "?"}
    </span>
  );
}

// รายชื่อผู้ถูกรางวัล (memo: วาดใหม่เฉพาะตอนข้อมูลเปลี่ยนจริง ไม่วาดใหม่ตามเลขหมุน/เครื่องสั่น)
const WinnerRows = memo(function WinnerRows({
  winners,
  total,
  hiddenCodes,
  popCodes,
}: {
  winners: Winner[];
  total: number;
  hiddenCodes: string[];
  popCodes: string[];
}) {
  return (
    <ul className="pd-noscroll pd-gold-list mt-3 max-h-[28rem] min-h-0 flex-1 divide-y divide-[#ffd54a]/25 overflow-y-auto rounded-2xl border-2 border-[#d9a516] shadow-[0_5px_0_#4a2c00] lg:max-h-none">
      {winners.map((w, i) => (
        <li
          key={w.code}
          className={`flex items-center gap-3 px-4 py-3 ${
            hiddenCodes.includes(w.code) ? "invisible" : popCodes.includes(w.code) ? "pd-row-pop" : ""
          }`}
        >
          <WinnerAvatar w={w} className="h-12 w-12 text-xl ring-2 ring-[#ffd54a]/70" />
          <div className="min-w-0 flex-1">
            <p className="pd-gold-text truncate text-sm font-extrabold">
              {total - i}. {w.name}
            </p>
            {(w.company || w.department) && (
              <p className="pd-gold-text-sub truncate text-xs font-semibold">
                {[w.company, w.department].filter(Boolean).join(" · ")}
              </p>
            )}
            <p className="pd-gold-text-sub font-mono text-xs font-semibold">รหัส {w.empCode}</p>
          </div>
          <p className="pd-gold-text-sub shrink-0 text-xs font-semibold">{fmt(w.wonAt)}</p>
        </li>
      ))}
    </ul>
  );
});

// โลโก้ (className = ตำแหน่ง) ไม่มีเทป ไม่เอียง
function Logo({ className, imgClassName }: { className: string; imgClassName: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute z-20 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={LOGO_SRC} alt="" draggable={false} className={`block w-auto object-contain ${imgClassName}`} />
    </div>
  );
}

// จุดเริ่ม/ปลายของแอนิเมชันคนยุคหิน (px บนจอ) ตำแหน่ง = จุดกลางเท้า
type CaveShot = { size: number; x0: number; x1: number; x2: number; y1: number; y2: number; yEnd: number };
function aimCaveman(btn: DOMRect): CaveShot {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const size = Math.min(320, Math.max(150, h * 0.29)); // ความสูงตัว
  const k = size / 260; // viewBox สูง 260 / เท้าอยู่ที่ (120, 255) / ไหล่ (96, 148) / หัวไม้ห่างไหล่ 110
  const a = (CAVE_HIT_DEG * Math.PI) / 180;
  const x2 = btn.left + btn.width / 2 + (120 - 96 + 110 * Math.cos(a)) * k;
  const y2 = btn.top + btn.height * 0.3 + (255 - 148 + 110 * Math.sin(a)) * k;
  return { size, x0: w + size * 0.6, x1: Math.min(x2 + size * 1.1, w - size * 0.3), x2, y1: h - 8, y2, yEnd: h + size * 1.4 };
}

// ตัวช่วยคำนวณเฟรมแอนิเมชัน (กล้อง / ตั๋ว)
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const part = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const ease = (u: number) => u * u * (3 - 2 * u);
const clamp = (v: number, min: number) => Math.min(0, Math.max(min, v));

type CamFrame = { z: number; x: number; y: number };
// ขยับทุกชั้นที่มี data-cave-cam พร้อมกัน (ใช้ translate/scale แยกจาก transform จึงไม่ชนกับจอสั่น pd-quake)
function playCamera(cam: CamFrame[], duration: number) {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-cave-cam]"), (el) => {
    const r = el.getBoundingClientRect();
    const ox = r.left + r.width / 2;
    const oy = r.top + r.height / 2;
    // พื้นหลังสูงแค่จอเดียว: กล้องเลื่อนลงต่ำกว่าขอบจอได้ แต่พื้นหลังหยุดที่ขอบ จะได้ไม่เห็นรอยตัด
    const minY = el.classList.contains("pd-bokeh") ? (z: number) => window.innerHeight * (1 - z) : () => -Infinity;
    return el.animate(
      cam.map((f) => ({
        translate: `${f.x + (f.z - 1) * ox}px ${Math.max(f.y, minY(f.z)) + (f.z - 1) * oy}px`,
        scale: `${f.z}`,
      })),
      { duration },
    );
  });
}

// กล้องซูมติดตามคนยุคหิน: คืนเฟรม { z, x, y } (จุดบนจอ p จะไปอยู่ที่ p * z + เลื่อน) ภาพไม่หลุดขอบจอ
// ซูมเข้าตอนเริ่มเดิน → ตามตัวไปจนไม้โดนปุ่ม → ถอยกลับมุมเดิม
function caveCamera(m: CaveShot): CamFrame[] {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const zMax = w < h ? Math.min(CAVE_ZOOM, 1.5) : CAVE_ZOOM;
  const dt = 1000 / 60;
  const n = Math.ceil(CAVE_END_MS / dt);
  let cx = m.x0;
  let cy = m.y1 - m.size * 0.55;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i * dt;
    const jump = part(t, CAVE_JUMP_MS, CAVE_HIT_MS);
    const footX = t < CAVE_JUMP_MS ? lerp(m.x0, m.x1, part(t, 0, CAVE_WALK_MS)) : lerp(m.x1, m.x2, jump);
    const footY = lerp(m.y1, m.y2, 1 - (1 - jump) ** 2);
    const follow = 1 - Math.exp(-dt / 90); // กล้องหน่วงตามตัวเล็กน้อย ให้นุ่ม
    cx += (footX - m.size * 0.25 - cx) * follow;
    cy += (footY - m.size * 0.55 - cy) * follow;
    const z = 1 + (zMax - 1) * ease(part(t, 0, 700)) * (1 - ease(part(t, CAVE_HIT_MS + 110, CAVE_HIT_MS + 860)));
    return { z, x: clamp(w / 2 - z * cx, w - z * w), y: clamp(h / 2 - z * cy, h - z * h) };
  });
}

// คนยุคหินเดินโยกเยกมาจากขวา → ย่อตัวกระโดด → เอาไม้ตีปุ่ม → ร่วงออกไป
const CavemanSmash = memo(function CavemanSmash({ m }: { m: CaveShot }) {
  const skin = "#f3b78f";
  const skinBack = "#e09c73"; // แขน/ขาข้างหลัง
  const hair = "#4f2a1a";
  const beard = "#63351f";
  const vars = {
    "--x0": `${m.x0}px`,
    "--x1": `${m.x1}px`,
    "--x2": `${m.x2}px`,
    "--x3": `${m.x2 + m.size * 1.2}px`,
    "--y1": `${m.y1}px`,
    "--y2": `${m.y2}px`,
    "--ya": `${m.y2 - m.size * 0.3}px`,
    "--y3": `${m.yEnd}px`,
  } as CSSProperties;
  return (
    <div aria-hidden data-cave-cam className="pointer-events-none fixed inset-0 z-[44] overflow-hidden" style={vars}>
      <div className="pd-cv-x">
        <div className="pd-cv-y">
          <div className="pd-cv-squash">
            <div className="pd-cv-waddle">
              <svg
                viewBox="0 0 220 260"
                className="absolute overflow-visible"
                style={{ width: (m.size * 220) / 260, height: m.size, left: (-m.size * 120) / 260, top: (-m.size * 255) / 260 }}
              >
                {/* ลายเส้นแบบแบน: ไม่มีเส้นขอบ ทรงเหลี่ยม สีพื้น */}
                {/* แขนหลัง */}
                <path d="M138 138 L156 130 L180 194 C182 204 168 209 163 200 Z" fill={skinBack} />
                {/* ขา */}
                <path className="pd-cv-leg-b" d="M130 196 H154 V255 H119 C119 247 125 244 130 243 Z" fill={skinBack} />
                <path className="pd-cv-leg-a" d="M91 196 H116 V255 H79 C79 247 86 244 91 243 Z" fill={skin} />
                {/* ตัว + หนังสัตว์พาดไหล่ข้างเดียว */}
                <path d="M80 138 C80 124 92 118 104 118 H138 C150 118 156 126 157 136 L164 190 H78 Z" fill={skin} />
                <path d="M78 164 L136 117 L154 121 L171 212 L76 223 Z" fill="#eda53c" />
                <g fill="#a9652b">
                  <path d="M138 128 l8 -2 3 6 -5 5 -7 -3 Z" />
                  <path d="M116 146 l9 -3 5 6 -4 7 -9 -1 Z" />
                  <path d="M144 152 l8 1 2 7 -7 4 -6 -5 Z" />
                  <path d="M92 166 l8 -3 5 6 -5 6 -8 -2 Z" />
                  <path d="M122 172 l9 -2 4 7 -6 6 -8 -4 Z" />
                  <path d="M150 180 l8 -1 3 7 -6 5 -7 -5 Z" />
                  <path d="M84 194 l9 -2 4 7 -6 5 -8 -3 Z" />
                  <path d="M108 199 l8 -3 6 6 -5 6 -9 -2 Z" />
                  <path d="M136 200 l8 -2 4 6 -5 5 -8 -2 Z" />
                </g>
                {/* ผม + หู + หน้า */}
                <path
                  d="M70 80 C60 68 66 55 76 54 C73 41 86 32 96 38 C100 26 117 25 123 35 C133 28 147 37 146 49 C157 53 158 67 150 74 C156 84 152 97 142 101 L110 104 Z"
                  fill={hair}
                />
                <path d="M73 66 Q73 58 82 58 H126 Q135 58 135 68 V108 H73 Z" fill={skin} />
                <circle cx="138" cy="86" r="9" fill={skin} />
                <circle cx="139" cy="86" r="4" fill={skinBack} />
                <path d="M69 74 C71 64 79 69 86 62 C94 69 104 62 112 66 C120 62 129 67 134 79 L145 60 L124 40 H88 L72 56 Z" fill={hair} />
                {/* เคราหนา + ปาก */}
                <path
                  d="M72 95 C63 103 65 116 73 120 C72 132 84 139 94 134 C100 144 116 142 120 133 C131 135 139 125 136 115 C143 108 141 95 136 87 C128 87 126 96 118 97 C109 91 101 92 96 95 C90 90 78 90 72 95 Z"
                  fill={beard}
                />
                <path d="M84 112 Q95 105 106 112" fill="none" stroke="#2a130a" strokeWidth="4" strokeLinecap="round" />
                {/* ตา จมูก คิ้วขมวด */}
                <circle cx="83" cy="82" r="3.4" fill="#2a130a" />
                <circle cx="108" cy="82" r="3.4" fill="#2a130a" />
                <path d="M90 78 H98 L103 95 C103 100 85 100 85 95 Z" fill={skinBack} />
                <path d="M72 67 L93 74 L92 81 L73 75 Z" fill={hair} />
                <path d="M99 74 L122 66 L122 74 L100 81 Z" fill={hair} />
                {/* แขนหน้า (มีลายสักที่ข้อมือ) + กระบองไม้ */}
                <g className="pd-cv-arm">
                  <path d="M66 142 V154 L-14 171 C-43 174 -43 122 -14 125 Z" fill="#a8713f" />
                  <path d="M66 148 V154 L-14 171 C-29 172 -36 160 -36 148 Z" fill="#8a582d" />
                  <path d="M-20 134 l8 -2 4 6 -6 5 -7 -3 Z M8 139 l7 -1 2 5 -7 3 Z M-6 155 l8 -2 2 6 -8 3 Z" fill="#6b4120" />
                  <path d="M100 136 C112 138 112 158 100 160 L66 157 V139 Z" fill={skin} />
                  <rect x="48" y="136" width="21" height="24" rx="8" fill={skin} />
                  <path d="M73 138.5 V157.5 M79 138 V158" stroke="#2a130a" strokeWidth="2.6" />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

// ตำแหน่งบนจอของแอนิเมชันตั๋ว: โหล (jx, jy = กองตั๋ว / top = ปากโหล) → ช่องสอด (sx, sy, เอียง rot องศา)
type TicketShot = { n: number; w: number; w0: number; jx: number; jy: number; top: number; sx: number; sy: number; rot: number };
// n = จำนวนใบที่คลี่ออก (1 = ไม่คลี่)
function aimTicket(jar: DOMRect, slotL: DOMRect, slotR: DOMRect, n: number): TicketShot {
  const dx = slotR.left - slotL.left;
  const dy = slotR.top - slotL.top;
  return {
    n,
    w: Math.min(260, dx * 0.86), // ความกว้างตั๋วตอนสอด
    w0: (jar.width * TICKET_W) / 100, // เท่าตั๋วในโหล
    jx: jar.left + jar.width / 2,
    jy: jar.top + jar.height * 0.75,
    top: jar.top,
    sx: slotL.left + dx / 2,
    sy: slotL.top + dy / 2,
    rot: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}

// คำนวณทุกเฟรมของตั๋ว + กล้องที่ตามตั๋ว
function ticketFrames(m: TicketShot) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const zMax = w < h ? Math.min(TK_ZOOM, 1.4) : TK_ZOOM;
  const over = Math.max(0, m.sy + m.w * 0.5 - h); // ช่องอยู่ต่ำกว่าขอบจอ (จอเตี้ย) = ให้กล้องเลื่อนลงไปหาได้
  const upY = Math.max(m.w * 0.4, m.top - m.w * 0.15); // ลอยพ้นปากโหลมาหยุดตรงนี้
  const hoverY = m.sy - m.w * 0.4; // ลอยอยู่หน้าช่อง
  const readyY = m.sy + m.w * 0.27; // นอนราบ ปลายตั๋วจ่อช่อง
  const goneY = m.sy - m.w * 0.27; // เข้าไปหมดใบ
  const dt = 1000 / 60;
  const wait = fanMs(m.n);
  const n = Math.ceil((TK_END_MS + wait) / dt);
  const step = Math.min(24, 102 / Math.max(1, m.n - 1)); // มุมห่างระหว่างใบ (7 ใบ = 17 องศา)
  let cx = m.jx;
  let cy = m.jy;
  const cam: CamFrame[] = [];
  let hold: CamFrame = { z: 1, x: 0, y: 0 }; // มุมกล้องล่าสุดก่อนเริ่มถอย
  const fly: Keyframe[] = [];
  const fan: Keyframe[][] = Array.from({ length: m.n }, () => []);
  for (let i = 0; i <= n; i++) {
    const real = i * dt;
    const t = real < TK_FLY_MS ? real : Math.max(TK_FLY_MS, real - wait); // เวลาหยุดเดินระหว่างคลี่พัด
    const open = ease(part(real, TK_FLY_MS, TK_FLY_MS + TK_FAN_OPEN_MS));
    const close = ease(part(real, TK_FLY_MS + wait - TK_FAN_CLOSE_MS, TK_FLY_MS + wait));
    const spread = wait ? open * (1 - close) : 0;
    fan.forEach((f, j) =>
      f.push({ transform: `rotate(${(j - (m.n - 1) / 2) * step * spread}deg)`, opacity: j === m.n - 1 || spread > 0 ? 1 : 0 }),
    );
    const rise = ease(part(t, 0, TK_RISE_MS));
    const go = ease(part(t, TK_RISE_MS, TK_FLY_MS));
    const align = ease(part(t, TK_FLY_MS, TK_ALIGN_MS));
    // สอดเอง 45% → หยุดนิดนึง → ตู้ดูดเข้าไปที่เหลือ
    const inU = part(t, TK_ALIGN_MS, TK_IN_MS);
    const push = 0.45 * ease(part(inU, 0, 0.4)) + 0.55 * ease(part(inU, 0.55, 1));
    // โค้งแบบ bezier จากปากโหลมาหน้าช่อง
    const midY = Math.min(upY, hoverY);
    let x = m.jx;
    let y = lerp(m.jy, upY, rise);
    if (t > TK_RISE_MS) {
      x = lerp(lerp(m.jx, (m.jx + m.sx) / 2, go), lerp((m.jx + m.sx) / 2, m.sx, go), go);
      y = lerp(lerp(upY, midY, go), lerp(midY, hoverY, go), go);
    }
    if (t > TK_FLY_MS) y = lerp(lerp(hoverY, readyY, align), goneY, push);
    const size = lerp(m.w0 / m.w, 1, 0.45 * rise + 0.55 * go);
    const tilt = Math.sin(rise * Math.PI) * 10 + Math.sin(go * Math.PI) * -14 + m.rot * align;
    fly.push({
      transform: `translate(${x}px, ${y}px) rotate(${tilt}deg) perspective(${m.w * 3.5}px) rotateX(${62 * align}deg) rotateY(${360 * go}deg) scale(${size})`,
      opacity: inU >= 1 ? 0 : 1,
    });
    const k = ease(part(t, 150, 1000));
    const z = 1 + (zMax - 1) * k;
    const follow = 1 - Math.exp(-dt / 90);
    cx += (x - cx) * follow;
    cy += (y - cy) * follow;
    if (t < TK_CAM_BACK_MS) {
      hold = { z, x: clamp(w / 2 - z * cx, w - z * w), y: clamp(h / 2 - z * cy, h - z * (h + over * k)) };
      cam.push(hold);
    } else {
      // ถอยกลับเป็นเส้นตรงจากจุดที่ค้างอยู่ ไม่ตามตั๋วแล้ว = ไม่สะดุดที่ขอบจอ
      const back = ease(part(t, TK_CAM_BACK_MS, TK_CAM_BACK_MS + TK_CAM_MS));
      cam.push({ z: lerp(hold.z, 1, back), x: lerp(hold.x, 0, back), y: lerp(hold.y, 0, back) });
    }
  }
  return { cam, fly, fan };
}

// ตั๋ว LUCKY DRAW 1 ใบ (ไม่ใส่รหัสพนักงาน จะได้ไม่เข้าใจผิดว่าเป็นผู้ถูกรางวัล)
const TicketInsert = memo(function TicketInsert({ m }: { m: TicketShot }) {
  // ตัดทุกอย่างที่อยู่เหนือเส้นช่อง (ตั๋วส่วนที่เข้าไปแล้วมองไม่เห็น) เริ่มตัดตอนตั๋วเล็งช่องเสร็จ
  const slope = Math.tan((m.rot * Math.PI) / 180);
  const at = (x: number) => `${x}px ${m.sy + (x - m.sx) * slope}px`;
  const clip = `polygon(${at(-4000)}, ${at(8000)}, 8000px 9000px, -4000px 9000px)`;
  const box = (m.w * 100) / TICKET_W; // กล่องอ้างอิง cqw ให้ลายตั๋วเหมือนใบในโหล
  return (
    <div
      aria-hidden
      data-cave-cam
      className="pointer-events-none fixed inset-0 z-[44]"
      style={{ "--fan": `${fanMs(m.n)}ms` } as CSSProperties}
    >
      <span
        className="pd-tk-glow"
        style={{ left: m.sx, top: m.sy, width: m.w * 1.5, height: m.w * 0.5, margin: `${-m.w * 0.25}px 0 0 ${-m.w * 0.75}px`, rotate: `${m.rot}deg` }}
      />
      <div className="pd-tk-clip absolute inset-0" style={{ "--clip": clip } as CSSProperties}>
        <div data-tk-fly className="absolute left-0 top-0 h-0 w-0">
          {/* ซ้อนกันตามจำนวนใบ แต่ละใบหมุนรอบจุดเดียวกันใต้ตั๋ว = คลี่เหมือนถือไพ่ */}
          {Array.from({ length: m.n }, (_, i) => (
            <div
              key={i}
              data-tk-card
              className="pd-tk-card absolute"
              style={{
                width: box,
                left: -m.w / 2,
                top: (-m.w * 36) / 56 / 2,
                containerType: "inline-size",
                transformOrigin: `${m.w / 2}px ${m.w * 1.45}px`,
              }}
            >
              <div
                className="pd-ticket relative flex flex-col items-center justify-center font-bold leading-none"
                style={{ width: `${TICKET_W}%`, aspectRatio: "56 / 36", fontSize: "2.5cqw" }}
              >
                <span>LUCKY</span>
                <span>DRAW</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

// ค่าสุ่มคงที่ต่อรหัสตั๋ว (ตั๋วแต่ละใบอยู่ตำแหน่งเดิมทุกครั้งที่วาดใหม่)
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
const r01 = (s: string, k: number) => (hash(`${s}:${k}`) % 1000) / 1000;

// ตำแหน่งตั๋วในโหล (เหมือนหน้า display): แบ่งโหลเป็นช่อง ๆ (ชั้นละ JAR_COLS ใบ) แล้วสุ่มขยับ/หมุนในช่องของตัวเอง
// กองอยู่ก้นโหล ยิ่งตั๋วเยอะชั้นยิ่งชิด แต่กองสูงไม่เกิน JAR_FILL %
// idx = ลำดับตั๋วในกอง, n = จำนวนตั๋วที่วาดอยู่
function ticketStyle(code: string, idx: number, n: number) {
  const rows = Math.max(1, Math.ceil(n / JAR_COLS));
  const row = Math.floor(idx / JAR_COLS);
  const inRow = row === rows - 1 ? n - row * JAR_COLS : JAR_COLS; // ชั้นบนสุดมีตั๋วไม่เต็ม ก็กระจายให้ทั่วชั้น
  const pos = idx - row * JAR_COLS;
  const rowH = rows > 1 ? Math.min(JAR_ROW_MAX, JAR_FILL / (rows - 1)) : JAR_ROW_MAX;
  const colW = (100 - TICKET_W) / inRow;
  return {
    left: Math.min(100 - TICKET_W, Math.max(0, (pos + 0.5) * colW + (r01(code, 1) - 0.5) * colW * 0.9)),
    bottom: Math.max(-2, -1 + row * rowH + (r01(code, 2) - 0.5) * rowH * 1.3),
    rot: -80 + r01(code, 3) * 160,
    delay: r01(code, 4) * 1.6,
    dur: 0.9 + r01(code, 5) * 0.7,
  };
}

/* ---------- เสียงจากไฟล์ของผู้ใช้ (public/sound) ---------- */
const SPIN_SRC = "/sound/spin.mp3"; // เสียงตอนสุ่ม (วนลูปจนเลขหลักสุดท้ายหยุด)
const SMASH_SRC = "/sound/smash.mp3"; // เสียงตอนค้อนกระทบปุ่ม
const CARDPICK_SRC = "/sound/cardpik.mp3"; // เสียงตอนตั๋วลอยออกจากโหล
const CARDDROP_SRC = "/sound/carddrop.mp3"; // เสียงตอนตั๋วถูกหยอดเข้าตู้
const POWER_SRC = "/sound/power.mp3"; // เสียงตอนตู้เรืองแสง + สั่น
const JUMP_SRC = "/sound/jumping.mp3"; // เสียงตอนคนยุคหินกระโดด
const NUMBER_SRC = "/sound/number.mp3"; // เสียงตอนเลขหยุดทีละหลัก
const VICTORY_SRC = "/sound/victory.mp3"; // เสียงตอนสุ่มครบทุกหลักแล้ว (ประกาศผู้ถูกรางวัล)
const AFTERSPIN_SRC = "/sound/afterspin.mp3"; // เสียงเพิ่มเติมตอนผลสุ่มออก (เล่นพร้อมเสียงประกาศผู้ถูกรางวัล)

let spinAudio: HTMLAudioElement | null = null;
function prepareSpin() {
  if (typeof window === "undefined") return;
  if (!spinAudio) {
    spinAudio = new Audio(SPIN_SRC);
    spinAudio.loop = true;
    spinAudio.preload = "auto";
  }
}
function playSpin() {
  prepareSpin();
  if (!spinAudio) return;
  try {
    spinAudio.currentTime = 0;
  } catch {
    /* ยังโหลดไม่เสร็จ เล่นจากต้นอยู่แล้ว */
  }
  void spinAudio.play().catch(() => {});
}
function stopSpin() {
  if (!spinAudio) return;
  spinAudio.pause();
  try {
    spinAudio.currentTime = 0;
  } catch {
    /* ไม่เป็นไร */
  }
}
function playNumber() {
  if (typeof window === "undefined") return;
  const a = new Audio(NUMBER_SRC); // สร้างใหม่ทุกครั้ง เสียงซ้อนกันได้ถ้าเลขหยุดถี่
  void a.play().catch(() => {});
}

let smashAudio: HTMLAudioElement | null = null;
function prepareSmash() {
  if (typeof window === "undefined") return;
  if (!smashAudio) {
    smashAudio = new Audio(SMASH_SRC);
    smashAudio.preload = "auto";
  }
}
function playSmash() {
  prepareSmash();
  if (!smashAudio) return;
  try {
    smashAudio.currentTime = 0;
  } catch {
    /* ยังโหลดไม่เสร็จ เล่นจากต้นอยู่แล้ว */
  }
  void smashAudio.play().catch(() => {});
}

let cardAudio: { pick: HTMLAudioElement; drop: HTMLAudioElement; power: HTMLAudioElement; jump: HTMLAudioElement } | null = null;
function prepareCard() {
  if (typeof window === "undefined" || cardAudio) return;
  cardAudio = { pick: new Audio(CARDPICK_SRC), drop: new Audio(CARDDROP_SRC), power: new Audio(POWER_SRC), jump: new Audio(JUMP_SRC) };
  cardAudio.pick.preload = "auto";
  cardAudio.drop.preload = "auto";
  cardAudio.power.preload = "auto";
  cardAudio.jump.preload = "auto";
}
function playCard(which: "pick" | "drop" | "power" | "jump") {
  prepareCard();
  const a = cardAudio?.[which];
  if (!a) return;
  try {
    a.currentTime = 0;
  } catch {
    /* ยังโหลดไม่เสร็จ เล่นจากต้นอยู่แล้ว */
  }
  void a.play().catch(() => {});
}

let victoryAudio: HTMLAudioElement | null = null;
function prepareVictory() {
  if (typeof window === "undefined") return;
  if (!victoryAudio) {
    victoryAudio = new Audio(VICTORY_SRC);
    victoryAudio.preload = "auto";
  }
}
function playVictory() {
  prepareVictory();
  if (!victoryAudio) return;
  try {
    victoryAudio.currentTime = 0;
  } catch {
    /* ยังโหลดไม่เสร็จ เล่นจากต้นอยู่แล้ว */
  }
  void victoryAudio.play().catch(() => {});
}
function stopVictory() {
  if (!victoryAudio) return;
  victoryAudio.pause();
  try {
    victoryAudio.currentTime = 0;
  } catch {
    /* ไม่เป็นไร */
  }
}

let afterSpinAudio: HTMLAudioElement | null = null;
function prepareAfterSpin() {
  if (typeof window === "undefined") return;
  if (!afterSpinAudio) {
    afterSpinAudio = new Audio(AFTERSPIN_SRC);
    afterSpinAudio.preload = "auto";
  }
}
function playAfterSpin() {
  prepareAfterSpin();
  if (!afterSpinAudio) return;
  try {
    afterSpinAudio.currentTime = 0;
  } catch {
    /* ยังโหลดไม่เสร็จ เล่นจากต้นอยู่แล้ว */
  }
  void afterSpinAudio.play().catch(() => {});
}
function stopAfterSpin() {
  if (!afterSpinAudio) return;
  afterSpinAudio.pause();
  try {
    afterSpinAudio.currentTime = 0;
  } catch {
    /* ไม่เป็นไร */
  }
}

/* ---------- เอฟเฟคเสียงสังเคราะห์ (WebAudio ไม่ต้องใช้ไฟล์เสียง) ---------- */
let audioCtx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      audioCtx = new AC();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {});
  return audioCtx;
}

function tone(freq: number, dur: number, o: { type?: OscillatorType; vol?: number; at?: number; to?: number } = {}) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.2, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(c.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur: number, o: { vol?: number; at?: number; freq?: number; sweepTo?: number } = {}) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + (o.at ?? 0);
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 0.8;
  f.frequency.setValueAtTime(o.freq ?? 2000, t);
  if (o.sweepTo) f.frequency.exponentialRampToValueAtTime(o.sweepTo, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(o.vol ?? 0.2, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f);
  f.connect(g);
  g.connect(c.destination);
  src.start(t);
  src.stop(t + dur + 0.02);
}

const sfx = {
  // ค้อนเหวี่ยง
  swing() {
    noise(0.38, { vol: 0.16, freq: 400, sweepTo: 3200 });
  },
  // คนยุคหิน: เสียงเท้าตึง ๆ ตอนเดิน (ตอนกระโดดใช้ไฟล์เสียง playCard)
  caveman() {
    for (let t = CAVE_STEP_MS / 2; t <= CAVE_WALK_MS; t += CAVE_STEP_MS / 2) {
      tone(110, 0.13, { type: "sine", vol: 0.32, at: t / 1000, to: 45 });
    }
  },
  // ตั๋ว: เสียงแหวกอากาศตอนบิน + คลี่/หุบพัด (ตอนออกจากโหลและตอนหยอดเข้าตู้ใช้ไฟล์เสียง playCard)
  ticket(n: number) {
    noise(0.8, { vol: 0.12, at: TK_RISE_MS / 1000, freq: 500, sweepTo: 2600 });
    if (n < 2) return;
    for (let i = 0; i < n; i++) noise(0.05, { vol: 0.2, at: (TK_FLY_MS + (i * TK_FAN_OPEN_MS) / n) / 1000, freq: 2600 + i * 350 }); // พรึ่บทีละใบ
    noise(0.28, { vol: 0.16, at: (TK_FLY_MS + TK_FAN_MS - TK_FAN_CLOSE_MS) / 1000, freq: 3600, sweepTo: 900 }); // หุบ
  },
  // เสียงตู้มตอนผลออก
  hit() {
    tone(180, 0.38, { type: "sine", vol: 0.55, to: 35 });
    noise(0.28, { vol: 0.5, freq: 1800, sweepTo: 600 });
    tone(950, 0.14, { type: "square", vol: 0.12, to: 200 });
    noise(0.5, { vol: 0.14, at: 0.08, freq: 5200 }); // เสียงเศษกระจาย
  },
  // การ์ดเลื่อนลอยไปรายชื่อ
  whoosh() {
    noise(0.6, { vol: 0.14, freq: 2500, sweepTo: 300 });
  },
  // แถวเด้งเข้ารายชื่อ
  pop() {
    tone(300, 0.18, { type: "sine", vol: 0.3, to: 700 });
    tone(880, 0.14, { type: "triangle", vol: 0.16, at: 0.12 });
  },
};

export default function SpinPage() {
  const [gate, setGate] = useState<Gate>("loading");
  const [note, setNote] = useState("");
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pool, setPool] = useState<PoolTicket[]>([]);
  const [waiting, setWaiting] = useState<Set<string>>(() => new Set()); // ตั๋วใหม่ที่รอคิวหล่น (ยังไม่วาดในโหล)
  const [total, setTotal] = useState(0);
  const [winners, setWinners] = useState<Winner[]>([]); // ผู้ถูกรางวัลล่าสุดไม่เกิน WINNERS_SHOW_MAX คน
  const [winnersTotal, setWinnersTotal] = useState(0); // จำนวนผู้ถูกรางวัลทั้งหมดจริง
  const [toast, setToast] = useState<{ n: number; id: number; out: boolean } | null>(null); // ป้าย "+N ใบใหม่" (out = กำลังจางหาย)
  const [digits, setDigits] = useState<string[]>(Array(EMP_LEN).fill("-"));
  const [stopped, setStopped] = useState<boolean[]>(Array(EMP_LEN).fill(false));
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<Winner | null>(null);
  const [goldFlash, setGoldFlash] = useState(false);
  const [hiddenCodes, setHiddenCodes] = useState<string[]>([]); // แถวผู้ถูกรางวัลที่ซ่อนไว้ รอการ์ดลอยมาถึง
  const [popCodes, setPopCodes] = useState<string[]>([]); // แถวที่เพิ่งโผล่ (เด้งเข้ารายชื่อ)
  const [shake, setShake] = useState(false); // จอสั่นตอนผลออก
  const [winnerClosing, setWinnerClosing] = useState(false); // กำลังเล่นแอนิเมชันเลื่อนการ์ดผู้ถูกรางวัลลง
  const [hammer, setHammer] = useState(false);
  const [caveman, setCaveman] = useState<CaveShot | null>(null); // กำลังเล่นแอนิเมชันคนยุคหิน
  const [ticketFx, setTicketFx] = useState<TicketShot | null>(null); // กำลังเล่นแอนิเมชันตั๋วสอดเข้าตู้
  const [power, setPower] = useState(false); // ตู้รับตั๋วแล้ว กำลังเรืองแสง + สั่น
  const [glow, setGlow] = useState(false); // แสงของตู้ (อยู่นานกว่าการสั่น เพราะค่อย ๆ จาง)
  const [softStart, setSoftStart] = useState(false); // รอบนี้เริ่มด้วยตั๋ว = ปุ่มไม่หัก
  const [quake, setQuake] = useState(false);
  const [zoom, setZoom] = useState(false); // ซูมเข้าหาตัวเลขตอนสุ่ม (ฉากมืดผูกกับค่านี้ด้วย)
  const [zoomT, setZoomT] = useState({ x: 0, y: 0, ox: "50%", oy: "36%" }); // ตำแหน่งเลื่อนตัวเลขเข้ากลางจอ + จุดซูม
  const [batch, setBatch] = useState(1); // สุ่มทีเดียวกี่คน (ตั้งค่าที่ปุ่มเฟืองข้างปุ่มเริ่มสุ่ม)
  const [showSettings, setShowSettings] = useState(false);
  const [batchWin, setBatchWin] = useState<Winner[]>([]); // ผู้ถูกรางวัลรอบล่าสุด (หลายคนถ้าตั้งค่าไว้)
  const [heat, setHeat] = useState(0); // ระดับความแรงของเครื่องตอนสุ่ม 0–7 (ยิ่งหลักหลัง ยิ่งสั่นแรง + ไฟรั่วเยอะ)
  const [kick, setKick] = useState(0); // นับครั้งที่เครื่องสะดุ้ง (สลับ class เพื่อเริ่มแอนิเมชันใหม่ทุกครั้ง)
  const [zapOn, setZapOn] = useState(false); // ไฟรั่วโชว์แวบเดียวตามจังหวะสั่น
  const zapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fxRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null); // แคนวาสเดียว วาดทั้งพลุและกระดาษทอง
  const winRef = useRef<HTMLDivElement>(null); // หน้าต่างตัวเลข
  const btnRef = useRef<HTMLDivElement>(null); // กล่องปุ่มเริ่มสุ่ม (เป้าของคนยุคหิน)
  const jarRef = useRef<HTMLDivElement>(null); // โหลตั๋ว (จุดที่ตั๋วลอยออกมา)
  const slotLRef = useRef<HTMLSpanElement>(null); // ปลายซ้าย/ขวาของช่องสอดตั๋ว (วัดตำแหน่ง + มุมเอียงของตู้)
  const slotRRef = useRef<HTMLSpanElement>(null);
  const camHomeRef = useRef<{ x: number; y: number } | null>(null); // กลางช่องตัวเลขก่อนกล้องคนยุคหิน/ตั๋วซูม (null = กล้องอยู่มุมปกติ)
  const rowRef = useRef<HTMLDivElement>(null); // กล่องตู้ทั้งตัว (ใช้คำนวณซูม)
  const fwRaf = useRef(0);
  const winnerCardRef = useRef<HTMLElement>(null); // การ์ดทองลอยประกาศผู้ถูกรางวัล
  const winnerListRef = useRef<HTMLElement>(null); // กล่องรายชื่อผู้ถูกรางวัล (จุดที่การ์ดลอยเข้าไป)
  const fwActive = useRef(false); // true = ยิงพลุ/โปรยกระดาษต่อเรื่อย ๆ จนกว่าจะปิดการ์ดผู้ถูกรางวัล

  // รีเฟรชสด: ไม่เขียนทับตอนกำลังสุ่ม และทิ้งผลที่ขอไว้ก่อนเริ่ม/จบการสุ่ม (กันตั๋วที่ถูกตัดแล้วกลับมาในโหล)
  const spinningRef = useRef(false);
  const seqRef = useRef(0);
  // ตั๋วที่อยู่ในโหลตอนเปิดหน้า: หล่นตามจังหวะสุ่ม / ตั๋วที่เพิ่งเข้ามาทีหลังหล่นเป็นชุด ๆ + เรืองแสง (เหมือนหน้า display)
  const initialRef = useRef<Set<string> | null>(null);
  const knownRef = useRef<Set<string>>(new Set()); // ตั๋วที่เคยเห็นแล้ว (ใช้หาตั๋วใหม่)
  const dropRef = useRef<Set<string>>(new Set()); // ตั๋วใหม่ที่กำลังเล่นแอนิเมชันหล่น (เล่นจบแล้วถูกลบออก)
  const delayRef = useRef<Map<string, number>>(new Map()); // หน่วงตั๋วใหม่แต่ละใบในชุด (วินาที)
  const queueRef = useRef<string[]>([]); // รหัสตั๋วใหม่ที่รอหล่น
  const queueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settledRef = useRef<Set<string>>(new Set()); // ตั๋วที่แอนิเมชันจบแล้ว: ถอดแอนิเมชันออกให้เหลือตั๋วนิ่ง ๆ (ประหยัดทรัพยากร)
  const toastN = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null); // เริ่มจางหาย
  const toastEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null); // ลบป้ายออกหลังจางจบ

  // ป้าย "+N ใบใหม่": ตั๋วเข้ามาต่อเนื่องระหว่างที่ป้ายยังอยู่จะนับรวม / ครบเวลาแล้วจางหายนุ่ม ๆ
  const showToast = useCallback((n: number) => {
    toastN.current = (toastTimer.current ? toastN.current : 0) + n;
    setToast({ n: toastN.current, id: Date.now(), out: false });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (toastEndTimer.current) clearTimeout(toastEndTimer.current);
    toastEndTimer.current = null;
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      toastN.current = 0;
      setToast((t) => (t ? { ...t, out: true } : t));
      toastEndTimer.current = setTimeout(() => {
        toastEndTimer.current = null;
        setToast(null);
      }, TOAST_FADE_MS);
    }, TOAST_MS);
  }, []);

  // ปล่อยตั๋วใหม่ลงโหลทีละชุด FALL_BATCH ใบ เว้น FALL_BATCH_MS และหน่วงทีละใบ FALL_STAGGER (เหมือนหน้า display)
  const startQueue = useCallback(() => {
    if (queueTimer.current) return;
    const run = () => {
      const batchCodes = queueRef.current.splice(0, FALL_BATCH);
      if (batchCodes.length === 0) {
        queueTimer.current = null;
        return;
      }
      batchCodes.forEach((code, i) => {
        dropRef.current.add(code);
        delayRef.current.set(code, i * FALL_STAGGER);
      });
      setWaiting((prev) => {
        const next = new Set(prev);
        batchCodes.forEach((c) => next.delete(c));
        return next;
      });
      queueTimer.current = setTimeout(run, FALL_BATCH_MS);
    };
    run();
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/spin", { cache: "no-store" });
      // ยังไม่กรอกรหัส admin (หรือหมดอายุ 12 ชั่วโมง) → หน้ากรอกรหัส
      if (res.status === 401 || res.status === 403) return setGate("locked");
      if (!res.ok) return setNote("โหลดข้อมูลไม่ได้ ลองใหม่อีกครั้ง");
      const data = (await res.json()) as SpinData;
      setGate("ok");
      setNote("");
      if (initialRef.current === null) {
        initialRef.current = new Set(data.pool.map((p) => p.code));
        knownRef.current = new Set(data.pool.map((p) => p.code));
      }
      setPool(data.pool);
      setTotal(data.total);
      setWinners(data.winners);
      setWinnersTotal(Number(data.winnersTotal ?? data.winners.length));
    } catch {
      setNote("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
    }
  }, []);

  const refresh = useCallback(async () => {
    if (spinningRef.current) return;
    const seq = seqRef.current;
    try {
      const res = await fetch("/api/spin", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        if (!spinningRef.current) setGate("locked"); // cookie หมดอายุระหว่างเปิดหน้า
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as SpinData;
      if (spinningRef.current || seq !== seqRef.current) return;

      // ตั๋วที่ไม่มีใน pool แล้ว (ถูกรางวัล/ถูกลบ) ออกจากคิวรอหล่น
      const alive = new Set(data.pool.map((p) => p.code));
      queueRef.current = queueRef.current.filter((c) => alive.has(c));

      // ตั๋วที่ไม่เคยเห็นมาก่อน = ตั๋วใหม่ (admin เพิ่งอนุมัติ) → โชว์ป้าย +N + เข้าคิวหล่นลงโหลเป็นชุด ๆ
      // ตั๋วเกินที่ API ส่งมา: ใบที่ไม่รู้จักและอยู่ก่อนใบที่รู้จักใบแรก คือใบเก่าที่เลื่อนเข้ามาแทน ไม่นับเป็นใบใหม่
      const firstKnown =
        data.total > data.pool.length ? data.pool.findIndex((p) => knownRef.current.has(p.code)) : 0;
      const fresh = data.pool.slice(Math.max(0, firstKnown)).filter((p) => !knownRef.current.has(p.code));
      data.pool.forEach((p) => knownRef.current.add(p.code));
      const queued: string[] = [];
      if (fresh.length > 0) {
        // คิวเฉพาะ SHOW_MAX ใบล่าสุด (ใบที่เหลือเก่ากว่าที่โหลวาดอยู่แล้ว แสดงเลยไม่เล่นแอนิเมชัน)
        fresh.slice(-SHOW_MAX).forEach((p) => queued.push(p.code));
        queueRef.current.push(...queued);
      }
      setWaiting((prev) => {
        // ไม่มีอะไรเปลี่ยน = คืนค่าเดิม (ไม่ให้วาดใหม่)
        if (queued.length === 0 && [...prev].every((c) => alive.has(c))) return prev;
        const next = new Set<string>();
        prev.forEach((c) => {
          if (alive.has(c)) next.add(c);
        });
        queued.forEach((c) => next.add(c));
        return next;
      });
      // ข้อมูลเหมือนเดิม = ไม่ setState (poll ทุก 3 วินาทีจะไม่ทำให้หน้าวาดใหม่โดยไม่จำเป็น)
      setPool((prev) => (samePool(prev, data.pool) ? prev : data.pool));
      setTotal(data.total);
      setWinners((prev) => (sameWinners(prev, data.winners) ? prev : data.winners));
      setWinnersTotal(Number(data.winnersTotal ?? data.winners.length));
      if (fresh.length > 0) {
        startQueue();
        showToast(fresh.length);
      }
    } catch {
      /* เน็ตหลุดชั่วคราว รอบถัดไปลองใหม่เอง */
    }
  }, [showToast, startQueue]);

  useEffect(() => {
    load();
  }, [load]);

  // โหลสด: ดึงทุก POLL_MS วินาที
  useEffect(() => {
    if (gate !== "ok") return;
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [gate, refresh]);

  // โหลดไฟล์เสียงไว้ล่วงหน้า จะได้เล่นทันทีตอนกดสุ่ม
  useEffect(() => {
    prepareSmash();
    prepareSpin();
    prepareVictory();
    prepareAfterSpin();
    prepareCard();
    const n = new Audio(NUMBER_SRC);
    n.preload = "auto";
  }, []);

  // ล้าง timer / animation ตอนออกจากหน้า
  useEffect(() => {
    const timers = timersRef;
    const fx = fxRef;
    return () => {
      timers.current.forEach(clearTimeout);
      fx.current.forEach(clearTimeout);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (toastEndTimer.current) clearTimeout(toastEndTimer.current);
      if (queueTimer.current) clearTimeout(queueTimer.current);
      queueTimer.current = null;
      stopSpin();
      stopVictory();
      stopAfterSpin();
      fwActive.current = false;
      cancelAnimationFrame(fwRaf.current);
    };
  }, []);

  // กด F สลับโหมดเต็มหน้าจอ (เหมือน F11)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyF") return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      else void document.documentElement.requestFullscreen().catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ไม่ขยับเมาส์ CURSOR_HIDE_MS แล้วซ่อนเมาส์ (ขยับเมื่อไหร่โผล่กลับมา)
  useEffect(() => {
    const cls = "pd-nocursor";
    let t: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      document.body.classList.remove(cls);
      if (t) clearTimeout(t);
      t = setTimeout(() => document.body.classList.add(cls), CURSOR_HIDE_MS);
    };
    arm();
    window.addEventListener("mousemove", arm);
    window.addEventListener("mousedown", arm);
    return () => {
      window.removeEventListener("mousemove", arm);
      window.removeEventListener("mousedown", arm);
      if (t) clearTimeout(t);
      document.body.classList.remove(cls);
    };
  }, []);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    if (!pw || pwBusy) return;
    setPwBusy(true);
    setPwErr("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwErr(data.error ?? "เข้าสู่ระบบไม่สำเร็จ");
      } else {
        setPw("");
        await load();
      }
    } catch {
      setPwErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    }
    setPwBusy(false);
  }

  /* ---------- ฉลองผลออก: ระเบิด + พลุ + กระดาษทอง (แคนวาสเดียว, เฟรมเรตลื่นด้วย dt, จำกัดจำนวนอนุภาค) ---------- */
  // ระเบิดตูมแรกกลางจอ + ปืนกระดาษมุมล่าง แล้วยิงพลุ/โปรยกระดาษเบา ๆ ต่อจนกว่าจะปิดการ์ดผู้ถูกรางวัล (fwActive = false)
  const celebrate = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    cancelAnimationFrame(fwRaf.current);
    fwActive.current = true;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = window.innerWidth;
    const H = window.innerHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);

    type Spark = { x: number; y: number; vx: number; vy: number; life: number; decay: number; color: string; w: number };
    type Paper = { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; vr: number; ph: number; color: string };
    const SPARK_MAX = 420;
    const PAPER_MAX = 170;
    const sparks: Spark[] = [];
    const papers: Paper[] = [];
    const sparkColors = ["#ffd54a", "#ff4d4d", "#4dd2ff", "#7dff6b", "#ff7ad9", "#ffffff", "#ffb300"];
    const paperColors = ["#ffd54a", "#ffc83d", "#ffe27a", "#fff3b0", "#e0a010", "#b8860b", "#fff6c9"];

    // วงระเบิด: n ประกายพุ่งออกรอบทิศ (power = ความแรง px/เฟรม) / ไม่ระบุสี = สุ่มสีทีละประกาย
    const burst = (cx: number, cy: number, n: number, power: number, color?: string) => {
      const count = Math.min(n, SPARK_MAX - sparks.length);
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = power * (0.35 + Math.random() * 0.65);
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 1,
          decay: 0.011 + Math.random() * 0.012,
          color: color ?? sparkColors[Math.floor(Math.random() * sparkColors.length)],
          w: 1.6 + Math.random() * 1.4,
        });
      }
    };
    const paper = (x: number, y: number, vx: number, vy: number) => {
      if (papers.length >= PAPER_MAX) return;
      papers.push({
        x,
        y,
        vx,
        vy,
        w: 6 + Math.random() * 7,
        h: 10 + Math.random() * 9,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.35,
        ph: Math.random() * Math.PI * 2,
        color: paperColors[Math.floor(Math.random() * paperColors.length)],
      });
    };

    // จังหวะระเบิดช่วงแรก (ms นับจากเริ่ม)
    const timeline: { at: number; fn: () => void }[] = [
      {
        at: 0,
        fn: () => {
          burst(W * 0.5, H * 0.52, 170, 14);
          burst(W * 0.5, H * 0.52, 90, 8, "#ffd54a");
          for (let i = 0; i < 55; i++) {
            paper(W * 0.02, H * 0.95, 6 + Math.random() * 9, -(12 + Math.random() * 12));
            paper(W * 0.98, H * 0.95, -(6 + Math.random() * 9), -(12 + Math.random() * 12));
          }
          for (let i = 0; i < 40; i++) paper(W * 0.5, H * 0.45, (Math.random() - 0.5) * 16, -(5 + Math.random() * 11));
        },
      },
      {
        at: 160,
        fn: () => {
          burst(W * 0.22, H * 0.32, 70, 8);
          burst(W * 0.78, H * 0.3, 70, 8);
        },
      },
      { at: 340, fn: () => burst(W * 0.5, H * 0.2, 80, 9) },
    ];

    let start = -1;
    let last = 0;
    let ti = 0;
    let nextShow = 800;
    let nextRain = 0;

    const frame = (t: number) => {
      if (start < 0) {
        start = t;
        last = t;
      }
      const el = t - start;
      const f = Math.min(3, Math.max(0.3, (t - last) / 16.667)); // ชดเชยเฟรมตก ให้ความเร็วเท่ากันทุกเครื่อง
      last = t;

      while (ti < timeline.length && el >= timeline[ti].at) timeline[ti++].fn();
      if (fwActive.current) {
        if (el >= nextShow) {
          burst(
            W * (0.15 + Math.random() * 0.7),
            H * (0.12 + Math.random() * 0.38),
            45 + Math.floor(Math.random() * 25),
            7,
            sparkColors[Math.floor(Math.random() * sparkColors.length)],
          );
          nextShow = el + 420 + Math.random() * 420;
        }
        if (el >= nextRain) {
          for (let k = 0; k < 2; k++) paper(Math.random() * W, -20, (Math.random() - 0.5) * 2, 1 + Math.random() * 2);
          nextRain = el + 90;
        }
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);

      // ประกายพร้อมหางสั้น (เส้น) เรืองแสงแบบ additive
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      const drag = Math.pow(0.97, f);
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life -= s.decay * f;
        if (s.life <= 0) {
          sparks[i] = sparks[sparks.length - 1];
          sparks.pop();
          continue;
        }
        s.vx *= drag;
        s.vy = s.vy * drag + 0.09 * f;
        s.x += s.vx * f;
        s.y += s.vy * f;
        ctx.globalAlpha = Math.min(1, s.life * 1.4);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.w;
        ctx.beginPath();
        ctx.moveTo(s.x - s.vx * 1.6, s.y - s.vy * 1.6);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      // กระดาษทองพลิกวูบวาบ
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      const pdrag = Math.pow(0.992, f);
      for (let i = papers.length - 1; i >= 0; i--) {
        const c = papers[i];
        c.vx *= pdrag;
        c.vy = Math.min(c.vy + 0.22 * f, 5);
        c.x += (c.vx + Math.sin(c.ph) * 0.6) * f;
        c.y += c.vy * f;
        c.rot += c.vr * f;
        c.ph += 0.08 * f;
        if (c.y > H + 30) {
          papers[i] = papers[papers.length - 1];
          papers.pop();
          continue;
        }
        const flip = Math.cos(c.ph * 1.3);
        const cs = Math.cos(c.rot);
        const sn = Math.sin(c.rot);
        ctx.setTransform(cs * dpr, sn * dpr, -sn * flip * dpr, cs * flip * dpr, c.x * dpr, c.y * dpr);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      }

      if (fwActive.current || sparks.length > 0 || papers.length > 0 || ti < timeline.length) {
        fwRaf.current = requestAnimationFrame(frame);
      } else {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
      }
    };
    fwRaf.current = requestAnimationFrame(frame);
  }, []);

  // ล้างพลุ/กระดาษทองทันที: หยุดแอนิเมชัน + รีเซ็ต transform ก่อนเคลียร์
  // (เฟรมสุดท้ายค้างทรานส์ฟอร์มของกระดาษทองไว้ ถ้าเคลียร์โดยไม่รีเซ็ต เศษกระดาษจะค้างบนจอ)
  function clearFx() {
    fwActive.current = false;
    cancelAnimationFrame(fwRaf.current);
    const cv = canvasRef.current;
    const ctx = cv?.getContext("2d");
    if (cv && ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, cv.width, cv.height);
    }
  }

  /* ---------- สุ่ม ---------- */
  // เครื่องสะดุ้งแวบเดียว + ไฟรั่ว (level ยิ่งสูงยิ่งแรง)
  function kickMachine(level: number) {
    setHeat(level);
    setKick((n) => n + 1);
    setZapOn(true);
    if (zapTimer.current) clearTimeout(zapTimer.current);
    zapTimer.current = setTimeout(() => setZapOn(false), 750);
  }

  function finish(ws: Winner[], remaining: number) {
    const w = ws[0];
    spinningRef.current = false;
    seqRef.current += 1;
    stopSpin(); // เลขหลักสุดท้ายหยุดแล้ว หยุดเสียงสุ่ม
    setSpinning(false);
    // ผลออกแล้ว: ค่อย ๆ ซูมกลับเป็นปกติอย่างช้า ๆ นุ่มนวล (ความเร็วกำหนดที่ ZOOM_OUT_MS)
    timersRef.current.push(setTimeout(() => setZoom(false), ZOOM_OUT_DELAY_MS));
    setWinner(w);
    setBatchWin(ws);
    setHiddenCodes(ws.map((x) => x.code)); // ซ่อนแถวไว้ก่อน จนกว่าการ์ดจะลอยมาถึงรายชื่อ
    setPopCodes([]);
    setPool((p) => p.filter((t) => !ws.some((x) => x.code === t.code))); // ตัดตั๋วที่ถูกออกจากโหล
    setTotal(remaining);
    setWinners((prev) => [...[...ws].reverse(), ...prev].slice(0, WINNERS_SHOW_MAX)); // รายชื่อเรียงใหม่สุดก่อน (คนที่สุ่มได้ทีหลังอยู่บน) เก็บแค่ล่าสุด WINNERS_SHOW_MAX คน
    setWinnersTotal((n) => n + ws.length);
    setWinnerClosing(false);
    celebrate(); // ระเบิด + พลุ + กระดาษทอง ค้างอยู่จนกว่าจะกดปิดการ์ด (closeWinner)
    playVictory(); // เสียงประกาศผู้ถูกรางวัล (victory.mp3)
    playAfterSpin(); // เสียงเพิ่มเติมตอนผลสุ่มออก (afterspin.mp3)
    sfx.hit(); // เสียงตู้มตอนผลออก
    setShake(true); // ผลออกปุ๊บ จอสั่น
    timersRef.current.push(setTimeout(() => setShake(false), 1000));
    setGoldFlash(true);
  }

  // ปิดการ์ดผู้ถูกรางวัล: หยุดยิงพลุ แล้วการ์ดลอยเข้าไปที่รายชื่อผู้ถูกรางวัล (เด้งเล็กน้อย) พร้อมจางหน้าจอทอง
  function closeWinner() {
    if (winnerClosing || !winner) return;
    fwActive.current = false;
    sfx.whoosh();
    const codes = batchWin.length > 0 ? batchWin.map((x) => x.code) : [winner.code];
    const card = winnerCardRef.current;
    const list = winnerListRef.current;
    if (card && list) {
      // วัดตำแหน่งการ์ดกับกล่องรายชื่อ แล้วส่งระยะ/ขนาดปลายทางให้แอนิเมชัน pdCardFly ผ่านตัวแปร CSS
      const c = card.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      const tx = l.left + l.width / 2;
      const ty = l.top + Math.min(70, l.height / 2);
      const fs = Math.min(0.5, Math.max(0.15, (l.width * 0.7) / c.width));
      card.style.setProperty("--fx", `${tx - (c.left + c.width / 2)}px`);
      card.style.setProperty("--fy", `${ty - (c.top + c.height / 2)}px`);
      card.style.setProperty("--fs", String(fs));
    }
    setWinnerClosing(true);
    timersRef.current.push(
      // การ์ดลอยมาถึง: แถวของผู้ถูกรางวัลเด้งขึ้นในรายชื่อ
      setTimeout(() => {
        setHiddenCodes([]);
        setPopCodes(codes);
        sfx.pop();
      }, 640),
      setTimeout(() => {
        setWinner(null);
        setGoldFlash(false);
        setWinnerClosing(false);
      }, 950),
    );
  }

  // วัดตำแหน่งตัวเลขก่อนซูม แล้วคืนระยะเลื่อนให้ตัวเลขมาอยู่กลางจอ
  function aimZoom() {
    const wEl = winRef.current;
    const rEl = rowRef.current;
    if (!wEl || !rEl) return null;
    const a = wEl.getBoundingClientRect();
    const b = rEl.getBoundingClientRect();
    const cx = a.left + a.width / 2;
    const cy = a.top + a.height / 2;
    const home = camHomeRef.current ?? { x: cx, y: cy }; // กล้องคนยุคหินยังซูมอยู่ = ใช้ตำแหน่งที่วัดไว้ก่อนซูม
    return {
      x: window.innerWidth / 2 - home.x,
      y: window.innerHeight * ZOOM_CENTER_Y - home.y,
      // เป็น px ไม่ใช่ % เพราะตู้เตี้ยลงตอนเริ่มสุ่ม จุดซูมจะได้ไม่เลื่อน
      ox: `${((cx - b.left) / b.width) * rEl.offsetWidth}px`,
      oy: `${((cy - b.top) / b.height) * rEl.offsetHeight}px`,
    };
  }

  // aimed = ซูมเข้ามุมสุ่มไว้ก่อนแล้ว (รอบตั๋ว) ไม่ต้องวัดใหม่
  async function spin(aimed = false) {
    if (spinning || total === 0) return;
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    clearFx(); // กดสุ่มซ้ำเร็ว ๆ: พลุ/กระดาษทองรอบก่อนต้องหายหมด
    stopVictory(); // กันเสียงชนะรอบก่อนค้างอยู่
    stopAfterSpin(); // กันเสียง afterspin รอบก่อนค้างอยู่
    setWinnerClosing(false);
    setHiddenCodes([]);
    setPopCodes([]);
    setShake(false);
    setShowSettings(false);

    setNote("");
    setWinner(null);
    setBatchWin([]);
    setGoldFlash(false);
    spinningRef.current = true;
    seqRef.current += 1;
    setSpinning(true);
    playSpin(); // เสียงสุ่ม (spin.mp3) วนลูป
    if (!aimed) {
      const aim = aimZoom();
      if (aim) setZoomT(aim);
    }
    setZoom(true);
    setHeat(0);
    setKick(0);
    setZapOn(false);
    setStopped(Array(EMP_LEN).fill(false));

    // เซิร์ฟเวอร์เลือกผู้ถูกรางวัลและตัดตั๋วออกจากโหลก่อน ฝั่งหน้าเว็บแค่เล่นแอนิเมชันให้ตรงผล
    const t0 = Date.now();
    const want = Math.max(1, Math.min(batch, MAX_BATCH, total)); // จำนวนที่ตั้งค่าไว้ (ไม่เกินตั๋วที่เหลือในโหล)
    const res = await fetch("/api/spin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count: want }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};

    if (!res || !res.ok) {
      spinningRef.current = false;
      seqRef.current += 1;
      stopSpin();
      setSpinning(false);
      setZoom(false);
      setHeat(0);
      setDigits(Array(EMP_LEN).fill("-"));
      setNote(data.error ?? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
      if (res?.status === 401 || res?.status === 403) setGate("locked");
      if (res?.status === 404) load();
      return;
    }

    // เซิร์ฟเวอร์ส่ง winners (หลายคน) มา / เผื่อเวอร์ชันเก่าส่ง winner คนเดียว
    const list: Winner[] = Array.isArray(data.winners) && data.winners.length > 0 ? data.winners : [data.winner as Winner];
    const w = list[0];
    preloadAvatars(list);
    // รหัสต่ำกว่า EMP_LEN หลัก: เติม x ด้านหน้า (เลขชิดขวา) เช่น 12345 → xx12345
    const shownCode = String(w.empCode ?? "")
      .slice(-EMP_LEN)
      .padStart(EMP_LEN, "x");
    const remaining = Number(data.remaining ?? 0);
    // ให้ตัวเลขสปินครบ FIRST_STOP_MS (นับจากกดเริ่ม) ก่อนเริ่มหยุดหลักแรก
    const wait = Math.max(0, FIRST_STOP_MS - (Date.now() - t0));

    // สุ่มหลายคน: เครื่องทำงานรวดเดียวแรงขึ้นเรื่อย ๆ แล้ว "ตู้ม" ทุกหลักหยุดพร้อมกัน โชว์ทุกรายชื่อทีเดียว
    if (list.length > 1) {
      const left = Math.max(0, BATCH_SPIN_MS - (Date.now() - t0));
      // ใกล้ออกผล: เครื่องโยกแรงขึ้นเป็นช่วง ๆ + ไฟรั่ว
      [0.55, 0.7, 0.82, 0.92].forEach((f, k) => {
        timersRef.current.push(
          setTimeout(() => {
            kickMachine(k + 2);
          }, left * f),
        );
      });
      timersRef.current.push(
        setTimeout(() => {
          playNumber();
          kickMachine(EMP_LEN); // สั่นแวบเดียวตอนตู้ม
          setDigits(Array(EMP_LEN).fill("x")); // หลายคน: ไม่โชว์รหัสคนใดคนหนึ่ง
          setStopped(Array(EMP_LEN).fill(true));
          finish(list, remaining);
        }, left),
      );
      return;
    }

    // หยุดทีละหลักจากซ้ายไปขวา
    for (let i = 0; i < EMP_LEN; i++) {
      timersRef.current.push(
        setTimeout(
          () => {
            playNumber(); // เสียงเลขหยุด (number.mp3) ทุกหลัก
            kickMachine(i + 1); // หลักที่หยุดยิ่งหลังยิ่งสั่นแรงขึ้น (สั่นแวบเดียว) + ไฟรั่ว
            setDigits((prev) => {
              const n = [...prev];
              n[i] = shownCode[i] ?? "x"; // ช่องที่ไม่มีเลข (รหัสสั้นกว่า 7 หลัก) = x
              return n;
            });
            setStopped((prev) => {
              const n = [...prev];
              n[i] = true;
              return n;
            });
            if (i === EMP_LEN - 1) finish([w], remaining);
          },
          wait + i * STEP_MS,
        ),
      );
    }
  }

  // กล้องซูมติดตามคนยุคหิน
  useLayoutEffect(() => {
    if (!caveman) return;
    const anims = playCamera(caveCamera(caveman), CAVE_END_MS);
    return () => anims.forEach((a) => a.cancel());
  }, [caveman]);

  // ตั๋วลอย + กล้องซูมติดตามตั๋ว
  useLayoutEffect(() => {
    if (!ticketFx) return;
    const { cam, fly, fan } = ticketFrames(ticketFx);
    const duration = TK_END_MS + fanMs(ticketFx.n);
    const anims = playCamera(cam, duration);
    const el = document.querySelector<HTMLElement>("[data-tk-fly]");
    if (el) anims.push(el.animate(fly, { duration, fill: "both" }));
    document.querySelectorAll<HTMLElement>("[data-tk-card]").forEach((card, i) => {
      if (fan[i]) anims.push(card.animate(fan[i], { duration, fill: "both" }));
    });
    return () => anims.forEach((a) => a.cancel());
  }, [ticketFx]);

  // กดเริ่มสุ่ม: สุ่มว่าจะเป็นค้อนทุบ คนยุคหินตีปุ่ม หรือตั๋วสอดเข้าตู้ (START_FX) → ค้อน/คนยุคหิน: จอสั่น + ปุ่มหักเป็น 2 ท่อน → เริ่มสุ่ม (ปุ่มกลับเป็นปกติเมื่อสุ่มเสร็จ)
  function pressSpin() {
    if (spinning || hammer || caveman || ticketFx || total === 0) return;
    fxRef.current.forEach(clearTimeout);
    clearFx(); // กดปุ๊บ พลุ/กระดาษทองรอบก่อนหายทันที (ไม่รอค้อนทุบเสร็จ)
    stopVictory();
    stopAfterSpin();
    prepareSpin(); // เตรียมไฟล์เสียงตอนผู้ใช้กด (ผ่านนโยบาย autoplay ของเบราว์เซอร์)
    prepareVictory();
    prepareAfterSpin();
    ac(); // สร้าง/ปลุก AudioContext ตอนผู้ใช้กด
    // มีการ์ดผู้ถูกรางวัลบังปุ่มอยู่ หรือผู้ใช้ตั้งค่าลดการเคลื่อนไหว = ใช้ค้อน
    const btn = btnRef.current;
    const calm = !!winner || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fx = calm ? "hammer" : pickStartFx();
    const wr = winRef.current?.getBoundingClientRect();
    const home = wr ? { x: wr.left + wr.width / 2, y: wr.top + wr.height / 2 } : null;
    const jar = jarRef.current;
    const slotL = slotLRef.current;
    const slotR = slotRRef.current;
    setSoftStart(false);
    setPower(false);
    setGlow(false);
    if (fx === "ticket" && jar && slotL && slotR && window.innerWidth >= TK_MIN_VW) {
      camHomeRef.current = home;
      setShowSettings(false);
      setSoftStart(true);
      const aim = aimZoom(); // วัดตอนกล้องยังไม่ขยับ
      const n = Math.max(1, Math.min(batch, total, TK_FAN_MAX)); // คลี่ตั๋วเท่าจำนวนคนที่จะสุ่มรอบนี้
      setTicketFx(aimTicket(jar.getBoundingClientRect(), slotL.getBoundingClientRect(), slotR.getBoundingClientRect(), n));
      sfx.ticket(n);
      fxRef.current = [
        setTimeout(() => playCard("pick"), 150), // ตั๋วลอยออกจากโหล (cardpik.mp3)
        setTimeout(() => playCard("drop"), TK_ALIGN_MS + fanMs(n)), // ตั๋วเริ่มสอดเข้าช่อง (carddrop.mp3)
        setTimeout(() => {
          setPower(true);
          setGlow(true);
          playCard("power"); // power.mp3
        }, TK_POWER_AT_MS + fanMs(n)),
        setTimeout(() => {
          if (!aim) return;
          setZoomT(aim);
          setZoom(true);
        }, TK_CAM_BACK_MS + fanMs(n)),
        setTimeout(() => {
          setPower(false);
          spin(!!aim);
        }, TK_START_MS + fanMs(n)),
        setTimeout(() => setGlow(false), TK_START_MS + TK_FADE_MS + fanMs(n)),
        setTimeout(() => {
          setTicketFx(null);
          camHomeRef.current = null;
        }, TK_END_MS + fanMs(n)),
      ];
      return;
    }
    if (btn && fx === "caveman") {
      camHomeRef.current = home;
      setShowSettings(false);
      setCaveman(aimCaveman(btn.getBoundingClientRect()));
      sfx.caveman();
      fxRef.current = [
        setTimeout(() => playCard("jump"), CAVE_JUMP_MS), // กระโดด (jumping.mp3)
        setTimeout(() => sfx.swing(), CAVE_HIT_MS - 200), // เสียงแหวกอากาศ
        setTimeout(() => {
          playSmash();
          setQuake(true);
          spin();
        }, CAVE_HIT_MS),
        setTimeout(() => setQuake(false), CAVE_HIT_MS + 860),
        setTimeout(() => {
          setCaveman(null);
          camHomeRef.current = null;
        }, CAVE_END_MS),
      ];
      return;
    }
    sfx.swing(); // เสียงค้อนเหวี่ยง
    setHammer(true);
    fxRef.current = [
      setTimeout(() => {
        playSmash(); // เสียงค้อนกระทบปุ่ม (smash.mp3)
        setQuake(true);
        spin();
      }, HIT_MS),
      setTimeout(() => setQuake(false), HIT_MS + 860),
      setTimeout(() => setHammer(false), 1100),
    ];
  }

  // กด Space หรือ Enter: ยังไม่มีผู้ถูกรางวัล = เริ่มสุ่ม / ผลออกแล้ว = ปิดการ์ดผู้ถูกรางวัล (พิธีกรไม่ต้องแตะเมาส์)
  // (ไม่ใส่ deps เพื่อให้ได้ state ล่าสุดทุกครั้งที่เรนเดอร์)
  useEffect(() => {
    const isTyping = (el: HTMLElement | null) =>
      !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape" && showSettings) {
        setShowSettings(false);
        return;
      }
      // N = เปิดหน้าตั้งค่าจำนวนคน / กดอีกครั้ง = บันทึกและปิด (ใช้ e.code จึงกดได้ทั้งแป้นไทยและอังกฤษ)
      if (e.code === "KeyN") {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || gate !== "ok") return;
        if (isTyping(e.target as HTMLElement | null)) return;
        e.preventDefault();
        if (showSettings) setShowSettings(false);
        else if (!spinning && !hammer && !caveman && !ticketFx && !winner) setShowSettings(true);
        return;
      }
      // ลูกศรขึ้น/ลง ตอนเปิดหน้าตั้งค่า = เพิ่ม/ลดจำนวนคน (กดค้างได้)
      if (showSettings && (e.code === "ArrowUp" || e.code === "ArrowDown")) {
        e.preventDefault(); // กันหน้าเลื่อน
        const step = e.code === "ArrowUp" ? 1 : -1;
        const max = Math.max(1, Math.min(MAX_BATCH, total));
        setBatch((n) => Math.max(1, Math.min(max, Math.min(n, max) + step)));
        return;
      }
      const isSpace = e.code === "Space";
      const isEnter = e.code === "Enter" || e.code === "NumpadEnter";
      if (!isSpace && !isEnter) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTyping(e.target as HTMLElement | null)) return;
      if (isEnter && gate !== "ok") return; // หน้ากรอกรหัส: ปล่อยให้ Enter กดปุ่มส่งฟอร์มตามปกติ
      e.preventDefault(); // กันหน้าเลื่อน / กันปุ่มที่โฟกัสอยู่ถูกกดซ้ำ
      if (e.repeat || gate !== "ok") return;
      if (showSettings) {
        setShowSettings(false); // กด Space/Enter ตอนเปิดหน้าตั้งค่า = ปิดหน้าตั้งค่า (ไม่เริ่มสุ่ม)
        return;
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (winner && !spinning) {
        if (!winnerClosing) closeWinner();
      } else if (!winner && !spinning) {
        pressSpin();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" || isTyping(e.target as HTMLElement | null)) return;
      e.preventDefault(); // Firefox กดปุ่มด้วย Space ตอนปล่อยปุ่ม
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  // แสดงตั๋วล่าสุด SHOW_MAX ใบ (ไม่รวมตั๋วใหม่ที่ยังรอคิวหล่น / ตั๋วที่เพิ่งเข้าโหลอยู่ท้ายรายการ จึงเห็นตอนหล่นลงมา)
  const shown = useMemo(() => pool.filter((t) => !waiting.has(t.code)).slice(-SHOW_MAX), [pool, waiting]);

  const shell = `min-h-screen overflow-x-clip bg-[#141414] text-white [color-scheme:dark] ${appFont.className}`;

  if (gate === "locked") {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">Lucky Draw</h1>
          <p className="mt-3 text-sm text-white/60">กรอกรหัสผ่าน admin เพื่อเข้าใช้งาน</p>
          <form onSubmit={unlock} className="mt-5">
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="รหัสผ่าน admin"
              autoComplete="current-password"
              autoFocus
              maxLength={200}
              className="min-h-12 w-full rounded-xl border border-white/15 bg-[#2a2a2a] px-4 py-3 text-base text-white outline-none focus:border-white/60 focus:ring-2 focus:ring-white/20"
            />
            {pwErr && (
              <p role="alert" className="mt-3 text-sm font-medium text-red-500">
                {pwErr}
              </p>
            )}
            <button
              type="submit"
              disabled={pwBusy || pw.length === 0}
              className="mt-4 min-h-12 w-full rounded-2xl bg-[#e50914] py-3 text-sm font-bold text-white disabled:opacity-60"
            >
              {pwBusy ? "กำลังตรวจสอบ..." : "เข้าสู่หน้าสุ่มรางวัล"}
            </button>
          </form>
        </main>
      </div>
    );
  }

  if (gate !== "ok") {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">Lucky Draw</h1>
          <p className="mt-3 text-sm text-white/60">{note || "กำลังโหลด..."}</p>
        </main>
      </div>
    );
  }

  const idle = !spinning && !winner;
  const maxBatch = Math.max(1, Math.min(MAX_BATCH, total));
  const spinLabel = spinning
    ? "กำลังสุ่ม..."
    : winner
      ? "สุ่มรอบถัดไป"
      : batch > 1
        ? `สุ่ม ${Math.min(batch, maxBatch)} คน`
        : "เริ่มสุ่ม";
  const btnLabel = total === 0 ? "โหลว่างเปล่า" : spinLabel;
  const latest = winners[0] ?? null; // ผู้ถูกรางวัลล่าสุด (แสดงบนตู้หลังปิดการ์ด)
  const stageMs = zoom ? ZOOM_IN_MS : ZOOM_OUT_MS; // ความเร็วเฟดฉากมืด ให้ตรงกับการซูม

  // การ์ดผู้ถูกรางวัลหลายคน: เลือกจำนวนคอลัมน์ตามจำนวนคน ให้การ์ดใหญ่พอดีหน้าจอ
  const bn = batchWin.length;
  const dense = bn >= BATCH_DENSE_MIN;
  const gCols = dense ? (bn <= 12 ? 4 : 5) : bn <= 4 ? 2 : 3; // จอใหญ่
  const gColsM = dense ? (bn > 12 ? 3 : 2) : bn <= 3 ? 1 : 2; // จอเล็ก
  const gridVars = {
    "--c": gCols,
    "--r": Math.max(1, Math.ceil(bn / gCols)),
    "--cm": gColsM,
    "--rm": Math.max(1, Math.ceil(bn / gColsM)),
  } as CSSProperties;

  return (
    <div className={`${shell} pd-room flex flex-col lg:h-screen lg:overflow-hidden`}>
      <style>{`
        /* ตั๋วหล่นลงโหล (เหมือนหน้า display): ตกจากเหนือโหลโดยใช้หน่วย cqw อิงความกว้างโหล */
        @keyframes pdDrop {
          0% { transform: translateY(-100cqw) rotate(calc(var(--rot) - 140deg)); opacity: 0; }
          12% { opacity: 1; }
          100% { transform: translateY(0) rotate(var(--rot)); opacity: 1; }
        }
        /* ตั๋วใหม่เรืองแสงทองตอนหล่น แล้วค่อยจางกลับเป็นปกติ */
        @keyframes pdNewGlow {
          0% { filter: brightness(2) drop-shadow(0 0 2cqw #ffd54a); }
          100% { filter: brightness(1) drop-shadow(0 0 0 transparent); }
        }
        /* ป้าย +N ใบใหม่: เด้งเข้า / จางหายนุ่ม ๆ ลอยขึ้นเล็กน้อย */
        @keyframes pdToast {
          0% { transform: translate(-50%, -40%) scale(0.7); opacity: 0; }
          60% { transform: translate(-50%, 0) scale(1.08); opacity: 1; }
          100% { transform: translate(-50%, 0) scale(1); opacity: 1; }
        }
        @keyframes pdToastOut {
          0% { transform: translate(-50%, 0) scale(1); opacity: 1; }
          100% { transform: translate(-50%, -35%) scale(0.92); opacity: 0; }
        }
        @keyframes pdShake {
          0%, 100% { transform: translate(0, 0) rotate(0deg); }
          20% { transform: translate(-3px, 1px) rotate(-0.6deg); }
          40% { transform: translate(3px, -1px) rotate(0.6deg); }
          60% { transform: translate(-2px, -1px) rotate(-0.4deg); }
          80% { transform: translate(2px, 1px) rotate(0.4deg); }
        }
        @keyframes pdStrip {
          0% { transform: translateY(0); }
          100% { transform: translateY(-50%); }
        }
        @keyframes pdPop {
          0% { transform: scale(1.5); }
          60% { transform: scale(0.92); }
          100% { transform: scale(1); }
        }
        /* ขึ้นจากล่างจอแล้วเด้งเกินนิดหน่อย (ใช้ transform/opacity อย่างเดียว ลื่นและเบา) */
        @keyframes pdSlideUp {
          0% { transform: translateY(140%) scale(0.9); opacity: 0; }
          60% { transform: translateY(-3%) scale(1.03); opacity: 1; }
          100% { transform: translateY(0) scale(1); opacity: 1; }
        }
        @keyframes pdLive {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.25; }
        }
        @keyframes pdBulb {
          0%, 100% { background: #fff0a0; box-shadow: 0 0 10px 3px rgba(255, 225, 100, 0.95); }
          50% { background: #5a3a00; box-shadow: none; }
        }
        @keyframes pdLamp {
          0%, 100% { filter: brightness(1.25); }
          50% { filter: brightness(0.55); }
        }
        @keyframes pdJackpot {
          0%, 100% { filter: brightness(1); }
          50% { filter: brightness(1.3); }
        }

        .pd-room { background-color: #10131c; --pd-side: #172848; }

        /* ซ่อนเมาส์เมื่อไม่ขยับเกิน 5 วินาที (ใส่ class ที่ body) */
        .pd-nocursor,
        .pd-nocursor * { cursor: none !important; }

        /* ===== พื้นหลังเบลอ: ไฟร้านอาหารด้านหลัง (อยู่หลังทุกส่วน คลิกทะลุได้) ===== */
        .pd-bokeh {
          position: fixed;
          inset: 0;
          z-index: 0;
          overflow: hidden;
          pointer-events: none;
          background:
            radial-gradient(ellipse at 50% 0%, #3d1c14 0%, #1d0e13 45%, #0b0a12 100%);
        }
        .pd-bokeh::after {
          content: "";
          position: absolute;
          inset: 0;
          background: radial-gradient(ellipse at 50% 50%, rgba(0, 0, 0, 0) 40%, rgba(5, 4, 10, 0.65) 100%);
        }
        .pd-bokeh-dot {
          position: absolute;
          border-radius: 50%;
          filter: blur(12px);
          animation: pdBokeh 4.5s ease-in-out infinite alternate;
        }
        @keyframes pdBokeh {
          from { transform: scale(0.88); }
          to { transform: scale(1.12); }
        }

        /* ===== ฉากตอนสุ่ม: พื้นหลังมืดจาง ๆ ให้ตู้เด่น (อยู่หลังตัวตู้ คลิกทะลุได้) ===== */
        .pd-stage {
          position: fixed;
          inset: 0;
          z-index: 5;
          overflow: hidden;
          pointer-events: none;
          will-change: opacity;
        }
        .pd-stage-dim {
          position: absolute;
          inset: 0;
          background: radial-gradient(ellipse at 50% 58%, rgba(0, 0, 0, 0.38) 0%, rgba(0, 0, 0, 0.74) 100%);
        }

        /* ===== สไตล์ 2 มิติ เงาแข็งด้านล่าง: แดง / ทอง / กรมท่า ===== */
        .pd-gold {
          background: #ffc83d;
          box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.5), inset 0 -3px 0 rgba(178, 125, 0, 0.55), 0 6px 0 #b27d00;
        }
        /* หัวตู้: ทองนูน + ความหนาด้านข้างซ้าย (สีเดียวกันทั้งหมด ผ่านตัวแปร --pd-side) */
        .pd-crown {
          box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.5), inset 0 -3px 0 rgba(178, 125, 0, 0.55), 0 6px 0 #b27d00,
            -4px 10px 0 var(--pd-side), -8px 14px 0 var(--pd-side), -12px 18px 0 var(--pd-side), -16px 22px 0 var(--pd-side),
            -20px 26px 0 var(--pd-side), -24px 30px 0 var(--pd-side), -28px 34px 0 var(--pd-side), -32px 38px 0 var(--pd-side),
            -36px 42px 0 var(--pd-side), -40px 46px 0 var(--pd-side), -44px 50px 0 var(--pd-side), -48px 54px 0 var(--pd-side),
            -52px 58px 0 var(--pd-side), -56px 62px 0 var(--pd-side), -60px 66px 0 var(--pd-side), -64px 70px 0 var(--pd-side);
        }
        /* ตัวตู้สีแดง นูน + ความหนาด้านข้างซ้าย (สีเดียวกันทั้งหมด) */
        .pd-body {
          background: #e0243c;
          border: 4px solid #8f0f1a;
          box-shadow: inset 0 6px 0 rgba(255, 255, 255, 0.2), inset 0 -12px 0 rgba(0, 0, 0, 0.22), 0 8px 0 #8f0f1a,
            -4px 12px 0 var(--pd-side), -8px 16px 0 var(--pd-side), -12px 20px 0 var(--pd-side), -16px 24px 0 var(--pd-side),
            -20px 28px 0 var(--pd-side), -24px 32px 0 var(--pd-side), -28px 36px 0 var(--pd-side), -32px 40px 0 var(--pd-side),
            -36px 44px 0 var(--pd-side), -40px 48px 0 var(--pd-side), -44px 52px 0 var(--pd-side), -48px 56px 0 var(--pd-side),
            -52px 60px 0 var(--pd-side), -56px 64px 0 var(--pd-side), -60px 68px 0 var(--pd-side), -64px 72px 0 var(--pd-side);
        }
        /* เลขในวงล้อ: กล่องนูนเหมือนปุ่ม */
        .pd-reel {
          background: linear-gradient(180deg, #ffffff, #e8ecf4);
          border: 2px solid #f4f6fb;
          box-shadow: inset 0 3px 0 #ffffff, inset 0 -6px 0 #c9d0dc, -9px 0 0 #7b8499;
        }
        /* ตั๋วในโหล (เหมือนหน้า display): ขอบหยักซ้ายขวา + กรอบขาวด้านใน / หน่วย cqw อิงความกว้างโหล */
        .pd-ticket {
          background: linear-gradient(160deg, #d0202c, #a80d1c 60%, #8c0814);
          color: #fff;
          box-shadow: inset 0 0.2cqw 0 rgba(255, 150, 150, 0.6), 0 0.4cqw 0.6cqw rgba(50, 0, 5, 0.6);
          clip-path: polygon(0 0, 100% 0, 96% 12.5%, 100% 25%, 96% 37.5%, 100% 50%, 96% 62.5%, 100% 75%, 96% 87.5%, 100% 100%, 0 100%, 4% 87.5%, 0 75%, 4% 62.5%, 0 50%, 4% 37.5%, 0 25%, 4% 12.5%);
        }
        .pd-ticket::before {
          content: "";
          position: absolute;
          inset: 0.55cqw 0.9cqw;
          border: 0.2cqw solid rgba(255, 220, 215, 0.75);
          border-radius: 0.6cqw;
        }
        /* ป้ายหัวตู้ */
        .pd-marquee {
          background: #3a0d16;
          box-shadow: inset 0 -6px 0 rgba(0, 0, 0, 0.35);
        }
        .pd-title {
          color: #ffe27a;
          text-shadow: -0.05em 0 0 #e0243c;
        }
        .pd-plate-green {
          background: #58cc02;
          box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.4), inset 0 -3px 0 rgba(0, 0, 0, 0.2), -8px 0 0 #3a8f00;
        }
        .pd-bezel {
          background: #0a1122;
          box-shadow: inset 0 6px 0 rgba(0, 0, 0, 0.5);
        }
        .pd-drum { box-shadow: inset 0 -6px 0 rgba(0, 0, 0, 0.14); }
        .pd-digit { font-size: clamp(1.4rem, 7vw, 3.4rem); }
        @media (min-width: 1024px) {
          .pd-digit { font-size: clamp(2.2rem, 3.8vw, 5rem); }
        }
        .pd-tray {
          background: #2a0a12;
          box-shadow: inset 0 6px 0 rgba(0, 0, 0, 0.45);
        }
        @keyframes pdShine {
          0% { left: -45%; }
          55%, 100% { left: 125%; }
        }
        @keyframes pdBtnPulse {
          0%, 100% { filter: brightness(1) saturate(1); }
          50% { filter: brightness(1.22) saturate(1.25); }
        }
        @keyframes pdLand {
          0% { transform: translateY(-115%); }
          55% { transform: translateY(9%); }
          72% { transform: translateY(-4%); }
          86% { transform: translateY(2%); }
          100% { transform: translateY(0); }
        }
        @keyframes pdFlash {
          0% { transform: scale(0.2); opacity: 1; }
          100% { transform: scale(1.7); opacity: 0; }
        }
        .pd-btn-red {
          background: linear-gradient(180deg, #ff7a7a 0%, #ff4b4b 48%, #ea3434 100%);
          color: #fff;
          letter-spacing: 0.05em;
          text-shadow: 0 2px 0 #c0262d;
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.4), inset 0 -4px 0 rgba(0, 0, 0, 0.18), -12px 0 0 #b01e26;
          transition: transform 0.15s, box-shadow 0.06s, filter 0.15s;
        }
        .pd-btn-red:not(:disabled) { animation: pdBtnPulse 1.3s ease-in-out infinite; }
        /* แสงวิบวับพาดผ่านปุ่ม */
        .pd-btn-red:not(:disabled)::before {
          content: "";
          position: absolute;
          top: -20%;
          bottom: -20%;
          left: -45%;
          width: 28%;
          background: linear-gradient(100deg, transparent, rgba(255, 255, 255, 0.8), transparent);
          transform: skewX(-20deg);
          pointer-events: none;
          animation: pdShine 2.2s ease-in-out infinite;
        }
        /* ประกายดาวกระพริบ */
        .pd-btn-red:not(:disabled)::after {
          content: "";
          position: absolute;
          inset: 0;
          pointer-events: none;
          background-image:
            radial-gradient(circle at 12% 30%, #fff 0 2px, transparent 3px),
            radial-gradient(circle at 80% 65%, #fff 0 2px, transparent 3px),
            radial-gradient(circle at 55% 25%, #ffe9a3 0 1.5px, transparent 2.5px),
            radial-gradient(circle at 30% 75%, #fff 0 1.5px, transparent 2.5px),
            radial-gradient(circle at 92% 28%, #fff 0 1.5px, transparent 2.5px);
          animation: pdTwinkle 0.8s ease-in-out infinite alternate;
        }
        .pd-btn-red:hover:not(:disabled) {
          transform: scale(1.1);
          filter: brightness(1.08);
        }
        .pd-btn-red:active:not(:disabled) {
          transform: translateX(-10px) scale(1.1);
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.3), inset 0 -2px 0 rgba(0, 0, 0, 0.18), -2px 0 0 #b01e26;
        }
        .pd-btn-red:disabled {
          background: #3a3a44;
          color: #8c8c96;
          text-shadow: none;
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.12), inset 0 -4px 0 rgba(0, 0, 0, 0.2), -12px 0 0 #26262d;
        }

        /* ===== ปุ่มหักเป็น 2 ท่อน (แสดงระหว่างสุ่ม พอสุ่มเสร็จกลับเป็นปุ่มปกติ) ===== */
        @keyframes pdSnapL {
          0% { transform: translate(0, 0) rotate(0deg); }
          100% { transform: translate(-6px, 12px) rotate(13deg); }
        }
        @keyframes pdSnapR {
          0% { transform: translate(0, 0) rotate(0deg); }
          100% { transform: translate(6px, 12px) rotate(-13deg); }
        }
        .pd-half-wrap {
          position: absolute;
          inset: 0;
          filter: drop-shadow(-7px 0 0 #b01e26);
        }
        .pd-half-l {
          transform-origin: 0% 50%;
          animation: pdSnapL 0.45s cubic-bezier(0.3, 1.5, 0.5, 1) forwards;
        }
        .pd-half-r {
          transform-origin: 100% 50%;
          animation: pdSnapR 0.45s cubic-bezier(0.3, 1.5, 0.5, 1) forwards;
        }
        .pd-half-face {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 1rem;
          color: #fff;
          letter-spacing: 0.05em;
          text-shadow: 0 2px 0 #c0262d;
          background: linear-gradient(180deg, #ff7a7a 0%, #ff4b4b 48%, #ea3434 100%);
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.3), inset 0 -4px 0 rgba(0, 0, 0, 0.18);
        }
        /* รอยหักหยักตรงกลาง (2 ฝั่งต้องตรงกัน) */
        .pd-half-l .pd-half-face {
          clip-path: polygon(0 0, 52% 0, 46% 22%, 57% 45%, 44% 70%, 51% 100%, 0 100%);
        }
        .pd-half-r .pd-half-face {
          clip-path: polygon(52% 0, 100% 0, 100% 100%, 51% 100%, 44% 70%, 57% 45%, 46% 22%);
        }

        /* ===== ตัวเลขบนวงล้อ: สีแดง เงาหนาสีเดียว (ไล่ทีละไม่เกิน ~1px ให้ต่อกันเป็นเนื้อเดียว ไม่เห็นเป็นชั้น) ===== */
        .pd-num3d {
          color: #e5202e;
          text-shadow: 0.01em 0.0125em 0 #8a0e18, 0.02em 0.025em 0 #8a0e18, 0.03em 0.0375em 0 #8a0e18, 0.04em 0.05em 0 #8a0e18,
            0.05em 0.0625em 0 #8a0e18, 0.06em 0.075em 0 #8a0e18, 0.07em 0.0875em 0 #8a0e18,
            0.08em 0.1em 0 #8a0e18, 0.09em 0.1125em 0 #8a0e18, 0.1em 0.125em 0 #8a0e18;
        }

        /* ===== ค้อนทุบปุ่ม + เศษปุ่มแตก + จอสั่น ===== */
        @keyframes pdHammer {
          0% { opacity: 0; transform: translate(150px, -160px) rotate(75deg); }
          12% { opacity: 1; transform: translate(130px, -120px) rotate(66deg); animation-timing-function: cubic-bezier(0.7, 0, 1, 0.5); }
          38% { transform: translate(0, 0) rotate(0deg); }
          46% { transform: translate(0, 10px) rotate(-2deg); }
          62% { opacity: 1; transform: translate(0, 0) rotate(0deg); }
          100% { opacity: 0; transform: translate(50px, -150px) rotate(35deg); }
        }
        @keyframes pdShard {
          0% { opacity: 1; transform: translate(-50%, -50%) rotate(0deg) scale(1); }
          100% { opacity: 0; transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy) + 60px)) rotate(var(--dr)) scale(0.6); }
        }
        @keyframes pdQuake {
          0%, 100% { transform: translate(0, 0) rotate(0deg); }
          8% { transform: translate(-22px, 14px) rotate(-1.6deg); }
          18% { transform: translate(20px, -16px) rotate(1.6deg); }
          28% { transform: translate(-18px, -12px) rotate(-1.2deg); }
          38% { transform: translate(16px, 14px) rotate(1deg); }
          50% { transform: translate(-12px, 8px) rotate(-0.7deg); }
          62% { transform: translate(9px, -7px) rotate(0.4deg); }
          76% { transform: translate(-5px, 4px); }
          90% { transform: translate(2px, -2px); }
        }
        /* จอสั่นตอนผลออก: แรงสุดตอนแรกแล้วค่อย ๆ เบาลง */
        @keyframes pdBoomShake {
          0%, 100% { transform: translate(0, 0) rotate(0deg); }
          6% { transform: translate(-18px, 10px) rotate(-1.2deg); }
          14% { transform: translate(16px, -12px) rotate(1deg); }
          24% { transform: translate(-12px, -8px) rotate(-0.7deg); }
          36% { transform: translate(10px, 8px) rotate(0.5deg); }
          50% { transform: translate(-6px, 4px); }
          66% { transform: translate(4px, -3px); }
          82% { transform: translate(-2px, 1px); }
        }
        .pd-hammer {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 150px;
          height: 260px;
          margin-left: -75px;
          margin-top: -250px;
          transform-origin: 50% 100%;
          z-index: 30;
          pointer-events: none;
          animation: pdHammer 1s linear forwards;
          filter: drop-shadow(0 0 14px rgba(255, 205, 60, 0.95)) drop-shadow(0 6px 0 rgba(0, 0, 0, 0.35));
        }
        .pd-hammer-handle {
          position: absolute;
          left: 50%;
          bottom: 64px;
          width: 22px;
          height: 170px;
          margin-left: -11px;
          border-radius: 8px;
          background:
            repeating-linear-gradient(180deg, transparent 0 18px, rgba(255, 200, 61, 0.95) 18px 22px),
            linear-gradient(90deg, #6b3d12, #b9803a 45%, #5a340f);
          box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.25);
        }
        .pd-hammer-loop {
          position: absolute;
          left: 50%;
          top: 0;
          width: 32px;
          height: 32px;
          margin-left: -16px;
          border-radius: 50%;
          border: 5px solid #ffc83d;
          box-shadow: inset 0 0 0 2px #8a5a00;
        }
        .pd-hammer-head {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 70px;
          border-radius: 10px;
          border: 4px solid #8a5a00;
          background: linear-gradient(180deg, #fff4b0 0%, #ffd54a 30%, #e0a010 70%, #a86f00 100%);
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.65), inset 0 -6px 0 rgba(120, 70, 0, 0.5);
        }
        .pd-hammer-head::before,
        .pd-hammer-head::after {
          content: "";
          position: absolute;
          top: 6px;
          bottom: 6px;
          width: 26px;
          border-radius: 6px;
          border: 3px solid #8a5a00;
          background: linear-gradient(180deg, #ffe27a, #c98a00);
        }
        .pd-hammer-head::before { left: 6px; }
        .pd-hammer-head::after { right: 6px; }
        /* ===== ตู้รับตั๋วแล้ว: สว่างทั้งตู้ + สั่นแรงขึ้นเรื่อย ๆ ก่อนเริ่มสุ่ม ===== */
        @keyframes pdPowerShake {
          0%, 100% { transform: none; }
          ${Array.from({ length: 23 }, (_, i) => {
            const a = i < 16 ? 1.5 + (i / 16) * 6.5 : 8 * (1 - (i - 16) / 7); // ระยะสั่น px (แรงขึ้น แล้วผ่อนลงก่อนจบ)
            const side = i % 2 ? 1 : -1;
            return `${((i + 1) * 100) / 24}% { transform: translate(${side * a}px, ${(i % 3) - 1}px) rotate(${side * a * 0.07}deg); }`;
          }).join("\n          ")}
        }
        /* contrast ต่ำ + brightness สูง = ส่วนมืดของตู้สว่างขึ้นด้วย ไม่ใช่แค่ส่วนที่เป็นสี */
        @keyframes pdPowerGlow {
          0%, 100% { filter: contrast(1) brightness(1) sepia(0) saturate(1); }
          14% { filter: contrast(0.72) brightness(1.65) sepia(0.35) saturate(1.7); }
          25% { filter: contrast(0.88) brightness(1.25) sepia(0.15) saturate(1.3); }
          50% { filter: contrast(0.6) brightness(2.1) sepia(0.45) saturate(1.9); }
        }
        .pd-power { animation: pdPowerShake ${TK_POWER_MS}ms linear both; will-change: transform; }
        .pd-power-glow { animation: pdPowerGlow ${TK_POWER_MS + TK_FADE_MS}ms ease-in-out both; }
        /* ===== ตั๋วลอยจากโหลไปสอดเข้าช่องตู้ ===== */
        .pd-tk-slot {
          background: #ffc83d;
          box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.5), 0 3px 0 #b27d00;
        }
        @keyframes pdTkClip { from, to { clip-path: var(--clip); } }
        .pd-tk-clip { animation: pdTkClip ${TK_END_MS - TK_ALIGN_MS}ms linear calc(${TK_ALIGN_MS}ms + var(--fan)) forwards; }
        .pd-tk-card { filter: drop-shadow(-2px 1px 2px rgba(40, 0, 5, 0.65)); }
        @keyframes pdTkGlow {
          0% { opacity: 0; transform: scale(0.5); }
          30% { opacity: 1; transform: scale(1.05); }
          100% { opacity: 0; transform: scale(1.35); }
        }
        .pd-tk-glow {
          position: absolute;
          opacity: 0;
          border-radius: 50%;
          background: radial-gradient(closest-side, rgba(255, 246, 190, 0.95), rgba(255, 200, 61, 0.55) 45%, transparent);
          animation: pdTkGlow 0.7s ease-out calc(${TK_IN_MS - 60}ms + var(--fan)) both;
        }
        @keyframes pdLidOpen {
          0%, 100% { transform: none; }
          12%, 45% { transform: translate(46%, -14px) rotate(24deg); }
          62% { transform: none; }
        }
        .pd-lid-open { transform-origin: 100% 100%; animation: pdLidOpen 2s ease-in-out both; }
        /* ===== คนยุคหินเดินมาตีปุ่ม (จุดอ้างอิง = กลางเท้า) ===== */
        @keyframes pdCvX {
          0% { transform: translateX(var(--x0)); }
          ${((CAVE_WALK_MS) / CAVE_END_MS * 100).toFixed(2)}%, ${((CAVE_JUMP_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: translateX(var(--x1)); }
          ${((CAVE_HIT_MS) / CAVE_END_MS * 100).toFixed(2)}%, ${((CAVE_HIT_MS + 110) / CAVE_END_MS * 100).toFixed(2)}% { transform: translateX(var(--x2)); }
          100% { transform: translateX(var(--x3)); }
        }
        @keyframes pdCvY {
          0%, ${((CAVE_JUMP_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: translateY(var(--y1)); animation-timing-function: cubic-bezier(0.2, 0.7, 0.4, 1); }
          ${((CAVE_HIT_MS - 130) / CAVE_END_MS * 100).toFixed(2)}% { transform: translateY(var(--ya)); animation-timing-function: cubic-bezier(0.6, 0, 0.9, 0.6); }
          ${((CAVE_HIT_MS) / CAVE_END_MS * 100).toFixed(2)}%, ${((CAVE_HIT_MS + 110) / CAVE_END_MS * 100).toFixed(2)}% { transform: translateY(var(--y2)); animation-timing-function: cubic-bezier(0.4, -0.5, 0.8, 0.6); }
          100% { transform: translateY(var(--y3)); }
        }
        @keyframes pdCvSquash {
          0%, ${((CAVE_WALK_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: scale(1, 1) rotate(0deg); }
          ${((CAVE_JUMP_MS - 40) / CAVE_END_MS * 100).toFixed(2)}% { transform: scale(1.12, 0.8) rotate(0deg); }
          ${((CAVE_JUMP_MS + 120) / CAVE_END_MS * 100).toFixed(2)}% { transform: scale(0.93, 1.1) rotate(8deg); }
          ${((CAVE_HIT_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: scale(1, 1) rotate(0deg); }
          ${((CAVE_HIT_MS + 110) / CAVE_END_MS * 100).toFixed(2)}% { transform: scale(1, 1) rotate(0deg); }
          100% { transform: scale(1, 1) rotate(70deg); }
        }
        @keyframes pdCvArm {
          0%, ${((CAVE_WALK_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: rotate(72deg); }
          ${((CAVE_JUMP_MS) / CAVE_END_MS * 100).toFixed(2)}% { transform: rotate(110deg); }
          ${((CAVE_HIT_MS - 140) / CAVE_END_MS * 100).toFixed(2)}% { transform: rotate(135deg); animation-timing-function: cubic-bezier(0.6, 0, 0.9, 0.5); }
          ${((CAVE_HIT_MS) / CAVE_END_MS * 100).toFixed(2)}%, ${((CAVE_HIT_MS + 110) / CAVE_END_MS * 100).toFixed(2)}% { transform: rotate(${CAVE_HIT_DEG}deg); }
          100% { transform: rotate(60deg); }
        }
        @keyframes pdCvWaddle {
          0%, 50%, 100% { transform: translateY(0) rotate(0deg); }
          25% { transform: translateY(-9px) rotate(-11deg); }
          75% { transform: translateY(-9px) rotate(11deg); }
        }
        @keyframes pdCvLeg {
          0%, 50%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(30deg); }
          75% { transform: rotate(-24deg); }
        }
        .pd-cv-x, .pd-cv-y, .pd-cv-squash, .pd-cv-waddle { position: absolute; left: 0; top: 0; width: 0; height: 0; }
        .pd-cv-x { will-change: transform; animation: pdCvX ${CAVE_END_MS}ms linear both; }
        .pd-cv-y { will-change: transform; animation: pdCvY ${CAVE_END_MS}ms linear both; }
        .pd-cv-squash { animation: pdCvSquash ${CAVE_END_MS}ms ease-in-out both; }
        .pd-cv-waddle { animation: pdCvWaddle ${CAVE_STEP_MS}ms ease-in-out ${CAVE_STEPS}; }
        .pd-cv-arm { transform-origin: 96px 148px; animation: pdCvArm ${CAVE_END_MS}ms ease-in-out both; }
        .pd-cv-leg-a { transform-origin: 104px 200px; animation: pdCvLeg ${CAVE_STEP_MS}ms ease-in-out ${CAVE_STEPS}; }
        .pd-cv-leg-b { transform-origin: 138px 200px; animation: pdCvLeg ${CAVE_STEP_MS}ms ease-in-out ${CAVE_STEPS} reverse; }
        .pd-flash {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 240px;
          height: 240px;
          margin: -120px 0 0 -120px;
          border-radius: 50%;
          background: radial-gradient(circle, #fffbe0 0%, #ffd54a 35%, rgba(255, 180, 0, 0) 70%);
          animation: pdFlash 0.5s ease-out forwards;
        }
        /* วงออร่าสีทองตอนค้อนกระทบปุ่ม: ขยายออกแล้วจางหาย (delay + เวลา ต้องไม่เกิน 860ms ที่ quake แสดงอยู่) */
        @keyframes pdAura {
          0% { opacity: 0; transform: scale(0.15); }
          15% { opacity: 1; }
          100% { opacity: 0; transform: scale(1); }
        }
        .pd-aura {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 380px;
          height: 380px;
          margin: -190px 0 0 -190px;
          border-radius: 50%;
          border: 8px solid #ffd54a;
          background: radial-gradient(circle, rgba(255, 213, 74, 0) 45%, rgba(255, 205, 60, 0.45) 100%);
          box-shadow: 0 0 28px 6px rgba(255, 200, 61, 0.85), inset 0 0 24px rgba(255, 244, 176, 0.8);
          animation: pdAura 0.6s ease-out both;
        }
        .pd-shard {
          position: absolute;
          left: 50%;
          top: 50%;
          clip-path: polygon(0 0, 100% 30%, 40% 100%);
          animation: pdShard 0.8s cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
        }
        .pd-quake { animation: pdQuake 0.85s ease-out 1; }
        .pd-quake-win { animation: pdBoomShake 0.9s ease-out 1; will-change: transform; }
        .pd-key { box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.5), 0 3px 0 rgba(0, 0, 0, 0.45); }
        /* แผ่นแสดงผู้ถูกรางวัลล่าสุด */
        .pd-count-plate {
          background: #2a0a12;
          box-shadow: inset 0 6px 0 rgba(0, 0, 0, 0.45);
        }
        .pd-oval {
          background: #ffc83d;
          box-shadow: inset 0 4px 0 rgba(255, 255, 255, 0.5), inset 0 -4px 0 rgba(178, 125, 0, 0.5), 0 5px 0 #b27d00;
        }
        .pd-ball {
          background: #ff4b4b;
          box-shadow: inset 3px 3px 0 rgba(255, 255, 255, 0.45), inset -3px -4px 0 rgba(0, 0, 0, 0.2), 0 5px 0 #b01e26;
        }
        .pd-stick {
          background: #cfd6e4;
          box-shadow: 3px 0 0 #8c95a8;
        }
        .pd-jar {
          background: rgba(255, 255, 255, 0.06);
          box-shadow: 0 8px 0 rgba(255, 255, 255, 0.14);
        }
        /* ไฟกลมใต้หน้าต่างเลข */
        .pd-lamp {
          animation: pdLamp 1.2s steps(1) infinite;
          box-shadow: 0 3px 0 rgba(0, 0, 0, 0.35);
        }
        .pd-lamp-fast { animation-duration: 0.3s; }
        /* ช่องหยอดเหรียญ + ถาดรับ */
        .pd-slot {
          background: #1b0509;
          box-shadow: inset 0 4px 0 rgba(0, 0, 0, 0.6);
        }
        /* ฐานตู้ (สีเดียวกันทั้งหมด) */
        .pd-foot {
          background: #8f0f1a;
          box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.2), 0 6px 0 #4f060d, -4px 10px 0 var(--pd-side),
            -8px 14px 0 var(--pd-side), -12px 18px 0 var(--pd-side), -16px 22px 0 var(--pd-side), -20px 26px 0 var(--pd-side),
            -24px 30px 0 var(--pd-side), -28px 34px 0 var(--pd-side), -32px 38px 0 var(--pd-side), -36px 42px 0 var(--pd-side),
            -40px 46px 0 var(--pd-side), -44px 50px 0 var(--pd-side), -48px 54px 0 var(--pd-side), -52px 58px 0 var(--pd-side),
            -56px 62px 0 var(--pd-side), -60px 66px 0 var(--pd-side), -64px 70px 0 var(--pd-side);
        }

        @keyframes pdWash {
          0% { opacity: 0; }
          100% { opacity: 1; }
        }
        @keyframes pdWashOut {
          0% { opacity: 1; }
          100% { opacity: 0; }
        }
        /* การ์ดลอยเข้ารายชื่อ: เด้งขึ้นเล็กน้อย → ลอยไปถึงรายชื่อ → เด้งกลับนิดนึง → จางหาย */
        @keyframes pdCardFly {
          0% { transform: translate(0, 0) scale(1); opacity: 1; }
          14% { transform: translate(0, -14px) scale(1.06); opacity: 1; }
          68% { transform: translate(var(--fx), var(--fy)) scale(var(--fs)); opacity: 1; }
          80% { transform: translate(var(--fx), calc(var(--fy) - 12px)) scale(calc(var(--fs) * 1.1)); opacity: 1; }
          100% { transform: translate(var(--fx), var(--fy)) scale(var(--fs)); opacity: 0; }
        }
        @keyframes pdRowPop {
          0% { transform: scale(0.6); opacity: 0; }
          55% { transform: scale(1.08); opacity: 1; }
          80% { transform: scale(0.97); }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes pdTwinkle {
          from { opacity: 0.1; }
          to { opacity: 1; }
        }
        /* ฟิล์มทองทั้งจอ: พื้นนิ่ง animate แค่ opacity (ไม่ต้องวาดใหม่ทุกเฟรม) */
        .pd-wash {
          position: fixed;
          inset: 0;
          z-index: 45;
          pointer-events: none;
          background: radial-gradient(ellipse at 50% 60%, rgba(255, 244, 170, 0.55) 0%, rgba(255, 205, 60, 0.42) 55%, rgba(255, 170, 0, 0.5) 100%);
          animation: pdWash 0.5s ease-out forwards;
        }
        .pd-wash::before {
          content: "";
          position: absolute;
          inset: 0;
          background-image:
            radial-gradient(circle at 20% 30%, #fff 0 2px, transparent 3px),
            radial-gradient(circle at 70% 60%, #fff8c9 0 2px, transparent 3px),
            radial-gradient(circle at 45% 80%, #fff 0 1.5px, transparent 2.5px);
          background-size: 90px 90px, 130px 130px, 70px 70px;
          animation: pdTwinkle 0.7s ease-in-out infinite alternate;
        }
        .pd-wash-out { animation: pdWashOut 0.6s ease-in forwards; }

        /* ===== ระเบิดตอนผลออก: แสงวาบ + วงคลื่นกระแทก (ใช้ transform/opacity อย่างเดียว) ===== */
        @keyframes pdBoomFlash {
          0% { opacity: 0.95; transform: scale(0.3); }
          100% { opacity: 0; transform: scale(2.2); }
        }
        @keyframes pdBoomRing {
          0% { opacity: 0.9; transform: scale(0.1); }
          100% { opacity: 0; transform: scale(1); }
        }
        .pd-boom {
          position: fixed;
          left: 50%;
          top: 55%;
          width: 140vmin;
          height: 140vmin;
          margin: -70vmin 0 0 -70vmin;
          border-radius: 50%;
          z-index: 47;
          pointer-events: none;
          will-change: transform, opacity;
        }
        .pd-boom-flash {
          background: radial-gradient(circle, #fffbe0 0%, rgba(255, 213, 74, 0.7) 30%, rgba(255, 180, 0, 0) 68%);
          animation: pdBoomFlash 0.8s ease-out both;
        }
        .pd-boom-ring {
          border: 6px solid #fff3b0;
          box-shadow: 0 0 40px 10px rgba(255, 200, 40, 0.8), inset 0 0 40px rgba(255, 200, 40, 0.6);
          animation: pdBoomRing 0.9s cubic-bezier(0.1, 0.7, 0.3, 1) 0.1s both;
        }
        .pd-noscroll { scrollbar-width: none; -ms-overflow-style: none; }
        .pd-noscroll::-webkit-scrollbar { display: none; }

        .pd-strip { animation: pdStrip 0.3s linear infinite; filter: blur(1.4px); will-change: transform; }
        .pd-reel-stop { animation: pdLand 0.65s cubic-bezier(0.3, 0.7, 0.4, 1) both; }
        .pd-shake { animation: pdShake 0.3s linear infinite; }
        /* เครื่องสั่นแรงขึ้นตามระดับ --amp (px) / ความถี่ --spd */
        @keyframes pdRumble {
          0%, 100% { transform: translate(0, 0) rotate(0deg); }
          20% { transform: translate(calc(var(--amp) * -1px), calc(var(--amp) * 0.4px)) rotate(calc(var(--amp) * -0.1deg)); }
          40% { transform: translate(calc(var(--amp) * 1px), calc(var(--amp) * -0.4px)) rotate(calc(var(--amp) * 0.1deg)); }
          60% { transform: translate(calc(var(--amp) * -0.7px), calc(var(--amp) * -0.5px)) rotate(calc(var(--amp) * -0.07deg)); }
          80% { transform: translate(calc(var(--amp) * 0.7px), calc(var(--amp) * 0.5px)) rotate(calc(var(--amp) * 0.07deg)); }
        }
        @keyframes pdRumbleL {
          0%, 100% { transform: translate(0, 0) rotate(0deg); }
          20% { transform: translate(calc(var(--ramp) * -1px), calc(var(--ramp) * 0.4px)) rotate(calc(var(--ramp) * -0.1deg)); }
          40% { transform: translate(calc(var(--ramp) * 1px), calc(var(--ramp) * -0.4px)) rotate(calc(var(--ramp) * 0.1deg)); }
          60% { transform: translate(calc(var(--ramp) * -0.7px), calc(var(--ramp) * -0.5px)) rotate(calc(var(--ramp) * -0.07deg)); }
          80% { transform: translate(calc(var(--ramp) * 0.7px), calc(var(--ramp) * 0.5px)) rotate(calc(var(--ramp) * 0.07deg)); }
        }
        .pd-rumble { animation: pdRumbleL var(--spd, 0.3s) linear infinite; }
        /* สะดุ้งครั้งเดียวแล้วนิ่ง (A/B สลับกันเพื่อเริ่มใหม่ทุกครั้ง) */
        @keyframes pdKickA {
          0% { transform: translate(0, 0) rotate(0deg); }
          12% { transform: translate(calc(var(--amp) * -1px), calc(var(--amp) * 0.5px)) rotate(calc(var(--amp) * -0.12deg)); }
          28% { transform: translate(calc(var(--amp) * 0.9px), calc(var(--amp) * -0.5px)) rotate(calc(var(--amp) * 0.1deg)); }
          44% { transform: translate(calc(var(--amp) * -0.6px), calc(var(--amp) * 0.3px)) rotate(calc(var(--amp) * -0.06deg)); }
          60% { transform: translate(calc(var(--amp) * 0.35px), calc(var(--amp) * -0.2px)) rotate(calc(var(--amp) * 0.03deg)); }
          80% { transform: translate(calc(var(--amp) * -0.15px), 0) rotate(0deg); }
          100% { transform: translate(0, 0) rotate(0deg); }
        }
        @keyframes pdKickB {
          0% { transform: translate(0, 0) rotate(0deg); }
          12% { transform: translate(calc(var(--amp) * -1px), calc(var(--amp) * 0.5px)) rotate(calc(var(--amp) * -0.12deg)); }
          28% { transform: translate(calc(var(--amp) * 0.9px), calc(var(--amp) * -0.5px)) rotate(calc(var(--amp) * 0.1deg)); }
          44% { transform: translate(calc(var(--amp) * -0.6px), calc(var(--amp) * 0.3px)) rotate(calc(var(--amp) * -0.06deg)); }
          60% { transform: translate(calc(var(--amp) * 0.35px), calc(var(--amp) * -0.2px)) rotate(calc(var(--amp) * 0.03deg)); }
          80% { transform: translate(calc(var(--amp) * -0.15px), 0) rotate(0deg); }
          100% { transform: translate(0, 0) rotate(0deg); }
        }
        /* สั่นเบา ๆ ต่อเนื่องไว้ข้างล่าง แล้วสะดุ้งทับครั้งเดียว จบแล้วกลับไปสั่นเบาต่อทันที ไม่นิ่ง */
        .pd-kick-a { animation: pdRumbleL var(--spd, 0.3s) linear infinite, pdKickA 0.6s ease-out 1; }
        .pd-kick-b { animation: pdRumbleL var(--spd, 0.3s) linear infinite, pdKickB 0.6s ease-out 1; }
        /* แท่นรองตู้ */
        .pd-podium {
          background: linear-gradient(180deg, #a3121f 0%, #7a0c16 55%, #4f060d 100%);
          box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.22), 0 8px 18px rgba(0, 0, 0, 0.45);
        }
        .pd-batch-wrap { animation: pdSlideUp 0.8s cubic-bezier(0.22, 0.9, 0.3, 1) both; }
        .pd-batch-wrap.pd-card-out { animation: pdCardFly 0.95s ease-in-out forwards; }
        /* การ์ดผู้ถูกรางวัลหลายคน: ขนาดใหญ่สุดที่พอดีพื้นที่ (กว้าง:สูง = 2.1:1) ไม่เลื่อน แถวสุดท้ายที่ไม่เต็มอยู่กลาง */
        .pd-batch-area { container-type: size; }
        .pd-batch-grid {
          --cols: var(--cm);
          --rows: var(--rm);
          --w: min((100cqw - (var(--cols) - 1) * 12px) / var(--cols), (100cqh - (var(--rows) - 1) * 12px) / var(--rows) * 2.1);
          max-width: calc(var(--w) * var(--cols) + (var(--cols) - 1) * 12px + 1px);
          gap: 12px;
        }
        .pd-batch-card { width: var(--w); height: calc(var(--w) / 2.1); container-type: size; }
        @media (min-width: 640px) {
          .pd-batch-grid { --cols: var(--c); --rows: var(--r); }
        }
        /* 7 คนขึ้นไป: ตารางเต็มหน้าจอ แถว/คอลัมน์แบ่งเท่า ๆ กัน ไม่เลื่อน */
        .pd-batch-dense {
          grid-template-columns: repeat(var(--cm), minmax(0, 1fr));
          grid-template-rows: repeat(var(--rm), minmax(0, 1fr));
        }
        .pd-batch-dense > * { container-type: size; }
        @media (min-width: 640px) {
          .pd-batch-dense {
            grid-template-columns: repeat(var(--c), minmax(0, 1fr));
            grid-template-rows: repeat(var(--r), minmax(0, 1fr));
          }
        }
        /* ไฟรั่วออกจากตัวตู้ (กะพริบแบบสุ่มจังหวะ) */
        @keyframes pdZap {
          0%, 100% { opacity: 0; }
          8% { opacity: 1; }
          22% { opacity: 0.1; }
          38% { opacity: 1; }
          52% { opacity: 0; }
          70% { opacity: 0.9; }
          82% { opacity: 0; }
        }
        .pd-zap { animation: pdZap 0.3s steps(1) infinite; filter: drop-shadow(0 0 6px #7fd8ff) drop-shadow(0 0 14px #5ab8ff); }
        .pd-live { animation: pdLive 1.4s ease-in-out infinite; }
        .pd-bulb { animation: pdBulb 1s steps(1) infinite; }
        .pd-bulb-fast { animation-duration: 0.28s; }
        .pd-jackpot { animation: pdJackpot 0.5s ease-in-out 6; }
        /* ป้าย +N ใบใหม่ */
        .pd-toast { animation: pdToast 0.5s cubic-bezier(0.3, 1.5, 0.5, 1) both; }
        .pd-toast-out { animation: pdToastOut 0.6s ease-in forwards; }
        /* กรอบทองการ์ดผู้ถูกรางวัล: พื้นนิ่ง + แสงเรืองด้วย opacity (เบากว่า animate box-shadow / background) */
        @keyframes pdGlowOp {
          from { opacity: 0.35; }
          to { opacity: 1; }
        }
        .pd-gold-frame {
          background: linear-gradient(110deg, #b8860b, #ffe27a, #fff6c9, #ffd54a, #b8860b, #ffe27a, #b8860b);
          animation: pdSlideUp 0.8s cubic-bezier(0.22, 0.9, 0.3, 1) both;
        }
        .pd-gold-frame::before {
          content: "";
          position: absolute;
          inset: 0;
          border-radius: inherit;
          pointer-events: none;
          box-shadow: 0 0 30px 6px rgba(255, 225, 90, 0.95), 0 0 70px 14px rgba(255, 190, 0, 0.55);
          animation: pdGlowOp 1.4s ease-in-out infinite alternate;
        }
        .pd-gold-frame.pd-card-out { animation: pdCardFly 0.95s ease-in-out forwards; }
        /* การ์ดผู้ถูกรางวัล: พื้นทองนิ่ง (ไม่ animate พื้นหลัง ลดภาระการวาด) */
        .pd-row-pop { animation: pdRowPop 0.5s cubic-bezier(0.3, 1.5, 0.5, 1) both; }
        .pd-gold-card {
          background: linear-gradient(110deg, #ffc83d, #fff3b0 30%, #ffe27a 55%, #ffd54a 75%, #fff6c9);
        }
        /* รายชื่อผู้ถูกรางวัล: พื้นทองเข้ม ตัวหนังสือสีทอง */
        .pd-gold-list {
          background: linear-gradient(110deg, #5e3a00, #8a5a00 30%, #6b4200 55%, #9a6700 78%, #5e3a00);
        }
        .pd-gold-text { color: #ffe27a; text-shadow: 0 1px 0 rgba(0, 0, 0, 0.55); }
        .pd-gold-text-sub { color: #ffd54a; text-shadow: 0 1px 0 rgba(0, 0, 0, 0.55); }
        @media (prefers-reduced-motion: reduce) {
          .pd-row-pop { animation: none; }
          .pd-btn-red, .pd-btn-red::before, .pd-btn-red::after, .pd-reel-stop, .pd-strip, .pd-shake, .pd-rumble, .pd-kick-a, .pd-kick-b, .pd-batch-wrap, .pd-zap, .pd-bulb, .pd-lamp, .pd-jackpot, .pd-wash, .pd-wash::before, .pd-quake, .pd-quake-win, .pd-bokeh-dot, .pd-gold-frame::before, .pd-toast { animation: none; }
          .pd-half-l { animation: none; transform: translate(-6px, 12px) rotate(13deg); }
          .pd-half-r { animation: none; transform: translate(6px, 12px) rotate(-13deg); }
          .pd-hammer, .pd-shard, .pd-aura, .pd-boom { display: none; }
          .pd-btn-red:hover:not(:disabled), .pd-btn-red:active:not(:disabled) { transform: none; }
        }
      `}</style>

      {/* ===== พื้นหลังเบลอ ไฟร้านอาหารด้านหลัง ===== */}
      <div aria-hidden data-cave-cam className="pd-bokeh">
        {BOKEH.map((b, i) => (
          <span
            key={i}
            className="pd-bokeh-dot"
            style={{
              left: `${b.l}%`,
              top: `${b.t}%`,
              width: b.s,
              height: b.s,
              opacity: b.o,
              background: `radial-gradient(circle, ${b.c} 0%, ${b.c}66 55%, transparent 72%)`,
              animationDelay: `${b.d}s`,
            }}
          />
        ))}
      </div>

      {/* ===== ฉากตอนสุ่ม: พื้นหลังมืดจาง ๆ ให้ตู้เด่น (ขึ้น/จางตามการซูม) ===== */}
      <div
        aria-hidden
        className="pd-stage"
        style={{ opacity: zoom ? 1 : 0, transition: `opacity ${stageMs}ms ease-in-out` }}
      >
        <div className="pd-stage-dim" />
      </div>

      {caveman && <CavemanSmash m={caveman} />}
      {ticketFx && <TicketInsert m={ticketFx} />}

      {goldFlash && <div aria-hidden className={`pd-wash ${winnerClosing ? "pd-wash-out" : ""}`} />}

      {/* แสงวาบ + วงคลื่นระเบิดตอนผลออก (เล่นครั้งเดียวตอนขึ้น) */}
      {goldFlash && !winnerClosing && (
        <>
          <div aria-hidden className="pd-boom pd-boom-flash" />
          <div aria-hidden className="pd-boom pd-boom-ring" />
        </>
      )}

      <canvas ref={canvasRef} aria-hidden className="pointer-events-none fixed inset-0 z-50 h-full w-full" />

      <main
        data-cave-cam
        className={`relative z-10 mx-auto flex w-full max-w-[1800px] flex-1 flex-col px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-5 lg:min-h-0 lg:pb-4 ${
          quake ? "pd-quake" : shake ? "pd-quake-win" : ""
        }`}
      >
        <h1 className="sr-only">Lucky Draw</h1>

        {note && (
          <p role="alert" className="flex-none text-sm font-medium text-red-500">
            {note}
          </p>
        )}

        <div className="mt-3 grid flex-1 gap-5 lg:min-h-0 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] lg:gap-6">
          {/* ===== คอลัมน์ซ้าย: ตู้ slot ทรงสูง + คันโยกข้าง (ไม่เลื่อน) ===== */}
                    <div className="pd-noscroll relative z-40 flex min-w-0 flex-col pb-10 pl-16 pt-10 sm:pl-16 sm:pt-16 lg:min-h-0 lg:overflow-visible lg:pb-16 lg:pl-28 lg:pr-2 lg:pt-24">
            <div
              ref={rowRef}
              className={`mx-auto flex w-full max-w-[58rem] items-center justify-center md:pr-1 ${glow ? "pd-power-glow" : ""}`}
              style={{
                transform: zoom
                  ? `translate(${zoomT.x}px, ${zoomT.y}px) perspective(1300px) rotateY(10deg) scale(1.45)`
                  : "translate(0px, 0px) perspective(1300px) rotateY(17deg) scale(1)",
                transformOrigin: `${zoomT.ox} ${zoomT.oy}`,
                // ซูมเข้าด้วยความเร็วเดิม / ซูมกลับตำแหน่งเดิมช้าและนุ่มนวล (ease-in-out)
                transition: zoom
                  ? softStart
                    ? `transform ${TK_CAM_MS}ms cubic-bezier(0.333, 0, 0.667, 1)` // เส้นโค้งเดียวกับ ease() ของกล้อง = เคลื่อนรวดเดียว
                    : `transform ${ZOOM_IN_MS}ms cubic-bezier(0.22, 0.8, 0.24, 1)`
                  : `transform ${ZOOM_OUT_MS}ms cubic-bezier(0.45, 0.05, 0.25, 1)`,
                willChange: "transform",
              }}
            >
              <section
                aria-label="ตู้สุ่มรหัสพนักงาน"
                className={`relative min-w-0 flex-1 ${kick > 0 && (spinning || zapOn) ? (kick % 2 ? "pd-kick-a" : "pd-kick-b") : spinning ? "pd-rumble" : ""} ${
                  winner && !spinning ? "pd-jackpot" : ""
                } ${power ? "pd-power" : ""}`}
                style={
                  spinning || zapOn
                    ? ({
                        // ตอนเครื่องทำงาน: สั่นเบา ๆ ต่อเนื่อง / ตอนเลขหยุด: สะดุ้งแรงขึ้นตามหลัก (zapOn)
                        "--amp": 2 + heat * 2.2,
                        "--ramp": 1.5 + heat * 0.3,
                        "--spd": `${Math.max(0.2, 0.3 - heat * 0.01)}s`,
                        filter: zapOn
                          ? `drop-shadow(0 0 ${4 + heat * 4}px rgba(120, 205, 255, ${Math.min(0.9, 0.3 + heat * 0.09)}))`
                          : undefined,
                      } as CSSProperties)
                    : undefined
                }
              >
                {/* ไฟรั่วออกจากตัวตู้ตอนสุ่ม: ยิ่งหลักหลัง/ยิ่งใกล้ตู้ม ยิ่งเยอะและใหญ่ */}
                {zapOn && (
                  <div aria-hidden className="pointer-events-none absolute -inset-4 z-30">
                    {BOLTS.slice(0, Math.min(BOLTS.length, 2 + heat * 2)).map((b, i) => (
                      <svg
                        key={i}
                        viewBox="0 0 40 80"
                        className="pd-zap absolute"
                        style={{
                          left: `${b.l}%`,
                          top: `${b.t}%`,
                          width: 26 + heat * 4,
                          height: (26 + heat * 4) * 2,
                          transform: `rotate(${b.r}deg)`,
                          animationDelay: `${b.d}s`,
                          animationDuration: `${b.u}s`,
                        }}
                      >
                        <polyline
                          points="20,0 9,24 23,34 6,60 21,70 14,80"
                          fill="none"
                          stroke="#7fd8ff"
                          strokeWidth="7"
                          strokeLinejoin="round"
                          opacity="0.45"
                        />
                        <polyline
                          points="20,0 9,24 23,34 6,60 21,70 14,80"
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="2.5"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ))}
                  </div>
                )}
                {/* โลโก้ใหญ่บนหัวตู้ (กึ่งกลาง ลดระดับลงมาซ้อนหัวตู้มากขึ้น) */}
                <Logo
                  className="left-1/2 -top-[1.5rem] -translate-x-1/2 sm:-top-[3.5rem] lg:-top-[5.5rem]"
                  imgClassName="h-20 sm:h-28 lg:h-36"
                />
                {/* ===== หัวตู้: ป้ายโค้ง + หลอดไฟ ===== */}
                <div className="pd-gold pd-crown rounded-b-xl rounded-t-[2.8rem] p-1.5">
                  <div className="pd-marquee relative rounded-b-lg rounded-t-[2.4rem] px-3 pb-3 pt-3 text-center">
                    <div aria-hidden className="flex justify-between px-2">
                      {Array.from({ length: BULBS }).map((_, i) => (
                        <span
                          key={i}
                          className={`pd-bulb h-2 w-2 rounded-full sm:h-2.5 sm:w-2.5 ${spinning ? "pd-bulb-fast" : ""}`}
                          style={{ animationDelay: i % 2 ? "0s" : "-0.5s" }}
                        />
                      ))}
                    </div>
                    <p className="pd-title mt-2 text-4xl font-extrabold tracking-[0.12em] sm:text-5xl lg:text-6xl">
                      LUCKY DRAW
                    </p>
                    <div className="pd-plate-green mx-auto mt-2 w-fit rounded-full border-2 border-[#ffd54a] px-6 py-0.5 text-xs font-extrabold tracking-[0.3em] text-[#fff6c9] sm:text-sm">
                      ลุ้นของรางวัล
                    </div>
                  </div>
                </div>

                {/* ===== ตัวตู้สีแดง ===== */}
                <div className="pd-body mt-3 flex flex-col gap-4 rounded-[1.8rem] p-3 sm:gap-5 sm:rounded-[2.2rem] sm:p-5">
                  {/* หน้าต่างวงล้อ */}
                  <div className="pd-gold rounded-[1.4rem] p-1.5 sm:p-2">
                    <div ref={winRef} className="pd-bezel rounded-[1.1rem] p-2 sm:p-3">
                      <p className="pb-1.5 text-center text-[10px] font-bold tracking-widest text-[#ffd54a] sm:text-xs">
                        รหัสพนักงาน
                      </p>
                      <div className="flex gap-2 sm:gap-3" aria-live="polite">
                        {digits.map((d, i) => {
                          const rolling = spinning && !stopped[i];
                          return (
                            <div
                              key={i}
                              className={`pd-digit pd-reel relative min-w-0 flex-1 overflow-hidden rounded-lg font-extrabold text-black sm:rounded-xl ${
                                stopped[i] ? "ring-2 ring-[#ffd54a] sm:ring-4" : ""
                              }`}
                              style={{ aspectRatio: "3 / 4.2" }}
                            >
                              {rolling ? (
                                <div
                                  className="pd-strip pd-num3d absolute inset-x-0 top-0 flex flex-col"
                                  style={{
                                    height: `${STRIP.length * 100}%`,
                                    animationDuration: `${(STRIP_STEPS + i * STRIP_STEPS_ADD) / STRIP_FPS}s`,
                                    animationTimingFunction: `steps(${STRIP_STEPS + i * STRIP_STEPS_ADD})`,
                                    animationDelay: `-${(i * 4) / STRIP_FPS}s`,
                                  }}
                                >
                                  {STRIP.map((n, k) => (
                                    <span
                                      key={k}
                                      className="flex items-center justify-center leading-none"
                                      style={{ height: `${100 / STRIP.length}%` }}
                                    >
                                      {n}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span
                                  className={`absolute inset-0 flex items-center justify-center leading-none ${
                                    stopped[i] ? "pd-reel-stop" : ""
                                  } ${d === "-" ? "text-black/25" : "pd-num3d"}`}
                                >
                                  {d}
                                </span>
                              )}
                              {/* เงาโค้งแบบวงล้อทรงกระบอก */}
                              <span aria-hidden className="pd-drum pointer-events-none absolute inset-0" />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* ไฟกลมใต้หน้าต่าง + ช่องสอดตั๋วฝั่งขวา */}
                  <div aria-hidden className="relative flex justify-center gap-3 sm:gap-4">
                    {["#35d6e0", "#ffe27a", "#7dff6b", "#ff7ad9", "#35d6e0"].map((c, i) => (
                      <span
                        key={i}
                        className={`pd-lamp h-3.5 w-3.5 rounded-full border-2 border-[#8f0f1a] sm:h-4 sm:w-4 ${
                          spinning ? "pd-lamp-fast" : ""
                        }`}
                        style={{ background: c, animationDelay: i % 2 ? "0s" : "-0.6s" }}
                      />
                    ))}
                    <div className="pd-tk-slot absolute left-[calc(50%+4.75rem)] right-1 top-1/2 ml-auto max-w-[12rem] -translate-y-1/2 rounded-full p-1 sm:left-[calc(50%+6rem)] sm:right-2">
                      <div className="relative h-1.5 rounded-full bg-[#12030a] sm:h-2">
                        {/* ปลายช่อง (ใช้วัดตำแหน่งตอนตั๋วสอดเข้า) */}
                        <span ref={slotLRef} className="absolute left-0 top-1/2 h-0 w-0" />
                        <span ref={slotRRef} className="absolute left-full top-1/2 h-0 w-0" />
                      </div>
                    </div>
                  </div>

                  {/* แผงปุ่มควบคุม */}
                  <div className="pd-gold rounded-[1.6rem] p-1">
                    <div className="pd-tray rounded-[1.4rem] p-3 sm:p-4">
                      <div aria-hidden className="mb-3 flex justify-center gap-2 sm:gap-3">
                        <span className="pd-key h-2.5 w-12 rounded-sm bg-[#35d6e0] sm:w-16" />
                        <span className="pd-key h-2.5 w-12 rounded-sm bg-[#ffe0a0] sm:w-16" />
                        <span className="pd-key h-2.5 w-12 rounded-sm bg-[#ff9a9a] sm:w-16" />
                        <span className="pd-key h-2.5 w-12 rounded-sm bg-[#ffb0e0] sm:w-16" />
                      </div>

                      {/* จำนวนที่เหลือ (ซ้าย) + ปุ่มเริ่มสุ่ม — เว้นระยะกว้างกันชน/ซ้อนกับปุ่ม (รวมตอน hover ขยาย + เงาด้านซ้าย) */}
                      <div className="flex items-center justify-center gap-8 sm:gap-14">
                        <div className="pd-oval flex flex-none flex-col items-center rounded-[50%] px-5 py-1.5 sm:min-w-[7.5rem] sm:px-7">
                          <span className="text-[10px] font-bold tracking-widest text-[#8f0f1a]">เหลือ</span>
                          <span className="font-mono text-3xl font-extrabold leading-none text-[#e0243c] [text-shadow:0_2px_0_#fff0b0,0_3px_0_#b27d00] sm:text-4xl">
                            <span aria-hidden className="pd-live mr-1 align-middle text-sm text-green-600">
                              ●
                            </span>
                            {total}
                          </span>
                          <span className="text-[10px] font-bold tracking-widest text-[#8f0f1a]">ใบ</span>
                        </div>

                        <div ref={btnRef} className="relative min-w-[9rem] max-w-[15rem] flex-1">
                          <button
                            type="button"
                            onClick={pressSpin}
                            disabled={spinning || total === 0}
                            className={`pd-btn-red relative min-h-14 w-full overflow-hidden rounded-2xl text-lg font-extrabold disabled:cursor-not-allowed sm:min-h-16 sm:text-xl ${
                              spinning && !softStart ? "opacity-0" : ""
                            }`}
                          >
                            {btnLabel}
                          </button>

                          {/* ปุ่มหักเป็น 2 ท่อน (แสดงระหว่างสุ่ม พอสุ่มเสร็จกลับเป็นปุ่มปกติ) */}
                          {spinning && !softStart && (
                            <div aria-hidden className="pointer-events-none absolute inset-0">
                              <div className="pd-half-wrap pd-half-l">
                                <div className="pd-half-face text-lg font-extrabold sm:text-xl">{btnLabel}</div>
                              </div>
                              <div className="pd-half-wrap pd-half-r">
                                <div className="pd-half-face text-lg font-extrabold sm:text-xl">{btnLabel}</div>
                              </div>
                            </div>
                          )}

                          {/* เศษปุ่มที่แตกกระจายตอนค้อนกระทบ */}
                          {quake && (
                            <div aria-hidden className="pointer-events-none absolute inset-0 z-20">
                              <span className="pd-flash" />
                              {[0, 120, 240].map((ms) => (
                                <span key={ms} className="pd-aura" style={{ animationDelay: `${ms}ms` }} />
                              ))}
                              {SHARDS.map((p, i) => (
                                <span
                                  key={i}
                                  className="pd-shard"
                                  style={
                                    {
                                      "--dx": `${p.x}px`,
                                      "--dy": `${p.y}px`,
                                      "--dr": `${p.r}deg`,
                                      width: p.s,
                                      height: p.s,
                                      background: i % 2 ? "#ff4b4b" : "#c0262d",
                                    } as CSSProperties
                                  }
                                />
                              ))}
                            </div>
                          )}

                          {/* ค้อนทุบปุ่ม */}
                          {hammer && (
                            <div aria-hidden className="pd-hammer">
                              <span className="pd-hammer-loop" />
                              <span className="pd-hammer-handle" />
                              <span className="pd-hammer-head" />
                            </div>
                          )}
                        </div>

                        {/* ปุ่มตั้งค่า: เลือกสุ่มทีเดียวกี่คน */}
                        <div className="relative flex-none">
                          <button
                            type="button"
                            onClick={() => setShowSettings((v) => !v)}
                            disabled={spinning || hammer || !!caveman || !!ticketFx}
                            aria-label="ตั้งค่าจำนวนผู้ถูกรางวัลต่อการสุ่ม"
                            aria-expanded={showSettings}
                            className="pd-gold relative flex h-12 w-12 items-center justify-center rounded-full text-[#8f0f1a] transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-50 sm:h-14 sm:w-14"
                          >
                            <svg
                              viewBox="0 0 24 24"
                              className="h-6 w-6 sm:h-7 sm:w-7"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden
                            >
                              <circle cx="12" cy="12" r="3.2" />
                              <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
                            </svg>
                            {batch > 1 && (
                              <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-[#e0243c] px-1 text-center text-[11px] font-extrabold leading-5 text-white ring-2 ring-[#ffe27a]">
                                {Math.min(batch, maxBatch)}
                              </span>
                            )}
                          </button>

                          {showSettings && (
                            <div
                              role="dialog"
                              aria-label="ตั้งค่าการสุ่ม"
                              className="absolute bottom-full right-0 z-40 mb-3 w-64 rounded-2xl border-2 border-[#ffc83d] bg-[#2a0a12] p-4 text-white shadow-[0_8px_0_rgba(0,0,0,0.4)]"
                            >
                              <p className="text-sm font-extrabold text-[#ffe27a]">สุ่มทีเดียวกี่คน</p>
                              <div className="mt-3 flex items-center justify-center gap-4">
                                <button
                                  type="button"
                                  onClick={() => setBatch((n) => Math.max(1, Math.min(n, maxBatch) - 1))}
                                  disabled={batch <= 1}
                                  aria-label="ลดจำนวน"
                                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-xl font-extrabold text-black transition active:scale-90 disabled:opacity-40"
                                >
                                  −
                                </button>
                                <span className="min-w-12 text-center font-mono text-4xl font-extrabold">
                                  {Math.min(batch, maxBatch)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setBatch((n) => Math.min(maxBatch, Math.min(n, maxBatch) + 1))}
                                  disabled={Math.min(batch, maxBatch) >= maxBatch}
                                  aria-label="เพิ่มจำนวน"
                                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ffc83d] text-xl font-extrabold text-black transition active:scale-90 disabled:opacity-40"
                                >
                                  +
                                </button>
                              </div>
                              <div className="mt-3 flex flex-wrap justify-center gap-1">
                                {[1, 3, 5, 10, 20].map((n) => (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() => setBatch(Math.min(n, maxBatch))}
                                    className={`min-w-10 rounded-full border px-3 py-1 text-sm font-bold transition active:scale-95 ${
                                      Math.min(batch, maxBatch) === n
                                        ? "border-[#ffc83d] bg-[#ffc83d] text-[#2a0a12]"
                                        : "border-white/30 text-white/80"
                                    }`}
                                  >
                                    {n}
                                  </button>
                                ))}
                              </div>
                              <p className="mt-3 text-center text-[11px] text-white/60">
                                {Math.min(batch, maxBatch) > 1
                                  ? `กดสุ่มครั้งเดียว ได้ ${Math.min(batch, maxBatch)} รายชื่อพร้อมกัน`
                                  : "สุ่มทีละคน (เลขหยุดทีละหลัก)"}
                                {" · "}สูงสุด {maxBatch}
                              </p>
                              <button
                                type="button"
                                onClick={() => setShowSettings(false)}
                                className="mt-3 w-full rounded-xl bg-[#ffc83d] py-2 text-sm font-extrabold text-[#2a0a12] transition active:scale-95"
                              >
                                บันทึก (N)
                              </button>
                              <p className="mt-2 text-center text-[11px] text-white/60">กด ↑ ↓ เพื่อปรับจำนวน</p>
                            </div>
                          )}
                        </div>
                      </div>

                      <div aria-hidden className="mt-4 flex gap-2">
                        <span className="h-2.5 flex-1 rounded-full bg-[#ff4fc0] shadow-[0_3px_0_#a02d82]" />
                        <span className="h-2.5 flex-1 rounded-full bg-[#ff4fc0] shadow-[0_3px_0_#a02d82]" />
                        <span className="h-2.5 flex-1 rounded-full bg-[#ffb347] shadow-[0_3px_0_#b27019]" />
                        <span className="h-2.5 flex-1 rounded-full bg-[#ff4fc0] shadow-[0_3px_0_#a02d82]" />
                      </div>
                    </div>
                  </div>

                  {/* แผงผู้ถูกรางวัลล่าสุด (แสดงหลังปิดการ์ดผู้ถูกรางวัล) */}
                  <div className="pd-gold rounded-[1.6rem] p-1">
                    <div className="pd-count-plate rounded-[1.4rem] p-2 sm:p-2.5">
                      {latest && !winner ? (
                        <div
                          key={latest.code}
                          className="pd-gold-card pd-row-pop flex items-center gap-4 rounded-[1.1rem] border-2 border-[#fff3b0] px-4 py-3 shadow-[0_4px_0_#b27d00] [text-shadow:0_1px_0_rgba(255,255,255,0.45)] sm:gap-5 sm:px-5 sm:py-4"
                        >
                          <WinnerAvatar
                            w={latest}
                            className="h-16 w-16 text-3xl ring-2 ring-white/80 sm:h-20 sm:w-20 sm:text-4xl"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xl font-extrabold text-[#5a3500] sm:text-2xl">{latest.name}</p>
                            {(latest.company || latest.department) && (
                              <p className="truncate text-sm font-bold text-[#7a4b00]">
                                {[latest.company, latest.department].filter(Boolean).join(" · ")}
                              </p>
                            )}
                            <p className="font-mono text-sm font-semibold text-[#7a4b00]">{latest.empCode}</p>
                          </div>
                        </div>
                      ) : (
                        <p className="rounded-2xl border border-dashed border-white/20 py-5 text-center text-sm text-white/50">
                          {winner ? "กำลังประกาศผล..." : "ยังไม่มีผู้ถูกรางวัล"}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* ช่องหยอดเหรียญ + ถาดรับรางวัล */}
                  <div aria-hidden className="flex items-center justify-between gap-3">
                    <div className="pd-gold flex h-9 w-20 flex-none items-center justify-center rounded-lg sm:w-24">
                      <span className="pd-slot h-1.5 w-10 rounded-full" />
                    </div>
                    <div className="pd-slot h-9 flex-1 rounded-b-2xl rounded-t-md border-b-4 border-[#ffc83d]" />
                  </div>

                  {idle && (
                    <p className="text-center text-[11px] text-white/80 sm:text-xs">
                      กดปุ่ม{`"เริ่มสุ่ม"`}
                      <span className="hidden md:inline"> หรือดึงคันโยกด้านขวา</span> หรือกด Space / Enter เพื่อสุ่มผู้ถูกรางวัล
                    </p>
                  )}
                </div>

                {/* ฐานตู้ */}
                <div aria-hidden className="pd-gold mx-3 mt-2 h-5 rounded-b-[1.5rem] sm:mx-6" />
                <div aria-hidden className="pd-foot mt-2 h-4 rounded-b-2xl" />
                <div aria-hidden className="pd-podium -mx-3 mt-6 h-9 rounded-t-xl border-t-4 border-[#ffd54a] sm:-mx-6 sm:h-12" />
                <div aria-hidden className="pd-podium -mx-6 h-9 border-t-2 border-[#ffd54a]/60 sm:-mx-12 sm:h-14" />
                <div aria-hidden className="pd-gold -mx-8 h-3 rounded-b-md sm:-mx-16" />
                <div aria-hidden className="mx-auto -mt-1 h-6 w-[115%] -translate-x-[6.5%] rounded-[50%] bg-black/45 blur-xl" />
              </section>

              {/* ===== คันโยกข้างตู้ (แสดงตั้งแต่จอ md ขึ้นไป) ===== */}
              <button
                type="button"
                onClick={pressSpin}
                disabled={spinning || total === 0}
                aria-label="ดึงคันโยกเพื่อสุ่ม"
                className="relative hidden h-56 w-16 shrink-0 flex-col items-center justify-start self-center disabled:cursor-not-allowed disabled:opacity-60 md:flex"
              >
                <span aria-hidden className="pd-gold absolute -left-1 top-[6.4rem] h-5 w-6 rounded-r-md" />
                <span
                  className="pd-ball h-11 w-11 rounded-full transition-transform duration-300"
                  style={{ transform: spinning ? "translateY(96px)" : "translateY(0)" }}
                />
                <span
                  className="pd-stick -mt-1 w-3 rounded-full transition-all duration-300"
                  style={{ height: spinning ? 8 : 104, transform: spinning ? "translateY(96px)" : "translateY(0)" }}
                />
                <span className="pd-gold mt-auto h-7 w-11 rounded-md" />
              </button>
            </div>
          </div>

          {/* ===== คอลัมน์ขวา: โหลตั๋ว + ประวัติ (หรี่ลงตอนสุ่ม ให้ตู้เด่นขึ้น) ===== */}
          <div className="relative flex min-w-0 flex-col gap-6 lg:min-h-0">
            {/* แผ่นดำโปร่งใสหรี่คอลัมน์ตอนสุ่ม (แทน filter: brightness ซึ่งหนักเมื่อมีรายชื่อเยอะ — เปลี่ยนแค่ opacity) */}
            <div
              aria-hidden
              className="pointer-events-none absolute -inset-4 z-30 rounded-3xl bg-black"
              style={{ opacity: zoom ? 0.65 : 0, transition: `opacity ${stageMs}ms ease-in-out`, willChange: "opacity" }}
            />
            {/* ===== โหลตั๋ว ===== */}
            <section aria-label="โหลตั๋ว Lucky Draw" className="flex flex-none flex-col items-center">
              <div className={`pd-gold h-4 w-40 rounded-t-xl sm:w-52 ${ticketFx ? "pd-lid-open" : ""}`} />
              <div className="relative w-full max-w-lg">
                <div
                  ref={jarRef}
                  className="pd-jar relative h-64 w-full overflow-hidden rounded-b-[3rem] rounded-t-2xl border-4 border-white/30 lg:h-[36vh] lg:min-h-[15rem]"
                  style={{ containerType: "inline-size" }}
                >
                  {shown.map((t, idx) => {
                    const s = ticketStyle(t.code, idx, shown.length);
                    // ตั๋วที่เพิ่งเข้าโหล (admin เพิ่งอนุมัติ): หล่นเป็นชุด ๆ หน่วงทีละใบ + เรืองแสง แล้วถอดแอนิเมชันออกเมื่อจบ (เหมือนหน้า display)
                    // ตั๋วที่อยู่ตั้งแต่เปิดหน้า: หล่นตามจังหวะสุ่ม แล้วถอดแอนิเมชันออกเมื่อจบเช่นกัน
                    const settled = settledRef.current.has(t.code);
                    const isNew = !settled && dropRef.current.has(t.code);
                    const delay = isNew ? (delayRef.current.get(t.code) ?? 0) : s.delay;
                    const anim = settled
                      ? "none"
                      : `pdDrop ${s.dur}s cubic-bezier(.3,1.2,.5,1) ${delay.toFixed(2)}s both${
                          isNew ? `, pdNewGlow 1.8s ease-out ${delay.toFixed(2)}s both` : ""
                        }`;
                    return (
                      <div
                        key={t.code}
                        onAnimationEnd={(e) => {
                          if (e.target !== e.currentTarget) return;
                          // ตั๋วใหม่จบที่แอนิเมชันเรืองแสง (ยาวกว่า) / ตั๋วเดิมจบที่แอนิเมชันหล่น
                          if (e.animationName !== (isNew ? "pdNewGlow" : "pdDrop")) return;
                          settledRef.current.add(t.code);
                          dropRef.current.delete(t.code);
                          delayRef.current.delete(t.code);
                          e.currentTarget.style.animation = "none";
                        }}
                        className="pd-ticket absolute flex flex-col items-center justify-center font-bold leading-none"
                        style={
                          {
                            left: `${s.left}%`,
                            bottom: `${s.bottom}%`,
                            width: `${TICKET_W}%`,
                            aspectRatio: "56 / 36",
                            fontSize: "2cqw",
                            "--rot": `${s.rot}deg`,
                            transform: `rotate(${s.rot}deg)`, // ท่านิ่งหลังถอดแอนิเมชัน
                            animation: anim,
                            // ตั๋วเพิ่ม/ลด ตำแหน่งจะค่อย ๆ เลื่อนจัดกองใหม่อย่างนุ่มนวล
                            transition: "left 0.6s ease, bottom 0.6s ease",
                          } as CSSProperties
                        }
                      >
                        <span>LUCKY</span>
                        <span>DRAW</span>
                        <span className="font-mono opacity-90" style={{ fontSize: "1.5cqw", marginTop: "0.15cqw" }}>
                          {t.empCode}
                        </span>
                      </div>
                    );
                  })}
                  {total === 0 && (
                    <p className="absolute inset-0 flex items-center justify-center text-sm text-white/50">โหลว่างเปล่า</p>
                  )}

                  {/* ป้าย +N ใบใหม่ เมื่อมีตั๋วใหม่ร่วงเข้าโหล (ครบเวลาแล้วจางหายนุ่ม ๆ) */}
                  {toast && (
                    <div
                      key={toast.id}
                      aria-live="polite"
                      className={`${
                        toast.out ? "pd-toast-out" : "pd-toast"
                      } pointer-events-none absolute left-1/2 z-30 whitespace-nowrap rounded-full bg-[#58cc02] font-extrabold text-white`}
                      style={{
                        bottom: "42%",
                        fontSize: "6cqw",
                        padding: "1cqw 5cqw",
                        border: "0.6cqw solid #fff6c9",
                        boxShadow: "0 1cqw 0 #3a8f00, 0 0 5cqw rgba(125, 255, 107, 0.6)",
                      }}
                    >
                      +{toast.n} ใบใหม่
                    </div>
                  )}

                  {/* แสงสะท้อนบนแก้วโหล */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-14 left-3 top-4 w-3 rounded-full bg-white/15 blur-[1px]"
                  />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-20 left-8 top-10 w-1 rounded-full bg-white/10"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-3 text-center">
                    <span className="rounded-full bg-black/60 px-4 py-1.5 text-sm font-bold">
                      <span aria-hidden className="pd-live mr-1.5 text-green-400">
                        ●
                      </span>
                      เหลือ {total} ใบ
                    </span>
                  </div>
                </div>

                {/* โลโก้มุมโหลตั๋ว (อยู่นอก overflow-hidden ของโหล จะได้ไม่โดนตัด) */}
                <Logo className="-right-4 -top-3 rotate-[12deg]" imgClassName="h-16 sm:h-20 lg:h-24" />
              </div>
            </section>

            {/* ===== ประวัติผู้ถูกรางวัล ===== */}
            <section ref={winnerListRef} aria-label="ผู้ถูกรางวัลแล้ว" className="flex min-h-0 flex-1 flex-col">
              <h2 className="flex-none text-lg font-bold">ผู้ถูกรางวัลแล้ว ({winnersTotal})</h2>
              {winners.length === 0 ? (
                <p className="mt-3 rounded-2xl border border-dashed border-white/20 p-5 text-center text-sm text-white/50">
                  ยังไม่มีผู้ถูกรางวัล
                </p>
              ) : (
                <>
                  <WinnerRows winners={winners} total={winnersTotal} hiddenCodes={hiddenCodes} popCodes={popCodes} />
                  {winnersTotal > winners.length && (
                    <p className="flex-none pt-2 text-center text-xs text-white/50">
                      แสดงล่าสุด {winners.length} จาก {winnersTotal} คน
                    </p>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </main>

      {/* ===== ผู้ถูกรางวัล (การ์ดลอยเหนือหน้า เลื่อนขึ้นจากด้านล่าง กด Space/Enter หรือปุ่มปิดแล้วเลื่อนลง) ===== */}
      {winner && !spinning && bn > 1 && (
        <section
          ref={winnerCardRef}
          aria-label="ผู้ถูกรางวัลทั้งหมด"
          className={`pd-batch-wrap fixed inset-3 z-[46] mx-auto flex max-w-[1800px] flex-col ${winnerClosing ? "pd-card-out" : ""}`}
        >
          <div className="mb-2 flex flex-none items-center justify-between gap-3 px-2">
            <p className="text-lg font-extrabold tracking-widest text-[#ffe27a] [text-shadow:0_2px_6px_rgba(0,0,0,0.7)] sm:text-2xl">
              ยินดีด้วย! ผู้ถูกรางวัล {bn} คน
            </p>
            <button
              type="button"
              onClick={closeWinner}
              disabled={winnerClosing}
              className="min-h-9 rounded-full border-2 border-[#6b4200]/60 bg-[#ffe27a] px-4 text-xs font-bold text-[#5a3500] sm:text-sm"
            >
              ปิด (Enter)
            </button>
          </div>

          {/* การ์ดย่อ/ขยายตามพื้นที่จอ ตัวหนังสือและรูปอิงขนาดการ์ด (cqh/cqw) */}
          <div className={`flex min-h-0 flex-1 ${dense ? "flex-col" : "pd-batch-area items-center justify-center"}`}>
            <div
              className={
                dense
                  ? "pd-batch-dense grid min-h-0 flex-1 gap-2 overflow-hidden p-1 sm:gap-3"
                  : "pd-batch-grid flex w-full flex-wrap content-center justify-center"
              }
              style={gridVars}
            >
              {batchWin.map((b, i) => (
                <div
                  key={b.code}
                  className={`${dense ? "min-h-0 min-w-0" : "pd-batch-card"} pd-gold-card relative overflow-hidden rounded-xl shadow-[0_4px_0_rgba(0,0,0,0.35)] [text-shadow:0_1px_0_rgba(255,255,255,0.45)]`}
                >
                  <span
                    className={`absolute flex items-center justify-center rounded-full bg-[#5a3500] font-extrabold leading-none text-[#ffe27a] ${
                      dense
                        ? "left-1.5 top-1.5 h-5 w-5 text-[10px] sm:h-6 sm:w-6 sm:text-xs"
                        : "left-[2cqw] top-[2cqw] h-[14cqh] w-[14cqh] text-[length:8cqh]"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <div className="flex h-full items-center gap-[3cqw] px-[4cqw]">
                    <WinnerAvatar
                      eager w={b}
                      className="h-[min(62cqh,34cqw)] w-[min(62cqh,34cqw)] text-[length:min(30cqh,16cqw)] ring-2 ring-white/80"
                    />
                    <div className="min-w-0 flex-1 text-left">
                      <p className="line-clamp-2 break-words text-[length:min(13cqh,7.5cqw)] font-extrabold leading-tight text-[#5a3500]">
                        {b.name}
                      </p>
                      {(b.company || b.department) && (
                        <p className="mt-[1cqh] truncate text-[length:min(8cqh,4.5cqw)] font-bold text-[#7a4b00]">
                          {[b.company, b.department].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      <p className="mt-[1cqh] truncate font-mono text-[length:min(9cqh,5cqw)] font-extrabold text-[#5a3500]">
                        {b.empCode}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {winner && !spinning && bn <= 1 && (
        <section
          ref={winnerCardRef}
          aria-label="ผู้ถูกรางวัล"
          className={`pd-gold-frame fixed inset-x-3 bottom-4 z-[46] mx-auto max-w-3xl rounded-[2rem] p-1.5 sm:bottom-6 ${
            winnerClosing ? "pd-card-out" : ""
          }`}
        >
          {/* ป้ายไฟรอบการ์ด (ดวงไฟกระพริบแบบเดียวกับหัวตู้) */}
          <div className="pd-marquee rounded-[1.7rem] px-3 py-3 sm:px-4 sm:py-4">
            <div aria-hidden className="flex justify-between px-2">
              {Array.from({ length: WIN_BULBS_X }).map((_, i) => (
                <span
                  key={i}
                  className="pd-bulb pd-bulb-fast h-2.5 w-2.5 rounded-full sm:h-3 sm:w-3"
                  style={{ animationDelay: i % 2 ? "0s" : "-0.14s" }}
                />
              ))}
            </div>

            <div className="my-2.5 flex items-stretch gap-2.5 sm:my-3 sm:gap-3">
              <div aria-hidden className="flex flex-col justify-between py-1">
                {Array.from({ length: WIN_BULBS_Y }).map((_, i) => (
                  <span
                    key={i}
                    className="pd-bulb pd-bulb-fast h-2.5 w-2.5 rounded-full sm:h-3 sm:w-3"
                    style={{ animationDelay: i % 2 ? "0s" : "-0.14s" }}
                  />
                ))}
              </div>

              <div className="pd-gold-card relative min-w-0 flex-1 rounded-[1.3rem] px-4 pb-5 pt-4 [text-shadow:0_1px_0_rgba(255,255,255,0.45)] sm:px-6 sm:pb-6 sm:pt-5">
                <button
                  type="button"
                  onClick={closeWinner}
                  disabled={winnerClosing}
                  className="absolute right-3 top-3 min-h-9 rounded-full border-2 border-[#6b4200]/60 bg-white/30 px-4 text-xs font-bold text-[#5a3500] sm:text-sm"
                >
                  ปิด (Enter)
                </button>
                <p className="pr-28 text-sm font-extrabold tracking-widest text-[#7a4b00] sm:text-base">
                  ยินดีด้วย! ผู้ถูกรางวัล
                </p>
                <div className="mt-4 flex items-center gap-5 sm:gap-7">
                  <WinnerAvatar
                    eager w={winner}
                    className="h-24 w-24 text-5xl ring-4 ring-white/80 sm:h-36 sm:w-36 sm:text-7xl"
                  />
                  <div className="min-w-0 flex-1 text-left">
                    <p className="break-words text-3xl font-extrabold leading-tight text-[#5a3500] sm:text-5xl">
                      {winner.name}
                    </p>
                    {(winner.company || winner.department) && (
                      <p className="mt-1.5 break-words text-base font-bold text-[#7a4b00] sm:text-xl">
                        {[winner.company, winner.department].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    <p className="mt-1.5 text-base font-semibold text-[#7a4b00] sm:text-xl">
                      รหัสพนักงาน <span className="font-mono font-extrabold text-[#5a3500]">{winner.empCode}</span>
                    </p>
                    <p className="mt-0.5 break-all font-mono text-xs text-[#7a4b00]/70">{winner.code}</p>
                  </div>
                </div>
              </div>

              <div aria-hidden className="flex flex-col justify-between py-1">
                {Array.from({ length: WIN_BULBS_Y }).map((_, i) => (
                  <span
                    key={i}
                    className="pd-bulb pd-bulb-fast h-2.5 w-2.5 rounded-full sm:h-3 sm:w-3"
                    style={{ animationDelay: i % 2 ? "-0.14s" : "0s" }}
                  />
                ))}
              </div>
            </div>

            <div aria-hidden className="flex justify-between px-2">
              {Array.from({ length: WIN_BULBS_X }).map((_, i) => (
                <span
                  key={i}
                  className="pd-bulb pd-bulb-fast h-2.5 w-2.5 rounded-full sm:h-3 sm:w-3"
                  style={{ animationDelay: i % 2 ? "-0.14s" : "0s" }}
                />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}