import type { Context } from "hono";
import type { AppEnv } from "../env";
import type { TokenRequest, UserRecord } from "../types";

/**
 * 2FA 检查结果。M1 的占位实现始终返回 ok；M3 实现真实逻辑，
 * 但保持本签名不变，避免修改 M1 的 token handler。
 */
export type TwoFactorCheckResult =
  | { status: "ok" }
  | { status: "challenge"; challenge: TwoFactorChallenge }
  | { status: "invalid"; message: string };

export interface TwoFactorChallenge {
  providers: number[];
  providers2: Record<string, unknown>;
}

/**
 * 登录时检查 2FA。M3 将在此查询 twofactor 表并校验 TOTP。
 */
export async function checkTwoFactorForLogin(
  _c: Context<AppEnv>,
  _db: D1Database,
  _user: UserRecord,
  _request: TokenRequest
): Promise<TwoFactorCheckResult> {
  return { status: "ok" };
}

/** profile / sync 里的 TwoFactorEnabled。M3 实现。 */
export async function isTwoFactorEnabled(_db: D1Database, _userId: string): Promise<boolean> {
  return false;
}
