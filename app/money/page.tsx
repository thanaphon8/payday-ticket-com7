"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

const POLL_MS = 5000; // ดึงยอดสดทุกกี่ ms
const FETCH_TIMEOUT_MS = 10000;
const CURSOR_HIDE_MS = 5000; // ไม่ขยับเมาส์กี่ ms แล้วซ่อนเมาส์
const LOGO_SRC = "/img/com.png";

type Gate = "loading" | "ok" | "locked";

// หลอดไฟรอบป้าย (x/y = % ของป้าย)
const BULBS = [
  ...Array.from({ length: 21 }, (_, i) => ({ x: 4 + i * 4.6, y: 7 })),
  ...Array.from({ length: 21 }, (_, i) => ({ x: 4 + i * 4.6, y: 93 })),
  { x: 1.6, y: 30 },
  { x: 1.6, y: 50 },
  { x: 1.6, y: 70 },
  { x: 98.4, y: 30 },
  { x: 98.4, y: 50 },
  { x: 98.4, y: 70 },
];

// ดาว (l/t = %, s = cqmin, r = องศา, d = หน่วงวินาที)
const STARS = [
  { l: 6, t: 12, s: 7, r: -15, d: 0, pale: false },
  { l: 90, t: 10, s: 6, r: 12, d: 0.4, pale: true },
  { l: 4, t: 46, s: 5, r: 10, d: 0.8, pale: true },
  { l: 94, t: 50, s: 7, r: -12, d: 0.2, pale: false },
  { l: 10, t: 84, s: 6, r: 14, d: 0.6, pale: false },
  { l: 86, t: 86, s: 5.5, r: -10, d: 1, pale: true },
];
const SPARKLES = [
  { l: 18, t: 16, s: 4, d: 0 },
  { l: 78, t: 20, s: 3.2, d: 0.7 },
  { l: 30, t: 76, s: 3.6, d: 0.4 },
  { l: 70, t: 72, s: 4, d: 1.1 },
  { l: 50, t: 90, s: 3, d: 0.9 },
  { l: 50, t: 8, s: 3, d: 0.3 },
];
// ประกายไฟลอยขึ้นจากด้านล่าง (l = %, s = cqmin, u = วินาทีต่อรอบ, d = หน่วง)
const EMBERS = Array.from({ length: 22 }, (_, i) => ({
  l: (i * 37) % 100,
  s: 0.8 + ((i * 7) % 5) * 0.4,
  u: 7 + ((i * 3) % 6),
  d: -((i * 1.3) % 9),
}));
// เหรียญทอง 3 มิติ ร่วงลงมาเรื่อย ๆ (l = % แนวนอน, s = cqmin, fall = วินาทีต่อรอบ, spin = วินาทีต่อรอบหมุน, d = หน่วง, sw = แกว่งซ้ายขวา cqmin)
const FALLING = [
  { l: 6, s: 9, fall: 9, spin: 2.6, d: -1, sw: 3 },
  { l: 20, s: 11, fall: 11, spin: 3.2, d: -6, sw: -4 },
  { l: 36, s: 8, fall: 10, spin: 2.2, d: -3.5, sw: 3 },
  { l: 58, s: 10, fall: 12, spin: 3, d: -8, sw: -3 },
  { l: 72, s: 12, fall: 9.5, spin: 2.8, d: -2, sw: 4 },
  { l: 86, s: 9, fall: 11, spin: 2.4, d: -5, sw: -3 },
  { l: 94, s: 8, fall: 13, spin: 3.4, d: -10, sw: 2 },
];
const RIM_SEGMENTS = 28; // ขอบเหรียญ = แผ่นเล็ก ๆ เรียงเป็นวง (ทรงกระบอกต่อเนื่อง ไม่เห็นเป็นแผ่นซ้อน)

// เงาต่อเนื่องให้ตัวเลขหนาเป็นแท่ง 3 มิติ (บาง ๆ)
const EXTRUDE = [
  ...Array.from({ length: 6 }, (_, i) => `${((i + 1) * 0.16).toFixed(2)}cqmin ${((i + 1) * 0.24).toFixed(2)}cqmin 0 ${i < 4 ? "#b8720a" : "#8a5200"}`),
  "0 2cqmin 2cqmin rgba(0,0,0,0.4)",
].join(",");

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

