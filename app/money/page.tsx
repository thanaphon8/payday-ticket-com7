"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

const SPIN_EVERY_MS = 20000; // หมุนตัวเลขทุกกี่ ms
const SPIN_MS = 2400; // หมุนนานกี่ ms (ต่อหลัก)
const SPIN_STAGGER_MS = 140; // หลักถัดไปเริ่มหมุนช้ากว่ากันกี่ ms
const POLL_MS = 5000; // ดึงยอดสดทุกกี่ ms
const FETCH_TIMEOUT_MS = 10000;
const CURSOR_HIDE_MS = 5000; // ไม่ขยับเมาส์กี่ ms แล้วซ่อนเมาส์
const TOTAL_ID = "total";

type Gate = "loading" | "ok" | "locked";
// ซุ้มที่เลือกแสดงยอดได้ (ไม่รวมจุดรับตั๋วกระดาษ เพราะไม่มีมูลค่า)
type BoothOpt = { id: string; name: string; amount: number };

// เงาต่อเนื่องให้ตัวเลขหนาเป็นแท่ง 3 มิติ (บาง ๆ)
const EXTRUDE = [
  ...Array.from({ length: 6 }, (_, i) => `${((i + 1) * 0.16).toFixed(2)}cqmin ${((i + 1) * 0.24).toFixed(2)}cqmin 0 ${i < 4 ? "#b8720a" : "#8a5200"}`),
].join(",");

// หลอดไฟรอบป้ายหัวข้อ (x/y = % ของป้าย)
const BULBS = [
  ...Array.from({ length: 13 }, (_, i) => ({ x: 6 + i * 7.33, y: 8 })),
  ...Array.from({ length: 13 }, (_, i) => ({ x: 6 + i * 7.33, y: 92 })),
  { x: 2, y: 50 },
  { x: 98, y: 50 },
];

// ดาว (l/t = % ของจอ, s = cqmin, r = องศา, d = หน่วงวินาที)
const STARS = [
  { l: 6, t: 24, s: 6, r: -15, d: 0, pale: false },
  { l: 92, t: 30, s: 5, r: 12, d: 0.3, pale: true },
  { l: 10, t: 72, s: 5, r: -12, d: 0.9, pale: false },
  { l: 88, t: 78, s: 6.5, r: 14, d: 0.2, pale: false },
  { l: 22, t: 14, s: 4, r: 10, d: 0.5, pale: true },
  { l: 76, t: 12, s: 4, r: -8, d: 0.7, pale: true },
];
const SPARKLES = [
  { l: 14, t: 30, s: 3.2, d: 0 },
  { l: 84, t: 22, s: 2.6, d: 0.7 },
  { l: 30, t: 82, s: 3, d: 0.4 },
  { l: 70, t: 68, s: 2.6, d: 1.1 },
  { l: 50, t: 88, s: 2.4, d: 0.9 },
  { l: 94, t: 55, s: 2.6, d: 0.2 },
];
// ประกายไฟลอยขึ้นจากด้านล่าง (l = %, s = cqmin, u = วินาทีต่อรอบ, d = หน่วง)
const EMBERS = Array.from({ length: 22 }, (_, i) => ({
  l: (i * 37) % 100,
  s: 0.7 + ((i * 7) % 5) * 0.3,
  u: 7 + ((i * 3) % 6),
  d: -((i * 1.3) % 9),
}));

