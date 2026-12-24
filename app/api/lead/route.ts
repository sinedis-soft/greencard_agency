import { submitLead } from "./handler";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return submitLead(req, "standard");
}
