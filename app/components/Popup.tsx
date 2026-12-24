"use client";

import { useEffect, useRef, useState } from "react";

// เปิด/ปิดการแสดง popup ทั้งหมด (false = ไม่แสดงเลย ถ้ามีแคมเปญใหม่ให้เปลี่ยนเป็น true)
const POPUP_ENABLED = true;

// รูปในการ์ด popup (ไฟล์ใน public/img/) กรอบการ์ดจะพอดีกับสัดส่วนรูปเอง
const POPUP_IMG = "/img/popup2.png";
const POPUP_ALT = "โปรโมทตั๋วเข้าซุ้ม 50 บาท ซื้อได้ไม่จำกัด เมื่อซื้อแพ็คตั๋วเข้าซุ้ม 100 บาทแล้ว";
// วิดีโอ popup ที่ 2 (ไฟล์ใน public/video/) แสดงหลังผู้ใช้ปิด popup รูป เล่นวนจนกว่าจะปิด
const POPUP_VIDEO = "/video/profile.mp4";
// เก็บ "วันที่" ที่ผู้ใช้กดไม่แสดงวันนี้ (พรุ่งนี้จะแสดงอีกครั้ง)
// ถ้าเปลี่ยนรูป/แคมเปญใหม่ ให้เปลี่ยนเลขเวอร์ชัน (v1 → v2) ทุกคนจะเห็น popup อีกครั้งทันที
const HIDE_KEY = "payday-popup-hide-v2";
// เก็บวันที่ที่ผู้ใช้กดไม่แสดงวันนี้ของ popup วิดีโอ (แยกจาก popup รูป)
const HIDE_VIDEO_KEY = "payday-popup-video-hide-v1";
const CLOSE_MS = 320; // ระยะเวลาเอฟเฟคตอนปิด (ต้องตรงกับ animation ใน <style> ด้านล่าง)

type Stage = "none" | "image" | "video";

// วันที่วันนี้ตามเวลาไทย รูปแบบ YYYY-MM-DD (เปลี่ยนวันตอนเที่ยงคืนเวลาไทย)
const todayTH = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });

// วันนี้ผู้ใช้เคยติ๊ก "ไม่แสดงวันนี้" ของ key นี้แล้วหรือยัง
const isHiddenToday = (key: string) => {
  try {
    return localStorage.getItem(key) === todayTH();
  } catch {
    return false;
  }
};

