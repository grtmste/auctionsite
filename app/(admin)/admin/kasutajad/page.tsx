import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/utils";
import { UsersTable } from "./users-table";
import { WordpressImport } from "./wordpress-import";
import { CreateUserDialog } from "./create-user-dialog";
import { UserSearch } from "./user-search";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

const PAGE_LIMIT = 100;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const session = await auth();
  const { q } = await searchParams;
  const query = (q ?? "").trim();

  // Search by name / username(email) / phone / company / personal & reg codes.
  // With no query we show the most recent accounts (the table can hold 1000s).
  const where: Prisma.UserWhereInput = query
    ? {
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } },
          { phone: { contains: query, mode: "insensitive" } },
          { phone2: { contains: query, mode: "insensitive" } },
          { company: { contains: query, mode: "insensitive" } },
          { personalId: { contains: query, mode: "insensitive" } },
          { regCode: { contains: query, mode: "insensitive" } },
          { vatNo: { contains: query, mode: "insensitive" } },
          { address: { contains: query, mode: "insensitive" } },
        ],
      }
    : {};

  const [users, total] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: PAGE_LIMIT,
      include: { _count: { select: { bids: true } } },
    }),
    db.user.count({ where }),
  ]);

  const rows = users.map((user) => ({
    id: user.id,
    name: user.name ?? "—",
    email: user.email,
    phone: user.phone ?? "",
    phone2: user.phone2 ?? "",
    company: user.company ?? "",
    regCode: user.regCode ?? "",
    vatNo: user.vatNo ?? "",
    personalId: user.personalId ?? "",
    address: user.address ?? "",
    registered: formatDate(user.createdAt),
    role: user.role,
    verified: Boolean(user.emailVerified),
    disabled: user.disabled,
    blacklisted: user.blacklisted,
    bidCount: user._count.bids,
    isSelf: user.id === session?.user?.id,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Kasutajad</h1>
        <div className="flex gap-2">
          <WordpressImport />
          <CreateUserDialog />
        </div>
      </div>

      <UserSearch initial={query} />
      <p className="text-sm text-muted">
        {query
          ? `Leitud ${total} kasutajat${total > PAGE_LIMIT ? ` (kuvatud esimesed ${PAGE_LIMIT})` : ""}`
          : `Kokku ${total} kasutajat (kuvatud viimased ${Math.min(total, PAGE_LIMIT)})`}
      </p>

      <UsersTable users={rows} />
    </div>
  );
}
