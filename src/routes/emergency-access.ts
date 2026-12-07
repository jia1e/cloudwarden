import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  acceptEmergencyAccess,
  approveEmergencyAccess,
  confirmEmergencyAccess,
  deleteEmergencyAccessHandler,
  getEmergencyAccess,
  getGrantedEmergencyAccess,
  getTrustedEmergencyAccess,
  initiateEmergencyAccess,
  inviteEmergencyAccess,
  passwordEmergencyAccess,
  policiesEmergencyAccess,
  reinviteEmergencyAccess,
  rejectEmergencyAccess,
  takeoverEmergencyAccess,
  updateEmergencyAccess,
  viewEmergencyAccess,
} from "../handlers/emergency-access";
import { authMiddleware } from "../middleware/auth";

/**
 * Emergency Access 路由（挂载在 `/api` 下）。
 *
 * 静态路径（trusted/granted/invite）先于 `/:id` 注册，避免被动态段捕获。
 * 所有端点都要求已登录；邮件仅用于邀请/恢复通知，不参与权限判定。
 */
export const emergencyAccessRoutes = new Hono<AppEnv>();

emergencyAccessRoutes.get("/emergency-access/trusted", authMiddleware, getTrustedEmergencyAccess);
emergencyAccessRoutes.get("/emergency-access/granted", authMiddleware, getGrantedEmergencyAccess);
emergencyAccessRoutes.post("/emergency-access/invite", authMiddleware, inviteEmergencyAccess);

emergencyAccessRoutes.get("/emergency-access/:id", authMiddleware, getEmergencyAccess);
emergencyAccessRoutes.put("/emergency-access/:id", authMiddleware, updateEmergencyAccess);
emergencyAccessRoutes.post("/emergency-access/:id", authMiddleware, updateEmergencyAccess);
emergencyAccessRoutes.delete("/emergency-access/:id", authMiddleware, deleteEmergencyAccessHandler);
emergencyAccessRoutes.post(
  "/emergency-access/:id/delete",
  authMiddleware,
  deleteEmergencyAccessHandler
);

emergencyAccessRoutes.post(
  "/emergency-access/:id/reinvite",
  authMiddleware,
  reinviteEmergencyAccess
);
emergencyAccessRoutes.post("/emergency-access/:id/accept", authMiddleware, acceptEmergencyAccess);
emergencyAccessRoutes.post(
  "/emergency-access/:id/confirm",
  authMiddleware,
  confirmEmergencyAccess
);
emergencyAccessRoutes.post(
  "/emergency-access/:id/initiate",
  authMiddleware,
  initiateEmergencyAccess
);
emergencyAccessRoutes.post("/emergency-access/:id/approve", authMiddleware, approveEmergencyAccess);
emergencyAccessRoutes.post("/emergency-access/:id/reject", authMiddleware, rejectEmergencyAccess);
emergencyAccessRoutes.post("/emergency-access/:id/view", authMiddleware, viewEmergencyAccess);
emergencyAccessRoutes.post(
  "/emergency-access/:id/takeover",
  authMiddleware,
  takeoverEmergencyAccess
);
emergencyAccessRoutes.post(
  "/emergency-access/:id/password",
  authMiddleware,
  passwordEmergencyAccess
);
emergencyAccessRoutes.get(
  "/emergency-access/:id/policies",
  authMiddleware,
  policiesEmergencyAccess
);
