"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

const POLL_MS = 5000; // ดึงยอดสดทุกกี่ ms
const FETCH_TIMEOUT_MS = 10000;
const MOVE_MS = 2600; // รถ "เคลื่อนที่" (เล่นแอนิเมชันตอนวิ่ง) นานกี่ ms หลังยอดเพิ่ม
const FIRE_FADE_MS = 1800; // ค้างไฟไว้กี่ ms หลังดับ (ให้เล่นแอนิเมชันหรี่ไฟจบก่อนค่อยถอดออกจาก DOM)
const TARGET_KEY = "pd-game-target";
const LEAD_BOOST = 2.5; // ขยายระยะห่างของอันดับ 1 จากอันดับ 2 (เท่าของระยะห่างจริง)
const LEAD_PAD = 0.04; // ระยะห่างขั้นต่ำที่เพิ่มให้อันดับ 1 (สัดส่วนของถนน) เมื่อยอดนำจริง
const LEAD_MAX = 0.97; // อันดับ 1 ที่ยังไม่ถึงเส้นชัย ไม่วิ่งเกินจุดนี้ (กันดูเหมือนชนะแล้ว)

type Gate = "loading" | "ok" | "locked";
type Booth = { id: string; name: string; amount: number; ids?: string[]; members?: string[] };

const COLORS = ["#d7132a", "#1fb6ff", "#ffc107", "#2ecc71", "#a46bff", "#ff8a1f", "#ff6fb5", "#f15bb5", "#5c7cfa", "#e5484d"];
const ANIMALS = ["🐻", "🐱", "🐰", "🐶", "🐼", "🦊", "🐸", "🐯", "🐷", "🐵", "🐨", "🦁"];
const CONFETTI = ["🎉", "⭐", "✨", "🎊", "🍀", "💛"];

const baht = (n: number) => n.toLocaleString("th-TH");

// AbortSignal.timeout ไม่มีในเบราว์เซอร์รุ่นเก่า (Safari < 16 ฯลฯ) ถ้าไม่มีก็ไม่ตั้ง timeout แทนที่จะพังทั้งหน้า
const timeoutSignal = (ms: number): AbortSignal | undefined => {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  return undefined;
};

// ทีม (รถ 1 คัน) กับซุ้มที่ประจำ: ids = id ซุ้มใน BOOTHS (b1-b15)
// ลำดับในรายการนี้ = idx ของรถ (กำหนดสี/รูปหัว/เลนของรถคันนั้น) ถ้าเปลี่ยน id ซุ้มในไฟล์ BOOTHS ต้องแก้ที่นี่ด้วย
const TEAM_GROUPS: { name: string; ids: string[] }[] = [
  { name: "พี่แป้น", ids: ["b7", "b8"] },
  { name: "พี่ปุ๊ก", ids: ["b13", "b14", "b15"] },
  { name: "พี่ติ๊", ids: ["b12"] },
  { name: "พี่ติ๊ก", ids: ["b9", "b10", "b11"] },
  { name: "พี่หน่อย", ids: ["b3", "b4"] },
  { name: "พี่ปอนด์", ids: ["b1", "b2"] },
  { name: "พี่เม่น", ids: ["b5", "b6"] },
];

// รวมยอดซุ้มเป็นทีมตาม TEAM_GROUPS (ซุ้มที่ไม่มีในรายการจะถูกข้าม)
function makeTeams(list: Booth[]): Booth[] {
  return TEAM_GROUPS.map((g, i) => {
    const members = g.ids.map((id) => list.find((b) => b.id === id)).filter((b): b is Booth => b !== undefined);
    return {
      id: `team-${i}`,
      name: g.name,
      amount: members.reduce((sum, b) => sum + b.amount, 0),
      ids: g.ids,
      members: members.map((b) => b.name),
    };
  });
}

// ตัวเลขเงินที่ไล่ขึ้น/ลงนุ่ม ๆ เมื่อค่าเปลี่ยน: เขียนข้อความลง DOM ตรง ๆ ด้วย rAF (ไม่ setState ทุกเฟรม) ลดงานรีเรนเดอร์ตอนรถวิ่งพร้อมกันหลายคัน
const COUNT_MS = 1400;
function Money({ amount }: { amount: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cur = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = cur.current;
    if (from === amount) {
      el.textContent = `฿${baht(amount)}`;
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / COUNT_MS);
      const v = Math.round(from + (amount - from) * (1 - Math.pow(1 - p, 3)));
      cur.current = v;
      el.textContent = `฿${baht(v)}`;
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [amount]);
  return <span ref={ref}>฿{baht(0)}</span>;
}

// แอนิเมชันตอนรถเคลื่อนที่ สุ่ม 1 แบบใหม่ทุกครั้งที่ยอดเพิ่ม (รถวิ่งอยู่แล้วก็สุ่มใหม่):
// เลื่อนธรรมดา / ตัวรถเด้ง / ล้อหมุนเร็ว / ควันท้ายรถ / ยกล้อ + ล้อติดไฟ
const MOVE_STYLES = ["plain", "bounce", "spin", "smoke", "fire"] as const;
type MoveStyle = (typeof MOVE_STYLES)[number];
type Anim = { style: MoveStyle; n: number }; // n = ลำดับครั้งที่เล่น
const MAX_FIRE = 2; // ติดไฟพร้อมกันได้ไม่เกินกี่คัน (ไฟมีวงกลมแอนิเมชันเยอะ ถ้าติดพร้อมกันหลายคันจะกระตุก)
const NON_FIRE_STYLES = MOVE_STYLES.filter((s) => s !== "fire");
let animSeq = 0;
const pickStyle = (): MoveStyle => MOVE_STYLES[Math.floor(Math.random() * MOVE_STYLES.length)];
const withMoving = (m: Map<string, Anim>, ids: string[]) => {
  const n = new Map(m);
  let fires = 0;
  n.forEach((a) => {
    if (a.style === "fire") fires++;
  });
  for (const id of ids) {
    const was = n.get(id)?.style === "fire";
    let s = pickStyle();
    if (s === "fire" && !was && fires >= MAX_FIRE) s = NON_FIRE_STYLES[Math.floor(Math.random() * NON_FIRE_STYLES.length)];
    if (was && s !== "fire") fires--;
    if (!was && s === "fire") fires++;
    n.set(id, { style: s, n: ++animSeq });
  }
  return n;
};
const withoutMoving = (m: Map<string, Anim>, id: string) => {
  const n = new Map(m);
  n.delete(id);
  return n;
};

// ===== DEMO START (โหมดทดสอบด้วยข้อมูลปลอม) =====================================
// วิธีเอาออก:
//   1) ลบบล็อกนี้ทั้งหมด ตั้งแต่ DEMO START ถึง DEMO END
//   2) ค้นหาคำว่า "DEMO:" ใน GamePage แล้วทำตามคอมเมนต์ท้ายบรรทัดนั้นให้ครบ (มี 9 จุด)
// ไม่มีส่วนอื่นของโค้ดที่พึ่งบล็อกนี้ และโหมดนี้ไม่เขียน/ไม่แก้ข้อมูลจริงเลย
const DEMO_BOOTHS = 15; // จำนวนซุ้มปลอม (id b1-b15 ตรงกับของจริง จับกลุ่มเป็น 7 ทีมตาม TEAM_GROUPS)
const DEMO_GOAL = 30000; // เส้นชัยของโหมดทดสอบ (ไม่ใช้ค่าที่ตั้งไว้จริง)
const DEMO_TICK_MS = 1400; // ทุกกี่ ms ที่สุ่มยอดเพิ่มหนึ่งรอบ (ถี่ + ก้าวเล็ก = ลื่น)
const DEMO_STAGGER_MS = 700; // กระจายเวลาเริ่มแอนิเมชันของแต่ละซุ้มในรอบเดียวกัน ไม่ให้ทุกคันเริ่มพร้อมกันในเฟรมเดียว (กันกระตุก)

// จังหวะของแต่ละซุ้ม: วิ่งปกติ / หยุดนิ่ง / พุ่มแซง (สลับกันไปเรื่อย ๆ)
type Pace = { mode: "cruise" | "stall" | "sprint"; left: number };
const randInt = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

function useDemoRace() {
  const [active, setActive] = useState(false);
  const [booths, setBooths] = useState<Booth[]>([]);
  const [moving, setMoving] = useState<Map<string, Anim>>(new Map());
  const cur = useRef<Booth[]>([]);
  const pace = useRef<Pace[]>([]);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const offs = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearAll = useCallback(() => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
    offs.current.forEach((t) => clearTimeout(t));
    offs.current.clear();
  }, []);

  // สุ่มเพิ่มยอดหนึ่งรอบ แล้วหยุดเองเมื่อมีทีมถึงเส้นชัย
  const step = useCallback(() => {
    const grown: string[] = [];
    const next = cur.current.map((b, i) => {
      let p = pace.current[i];
      if (!p || p.left <= 0) {
        const r = Math.random();
        p =
          r < 0.25
            ? { mode: "stall", left: randInt(3, 7) } // หยุดอยู่กับที่สักพัก
            : r < 0.5
              ? { mode: "sprint", left: randInt(2, 4) } // พุ่งแซง
              : { mode: "cruise", left: randInt(3, 7) };
      }
      pace.current[i] = { ...p, left: p.left - 1 };
      if (p.mode === "stall") return b;
      const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
      // วิ่งปกติบวกทีละ 50 / พุ่งแซงบวกก้อนใหญ่เป็นเลขกลม ๆ
      const add = p.mode === "sprint" ? pick([100, 200, 300, 500, 1000]) : pick([50, 50, 50, 50, 100]);
      grown.push(b.id);
      return { ...b, amount: b.amount + add };
    });
    cur.current = next;
    setBooths(next);
    // เริ่มแอนิเมชันของแต่ละซุ้มคนละจังหวะ (กระจายภายใน DEMO_STAGGER_MS) แทนที่จะเริ่มพร้อมกันทั้งหมดในเฟรมเดียว
    for (const id of grown) {
      const old = offs.current.get(id);
      if (old) clearTimeout(old);
      offs.current.set(
        id,
        setTimeout(() => {
          setMoving((m) => withMoving(m, [id]));
          offs.current.set(
            id,
            setTimeout(() => {
              setMoving((m) => withoutMoving(m, id));
              offs.current.delete(id);
            }, MOVE_MS),
          );
        }, randInt(0, DEMO_STAGGER_MS)),
      );
    }
    if (makeTeams(next).some((t) => t.amount >= DEMO_GOAL) && tick.current) {
      clearInterval(tick.current);
      tick.current = null;
    }
  }, []);

  const start = useCallback(() => {
    clearAll();
    const init: Booth[] = Array.from({ length: DEMO_BOOTHS }, (_, i) => ({ id: `b${i + 1}`, name: `ซุ้มทดสอบ ${i + 1}`, amount: 0 }));
    cur.current = init;
    pace.current = [];
    setBooths(init);
    setMoving(new Map());
    setActive(true);
    tick.current = setInterval(step, DEMO_TICK_MS);
    step();
  }, [clearAll, step]);

  const stop = useCallback(() => {
    clearAll();
    cur.current = [];
    pace.current = [];
    setBooths([]);
    setMoving(new Map());
    setActive(false);
  }, [clearAll]);

  useEffect(() => clearAll, [clearAll]);

  return { active, booths, moving, start, stop };
}

type DemoRace = ReturnType<typeof useDemoRace>;

// ปุ่มเริ่ม/หยุดทดสอบ (อยู่แถบล่าง)
function DemoControls({ demo }: { demo: DemoRace }) {
  return (
    <button type="button" onClick={demo.active ? demo.stop : demo.start} className="rounded-lg bg-[#ff6a1f] px-3 py-1 font-semibold text-white">
      {demo.active ? "หยุดทดสอบ" : "ทดสอบ (ข้อมูลปลอม)"}
    </button>
  );
}

// ป้ายบอกว่ากำลังอยู่ในโหมดทดสอบ (มุมซ้ายบน)
function DemoBadge() {
  return (
    <div aria-hidden className="pointer-events-none absolute left-3 top-3 z-30 font-bold text-white" style={{ fontSize: "2.2cqmin", padding: "0.5cqmin 2cqmin", background: "#ff6a1f", borderRadius: "1.4cqmin", boxShadow: "0 0.4cqmin 0 rgba(0,0,0,0.35)" }}>
      🧪 โหมดทดสอบ · ข้อมูลปลอม
    </div>
  );
}
// ===== DEMO END ==================================================================

