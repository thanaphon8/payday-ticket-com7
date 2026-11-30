import sharp from "sharp";
import jsQR from "jsqr";
import { crc16 } from "./billerQr";

// อ่าน QR บนสลีปโอนเงินของธนาคารไทย (มาตรฐาน Mini QR ของ ธปท.)
// ได้ข้อมูล: รหัสธนาคารผู้โอน + transRef (เลขอ้างอิงรายการ ซ้ำกันไม่ได้)
// หมายเหตุ: QR นี้ไม่มียอดเงิน ยอดต้องให้ admin เทียบกับรายการเข้าบัญชี

export type SlipInfo = { sendingBank: string; transRef: string };

function parseTlv(s: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < s.length) {
    if (i + 4 > s.length) return null;
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    if (!Number.isInteger(len) || i + 4 + len > s.length) return null;
    out[id] = s.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

export function parseSlipPayload(raw: string): SlipInfo | null {
  const payload = raw.trim();
  const m = /9104([0-9A-Fa-f]{4})$/.exec(payload);
  if (!m) return null;
  if (crc16(payload.slice(0, -4)) !== m[1].toUpperCase()) return null; // CRC ไม่ตรง = QR เสีย/ถูกแก้

  const top = parseTlv(payload);
  const sub = top?.["00"] ? parseTlv(top["00"]) : null;
  const sendingBank = sub?.["01"] ?? "";
  const transRef = sub?.["02"] ?? "";
  if (!/^\d{3}$/.test(sendingBank) || !/^[A-Za-z0-9]{10,40}$/.test(transRef)) return null;
  return { sendingBank, transRef };
}

/* ---------- อ่าน QR จากรูป ----------
   รองรับทั้งสลีปแคปหน้าจอ และสลีปที่ถ่ายรูปหน้าจอมือถืออีกเครื่อง (QR เล็ก เอียง มีลายเส้นจากหน้าจอ)
   สลีปธีมการ์ตูน/ลวดลายก็ใช้วิธีเดียวกัน
   ขั้นตอน: ตัดเฉพาะบริเวณที่มักมี QR → ย่อ/ขยาย → เติมขอบขาว (quiet zone) → แปลงภาพหลายแบบ
   เร็วขึ้น: เตรียมภาพของแต่ละบริเวณครั้งเดียว แล้วลองแปลงหลายแบบจากภาพนั้น
   ทำเป็นรอบ: รอบแรกใช้วิธีเร็ว ๆ ครอบคลุมทุกบริเวณก่อน (ไม่ติดอยู่กับบริเวณแรก ๆ จนหมดเวลา)
   รอบถัดไปค่อยใช้วิธีหนักขึ้น เจอเมื่อไหร่หยุดทันที ถ้าไม่เจอเลยค่อยคืน null */

type Sharp = ReturnType<typeof sharp>;
type RawImg = { data: Buffer; width: number; height: number };

// ภาพ → สัญญาณ RGBA ให้ jsQR (รองรับ 1/2/3/4 ช่อง)
async function decodeImage(img: Sharp, invert: boolean): Promise<string | null> {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const n = width * height;
  let rgba: Uint8ClampedArray;
  if (channels === 4) {
    rgba = new Uint8ClampedArray(data);
  } else {
    rgba = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const o = i * channels;
      const r = data[o];
      const g = channels >= 3 ? data[o + 1] : r;
      const b = channels >= 3 ? data[o + 2] : r;
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
    }
  }
  const res = jsQR(rgba, width, height, { inversionAttempts: invert ? "attemptBoth" : "dontInvert" });
  return res?.data ?? null;
}

// วิธีแปลงภาพก่อนอ่าน (เรียงจากที่มักได้ผลก่อน)
// blur เบา ๆ ช่วยลบลายเส้น/moiré ตอนถ่ายรูปหน้าจอ
const PREPS: [string, (s: Sharp) => Sharp][] = [
  ["grey", (s) => s.greyscale().normalise()],
  ["blur", (s) => s.greyscale().blur(1.1).normalise()],
  ["color", (s) => s.ensureAlpha()],
  ["median", (s) => s.greyscale().median(3).normalise()],
  ["blurT", (s) => s.greyscale().blur(1).normalise().threshold(128)],
  ["sharp", (s) => s.greyscale().normalise().sharpen()],
  ["r", (s) => s.extractChannel(0).normalise()],
  ["g", (s) => s.extractChannel(1).normalise()],
  ["b", (s) => s.extractChannel(2).normalise()],
  ["t110", (s) => s.greyscale().normalise().threshold(110)],
  ["t150", (s) => s.greyscale().normalise().threshold(150)],
  ["t190", (s) => s.greyscale().normalise().threshold(190)],
];

