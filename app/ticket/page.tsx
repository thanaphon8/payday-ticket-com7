"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

type Gate = "loading" | "locked" | "ok";
type ResultKind = "ok" | "duplicate" | "wrong_type" | "invalid";
type BoothInfo = { id: string; name: string; kind: "play" | "paper" };
type ScanResult = {
  result: ResultKind;
  code: string;
  name?: string;
  phone?: string;
  usedAt?: string;
  usedByName?: string;
  price?: number;
  msg?: string;
};
// result "cash" = รายการเงินสดที่รับหน้างาน (code = CASH-XXXXXXXX, price = จำนวนเงิน)
type HistoryRow = { code: string; result: ResultKind | "cash"; name?: string; at: string; price?: number; undone?: boolean };
type HistFilter = "all" | "barcode" | "cash";
type Totals = { okCount: number; okAmount: number; cashCount: number; cashAmount: number };

type BarcodeDetectorLike = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type BarcodeDetectorCtor = {
  new (opts?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
};
type TrackCaps = { zoom?: { min: number; max: number; step?: number }; focusMode?: string[] };

const COOLDOWN_MS = 4000; // รหัสเดิมยิงซ้ำภายในกี่ ms ให้ข้าม (กันกล้องอ่านซ้ำรัว ๆ)
const CONFIRM_READS = 2; // กล้องต้องอ่านรหัสเดิมกี่ครั้งติดกันก่อนส่งเซิร์ฟเวอร์ (กันอ่านผิด)
const CONFIRM_WINDOW_MS = 1500; // ช่วงเวลาที่นับว่า "อ่านติดกัน"
const SCAN_INTERVAL_MS = 90; // ความถี่อ่านบาร์โค้ดของ BarcodeDetector
const CODE_RE = /^PD-B[TP]-[A-Z0-9]{4,16}$/; // รูปแบบรหัสตั๋ว (ใช้กรองเฉพาะการสแกนด้วยกล้อง)
const CASH_QUICK = [50, 100, 150, 200, 250, 300]; // ปุ่มจำนวนเงินสดด่วน
const CASH_MAX = 100000; // เงินสดสูงสุดต่อรายการ (ตรงกับฝั่งเซิร์ฟเวอร์)
const HIST_PAGE = 30; // จำนวนรายการประวัติต่อหน้า
const HIST_REFRESH_MS = 30000; // รีเฟรชประวัติอัตโนมัติ (เห็นรายการจากเครื่องอื่นของซุ้มเดียวกัน)
const STALL_CHECK_MS = 2500; // เช็กว่าภาพกล้องค้างหรือไม่
const PHONE_MAX_SIDE = 768; // จอด้านสั้นเล็กกว่านี้ + จอสัมผัส = มือถือ
const WIDE_MIN = 1024; // จอกว้างเท่านี้ขึ้นไป = เลย์เอาต์ 2 คอลัมน์ (คอมพิวเตอร์)
const LAND_MIN = 560; // มือถือ/จอที่หันแนวนอนและกว้างเท่านี้ขึ้นไป = เลย์เอาต์ 2 คอลัมน์เหมือนคอมพิวเตอร์
const COINS_SRC = "/sound/coins.mp3"; // เสียงตอนยิงผ่าน / รับเงินสดสำเร็จ
const PAPER_SRC = "/sound/paper.mp3"; // เสียงตอนยิงบาร์โค้ดตั๋วกระดาษผ่าน (ซุ้มตั๋วกระดาษเท่านั้น)

const META: Record<ResultKind, { title: string; sub: string; bg: string }> = {
  ok: { title: "ผ่าน", sub: "ตัดตั๋วแล้ว", bg: "bg-green-600" },
  duplicate: { title: "ตั๋วนี้ใช้แล้ว", sub: "ห้ามให้ผ่าน", bg: "bg-red-600" },
  wrong_type: { title: "ตั๋วผิดประเภท", sub: "ตั๋วประเภทนี้ยิงที่นี่ไม่ได้", bg: "bg-amber-500" },
  invalid: { title: "ไม่พบตั๋ว", sub: "รหัสไม่ถูกต้อง", bg: "bg-red-600" },
};

const FILTERS: { key: HistFilter; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  { key: "barcode", label: "บาร์โค้ด" },
  { key: "cash", label: "เงินสด" },
];

const baht = (n: number) => `฿${n.toLocaleString("th-TH")}`;

const fmt = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "-";

// รายการเลขหน้าที่จะแสดง (ย่อด้วย … เมื่อมีหลายหน้า)
function pageList(cur: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total, cur - 1, cur, cur + 1]);
  const nums = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

// ใช้ AudioContext ตัวเดียวทั้งหน้า (สร้างใหม่ทุกครั้งแล้วไม่ปิด ทำให้เบราว์เซอร์มือถือค้าง/เสียงหลุด)
let sharedCtx: AudioContext | null = null;
// ใช้ Audio element ตัวเดียวสำหรับเสียงเหรียญ (โหลดครั้งเดียว เล่นซ้ำได้เร็ว)
let coinsAudio: HTMLAudioElement | null = null;
// Audio element สำหรับเสียงตั๋วกระดาษ
let paperAudio: HTMLAudioElement | null = null;

function playPaper() {
  try {
    if (!paperAudio) {
      paperAudio = new Audio(PAPER_SRC);
      paperAudio.preload = "auto";
    }
    paperAudio.muted = false;
    paperAudio.currentTime = 0;
    paperAudio.play().catch(() => {});
  } catch {
    /* เล่นเสียงไม่ได้ ข้ามได้ */
  }
}

// iOS Safari อนุญาตเล่นเสียงได้เฉพาะ element ที่เคย "ปลดล็อก" ด้วยการแตะ/กดของผู้ใช้
// สแกนด้วยกล้องไม่มีการแตะ จึงต้องปลดล็อกเสียงไว้ก่อนตั้งแต่แตะครั้งแรกของหน้า
function unlockAudio() {
  try {
    if (!coinsAudio) {
      coinsAudio = new Audio(COINS_SRC);
      coinsAudio.preload = "auto";
    }
    if (!paperAudio) {
      paperAudio = new Audio(PAPER_SRC);
      paperAudio.preload = "auto";
    }
    for (const a of [coinsAudio, paperAudio]) {
      a.muted = true;
      a.play()
        .then(() => {
          a.pause();
          a.currentTime = 0;
          a.muted = false;
        })
        .catch(() => {
          a.muted = false;
        });
    }
  } catch {
    /* ปลดล็อกไม่ได้ ข้ามได้ */
  }
}

function playCoins() {
  try {
    if (!coinsAudio) {
      coinsAudio = new Audio(COINS_SRC);
      coinsAudio.preload = "auto";
    }
    coinsAudio.currentTime = 0;
    coinsAudio.play().catch(() => {});
  } catch {
    /* เล่นเสียงไม่ได้ ข้ามได้ */
  }
}

function tone(ok: boolean, paper = false) {
  // ซุ้มตั๋วกระดาษยิงผ่าน: เล่นเสียง paper.mp3 อย่างเดียว (ไม่มีเสียงบี๊บ/เหรียญ)
  if (ok && paper) {
    playPaper();
    try {
      navigator.vibrate?.(80);
    } catch {
      /* ไม่รองรับการสั่น ข้ามได้ */
    }
    return;
  }
  try {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!sharedCtx || sharedCtx.state === "closed") sharedCtx = new C();
    const ctx = sharedCtx;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (ok ? 0.25 : 0.7));
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.25 : 0.7));
  } catch {
    /* เบราว์เซอร์ไม่อนุญาตเสียง ข้ามได้ */
  }
  if (ok) playCoins();
  try {
    navigator.vibrate?.(ok ? 80 : [200, 100, 200]);
  } catch {
    /* ไม่รองรับการสั่น ข้ามได้ */
  }
}

// ===== ตัวการ์ตูน (หัว + รถ) ประจำซุ้ม: ใช้ชุดเดียวกับหน้า app/game/page.tsx =====
// ต้องคงค่า/อัลกอริทึมให้ตรงกับหน้า game (TEAM_SIZE, seed, COLORS, ANIMALS, headSrc, CAR_KINDS) ไม่งั้นรูปจะไม่ตรงกัน
const TEAM_SIZE = 3; // จำนวนซุ้มต่อ 1 คัน
const COLORS = ["#d7132a", "#1fb6ff", "#ffc107", "#2ecc71", "#a46bff", "#ff8a1f", "#ff6fb5", "#f15bb5", "#5c7cfa", "#e5484d"];
const ANIMALS = ["🐻", "🐱", "🐰", "🐶", "🐼", "🦊", "🐸", "🐯", "🐷", "🐵", "🐨", "🦁"];
const HEAD_COUNT = 7; // รูปหัว public/img/h1.PNG - h7.PNG
const HEAD_LEFT = 22; // ตำแหน่งหัวคนขับ (% จากซ้ายของตัวรถ)
const headSrc = (idx: number) => {
  const n = (idx % HEAD_COUNT) + 1;
  return `/img/h${n}.${n === 2 ? "png" : "PNG"}`; // h2 เป็นนามสกุลตัวเล็ก (h2.png) ที่เหลือเป็น .PNG
};

// สุ่มจับกลุ่มซุ้ม 3 ซุ้มต่อ 1 คัน (seed คงที่ เหมือน makeTeams ในหน้า game)
function teamGroups(ids: string[]): string[][] {
  const arr = [...ids].sort((a, b) => (a < b ? -1 : 1));
  let seed = 20260;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  const groups: string[][] = [];
  for (let i = 0; i < arr.length; i += TEAM_SIZE) groups.push(arr.slice(i, i + TEAM_SIZE));
  if (groups.length > 1 && groups[groups.length - 1].length === 1) {
    const last = groups.pop() as string[];
    groups[groups.length - 1].push(...last);
  }
  return groups;
}

// ลำดับคัน (idx) ของซุ้มนี้ในหน้า game (-1 = ไม่พบ)
const teamIndexOf = (boothId: string, ids: string[]) => teamGroups(ids).findIndex((g) => g.includes(boothId));

type CarKind = "ferrari" | "porsche" | "mclaren" | "m4" | "benz" | "lambo";
const CAR_KINDS: CarKind[] = ["ferrari", "porsche", "mclaren", "m4", "benz", "lambo"];
const SHADE = "rgba(0,0,0,0.22)";
const DARK = "#14123a";
const LIGHT = "rgba(255,255,255,0.5)";

// ส่วนที่รถทุกรุ่นมี: ธรณีประตู + กระจกข้าง (เรียบ ๆ)
function Shared({ color, mx, my, sill1, sill2 }: { color: string; mx: number; my: number; sill1: number; sill2: number }) {
  return (
    <>
      <rect x={sill1} y="58.5" width={sill2 - sill1} height="3" rx="1.5" fill="rgba(0,0,0,0.5)" />
      <ellipse cx={mx} cy={my} rx="3.2" ry="2" fill={color} />
      <ellipse cx={mx} cy={my + 0.8} rx="3.2" ry="1.2" fill={SHADE} />
    </>
  );
}

