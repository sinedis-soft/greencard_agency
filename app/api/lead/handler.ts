import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT || "465");
const SMTP_SECURE = (process.env.SMTP_SECURE || "true").toLowerCase() === "true";
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM = process.env.SMTP_FROM;
const BITRIX_WEBHOOK = process.env.BITRIX_WEBHOOK_URL;
const DEAL_REPORT_EMAIL_TO = process.env.DEAL_REPORT_EMAIL_TO;

type VehicleInput = {
  countryFrom: string;
  vehicleType: string;
  period: string;
  startDate: string;
  plate: string;
  vin: string;
  brend: string;
  year: string;
  engineType: string;
  engineCapacity: string;
  vehiclePower: string;
  powerUnit: string;
  comment: string;
  docs: File[];
};

type VehicleStringField = Exclude<keyof VehicleInput, "docs">;
const vehicleStringFields: VehicleStringField[] = ["countryFrom","vehicleType","period","startDate","plate","vin","brend","year","engineType","engineCapacity","vehiclePower","powerUnit","comment"];
function isVehicleStringField(field: string): field is VehicleStringField { return vehicleStringFields.includes(field as VehicleStringField); }

const engineTypeMap: Record<string, string> = { petrol: "133", diesel: "135", Gas: "137", Gasoline: "139", Hybrid: "141", electric: "143" };
const powerUnitMap: Record<string, string> = { kw: "145", ph: "147" };

const langToComm: Record<string, string> = {
  be: "3935", // Белорусский
  ru: "3937", // Русский
  uk: "3939", // Украинский

  ka: "3941", // Грузинский
  hy: "3943", // Армянский
  kk: "3945", // Казахский
  uz: "3947", // Узбекский
  kg: "3949", // Кыргызский
  az: "3951", // Азербайджанский

  en: "3953", // Английский
  pl: "3955", // Польский
  tr: "3957", // Турецкий

  ar: "4761",  // Арабский
  ckb: "4763", // Центральнокурдский (сорани)
  kmr: "4765", // Севернокурдский (курманджи)

  ro: "4767", // Румынский
  sr: "4769", // Сербский
  sq: "4771", // Албанский
  fa: "4773", // Персидский
  he: "4775", // Иврит
  mn: "4777", // Монгольский
};

const countryMap: Record<string, string> = {
  AM: "529",
  AZ: "531",
  BY: "123",
  EE: "517",
  GE: "523",
  KZ: "385",
  KG: "527",
  LV: "515",
  LT: "513",
  MD: "521",
  MN: "383",
  PL: "247",
  RU: "125",
  CZ: "1103",
  TR: "2253",
  UA: "519",
  UZ: "525",

  AE: "4779",
  BH: "4781",
  DZ: "4783",
  EG: "4785",
  GB: "4787",
  IL: "4789",
  IQ: "4791",
  IR: "4793",
  JO: "4795",
  KW: "4797",
  LB: "4799",
  LY: "4801",
  MA: "4803",
  OM: "4805",
  QA: "4807",
  SA: "4809",
  SY: "4811",
  TN: "4813",
  US: "4815",
  YE: "4817",
  CN: "7101",
  RS: "7103",
  BA: "7105",
  AL: "7107",
  XK: "7109",
  ME: "7111",
  AD: "7113",

  OTHER: "411",
};

const vehicleTypeMap: Record<string, string> = { car: "127", trailer: "129", bus: "131", moto: "217", special: "457", truck: "453" };
const periodMap: Record<string, string> = { "30": "115", "60": "287", "90": "117", "180": "119", "365": "121" };

class LeadValidationError extends Error { constructor(message: string) { super(message); this.name = "LeadValidationError"; } }
const multilateralAgreementCountries = new Set([
  "AD", "AT", "BE", "BA", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
  "GR", "HU", "IS", "IE", "IT", "LV", "LI", "LT", "LU", "MT", "ME", "NL", "NO",
  "PL", "PT", "RO", "RS", "SK", "SI", "ES", "SE", "CH", "GB",
]);
const platePattern = /^[A-PR-Z0-9-]{4,9}$/;

function mapPeriod(value: string): string { const bitrixValue = periodMap[value]; if (!bitrixValue) throw new LeadValidationError(`Unsupported insurance period: ${value}`); return bitrixValue; }

