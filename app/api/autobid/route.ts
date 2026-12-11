import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { triggerAuctionEvent } from "@/lib/pusher";
import { sendOutbidEmail } from "@/lib/email";
import { localized } from "@/lib/utils";
import { serializePublicBids } from "@/lib/bids";
import { settleAutoBids } from "@/lib/autobid";

export const dynamic = "force-dynamic";

const round2 = (n: number) => Math.round(n * 100) / 100;

const setSchema = z.object({
  auctionId: z.string().min(1),
  maxAmount: z.number().positive().finite(),
});

const cancelSchema = z.object({
  auctionId: z.string().min(1),
});

class AutoBidError extends Error {
  constructor(
    public code: string,
    public status: number,
    public extra: Record<string, unknown> = {}
  ) {
    super(code);
  }
}

/** Set (or update) the current user's maximum proxy-bid limit for an auction. */
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const user = await db.user.findUnique({ where: { id: session.user.id } });
  if (!user || user.disabled || user.blacklisted) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  if (!user.emailVerified) {
    return NextResponse.json({ error: "NOT_VERIFIED" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = setSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID" }, { status: 400 });
  }
  const { auctionId } = parsed.data;
  const maxAmount = round2(parsed.data.maxAmount);

  try {
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Auction" WHERE id = ${auctionId} FOR UPDATE`;
      const auction = await tx.auction.findUnique({
        where: { id: auctionId },
        include: {
          bids: {
            orderBy: { amount: "desc" },
            take: 1,
            include: { user: { select: { id: true, email: true } } },
          },
        },
      });
      if (!auction) throw new AutoBidError("NOT_FOUND", 404);

      const now = new Date();
      if (
        auction.status !== "ACTIVE" ||
        auction.auctionStart > now ||
        auction.auctionEnd <= now
      ) {
        throw new AutoBidError("NOT_ACTIVE", 409);
      }

      const previousTop = auction.bids[0] ?? null;
      const isTopHolder = previousTop?.user.id === user.id;
      const increment = auction.bidIncrement;
      const basePrice = auction.currentBid ?? auction.startingPrice;
      // A limit must at least cover the next valid step (unless the bidder
      // already holds the top bid, in which case it must cover the standing
      // price so the proxy can keep defending it).
      const minMax = isTopHolder ? basePrice : round2(basePrice + increment);
      if (maxAmount < minMax - 0.001) {
        throw new AutoBidError("MAX_TOO_LOW", 409, { minMax });
      }

      await tx.autoBid.upsert({
        where: { auctionId_userId: { auctionId, userId: user.id } },
        create: { auctionId, userId: user.id, maxAmount },
        update: { maxAmount },
      });

      const settled = await settleAutoBids(tx, auctionId);

      return {
        auction,
        previousTop,
        finalPrice: settled.finalPrice,
        finalTopUserId: settled.finalTopUserId,
        placedCount: settled.placed.length,
      };
    });

    const serialized = await serializePublicBids(auctionId);

    if (result.placedCount > 0) {
      await triggerAuctionEvent(auctionId, "bid-placed", {
        amount: result.finalPrice,
        nextBid: result.finalPrice + result.auction.bidIncrement,
        bids: serialized,
      });

      const { auction, previousTop } = result;
      if (previousTop && previousTop.user.id !== result.finalTopUserId) {
        await sendOutbidEmail(
          previousTop.user.email,
          localized(auction.title, "et"),
          result.finalPrice,
          auction.slug
        );
      }
    }

    return NextResponse.json({
      ok: true,
      maxAmount,
      amount: result.finalPrice,
      nextBid: result.finalPrice + result.auction.bidIncrement,
      youAreTop: result.finalTopUserId === user.id,
      bids: serialized,
    });
  } catch (error) {
    if (error instanceof AutoBidError) {
      return NextResponse.json(
        { error: error.code, ...error.extra },
        { status: error.status }
      );
    }
    console.error("Auto-bid failed", error);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

/** Remove the current user's proxy-bid limit (already-placed bids stand). */
export async function DELETE(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = cancelSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID" }, { status: 400 });
  }

  await db.autoBid
    .delete({
      where: {
        auctionId_userId: {
          auctionId: parsed.data.auctionId,
          userId: session.user.id,
        },
      },
    })
    .catch(() => null);

  return NextResponse.json({ ok: true });
}