// ตัวถังรถสปอตด้านข้างแบบ 2 มิติ (ชุดเดียวกับหน้า game)
function CarBody({ kind, color }: { kind: CarKind; color: string }) {
  const taillight = (x: number, y: number, w: number, h: number) => <rect x={x} y={y} width={w} height={h} rx={h / 2} fill="#ff2d3d" />;
  const lower = <path d="M4 58 L118.5 58 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={SHADE} />;
  const splitter = <path d="M108 61.5 L119 59.5 L119 62.5 Q115 63.5 109 63.5Z" fill={DARK} />;

  if (kind === "ferrari") {
    return (
      <>
        <rect x="4" y="43.5" width="15" height="2.6" rx="1.3" fill={DARK} />
        <path d="M4 61 L4 53 Q5 47.5 14 46 L38 44.5 L78 43.5 Q104 44 114 51 Q118.5 54 118.5 58 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
        {lower}
        <path d="M12 47.5 Q26 45.5 40 45.5 L76 44.5" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
        <path d="M54 49.5 Q64 47 72 52.5 L66 57 L54 57Z" fill={DARK} />
        <Shared color={color} mx={80} my={42} sill1={14} sill2={104} />
        <path d="M102 48 Q110 47.5 115 51 L104 51.5Z" fill="#fff3a0" />
        {splitter}
        {taillight(3, 50, 7, 2.6)}
      </>
    );
  }
  if (kind === "porsche") {
    return (
      <>
        <path d="M4 61 L4 52 Q3 45 9 44 Q14 44 17 46.5 Q26 45 34 45 Q37 42.5 40 44.5 L74 44.5 Q81 43.5 85 42.5 Q92 40.5 98 42 Q104 41 108 44 Q113 47 115 50.5 Q119 53 118.5 58 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
        {lower}
        <path d="M10 46 Q22 45 33 46 M86 42.5 Q92 41 97 42.5" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
        <Shared color={color} mx={80} my={42.5} sill1={16} sill2={100} />
        <circle cx="106" cy="46" r="4.3" fill="#e6eaf5" />
        <circle cx="106" cy="46" r="3" fill="#fff3a0" />
        {splitter}
        {taillight(3, 51, 7, 2.6)}
      </>
    );
  }
  if (kind === "mclaren") {
    return (
      <>
        <rect x="14" y="34.5" width="3" height="11" fill={DARK} />
        <rect x="4" y="31" width="27" height="4" rx="2" fill={DARK} />
        <path d="M4 61 L4 55 Q5 49.5 14 47.5 L34 44.5 L76 43.5 Q81 43 84 42.5 Q102 44 114 53 Q118.5 55 118.5 58.5 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
        {lower}
        <path d="M12 48.5 L34 45.5 L76 44.5" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
        <path d="M46 47.5 Q62 44.5 78 53 L68 57.5 L48 57.5Z" fill={DARK} />
        <Shared color={color} mx={79} my={42} sill1={12} sill2={106} />
        <path d="M104 49 L117 55.5 L106 54.5Z" fill="#fff3a0" />
        {splitter}
        {taillight(3, 52, 6, 2.4)}
      </>
    );
  }
  if (kind === "m4") {
    return (
      <>
        <path d="M4 61 L4 52 L5.5 47 Q7 45.5 11 45 L34 44.5 L78 43.5 L106 45.5 Q118.5 47.5 118.5 54 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
        <rect x="4" y="43.5" width="14" height="3" rx="1.5" fill={DARK} />
        {lower}
        <path d="M18 46 L76 44.5 M86 44 L106 46" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
        <Shared color={color} mx={80} my={42.5} sill1={14} sill2={104} />
        <rect x="106" y="49" width="4" height="8" rx="1.6" fill={DARK} />
        <rect x="112" y="49" width="4" height="8" rx="1.6" fill={DARK} />
        <path d="M99 46.5 L108 46 L108 48.5 L100 49.5Z" fill="#fff3a0" />
        {splitter}
        {taillight(3, 50, 5, 4)}
      </>
    );
  }
  if (kind === "benz") {
    return (
      <>
        <path d="M4 61 L4 53 Q5 48 11 47 Q20 45.5 32 45 L70 44.5 L75 44 Q102 43.5 115 49.5 Q118.5 52 118.5 57 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
        {lower}
        <path d="M12 47.5 Q22 46 32 46 L68 45.5 M84 44 Q100 44 112 48.5" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
        <rect x="18" y="51" width="82" height="1.6" rx="0.8" fill="#e6eaf5" />
        <Shared color={color} mx={72} my={42} sill1={12} sill2={100} />
        <rect x="112" y="49" width="6.5" height="9" rx="2" fill={DARK} />
        <rect x="114" y="50" width="1" height="7" fill="#e6eaf5" />
        <rect x="116.2" y="50" width="1" height="7" fill="#e6eaf5" />
        <path d="M100 47 L109 47 L110 50 L101 50Z" fill="#fff3a0" />
        {splitter}
        {taillight(3, 51, 6, 2.6)}
      </>
    );
  }
  return (
    <>
      <rect x="7" y="37" width="2.6" height="10" fill={DARK} />
      <rect x="4" y="33" width="23" height="3.4" rx="1" fill={DARK} />
      <path d="M4 61 L4 57 L10 50 L32 45.5 L76 43.5 L84 42.5 L106 47 L118.5 55.5 L118.5 60 Q118.5 62.5 115 62.5 L7 62.5 Q4 62.5 4 61Z" fill={color} />
      {lower}
      <path d="M12 49.5 L32 46.5 L76 44.5 M86 43.5 L104 47.5" fill="none" stroke={LIGHT} strokeWidth="1.6" strokeLinecap="round" />
      <path d="M42 50 L64 47.5 L70 57.5 L46 57.5Z" fill={DARK} />
      <Shared color={color} mx={82} my={42} sill1={14} sill2={106} />
      <path d="M104 50 L117 55.5 L111 56 L105 53.5Z" fill="#fff3a0" />
      {splitter}
      {taillight(3, 51.5, 7, 2.4)}
    </>
  );
}

// ===== เอฟเฟกต์ตัวการ์ตูน (ชุดเดียวกับหน้า game): หัวส่าย / ยกล้อ+ไฟ / ยิงปืนเงิน =====
const PX = 1.44; // 1cqh ของหน้า game ≈ กี่ px ที่รถขนาดนี้ (รถหน้า game สูง 36cqh = รถนี้สูง 52px)
const HEAD_LEAD_SCALE = 1.18; // หัวขยายตอนถือปืน (เหมือนอันดับ 1)
const GUN_SHOOT_MS = 6000; // ยิงปืนนานกี่ ms
const GUN_FADE_MS = 1500; // ค้างปืนไว้ตอนจางหาย
const FIRE_FADE_MS = 1800; // ค้างไฟไว้ตอนหรี่
const GUN_FIRE_AT_MS = GUN_SHOOT_MS - 2000; // ยิงไปได้ 4 วิ ปลายปืนติดไฟ 2 วิที่เหลือ
const MUZZLE_SCALE = 0.8; // ขนาดไฟปลายปืน
const REST_MS = 2500; // พักระหว่างรอบ
// จังหวะวนไป: ยกล้อ + ยิงปืนเงินพร้อมกัน → พัก
const MASCOT_CYCLE = [
  { k: "both", ms: GUN_SHOOT_MS },
  { k: "rest", ms: REST_MS },
] as const;

const GOLD_HEAD_FILTER =
  "drop-shadow(1px 0 0 #ffd54a) drop-shadow(-1px 0 0 #ffd54a) drop-shadow(0 1px 0 #ffd54a) drop-shadow(0 -1px 0 #ffd54a) drop-shadow(0 0 2px rgba(255,213,74,0.85))";
const PLAIN_HEAD_FILTER = "drop-shadow(0 1px 0 rgba(0,0,0,0.2))";

// แบงก์ที่พุ่งออกจากปากกระบอก: x/y = ระยะที่ลอยไป r = องศาที่หมุน d = หน่วงเริ่ม (วินาที)
const GUN_BILLS = [
  { x: 30, y: -9, r: 25, d: 0 },
  { x: 40, y: 3, r: -20, d: 0.06 },
  { x: 34, y: -17, r: 40, d: 0.12 },
  { x: 46, y: -4, r: -35, d: 0.18 },
  { x: 38, y: 8, r: 15, d: 0.24 },
  { x: 50, y: -12, r: -45, d: 0.3 },
  { x: 32, y: -2, r: 30, d: 0.36 },
  { x: 44, y: -20, r: -15, d: 0.42 },
  { x: 54, y: 1, r: 50, d: 0.48 },
  { x: 36, y: -13, r: -30, d: 0.54 },
  { x: 48, y: 6, r: 20, d: 0.6 },
  { x: 42, y: -7, r: -50, d: 0.66 },
];

// ไฟแบบเกมมือถือ: วงกลมสีส้มเข้ม/อ่อนซ้อนกัน ลอยขึ้นไปด้านหลัง หดและจางหาย
const EMBER_START: [number, number][] = [
  [-10, 6],
  [-6, -4],
  [0, -9],
  [6, -6],
];
const EMBER_LAYERS = [
  { r: 7.2, colors: ["#e63900", "#ff4d00"] },
  { r: 5.2, colors: ["#ff7a00", "#ff9f1c"] },
  { r: 3.4, colors: ["#ffc93c", "#ffe066"] },
];
const EMBERS = EMBER_LAYERS.flatMap((l, L) =>
  EMBER_START.map(([x, y], i) => {
    const dur = 0.55 + ((i * 13 + L * 7) % 30) / 100;
    return {
      x: x + L * 1.5,
      y: y - L,
      r: l.r * (0.85 + ((i * 7) % 4) * 0.08),
      color: l.colors[i % 2],
      dx: -(10 + i * 3 + L * 2),
      dy: -(14 + ((i * 7) % 9)),
      dur,
      delay: (i * 0.17 + L * 0.09) % dur,
    };
  }),
);
const FIRE_CORE = [
  { x: -9, y: 4, r: 9, color: "#ff4d00" },
  { x: -4, y: -2, r: 7, color: "#ff9f1c" },
  { x: -6, y: 2, r: 4.5, color: "#ffe066" },
];
const EXHAUST_SCALE = 0.6;
const EXHAUST_EMBERS = EMBERS.filter((_, k) => k % 3 === 0);
const EXHAUST_CORE = FIRE_CORE.slice(0, 2);
const MUZZLE_EMBERS = EMBERS.filter((_, k) => k % 2 === 0);