// รอบการลอง: รอบเร็ว (3 วิธีแรก) → รอบหนัก (ที่เหลือ) → รอบสุดท้ายลองกลับสี (QR ขาวบนพื้นเข้ม)
const PASSES: { preps: [string, (s: Sharp) => Sharp][]; invert: boolean }[] = [
  { preps: PREPS.slice(0, 3), invert: false },
  { preps: PREPS.slice(3), invert: false },
  { preps: PREPS.slice(0, 3), invert: true },
];

// บริเวณที่ตัดมาลองอ่าน: [ซ้าย, บน, กว้าง, สูง] เป็นสัดส่วนของรูป, และความกว้างที่จะย่อ/ขยายเป็น
// สลีปส่วนใหญ่ QR อยู่ล่างขวา/ล่างกลาง/กลางภาพ จึงลองบริเวณแคบ ๆ ก่อน แล้วค่อยขยายกว้างขึ้นจนถึงทั้งรูป
const REGIONS: { box: [number, number, number, number]; widths: number[] }[] = [
  { box: [0.5, 0.6, 0.5, 0.4], widths: [1000, 1600] },
  { box: [0.55, 0.68, 0.4, 0.26], widths: [800, 1200] },
  { box: [0.35, 0.55, 0.65, 0.45], widths: [1200, 800] },
  { box: [0, 0.55, 1, 0.45], widths: [1600, 1000] },
  { box: [0.2, 0.45, 0.6, 0.45], widths: [1200, 800] },
  { box: [0.15, 0.25, 0.7, 0.5], widths: [1200, 800] },
  { box: [0, 0.3, 1, 0.7], widths: [2000, 1200] },
  { box: [0, 0, 1, 1], widths: [1800, 1000] },
];

const READ_TIMEOUT_MS = 35000; // กันใช้เวลานานเกิน (ฟังก์ชันมีเวลา 60 วินาที และ OCR ทำงานคู่กัน)

// เตรียมภาพของบริเวณหนึ่ง: ตัด → ย่อ/ขยาย → เติมขอบขาว 4% (ให้ QR ที่ชิดขอบภาพที่ตัดมี quiet zone)
async function prepareRegion(
  base: RawImg,
  box: [number, number, number, number],
  outW: number,
): Promise<RawImg | null> {
  const [l, t, w, h] = box;
  const left = Math.floor(base.width * l);
  const top = Math.floor(base.height * t);
  const width = Math.min(base.width - left, Math.floor(base.width * w));
  const height = Math.min(base.height - top, Math.floor(base.height * h));
  if (width < 50 || height < 50) return null;
  const isFull = l === 0 && t === 0 && w === 1 && h === 1;

  let img = sharp(base.data, { raw: { width: base.width, height: base.height, channels: 3 } });
  if (!isFull) img = img.extract({ left, top, width, height });
  if (outW !== width) img = img.resize({ width: outW, kernel: outW > width ? "lanczos3" : "mitchell" });
  const pad = Math.round(outW * 0.04);
  img = img.extend({ top: pad, bottom: pad, left: pad, right: pad, background: "#ffffff" });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export async function readSlip(buf: Buffer): Promise<SlipInfo | null> {
  const deadline = Date.now() + READ_TIMEOUT_MS;

  // ภาพฐาน: หมุนตาม EXIF, พื้นโปร่งใสเป็นสีขาว, ไม่ขยายเกินขนาดจริง (กว้างสูงสุด 2600px)
  let base: RawImg;
  try {
    const { data, info } = await sharp(buf, { failOn: "none" })
      .rotate()
      .resize({ width: 2600, withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    base = { data, width: info.width, height: info.height };
  } catch {
    return null;
  }

  for (const pass of PASSES) {
    for (const { box, widths } of REGIONS) {
      for (const outW of widths) {
        if (Date.now() > deadline) return null;
        let prepared: RawImg | null = null;
        try {
          prepared = await prepareRegion(base, box, outW);
        } catch {
          prepared = null;
        }
        if (!prepared) continue;

        for (const [, prep] of pass.preps) {
          if (Date.now() > deadline) return null;
          try {
            const img = sharp(prepared.data, {
              raw: { width: prepared.width, height: prepared.height, channels: 3 },
            });
            const text = await decodeImage(prep(img), pass.invert);
            const info = text ? parseSlipPayload(text) : null;
            if (info) return info;
          } catch {
            /* ลองแบบถัดไป */
          }
        }
      }
    }
  }
  return null;
}

// ย่อรูปก่อนเก็บลง Drive (~100-300KB ต่อใบ)
export function compressSlip(buf: Buffer) {
  return sharp(buf, { failOn: "none" })
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
}

// รูปโปรไฟล์: ครอปจัตุรัสกลางภาพ 512×512 JPG (~30-80KB)
export function compressAvatar(buf: Buffer) {
  return sharp(buf, { failOn: "none" })
    .rotate()
    .resize(512, 512, { fit: "cover" })
    .jpeg({ quality: 85 })
    .toBuffer();
}