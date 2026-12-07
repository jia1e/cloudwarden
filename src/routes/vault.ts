import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  archiveCipher,
  archiveCiphers,
  createCipher,
  deleteCipher,
  deleteCiphers,
  getCipher,
  importCiphers,
  listCiphers,
  moveCiphers,
  purgeCiphers,
  restoreCiphers,
  restoreCipher,
  unarchiveCipher,
  unarchiveCiphers,
  softDeleteCipher,
  updateCipher,
} from "../handlers/ciphers";
import {
  createFolder,
  deleteFolder,
  getFolder,
  listFolders,
  updateFolder,
} from "../handlers/folders";
import { getDomains, getSync, updateDomains } from "../handlers/vault";
import { authMiddleware } from "../middleware/auth";

/**
 * M2 Vault 路由（由 api.ts 挂载在 `/api` 下）。
 *
 * 每条受保护路由显式挂 authMiddleware；静态路径（/ciphers/create、/move、
 * /delete）先于 `/ciphers/:id` 注册，避免被动态段捕获。
 */
export const vaultRoutes = new Hono<AppEnv>();

// sync 与等价域名
vaultRoutes.get("/sync", authMiddleware, getSync);
vaultRoutes.get("/settings/domains", authMiddleware, getDomains);
vaultRoutes.post("/settings/domains", authMiddleware, updateDomains);
vaultRoutes.put("/settings/domains", authMiddleware, updateDomains);

// folders
vaultRoutes.get("/folders", authMiddleware, listFolders);
vaultRoutes.post("/folders", authMiddleware, createFolder);
vaultRoutes.get("/folders/:id", authMiddleware, getFolder);
vaultRoutes.put("/folders/:id", authMiddleware, updateFolder);
vaultRoutes.post("/folders/:id", authMiddleware, updateFolder);
vaultRoutes.delete("/folders/:id", authMiddleware, deleteFolder);
vaultRoutes.post("/folders/:id/delete", authMiddleware, deleteFolder);
vaultRoutes.put("/folders/:id/delete", authMiddleware, deleteFolder);

// ciphers：静态路径必须先注册，再注册 /ciphers/:id
vaultRoutes.get("/ciphers", authMiddleware, listCiphers);
vaultRoutes.post("/ciphers", authMiddleware, createCipher);
vaultRoutes.post("/ciphers/create", authMiddleware, createCipher);
vaultRoutes.delete("/ciphers", authMiddleware, deleteCiphers);
vaultRoutes.post("/ciphers/delete", authMiddleware, deleteCiphers);
vaultRoutes.put("/ciphers/delete", authMiddleware, deleteCiphers);
vaultRoutes.post("/ciphers/move", authMiddleware, moveCiphers);
vaultRoutes.put("/ciphers/move", authMiddleware, moveCiphers);
vaultRoutes.post("/ciphers/import", authMiddleware, importCiphers);
vaultRoutes.post("/ciphers/purge", authMiddleware, purgeCiphers);
vaultRoutes.put("/ciphers/archive", authMiddleware, archiveCiphers);
vaultRoutes.put("/ciphers/unarchive", authMiddleware, unarchiveCiphers);
vaultRoutes.put("/ciphers/restore", authMiddleware, restoreCiphers);

vaultRoutes.get("/ciphers/:id", authMiddleware, getCipher);
vaultRoutes.put("/ciphers/:id", authMiddleware, updateCipher);
vaultRoutes.post("/ciphers/:id", authMiddleware, updateCipher);
vaultRoutes.delete("/ciphers/:id", authMiddleware, deleteCipher);
vaultRoutes.post("/ciphers/:id/delete", authMiddleware, softDeleteCipher);
vaultRoutes.put("/ciphers/:id/delete", authMiddleware, softDeleteCipher);
vaultRoutes.put("/ciphers/:id/restore", authMiddleware, restoreCipher);
vaultRoutes.post("/ciphers/:id/restore", authMiddleware, restoreCipher);
vaultRoutes.post("/ciphers/:id/partial", authMiddleware, updateCipher);
vaultRoutes.put("/ciphers/:id/partial", authMiddleware, updateCipher);
vaultRoutes.put("/ciphers/:id/archive", authMiddleware, archiveCipher);
vaultRoutes.put("/ciphers/:id/unarchive", authMiddleware, unarchiveCipher);