// ===== ลมหนาว: ทุก COLD_EVERY_MS สุ่มทีมมาแช่แข็ง 1 ทีม (หยุดนิ่ง แต่ยอดเงินยังเข้า) ละลายแล้วกลับไปวิ่งตามยอดตัวเอง =====
const COLD_EVERY_MS = 90000; // ลมหนาวมาทุกกี่ ms (1 นาที 30 วิ)
const FREEZE_MS = 5000; // น้ำแข็งค้างนานกี่ ms
const WIND_LEAD_MS = 2500; // ลมพัดผ่านก่อนกี่ ms แล้วค่อยแข็ง
const WIND_MS = 4500; // เอฟเฟกต์ลมแสดงนานกี่ ms
const ICE_FADE_MS = 1600; // ค้างก้อนน้ำแข็งไว้กี่ ms หลังละลาย (ให้เล่นแอนิเมชันละลายจบก่อนถอดออกจาก DOM)
const NO_FROZEN: ReadonlySet<string> = new Set();

function useColdWind(ids: string[], enabled: boolean, resetKey: unknown) {
  const [frozen, setFrozen] = useState<ReadonlySet<string>>(NO_FROZEN);
  const [wind, setWind] = useState(false);
  const idsRef = useRef(ids);
  useEffect(() => {
    idsRef.current = ids;
  });
  useEffect(() => {
    if (!enabled) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const trigger = () => {
      const list = idsRef.current;
      if (list.length === 0) return;
      const victim = list[Math.floor(Math.random() * list.length)];
      setWind(true);
      timers.push(setTimeout(() => setWind(false), WIND_MS));
      timers.push(
        setTimeout(() => {
          setFrozen((f) => new Set(f).add(victim));
          timers.push(
            setTimeout(() => {
              setFrozen((f) => {
                const n = new Set(f);
                n.delete(victim);
                return n;
              });
            }, FREEZE_MS),
          );
        }, WIND_LEAD_MS),
      );
    };
    const iv = setInterval(trigger, COLD_EVERY_MS);
    return () => {
      clearInterval(iv);
      timers.forEach((t) => clearTimeout(t));
      setFrozen(NO_FROZEN);
      setWind(false);
    };
  }, [enabled, resetKey]);
  return { frozen, wind };
}

const HEAD_COUNT = 7; // รูปหัว public/img/h1.PNG - h7.PNG
const headSrc = (idx: number) => {
  const n = (idx % HEAD_COUNT) + 1;
  return `/img/h${n}.${n === 2 ? "png" : "PNG"}`; // h2 เป็นนามสกุลตัวเล็ก (h2.png) ที่เหลือเป็น .PNG
}; // รูปหน้าประจำรถ

const HEAD_LEFT = 22; // ตำแหน่งหัวคนขับ (% จากซ้ายของตัวรถ)
const HEAD_LEAD_SCALE = 1.18; // อันดับ 1 หัวขยายขึ้นเท่าไร (ขยาย/กลับแบบนุ่ม ๆ ด้วย transition)

const HEAD_BLUE_HOLD_MS = 3000; // หลังน้ำแข็งหาย หน้ายังเป็นสีฟ้าต่ออีกกี่ ms
const HEAD_BLUE_IN_MS = 600; // หน้าเปลี่ยนเป็นสีฟ้าตอนแข็ง (ms)
const HEAD_BLUE_OUT_MS = 1800; // สีฟ้าค่อย ๆ จางกลับเป็นปกติ (ms)
// ฟิลเตอร์ 2 ชุดต้องมีฟังก์ชันเรียงเหมือนกัน เพื่อให้ transition ไล่สีได้นุ่ม ๆ
const HEAD_BLUE_ON = "sepia(1) hue-rotate(165deg) saturate(2.6) brightness(1.08)";
const HEAD_BLUE_OFF = "sepia(0) hue-rotate(0deg) saturate(1) brightness(1)";

const GUN_SHOOT_MS = 6000; // อันดับ 1 ยิงปืน 6 วิ
const GUN_HOLD_MS = 10000; // แล้วเก็บปืน 10 วิ สลับกันไปเรื่อย ๆ
const GUN_FADE_MS = 1500; // ค้างปืนไว้กี่ ms หลังเสียอันดับ 1 (ให้เล่นแอนิเมชันจางหายจบก่อนค่อยถอดออกจาก DOM)
// แบงก์ที่พุ่งออกจากปากกระบอก: x/y = ระยะที่ลอยไป (cqh) r = องศาที่หมุน d = หน่วงเริ่ม (วินาที)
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

// ตัวถังรถสปอตด้านข้างแบบ 2 มิติ เส้นเรียบสะอาด (ไม่ใส่โลโก้ ไม่มีกระจกสีฟ้า) หัวคนโผล่เหนือตัวรถ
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

