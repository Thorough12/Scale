import type { ZodTypeAny, infer as Infer } from 'zod';
import { httpError } from '../lib/errors.js';

/** Parse and validate a request body; the first error message is returned to the user. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): Infer<S> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw httpError(400, r.error.issues[0]?.message ?? 'Check the form and try again.');
  return r.data;
}
export const idParam = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw httpError(404, 'Not found.');
  return n;
};
