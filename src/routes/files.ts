import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  createAttachmentV2,
  deleteAttachment,
  downloadAttachment,
  getAttachment,
  uploadAttachmentLegacy,
  uploadAttachmentV2,
} from "../handlers/attachments";
import {
  accessSend,
  accessSendFile,
  createFileSend,
  createTextSend,
  deleteSend,
  downloadSendFile,
  getSend,
  listSends,
  removeSendPassword,
  updateSend,
  uploadSendFile,
} from "../handlers/sends";
import { authMiddleware } from "../middleware/auth";

/**
 * P3 文件与 Sends 路由（由 api.ts 挂载在 `/api` 下）。
 *
 * 路径、方法与 Vaultwarden 一致；受保护端点显式挂 authMiddleware，
 * 匿名访问端点（/sends/access*、/sends/:id/:fileId）自行校验短期 token/密码。
 */
export const fileRoutes = new Hono<AppEnv>();

/** Vaultwarden 的附件下载 URL 挂在根路径 `/attachments`，不是 `/api`。 */
export const attachmentRoutes = new Hono<AppEnv>();
attachmentRoutes.get("/:cipherId/:attachmentId", authMiddleware, downloadAttachment);

// ---- 附件 ----
// 静态段 /v2 与 /download 先于动态段注册。
fileRoutes.post("/ciphers/:id/attachment/v2", authMiddleware, createAttachmentV2);
fileRoutes.post("/ciphers/:id/attachment", authMiddleware, uploadAttachmentLegacy);
fileRoutes.post("/ciphers/:id/attachment/:attachmentId", authMiddleware, uploadAttachmentV2);
fileRoutes.get("/ciphers/:id/attachment/:attachmentId", authMiddleware, getAttachment);
fileRoutes.get("/ciphers/:id/attachment/:attachmentId/download", authMiddleware, downloadAttachment);
fileRoutes.delete("/ciphers/:id/attachment/:attachmentId", authMiddleware, deleteAttachment);
fileRoutes.post("/ciphers/:id/attachment/:attachmentId/delete", authMiddleware, deleteAttachment);

// ---- Sends ----
// 匿名端点必须先于 /sends/:id 注册，避免被动态段吞掉。
fileRoutes.post("/sends/access", accessSend);
fileRoutes.post("/sends/access/file/:fileId", accessSendFile);
fileRoutes.get("/sends/:id/:fileId", downloadSendFile);

fileRoutes.get("/sends", authMiddleware, listSends);
fileRoutes.post("/sends", authMiddleware, createTextSend);
fileRoutes.post("/sends/file/v2", authMiddleware, createFileSend);
fileRoutes.post("/sends/:id/file/:fileId", authMiddleware, uploadSendFile);
fileRoutes.get("/sends/:id", authMiddleware, getSend);
fileRoutes.put("/sends/:id", authMiddleware, updateSend);
fileRoutes.delete("/sends/:id", authMiddleware, deleteSend);
fileRoutes.put("/sends/:id/remove-password", authMiddleware, removeSendPassword);
