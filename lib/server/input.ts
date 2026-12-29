import { AppError } from "./context";

export type Input = Record<string, unknown>;

const invalid = (message: string) => new AppError(400, "invalid_input", message);

// Characters nobody types: control codes, and marks that make text read backwards. The joiners Hindi needs stay.
const LINE_BREAKS = /\r\n?|[\u0085\u2028\u2029]/g;
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]+/g;

/**
 * Reads one text field. Names, codes and references stay on one line, so they cannot add lines to a receipt
 * or an email. Only boxes meant for longer notes keep their line breaks.
 */
export function text(input: Input, key: string, options: { max: number; min?: number; label: string; lines?: boolean }) {
  const value = input[key] ?? "";
  if (typeof value !== "string") throw invalid(`${options.label} is not valid.`);
  const oneBreak = value.replace(LINE_BREAKS, "\n").replace(INVISIBLE, " ");
  const trimmed = (options.lines ? oneBreak : oneBreak.replace(/\n+/g, " ")).trim();
  if (trimmed.length < (options.min ?? 0)) throw invalid(`${options.label} is required.`);
  if (trimmed.length > options.max) throw invalid(`${options.label} can have up to ${options.max} characters.`);
  return trimmed;
}

export function integer(input: Input, key: string, options: { min: number; max: number; label: string }) {
  const value = input[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < options.min || value > options.max)
    throw invalid(`${options.label} must be a whole number from ${options.min} to ${options.max}.`);
  return value;
}

export function oneOf<T extends string>(input: Input, key: string, allowed: readonly T[], label: string): T {
  const value = input[key];
  if (typeof value !== "string" || !allowed.includes(value as T)) throw invalid(`${label} is not valid.`);
  return value as T;
}

/** Reads rupees and returns whole paise. Rejects fractions of a paisa instead of rounding them. */
export function paise(value: unknown, options: { min: number; max: number; label: string }) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(`${options.label} is not valid.`);
  const amount = Math.round(value * 100);
  if (Math.abs(amount - value * 100) > 1e-6) throw invalid(`${options.label} can have two decimal places.`);
  if (amount < options.min * 100 || amount > options.max * 100)
    throw invalid(`${options.label} must be between ₹${options.min} and ₹${options.max}.`);
  return amount;
}

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
export function email(input: Input, key: string, required: boolean) {
  const value = text(input, key, { max: 254, min: required ? 1 : 0, label: "Email address" });
  if (value && !EMAIL.test(value)) throw invalid("Enter a valid email address.");
  return value;
}

export function phone(input: Input) {
  const value = text(input, "phone", { min: 1, max: 16, label: "Mobile number" });
  if (!/^[+]?[1-9][0-9]{9,14}$/.test(value)) throw invalid("Enter a valid mobile number.");
  return value;
}

export function day(input: Input, key: string) {
  const value = input[key];
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid("Choose a valid date.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    throw invalid("Choose a valid date.");
  return value;
}
