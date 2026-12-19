"use client";

import { useState } from "react";

import { stateName } from "@/ui/format";
import { useSession } from "@/ui/session";
import { SearchIcon } from "./icons";
import { Avatar } from "./primitives";

/** Choosing a prospect also selects their first number. */
export function ProspectList({ onPick }: { onPick?: () => void }) {
  const { contacts, draft, update } = useSession();
  const [search, setSearch] = useState("");
  const shown = contacts.filter((c) =>
    `${c.name} ${stateName(c.state)}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div>
      <label className="relative block">
        <span className="sr-only">Search prospects</span>
        <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-leaf" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search prospects"
          className="h-12 w-full rounded-2xl bg-sage pl-12 pr-4 text-[16px] placeholder:text-soft"
        />
      </label>
      <ul className="mt-3 space-y-0.5">
        {shown.map((contact) => {
          const active = contact.id === draft.contactId;
          const optedOut = contact.optOuts.some((o) => o.scope === "contact");
          return (
            <li key={contact.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => {
                  update({ contactId: contact.id, phoneNumberId: contact.phones[0]?.id });
                  onPick?.();
                }}
                className={`flex w-full items-center gap-3.5 rounded-2xl px-3 py-2.5 text-left transition-colors ${active ? "bg-white shadow-[0_1px_2px_rgb(23_48_42/0.08),0_6px_20px_rgb(23_48_42/0.07)]" : "hover:bg-sage"}`}
              >
                <Avatar name={contact.name} />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{contact.name}</span>
                  <span className="block truncate text-[15px] text-soft">
                    {stateName(contact.state)}
                    {optedOut && " · Opted out"}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p className="px-3 py-6 text-soft">No prospect matches “{search}”.</p>}
    </div>
  );
}
