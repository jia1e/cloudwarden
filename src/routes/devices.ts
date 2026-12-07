import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  clearDeviceToken,
  getDevice,
  getDevices,
  putDeviceToken,
} from "../handlers/devices";
import { authMiddleware } from "../middleware/auth";

export const deviceRoutes = new Hono<AppEnv>();

deviceRoutes.get("/devices", authMiddleware, getDevices);
deviceRoutes.get("/devices/identifier/:id", authMiddleware, getDevice);
deviceRoutes.put("/devices/identifier/:id/token", authMiddleware, putDeviceToken);
deviceRoutes.post("/devices/identifier/:id/token", authMiddleware, putDeviceToken);
deviceRoutes.put("/devices/identifier/:id/clear-token", authMiddleware, clearDeviceToken);
deviceRoutes.post("/devices/identifier/:id/clear-token", authMiddleware, clearDeviceToken);
