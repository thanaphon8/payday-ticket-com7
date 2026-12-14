"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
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
type OrientationLike = { type: string; lock?: (o: string) => Promise<void>; unlock?: () => void };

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

function tone(ok: boolean) {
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
  try {
    navigator.vibrate?.(ok ? 80 : [200, 100, 200]);
  } catch {
    /* ไม่รองรับการสั่น ข้ามได้ */
  }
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
  const [rotLocked, setRotLocked] = useState(false); // ล็อกไม่ให้หน้าจอหมุน
  const [menuOpen, setMenuOpen] = useState(false); // เมนู 3 ขีด (ล็อกหมุนจอ / ออกจากระบบ)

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

  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const busyRef = useRef(false);
  const resultRef = useRef<ScanResult | null>(null);
  const cashOpenRef = useRef(false);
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
  filterRef.current = histFilter;

  // เช็กว่าล็อกอินซุ้มอยู่แล้วหรือยัง (cookie 12 ชั่วโมง)
  useEffect(() => {
    fetch("/api/ticket/login", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { unlocked?: boolean; booth?: BoothInfo | null }) => {
        setBooth(d.booth ?? null);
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
      if (!code || busyRef.current || resultRef.current || cashOpenRef.current) return;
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
        tone(r.result === "ok");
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
    if (busyRef.current || resultRef.current) return;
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
      setCashMsg(`บันทึกเงินสด ${baht(amount)} แล้ว`);
      if (cashTimer.current) clearTimeout(cashTimer.current);
      cashTimer.current = setTimeout(() => setCashMsg(""), 4000);
      resumeCam();
    } catch {
      setCashErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง");
    } finally {
      setCashBusy(false);
    }
  }

  // ล็อก/ปลดล็อกการหมุนหน้าจอ (ต้องเข้าโหมดเต็มจอก่อน เบราว์เซอร์ส่วนใหญ่ถึงจะยอมให้ล็อก; iPhone ไม่รองรับ)
  async function toggleRotLock() {
    const so = (typeof screen !== "undefined" ? screen.orientation : undefined) as unknown as OrientationLike | undefined;
    if (rotLocked) {
      try {
        so?.unlock?.();
      } catch {
        /* ข้ามได้ */
      }
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setRotLocked(false);
      return;
    }
    if (!so?.lock) {
      setNote("เครื่องนี้ไม่รองรับการล็อกหมุนจอ");
      return;
    }
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      await so.lock(so.type); // ล็อกตามแนวที่ถืออยู่ตอนนี้ (แนวตั้ง/แนวนอน)
      setNote("");
      setRotLocked(true);
    } catch {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setNote("เครื่องนี้ไม่รองรับการล็อกหมุนจอ");
    }
  }

  // ออกจากโหมดเต็มจอเอง (เช่น กดย้อนกลับ) = การล็อกหลุดแล้ว ให้ปุ่มกลับเป็นสถานะปลดล็อก
  useEffect(() => {
    if (!rotLocked) return;
    const onFs = () => {
      if (!document.fullscreenElement) {
        try {
          (screen.orientation as unknown as OrientationLike | undefined)?.unlock?.();
        } catch {
          /* ข้ามได้ */
        }
        setRotLocked(false);
      }
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, [rotLocked]);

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
    let controls: { stop: () => void } | null = null;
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

        if (detector) {
          const d = detector;
          video.srcObject = stream;
          await video.play().catch(() => {});
          const loop = async () => {
            if (cancelled) return;
            if (!document.hidden && video.readyState >= 2) {
              try {
                const found = await d.detect(video);
                if (!cancelled && found[0]) onCamRead(found[0].rawValue);
              } catch {
                /* เฟรมนี้อ่านไม่ได้ ข้ามไปเฟรมถัดไป */
              }
            }
            if (!cancelled) timer = setTimeout(loop, SCAN_INTERVAL_MS);
          };
          loop();
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
            import("@zxing/browser"),
            import("@zxing/library"),
          ]);
          const hints = new Map<import("@zxing/library").DecodeHintType, unknown>();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 80 });
          if (cancelled) return;
          const c = await reader.decodeFromStream(stream, video, (res) => {
            if (res) onCamRead(res.getText());
          });
          if (cancelled) c.stop();
          else controls = c;
        }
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
      controls?.stop();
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
        setOkCount(0);
        setOkAmount(0);
        setCashCount(0);
        setCashAmount(0);
        setCashMsg("");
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
    setCamOn(true);
    setMenuOpen(false);
    if (rotLocked) {
      try {
        (screen.orientation as unknown as OrientationLike | undefined)?.unlock?.();
      } catch {
        /* ข้ามได้ */
      }
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setRotLocked(false);
    }
    setBooth(null);
    setUser("");
    setGate("locked");
  }

  const shell = `min-h-screen bg-[#141414] text-white [color-scheme:dark] ${appFont.className}`;
  // ช่องกรอกต้องใช้ตัวอักษรอย่างน้อย 16px (text-base) ไม่งั้น iOS Safari จะซูมหน้าจอตอนแตะช่อง
  const inputCls =
    "min-h-12 w-full rounded-xl border border-white/15 bg-[#2a2a2a] px-4 py-3 text-base text-white outline-none focus:border-white/60 focus:ring-2 focus:ring-white/20";

  if (gate !== "ok") {
    return (
      <div className={shell}>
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
    );
  }

  const meta = result ? META[result.result] : null;
  const isPaperBooth = booth?.kind === "paper";
  const resultSub = result
    ? (result.msg ?? (result.result === "ok" && isPaperBooth ? "ให้ตั๋วกระดาษได้" : META[result.result].sub))
    : "";

  return (
    <div className={shell}>
      <main className="mx-auto w-full max-w-md px-4 pb-10 pt-5 md:max-w-2xl">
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
                    onClick={toggleRotLock}
                    aria-pressed={rotLocked}
                    className={`min-h-11 rounded-full px-4 py-2.5 text-sm font-bold ${
                      rotLocked ? "bg-white text-black" : "border border-white/40 text-white"
                    }`}
                  >
                    {rotLocked ? "ปลดล็อกหมุนจอ" : "ล็อกหมุนจอ"}
                  </button>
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

        <div className="relative mt-4 aspect-[4/3] w-full overflow-hidden rounded-3xl border border-white/10 bg-black">
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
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

        <p className="mt-3 text-xs text-white/50">{camOn ? "เล็งบาร์โค้ดในตั๋วให้อยู่ในกรอบ" : "กล้องปิดอยู่"}</p>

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
            className="mt-4 min-h-14 w-full rounded-2xl bg-green-600 px-5 py-3 text-base font-bold text-white disabled:opacity-50"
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

        <section aria-label="ประวัติ" className="mt-6">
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
      </main>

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
          {result.result === "ok" && (
            <div
              aria-hidden="true"
              className="mb-6 flex h-28 w-28 items-center justify-center rounded-full bg-white text-7xl font-extrabold leading-none text-green-600 shadow-lg md:h-32 md:w-32 md:text-8xl"
            >
              ✓
            </div>
          )}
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
          {result.result === "ok" && (
            <button
              type="button"
              onClick={() => undo(result.code)}
              disabled={undoBusy}
              className="mt-3 min-h-12 w-full max-w-xs rounded-full border-2 border-white px-8 py-2.5 text-base font-bold text-white disabled:opacity-60"
            >
              {undoBusy ? "กำลังคืนตั๋ว..." : "คืนตั๋ว"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}