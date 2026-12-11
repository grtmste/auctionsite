import type { Prisma } from "@prisma/client";

export interface SettleResult {
  finalPrice: number;
  finalTopUserId: string | null;
  /** Bids the engine placed on bidders' behalf, in the order placed. */
  placed: { userId: string; amount: number }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * eBay-style proxy bidding for fixed-step auctions.
 *
 * Assumes the caller already holds a `FOR UPDATE` lock on the auction row.
 * Repeatedly places the minimum winning step bid on behalf of the auto-bidder
 * with the highest hidden maximum, until no auto-bidder (other than the current
 * top holder) can still beat the standing price within their limit. The result
 * is the same converged state as classic proxy bidding: the highest maximum
 * wins at one increment above the next-highest competing maximum.
 */
export async function settleAutoBids(
  tx: Prisma.TransactionClient,
  auctionId: string
): Promise<SettleResult> {
  const placed: { userId: string; amount: number }[] = [];

  for (let i = 0; i < 2000; i++) {
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: {
        currentBid: true,
        startingPrice: true,
        bidIncrement: true,
        reservePrice: true,
        status: true,
      },
    });
    if (!auction || auction.status !== "ACTIVE") break;

    const requiredNext = round2(
      (auction.currentBid ?? auction.startingPrice) + auction.bidIncrement
    );

    const top = await tx.bid.findFirst({
      where: { auctionId },
      orderBy: { amount: "desc" },
      select: { userId: true },
    });
    const topUserId = top?.userId ?? null;

    // The current top holder's own proxy limit (if they are an auto-bidder),
    // used to resolve ties in their favour when they committed earlier.
    const topAuto = topUserId
      ? await tx.autoBid.findUnique({
          where: { auctionId_userId: { auctionId, userId: topUserId } },
          select: { maxAmount: true, createdAt: true },
        })
      : null;

    const candidates = await tx.autoBid.findMany({
      where: {
        auctionId,
        maxAmount: { gte: requiredNext },
        ...(topUserId ? { userId: { not: topUserId } } : {}),
      },
      orderBy: [{ maxAmount: "desc" }, { createdAt: "asc" }],
      take: 1,
    });
    if (candidates.length === 0) break;
    const winner = candidates[0];

    // Tie rule: when a challenger's limit only equals the incumbent's and the
    // incumbent committed first, the incumbent keeps the lot. Stop before the
    // challenger would take the top at that shared ceiling.
    if (
      topAuto &&
      Math.abs(winner.maxAmount - topAuto.maxAmount) < 0.001 &&
      topAuto.createdAt < winner.createdAt &&
      requiredNext >= winner.maxAmount - 0.001
    ) {
      break;
    }

    // The auto-bidder must still be allowed to bid; drop stale limits.
    const u = await tx.user.findUnique({
      where: { id: winner.userId },
      select: { disabled: true, blacklisted: true, emailVerified: true },
    });
    if (!u || u.disabled || u.blacklisted || !u.emailVerified) {
      await tx.autoBid.delete({ where: { id: winner.id } });
      continue;
    }

    await tx.bid.create({
      data: { auctionId, userId: winner.userId, amount: requiredNext },
    });
    await tx.auction.update({
      where: { id: auctionId },
      data: {
        currentBid: requiredNext,
        reserveMet: !auction.reservePrice || requiredNext >= auction.reservePrice,
      },
    });
    placed.push({ userId: winner.userId, amount: requiredNext });
  }

  const auction = await tx.auction.findUnique({
    where: { id: auctionId },
    select: { currentBid: true, startingPrice: true },
  });
  const top = await tx.bid.findFirst({
    where: { auctionId },
    orderBy: { amount: "desc" },
    select: { userId: true },
  });

  return {
    finalPrice: auction?.currentBid ?? auction?.startingPrice ?? 0,
    finalTopUserId: top?.userId ?? null,
    placed,
  };
}
