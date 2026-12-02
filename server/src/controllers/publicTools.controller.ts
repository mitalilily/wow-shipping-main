import type { Request, Response } from "express";
import { estimatePublicRates, trackPublicShipment } from "../services/publicTools.js";

/** POST /public/rate-estimate — anonymised rate card for marketing-site visitors. */
export async function handlePublicRateEstimate(req: Request, res: Response) {
  const { origin, destination, weight, length, breadth, height, paymentType, orderAmount } =
    req.body;

  const estimate = await estimatePublicRates({
    origin: String(origin),
    destination: String(destination),
    weight: Number(weight),
    length: length ? Number(length) : undefined,
    breadth: breadth ? Number(breadth) : undefined,
    height: height ? Number(height) : undefined,
    paymentType,
    orderAmount: orderAmount ? Number(orderAmount) : undefined,
  });

  res.json({ success: true, data: estimate });
}

/** GET /public/track/:awb — public shipment tracking by AWB. */
export async function handlePublicTrack(req: Request, res: Response) {
  const result = await trackPublicShipment(req.params.awb);
  res.json({ success: true, data: result });
}