// CSS ของเอฟเฟกต์ (คัดจากหน้า game)
const MASCOT_CSS = `
@keyframes pgPuff { 0% { transform: translate(0, 0) scale(0.4); opacity: 0.8; } 100% { transform: translate(-260%, -60%) scale(1.5); opacity: 0; } }
@keyframes pgEmber {
  0% { transform: translate(0, 0) scale(0.6); opacity: 1; }
  15% { transform: translate(calc(var(--dx) * 0.1), calc(var(--dy) * 0.1)) scale(1.15); opacity: 1; }
  100% { transform: translate(var(--dx), var(--dy)) scale(0.15); opacity: 0; }
}
@keyframes pgCore { 0% { transform: scale(0.85); } 100% { transform: scale(1.12); } }
@keyframes pgBillNear {
  0% { transform: translate(-50%, -50%) scale(0.3) rotate(0deg); opacity: 0; }
  10% { transform: translate(-50%, -50%) translate(calc(var(--bx) * 0.12), calc(var(--by) * 0.12)) scale(1.2) rotate(calc(var(--br) * 0.1)); opacity: 1; }
  18% { opacity: 1; }
  26% { opacity: 0; }
  100% { transform: translate(-50%, -50%) translate(var(--bx), var(--by)) rotate(var(--br)) scale(0.9); opacity: 0; }
}
@keyframes pgBillFar {
  0% { transform: translate(-50%, -50%) scale(0.3) rotate(0deg); opacity: 0; }
  10% { transform: translate(-50%, -50%) translate(calc(var(--bx) * 0.12), calc(var(--by) * 0.12)) scale(1.2) rotate(calc(var(--br) * 0.1)); }
  18% { opacity: 0; }
  26% { opacity: 1; }
  72% { opacity: 1; }
  100% { transform: translate(-50%, -50%) translate(var(--bx), var(--by)) rotate(var(--br)) scale(0.9); opacity: 0; }
}
@keyframes pgRecoil {
  0%, 40%, 100% { transform: translateX(0) rotate(0deg) scale(1, 1); }
  12% { transform: translateX(-8%) rotate(-9deg) scale(1.06, 0.94); }
}
@keyframes pgRingOut {
  0% { opacity: 1; transform: scale(1); stroke: #ff8a1f; stroke-width: 1.8; }
  25% { opacity: 1; transform: scale(1.06); stroke: #ffe066; stroke-width: 2.8; }
  45% { opacity: 1; transform: scale(1.04); stroke: #ffd54a; stroke-width: 2.6; }
  100% { opacity: 0; transform: scale(0.35); stroke: #ff8a1f; stroke-width: 1; }
}
.pg-gun { position: absolute; pointer-events: none; opacity: 0; transform: scale(0.5); transform-origin: 10% 80%; transition: opacity 1.2s ease-out, transform 1.2s ease-in; }
.pg-gun-on { opacity: 1; transform: scale(1); transition: opacity 0.6s ease-out, transform 0.7s cubic-bezier(0.3, 1.5, 0.5, 1); }
.pg-recoil { transform-origin: 20% 80%; animation: pgRecoil 0.3s ease-in-out infinite; }
.pg-bill { position: absolute; line-height: 1; opacity: 0; animation: pgBillNear 0.75s ease-out infinite; }
.pg-bill-near { animation-name: pgBillNear; }
.pg-bill-far { animation-name: pgBillFar; }
.pg-head { transition: transform 1s cubic-bezier(0.37, 0, 0.2, 1); }
.pg-tilt { transform: rotate(0deg); transition: transform 1.5s cubic-bezier(0.37, 0, 0.2, 1); }
.pg-lift { transform: rotate(-15deg); transition: transform 1.2s cubic-bezier(0.4, 0, 0.2, 1); }
.pg-puff { position: absolute; left: 2%; bottom: 10%; width: 14%; aspect-ratio: 1; border-radius: 50%; background: rgba(255, 255, 255, 0.9); animation: pgPuff 0.9s ease-out infinite; pointer-events: none; }
.pg-fire { opacity: 0; transform: scale(0.35); transition: opacity 1.6s ease-out, transform 1.6s ease-in; }
.pg-fire-on { opacity: 1; transform: scale(1); transition: opacity 0.2s ease-out, transform 0.25s cubic-bezier(0.3, 1.6, 0.5, 1); }
.pg-ring { opacity: 0; transform: scale(0.35); animation: pgRingOut 1.8s ease-out forwards; }
.pg-ring-on { opacity: 1; transform: scale(1); animation: none; }
.pg-ember { transform-box: fill-box; transform-origin: center; animation-name: pgEmber; animation-timing-function: ease-out; animation-iteration-count: infinite; }
.pg-core { transform-box: fill-box; transform-origin: center; animation: pgCore 0.22s ease-in-out infinite alternate; }
@media (prefers-reduced-motion: reduce) {
  .pg-puff, .pg-ember, .pg-core, .pg-bill, .pg-recoil, .pg-ring { animation: none; }
  .pg-gun, .pg-gun-on, .pg-head, .pg-tilt, .pg-lift, .pg-fire, .pg-fire-on { transition: none; }
}
`;

// ปืนของเล่นสีแดงข้างหัว ยิงแบงก์ออกมาเรื่อย ๆ (on = ปรากฏนุ่ม ๆ / ปิด = จางหาย)
function GunFx({ on, fire, flame }: { on: boolean; fire: boolean; flame: boolean }) {
  return (
    <div aria-hidden className={`pg-gun ${on ? "pg-gun-on" : ""}`} style={{ left: "80%", bottom: "14%", width: "52%", aspectRatio: "40 / 30" }}>
      <svg viewBox="0 0 40 30" className="pg-recoil block h-full w-full overflow-visible">
        {flame && (
          <g className={`pg-fire ${fire ? "pg-fire-on" : ""}`} style={{ transformOrigin: "39px 10px" }}>
            {FIRE_CORE.map((c, k) => (
              <circle key={`mc${k}`} className="pg-core" cx={39 - c.x * MUZZLE_SCALE} cy={10 + c.y * MUZZLE_SCALE} r={c.r * MUZZLE_SCALE} fill={c.color} style={{ animationDelay: `${-(k * 0.11 + 0.04)}s` }} />
            ))}
            {MUZZLE_EMBERS.map((e, k) => (
              <circle
                key={`me${k}`}
                className="pg-ember"
                cx={39 - e.x * MUZZLE_SCALE}
                cy={10 + e.y * MUZZLE_SCALE}
                r={e.r * MUZZLE_SCALE}
                fill={e.color}
                style={
                  {
                    animationDuration: `${e.dur}s`,
                    animationDelay: `${-(e.delay + 0.02)}s`,
                    ["--dx" as string]: `${-e.dx * MUZZLE_SCALE}px`,
                    ["--dy" as string]: `${e.dy * MUZZLE_SCALE}px`,
                  } as CSSProperties
                }
              />
            ))}
          </g>
        )}
        <path d="M5 16 L19 16 L17.4 28.6 Q17.2 30 15.8 30 L7 30 Q5.4 30 5.5 28.4Z" fill="#b3141c" />
        <path d="M19 16 L28 16 L28 22 Q28 24.5 25.5 24.5 L21.5 24.5 Q19 24.5 19 22Z" fill="#b3141c" />
        <rect x="1.5" y="1" width="37" height="18" rx="2.5" fill="#e32630" />
        <path d="M2 13 H38 V16.5 Q38 19 35.5 19 H4.5 Q2 19 2 16.5Z" fill="rgba(0,0,0,0.2)" />
        <rect x="6" y="3.2" width="28" height="2.6" rx="1.3" fill="rgba(255,255,255,0.55)" />
        <text x="20" y="14.6" textAnchor="middle" fontSize="9.5" fontWeight="800" fill="#ffffff" style={{ letterSpacing: "0.02em" }}>
          ฿GUN
        </text>
      </svg>
      {GUN_BILLS.map((b, i) => (
        <span
          key={i}
          className="pg-bill pg-bill-near select-none"
          style={{ left: "96%", top: "33%", fontSize: `${5.5 * PX}px`, animationDelay: `${b.d}s`, ["--bx" as string]: `${b.x * PX}px`, ["--by" as string]: `${b.y * PX}px`, ["--br" as string]: `${b.r}deg` } as CSSProperties}
        >
          💵
        </span>
      ))}
    </div>
  );
}

// แบงก์ช่วงที่ลอยห่างจากปืนแล้ว (อยู่คนละชั้นกับปืน/หัว ไม่โยกตามปืน)
function GunBills({ on }: { on: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0" style={{ zIndex: 5, opacity: on ? 1 : 0, transition: on ? "opacity 0.4s ease-out" : "opacity 1.2s ease-in-out" }}>
      {GUN_BILLS.map((b, i) => (
        <span
          key={i}
          className="pg-bill pg-bill-far select-none"
          style={{ left: "91%", top: "21%", fontSize: `${5.5 * HEAD_LEAD_SCALE * PX}px`, animationDelay: `${b.d}s`, ["--bx" as string]: `${b.x * HEAD_LEAD_SCALE * PX}px`, ["--by" as string]: `${b.y * HEAD_LEAD_SCALE * PX}px`, ["--br" as string]: `${b.r}deg` } as CSSProperties}
        >
          💵
        </span>
      ))}
    </div>
  );
}

