import type { Request, Response } from "express";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";

type AsyncController = (req: Request, res: Response) => Promise<void>;

export function asyncHandler(fn: AsyncController) {
  return async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof AppError) {
        // Errors that carry a domain code (store integrations, for one) send it
        // through: the panel uses its presence to tell "the thing you asked
        // about failed" apart from "your session is gone", and only the latter
        // may end a session.
        const code = (err as AppError & { code?: string }).code;
        res.status(err.status).json({ error: err.message, ...(code ? { code } : {}) });
        return;
      }
      logger.error(`${req.method} ${req.path} failed`, err);
      res.status(500).json({ error: "Internal server error" });
    }
  };
}
