"use client";

import { useState } from "react";

import type { Subject } from "@/engine";
import { api, ApiError, type ContactActivity, type ContactSummary, type Decision, type DemoRep, type DialInput } from "@/ui/api";
import { hasLimitedCoverage } from "@/ui/explain";
import {
  effectiveAt as toInstant,
  formatDay,
  formatMoment,
  formatPhone,
  formatTimes,
  shortPhone,
  stateName,
  SUBJECTS,
  type When,
  whenFrom,
} from "@/ui/format";
import { clearPending, findPending, intentOf, savePending } from "@/ui/pending";
import { useSession } from "@/ui/session";
import { useNow, useResource } from "@/ui/use-resource";
import { CheckList, checkSummary } from "./checks";
import { CheckingPanel, DecisionPanel, NoAnswerPanel, type Result } from "./decision-panel";
import { ChevronIcon } from "./icons";
import { Modal } from "./modal";
import { OptOutDialog } from "./opt-out-dialog";
import { Avatar, Button, ErrorNote, InlineSelect } from "./primitives";
import { ProspectList } from "./prospects";

export function DialWorkspace() {
  const { contacts, reps, draft, refreshContacts } = useSession();
  const [choosing, setChoosing] = useState(false);
  const contact = contacts.find((c) => c.id === draft.contactId)!;
  const phone = contact.phones.find((p) => p.id === draft.phoneNumberId)!;
  const rep = reps.find((r) => r.id === draft.repId)!;

  const activity = useResource(`activity ${contact.id}`, (signal) => api.activity(rep.id, contact.id, signal));

  const effectiveAt = toInstant(draft.when, phone.tzCandidates[0]);
  const incomplete = draft.when.mode === "chosen" && !effectiveAt;
  const input: DialInput = {
    contactId: contact.id,
    phoneNumberId: phone.id,
    subject: draft.subject,
    effectiveAt,
  };
  const intent = intentOf(rep.id, input);

  return (
    <div className="grid gap-x-14 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <aside aria-label="Prospects" className="max-lg:hidden">
        <ProspectList />
      </aside>
      <div className="min-w-0">
        <ProspectHeader contact={contact} phone={phone} onChange={() => setChoosing(true)} />
        <CallSentence rep={rep} contact={contact} phone={phone} />
        <div className="mt-5 sm:mt-7">
          {incomplete ? (
            <NoAnswerPanel title="Choose a time">
              <p className="text-lg text-soft">Enter a date and a time to check this call.</p>
            </NoAnswerPanel>
          ) : (
            <DecisionArea
              key={intent}
              intent={intent}
              rep={rep}
              contact={contact}
              phone={phone}
              input={input}
              onSaved={activity.refresh}
              details={(evaluatedAt) => (
                <CallContext
                  rep={rep}
                  contact={contact}
                  phone={phone}
                  activity={activity.data}
                  failed={activity.error}
                  retry={activity.retry}
                  evaluatedAt={evaluatedAt}
                />
              )}
              onOptOut={refreshContacts}
            />
          )}
        </div>
      </div>
      {choosing && (
        <Modal title="Choose a prospect" onClose={() => setChoosing(false)}>
          <div className="mt-5">
            <ProspectList onPick={() => setChoosing(false)} />
          </div>
        </Modal>
      )}
    </div>
  );
}

type Phone = ContactSummary["phones"][number];

/** The clock here is always live. The time a decision used is in its panel. */
function ProspectHeader({ contact, phone, onChange }: {
  contact: ContactSummary;
  phone: Phone;
  onChange: () => void;
}) {
  const minute = 60_000;
  const now = new Date(Math.floor(useNow() / minute) * minute).toISOString();
  return (
    <div className="flex items-start gap-4 sm:items-center sm:gap-5">
      <Avatar name={contact.name} className="size-[72px] text-2xl max-sm:hidden" />
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-[32px] font-medium leading-[1.05] tracking-[-0.03em] sm:text-[46px]">{contact.name}</h1>
        <p className="mt-1 text-[16px] text-soft sm:text-lg">
          {stateName(contact.state)} · It’s {formatTimes(now, phone.tzCandidates)} there now, {formatDay(now, phone.tzCandidates[0])}
        </p>
      </div>
      <Button look="quiet" onClick={onChange} className="min-h-11! px-4! py-2! text-[15px]! lg:hidden">Change</Button>
    </div>
  );
}

