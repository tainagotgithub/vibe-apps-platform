import { NextRequest, NextResponse } from "next/server";
import { getApp, canView } from "@/lib/catalog";
import { currentUser } from "@/lib/iap";
import { isAdmin } from "@/lib/admins";
import { getLogs } from "@/lib/logs";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const name = req.nextUrl.searchParams.get("name") ?? "";
  const minutes = Math.min(Number(req.nextUrl.searchParams.get("minutes")) || 30, 1440);

  try {
    const user = await currentUser();
    const app = await getApp(name);
    // 404 (not 403) on purpose: existence of the app isn't leaked either.
    if (!app || (!canView(app.spec, user) && !isAdmin(user))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const lines = await getLogs(app.spec.namespace, minutes);
    return NextResponse.json({ lines });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "error" },
      { status: 500 }
    );
  }
}