// ไฟแบบเกมมือถือ: วงกลมสีส้มเข้ม/อ่อนซ้อนกัน ลอยขึ้นไปด้านหลัง หดและจางหาย วนซ้ำต่อเนื่องเหมือนเปลวไฟ
// ตำแหน่ง (dx, dy) จากศูนย์กลางล้อ (ลดจำนวนลงเพื่อลดภาระเครื่อง)
const EMBER_START: [number, number][] = [
  [-10, 6],
  [-6, -4],
  [0, -9],
  [6, -6],
];
const EMBER_LAYERS = [
  { r: 7.2, colors: ["#e63900", "#ff4d00"] }, // ชั้นล่าง วงใหญ่ สีเข้ม
  { r: 5.2, colors: ["#ff7a00", "#ff9f1c"] }, // ชั้นกลาง
  { r: 3.4, colors: ["#ffc93c", "#ffe066"] }, // ชั้นบน วงเล็ก สีอ่อน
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
// แกนไฟที่ล้อ (อยู่กับที่ เต้นตุบ ๆ) ให้ไฟมีฐาน
const FIRE_CORE = [
  { x: -9, y: 4, r: 9, color: "#ff4d00" },
  { x: -4, y: -2, r: 7, color: "#ff9f1c" },
  { x: -6, y: 2, r: 4.5, color: "#ffe066" },
];
// ไฟท่อ: เล็กและเบากว่าไฟล้อ (ประกายน้อยลง แกนไฟแค่ 2 วง ขนาดเล็กลง)
const EXHAUST_SCALE = 0.6;
const EXHAUST_EMBERS = EMBERS.filter((_, k) => k % 3 === 0);
const EXHAUST_CORE = FIRE_CORE.slice(0, 2);

// เป้าอัตโนมัติ (ตอนไม่ตั้งเส้นชัย) ปัดขึ้นเป็นขั้น 10k / 25k / 50k / 100k / 250k ... ให้คันที่ 1 ไม่ชนเส้นชัยทันที
function autoGoal(max: number) {
  const base = [10000, 25000, 50000];
  for (let mult = 1; mult < 1e15; mult *= 10) {
    for (const b of base) {
      const g = b * mult;
      if (max <= g * 0.9) return g;
    }
  }
  return max;
}

// กรอบทองรอบหัวคนขับ (หัวเป็น PNG ตัดพื้นหลัง จึงเลี่ยมตามรูปทรงหัวจริง ๆ)
const GOLD_HEAD_FILTER =
  "drop-shadow(0.6cqh 0 0 #ffd54a) drop-shadow(-0.6cqh 0 0 #ffd54a) drop-shadow(0 0.6cqh 0 #ffd54a) drop-shadow(0 -0.6cqh 0 #ffd54a) drop-shadow(0 0 1.2cqh rgba(255,213,74,0.85))";

// ปืนของเล่นสีแดงอ้วน ๆ (ไม่มีเส้นกรอบ) ข้างหัวอันดับ 1 ยิงแบงก์ออกมาเรื่อย ๆ (on = กำลังนำ: ปรากฏนุ่ม ๆ / เลิกนำ: จางหายนุ่ม ๆ)
const GUN_FIRE_AT_MS = GUN_SHOOT_MS - 2000; // ยิงไปได้ 4 วิ แล้วปลายปืนติดไฟ 2 วิที่เหลือของรอบยิง
const MUZZLE_SCALE = 0.8; // ขนาดไฟปลายปืน (ในหน่วย viewBox ของปืน)
const MUZZLE_EMBERS = EMBERS.filter((_, k) => k % 2 === 0);
function GunFx({ on, fire, flame }: { on: boolean; fire: boolean; flame: boolean }) {
  return (
    <div aria-hidden className={`pg-gun ${on ? "pg-gun-on" : ""}`} style={{ left: "80%", bottom: "14%", width: "52%", aspectRatio: "40 / 30" }}>
      <svg viewBox="0 0 40 30" className="pg-recoil block h-full w-full overflow-visible">
        {/* ไฟปลายปืน: สไตล์เดียวกับไฟล้อ แต่พุ่งออกด้านหน้า ติดเร็ว ดับค่อย ๆ หรี่และหดลง */}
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
                style={{
                  animationDuration: `${e.dur}s`,
                  animationDelay: `${-(e.delay + 0.02)}s`,
                  ["--dx" as string]: `${-e.dx * MUZZLE_SCALE}px`,
                  ["--dy" as string]: `${e.dy * MUZZLE_SCALE}px`,
                } as CSSProperties}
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
      {/* แบงก์ช่วงที่เพิ่งออกจากปากกระบอก: ยังโยกไปกับปืน แล้วจางหายส่งต่อให้ชั้นนอก (GunBills) */}
      {GUN_BILLS.map((b, i) => (
        <span
          key={i}
          className="pg-bill pg-bill-near select-none"
          style={{ left: "96%", top: "33%", fontSize: "5.5cqh", animationDelay: `${b.d}s`, ["--bx" as string]: `${b.x}cqh`, ["--by" as string]: `${b.y}cqh`, ["--br" as string]: `${b.r}deg` } as CSSProperties}
        >
          💵
        </span>
      ))}
    </div>
  );
}

// แบงก์ช่วงที่ลอยห่างจากปืนแล้ว: อยู่คนละชั้นกับปืน/หัว (ไม่โยกตามปืน) ลอยไปตามตัวรถอย่างเดียว
// หยุดยิง/เสียอันดับ 1: ทั้งชั้นนี้จางหายนุ่ม ๆ (on = false) ก่อนถูกถอดออกจาก DOM
// จังหวะเดียวกับแบงก์ชั้นใน (pg-bill-near) ที่จางหายพอดีตอนชั้นนี้ปรากฏ; ขนาด/ระยะคูณ HEAD_LEAD_SCALE ให้ต่อกันเนียน
// จุดปล่อยคือปากกระบอกปืนตอนหัวขยายเต็มที่ (อ้างอิงเป็น % ของตัวรถ)
function GunBills({ on }: { on: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0" style={{ zIndex: 5, opacity: on ? 1 : 0, transition: on ? "opacity 0.4s ease-out" : "opacity 1.2s ease-in-out" }}>
      {GUN_BILLS.map((b, i) => (
        <span
          key={i}
          className="pg-bill pg-bill-far select-none"
          style={{ left: "91%", top: "21%", fontSize: `${5.5 * HEAD_LEAD_SCALE}cqh`, animationDelay: `${b.d}s`, ["--bx" as string]: `${b.x * HEAD_LEAD_SCALE}cqh`, ["--by" as string]: `${b.y * HEAD_LEAD_SCALE}cqh`, ["--br" as string]: `${b.r}deg` } as CSSProperties}
        >
          💵
        </span>
      ))}
    </div>
  );
}

// ก้อนน้ำแข็งครอบรถ (รวมหัวคนขับ): ก้อนน้ำแข็งเหลี่ยมหลายเหลี่ยม โปร่งใส มีเหลี่ยมสะท้อนแสง รอยร้าว เกล็ดน้ำแข็งแหลมด้านบน และหิมะเกาะขอบล่าง
// ตอนแข็งเด้งเข้า ตอนละลายค่อย ๆ จางและยุบลง (k ใช้ทำ id ของ gradient)
const ICE_NS = { vectorEffect: "non-scaling-stroke" as const };
const ICE_SPARKS: [number, number, number][] = [
  [20, 18, 4.5],
  [104, 26, 3.6],
  [88, 74, 4],
];
function IceBlock({ on, k }: { on: boolean; k: number }) {
  const gid = `ice-${k}`;
  return (
    <div
      aria-hidden
      className={`pg-ice pointer-events-none absolute ${on ? "pg-ice-on" : ""}`}
      style={{ left: "-6%", right: "-4%", top: "-34%", bottom: "-8%", zIndex: 8, filter: "drop-shadow(0 0 1.4cqh rgba(140,220,255,0.9))" }}
    >
      <svg viewBox="0 0 125 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        <defs>
          <linearGradient id={`${gid}-f`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#e9fbff" stopOpacity="0.8" />
            <stop offset="0.45" stopColor="#8fd8ff" stopOpacity="0.45" />
            <stop offset="1" stopColor="#d4f3ff" stopOpacity="0.72" />
          </linearGradient>
        </defs>
        {/* เกล็ดน้ำแข็งแหลมบนหัวก้อน */}
        <g fill="rgba(215,245,255,0.88)" stroke="rgba(255,255,255,0.95)" strokeWidth="1" strokeLinejoin="round">
          <polygon {...ICE_NS} points="28,3 35,-15 43,4" />
          <polygon {...ICE_NS} points="68,2 76,-20 86,3" />
          <polygon {...ICE_NS} points="98,3 103,-9 110,6" />
          <polygon {...ICE_NS} points="50,3 54,-8 60,4" />
        </g>
        {/* ตัวก้อน */}
        <polygon points="8,6 30,1 60,4 92,1 116,8 124,30 121,70 124,92 100,100 20,100 3,94 0,60 4,28" fill={`url(#${gid}-f)`} />
        {/* เหลี่ยมน้ำแข็ง */}
        <g stroke="rgba(255,255,255,0.55)" strokeWidth="0.8" strokeLinejoin="round">
          <polygon {...ICE_NS} points="8,6 30,1 40,30 12,34" fill="rgba(255,255,255,0.28)" />
          <polygon {...ICE_NS} points="30,1 60,4 52,36 40,30" fill="rgba(150,225,255,0.22)" />
          <polygon {...ICE_NS} points="60,4 92,1 84,40 52,36" fill="rgba(255,255,255,0.15)" />
          <polygon {...ICE_NS} points="92,1 116,8 124,30 96,38 84,40" fill="rgba(90,170,235,0.18)" />
          <polygon {...ICE_NS} points="12,34 40,30 36,70 4,62 0,60 4,28" fill="rgba(100,190,240,0.16)" />
          <polygon {...ICE_NS} points="40,30 52,36 70,72 36,70" fill="rgba(255,255,255,0.2)" />
          <polygon {...ICE_NS} points="84,40 96,38 124,30 121,70 100,66" fill="rgba(255,255,255,0.18)" />
          <polygon {...ICE_NS} points="36,70 70,72 60,100 20,100 3,94 4,62" fill="rgba(110,200,250,0.2)" />
          <polygon {...ICE_NS} points="70,72 100,66 121,70 124,92 100,100 60,100" fill="rgba(255,255,255,0.16)" />
        </g>
        {/* แสงสะท้อน */}
        <polygon points="18,10 28,8 14,70 6,72" fill="rgba(255,255,255,0.5)" />
        <polygon points="34,12 38,12 26,66 22,66" fill="rgba(255,255,255,0.35)" />
        <polygon points="104,44 108,42 100,84 96,84" fill="rgba(255,255,255,0.3)" />
        {/* รอยร้าว */}
        <g fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
          <polyline {...ICE_NS} points="62,40 70,56 64,66 74,82" />
          <polyline {...ICE_NS} points="70,56 82,60" />
          <polyline {...ICE_NS} points="98,14 94,30 102,42" />
        </g>
        {/* ขอบน้ำแข็ง */}
        <polygon {...ICE_NS} points="8,6 30,1 60,4 92,1 116,8 124,30 121,70 124,92 100,100 20,100 3,94 0,60 4,28" fill="none" stroke="rgba(255,255,255,0.95)" strokeWidth="1.8" strokeLinejoin="round" />
        {/* หิมะเกาะขอบล่าง */}
        <path d="M3 94 Q10 86 20 92 Q32 84 44 91 Q58 83 70 91 Q84 84 96 91 Q110 86 123 92 L124 92 L100 100 L20 100Z" fill="rgba(255,255,255,0.85)" />
        {/* ประกายวิบวับ */}
        {ICE_SPARKS.map(([x, y, r], i) => (
          <path
            key={i}
            className="pg-twinkle"
            style={{ animationDelay: `${i * 0.5}s`, transformOrigin: `${x}px ${y}px` }}
            d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`}
            fill="#ffffff"
          />
        ))}
      </svg>
    </div>
  );
}

const Car = memo(function Car({ idx, kind, color, fallback, anim, gold, frozen }: { idx: number; kind: CarKind; color: string; fallback: string; anim: Anim | null; gold: boolean; frozen: boolean }) {
  const [broken, setBroken] = useState(false);
  const style = anim?.style ?? null;

  // น้ำแข็ง: ติดตั้งก่อนแล้วค่อยเปิดอีก 2 เฟรม (เด้งเข้า) / ตอนละลายค้างไว้ช่วงจางหาย
  const [iceMount, setIceMount] = useState(false);
  const [iceOn, setIceOn] = useState(false);
  useEffect(() => {
    if (frozen) {
      setIceMount(true);
      let dead = false;
      requestAnimationFrame(() => requestAnimationFrame(() => !dead && setIceOn(true)));
      return () => {
        dead = true;
      };
    }
    setIceOn(false);
    const t = setTimeout(() => setIceMount(false), ICE_FADE_MS);
    return () => clearTimeout(t);
  }, [frozen]);
  const frozenRef = useRef(frozen);
  useEffect(() => {
    frozenRef.current = frozen;
  }, [frozen]);
  // หน้าเป็นสีฟ้าตอนแข็ง และค้างต่ออีก HEAD_BLUE_HOLD_MS หลังน้ำแข็งหาย แล้วค่อย ๆ จางด้วย transition
  const [headBlue, setHeadBlue] = useState(false);
  useEffect(() => {
    if (frozen) {
      setHeadBlue(true);
      return;
    }
    const t = setTimeout(() => setHeadBlue(false), HEAD_BLUE_HOLD_MS);
    return () => clearTimeout(t);
  }, [frozen]);
  const headTint: CSSProperties = {
    filter: `${headBlue ? HEAD_BLUE_ON : HEAD_BLUE_OFF} ${gold ? GOLD_HEAD_FILTER : "drop-shadow(0 0.4cqh 0 rgba(0,0,0,0.2))"}`,
    transition: `filter ${headBlue ? HEAD_BLUE_IN_MS : HEAD_BLUE_OUT_MS}ms ease-in-out`,
  };
  const moving = style !== null;
  const fire = style === "fire";

  // ไฟอยู่ใน DOM เฉพาะตอนติด + ช่วงหรี่ไฟ (ตอนไม่ติดไม่มีวงกลมแอนิเมชันค้างอยู่เลย)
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

  // ปืนอยู่ใน DOM เฉพาะตอนนำ + ช่วงจางหาย; ติดตั้งก่อนแล้วค่อยเปิดอีก 2 เฟรม เพื่อให้ปรากฏแบบ fade-in นุ่ม ๆ
  const [gunMount, setGunMount] = useState(false);
  const [gunOn, setGunOn] = useState(false);
  const [gunPhase, setGunPhase] = useState(true); // true = ช่วงยิง (GUN_SHOOT_MS), false = ช่วงเก็บปืน (GUN_HOLD_MS) สลับกันตอนเป็นอันดับ 1
  useEffect(() => {
    if (!gold) {
      setGunPhase(true); // ขึ้นอันดับ 1 ครั้งใหม่ เริ่มที่ช่วงยิงก่อน
      return;
    }
    const t = setTimeout(() => setGunPhase((p) => !p), gunPhase ? GUN_SHOOT_MS : GUN_HOLD_MS);
    return () => clearTimeout(t);
  }, [gold, gunPhase]);
  const gunWanted = gold && gunPhase && !frozen; // ติดน้ำแข็งอยู่ ไม่ยิง
  useEffect(() => {
    if (gunWanted) {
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
  }, [gunWanted]);

  // ไฟปลายปืน: เริ่มติดเมื่อยิงมาแล้ว GUN_FIRE_AT_MS ดับพร้อมหยุดยิง (ค้างใน DOM ช่วงหรี่ไฟ)
  const [muzzleFire, setMuzzleFire] = useState(false);
  const [muzzleHold, setMuzzleHold] = useState(false);
  useEffect(() => {
    if (!gunWanted) {
      setMuzzleFire(false);
      return;
    }
    const t = setTimeout(() => setMuzzleFire(true), GUN_FIRE_AT_MS);
    return () => clearTimeout(t);
  }, [gunWanted]);
  useEffect(() => {
    if (muzzleFire) {
      setMuzzleHold(true);
      return;
    }
    const t = setTimeout(() => setMuzzleHold(false), FIRE_FADE_MS);
    return () => clearTimeout(t);
  }, [muzzleFire]);

  // ล้อหมุน / ตัวรถเด้ง / หัวคนโยก ขับด้วย rAF ที่ปรับความเร็วเข้าหาค่าเป้าหมายแบบนุ่ม ๆ
  // ตอนเริ่มเร่งขึ้นเร็ว ตอนหยุดค่อย ๆ ชะลอจนนิ่ง (ไม่ตัดแอนิเมชันทิ้งทันที)
  const wheelRefs = useRef<(SVGGElement | null)[]>([]);
  const bobRef = useRef<HTMLDivElement>(null);
  const swayRef = useRef<HTMLDivElement>(null);
  const goal = useRef({ wheel: 0, bob: 0, swayD: 0.9 + ((idx * 37) % 90) / 100 });
  useEffect(() => {
    goal.current = {
      wheel: style === "spin" ? 2000 : style !== null ? 900 : 0, // องศา/วินาที
      bob: style === "bounce" ? 1 : 0,
      swayD: style !== null ? 0.4 + ((idx * 13) % 25) / 100 : 0.9 + ((idx * 37) % 90) / 100, // วินาทีต่อครึ่งรอบ
    };
  }, [style, idx]);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const swDeg = 7 + ((idx * 5) % 9);
    const idleD = 0.9 + ((idx * 37) % 90) / 100;
    let wAng = 0;
    let wV = 0;
    let amp = 0;
    let bPh = 0;
    let bobOn = false;
    let sW = Math.PI / idleD;
    let sPh = (((idx * 31) % 100) / 50) * sW;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const g = goal.current;
      const k = (tau: number) => 1 - Math.exp(-dt / tau);
      // ล้อ: เร่งเร็ว ชะลอช้า (แตะ DOM เฉพาะตอนล้อยังหมุนอยู่)
      wV += (g.wheel - wV) * k(g.wheel > wV ? 0.12 : 0.7);
      if (g.wheel === 0 && wV < 0.5) wV = 0;
      if (wV !== 0) {
        wAng = (wAng + wV * dt) % 360;
        wheelRefs.current.forEach((el, i) => el?.setAttribute("transform", `rotate(${wAng} ${[30, 92][i]} 63)`));
      }
      // ตัวรถเด้ง: ขนาดการเด้งค่อย ๆ ลดจนนิ่ง (แตะ DOM เฉพาะตอนยังเด้งอยู่)
      amp += (g.bob - amp) * k(g.bob > amp ? 0.15 : 0.5);
      if (g.bob === 0 && amp < 0.002) amp = 0;
      if (amp > 0) {
        bPh += ((2 * Math.PI) / 0.56) * dt;
        const s = (1 - Math.cos(bPh)) / 2;
        if (bobRef.current) bobRef.current.style.transform = `translateY(${-4 * s * amp}%) rotate(${(-0.8 + 1.6 * s) * amp}deg)`;
        bobOn = true;
      } else if (bobOn) {
        if (bobRef.current) bobRef.current.style.transform = "";
        bobOn = false;
      }
      // หัวคน: ความถี่เปลี่ยนนุ่ม ๆ ระหว่างตอนวิ่งกับตอนหยุด
      if (!frozenRef.current) {
        // ติดน้ำแข็ง: หัวค้างนิ่งอยู่ท่าเดิม
        sW += (Math.PI / g.swayD - sW) * k(0.5);
        sPh += sW * dt;
        if (swayRef.current) swayRef.current.style.transform = `rotate(${-swDeg * Math.cos(sPh)}deg)`;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [idx]);

  const fireCls = `pg-fire ${fire ? "pg-fire-on" : ""}`;

  return (
    <div className="relative h-full" style={{ aspectRatio: "120 / 74" }}>
      {(style === "smoke" || fire) && (
        <>
          <span aria-hidden className="pg-puff" style={{ animationDelay: "0s" }} />
          <span aria-hidden className="pg-puff" style={{ animationDelay: "0.35s" }} />
        </>
      )}
      <div ref={bobRef} className="absolute inset-0">
        {/* ยกล้อใช้ transition: ยกขึ้นเร็ว ค้างไว้ตอนวิ่ง แล้วค่อย ๆ ลงนุ่ม ๆ เมื่อหยุด (ไม่รีสตาร์ท ไม่กระตุก) */}
        <div className={`pg-tilt absolute inset-0 ${fire ? "pg-lift" : ""}`} style={{ transformOrigin: "25% 88%" }}>
          {/* หัวคน (รูปใน public/img/h1.PNG - h7.PNG): ชั้นนอกขยาย/หดตามอันดับ 1 (transition นุ่ม ๆ) ชั้นในโยกไปมา คันละจังหวะไม่เท่ากัน */}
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
            {/* willChange: ให้ชั้นหัวที่โยกทุกเฟรมถูกแยกเป็นเลเยอร์ของ GPU ฟิลเตอร์ drop-shadow จะไม่ถูกคำนวณใหม่ทุกเฟรม */}
            <div ref={swayRef} className="absolute inset-0" style={{ transformOrigin: "50% 100%", willChange: "transform" }}>
              {broken ? (
                <span aria-hidden className="flex h-full w-full select-none items-end justify-center" style={{ fontSize: "28cqh", lineHeight: 1, textShadow: gold ? "0 0 1.2cqh #ffd54a, 0 0 0.6cqh #ffd54a" : undefined, filter: headTint.filter, transition: headTint.transition }}>
                  {fallback}
                </span>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={headSrc(idx)}
                  alt=""
                  draggable={false}
                  onError={() => setBroken(true)}
                  className="h-full w-full select-none"
                  style={{ objectFit: "contain", objectPosition: "50% 100%", ...headTint }}
                />
              )}
              {gunMount && <GunFx on={gunOn} fire={muzzleFire} flame={muzzleFire || muzzleHold} />}
            </div>
          </div>
          <svg viewBox="0 0 120 74" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <ellipse cx="60" cy="73" rx="54" ry="3.5" fill="rgba(0,0,0,0.28)" />
            {/* ไฟท่อ: สไตล์เดียวกับไฟล้อ แต่เล็กและเบากว่า ติดเร็ว ดับค่อย ๆ หรี่และหดลง */}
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
                    style={{
                      animationDuration: `${e.dur}s`,
                      animationDelay: `${-(e.delay + 0.02 + idx * 0.03)}s`,
                      ["--dx" as string]: `${e.dx * EXHAUST_SCALE}px`,
                      ["--dy" as string]: `${e.dy * EXHAUST_SCALE}px`,
                    } as CSSProperties}
                  />
                ))}
              </g>
            )}
            <CarBody kind={kind} color={color} />
            {/* ล้อ */}
            {[30, 92].map((cx, wi) => (
              <g key={cx}>
                {/* ไฟลุกที่ล้อ (เฉพาะแบบยกล้อ): ติดทันที แล้วค่อย ๆ หรี่/หดลงเมื่อหยุด */}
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
                        style={{
                          animationDuration: `${e.dur}s`,
                          animationDelay: `${-(e.delay + wi * 0.05 + idx * 0.03)}s`,
                          ["--dx" as string]: `${e.dx}px`,
                          ["--dy" as string]: `${e.dy}px`,
                        } as CSSProperties}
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
      {iceMount && <IceBlock on={iceOn} k={idx} />}
    </div>
  );
});

// ===== ฉากหลังสไตล์เกมมือถือ (flat การ์ตูนกลางคืน โทนม่วง) =====
const STARS4 = [
  [14, 10, 2.2],
  [34, 22, 1.6],
  [58, 8, 1.8],
  [84, 18, 2.2],
  [108, 9, 1.6],
  [150, 30, 1.8],
  [22, 34, 1.4],
  [124, 26, 1.4],
];
// เมืองตึกสูงเงาดำด้านหลังสุด (ยอดตึกมนเล็กน้อย)
const CITY = Array.from({ length: 20 }, (_, i) => ({
  x: i * 8.2 - 2,
  w: 6.5 + ((i * 7) % 4) * 1.2,
  h: 18 + ((i * 11) % 6) * 4.5,
  antenna: i % 5 === 2,
}));
const CITY_BASE = 54;
// ตัวตึก: มุมบนทั้งสองข้างโค้งมนเล็กน้อย
function buildingPath(x: number, w: number, top: number, bottom: number, rr: number) {
  return `M${x} ${bottom} V${top + rr} Q${x} ${top} ${x + rr} ${top} H${x + w - rr} Q${x + w} ${top} ${x + w} ${top + rr} V${bottom}Z`;
}
// ภูเขาม่วง (ยอด px,py ครึ่งความกว้างฐาน hw) ฐานอยู่ที่ y = 62
const MOUNTAIN_BASE = 62;
const MOUNTAINS = [
  { px: 20, py: 38, hw: 26 },
  { px: 72, py: 30, hw: 34 },
  { px: 128, py: 35, hw: 32 },
];
// รูปทรงภูเขายอดมนเล็กน้อย: ตัวเขา เงาด้านขวา และหิมะบนยอด
function mountainShape(px: number, py: number, hw: number) {
  const b = MOUNTAIN_BASE;
  const k = 0.06; // ความมนของยอด (สัดส่วนของความสูง)
  const lx = px - hw;
  const rx = px + hw;
  const ax = px + (lx - px) * k;
  const bx = px + (rx - px) * k;
  const ay = py + (b - py) * k;
  const my = py + 0.5 * (b - py) * k;
  const body = `M${lx} ${b} L${ax} ${ay} Q${px} ${py} ${bx} ${ay} L${rx} ${b}Z`;
  const shade = `M${px} ${my} Q${(px + bx) / 2} ${(py + ay) / 2} ${bx} ${ay} L${rx} ${b} L${px + hw * 0.25} ${b}Z`;
  const d = 7.5;
  const w = (d * hw) / (b - py);
  const cy = py + d;
  const cap =
    `M${px - w} ${cy} L${ax} ${ay} Q${px} ${py} ${bx} ${ay} L${px + w} ${cy} ` +
    `Q${px + w * 0.75} ${cy + 1.6} ${px + w * 0.45} ${cy - 0.6} ` +
    `Q${px + w * 0.2} ${cy - 2.2} ${px - w * 0.1} ${cy - 0.3} ` +
    `Q${px - w * 0.5} ${cy + 1.8} ${px - w} ${cy}Z`;
  return { body, shade, cap };
}
// ต้นสนการ์ตูน (สามชั้น)
const PINES = [
  { x: 50, h: 15 },
  { x: 57, h: 11 },
  { x: 106, h: 17 },
  { x: 113, h: 12 },
  { x: 150, h: 14 },
];
function pinePath(x: number, base: number, h: number) {
  let d = "";
  for (let k = 0; k < 3; k++) {
    const top = base - h + k * h * 0.24;
    const bottom = top + h * 0.42;
    const hw = h * (0.17 + 0.07 * k);
    d += `M${x} ${top} Q${x + hw * 0.4} ${bottom - h * 0.15} ${x + hw} ${bottom} L${x - hw} ${bottom} Q${x - hw * 0.4} ${bottom - h * 0.15} ${x} ${top}Z `;
  }
  return d;
}
// ต้นไม้พุ่มกลม
const ROUND_TREES = [
  { x: 8, r: 6 },
  { x: 88, r: 6.5 },
  { x: 136, r: 5.5 },
];

// โคมไฟแขวน (แกว่งเบา ๆ) ใช้แขวนตามกิ่งต้นไม้
function Lantern({ x, y, color, delay }: { x: number; y: number; color: string; delay: number }) {
  return (
    <g className="pg-lantern" style={{ transformOrigin: `${x}px ${y}px`, animationDelay: `${-delay}s` }}>
      <line x1={x} y1={y} x2={x} y2={y + 3.2} stroke="#3b2a7a" strokeWidth="0.4" />
      <circle cx={x} cy={y + 6.2} r="4.4" fill={color} opacity="0.28" />
      <rect x={x - 0.9} y={y + 3} width="1.8" height="0.7" rx="0.3" fill="#3b2a7a" />
      <rect x={x - 1.8} y={y + 3.5} width="3.6" height="4.6" rx="1.8" fill={color} />
      <rect x={x - 0.7} y={y + 4.2} width="1.4" height="3.2" rx="0.7" fill="#fff3a0" opacity="0.85" />
      <rect x={x - 0.9} y={y + 8} width="1.8" height="0.7" rx="0.3" fill="#3b2a7a" />
    </g>
  );
}
const LANTERNS = [
  { x: 12, y: 37, color: "#ff4f5e" },
  { x: 23.5, y: 27, color: "#ffc107" },
  { x: 36.5, y: 26, color: "#ff8a1f" },
  { x: 46, y: 39, color: "#f15bb5" },
  { x: 53, y: 33, color: "#2ecc71" },
];

// ต้นไม้แห้งใหญ่ลำต้นหนา (โคนต้นอยู่ล่างสุดของ viewBox) วางที่ขอบบนของถนน
const Tree = memo(function Tree() {
  return (
    <svg viewBox="0 8 60 63" className="h-full w-full overflow-visible" aria-hidden>
      {/* ต้นไม้แห้งกิ่งโค้งสีม่วง */}
      {/* ลำต้นหนา โคนบานออก */}
      <path d="M19 70 Q25 67 25.5 59 Q26 51 24.5 45 L33 45 Q31.5 51 32 59 Q32.5 67 39 70Z" fill="#7b4f96" />
      <path d="M29.5 45 L33 45 Q31.5 51 32 59 Q32.5 67 39 70 L31 70 Q29 62 29.5 54Z" fill="#6a4285" />
      <g fill="none" stroke="#7b4f96" strokeLinecap="round" strokeLinejoin="round">
        {/* กิ่งหลัก */}
        <g strokeWidth="3.4">
          <path d="M26 47 Q19 41 12 37" />
          <path d="M27.5 46 Q26.5 36 23.5 27" />
          <path d="M30.5 46 Q33 35 36.5 26" />
          <path d="M32 47 Q39 42 46 39" />
        </g>
        {/* กิ่งรอง */}
        <g strokeWidth="2.2">
          <path d="M19 41 Q16 34 17 28" />
          <path d="M12 37 Q8 36 5.5 31" />
          <path d="M12 37 Q11 32 9 28" />
          <path d="M25 32 Q21 28 19 23" />
          <path d="M23.5 27 Q24.5 21 22.5 16" />
          <path d="M23.5 27 Q28 23 27.5 18" />
          <path d="M34 33 Q29.5 29 29.5 24" />
          <path d="M36.5 26 Q35.5 20 38.5 15" />
          <path d="M36.5 26 Q40.5 23 42.5 18" />
          <path d="M39 41.5 Q41 36 39 31" />
          <path d="M46 39 Q50 38 53 33" />
          <path d="M46 39 Q48 34 47 29" />
        </g>
        {/* กิ่งปลาย */}
        <g strokeWidth="1.2">
          <path d="M17 28 Q14.5 25 14.5 21.5" />
          <path d="M17 28 Q19.5 25.5 19 22" />
          <path d="M5.5 31 Q3.5 31 2.5 28.5" />
          <path d="M9 28 Q7 25 8 22" />
          <path d="M19 23 Q16.5 21 16.5 18" />
          <path d="M22.5 16 Q20.5 14 21 11.5" />
          <path d="M27.5 18 Q29.5 16 28.5 13" />
          <path d="M29.5 24 Q27 22 26.5 19.5" />
          <path d="M38.5 15 Q37 12.5 38 10" />
          <path d="M42.5 18 Q44.5 16.5 44 13.5" />
          <path d="M39 31 Q36.5 29 36.5 26.5" />
          <path d="M53 33 Q56 32.5 57.5 29" />
          <path d="M47 29 Q45 26.5 45.5 24" />
          <path d="M53 33 Q54 36 53 38.5" />
        </g>
      </g>
      {/* โคมไฟแขวนบนกิ่ง */}
      {LANTERNS.map((l, i) => (
        <Lantern key={i} x={l.x} y={l.y} color={l.color} delay={i * 0.6} />
      ))}
      {/* โพรงที่ลำต้น */}
      <ellipse cx="28.8" cy="57" rx="1.5" ry="3.3" fill="#3b2a7a" />
    </svg>
  );
});

// ฉากหลัง (ตึก/ภูเขา/เนิน/ต้นไม้) ยกขึ้นให้ฐานอยู่ใกล้ขอบบนถนน: SCENE_BASE_Y = ตำแหน่งฐาน (หน่วย viewBox 0-90, ค่าน้อย = ยกสูงขึ้น) SCENE_Y_SCALE = บีบความสูง
const SCENE_BASE_Y = 28;
const SCENE_Y_SCALE = 0.6;

// ฉากหลังไม่มี props: memo ไว้ ไม่ต้องวาดใหม่ทุกครั้งที่หน้าอัปเดต
const Scene = memo(function Scene() {
  return (
    <svg aria-hidden viewBox="0 0 160 90" preserveAspectRatio="xMidYMax slice" className="pointer-events-none absolute inset-0 h-full w-full">
      {/* พระจันทร์ + ดาว */}
      <circle cx="140" cy="14" r="7.5" fill="#fff3c4" />
      <circle cx="137" cy="12" r="1.6" fill="#efdf9f" />
      <circle cx="142.5" cy="17" r="2.1" fill="#efdf9f" />
      {STARS4.map(([x, y, r], i) => (
        <path key={i} className="pg-twinkle" style={{ animationDelay: `${i * 0.4}s`, transformOrigin: `${x}px ${y}px` }} d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`} fill="#fff6c8" />
      ))}

      <g transform={`translate(0 ${SCENE_BASE_Y}) scale(1 ${SCENE_Y_SCALE}) translate(0 -62)`}>
      {/* เมืองตึกสูงเงาดำ ยอดตึกมนเล็กน้อย */}
      {CITY.map((b, i) => {
        const top = CITY_BASE - b.h;
        const rr = Math.min(b.w / 2, 0.9);
        return (
          <g key={`b${i}`}>
            {b.antenna && <rect x={b.x + b.w / 2 - 0.25} y={top - 4} width={0.5} height={4} rx={0.25} fill="#1a1349" />}
            <path d={buildingPath(b.x, b.w, top, top + b.h + 10, rr)} fill={i % 2 ? "#1a1349" : "#20185a"} />
            {Array.from({ length: Math.floor((b.h - 3) / 3.2) }, (_, r) =>
              Array.from({ length: Math.floor((b.w - 1) / 1.8) }, (_, c) =>
                (i * 3 + r * 5 + c * 7) % 5 === 0 ? (
                  <rect key={`${r}-${c}`} x={b.x + 0.8 + c * 1.8} y={top + 1.8 + r * 3.2} width={0.9} height={1.3} rx={0.25} fill={(r + c + i) % 3 ? "#ffd54a" : "#ffeaa0"} />
                ) : null,
              ),
            )}
          </g>
        );
      })}

      {/* ภูเขาม่วงยอดมนเล็กน้อย + เงาด้านขวา + หิมะบนยอด */}
      {MOUNTAINS.map((m, i) => {
        const s = mountainShape(m.px, m.py, m.hw);
        return (
          <g key={`m${i}`}>
            <path d={s.body} fill="#5a40b4" strokeLinejoin="round" />
            <path d={s.shade} fill="#4c35a0" />
            <path d={s.cap} fill="#e6defe" strokeLinejoin="round" />
          </g>
        );
      })}

      {/* เนินม่วงเข้ม */}
      <path d="M0 63 Q20 55 40 60 Q60 55 80 60 Q105 53 125 59 Q145 54 160 60 L160 72 L0 72Z" fill="#3a2a8c" />


      {/* ต้นสน */}
      {PINES.map((p, i) => (
        <g key={`p${i}`}>
          <rect x={p.x - 0.6} y={64.5} width={1.2} height={3} fill="#1a3f6a" />
          <path d={pinePath(p.x, 65, p.h)} fill={i % 2 ? "#1d5b84" : "#22688f"} />
        </g>
      ))}

      {/* ต้นไม้พุ่มกลม */}
      {ROUND_TREES.map((t, i) => (
        <g key={`t${i}`}>
          <rect x={t.x - 0.7} y={66 - t.r} width={1.4} height={t.r + 2} fill="#1a3f6a" />
          <circle cx={t.x} cy={64 - t.r * 1.3} r={t.r} fill="#1f6f94" />
          <circle cx={t.x - t.r * 0.7} cy={64 - t.r * 0.8} r={t.r * 0.7} fill="#1f6f94" />
          <circle cx={t.x + t.r * 0.7} cy={64 - t.r * 0.8} r={t.r * 0.7} fill="#1f6f94" />
          <circle cx={t.x - t.r * 0.3} cy={64 - t.r * 1.6} r={t.r * 0.45} fill="#2b8ab0" />
        </g>
      ))}

      <rect x="0" y="69" width="160" height="120" fill="#2a1f78" />
      </g>
    </svg>
  );
});

