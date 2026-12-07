import type { Context } from "hono";
import type { ZodType } from "zod";
import { ApiError } from "./errors";

/**
 * Parse and validate a JSON request body with Zod.
 *
 * Malformed JSON and schema failures both become 400 responses instead of
 * leaking parser/runtime errors as 500s.
 */
export async function parseJson<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw ApiError.badRequest("Invalid JSON body");
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw ApiError.badRequest(
      "Invalid request",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }))
    );
  }

  return parsed.data;
}