type LeadRouteStage = "form_parse" | "contact_lookup" | "contact_upsert" | "company_upsert" | "deal_upsert" | "smtp_report";
type LogLevel = "INFO" | "ERROR";

const LOG_DIR = path.join(process.cwd(), "logs");
const LOG_FILE_BASENAME = "lead-api";
const LOG_ROTATION_DAYS = 30;
const LOG_RETENTION_AFTER_ROTATION_DAYS = 30;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Unknown error";
}

function currentLogWindowStart(inputDate = new Date()): Date {
  const day = inputDate.getUTCDate();
  const periodStartDay = day <= LOG_ROTATION_DAYS ? 1 : LOG_ROTATION_DAYS + 1;
  return new Date(Date.UTC(inputDate.getUTCFullYear(), inputDate.getUTCMonth(), periodStartDay, 0, 0, 0, 0));
}

function formatDateYYYYMMDD(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getActiveLogFileName(now = new Date()): string {
  return `${LOG_FILE_BASENAME}-${formatDateYYYYMMDD(currentLogWindowStart(now))}.log`;
}

async function pruneExpiredLogFiles(now = new Date()): Promise<void> {
  const entries = await readdir(LOG_DIR, { withFileTypes: true });
  const dayMs = 24 * 60 * 60 * 1000;
  const activeFileName = getActiveLogFileName(now);

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.startsWith(`${LOG_FILE_BASENAME}-`) || !entry.name.endsWith(".log")) continue;
    if (entry.name === activeFileName) continue;
    const datePart = entry.name.slice(`${LOG_FILE_BASENAME}-`.length, -".log".length);
    const startedAt = new Date(`${datePart}T00:00:00.000Z`);
    if (!Number.isFinite(startedAt.getTime())) continue;
    const windowEndMs = startedAt.getTime() + LOG_ROTATION_DAYS * dayMs;
    const retentionEndMs = windowEndMs + LOG_RETENTION_AFTER_ROTATION_DAYS * dayMs;
    if (now.getTime() >= retentionEndMs) {
      await unlink(path.join(LOG_DIR, entry.name)).catch(() => {});
    }
  }
}

async function writeLeadLog(level: LogLevel, message: string, meta?: Record<string, unknown>): Promise<void> {
  const now = new Date();
  const fileName = getActiveLogFileName(now);
  const payload = {
    ts: now.toISOString(),
    level,
    message,
    ...meta,
  };
  await mkdir(LOG_DIR, { recursive: true });
  await appendFile(path.join(LOG_DIR, fileName), `${JSON.stringify(payload)}\n`, "utf8");
  await pruneExpiredLogFiles(now);
}
async function safeWriteLeadLog(level: LogLevel, message: string, meta?: Record<string, unknown>): Promise<void> {
  try {
    await writeLeadLog(level, message, meta);
  } catch (logError) {
    console.error(`[lead-api] Failed to write log: ${toErrorMessage(logError)}`);
  }
}


class BitrixIntegrationError extends Error {
  readonly reason: string;
  readonly confirmedRejection: boolean;
  constructor(reason: string, confirmedRejection = false) {
    super("Bitrix integration failed");
    this.reason = reason;
    this.confirmedRejection = confirmedRejection;
  }
}

