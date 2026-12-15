import type { Services } from "./services";
import type { User } from "./modules/auth/service";
import type { AuthRateLimiter } from "./security";

export type Context = {
  services: Services;
  user: User | null;
  token?: string;
  resHeaders: Headers;
  secureCookie: boolean;
  requestId: string;
  ip: string;
  authLimiter: AuthRateLimiter;
};
