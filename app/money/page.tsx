"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Prompt } from "next/font/google";

const appFont = Prompt({ subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800"] });

const POLL_MS = 5000; // ดึงยอดสดทุกกี่ ms
const FETCH_TIMEOUT_MS = 10000;
const CURSOR_HIDE_MS = 5000; // ไม่ขยับเมาส์กี่ ms แล้วซ่อนเมาส์
const VIDEO_SRC = "/video/back.mp4";

type Gate = "loading" | "ok" | "locked";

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

        .pd-nocursor,
        .pd-nocursor * { cursor: none !important; }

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
        .pd-pop { animation: pdPop 0.4s ease-out both; }

        @media (prefers-reduced-motion: reduce) {
          .pd-gold-text, .pd-glow, .pd-pop { animation: none; }
          .pd-gold-text { -webkit-text-fill-color: #ffe27a; color: #ffe27a; }
        }
      `}</style>

      <div className="relative h-screen w-screen overflow-hidden bg-black" style={{ containerType: "size" }}>
        <h1 className="sr-only">ยอดเงินรวม</h1>

        <video
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover"
          src={VIDEO_SRC}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
        />

        <div className="absolute inset-0 z-10 flex items-center justify-center" style={{ padding: "56cqmin 5cqw 3cqmin" }} role="status" aria-live="polite">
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

        {note && (
          <p role="alert" className="absolute inset-x-0 bottom-0 z-40 text-center font-medium text-red-300" style={{ fontSize: "2.4cqmin", padding: "1cqmin" }}>
            {note}
          </p>
        )}
      </div>
    </div>
  );
}