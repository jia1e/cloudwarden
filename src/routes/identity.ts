import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  prelogin,
  register,
  registerVerificationEmailClicked,
  sendRegisterVerificationEmail,
  token,
} from "../handlers/identity";

export const identityRoutes = new Hono<AppEnv>();

identityRoutes.post("/accounts/prelogin", prelogin);
identityRoutes.post("/accounts/prelogin/password", prelogin);
identityRoutes.post("/connect/token", token);
identityRoutes.post("/accounts/register", register);
identityRoutes.post("/accounts/register/finish", register);
identityRoutes.post("/accounts/register/send-verification-email", sendRegisterVerificationEmail);
identityRoutes.post("/accounts/register/verification-email-clicked", registerVerificationEmailClicked);
