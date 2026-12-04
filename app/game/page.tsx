"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

const POLL_MS = 5000; // ดึงยอดสดทุกกี่ ms
const FETCH_TIMEOUT_MS = 10000;
const MOVE_MS = 2600; // รถ "วิ่ง" (ล้อหมุน) นานกี่ ms หลังยอดเพิ่ม
const TARGET_KEY = "pd-game-target";
const LEAD_BOOST = 2.5; // ขยายระยะห่างของอันดับ 1 จากอันดับ 2 (เท่าของระยะห่างจริง)
const LEAD_PAD = 0.04; // ระยะห่างขั้นต่ำที่เพิ่มให้อันดับ 1 (สัดส่วนของถนน) เมื่อยอดนำจริง
const LEAD_MAX = 0.97; // อันดับ 1 ที่ยังไม่ถึงเส้นชัย ไม่วิ่งเกินจุดนี้ (กันดูเหมือนชนะแล้ว)

type Gate = "loading" | "ok" | "locked";
type Booth = { id: string; name: string; amount: number; ids?: string[]; members?: string[] };

const COLORS = ["#ff4f5e", "#1fb6ff", "#ffc107", "#2ecc71", "#a46bff", "#ff8a1f", "#17c3b2", "#f15bb5", "#5c7cfa", "#e5484d"];
const ANIMALS = ["🐻", "🐱", "🐰", "🐶", "🐼", "🦊", "🐸", "🐯", "🐷", "🐵", "🐨", "🦁"];
const CONFETTI = ["🎉", "⭐", "✨", "🎊", "🍀", "💛"];

const baht = (n: number) => n.toLocaleString("th-TH");

// ชื่อทีม
const TEAM_NAMES = ["สายฟ้าแลบ", "จรวดสีชมพู", "พายุทอร์นาโด", "เสือเหลืองซิ่ง", "นินจาเทอร์โบ", "ลมกรดน้อย", "ดาวตกซิ่งโหด"];

// สุ่มจับคู่ซุ้ม 2 ซุ้มต่อ 1 คัน (สุ่มแบบ seed คงที่ รีเฟรชแล้วคู่เดิม)
function makeTeams(list: Booth[]): Booth[] {
  const arr = [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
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
  const groups: Booth[][] = [];
  for (let i = 0; i < arr.length; i += 2) groups.push(arr.slice(i, i + 2));
  if (groups.length > 1 && groups[groups.length - 1].length === 1) {
    const last = groups.pop() as Booth[];
    groups[groups.length - 1].push(...last);
  }
  return groups.map((g, i) => ({
    id: `team-${i}`,
    name: TEAM_NAMES[i] ?? `ทีม ${i + 1}`,
    amount: g.reduce((sum, b) => sum + b.amount, 0),
    ids: g.map((b) => b.id),
    members: g.map((b) => b.name),
  }));
}

// ตัวเลขไล่ขึ้น/ลงนุ่ม ๆ เมื่อค่าเปลี่ยน
function useCountUp(target: number, ms = 1400) {
  const [val, setVal] = useState(0);
  const ref = useRef(0);
  useEffect(() => {
    const from = ref.current;
    if (from === target) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const v = Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3)));
      ref.current = v;
      setVal(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return val;
}

const HEAD_COUNT = 7; // รูปหัว public/img/h1.PNG - h7.PNG
const headSrc = (idx: number) => `/img/h${(idx % HEAD_COUNT) + 1}.PNG`; // รูปหน้าประจำรถ

const HEAD_LEFT = 22; // ตำแหน่งหัวคนขับ (% จากซ้ายของตัวรถ)

type CarKind = "ferrari" | "porsche" | "mclaren" | "m4" | "benz" | "lambo";
const CAR_KINDS: CarKind[] = ["ferrari", "porsche", "mclaren", "m4", "benz", "lambo"];
const SHADE = "rgba(0,0,0,0.22)";
const GLASS = "#9fe3ff";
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

// ตัวถังรถสปอตด้านข้างแบบ 2 มิติ เส้นเรียบสะอาด (ไม่ใส่โลโก้) หัวคนโผล่เหนือกระจกหน้า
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
        <path d="M79 43.5 L89 32 Q92.5 31 94.5 34 L100 44.5Z" fill={GLASS} />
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
        <path d="M77 44.5 Q86 31 94 32 Q98 34 99 44.5Z" fill={GLASS} />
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
        <path d="M78 43.5 L90 34 Q95 33.5 98 37 L106 47Z" fill={GLASS} />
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
        <path d="M78 43.5 L88 31.5 L95 31.5 L100 44.5Z" fill={GLASS} />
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
        <path d="M71 44 L81 32 Q85 31.5 87 34.5 L93 44.5Z" fill={GLASS} />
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
      <path d="M81 43.5 L98 35.5 L102 36.5 L106 46.5Z" fill={GLASS} />
      <path d="M104 50 L117 55.5 L111 56 L105 53.5Z" fill="#fff3a0" />
      {splitter}
      {taillight(3, 51.5, 7, 2.4)}
    </>
  );
}

