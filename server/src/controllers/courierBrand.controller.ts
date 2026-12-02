import type { Request, Response } from "express";
import {
  createCourierBrand,
  deleteCourierBrand,
  listCourierBrands,
  updateCourierBrand,
} from "../services/courierBrand.js";

export async function handleListCourierBrands(req: Request, res: Response) {
  const activeOnly = req.query.activeOnly === "true";
  const result = await listCourierBrands({ activeOnly });
  res.json(result);
}

export async function handleCreateCourierBrand(req: Request, res: Response) {
  const brand = await createCourierBrand(req.body);
  res.status(201).json({ message: "Courier brand created", brand });
}

export async function handleUpdateCourierBrand(req: Request, res: Response) {
  const brand = await updateCourierBrand(req.params.id, req.body);
  res.json({ message: "Courier brand updated", brand });
}

export async function handleDeleteCourierBrand(req: Request, res: Response) {
  const { unmappedCouriers } = await deleteCourierBrand(req.params.id);
  res.json({
    message: unmappedCouriers
      ? `Courier brand deleted — ${unmappedCouriers} courier(s) are now unmapped`
      : "Courier brand deleted",
  });
}