async function bx(method: string, payload: unknown): Promise<unknown> {
  if (!BITRIX_WEBHOOK) throw new BitrixIntegrationError("not_configured");
  let response: Response;
  try {
    response = await fetch(`${BITRIX_WEBHOOK.replace(/\/$/, "")}/${method}.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new BitrixIntegrationError("network_error");
  }
  let data: { result?: unknown; error?: string; error_description?: string };
  try { data = await response.json(); }
  catch { throw new BitrixIntegrationError("invalid_response"); }
  if (!data || !response.ok || data.error) {
    // Retry without files only when Bitrix explicitly rejects the file field.
    // A timeout or unclear response might mean the deal was already created.
    const rejectedFile = Boolean(data?.error && ![401, 403, 429].includes(response.status) && response.status < 500 &&
      /(?:file|файл|UF_CRM_1686154280439)/i.test(`${data.error} ${data.error_description || ""}`));
    const reason = typeof data?.error === "string" && /^[A-Z0-9_]{1,80}$/.test(data.error) ? data.error : `http_${response.status}`;
    throw new BitrixIntegrationError(reason, rejectedFile);
  }
  if (data.result === undefined || data.result === false || data.result === null) throw new BitrixIntegrationError("invalid_result");
  return data.result;
}

function toString(v: FormDataEntryValue | null): string { return typeof v === "string" ? v.trim() : ""; }
async function fileToBase64(file: File): Promise<string> { return Buffer.from(await file.arrayBuffer()).toString("base64"); }
function normalizeAttachmentFileName(originalName: string): string {
  const trimmed = originalName.trim();
  const dotIndex = trimmed.lastIndexOf(".");
  const ext = dotIndex > 0 ? trimmed.slice(dotIndex).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 12) : "";
  const base = dotIndex > 0 ? trimmed.slice(0, dotIndex) : trimmed;
  const safeBase = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `${safeBase || "document"}${ext}`;
}
type AttributionField =
  | "landing_page"
  | "page_url"
  | "referrer"
  | "utm_source"
  | "utm_medium"
  | "utm_campaign"
  | "utm_content"
  | "utm_term"
  | "gclid"
  | "language"
  | "locale"
  | "route"
  | "origin_country"
  | "destination_country"
  | "vehicle_type";

type AttributionData = Partial<Record<AttributionField, string>>;

const attributionFields: AttributionField[] = [
  "landing_page",
  "page_url",
  "referrer",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "language",
  "locale",
  "route",
  "origin_country",
  "destination_country",
  "vehicle_type",
];

const attributionMaxLength: Record<AttributionField, number> = {
  landing_page: 500,
  page_url: 500,
  referrer: 500,
  utm_source: 120,
  utm_medium: 120,
  utm_campaign: 160,
  utm_content: 160,
  utm_term: 160,
  gclid: 200,
  language: 10,
  locale: 10,
  route: 120,
  origin_country: 80,
  destination_country: 80,
  vehicle_type: 80,
};

function normalizeUrlValue(value: string): string {
  if (!value) return "";

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

function sanitizeAttributionText(value: string, maxLength: number): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function parseAttribution(form: FormData, fallbackLang: string): AttributionData {
  const attribution: AttributionData = {};

  for (const field of attributionFields) {
    let value = toString(form.get(field));

    if (!value && field === "language") value = fallbackLang;
    if (!value) continue;

    if (field === "landing_page" || field === "page_url" || field === "referrer") {
      value = normalizeUrlValue(value);
    } else {
      value = sanitizeAttributionText(value, attributionMaxLength[field]);
    }

    if (value) attribution[field] = value.slice(0, attributionMaxLength[field]);
  }

  return attribution;
}

function appendAttributionComment(comment: string, attribution: AttributionData): string {
  const rows = attributionFields
    .map((field) => [field, attribution[field]] as const)
    .filter(([, value]) => Boolean(value))
    .map(([field, value]) => `${field}: ${value}`);

  if (rows.length === 0) return comment;

  const attributionBlock = ["--- Attribution ---", ...rows].join("\n");
  return [comment, attributionBlock].filter(Boolean).join("\n\n").slice(0, 3000);
}

type BitrixFileValue = { fileData: [string, string] };
function getIdFromFirstItem(value: unknown): number | null { if (!Array.isArray(value)) return null; const first = value[0]; if (!first || typeof first !== "object") return null; const id = (first as { ID?: unknown }).ID; const parsed = Number(id); return Number.isFinite(parsed) && parsed > 0 ? parsed : null; }
function getCreatedId(value: unknown): number { const parsed = Number(value); if ((typeof value !== "number" && typeof value !== "string") || !Number.isSafeInteger(parsed) || parsed <= 0) throw new BitrixIntegrationError("invalid_result"); return parsed; }

function getContactIdFromDuplicateResult(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const contactIds = (value as { CONTACT?: unknown }).CONTACT;
  if (!Array.isArray(contactIds) || contactIds.length === 0) return null;
  const parsed = Number(contactIds[0]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
const escapeHtml = (value: string): string => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const formatValue = (value: string) => (value ? escapeHtml(value) : "<span style=\"color:#999;\">не заполнено</span>");

function buildVehicleEmailSection(input: {dealId:number; contactId:number; companyId:number; traceId:string; attribution:AttributionData; lang:string; firstName:string; lastName:string; phone:string; email:string; isCompany:boolean; birthDate:string; address:string; policyholderPass:string; companyInn:string; ceoFullName:string; ceoTitle:string; vehicle:VehicleInput;}) {
  const { vehicle } = input;
  const rows = [
    ["Номер заявки", input.traceId], ["Сделка ID", String(input.dealId)], ["Контакт ID", String(input.contactId)], ["Компания ID", String(input.companyId)], ["Язык", input.lang], ["Имя", input.firstName], ["Фамилия", input.lastName], ["Телефон", input.phone], ["Email", input.email], ["Юр. лицо", input.isCompany ? "Да" : "Нет"], ["Дата рождения", input.birthDate], ["Адрес", input.address], ["Паспорт", input.policyholderPass], ["ИНН", input.companyInn], ["ФИО директора", input.ceoFullName], ["Должность директора", input.ceoTitle], ["Страна", vehicle.countryFrom], ["Тип ТС", vehicle.vehicleType], ["Период", vehicle.period], ["Дата старта", vehicle.startDate], ["Номер", vehicle.plate], ["VIN", vehicle.vin], ["Бренд", vehicle.brend], ["Год", vehicle.year], ["Тип двигателя", vehicle.engineType], ["Объем", vehicle.engineCapacity], ["Мощность", vehicle.vehiclePower], ["Ед. мощности", vehicle.powerUnit], ["Комментарий", vehicle.comment], ["Кол-во документов", String(vehicle.docs.length)], ...Object.entries(input.attribution),
  ];
  const rowsHtml = rows.map(([k,v])=>`<tr><td style="padding:8px;border:1px solid #ddd;background:#f8f8f8;"><strong>${escapeHtml(k)}</strong></td><td style="padding:8px;border:1px solid #ddd;">${formatValue(v)}</td></tr>`).join("");
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-size:14px;">${rowsHtml}</table>`;
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") || "";
}

async function sendSmtpMail({to,subject,html,attachments}:{to:string;subject:string;html:string;attachments:{name:string;file:File}[]}) {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !SMTP_FROM) throw new Error("SMTP settings are not configured");
  const crlf = "\r\n";
  const boundary = `----=_Part_${randomUUID()}`;
  const messageParts = [
    `From: ${SMTP_FROM}`, `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "", wrapBase64(Buffer.from(html).toString("base64")),
  ];
  for (const {name, file} of attachments) {
    messageParts.push(
      `--${boundary}`, "Content-Type: application/octet-stream",
      `Content-Disposition: attachment; filename="${name}"`,
      "Content-Transfer-Encoding: base64", "", wrapBase64(await fileToBase64(file)),
    );
  }
  messageParts.push(`--${boundary}--`, "");
  const message = messageParts.join(crlf);
  const from = SMTP_FROM.match(/<([^<>]+)>\s*$/)?.[1] || SMTP_FROM;

  await new Promise<void>((resolve,reject)=>{
    let buf = "";
    const socket = SMTP_SECURE ? tls.connect({port: SMTP_PORT, host: SMTP_HOST, servername: SMTP_HOST}) : net.createConnection(SMTP_PORT, SMTP_HOST);
    const fail = (error: Error) => { socket.destroy(); reject(error); };
    const send = (cmd:string) => socket.write(`${cmd}${crlf}`);
    const wait = (code:string, next:()=>void) => {
      const handler = (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const lines = buf.split(crlf);
        buf = lines.pop() || "";
        for (const line of lines) {
          if (!/^\d{3} /.test(line)) continue;
          socket.off("data", handler);
          if (line.startsWith(code + " ")) next();
          else fail(new Error("SMTP rejected command: " + line.slice(0,3)));
          return;
        }
      };
      socket.on("data", handler);
    };

    socket.setTimeout(30000, () => fail(new Error("SMTP timeout")));
    socket.on("error", fail);
    socket.on("close", () => reject(new Error("SMTP connection closed")));
    wait("220", () => {
      send("EHLO localhost");
      wait("250", () => {
        send("AUTH LOGIN");
        wait("334", () => {
          send(Buffer.from(SMTP_USER).toString("base64"));
          wait("334", () => {
            send(Buffer.from(SMTP_PASS).toString("base64"));
            wait("235", () => {
              send(`MAIL FROM:<${from}>`);
              wait("250", () => {
                send(`RCPT TO:<${to}>`);
                wait("250", () => {
                  send("DATA");
                  wait("354", () => {
                    socket.write(`${message}.${crlf}`);
                    wait("250", () => { send("QUIT"); socket.end(); resolve(); });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
}

type LeadVariant = "standard" | "partner";
const partnerVehicleFields = new Set(["vehicleType", "period", "startDate", "plate", "docs"]);

function isISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validatePartnerContact(form: FormData) {
  for (const field of ["contact_firstNameLat", "contact_lastNameLat", "policyholder_pass", "policyholder_address"]) {
    const value = toString(form.get(field));
    if (!value || value.length > 500 || /[<>\u0000-\u001f]/.test(value)) {
      throw new LeadValidationError("Invalid or missing policyholder details");
    }
  }
  if (!/^[A-Za-z\s'-]+$/.test(toString(form.get("contact_firstNameLat"))) ||
      !/^[A-Za-z\s'-]+$/.test(toString(form.get("contact_lastNameLat"))) ||
      !/^[A-Z0-9-]{1,15}$/.test(toString(form.get("policyholder_pass")))) {
    throw new LeadValidationError("Invalid policyholder details");
  }
  const phone = toString(form.get("contact_phone"));
  const email = toString(form.get("contact_email"));
  const birthDate = toString(form.get("policyholder_birthDate"));
  const adultDate = new Date();
  adultDate.setUTCFullYear(adultDate.getUTCFullYear() - 18);
  if (!/^\+\d{5,15}$/.test(phone) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 70 ||
      !isISODate(birthDate) || birthDate > adultDate.toISOString().slice(0, 10) ||
      form.get("termsAccepted") !== "yes" || form.has("policyholder_isCompany") ||
      form.has("company_inn") || form.has("company_ceo_fullName") || form.has("company_ceo_title")) {
    throw new LeadValidationError("Invalid policyholder details or missing consent");
  }
}

export async function submitLead(req: Request, variant: LeadVariant) {
  const isPartner = variant === "partner";
  const traceId = randomUUID();
  let stage: LeadRouteStage = "form_parse";
  let vehicleCount = 0;

  try {
    if (isPartner) {
      const origin = req.headers.get("origin");
      if (!origin || ![new URL(req.url).origin, "https://greencard.agency"].includes(origin)) {
        return NextResponse.json({ ok: false, message: "Invalid request origin", traceId }, { status: 403 });
      }
    }

    const form = await req.formData();
    if (isPartner) validatePartnerContact(form);
    const lang = toString(form.get("lang")) || "en";
    const firstName = toString(form.get("contact_firstNameLat"));
    const lastName = toString(form.get("contact_lastNameLat"));
    const phone = toString(form.get("contact_phone"));
    const email = toString(form.get("contact_email")).toLowerCase();
    const isCompany = form.get("policyholder_isCompany") === "on";
    const birthDate = toString(form.get("policyholder_birthDate"));
    const address = toString(form.get("policyholder_address"));
    const policyholderPass = toString(form.get("policyholder_pass"));
    const companyInn = toString(form.get("company_inn"));
    const attribution = parseAttribution(form, lang);
    if (isPartner) attribution.route = "partner";
    const ceoFullName = toString(form.get("company_ceo_fullName"));
    const ceoTitle = toString(form.get("company_ceo_title"));
    const vehiclesByIdx: Record<string, VehicleInput> = {};
    for (const [key, value] of form.entries()) {
      const match = key.match(/^vehicles\[(\d+)\]\[(\w+)\]$/);
      if (!match) {
        if (isPartner && key.startsWith("vehicles[")) throw new LeadValidationError("Invalid vehicle field");
        continue;
      }
      const [, idx, field] = match;
      if (isPartner && ((field !== "docs" && form.getAll(key).length !== 1) || !partnerVehicleFields.has(field) || (field === "docs" ? !(value instanceof File) : typeof value !== "string"))) {
        throw new LeadValidationError("Invalid partner vehicle field");
      }
      vehiclesByIdx[idx] ||= { countryFrom: "", vehicleType: "", period: "", startDate: "", plate: "", vin: "", brend: "", year: "", engineType: "", engineCapacity: "", vehiclePower: "", powerUnit: "", comment: "", docs: [] };
      if (field === "docs" && value instanceof File) {
        vehiclesByIdx[idx].docs.push(value);
      } else if (typeof value === "string" && isVehicleStringField(field)) {
        vehiclesByIdx[idx][field] = value.trim();
      }
    }
    const vehicles = Object.keys(vehiclesByIdx).sort((a,b)=>Number(a)-Number(b)).map((key)=>vehiclesByIdx[key]).filter((vehicle)=>isPartner || vehicle.plate || vehicle.docs.length > 0);
    vehicleCount = vehicles.length;
    if (!email || !phone || vehicles.length === 0) throw new LeadValidationError("Missing required fields");
    for (const vehicle of vehicles) {
      if (isPartner) {
        if (!Object.hasOwn(periodMap, vehicle.period) || !Object.hasOwn(vehicleTypeMap, vehicle.vehicleType) ||
            !isISODate(vehicle.startDate) || vehicle.startDate < formatDateYYYYMMDD(new Date())) {
          throw new LeadValidationError("Invalid insurance date, period or vehicle type");
        }
      } else {
        mapPeriod(vehicle.period);
        if (!countryMap[vehicle.countryFrom]) throw new LeadValidationError("Unsupported vehicle registration country");
        if (multilateralAgreementCountries.has(vehicle.countryFrom)) throw new LeadValidationError("Frontier insurance is not available for the selected vehicle registration country");
      }
      if (!platePattern.test(vehicle.plate)) throw new LeadValidationError("Vehicle registration plate must contain 4 to 9 permitted characters and must not contain Q");
    }
    const attachments: {name:string;file:File}[] = [];
    let totalBytes = 0;
    for (const [index, vehicle] of vehicles.entries()) {
      if (!vehicle.docs.length) throw new LeadValidationError("Vehicle registration documents are required");
      for (const [fileIndex, file] of vehicle.docs.entries()) {
        if (!file.size || !(file.type.startsWith("image/") || file.type === "application/pdf")) {
          throw new LeadValidationError("Only non-empty image or PDF documents are accepted");
        }
        totalBytes += file.size;
        if (file.size > 10 * 1024 * 1024 || totalBytes > 20 * 1024 * 1024) {
          return NextResponse.json({ok:false, message:"Attached files are too large", traceId}, {status:413});
        }
        attachments.push({name:`vehicle-${index + 1}-${vehicle.plate}-${fileIndex + 1}-${normalizeAttachmentFileName(file.name)}`, file});
      }
    }
    stage = "contact_lookup";
    const duplicateResult = await bx("crm.duplicate.findbycomm", { type: "EMAIL", values: [email] });
    stage = "contact_upsert";
    const contactFields = {
      NAME: firstName, LAST_NAME: lastName,
      PHONE: [{ VALUE: phone, VALUE_TYPE: "WORK" }],
      EMAIL: [{ VALUE: email, VALUE_TYPE: "WORK" }],
      UF_CRM_1753957395750: langToComm[lang] || "3953",
      UF_CRM_CONTACT_1686145698592: policyholderPass,
      ...(isCompany ? {} : { BIRTHDATE: birthDate, ADDRESS: address }),
    };
    const existingContactId = getContactIdFromDuplicateResult(duplicateResult);
    let contactId: number;
    if (existingContactId) {
      contactId = existingContactId;
      await bx("crm.contact.update", { id: contactId, fields: contactFields });
    } else {
      contactId = getCreatedId(await bx("crm.contact.add", { fields: contactFields }));
    }

    let companyId = 1817;
    if (isCompany) {
      stage = "company_upsert";
      const companyList = await bx("crm.company.list", { filter: { UF_CRM_COMPANY_1692911328252: companyInn }, select: ["ID"], start: -1 });
      const companyFields = {
        TITLE: companyInn ? `Company ${companyInn}` : `Company ${lastName} ${firstName}`.trim(),
        UF_CRM_COMPANY_1692911328252: companyInn,
        UF_CRM_1709019759168: ceoFullName,
        UF_CRM_1709019814756: ceoTitle,
      };
      const existingCompanyId = getIdFromFirstItem(companyList);
      if (existingCompanyId) {
        companyId = existingCompanyId;
        await bx("crm.company.update", { id: companyId, fields: companyFields });
      } else {
        companyId = getCreatedId(await bx("crm.company.add", { fields: companyFields }));
      }
    }

    const dealIds: number[] = [];
    let hasFileProcessingIssue = false;
    stage = "deal_upsert";
    for (const [index, vehicle] of vehicles.entries()) {
      const docs: BitrixFileValue[] = [];
      for (const [fileIndex, file] of vehicle.docs.entries()) {
        docs.push({ fileData: [`vehicle-${index + 1}-${vehicle.plate}-${fileIndex + 1}-${normalizeAttachmentFileName(file.name)}`, await fileToBase64(file)] });
      }
      const fields = {
        TITLE: `Lead ${lastName} ${firstName} ${vehicle.plate}`.trim(),
        CONTACT_ID: contactId, COMPANY_ID: companyId,
        ...(!isPartner ? { UF_CRM_1686152306664: countryMap[vehicle.countryFrom] || "411" } : {}),
        UF_CRM_1686152567597: vehicleTypeMap[vehicle.vehicleType] || "127",
        UF_CRM_1686152209741: mapPeriod(vehicle.period),
        UF_CRM_1686152149204: vehicle.startDate,
        UF_CRM_1686152485641: vehicle.plate,
        ...(!isPartner ? {
          UF_CRM_1686152659867: vehicle.vin,
          UF_CRM_1686152515152: vehicle.brend,
          UF_CRM_1686152614718: vehicle.year ? Number(vehicle.year) : "",
          UF_CRM_1686152745455: engineTypeMap[vehicle.engineType] || "",
          UF_CRM_1686152831791: vehicle.engineCapacity ? Number(vehicle.engineCapacity) : "",
          UF_CRM_1686152861297: vehicle.vehiclePower ? Number(vehicle.vehiclePower) : "",
          UF_CRM_1686152902186: powerUnitMap[vehicle.powerUnit] || "",
        } : {}),
        COMMENTS: appendAttributionComment(isPartner ? "Заявка партнёра. Проверьте страну регистрации, возможность оформления и остальные данные ТС по техпаспорту." : vehicle.comment, attribution),
        UF_CRM_1693578066803: "401",
        UF_CRM_1686682902533: "813",
        UF_CRM_1690539097: "425",
        UF_CRM_1700656576088: "",
        UF_CRM_1686683031442: "231",
      };
      let dealId: number;
      try {
        dealId = getCreatedId(await bx("crm.deal.add", { fields: { ...fields, UF_CRM_1686154280439: docs } }));
      } catch (error) {
        if (!(error instanceof BitrixIntegrationError) || !error.confirmedRejection) throw error;
        await safeWriteLeadLog("ERROR", "Bitrix rejected files during deal add", { traceId, stage, docsCount: docs.length });
        dealId = getCreatedId(await bx("crm.deal.add", { fields }));
        hasFileProcessingIssue = true;
      }
      dealIds.push(dealId);
    }

    // The CRM is authoritative; mail is a supplementary report, never a second import.
    if (DEAL_REPORT_EMAIL_TO) {
      stage = "smtp_report";
      const sections = vehicles.map((vehicle, index) => buildVehicleEmailSection({ dealId: dealIds[index], contactId, companyId, traceId, attribution, lang, firstName, lastName, phone, email, isCompany, birthDate, address, policyholderPass, companyInn, ceoFullName, ceoTitle, vehicle })).join("<hr>");
      const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#333"><h1>Заявка зарегистрирована в Битрикс24</h1>${sections}</body></html>`;
      try {
        await sendSmtpMail({ to: DEAL_REPORT_EMAIL_TO, subject: `Сделки #${dealIds.join(", #")}`, html, attachments });
      } catch {
        await safeWriteLeadLog("ERROR", "SMTP report failed after CRM success", { traceId, stage });
      }
    }
    await safeWriteLeadLog("INFO", "Lead submit completed", { traceId, stage: "deal_upsert", vehicles: vehicleCount, docsCount: attachments.length, partialSuccess: hasFileProcessingIssue });
    return NextResponse.json({ ok: true, partialSuccess: hasFileProcessingIssue, traceId });
  } catch (error) {
    const isValidationError = error instanceof LeadValidationError;
    const status = isValidationError ? 400 : error instanceof BitrixIntegrationError ? 502 : 500;
    const message = isValidationError ? toErrorMessage(error) : error instanceof BitrixIntegrationError ? "CRM integration is temporarily unavailable" : "Lead submit failed";
    await safeWriteLeadLog("ERROR", "Lead submit failed", { traceId, stage, vehicles: vehicleCount, ...(error instanceof BitrixIntegrationError ? { reason: error.reason } : {}) });
    return NextResponse.json({ ok: false, message, traceId }, { status });
  }
}
