import { getIpos } from "@/lib/ipo-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { IposView } from "@/components/ipos/IposView";

export const dynamic = "force-dynamic";
export const metadata = { title: "IPOs" };

export default async function IposPage() {
  const payload = await getIpos();
  return (
    <>
      <PageHeader
        eyebrow="IPOs · InvestorGain"
        title="IPO premium & subscription"
        description="Live and upcoming issues with grey-market premium, estimated listing price and subscription by QIB / NII / Retail. Updates automatically every 10 minutes — just open the page."
      />
      <IposView payload={payload} />
    </>
  );
}
