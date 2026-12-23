"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowIcon,
  AuthHero,
  AuthShell,
  EMP_CODE_LENGTH,
  EMP_CODE_MIN,
  Field,
  digitsOnly,
  primaryBtn,
  validEmp,
} from "./auth-shared";
import type { AuthErrors } from "./auth-shared";
import { CompanySelect } from "./ForgotForm";

// username ถูกปิด 2 ตัวท้ายเป็น xx มาจากเซิร์ฟเวอร์แล้ว / avatar = data URL (null = ไม่มีรูป)
type Account = { name: string; username: string; avatar: string | null };

// ตรวจสอบ username ที่เคยตั้งไว้ตอนสมัคร (เปิดจากหน้าเข้าสู่ระบบ)
export default function CheckForm({ onBack }: { onBack: () => void }) {
  const [companyId, setCompanyId] = useState("");
  const [empCode, setEmpCode] = useState("");
  const [errors, setErrors] = useState<AuthErrors>({});
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);

  const edit =
    (key: keyof AuthErrors, set: (v: string) => void) => (v: string) => {
      set(v);
      setAccounts([]);
      setErrors((p) => ({ ...p, [key]: undefined, form: undefined }));
    };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const err: AuthErrors = {};
    if (!companyId) err.companyId = "เลือกบริษัทของคุณ";
    if (!validEmp(empCode))
      err.empCode = `รหัสพนักงานต้องเป็นตัวเลข ${EMP_CODE_MIN}-${EMP_CODE_LENGTH} หลัก`;
    if (Object.keys(err).length > 0) {
      setErrors(err);
      return;
    }

    setBusy(true);
    setErrors({});
    setAccounts([]);
    try {
      const res = await fetch("/api/auth/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: Number(companyId), empCode }),
        cache: "no-store",
      });
      const data = (await res.json().catch(() => ({}))) as {
        accounts?: Account[];
        error?: string;
        errors?: AuthErrors;
      };
      if (!res.ok || !data.accounts) {
        setErrors(data.errors ?? { form: data.error ?? "เกิดข้อผิดพลาด ลองใหม่อีกครั้ง" });
        return;
      }
      setAccounts(data.accounts);
    } catch {
      setErrors({ form: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell onBack={onBack}>
      <AuthHero
        eyebrow="PAYDAY IS PLAY DAY"
        title="ตรวจสอบ username"
        subtitle="เลือกบริษัทและกรอกรหัสพนักงาน เพื่อดู username ที่เคยตั้งไว้"
      />

      <form
        onSubmit={submit}
        noValidate
        className="mt-4 space-y-4 rounded-[2.25rem] border border-white/10 bg-[#1f1f1f] p-6 md:p-7"
      >
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <CompanySelect
            label="บริษัท"
            value={companyId}
            onChange={edit("companyId", setCompanyId)}
            error={errors.companyId}
          />
          <Field
            label="รหัสพนักงาน"
            value={empCode}
            onChange={edit("empCode", (v) =>
              setEmpCode(digitsOnly(v).slice(0, EMP_CODE_LENGTH))
            )}
            inputMode="numeric"
            autoComplete="off"
            maxLength={EMP_CODE_LENGTH}
            placeholder="เช่น 1234567"
            error={errors.empCode}
            mono
          />
        </fieldset>

        {errors.form && (
          <p role="alert" className="px-4 text-sm font-medium text-red-400">
            {errors.form}
          </p>
        )}

        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy ? "กำลังตรวจสอบ..." : "ตรวจสอบ"}
          {!busy && <ArrowIcon className="h-5 w-5" />}
        </button>
      </form>

      <div role="status">
        {accounts.map((a, i) => (
          <div
            key={i}
            className="mt-4 flex items-center gap-4 rounded-3xl border border-white/10 bg-[#1f1f1f] p-5"
          >
            {a.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={a.avatar}
                alt=""
                className="h-16 w-16 shrink-0 rounded-full bg-[#2a2a2a] object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#e50914] text-2xl font-bold"
              >
                {a.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0">
              <p className="break-words text-base font-bold">{a.name}</p>
              <p className="mt-1 break-all text-sm text-white/70">
                Username: <span className="font-semibold text-white">
                  {a.username.slice(0, -2)}
                  <span className="text-red-500">{a.username.slice(-2)}</span>
                </span>
              </p>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-5 pb-[max(2rem,env(safe-area-inset-bottom))] text-center text-sm text-white/70">
        <button
          type="button"
          onClick={onBack}
          className="font-semibold text-white underline-offset-2 hover:underline"
        >
          กลับไปเข้าสู่ระบบ
        </button>
      </p>
    </AuthShell>
  );
}