function Star({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" className={className} style={style} aria-hidden>
      <path d="M12 1.8l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.6l-6.3 3.6 1.5-7.1L1.8 9.2 9 8.4z" fill="#ffd54a" stroke="#fff3b0" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

function Sparkle({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" className={className} style={style} aria-hidden>
      <path d="M12 0C12.8 7 17 11.2 24 12C17 12.8 12.8 17 12 24C11.2 17 7 12.8 0 12C7 11.2 11.2 7 12 0Z" fill="#ffffff" />
    </svg>
  );
}

function Crown({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 64 48" className={className} style={style} aria-hidden>
      <path d="M4 40 L2 12 L18 26 L32 4 L46 26 L62 12 L60 40 Z" fill="#ffc83d" stroke="#b27d00" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M4 40 H60 V46 H4 Z" fill="#e0a010" stroke="#b27d00" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="2" cy="12" r="3.2" fill="#ffe9a0" />
      <circle cx="32" cy="4" r="3.2" fill="#ffe9a0" />
      <circle cx="62" cy="12" r="3.2" fill="#ffe9a0" />
    </svg>
  );
}

const baht = (n: number) => n.toLocaleString("th-TH");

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

// ทุก SPIN_EVERY_MS ให้ตัวเลขแต่ละหลักม้วนลงเหมือนมิเตอร์ แล้วชะลอหยุดที่ค่าปัจจุบัน
function useSpinning(digits: number) {
  const [spinning, setSpinning] = useState(false);
  const digitsRef = useRef(digits);
  digitsRef.current = digits;

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let end: ReturnType<typeof setTimeout> | undefined;
    const t = setInterval(() => {
      setSpinning(true);
      if (end) clearTimeout(end);
      end = setTimeout(() => setSpinning(false), SPIN_MS + digitsRef.current * SPIN_STAGGER_MS + 150);
    }, SPIN_EVERY_MS);
    return () => {
      clearInterval(t);
      if (end) clearTimeout(end);
    };
  }, []);

  return spinning;
}

// แถบตัวเลข 0-9 ซ้ำ 4 รอบ (พักที่รอบที่ 2 ตอนปกติ / ม้วนไปรอบที่ 4 ตอนหมุน)
const ROLL = Array.from({ length: 40 }, (_, i) => i % 10);
const CELL = 1.25; // ความสูงช่องตัวเลข (em)