// ตัวการ์ตูนเล็ก (หัวคนขับ + รถ) ประจำซุ้ม แสดงเหนือปุ่มรับเงินสด
// หัวส่ายตลอด + ยกล้อ/ไฟ พร้อมยิงปืนเงินพร้อมกัน แล้วพัก วนไป (MASCOT_CYCLE)
function BoothMascot({ idx, scale = 1 }: { idx: number; scale?: number }) {
  const [broken, setBroken] = useState(false);
  const kind = CAR_KINDS[idx % CAR_KINDS.length];
  const color = COLORS[idx % COLORS.length];

  // จังหวะ: ยกล้อ + ยิงปืนพร้อมกัน → พัก วนไป
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setStep((s) => (s + 1) % MASCOT_CYCLE.length), MASCOT_CYCLE[step].ms);
    return () => clearTimeout(t);
  }, [step]);
  const phase = MASCOT_CYCLE[step].k;
  const fire = phase === "both"; // ยกล้อ + ไฟล้อ/ท่อ + ควัน
  const gold = phase === "both"; // ถือปืน: หัวขยาย + กรอบทองเหมือนอันดับ 1

  // ไฟอยู่ใน DOM เฉพาะตอนติด + ช่วงหรี่ไฟ
  const [fireHold, setFireHold] = useState(false);
  useEffect(() => {
    if (fire) {
      setFireHold(true);
      return;
    }
    const t = setTimeout(() => setFireHold(false), FIRE_FADE_MS);
    return () => clearTimeout(t);
  }, [fire]);
  const flame = fire || fireHold;

  // ปืนอยู่ใน DOM เฉพาะตอนยิง + ช่วงจางหาย (ติดตั้งก่อนแล้วค่อยเปิดอีก 2 เฟรมให้ fade-in นุ่ม ๆ)
  const [gunMount, setGunMount] = useState(false);
  const [gunOn, setGunOn] = useState(false);
  useEffect(() => {
    if (gold) {
      setGunMount(true);
      let dead = false;
      requestAnimationFrame(() => requestAnimationFrame(() => !dead && setGunOn(true)));
      return () => {
        dead = true;
      };
    }
    setGunOn(false);
    const t = setTimeout(() => setGunMount(false), GUN_FADE_MS);
    return () => clearTimeout(t);
  }, [gold]);

  // ไฟปลายปืน: ติดเมื่อยิงมาแล้ว GUN_FIRE_AT_MS ดับพร้อมหยุดยิง
  const [muzzleFire, setMuzzleFire] = useState(false);
  const [muzzleHold, setMuzzleHold] = useState(false);
  useEffect(() => {
    if (!gold) {
      setMuzzleFire(false);
      return;
    }
    const t = setTimeout(() => setMuzzleFire(true), GUN_FIRE_AT_MS);
    return () => clearTimeout(t);
  }, [gold]);
  useEffect(() => {
    if (muzzleFire) {
      setMuzzleHold(true);
      return;
    }
    const t = setTimeout(() => setMuzzleHold(false), FIRE_FADE_MS);
    return () => clearTimeout(t);
  }, [muzzleFire]);

  // ล้อหมุน / หัวโยก ขับด้วย rAF ปรับความเร็วเข้าหาค่าเป้าหมายแบบนุ่ม ๆ (ตอนยกล้อล้อหมุนเร็ว หัวส่ายถี่ขึ้น)
  const wheelRefs = useRef<(SVGGElement | null)[]>([]);
  const swayRef = useRef<HTMLDivElement>(null);
  const idleD = 0.9 + ((idx * 37) % 90) / 100; // วินาทีต่อครึ่งรอบตอนปกติ
  const goal = useRef({ wheel: 0, swayD: idleD });
  useEffect(() => {
    goal.current = { wheel: fire ? 900 : 0, swayD: fire ? 0.4 + ((idx * 13) % 25) / 100 : idleD };
  }, [fire, idx, idleD]);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const swDeg = 7 + ((idx * 5) % 9);
    let wAng = 0;
    let wV = 0;
    let sW = Math.PI / idleD;
    let sPh = (((idx * 31) % 100) / 50) * sW;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const g = goal.current;
      const k = (tau: number) => 1 - Math.exp(-dt / tau);
      wV += (g.wheel - wV) * k(g.wheel > wV ? 0.12 : 0.7);
      if (g.wheel === 0 && wV < 0.5) wV = 0;
      if (wV !== 0) {
        wAng = (wAng + wV * dt) % 360;
        wheelRefs.current.forEach((el, i) => el?.setAttribute("transform", `rotate(${wAng} ${[30, 92][i]} 63)`));
      }
      sW += (Math.PI / g.swayD - sW) * k(0.5);
      sPh += sW * dt;
      if (swayRef.current) swayRef.current.style.transform = `rotate(${-swDeg * Math.cos(sPh)}deg)`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [idx, idleD]);

  const fireCls = `pg-fire ${fire ? "pg-fire-on" : ""}`;
  const headFilter = gold ? GOLD_HEAD_FILTER : PLAIN_HEAD_FILTER;

  return (
    <div aria-hidden="true" className="mb-6 flex items-end justify-center" style={{ height: 64 * scale }}>
      <style>{MASCOT_CSS}</style>
      <div className="relative" style={{ height: 52, aspectRatio: "120 / 74", transform: `scale(${scale})`, transformOrigin: "50% 100%" }}>
        {fire && (
          <>
            <span aria-hidden className="pg-puff" style={{ animationDelay: "0s" }} />
            <span aria-hidden className="pg-puff" style={{ animationDelay: "0.35s" }} />
          </>
        )}
        <div className={`pg-tilt absolute inset-0 ${fire ? "pg-lift" : ""}`} style={{ transformOrigin: "25% 88%" }}>
          {/* หัวคน: ชั้นนอกขยายตอนถือปืน ชั้นในโยกไปมา */}
          <div
            className="pg-head absolute"
            style={{
              left: `${HEAD_LEFT}%`,
              bottom: "42%",
              width: "48%",
              height: "80%",
              transformOrigin: "50% 100%",
              transform: gold ? `scale(${HEAD_LEAD_SCALE})` : "scale(1)",
            }}
          >
            <div ref={swayRef} className="absolute inset-0" style={{ transformOrigin: "50% 100%", willChange: "transform" }}>
              {broken ? (
                <span className="flex h-full w-full select-none items-end justify-center" style={{ fontSize: 28, lineHeight: 1, filter: headFilter }}>
                  {ANIMALS[idx % ANIMALS.length]}
                </span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={headSrc(idx)}
                  alt=""
                  draggable={false}
                  onError={() => setBroken(true)}
                  className="h-full w-full select-none"
                  style={{ objectFit: "contain", objectPosition: "50% 100%", filter: headFilter }}
                />
              )}
              {gunMount && <GunFx on={gunOn} fire={muzzleFire} flame={muzzleFire || muzzleHold} />}
            </div>
          </div>
          <svg viewBox="0 0 120 74" className="absolute inset-0 h-full w-full overflow-visible">
            <ellipse cx="60" cy="73" rx="54" ry="3.5" fill="rgba(0,0,0,0.28)" />
            {/* ไฟท่อ */}
            {flame && (
              <g className={fireCls} style={{ transformOrigin: "5px 52px" }}>
                {EXHAUST_CORE.map((c, k) => (
                  <circle
                    key={`xc${k}`}
                    className="pg-core"
                    cx={5 + c.x * EXHAUST_SCALE}
                    cy={52 + c.y * EXHAUST_SCALE}
                    r={c.r * EXHAUST_SCALE}
                    fill={c.color}
                    style={{ animationDelay: `${-(k * 0.11 + 0.04 + idx * 0.05)}s` }}
                  />
                ))}
                {EXHAUST_EMBERS.map((e, k) => (
                  <circle
                    key={`xe${k}`}
                    className="pg-ember"
                    cx={5 + e.x * EXHAUST_SCALE}
                    cy={52 + e.y * EXHAUST_SCALE}
                    r={e.r * EXHAUST_SCALE}
                    fill={e.color}
                    style={
                      {
                        animationDuration: `${e.dur}s`,
                        animationDelay: `${-(e.delay + 0.02 + idx * 0.03)}s`,
                        ["--dx" as string]: `${e.dx * EXHAUST_SCALE}px`,
                        ["--dy" as string]: `${e.dy * EXHAUST_SCALE}px`,
                      } as CSSProperties
                    }
                  />
                ))}
              </g>
            )}
            <CarBody kind={kind} color={color} />
            {[30, 92].map((cx, wi) => (
              <g key={cx}>
                {/* ไฟลุกที่ล้อ */}
                {flame && (
                  <g className={fireCls} style={{ transformOrigin: `${cx}px 63px` }}>
                    {FIRE_CORE.map((c, k) => (
                      <circle
                        key={`c${k}`}
                        className="pg-core"
                        cx={cx + c.x}
                        cy={63 + c.y}
                        r={c.r}
                        fill={c.color}
                        style={{ animationDelay: `${-(k * 0.11 + wi * 0.07 + idx * 0.05)}s` }}
                      />
                    ))}
                    {EMBERS.map((e, k) => (
                      <circle
                        key={`e${k}`}
                        className="pg-ember"
                        cx={cx + e.x}
                        cy={63 + e.y}
                        r={e.r}
                        fill={e.color}
                        style={
                          {
                            animationDuration: `${e.dur}s`,
                            animationDelay: `${-(e.delay + wi * 0.05 + idx * 0.03)}s`,
                            ["--dx" as string]: `${e.dx}px`,
                            ["--dy" as string]: `${e.dy}px`,
                          } as CSSProperties
                        }
                      />
                    ))}
                  </g>
                )}
                <circle cx={cx} cy={63} r={13.8} fill="#14123a" />
                {flame && <circle className={`pg-ring ${fire ? "pg-ring-on" : ""}`} cx={cx} cy={63} r={13} fill="none" stroke="#ff8a1f" strokeWidth={1.8} style={{ transformOrigin: `${cx}px 63px` }} />}
                <g
                  ref={(el) => {
                    wheelRefs.current[wi] = el;
                  }}
                >
                  <circle cx={cx} cy={63} r={11} fill="#262352" />
                  <circle cx={cx} cy={63} r={7.8} fill="#e6eaf5" />
                  {[0, 72, 144, 216, 288].map((a) => (
                    <rect key={a} x={cx - 1.1} y={63 - 7.4} width={2.2} height={7.4} rx={1.1} fill="#9aa3b8" transform={`rotate(${a} ${cx} 63)`} />
                  ))}
                  <circle cx={cx} cy={63} r={2.4} fill="#ffd54a" />
                </g>
              </g>
            ))}
          </svg>
          {gunMount && <GunBills on={gunOn} />}
        </div>
      </div>
    </div>
  );
}

