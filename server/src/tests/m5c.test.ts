import { validateInternationalOrder } from "../services/internationalValidation.js";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  M5cClient,
  M5C_PATHS,
  m5cPdf,
  type M5cTransport,
} from "../services/m5c.js";
function fixture(response: any) {
  const calls: any[] = [];
  const credentials = {
    accountCode: "QA",
    username: randomUUID(),
    password: "QA-secret",
    accessKey: "QA-key",
  };
  const transport: M5cTransport = async (request) => {
    calls.push(request);
    return {
      data: request.url.endsWith("/token")
        ? { access_token: "qa-token", expires_in: 3600 }
        : response,
    };
  };
  return { client: new M5cClient(credentials, transport), calls, credentials };
}
test("M5C form authentication, token reuse, HTTPS and documented GET body", async () => {
  const f = fixture([{ Code: "S195", Name: "DHL DOX", Sector: "BRANDED" }]);
  assert.equal((await f.client.call("services"))[0].code, "S195");
  await f.client.call("services");
  assert.equal(f.calls.filter((c) => c.url.endsWith("/token")).length, 1);
  assert.equal(
    new URLSearchParams(f.calls[0].data).get("grant_type"),
    "password",
  );
  assert.equal(f.calls[1].method, "GET");
  assert.deepEqual(f.calls[1].data, { AccountCode: "QA" });
  assert.equal(f.calls[1].headers.Authorization, "Bearer qa-token");
  assert.ok(
    f.calls.every((c) => c.url.startsWith("https://") && c.maxRedirects === 0),
  );
});
for (const operation of [
  "shipment",
  "csbv",
  "tracking",
  "manifest",
  "otp",
] as const) {
  test(`M5C ${operation} uses documented path and trusted account`, async () => {
    const f = fixture({
      ShipmentResponses: [{ Status: "Success", Code: "100" }],
      shipmentDetails: [{ AwbNo: "QA-AWB" }],
    });
    await f.client.call(operation, {
      Shipment: [{ ReferenceNumber: "QA" }],
      ValidateAccount: [{ Password: "injected" }],
    });
    const request = f.calls[1];
    assert.ok(request.url.endsWith(M5C_PATHS[operation]));
    assert.equal(request.method, "POST");
    if (operation !== "otp")
      assert.equal(
        request.data.ValidateAccount[0].Password,
        f.credentials.password,
      );
  });
}
test("provider rejection never becomes booking success", async () => {
  const f = fixture({
    ShipmentResponses: [{ Status: "Error", Description: "sensitive-detail" }],
  });
  await assert.rejects(
    f.client.call("shipment"),
    (error) =>
      String(error).includes("M5C rejected") &&
      !String(error).includes("sensitive-detail"),
  );
});
test("booking without AWB is uncertain and is not automatically retried", async () => {
  const f = fixture({
    ShipmentResponses: [{ Status: "Success" }],
    shipmentDetails: [],
  });
  await assert.rejects(f.client.call("csbv"), /uncertain/);
  assert.equal(f.calls.length, 2);
});
test("network failure redacts payload and never repeats shipment submission", async () => {
  let submissions = 0;
  const client = new M5cClient(
    {
      accountCode: "QA",
      username: randomUUID(),
      password: "secret",
      accessKey: "key",
    },
    async (r) => {
      if (r.url.endsWith("/token"))
        return { data: { access_token: "qa", expires_in: 3600 } };
      submissions++;
      throw new Error("secret-payload");
    },
  );
  await assert.rejects(
    client.call("shipment"),
    (error) =>
      String(error).includes("uncertain") &&
      !String(error).includes("secret-payload"),
  );
  assert.equal(submissions, 1);
});
test("catalog and PDF validation rejects malformed responses", async () => {
  await assert.rejects(
    fixture({ error: "invalid" }).client.call("services"),
    /invalid service catalog/,
  );
  assert.throws(
    () => m5cPdf(Buffer.from("<html>not PDF</html>").toString("base64")),
    /not a PDF/,
  );
  assert.equal(
    m5cPdf(Buffer.from("%PDF-1.4 test").toString("base64"))
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
});

test("CSB-V preserves each product tax independently and requires explicit tax values",()=>{
 const order:any={carrier:"m5c",serviceCode:"S195",csbv:true,pickupAddressId:"11111111-1111-4111-8111-111111111111",country:"US",postalCode:"10001",state:"NY",city:"New York",address1:"1 Test Road",phone:"+12125550100",name:"QA Recipient",email:"qa@example.com",orderDate:"2026-12-15",weight:1,length:10,breadth:10,height:10,preferences:{purpose:"Commercial",currency:"INR",incoterm:"FOB"},products:[{name:"Book",description:"Book",hsn:"490199",quantity:1,price:100,igstPaid:5,cess:0},{name:"Book Two",description:"Book",hsn:"490199",quantity:1,price:200,igstPaid:12,cess:2}]};
 const clean=validateInternationalOrder(order,true);assert.deepEqual(clean.products.map((p:any)=>[p.igstPaid,p.cess]),[[5,0],[12,2]]);
 delete order.products[1].cess;assert.throws(()=>validateInternationalOrder(order,true),/each CSB-V product/);
 order.products[1].cess=-1;assert.throws(()=>validateInternationalOrder(order,true),/valid cess/);
});
