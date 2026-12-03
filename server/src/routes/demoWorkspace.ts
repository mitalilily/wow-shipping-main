import { Router } from "express";
import { randomUUID } from "node:crypto";
import { verifyAccessToken } from "../services/auth.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../utils/AppError.js";
import { isDemoSeller } from "../services/internationalDemo.js";
import {
  demoHome,
  demoDashboard,
  freshDemoWorkspace,
  getDemoWorkspace,
  mutateDemoWorkspace,
} from "../services/demoWorkspace.js";
import {
  dispatchDemoPickupAddresses,
  samplePickupForOrder,
} from "../services/demoPickupAddresses.js";
import { cleanDemoSetting } from "../services/demoSettings.js";
import { chooseDemoCourier } from "../services/demoCourierPolicy.js";
import { generateInternationalDemoDocument } from "../services/internationalDocuments.js";
import {
  generateDemoBulkDocument,
  type DemoBulkDocumentKind,
} from "../services/demoBulkDocuments.js";

export const demoWorkspaceRouter = Router();
demoWorkspaceRouter.use((req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  if (!token) return next();
  try {
    if (!verifyAccessToken(token).demo) return next();
  } catch {
    return next();
  }
  // This flag is internal. Every demo request is dispatched here or rejected;
  // it can never fall through into a live purchasing or payment handler.
  res.locals.demoSandbox = true;
  requireAuth(req, res, () => {
    if (/^\/(international|demo\/admin\/international)(\/|$)/.test(req.path))
      return next();
    if (
      ["/demo/session", "/demo/logout", "/demo/sample-kyc"].includes(req.path)
    )
      return next();
    void dispatch(req, res).catch((err) => {
      res.status(err instanceof AppError ? err.status : 500).json({
        error:
          err instanceof AppError
            ? err.message
            : "Unable to update the demo workspace",
      });
    });
  });
});
const text = (value: any, max = 500) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
async function dispatch(req: any, res: any) {
  if (!(await isDemoSeller(req.userId)))
    throw new AppError(403, "This demo session has expired. Sign in again.");
  res.setHeader("Cache-Control", "no-store");
  const p = req.path,
    m = req.method,
    userId = req.userId;
  const state = await getDemoWorkspace(userId);
  if (
    p.startsWith("/pickup-addresses") &&
    (await dispatchDemoPickupAddresses(req, res, userId))
  )
    return;
  if (m === "POST" && p === "/demo/workspace/documents") {
    const { kind, orderIds } = req.body;
    if (
      !["label", "invoice", "manifest", "pod"].includes(kind) ||
      !Array.isArray(orderIds) ||
      !orderIds.length ||
      orderIds.length > 500 ||
      orderIds.some((id) => typeof id !== "string")
    )
      throw new AppError(400, "Choose a document type and 1–500 sample orders");
    const ids = [...new Set(orderIds)],
      orders = state.orders.filter((o) => ids.includes(o.id));
    if (orders.length !== ids.length)
      throw new AppError(
        404,
        "One or more sample orders were not found in this workspace",
      );
    const pdf = await generateDemoBulkDocument(
      orders,
      kind as DemoBulkDocumentKind,
      state.preferences,
    );
    res.type("application/pdf").attachment(`WOW-DEMO-${kind}.pdf`).send(pdf);
    return;
  }
  if (m === "GET") {
    if (p === "/demo/workspace") {
      res.json({ mode: "demo", ...state });
      return;
    }
    if (p === "/dashboard/home") {
      res.json(demoHome(state, req.query));
      return;
    }
    if (p === "/dashboard/summary") {
      res.json(demoDashboard(state, req.query));
      return;
    }
    if (p === "/wallet/balance") {
      res.json({
        balance: state.balance,
        currency: "INR",
        mode: "demo",
        sampleCredits: true,
      });
      return;
    }
    if (p === "/profile") {
      res.json({ profile: state.profile, ...state.profile });
      return;
    }
    if (p === "/bank-accounts") {
      res.json({ accounts: [state.bank] });
      return;
    }
    if (p === "/label-settings") {
      res.json({ settings: state.preferences });
      return;
    }
    if (p === "/kyc") {
      res.json({
        kyc: {
          userId,
          status: "approved",
          companyName: state.profile.businessName,
          entityType: "company",
          isDemo: true,
        },
      });
      return;
    }
    if (p === "/notifications/unread-count") {
      res.json({
        count: state.notifications.filter((n) => !n.isRead).length,
        unreadCount: state.notifications.filter((n) => !n.isRead).length,
      });
      return;
    }
    if (p === "/notifications") {
      res.json({
        items: state.notifications.map((n) => ({
          ...n,
          event: "demo.workspace",
          category: "system",
          link: "/orders",
          readAt: n.isRead ? n.createdAt : null,
        })),
        unreadCount: state.notifications.filter((n) => !n.isRead).length,
      });
      return;
    }
    if (p === "/orders") {
      const q = text(req.query.search || req.query.q).toLowerCase();
      const orders = state.orders.filter(
        (o) => !q || JSON.stringify(o).toLowerCase().includes(q),
      );
      res.json({
        orders: orders.map((o) => ({ ...o, courierName: o.courier })),
        pagination: { total: orders.length, page: 1, pages: 1 },
      });
      return;
    }
    if (p === "/auth/me") {
      res.json({
        user: {
          id: userId,
          ...state.profile,
          role: "user",
          teamRole: "owner",
          permissions: [],
          isVerified: false,
          onboardingComplete: true,
          isDemo: true,
          sellerCode: "DEMO-CLIENT",
        },
      });
      return;
    }
    const doc = p.match(
      /^\/demo\/workspace\/orders\/([^/]+)\/documents\/(label|invoice|packing-list)$/,
    );
    if (doc) {
      const order = state.orders.find((o) => o.id === doc[1]);
      if (!order) throw new AppError(404, "Sample order not found");
      if (doc[2] === "label" && !order.awb)
        throw new AppError(
          409,
          "Book the sample order before downloading its label",
        );
      const pdf = await generateInternationalDemoDocument(
        {
          carrier: order.courier,
          awb: order.awb,
          reference: order.orderId,
          data: {
            name: order.name,
            labelSettings: state.preferences,
            invoiceSettings: state.preferences.invoice,
            address1: order.address,
            city: order.city,
            state: "India",
            postalCode: order.pincode,
            country: "IN",
            phone: order.phone,
            email: order.email,
            weight: order.weight,
            length: order.length,
            breadth: order.breadth,
            height: order.height,
            orderDate: order.createdAt.slice(0, 10),
            preferences: { currency: "INR", purpose: "Commercial" },
            products: [
              {
                name: order.product,
                sku: order.sku,
                hsn: "610910",
                quantity: order.quantity,
                price: order.amount / order.quantity,
              },
            ],
          },
        },
        order.pickup || {
          contactName: "WOW Demo Studio",
          addressLine1: "Sample Business Park",
          city: "New Delhi",
          pincode: "110001",
        },
        doc[2] as any,
      );
      res
        .type("application/pdf")
        .attachment(`DEMO-${order.orderId}-${doc[2]}.pdf`)
        .send(pdf);
      return;
    }
  }
  if (m === "POST" && p === "/demo/workspace/actions") {
    const { kind, id } = req.body,
      data = req.body.data || {};
    if (JSON.stringify(req.body).length > 30000)
      throw new AppError(400, "Demo update is too large");
    const pickup =
      kind === "order.create" || kind === "order.edit"
        ? await samplePickupForOrder(userId, data.pickupId || undefined)
        : undefined;
    const result = await mutateDemoWorkspace(userId, (s) => {
      const now = new Date().toISOString();
      const order = () => {
        const o = s.orders.find((o) => o.id === id);
        if (!o) throw new AppError(404, "Sample order not found");
        return o;
      };
      switch (kind) {
        case "settings.save": {
          const { section, values } = cleanDemoSetting(
            data.section,
            data.values,
          );
          s.settings ||= {};
          s.settings[section] = values;
          return values;
        }
        case "order.create":
        case "order.edit": {
          if (
            !text(data.name) ||
            !text(data.product) ||
            !/^\d{6}$/.test(data.pincode) ||
            !text(data.city) ||
            !text(data.address)
          )
            throw new AppError(
              400,
              "Complete customer, address, city, pincode and product details",
            );
          for (const key of [
            "amount",
            "weight",
            "length",
            "breadth",
            "height",
            "quantity",
          ])
            if (
              !Number.isFinite(Number(data[key])) ||
              Number(data[key]) <= 0 ||
              Number(data[key]) > 10000000
            )
              throw new AppError(400, `Enter a valid ${key}`);
          if (s.orders.length >= 150 && kind === "order.create")
            throw new AppError(400, "Reset the demo to add more orders");
          if (!Number.isInteger(Number(data.quantity)))
            throw new AppError(400, "Quantity must be a whole number");
          const fields = {
            name: text(data.name),
            email: text(data.email),
            phone: text(data.phone),
            address: text(data.address),
            landmark: text(data.landmark),
            billingSame: data.billingSame !== false,
            billingName: text(
              data.billingSame === false ? data.billingName : data.name,
            ),
            billingAddress: text(
              data.billingSame === false ? data.billingAddress : data.address,
            ),
            reference: text(data.reference),
            pickupId: text(data.pickupId),
            pickup,
            city: text(data.city),
            pincode: text(data.pincode),
            product: text(data.product),
            sku: text(data.sku),
            quantity: Number(data.quantity),
            amount: Number(data.amount),
            weight: Number(data.weight),
            length: Number(data.length),
            breadth: Number(data.breadth),
            height: Number(data.height),
            paymentMode: data.paymentMode === "COD" ? "COD" : "Prepaid",
            courier: ["Delhivery", "DTDC", "Blue Dart"].includes(data.courier)
              ? data.courier
              : "Delhivery",
          };
          if (kind === "order.edit") {
            const o = order();
            if (!["draft", "ready"].includes(o.status))
              throw new AppError(409, "Only unbooked orders can be edited");
            Object.assign(o, fields);
            return o;
          }
          const created = {
            ...fields,
            id: randomUUID(),
            orderId: `WOW-DEMO-${Date.now().toString().slice(-7)}`,
            status: data.draft ? "draft" : "ready",
            awb: "",
            createdAt: now,
            history: [{ title: "Order created", at: now }],
          };
          const blocked = s.settings?.["pincode-block-list"];
          if (blocked?.enabled && blocked.pincodes?.includes(created.pincode))
            throw new AppError(
              409,
              "This delivery pincode is blocked in your sample settings",
            );
          if (s.settings?.["courier-auto-assignment"]?.enabled)
            created.courier = chooseDemoCourier(s.settings, created);
          s.orders.unshift(created);
          return created;
        }
        case "order.book": {
          const o = order();
          if (!["draft", "ready"].includes(o.status))
            throw new AppError(409, "This sample order is already booked");
          if (s.balance < 85)
            throw new AppError(400, "Add sample credits before booking");
          o.courier = chooseDemoCourier(s.settings, o);
          o.status = "picked_up";
          o.awb = `DEMO-DOM-${o.id.slice(0, 8).toUpperCase()}`;
          o.history.push({
            title: "Demo booking confirmed; sample pickup recorded",
            at: now,
          });
          s.balance -= 85;
          s.transactions.unshift({
            id: randomUUID(),
            description: `Sample freight · ${o.orderId}`,
            amount: -85,
            type: "debit",
            createdAt: now,
          });
          return o;
        }
        case "order.cancel": {
          const o = order();
          if (["delivered", "cancelled"].includes(o.status))
            throw new AppError(409, "This sample order cannot be cancelled");
          o.status = "cancelled";
          o.history.push({ title: "Sample order cancelled", at: now });
          return o;
        }
        case "order.advance": {
          const o = order();
          const stages = [
            "picked_up",
            "in_transit",
            "out_for_delivery",
            "delivered",
          ];
          const i = stages.indexOf(o.status);
          if (i < 0 || i === 3)
            throw new AppError(
              409,
              "Book an undelivered sample order to advance tracking",
            );
          o.status = stages[i + 1];
          o.history.push({ title: o.status.replace(/_/g, " "), at: now });
          return o;
        }
        case "ndr.reattempt": {
          const o = order();
          if (o.status !== "ndr")
            throw new AppError(409, "This order has no open NDR");
          o.status = "out_for_delivery";
          o.history.push({
            title: `Demo reattempt scheduled: ${text(data.note) || "Customer confirmed availability"}`,
            at: now,
          });
          return o;
        }
        case "weight.action": {
          const d = s.discrepancies.find((d) => d.id === id);
          if (!d) throw new AppError(404, "Discrepancy not found");
          d.status = data.action === "accept" ? "accepted" : "under_review";
          return d;
        }
        case "freeze.create": {
          if (
            !text(data.sku) ||
            !text(data.product) ||
            !(Number(data.weight) > 0)
          )
            throw new AppError(400, "Enter SKU, product and weight");
          const f = {
            id: randomUUID(),
            sku: text(data.sku),
            product: text(data.product),
            weight: Number(data.weight),
            status: "pending",
            createdAt: now,
          };
          s.freezes.unshift(f);
          return f;
        }
        case "wallet.topup": {
          const amount = Number(data.amount);
          if (!Number.isFinite(amount) || amount < 100 || amount > 100000)
            throw new AppError(
              400,
              "Choose sample credits between ₹100 and ₹100,000",
            );
          s.balance += amount;
          s.transactions.unshift({
            id: randomUUID(),
            description: "Added sample credits · no payment",
            amount,
            type: "credit",
            createdAt: now,
          });
          return { balance: s.balance };
        }
        case "invoice.pay": {
          const invoice = s.invoices.find((i) => i.id === id);
          if (!invoice) throw new AppError(404, "Invoice not found");
          if (invoice.status === "paid")
            throw new AppError(409, "Invoice already paid");
          if (s.balance < invoice.amount)
            throw new AppError(400, "Add sample credits first");
          invoice.status = "paid";
          s.balance -= invoice.amount;
          s.transactions.unshift({
            id: randomUUID(),
            description: `Sample invoice · ${invoice.number}`,
            amount: -invoice.amount,
            type: "debit",
            createdAt: now,
          });
          return invoice;
        }
        case "ticket.create": {
          if (!text(data.subject) || !text(data.message))
            throw new AppError(400, "Add a subject and message");
          if (s.tickets.length >= 50)
            throw new AppError(400, "Demo ticket limit reached");
          const ticket = {
            id: randomUUID(),
            subject: text(data.subject),
            category: text(data.category) || "General",
            subcategory: text(data.subcategory),
            awbs: text(data.awbs, 2000),
            priority: "medium",
            status: "open",
            createdAt: now,
            messages: [
              { role: "seller", text: text(data.message, 2000), at: now },
              {
                role: "support",
                text: "Demo reply: your request has been received. You can reply here or mark this ticket resolved.",
                at: now,
              },
            ],
          };
          s.tickets.unshift(ticket);
          return ticket;
        }
        case "ticket.reply":
        case "ticket.resolve": {
          const ticket = s.tickets.find((t) => t.id === id);
          if (!ticket) throw new AppError(404, "Ticket not found");
          if (kind === "ticket.resolve") ticket.status = "resolved";
          else {
            if (!text(data.message)) throw new AppError(400, "Enter a reply");
            ticket.messages.push({
              role: "seller",
              text: text(data.message, 2000),
              at: now,
            });
          }
          return ticket;
        }
        case "profile.save": {
          for (const key of [
            ...new Set([...Object.keys(s.profile), "brandName"]),
          ])
            if (typeof data[key] === "string")
              (s.profile as any)[key] = text(data[key]);
          return s.profile;
        }
        case "bank.save": {
          for (const key of [
            "bankName",
            "beneficiary",
            "accountNumber",
            "ifsc",
            "accountType",
            "branchName",
          ])
            if (data[key] !== undefined) (s.bank as any)[key] = text(data[key]);
          s.bank.status = "pending";
          return s.bank;
        }
        case "preferences.save": {
          for (const key of [
            ...new Set([
              ...Object.keys(s.preferences),
              "showShipperPhone",
              "showShipperAddress",
              "hideProduct",
              "hideSku",
              "hideConsigneePhone",
              "showSupport",
              "invoice",
            ]),
          ])
            if (
              typeof data[key] ===
                (key === "invoice"
                  ? "object"
                  : key === "format"
                    ? "string"
                    : "boolean") &&
              data[key] !== null
            )
              (s.preferences as any)[key] = data[key];
          return s.preferences;
        }
        case "integration.sync": {
          s.integrations[0].lastSyncAt = now;
          return s.integrations[0];
        }
        case "notifications.read": {
          s.notifications.forEach((n) => (n.isRead = true));
          return { success: true };
        }
        case "reset": {
          Object.assign(s, freshDemoWorkspace());
          return { success: true };
        }
        default:
          throw new AppError(400, "Unknown demo action");
      }
    });
    res.json({
      success: true,
      mode: "demo",
      result,
      message:
        "Saved in the demo. No courier or payment provider was contacted.",
    });
    return;
  }
  if (p.startsWith("/notifications") && ["POST", "PATCH"].includes(m)) {
    await mutateDemoWorkspace(userId, (s) =>
      s.notifications.forEach((n) => (n.isRead = true)),
    );
    res.json({ success: true });
    return;
  }
  throw new AppError(
    403,
    "This action is unavailable in the demo. Use the sample workspace controls; no live account or payment was changed.",
  );
}