export default function TicketScanPage() {
  const [gate, setGate] = useState<Gate>("loading");
  const [booth, setBooth] = useState<BoothInfo | null>(null); // บัญชีซุ้มที่ล็อกอินอยู่
  const [user, setUser] = useState("");
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  const [result, setResult] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false); // กำลังคืนตั๋ว / คืนเงินสด
  const [undoErr, setUndoErr] = useState(""); // ข้อผิดพลาดตอนคืนตั๋ว (แสดงในหน้าผล)
  const [note, setNote] = useState("");
  const [camOn, setCamOn] = useState(true); // ปุ่มเปิด/ปิดกล้อง
  const [camKey, setCamKey] = useState(0); // เพิ่มค่าเพื่อรีสตาร์ทกล้อง (กล้องหลุด/ค้าง/กลับมาจากพื้นหลัง)
  const [camErr, setCamErr] = useState("");
  const [zoomCap, setZoomCap] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [manual, setManual] = useState("");
  const [view, setView] = useState<{ wide: boolean; rot: 0 | 90 | -90 }>({ wide: false, rot: 0 }); // wide = เลย์เอาต์ 2 คอลัมน์ / rot = มุมที่มือถือหันแนวนอน (ใช้หมุนหน้ากลับให้เป็นแนวตั้ง)
  const [menuOpen, setMenuOpen] = useState(false); // เมนู 3 ขีด (ออกจากระบบ)
  const [boothIds, setBoothIds] = useState<string[]>([]); // id ซุ้มที่ร่วมแข่งทั้งหมด (ไว้หาว่าซุ้มนี้อยู่คันไหนในหน้า game)

  // ประวัติ + ยอดรวม (เก็บที่เซิร์ฟเวอร์ตามซุ้ม ทุกเครื่องเห็นเหมือนกัน)
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [histFilter, setHistFilter] = useState<HistFilter>("all");
  const [histPage, setHistPage] = useState(1); // หน้าปัจจุบัน (เริ่มที่ 1)
  const [histPages, setHistPages] = useState(1); // จำนวนหน้าที่รู้ว่ามีอยู่
  const [histLoading, setHistLoading] = useState(false);
  const [histErr, setHistErr] = useState("");
  const [okCount, setOkCount] = useState(0);
  const [okAmount, setOkAmount] = useState(0);

  // เงินสดหน้างาน (ผู้เล่นจ่ายเงินสดแทนการยิงบาร์โค้ด)
  const [cashCount, setCashCount] = useState(0);
  const [cashAmount, setCashAmount] = useState(0);
  const [cashOpen, setCashOpen] = useState(false); // แผงกรอกเงินสด
  const [cashInput, setCashInput] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [cashErr, setCashErr] = useState("");
  const [cashMsg, setCashMsg] = useState(""); // ข้อความหลังบันทึกเงินสดสำเร็จ
  const [cashDone, setCashDone] = useState<{ amount: number } | null>(null); // หน้าแสดงผลหลังรับเงินสดสำเร็จ

  const videoRef = useRef<HTMLVideoElement>(null);
  const manualRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const busyRef = useRef(false);
  const resultRef = useRef<ScanResult | null>(null);
  const cashOpenRef = useRef(false);
  const cashDoneRef = useRef(false);
  const paperRef = useRef(false); // ซุ้มนี้เป็นซุ้มตั๋วกระดาษหรือไม่ (ใช้เลือกเสียงตอนยิงผ่าน)
  const cashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const pendRef = useRef<{ code: string; count: number; at: number }>({ code: "", count: 0, at: 0 });
  const scanRef = useRef<(raw: string) => void>(() => {});
  const histReq = useRef(0);
  const filterRef = useRef<HistFilter>("all");
  const pageRef = useRef(1);
  const cursorsRef = useRef<(string | undefined)[]>([undefined]); // cursors[i] = ค่า before ของหน้า i+1
  const loadHistRef = useRef<() => void>(() => {});
  cashOpenRef.current = cashOpen;
  paperRef.current = booth?.kind === "paper";
  cashDoneRef.current = cashDone !== null;
  filterRef.current = histFilter;

  // เช็กว่าล็อกอินซุ้มอยู่แล้วหรือยัง (cookie 12 ชั่วโมง)
  useEffect(() => {
    fetch("/api/ticket/login", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { unlocked?: boolean; booth?: BoothInfo | null; boothIds?: string[] }) => {
        setBooth(d.booth ?? null);
        setBoothIds(Array.isArray(d.boothIds) ? d.boothIds : []);
        setGate(d.unlocked ? "ok" : "locked");
      })
      .catch(() => setGate("locked"));
  }, []);

  const showResult = useCallback((r: ScanResult | null) => {
    resultRef.current = r;
    setResult(r);
  }, []);

  // รีเซ็ตการแบ่งหน้ากลับไปหน้า 1
  const resetPaging = useCallback(() => {
    pageRef.current = 1;
    cursorsRef.current = [undefined];
    setHistPage(1);
    setHistPages(1);
  }, []);

  // โหลดประวัติของซุ้มจากเซิร์ฟเวอร์ (หน้าที่เลือกอยู่ หน้าละ HIST_PAGE รายการ)
  const loadHistory = useCallback(async () => {
    const id = ++histReq.current;
    const p = pageRef.current;
    setHistLoading(true);
    setHistErr("");
    try {
      const qs = new URLSearchParams({ filter: filterRef.current, limit: String(HIST_PAGE) });
      const before = cursorsRef.current[p - 1];
      if (before) qs.set("before", before);
      const res = await fetch(`/api/ticket/history?${qs.toString()}`, { cache: "no-store" });
      if (res.status === 401) {
        setGate("locked");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        rows?: HistoryRow[];
        hasMore?: boolean;
        totals?: Totals;
        error?: string;
      };
      if (id !== histReq.current) return; // มีคำขอใหม่กว่าแล้ว ทิ้งผลเก่า
      if (!res.ok || !data.rows) {
        setHistErr(data.error ?? "โหลดประวัติไม่สำเร็จ");
        return;
      }
      const rows = data.rows;
      if (data.totals) {
        setOkCount(data.totals.okCount);
        setOkAmount(data.totals.okAmount);
        setCashCount(data.totals.cashCount);
        setCashAmount(data.totals.cashAmount);
      }
      if (rows.length === 0 && p > 1) {
        // หน้านี้ไม่มีรายการแล้ว (เช่น ข้อมูลเปลี่ยน) ถอยกลับหน้าก่อนหน้า
        cursorsRef.current = cursorsRef.current.slice(0, p - 1);
        pageRef.current = p - 1;
        setHistPage(p - 1);
        setHistPages(cursorsRef.current.length);
        setTimeout(() => loadHistRef.current(), 0);
        return;
      }
      const next = cursorsRef.current.slice(0, p);
      if (data.hasMore && rows.length > 0) next[p] = rows[rows.length - 1].at;
      cursorsRef.current = next;
      setHistPages(next.length);
      setHistory(rows);
    } catch {
      if (id === histReq.current) setHistErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ โหลดประวัติไม่สำเร็จ");
    } finally {
      if (id === histReq.current) setHistLoading(false);
    }
  }, []);
  loadHistRef.current = loadHistory;

  function goPage(p: number) {
    if (p < 1 || p > cursorsRef.current.length || p === pageRef.current || histLoading) return;
    pageRef.current = p;
    setHistPage(p);
    loadHistory();
  }

  function changeFilter(f: HistFilter) {
    if (f === histFilter) return;
    resetPaging();
    setHistory([]);
    setHistFilter(f); // effect ด้านล่างจะโหลดประวัติให้
  }

  // ให้กล้องกลับมาทำงานต่อทันที (ภาพค้าง/วิดีโอถูกหยุด/สตรีมหลุด → เปิดกล้องใหม่)
  const resumeCam = useCallback(() => {
    const v = videoRef.current;
    const t = trackRef.current;
    if (!v) return;
    if (!t || t.readyState !== "live") {
      setCamKey((k) => k + 1);
      return;
    }
    if (v.paused) v.play().catch(() => setCamKey((k) => k + 1));
  }, []);

  // กดยืนยัน/สแกนต่อ: ปิดหน้าผล แล้วยิงตั๋วใบต่อไปได้ทันที
  const dismiss = useCallback(() => {
    lastRef.current.at = Date.now(); // เริ่มนับ cooldown ใหม่จากตอนปิด
    pendRef.current = { code: "", count: 0, at: 0 };
    setUndoErr("");
    showResult(null);
    resumeCam();
  }, [showResult, resumeCam]);

  const submit = useCallback(
    async (raw: string) => {
      const code = raw.trim().toUpperCase();
      if (!code || busyRef.current || resultRef.current || cashOpenRef.current || cashDoneRef.current) return;
      const now = Date.now();
      if (lastRef.current.code === code && now - lastRef.current.at < COOLDOWN_MS) return;
      lastRef.current = { code, at: now };

      busyRef.current = true;
      setBusy(true);
      setNote("");
      try {
        const res = await fetch("/api/ticket/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        if (res.status === 401) {
          setGate("locked");
          return;
        }
        const data = (await res.json().catch(() => ({}))) as Partial<ScanResult> & { error?: string };
        if (!res.ok || !data.result) {
          // ยิงไม่ถึงเซิร์ฟเวอร์/ผิดพลาด: ให้ยิงซ้ำได้ทันที
          lastRef.current = { code: "", at: 0 };
          setNote(data.error ?? "ยิงไม่สำเร็จ ลองใหม่อีกครั้ง");
          return;
        }
        const r: ScanResult = {
          result: data.result,
          code: data.code ?? code,
          name: data.name,
          phone: data.phone,
          usedAt: data.usedAt,
          usedByName: data.usedByName,
          price: data.price,
          msg: data.msg,
        };
        setUndoErr("");
        showResult(r);
        tone(r.result === "ok", paperRef.current);
        loadHistory(); // ประวัติ + ยอดรวมจากเซิร์ฟเวอร์
      } catch {
        lastRef.current = { code: "", at: 0 };
        setNote("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [showResult, loadHistory],
  );
  scanRef.current = submit;

  // คืนตั๋วที่ซุ้มนี้ยิงไปแล้ว หรือคืนเงินสดที่ซุ้มนี้รับ (code ขึ้นต้น CASH-): ตั๋วกลับเป็น "ยังไม่ใช้" ฝั่งผู้ใช้ / เงินสดถูกหักออกจากยอด
  // ใช้จากหน้าผลและรายการล่าสุด
  async function undo(code: string) {
    if (undoBusy || busyRef.current || cashBusy) return;
    const isCash = code.startsWith("CASH-");
    const ask = isCash ? `คืนเงินสดรายการ ${code} ใช่ไหม?\nยอดเงินสดจะถูกหักออก` : `คืนตั๋ว ${code} ใช่ไหม?\nตั๋วจะกลับเป็นยังไม่ใช้`;
    if (!window.confirm(ask)) return;
    setUndoBusy(true);
    setUndoErr("");
    setNote("");
    const fail = (msg: string) => {
      setUndoErr(msg);
      if (!resultRef.current) setNote(msg);
    };
    try {
      const res = await fetch("/api/ticket/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      if (res.status === 401) {
        setGate("locked");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { result?: string; price?: number; msg?: string; error?: string };
      if (!res.ok || data.result !== "undone") {
        fail(data.msg ?? data.error ?? (isCash ? "คืนเงินสดไม่สำเร็จ ลองใหม่อีกครั้ง" : "คืนตั๋วไม่สำเร็จ ลองใหม่อีกครั้ง"));
        return;
      }
      loadHistory(); // ประวัติ + ยอดรวมจากเซิร์ฟเวอร์
      // ให้ยิงใบนี้ซ้ำได้ทันที
      lastRef.current = { code: "", at: 0 };
      pendRef.current = { code: "", count: 0, at: 0 };
      if (resultRef.current?.code === code) {
        showResult(null);
        resumeCam();
      }
      try {
        navigator.vibrate?.(60);
      } catch {
        /* ไม่รองรับการสั่น ข้ามได้ */
      }
    } catch {
      fail("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
    } finally {
      setUndoBusy(false);
    }
  }

  // เปิด/ปิดแผงกรอกเงินสด
  function openCash() {
    if (busyRef.current || resultRef.current || cashDoneRef.current) return;
    setCashInput("");
    setCashErr("");
    setCashOpen(true);
  }
  function closeCash() {
    if (cashBusy) return;
    setCashOpen(false);
    setCashInput("");
    setCashErr("");
    lastRef.current.at = Date.now(); // กล้องไม่อ่านซ้ำทันทีหลังปิดแผง
    pendRef.current = { code: "", count: 0, at: 0 };
    resumeCam();
  }

  // ปิดหน้าแสดงผลเงินสด แล้วสแกนต่อ
  function dismissCash() {
    setCashDone(null);
    lastRef.current.at = Date.now();
    pendRef.current = { code: "", count: 0, at: 0 };
    resumeCam();
  }

  const cashVal = Number(cashInput);
  const cashValid = cashInput !== "" && Number.isInteger(cashVal) && cashVal > 0 && cashVal <= CASH_MAX;

  // บันทึกเงินสดที่รับหน้างาน (เจ้าของซุ้มกดจำนวนเงินแล้วกดยืนยัน) ไปรวมกับยอดที่ยิงบาร์โค้ด
  async function submitCash() {
    if (!cashValid || cashBusy) return;
    setCashBusy(true);
    setCashErr("");
    try {
      const res = await fetch("/api/ticket/cash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: cashVal }),
      });
      if (res.status === 401) {
        setCashOpen(false);
        setGate("locked");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { result?: string; code?: string; amount?: number; at?: string; error?: string };
      if (!res.ok || data.result !== "cash" || !data.code) {
        setCashErr(data.error ?? "บันทึกเงินสดไม่สำเร็จ ลองใหม่อีกครั้ง");
        return;
      }
      const amount = typeof data.amount === "number" ? data.amount : cashVal;
      loadHistory(); // ประวัติ + ยอดรวมจากเซิร์ฟเวอร์
      tone(true);
      setCashOpen(false);
      setCashInput("");
      lastRef.current.at = Date.now();
      pendRef.current = { code: "", count: 0, at: 0 };
      setCashDone({ amount });
    } catch {
      setCashErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
    } finally {
      setCashBusy(false);
    }
  }

  // คีย์ลัดบนคอมพิวเตอร์: C = รับเงินสด, Enter = ยืนยัน/สแกนต่อ, Esc = ปิดแผง/หน้าผล
  keyRef.current = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const el = e.target as HTMLElement | null;
    const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    if (e.key === "Escape") {
      if (cashOpenRef.current) closeCash();
      else if (cashDoneRef.current) dismissCash();
      else if (resultRef.current) dismiss();
      else if (menuOpen) setMenuOpen(false);
      else return;
      e.preventDefault();
      return;
    }
    if (e.key === "Enter") {
      if (cashDoneRef.current) {
        e.preventDefault();
        dismissCash();
      } else if (resultRef.current) {
        e.preventDefault();
        dismiss();
      } else if (cashOpenRef.current && cashValid && !cashBusy) {
        e.preventDefault();
        submitCash();
      }
      return;
    }
    if ((e.key === "c" || e.key === "C") && !typing && !e.repeat) {
      if (!booth || booth.kind === "paper") return;
      if (busyRef.current || undoBusy || resultRef.current || cashOpenRef.current || cashDoneRef.current) return;
      e.preventDefault();
      openCash();
    }
  };
  // ปลดล็อกเสียง (iOS) ตั้งแต่แตะ/กดครั้งแรก
  useEffect(() => {
    const once = () => {
      unlockAudio();
      window.removeEventListener("pointerdown", once, true);
      window.removeEventListener("touchend", once, true);
      window.removeEventListener("keydown", once, true);
    };
    window.addEventListener("pointerdown", once, true);
    window.addEventListener("touchend", once, true);
    window.addEventListener("keydown", once, true);
    return () => {
      window.removeEventListener("pointerdown", once, true);
      window.removeEventListener("touchend", once, true);
      window.removeEventListener("keydown", once, true);
    };
  }, []);

  useEffect(() => {
    if (gate !== "ok") return;
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [gate]);

  // คอมพิวเตอร์ (เมาส์/คีย์บอร์ด): ให้เคอร์เซอร์อยู่ที่ช่องกรอกรหัสเสมอ ยิงด้วยเครื่องอ่านบาร์โค้ด USB ได้ทันที
  useEffect(() => {
    if (gate !== "ok" || result || cashOpen || cashDone) return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    manualRef.current?.focus({ preventScroll: true });
  }, [gate, result, cashOpen, cashDone]);

  // ติดตามขนาดจอ: จอกว้าง → เลย์เอาต์ 2 คอลัมน์ / มือถือหันแนวนอน → หมุนหน้ากลับ ให้ค้างเป็นแนวตั้ง
  useEffect(() => {
    // ล็อกแนวจอจริง (ได้เฉพาะบางเบราว์เซอร์ เช่น Android ที่ติดตั้งเป็นแอป) ที่เหลือใช้การหมุนหน้ากลับ
    const so = window.screen.orientation as unknown as { lock?: (o: "portrait") => Promise<void> } | undefined;
    so?.lock?.("portrait").catch(() => {});
    const upd = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      const land = w > h;
      const angle = window.screen.orientation?.angle ?? Number((window as unknown as { orientation?: number }).orientation ?? 0);
      // ต้องเช็กมุมเครื่องด้วย กันกรณีคีย์บอร์ดเด้งตอนแนวตั้งแล้วจอเตี้ยกว่ากว้าง
      const rot: 0 | 90 | -90 =
        !coarse || !land || Math.min(w, h) >= PHONE_MAX_SIDE ? 0 : angle === 90 ? 90 : angle === 270 || angle === -90 ? -90 : 0;
      setView({
        wide: rot === 0 && (w >= WIDE_MIN || (land && w >= LAND_MIN)),
        rot,
      });
    };
    upd();
    // iOS อัปเดตขนาดช้ากว่าอีเวนต์ orientationchange เล็กน้อย
    const onOri = () => {
      upd();
      setTimeout(upd, 250);
    };
    window.addEventListener("resize", upd);
    window.addEventListener("orientationchange", onOri);
    return () => {
      window.removeEventListener("resize", upd);
      window.removeEventListener("orientationchange", onOri);
    };
  }, []);

  // ค่าที่กล้องอ่านได้: กรองรูปแบบรหัส + ต้องอ่านได้ค่าเดิมติดกัน CONFIRM_READS ครั้งก่อนส่ง
  const onCamRead = useCallback((raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!CODE_RE.test(code)) return;
    const now = Date.now();
    const p = pendRef.current;
    if (p.code === code && now - p.at < CONFIRM_WINDOW_MS) {
      p.count += 1;
      p.at = now;
    } else {
      pendRef.current = { code, count: 1, at: now };
    }
    if (pendRef.current.count >= CONFIRM_READS) {
      pendRef.current = { code: "", count: 0, at: 0 };
      scanRef.current(code);
    }
  }, []);

  // เปิดกล้องหลังล็อกอิน (และเมื่อกดปุ่มเปิดกล้อง): อ่านเฉพาะ Code128
  // ใช้ BarcodeDetector ของเบราว์เซอร์ก่อน (เร็วกว่า) ถ้าไม่รองรับใช้ zxing แทน
  // ปิดกล้อง = หยุดสตรีมและปล่อยกล้องคืนเครื่องจริง ๆ
  useEffect(() => {
    if (gate !== "ok" || !camOn) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: MediaStream | null = null;
    setCamErr("");
    setZoomCap(null);
    pendRef.current = { code: "", count: 0, at: 0 };

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setCamErr("เปิดกล้องไม่ได้ ต้องเปิดเว็บผ่าน HTTPS (หรือ localhost) และใช้เบราว์เซอร์ที่รองรับกล้อง");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        track.addEventListener("ended", () => {
          if (!cancelled) setCamKey((k) => k + 1); // กล้องหลุด ให้เปิดใหม่
        });
        const caps = (track.getCapabilities?.() ?? {}) as TrackCaps;
        if (caps.focusMode?.includes("continuous")) {
          track.applyConstraints({ advanced: [{ focusMode: "continuous" } as unknown as MediaTrackConstraintSet] }).catch(() => {});
        }
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
          setZoomCap({ min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step || 0.1 });
          setZoom(caps.zoom.min);
        }

        const BD = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
        let detector: BarcodeDetectorLike | null = null;
        if (BD) {
          try {
            const formats = await BD.getSupportedFormats?.();
            if (!formats || formats.includes("code_128")) detector = new BD({ formats: ["code_128"] });
          } catch {
            detector = null;
          }
        }
        if (cancelled) return;

        // อ่านจากแคนวาสเอง สลับอ่านภาพปกติกับภาพหมุน 90° เพราะบาร์โค้ดอาจอยู่แนวตั้งในเฟรม (เช่น ตอนหันมือถือแนวนอน)
        let decode: (src: HTMLCanvasElement) => Promise<string | null>;
        if (detector) {
          const d = detector;
          decode = async (src) => (await d.detect(src))[0]?.rawValue ?? null;
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import("@zxing/browser"),
            import("@zxing/library"),
          ]);
          const hints = new Map<import("@zxing/library").DecodeHintType, unknown>();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints);
          decode = async (src) => reader.decodeFromCanvas(src).getText(); // อ่านไม่เจอจะ throw
        }
        if (cancelled) return;

        video.srcObject = stream;
        await video.play().catch(() => {});
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("no canvas");
        let turned = false;
        const loop = async () => {
          if (cancelled) return;
          if (!document.hidden && video.readyState >= 2 && video.videoWidth > 0) {
            let hit = false;
            try {
              const w = video.videoWidth;
              const h = video.videoHeight;
              canvas.width = turned ? h : w;
              canvas.height = turned ? w : h;
              if (turned) {
                ctx.translate(h, 0);
                ctx.rotate(Math.PI / 2);
              }
              ctx.drawImage(video, 0, 0, w, h);
              const text = await decode(canvas);
              if (!cancelled && text) {
                hit = true;
                onCamRead(text);
              }
            } catch {
              /* เฟรมนี้อ่านไม่ได้ ข้ามไปเฟรมถัดไป */
            }
            if (!hit) turned = !turned; // อ่านติดแนวไหน เฟรมต่อไปอ่านแนวเดิม จะยืนยันได้เร็ว
          }
          if (!cancelled) timer = setTimeout(loop, SCAN_INTERVAL_MS);
        };
        loop();
      } catch (e) {
        stream?.getTracks().forEach((t) => t.stop());
        if (cancelled) return;
        const name = e instanceof Error ? e.name : "";
        setCamErr(
          name === "NotAllowedError"
            ? "ไม่ได้อนุญาตใช้กล้อง กดอนุญาตในเบราว์เซอร์แล้วกดเปิดกล้องใหม่"
            : "เปิดกล้องไม่สำเร็จ ใช้ช่องกรอกรหัสด้านล่างแทนได้",
        );
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      trackRef.current = null;
      const v = videoRef.current;
      if (v) v.srcObject = null;
    };
  }, [gate, camOn, camKey, onCamRead]);

  // กันภาพกล้องค้าง: ถ้าเวลาวิดีโอไม่เดินติดกัน 2 รอบ (ทั้งที่มีสตรีมอยู่) ให้เปิดกล้องใหม่เอง
  useEffect(() => {
    if (gate !== "ok" || !camOn) return;
    let last = -1;
    let stuck = 0;
    const id = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.srcObject || document.hidden) {
        last = -1;
        stuck = 0;
        return;
      }
      if (v.paused) v.play().catch(() => {});
      if (v.currentTime === last) {
        stuck += 1;
        if (stuck >= 2) {
          stuck = 0;
          last = -1;
          setCamKey((k) => k + 1);
          return;
        }
      } else {
        stuck = 0;
      }
      last = v.currentTime;
    }, STALL_CHECK_MS);
    return () => clearInterval(id);
  }, [gate, camOn]);

  // กันหน้าจอดับระหว่างสแกน + เปิดกล้องใหม่ถ้ากลับมาจากพื้นหลังแล้วกล้องหลุด
  useEffect(() => {
    if (gate !== "ok" || !camOn) return;
    type WL = { release: () => Promise<void> };
    const nav = navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<WL> } };
    let lock: WL | null = null;
    let off = false;
    const getLock = async () => {
      try {
        const l = (await nav.wakeLock?.request("screen")) ?? null;
        if (off) l?.release().catch(() => {});
        else lock = l;
      } catch {
        /* ไม่รองรับหรือไม่อนุญาต ข้ามได้ */
      }
    };
    getLock();
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      getLock();
      const t = trackRef.current;
      if (t && t.readyState !== "live") setCamKey((k) => k + 1);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      off = true;
      document.removeEventListener("visibilitychange", onVis);
      lock?.release().catch(() => {});
    };
  }, [gate, camOn]);

  // โหลดประวัติเมื่อเข้าสู่ระบบ / เปลี่ยนตัวกรอง
  useEffect(() => {
    if (gate !== "ok") return;
    loadHistory();
  }, [gate, histFilter, loadHistory]);

  // รีเฟรชประวัติเป็นระยะ และตอนกลับมาที่หน้านี้ (เห็นรายการจากเครื่องอื่นของซุ้มเดียวกัน)
  useEffect(() => {
    if (gate !== "ok") return;
    const id = setInterval(() => {
      if (!document.hidden) loadHistory();
    }, HIST_REFRESH_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") loadHistory();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [gate, loadHistory]);

  // ซูม
  useEffect(() => {
    const t = trackRef.current;
    if (!t || !zoomCap) return;
    t.applyConstraints({ advanced: [{ zoom } as unknown as MediaTrackConstraintSet] }).catch(() => {});
  }, [zoom, zoomCap]);

  // ล้าง timer ข้อความเงินสดตอนออกจากหน้า
  useEffect(() => {
    return () => {
      if (cashTimer.current) clearTimeout(cashTimer.current);
    };
  }, []);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    if (!user.trim() || !pw || pwBusy) return;
    unlockAudio();
    setPwBusy(true);
    setPwErr("");
    try {
      const res = await fetch("/api/ticket/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: user.trim(), password: pw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setPwErr(data.error ?? "เข้าสู่ระบบไม่สำเร็จ");
      else {
        setPw("");
        setBooth((data.booth as BoothInfo | undefined) ?? null);
        setBoothIds(Array.isArray(data.boothIds) ? (data.boothIds as string[]) : []);
        setOkCount(0);
        setOkAmount(0);
        setCashCount(0);
        setCashAmount(0);
        setCashMsg("");
        setCashDone(null);
        setHistory([]);
        resetPaging();
        setHistErr("");
        setHistFilter("all");
        setGate("ok"); // ประวัติของซุ้มนี้จะถูกโหลดจากเซิร์ฟเวอร์อัตโนมัติ
      }
    } catch {
      setPwErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    }
    setPwBusy(false);
  }

  async function lock() {
    await fetch("/api/ticket/login", { method: "DELETE" }).catch(() => {});
    histReq.current += 1; // ทิ้งคำขอประวัติที่ค้างอยู่
    showResult(null);
    setUndoErr("");
    setHistory([]);
    resetPaging();
    setHistLoading(false);
    setHistErr("");
    setHistFilter("all");
    setOkCount(0);
    setOkAmount(0);
    setCashCount(0);
    setCashAmount(0);
    setCashOpen(false);
    setCashInput("");
    setCashErr("");
    setCashMsg("");
    setCashDone(null);
    setCamOn(true);
    setMenuOpen(false);
    setBooth(null);
    setBoothIds([]);
    setUser("");
    setGate("locked");
  }

  const { wide, rot } = view;
  // มือถือแนวนอน: หมุนทั้งหน้ากลับ ให้ตำแหน่งทุกอย่างติดตัวเครื่องเหมือนตอนถือแนวตั้ง
  const rotStyle: CSSProperties | undefined = rot
    ? {
        position: "fixed",
        top: 0,
        left: 0,
        width: "100dvh",
        height: "100dvw",
        overflow: "hidden",
        transformOrigin: "top left",
        transform: rot === 90 ? "rotate(-90deg) translateX(-100%)" : "rotate(90deg) translateY(-100%)",
      }
    : undefined;
  // ภาพกล้องไม่ต้องหมุนตามหน้า (ไม่งั้นภาพจะตะแคง) กรอบกล้องเป็น 4:3 จึงสลับกว้าง/สูงเป็น 75% / 133.333%
  const videoStyle: CSSProperties | undefined = rot
    ? {
        position: "absolute",
        top: "50%",
        left: "50%",
        width: "75%",
        height: "133.3333%",
        maxWidth: "none",
        transform: `translate(-50%, -50%) rotate(${rot}deg)`,
      }
    : undefined;
  const scrollCls = rot ? "h-full overflow-y-auto overscroll-contain" : undefined;

  const shell = `${rot ? "" : "min-h-screen "}bg-[#141414] text-white [color-scheme:dark] ${appFont.className}`;
  // ช่องกรอกต้องใช้ตัวอักษรอย่างน้อย 16px (text-base) ไม่งั้น iOS Safari จะซูมหน้าจอตอนแตะช่อง
  const inputCls =
    "min-h-12 w-full rounded-xl border border-white/15 bg-[#2a2a2a] px-4 py-3 text-base text-white outline-none focus:border-white/60 focus:ring-2 focus:ring-white/20";

  if (gate !== "ok") {
    return (
      <div className={shell} style={rotStyle}>
        <div className={scrollCls}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">สแกนรับตั๋ว</h1>
          {gate === "loading" ? (
            <p className="mt-3 text-sm text-white/60">กำลังโหลด...</p>
          ) : (
            <>
              <p className="mt-3 text-sm text-white/60">เข้าสู่ระบบด้วยบัญชีของซุ้มเพื่อเริ่มสแกน</p>
              <form onSubmit={unlock} className="mt-5 flex flex-col gap-3">
                <input
                  type="text"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="ชื่อผู้ใช้ของซุ้ม"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                  maxLength={60}
                  className={inputCls}
                />
                <input
                  type="password"
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  placeholder="รหัสผ่าน"
                  autoComplete="current-password"
                  maxLength={200}
                  className={inputCls}
                />
                {pwErr && (
                  <p role="alert" className="text-sm font-medium text-red-500">
                    {pwErr}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={pwBusy || pw.length === 0 || user.trim().length === 0}
                  className="mt-1 min-h-12 w-full rounded-2xl bg-[#e50914] py-3 text-sm font-bold text-white disabled:opacity-60"
                >
                  {pwBusy ? "กำลังตรวจสอบ..." : "เข้าสู่หน้าสแกน"}
                </button>
              </form>
            </>
          )}
        </main>
        </div>
      </div>
    );
  }

  const meta = result ? META[result.result] : null;
  const isPaperBooth = booth?.kind === "paper";
  const teamIdx = booth && !isPaperBooth ? teamIndexOf(booth.id, boothIds) : -1; // คันของซุ้มนี้ในหน้า game
  const celebrate =
    teamIdx >= 0 ? (
      <BoothMascot idx={teamIdx} scale={2.2} />
    ) : (
      <div
        aria-hidden="true"
        className="mb-6 flex h-28 w-28 items-center justify-center rounded-full bg-white text-7xl font-extrabold leading-none text-green-600 shadow-lg md:h-32 md:w-32 md:text-8xl"
      >
        ✓
      </div>
    );
  const resultSub = result
    ? (result.msg ?? (result.result === "ok" && isPaperBooth ? "ให้ตั๋วกระดาษได้" : META[result.result].sub))
    : "";

  return (
    <div className={shell} style={rotStyle}>
      <div className={scrollCls}>
      <main className={wide ? "mx-auto w-full max-w-6xl px-8 pb-10 pt-6" : "mx-auto w-full max-w-md px-4 pb-10 pt-5 md:max-w-2xl"}>
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white/60">สแกนรับตั๋ว</p>
            <h1 className="truncate text-2xl font-bold">{booth?.name ?? "สแกนรับตั๋ว"}</h1>
            {isPaperBooth ? (
              <p className="mt-0.5 text-xs text-white/60">ผ่านแล้วทั้งหมด {okCount} ใบ</p>
            ) : (
              <div className="mt-0.5 text-xs text-white/60">
                <p>
                  ยิงบาร์โค้ด {okCount} ใบ · {baht(okAmount)}
                </p>
                <p>
                  เงินสด {cashCount} ครั้ง · {baht(cashAmount)}
                </p>
                <p className="font-bold text-white/90">รวมทั้งหมด {baht(okAmount + cashAmount)}</p>
              </div>
            )}
          </div>
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="เมนู"
              className={`relative z-30 flex h-11 w-11 items-center justify-center rounded-full ${
                menuOpen ? "bg-white text-black" : "border border-white/40 text-white"
              }`}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M3 5h14M3 10h14M3 15h14" />
              </svg>
            </button>
            {menuOpen && (
              <>
                <button
                  type="button"
                  aria-label="ปิดเมนู"
                  tabIndex={-1}
                  onClick={() => setMenuOpen(false)}
                  className="fixed inset-0 z-20 cursor-default"
                />
                <div
                  role="menu"
                  className="absolute right-0 top-full z-30 mt-2 flex w-48 flex-col gap-2 rounded-2xl border border-white/15 bg-[#1f1f1f] p-2 shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={lock}
                    className="min-h-11 rounded-full border border-white/40 px-4 py-2.5 text-sm font-bold"
                  >
                    ออกจากระบบ
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        <div className={wide ? "mt-2 grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start gap-8" : undefined}>
        <div className="min-w-0">
        <div
          className="relative mt-4 aspect-[4/3] w-full overflow-hidden rounded-3xl border border-white/10 bg-black"
          style={wide ? { maxHeight: "calc(100dvh - 9rem)", minHeight: 180 } : undefined}
        >
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" style={videoStyle} />
          {camOn && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-[8%] top-1/2 h-[34%] -translate-y-1/2 rounded-2xl border-2 border-white/70"
            />
          )}
          {!camOn && (
            <div className="absolute inset-0 flex items-center justify-center bg-black p-6 text-center text-sm text-white/60">
              ปิดกล้องอยู่ กดปุ่ม “เปิดกล้อง” เพื่อสแกน
            </div>
          )}
          {camOn && camErr && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-white/80">
              {camErr}
            </div>
          )}
          {busy && (
            <div className="absolute inset-x-0 bottom-0 bg-black/60 py-2 text-center text-sm font-semibold">กำลังตรวจสอบ...</div>
          )}
          <button
            type="button"
            onClick={() => setCamOn((v) => !v)}
            aria-pressed={camOn}
            className={`absolute right-3 top-3 z-10 min-h-11 rounded-full px-5 py-2.5 text-sm font-bold ${
              camOn ? "border border-white/50 bg-black/60 text-white" : "bg-[#e50914] text-white"
            }`}
          >
            {camOn ? "ปิดกล้อง" : "เปิดกล้อง"}
          </button>
        </div>

        {camOn && zoomCap && (
          <div className="mt-3 flex items-center gap-3">
            <input
              type="range"
              min={zoomCap.min}
              max={zoomCap.max}
              step={zoomCap.step}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="ซูมกล้อง"
              className="h-11 min-w-0 flex-1 accent-[#e50914]"
            />
          </div>
        )}

        {note && (
          <p role="alert" className="mt-3 text-center text-sm font-medium text-red-500">
            {note}
          </p>
        )}

        {cashMsg && (
          <p role="status" className="mt-3 text-center text-sm font-semibold text-green-500">
            ✓ {cashMsg}
          </p>
        )}

        {!isPaperBooth && (
          <button
            type="button"
            onClick={openCash}
            disabled={busy || undoBusy}
            className="mt-4 min-h-14 w-full rounded-2xl bg-green-600 px-5 py-3 text-base font-bold text-white hover:bg-green-500 disabled:opacity-50"
          >
            รับเงินสด
          </button>
        )}

        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit(manual);
            setManual("");
          }}
        >
          <input
            ref={manualRef}
            value={manual}
            onChange={(e) => setManual(e.target.value.toUpperCase())}
            placeholder={isPaperBooth ? "PD-BP-XXXXXXXX" : "PD-BT-XXXXXXXX"}
            aria-label="กรอกรหัสตั๋ว"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={30}
            className={`${inputCls} font-mono`}
          />
          <button
            type="submit"
            disabled={busy || manual.trim().length === 0}
            className="min-h-12 shrink-0 rounded-xl bg-[#e50914] px-5 text-sm font-bold text-white disabled:opacity-50"
          >
            ตรวจ
          </button>
        </form>

        {wide && (
        <p className="mt-3 text-xs text-white/40">
          {isPaperBooth ? "คีย์ลัด: Enter = ยืนยัน/สแกนต่อ · Esc = ปิด" : "คีย์ลัด: C = รับเงินสด · Enter = ยืนยัน/สแกนต่อ · Esc = ปิด"} · ยิงด้วยเครื่องอ่านบาร์โค้ด USB ได้ที่ช่องกรอกรหัส
        </p>
        )}
        </div>

        <div className={wide ? "sticky top-4 max-h-[calc(100dvh-2rem)] min-w-0 overflow-y-auto pr-1" : "min-w-0"}>
        <section aria-label="ประวัติ" className={wide ? "mt-4" : "mt-6"}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-white/70">ประวัติของซุ้ม (ทุกเครื่อง)</h2>
            <button
              type="button"
              onClick={() => loadHistory()}
              disabled={histLoading}
              className="min-h-9 rounded-full border border-white/30 px-3 py-1 text-xs font-bold disabled:opacity-50"
            >
              {histLoading ? "กำลังโหลด..." : "รีเฟรช"}
            </button>
          </div>

          {!isPaperBooth && (
            <div className="mt-3 flex gap-2" role="group" aria-label="กรองประวัติ">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => changeFilter(f.key)}
                  aria-pressed={histFilter === f.key}
                  className={`min-h-10 flex-1 rounded-full px-4 py-2 text-sm font-bold ${
                    histFilter === f.key ? "bg-white text-black" : "border border-white/30 text-white"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {histErr && (
            <p role="alert" className="mt-3 text-center text-sm font-medium text-red-500">
              {histErr}
            </p>
          )}

          {history.length === 0 && !histLoading && !histErr && (
            <p className="mt-4 text-center text-sm text-white/50">ยังไม่มีประวัติ</p>
          )}

          {history.length > 0 && (
            <ul className="mt-3 flex flex-col gap-2">
              {history.map((h, i) => (
                <li key={`${h.code}-${h.at}-${i}`} className="flex items-center justify-between gap-3 rounded-2xl bg-[#1f1f1f] px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-bold">{h.code}</p>
                    <p className="truncate text-xs text-white/50">
                      {h.result === "cash"
                        ? `เงินสด ${baht(h.price ?? 0)}`
                        : `${h.name ?? "-"}${h.result === "ok" && (h.price ?? 0) > 0 ? ` · ${baht(h.price ?? 0)}` : ""}`}
                    </p>
                    <p className="truncate text-xs text-white/40">{fmt(h.at)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {(h.result === "ok" || h.result === "cash") && !h.undone && (
                      <button
                        type="button"
                        onClick={() => undo(h.code)}
                        disabled={undoBusy || busy || cashBusy}
                        aria-label={h.result === "cash" ? `คืนเงินสด ${h.code}` : `คืนตั๋ว ${h.code}`}
                        className="min-h-9 rounded-full border border-white/40 px-3 py-1 text-xs font-bold disabled:opacity-50"
                      >
                        {h.result === "cash" ? "คืนเงินสด" : "คืนตั๋ว"}
                      </button>
                    )}
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        h.undone
                          ? "bg-white/20 text-white"
                          : h.result === "ok"
                            ? "bg-green-600 text-white"
                            : h.result === "cash"
                              ? "bg-sky-600 text-white"
                              : h.result === "wrong_type"
                                ? "bg-amber-500 text-black"
                                : "bg-red-600 text-white"
                      }`}
                    >
                      {h.undone ? "คืนแล้ว" : h.result === "cash" ? "เงินสด" : META[h.result].title}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {histPages > 1 && (
            <nav aria-label="หน้าประวัติ" className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => goPage(histPage - 1)}
                disabled={histLoading || histPage <= 1}
                aria-label="หน้าก่อนหน้า"
                className="min-h-10 min-w-10 rounded-full border border-white/30 px-3 text-sm font-bold disabled:opacity-40"
              >
                ‹
              </button>
              {pageList(histPage, histPages).map((n, i) =>
                n === "…" ? (
                  <span key={`gap-${i}`} className="px-1 text-sm text-white/50">
                    …
                  </span>
                ) : (
                  <button
                    key={n}
                    type="button"
                    onClick={() => goPage(n)}
                    disabled={histLoading}
                    aria-current={n === histPage ? "page" : undefined}
                    className={`min-h-10 min-w-10 rounded-full px-3 text-sm font-bold disabled:opacity-60 ${
                      n === histPage ? "bg-white text-black" : "border border-white/30 text-white"
                    }`}
                  >
                    {n}
                  </button>
                ),
              )}
              <button
                type="button"
                onClick={() => goPage(histPage + 1)}
                disabled={histLoading || histPage >= histPages}
                aria-label="หน้าถัดไป"
                className="min-h-10 min-w-10 rounded-full border border-white/30 px-3 text-sm font-bold disabled:opacity-40"
              >
                ›
              </button>
            </nav>
          )}
        </section>
        </div>
        </div>
      </main>
      </div>

      {cashOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="รับเงินสด"
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-3 sm:items-center"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#1f1f1f] p-5">
            <h2 className="text-xl font-bold">รับเงินสด</h2>
            <p className="mt-1 text-xs text-white/60">ผู้เล่นจ่ายเงินสดแทนการยิงบาร์โค้ด กดจำนวนเงินหรือกรอกเอง แล้วกดยืนยัน</p>

            <p className="mt-4 text-center text-5xl font-extrabold">{cashValid ? baht(cashVal) : "฿0"}</p>

            <div className="mt-4 grid grid-cols-3 gap-2">
              {CASH_QUICK.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => {
                    setCashInput(String(v));
                    setCashErr("");
                  }}
                  aria-pressed={cashInput === String(v)}
                  className={`min-h-12 rounded-xl text-base font-bold ${
                    cashInput === String(v) ? "bg-white text-black" : "border border-white/30 text-white"
                  }`}
                >
                  {baht(v)}
                </button>
              ))}
            </div>

            <input
              value={cashInput}
              onChange={(e) => {
                setCashInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                setCashErr("");
              }}
              placeholder="กรอกจำนวนเงินเอง (บาท)"
              aria-label="จำนวนเงินสด (บาท)"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="done"
              className={`${inputCls} mt-3`}
            />

            {cashErr && (
              <p role="alert" className="mt-3 text-sm font-medium text-red-500">
                {cashErr}
              </p>
            )}

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={closeCash}
                disabled={cashBusy}
                className="min-h-14 flex-1 rounded-2xl border border-white/40 py-3 text-base font-bold disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={submitCash}
                disabled={!cashValid || cashBusy}
                className="min-h-14 flex-[1.6] rounded-2xl bg-green-600 py-3 text-base font-bold text-white disabled:opacity-50"
              >
                {cashBusy ? "กำลังบันทึก..." : cashValid ? `ยืนยันรับเงินสด ${baht(cashVal)}` : "ยืนยันรับเงินสด"}
              </button>
            </div>
          </div>
        </div>
      )}

      {result && meta && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center px-6 text-center text-white ${meta.bg}`}
        >
          {result.result === "ok" && celebrate}
          <p className="text-5xl font-extrabold md:text-6xl">{meta.title}</p>
          <p className="mt-2 text-lg font-semibold">{resultSub}</p>
          {result.result === "ok" && (result.price ?? 0) > 0 && (
            <p className="mt-2 text-2xl font-extrabold">มูลค่า {baht(result.price ?? 0)}</p>
          )}
          {result.name && (
            <p className="mt-6 text-xl font-bold">
              {result.name}
              {result.phone ? ` · ${result.phone}` : ""}
            </p>
          )}
          <p className="mt-2 break-all font-mono text-sm opacity-90">{result.code}</p>
          {result.result === "duplicate" && result.usedAt && (
            <p className="mt-2 text-sm font-semibold">
              ยิงครั้งแรกเมื่อ {fmt(result.usedAt)}
              {result.usedByName ? ` ที่ ${result.usedByName}` : ""}
            </p>
          )}
          {undoErr && (
            <p role="alert" className="mt-4 rounded-xl bg-black/40 px-4 py-2 text-sm font-semibold">
              {undoErr}
            </p>
          )}
          <button
            type="button"
            onClick={dismiss}
            autoFocus
            disabled={undoBusy}
            className="mt-8 min-h-14 w-full max-w-xs rounded-full bg-white px-8 py-3 text-lg font-bold text-black disabled:opacity-60"
          >
            {result.result === "ok" ? "ยืนยัน" : "สแกนต่อ"}
          </button>
        </div>
      )}

      {cashDone && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-green-600 px-6 text-center text-white"
        >
          {celebrate}
          <p className="text-5xl font-extrabold md:text-6xl">รับเงินสดแล้ว</p>
          <p className="mt-2 text-2xl font-extrabold">{baht(cashDone.amount)}</p>
          <button
            type="button"
            onClick={dismissCash}
            autoFocus
            className="mt-8 min-h-14 w-full max-w-xs rounded-full bg-white px-8 py-3 text-lg font-bold text-black"
          >
            ยืนยัน
          </button>
        </div>
      )}
    </div>
  );
}