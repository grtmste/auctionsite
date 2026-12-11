import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  renderToBuffer,
} from "@react-pdf/renderer";
import type { StaffBid } from "@/lib/bids";

const ORANGE = "#e8830c";
const DARK = "#1c1c1e";
const MUTED = "#6b7280";
const BORDER = "#e5e7eb";

const styles = StyleSheet.create({
  page: {
    paddingTop: 36,
    paddingBottom: 48,
    paddingHorizontal: 36,
    fontSize: 8.5,
    fontFamily: "Helvetica",
    color: DARK,
    lineHeight: 1.35,
  },
  title: { fontSize: 15, fontFamily: "Helvetica-Bold", color: ORANGE },
  subtitle: { fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 4 },
  meta: { fontSize: 8.5, color: MUTED, marginTop: 2 },
  table: { marginTop: 16, borderTopWidth: 1, borderTopColor: DARK },
  th: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: DARK,
    paddingVertical: 5,
    fontFamily: "Helvetica-Bold",
    fontSize: 7.5,
    textTransform: "uppercase",
  },
  tr: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: BORDER,
    paddingVertical: 4,
  },
  trPhone: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: BORDER,
    paddingVertical: 4,
    backgroundColor: "#faf6f0",
  },
  cRank: { width: "6%" },
  cName: { width: "22%" },
  cEmail: { width: "22%" },
  cPhone: { width: "16%" },
  cChan: { width: "10%" },
  cStatus: { width: "12%" },
  cAmount: { width: "12%", textAlign: "right", fontFamily: "Helvetica-Bold" },
  footer: {
    position: "absolute",
    bottom: 22,
    left: 36,
    right: 36,
    borderTopWidth: 0.5,
    borderTopColor: BORDER,
    paddingTop: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: MUTED,
  },
});

const eur = (n: number) =>
  new Intl.NumberFormat("et-EE", { minimumFractionDigits: 2 }).format(n) + " €";

const dateTimeEt = (iso: string) =>
  new Intl.DateTimeFormat("et-EE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Tallinn",
  }).format(new Date(iso));

const CHANNEL_LABEL: Record<StaffBid["channel"], string> = {
  WEB: "Online",
  PHONE: "Telefon",
};

const STATUS_LABEL: Record<NonNullable<StaffBid["status"]>, string> = {
  CONTACTED: "Kontakteeritud",
  CONFIRMED: "Kinnitatud",
  DECLINED: "Loobus",
  NO_ANSWER: "Ei vastanud",
};

export interface BidLogPdfMeta {
  title: string;
  regNumber: string | null;
  make: string;
  model: string;
  businessName: string;
}

function BidLogDocument({ bids, meta }: { bids: StaffBid[]; meta: BidLogPdfMeta }) {
  const generated = new Intl.DateTimeFormat("et-EE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Tallinn",
  }).format(new Date());

  return (
    <Document title={`Pakkumised ${meta.title}`}>
      <Page size="A4" orientation="landscape" style={styles.page}>
        <Text style={styles.title}>Pakkumiste logi</Text>
        <Text style={styles.subtitle}>{meta.title}</Text>
        <Text style={styles.meta}>
          {[meta.make, meta.model].filter(Boolean).join(" ")}
          {meta.regNumber ? ` · ${meta.regNumber}` : ""} · Pakkumisi kokku: {bids.length}
        </Text>

        <View style={styles.table}>
          <View style={styles.th} fixed>
            <Text style={styles.cRank}>#</Text>
            <Text style={styles.cName}>Nimi</Text>
            <Text style={styles.cEmail}>E-post</Text>
            <Text style={styles.cPhone}>Telefon</Text>
            <Text style={styles.cChan}>Kanal</Text>
            <Text style={styles.cStatus}>Staatus</Text>
            <Text style={styles.cAmount}>Summa</Text>
          </View>
          {bids.map((bid, i) => (
            <View style={bid.channel === "PHONE" ? styles.trPhone : styles.tr} key={bid.id} wrap={false}>
              <Text style={styles.cRank}>{i + 1}</Text>
              <Text style={styles.cName}>{bid.name}</Text>
              <Text style={styles.cEmail}>{bid.email ?? "—"}</Text>
              <Text style={styles.cPhone}>
                {[bid.phone, bid.phone2].filter(Boolean).join(" / ") || "—"}
              </Text>
              <Text style={styles.cChan}>{CHANNEL_LABEL[bid.channel]}</Text>
              <Text style={styles.cStatus}>
                {bid.status ? STATUS_LABEL[bid.status] : "—"}
              </Text>
              <Text style={styles.cAmount}>{eur(bid.amount)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.footer} fixed>
          <Text>{meta.businessName}</Text>
          <Text>Koostatud {generated}</Text>
        </View>
      </Page>
    </Document>
  );
}

export async function renderBidLogPdf(
  bids: StaffBid[],
  meta: BidLogPdfMeta
): Promise<Buffer> {
  return renderToBuffer(<BidLogDocument bids={bids} meta={meta} />);
}

/** Rows for the spreadsheet export (header + one row per bid). */
export function bidLogRows(bids: StaffBid[]): (string | number)[][] {
  const header = [
    "#",
    "Nimi",
    "E-post",
    "Telefon",
    "Telefon 2",
    "Kanal",
    "Staatus",
    "Summa (EUR)",
    "Aeg",
    "Märkused",
  ];
  const rows = bids.map((bid, i) => [
    i + 1,
    bid.name,
    bid.email ?? "",
    bid.phone ?? "",
    bid.phone2 ?? "",
    CHANNEL_LABEL[bid.channel],
    bid.status ? STATUS_LABEL[bid.status] : "",
    bid.amount,
    dateTimeEt(bid.createdAt),
    bid.notes ?? "",
  ]);
  return [header, ...rows];
}