/** The inputs, written as the call they describe. */
function CallSentence({ rep, contact, phone }: { rep: DemoRep; contact: ContactSummary; phone: Phone }) {
  const { reps, draft, update } = useSession();
  const { when } = draft;
  const zone = phone.tzCandidates[0];
  const setWhen = (next: When) => update({ when: next });
  return (
    <form
      aria-label="Call details"
      onSubmit={(event) => event.preventDefault()}
      className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-2 text-[16px] text-soft sm:mt-7 sm:gap-x-2.5 sm:gap-y-3 sm:text-[20px]"
    >
      <InlineSelect label="Representative" value={rep.id} onChange={(e) => update({ repId: e.target.value })}>
        {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </InlineSelect>
      <span>is calling</span>
      <InlineSelect label="Phone number" value={phone.id} onChange={(e) => update({ phoneNumberId: e.target.value })}>
        {contact.phones.map((p) => <option key={p.id} value={p.id}>{formatPhone(p.e164)}</option>)}
      </InlineSelect>
      <span>about</span>
      <InlineSelect label="Subject" value={draft.subject} onChange={(e) => update({ subject: e.target.value as Subject })}>
        {Object.entries(SUBJECTS).map(([value, name]) => <option key={value} value={value}>{name.toLowerCase()}</option>)}
      </InlineSelect>
      <InlineSelect
        label="Time"
        value={when.mode}
        onChange={(e) =>
          setWhen(e.target.value === "now" ? { mode: "now" } : whenFrom(new Date().toISOString(), zone))
        }
      >
        <option value="now">right now</option>
        <option value="chosen">at a simulated time</option>
      </InlineSelect>
      {when.mode === "chosen" && (
        <span className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          <input
            type="time"
            aria-label="Simulated time, in the prospect’s timezone"
            value={when.time}
            onChange={(e) => setWhen({ ...when, time: e.target.value })}
            className="h-10 rounded-xl bg-hold-soft px-3 font-semibold text-ink sm:h-11"
          />
          <input
            type="date"
            aria-label="Simulated date"
            value={when.date}
            min="2000-01-01"
            max="2099-12-31"
            onChange={(e) => setWhen({ ...when, date: e.target.value })}
            className="h-10 rounded-xl bg-hold-soft px-3 font-semibold text-ink sm:h-11"
          />
          <span className="text-[16px] max-sm:hidden">their time</span>
        </span>
      )}
    </form>
  );
}

type AreaProps = {
  intent: string;
  rep: DemoRep;
  contact: ContactSummary;
  phone: Phone;
  input: DialInput;
  onSaved: () => void;
  onOptOut: () => void;
  details: (evaluatedAt: string | undefined) => React.ReactNode;
};

/** The preview, the simulation and its result, for one exact set of inputs. */
function DecisionArea({ intent, rep, contact, phone, input, onSaved, onOptOut, details }: AreaProps) {
  const { draft, update } = useSession();
  // A request whose outcome isn't known. It must be resolved before this exact
  // call can be made again, so there is no preview until then.
  const [unanswered, setUnanswered] = useState(() => findPending(intent) !== undefined);
  const preview = useResource(unanswered ? null : intent, (signal) => api.preview(rep.id, input, signal), 60_000);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Decision | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [optingOut, setOptingOut] = useState(false);
  const zones = phone.tzCandidates;

  async function simulate() {
    const earlier = findPending(intent);
    const pending = earlier ?? { key: crypto.randomUUID(), repId: rep.id, input, when: draft.when };
    // Stored before sending, so a reload at any moment can't lose the key.
    savePending(pending);
    setSaving(true);
    setError(null);
    try {
      const decision = await api.authorize(pending.repId, pending.input, pending.key);
      clearPending(intent);
      setUnanswered(false);
      setSaved(decision);
      onSaved();
    } catch (reason) {
      const failure = reason instanceof ApiError ? reason : new ApiError("unknown", "Something went wrong.", true);
      // A refusal saved nothing. But if an earlier try is still unanswered, most
      // refusals say nothing about it. Only these mean the request can't exist.
      const refused = failure.status >= 400 && failure.status < 500;
      if (refused && (!earlier || [400, 404, 422].includes(failure.status))) clearPending(intent);
      setUnanswered(findPending(intent) !== undefined);
      setError(failure);
    } finally {
      setSaving(false);
    }
  }

  function startOver() {
    setSaved(null);
    setError(null);
    preview.retry();
  }

  const result: Result | undefined = saved ?? preview.data;
  const tryTime = (iso: string) => update({ when: whenFrom(iso, zones[0]) });

  let panel;
  if (error || unanswered) {
    const title = unanswered ? "We didn’t get an answer" : error?.code === "lock_timeout" ? "This prospect is busy" : "This wasn’t saved";
    panel = (
      <NoAnswerPanel title={title}>
        {error ? <ErrorNote error={error} /> : <p className="text-lg">This call was sent, but its result never reached this page.</p>}
        {unanswered && (
          <p className="mt-2 text-lg text-soft">
            Trying again repeats the same request, so it can’t use two attempts.
          </p>
        )}
        <div className="mt-7 flex flex-wrap gap-3">
          <Button onClick={simulate} disabled={saving}>{saving ? "Trying…" : "Try again"}</Button>
          {!unanswered && <Button look="quiet" onClick={startOver} disabled={saving}>Back to preview</Button>}
        </div>
      </NoAnswerPanel>
    );
  } else if (!result) {
    panel = preview.error ? (
      <NoAnswerPanel title="We couldn’t check this call">
        <ErrorNote error={preview.error}>Don’t call until you have an answer.</ErrorNote>
        <Button onClick={preview.retry} className="mt-7">Try again</Button>
      </NoAnswerPanel>
    ) : (
      <CheckingPanel />
    );
  } else {
    panel = (
      <DecisionPanel
        key={saved ? "saved" : "preview"}
        result={result}
        zones={zones}
        onTryTime={tryTime}
        status={saved ? `Saved to history · #${saved.opSeq}` : "Preview · nothing saved"}
      >
        {saved ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button look="onColor" onClick={startOver}>Check again</Button>
            <p className="max-w-md text-[16px] leading-snug">
              {saved.replayed && "Your first try had gone through, so nothing was saved twice. "}
              {saved.attemptId ? "One simulated attempt was reserved. Nobody was called." : "No attempt was used. Nobody was called."}
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button look="onColor" onClick={simulate} disabled={saving} className={result.outcome === "allowed" ? "sm:min-h-16! sm:px-9! sm:text-xl!" : ""}>
              {saving ? "Saving…" : result.outcome === "allowed" ? "Simulate call" : "Save this result"}
            </Button>
            <p className="max-w-md text-[16px] leading-snug">
              {result.outcome === "allowed"
                ? "Runs the checks again and reserves one attempt. Nobody is called."
                : "Runs the checks again and records the answer. No attempt is used."}
            </p>
          </div>
        )}
      </DecisionPanel>
    );
  }

  return (
    <>
      {panel}
      {result && hasLimitedCoverage(result.evidence) && (
        <p className="mt-3 rounded-2xl bg-hold-soft px-5 py-3.5 text-[16px] text-hold-ink">
          <strong className="font-semibold">Limited coverage.</strong> Only federal and agency rules are checked for {stateName(contact.state)}. State law isn’t.
        </p>
      )}
      {details(result?.effectiveAt)}
      <OptOutRow contact={contact} phone={phone} onOpen={() => setOptingOut(true)} />
      {result && !error && !unanswered && (
        <details className="group mt-6 border-t border-line">
          <summary className="flex items-center gap-4 rounded-xl py-5">
            <span className="min-w-0 flex-1">
              <span className="block font-display text-2xl font-medium tracking-[-0.02em]">How this was decided</span>
              <span className="mt-0.5 block text-soft">{checkSummary(result.evidence)}</span>
            </span>
            <ChevronIcon className="size-7 text-leaf transition-transform group-open:rotate-180" />
          </summary>
          <CheckList evidence={result.evidence} />
        </details>
      )}
      {optingOut && (
        <OptOutDialog
          repId={rep.id}
          contact={contact}
          phone={phone}
          onClose={() => setOptingOut(false)}
          onRecorded={() => {
            onOptOut();
            startOver();
          }}
        />
      )}
    </>
  );
}

