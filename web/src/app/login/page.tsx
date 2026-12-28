import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ArrowRight, LockKeyhole, ShieldCheck } from "lucide-react";
import {
  ACCESS_COOKIE,
  configuredAccessPin,
  safeNextPath,
  verifyAccessToken,
} from "@/lib/access";
import { LoginForm } from "@/components/auth/LoginForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Callout } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Unlock",
  robots: { index: false, follow: false },
};

type SP = Record<string, string | string[] | undefined>;

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const rawNext = Array.isArray(sp.next) ? sp.next[0] : sp.next;
  const nextPath = safeNextPath(rawNext);
  const pin = configuredAccessPin();

  if (!pin) {
    return (
      <>
        <PageHeader
          eyebrow="Access gate · optional"
          title="Access gate is off."
          description="APP_ACCESS_PIN is not set for this deployment, so every page is open to anyone with the URL and this login screen is not active."
        />
        <Panel className="mx-auto max-w-2xl">
          <PanelHeader
            eyebrow="Optional passcode gate"
            title="Want to lock the deployed site?"
            right={<ShieldCheck className="h-4 w-4 text-subtle" aria-hidden />}
          />
          <div className="space-y-4 px-5 py-5">
            <p className="text-xs leading-relaxed text-muted">
              Set{" "}
              <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">APP_ACCESS_PIN</code>{" "}
              in <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">web/.env.local</code>{" "}
              (and in Vercel → Project → Settings → Environment Variables), then redeploy. Once it is set, every
              page redirects here until the PIN is entered, and every API returns 401 without a valid signed
              cookie. Leave it unset to keep AlphaDesk open.
            </p>
            <Callout tone="neutral" title="No accounts, no user table">
              This is a single shared passcode for one person, not a multi-user login. The unlock cookie lasts 30
              days and is cleared with the <span className="font-medium text-ink">Lock app</span> button in the footer.
            </Callout>
            <Link
              href="/"
              className="focus-ring inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90"
            >
              Back to dashboard <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </Panel>
      </>
    );
  }

  const cookieStore = await cookies();
  if (await verifyAccessToken(pin, cookieStore.get(ACCESS_COOKIE)?.value)) {
    redirect(nextPath);
  }

  return (
    <>
      <PageHeader
        eyebrow="Personal terminal · locked"
        title="Unlock AlphaDesk."
        description="This deployment is protected by an access PIN. Enter it once on this browser to load the dashboard, personal watchlist, journal and every API."
      />
      <Panel className="mx-auto max-w-xl">
        <PanelHeader
          eyebrow="Access gate"
          title={
            <span className="inline-flex items-center gap-1.5">
              <LockKeyhole className="h-4 w-4 text-brand" aria-hidden />
              Enter your PIN
            </span>
          }
          subtitle={
            nextPath !== "/" ? (
              <>
                After unlocking you will be taken to{" "}
                <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">{nextPath}</code>.
              </>
            ) : (
              "After unlocking you will be taken to the dashboard."
            )
          }
        />
        <LoginForm nextPath={nextPath} />
      </Panel>
    </>
  );
}
