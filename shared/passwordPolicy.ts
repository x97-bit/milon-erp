// SEC-05: one minimum length for every path that SETS a password (create, change, reset).
// Login deliberately does not use it: existing accounts with older, shorter passwords must still be able
// to sign in and then change them.
import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const PASSWORD_TOO_SHORT_AR = `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`;
export const PASSWORD_TOO_SHORT_EN = `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;

export function isAcceptablePassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= MIN_PASSWORD_LENGTH && value.length <= MAX_PASSWORD_LENGTH;
}

export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_AR)
  .max(MAX_PASSWORD_LENGTH, "كلمة المرور طويلة جداً");

// New store owners follow the registration form; do not change login or reset policy.
export const newOwnerPasswordSchema = newPasswordSchema.refine(
  value => /[A-Za-z\u0600-\u06FF]/.test(value) && /\d/.test(value),
  "كلمة المرور يجب أن تحتوي على حرف ورقم",
);