function OptOutRow({ contact, phone, onOpen }: { contact: ContactSummary; phone: Phone; onOpen: () => void }) {
  const optOut =
    contact.optOuts.find((o) => o.scope === "contact") ??
    contact.optOuts.find((o) => o.phoneNumberId === phone.id);
  const everywhere = optOut?.scope === "contact";
  return (
    <div className="mt-7 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-line pt-6">
      <p className="max-w-md text-[17px]">
        {optOut ? (
          <>
            <strong className="font-semibold">{everywhere ? "Opted out of all calls." : "Opted out on this number."}</strong>{" "}
            <span className="text-soft">Recorded by {optOut.recordedBy} on {formatDay(optOut.processedAt, phone.tzCandidates[0])}.</span>
          </>
        ) : (
          <span className="text-soft">Did they ask you to stop calling?</span>
        )}
      </p>
      {!everywhere && <Button look="quiet" onClick={onOpen} className="max-sm:w-full">Record an opt-out</Button>}
    </div>
  );
}

function CallContext({ rep, contact, phone, activity, failed, retry, evaluatedAt }: {
  rep: DemoRep;
  contact: ContactSummary;
  phone: Phone;
  activity?: ContactActivity;
  failed?: ApiError;
  retry: () => void;
  evaluatedAt?: string;
}) {
  const zone = phone.tzCandidates[0];
  const request = activity?.callRequests.find((r) => r.phoneNumberId === null || r.phoneNumberId === phone.id);
  return (
    <div className="mt-8 grid gap-x-14 gap-y-7 sm:grid-cols-[2fr_3fr]">
      <section aria-labelledby="license">
        <h2 id="license" className="font-semibold">{rep.name}’s license</h2>
        <LicenseSummary rep={rep} state={contact.state} />
      </section>
      <section aria-labelledby="calls">
        <h2 id="calls" className="font-semibold">Calls to {contact.name.split(" ")[0]}</h2>
        {failed ? (
          <p className="mt-2 text-soft">
            Past calls didn’t load.{" "}
            <button type="button" onClick={retry} className="font-semibold text-pass underline underline-offset-4">Try again</button>
          </p>
        ) : !activity ? (
          <p className="mt-2 animate-breathe text-soft">Loading…</p>
        ) : (
          <>
            {request && (
              <p className="mt-2 text-soft">Asked for a call on {formatDay(request.requestedAt, zone)}.</p>
            )}
            {activity.attempts.length === 0 && <p className="mt-2 text-soft">None yet.</p>}
            <Attempts activity={activity} contact={contact} zone={zone} evaluatedAt={evaluatedAt} />
          </>
        )}
      </section>
    </div>
  );
}

