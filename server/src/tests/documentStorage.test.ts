import test from "node:test";
import assert from "node:assert/strict";
import { physicalKey } from "../services/storage.js";
import { cachedInternationalPdf, internationalDocumentKey, readInternationalDocument, storeInternationalDocument, type DocumentStorage } from "../services/internationalDocumentStorage.js";

const user = "00000000-0000-4000-8000-000000000001";
const id = "00000000-0000-4000-8000-000000000002";
process.env.STORE_CREDENTIALS_KEY = "document-storage-test-only-key";
process.env.S3_KEY_PREFIX = "wow-ship";
function memory() {
  const objects = new Map<string, Buffer>();
  const backend: DocumentStorage = {
    configured: () => true,
    upload: async (key, bytes) => { objects.set(key, Buffer.from(bytes)); return key; },
    download: async key => { const buffer = objects.get(key); if (!buffer) throw Object.assign(new Error("missing"), { name: "NoSuchKey" }); return { buffer, contentType: "application/octet-stream" }; },
    remove: async key => objects.delete(key),
  };
  return { objects, backend };
}
test("all document keys stay inside the configured folder", () => {
  assert.equal(physicalKey("kyc/user/file.pdf"), "wow-ship/kyc/user/file.pdf");
  assert.equal(physicalKey("wow-ship/kyc/user/file.pdf"), "wow-ship/kyc/user/file.pdf");
  for (const key of ["../other", "a/../other", "/other", "a//b", "a\\b", "https://other", "a\nsecret"]) assert.throws(() => physicalKey(key));
});
test("cloud compliance files are encrypted and reject tampering or a different owner", async () => {
  const { objects, backend } = memory();
  const file = Buffer.from("private compliance evidence");
  const reference = await storeInternationalDocument(user, id, file, true, backend);
  const key = internationalDocumentKey(user,id);
  assert.match(reference, /^r2:v1:[a-f0-9]{64}$/);
  assert.equal(objects.get(key)!.includes(file), false);
  const doc = { id, user_id: user, encrypted_data: reference };
  assert.deepEqual(await readInternationalDocument(doc,backend),file);
  const other = "00000000-0000-4000-8000-000000000003";
  objects.set(internationalDocumentKey(other,id),objects.get(key)!);
  await assert.rejects(readInternationalDocument({...doc,user_id:other},backend));
  objects.set(key,Buffer.from("changed"));
  await assert.rejects(readInternationalDocument(doc,backend),/integrity/);
});
test("legacy database documents remain readable without cloud access", async () => {
  const { backend, objects } = memory();
  const bytes = Buffer.from("legacy file");
  const reference = await storeInternationalDocument(user,id,bytes,false,backend);
  assert.deepEqual(await readInternationalDocument({id,user_id:user,encrypted_data:reference},backend),bytes);
  assert.equal(objects.size,0);
  await assert.rejects(storeInternationalDocument(user,id,bytes,true,{...backend,configured:()=>false}),/unavailable/);
});
test("carrier PDF cache reuses a label, separates changed bookings and rejects invalid content", async () => {
  const { backend, objects } = memory();
  let calls = 0;
  const generate = async () => { calls++; return Buffer.from("%PDF-1.7\nlabel"); };
  const get = (source: string) => cachedInternationalPdf(user,id,"skynet-label",source,generate,backend);
  assert.deepEqual(await get("AWB-1"),await get("AWB-1"));
  assert.equal(calls,1);
  await get("AWB-2"); assert.equal(calls,2); assert.equal(objects.size,2);
  await assert.rejects(cachedInternationalPdf(user,id,"m5c-label","bad",async()=>Buffer.from("<html>failure</html>"),backend),/not a PDF/);
  const denied = {...backend,download:async()=>{throw Object.assign(new Error("denied"),{name:"AccessDenied"});}};
  await assert.rejects(cachedInternationalPdf(user,id,"skynet-label","new",generate,denied),/denied/);
  assert.equal(calls,2);
});
