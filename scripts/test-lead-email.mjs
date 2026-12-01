import assert from "node:assert/strict";
import net from "node:net";
import { registerHooks } from "node:module";

// Node's standalone TypeScript loader needs the explicit Next.js entrypoint.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../../lib/dealImportCsv" || specifier === "../dictionaries/leadForm") {
      return nextResolve(specifier + ".ts", context);
    }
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
  });
  delete process.env.BITRIX_WEBHOOK_URL;
  const { POST } = await import("../app/api/lead/route.ts");
  const pdf = Buffer.from("%PDF-1.4\nDummy document\n");
  const image = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  function request(includeFiles = true) {
    const form = new FormData();
    form.set("contact_firstNameLat", "Ivan");
    form.set("contact_lastNameLat", "Petrov");
    form.set("contact_email", "dummy@example.invalid");
    form.set("contact_phone", "+10000000000");
    for (let i = 0; i < 2; i++) {
      form.set(`vehicles[${i}][countryFrom]`, "GE");
      form.set(`vehicles[${i}][period]`, "30");
      form.set(`vehicles[${i}][vehicleType]`, "car");
      form.set(`vehicles[${i}][startDate]`, "2026-12-01");
      form.set(`vehicles[${i}][brend]`, 'Марка; "Модель"');
      form.set(`vehicles[${i}][comment]`, "Тест; комментарий");
      form.set(`vehicles[${i}][plate]`, `TEST${i}`);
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
  assert.equal(connections, 1);
  assert.match(acceptedMessage, /multipart\/mixed/);
  assert.match(acceptedMessage, /filename="vehicle-1-TEST0-1-registration\.pdf"/);
  assert.match(acceptedMessage, /filename="vehicle-2-TEST1-1-registration\.png"/);
  assert.ok(acceptedMessage.includes(pdf.toString("base64")));
  assert.ok(acceptedMessage.includes(Buffer.from(image).toString("base64")));
  const csvPart = acceptedMessage.match(/Content-Type: text\/csv; charset=windows-1251\r\nContent-Disposition: attachment; filename="deal-[a-f0-9-]+\.csv"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/);
  assert.ok(csvPart, "CSV attachment must be present");
  const bytes = Buffer.from(csvPart[1], "base64");
  assert.ok(bytes.includes(Buffer.from([0xcd, 0xe0, 0xe7, 0xe2, 0xe0, 0xed, 0xe8, 0xe5])));
  const csvText = new TextDecoder("windows-1251").decode(bytes);
  // All fields are quoted; newlines and semicolons inside fields are valid CSV.
  const rows = [];
  let row = [];
  for (const match of csvText.matchAll(/"((?:[^"]|"")*)"([;]|\r\n)/g)) {
    row.push(match[1].replaceAll('""', '"'));
    if (match[2] === "\r\n") { rows.push(row); row = []; }
  }
  assert.equal(rows.length, 3);
  const [headers, ...deals] = rows;
  for (const [index, deal] of deals.entries()) {
    assert.equal(deal.length, headers.length);
    const data = Object.fromEntries(headers.map((header, i) => [header, deal[i]]));
    assert.equal(data["Контакт"], "Ivan Petrov");
    assert.equal(data["Госномер транспортного средства"], `TEST${index}`);
    assert.equal(data["Страна регистрации транспортного средства"], "Грузия");
    assert.equal(data["Срок страхования (коридор)"], "30 дней");
    assert.equal(data["Начало действия страховки"], "01.12.2026");
    assert.equal(data["Марка и модель транспортного средства"], 'Марка; "Модель"');
    assert.match(data["Комментарий"], /Тест; комментарий/);
  }
  const missing = await POST(request(false));
  assert.equal(missing.status, 400);
  assert.equal(connections, 1);
  rejectMessage = true;
  const rejected = await POST(request());
  assert.equal(rejected.status, 502);
  assert.equal((await rejected.json()).ok, false);
  console.log("PASS: CSV in Windows-1251, two deal rows and documents, no Bitrix, missing files and SMTP rejection.");
} finally {
  await new Promise(resolve => server.close(resolve));
}