// เป้าอัตโนมัติ (ตอนไม่ตั้งเส้นชัย) ปัดขึ้นเป็นขั้น 10k / 25k / 50k / 100k / 250k ... ให้คันที่ 1 ไม่ชนเส้นชัยทันที
function autoGoal(max: number) {
  const base = [10000, 25000, 50000];
  for (let mult = 1; ; mult *= 10) {
    for (const b of base) {
      const g = b * mult;
      if (max <= g * 0.9) return g;
    }
  }
}

function Car({ idx, kind, color, fallback, moving, wheelie }: { idx: number; kind: CarKind; color: string; fallback: string; moving: boolean; wheelie: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="relative h-full" style={{ aspectRatio: "120 / 74" }}>
      {moving && (
        <>
          <span aria-hidden className="pg-puff" style={{ animationDelay: "0s" }} />
          <span aria-hidden className="pg-puff" style={{ animationDelay: "0.35s" }} />
        </>
      )}
      <div className={`absolute inset-0 ${moving ? "pg-bob" : ""}`}>
       <div className={`absolute inset-0 ${moving && wheelie ? "pg-wheelie" : ""}`} style={{ transformOrigin: "25% 88%" }}>
        {/* หัวคน (รูปใน public/img/h1.PNG - h7.PNG) โยกไปมา คันละจังหวะไม่เท่ากัน */}
        <div
          className="pg-sway absolute"
          style={{
            left: `${HEAD_LEFT}%`,
            bottom: "42%",
            width: "48%",
            height: "80%",
            transformOrigin: "50% 100%",
            animationDuration: `${moving ? 0.4 + ((idx * 13) % 25) / 100 : 0.9 + ((idx * 37) % 90) / 100}s`,
            animationDelay: `${-((idx * 31) % 100) / 50}s`,
            ["--sw" as string]: `${7 + ((idx * 5) % 9)}deg`,
          } as CSSProperties}
        >
          {broken ? (
            <span aria-hidden className="flex h-full w-full select-none items-end justify-center" style={{ fontSize: "28cqh", lineHeight: 1 }}>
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
              style={{ objectFit: "contain", objectPosition: "50% 100%", filter: "drop-shadow(0 0.4cqh 0 rgba(0,0,0,0.2))" }}
            />
          )}
        </div>
        <svg viewBox="0 0 120 74" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          <ellipse cx="60" cy="73" rx="54" ry="3.5" fill="rgba(0,0,0,0.28)" />
          {moving && (
            <>
              <path d="M6 48 L-14 52 L6 56Z" fill="#ffb300" />
              <path d="M6 50 L-6 52 L6 54Z" fill="#fff3b0" />
            </>
          )}
          <CarBody kind={kind} color={color} />
          {/* ล้อ */}
          {[30, 92].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy={63} r={13.8} fill="#14123a" />
              <g className={moving ? "pg-wheel" : ""} style={{ transformOrigin: `${cx}px 63px` }}>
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
       </div>
      </div>
    </div>
  );
}

const BUILDINGS = Array.from({ length: 22 }, (_, i) => ({ x: i * 7.4 - 2, w: 5.5 + ((i * 5) % 4), h: 12 + ((i * 7) % 5) * 4 }));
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

// ฉากหลังกลางคืนแบบการ์ตูน flat: พระจันทร์ ดาว ภูเขา ตึก
function Scene() {
  return (
    <svg aria-hidden viewBox="0 0 160 90" preserveAspectRatio="xMidYMax slice" className="pointer-events-none absolute inset-0 h-full w-full">
      <circle cx="136" cy="17" r="9" fill="#fff3c4" />
      <circle cx="132" cy="14" r="2" fill="#efdf9f" />
      <circle cx="139" cy="21" r="2.6" fill="#efdf9f" />
      <circle cx="140" cy="12" r="1.2" fill="#efdf9f" />
      {STARS4.map(([x, y, r], i) => (
        <path key={i} className="pg-twinkle" style={{ animationDelay: `${i * 0.4}s`, transformOrigin: `${x}px ${y}px` }} d={`M${x} ${y - r} L${x + r * 0.3} ${y - r * 0.3} L${x + r} ${y} L${x + r * 0.3} ${y + r * 0.3} L${x} ${y + r} L${x - r * 0.3} ${y + r * 0.3} L${x - r} ${y} L${x - r * 0.3} ${y - r * 0.3}Z`} fill="#fff6c8" />
      ))}
      <path d="M-4 62 L22 36 L48 62Z M32 62 L64 28 L98 62Z M84 62 L118 32 L152 62Z M122 62 L148 38 L168 62Z" fill="#4a3aa8" />
      <path d="M64 28 L72 37 L64 34 L58 38Z M118 32 L125 40 L118 37 L112 41Z" fill="#6b58d4" />
      {BUILDINGS.map((b, i) => (
        <g key={i}>
          <rect x={b.x} y={68 - b.h} width={b.w} height={b.h + 2} fill={i % 2 ? "#2d2182" : "#35288f"} />
          {Array.from({ length: Math.floor((b.h - 3) / 4) }, (_, r) =>
            Array.from({ length: Math.floor((b.w - 1) / 2.4) }, (_, c) =>
              (i * 3 + r * 5 + c * 7) % 4 === 0 ? <rect key={`${r}-${c}`} x={b.x + 1.1 + c * 2.4} y={68 - b.h + 2 + r * 4} width={1.3} height={1.8} fill="#ffd54a" /> : null,
            ),
          )}
        </g>
      ))}
      <rect x="0" y="68" width="160" height="30" fill="#251b78" />
    </svg>
  );
}

const ROWS = 7; // จำนวนแถวซ้อนลึกบนถนนเส้นเดียว (ตายตัว: รถแต่ละคันอยู่แถว/เลเยอร์เดิมเสมอ ไม่ขยับเมื่อจำนวนทีมเพิ่ม)

function Runner({ idx, p, amount, moving, wheelie, leader, winner }: { idx: number; p: number; amount: number; moving: boolean; wheelie: boolean; leader: boolean; winner: boolean }) {
  const shown = useCountUp(amount);
  const color = COLORS[idx % COLORS.length];
  const rider = ANIMALS[idx % ANIMALS.length];
  const startOff = idx * 3; // จุดสตาร์ทของแต่ละคันขยับไปด้านหน้าเรียงกันไป (%)
  const pct = startOff + Math.max(0, Math.min(1, p)) * (100 - startOff);
  // แถวและเลเยอร์ของรถคงที่ตามลำดับคัน (ไม่ขึ้นกับจำนวนทีม และไม่เปลี่ยนตามอันดับ)
  const row = idx % ROWS;
  const bottom = 4 + (row * 27) / (ROWS - 1); // % ของลู่ (แถวล่างสุดอยู่หน้าสุด)
  return (
    <div
      className="pg-car absolute"
      style={{ left: `${pct}%`, transform: `translateX(-${pct}%)`, bottom: `${bottom}%`, height: "36cqh", zIndex: 10 + (ROWS - row) }}
    >
      {(leader || winner) && (
        <span aria-hidden className="pg-crown absolute select-none" style={{ left: `${HEAD_LEFT + 11}%`, top: "-56%", fontSize: "11.5cqh", lineHeight: 1 }}>
          {winner ? "🏆" : "👑"}
        </span>
      )}
      <Car idx={idx} kind={CAR_KINDS[idx % CAR_KINDS.length]} color={color} fallback={rider} moving={moving} wheelie={wheelie} />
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
        ฿{baht(shown)}
      </span>
    </div>
  );
}

// เสาป้าย START ที่จุดเริ่มต้นถนน
function StartSign() {
  return (
    <div aria-hidden className="pointer-events-none absolute select-none" style={{ left: "1.5%", bottom: "56%", zIndex: 9, width: "24cqh", height: "36cqh" }}>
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

function Chip({ booth, idx, rank }: { booth: Booth; idx: number; rank: number }) {
  const shown = useCountUp(booth.amount);
  const [broken, setBroken] = useState(false);
  return (
    <div
      className="flex items-center font-bold text-white"
      style={{
        gap: "0.9cqmin",
        padding: "0.5cqmin 1.6cqmin 0.5cqmin 0.8cqmin",
        fontSize: "2.2cqmin",
        background: COLORS[idx % COLORS.length],
        borderRadius: "1.6cqmin",
        boxShadow: "0 0.6cqmin 0 rgba(0,0,0,0.35)",
        textShadow: "0 0.25cqmin 0 rgba(0,0,0,0.35)",
      }}
    >
      <span className="flex shrink-0 items-center justify-center rounded-full font-extrabold" style={{ width: "3.6cqmin", height: "3.6cqmin", background: rank === 1 ? "#ffd54a" : "#ffffff", color: rank === 1 ? "#7a3d00" : "#3b2a63", textShadow: "none" }}>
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
          style={{ width: "4.8cqmin", height: "4.8cqmin", objectFit: "contain" }}
        />
      )}
      <span className="flex flex-col leading-tight">
        <span className="whitespace-nowrap">{booth.name}</span>
        <span className="whitespace-nowrap font-medium text-white/80" style={{ fontSize: "1.5cqmin" }}>
          {(booth.members ?? []).join(" + ")}
        </span>
      </span>
      <span className="whitespace-nowrap font-extrabold text-[#fff3a0]" style={{ fontVariantNumeric: "tabular-nums" }}>
        ฿{baht(shown)}
      </span>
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
  const [moving, setMoving] = useState<Set<string>>(new Set());
  const [modes, setModes] = useState<Record<string, "run" | "wheelie">>({}); // สุ่มท่าวิ่งของแต่ละซุ้มทุกครั้งที่ยอดเพิ่ม
  const [targetStr, setTargetStr] = useState("");
  const [luckTotal, setLuckTotal] = useState<number | null>(null); // ยอดขายตั๋ว luckdraw ทั้งหมด (จาก /api/admin/summary)
  const fetching = useRef(false);
  const prev = useRef<Map<string, number> | null>(null);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const [res, sRes] = await Promise.all([
        fetch("/api/admin/scans", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
        fetch("/api/admin/summary", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }).catch(() => null),
      ]);
      if (res.status === 401 || res.status === 403) {
        setGate("locked");
        return;
      }
      if (!res.ok) {
        setNote("โหลดข้อมูลไม่ได้ กำลังลองใหม่...");
        return;
      }
      const scans = (await res.json()) as { booths?: { id: string; name: string; kind?: string; amount?: number }[] };
      const list: Booth[] = (scans.booths ?? [])
        .filter((b) => b.kind !== "paper")
        .map((b) => ({ id: b.id, name: b.name, amount: Number(b.amount) || 0 }));

      // ซุ้มไหนยอดเพิ่ม -> ให้รถคันนั้น "วิ่ง"
      const before = prev.current;
      if (before) {
        for (const b of list) {
          if (b.amount > (before.get(b.id) ?? b.amount)) {
            setMoving((m) => new Set(m).add(b.id));
            setModes((m) => ({ ...m, [b.id]: Math.random() < 0.5 ? "wheelie" : "run" }));
            const old = timers.current.get(b.id);
            if (old) clearTimeout(old);
            timers.current.set(
              b.id,
              setTimeout(() => {
                setMoving((m) => {
                  const n = new Set(m);
                  n.delete(b.id);
                  return n;
                });
                timers.current.delete(b.id);
              }, MOVE_MS),
            );
          }
        }
      }
      prev.current = new Map(list.map((b) => [b.id, b.amount]));

      if (sRes && sRes.ok) {
        try {
          const summary = (await sRes.json()) as { total?: { amount?: number } };
          setLuckTotal(Number(summary.total?.amount) || 0);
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
    if (gate !== "ok") return;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [gate, load]);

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

  const target = Number(targetStr) || 0;

  const view = useMemo(() => {
    const list = makeTeams(booths ?? []);
    const max = list.reduce((m, b) => Math.max(m, b.amount), 0);
    const total = (booths ?? []).reduce((sum, b) => sum + b.amount, 0); // ยอดรวมของทุกซุ้ม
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
  }, [booths, target]);

  const shownTotal = useCountUp(view.total);
  const shownLuck = useCountUp(luckTotal ?? 0);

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

  return (
    <div className={`${shell} flex h-screen items-center justify-center overflow-hidden`}>
      <style>{`
        @keyframes pgBob {
          0% { transform: translateY(0) rotate(-0.8deg); }
          100% { transform: translateY(-4%) rotate(0.8deg); }
        }
        @keyframes pgSpin { to { transform: rotate(360deg); } }
        @keyframes pgTwinkle {
          0% { opacity: 0.35; transform: scale(0.7); }
          100% { opacity: 1; transform: scale(1.15); }
        }
        @keyframes pgSway {
          0% { transform: rotate(calc(var(--sw, 11deg) * -1)); }
          100% { transform: rotate(var(--sw, 11deg)); }
        }
        @keyframes pgPuff {
          0% { transform: translate(0, 0) scale(0.4); opacity: 0.8; }
          100% { transform: translate(-260%, -60%) scale(1.5); opacity: 0; }
        }
        @keyframes pgCloud { to { transform: translateX(130vw); } }
        @keyframes pgCrown {
          0% { transform: translateY(0) rotate(-8deg); }
          100% { transform: translateY(-8%) rotate(8deg); }
        }
        @keyframes pgFall {
          0% { transform: translateY(-10vh) rotate(0deg); opacity: 1; }
          100% { transform: translateY(110vh) rotate(360deg); opacity: 0.9; }
        }
        @keyframes pgWheelie {
          0% { transform: rotate(0deg); }
          25% { transform: rotate(-15deg); }
          75% { transform: rotate(-15deg); }
          100% { transform: rotate(0deg); }
        }
        @keyframes pgBanner {
          0% { transform: scale(0.95); }
          100% { transform: scale(1.05); }
        }

        .pg-stage {
          background: linear-gradient(180deg, #1b1470 0%, #2d1f9a 45%, #4b34b8 100%);
        }
        .pg-twinkle { animation: pgTwinkle 2.4s ease-in-out infinite alternate; }
        .pg-ground {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 11cqh;
          z-index: 5;
          background: #e32630;
          pointer-events: none;
        }
        .pg-ground::before {
          content: "";
          position: absolute;
          left: 0;
          right: 0;
          bottom: 100%;
          height: 1.6cqh;
          background: radial-gradient(circle at 50% 100%, #e32630 0 62%, transparent 63%) 0 0 / 5cqh 1.6cqh repeat-x;
        }
        .pg-road {
          border-radius: 0;
          border-top: 0.9cqh solid #ff8a1f;
          background: linear-gradient(90deg, #ffd54a 0 50%, transparent 50%) 0 50% / 48px 7% repeat-x, #2a2d6e;
        }
        .pg-finish {
          border-radius: 0.6cqh;
          background: repeating-conic-gradient(#14123a 0% 25%, #fff 0% 50%) 0 0 / 1.6cqh 1.6cqh;
        }
        .pg-car { transition: left 2.4s cubic-bezier(0.25, 0.8, 0.25, 1), transform 2.4s cubic-bezier(0.25, 0.8, 0.25, 1); }
        .pg-bob { animation: pgBob 0.28s ease-in-out infinite alternate; }
        .pg-wheelie { animation: pgWheelie 2s ease-in-out 1; }
        .pg-wheel { animation: pgSpin 0.4s linear infinite; }
        .pg-sway { animation: pgSway 1.2s ease-in-out infinite alternate; }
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
        .pg-crown { animation: pgCrown 0.8s ease-in-out infinite alternate; }
        .pg-sign-wrap { filter: drop-shadow(0 0.8cqmin 0 #7a1500); }
        .pg-sign {
          background: linear-gradient(180deg, #ff7a1f 0%, #ff4a14 55%, #e03a0e 100%);
          clip-path: polygon(3% 0, 97% 0, 100% 50%, 97% 100%, 3% 100%, 0 50%);
        }
        .pg-confetti { position: absolute; top: 0; z-index: 40; pointer-events: none; animation: pgFall linear infinite; }
        .pg-banner { animation: pgBanner 0.7s ease-in-out infinite alternate; }

        @media (prefers-reduced-motion: reduce) {
          .pg-twinkle, .pg-bob, .pg-wheelie, .pg-wheel, .pg-sway, .pg-puff, .pg-crown, .pg-confetti, .pg-banner { animation: none; }
          .pg-car { transition: none; }
        }
      `}</style>

      <div className="pg-stage relative h-screen w-screen overflow-hidden" style={{ containerType: "size" }}>
        <h1 className="sr-only">ยอดขายทั้งหมด</h1>

        <Scene />
        <div aria-hidden className="pg-ground" />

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

        <div className="absolute inset-0 z-10 flex flex-col" style={{ padding: "2.5cqh 0 1cqh", gap: "1.5cqh" }}>
          {/* ป้ายหัวข้อ */}
          <header className="flex shrink-0 flex-col items-center" style={{ gap: "1.2cqh", padding: "0 3cqw" }}>
            <div className="pg-sign-wrap">
              <div className="pg-sign" style={{ padding: "1cqmin 9cqmin" }}>
                <div className="whitespace-nowrap font-extrabold text-white" style={{ fontSize: "4.4cqmin", lineHeight: 1.25, letterSpacing: "0.02em", textShadow: "0 0.5cqmin 0 #a3260a, 0 0.9cqmin 0 rgba(120,20,0,0.35)" }}>
                  ยอดขายทั้งหมด <span style={{ fontVariantNumeric: "tabular-nums" }}>฿{baht(shownTotal)}</span>
                  {luckTotal !== null && (
                    <>
                      <span style={{ opacity: 0.5, margin: "0 1.6cqmin" }}>|</span>
                      ตั๋ว Luckdraw <span style={{ fontVariantNumeric: "tabular-nums" }}>฿{baht(shownLuck)}</span>
                    </>
                  )}
                </div>
              </div>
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

          {/* ลู่แข่ง (ถนนเส้นเดียว ทุกตัววิ่งบนเลนเดียวกัน ใครยอดสูงอยู่ไกลกว่า) ถนนอยู่นิ่ง มีแค่ล้อรถที่หมุน */}
          <div className="relative min-h-0 flex-1" style={{ containerType: "size" }}>
            {view.list.length === 0 ? (
              <p className="pt-10 text-center font-bold text-[#3b2a63]" style={{ fontSize: "3cqmin" }}>
                ยังไม่มีทีมให้แข่ง
              </p>
            ) : (
              <>
                <div className="pg-road absolute inset-x-0" style={{ top: "40%", bottom: 0, borderRadius: 0 }} />
                <div className="pg-finish absolute" style={{ top: "38%", bottom: 0, right: "9%", width: "2.4%" }} />
                <StartSign />
                <div className="absolute inset-y-0" style={{ left: "1%", right: "11.4%" }}>
                  {view.list.map((b, i) => (
                    <Runner
                      key={b.id}
                      idx={i}
                      p={view.progress(b)}
                      amount={b.amount}
                      moving={(b.ids ?? [b.id]).some((x) => moving.has(x))}
                      wheelie={(b.ids ?? [b.id]).some((x) => moving.has(x) && modes[x] === "wheelie")}
                      leader={view.leaderId === b.id && !view.winner}
                      winner={view.winner?.id === b.id}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {/* อันดับ */}
          <div className="flex shrink-0 flex-wrap items-center justify-center" style={{ gap: "1cqmin", padding: "0 3cqw" }}>
            {view.sorted.map((b) => (
              <Chip key={b.id} booth={b} idx={view.list.indexOf(b)} rank={view.rankOf(b)} />
            ))}
          </div>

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