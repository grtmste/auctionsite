"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Gavel, Globe, Phone, TriangleAlert, Zap } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, formatDateTime, cn } from "@/lib/utils";
import { getPusherClient } from "@/lib/pusher-client";
import { CountdownTimer } from "./countdown-timer";
import { StatusBadge } from "./status-badge";
import type { AuctionStatus } from "@prisma/client";

export interface SerializedBid {
  id: string;
  initials: string;
  amount: number;
  createdAt: string;
  channel: "WEB" | "PHONE";
}

interface BidPanelProps {
  auction: {
    id: string;
    slug: string;
    status: AuctionStatus;
    currentBid: number | null;
    startingPrice: number;
    bidIncrement: number;
    finalPrice: number | null;
    auctionEnd: string;
    reserveMet: boolean;
    phoneAuctionActive: boolean;
  };
  bids: SerializedBid[];
  viewer: { loggedIn: boolean; verified: boolean; userId?: string };
  /** The current user's standing proxy-bid maximum for this auction, if any. */
  autoBidMax?: number | null;
}

export function BidPanel({
  auction,
  bids: initialBids,
  viewer,
  autoBidMax = null,
}: BidPanelProps) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();

  const [status, setStatus] = useState(auction.status);
  const [currentBid, setCurrentBid] = useState(auction.currentBid);
  const [bids, setBids] = useState(initialBids);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Proxy (auto) bidding: the user's hidden maximum limit.
  const [autoMax, setAutoMax] = useState<number | null>(autoBidMax);
  const [autoInput, setAutoInput] = useState("");
  const [autoBusy, setAutoBusy] = useState(false);

  // Bids advance in fixed steps set by the admin
  const nextBid = (currentBid ?? auction.startingPrice) + auction.bidIncrement;
  const isActive = status === "ACTIVE";
  const isPhone = status === "PHONE_AUCTION";

  // Real-time updates: instant via Pusher when configured, plus polling
  // (10 s without Pusher, 30 s safety net with it) so the current bid and
  // history always refresh automatically for everyone watching
  useEffect(() => {
    const pusher = getPusherClient();
    let channel: ReturnType<NonNullable<typeof pusher>["subscribe"]> | null = null;

    if (pusher) {
      channel = pusher.subscribe(`auction-${auction.id}`);
      channel.bind(
        "bid-placed",
        (data: { amount: number; bids: SerializedBid[] }) => {
          setCurrentBid(data.amount);
          if (data.bids) setBids(data.bids);
        }
      );
      channel.bind("auction-ended", () => {
        setStatus("ENDED");
        router.refresh();
      });
      channel.bind("phone-auction-started", () => {
        setStatus("PHONE_AUCTION");
        router.refresh();
      });
    }

    let lastStatus = auction.status;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/auction-state/${auction.id}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data: {
          status: AuctionStatus;
          currentBid: number | null;
          bids: SerializedBid[];
        } = await res.json();
        setCurrentBid(data.currentBid);
        setBids(data.bids);
        if (data.status !== lastStatus) {
          lastStatus = data.status;
          setStatus(data.status);
          router.refresh();
        }
      } catch {
        // transient network error — next tick will retry
      }
    };
    const interval = setInterval(poll, pusher ? 30_000 : 10_000);

    return () => {
      if (pusher && channel) {
        channel.unbind_all();
        pusher.unsubscribe(`auction-${auction.id}`);
      }
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auction.id]);

  function handleExpire() {
    // Reflect the transition immediately so the phone-auction message (or ended
    // state) shows the moment the timer hits zero; the delayed refresh lets the
    // server pass the end time, run the transition and render the top banner.
    setStatus(auction.phoneAuctionActive ? "PHONE_AUCTION" : "ENDED");
    setTimeout(() => router.refresh(), 2500);
  }

  async function placeBid() {
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/bids", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auctionId: auction.id, amount: nextBid }),
      });
      const data = await res.json();
      if (!res.ok) {
        const text =
          data.error === "BID_STEP"
            ? t("bid.bidStep", {
                amount: formatCurrency(data.requiredBid ?? nextBid),
              })
            : data.error === "YOU_ARE_HIGHEST"
              ? t("bid.youAreHighest")
              : data.error === "NOT_ACTIVE"
                ? t("bid.auctionNotActive")
                : data.error === "NOT_VERIFIED"
                  ? t("bid.verifyToBid")
                  : t("bid.bidError");
        setMessage({ type: "error", text });
        // Refresh local state so the button shows the right next amount
        if (data.requiredBid) setCurrentBid(data.requiredBid - auction.bidIncrement);
      } else {
        setCurrentBid(data.amount);
        if (data.bids) setBids(data.bids);
        setMessage({ type: "success", text: t("bid.bidSuccess") });
      }
    } catch {
      setMessage({ type: "error", text: t("bid.bidError") });
    } finally {
      setSubmitting(false);
    }
  }

  async function saveAutoBid() {
    const max = Number(autoInput.replace(",", "."));
    if (!Number.isFinite(max) || max <= 0) {
      setMessage({ type: "error", text: t("bid.autoBidTooLow", { amount: formatCurrency(nextBid) }) });
      return;
    }
    setMessage(null);
    setAutoBusy(true);
    try {
      const res = await fetch("/api/autobid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auctionId: auction.id, maxAmount: max }),
      });
      const data = await res.json();
      if (!res.ok) {
        const text =
          data.error === "MAX_TOO_LOW"
            ? t("bid.autoBidTooLow", { amount: formatCurrency(data.minMax ?? nextBid) })
            : data.error === "NOT_ACTIVE"
              ? t("bid.auctionNotActive")
              : data.error === "NOT_VERIFIED"
                ? t("bid.verifyToBid")
                : t("bid.autoBidError");
        setMessage({ type: "error", text });
        return;
      }
      setAutoMax(data.maxAmount);
      setAutoInput("");
      if (typeof data.amount === "number") setCurrentBid(data.amount);
      if (data.bids) setBids(data.bids);
      setMessage({ type: "success", text: t("bid.autoBidSaved") });
    } catch {
      setMessage({ type: "error", text: t("bid.autoBidError") });
    } finally {
      setAutoBusy(false);
    }
  }

  async function cancelAutoBid() {
    setMessage(null);
    setAutoBusy(true);
    try {
      const res = await fetch("/api/autobid", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auctionId: auction.id }),
      });
      if (!res.ok) {
        setMessage({ type: "error", text: t("bid.autoBidError") });
        return;
      }
      setAutoMax(null);
      setMessage({ type: "success", text: t("bid.autoBidRemoved") });
    } catch {
      setMessage({ type: "error", text: t("bid.autoBidError") });
    } finally {
      setAutoBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-border bg-surface p-5">
        <div className="flex items-center justify-between">
          <StatusBadge status={status} />
          {isActive && (
            <CountdownTimer endsAt={auction.auctionEnd} onExpire={handleExpire} />
          )}
        </div>

        <div className="mt-5">
          <p className="text-sm text-muted">
            {currentBid != null
              ? isActive || isPhone
                ? t("auction.currentBid")
                : t("auction.bestBid")
              : t("auction.startingPrice")}
          </p>
          <p className="mt-1 font-heading text-4xl font-bold text-primary">
            {formatCurrency(currentBid ?? auction.startingPrice)}
          </p>
          {!isActive && !isPhone && auction.finalPrice == null && currentBid != null && !auction.reserveMet && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-warning">
              <TriangleAlert className="h-4 w-4" />
              {t("auction.reserveNotMet")}
            </p>
          )}
        </div>

        {/* During a phone auction there is no fixed public end time — the
            admin closes it manually once the winning offer is confirmed. */}
        {isActive && (
          <p className="mt-3 text-xs text-muted">
            {t("auction.endsAt")}: {formatDateTime(auction.auctionEnd, locale)}
          </p>
        )}
        {isPhone && (
          <div className="mt-3 rounded-md border border-warning/40 bg-warning/10 p-3">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-warning">
              <Phone className="h-4 w-4" />
              {t("auction.phoneAuctionBanner")}
            </p>
            <p className="mt-1 text-xs text-warning/80">{t("auction.phoneAuctionNote")}</p>
          </div>
        )}
        {!isActive && !isPhone && (
          <p className="mt-3 text-xs text-muted">
            {t("auction.endedAt")}: {formatDateTime(auction.auctionEnd, locale)}
          </p>
        )}

        {/* Fixed-step bid button */}
        {isActive && (
          <div className="mt-5 border-t border-border pt-5">
            {!viewer.loggedIn ? (
              <Link href="/logi-sisse">
                <Button className="w-full" size="lg">
                  {t("bid.loginToBid")}
                </Button>
              </Link>
            ) : !viewer.verified ? (
              <div className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm text-warning">
                {t("bid.verifyToBid")}
              </div>
            ) : (
              <div className="space-y-3">
                <Button
                  size="lg"
                  className="w-full"
                  disabled={submitting}
                  onClick={placeBid}
                >
                  <Gavel className="h-4 w-4" />
                  {t("bid.placeBidAmount", { amount: formatCurrency(nextBid) })}
                </Button>
                <p className="text-center text-xs text-muted">
                  {t("bid.stepInfo", {
                    step: formatCurrency(auction.bidIncrement),
                  })}
                </p>
                <p className="text-center text-xs text-muted">{t("bid.mustBe18")}</p>

                {/* Proxy (automatic) bidding with a hidden maximum limit */}
                <div className="mt-2 rounded-md border border-border bg-background p-3">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <Zap className="h-4 w-4 text-primary" />
                    {t("bid.autoBidTitle")}
                  </p>
                  <p className="mt-1 text-xs text-muted">{t("bid.autoBidHelp")}</p>

                  {autoMax != null && (
                    <p className="mt-2 rounded bg-primary/10 px-2 py-1 text-sm font-medium text-primary">
                      {t("bid.autoBidActive", { amount: formatCurrency(autoMax) })}
                    </p>
                  )}

                  <div className="mt-2 space-y-2">
                    <Label htmlFor="autoMax" className="text-xs">
                      {t("bid.autoBidMaxLabel")}
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="autoMax"
                        type="number"
                        inputMode="decimal"
                        min={nextBid}
                        step="1"
                        placeholder={String(nextBid)}
                        value={autoInput}
                        onChange={(e) => setAutoInput(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={autoBusy || autoInput.trim() === ""}
                        onClick={saveAutoBid}
                      >
                        {autoMax != null ? t("bid.autoBidUpdate") : t("bid.autoBidSet")}
                      </Button>
                    </div>
                    {autoMax != null && (
                      <button
                        type="button"
                        onClick={cancelAutoBid}
                        disabled={autoBusy}
                        className="text-xs text-muted underline hover:text-primary disabled:opacity-50"
                      >
                        {t("bid.autoBidCancel")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {message && (
              <p
                className={cn(
                  "mt-3 rounded-md p-2.5 text-sm",
                  message.type === "success"
                    ? "bg-success/10 text-success"
                    : "bg-primary/10 text-primary"
                )}
              >
                {message.text}
              </p>
            )}
          </div>
        )}

        {isPhone && (
          <div className="mt-5 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm text-warning">
            {t("auction.phoneAuctionNote")}
          </div>
        )}
      </div>

      {/* Bid history (web + phone) */}
      <div className="rounded-lg border border-border bg-surface">
        <h3 className="border-b border-border px-5 py-3 font-heading font-semibold">
          {t("auction.bidHistory")}
        </h3>
        {bids.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">{t("auction.noBids")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-2.5 font-medium">{t("auction.bidder")}</th>
                <th className="px-4 py-2.5 font-medium">{t("auction.amount")}</th>
                <th className="px-4 py-2.5 font-medium">{t("auction.channel")}</th>
                <th className="px-4 py-2.5 font-medium">{t("auction.time")}</th>
              </tr>
            </thead>
            <tbody>
              {bids.map((bid, index) => (
                <tr key={bid.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-2.5 font-medium">{bid.initials}</td>
                  <td
                    className={cn(
                      "px-4 py-2.5 font-semibold",
                      index === 0 ? "text-success" : "text-foreground"
                    )}
                  >
                    {formatCurrency(bid.amount)}
                  </td>
                  <td className="px-4 py-2.5">
                    {bid.channel === "PHONE" ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
                        <Phone className="h-3 w-3" />
                        {t("auction.channelPhone")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-muted">
                        <Globe className="h-3 w-3" />
                        {t("auction.channelWeb")}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted">
                    {formatDateTime(bid.createdAt, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