// หลุม/บ่อและรอยปะบนถนน (l = % จากซ้าย, t = % จากขอบบนของถนน, w/h = ขนาดเป็น cqh) วาดใต้รถ ไม่ขยับ
const POTHOLES = [
  { l: 15, t: 66, w: 9, h: 2.6, r: -3 },
  { l: 42, t: 80, w: 10, h: 2.8, r: -2 },
  { l: 62, t: 30, w: 10, h: 2.8, r: 2 },
  { l: 82, t: 70, w: 8, h: 2.3, r: -4 },
];
const PATCHES = [
  { l: 28, t: 44, w: 12, h: 5, r: -2 },
  { l: 70, t: 62, w: 12, h: 5, r: -1 },
];
const RoadWear = memo(function RoadWear() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0" style={{ top: `${ROAD_TOP}%`, bottom: 0, zIndex: 1 }}>
      {/* เส้นประสีเหลืองกลางถนน (หยุดก่อนถึงเส้นชัยที่กว้าง 7% ทางขวา ไม่ให้ทับกัน) */}
      <span
        className="absolute"
        style={{
          left: 0,
          right: "7%",
          top: "50%",
          height: "3.2cqh",
          transform: "translateY(-50%)",
          background: "repeating-linear-gradient(90deg, #ffd54a 0 6cqh, transparent 6cqh 12cqh)",
        }}
      />
      {PATCHES.map((p, i) => (
        <span
          key={`pa${i}`}
          className="absolute"
          style={{ left: `${p.l}%`, top: `${p.t}%`, width: `${p.w}cqh`, height: `${p.h}cqh`, transform: `rotate(${p.r}deg)`, background: "#262a70", borderRadius: "0.8cqh", border: "0.25cqh solid #1c1f58" }}
        />
      ))}
      {POTHOLES.map((h, i) => (
        <span
          key={`ph${i}`}
          className="absolute"
          style={{
            left: `${h.l}%`,
            top: `${h.t}%`,
            width: `${h.w}cqh`,
            height: `${h.h}cqh`,
            transform: `rotate(${h.r}deg)`,
            borderRadius: "50%",
            background: "radial-gradient(ellipse at 50% 35%, #0f0e33 0 55%, #1a1c52 78%, #3a3e8c 100%)",
            boxShadow: "0 0.35cqh 0 rgba(130,136,220,0.35), inset 0 0.4cqh 0 rgba(0,0,0,0.5)",
          }}
        />
      ))}
    </div>
  );
});

