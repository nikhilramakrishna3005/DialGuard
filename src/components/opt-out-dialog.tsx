"use client";

import { useState } from "react";

import { api, ApiError, type ContactSummary } from "@/ui/api";
import { formatPhone } from "@/ui/format";
import { Modal } from "./modal";
import { Button, ErrorNote } from "./primitives";

type Props = {
  repId: string;
  contact: ContactSummary;
  phone: ContactSummary["phones"][number];
  onClose: () => void;
  onRecorded: () => void;
};

export function OptOutDialog({ repId, contact, phone, onClose, onRecorded }: Props) {
  const numberTaken = contact.optOuts.some((o) => o.phoneNumberId === phone.id);
  const [scope, setScope] = useState<"contact" | "number">("contact");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const firstName = contact.name.split(" ")[0];

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await api.optOut(repId, {
        contactId: contact.id,
        ...(scope === "number" && { phoneNumberId: phone.id }),
      });
      onRecorded();
      onClose();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason : new ApiError("unknown", "Something went wrong.", true));
      setPending(false);
    }
  }

  const options = [
    { value: "contact" as const, title: `Never call ${firstName}`, text: "Covers every number and every rep at your agency." },
    { value: "number" as const, title: `Stop calling ${formatPhone(phone.e164)}`, text: contact.phones.length > 1 ? `${firstName}’s other numbers stay available.` : "This is the only number on file." },
  ];
  return (
    <Modal title={`What did ${firstName} ask for?`} onClose={onClose}>
      <fieldset className="mt-5 space-y-3" disabled={pending}>
        <legend className="sr-only">What the opt-out covers</legend>
        {options.map(({ value, title, text }) => (
          <label
            key={value}
            className="flex cursor-pointer gap-4 rounded-2xl border-2 border-line bg-white p-4 transition-colors has-checked:border-stop has-disabled:cursor-default has-disabled:opacity-55"
          >
            <input
              type="radio"
              name="scope"
              value={value}
              checked={scope === value}
              disabled={value === "number" && numberTaken}
              onChange={() => setScope(value)}
              className="mt-1 size-5 shrink-0 accent-stop"
            />
            <span>
              <span className="block text-lg font-semibold">{title}</span>
              <span className="block text-soft">{value === "number" && numberTaken ? "Already recorded." : text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="mt-5 text-soft">This is saved to the demo and can’t be undone.</p>
      {error && <div className="mt-4 rounded-2xl bg-stop-soft p-4"><ErrorNote error={error} /></div>}
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row">
        <Button look="quiet" onClick={onClose} className="flex-1">Cancel</Button>
        <Button look="danger" onClick={confirm} disabled={pending} className="flex-1">
          {pending ? "Saving…" : error ? "Try again" : "Save opt-out"}
        </Button>
      </div>
    </Modal>
  );
}
