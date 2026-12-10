"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

/** Server-side user search box (name, e-mail, phone, company, codes…). */
export function UserSearch({ initial }: { initial: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = value.trim();
    router.push(q ? `/admin/kasutajad?q=${encodeURIComponent(q)}` : "/admin/kasutajad");
  }

  return (
    <form onSubmit={submit} className="flex gap-2">
      <div className="relative flex-1 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Otsi nime, e-posti, telefoni, ettevõtte, isiku- või registrikoodi järgi…"
          className="pl-9"
        />
      </div>
      <Button type="submit">Otsi</Button>
      {initial && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setValue("");
            router.push("/admin/kasutajad");
          }}
        >
          Tühjenda
        </Button>
      )}
    </form>
  );
}
