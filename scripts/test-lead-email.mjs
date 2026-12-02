import assert from "node:assert/strict";
import net from "node:net";
import { registerHooks } from "node:module";

// Node's standalone TypeScript loader needs the explicit Next.js entrypoint.
registerHooks({
  resolve(specifier, context, nextResolve) {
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
  globalThis.fetch = originalFetch;
  console.log("PASS: CRM contacts, companies, deals, attachments, feedback, SMTP failure and CRM rejection.");
} finally {
  await new Promise(resolve => server.close(resolve));
}
