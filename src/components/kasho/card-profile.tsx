// The customer's card holder at the card issuer (new card program) and how to add a card to Apple Pay / Google Pay.
// A card can only be created once the issuer has verified the holder: until then the card page shows where it is.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, RefreshCw, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { cardProfileFn, retryCardProfileFn, uploadCardIdFn, type CardProfile } from "@/lib/api";
import { photoProblem, prepareIdPhoto, type IdPhoto } from "@/lib/image";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/format";
import { refreshSession, useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

/** The holder state, polled every 8 seconds while the issuer is verifying it. */
export function useCardProfile(enabled = true) {
  return useQuery({
    queryKey: ["card-profile"],
    queryFn: () => cardProfileFn(),
    enabled,
    retry: false,
    refetchInterval: (q) => {
      const s = q.state.data?.state;
      return s === "pending" || s === "none" ? 8000 : false;
    },
  });
}

/** Fields the customer can fill in here (the others come from the identity verification). */
const CONTACT_FIELDS = new Set(["phone number", "street address", "city", "state", "postal code"]);

/** Shown instead of the card form while the holder is not ready. Returns nothing once it is ready. */
export function CardProfilePanel({ profile, onClose }: { profile: CardProfile; onClose?: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      const r = await retryCardProfileFn();
      qc.setQueryData(["card-profile"], r);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally { setBusy(false); }
  };

  if (profile.state === "ready") return null;
  if (profile.state === "needs_kyc") {
    return (
      <Box tone="muted" icon={<AlertTriangle className="h-5 w-5 text-warning" />} title="Verify your identity first">
        <p>A card is issued in your name: we need to verify your identity (ID document and a quick selfie) before.</p>
        <Link to="/kyc" onClick={onClose} className="mt-3 inline-block font-medium text-primary hover:underline">Verify now</Link>
      </Box>
    );
  }
  if (profile.state === "needs_profile") {
    const onlyContact = profile.missing.every((m) => CONTACT_FIELDS.has(m));
    return onlyContact
      ? <ContactForm onSaved={retry} busy={busy} />
      : (
        <Box tone="muted" icon={<AlertTriangle className="h-5 w-5 text-warning" />} title="Some details are missing">
          <p>{profile.reason}</p>
          <p className="mt-1">Please contact support so we can complete your profile.</p>
        </Box>
      );
  }
  if (profile.state === "failed") {
    return (
      <div className="space-y-4">
        <Box tone={profile.sent === false ? "muted" : "bad"} icon={<AlertTriangle className={profile.sent === false ? "h-5 w-5 text-primary" : "h-5 w-5 text-destructive"} />} title={profile.sent === false ? "Your card profile has not been sent yet" : "Your card profile was not verified"}>
          <p>{profile.reason ?? "The card issuer could not verify your identity. Please contact support."}</p>
          <p className="mt-2">{profile.sent === false ? "Add what is missing below, then send it to the card issuer." : "Add what is missing or wrong below, then send it again."}</p>
        </Box>
        <FixForm photos={profile.photos} onDone={(next) => qc.setQueryData(["card-profile"], next)} />
      </div>
    );
  }
  // none / pending: the issuer is verifying the holder
  return (
    <Box tone="muted" icon={<Loader2 className="h-5 w-5 animate-spin text-primary" />} title="Your card profile is being verified">
      <p>The card issuer is verifying your identity. This usually takes a few minutes. You can create your card as soon as it is done, and we will notify you.</p>
      <Button variant="outline" size="sm" className="mt-3 rounded-full" disabled={busy} onClick={() => void qc.invalidateQueries({ queryKey: ["card-profile"] })}>
        <RefreshCw className="h-3.5 w-3.5" /> Check again
      </Button>
    </Box>
  );
}

function Box({ tone, icon, title, children }: { tone: "muted" | "bad"; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div role="status" className={cn("flex gap-3 rounded-xl border p-4 text-sm", tone === "bad" ? "border-destructive/40 bg-destructive/10" : "border-border bg-secondary/40")}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 text-muted-foreground"><p className="mb-1 font-medium text-foreground">{title}</p>{children}</div>
    </div>
  );
}

/** The phone number and address the card issuer needs, when they are missing from the profile. */
function ContactForm({ onSaved, busy }: { onSaved: () => Promise<void>; busy: boolean }) {
  const session = useSession();
  const [c, setC] = useState({ phoneCode: "+509", phone: "", street: "", city: "", state: "", postal: "" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const p = session?.profile;
    setC({ phoneCode: p?.phone_code || "+509", phone: p?.phone_number ?? "", street: p?.address_street ?? "", city: p?.address_city ?? "", state: p?.address_state ?? "", postal: p?.address_postal_code ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);
  const set = (k: keyof typeof c) => (e: React.ChangeEvent<HTMLInputElement>) => setC((v) => ({ ...v, [k]: e.target.value }));
  const ok = c.phone.replace(/\D/g, "").length >= 7 && [c.street, c.city, c.state, c.postal].every((v) => v.trim().length > 1);
  const save = async () => {
    if (!session || !ok) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("profiles").update({
        phone_code: c.phoneCode.trim() || "+509", phone_number: c.phone.replace(/\D/g, ""), address_street: c.street.trim(),
        address_city: c.city.trim(), address_state: c.state.trim(), address_postal_code: c.postal.trim(),
      }).eq("id", session.id);
      if (error) throw error;
      await refreshSession();
      await onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally { setSaving(false); }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">The card issuer needs your phone number and your address to register you.</p>
      <div className="space-y-2">
        <Label htmlFor="cp-phone">Phone number</Label>
        <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
          <Input aria-label="Country code" className="h-11 rounded-xl text-center" value={c.phoneCode} onChange={(e) => setC((v) => ({ ...v, phoneCode: e.target.value.replace(/[^\d+]/g, "") }))} />
          <Input id="cp-phone" type="tel" className="h-11 rounded-xl" value={c.phone} onChange={set("phone")} />
        </div>
      </div>
      <div className="space-y-2"><Label htmlFor="cp-street">Street address</Label><Input id="cp-street" className="h-11 rounded-xl" value={c.street} onChange={set("street")} /></div>
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-2"><Label htmlFor="cp-city">City</Label><Input id="cp-city" className="h-11 rounded-xl" value={c.city} onChange={set("city")} /></div>
        <div className="space-y-2"><Label htmlFor="cp-state">State</Label><Input id="cp-state" className="h-11 rounded-xl" value={c.state} onChange={set("state")} /></div>
        <div className="space-y-2"><Label htmlFor="cp-zip">Postal code</Label><Input id="cp-zip" className="h-11 rounded-xl" value={c.postal} onChange={set("postal")} /></div>
      </div>
      <Button className="h-11 w-full rounded-xl" disabled={!ok || saving || busy} onClick={save}>
        {(saving || busy) && <Loader2 className="h-4 w-4 animate-spin" />} Save and continue
      </Button>
    </div>
  );
}

/** A small line saying the card works with Apple Pay and Google Pay. */
export function WalletPayBadge({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-center gap-2 text-xs text-muted-foreground", className)}>
      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" /> Works with Apple Pay and Google Pay
    </p>
  );
}

/** How to add the card to a phone (Freda docs: "Ajouter la carte à Apple Pay ou Google Pay"). */
export function WalletPayGuide() {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-border bg-card">
      <button type="button" className="flex w-full items-center justify-between gap-3 p-5 text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary"><Smartphone className="h-5 w-5" /></span>
          <span>
            <span className="block text-sm font-semibold">Add your card to Apple Pay or Google Pay</span>
            <span className="block text-xs text-muted-foreground">Pay contactless and online with your phone.</span>
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-5 border-t border-border p-5 text-sm">
          <p className="text-muted-foreground">You need the card number, the expiry date and the CVV: tap "Show details" above. Never share them with anyone.</p>
          <div>
            <p className="mb-2 font-medium">iPhone (Apple Pay)</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Open the Wallet app.</li>
              <li>Tap +, then Debit or Credit Card, then Continue.</li>
              <li>Choose Enter Card Details Manually and type the cardholder name, the number, the expiry date and the CVV.</li>
              <li>Accept the terms. If a verification code is asked, follow the instructions on the screen.</li>
            </ol>
          </div>
          <div>
            <p className="mb-2 font-medium">Android (Google Wallet)</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Open Google Wallet.</li>
              <li>Tap Add to Wallet, then Payment card, then New credit or debit card.</li>
              <li>Scan or type the number, the expiry date and the CVV, then the cardholder name and address.</li>
              <li>Accept the terms and finish the verification if it is asked.</li>
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">To pay contactless, Google Wallet must be your default payment app and NFC must be on.</p>
          </div>
          <p className="text-xs text-muted-foreground">The card balance applies to Apple Pay and Google Pay too. A frozen card is declined there; remove a closed card from your phone. If adding the card is refused, check that the name is exactly the one on the card, then try again.</p>
          <p className="text-xs text-muted-foreground">New cards work with Apple Pay and Google Pay. A card created before may be refused there: create a new card.</p>
        </div>
      )}
    </section>
  );
}

const DOC_TYPES = [
  { value: "NIN", label: "National ID card" },
  { value: "PASSPORT", label: "Passport" },
  { value: "DRIVERS_LICENSE", label: "Driver's license" },
  { value: "VOTERS_CARD", label: "Voter's card" },
] as const;
type DocType = (typeof DOC_TYPES)[number]["value"];
const docTypeOf = (v: unknown): DocType => {
  const t = String(v ?? "").toLowerCase();
  return t.includes("passport") ? "PASSPORT" : t.includes("driv") ? "DRIVERS_LICENSE" : t.includes("vot") ? "VOTERS_CARD" : "NIN";
};

/**
 * When the card holder was not accepted: the customer adds what the issuer asks for (the usual cause is the photo of the ID: cut off,
 * blurry, a screenshot, no back), checks the phone number and the address, and sends it again. The details that come from the identity
 * verification (name, birth date, ID number) are not editable here.
 */
function FixForm({ photos, onDone }: { photos: CardProfile["photos"]; onDone: (p: CardProfile) => void }) {
  const session = useSession();
  const p = session?.profile;
  const [docType, setDocType] = useState<DocType>(() => docTypeOf((p as { kyc_doc_type?: string } | null | undefined)?.kyc_doc_type));
  const [front, setFront] = useState<IdPhoto | null>(null);
  const [back, setBack] = useState<IdPhoto | null>(null);
  const [photoError, setPhotoError] = useState<{ front?: string; back?: string }>({});
  const [c, setC] = useState({ phoneCode: p?.phone_code || "+509", phone: p?.phone_number ?? "", street: p?.address_street ?? "", city: p?.address_city ?? "", state: p?.address_state ?? "", postal: p?.address_postal_code ?? "" });
  const [busy, setBusy] = useState(false);
  const needsBack = docType !== "PASSPORT";
  const set = (k: keyof typeof c) => (e: React.ChangeEvent<HTMLInputElement>) => setC((v) => ({ ...v, [k]: e.target.value }));
  const contactOk = c.phone.replace(/\D/g, "").length >= 7 && [c.street, c.city, c.state, c.postal].every((v) => v.trim().length > 1);
  // Only the photo that is missing has to be sent: the one already saved (from the identity verification, say) is kept.
  const photosOk = true;
  const contactChanged = c.phoneCode !== (p?.phone_code || "+509") || c.phone.replace(/\D/g, "") !== (p?.phone_number ?? "") || c.street !== (p?.address_street ?? "") || c.city !== (p?.address_city ?? "") || c.state !== (p?.address_state ?? "") || c.postal !== (p?.address_postal_code ?? "");

  const choose = (side: "front" | "back") => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const photo = await prepareIdPhoto(file);
      const bad = photoProblem(photo.width, photo.height);
      setPhotoError((v) => ({ ...v, [side]: bad ?? undefined }));
      if (bad) return side === "front" ? setFront(null) : setBack(null);
      side === "front" ? setFront(photo) : setBack(photo);
    } catch (err) {
      setPhotoError((v) => ({ ...v, [side]: errorMessage(err) }));
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      if (contactChanged) {
        if (!session) throw new Error("Please sign in again.");
        const { error } = await supabase.from("profiles").update({
          phone_code: c.phoneCode.trim() || "+509", phone_number: c.phone.replace(/\D/g, ""), address_street: c.street.trim(), address_city: c.city.trim(),
          address_state: c.state.trim(), address_postal_code: c.postal.trim(),
        }).eq("id", session.id);
        if (error) throw error;
        await refreshSession();
      }
      const next = front || (needsBack && back)
        ? await uploadCardIdFn({ data: { docType, ...(front ? { front: front.dataUrl } : {}), ...(needsBack && back ? { back: back.dataUrl } : {}) } })
        : await retryCardProfileFn();
      toast.success(next.state === "failed" ? "Sent, but it was not accepted yet." : "Sent. The card issuer is verifying it again.");
      onDone(next);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <form className="space-y-4 rounded-xl border border-border p-4" onSubmit={(e) => { e.preventDefault(); if (!busy && contactOk && photosOk) void send(); }}>
      <div className="rounded-lg bg-secondary/40 p-3 text-xs text-muted-foreground">
        <p className="mb-1 font-medium text-foreground">For the photo to be accepted</p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>Photograph the physical document itself, not a screenshot or a photo of a screen.</li>
          <li>The whole document: the four corners visible, nothing outside the frame.</li>
          <li>Flat, sharp and well lit: readable text, no glare, no blur.</li>
          <li>Front and back for every document except a passport.</li>
          <li>The document must be valid (not expired).</li>
        </ul>
      </div>

      <div className="space-y-2">
        <Label>Document type</Label>
        <Select value={docType} onValueChange={(v) => { setDocType(v as DocType); if (v === "PASSPORT") setBack(null); }}>
          <SelectTrigger className="h-11 rounded-xl"><SelectValue /></SelectTrigger>
          <SelectContent>{DOC_TYPES.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>

      <PhotoField id="fix-front" label="Front of the document" missing={photos ? !photos.front : false} photo={front} error={photoError.front} onChange={choose("front")} onClear={() => setFront(null)} />
      {needsBack && <PhotoField id="fix-back" label="Back of the document" missing={photos ? photos.backRequired && !photos.back : false} photo={back} error={photoError.back} onChange={choose("back")} onClear={() => setBack(null)} />}

      <details className="rounded-lg border border-border p-3 text-sm" open={!contactOk}>
        <summary className="cursor-pointer text-sm font-medium">Check your phone number and address</summary>
        <div className="mt-3 space-y-3">
          <div className="space-y-2">
            <Label htmlFor="fx-phone">Phone number</Label>
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
              <Input aria-label="Country code" className="h-11 rounded-xl text-center" value={c.phoneCode} onChange={(e) => setC((v) => ({ ...v, phoneCode: e.target.value.replace(/[^\d+]/g, "") }))} />
              <Input id="fx-phone" type="tel" className="h-11 rounded-xl" value={c.phone} onChange={set("phone")} />
            </div>
          </div>
          <div className="space-y-2"><Label htmlFor="fx-street">Street address</Label><Input id="fx-street" className="h-11 rounded-xl" value={c.street} onChange={set("street")} /></div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-2"><Label htmlFor="fx-city">City</Label><Input id="fx-city" className="h-11 rounded-xl" value={c.city} onChange={set("city")} /></div>
            <div className="space-y-2"><Label htmlFor="fx-state">State</Label><Input id="fx-state" className="h-11 rounded-xl" value={c.state} onChange={set("state")} /></div>
            <div className="space-y-2"><Label htmlFor="fx-zip">Postal code</Label><Input id="fx-zip" className="h-11 rounded-xl" value={c.postal} onChange={set("postal")} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Your name, birth date and ID number come from your identity verification and cannot be changed here. If one of them is wrong, contact support.</p>
        </div>
      </details>

      <Button type="submit" className="h-11 w-full rounded-xl shadow-neon" disabled={busy || !contactOk || !photosOk}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {front ? "Send the photos again" : "Try again"}
      </Button>
    </form>
  );
}

function PhotoField({ id, label, missing, photo, error, onChange, onClear }: { id: string; label: string; missing: boolean; photo: IdPhoto | null; error: string | undefined; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; onClear: () => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}{missing && <span className="ml-2 text-xs font-normal text-destructive">Missing</span>}{!missing && !photo && <span className="ml-2 text-xs font-normal text-muted-foreground">Already saved: add one only to replace it</span>}</Label>
      {photo ? (
        <div className="flex items-center gap-3 rounded-xl border border-border p-2">
          <img src={photo.dataUrl} alt="" className="h-16 w-24 rounded-lg object-cover" />
          <div className="min-w-0 flex-1 text-xs text-muted-foreground">
            <p className="flex items-center gap-1 text-foreground"><CheckCircle2 className="h-3.5 w-3.5 text-primary" /> Ready</p>
            <p>{`${photo.width} x ${photo.height} · ${Math.max(1, Math.round(photo.bytes / 1024))} KB`}</p>
          </div>
          <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onClear}>Change</Button>
        </div>
      ) : (
        <Input id={id} type="file" accept="image/*" className="h-auto rounded-xl py-2" onChange={onChange} aria-invalid={!!error} />
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
