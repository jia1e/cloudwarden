import type { UserRecord } from "./types";

/** Hono 的绑定与变量类型。secrets 通过 wrangler secret 注入。 */
export interface AppEnv {
  Bindings: CloudflareBindings & {
    JWT_SECRET: string;
    PASSWORD_PEPPER: string;
  };
  Variables: {
    user: {
      userId: string;
      deviceId?: string;
      clientId?: string;
    };
    /** 鉴权中间件加载的完整用户记录，供需要密码哈希/安全戳的 handler 使用。 */
    userRecord: UserRecord;
  };
}