function RollNumber({ text, spinning }: { text: string; spinning: boolean }) {
  let di = 0;
  return (
    <>
      {text.split("").map((ch, i) => {
        if (!/\d/.test(ch)) return <span key={i}>{ch}</span>;
        const d = Number(ch);
        const k = di++;
        return (
          <span key={i} className="inline-block overflow-hidden align-top" style={{ height: `${CELL}em`, paddingRight: "0.12em", marginRight: "-0.12em" }}>
            <span
              className="relative block"
              style={{
                top: `${-(d + (spinning ? 30 : 10)) * CELL}em`,
                transition: spinning ? `top ${SPIN_MS}ms cubic-bezier(0.33, 0, 0.1, 1) ${k * SPIN_STAGGER_MS}ms` : "none",
              }}
            >
              {ROLL.map((n, j) => (
                <span key={j} className="block text-center" style={{ height: `${CELL}em`, lineHeight: `${CELL}em` }}>
                  {n}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </>
  );
}

export default function MoneyPage() {
  const [gate, setGate] = useState<Gate>("loading");
  const [note, setNote] = useState("");
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [totalAmount, setTotalAmount] = useState<number | null>(null);
  const [booths, setBooths] = useState<BoothOpt[] | null>(null);
  // สิ่งที่เลือกแสดง: null = ยังไม่เลือก (หน้าเลือก) / "total" หรือ id ซุ้ม (รีหน้าเว็บแล้วเริ่มที่หน้าเลือกใหม่ทุกครั้ง)
  const [choice, setChoice] = useState<string | null>(null);
  const fetching = useRef(false);

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const [sRes, cRes] = await Promise.all([
        fetch("/api/admin/summary", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
        fetch("/api/admin/scans", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }),
      ]);
      if (sRes.status === 401 || sRes.status === 403 || cRes.status === 401 || cRes.status === 403) {
        setGate("locked");
        return;
      }
      if (!sRes.ok || !cRes.ok) {
        setNote("โหลดข้อมูลไม่ได้ กำลังลองใหม่...");
        return;
      }
      const summary = (await sRes.json()) as { total?: { amount?: number } };
      const scans = (await cRes.json()) as { booths?: { id: string; name: string; kind?: string; amount?: number }[] };
      setTotalAmount(Number(summary.total?.amount) || 0);
      setBooths(
        (scans.booths ?? [])
          .filter((b) => b.kind !== "paper")
          .map((b) => ({ id: b.id, name: b.name, amount: Number(b.amount) || 0 })),
      );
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
    document.title = "ยอดเงินรวม · Payday Park";
  }, []);

  // กด F สลับเต็มหน้าจอ / กด M กลับไปเลือกยอดที่จะแสดง
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.code === "KeyF") {
        e.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void document.documentElement.requestFullscreen().catch(() => {});
      } else if (e.code === "KeyM") {
        e.preventDefault();
        setChoice(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ไม่ขยับเมาส์ CURSOR_HIDE_MS แล้วซ่อนเมาส์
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

  // ยอดและหัวข้อของสิ่งที่เลือก
  const selectedBooth = booths && choice && choice !== TOTAL_ID ? booths.find((b) => b.id === choice) ?? null : null;
  const valid = choice === TOTAL_ID || selectedBooth !== null;
  const amount: number | null = choice === TOTAL_ID ? totalAmount : selectedBooth ? selectedBooth.amount : null;
  const title = choice === TOTAL_ID ? "ยอดซื้อตั๋วทั้งหมด" : selectedBooth ? `ยอดซุ้ม ${selectedBooth.name}` : "";

  const shown = useCountUp(amount ?? 0);
  const text = baht(shown);
  const spinning = useSpinning(text.replace(/\D/g, "").length);
  const shell = `min-h-screen overflow-x-clip bg-[#0b0a12] text-white [color-scheme:dark] ${appFont.className}`;

  if (gate === "locked") {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">ยอดเงินรวม</h1>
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
              {pwBusy ? "กำลังตรวจสอบ..." : "เข้าสู่หน้ายอดเงิน"}
            </button>
          </form>
        </main>
      </div>
    );
  }

  if (gate !== "ok" || totalAmount === null || booths === null) {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">ยอดเงินรวม</h1>
          <p className="mt-3 text-sm text-white/60">{note || "กำลังโหลด..."}</p>
        </main>
      </div>
    );
  }

  // หน้าเลือกว่าจะแสดงยอดอะไร
  if (!valid || amount === null) {
    const options: { id: string; name: string; amount: number }[] = [
      { id: TOTAL_ID, name: "ยอดซื้อตั๋วทั้งหมด", amount: totalAmount },
      ...booths.map((b) => ({ id: b.id, name: `ซุ้ม ${b.name}`, amount: b.amount })),
    ];
    return (
      <div className={shell}>
        <main className="mx-auto max-w-2xl px-5 py-12 text-center">
          <h1 className="text-2xl font-bold sm:text-3xl">เลือกยอดที่จะแสดงเต็มจอ</h1>
          <p className="mt-3 text-sm text-white/60">เลือกแล้วหน้านี้จะแสดงเฉพาะตัวเลขนั้น · กด F เพื่อเต็มจอ · กด M เพื่อกลับมาเลือกใหม่</p>
          <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {options.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setChoice(o.id)}
                className={`min-h-24 rounded-2xl border px-5 py-4 text-left transition active:scale-[0.97] ${
                  o.id === TOTAL_ID
                    ? "border-[#ffbe3a] bg-[#b80f1c] hover:bg-[#c9121f] sm:col-span-2"
                    : "border-white/15 bg-white/5 hover:bg-white/10"
                }`}
              >
                <span className="block text-lg font-bold">{o.name}</span>
                <span className="mt-1 block text-2xl font-extrabold text-[#ffd54a]">฿{baht(o.amount)}</span>
              </button>
            ))}
          </div>
          {note && (
            <p role="alert" className="mt-6 text-sm font-medium text-red-300">
              {note}
            </p>
          )}
        </main>
      </div>
    );
  }

  // ขนาดตัวเลขพอดีทั้งความกว้างและความสูงจอ (เลขยิ่งยาว ยิ่งเล็กลงอัตโนมัติ)
  const fs = `min(${(152 / (text.length + 1)).toFixed(2)}cqw, 40cqh)`;
  // ขนาดหัวข้อ: ชื่อซุ้มยาวแล้วลดลงให้พอดีป้าย
  const titleFs = `min(7.5cqmin, ${(110 / Math.max(title.length, 8)).toFixed(2)}cqw)`;

  return (
    <div className={`${shell} flex h-screen items-center justify-center overflow-hidden`}>
      <style>{`
        @keyframes pdTextShine {
          0% { background-position: 160% 0, 0 0; }
          55%, 100% { background-position: -60% 0, 0 0; }
        }
        @keyframes pdPop {
          0% { transform: scale(1.04); }
          100% { transform: scale(1); }
        }
        @keyframes pdSpin { to { transform: rotate(360deg); } }
        @keyframes pdTwinkle {
          0% { opacity: 0.15; transform: scale(0.55) rotate(0deg); }
          100% { opacity: 1; transform: scale(1.15) rotate(25deg); }
        }
        @keyframes pdBob {
          0% { transform: translateY(0) rotate(var(--r)); }
          100% { transform: translateY(-1.6cqmin) rotate(calc(var(--r) + 8deg)); }
        }
        @keyframes pdRise {
          0% { transform: translateY(0) translateX(0); opacity: 0; }
          10% { opacity: 0.9; }
          100% { transform: translateY(-120cqh) translateX(4cqmin); opacity: 0; }
        }
        @keyframes pdBulb {
          0%, 100% { background: #fff6c0; box-shadow: 0 0 1.2cqmin 0.4cqmin rgba(255, 226, 110, 0.95); }
          50% { background: #9a6200; box-shadow: none; }
        }

        .pd-nocursor,
        .pd-nocursor * { cursor: none !important; }

        .pd-stage {
          background:
            radial-gradient(ellipse at 50% 30%, rgba(255, 190, 70, 0.85) 0%, rgba(255, 110, 30, 0) 45%),
            radial-gradient(ellipse at 50% 40%, #ee5a1c 0%, #c81a18 34%, #8e0a12 66%, #5a040c 100%);
        }
        .pd-rays {
          position: absolute;
          left: 50%;
          top: 45%;
          width: 300cqmax;
          height: 300cqmax;
          margin: -150cqmax 0 0 -150cqmax;
          pointer-events: none;
          background: repeating-conic-gradient(from 0deg, rgba(255, 170, 60, 0.24) 0deg 7deg, transparent 7deg 15deg);
          -webkit-mask-image: radial-gradient(circle, #000 0, transparent 52%);
          mask-image: radial-gradient(circle, #000 0, transparent 52%);
          animation: pdSpin 90s linear infinite;
        }
        .pd-vignette {
          position: absolute;
          inset: 0;
          z-index: 3;
          pointer-events: none;
          background: radial-gradient(ellipse at 50% 50%, transparent 62%, rgba(40, 0, 0, 0.4) 100%);
        }
        .pd-ember {
          position: absolute;
          bottom: -2cqmin;
          z-index: 4;
          border-radius: 50%;
          pointer-events: none;
          background: #ffd54a;
          box-shadow: 0 0 1.2cqmin 0.3cqmin rgba(255, 200, 60, 0.9);
          opacity: 0;
          animation: pdRise linear infinite;
        }
        .pd-star { position: absolute; z-index: 6; pointer-events: none; filter: drop-shadow(0 0 1cqmin rgba(255, 200, 60, 0.8)); animation: pdBob 3s ease-in-out infinite alternate; }
        .pd-spark { position: absolute; z-index: 6; pointer-events: none; filter: drop-shadow(0 0 0.8cqmin #fff3b0); animation: pdTwinkle 1.6s ease-in-out infinite alternate; }

        .pd-sign {
          background: linear-gradient(180deg, #e8252b 0%, #b80f1c 55%, #8d0712 100%);
          border: 0.6cqmin solid #ffbe3a;
          border-radius: 8cqmin;
          box-shadow: 0 0.8cqmin 0 #8a0a10;
        }
        .pd-bulb { position: absolute; width: 1.2cqmin; height: 1.2cqmin; border-radius: 50%; transform: translate(-50%, -50%); animation: pdBulb 1.2s ease-in-out infinite; }

        .pd-gold-text {
          background-image:
            linear-gradient(105deg, transparent 42%, rgba(255, 255, 255, 0.95) 50%, transparent 58%),
            linear-gradient(180deg, #fffbd6 0%, #ffe27a 34%, #ffb800 62%, #ffd54a 100%);
          background-size: 250% 100%, 100% 100%;
          background-repeat: no-repeat;
          background-position: 160% 0, 0 0;
          -webkit-background-clip: text;
          background-clip: text;
          -webkit-text-fill-color: transparent;
          color: transparent;
          animation: pdTextShine 3.2s ease-in-out infinite;
        }
        .pd-pop { animation: pdPop 0.4s ease-out both; }

        @media (prefers-reduced-motion: reduce) {
          .pd-gold-text, .pd-pop, .pd-rays, .pd-ember, .pd-star, .pd-spark, .pd-bulb { animation: none; }
          .pd-gold-text { -webkit-text-fill-color: #ffe27a; color: #ffe27a; }
        }
      `}</style>

      <div className="pd-stage relative h-screen w-screen overflow-hidden" style={{ containerType: "size" }}>
        <h1 className="sr-only">{title}</h1>

        <div aria-hidden className="pd-rays" />
        <div aria-hidden className="pd-vignette" />

        {/* ปุ่มกลับไปเลือกยอดใหม่ (มุมซ้ายล่าง จางจนกว่าจะเอาเมาส์ไปชี้) */}
        <button
          type="button"
          onClick={() => setChoice(null)}
          className="absolute bottom-3 left-3 z-50 rounded-full bg-black/50 px-4 py-2 text-xs font-semibold text-white opacity-0 transition hover:opacity-100 focus:opacity-100"
        >
          ← เลือกยอดใหม่ (M)
        </button>

        {/* ประกายไฟลอยขึ้น */}
        {EMBERS.map((e, i) => (
          <span
            key={`e${i}`}
            aria-hidden
            className="pd-ember"
            style={{ left: `${e.l}%`, width: `${e.s}cqmin`, height: `${e.s}cqmin`, animationDuration: `${e.u}s`, animationDelay: `${e.d}s` }}
          />
        ))}

        {/* ดาว + ประกายระยิบ */}
        {STARS.map((s, i) => (
          <Star
            key={`s${i}`}
            className="pd-star"
            style={{ left: `${s.l}%`, top: `${s.t}%`, width: `${s.s}cqmin`, height: `${s.s}cqmin`, opacity: s.pale ? 0.7 : 1, animationDelay: `${s.d}s`, "--r": `${s.r}deg` } as CSSProperties}
          />
        ))}
        {SPARKLES.map((s, i) => (
          <Sparkle
            key={`k${i}`}
            className="pd-spark"
            style={{ left: `${s.l}%`, top: `${s.t}%`, width: `${s.s}cqmin`, height: `${s.s}cqmin`, animationDelay: `${s.d}s` }}
          />
        ))}

        {/* ป้ายไฟหัวข้อ (ตามที่เลือก: ยอดซื้อตั๋วทั้งหมด / ยอดซุ้ม ...) */}
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center" style={{ gap: "3cqmin", padding: "4cqmin 5cqw 3cqmin" }}>
        <header className="pointer-events-none relative z-20 flex justify-center" style={{ marginTop: "6cqmin" }}>
          <div className="pd-sign relative flex items-center justify-center" style={{ padding: "2cqmin 9cqmin" }}>
            {BULBS.map((b, i) => (
              <span key={i} aria-hidden className="pd-bulb" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${(i % 2) * 0.6}s` }} />
            ))}
            <Crown className="pd-star absolute" style={{ left: "3cqmin", top: "-6.5cqmin", width: "9cqmin", height: "7cqmin", "--r": "-14deg" } as CSSProperties} />
            <div className="whitespace-nowrap font-extrabold" style={{ fontSize: titleFs, lineHeight: 1.25 }}>
              <span className="pd-gold-text inline-block">{title}</span>
            </div>
          </div>
        </header>

        <div className="flex items-center justify-center" role="status" aria-live="polite">
          <p
            key={`${choice}-${amount}`}
            className="pd-pop relative whitespace-nowrap font-extrabold"
            style={{ fontSize: fs, lineHeight: `${CELL}em`, fontVariantNumeric: "tabular-nums" }}
          >
            <span className="relative block">
              {/* ชั้นหลัง: เงาต่อเนื่องให้ตัวเลขหนาเป็นแท่ง 3 มิติ */}
              <span aria-hidden className="block" style={{ color: "#c27a00", textShadow: EXTRUDE }}>
                ฿<RollNumber text={text} spinning={spinning} />
              </span>
              {/* ชั้นหน้า: ทองเงาวิบวับ */}
              <span className="pd-gold-text absolute inset-0 block">฿<RollNumber text={text} spinning={spinning} /></span>
            </span>
          </p>
        </div>
        </div>

        {note && (
          <p role="alert" className="absolute inset-x-0 bottom-0 z-40 text-center font-medium text-red-300" style={{ fontSize: "2.4cqmin", padding: "1cqmin" }}>
            {note}
          </p>
        )}
      </div>
    </div>
  );
}