import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { serializeStaffBids } from "@/lib/bids";
import { renderBidLogPdf, bidLogRows } from "@/lib/bid-log-pdf";
import { buildXlsx } from "@/lib/xlsx";
import { localized, slugify } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  const format = request.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";

  const auction = await db.auction.findUnique({
    where: { id },
    select: { title: true, make: true, model: true, regNumber: true },
  });
  if (!auction) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const [bids, settings] = await Promise.all([
    serializeStaffBids(id),
    getSettings(),
  ]);

  const title = localized(auction.title, "et") || `${auction.make} ${auction.model}`.trim();
  const base = `pakkumised-${slugify(title) || "oksjon"}`;

  if (format === "pdf") {
    const pdf = await renderBidLogPdf(bids, {
      title,
      regNumber: auction.regNumber,
      make: auction.make,
      model: auction.model,
      businessName: settings.business_name ?? "",
    });
    return new NextResponse(pdf as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${base}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const xlsx = buildXlsx("Pakkumised", bidLogRows(bids));
  return new NextResponse(xlsx as unknown as BodyInit, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${base}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