function Star({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" className={className} style={style} aria-hidden>
      <path
        d="M12 1.8l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.6l-6.3 3.6 1.5-7.1L1.8 9.2 9 8.4z"
        fill="#ffd54a"
        stroke="#fff3b0"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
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

// เหรียญทอง 3 มิติ: หน้า-หลัง + ขอบเป็นทรงกระบอกต่อเนื่อง หมุนรอบแกนตั้ง
function Coin3D({ c }: { c: (typeof FALLING)[number] }) {
  const R = c.s / 2; // รัศมี (cqmin)
  const T = c.s * 0.15; // ความหนาเหรียญ (cqmin)
  const chord = 2 * R * Math.sin(Math.PI / RIM_SEGMENTS) * 1.12; // ความกว้างแผ่นขอบ (เกยกันนิดหน่อยกันรอยรั่ว)
  return (
    <div
      aria-hidden
      className="pd-coin-fall"
      style={
        {
          left: `${c.l}%`,
          width: `${c.s}cqmin`,
          height: `${c.s}cqmin`,
          animationDuration: `${c.fall}s`,
          animationDelay: `${c.d}s`,
          "--sw": `${c.sw}cqmin`,
        } as CSSProperties
      }
    >
      <div className="pd-coin-spin" style={{ animationDuration: `${c.spin}s` }}>
        {/* ขอบเหรียญ */}
        {Array.from({ length: RIM_SEGMENTS }).map((_, i) => {
          const deg = (i / RIM_SEGMENTS) * 360;
          const light = 36 + 24 * (0.5 + 0.5 * Math.cos((deg * Math.PI) / 180 - 0.8)); // ไล่เฉดตามมุม ให้ดูโค้งมน
          return (
            <span
              key={i}
              className="pd-coin-rim"
              style={{
                width: `${T}cqmin`,
                height: `${chord}cqmin`,
                marginLeft: `${-T / 2}cqmin`,
                marginTop: `${-chord / 2}cqmin`,
                transform: `rotateZ(${deg}deg) translateX(${R}cqmin) rotateY(90deg)`,
                background: `hsl(41, 92%, ${light.toFixed(1)}%)`,
              }}
            />
          );
        })}
        {/* หน้าเหรียญ */}
        <span className="pd-coin-face" style={{ transform: `translateZ(${T / 2}cqmin)`, fontSize: `${c.s * 0.6}cqmin` }}>
          ฿
        </span>
        <span className="pd-coin-face" style={{ transform: `rotateY(180deg) translateZ(${T / 2}cqmin)`, fontSize: `${c.s * 0.6}cqmin` }}>
          ฿
        </span>
      </div>
    </div>
  );
}

export default function MoneyPage() {
  const [gate, setGate] = useState<Gate>("loading");
  const [note, setNote] = useState("");
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [amount, setAmount] = useState<number | null>(null);
  const fetching = useRef(false);

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const res = await fetch("/api/admin/summary", { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.status === 401 || res.status === 403) {
        setGate("locked");
        return;
      }
      if (!res.ok) {
        setNote("โหลดข้อมูลไม่ได้ กำลังลองใหม่...");
        return;
      }
      const data = (await res.json()) as { total?: { amount?: number } };
      setAmount(Number(data.total?.amount) || 0);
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

  // กด F สลับเต็มหน้าจอ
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

  const shown = useCountUp(amount ?? 0);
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

  if (gate !== "ok" || amount === null) {
    return (
      <div className={shell}>
        <main className="mx-auto max-w-md px-5 py-16 text-center">
          <h1 className="text-2xl font-bold">ยอดเงินรวม</h1>
          <p className="mt-3 text-sm text-white/60">{note || "กำลังโหลด..."}</p>
        </main>
      </div>
    );
  }

  const text = baht(shown);
  // ขนาดตัวเลขพอดีทั้งความกว้างและความสูงจอ (เลขยิ่งยาว ยิ่งเล็กลงอัตโนมัติ)
  const fs = `min(${(138 / (text.length + 1)).toFixed(2)}cqw, 32cqh)`;

  return (
    <div className={`${shell} flex h-screen items-center justify-center overflow-hidden`}>
      <style>{`
        @keyframes pdSpin { to { transform: rotate(360deg); } }
        @keyframes pdTwinkle {
          0% { opacity: 0.15; transform: scale(0.55) rotate(0deg); }
          100% { opacity: 1; transform: scale(1.15) rotate(25deg); }
        }
        @keyframes pdBob {
          0% { transform: translateY(0) rotate(var(--r)); }
          100% { transform: translateY(-2cqmin) rotate(calc(var(--r) + 8deg)); }
        }
        @keyframes pdRise {
          0% { transform: translateY(0) translateX(0); opacity: 0; }
          10% { opacity: 0.9; }
          100% { transform: translateY(-120cqh) translateX(4cqmin); opacity: 0; }
        }
        @keyframes pdBulb {
          0%, 100% { background: #fff6c0; box-shadow: 0 0 1.8cqmin 0.6cqmin rgba(255, 226, 110, 0.95); }
          50% { background: #9a6200; box-shadow: none; }
        }
        @keyframes pdTextShine {
          0% { background-position: 160% 0, 0 0; }
          55%, 100% { background-position: -60% 0, 0 0; }
        }
        @keyframes pdPop {
          0% { transform: scale(1.04); }
          100% { transform: scale(1); }
        }
        @keyframes pdGlow {
          0% { filter: drop-shadow(0 0 1.6cqmin rgba(255, 200, 60, 0.4)); }
          100% { filter: drop-shadow(0 0 3cqmin rgba(255, 210, 80, 0.65)); }
        }
        @keyframes pdCoinFall {
          0% { transform: translate(0, -26cqmin); opacity: 0; }
          6% { opacity: 1; }
          50% { transform: translate(var(--sw), 62cqh); }
          94% { opacity: 1; }
          100% { transform: translate(0, 126cqh); opacity: 0; }
        }
        @keyframes pdCoinSpin {
          from { transform: rotateX(16deg) rotateY(0deg); }
          to { transform: rotateX(16deg) rotateY(360deg); }
        }

        .pd-nocursor,
        .pd-nocursor * { cursor: none !important; }

        .pd-stage {
          background:
            radial-gradient(ellipse at 50% 40%, rgba(255, 190, 70, 0.85) 0%, rgba(255, 110, 30, 0) 48%),
            radial-gradient(ellipse at 50% 45%, #ee5a1c 0%, #c81a18 36%, #8e0a12 68%, #5a040c 100%);
        }
        .pd-rays {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 260cqmax;
          height: 260cqmax;
          margin: -130cqmax 0 0 -130cqmax;
          pointer-events: none;
          background: repeating-conic-gradient(from 0deg, rgba(255, 170, 60, 0.24) 0deg 7deg, transparent 7deg 15deg);
          -webkit-mask-image: radial-gradient(circle, #000 0, transparent 50%);
          mask-image: radial-gradient(circle, #000 0, transparent 50%);
          animation: pdSpin 90s linear infinite;
        }
        .pd-vignette {
          position: absolute;
          inset: 0;
          z-index: 3;
          pointer-events: none;
          background: radial-gradient(ellipse at 50% 50%, transparent 58%, rgba(40, 0, 0, 0.5) 100%);
        }
        .pd-ember {
          position: absolute;
          bottom: -2cqmin;
          z-index: 4;
          border-radius: 50%;
          pointer-events: none;
          background: #ffd54a;
          box-shadow: 0 0 1.5cqmin 0.4cqmin rgba(255, 200, 60, 0.9);
          opacity: 0;
          animation: pdRise linear infinite;
        }
        .pd-star { position: absolute; z-index: 6; pointer-events: none; filter: drop-shadow(0 0 1.2cqmin rgba(255, 200, 60, 0.8)); animation: pdBob 3s ease-in-out infinite alternate; }
        .pd-spark { position: absolute; z-index: 6; pointer-events: none; filter: drop-shadow(0 0 1cqmin #fff3b0); animation: pdTwinkle 1.6s ease-in-out infinite alternate; }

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
        .pd-glow {
          filter: drop-shadow(0 0 2.2cqmin rgba(255, 205, 70, 0.5));
          animation: pdGlow 2.4s ease-in-out infinite alternate;
        }
        .pd-sign {
          background: linear-gradient(180deg, #e8252b 0%, #b80f1c 55%, #8d0712 100%);
          border: 0.9cqmin solid #ffbe3a;
          border-radius: 9cqmin;
          box-shadow: 0 1cqmin 0 #8a0a10, 0 0 5cqmin rgba(255, 190, 60, 0.8), inset 0 0 0 0.5cqmin #ff6a2a;
        }
        .pd-bulb { position: absolute; width: 1.6cqmin; height: 1.6cqmin; border-radius: 50%; transform: translate(-50%, -50%); animation: pdBulb 1.2s ease-in-out infinite; }
        .pd-board {
          background: radial-gradient(ellipse at 50% 40%, #6e0c16 0%, #43050d 75%, #2e0308 100%);
          border: 1cqmin solid #ffc23a;
          border-radius: 7cqmin;
          box-shadow: 0 0 0 0.7cqmin #c9151d, 0 0 6cqmin rgba(255, 190, 60, 0.85), inset 0 0 5cqmin rgba(0, 0, 0, 0.55);
        }
        .pd-pop { animation: pdPop 0.4s ease-out both; }

        /* เหรียญทอง 3 มิติ: ขอบเป็นแผ่นเล็กเรียงเป็นวง (ทรงกระบอก) ไม่ใช้ชั้นซ้อน ไม่ใส่ filter */
        .pd-coin-fall {
          position: absolute;
          top: 0;
          z-index: 30;
          pointer-events: none;
          perspective: 90cqmin;
          opacity: 0;
          animation: pdCoinFall linear infinite;
        }
        .pd-coin-spin {
          position: relative;
          width: 100%;
          height: 100%;
          transform-style: preserve-3d;
          animation: pdCoinSpin linear infinite;
        }
        .pd-coin-rim {
          position: absolute;
          left: 50%;
          top: 50%;
        }
        .pd-coin-face {
          position: absolute;
          inset: 0;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          backface-visibility: hidden;
          font-weight: 800;
          line-height: 1;
          color: #a86f00;
          background: radial-gradient(circle at 34% 30%, #fff6b8 0%, #ffd54a 45%, #e8aa14 100%);
          border: 0.45cqmin solid #c98a00;
        }
        @media (prefers-reduced-motion: reduce) {
          .pd-rays, .pd-ember, .pd-star, .pd-spark, .pd-gold-text, .pd-glow, .pd-bulb, .pd-pop { animation: none; }
          .pd-gold-text { -webkit-text-fill-color: #ffe27a; color: #ffe27a; }
          .pd-coin-fall { display: none; }
        }
      `}</style>

      <div className="pd-stage relative h-screen w-screen overflow-hidden" style={{ containerType: "size" }}>
        <h1 className="sr-only">ยอดเงินรวม</h1>

        <div aria-hidden className="pd-rays" />
        <div aria-hidden className="pd-vignette" />

        {EMBERS.map((e, i) => (
          <span
            key={`e${i}`}
            aria-hidden
            className="pd-ember"
            style={{ left: `${e.l}%`, width: `${e.s}cqmin`, height: `${e.s}cqmin`, animationDuration: `${e.u}s`, animationDelay: `${e.d}s` }}
          />
        ))}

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

        {/* เหรียญทอง 3 มิติ ร่วงลงมา */}
        {FALLING.map((c, i) => (
          <Coin3D key={`f${i}`} c={c} />
        ))}

        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center" style={{ gap: "5cqmin", padding: "3cqmin 5cqw" }}>
          <div className="flex flex-col items-center">
            {/* โลโก้ไม่มีกรอบ ชิดกับป้าย */}
            <div aria-hidden className="pointer-events-none relative z-10" style={{ marginBottom: "-3cqmin" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={LOGO_SRC}
                alt=""
                draggable={false}
                className="block w-auto object-contain"
                style={{ height: "26cqmin", maxWidth: "84cqmin", filter: "drop-shadow(0 0.8cqmin 1.2cqmin rgba(40, 0, 0, 0.5))" }}
              />
            </div>

            {/* ป้ายไฟหัวข้อ */}
            <div className="pd-sign relative flex items-center justify-center" style={{ width: "min(78cqw, 150cqmin)", height: "17cqmin" }}>
              {BULBS.map((b, i) => (
                <span key={i} aria-hidden className="pd-bulb" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${(i % 2) * 0.6}s` }} />
              ))}
              <Crown className="pd-star absolute" style={{ left: "5%", top: "-9cqmin", width: "13cqmin", height: "10cqmin", "--r": "-14deg" } as CSSProperties} />
              <span className="whitespace-nowrap font-extrabold text-[#ffe27a]" style={{ fontSize: "8.6cqmin", lineHeight: 1.1, textShadow: "0 0.5cqmin 0 #7a0610, 0 1cqmin 0 #5a040c, 0 2cqmin 1.5cqmin rgba(0,0,0,0.45)" }}>
                ยอดซื้อตั๋วรวม
              </span>
            </div>
          </div>

          {/* ยอดเงินใหญ่ */}
          <div
            className="pd-board flex w-full items-center justify-center"
            style={{ maxWidth: "96cqw", padding: "5cqmin 3cqw 6cqmin", minHeight: "34cqmin" }}
            role="status"
            aria-live="polite"
          >
            <p
              key={amount}
              className="pd-pop relative whitespace-nowrap font-extrabold leading-none"
              style={{ fontSize: fs, fontVariantNumeric: "tabular-nums" }}
            >
              <span className="pd-glow relative block">
                {/* ชั้นหลัง: เงาต่อเนื่องให้ตัวเลขหนาเป็นแท่ง 3 มิติ */}
                <span aria-hidden className="block" style={{ color: "#c27a00", textShadow: EXTRUDE }}>
                  ฿{text}
                </span>
                {/* ชั้นหน้า: ทองเงาวิบวับ */}
                <span className="pd-gold-text absolute inset-0 block">฿{text}</span>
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