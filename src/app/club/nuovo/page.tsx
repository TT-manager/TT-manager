import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { requireAccount } from "@/lib/account";
import { MAX_CREATED, MIN_FOUNDERS, PENDING_DAYS, createdCount } from "@/lib/club-membership";
import { createClubAction } from "../actions";
import { tr } from "@/i18n/server";
import { clubsText } from "@/i18n/dict/clubs";

export async function generateMetadata() {
  return { title: (await tr(clubsText)).createTitle };
}
const input = "rounded border bg-transparent px-3 py-2";

export default async function NewClubPage() {
  const t = await tr(clubsText);
  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <Link href="/profilo" className="text-sm text-muted hover:underline">←</Link>
      <h1 className="mt-2 text-3xl font-bold uppercase">{t.createTitle}</h1>
      <p className="mt-2 text-muted">{t.createIntro(MIN_FOUNDERS, PENDING_DAYS)}</p>
      <Suspense fallback={null}><Form /></Suspense>
    </main>
  );
}

async function Form() {
  const account = await requireAccount("/club/nuovo");
  const t = await tr(clubsText);
  if ((await createdCount(account.userId)) >= MAX_CREATED) return <p className="mt-6 rounded-lg border border-amber-400 p-4">{t.limitReached(MAX_CREATED)}</p>;
  return (
    <ActionForm action={createClubAction} submitLabel={t.createButton} className="mt-6">
      <div className="grid gap-3">
        <label className="grid gap-1">{t.name}<input name="name" required maxLength={80} className={input} placeholder={t.namePlaceholder} /></label>
        <label className="grid gap-1">{t.description}
          <textarea name="description" maxLength={500} rows={3} className={input} placeholder={t.descriptionPlaceholder} /></label>
      </div>
    </ActionForm>
  );
}
