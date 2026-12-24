import assert from "node:assert/strict";
import net from "node:net";
import { registerHooks } from "node:module";

// Node's standalone TypeScript loader needs the explicit Next.js entrypoint.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./handler" || specifier === "../lead/handler") return nextResolve(specifier + ".ts", context);
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  },
});

let acceptedMessage = "";
let rejectMessage = false;
let connections = 0;
const server = net.createServer(socket => {
  connections++;
  socket.write("220 local test\r\n");
  let buffer = "";
  let stage = 0;
  socket.on("data", chunk => {
    buffer += chunk.toString();
    if (stage === 7) {
      if (!buffer.endsWith("\r\n.\r\n")) return;
      acceptedMessage = buffer.slice(0, -3);
      buffer = "";
      stage++;
      socket.write(rejectMessage ? "550 rejected\r\n" : "250 accepted\r\n");
      return;
    }
    if (!buffer.endsWith("\r\n")) return;
    const command = buffer.trim();
    buffer = "";
    const expected = [
      "EHLO localhost", "AUTH LOGIN", Buffer.from("dummy").toString("base64"),
      Buffer.from("dummy-password").toString("base64"), "MAIL FROM:<dummy@example.invalid>",
      "RCPT TO:<europolis@greencard.agency>", "DATA", "", "QUIT",
    ];
    assert.equal(command, expected[stage]);
    const replies = ["250-local\r\n250 AUTH LOGIN", "334 username", "334 password", "235 authenticated", "250 sender", "250 recipient", "354 data"];
    if (stage === 8) socket.end("221 bye\r\n");
    else socket.write(replies[stage] + "\r\n");
    stage++;
  });
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  Object.assign(process.env, {
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(server.address().port), SMTP_SECURE: "false",
    SMTP_USER: "dummy", SMTP_PASS: "dummy-password", SMTP_FROM: "Dummy <dummy@example.invalid>",
    BITRIX_WEBHOOK_URL: "https://crm.example.invalid/rest/test/",
    DEAL_REPORT_EMAIL_TO: "europolis@greencard.agency",
  });
  const calls = [];
  let existing = false;
  let failCrm = false;
  let rejectFiles = false;
  let networkFailure = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.match(url, /^https:\/\/crm\.example\.invalid\/rest\/test\/crm\./);
    const method = url.split("/").pop().replace(".json", "");
    const payload = JSON.parse(options.body);
    calls.push({ method, payload });
    if (failCrm) return Response.json({ error: "FEATURE_NOT_AVAILABLE_ON_CURRENT_PLAN" });
    if (method === "crm.duplicate.findbycomm") return Response.json({ result: existing ? { CONTACT: [101] } : {} });
    if (method === "crm.contact.add") return Response.json({ result: 101 });
    if (method === "crm.contact.update") return Response.json({ result: true });
    if (method === "crm.company.list") return Response.json({ result: [] });
    if (method === "crm.company.add") return Response.json({ result: 202 });
    if (method === "crm.deal.add") {
      if (networkFailure) throw new Error("simulated network failure");
      if (rejectFiles && payload.fields.UF_CRM_1686154280439) return Response.json({ error: "ERROR_CORE", error_description: "Invalid file" }, { status: 400 });
      return Response.json({ result: 300 + calls.length });
    }
    if (method === "crm.lead.add") return Response.json({ result: 400 });
    throw new Error("Unexpected CRM method");
  };
  const { POST } = await import("../app/api/lead/route.ts");
  const { POST: contactPost } = await import("../app/api/contact/route.ts");
  const pdf = Buffer.from("%PDF-1.4\nDummy document\n");
  const image = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  function request(includeFiles = true, company = false) {
    const form = new FormData();
    form.set("contact_email", "dummy@example.invalid");
    form.set("contact_phone", "+10000000000");
    form.set("lang", "ru");
    form.set("utm_source", "test");
    if (company) {
      form.set("policyholder_isCompany", "on");
      form.set("company_inn", "TEST123");
    }
    for (let i = 0; i < 2; i++) {
      form.set(`vehicles[${i}][countryFrom]`, "GE");
      form.set(`vehicles[${i}][period]`, "30");
      form.set(`vehicles[${i}][plate]`, `TEST${i}`);
      form.set(`vehicles[${i}][vehicleType]`, "car");
      if (includeFiles) form.append(`vehicles[${i}][docs]`, new File(
        [i === 0 ? pdf : image], i === 0 ? "registration.pdf" : "registration.png",
        { type: i === 0 ? "application/pdf" : "image/png" },
      ));
    }
    return new Request("http://localhost/api/lead", { method: "POST", body: form });
  }
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  assert.deepEqual(calls.map(call => call.method), ["crm.duplicate.findbycomm", "crm.contact.add", "crm.deal.add", "crm.deal.add"]);
  const firstDeal = calls[2].payload.fields;
  assert.equal(firstDeal.CONTACT_ID, 101);
  assert.equal(firstDeal.COMPANY_ID, 1817);
  assert.equal(firstDeal.UF_CRM_1686152306664, "523");
  assert.equal(firstDeal.UF_CRM_1686152209741, "115");
  assert.equal(firstDeal.UF_CRM_1686152567597, "127");
  assert.equal(firstDeal.UF_CRM_1686154280439[0].fileData[1], pdf.toString("base64"));
  assert.match(firstDeal.COMMENTS, /utm_source: test/);
  assert.equal(connections, 1);
  assert.match(acceptedMessage, /multipart\/mixed/);
  assert.match(acceptedMessage, /filename="vehicle-1-TEST0-1-registration\.pdf"/);
  assert.match(acceptedMessage, /filename="vehicle-2-TEST1-1-registration\.png"/);
  assert.ok(acceptedMessage.includes(pdf.toString("base64")));
  assert.ok(acceptedMessage.includes(Buffer.from(image).toString("base64")));
  const missing = await POST(request(false));
  assert.equal(missing.status, 400);
  assert.equal(connections, 1);
  assert.equal(calls.length, 4);
  existing = true;
  rejectMessage = true;
  calls.length = 0;
  const rejected = await POST(request());
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).ok, true);
  assert.equal(calls[1].method, "crm.contact.update");
  rejectMessage = false;
  calls.length = 0;
  rejectFiles = true;
  const partial = await POST(request(true, true));
  assert.equal(partial.status, 200);
  assert.equal((await partial.json()).partialSuccess, true);
  assert.ok(calls.some(call => call.method === "crm.company.add"));
  assert.ok(calls.some(call => call.method === "crm.deal.add" && call.payload.fields.COMPANY_ID === 202 && !call.payload.fields.UF_CRM_1686154280439));
  rejectFiles = false;
  networkFailure = true;
  calls.length = 0;
  const uncertain = await POST(request());
  assert.equal(uncertain.status, 502);
  assert.equal(calls.filter(call => call.method === "crm.deal.add").length, 1);
  networkFailure = false;
  failCrm = true;
  const unavailable = await POST(request());
  assert.equal(unavailable.status, 502);
  const contactRequest = () => new Request("http://localhost/api/contact", { method: "POST", body: JSON.stringify({ lang: "en", firstName: "Test", lastName: "Client", phone: "+10000000000", email: "dummy@example.invalid", comment: "test" }) });
  assert.equal((await contactPost(contactRequest())).status, 502);
  failCrm = false;
  assert.equal((await contactPost(contactRequest())).status, 200);
  // Partner requests share the CRM pipeline but cannot submit additional vehicle data.
  const { POST: partnerPost } = await import("../app/api/partner/route.ts");
  function partnerRequest(change = () => {}, origin = "http://localhost") {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      contact_firstNameLat: "Example", contact_lastNameLat: "Client", contact_phone: "+10000000000",
      contact_email: "dummy@example.invalid", policyholder_birthDate: "1980-01-01",
      policyholder_pass: "TEST123", policyholder_address: "Example address", termsAccepted: "yes", lang: "ru",
    })) form.set(key, value);
    for (let i = 0; i < 2; i++) {
      form.set(`vehicles[${i}][period]`, "30");
      form.set(`vehicles[${i}][startDate]`, new Date(Date.now() + 86400000).toISOString().slice(0, 10));
      form.set(`vehicles[${i}][plate]`, `TEST${i}`);
      form.set(`vehicles[${i}][vehicleType]`, i ? "trailer" : "truck");
      form.append(`vehicles[${i}][docs]`, new File([pdf], "registration.pdf", { type: "application/pdf" }));
    }
    change(form);
    return new Request("http://localhost/api/partner", { method: "POST", headers: { origin }, body: form });
  }
  calls.length = 0;
  const partnerResponse = await partnerPost(partnerRequest());
  assert.equal(partnerResponse.status, 200);
  assert.equal((await partnerResponse.json()).ok, true);
  const partnerDeals = calls.filter(call => call.method === "crm.deal.add");
  assert.equal(partnerDeals.length, 2);
  assert.equal(partnerDeals[0].payload.fields.UF_CRM_1686152567597, "453");
  assert.equal(partnerDeals[1].payload.fields.UF_CRM_1686152567597, "129");
  for (const deal of partnerDeals) {
    for (const omittedField of ["UF_CRM_1686152306664", "UF_CRM_1686152659867", "UF_CRM_1686152515152", "UF_CRM_1686152614718", "UF_CRM_1686152745455", "UF_CRM_1686152831791", "UF_CRM_1686152861297", "UF_CRM_1686152902186"]) {
      assert.equal(Object.hasOwn(deal.payload.fields, omittedField), false);
    }
    assert.match(deal.payload.fields.COMMENTS, /route: partner/);
    assert.ok(deal.payload.fields.UF_CRM_1686154280439.length);
  }
  calls.length = 0;
  for (const mutate of [
    form => form.delete("vehicles[1][docs]"),
    form => form.set("vehicles[1][vehicleType]", "unknown"),
    form => form.set("vehicles[1][startDate]", "2024-02-30"),
    form => form.set("vehicles[1][startDate]", "2000-01-01"),
    form => form.set("vehicles[1][period]", "10"),
    form => form.set("vehicles[1][plate]", "TESTQ"),
    form => form.set("vehicles[1][countryFrom]", "PL"),
    form => form.delete("termsAccepted"),
    form => form.delete("policyholder_pass"),
    form => form.set("vehicles[1][docs]", new File(["bad"], "sample.zip", { type: "application/zip" })),
    form => form.set("vehicles[1][docs]", new File([], "empty.pdf", { type: "application/pdf" })),
  ]) {
    assert.equal((await partnerPost(partnerRequest(mutate))).status, 400);
  }
  assert.equal((await partnerPost(partnerRequest(form => form.set("vehicles[1][docs]", new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" })) ))).status, 413);
  assert.equal((await partnerPost(partnerRequest(() => {}, "https://example.invalid"))).status, 403);
  assert.equal(calls.length, 0);
  // Standard route must still reject missing registration country.
  const standardMissingCountry = await request().formData();
  standardMissingCountry.delete("vehicles[0][countryFrom]");
  assert.equal((await POST(new Request("http://localhost/api/lead", { method: "POST", body: standardMissingCountry }))).status, 400);
  assert.equal(calls.length, 0);
  console.log("PASS: partner multi-vehicle requests, isolated validation, documents, origin check and unchanged standard country requirement.");
  globalThis.fetch = originalFetch;
  console.log("PASS: CRM contacts, companies, deals, attachments, feedback, SMTP failure and CRM rejection.");
} finally {
  await new Promise(resolve => server.close(resolve));
}
