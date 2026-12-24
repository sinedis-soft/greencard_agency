import { submitLead } from "../lead/handler";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return submitLead(req, "partner");
}