const SHOWN = 4;

function Attempts({ activity, contact, zone, evaluatedAt }: {
  activity: ContactActivity;
  contact: ContactSummary;
  zone: string;
  evaluatedAt?: string;
}) {
  const [all, setAll] = useState(false);
  const { attempts } = activity;
  return (
    <>
      <ul className="mt-2 space-y-2.5">
        {(all ? attempts : attempts.slice(0, SHOWN)).map((attempt) => {
          const number = contact.phones.find((p) => p.id === attempt.phoneNumberId);
          // The engine ignores attempts after the evaluated time. Say so,
          // because a simulated time can be earlier than a past simulation.
          const later = evaluatedAt !== undefined && Date.parse(attempt.effectiveAt) > Date.parse(evaluatedAt);
          return (
            <li key={attempt.id} className="leading-snug">
              {formatMoment(attempt.effectiveAt, zone)}
              {attempt.simulatedTime && <span className="text-hold-ink"> · simulated time</span>}
              <span className="block text-[15px] text-soft">
                {attempt.rep} · {SUBJECTS[attempt.subject].toLowerCase()}
                {contact.phones.length > 1 && number && ` · ${shortPhone(number.e164)}`}
                {later && " · after this check, so not counted"}
              </span>
            </li>
          );
        })}
      </ul>
      {attempts.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-3 font-semibold text-pass underline decoration-pass/40 underline-offset-4">
          {all ? "Show fewer" : `Show all ${attempts.length}`}
        </button>
      )}
    </>
  );
}

function LicenseSummary({ rep, state }: { rep: DemoRep; state: string }) {
  const here = rep.licenses.find((license) => license.state === state);
  const others = rep.licenses.filter((license) => license !== here).map((l) => stateName(l.state));
  if (!rep.licensesKnown) {
    return <p className="mt-2 text-soft">License records haven’t been confirmed.</p>;
  }
  return (
    <p className="mt-2 leading-snug">
      {here
        ? `${stateName(state)}, ${here.lines.join(" and ")} insurance${here.status === "active" ? "" : " (inactive)"}`
        : `None in ${stateName(state)}`}
      <span className="block text-[15px] text-soft">
        {here && `Expires ${formatExpiry(here.expiresOn)}`}
        {here && others.length > 0 && " · "}
        {others.length > 0 && `${here ? "Also" : "Licensed in"} ${others.join(", ")}`}
      </span>
    </p>
  );
}

const formatExpiry = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