// เสาไฟข้างทาง: เสา + แขนโค้ง + โคมไฟ มีแสงนวลส่องลงถนน (k ใช้ทำ id ของ gradient ไม่ให้ซ้ำ)
const StreetLamp = memo(function StreetLamp({ k }: { k: string }) {
  return (
    <svg viewBox="0 0 40 80" className="h-full w-full overflow-visible" aria-hidden>
      <defs>
        <radialGradient id={`lg-${k}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffe27a" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#ffe27a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`lc-${k}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffe27a" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#ffe27a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points="28,13 36,13 48,72 16,72" fill={`url(#lc-${k})`} />
      <circle cx="32" cy="13" r="14" fill={`url(#lg-${k})`} />
      <ellipse cx="20" cy="78" rx="7" ry="2.2" fill="#1a1349" />
      <rect x="16.5" y="68" width="7" height="10" rx="2" fill="#3b2a7a" />
      <rect x="18.4" y="12" width="3.2" height="62" rx="1.6" fill="#5a40b4" />
      <rect x="20" y="12" width="1.6" height="62" rx="0.8" fill="#4c35a0" />
      <path d="M20 14 Q20 7 27 6.5 L31 6.5" fill="none" stroke="#5a40b4" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="25.5" y="6" width="13" height="5.5" rx="2.7" fill="#3b2a7a" />
      <ellipse cx="32" cy="12" rx="4.6" ry="2" fill="#fff3a0" />
    </svg>
  );
});

const ROWS = 7; // จำนวนแถวซ้อนลึกบนถนนเส้นเดียว (ตายตัว: รถแต่ละคันอยู่แถว/เลเยอร์เดิมเสมอ ไม่ขยับเมื่อจำนวนทีมเพิ่ม)

// ขอบบนของถนน (% จากบนของลู่แข่ง) ค่าน้อย = ถนนขยายขึ้นไปด้านบนมากขึ้น (เดิม 40)
const ROAD_TOP = 14;
const ROAD_EDGE_BOTTOM = 100 - ROAD_TOP; // ขอบบนถนนวัดจากล่าง (%)
const OBJ_BASE = ROAD_EDGE_BOTTOM - 2; // ฐานต้นไม้/เสาไฟ/ป้าย (%) อยู่ที่ขอบบนถนน

// % ของลู่ (แถวล่างสุดอยู่หน้าสุด) แถวคงที่ตามลำดับคัน ไม่ขึ้นกับจำนวนทีม และไม่เปลี่ยนตามอันดับ
// กระจายเลนให้ห่างกันมากขึ้น: แถวหน้าสุดที่ 8% ถึงแถวหลังสุดที่ 68% ให้ตัวรถคันหลังสุดชิดขอบบนถนน (ขอบบนถนนอยู่ที่ 86%)
const LANE_MIN = 8;
const LANE_MAX = 68;
const rowBottom = (idx: number) => LANE_MIN + ((idx % ROWS) * (LANE_MAX - LANE_MIN)) / (ROWS - 1);

// มงกุฎ/ถ้วย: ชิ้นเดียวลอยเหนือหัวอันดับ 1 เมื่อเปลี่ยนอันดับจะค่อย ๆ เลื่อนไปหาหัวคันใหม่ (ใช้เรขาคณิตเดียวกับรถ + transition จังหวะเดียวกัน)
function CrownMark({ idx, pct, trophy }: { idx: number; pct: number; trophy: boolean }) {
  return (
    <div
      aria-hidden
      className="pg-crownmove pointer-events-none absolute"
      style={{ left: `${pct}%`, transform: `translateX(-${pct}%)`, bottom: `${rowBottom(idx)}%`, height: "36cqh", width: "calc(36cqh * 120 / 74)", zIndex: 25 }}
    >
      <div className="absolute" style={{ left: "44%", top: "-84%", transform: "translateX(-50%)" }}>
        <span className="pg-crown block select-none" style={{ fontSize: "15cqh", lineHeight: 1, filter: GOLD_HEAD_FILTER }}>
          {trophy ? "🏆" : "👑"}
        </span>
      </div>
    </div>
  );
}

function Runner({ idx, pct, amount, anim, leader, winner, frozen }: { idx: number; pct: number; amount: number; anim: Anim | null; leader: boolean; winner: boolean; frozen: boolean }) {
  const color = COLORS[idx % COLORS.length];
  const rider = ANIMALS[idx % ANIMALS.length];
  const row = idx % ROWS;
  const bottom = rowBottom(idx);
  return (
    <div
      className="pg-car absolute"
      style={{ left: `${pct}%`, transform: `translateX(-${pct}%)`, bottom: `${bottom}%`, height: "36cqh", zIndex: 10 + (ROWS - row) }}
    >
      <Car idx={idx} kind={CAR_KINDS[idx % CAR_KINDS.length]} color={color} fallback={rider} anim={anim} gold={leader || winner} frozen={frozen} />
      {/* ตัวเลขเงินอยู่ด้านหน้ารถ */}
      <span
        aria-hidden
        className="pointer-events-none absolute select-none whitespace-nowrap font-extrabold text-white"
        style={{
          left: "100%",
          bottom: "18%",
          marginLeft: "1.2cqh",
          padding: "0.6cqh 1.6cqh",
          fontSize: "5cqh",
          lineHeight: 1.1,
          background: color,
          borderRadius: "1.4cqh",
          boxShadow: "0 0.6cqh 0 rgba(0,0,0,0.35)",
          textShadow: "0 0.3cqh 0 rgba(0,0,0,0.35)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <Money amount={amount} />
      </span>
    </div>
  );
}

// เสาป้าย START ที่จุดเริ่มต้นถนน
function StartSign() {
  return (
    <div aria-hidden className="pointer-events-none absolute select-none" style={{ left: "1.5%", bottom: `${OBJ_BASE - 2}%`, zIndex: 9, width: "24cqh", height: "36cqh", transform: "scale(0.85)", transformOrigin: "50% 100%" }}>
      {/* เสา */}
      <div
        className="absolute"
        style={{ left: "50%", bottom: 0, width: "1.8cqh", height: "100%", transform: "translateX(-50%)", background: "#e6eaf5", border: "0.35cqh solid #14123a", borderRadius: "0.6cqh" }}
      />
      {/* ฐานเสา */}
      <div
        className="absolute"
        style={{ left: "50%", bottom: "-0.8cqh", width: "6cqh", height: "1.8cqh", transform: "translateX(-50%)", background: "#14123a", borderRadius: "50%" }}
      />
      {/* ป้าย */}
      <div
        className="absolute flex items-center justify-center font-extrabold"
        style={{
          left: "50%",
          top: 0,
          width: "22cqh",
          height: "9.5cqh",
          transform: "translateX(-50%)",
          background: "#ffffff",
          border: "0.7cqh solid #14123a",
          borderRadius: "1.2cqh",
          boxShadow: "0 0.9cqh 0 rgba(0,0,0,0.3)",
          color: "#e32630",
          fontSize: "6.2cqh",
          lineHeight: 1,
          letterSpacing: "0.08em",
        }}
      >
        START
      </div>
    </div>
  );
}

// order = ลำดับการจัดวางด้วย CSS (flex order) ไม่ย้ายโหนดใน DOM จึงไม่ทำให้ transition/รูปหัวสะดุดตอนสลับอันดับไว ๆ
function Chip({ booth, idx, rank, order, elRef }: { booth: Booth; idx: number; rank: number; order: number; elRef?: (el: HTMLDivElement | null) => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <div
      ref={elRef}
      className="flex items-center font-bold text-white"
      style={{
        order,
        willChange: "transform",
        position: "relative",
        boxSizing: "border-box",
        flex: "none",
        width: CHIP_W,
        height: CHIP_H,
        gap: "0.7cqmin",
        padding: "0 1.2cqmin 0 0.7cqmin",
        fontSize: "2.4cqmin",
        background: COLORS[idx % COLORS.length],
        borderRadius: "999px",
        boxShadow: "0 0.6cqmin 0 rgba(0,0,0,0.35)",
        textShadow: "0 0.25cqmin 0 rgba(0,0,0,0.35)",
      }}
    >
      <span className="flex shrink-0 items-center justify-center rounded-full font-extrabold" style={{ width: "3.2cqmin", height: "3.2cqmin", background: rank === 1 ? "#ffd54a" : "#ffffff", color: rank === 1 ? "#7a3d00" : "#3b2a63", textShadow: "none" }}>
        {rank}
      </span>
      {broken ? (
        <span aria-hidden>{ANIMALS[idx % ANIMALS.length]}</span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={headSrc(idx)}
          alt=""
          draggable={false}
          onError={() => setBroken(true)}
          className="shrink-0 select-none"
          style={{ width: "4.4cqmin", height: "4.4cqmin", objectFit: "contain" }}
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate whitespace-nowrap">{booth.name}</span>
        <span className="truncate whitespace-nowrap font-medium text-white/80" style={{ fontSize: "1.7cqmin" }}>
          {(booth.members ?? []).join(" + ")}
        </span>
      </span>
      {/* ป้ายกว้าง/สูงคงที่ ตัวเลขไล่ขึ้นแล้วป้ายไม่ขยายจนแถวขยับ/ลู่แข่งถูกบีบ */}
      <span className="shrink-0 whitespace-nowrap font-extrabold text-[#fff3a0]" style={{ fontVariantNumeric: "tabular-nums", display: "inline-block", textAlign: "right", fontSize: "2.4cqmin" }}>
        <Money amount={booth.amount} />
      </span>
    </div>
  );
}

const RANK_ROW = 3; // แถวละ 3 ใบ (3 + 3 + 1)
const RANK_LINES = Math.ceil(TEAM_GROUPS.length / RANK_ROW); // จำนวนแถวคงที่
const RANK_GAP = 1; // ระยะห่างระหว่างป้าย (cqmin)
const CHIP_H_N = 6.4; // ความสูงป้ายคงที่ (cqmin)
const CHIP_W = `calc((100cqw - 6cqw - ${(RANK_ROW - 1) * RANK_GAP}cqmin) / ${RANK_ROW})`; // ทุกป้ายกว้างเท่ากัน = 1 ช่องจาก RANK_ROW ช่องต่อแถว
const CHIP_H = `${CHIP_H_N}cqmin`;
const BOARD_H = `${CHIP_H_N * RANK_LINES + RANK_GAP * (RANK_LINES - 1) + 0.6}cqmin`; // ความสูงแผงคงที่ตามจำนวนแถว (+เงา) อันดับเปลี่ยนแล้วลู่แข่งไม่ถูกบีบ

// แผงอันดับ: ตำแหน่งตายตัว 3 บรรทัด (3 + 3 + 1) เมื่ออันดับเปลี่ยน การ์ดจะเลื่อนไปที่ใหม่อย่างนุ่มนวล (FLIP)
// โหนดใน DOM เรียงคงที่ (ตามคัน) แล้วจัดตำแหน่งด้วย CSS order เพื่อไม่ให้ React ย้ายโหนด (การย้ายโหนดทำให้ transition ถูกตัดและหน้าจอกระพริบ)
function RankBoard({ items }: { items: { booth: Booth; idx: number; rank: number }[] }) {
  const els = useRef<Map<string, HTMLDivElement>>(new Map());
  const last = useRef<Map<string, { x: number; y: number; slot: number }>>(new Map());

  useLayoutEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, { x: number; y: number; slot: number }>();
    items.forEach((it, slot) => {
      const el = els.current.get(it.booth.id);
      if (!el) return;
      const x = el.offsetLeft;
      const y = el.offsetTop;
      next.set(it.booth.id, { x, y, slot });
      const old = last.current.get(it.booth.id);
      if (!old || reduce || old.slot === slot) return;
      // ตำแหน่งที่ตาเห็นอยู่ตอนนี้ = ตำแหน่งเดิมใน layout + ระยะที่ transition กำลังเลื่อนค้างอยู่ (ถ้าสลับซ้อนกลางทางจะต่อจากจุดเดิม ไม่กระโดด)
      let tx = 0;
      let ty = 0;
      try {
        const cur = getComputedStyle(el).transform;
        if (cur && cur !== "none") {
          const m = new DOMMatrixReadOnly(cur);
          tx = m.m41;
          ty = m.m42;
        }
      } catch {}
      const dx = old.x + tx - x;
      const dy = old.y + ty - y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.style.transition = "none";
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      void el.offsetWidth; // บังคับให้เบราว์เซอร์จับตำแหน่งเริ่มต้นก่อนเริ่มเลื่อน
      el.style.transition = "transform 0.8s cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.transform = "";
    });
    last.current = next;
  });

  // เรียงโหนดตามคัน (คงที่) ส่วนตำแหน่งบนจอใช้ order = slot * 2
  const nodes = items
    .map((it, slot) => ({ it, slot }))
    .sort((a, b) => a.it.idx - b.it.idx)
    .map(({ it, slot }) => (
      <Chip
        key={it.booth.id}
        booth={it.booth}
        idx={it.idx}
        rank={it.rank}
        order={slot * 2}
        elRef={(el) => {
          if (el) els.current.set(it.booth.id, el);
          else els.current.delete(it.booth.id);
        }}
      />
    ));
  const children = [
    ...nodes,
    ...Array.from({ length: Math.max(0, Math.ceil(items.length / RANK_ROW) - 1) }, (_, k) => (
      <div key={`rank-break-${k}`} aria-hidden className="basis-full" style={{ order: (k + 1) * RANK_ROW * 2 - 1, height: 0, margin: `-${RANK_GAP / 2}cqmin 0` }} />
    )),
  ];

  return (
    <div className="relative flex shrink-0 flex-wrap content-start justify-center" style={{ gap: `${RANK_GAP}cqmin`, padding: "0 3cqw 0.6cqmin", boxSizing: "border-box", height: BOARD_H, minHeight: BOARD_H, maxHeight: BOARD_H, overflow: "visible" }}>
      {children}
    </div>
  );
}

export default function GamePage() {
  const [gate, setGate] = useState<Gate>("loading");
  const [note, setNote] = useState("");
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [booths, setBooths] = useState<Booth[] | null>(null);
  const [moving, setMoving] = useState<Map<string, Anim>>(new Map());
  const [targetStr, setTargetStr] = useState("");
  const [luckTotal, setLuckTotal] = useState<number | null>(null); // ยอดตั๋ว Lucky Draw (อนุมัติแล้ว) เท่ากับการ์ด "ตั๋ว Lucky Draw" ในหน้า admin (summary.lucky.amount จาก /api/admin/summary)
  const demo = useDemoRace(); // DEMO: ลบบรรทัดนี้
  const fetching = useRef(false);
  const prev = useRef<Map<string, number> | null>(null);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const bests = useRef<Map<string, { amt: number; p: number }>>(new Map()); // ตำแหน่งไกลสุดที่แต่ละคันเคยไปถึง

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const [res, sRes] = await Promise.all([
        fetch("/api/admin/scans", { cache: "no-store", signal: timeoutSignal(FETCH_TIMEOUT_MS) }),
        fetch("/api/admin/summary", { cache: "no-store", signal: timeoutSignal(FETCH_TIMEOUT_MS) }).catch(() => null),
      ]);
      if (res.status === 401 || res.status === 403) {
        setGate("locked");
        return;
      }
      if (!res.ok) {
        setNote("โหลดข้อมูลไม่ได้ กำลังลองใหม่...");
        return;
      }
      // amount = เงินที่ยิงบาร์โค้ด / cashAmount = เงินสดที่รับหน้างาน (คืนเงินสด/คืนตั๋วแล้วไม่นับ) รถวิ่งตามยอดรวมสองอย่าง
      const scans = (await res.json()) as { booths?: { id: string; name: string; kind?: string; amount?: number; cashAmount?: number }[] };
      const list: Booth[] = (scans.booths ?? [])
        .filter((b) => b.kind !== "paper")
        .map((b) => {
          const bar = Number(b.amount);
          const cash = Number(b.cashAmount);
          const n = (Number.isFinite(bar) ? bar : 0) + (Number.isFinite(cash) ? cash : 0);
          return { id: b.id, name: b.name, amount: n };
        });

      // ซุ้มไหนยอดเพิ่ม -> ให้รถคันนั้นเคลื่อนที่ (สุ่มแอนิเมชันใหม่ทุกครั้งที่ยอดเพิ่ม)
      const before = prev.current;
      if (before) {
        for (const b of list) {
          if (b.amount > (before.get(b.id) ?? b.amount)) {
            setMoving((m) => withMoving(m, [b.id]));
            const old = timers.current.get(b.id);
            if (old) clearTimeout(old);
            timers.current.set(
              b.id,
              setTimeout(() => {
                setMoving((m) => withoutMoving(m, b.id));
                timers.current.delete(b.id);
              }, MOVE_MS),
            );
          }
        }
      }
      prev.current = new Map(list.map((b) => [b.id, b.amount]));

      if (sRes && sRes.ok) {
        try {
          const summary = (await sRes.json()) as { lucky?: { amount?: number } };
          const n = Number(summary.lucky?.amount);
          setLuckTotal(Number.isFinite(n) ? n : 0);
        } catch {}
      }

      setBooths(list);
      setGate("ok");
      setNote("");
    } catch {
      setNote("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กำลังลองใหม่...");
    } finally {
      fetching.current = false;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (gate !== "ok" || demo.active) return; // DEMO: เดิมคือ if (gate !== "ok") return;
    const t = setInterval(() => {
      if (!document.hidden) load(); // แท็บถูกซ่อนอยู่ไม่ต้องดึงข้อมูล
    }, POLL_MS);
    return () => clearInterval(t);
  }, [gate, load, demo.active]); // DEMO: เดิมคือ [gate, load]

  useEffect(() => {
    const tm = timers.current;
    return () => {
      tm.forEach((t) => clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    document.title = "แข่งยอดขาย · Payday Park";
    try {
      const v = localStorage.getItem(TARGET_KEY);
      if (v) setTargetStr(v);
    } catch {}
  }, []);

  function changeTarget(raw: string) {
    const v = raw.replace(/[^\d]/g, "").slice(0, 9);
    setTargetStr(v);
    try {
      if (v) localStorage.setItem(TARGET_KEY, v);
      else localStorage.removeItem(TARGET_KEY);
    } catch {}
  }

  // กด F สลับเต็มหน้าจอ
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.code === "KeyF") {
        e.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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

  const raceBooths = demo.active ? demo.booths : booths; // DEMO: เดิมใช้ booths ตรง ๆ (ลบบรรทัดนี้ แล้วแก้ raceBooths ใน view เป็น booths)
  const raceMoving = demo.active ? demo.moving : moving; // DEMO: ลบบรรทัดนี้ แล้วแก้ raceMoving ใน Runner เป็น moving
  const target = demo.active ? DEMO_GOAL : Number(targetStr) || 0; // DEMO: เดิมคือ Number(targetStr) || 0

  const view = useMemo(() => {
    const list = makeTeams(raceBooths ?? []);
    const max = list.reduce((m, b) => Math.max(m, b.amount), 0);
    const total = (raceBooths ?? []).reduce((sum, b) => sum + b.amount, 0); // ยอดรวมของทุกซุ้ม
    const sorted = [...list].sort((a, b) => b.amount - a.amount);
    const rankOf = (b: Booth) => sorted.findIndex((s) => s.amount === b.amount) + 1;
    const leaderId = max > 0 ? sorted[0].id : null;
    const winner = target > 0 ? sorted.find((b) => b.amount >= target) ?? null : null;
    const goal = target > 0 ? target : autoGoal(max);
    const progress = (b: Booth) => {
      const raw = Math.min(1, b.amount / goal);
      // อันดับ 1 (ที่ยังไม่ชนะ) วิ่งนำห่างจากอันดับ 2 มากกว่าสัดส่วนจริง ให้เห็นชัดว่านำ
      if (b.id !== leaderId || winner || sorted.length < 2) return raw;
      const second = Math.min(1, sorted[1].amount / goal);
      const lead = raw - second;
      if (lead <= 0) return raw;
      const boosted = second + lead * LEAD_BOOST + LEAD_PAD;
      return Math.max(raw, Math.min(LEAD_MAX, boosted));
    };
    return { list, sorted, rankOf, leaderId, winner, progress, goal, total };
  }, [raceBooths, target]);

  const cold = useColdWind(view.list.map((b) => b.id), gate === "ok", demo.active);
  const frozenIds: ReadonlySet<string> = view.winner ? NO_FROZEN : cold.frozen; // มีผู้ชนะแล้วไม่แช่แข็ง
  const showWind = cold.wind && !view.winner;

  const shell = `min-h-screen overflow-x-clip bg-[#0b0a12] text-white [color-scheme:dark] ${appFont.className}`;

  if (gate === "locked") {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">แข่งยอดขาย</h1>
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
            <button type="submit" disabled={pwBusy || pw.length === 0} className="mt-4 min-h-12 w-full rounded-2xl bg-[#e50914] py-3 text-sm font-bold text-white disabled:opacity-60">
              {pwBusy ? "กำลังตรวจสอบ..." : "เข้าสู่หน้าเกม"}
            </button>
          </form>
        </main>
      </div>
    );
  }

  if (gate !== "ok" || booths === null) {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">แข่งยอดขาย</h1>
          <p className="mt-3 text-sm text-white/60">{note || "กำลังโหลด..."}</p>
        </main>
      </div>
    );
  }

  // รถวิ่งไปข้างหน้าอย่างเดียว: จำตำแหน่งไกลสุดที่เคยไปถึง ไม่ถอยกลับเมื่อคันตามมาทัน / เป้าอัตโนมัติเปลี่ยนขั้น
  // (ยกเว้นยอดจริงลดลง เช่น คืนเงินสด/คืนตั๋ว หรือข้อมูลถูกแก้/ล้าง จึงเริ่มนับใหม่จากตำแหน่งปัจจุบัน = รถถอยตามยอด)
  const places = view.list.map((b, i) => {
    const key = `${demo.active ? "demo" : "live"}-${b.id}`; // DEMO: เดิมคือ const key = b.id;
    const startOff = i * 3; // จุดสตาร์ทของแต่ละคันขยับไปด้านหน้าเรียงกันไป (%)
    const pNow = Math.max(0, Math.min(1, view.progress(b)));
    const old = bests.current.get(key);
    // ติดน้ำแข็ง: ค้างที่ตำแหน่งเดิม (ยอดยังอัปเดตตามจริง) ละลายแล้วค่อยวิ่งไปตามยอดตัวเอง
    const nb = !old || b.amount < old.amt ? { amt: b.amount, p: pNow } : { amt: b.amount, p: frozenIds.has(b.id) ? old.p : Math.max(old.p, pNow) };
    bests.current.set(key, nb);
    return startOff + nb.p * (100 - startOff);
  });
  const crownId = view.winner?.id ?? view.leaderId;
  const crownIdx = crownId ? view.list.findIndex((b) => b.id === crownId) : -1;

  return (
    <div className={`${shell} flex h-screen items-center justify-center overflow-hidden`}>
      <style>{`
        @keyframes pgTwinkle {
          0% { opacity: 0.35; transform: scale(0.7); }
          100% { opacity: 1; transform: scale(1.15); }
        }
        @keyframes pgPuff {
          0% { transform: translate(0, 0) scale(0.4); opacity: 0.8; }
          100% { transform: translate(-260%, -60%) scale(1.5); opacity: 0; }
        }
        @keyframes pgCrown {
          0% { transform: translateY(0) rotate(-8deg); }
          100% { transform: translateY(-8%) rotate(8deg); }
        }
        @keyframes pgFall {
          0% { transform: translateY(-10vh) rotate(0deg); opacity: 1; }
          100% { transform: translateY(110vh) rotate(360deg); opacity: 0.9; }
        }
        @keyframes pgBanner {
          0% { transform: scale(0.95); }
          100% { transform: scale(1.05); }
        }
        @keyframes pgEmber {
          0% { transform: translate(0, 0) scale(0.6); opacity: 1; }
          15% { transform: translate(calc(var(--dx) * 0.1), calc(var(--dy) * 0.1)) scale(1.15); opacity: 1; }
          100% { transform: translate(var(--dx), var(--dy)) scale(0.15); opacity: 0; }
        }
        @keyframes pgCore {
          0% { transform: scale(0.85); }
          100% { transform: scale(1.12); }
        }

        @keyframes pgLantern {
          0% { transform: rotate(-4deg); }
          100% { transform: rotate(4deg); }
        }
        .pg-lantern { animation: pgLantern 2.2s ease-in-out infinite alternate; }
        /* รั้วใต้ถนน: ลายรั้วซ้ำแนวนอน */
        .pg-fence {
          height: 7.5cqh;
          background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 20'%3E%3Cg fill='%239b8de6'%3E%3Crect x='0' y='6' width='12' height='1.6' rx='.8'/%3E%3Crect x='0' y='12' width='12' height='1.6' rx='.8'/%3E%3Crect x='4.6' y='2.5' width='2.8' height='16.5' rx='1.2'/%3E%3Ccircle cx='6' cy='2.5' r='1.9'/%3E%3C/g%3E%3C/svg%3E") 0 100% / auto 100% repeat-x;
        }
        .pg-stage {
          background: linear-gradient(180deg, #1a1450 0%, #2b1f74 40%, #4632a4 100%);
        }
        .pg-twinkle { animation: pgTwinkle 2.4s ease-in-out infinite alternate; }
        /* พื้นเขียวมิ้นต์ ขอบบนเป็นหญ้าหยัก + หยดย้อยลงมา */
        .pg-ground {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 11cqh;
          z-index: 5;
          background: linear-gradient(180deg, #5ce392 0 2.2cqh, #26c39a 2.2cqh 100%);
          pointer-events: none;
        }
        .pg-ground::before {
          content: "";
          position: absolute;
          left: 0;
          right: 0;
          bottom: 100%;
          height: 1.4cqh;
          background:
            radial-gradient(circle at 50% 100%, #5ce392 0 62%, transparent 63%) 0 0 / 3.2cqh 1.4cqh repeat-x,
            radial-gradient(circle at 50% 100%, #5ce392 0 62%, transparent 63%) 1.6cqh 0.5cqh / 4.4cqh 1cqh repeat-x;
        }
        .pg-ground::after {
          content: "";
          position: absolute;
          left: 0;
          right: 0;
          top: 2.1cqh;
          height: 2.2cqh;
          background:
            radial-gradient(ellipse 45% 100% at 50% 0, #5ce392 0 98%, transparent 100%) 0 0 / 5cqh 1.6cqh repeat-x,
            radial-gradient(ellipse 40% 100% at 50% 0, #5ce392 0 98%, transparent 100%) 2.3cqh 0 / 7.5cqh 2.2cqh repeat-x;
        }
        .pg-road {
          border-radius: 0;
          border-top: 0.9cqh solid #ff8a1f;
          background: #2a2d6e;
        }
        .pg-finish {
          border-radius: 3cqh;
          background: repeating-conic-gradient(#14123a 0% 25%, #fff 0% 50%) 0 0 / 6cqh 6cqh;
        }
        .pg-car { transition: left 2.4s cubic-bezier(0.25, 0.8, 0.25, 1), transform 2.4s cubic-bezier(0.25, 0.8, 0.25, 1); will-change: left, transform; }
        @keyframes pgBill {
          0% { transform: translate(-50%, -50%) scale(0.3) rotate(0deg); opacity: 0; }
          10% { transform: translate(-50%, -50%) translate(calc(var(--bx) * 0.12), calc(var(--by) * 0.12)) scale(1.2) rotate(calc(var(--br) * 0.1)); opacity: 1; }
          72% { opacity: 1; }
          100% { transform: translate(-50%, -50%) translate(var(--bx), var(--by)) rotate(var(--br)) scale(0.9); opacity: 0; }
        }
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
        @keyframes pgFlip {
          0%, 100% { transform: scaleX(1); }
          50% { transform: scaleX(0.2); }
        }
        /* ปืนของเล่นข้างหัวอันดับ 1: ปรากฏเร็วแบบเด้ง จางหายช้า ๆ ตอนเสียอันดับ */
        .pg-gun {
          position: absolute;
          pointer-events: none;
          opacity: 0;
          transform: scale(0.5);
          transform-origin: 10% 80%;
          transition: opacity 1.2s ease-out, transform 1.2s ease-in;
        }
        .pg-gun-on {
          opacity: 1;
          transform: scale(1);
          transition: opacity 0.6s ease-out, transform 0.7s cubic-bezier(0.3, 1.5, 0.5, 1);
        }
        .pg-recoil { transform-origin: 20% 80%; animation: pgRecoil 0.3s ease-in-out infinite; }
        .pg-bill { position: absolute; line-height: 1; opacity: 0; animation: pgBill 0.75s ease-out infinite; }
        .pg-bill-near { animation-name: pgBillNear; }
        .pg-bill-far { animation-name: pgBillFar; }
        .pg-flip { transform-box: fill-box; transform-origin: center; animation: pgFlip 0.4s linear infinite; }
        /* มงกุฎเลื่อนตามรถ/เลื่อนไปหาหัวอันดับใหม่ ด้วยจังหวะเดียวกับรถ */
        .pg-crownmove { transition: left 2.4s cubic-bezier(0.25, 0.8, 0.25, 1), transform 2.4s cubic-bezier(0.25, 0.8, 0.25, 1), bottom 2.4s cubic-bezier(0.25, 0.8, 0.25, 1); }
        /* หัวอันดับ 1 ขยาย/กลับขนาดเดิมแบบนุ่ม ๆ */
        .pg-head { transition: transform 1s cubic-bezier(0.37, 0, 0.2, 1); }
        /* ยกล้อ: ตอนลงใช้เวลานานและนุ่ม (ease-in-out) ตอนยกขึ้นเร็วกว่า */
        .pg-tilt {
          transform: rotate(0deg);
          transition: transform 1.5s cubic-bezier(0.37, 0, 0.2, 1);
        }
        .pg-lift {
          transform: rotate(-15deg);
          transition: transform 1.2s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .pg-puff {
          position: absolute;
          left: 2%;
          bottom: 10%;
          width: 14%;
          aspect-ratio: 1;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.9);
          animation: pgPuff 0.9s ease-out infinite;
          pointer-events: none;
        }
        /* ไฟติด: ตอนดับค่อย ๆ หรี่และหดลง (1.6s) ตอนติดขึ้นเร็ว */
        .pg-fire {
          opacity: 0;
          transform: scale(0.35);
          transition: opacity 1.6s ease-out, transform 1.6s ease-in;
        }
        .pg-fire-on {
          opacity: 1;
          transform: scale(1);
          transition: opacity 0.2s ease-out, transform 0.25s cubic-bezier(0.3, 1.6, 0.5, 1);
        }
        /* วงส้มรอบล้อ: ตอนไฟจะดับ สว่างขึ้นและหนาขึ้นก่อน แล้วค่อย ๆ จางและหดลงอย่างนุ่มนวล */
        .pg-ring {
          opacity: 0;
          transform: scale(0.35);
          animation: pgRingOut 1.8s ease-out forwards;
        }
        .pg-ring-on {
          opacity: 1;
          transform: scale(1);
          animation: none;
        }
        @keyframes pgRingOut {
          0% { opacity: 1; transform: scale(1); stroke: #ff8a1f; stroke-width: 1.8; }
          25% { opacity: 1; transform: scale(1.06); stroke: #ffe066; stroke-width: 2.8; }
          45% { opacity: 1; transform: scale(1.04); stroke: #ffd54a; stroke-width: 2.6; }
          100% { opacity: 0; transform: scale(0.35); stroke: #ff8a1f; stroke-width: 1; }
        }
        /* ลมหนาว: เส้นลม/เกล็ดหิมะพัดจากขวาไปซ้าย + แสงฟ้าจาง ๆ ทั้งจอ */
        @keyframes pgWind {
          0% { transform: translateX(0); opacity: 0; }
          10% { opacity: 1; }
          90% { opacity: 1; }
          100% { transform: translateX(-150cqw); opacity: 0; }
        }
        @keyframes pgWindFlake {
          0% { transform: translate(0, 0) rotate(0deg); opacity: 0; }
          10% { opacity: 1; }
          100% { transform: translate(-130cqw, 8cqh) rotate(-540deg); opacity: 0.9; }
        }
        @keyframes pgWindShade {
          0% { opacity: 0; }
          20% { opacity: 1; }
          80% { opacity: 1; }
          100% { opacity: 0; }
        }
        .pg-windline { position: absolute; left: 100%; height: 0.5cqmin; border-radius: 1cqmin; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.9), rgba(180,230,255,0.6), transparent); animation: pgWind 1.3s linear infinite; }
        .pg-windflake { position: absolute; left: 100%; line-height: 1; animation: pgWindFlake 2.2s linear infinite; }
        .pg-windshade { background: linear-gradient(270deg, rgba(160,220,255,0.3), rgba(160,220,255,0) 70%); animation: pgWindShade 4.5s ease-in-out both; }
        /* ก้อนน้ำแข็ง: ตอนแข็งเด้งเข้าเร็ว ตอนละลายจางและยุบลงช้า ๆ */
        .pg-ice {
          opacity: 0;
          transform: translateY(8%) scale(0.85);
          transform-origin: 50% 90%;
          transition: opacity 1.4s ease-in, transform 1.4s ease-in;
        }
        .pg-ice-on {
          opacity: 1;
          transform: translateY(0) scale(1);
          transition: opacity 0.3s ease-out, transform 0.45s cubic-bezier(0.3, 1.5, 0.5, 1);
        }
        .pg-ember {
          transform-box: fill-box;
          transform-origin: center;
          animation-name: pgEmber;
          animation-timing-function: ease-out;
          animation-iteration-count: infinite;
        }
        .pg-core {
          transform-box: fill-box;
          transform-origin: center;
          animation: pgCore 0.22s ease-in-out infinite alternate;
        }
        .pg-crown { animation: pgCrown 0.8s ease-in-out infinite alternate; }
        .pg-sign-wrap { filter: drop-shadow(0 0.8cqmin 0 #7a1500); }
        .pg-sign {
          background: linear-gradient(180deg, #ff7a1f 0%, #ff4a14 55%, #e03a0e 100%);
          clip-path: polygon(3% 0, 97% 0, 100% 50%, 97% 100%, 3% 100%, 0 50%);
        }
        .pg-confetti { position: absolute; top: 0; z-index: 40; pointer-events: none; animation: pgFall linear infinite; }
        .pg-banner { animation: pgBanner 0.7s ease-in-out infinite alternate; }

        @media (prefers-reduced-motion: reduce) {
          .pg-twinkle, .pg-lantern, .pg-puff, .pg-crown, .pg-confetti, .pg-banner, .pg-ember, .pg-core, .pg-bill, .pg-recoil, .pg-flip, .pg-ring, .pg-windline, .pg-windflake, .pg-windshade { animation: none; }
          .pg-car, .pg-gun, .pg-gun-on, .pg-crownmove, .pg-head, .pg-tilt, .pg-lift, .pg-fire, .pg-fire-on, .pg-ice, .pg-ice-on { transition: none; }
        }
      `}</style>

      <div className="pg-stage relative h-screen w-screen overflow-hidden" style={{ containerType: "size" }}>
        <h1 className="sr-only">ยอดขายทั้งหมด</h1>

        <Scene />
        <div aria-hidden className="pg-ground" />

        {demo.active && <DemoBadge />} {/* DEMO: ลบบรรทัดนี้ */}

        {view.winner &&
          Array.from({ length: 22 }, (_, i) => (
            <span
              key={i}
              aria-hidden
              className="pg-confetti"
              style={{ left: `${(i * 47) % 100}%`, fontSize: `${3 + (i % 3)}cqmin`, animationDuration: `${4 + (i % 5)}s`, animationDelay: `${-(i * 0.7) % 6}s` } as CSSProperties}
            >
              {CONFETTI[i % CONFETTI.length]}
            </span>
          ))}

        {showWind && (
          <>
            <div aria-hidden className="pg-windshade pointer-events-none absolute inset-0 z-30" />
            {Array.from({ length: 12 }, (_, i) => (
              <span
                key={`wl${i}`}
                aria-hidden
                className="pg-windline pointer-events-none z-30"
                style={{ top: `${6 + i * 7.5}%`, width: `${18 + ((i * 7) % 14)}cqmin`, animationDelay: `${-((i * 0.37) % 1.3)}s` }}
              />
            ))}
            {Array.from({ length: 10 }, (_, i) => (
              <span
                key={`wf${i}`}
                aria-hidden
                className="pg-windflake pointer-events-none z-30 select-none"
                style={{ top: `${(i * 9 + 5) % 90}%`, fontSize: `${3 + (i % 3)}cqmin`, animationDelay: `${-((i * 0.53) % 2.2)}s` }}
              >
                ❄️
              </span>
            ))}
          </>
        )}

        <div className="absolute inset-0 z-10 flex flex-col" style={{ padding: "2.5cqh 0 1cqh", gap: "1.5cqh" }}>
          {/* ป้ายหัวข้อ */}
          <header className="flex shrink-0 flex-col items-center" style={{ gap: "1.2cqh", padding: "0 3cqw" }}>
            <div className="flex flex-wrap items-center justify-center" style={{ gap: "1.4cqmin" }}>
              {[
                { label: "ยอดขายทั้งหมด", v: view.total },
                ...(luckTotal !== null
                  ? [
                      { label: "ตั๋ว Luckdraw", v: luckTotal },
                      { label: "รวมทั้งหมด", v: view.total + luckTotal },
                    ]
                  : []),
              ].map((it) => (
                <div
                  key={it.label}
                  className="whitespace-nowrap font-extrabold text-white"
                  style={{ fontSize: luckTotal !== null ? "3.4cqmin" : "4.4cqmin", lineHeight: 1.25, letterSpacing: "0.02em", padding: "1cqmin 4cqmin", background: "linear-gradient(180deg, #ff7a1f 0%, #ff4a14 55%, #e03a0e 100%)", borderRadius: "3cqmin" }}
                >
                  {it.label}{" "}
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>
                    <Money amount={it.v} />
                  </span>
                </div>
              ))}
            </div>
            <div className="font-bold text-white" style={{ fontSize: "2.4cqmin", padding: "0.4cqmin 2.6cqmin", background: "#1b1470", borderRadius: "1.6cqmin", boxShadow: "0 0.4cqmin 0 rgba(0,0,0,0.35)" }}>
              {target > 0 ? `เส้นชัย ฿${baht(target)}` : `เป้าอัตโนมัติ ฿${baht(view.goal)}`}
            </div>
          </header>

          {view.winner && (
            <div className="pg-banner pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 whitespace-nowrap font-extrabold text-white" style={{ top: "20cqh", fontSize: "4.4cqmin", padding: "0.8cqmin 4cqmin", background: "#ff6a1f", borderRadius: "1.6cqmin", boxShadow: "0 0.7cqmin 0 #8d1d00", textShadow: "0 0.4cqmin 0 #a3260a" }}>
              🏆 {view.winner.name} ชนะ! 🏆
            </div>
          )}

          {/* ลู่แข่ง (ถนนเส้นเดียว ทุกตัววิ่งบนเลนเดียวกัน ใครยอดสูงอยู่ไกลกว่า) ถนนอยู่นิ่ง */}
          <div className="relative min-h-0 flex-1" style={{ containerType: "size" }}>
            {view.list.length === 0 ? (
              <p className="pt-10 text-center font-bold text-[#3b2a63]" style={{ fontSize: "3cqmin" }}>
                ยังไม่มีทีมให้แข่ง
              </p>
            ) : (
              <>
                <div className="pg-road absolute inset-x-0" style={{ top: `${ROAD_TOP}%`, bottom: 0, borderRadius: 0 }} />
                <RoadWear />
                <div className="pg-finish absolute" style={{ top: `${ROAD_TOP - 2}%`, bottom: 0, right: 0, width: "7%" }} />
                {/* ต้นไม้ที่ขอบบนของถนน เห็นลำต้นตั้งบนถนน (ต้นใหญ่ซ้าย ต้นเล็กขวา) อยู่หลังรถ */}
                <div aria-hidden className="pointer-events-none absolute" style={{ left: "28%", bottom: `${OBJ_BASE}%`, height: "32cqh", aspectRatio: "60 / 63", transform: "translateX(-50%)", zIndex: 3 }}>
                  <Tree />
                </div>
                <div aria-hidden className="pointer-events-none absolute" style={{ left: "74%", bottom: `${OBJ_BASE}%`, height: "20cqh", aspectRatio: "60 / 63", transform: "translateX(-50%)", zIndex: 3 }}>
                  <Tree />
                </div>
                {[
                  { k: "a", left: "42%", flip: false },
                  { k: "b", left: "87%", flip: true },
                ].map((l) => (
                  <div key={l.k} aria-hidden className="pointer-events-none absolute" style={{ left: l.left, bottom: `${OBJ_BASE}%`, height: "32cqh", aspectRatio: "40 / 80", transform: `translateX(-50%) ${l.flip ? "scaleX(-1)" : ""}`, zIndex: 3 }}>
                    <StreetLamp k={l.k} />
                  </div>
                ))}
                <StartSign />
                {/* รั้วและพุ่มไม้ใต้ถนน */}
                <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: "10cqh", zIndex: 30 }}>
                  <div className="pg-fence absolute inset-x-0 bottom-0" />
                  {[5, 21, 40, 57, 76, 92].map((l, i) => (
                    <svg key={i} viewBox="0 0 20 12" className="absolute" style={{ left: `${l}%`, bottom: 0, height: i % 2 ? "6.5cqh" : "8.5cqh", aspectRatio: "20 / 12" }}>
                      <circle cx="5" cy="8" r="4.2" fill="#1b8a95" />
                      <circle cx="15" cy="8" r="3.8" fill="#1b8a95" />
                      <circle cx="10" cy="6" r="5.2" fill="#22a2a8" />
                      <circle cx="8.6" cy="4.4" r="1.6" fill="#3cc2bf" />
                    </svg>
                  ))}
                </div>
                <div className="absolute inset-y-0" style={{ left: "1%", right: "7%" }}>
                  {view.list.map((b, i) => (
                    <Runner
                      key={`${demo.active ? "demo" : "live"}-${b.id}`} /* DEMO: เดิมคือ key={b.id} (key นี้ทำให้ตำแหน่งรถรีเซ็ตเมื่อสลับโหมดทดสอบ) */
                      idx={i}
                      pct={places[i]}
                      amount={b.amount}
                      anim={frozenIds.has(b.id) ? null : (b.ids ?? [b.id]).map((x) => raceMoving.get(x)).filter((a): a is Anim => a !== undefined).sort((a, z) => z.n - a.n)[0] ?? null}
                      leader={view.leaderId === b.id && !view.winner}
                      winner={view.winner?.id === b.id}
                      frozen={frozenIds.has(b.id)}
                    />
                  ))}
                  {crownIdx >= 0 && <CrownMark idx={crownIdx} pct={places[crownIdx]} trophy={!!view.winner} />}
                </div>
              </>
            )}
          </div>

          {/* อันดับ */}
          <RankBoard items={view.sorted.map((b) => ({ booth: b, idx: view.list.indexOf(b), rank: view.rankOf(b) }))} />

          {/* ตั้งเส้นชัย (จางจนกว่าจะเอาเมาส์ไปชี้) */}
          <div className="flex shrink-0 items-center justify-center gap-2 opacity-40 transition hover:opacity-100 focus-within:opacity-100" style={{ fontSize: "1.8cqmin", padding: "0 3cqw" }}>
            <label htmlFor="pg-target" className="font-semibold text-[#3b2a63]">
              เส้นชัย (บาท)
            </label>
            <input
              id="pg-target"
              type="text"
              inputMode="numeric"
              value={targetStr ? baht(Number(targetStr)) : ""}
              onChange={(e) => changeTarget(e.target.value)}
              placeholder="ไม่ตั้ง = เป้าอัตโนมัติ"
              className="w-48 rounded-lg border border-[#3b2a63]/30 bg-white/90 px-3 py-1 text-[#3b2a63] outline-none focus:border-[#3b2a63]"
            />
            {targetStr && (
              <button type="button" onClick={() => changeTarget("")} className="rounded-lg bg-[#3b2a63] px-3 py-1 font-semibold text-white">
                ล้าง
              </button>
            )}
            <span className="text-[#3b2a63]/70">กด F เต็มจอ</span>
            <DemoControls demo={demo} /> {/* DEMO: ลบบรรทัดนี้ */}
          </div>
        </div>

        {note && (
          <p role="alert" className="absolute inset-x-0 bottom-0 z-40 text-center font-medium text-red-600" style={{ fontSize: "2.4cqmin", padding: "1cqmin" }}>
            {note}
          </p>
        )}
      </div>
    </div>
  );
}