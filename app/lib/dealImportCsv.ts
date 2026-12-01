import { getLeadFormDictionary } from "../dictionaries/leadForm";

type Vehicle = {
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
};

type Application = {
  traceId: string;
  lang: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  isCompany: boolean;
  birthDate: string;
  address: string;
  policyholderPass: string;
  companyInn: string;
  ceoFullName: string;
  ceoTitle: string;
  attribution: Partial<Record<string, string>>;
  vehicles: Vehicle[];
};

// Exact, non-duplicate column names in the supplied Bitrix24 deal import template.
// Unused columns (including two headers not representable in Windows-1251) are omitted.
export const dealImportHeaders = [
  "Название", "Контакт", "Стадия", "Тип сделки", "Комментарий",
  "UTM Source", "UTM Medium", "UTM Campaign", "UTM Content", "UTM Term",
  "Начало действия страховки", "Срок страхования (коридор)",
  "Страна регистрации транспортного средства", "Госномер транспортного средства",
  "Марка и модель транспортного средства", "Тип транспортного стредства",
  "Год выпуска транспортного средства", "Номер VIN (шасси)", "Тип топлива",
  "Объем двигателя (в санциметрах кубических)", "Мощность двигателя", "Величина измерения мощности",
] as const;

const options = getLeadFormDictionary("ru").policy.options;
const countryNames = new Intl.DisplayNames(["ru"], { type: "region" });
const countryOverrides: Record<string, string> = { OTHER: "Другая", GE: "Грузия", BY: "Беларусь" };

function optionLabel(values: { value: string; label: string }[], value: string) {
  return values.find(option => option.value === value)?.label || value;
}

function localDate(value: string) {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3.$2.$1");
}

// Reverse the platform decoder to encode real Windows-1251 without a new dependency.
const cp1251 = new Map<string, number>();
const decoder = new TextDecoder("windows-1251");
for (let byte = 0; byte <= 255; byte++) {
  if (byte !== 0x98) cp1251.set(decoder.decode(Uint8Array.of(byte)), byte);
}

function encodeWindows1251(text: string): Uint8Array<ArrayBuffer> {
  const bytes: number[] = [];
  for (const char of text) {
    const byte = cp1251.get(char);
    if (byte !== undefined) {
      bytes.push(byte);
    } else {
      // Latin accents may be transliterated; other characters remain identifiable.
      // The email body retains the complete original Unicode application.
      const latin = char.normalize("NFKD").replace(/\p{M}/gu, "");
      const fallback = /^[A-Za-z]+$/.test(latin) ? latin : `[U+${char.codePointAt(0)!.toString(16).toUpperCase()}]`;
      for (const letter of fallback) bytes.push(cp1251.get(letter)!);
    }
  }
  return Uint8Array.from(bytes);
}

function csvCell(value: string) {
  // Keep spreadsheet programs from interpreting customer-provided text as formulas.
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function makeDealImportCsv(application: Application): Uint8Array<ArrayBuffer> {
  const { attribution } = application;
  const name = [application.firstName, application.lastName].filter(Boolean).join(" ");
  const rows = application.vehicles.map(vehicle => {
    const comments = [
      `Номер заявки: ${application.traceId}`,
      `Телефон: ${application.phone}`,
      `Email: ${application.email}`,
      `Язык: ${application.lang}`,
      `Страхователь: ${application.isCompany ? "юридическое лицо" : "физическое лицо"}`,
      application.birthDate && `Дата рождения: ${localDate(application.birthDate)}`,
      application.address && `Адрес: ${application.address}`,
      application.policyholderPass && `Паспорт: ${application.policyholderPass}`,
      application.companyInn && `ИНН: ${application.companyInn}`,
      application.ceoFullName && `ФИО директора: ${application.ceoFullName}`,
      application.ceoTitle && `Должность директора: ${application.ceoTitle}`,
      vehicle.comment && `Комментарий клиента: ${vehicle.comment}`,
      ...Object.entries(attribution).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`),
    ].filter(Boolean).join("\r\n");
    const values: Record<(typeof dealImportHeaders)[number], string> = {
      "Название": `Lead ${application.lastName} ${application.firstName} ${vehicle.plate}`.trim(),
      "Контакт": name,
      "Стадия": "Новая",
      "Тип сделки": "Продажа",
      "Комментарий": comments,
      "UTM Source": attribution.utm_source || "",
      "UTM Medium": attribution.utm_medium || "",
      "UTM Campaign": attribution.utm_campaign || "",
      "UTM Content": attribution.utm_content || "",
      "UTM Term": attribution.utm_term || "",
      "Начало действия страховки": localDate(vehicle.startDate),
      "Срок страхования (коридор)": optionLabel(options.periods, vehicle.period),
      "Страна регистрации транспортного средства": countryOverrides[vehicle.countryFrom] || (vehicle.countryFrom.length === 2 ? countryNames.of(vehicle.countryFrom) || vehicle.countryFrom : vehicle.countryFrom),
      "Госномер транспортного средства": vehicle.plate,
      "Марка и модель транспортного средства": vehicle.brend,
      "Тип транспортного стредства": optionLabel(options.vehicleTypes, vehicle.vehicleType),
      "Год выпуска транспортного средства": vehicle.year,
      "Номер VIN (шасси)": vehicle.vin,
      "Тип топлива": optionLabel(options.engineTypes, vehicle.engineType),
      "Объем двигателя (в санциметрах кубических)": vehicle.engineCapacity,
      "Мощность двигателя": vehicle.vehiclePower,
      "Величина измерения мощности": optionLabel(options.powerUnits, vehicle.powerUnit),
    };
    return dealImportHeaders.map(header => csvCell(values[header])).join(";");
  });
  return encodeWindows1251([dealImportHeaders.map(csvCell).join(";"), ...rows].join("\r\n") + "\r\n");
}