export default function Popup({ onOpen }: { onOpen: () => void }) {
  const [stage, setStage] = useState<Stage>("none");
  const [closing, setClosing] = useState(false);
  const [dontShow, setDontShow] = useState(false);
  const closingRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  // แสดงตอนเข้าเว็บ ยกเว้นวันนี้ผู้ใช้เคยติ๊ก "ไม่แสดงวันนี้" แล้ว
  useEffect(() => {
    if (!POPUP_ENABLED) return;
    if (!isHiddenToday(HIDE_KEY)) setStage("image");
    else if (!isHiddenToday(HIDE_VIDEO_KEY)) setStage("video");
  }, []);

  // ปิดแบบนุ่มนวล: เล่นเอฟเฟคก่อน แล้วค่อยถอดออกจากหน้า (after = ทำต่อหลังปิดเสร็จ)
  // ปิด popup รูปโดยไม่มี after → ไปแสดง popup วิดีโอต่อ
  const close = (after?: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (dontShow) {
      try {
        localStorage.setItem(stage === "image" ? HIDE_KEY : HIDE_VIDEO_KEY, todayTH());
      } catch {
        /* ignore */
      }
    }
    setClosing(true);
    setTimeout(() => {
      setStage(stage === "image" && !after && !isHiddenToday(HIDE_VIDEO_KEY) ? "video" : "none");
      setDontShow(false);
      setClosing(false);
      closingRef.current = false;
      after?.();
    }, CLOSE_MS);
  };

  // กด Esc ปิด (คอมพิวเตอร์)
  useEffect(() => {
    if (stage === "none") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, dontShow]);

  // เริ่มเล่นวิดีโอ (เล่นเงียบเพื่อให้เบราว์เซอร์อนุญาต autoplay)
  useEffect(() => {
    if (stage !== "video") return;
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    v.play().catch(() => {
      /* ignore */
    });
  }, [stage]);

  if (stage === "none") return null;

  const goBuy = () => close(onOpen);

  return (
    <>
      <style>{`
        @keyframes pdPopBgIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes pdPopBgOut { from { opacity: 1; } to { opacity: 0; } }
        @keyframes pdPopCardIn {
          from { opacity: 0; transform: translateY(24px) scale(0.94); }
          to { opacity: 1; transform: none; }
        }
        @keyframes pdPopCardOut {
          from { opacity: 1; transform: none; }
          to { opacity: 0; transform: translateY(18px) scale(0.94); }
        }
        .pd-popup-bg-in { animation: pdPopBgIn 0.3s ease-out both; }
        .pd-popup-bg-out { animation: pdPopBgOut ${CLOSE_MS}ms ease-in forwards; }
        .pd-popup-card-in { animation: pdPopCardIn 0.4s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .pd-popup-card-out { animation: pdPopCardOut ${CLOSE_MS}ms cubic-bezier(0.4, 0, 1, 1) forwards; }
        @media (prefers-reduced-motion: reduce) {
          .pd-popup-bg-in, .pd-popup-card-in { animation: none; }
          .pd-popup-bg-out, .pd-popup-card-out { animation-duration: 1ms; }
        }
      `}</style>

      <div
        key={stage}
        role="dialog"
        aria-modal="true"
        aria-label="ประกาศ"
        onClick={() => close()}
        className={`${
          closing ? "pd-popup-bg-out" : "pd-popup-bg-in"
        } fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-5`}
      >
        <div
          className={`flex flex-col items-end gap-2 ${closing ? "pd-popup-card-out" : "pd-popup-card-in"}`}
          onClick={(e) => {
            // แตะที่ว่างข้างปุ่ม X = แตะพื้นหลัง (ปิด)
            if (e.target !== e.currentTarget) e.stopPropagation();
          }}
        >
          {/* ปุ่ม X นอกกรอบ เหนือมุมขวาบนของการ์ด ใช้ร่วมกันทั้ง popup รูปและวิดีโอ */}
          <button
            type="button"
            aria-label="ปิด"
            onClick={() => close()}
            className="flex flex-none h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30 backdrop-blur-sm transition hover:bg-white/30 active:scale-95"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              className="h-5 w-5"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>

          {stage === "image" ? (
            // การ์ด: กรอบพอดีกับรูป (ความกว้างคงที่ ความสูงตามสัดส่วนรูป) แตะที่การ์ด = ไปหน้าซื้อตั๋ว
            <div
              role="button"
              tabIndex={0}
              aria-label="ไปหน้าซื้อตั๋ว"
              onClick={goBuy}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  goBuy();
                }
              }}
              className="relative block w-[min(20rem,calc(100vw-2.5rem))] cursor-pointer overflow-hidden rounded-3xl shadow-[0_12px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/15 transition active:scale-[0.98]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={POPUP_IMG}
                alt={POPUP_ALT}
                draggable={false}
                className="block h-auto max-h-[calc(100dvh-5.75rem)] w-full select-none bg-[#1f1f1f] object-contain"
              />

              {/* ช่อง "ไม่แสดงวันนี้" อยู่ในการ์ด กึ่งกลางด้านล่าง (แตะที่ช่องนี้ไม่ไปหน้าซื้อตั๋ว) */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pb-3 pt-10">
                <label
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto flex cursor-pointer select-none items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm"
                >
                  <input
                    type="checkbox"
                    checked={dontShow}
                    onChange={(e) => setDontShow(e.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-[#e50914]"
                  />
                  ไม่แสดงวันนี้
                </label>
              </div>
            </div>
          ) : (
            // การ์ดวิดีโอ: เล่นเงียบ วนซ้ำไม่จบจนกว่าผู้ใช้จะปิด (แตะที่วิดีโอไม่ทำอะไร)
            <div className="relative block w-[min(16rem,calc(100vw-3rem))] overflow-hidden rounded-3xl bg-black shadow-[0_12px_40px_rgba(0,0,0,0.6)] ring-1 ring-white/15">
              <video
                ref={videoRef}
                src={POPUP_VIDEO}
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                disablePictureInPicture
                className="block h-auto max-h-[calc(100dvh-6.25rem)] w-full select-none object-contain"
              />
              {/* ช่อง "ไม่แสดงวันนี้" กึ่งกลางด้านล่าง แบบเดียวกับ popup รูป */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pb-3 pt-10">
                <label
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto flex cursor-pointer select-none items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm"
                >
                  <input
                    type="checkbox"
                    checked={dontShow}
                    onChange={(e) => setDontShow(e.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-[#e50914]"
                  />
                  ไม่แสดงวันนี้
                </label>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}